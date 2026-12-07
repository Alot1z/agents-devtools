import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import { CodexAdapter } from '@main/harness';
import { CodexStore } from '@main/harness/stores/CodexStore';

let tempRoot: string | null = null;

const CWD = path.resolve(os.tmpdir(), 'codex-fixture-project');
const ROLLOUT = 'rollout-2026-01-02T03-04-05-fixture.jsonl';

function line(type: string, payload: Record<string, unknown>): string {
  return JSON.stringify({ timestamp: '2026-01-02T03:04:05.000Z', type, payload });
}

function buildFixture(): string {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-store-'));
  const dayDir = path.join(tempRoot, 'sessions', '2026', '01', '02');
  fs.mkdirSync(dayDir, { recursive: true });
  fs.writeFileSync(
    path.join(dayDir, ROLLOUT),
    [
      line('session_meta', { id: 'sess-fixture', timestamp: '2026-01-02T03:04:05.000Z', cwd: CWD }),
      line('turn_context', { cwd: CWD, model: 'gpt-test' }),
      line('response_item', {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: 'Run the tests' }],
      }),
      line('response_item', {
        type: 'reasoning',
        summary: [{ text: 'I should run them' }],
      }),
      line('response_item', {
        type: 'function_call',
        name: 'run_terminal_command',
        arguments: JSON.stringify({ command: 'npm test' }),
        call_id: 'call-9',
      }),
      line('response_item', {
        type: 'function_call_output',
        call_id: 'call-9',
        output: 'all tests passed',
      }),
      line('event_msg', { type: 'ignored' }),
    ].join('\n'),
    'utf8'
  );
  return tempRoot;
}

afterEach(() => {
  if (tempRoot) {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    tempRoot = null;
  }
});

describe('CodexStore', () => {
  it('builds its store from the adapter root override and CODEX_HOME', () => {
    const root = buildFixture();
    const adapter = new CodexAdapter();
    const stores = adapter.createStores({ rootPath: root, profiles: [] });
    expect(stores).toHaveLength(1);
    expect(stores[0]?.root).toBe(root);
    stores[0]?.dispose();

    const previous = process.env.CODEX_HOME;
    process.env.CODEX_HOME = root;
    try {
      const fromEnv = adapter.createStores({ rootPath: null, profiles: [] });
      expect(fromEnv[0]?.root).toBe(root);
      fromEnv[0]?.dispose();
    } finally {
      if (previous === undefined) {
        delete process.env.CODEX_HOME;
      } else {
        process.env.CODEX_HOME = previous;
      }
    }
  });

  it('groups date-sharded rollouts into projects by recorded cwd', async () => {
    const root = buildFixture();
    const store = new CodexStore({ rootPath: root });

    const projects = await store.listProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]?.path).toBe(CWD);
    expect(projects[0]?.id.startsWith('codex-')).toBe(true);

    const sessions = await store.listSessions(projects[0]!.id);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      id: 'sess-fixture',
      messageCount: 4,
      firstMessage: 'Run the tests',
      model: 'gpt-test',
    });

    store.dispose();
  });

  it('normalises rollout entries to the shared message shape', async () => {
    const root = buildFixture();
    const store = new CodexStore({ rootPath: root });
    const projectId = (await store.listProjects())[0]!.id;

    const messages = await store.readMessages(projectId, 'sess-fixture');
    expect(messages.map((message) => message.type)).toEqual([
      'user',
      'assistant',
      'assistant',
      'user',
    ]);

    const thinking = messages[1]!;
    expect(thinking.content[0]).toMatchObject({ type: 'thinking', thinking: 'I should run them' });

    const call = messages[2]!;
    expect(call.content[0]).toMatchObject({ type: 'tool_use', name: 'Bash', id: 'call-9' });

    const result = messages[3]!;
    expect(result.isMeta).toBe(true);
    expect(result.content[0]).toMatchObject({
      type: 'tool_result',
      tool_use_id: 'call-9',
      content: 'all tests passed',
    });

    store.dispose();
  });

  it('reports change tokens and fingerprints per project', async () => {
    const root = buildFixture();
    const store = new CodexStore({ rootPath: root });
    const projectId = (await store.listProjects())[0]!.id;

    const tokens = await store.listChangeTokens();
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.projectId).toBe(projectId);

    expect(await store.fingerprint(projectId, 'sess-fixture')).toBeTruthy();
    expect(await store.hasProject(projectId)).toBe(true);
    expect(await store.hasProject('codex-unknown')).toBe(false);

    store.dispose();
  });

  it('degrades to empty when the sessions tree is missing', async () => {
    const store = new CodexStore({ rootPath: path.join(os.tmpdir(), 'codex-missing-root') });
    expect(await store.isAvailable()).toBe(false);
    expect(await store.listProjects()).toEqual([]);
    expect(await store.listSessions('nope')).toEqual([]);
    expect(await store.listChangeTokens()).toEqual([]);
    store.dispose();
  });
});
