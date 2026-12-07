/**
 * HarnessAdapter - Data-source abstraction for agent harness session stores.
 *
 * An adapter describes WHERE a harness keeps its session data (root
 * discovery, projects/todos layout, session-file discovery, path
 * encoding/decoding) and WHO it is (identity + detection info).
 *
 * Resolution precedence (matches the pre-seam Claude behavior exactly):
 *   explicit root arg → config-driven override singleton (~/.claude
 *   root override applied by ConfigManager) → harness default (~/.claude).
 * A bare CLAUDE_ROOT env var is NOT read here. The only place the app
 * consumes CLAUDE_ROOT is standalone.ts, which applies it through
 * setClaudeBasePathOverride() exactly as it did pre-seam; add an env key to
 * an adapter together with the adapter code that consumes it.
 *
 * This pass introduces the seam only: the registry ships exactly one
 * adapter (Claude) and every consumer therefore observes today's exact
 * behavior. Non-Claude adapters (Codex CLI, Chat On Steroids, DeepSeek Harness)
 * register themselves without touching Claude code — see
 * HARNESS-ADAPTERS.md at the repository root.
 *
 * Design notes: see [DESIGN.md](DESIGN.md).
 * Decision record: see [REGISTERED.md](REGISTERED.md).
 */

import type { HarnessSessionStore } from './stores/types';
import type { HarnessJsonlProfile } from '@shared/types/harness';

export type { HarnessJsonlFieldMap, HarnessJsonlProfile } from '@shared/types/harness';

// ============================================================================
// Identity
// ============================================================================

/** Stable harness id used for registry lookup.
 *
 * Deliberately a plain `string` rather than a literal union: new harnesses
 * register without schema changes (mirrors WorktreeSource extensibility).
 * The eslint sonarjs/redundant-type-aliases rule is disabled for this line
 * because keeping the alias documents the extensibility contract.
 */
// eslint-disable-next-line sonarjs/redundant-type-aliases -- the alias is deliberate: it documents the extensibility contract (plain string id)
export type HarnessId = string;

/**
 * Static harness identity, independent of runtime override state.
 */
export interface HarnessIdentity {
  /**
   * How this adapter appears in Settings -> Harnesses.
   *
   * `store` is an adapter that reads a session store of its own. `container`
   * is an adapter that owns no root and produces one row per configured
   * profile, so the adapter row itself is only a group header. Deriving the
   * row shape from "has createStores" would label a container as a store and
   * claim a transport it does not have.
   */
  descriptorKind?: 'store' | 'container';

  /** Stable, lowercase id used for registry lookup */
  id: HarnessId;
  /** Human-readable display name */
  name: string;
  /**
   * How the root was resolved on this machine: a well-known default,
   * an env override, or an explicitly configured override.
   */
  source: 'default' | 'env' | 'config';
  /** Short description used for detection/debug output (e.g. "~/.claude") */
  detectInfo?: string;
}

// ============================================================================
// Session source contract (the seam)
// ============================================================================

/**
 * Abstracts the session data-source of a harness.
 *
 * Scope note (this pass): the adapter owns paths only — session-file
 * discovery naming rules, plus any path encoding/decoding (Claude's lossy
 * `-Users-name-project` encoding). Message/JSONL parsing stays with the
 * existing parser services; a harness with a different on-disk message
 * format would extend this interface later.
 */
export interface SessionSource {
  /** The resolved harness root this source was derived from */
  root: string;
  /** Directory of project/session containers (e.g. ~/.claude/projects) */
  projectsDir: string;
  /** Directory of task-list files (e.g. ~/.claude/todos) */
  todosDir: string;
  /**
   * Session-file discovery naming rules expressed declaratively so deeper
   * layers (scanners/watchers) can stay harness-agnostic.
   */
  discovery: SessionDiscovery;
  /**
   * Harness-specific project-directory encoding / decoding.
   * Return the input unchanged if the harness does not encode paths.
   */
  encoding: Encoding;
}

/** Naming rules for locating session files inside a projects directory. */
export interface SessionDiscovery {
  /** Session file extension (e.g. '.jsonl') */
  sessionFileExtension: string;
  /**
   * Whether project directories follow a lossy encoded-path naming scheme
   * requiring special validation (Claude's `isValidEncodedPath`).
   */
  usesEncodedDirNames: boolean;
}

/** Path encoding/decoding pair (Claude adapter delegates to pathDecoder.ts). */
export interface Encoding {
  /** Encode an absolute filesystem path into the harness's project-dir name */
  encode: (absolutePath: string) => string;
  /** Decode an encoded project-dir name back to a best-effort absolute path */
  decode: (encodedName: string) => string;
}

// ============================================================================
// HarnessAdapter interface
// ============================================================================

/** Configuration passed to an adapter when it builds its stores. */
export interface HarnessStoreConfig {
  /** Configured root override, or null for the adapter default */
  rootPath: string | null;
  /** Generic JSONL profiles (only consumed by the generic adapter) */
  profiles: HarnessJsonlProfile[];
}

/**
 * Persisted harness preferences (config file `harnesses` section).
 *
 * Empty maps mean "adapter defaults, all enabled" so an existing config file
 * keeps working without a migration.
 */
export interface HarnessesConfig {
  /** harness id (or `jsonl:<profile>`) -> enabled; missing means enabled */
  enabled: Record<string, boolean>;
  /** harness id -> absolute root override, or null for the default */
  roots: Record<string, string | null>;
  /** Generic JSONL roots */
  profiles: HarnessJsonlProfile[];
}

/**
 * A harness adapter bundles (a) root discovery, (b) projects/todos layout
 * mapping, (c) session-file discovery + encoding, and (d) identity.
 *
 * Adapters whose sessions are not one JSONL file per session additionally
 * implement `createStores()`; the app then reads sessions through the store
 * contract instead of the file scanner.
 */
export interface HarnessAdapter {
  /** Static harness identity (id, name, detection/directive info) */
  identity: HarnessIdentity;
  /**
   * Resolves the harness's default config root directory (e.g. ~/.claude),
   * ignoring any runtime override.
   */
  discoverRoot(): string;
  /**
   * Derives the concrete projects/todos layout from a root directory.
   * Without a root arg, delegates to the harness's override-aware getters
   * so the config-driven root override keeps applying.
   */
  sessionSource(root?: string): SessionSource;

  /**
   * Optional hook: apply a fresh root override (e.g. config-driven).
   * Returns true when the adapter handled the value.
   */
  setRootOverride?(rootOverride: string | null | undefined): boolean;

  /**
   * Optional: build read-only session stores for harnesses that are not a
   * one-file-per-session JSONL tree. File-based harnesses (Claude) omit this
   * and keep using the existing scanner.
   */
  createStores?(config: HarnessStoreConfig): HarnessSessionStore[];
}
