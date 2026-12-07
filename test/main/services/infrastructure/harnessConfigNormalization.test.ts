import * as os from 'os';
import * as path from 'path';

import { describe, expect, it } from 'vitest';

import { normalizeHarnessesConfig } from '../../../../src/main/services/infrastructure/configNormalization';

describe('harness profile normalization', () => {
  it('preserves format, grouping and every field map path across a config reload', () => {
    const root = path.join(os.tmpdir(), 'acme-export');
    const normalized = normalizeHarnessesConfig({
      profiles: [
        {
          id: 'acme',
          name: 'Acme',
          rootPath: root,
          format: 'json',
          recordsPath: 'turns',
          sessionGrouping: 'field',
          fieldMap: {
            projectId: 'project.id',
            projectName: 'project.name',
            sessionId: 'thread',
            sessionTitle: 'title',
            timestamp: 'at',
            role: 'speaker',
            text: 'body',
            toolName: 'tool.name',
            toolInput: 'tool.input',
            toolOutput: 'tool.output',
            roleMap: { human: 'user', agent: 'assistant' },
          },
        },
      ],
    });

    expect(normalized.profiles).toHaveLength(1);
    expect(normalized.profiles[0]).toMatchObject({
      id: 'acme',
      format: 'json',
      recordsPath: 'turns',
      sessionGrouping: 'field',
      fieldMap: {
        projectId: 'project.id',
        sessionId: 'thread',
        text: 'body',
        roleMap: { human: 'user', agent: 'assistant' },
      },
    });
  });

  it('drops malformed custom profiles instead of loading a store without a map', () => {
    const root = path.join(os.tmpdir(), 'broken-export');
    const normalized = normalizeHarnessesConfig({
      profiles: [
        { id: 'no-map', name: 'No map', rootPath: root, format: 'jsonl' },
        { id: 'no-records', name: 'No records', rootPath: root, format: 'json', fieldMap: { text: 'body' } },
        {
          id: 'contradiction',
          name: 'Contradiction',
          rootPath: root,
          format: 'claude',
          fieldMap: { text: 'body' },
        },
        { id: 'good', name: 'Good', rootPath: root },
      ],
    });

    expect(normalized.profiles.map((profile) => profile.id)).toEqual(['good']);
  });
});