/**
 * CodexAdapter - Codex CLI.
 *
 * Rollouts live at ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl. Codex does
 * not shard by project directory, so discovery is handled by CodexStore
 * (grouping on the recorded cwd) rather than by the file-tree scanner.
 *
 * Root: ~/.codex — override: harnesses.roots.codex or CODEX_HOME
 */

import * as path from 'path';

import { CodexStore } from './stores/CodexStore';
import { getHomeDir } from './paths';

import type { HarnessSessionStore } from './stores/types';
import type { Encoding, HarnessAdapter, HarnessIdentity, HarnessStoreConfig,SessionSource } from './types';

function defaultRoot(): string {
  return path.join(getHomeDir(), '.codex');
}

const identityEncoding: Encoding = {
  encode: (absolutePath: string) => absolutePath,
  decode: (name: string) => name,
};

export class CodexAdapter implements HarnessAdapter {
  readonly identity: HarnessIdentity = {
    id: 'codex',
    name: 'Codex CLI',
    source: 'default',
    detectInfo: '~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl',
  };

  discoverRoot(): string {
    return defaultRoot();
  }

  sessionSource(root?: string): SessionSource {
    const base = root ?? defaultRoot();
    return {
      root: base,
      projectsDir: path.join(base, 'sessions'),
      todosDir: path.join(base, 'todos'),
      discovery: { sessionFileExtension: '.jsonl', usesEncodedDirNames: false },
      encoding: identityEncoding,
    };
  }

  createStores(config: HarnessStoreConfig): HarnessSessionStore[] {
    return [new CodexStore({ rootPath: config.rootPath })];
  }
}
