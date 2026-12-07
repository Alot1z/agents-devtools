import { describe, expect, it } from 'vitest';

import { RETIRED_SESSION_NOTICE } from '@main/harness/chatOnSteroidsMigration';
import { firstTextFromParts, normalizeChatOnSteroidsMessages } from '@main/harness/normalize/parts';
import { normalizeToolCall } from '@main/harness/normalize/toolNames';

import type { ParsedMessage } from '@main/types';

const THREAD = 'thread-1';

function parts(...items: unknown[]): string {
  return JSON.stringify(items);
}

function row(seq: number, role: string, value: string, extra: Record<string, unknown> = {}) {
  return {
    seq,
    role,
    parts_json: value,
    metrics_json: null,
    ts: 1_700_000_000_000 + seq,
    attachments_json: null,
    ...extra,
  };
}

function texts(message: ParsedMessage): string[] {
  return message.content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text);
}

describe('normalizeToolCall', () => {
  it('maps a single-path read_files call to Read', () => {
    const result = normalizeToolCall('read_files', { paths: ['/repo/a.ts'] });
    expect(result.name).toBe('Read');
    expect(result.input.file_path).toBe('/repo/a.ts');
    expect(result.input.__originalTool).toBe('read_files');
  });

  it('keeps a multi-path read_files call raw so no path is hidden', () => {
    const result = normalizeToolCall('read_files', { paths: ['/a.ts', '/b.ts'] });
    expect(result.name).toBe('read_files');

    const malformedExtra = normalizeToolCall('read_files', { paths: ['/a.ts', null] });
    expect(malformedExtra.name).toBe('read_files');
  });

  it('keeps write_file raw when content is missing, but maps an empty file body', () => {
    const missingContent = normalizeToolCall('write_file', { path: '/a.ts' });
    expect(missingContent.name).toBe('write_file');

    const emptyContent = normalizeToolCall('write_file', { path: '/a.ts', content: '' });
    expect(emptyContent.name).toBe('Write');
    expect(emptyContent.input.content).toBe('');
  });

  it('maps str_replace with one replacement to Edit', () => {
    const result = normalizeToolCall('str_replace', {
      path: '/repo/a.ts',
      replacements: [{ oldString: 'old', newString: 'new' }],
    });
    expect(result.name).toBe('Edit');
    expect(result.input).toMatchObject({
      file_path: '/repo/a.ts',
      old_string: 'old',
      new_string: 'new',
    });
  });

  it('keeps str_replace with several replacements raw', () => {
    const result = normalizeToolCall('str_replace', {
      path: '/a.ts',
      replacements: [
        { oldString: 'a', newString: 'b' },
        { oldString: 'c', newString: 'd' },
      ],
    });
    expect(result.name).toBe('str_replace');
  });

  it('maps terminal commands to Bash and grep-style search to Grep', () => {
    expect(
      normalizeToolCall('run_terminal_command', { command: 'ls', process_type: 'SYNC' }).name
    ).toBe('Bash');
    expect(normalizeToolCall('code_search', { pattern: 'foo', cwd: '/repo' }).name).toBe('Grep');
    expect(normalizeToolCall('glob', { pattern: '**/*.ts' }).name).toBe('Glob');
  });

  it('maps a single spawn_agents call to Task and keeps multi-agent calls raw', () => {
    const single = normalizeToolCall('spawn_agents', {
      agents: [
        {
          agent_type: 'researcher-web',
          prompt: 'Find the schema',
          name: 'Schema',
        },
      ],
    });
    expect(single.name).toBe('Task');
    expect(single.input).toMatchObject({
      description: 'Schema',
      prompt: 'Find the schema',
      subagent_type: 'researcher-web',
      __originalTool: 'spawn_agents',
    });
    expect(single.input.__originalInput).toEqual({
      agents: [{ agent_type: 'researcher-web', prompt: 'Find the schema', name: 'Schema' }],
    });

    const multiple = normalizeToolCall('spawn_agents', {
      agents: [
        { agent_type: 'researcher-web', prompt: 'one' },
        { agent_type: 'researcher-web', prompt: 'two' },
      ],
    });
    expect(multiple.name).toBe('spawn_agents');
  });

  it('keeps spawn_agents raw when an extra entry is malformed or the prompt is blank', () => {
    const malformedExtra = normalizeToolCall('spawn_agents', {
      agents: [{ agent_type: 'researcher-web', prompt: 'one' }, null],
    });
    expect(malformedExtra.name).toBe('spawn_agents');

    const blankPrompt = normalizeToolCall('spawn_agents', {
      agents: [{ agent_type: 'researcher-web', prompt: '   ' }],
    });
    expect(blankPrompt.name).toBe('spawn_agents');
  });

  it('leaves tools without an exact Claude equivalent untouched', () => {
    expect(normalizeToolCall('suggest_prompts', { prompts: [] }).name).toBe('suggest_prompts');
  });
});

describe('normalizeChatOnSteroidsMessages', () => {
  it('maps reasoning to thinking, tools to tool_use, and emits matching results', () => {
    const messages = normalizeChatOnSteroidsMessages(
      [
        row(1, 'user', parts({ kind: 'text', text: 'Fix the bug' })),
        row(
          2,
          'assistant',
          parts(
            { kind: 'reasoning', text: 'I should read the file' },
            {
              kind: 'tool',
              id: 'call-1',
              toolName: 'read_files',
              input: { paths: ['/repo/a.ts'] },
              status: 'success',
              output: 'file body',
            }
          )
        ),
      ],
      { threadId: THREAD, model: 'test-model', fallbackTimestamp: 1 }
    );

    expect(messages).toHaveLength(3);
    expect(messages[0]?.type).toBe('user');
    expect(messages[0]?.uuid).toBe(`chat-on-steroids-${THREAD}-1`);

    const assistant = messages[1];
    expect(assistant.type).toBe('assistant');
    expect(assistant.content[0]).toMatchObject({
      type: 'thinking',
      thinking: 'I should read the file',
    });
    expect(assistant.content[1]).toMatchObject({ type: 'tool_use', name: 'Read', id: 'call-1' });

    const result = messages[2];
    expect(result.type).toBe('user');
    expect(result.isMeta).toBe(true);
    expect(result.content[0]).toMatchObject({
      type: 'tool_result',
      tool_use_id: 'call-1',
      content: 'file body',
      is_error: false,
    });
  });

  it('normalizes a one-agent spawn_agents part into a Task tool_use with its original input', () => {
    const original = {
      agents: [{ agent_type: 'researcher-web', name: 'Schema', prompt: 'Find the schema' }],
    };
    const messages = normalizeChatOnSteroidsMessages(
      [
        row(
          1,
          'assistant',
          parts({
            kind: 'tool',
            id: 'spawn-1',
            toolName: 'spawn_agents',
            input: original,
            status: 'success',
            output: 'done',
          })
        ),
      ],
      { threadId: THREAD, fallbackTimestamp: 1 }
    );

    expect(messages[0]?.content[0]).toMatchObject({
      type: 'tool_use',
      id: 'spawn-1',
      name: 'Task',
      input: {
        description: 'Schema',
        prompt: 'Find the schema',
        subagent_type: 'researcher-web',
        __originalTool: 'spawn_agents',
        __originalInput: original,
      },
    });

    // The mapped Task keeps the call id, so its result pairs back by id exactly
    // like a native Task result: the card shows the output, not an empty shell.
    const result = messages[1];
    expect(result?.isMeta).toBe(true);
    expect(result?.content[0]).toMatchObject({
      type: 'tool_result',
      tool_use_id: 'spawn-1',
      content: 'done',
      is_error: false,
    });
  });

  it('preserves every per-agent parameter Task has no field for', () => {
    const original = {
      agents: [
        {
          agent_type: 'basher',
          name: 'Tests',
          prompt: 'Run the suite',
          params: { command: 'bun test', timeout_seconds: 60 },
          model: 'sonnet',
        },
      ],
    };
    const mapped = normalizeToolCall('spawn_agents', original);

    expect(mapped.name).toBe('Task');
    expect(mapped.input).toMatchObject({
      description: 'Tests',
      prompt: 'Run the suite',
      subagent_type: 'basher',
      __originalInput: original,
    });
    // `params` and `model` have no Task field with the same meaning, so they
    // stay in the preserved input: nothing is dropped and nothing is renamed
    // into a field it does not mean.
    expect(mapped.input.params).toBeUndefined();
    expect(mapped.input.model).toBeUndefined();
  });

  it('gives finished tools without a status a result, and leaves running tools pending', () => {
    const messages = normalizeChatOnSteroidsMessages(
      [
        row(
          1,
          'assistant',
          parts(
            {
              kind: 'tool',
              id: 'done',
              toolName: 'write_file',
              input: { path: '/a.ts', content: 'x' },
            },
            {
              kind: 'tool',
              id: 'running',
              toolName: 'run_terminal_command',
              input: { command: 'sleep 10' },
              status: 'running',
            }
          )
        ),
      ],
      { threadId: THREAD, fallbackTimestamp: 1 }
    );

    const results = messages.filter((message) => message.isMeta);
    expect(results).toHaveLength(1);
    expect(results[0]?.content[0]).toMatchObject({ tool_use_id: 'done', content: '' });
  });

  it('maps changes to a synthetic FileChanges call with a result', () => {
    const messages = normalizeChatOnSteroidsMessages(
      [
        row(
          1,
          'assistant',
          parts({
            kind: 'changes',
            id: 'changes-1',
            files: [{ path: '/repo/a.ts', status: 'modified', adds: 3, dels: 1 }],
          })
        ),
      ],
      { threadId: THREAD, fallbackTimestamp: 1 }
    );

    expect(messages[0]?.content[0]).toMatchObject({ type: 'tool_use', name: 'FileChanges' });
    expect(messages[1]?.content[0]).toMatchObject({
      type: 'tool_result',
      tool_use_id: 'changes-1',
      content: '/repo/a.ts +3 -1',
    });
  });

  it('maps usage without double-counting cached input tokens', () => {
    const messages = normalizeChatOnSteroidsMessages(
      [
        row(1, 'assistant', parts({ kind: 'text', text: 'answer' }), {
          metrics_json: JSON.stringify({
            usage: { inputTokens: 100, cachedInputTokens: 40, outputTokens: 20, totalTokens: 120 },
          }),
        }),
      ],
      { threadId: THREAD, fallbackTimestamp: 1 }
    );

    expect(messages[0]?.usage).toEqual({
      input_tokens: 60,
      output_tokens: 20,
      cache_read_input_tokens: 40,
    });
  });

  it('turns notices into system messages, drops ads, and keeps attachments visible', () => {
    const messages = normalizeChatOnSteroidsMessages(
      [
        row(1, 'assistant', parts({ kind: 'notice', text: 'turn-resumed' })),
        row(2, 'assistant', parts({ kind: 'ad', ad: { title: 'sponsor' } })),
        row(3, 'user', parts({ kind: 'text', text: 'look' }), {
          attachments_json: JSON.stringify([{ name: 'shot.png' }]),
        }),
      ],
      { threadId: THREAD, fallbackTimestamp: 1 }
    );

    expect(messages.map((message) => message.type)).toEqual(['system', 'user']);
    expect(texts(messages[1])).toContain('[attached: shot.png]');
  });

  it('keeps notices from a row that also has text and tool content', () => {
    const messages = normalizeChatOnSteroidsMessages(
      [
        row(
          1,
          'assistant',
          parts(
            { kind: 'text', text: 'answer' },
            { kind: 'notice', text: RETIRED_SESSION_NOTICE },
            { kind: 'tool', id: 'call-1', toolName: 'glob', input: { pattern: '**/*.ts' } }
          )
        ),
      ],
      { threadId: THREAD, fallbackTimestamp: 1 }
    );

    expect(messages.map((message) => message.type)).toEqual(['assistant', 'user', 'system']);
    expect(messages[0]?.content[0]).toMatchObject({ type: 'text', text: 'answer' });
    expect(messages[2]?.content[0]).toMatchObject({
      type: 'text',
      text: 'session-ended',
    });
  });

  it('extracts the first user text for list previews', () => {
    expect(
      firstTextFromParts(parts({ kind: 'reasoning', text: 'hm' }, { kind: 'text', text: 'hello' }))
    ).toBe('hello');
    expect(firstTextFromParts('not json')).toBeUndefined();
  });
});
