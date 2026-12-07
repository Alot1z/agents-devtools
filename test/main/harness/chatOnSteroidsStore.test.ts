import { DatabaseSync } from 'node:sqlite';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import { RETIRED_HOME_ENV } from '@main/harness/chatOnSteroidsMigration';
import { ChatOnSteroidsStore } from '@main/harness/stores/ChatOnSteroidsStore';

const DIR_NAME = 'fixture-project-11111111-2222-3333-4444-555555555555';

let tempRoot: string | null = null;

function buildFixture(): string {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-on-steroids-store-'));
  const projectDir = path.join(tempRoot, 'projects', DIR_NAME);
  fs.mkdirSync(projectDir, { recursive: true });

  const db = new DatabaseSync(path.join(projectDir, 'desktop-v2.db'));
  db.exec(`
    CREATE TABLE projects (
      id TEXT PRIMARY KEY,
      root_path TEXT,
      default_branch TEXT,
      created_at INTEGER
    );
    -- Deliberately no "branch" column: the store must tolerate older schemas.
    CREATE TABLE threads (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      project_path TEXT,
      title TEXT,
      status TEXT,
      harness_id TEXT,
      model TEXT,
      created_at INTEGER,
      updated_at INTEGER,
      turn_state TEXT,
      coordinator INTEGER
    );
    CREATE TABLE messages (
      seq INTEGER,
      thread_id TEXT,
      request_id TEXT,
      input_id TEXT,
      role TEXT,
      parts_json TEXT,
      attachments_json TEXT,
      metrics_json TEXT,
      ts INTEGER,
      steering TEXT,
      origin TEXT,
      PRIMARY KEY (thread_id, seq)
    );
  `);

  const createdAt = 1_700_000_000_000;
  db.prepare('INSERT INTO projects VALUES (?, ?, ?, ?)').run(
    'p1',
    path.join(tempRoot, 'repo'),
    'main',
    createdAt
  );
  db.prepare(
    `INSERT INTO threads
       (id, project_id, project_path, title, status, harness_id, model, created_at, updated_at, turn_state, coordinator)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'thread-alpha',
    'p1',
    path.join(tempRoot, 'repo'),
    'Fixture thread',
    'open',
    'legacy-harness',
    'test/model',
    createdAt,
    createdAt + 5000,
    'idle',
    1
  );

  const insert = db.prepare(
    `INSERT INTO messages (seq, thread_id, role, parts_json, metrics_json, ts)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  insert.run(
    1,
    'thread-alpha',
    'user',
    JSON.stringify([{ kind: 'text', text: 'Please fix the parser' }]),
    null,
    createdAt
  );
  insert.run(
    2,
    'thread-alpha',
    'assistant',
    JSON.stringify([
      { kind: 'reasoning', text: 'Reading the parser first' },
      {
        kind: 'tool',
        id: 'call-1',
        toolName: 'read_files',
        input: { paths: ['/repo/parser.ts'] },
        status: 'success',
        output: 'export function parse() {}',
      },
    ]),
    JSON.stringify({
      usage: { inputTokens: 120, cachedInputTokens: 20, outputTokens: 40 },
    }),
    createdAt + 1000
  );
  insert.run(
    3,
    'thread-alpha',
    'assistant',
    JSON.stringify([
      {
        kind: 'changes',
        id: 'changes-1',
        files: [{ path: 'parser.ts', status: 'modified', adds: 2, dels: 1 }],
      },
    ]),
    null,
    createdAt + 2000
  );
  insert.run(
    4,
    'thread-alpha',
    'user',
    JSON.stringify([{ kind: 'ad', ad: { title: 'sponsor' } }]),
    null,
    createdAt + 3000
  );

  db.close();
  return tempRoot;
}

afterEach(() => {
  if (tempRoot) {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    tempRoot = null;
  }
});

describe('ChatOnSteroidsStore', () => {
  it('uses CHAT_ON_STEROIDS_HOME before the retired home variable', () => {
    const root = buildFixture();
    const previousBranded = process.env.CHAT_ON_STEROIDS_HOME;
    const previousRetired = process.env[RETIRED_HOME_ENV];
    process.env.CHAT_ON_STEROIDS_HOME = root;
    process.env[RETIRED_HOME_ENV] = path.join(os.tmpdir(), 'retired-chat-on-steroids-root');

    try {
      const store = new ChatOnSteroidsStore();
      expect(store.root).toBe(root);
      expect(store.displayName).toBe('Chat On Steroids');
      store.dispose();
    } finally {
      if (previousBranded === undefined) {
        delete process.env.CHAT_ON_STEROIDS_HOME;
      } else {
        process.env.CHAT_ON_STEROIDS_HOME = previousBranded;
      }
      if (previousRetired === undefined) {
        delete process.env[RETIRED_HOME_ENV];
      } else {
        process.env[RETIRED_HOME_ENV] = previousRetired;
      }
    }
  });

  it('reports the project from its database directory and row', async () => {
    const root = buildFixture();
    const store = new ChatOnSteroidsStore({ rootPath: root });

    expect(await store.isAvailable()).toBe(true);
    const projects = await store.listProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({
      id: DIR_NAME,
      name: 'repo',
      path: path.join(root, 'repo'),
    });

    store.dispose();
  });

  it('lists threads as sessions, hiding empty containers', async () => {
    const root = buildFixture();
    const store = new ChatOnSteroidsStore({ rootPath: root });

    const sessions = await store.listSessions(DIR_NAME);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      id: 'thread-alpha',
      messageCount: 4,
      model: 'test/model',
      hasSubagents: true,
      firstMessage: 'Please fix the parser',
    });

    store.dispose();
  });

  it('normalises tool calls, thinking and tool results for the renderer', async () => {
    const root = buildFixture();
    const store = new ChatOnSteroidsStore({ rootPath: root });

    const messages = await store.readMessages(DIR_NAME, 'thread-alpha');
    expect(messages[0]?.type).toBe('user');

    const assistant = messages[1];
    expect(assistant.type).toBe('assistant');
    expect(assistant.content.some((block) => block.type === 'thinking')).toBe(true);
    expect(assistant.content).toContainEqual(
      expect.objectContaining({ type: 'tool_use', name: 'Read', id: 'call-1' })
    );
    expect(assistant.usage).toEqual({
      input_tokens: 100,
      output_tokens: 40,
      cache_read_input_tokens: 20,
    });

    const toolResult = messages[2];
    expect(toolResult.content[0]).toMatchObject({
      type: 'tool_result',
      tool_use_id: 'call-1',
      content: 'export function parse() {}',
    });

    const changes = messages.find((message) =>
      message.content.some((block) => block.type === 'tool_use' && block.name === 'FileChanges')
    );
    expect(changes).toBeDefined();

    // The ad-only row produced no message.
    expect(messages).toHaveLength(5);

    store.dispose();
  });

  it('reads sessions whose schema omits optional thread and message columns', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-on-steroids-store-old-'));
    const projectDir = path.join(tempRoot, 'projects', DIR_NAME);
    fs.mkdirSync(projectDir, { recursive: true });
    const db = new DatabaseSync(path.join(projectDir, 'desktop-v2.db'));
    db.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, root_path TEXT, created_at INTEGER);
      -- No model, branch or created_at: an older thread schema.
      CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT, updated_at INTEGER);
      -- No metrics_json, ts or attachments_json: an older message schema.
      CREATE TABLE messages (seq INTEGER, thread_id TEXT, role TEXT, parts_json TEXT);
    `);
    const createdAt = 1_700_000_000_000;
    db.prepare('INSERT INTO projects VALUES (?, ?, ?)').run('p1', path.join(tempRoot, 'repo'), createdAt);
    db.prepare('INSERT INTO threads VALUES (?, ?, ?)').run('thread-old', 'Old thread', createdAt);
    db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?)').run(
      1,
      'thread-old',
      'user',
      JSON.stringify([{ kind: 'text', text: 'legacy question' }])
    );
    db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?)').run(
      2,
      'thread-old',
      'assistant',
      JSON.stringify([{ kind: 'text', text: 'legacy answer' }])
    );
    db.close();

    const store = new ChatOnSteroidsStore({ rootPath: tempRoot });
    const sessions = await store.listSessions(DIR_NAME);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ id: 'thread-old', messageCount: 2 });

    const messages = await store.readMessages(DIR_NAME, 'thread-old');
    expect(messages).toHaveLength(2);
    expect(messages.map((message) => message.type)).toEqual(['user', 'assistant']);
    expect(messages[1].usage).toBeUndefined();

    store.dispose();
  });

  it('fingerprints by database state and message count', async () => {
    const root = buildFixture();
    const store = new ChatOnSteroidsStore({ rootPath: root });

    const fingerprint = await store.fingerprint(DIR_NAME, 'thread-alpha');
    expect(fingerprint).toContain('|4|4');

    store.dispose();
  });

  it('degrades to empty for a corrupt database instead of throwing', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-on-steroids-store-corrupt-'));
    const projectDir = path.join(tempRoot, 'projects', DIR_NAME);
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'desktop-v2.db'), 'not a sqlite database');

    const store = new ChatOnSteroidsStore({ rootPath: tempRoot });
    expect(await store.isAvailable()).toBe(true);
    expect(await store.listSessions(DIR_NAME)).toEqual([]);
    expect(await store.readMessages(DIR_NAME, 'thread-alpha')).toEqual([]);
    expect(await store.hasProject(DIR_NAME)).toBe(true);

    store.dispose();
  });

  it('degrades to empty for a missing root instead of throwing', async () => {
    const store = new ChatOnSteroidsStore({ rootPath: path.join(os.tmpdir(), 'chat-on-steroids-missing-root') });
    expect(await store.isAvailable()).toBe(false);
    expect(await store.listProjects()).toEqual([]);
    expect(await store.listSessions('nope')).toEqual([]);
    expect(await store.readMessages('nope', 'nope')).toEqual([]);
    expect(await store.hasProject('nope')).toBe(false);
    store.dispose();
  });
});
