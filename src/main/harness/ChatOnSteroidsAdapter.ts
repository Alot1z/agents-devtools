/**
 * Chat On Steroids adapter (internally `chat-on-steroids`).
 *
 * Sessions live in one SQLite database per project, not in a JSONL tree, so
 * this adapter exposes a store (ChatOnSteroidsStore) instead of a file layout. The
 * path members exist only to satisfy the shared adapter contract; no service
 * scans these directories.
 *
 * Canonical root: ~/.config/chat-on-steroids
 *   override: harnesses.roots['chat-on-steroids'] (Settings),
 *             CHAT_ON_STEROIDS_HOME, or the default root
 *
 * Data under the retired store root is copied forward once by
 * chatOnSteroidsMigration before the store is built.
 */

import * as path from 'path';

import { ChatOnSteroidsStore } from './stores/ChatOnSteroidsStore';
import { defaultChatOnSteroidsRoot } from './chatOnSteroidsMigration';

import type { HarnessSessionStore } from './stores/types';
import type { Encoding, HarnessAdapter, HarnessIdentity, HarnessStoreConfig,SessionSource } from './types';

/** Root default, override-free (config/env are applied by the store). */
function defaultRoot(): string {
  return defaultChatOnSteroidsRoot();
}

/** Identity encoding: Chat On Steroids does not encode paths into directory names. */
const identityEncoding: Encoding = {
  encode: (absolutePath: string) => absolutePath,
  decode: (name: string) => name,
};

export class ChatOnSteroidsAdapter implements HarnessAdapter {
  readonly identity: HarnessIdentity = {
    id: 'chat-on-steroids',
    name: 'Chat On Steroids',
    source: 'default',
    detectInfo: 'desktop store: projects/*/desktop-v2.db',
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
    return [new ChatOnSteroidsStore({ rootPath: config.rootPath })];
  }
}
