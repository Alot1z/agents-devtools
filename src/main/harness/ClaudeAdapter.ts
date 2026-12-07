/**
 * ClaudeAdapter - The first HarnessAdapter. Reproduces today's exact
 * Claude behavior:
 *
 * - Root discovery: default ~/.claude.
 * - Layout: projects/ and todos/ under the root.
 * - Session discovery: JSONL files matching the glob (star-star)/(star).jsonl
 *   inside lossy encoded `-Users-name-project` project directories.
 * - Encoding/decoding: delegates to the existing pathDecoder.ts helpers
 *   so behavior is bit-identical to the pre-seam flow.
 *
 * Precedence (byte-identical to pre-seam):
 *   explicit root arg → config-driven override (claudeBasePathOverride
 *   singleton applied by ConfigManager) → ~/.claude default.
 * Env: the ONLY CLAUDE_ROOT consumer is standalone.ts, which applies it via
 * setClaudeBasePathOverride() exactly as it did pre-seam; the adapter itself
 * never reads process.env.CLAUDE_ROOT. If a future harness consumes an env
 * key, add it to that harness's own adapter, not to a shared map.
 *
 * Design notes: see [DESIGN.md](DESIGN.md).
 * Decision record: see [REGISTERED.md](REGISTERED.md).
 *
 * KNOWN TECH DEBT (documented in HARNESS-ADAPTERS.md):
 * The module-level singleton `claudeBasePathOverride` inside
 * src/main/utils/pathDecoder.ts survives. ConfigManager (and standalone.ts
 * for CLAUDE_ROOT) still call setClaudeBasePathOverride() directly. The
 * Claude adapter holds the *only* knowledge of that mechanism, so it can
 * be moved behind `setRootOverride()` (or removed) without touching
 * other code.
 */

import { createLogger } from '@shared/utils/logger';
import * as os from 'os';
import * as path from 'path';

import {
  decodePath,
  encodePath,
  getProjectsBasePath,
  getTodosBasePath,
  setClaudeBasePathOverride,
} from '../utils/pathDecoder';

import type { Encoding, HarnessAdapter, HarnessIdentity, SessionSource } from './types';

const logger = createLogger('Harness:ClaudeAdapter');

function getHomeDir(): string {
  const windowsHome =
    process.env.HOMEDRIVE && process.env.HOMEPATH
      ? `${process.env.HOMEDRIVE}${process.env.HOMEPATH}`
      : null;
  return process.env.HOME || process.env.USERPROFILE || windowsHome || os.homedir() || '/';
}

function getDefaultClaudeBasePath(): string {
  return path.join(getHomeDir(), '.claude');
}

/** Encode/decode helpers that mirror the Claude adapter's lossy -Users-name-project layout. */
const claudeEncoding: Encoding = {
  encode: encodePath,
  decode: decodePath,
};

/**
 * The single Claude adapter instance.
 *
 * Routing callers through this instance instead of re-reading pathDecoder
 * globals keeps a self-contained, well-known seam so future adapters
 * (Codex, Chat On Steroids, DeepSeek Harness) can register alongside it — see
 * registry.ts for lookup semantics.
 */
export class ClaudeAdapter implements HarnessAdapter {
  readonly identity: HarnessIdentity = {
    id: 'claude',
    name: 'Claude Code',
    source: 'default',
    detectInfo: '~/.claude (env: CLAUDE_ROOT via standalone)',
  };

  discoverRoot(): string {
    return getDefaultClaudeBasePath();
  }

  sessionSource(root?: string): SessionSource {
    // Behavior-identical path: delegates to pathDecoder's override-aware
    // getters so the surviving claudeBasePathOverride singleton keeps
    // applying (ConfigManager/standalone still drive it — tech debt, see above).
    const effectiveProjectsDir = root
      ? path.join(root, 'projects')
      : getProjectsBasePath();
    const effectiveTodosDir = root ? path.join(root, 'todos') : getTodosBasePath();

    return {
      root: root ?? this.deriveRootFrom(effectiveProjectsDir),
      projectsDir: effectiveProjectsDir,
      todosDir: effectiveTodosDir,
      discovery: { sessionFileExtension: '.jsonl', usesEncodedDirNames: true },
      encoding: claudeEncoding,
    };
  }

  /**
   * Reconstructs the root a projectsDir was built from.
   * pathDecoder's getters are always `<root>/projects`, so stripping the
   * final segment is exact — no lossy path.parse heuristics.
   */
  private deriveRootFrom(projectsDir: string): string {
    return path.dirname(projectsDir);
  }

  setRootOverride(rootOverride: string | null | undefined): boolean {
    setClaudeBasePathOverride(rootOverride ?? null);
    logger.debug(`ClaudeAdapter: root override applied: ${String(rootOverride)}`);
    return true;
  }
}

/** Shared singleton: the one Claude adapter instance across the app. */
export const claudeAdapter = new ClaudeAdapter();
