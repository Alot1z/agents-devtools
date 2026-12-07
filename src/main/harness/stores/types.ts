/**
 * HarnessSessionStore - the data-source contract for harnesses whose sessions
 * are not one JSONL file per session.
 *
 * `HarnessAdapter` (see ../types.ts) describes WHERE a harness lives. A store
 * turns that location into the domain shapes the app already understands
 * (Project, Session, ParsedMessage), so every downstream service — chunk
 * building, tool viewers, metrics, search — works unchanged.
 *
 * Stores must never throw for an expected failure (missing root, locked or
 * corrupt database, unreadable file). They log and return an empty result so a
 * broken harness degrades to "no sessions" instead of breaking the app.
 */

import type { ParsedMessage } from '@main/types';

/** Project identity as reported by a store. */
export interface HarnessStoreProject {
  /** Stable id, unique within the harness; used as the app's project id */
  id: string;
  /** Absolute filesystem path the sessions belong to */
  path: string;
  /** Display name */
  name: string;
  /** Unix timestamp (ms) when the project was first seen */
  createdAt: number;
  /** Unix timestamp (ms) of the most recent session activity */
  mostRecentSession?: number;
}

/** Session summary as reported by a store. */
export interface HarnessStoreSession {
  /** Session id (must match the app's session-id guard) */
  id: string;
  /** Human-readable title */
  title: string;
  /** First user message text, used as a preview */
  firstMessage?: string;
  /** Unix timestamp (ms) when the session started */
  createdAt: number;
  /** Unix timestamp (ms) of the last write */
  updatedAt?: number;
  /** Number of messages in the session */
  messageCount: number;
  /** Model that produced the session, when the harness records one */
  model?: string;
  /** Git branch recorded by the harness, when present */
  gitBranch?: string;
  /** True when a turn is currently running */
  isOngoing?: boolean;
  /** True when the session spawns subagents/workers */
  hasSubagents?: boolean;
}

/** Cheap per-project token used by the file watcher's poll loop. */
export interface HarnessChangeToken {
  projectId: string;
  token: number;
}

/**
 * A harness session data source.
 *
 * Read-only by design: the app visualises sessions, it never writes them.
 */
export interface HarnessSessionStore {
  /** Stable harness id (matches HarnessIdentity.id or `jsonl:<profile>`) */
  readonly harnessId: string;
  /** Display name shown in the UI */
  readonly displayName: string;
  /** Resolved root directory */
  readonly root: string;

  /** True when the configured root exists and is readable */
  isAvailable(): Promise<boolean>;

  /** All projects this store can serve */
  listProjects(): Promise<HarnessStoreProject[]>;

  /** Sessions inside one project, newest first */
  listSessions(projectId: string): Promise<HarnessStoreSession[]>;

  /** Full message list for one session, normalised to ParsedMessage */
  readMessages(projectId: string, sessionId: string): Promise<ParsedMessage[]>;

  /** Opaque fingerprint used to skip unchanged re-parses */
  fingerprint(projectId: string, sessionId: string): Promise<string | undefined>;

  /** True when this store owns the given project id */
  hasProject(projectId: string): Promise<boolean>;

  /** Per-project change tokens for polling (empty when unsupported) */
  listChangeTokens(): Promise<HarnessChangeToken[]>;

  /** Release cached handles */
  dispose(): void;
}
