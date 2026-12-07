import * as os from 'os';
import * as path from 'path';

import { describe, expect, it } from 'vitest';

import { chatOnSteroidsAdapter } from './helpers';

import { harnessRegistry } from '@main/harness';

describe('harness registry', () => {
  it('registers Claude, Codex, JSONL and Chat On Steroids, with Chat On Steroids last', () => {
    const ids = harnessRegistry.listIdentities().map((identity) => identity.id);
    expect(ids).toEqual(['claude', 'codex', 'jsonl', 'chat-on-steroids']);
  });

  it('resolves an adapter by id', () => {
    expect(harnessRegistry.get('chat-on-steroids').identity.name).toBe('Chat On Steroids');
    expect(harnessRegistry.get('codex').identity.name).toBe('Codex CLI');
  });

  it('falls back to Claude for an unknown id', () => {
    expect(harnessRegistry.get('does-not-exist').identity.id).toBe('claude');
  });

  it('builds a Chat On Steroids store from a root override', () => {
    const root = path.join(os.tmpdir(), 'chat-on-steroids-root');
    const stores = chatOnSteroidsAdapter.createStores({
      rootPath: root,
      profiles: [],
    });
    expect(stores).toHaveLength(1);
    expect(stores[0]?.harnessId).toBe('chat-on-steroids');
    expect(stores[0]?.root).toBe(root);
    stores[0]?.dispose();
  });

  it('builds one JSONL store per profile', () => {
    const stores = harnessRegistry.get('jsonl').createStores?.({
      rootPath: null,
      profiles: [
        { id: 'aider', name: 'Aider', rootPath: path.join(os.tmpdir(), 'aider') },
        {
          id: 'aider',
          name: 'Aider duplicate',
          rootPath: path.join(os.tmpdir(), 'aider-2'),
        },
        { id: 'cursor', name: 'Cursor', rootPath: path.join(os.tmpdir(), 'cursor') },
      ],
    });
    expect(stores?.map((store) => store.harnessId)).toEqual(['jsonl:aider', 'jsonl:cursor']);
    stores?.forEach((store) => store.dispose());
  });
});
