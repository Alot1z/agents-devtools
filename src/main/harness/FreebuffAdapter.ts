/**
 * FreebuffAdapter - Freebuff Desktop / Chat On Steroids (CoS).
 *
 * Sessions live in one SQLite database per project, not in a JSONL tree, so
 * this adapter exposes a store (FreebuffStore) instead of a file layout. The
 * path members exist only to satisfy the shared adapter contract; no service
 * scans these directories.
 *
 * Root: ~/.config/freebuff-desktop
 *   override: harnesses.roots.freebuff (Settings) or FREEBUFF_HOME
 */

import * as path from 'path';

import { FreebuffStore } from './stores/FreebuffStore';
import { getHomeDir } from './paths';

import type { HarnessSessionStore } from './stores/types';
import type { Encoding, HarnessAdapter, HarnessIdentity, HarnessStoreConfig,SessionSource } from './types';

/** Root default, override-free (config/env are applied by the store). */
function defaultRoot(): string {
  return path.join(getHomeDir(), '.config', 'freebuff-desktop');
}

/** Identity encoding: Freebuff does not encode paths into directory names. */
const identityEncoding: Encoding = {
  encode: (absolutePath: string) => absolutePath,
  decode: (name: string) => name,
};

export class FreebuffAdapter implements HarnessAdapter {
  readonly identity: HarnessIdentity = {
    id: 'freebuff',
    name: 'Freebuff / CoS',
    source: 'default',
    detectInfo: '~/.config/freebuff-desktop/projects/*/desktop-v2.db',
  };

  discoverRoot(): string {
    return defaultRoot();
  }

  sessionSource(root?: string): SessionSource {
    const base = root ?? defaultRoot();
    return {
      root: base,
      projectsDir: path.join(base, 'projects'),
      todosDir: path.join(base, 'todos'),
      discovery: { sessionFileExtension: '.db', usesEncodedDirNames: false },
      encoding: identityEncoding,
    };
  }

  createStores(config: HarnessStoreConfig): HarnessSessionStore[] {
    return [new FreebuffStore({ rootPath: config.rootPath })];
  }
}
