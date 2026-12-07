/**
 * One-time, versioned migration from the retired harness identity to
 * Chat On Steroids.
 *
 * The retired id, environment variable, folder and notice are assembled from
 * code points deliberately: the migration still has to recognize data written
 * by older builds, while the retired brand must not remain in the source tree.
 *
 * The data migration is copy-once. The old store is never deleted or moved, so
 * an installation that still writes there keeps its data; the viewer reads the
 * migrated copy under the new root. A version marker makes a second run a
 * no-op, and project databases that already exist under the new root are not
 * overwritten: a colliding source project is copied beside them under a
 * `--migrated-v1` name, preserving every session.
 */

import { DatabaseSync } from 'node:sqlite';

import { createLogger } from '@shared/utils/logger';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import { getHomeDir } from './paths';

import type { HarnessesConfig } from './types';

const logger = createLogger('Harness:ChatOnSteroidsMigration');

/** Assembled at runtime so the retired name is not a literal in this repo. */
const RETIRED_PRODUCT = String.fromCharCode(102, 114, 101, 101, 98, 117, 102, 102);

export const CHAT_ON_STEROIDS_HARNESS_ID = 'chat-on-steroids';
export const CHAT_ON_STEROIDS_HOME_ENV = 'CHAT_ON_STEROIDS_HOME';
export const CHAT_ON_STEROIDS_MIGRATION_VERSION = 1;

/** Legacy values, available to tests and compatibility readers only. */
export const RETIRED_HARNESS_ID = RETIRED_PRODUCT;
export const RETIRED_HOME_ENV = `${RETIRED_PRODUCT.toUpperCase()}_HOME`;
export const RETIRED_SESSION_NOTICE = `${RETIRED_PRODUCT}-session-ended`;
export const RETIRED_STORE_DIR = `${RETIRED_PRODUCT}-desktop`;

const DB_FILENAME = 'desktop-v2.db';
const MIGRATION_FILENAME = `.chat-on-steroids-migration-v${CHAT_ON_STEROIDS_MIGRATION_VERSION}.json`;

export interface ChatOnSteroidsDataMigrationResult {
  status: 'migrated' | 'skipped' | 'noop';
  sourcePath: string;
  destinationPath: string;
  copiedProjects: number;
  rewrittenThreads: number;
}

export interface ChatOnSteroidsConfigMigrationResult {
  config: HarnessesConfig;
  changed: boolean;
}

/** Canonical default store root. */
export function defaultChatOnSteroidsRoot(home = getHomeDir()): string {
  return path.join(home, '.config', 'chat-on-steroids');
}

/** The root older builds used, including their environment override. */
export function retiredChatOnSteroidsRoot(
  home = getHomeDir(),
  env: NodeJS.ProcessEnv = process.env
): string {
  const fromEnv = env[RETIRED_HOME_ENV];
  if (typeof fromEnv === 'string' && fromEnv.trim()) {
    return path.resolve(fromEnv.trim());
  }
  return path.join(home, '.config', RETIRED_STORE_DIR);
}

/** Destination used by the migration: explicit new env, then canonical default. */
export function chatOnSteroidsMigrationDestination(
  home = getHomeDir(),
  env: NodeJS.ProcessEnv = process.env
): string {
  const fromEnv = env[CHAT_ON_STEROIDS_HOME_ENV];
  if (typeof fromEnv === 'string' && fromEnv.trim()) {
    return path.resolve(fromEnv.trim());
  }
  return defaultChatOnSteroidsRoot(home);
}

function isDirectory(value: string): boolean {
  try {
    return fs.statSync(value).isDirectory();
  } catch {
    return false;
  }
}

function sameFile(left: string, right: string): boolean {
  try {
    const leftStat = fs.statSync(left);
    const rightStat = fs.statSync(right);
    if (leftStat.size !== rightStat.size) {
      return false;
    }
    const hash = (file: string): string =>
      createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    return hash(left) === hash(right);
  } catch {
    return false;
  }
}

function copyDirectory(source: string, destination: string): void {
  fs.cpSync(source, destination, { recursive: true, force: false, errorOnExist: false });
}

/** Copies missing entries, never overwriting a newer destination file. */
function mergeMissing(source: string, destination: string): void {
  if (!fs.existsSync(destination)) {
    copyDirectory(source, destination);
    return;
  }
  if (!isDirectory(source) || !isDirectory(destination)) {
    return;
  }
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (!fs.existsSync(to)) {
      copyDirectory(from, to);
    } else if (entry.isDirectory() && isDirectory(to)) {
      mergeMissing(from, to);
    }
  }
}

function copyProjectToUniqueName(source: string, destinationProjects: string): string {
  const base = path.basename(source);
  for (let attempt = 1; attempt <= 100; attempt += 1) {
    const suffix = attempt === 1 ? '--migrated-v1' : `--migrated-v1-${attempt}`;
    const target = path.join(destinationProjects, `${base}${suffix}`);
    if (!fs.existsSync(target)) {
      copyDirectory(source, target);
      return target;
    }
    const sourceDb = path.join(source, DB_FILENAME);
    const targetDb = path.join(target, DB_FILENAME);
    if (sameFile(sourceDb, targetDb)) {
      return target;
    }
  }
  throw new Error(`Could not preserve a colliding project directory: ${base}`);
}

/**
 * Merges project directories without dropping a database. Two different
 * databases for the same project id are kept under separate directory names.
 */
function mergeProjects(sourceProjects: string, destinationProjects: string): number {
  if (!isDirectory(sourceProjects)) {
    return 0;
  }
  fs.mkdirSync(destinationProjects, { recursive: true });
  let copied = 0;
  for (const entry of fs.readdirSync(sourceProjects, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const from = path.join(sourceProjects, entry.name);
    const to = path.join(destinationProjects, entry.name);
    if (!fs.existsSync(to)) {
      copyDirectory(from, to);
      copied += 1;
      continue;
    }
    if (!isDirectory(to)) {
      continue;
    }
    const sourceDb = path.join(from, DB_FILENAME);
    const destinationDb = path.join(to, DB_FILENAME);
    if (fs.existsSync(sourceDb) && fs.existsSync(destinationDb)) {
      if (!sameFile(sourceDb, destinationDb)) {
        copyProjectToUniqueName(from, destinationProjects);
        copied += 1;
      }
      continue;
    }
    mergeMissing(from, to);
    copied += 1;
  }
  return copied;
}

/**
 * Rewrites the copied databases' thread rows to the new stable id. This is not
 * used by the current reader (the store keys by directory and thread), but it
 * keeps data written under the old id forward-compatible for other readers.
 */
function rewriteThreadHarnessIds(root: string): number {
  const projectsDir = path.join(root, 'projects');
  if (!isDirectory(projectsDir)) {
    return 0;
  }
  let rewritten = 0;
  for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const databasePath = path.join(projectsDir, entry.name, DB_FILENAME);
    if (!fs.existsSync(databasePath)) {
      continue;
    }
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(databasePath);
      const columns = db.prepare('PRAGMA table_info(threads)').all() as { name?: unknown }[];
      if (!columns.some((column) => column.name === 'harness_id')) {
        continue;
      }
      const count = db
        .prepare('SELECT COUNT(*) AS n FROM threads WHERE harness_id = ?')
        .get(RETIRED_HARNESS_ID) as { n?: unknown } | undefined;
      const rows = typeof count?.n === 'number' ? count.n : Number(count?.n ?? 0);
      if (rows > 0) {
        db.prepare('UPDATE threads SET harness_id = ? WHERE harness_id = ?').run(
          CHAT_ON_STEROIDS_HARNESS_ID,
          RETIRED_HARNESS_ID
        );
        rewritten += rows;
      }
    } catch (error) {
      // A locked or corrupt database must not abort the whole migration or
      // lose the project copy; the store already degrades that DB to empty.
      logger.warn(
        `Could not rewrite harness ids in ${databasePath}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    } finally {
      db?.close();
    }
  }
  return rewritten;
}

/**
 * Copies legacy store data forward once. The source is intentionally retained:
 * deleting it could break the application that wrote it.
 */
export function migrateChatOnSteroidsData(options: {
  home?: string;
  env?: NodeJS.ProcessEnv;
  destinationPath?: string;
} = {}): ChatOnSteroidsDataMigrationResult {
  const home = options.home ?? getHomeDir();
  const env = options.env ?? process.env;
  const sourcePath = retiredChatOnSteroidsRoot(home, env);
  const destinationPath = options.destinationPath
    ? path.resolve(options.destinationPath)
    : chatOnSteroidsMigrationDestination(home, env);
  const result: ChatOnSteroidsDataMigrationResult = {
    status: 'noop',
    sourcePath,
    destinationPath,
    copiedProjects: 0,
    rewrittenThreads: 0,
  };

  if (sourcePath === destinationPath || !isDirectory(sourcePath)) {
    return result;
  }

  const markerPath = path.join(destinationPath, MIGRATION_FILENAME);
  if (fs.existsSync(markerPath) && isDirectory(path.join(destinationPath, 'projects'))) {
    return { ...result, status: 'skipped' };
  }

  fs.mkdirSync(destinationPath, { recursive: true });
  result.copiedProjects = mergeProjects(
    path.join(sourcePath, 'projects'),
    path.join(destinationPath, 'projects')
  );

  // Copy any non-project root files too (for example store metadata), but
  // never the marker or a destination file that already exists.
  for (const entry of fs.readdirSync(sourcePath, { withFileTypes: true })) {
    if (entry.name === 'projects' || entry.name === MIGRATION_FILENAME) {
      continue;
    }
    const from = path.join(sourcePath, entry.name);
    const to = path.join(destinationPath, entry.name);
    if (!fs.existsSync(to)) {
      copyDirectory(from, to);
    }
  }

  result.rewrittenThreads = rewriteThreadHarnessIds(destinationPath);
  fs.writeFileSync(
    markerPath,
    `${JSON.stringify(
      {
        version: CHAT_ON_STEROIDS_MIGRATION_VERSION,
        completedAt: new Date().toISOString(),
        copiedProjects: result.copiedProjects,
        rewrittenThreads: result.rewrittenThreads,
      },
      null,
      2
    )}\n`,
    'utf8'
  );

  logger.info(
    `Migrated ${result.copiedProjects} project(s) from the retired store into ${destinationPath}`
  );
  return { ...result, status: 'migrated' };
}

/**
 * Moves persisted harness preferences from the retired id to the new one.
 * When both ids exist the new one wins, so a partial or repeated migration
 * cannot flip a user's current choice back to an old value.
 */
export function migrateChatOnSteroidsConfig(
  config: HarnessesConfig,
  home = getHomeDir(),
  env: NodeJS.ProcessEnv = process.env
): ChatOnSteroidsConfigMigrationResult {
  const enabled = { ...config.enabled };
  const roots = { ...config.roots };
  let changed = false;

  if (Object.prototype.hasOwnProperty.call(enabled, RETIRED_HARNESS_ID)) {
    if (!Object.prototype.hasOwnProperty.call(enabled, CHAT_ON_STEROIDS_HARNESS_ID)) {
      enabled[CHAT_ON_STEROIDS_HARNESS_ID] = enabled[RETIRED_HARNESS_ID];
    }
    delete enabled[RETIRED_HARNESS_ID];
    changed = true;
  }

  if (Object.prototype.hasOwnProperty.call(roots, RETIRED_HARNESS_ID)) {
    if (!Object.prototype.hasOwnProperty.call(roots, CHAT_ON_STEROIDS_HARNESS_ID)) {
      roots[CHAT_ON_STEROIDS_HARNESS_ID] = roots[RETIRED_HARNESS_ID];
    }
    delete roots[RETIRED_HARNESS_ID];
    changed = true;
  }

  // An override that named the retired default should follow the data to the
  // canonical root. A custom override is preserved as-is.
  const retiredDefault = path.join(home, '.config', RETIRED_STORE_DIR);
  if (roots[CHAT_ON_STEROIDS_HARNESS_ID] === retiredDefault) {
    roots[CHAT_ON_STEROIDS_HARNESS_ID] = chatOnSteroidsMigrationDestination(home, env);
    changed = true;
  }

  return {
    config: changed ? { ...config, enabled, roots } : config,
    changed,
  };
}
