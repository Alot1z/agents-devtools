import * as os from 'os';
import * as path from 'path';

import { describe, expect, it } from 'vitest';

import { validateConfigUpdatePayload } from '../../../src/main/ipc/configValidation';

describe('harness profile field maps', () => {
  const root = path.join(os.tmpdir(), 'export-root');

  it('accepts a declarative JSONL profile and preserves its field map', () => {
    const result = validateConfigUpdatePayload('harnesses', {
      profiles: [
        {
          id: 'acme',
          name: 'Acme',
          rootPath: root,
          format: 'jsonl',
          sessionGrouping: 'field',
          fieldMap: {
            projectId: 'meta.project',
            sessionId: 'meta.thread',
            timestamp: 'ts',
            role: 'speaker',
            text: 'message.text',
            toolName: 'tool.name',
            toolInput: 'tool.input',
            toolOutput: 'tool.output',
            roleMap: { human: 'user', agent: 'assistant' },
          },
        },
      ],
    });

    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.data.profiles?.[0]).toMatchObject({
        id: 'acme',
        format: 'jsonl',
        sessionGrouping: 'field',
        fieldMap: {
          projectId: 'meta.project',
          sessionId: 'meta.thread',
          text: 'message.text',
          roleMap: { human: 'user', agent: 'assistant' },
        },
      });
    }
  });

  it('accepts a JSON profile with a records path', () => {
    const result = validateConfigUpdatePayload('harnesses', {
      profiles: [
        {
          id: 'single',
          name: 'Single JSON',
          rootPath: root,
          format: 'json',
          recordsPath: 'turns',
          fieldMap: { role: 'author', text: 'body' },
        },
      ],
    });
    expect(result.valid).toBe(true);
  });

  it('rejects custom formats without a field map', () => {
    const result = validateConfigUpdatePayload('harnesses', {
      profiles: [{ id: 'empty', name: 'Empty', rootPath: root, format: 'jsonl' }],
    });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toContain('fieldMap');
    }
  });

  it('rejects a JSON profile without a records path', () => {
    const result = validateConfigUpdatePayload('harnesses', {
      profiles: [
        {
          id: 'no-path',
          name: 'No path',
          rootPath: root,
          format: 'json',
          fieldMap: { role: 'author', text: 'body' },
        },
      ],
    });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toContain('recordsPath');
    }
  });

  it('rejects claude format combined with a field map', () => {
    const result = validateConfigUpdatePayload('harnesses', {
      profiles: [
        {
          id: 'contradiction',
          name: 'Contradiction',
          rootPath: root,
          format: 'claude',
          fieldMap: { role: 'author', text: 'body' },
        },
      ],
    });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toContain('cannot use a fieldMap');
    }
  });

  it('rejects field grouping without a session id path', () => {
    const result = validateConfigUpdatePayload('harnesses', {
      profiles: [
        {
          id: 'no-session',
          name: 'No session',
          rootPath: root,
          format: 'jsonl',
          sessionGrouping: 'field',
          fieldMap: { role: 'author', text: 'body' },
        },
      ],
    });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toContain('sessionId');
    }
  });
});

describe('configValidation', () => {
  it('accepts valid general updates', () => {
    const result = validateConfigUpdatePayload('general', {
      theme: 'system',
      launchAtLogin: true,
    });

    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.section).toBe('general');
      expect(result.data).toEqual({
        theme: 'system',
        launchAtLogin: true,
      });
    }
  });

  it('accepts general.autoExpandAIGroups boolean toggle', () => {
    const resultOn = validateConfigUpdatePayload('general', { autoExpandAIGroups: true });
    expect(resultOn.valid).toBe(true);
    if (resultOn.valid) {
      expect(resultOn.data).toEqual({ autoExpandAIGroups: true });
    }

    const resultOff = validateConfigUpdatePayload('general', { autoExpandAIGroups: false });
    expect(resultOff.valid).toBe(true);
    if (resultOff.valid) {
      expect(resultOff.data).toEqual({ autoExpandAIGroups: false });
    }
  });

  it('rejects non-boolean general.autoExpandAIGroups', () => {
    const result = validateConfigUpdatePayload('general', { autoExpandAIGroups: 'yes' });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toContain('boolean');
    }
  });

  it('accepts absolute general.claudeRootPath updates', () => {
    const result = validateConfigUpdatePayload('general', {
      claudeRootPath: '/Users/test/.claude',
    });

    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.section).toBe('general');
      expect(result.data).toEqual({
        claudeRootPath: path.resolve('/Users/test/.claude'),
      });
    }
  });

  it('rejects relative general.claudeRootPath updates', () => {
    const result = validateConfigUpdatePayload('general', {
      claudeRootPath: '.claude',
    });

    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toContain('absolute path');
    }
  });

  it('rejects invalid section names', () => {
    const result = validateConfigUpdatePayload('invalid-section', { theme: 'dark' });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toContain('Section must be one of');
    }
  });

  it('rejects unknown notification keys', () => {
    const result = validateConfigUpdatePayload('notifications', { unknownField: true });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toContain('not supported');
    }
  });

  it('accepts valid notifications.triggers payload', () => {
    const result = validateConfigUpdatePayload('notifications', {
      triggers: [
        {
          id: 'trigger-1',
          name: 'test',
          enabled: true,
          contentType: 'tool_result',
          mode: 'error_status',
          requireError: true,
        },
      ],
    });
    expect(result.valid).toBe(true);
  });

  it('rejects invalid notifications.triggers payload', () => {
    const result = validateConfigUpdatePayload('notifications', {
      triggers: [{ id: 'missing-required-fields' }],
    });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toContain('valid trigger');
    }
  });

  it('rejects out-of-range snoozeMinutes', () => {
    const result = validateConfigUpdatePayload('notifications', { snoozeMinutes: 0 });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.error).toContain('between 1 and');
    }
  });

  it('accepts valid display updates', () => {
    const result = validateConfigUpdatePayload('display', {
      compactMode: true,
      syntaxHighlighting: false,
    });

    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.section).toBe('display');
      expect(result.data).toEqual({
        compactMode: true,
        syntaxHighlighting: false,
      });
    }
  });
});
