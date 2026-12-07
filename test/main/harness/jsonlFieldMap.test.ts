import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import { parseJsonlFile } from '@main/utils/jsonl';
import { HarnessAggregator } from '@main/services/discovery/HarnessAggregator';
import { JsonlExportStore } from '@main/harness/stores/JsonlExportStore';

import type { HarnessJsonlProfile } from '@main/harness';

let tempRoot: string | null = null;

function makeRoot(prefix: string): string {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return tempRoot;
}

afterEach(() => {
  if (tempRoot) {
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    tempRoot = null;
  }
});

describe('declarative JSON/JSONL profiles', () => {
  it('reads a single-JSON-session-per-file format through a field map', async () => {
    const root = makeRoot('jsonl-map-json-');
    fs.writeFileSync(
      path.join(root, 'alpha.json'),
      JSON.stringify({
        project: { id: 'alpha', name: 'Alpha Export' },
        session: { id: 'session-alpha', title: 'Alpha thread' },
        turns: [
          {
            id: 'turn-1',
            at: '2026-01-02T03:04:05.000Z',
            author: 'human',
            body: 'Hello Alpha',
          },
          {
            id: 'turn-2',
            at: '2026-01-02T03:04:06.000Z',
            author: 'agent',
            body: 'Looking it up',
            tool: {
              id: 'tool-1',
              name: 'lookup',
              input: { q: 'alpha' },
              output: 'found it',
            },
          },
          // Missing role/text/tool fields: skipped without dropping the file.
          { id: 'broken-turn' },
        ],
      }),
      'utf8'
    );

    const profile: HarnessJsonlProfile = {
      id: 'acme',
      name: 'Acme exports',
      rootPath: root,
      format: 'json',
      recordsPath: 'turns',
      fieldMap: {
        projectId: 'project.id',
        projectName: 'project.name',
        sessionId: 'session.id',
        sessionTitle: 'session.title',
        timestamp: 'at',
        role: 'author',
        text: 'body',
        uuid: 'id',
        toolName: 'tool.name',
        toolInput: 'tool.input',
        toolOutput: 'tool.output',
        toolCallId: 'tool.id',
        roleMap: { human: 'user', agent: 'assistant' },
      },
    };
    const store = new JsonlExportStore(profile);

    const projects = await store.listProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]?.name).toBe('Alpha Export');

    const sessions = await store.listSessions(projects[0].id);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      title: 'Alpha thread',
      firstMessage: 'Hello Alpha',
      messageCount: 3,
    });
    // sessionId is the mapped id even though grouping stays one-file-per-session.
    expect(sessions[0].id).toMatch(/^session-alpha-/);

    const messages = await store.readMessages(projects[0].id, sessions[0].id);
    expect(messages.map((message) => message.type)).toEqual(['user', 'assistant', 'user']);
    expect(messages[0]?.timestamp.toISOString()).toBe('2026-01-02T03:04:05.000Z');
    expect(messages[0]?.content).toContainEqual({ type: 'text', text: 'Hello Alpha' });
    expect(messages[1]?.toolCalls[0]).toMatchObject({
      id: 'tool-1',
      name: 'lookup',
      input: { q: 'alpha' },
    });
    expect(messages[2]?.toolResults[0]).toMatchObject({
      toolUseId: 'tool-1',
      content: 'found it',
    });
    expect(messages[1]?.parentUuid).toBe(messages[0]?.uuid);

    store.dispose();
  });

  it('groups JSONL records by a session field across files with non-Claude keys', async () => {
    const root = makeRoot('jsonl-map-lines-');
    fs.writeFileSync(
      path.join(root, 'part-1.jsonl'),
      [
        JSON.stringify({
          id: 'b1',
          meta: { project: 'beta-proj', projectName: 'Beta Project', thread: 'thread-9' },
          ts: '2026-01-01T10:00:00.000Z',
          speaker: 'human',
          message: { text: 'Beta question' },
        }),
        // Valid JSON, but no role and no text: record-level skip.
        JSON.stringify({ id: 'b-skip', meta: { project: 'beta-proj', thread: 'thread-9' } }),
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(root, 'part-2.jsonl'),
      [
        'this is not json',
        JSON.stringify({
          id: 'b2',
          meta: { project: 'beta-proj', projectName: 'Beta Project', thread: 'thread-9' },
          ts: 1770000000000,
          speaker: 'agent',
          message: { text: 'Beta answer' },
          tool: { id: 'tool-b2', name: 'search', input: { q: 'beta' }, output: 'beta result' },
        }),
      ].join('\n'),
      'utf8'
    );

    const profile: HarnessJsonlProfile = {
      id: 'beta',
      name: 'Beta exports',
      rootPath: root,
      format: 'jsonl',
      sessionGrouping: 'field',
      fieldMap: {
        projectId: 'meta.project',
        projectName: 'meta.projectName',
        sessionId: 'meta.thread',
        timestamp: 'ts',
        role: 'speaker',
        text: 'message.text',
        uuid: 'id',
        toolName: 'tool.name',
        toolInput: 'tool.input',
        toolOutput: 'tool.output',
        toolCallId: 'tool.id',
        roleMap: { human: 'user', agent: 'assistant' },
      },
    };
    const store = new JsonlExportStore(profile);

    const projects = await store.listProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]?.name).toBe('Beta Project');

    const sessions = await store.listSessions(projects[0].id);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      firstMessage: 'Beta question',
      messageCount: 3,
    });

    const messages = await store.readMessages(projects[0].id, sessions[0].id);
    expect(messages).toHaveLength(3);
    expect(messages[0]?.content).toContainEqual({ type: 'text', text: 'Beta question' });
    expect(messages[1]?.content).toContainEqual({ type: 'text', text: 'Beta answer' });
    expect(messages[1]?.timestamp.getTime()).toBe(1770000000000);
    expect(messages[1]?.toolCalls[0]).toMatchObject({ name: 'search', input: { q: 'beta' } });
    expect(messages[2]?.toolResults[0]).toMatchObject({
      toolUseId: 'tool-b2',
      content: 'beta result',
    });

    store.dispose();
  });

  it('maps text arrays, toolCalls arrays and a missing timestamp per record', async () => {
    const root = makeRoot('jsonl-map-arrays-');
    fs.writeFileSync(
      path.join(root, 'arrays.json'),
      JSON.stringify({
        project: { id: 'arrays', name: 'Arrays' },
        session: { id: 'arrays-session', title: 'Array session' },
        turns: [
          { id: 'a1', at: '2026-05-01T00:00:00.000Z', author: 'human', body: ['first line', 'second line'] },
          {
            id: 'a2',
            author: 'agent',
            body: [{ text: 'tool answer' }],
            toolCalls: [
              { id: 'c1', name: 'first-tool', input: { n: 1 } },
              { id: 'c2', name: 'second-tool', input: { n: 2 } },
            ],
          },
        ],
      }),
      'utf8'
    );

    const store = new JsonlExportStore({
      id: 'arrays',
      name: 'Arrays',
      rootPath: root,
      format: 'json',
      recordsPath: 'turns',
      fieldMap: {
        projectId: 'project.id',
        projectName: 'project.name',
        sessionId: 'session.id',
        sessionTitle: 'session.title',
        timestamp: 'at',
        role: 'author',
        text: 'body',
        uuid: 'id',
        toolCalls: 'toolCalls',
        roleMap: { human: 'user', agent: 'assistant' },
      },
    });

    const projects = await store.listProjects();
    const sessions = await store.listSessions(projects[0].id);
    const messages = await store.readMessages(projects[0].id, sessions[0].id);

    expect(messages[0].content).toContainEqual({ type: 'text', text: 'first line\nsecond line' });
    expect(messages[1].toolCalls.map((call) => call.name)).toEqual(['first-tool', 'second-tool']);
    // No timestamp on the second turn: it falls back to the first record.
    expect(messages[1].timestamp.toISOString()).toBe('2026-05-01T00:00:00.000Z');

    store.dispose();
  });

  it('keeps file-grouped sessions distinct when two files map the same sessionId', async () => {
    const root = makeRoot('jsonl-map-file-collision-');
    const line = (body: string): string =>
      JSON.stringify({ thread: 'shared', speaker: 'human', body }) + '\n';
    fs.writeFileSync(path.join(root, 'a.jsonl'), line('from a'), 'utf8');
    fs.writeFileSync(path.join(root, 'b.jsonl'), line('from b'), 'utf8');

    const store = new JsonlExportStore({
      id: 'collision',
      name: 'Collision',
      rootPath: root,
      format: 'jsonl',
      fieldMap: { sessionId: 'thread', role: 'speaker', text: 'body' },
    });

    const projects = await store.listProjects();
    const sessions = await store.listSessions(projects[0].id);
    const ids = sessions.map((session) => session.id);

    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    const byText = new Map(sessions.map((session) => [session.firstMessage, session.id]));
    const first = byText.get('from a');
    const second = byText.get('from b');
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect((await store.readMessages(projects[0].id, first!))[0].content).toContainEqual({
      type: 'text',
      text: 'from a',
    });
    expect((await store.readMessages(projects[0].id, second!))[0].content).toContainEqual({
      type: 'text',
      text: 'from b',
    });

    store.dispose();
  });

  it('degrades to empty for a missing profile root', async () => {
    const store = new JsonlExportStore({
      id: 'missing',
      name: 'Missing',
      rootPath: path.join(os.tmpdir(), 'jsonl-profile-does-not-exist'),
      format: 'jsonl',
      fieldMap: { role: 'role', text: 'text' },
    });
    expect(await store.isAvailable()).toBe(false);
    expect(await store.listProjects()).toEqual([]);
    expect(await store.readMessages('anything', 'anything')).toEqual([]);
    store.dispose();
  });

  it('routes mapped profiles through the aggregator like native stores', async () => {
    const root = makeRoot('jsonl-map-aggregator-');
    fs.writeFileSync(
      path.join(root, 'only.jsonl'),
      JSON.stringify({
        id: 'one',
        thread: 'agg-thread',
        when: '2026-04-01T00:00:00.000Z',
        who: 'human',
        words: 'Aggregator question',
      }),
      'utf8'
    );

    const aggregator = new HarnessAggregator({
      getConfig: () => ({
        enabled: { 'chat-on-steroids': false, codex: false, jsonl: true },
        roots: {},
        profiles: [
          {
            id: 'agg',
            name: 'Aggregator export',
            rootPath: root,
            format: 'jsonl',
            fieldMap: {
              sessionId: 'thread',
              timestamp: 'when',
              role: 'who',
              text: 'words',
              uuid: 'id',
              roleMap: { human: 'user' },
            },
          },
        ],
      }),
    });

    const projects = await aggregator.scanProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]?.harness).toBe('jsonl:agg');
    expect(projects[0]?.sessions).toHaveLength(1);

    const messages = await aggregator.readMessages(
      projects[0].id,
      projects[0].sessions[0]
    );
    expect(messages[0]?.content).toContainEqual({ type: 'text', text: 'Aggregator question' });

    aggregator.dispose();
  });

  it('keeps Claude-shaped JSONL on the original parser path', async () => {
    const root = makeRoot('jsonl-map-claude-');
    const file = path.join(root, 'legacy.jsonl');
    fs.writeFileSync(
      file,
      [
        JSON.stringify({
          type: 'user',
          uuid: 'u1',
          timestamp: '2026-01-01T00:00:00.000Z',
          message: { role: 'user', content: 'hello world' },
          isMeta: false,
        }),
        JSON.stringify({
          type: 'assistant',
          uuid: 'a1',
          timestamp: '2026-01-01T00:00:01.000Z',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'hello back' }],
            usage: { input_tokens: 1, output_tokens: 2 },
            model: 'test-model',
          },
        }),
      ].join('\n') + '\n',
      'utf8'
    );

    const store = new JsonlExportStore({ id: 'legacy', name: 'Legacy', rootPath: root });
    const projects = await store.listProjects();
    const sessions = await store.listSessions(projects[0].id);
    const messages = await store.readMessages(projects[0].id, sessions[0].id);

    expect(messages).toEqual(await parseJsonlFile(file));
    expect(sessions[0]?.messageCount).toBe(2);
    expect(sessions[0]?.firstMessage).toBe('hello world');

    store.dispose();
  });

  it('keeps the legacy filename title fallback without the extension', async () => {
    const root = makeRoot('jsonl-map-no-user-');
    const file = path.join(root, 'no-user.jsonl');
    fs.writeFileSync(
      file,
      JSON.stringify({
        type: 'assistant',
        uuid: 'a1',
        timestamp: '2026-01-01T00:00:00.000Z',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'assistant only' }],
          usage: { input_tokens: 1, output_tokens: 2 },
          model: 'test-model',
        },
      }) + '\n',
      'utf8'
    );

    const store = new JsonlExportStore({ id: 'legacy', name: 'Legacy', rootPath: root });
    const projects = await store.listProjects();
    const sessions = await store.listSessions(projects[0].id);

    expect(sessions[0]?.title).toBe('no-user');
    expect(sessions[0]?.firstMessage).toBeUndefined();

    store.dispose();
  });
});