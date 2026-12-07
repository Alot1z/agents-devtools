/**
 * Codex CLI session store.
 *
 * Layout (verified: one live rollout on this machine):
 *   <root>/sessions/YYYY/MM/DD/rollout-<timestamp>-<uuid>.jsonl
 *
 * Codex does not keep one directory per project: the working directory lives
 * inside the `session_meta` record. Projects are therefore derived by grouping
 * rollout files on their recorded `cwd`, with a stable hashed project id.
 *
 * Parsing is cached by file mtime+size; listing a session list and opening a
 * session reuse the same parse.
 */

import { createLogger } from '@shared/utils/logger';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import { normalizeCodexRollout } from '../normalize/codexRollout';
import { getHomeDir, resolveRoot } from '../paths';

import type {
  HarnessChangeToken,
  HarnessSessionStore,
  HarnessStoreProject,
  HarnessStoreSession,
} from './types';
import type { ParsedMessage } from '@main/types';

const logger = createLogger('Harness:CodexStore');

const MAX_DEPTH = 6;

interface ParsedRollout {
  sessionId: string;
  cwd?: string;
  projectId: string;
  createdAt: number;
  updatedAt: number;
  messages: ParsedMessage[];
  firstUserText?: string;
  model?: string;
}

interface CachedRollout {
  key: string;
  parsed: ParsedRollout;
}

function safeSessionId(value: string, fallback: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]/g, '-');
  return /^[A-Za-z0-9]/.test(cleaned) && cleaned.length <= 120
    ? cleaned
    : fallback.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 120) || 'session';
}

function hashId(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

async function walkJsonl(dir: string, depth = 0, out: string[] = []): Promise<string[]> {
  if (depth > MAX_DEPTH) {
    return out;
  }
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkJsonl(full, depth + 1, out);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      out.push(full);
    }
  }
  return out;
}

export class CodexStore implements HarnessSessionStore {
  readonly harnessId = 'codex';
  readonly displayName = 'Codex CLI';
  readonly root: string;

  private readonly sessionsDir: string;
  private readonly cache = new Map<string, CachedRollout>();

  constructor(options: { rootPath?: string | null } = {}) {
    this.root = resolveRoot({
      override: options.rootPath,
      envVar: 'CODEX_HOME',
      defaultPath: path.join(getHomeDir(), '.codex'),
    });
    this.sessionsDir = path.join(this.root, 'sessions');
  }

  async isAvailable(): Promise<boolean> {
    try {
      const stat = await fs.promises.stat(this.sessionsDir);
      return stat.isDirectory();
    } catch {
      return false;
    }
  }

  private async fileKey(file: string): Promise<string | null> {
    try {
      const stat = await fs.promises.stat(file);
      return `${stat.mtimeMs}:${stat.size}`;
    } catch {
      return null;
    }
  }

  /** Parses (or reuses) one rollout file. */
  private async loadRollout(file: string): Promise<ParsedRollout | null> {
    const key = await this.fileKey(file);
    if (!key) {
      return null;
    }

    const cached = this.cache.get(file);
    if (cached?.key === key) {
      return cached.parsed;
    }

    let text: string;
    try {
      text = await fs.promises.readFile(file, 'utf8');
    } catch (error) {
      logger.debug(
        `Cannot read Codex rollout ${file}: ${error instanceof Error ? error.message : String(error)}`
      );
      return null;
    }

    const lines: unknown[] = [];
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) {
        continue;
      }
      try {
        lines.push(JSON.parse(line) as unknown);
      } catch {
        // A partially written final line is expected while Codex is running.
      }
    }

    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(file);
    } catch {
      return null;
    }

    const fallbackName = path.basename(file, '.jsonl');
    const normalized = normalizeCodexRollout(lines, {
      sessionId: fallbackName,
      fallbackTimestamp: stat.mtimeMs,
    });
    const cwd = normalized.meta.cwd;
    const projectId = cwd ? `codex-${hashId(cwd)}` : `codex-${hashId(this.root)}`;
    const sessionId = safeSessionId(normalized.meta.sessionId ?? fallbackName, fallbackName);

    const timestamps = normalized.messages.map((message) => message.timestamp.getTime());
    const createdAt =
      normalized.meta.startedAt && normalized.meta.startedAt > 0
        ? normalized.meta.startedAt
        : timestamps.length > 0
          ? Math.min(...timestamps)
          : stat.birthtimeMs || stat.mtimeMs;

    const parsed: ParsedRollout = {
      sessionId,
      ...(cwd ? { cwd } : {}),
      projectId,
      createdAt,
      updatedAt: stat.mtimeMs,
      messages: normalized.messages,
      ...(normalized.firstUserText ? { firstUserText: normalized.firstUserText } : {}),
      ...(normalized.meta.model ? { model: normalized.meta.model } : {}),
    };

    this.cache.set(file, { key, parsed });
    return parsed;
  }

  private async allRollouts(): Promise<{ file: string; parsed: ParsedRollout }[]> {
    const files = await walkJsonl(this.sessionsDir);
    const results: { file: string; parsed: ParsedRollout }[] = [];
    for (const file of files) {
      const parsed = await this.loadRollout(file);
      if (parsed) {
        results.push({ file, parsed });
      }
    }
    return results;
  }

  async listProjects(): Promise<HarnessStoreProject[]> {
    const rollouts = await this.allRollouts();
    const byProject = new Map<string, HarnessStoreProject>();

    for (const { parsed } of rollouts) {
      const existing = byProject.get(parsed.projectId);
      const projectPath = parsed.cwd ?? this.root;
      const name = path.basename(projectPath) || 'Codex sessions';
      if (!existing) {
        byProject.set(parsed.projectId, {
          id: parsed.projectId,
          path: projectPath,
          name,
          createdAt: parsed.createdAt,
          mostRecentSession: parsed.updatedAt,
        });
      } else {
        existing.createdAt = Math.min(existing.createdAt, parsed.createdAt);
        existing.mostRecentSession = Math.max(existing.mostRecentSession ?? 0, parsed.updatedAt);
      }
    }

    return [...byProject.values()].sort(
      (a, b) => (b.mostRecentSession ?? 0) - (a.mostRecentSession ?? 0)
    );
  }

  async listSessions(projectId: string): Promise<HarnessStoreSession[]> {
    const rollouts = await this.allRollouts();
    return rollouts
      .filter(({ parsed }) => parsed.projectId === projectId)
      .map(({ parsed }) => ({
        id: parsed.sessionId,
        title: parsed.firstUserText?.slice(0, 120) ?? 'Codex session',
        ...(parsed.firstUserText ? { firstMessage: parsed.firstUserText } : {}),
        createdAt: parsed.createdAt,
        updatedAt: parsed.updatedAt,
        messageCount: parsed.messages.length,
        ...(parsed.model ? { model: parsed.model } : {}),
      }))
      .filter((session) => session.messageCount > 0)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async readMessages(projectId: string, sessionId: string): Promise<ParsedMessage[]> {
    const rollouts = await this.allRollouts();
    const match = rollouts.find(
      ({ parsed }) => parsed.projectId === projectId && parsed.sessionId === sessionId
    );
    return match?.parsed.messages ?? [];
  }

  async fingerprint(projectId: string, sessionId: string): Promise<string | undefined> {
    const files = await walkJsonl(this.sessionsDir);
    for (const file of files) {
      const parsed = await this.loadRollout(file);
      if (parsed?.projectId === projectId && parsed.sessionId === sessionId) {
        return (await this.fileKey(file)) ?? undefined;
      }
    }
    return undefined;
  }

  async hasProject(projectId: string): Promise<boolean> {
    const rollouts = await this.allRollouts();
    return rollouts.some(({ parsed }) => parsed.projectId === projectId);
  }

  async listChangeTokens(): Promise<HarnessChangeToken[]> {
    const rollouts = await this.allRollouts();
    const byProject = new Map<string, number>();
    for (const { parsed } of rollouts) {
      byProject.set(
        parsed.projectId,
        Math.max(byProject.get(parsed.projectId) ?? 0, parsed.updatedAt)
      );
    }
    return [...byProject.entries()].map(([projectId, token]) => ({ projectId, token }));
  }

  dispose(): void {
    this.cache.clear();
  }
}
