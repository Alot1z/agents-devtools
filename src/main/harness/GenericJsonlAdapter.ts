/**
 * GenericJsonlAdapter - the long tail.
 *
 * Any harness that can export Claude-shaped JSONL (one JSON object per line)
 * becomes readable by adding a profile: { id, name, rootPath } in Settings ->
 * Harnesses. No code change, no parser per harness.
 *
 * The adapter itself owns no root: it produces one store per configured
 * profile. A root override for the `jsonl` adapter adds a reserved `__root`
 * profile so the Settings root field stays useful too. The profile-id grammar
 * cannot produce `__root`, so it cannot collide with a user profile.
 */

import * as path from 'path';

import { JsonlExportStore } from './stores/JsonlExportStore';
import { getHomeDir } from './paths';

import type { HarnessSessionStore } from './stores/types';
import type {
  Encoding,
  HarnessAdapter,
  HarnessIdentity,
  HarnessStoreConfig,
  SessionSource,
} from './types';

const identityEncoding: Encoding = {
  encode: (absolutePath: string) => absolutePath,
  decode: (name: string) => name,
};

export class GenericJsonlAdapter implements HarnessAdapter {
  readonly identity: HarnessIdentity = {
    id: 'jsonl',
    name: 'JSONL exports',
    source: 'config',
    // Owns no root of its own: it emits one row per profile, so this row is a
    // group header, not a readable store.
    descriptorKind: 'container',
    detectInfo: 'user-configured folders of Claude-shaped JSONL',
  };

  discoverRoot(): string {
    return path.join(getHomeDir(), 'harness-exports');
  }

  sessionSource(root?: string): SessionSource {
    const base = root ?? this.discoverRoot();
    return {
      root: base,
      projectsDir: base,
      todosDir: path.join(base, 'todos'),
      discovery: { sessionFileExtension: '.jsonl', usesEncodedDirNames: false },
      encoding: identityEncoding,
    };
  }

  createStores(config: HarnessStoreConfig): HarnessSessionStore[] {
    const profiles = config.profiles
      .filter((profile) => profile.id.trim() && profile.name.trim() && profile.rootPath.trim())
      .map((profile) => ({
        ...profile,
        id: profile.id.trim(),
        name: profile.name.trim(),
        rootPath: profile.rootPath.trim(),
      }));

    if (config.rootPath) {
      profiles.push({
        id: '__root',
        name: 'JSONL exports',
        rootPath: config.rootPath,
      });
    }

    // A duplicate id would make two stores claim the same project id; last wins
    // deterministically instead of producing a duplicate sidebar entry.
    const byId = new Map<string, (typeof profiles)[number]>();
    for (const profile of profiles) {
      byId.set(profile.id, profile);
    }

    return [...byId.values()].map((profile) => new JsonlExportStore(profile));
  }
}
