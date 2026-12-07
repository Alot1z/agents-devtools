/**
 * Chat On Steroids session store.
 *
 * Layout verified on 2026-12-06 against 35 live project databases:
 *
 *   <root>/projects/<slug>-<uuid>/desktop-v2.db
 *   projects(id, root_path, default_branch, created_at)
 *   threads(id, project_id, project_path, title, status, harness_id, model,
 *           created_at, updated_at, turn_state, coordinator, ...)
 *   messages(seq, thread_id, role, parts_json, metrics_json, ts,
 *            attachments_json, ...)
 *
 * One database per project; one row in `threads` per conversation; one row in
 * `messages` per turn (not per streamed chunk). The app treats the database
 * directory name as the project id and the thread UUID as the session id.
 *
 * Reads are read-only and failure-tolerant: a locked, missing or half-written
 * database yields an empty result, never an exception into the UI.
 */

import { createLogger } from '@shared/utils/logger';
import * as fs from 'fs';
import * as path from 'path';

import {
  CHAT_ON_STEROIDS_HOME_ENV,
  chatOnSteroidsMigrationDestination,
  defaultChatOnSteroidsRoot,
  migrateChatOnSteroidsData,
  retiredChatOnSteroidsRoot,
} from '../chatOnSteroidsMigration';
import { firstTextFromParts, normalizeChatOnSteroidsMessages } from '../normalize/parts';
import { isSafeDirName, resolveRoot } from '../paths';

import { openReadOnlySqlite, type SqliteHandle,toNumber, toStringOrUndefined } from './sqlite';

import type { HarnessChangeToken,HarnessSessionStore, HarnessStoreProject, HarnessStoreSession } from './types';
import type { ParsedMessage } from '@main/types';

const logger = createLogger('Harness:ChatOnSteroidsStore');

/** Project list is reused briefly so a scan does not reopen every database. */
const PROJECT_CACHE_TTL_MS = 10_000;
const DB_FILENAME = 'desktop-v2.db';

interface ThreadRow {
  id?: unknown;
  title?: unknown;
  model?: unknown;
  branch?: unknown;
  created_at?: unknown;
  updated_at?: unknown;
  turn_state?: unknown;
  coordinator?: unknown;
  message_count?: unknown;
  first_parts?: unknown;
}

interface MessageRow {
  seq?: unknown;
  role?: unknown;
  parts_json?: unknown;
  metrics_json?: unknown;
  ts?: unknown;
  attachments_json?: unknown;
}

interface ProjectRow {
  root_path?: unknown;
  created_at?: unknown;
}

interface CachedDb {
  key: string;
  db: NonNullable<Awaited<ReturnType<typeof openReadOnlySqlite>>>;
}

/** Terminal turn states never mark a session as running. */
const TERMINAL_TURN_STATES = new Set(['idle', 'done', 'complete', 'completed', 'failed', 'cancelled']);

export class ChatOnSteroidsStore implements HarnessSessionStore {
  readonly harnessId = 'chat-on-steroids';
  readonly displayName = 'Chat On Steroids';
  readonly root: string;

  private readonly projectsDir: string;
  private readonly dbCache = new Map<string, CachedDb>();
  private projectCache: { at: number; projects: HarnessStoreProject[] } | null = null;

  constructor(options: { rootPath?: string | null } = {}) {
    const defaultRoot = defaultChatOnSteroidsRoot();
    const migrationDestination = chatOnSteroidsMigrationDestination();
    const canonicalRoot = resolveRoot({
      override: options.rootPath,
      envVar: CHAT_ON_STEROIDS_HOME_ENV,
      defaultPath: defaultRoot,
    });
    // A default root (including a migrated config override that was rewritten
    // from the retired default) still needs the one-time copy. A deliberate
    // custom root is left alone.
    const usesDefaultRoot =
      !options.rootPath ||
      path.resolve(options.rootPath) === path.resolve(defaultRoot) ||
      path.resolve(options.rootPath) === path.resolve(migrationDestination);

    if (usesDefaultRoot) {
      try {
        const migration = migrateChatOnSteroidsData();
        if (migration.status === 'migrated') {
          logger.info(
            `Copied ${migration.copiedProjects} project(s) into ${migration.destinationPath}`
          );
        }
      } catch (error) {
        // Reading the retired root below is the fallback: preserve access
        // rather than hiding sessions because a copy could not finish.
        logger.warn(
          `Could not migrate the retired desktop store: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }

    const retiredRoot = retiredChatOnSteroidsRoot();
    const canFallBack =
      usesDefaultRoot &&
      !fs.existsSync(path.join(canonicalRoot, 'projects')) &&
      fs.existsSync(path.join(retiredRoot, 'projects'));
    this.root = canFallBack ? retiredRoot : canonicalRoot;
    this.projectsDir = path.join(this.root, 'projects');
  }

  async isAvailable(): Promise<boolean> {
    try {
      const stat = await fs.promises.stat(this.projectsDir);
      return stat.isDirectory();
    } catch {
      return false;
    }
  }

  /** Directory names that contain a database file. */
  private async listProjectDirs(): Promise<string[]> {
    try {
      const entries = await fs.promises.readdir(this.projectsDir, { withFileTypes: true });
      const dirs: string[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory() || !isSafeDirName(entry.name)) {
          continue;
        }
        try {
          await fs.promises.access(path.join(this.projectsDir, entry.name, DB_FILENAME));
          dirs.push(entry.name);
        } catch {
          // No database in this directory.
        }
      }
      return dirs;
    } catch (error) {
      logger.debug(
        `Cannot read Chat On Steroids projects directory ${this.projectsDir}: ${error instanceof Error ? error.message : String(error)}`
      );
      return [];
    }
  }

  /** Cache key includes the WAL file so live writes invalidate the handle. */
  private async databaseKey(dirName: string): Promise<string | null> {
    const file = path.join(this.projectsDir, dirName, DB_FILENAME);
    try {
      const stat = await fs.promises.stat(file);
      let walPart = '';
      try {
        const wal = await fs.promises.stat(`${file}-wal`);
        walPart = `${wal.mtimeMs}:${wal.size}`;
      } catch {
        // No WAL file.
      }
      return `${stat.mtimeMs}:${stat.size}:${walPart}`;
    } catch {
      return null;
    }
  }

  private async getDb(dirName: string): Promise<SqliteHandle | null> {
    // Defense in depth: project ids come from store project lists and IPC.
    if (!isSafeDirName(dirName)) {
      return null;
    }

    const key = await this.databaseKey(dirName);
    if (!key) {
      return null;
    }

    const cached = this.dbCache.get(dirName);
    if (cached?.key === key) {
      return cached.db;
    }

    cached?.db.close();
    this.dbCache.delete(dirName);

    const db = await openReadOnlySqlite(path.join(this.projectsDir, dirName, DB_FILENAME));
    if (!db) {
      return null;
    }
    this.dbCache.set(dirName, { key, db });
    return db;
  }

  async listProjects(): Promise<HarnessStoreProject[]> {
    if (this.projectCache && Date.now() - this.projectCache.at < PROJECT_CACHE_TTL_MS) {
      return this.projectCache.projects;
    }

    const dirs = await this.listProjectDirs();
    const projects: HarnessStoreProject[] = [];

    for (const dirName of dirs) {
      const db = await this.getDb(dirName);
      if (!db) {
        continue;
      }

      const threadCount = toNumber(db.get<{ n?: unknown }>('SELECT COUNT(*) AS n FROM threads')?.n);
      if (threadCount === 0) {
        continue;
      }

      const row = db.get<ProjectRow>('SELECT root_path, created_at FROM projects LIMIT 1');
      const rootPath = toStringOrUndefined(row?.root_path);
      const projectPath = rootPath ?? path.join(this.projectsDir, dirName);
      const mostRecent = toNumber(
        db.get<{ m?: unknown }>(
          'SELECT MAX(updated_at) AS m FROM threads WHERE EXISTS (SELECT 1 FROM messages WHERE messages.thread_id = threads.id)'
        )?.m
      );

      let createdAt = toNumber(row?.created_at);
      if (createdAt === 0) {
        try {
          const stat = await fs.promises.stat(path.join(this.projectsDir, dirName));
          createdAt = stat.birthtimeMs || stat.mtimeMs;
        } catch {
          createdAt = Date.now();
        }
      }

      projects.push({
        id: dirName,
        path: projectPath,
        name: path.basename(projectPath) || dirName,
        createdAt,
        ...(mostRecent > 0 ? { mostRecentSession: mostRecent } : {}),
      });
    }

    projects.sort((a, b) => (b.mostRecentSession ?? 0) - (a.mostRecentSession ?? 0));
    this.projectCache = { at: Date.now(), projects };
    return projects;
  }

  /**
   * Column names present in a table. Used to stay compatible with older/newer
   * `desktop-v2.db` schemas instead of failing the whole query on one column.
   */
  private tableColumns(db: NonNullable<Awaited<ReturnType<typeof openReadOnlySqlite>>>, table: string): Set<string> {
    const rows = db.all<{ name?: unknown }>(`PRAGMA table_info(${table})`);
    return new Set(rows.map((row) => (typeof row.name === 'string' ? row.name : '')));
  }

  async listSessions(projectId: string): Promise<HarnessStoreSession[]> {
    const db = await this.getDb(projectId);
    if (!db) {
      return [];
    }

    const columns = this.tableColumns(db, 'threads');
    const optional = (name: string): string =>
      columns.has(name) ? `t.${name}` : `NULL AS ${name}`;

    const rows = db.all<ThreadRow>(
      `SELECT t.id, t.title, ${optional('model')}, ${optional('branch')},
              ${optional('created_at')}, ${optional('updated_at')},
              ${optional('turn_state')}, ${optional('coordinator')},
              (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS message_count,
              (SELECT m.parts_json FROM messages m
                 WHERE m.thread_id = t.id AND m.role = 'user'
                 ORDER BY m.seq LIMIT 1) AS first_parts
         FROM threads t
        ORDER BY updated_at DESC`
    );

    const sessions: HarnessStoreSession[] = [];
    for (const row of rows) {
      const id = toStringOrUndefined(row.id);
      const messageCount = toNumber(row.message_count);
      // Empty threads are containers without content; listing them would add
      // noise with nothing to open.
      if (!id || messageCount === 0) {
        continue;
      }

      const title = toStringOrUndefined(row.title) ?? 'Untitled thread';
      const createdAt = toNumber(row.created_at) || toNumber(row.updated_at) || Date.now();
      const updatedAt = toNumber(row.updated_at) || undefined;
      const turnState = toStringOrUndefined(row.turn_state);
      const firstMessage = firstTextFromParts(toStringOrUndefined(row.first_parts));

      sessions.push({
        id,
        title,
        ...(firstMessage ? { firstMessage } : {}),
        createdAt,
        ...(updatedAt ? { updatedAt } : {}),
        messageCount,
        ...(toStringOrUndefined(row.model) ? { model: toStringOrUndefined(row.model) } : {}),
        ...(toStringOrUndefined(row.branch) ? { gitBranch: toStringOrUndefined(row.branch) } : {}),
        ...(turnState && !TERMINAL_TURN_STATES.has(turnState) ? { isOngoing: true } : {}),
        ...(toNumber(row.coordinator) === 1 ? { hasSubagents: true } : {}),
      });
    }

    return sessions;
  }

  async readMessages(projectId: string, sessionId: string): Promise<ParsedMessage[]> {
    const db = await this.getDb(projectId);
    if (!db) {
      return [];
    }

    // The thread row supplies the model and a timestamp fallback; older schemas
    // may miss either one.
    const threadColumns = this.tableColumns(db, 'threads');
    const threadModel = threadColumns.has('model') ? 'model' : 'NULL AS model';
    const threadCreatedAt = threadColumns.has('created_at')
      ? 'created_at'
      : 'NULL AS created_at';
    const thread = db.get<{ model?: unknown; created_at?: unknown }>(
      `SELECT ${threadModel}, ${threadCreatedAt} FROM threads WHERE id = ?`,
      [sessionId]
    );

    // Older `desktop-v2.db` schemas miss some message columns. Probe them so a
    // single missing column does not silently reduce a session to zero
    // messages (the query would otherwise fail as a whole).
    const columns = this.tableColumns(db, 'messages');
    const optional = (name: string): string =>
      columns.has(name) ? `m.${name}` : `NULL AS ${name}`;
    const rows = db.all<MessageRow>(
      `SELECT m.seq, m.role, m.parts_json, ${optional('metrics_json')},
              ${optional('ts')}, ${optional('attachments_json')}
         FROM messages m
        WHERE m.thread_id = ?
        ORDER BY m.seq`,
      [sessionId]
    );

    if (rows.length === 0) {
      return [];
    }

    return normalizeChatOnSteroidsMessages(
      rows.map((row) => ({
        seq: toNumber(row.seq),
        role: toStringOrUndefined(row.role) ?? 'user',
        parts_json: typeof row.parts_json === 'string' ? row.parts_json : '[]',
        metrics_json: typeof row.metrics_json === 'string' ? row.metrics_json : null,
        ts: typeof row.ts === 'number' ? row.ts : null,
        attachments_json: typeof row.attachments_json === 'string' ? row.attachments_json : null,
      })),
      {
        threadId: sessionId,
        model: toStringOrUndefined(thread?.model),
        fallbackTimestamp: toNumber(thread?.created_at) || Date.now(),
      }
    );
  }

  async fingerprint(projectId: string, sessionId: string): Promise<string | undefined> {
    const dbKey = await this.databaseKey(projectId);
    if (!dbKey) {
      return undefined;
    }
    const db = await this.getDb(projectId);
    const counts = db?.get<{ n?: unknown; s?: unknown }>(
      'SELECT COUNT(*) AS n, COALESCE(MAX(seq), 0) AS s FROM messages WHERE thread_id = ?',
      [sessionId]
    );
    if (!counts) {
      return dbKey;
    }
    return `${dbKey}|${toNumber(counts.n)}|${toNumber(counts.s)}`;
  }

  async hasProject(projectId: string): Promise<boolean> {
    if (!isSafeDirName(projectId)) {
      return false;
    }
    const key = await this.databaseKey(projectId);
    return key !== null;
  }

  async listChangeTokens(): Promise<HarnessChangeToken[]> {
    const dirs = await this.listProjectDirs();
    const tokens: HarnessChangeToken[] = [];
    for (const dirName of dirs) {
      const key = await this.databaseKey(dirName);
      if (!key) {
        continue;
      }
      // Fold mtime+size of db and wal into one comparable number.
      const token = key
        .split(':')
        .filter(Boolean)
        .reduce((acc, part) => (acc + Number(part || 0)) % Number.MAX_SAFE_INTEGER, 0);
      tokens.push({ projectId: dirName, token });
    }
    return tokens;
  }

  dispose(): void {
    for (const cached of this.dbCache.values()) {
      cached.db.close();
    }
    this.dbCache.clear();
    this.projectCache = null;
  }
}
