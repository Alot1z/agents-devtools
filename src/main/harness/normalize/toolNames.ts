/**
 * Tool-name normalisation for non-Claude harnesses.
 *
 * The renderer's tool viewers (Read, Edit, Write, Bash, Grep, Glob, ...) and
 * the summary formatter key off Claude tool names and Claude input shapes.
 * A harness that renames a tool but keeps the meaning should therefore be
 * mapped here — name AND input — instead of teaching every viewer a second
 * vocabulary.
 *
 * Rules followed by this module:
 * - Only map when the meaning is exact. `read_files` with several paths is
 *   NOT mapped to Read, because Read renders one file; the raw call stays
 *   visible instead of hiding files.
 * - `spawn_agents` maps to Task only when exactly one agent with a prompt is
 *   requested. Multi-agent calls stay raw: one Task cannot represent several
 *   agents without hiding work. The original input is preserved.
 * - The original tool name survives as `__originalTool` when a rename happens.
 */

export interface NormalizedToolCall {
  name: string;
  input: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function copyDefined(
  source: Record<string, unknown>,
  keys: readonly string[]
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    if (source[key] !== undefined) {
      result[key] = source[key];
    }
  }
  return result;
}

/** Canonical Claude names for harness tools with an exact equivalent. */
const TOOL_ALIASES: Record<string, string> = {
  read_file: 'Read',
  read_files: 'Read',
  write_file: 'Write',
  str_replace: 'Edit',
  run_terminal_command: 'Bash',
  run_command: 'Bash',
  execute_command: 'Bash',
  code_search: 'Grep',
  glob: 'Glob',
  web_search: 'WebSearch',
  web_fetch: 'WebFetch',
};

/**
 * Normalises one tool call. Returns the original call untouched when no exact
 * equivalent exists.
 */
export function normalizeToolCall(
  toolName: string,
  rawInput: unknown
): NormalizedToolCall {
  const input = asRecord(rawInput) ?? {};

  if (toolName === 'spawn_agents') {
    // Count the requested agents before validating the entry. Filtering first
    // would let a call with one valid agent and one malformed entry look like a
    // single-agent call, hiding the malformed request.
    const requested = Array.isArray(input.agents) ? input.agents : [];
    const agent = requested.length === 1 ? asRecord(requested[0]) : null;
    const prompt = agent ? asString(agent.prompt) : undefined;
    const agentType = agent ? asString(agent.agent_type)?.trim() : undefined;
    if (!agent || !prompt?.trim()) {
      return { name: toolName, input };
    }
    const displayName = asString(agent.name)?.trim();
    return {
      name: 'Task',
      input: {
        description: displayName || agentType || 'Spawn agent',
        prompt,
        subagent_type: agentType || 'agent',
        __originalTool: toolName,
        __originalInput: input,
      },
    };
  }

  const alias = TOOL_ALIASES[toolName];

  if (!alias) {
    return { name: toolName, input };
  }

  switch (alias) {
    case 'Read': {
      let singlePath: string | undefined;
      if (Array.isArray(input.paths)) {
        // Do not filter malformed entries: one valid path plus one invalid
        // entry is not a single-file read, and mapping it would hide the bad
        // entry. Only an exactly-one-string array is representable.
        if (input.paths.length === 1 && typeof input.paths[0] === 'string') {
          singlePath = input.paths[0];
        }
      } else {
        singlePath = asString(input.path);
      }
      if (!singlePath?.trim()) {
        return { name: toolName, input };
      }
      return {
        name: 'Read',
        input: {
          file_path: singlePath,
          ...copyDefined(input, ['offset', 'limit']),
          __originalTool: toolName,
        },
      };
    }

    case 'Write': {
      const filePath = asString(input.path) ?? asString(input.file_path);
      if (!filePath?.trim() || typeof input.content !== 'string') {
        // Missing content is not the same as writing an empty file.
        return { name: toolName, input };
      }
      return {
        name: 'Write',
        input: { file_path: filePath, content: input.content, __originalTool: toolName },
      };
    }

    case 'Edit': {
      const filePath = asString(input.path) ?? asString(input.file_path);
      const replacements = Array.isArray(input.replacements) ? input.replacements : [];
      if (!filePath || replacements.length !== 1) {
        // Multiple replacements stay raw: the diff viewer renders one pair.
        return { name: toolName, input };
      }
      const replacement = asRecord(replacements[0]);
      const oldString = asString(replacement?.oldString) ?? asString(replacement?.old_string);
      const newString = asString(replacement?.newString) ?? asString(replacement?.new_string);
      if (oldString === undefined || newString === undefined) {
        return { name: toolName, input };
      }
      return {
        name: 'Edit',
        input: {
          file_path: filePath,
          old_string: oldString,
          new_string: newString,
          ...(replacement?.allowMultiple === true ? { replace_all: true } : {}),
          __originalTool: toolName,
        },
      };
    }

    case 'Bash': {
      const command = asString(input.command) ?? asString(input.cmd);
      if (!command?.trim()) {
        return { name: toolName, input };
      }
      return {
        name: 'Bash',
        input: {
          command,
          ...copyDefined(input, ['description', 'timeout_seconds', 'timeout']),
          __originalTool: toolName,
        },
      };
    }

    case 'Grep': {
      const pattern = asString(input.pattern);
      if (!pattern?.trim()) {
        return { name: toolName, input };
      }
      const searchPath = asString(input.cwd) ?? asString(input.path);
      return {
        name: 'Grep',
        input: {
          pattern,
          ...(searchPath ? { path: searchPath } : {}),
          ...copyDefined(input, ['glob']),
          __originalTool: toolName,
        },
      };
    }

    case 'Glob': {
      const pattern = asString(input.pattern);
      if (!pattern?.trim()) {
        return { name: toolName, input };
      }
      const searchPath = asString(input.path) ?? asString(input.cwd);
      return {
        name: 'Glob',
        input: {
          pattern,
          ...(searchPath ? { path: searchPath } : {}),
          __originalTool: toolName,
        },
      };
    }

    case 'WebSearch': {
      const query = asString(input.query) ?? asString(input.q);
      if (!query?.trim()) {
        return { name: toolName, input };
      }
      return { name: 'WebSearch', input: { query, __originalTool: toolName } };
    }

    case 'WebFetch': {
      const url = asString(input.url);
      if (!url?.trim()) {
        return { name: toolName, input };
      }
      return {
        name: 'WebFetch',
        input: { url, ...copyDefined(input, ['prompt']), __originalTool: toolName },
      };
    }

    default:
      return { name: toolName, input };
  }
}
