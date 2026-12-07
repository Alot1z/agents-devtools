import { describe, expect, it } from 'vitest';

import { getToolSummary } from '@renderer/utils/toolRendering/toolSummaryHelpers';

describe('getToolSummary', () => {
  it('keeps the subagent type in a normalized single-agent Task summary', () => {
    expect(
      getToolSummary('Task', {
        description: 'Schema',
        prompt: 'Find the schema',
        subagent_type: 'researcher-web',
      })
    ).toBe('researcher-web - Schema');
  });
});
