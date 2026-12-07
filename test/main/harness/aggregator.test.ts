import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import { FIXTURE_PROJECT_DIR, writeChatOnSteroidsFixture } from './helpers';

import { HarnessAggregator } from '@main/services/discovery/HarnessAggregator';
import { harnessRegistry } from '@main/harness';

let tempRoot: string | null = null;

function aggregatorFor(root: string): HarnessAggregator {
  return new HarnessAggregator({
    getConfig: () => ({
      enabled: { codex: false, jsonl: false },
      roots: { 'chat-on-steroids': root },
      profiles: [],
    }),
  });
}

afterEach(() => {
  if (tempRoot) {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    tempRoot = null;
  }
});

describe('HarnessAggregator', () => {
  it('merges store projects into the domain shape and routes by project id', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-aggregator-'));
    writeChatOnSteroidsFixture(tempRoot);

    const aggregator = aggregatorFor(tempRoot);
    const projects = await aggregator.scanProjects();

    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({
      id: FIXTURE_PROJECT_DIR,
      harness: 'chat-on-steroids',
      sessions: ['thread-one'],
      path: path.join(tempRoot, 'workspace'),
    });

    const store = await aggregator.resolveHarness(FIXTURE_PROJECT_DIR);
    expect(store?.harnessId).toBe('chat-on-steroids');
    expect(await aggregator.resolveHarness('-Users-someone-claude-project')).toBeNull();

    const sessions = await aggregator.listSessions(FIXTURE_PROJECT_DIR);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      id: 'thread-one',
      projectId: FIXTURE_PROJECT_DIR,
      harness: 'chat-on-steroids',
      messageCount: 2,
      metadataLevel: 'deep',
    });

    const messages = await aggregator.readMessages(FIXTURE_PROJECT_DIR, 'thread-one');
    expect(messages.map((message) => message.type)).toEqual(['user', 'assistant']);

    expect(await aggregator.fingerprint(FIXTURE_PROJECT_DIR, 'thread-one')).toBeTruthy();

    aggregator.dispose();
  });

  it('searches store sessions and reports change tokens', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-aggregator-'));
    writeChatOnSteroidsFixture(tempRoot);

    const aggregator = aggregatorFor(tempRoot);
    await aggregator.scanProjects();

    const search = await aggregator.searchProject(FIXTURE_PROJECT_DIR, 'needle', 10);
    expect(search.results.length).toBeGreaterThanOrEqual(2);
    expect(search.results[0]).toMatchObject({
      projectId: FIXTURE_PROJECT_DIR,
      sessionId: 'thread-one',
    });

    const tokens = await aggregator.listChangeTokens();
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.projectId).toBe(FIXTURE_PROJECT_DIR);

    aggregator.dispose();
  });

  it('rebuilds stores and bindings after invalidate so config changes apply', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-aggregator-'));
    writeChatOnSteroidsFixture(tempRoot);

    let enabled = true;
    const aggregator = new HarnessAggregator({
      getConfig: () => ({
        enabled: { 'chat-on-steroids': enabled, codex: false, jsonl: false },
        roots: { 'chat-on-steroids': tempRoot },
        profiles: [],
      }),
    });

    expect(await aggregator.scanProjects()).toHaveLength(1);

    enabled = false;
    aggregator.invalidate();
    expect(await aggregator.scanProjects()).toHaveLength(0);
    expect(await aggregator.isHarnessProject(FIXTURE_PROJECT_DIR)).toBe(false);

    enabled = true;
    aggregator.invalidate();
    expect(await aggregator.scanProjects()).toHaveLength(1);

    aggregator.dispose();
  });

  it('finds sessions by exact and partial id across stores', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-aggregator-'));
    writeChatOnSteroidsFixture(tempRoot);

    const aggregator = aggregatorFor(tempRoot);
    await aggregator.scanProjects();

    const byId = await aggregator.findSessionById('thread-one');
    expect(byId).toMatchObject({ projectId: FIXTURE_PROJECT_DIR });
    expect(byId?.session.harness).toBe('chat-on-steroids');
    expect(await aggregator.findSessionById('missing-session')).toBeNull();

    const partial = await aggregator.findSessionsByPartialId('THREAD', 10);
    expect(partial).toHaveLength(1);
    expect(partial[0]?.session.id).toBe('thread-one');

    aggregator.dispose();
  });

  it('reports a JSONL adapter unavailable when every profile root is missing', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-aggregator-'));

    const aggregator = new HarnessAggregator({
      getConfig: () => ({
        enabled: { 'chat-on-steroids': false, codex: false, jsonl: true },
        roots: { 'chat-on-steroids': tempRoot },
        profiles: [
          {
            id: 'gone',
            name: 'Missing export',
            rootPath: path.join(tempRoot, 'does-not-exist'),
          },
        ],
      }),
    });

    const descriptors = await aggregator.listDescriptors();
    expect(descriptors.find((descriptor) => descriptor.id === 'jsonl')).toMatchObject({
      // The base JSONL row groups the profile rows; it reads nothing itself, so
      // it must not be declared as a store.
      kind: 'container',
      available: false,
      projectCount: 0,
    });

    aggregator.dispose();
  });

  it('keeps the synthetic JSONL root readable even if an old config disabled it', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-aggregator-'));
    const rootOverride = path.join(tempRoot, 'root-override');
    fs.mkdirSync(rootOverride, { recursive: true });
    fs.writeFileSync(
      path.join(rootOverride, 'legacy.jsonl'),
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        timestamp: '2026-01-01T00:00:00.000Z',
        message: { role: 'user', content: 'root override question' },
        isMeta: false,
      }) + '\n',
      'utf8'
    );

    const aggregator = new HarnessAggregator({
      getConfig: () => ({
        enabled: { 'chat-on-steroids': false, codex: false, jsonl: true, 'jsonl:__root': false },
        roots: { jsonl: rootOverride },
        profiles: [],
      }),
      detectHarnesses: () => [],
    });

    const descriptors = await aggregator.listDescriptors();
    expect(descriptors.find((descriptor) => descriptor.id === 'jsonl:__root')).toMatchObject({
      root: rootOverride,
      enabled: true,
      available: true,
      detail: 'JSON/JSONL export root override',
    });

    const projects = await aggregator.scanProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]?.harness).toBe('jsonl:__root');

    aggregator.dispose();
  });

  it('keeps profiles readable when a legacy base JSONL disable is persisted', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-aggregator-'));
    const profileRoot = path.join(tempRoot, 'profile-root');
    fs.mkdirSync(profileRoot, { recursive: true });
    fs.writeFileSync(
      path.join(profileRoot, 'legacy.jsonl'),
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        timestamp: '2026-01-01T00:00:00.000Z',
        message: { role: 'user', content: 'profile question' },
        isMeta: false,
      }) + '\n',
      'utf8'
    );

    const aggregator = new HarnessAggregator({
      getConfig: () => ({
        enabled: { 'chat-on-steroids': false, codex: false, jsonl: false },
        roots: {},
        profiles: [{ id: 'acme', name: 'Acme exports', rootPath: profileRoot }],
      }),
      detectHarnesses: () => [],
    });

    const projects = await aggregator.scanProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]?.harness).toBe('jsonl:acme');

    const descriptors = await aggregator.listDescriptors();
    expect(descriptors.find((descriptor) => descriptor.id === 'jsonl:acme')?.available).toBe(true);

    aggregator.dispose();
  });

  it('does not mark the base JSONL row available from a profile root', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-aggregator-'));
    const profileRoot = path.join(tempRoot, 'profile-root');
    fs.mkdirSync(profileRoot, { recursive: true });

    const aggregator = new HarnessAggregator({
      getConfig: () => ({
        enabled: { 'chat-on-steroids': false, codex: false, jsonl: true },
        roots: { jsonl: path.join(tempRoot, 'missing-base-root') },
        profiles: [{ id: 'acme', name: 'Acme exports', rootPath: profileRoot }],
      }),
      detectHarnesses: () => [],
    });

    const descriptors = await aggregator.listDescriptors();
    expect(descriptors.find((descriptor) => descriptor.id === 'jsonl')?.available).toBe(false);
    expect(descriptors.find((descriptor) => descriptor.id === 'jsonl:acme')?.available).toBe(true);

    aggregator.dispose();
  });

  it('keeps a Settings row for a disabled JSONL profile so it can be re-enabled', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-aggregator-'));
    const profileRoot = path.join(tempRoot, 'exports');
    fs.mkdirSync(profileRoot, { recursive: true });

    const aggregator = new HarnessAggregator({
      getConfig: () => ({
        enabled: { 'chat-on-steroids': false, codex: false, jsonl: true, 'jsonl:acme': false },
        roots: {},
        profiles: [{ id: 'acme', name: 'Acme exports', rootPath: profileRoot }],
      }),
      detectHarnesses: () => [],
    });

    const descriptors = await aggregator.listDescriptors();
    expect(descriptors.find((descriptor) => descriptor.id === 'jsonl:acme')).toMatchObject({
      name: 'Acme exports',
      root: profileRoot,
      enabled: false,
      available: false,
      projectCount: 0,
      detail: 'JSON/JSONL export profile — disabled',
    });

    aggregator.dispose();
  });

  it('reports detection-only harnesses without offering a reader or toggle', async () => {
    const aggregator = new HarnessAggregator({
      getConfig: () => ({
        enabled: { 'chat-on-steroids': false, codex: false, jsonl: false },
        roots: {},
        profiles: [],
      }),
      detectHarnesses: () => [
        {
          id: 'gemini',
          name: 'Gemini CLI',
          root: '/tmp/gemini',
          detected: true,
          detail: 'root detected at /tmp/gemini; no reader yet',
        },
      ],
    });

    const descriptors = await aggregator.listDescriptors();
    expect(descriptors.find((descriptor) => descriptor.id === 'gemini')).toMatchObject({
      kind: 'detected',
      available: true,
      projectCount: 0,
      detail: 'root detected at /tmp/gemini; no reader yet',
    });

    aggregator.dispose();
  });

  it('reports the store roots selected by CHAT_ON_STEROIDS_HOME and CODEX_HOME', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-aggregator-'));
    writeChatOnSteroidsFixture(tempRoot);
    const codexRoot = path.join(tempRoot, 'codex-root');
    fs.mkdirSync(path.join(codexRoot, 'sessions'), { recursive: true });

    const previousChatOnSteroids = process.env.CHAT_ON_STEROIDS_HOME;
    const previousCodex = process.env.CODEX_HOME;
    process.env.CHAT_ON_STEROIDS_HOME = tempRoot;
    process.env.CODEX_HOME = codexRoot;

    const aggregator = new HarnessAggregator({
      getConfig: () => ({
        enabled: { codex: true, jsonl: false },
        roots: {},
        profiles: [],
      }),
      detectHarnesses: () => [],
    });

    try {
      const descriptors = await aggregator.listDescriptors();
      expect(descriptors.find((descriptor) => descriptor.id === 'chat-on-steroids')?.root).toBe(
        tempRoot
      );
      expect(descriptors.find((descriptor) => descriptor.id === 'codex')?.root).toBe(codexRoot);
    } finally {
      aggregator.dispose();
      if (previousChatOnSteroids === undefined) {
        delete process.env.CHAT_ON_STEROIDS_HOME;
      } else {
        process.env.CHAT_ON_STEROIDS_HOME = previousChatOnSteroids;
      }
      if (previousCodex === undefined) {
        delete process.env.CODEX_HOME;
      } else {
        process.env.CODEX_HOME = previousCodex;
      }
    }
  });

  it('does not shadow a real adapter with a detection-only row', async () => {
    const aggregator = new HarnessAggregator({
      getConfig: () => ({
        enabled: { 'chat-on-steroids': false, codex: false, jsonl: false },
        roots: {},
        profiles: [],
      }),
      detectHarnesses: () => [
        {
          id: 'gemini',
          name: 'Gemini CLI',
          root: '/tmp/gemini',
          detected: true,
          detail: 'root detected at /tmp/gemini; no reader yet',
        },
      ],
    });

    harnessRegistry.register({
      identity: { id: 'gemini', name: 'Gemini reader', source: 'default' },
      discoverRoot: () => '/tmp/gemini',
      sessionSource: () => ({
        root: '/tmp/gemini',
        projectsDir: '/tmp/gemini/projects',
        todosDir: '/tmp/gemini/todos',
        discovery: { sessionFileExtension: '.jsonl', usesEncodedDirNames: false },
        encoding: { encode: (value: string) => value, decode: (value: string) => value },
      }),
    });

    try {
      const descriptors = await aggregator.listDescriptors();
      const gemini = descriptors.filter((descriptor) => descriptor.id === 'gemini');
      expect(gemini).toHaveLength(1);
      expect(gemini[0]?.kind).toBe('files');
      expect(gemini[0]?.name).toBe('Gemini reader');
    } finally {
      harnessRegistry.reset();
      aggregator.dispose();
    }
  });

  it('describes enabled harnesses for Settings', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-aggregator-'));
    writeChatOnSteroidsFixture(tempRoot);

    const aggregator = aggregatorFor(tempRoot);
    await aggregator.scanProjects();

    const descriptors = await aggregator.listDescriptors();
    const chatOnSteroids = descriptors.find((descriptor) => descriptor.id === 'chat-on-steroids');
    const codex = descriptors.find((descriptor) => descriptor.id === 'codex');
    const claude = descriptors.find((descriptor) => descriptor.id === 'claude');

    expect(chatOnSteroids).toMatchObject({ available: true, projectCount: 1, kind: 'store' });
    expect(codex?.enabled).toBe(false);
    expect(claude?.kind).toBe('files');

    // Row shape is declared by the adapter, not inferred from "has stores":
    // only the JSONL profile container reports `container`, and every row uses
    // a kind the Settings badge can label.
    const byId = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]));
    expect(byId.get('jsonl')?.kind).toBe('container');
    expect(byId.get('jsonl')?.projectCount).toBe(0);
    expect(descriptors.filter((descriptor) => descriptor.kind === 'container').map((d) => d.id)).toEqual([
      'jsonl',
    ]);
    const knownKinds = new Set(['files', 'store', 'container', 'detected']);
    expect(
      descriptors.filter((descriptor) => !knownKinds.has(descriptor.kind)).map((d) => d.id)
    ).toEqual([]);

    aggregator.dispose();
  });
});
