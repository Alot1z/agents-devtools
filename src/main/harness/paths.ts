/**
 * Path helpers shared by harness adapters and session stores.
 *
 * Kept separate from pathDecoder.ts on purpose: pathDecoder owns Claude's
 * lossy project-directory encoding and its config override singleton. Harness
 * roots are plain, absolute directories supplied by each adapter.
 */

import * as os from 'os';
import * as path from 'path';

/**
 * Resolves the user's home directory.
 *
 * Precedence matches pathDecoder.ts so a harness root and a Claude root agree
 * on the same home on Windows (HOMEDRIVE + HOMEPATH), POSIX (HOME) and in
 * containers (USERPROFILE only).
 */
export function getHomeDir(): string {
  const windowsHome =
    process.env.HOMEDRIVE && process.env.HOMEPATH
      ? `${process.env.HOMEDRIVE}${process.env.HOMEPATH}`
      : null;
  return process.env.HOME || process.env.USERPROFILE || windowsHome || os.homedir() || '/';
}

/**
 * Expands a leading `~` and normalizes the result. Returns null for values
 * that are not absolute after expansion, so an invalid override falls back to
 * the adapter default instead of reading a relative path.
 */
export function expandRoot(input: string | null | undefined): string | null {
  if (typeof input !== 'string') {
    return null;
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  const expanded = trimmed.startsWith('~')
    ? path.join(getHomeDir(), trimmed.slice(1))
    : trimmed;
  const normalized = path.normalize(expanded);
  if (!path.isAbsolute(normalized)) {
    return null;
  }

  return path.resolve(normalized);
}

/**
 * Resolves a root as: explicit override → environment variable → default.
 * A bare environment variable is inert unless the adapter opts into it, which
 * this helper makes explicit at each call site.
 */
export function resolveRoot(options: {
  override?: string | null;
  envVar?: string;
  defaultPath: string;
}): string {
  const fromOverride = expandRoot(options.override);
  if (fromOverride) {
    return fromOverride;
  }

  if (options.envVar) {
    const fromEnv = expandRoot(process.env[options.envVar]);
    if (fromEnv) {
      return fromEnv;
    }
  }

  return path.resolve(options.defaultPath);
}

/** Safe project-directory name check for roots that use one directory per project. */
export const SAFE_DIR_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

/** True when a value can be used as a single path segment without traversal. */
export function isSafeDirName(value: string): boolean {
  return SAFE_DIR_NAME.test(value);
}
