/**
 * Generic JSON/JSONL export store.
 *
 * Two modes share one store:
 *
 * - Claude-shaped JSONL (the default) keeps using `parseJsonlFile` unchanged.
 * - Any other JSON/JSONL shape is described by a profile field map: dot paths
 *   for project/session ids, timestamps, roles, text and tool fields, plus how
 *   records group into sessions. No adapter code is needed per harness.
 *
 * Failure is record-local for mapped formats: a malformed line or a record
 * missing its mapped fields is skipped and the rest of the file still reads.
 * A missing root degrades to no projects, never an exception.
 */

import { extractTextContent, parseJsonlFile } from '@main/utils/jsonl';
import { createLogger } from '@shared/utils/logger';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import { mapJsonRecords, type MappedJsonRecord, readField } from './jsonlFieldMap';

import type { HarnessJsonlFieldMap, HarnessJsonlProfile } from '../types';
import type {
  HarnessChangeToken,
  HarnessSessionStore,
  HarnessStoreProject,
  HarnessStoreSession,
} from './types';
import type { ParsedMessage } from '@main/types';

const logger = createLogger('Harness:JsonlExportStore');

const MAX_DEPTH = 4;

function hashId(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 12);
}

function safeSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]/g, '-').replace(/-+/g, '-');
  return (cleaned.replace(/^[^A-Za-z0-9]+/, '') || 'session').slice(0, 80);
}

async function walkFiles(
  dir: string,
  extensions: string[],
  depth = 0,
  out: string[] = []
): Promise<string[]> {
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
    if (entry.name.startsWith('.')) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(full, extensions, depth + 1, out);
    } else if (entry.isFile() && extensions.some((extension) => entry.name.endsWith(extension))) {
      out.push(full);
    }
  }
  return out;
}

interface CachedFile {
  key: string;
  records: MappedJsonRecord[];
  createdAt: number;
  updatedAt: number;
}

interface SessionGroup {
  projectId: string;
  projectName: string;
  projectPath: string;
  sessionId: string;
  title?: string;
  firstMessage?: string;
  messages: ParsedMessage[];
  createdAt: number;
  updatedAt: number;
  files: string[];
  fingerprints: string[];
}

export class JsonlExportStore implements HarnessSessionStore {
  readonly harnessId: string;
  readonly displayName: string;
  readonly root: string;

  private readonly profileId: string;
  private readonly projectId: string;
  private readonly format: 'claude' | 'jsonl' | 'json';
  private readonly fieldMap: HarnessJsonlFieldMap | null;
  private readonly sessionGrouping: 'file' | 'field';
  private readonly recordsPath: string;
  private readonly cache = new Map<string, CachedFile>();
  private groupCache: { signature: string; groups: SessionGroup[] } | null = null;

  constructor(profile: HarnessJsonlProfile) {
    this.profileId = profile.id;
    this.harnessId = `jsonl:${profile.id}`;
    this.displayName = profile.name;
    this.root = path.resolve(profile.rootPath);
    this.projectId = `jsonl-${profile.id}`;
    this.fieldMap = profile.fieldMap ?? null;
    this.format = profile.format ?? (this.fieldMap ? 'jsonl' : 'claude');
    this.sessionGrouping = profile.sessionGrouping === 'field' ? 'field' : 'file';
    this.recordsPath = profile.recordsPath?.trim() ?? '';
  }

  private get custom(): boolean {
    return this.format !== 'claude' && this.fieldMap !== null;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const stat = await fs.promises.stat(this.root);
      return stat.isDirectory();
    } catch {
      return false;
    }
  }

  /** Reads raw records for mapped profiles. JSONL skips bad lines. */
  private parseRecords(text: string, file: string): { records: unknown[]; context?: unknown } {
    if (this.format === 'json') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        logger.debug(
          `Cannot parse JSON export ${file}: ${error instanceof Error ? error.message : String(error)}`
        );
        return { records: [] };
      }
      const records = this.recordsPath ? readField(parsed, this.recordsPath) : parsed;
      if (Array.isArray(records)) {
        return { records, context: parsed };
      }
      if (typeof records === 'object' && records !== null) {
        return { records: [records], context: parsed };
      }
      return { records: [] };
    }

    const records: unknown[] = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) {
        continue;
      }
      try {
        records.push(JSON.parse(line));
      } catch (error) {
        logger.debug(
          `Skipping malformed JSONL line in ${file}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    return { records };
  }

  private async loadFile(file: string): Promise<CachedFile | null> {
    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(file);
    } catch {
      return null;
    }

    const key = `${stat.mtimeMs}:${stat.size}`;
    const cached = this.cache.get(file);
    if (cached?.key === key) {
      return cached;
    }

    const relative = path.relative(this.root, file) || path.basename(file);
    let records: MappedJsonRecord[] = [];

    if (!this.custom) {
      // Claude-shaped exports use the original parser, so their behavior is
      // bit-identical to the pre-field-map adapter.
      try {
        const messages = await parseJsonlFile(file);
        records = messages.map((message) => ({
          projectKey: '',
          sessionKey: relative,
          messages: [message],
          timestamp: message.timestamp.getTime(),
        }));
      } catch (error) {
        logger.debug(
          `Cannot parse JSONL export ${file}: ${error instanceof Error ? error.message : String(error)}`
        );
        return null;
      }
    } else {
      let text: string;
      try {
        text = await fs.promises.readFile(file, 'utf8');
      } catch {
        return null;
      }
      const parsed = this.parseRecords(text, file);
      records = mapJsonRecords(parsed.records, {
        fieldMap: this.fieldMap!,
        fallbackSessionKey: relative,
        fileKey: relative,
        fallbackTimestamp: stat.mtimeMs,
        ...(parsed.context !== undefined ? { context: parsed.context } : {}),
      });
    }

    const timestamps = records.flatMap((record) =>
      record.messages.map((message) => message.timestamp.getTime())
    );
    const entry: CachedFile = {
      key,
      records,
      createdAt:
        timestamps.length > 0
          ? Math.min(...timestamps)
          : stat.birthtimeMs || stat.mtimeMs,
      updatedAt: stat.mtimeMs,
    };
    this.cache.set(file, entry);
    return entry;
  }

  private async allFiles(): Promise<{ file: string; entry: CachedFile }[]> {
    const extensions = this.format === 'json' ? ['.json', '.jsonl'] : ['.jsonl'];
    const files = await walkFiles(this.root, extensions);
    const results: { file: string; entry: CachedFile }[] = [];
    for (const file of files) {
      const entry = await this.loadFile(file);
      if (entry && entry.records.length > 0) {
        results.push({ file, entry });
      }
    }
    return results;
  }

  private projectIdentity(
    projectKey: string,
    projectName: string | undefined
  ): { id: string; name: string } {
    if (!projectKey) {
      return { id: this.projectId, name: this.displayName };
    }
    const suffix = hashId(`${this.profileId}:${projectKey}`);
    return {
      id: `${this.projectId}-${safeSegment(projectKey)}-${suffix}`,
      name: projectName ?? projectKey,
    };
  }

  private fileSessionId(file: string): string {
    const relative = path.relative(this.root, file) || path.basename(file);
    const base = safeSegment(path.parse(file).name);
    return `${base}-${hashId(relative)}`;
  }

  private fieldSessionId(projectKey: string, sessionKey: string, fileKey = ''): string {
    // File grouping needs the file in the hash: two files may legitimately use
    // the same mapped session id and must remain separately openable.
    const hashInput = [this.profileId, projectKey, sessionKey, ...(fileKey ? [fileKey] : [])].join(
      ':'
    );
    const suffix = hashId(hashInput);
    return `${safeSegment(sessionKey)}-${suffix}`;
  }

  private async allGroups(): Promise<SessionGroup[]> {
    const files = await this.allFiles();
    const signature = files.map(({ file, entry }) => `${file}:${entry.key}`).join('|');
    if (this.groupCache?.signature === signature) {
      return this.groupCache.groups;
    }

    const groups = new Map<string, SessionGroup>();
    const sorted = [...files].sort((a, b) => a.file.localeCompare(b.file));
    for (const { file, entry } of sorted) {
      const relative = path.relative(this.root, file) || path.basename(file);
      for (const record of entry.records) {
        const project = this.projectIdentity(record.projectKey, record.projectName);
        const rawSessionKey = record.sessionKey || relative;
        const groupedByField = this.sessionGrouping === 'field';
        const sessionId = this.custom
          ? groupedByField || this.fieldMap?.sessionId
            ? this.fieldSessionId(
                record.projectKey,
                rawSessionKey,
                groupedByField ? '' : relative
              )
            : this.fileSessionId(file)
          : this.fileSessionId(file);
        // The grouping boundary stays the file unless the profile groups by
        // field; the mapped session id still names the session in both cases.
        const boundary = groupedByField ? sessionId : `file:${relative}`;
        const groupKey = `${project.id}\u0000${boundary}`;
        let group = groups.get(groupKey);
        if (!group) {
          group = {
            projectId: project.id,
            projectName: project.name,
            projectPath: this.root,
            sessionId,
            messages: [],
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
            files: [],
            fingerprints: [],
          };
          groups.set(groupKey, group);
        }
        if (!group.title && record.sessionTitle) {
          group.title = record.sessionTitle;
        }
        group.messages.push(...record.messages);
        group.createdAt = Math.min(group.createdAt, entry.createdAt);
        group.updatedAt = Math.max(group.updatedAt, entry.updatedAt);
        if (!group.files.includes(file)) {
          group.files.push(file);
          group.fingerprints.push(entry.key);
        }
      }
    }

    for (const group of groups.values()) {
      if (this.custom) {
        // Export order can interleave across files; a stable timestamp sort
        // gives the renderer the same chronology a native session has.
        group.messages.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
        for (const [index, message] of group.messages.entries()) {
          message.parentUuid = index === 0 ? null : group.messages[index - 1].uuid;
        }
      }
      const firstUser = group.messages.find(
        (message) =>
          message.type === 'user' &&
          !message.isMeta &&
          extractTextContent(message).trim().length > 0
      );
      const firstText = firstUser ? extractTextContent(firstUser).trim().slice(0, 500) : undefined;
      if (!group.firstMessage && firstText) {
        group.firstMessage = firstText;
      }
      if (!group.title) {
        const firstFile = group.files[0];
        const fallback = firstFile
          ? this.custom
            ? path.parse(firstFile).name
            : path.basename(firstFile, '.jsonl')
          : '';
        group.title = group.firstMessage?.slice(0, 120) ?? fallback;
      }
    }

    const result = [...groups.values()];
    this.groupCache = { signature, groups: result };
    return result;
  }

  async listProjects(): Promise<HarnessStoreProject[]> {
    const groups = await this.allGroups();
    if (groups.length === 0) {
      return [];
    }

    const projects = new Map<string, HarnessStoreProject>();
    for (const group of groups) {
      const existing = projects.get(group.projectId);
      if (existing) {
        existing.createdAt = Math.min(existing.createdAt, group.createdAt);
        existing.mostRecentSession = Math.max(
          existing.mostRecentSession ?? 0,
          group.updatedAt
        );
      } else {
        projects.set(group.projectId, {
          id: group.projectId,
          path: group.projectPath,
          name: group.projectName,
          createdAt: group.createdAt,
          mostRecentSession: group.updatedAt,
        });
      }
    }
    return [...projects.values()].sort(
      (a, b) => (b.mostRecentSession ?? 0) - (a.mostRecentSession ?? 0)
    );
  }

  async listSessions(projectId: string): Promise<HarnessStoreSession[]> {
    const groups = (await this.allGroups()).filter((group) => group.projectId === projectId);
    return groups
      .map((group) => {
        const title = group.title ?? group.sessionId;
        return {
          id: group.sessionId,
          title: title.slice(0, 120),
          ...(group.firstMessage ? { firstMessage: group.firstMessage } : {}),
          createdAt: group.createdAt,
          updatedAt: group.updatedAt,
          messageCount: group.messages.length,
        } satisfies HarnessStoreSession;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async readMessages(projectId: string, sessionId: string): Promise<ParsedMessage[]> {
    const group = (await this.allGroups()).find(
      (entry) => entry.projectId === projectId && entry.sessionId === sessionId
    );
    return group?.messages ?? [];
  }

  async fingerprint(projectId: string, sessionId: string): Promise<string | undefined> {
    const group = (await this.allGroups()).find(
      (entry) => entry.projectId === projectId && entry.sessionId === sessionId
    );
    return group?.fingerprints.join('|');
  }

  async hasProject(projectId: string): Promise<boolean> {
    if (!this.custom || !this.fieldMap?.projectId) {
      return projectId === this.projectId;
    }
    return (await this.allGroups()).some((group) => group.projectId === projectId);
  }

  async listChangeTokens(): Promise<HarnessChangeToken[]> {
    const groups = await this.allGroups();
    const tokens = new Map<string, number>();
    for (const group of groups) {
      tokens.set(group.projectId, Math.max(tokens.get(group.projectId) ?? 0, group.updatedAt));
    }
    return [...tokens].map(([projectId, token]) => ({ projectId, token }));
  }

  dispose(): void {
    this.cache.clear();
    this.groupCache = null;
  }
}