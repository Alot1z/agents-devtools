/**
 * Read-only SQLite access for harness stores.
 *
 * Uses Node's built-in `node:sqlite` (Node >= 22.13, Electron >= 35), so the
 * app ships no native module and needs no electron-rebuild. The module is
 * still experimental: if the runtime does not expose it, the opener returns
 * null and the owning store reports itself unavailable — the app never crashes
 * and other harnesses keep working.
 *
 * Security notes:
 * - opened with `readOnly: true`; the app never writes harness databases
 * - a live app may hold a write lock, so a busy timeout is set and failures
 *   are treated as "no data yet", not as fatal
 */

import { createLogger } from '@shared/utils/logger';

const logger = createLogger('Harness:Sqlite');

/** Values accepted as bound parameters. */
export type SqlValue = string | number | bigint | null | Uint8Array;

/** Minimal synchronous query surface used by stores. */
export interface SqliteHandle {
  all<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): T[];
  get<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): T | undefined;
  close(): void;
}

interface NodeSqliteDatabase {
  prepare(sql: string): {
    all(...params: SqlValue[]): unknown[];
    get(...params: SqlValue[]): unknown;
  };
  exec(sql: string): void;
  close(): void;
}

type NodeSqliteCtor = new (
  path: string,
  options?: { readOnly?: boolean }
) => NodeSqliteDatabase;

let driverPromise: Promise<NodeSqliteCtor | null> | null = null;
let probeLogged = false;

/**
 * Loads `node:sqlite` once. Returns null when the runtime lacks it (older
 * Electron/Node) — callers degrade to an unavailable harness.
 */
async function loadDriver(): Promise<NodeSqliteCtor | null> {
  driverPromise ??= import('node:sqlite')
    .then((module) => {
      const ctor = (module as { DatabaseSync?: NodeSqliteCtor }).DatabaseSync;
      if (!ctor) {
        logger.warn('node:sqlite is present but DatabaseSync is missing');
        return null;
      }
      if (!probeLogged) {
        probeLogged = true;
        logger.info('node:sqlite driver available');
      }
      return ctor;
    })
    .catch((error: unknown) => {
      if (!probeLogged) {
        probeLogged = true;
        logger.warn(
          `node:sqlite unavailable: ${error instanceof Error ? error.message : String(error)}`
        );
      }
      return null;
    });

  return driverPromise;
}

/**
 * Opens a SQLite file read-only. Returns null when the driver is missing,
 * the file cannot be opened, or the database is not readable right now.
 */
export async function openReadOnlySqlite(filePath: string): Promise<SqliteHandle | null> {
  const Database = await loadDriver();
  if (!Database) {
    return null;
  }

  let db: NodeSqliteDatabase;
  try {
    db = new Database(filePath, { readOnly: true });
  } catch (error) {
    logger.debug(
      `Cannot open SQLite database ${filePath}: ${error instanceof Error ? error.message : String(error)}`
    );
    return null;
  }

  try {
    // Wait briefly for a live app holding the write lock instead of failing.
    db.exec('PRAGMA busy_timeout = 1500');
  } catch {
    // PRAGMA is best-effort on read-only handles.
  }

  let closed = false;
  return {
    all<T = Record<string, unknown>>(sql: string, params: readonly SqlValue[] = []): T[] {
      if (closed) {
        return [];
      }
      try {
        return db.prepare(sql).all(...(params as SqlValue[])) as T[];
      } catch (error) {
        logger.debug(
          `SQLite query failed: ${error instanceof Error ? error.message : String(error)}`
        );
        return [];
      }
    },
    get<T = Record<string, unknown>>(sql: string, params: readonly SqlValue[] = []): T | undefined {
      if (closed) {
        return undefined;
      }
      try {
        return db.prepare(sql).get(...(params as SqlValue[])) as T | undefined;
      } catch (error) {
        logger.debug(
          `SQLite query failed: ${error instanceof Error ? error.message : String(error)}`
        );
        return undefined;
      }
    },
    close(): void {
      if (closed) {
        return;
      }
      closed = true;
      try {
        db.close();
      } catch {
        // Already closed by the runtime — nothing to do.
      }
    },
  };
}

/** Coerces a SQLite value to a number, tolerating bigint and string columns. */
export function toNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'bigint') {
    return Number(value);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

/** Coerces a SQLite value to a string, or undefined when absent. */
export function toStringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
