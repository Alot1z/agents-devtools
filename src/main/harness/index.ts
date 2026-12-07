/**
 * Harness barrel - data-source adapters for agent harnesses.
 *
 * Scope: root discovery + projects/todos layout + session-file discovery +
 * path encoding/decoding + identity, plus store-backed adapters (Chat On Steroids,
 * Codex, JSONL exports) that read native session databases/trees.
 *
 * Design notes: see [DESIGN.md](DESIGN.md).
 * Decision record: see [REGISTERED.md](REGISTERED.md).
 */

export { ChatOnSteroidsAdapter } from './ChatOnSteroidsAdapter';
export { ClaudeAdapter, claudeAdapter } from './ClaudeAdapter';
export { CodexAdapter } from './CodexAdapter';
export type { HarnessProbeResult, ProbeOptions } from './detection';
export { probeOtherHarnesses } from './detection';
export { GenericJsonlAdapter } from './GenericJsonlAdapter';
export { getHomeDir, resolveRoot } from './paths';
export { HarnessRegistry, harnessRegistry } from './registry';
export type {
  HarnessChangeToken,
  HarnessSessionStore,
  HarnessStoreProject,
  HarnessStoreSession,
} from './stores/types';
export type {
  Encoding,
  HarnessAdapter,
  HarnessesConfig,
  HarnessId,
  HarnessIdentity,
  HarnessJsonlFieldMap,
  HarnessJsonlProfile,
  HarnessStoreConfig,
  SessionDiscovery,
  SessionSource,
} from './types';
