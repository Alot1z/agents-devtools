/**
 * Chat On Steroids (`desktop-v2.db`) message normalisation.
 *
 * Verified against real stores on 2026-12-06. A message row is
 * `{ seq, thread_id, role: 'user' | 'assistant', parts_json, metrics_json, ts }`
 * where `parts_json` is an array of parts:
 *
 *   { kind: 'text', text }
 *   { kind: 'reasoning', text }
 *   { kind: 'tool', id, toolName, input, status: 'success'|'failure'|'running'|undefined, output }
 *   { kind: 'changes', files: [{ path, status, adds, dels, patch }] }
 *   { kind: 'notice', notice, text }        (turn-resumed, session-ended)
 *   { kind: 'ad', ad }                       (sponsored slot — dropped)
 *
 * The converter produces the same shape Claude sessions produce: an assistant
 * message carrying thinking/text/tool_use blocks, followed by an internal user
 * message carrying the matching tool_result blocks. That lets the existing
 * chunk builder, process linker and tool viewers work with no special cases.
 *
 * Deliberate choices:
 * - `ad` parts are dropped (not model content).
 * - `notice` parts become system messages, which the existing noise filter
 *   hides by default but keeps available for session-state reasoning.
 * - `changes` becomes a `FileChanges` tool call: it is a real record of files
 *   the turn touched, but not a tool the model invoked.
 * - Missing per-message usage stays undefined rather than being estimated.
 */

import { extractToolCalls, extractToolResults } from '@main/utils/toolExtraction';

import { RETIRED_SESSION_NOTICE } from '../chatOnSteroidsMigration';

import { normalizeToolCall } from './toolNames';

import type {
  ContentBlock,
  ParsedMessage,
  ThinkingContent,
  ToolResultContent,
  UsageMetadata,
} from '@main/types';

/** Row shape read from the `messages` table. */
export interface ChatOnSteroidsMessageRow {
  seq: number;
  role: string;
  parts_json: string;
  metrics_json?: string | null;
  ts?: number | null;
  attachments_json?: string | null;
}

export interface NormalizeChatOnSteroidsOptions {
  threadId: string;
  model?: string;
  /** Used when a row has no timestamp (older or imported rows). */
  fallbackTimestamp: number;
}

interface PartBase {
  kind?: unknown;
  text?: unknown;
  id?: unknown;
  toolName?: unknown;
  input?: unknown;
  output?: unknown;
  status?: unknown;
  files?: unknown;
  notice?: unknown;
}

function parseJsonArray(raw: string | null | undefined): unknown[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function partRecord(value: unknown): PartBase | null {
  return isRecord(value) ? (value as PartBase) : null;
}

/** First user text in a `parts_json` blob, used for list previews. */
export function firstTextFromParts(raw: string | null | undefined): string | undefined {
  for (const part of parseJsonArray(raw)) {
    const record = partRecord(part);
    if (record?.kind === 'text' && typeof record.text === 'string' && record.text.trim()) {
      return record.text.trim().slice(0, 500);
    }
  }
  return undefined;
}

/**
 * Maps harness-reported usage onto the app's token metadata.
 *
 * The desktop store reports `inputTokens` as total input including cached tokens, while
 * `UsageMetadata.input_tokens` excludes cache reads. Subtracting keeps the
 * existing cost/context math consistent instead of double-counting cache.
 */
function usageFromMetrics(raw: string | null | undefined): UsageMetadata | undefined {
  if (!raw) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || !isRecord(parsed.usage)) {
    return undefined;
  }

  const usage = parsed.usage;
  const num = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : 0;

  const totalInput = num(usage.inputTokens);
  const cacheRead = num(usage.cachedInputTokens);
  const output = num(usage.outputTokens);

  if (totalInput === 0 && output === 0) {
    return undefined;
  }

  return {
    input_tokens: Math.max(0, totalInput - cacheRead),
    output_tokens: output,
    ...(cacheRead > 0 ? { cache_read_input_tokens: cacheRead } : {}),
  };
}

/** Attachments become a visible text note; their bytes are not re-read here. */
function attachmentNote(raw: string | null | undefined): string | undefined {
  const attachments = parseJsonArray(raw);
  if (attachments.length === 0) {
    return undefined;
  }

  const labels = attachments.map((attachment, index) => {
    if (typeof attachment === 'string') {
      return attachment;
    }
    if (isRecord(attachment)) {
      const name = attachment.name ?? attachment.path ?? attachment.filename;
      if (typeof name === 'string') {
        return name;
      }
    }
    return `attachment ${index + 1}`;
  });

  return `[attached: ${labels.join(', ')}]`;
}

interface ToolResultDraft {
  toolUseId: string;
  content: string;
  isError: boolean;
}

interface ConvertedRow {
  blocks: ContentBlock[];
  toolResults: ToolResultDraft[];
  notices: string[];
}

/** Converts one row's parts into content blocks plus result drafts. */
function convertParts(partsJson: string): ConvertedRow {
  const blocks: ContentBlock[] = [];
  const toolResults: ToolResultDraft[] = [];
  const notices: string[] = [];

  for (const part of parseJsonArray(partsJson)) {
    const record = partRecord(part);
    if (!record) {
      continue;
    }

    const kind = typeof record.kind === 'string' ? record.kind : '';

    // Plain text, and unknown parts that carry text: keep the text rather than
    // dropping content.
    const isStructuredKind =
      kind === 'reasoning' ||
      kind === 'tool' ||
      kind === 'changes' ||
      kind === 'notice' ||
      kind === 'ad';
    if (!isStructuredKind) {
      if (typeof record.text === 'string' && record.text.length > 0) {
        blocks.push({ type: 'text', text: record.text });
      }
      continue;
    }

    switch (kind) {
      case 'reasoning': {
        if (typeof record.text === 'string' && record.text.length > 0) {
          const thinking: ThinkingContent = {
            type: 'thinking',
            thinking: record.text,
            // The harness does not expose a signature; the field is required
            // by the shared block type, so an empty value is recorded as-is.
            signature: '',
          };
          blocks.push(thinking);
        }
        break;
      }

      case 'tool': {
        const id =
          typeof record.id === 'string' && record.id.length > 0
            ? record.id
            : `tool-${blocks.length}`;
        const rawName = typeof record.toolName === 'string' ? record.toolName : 'unknown_tool';
        const normalized = normalizeToolCall(rawName, record.input);
        blocks.push({ type: 'tool_use', id, name: normalized.name, input: normalized.input });

        // The store does not always record a status, so only an explicit
        // `running` call stays without a result. Everything else gets one,
        // even when the output is empty, so finished calls never render as
        // still-pending.
        if (record.status !== 'running') {
          const resultContent =
            typeof record.output === 'string'
              ? record.output
              : record.output === undefined
                ? ''
                : JSON.stringify(record.output);
          toolResults.push({
            toolUseId: id,
            content: resultContent,
            isError: record.status === 'failure',
          });
        }
        break;
      }

      case 'changes': {
        // Files the turn touched, with patches. Exposed as its own call so the
        // change set is inspectable without pretending the model called a tool.
        const files = Array.isArray(record.files) ? record.files : [];
        if (files.length > 0) {
          const id =
            typeof record.id === 'string' && record.id.length > 0
              ? record.id
              : `changes-${blocks.length}`;
          blocks.push({
            type: 'tool_use',
            id,
            name: 'FileChanges',
            input: { files },
          });
          // Give the synthetic call a matching result so it never renders as a
          // tool that is still running.
          const summary = files
            .map((file) => {
              if (!isRecord(file)) {
                return null;
              }
              const filePath = typeof file.path === 'string' ? file.path : null;
              if (!filePath) {
                return null;
              }
              const adds = typeof file.adds === 'number' ? `+${file.adds}` : '';
              const dels = typeof file.dels === 'number' ? `-${file.dels}` : '';
              return `${filePath} ${[adds, dels].filter(Boolean).join(' ')}`.trim();
            })
            .filter((line): line is string => line !== null);
          toolResults.push({ toolUseId: id, content: summary.join('\n'), isError: false });
        }
        break;
      }

      case 'notice': {
        if (typeof record.text === 'string' && record.text.length > 0) {
          // Rewrite the legacy protocol string so the transcript never shows
          // the retired brand name. No other notice value is altered.
          const text = record.text === RETIRED_SESSION_NOTICE ? 'session-ended' : record.text;
          notices.push(text);
        }
        break;
      }

      case 'ad':
        break;
    }
  }

  return { blocks, toolResults, notices };
}

/**
 * Converts ordered message rows into ParsedMessage[].
 *
 * `seq` is the ordering key. Parent links are synthesised from that order
 * because the store does not record a parent id.
 */
export function normalizeChatOnSteroidsMessages(
  rows: ChatOnSteroidsMessageRow[],
  options: NormalizeChatOnSteroidsOptions
): ParsedMessage[] {
  const messages: ParsedMessage[] = [];
  let previousUuid: string | null = null;
  let previousTimestamp = options.fallbackTimestamp;

  const appendNotice = (notices: string[], timestamp: number, row: ChatOnSteroidsMessageRow): void => {
    if (notices.length === 0) {
      return;
    }
    const noticeUuid = `chat-on-steroids-${options.threadId}-${row.seq}-notice`;
    messages.push({
      uuid: noticeUuid,
      parentUuid: previousUuid,
      type: 'system',
      timestamp: new Date(timestamp),
      role: 'system',
      content: notices.map((text) => ({ type: 'text', text })),
      isSidechain: false,
      isMeta: false,
      toolCalls: [],
      toolResults: [],
    });
    previousUuid = noticeUuid;
  };

  for (const row of rows) {
    const timestamp =
      typeof row.ts === 'number' && Number.isFinite(row.ts) ? row.ts : previousTimestamp;
    previousTimestamp = timestamp;

    const converted = convertParts(row.parts_json);
    const attachment = attachmentNote(row.attachments_json);
    if (attachment) {
      converted.blocks.push({ type: 'text', text: attachment });
    }

    // Turn lifecycle markers are not conversation content. Emit them as
    // system messages so the default noise filter hides them but the state is
    // still represented faithfully, even when the same row also carries text
    // or tools.
    if (converted.blocks.length === 0) {
      appendNotice(converted.notices, timestamp, row);
      continue;
    }

    const uuid = `chat-on-steroids-${options.threadId}-${row.seq}`;
    const isAssistant = row.role === 'assistant';

    messages.push({
      uuid,
      parentUuid: previousUuid,
      type: isAssistant ? 'assistant' : 'user',
      timestamp: new Date(timestamp),
      role: isAssistant ? 'assistant' : 'user',
      content: converted.blocks,
      usage: isAssistant ? usageFromMetrics(row.metrics_json) : undefined,
      model: isAssistant ? options.model : undefined,
      isSidechain: false,
      isMeta: false,
      toolCalls: extractToolCalls(converted.blocks),
      toolResults: [],
    });
    previousUuid = uuid;

    if (converted.toolResults.length > 0) {
      const resultUuid = `${uuid}-results`;
      const resultBlocks: ToolResultContent[] = converted.toolResults.map((result) => ({
        type: 'tool_result',
        tool_use_id: result.toolUseId,
        content: result.content,
        is_error: result.isError,
      }));

      messages.push({
        uuid: resultUuid,
        parentUuid: uuid,
        type: 'user',
        timestamp: new Date(timestamp),
        role: 'user',
        content: resultBlocks,
        // Internal user message: the existing type guards treat this as a tool
        // result carrier, not as new user input.
        isSidechain: false,
        isMeta: true,
        toolCalls: [],
        toolResults: extractToolResults(resultBlocks),
      });
      previousUuid = resultUuid;
    }

    appendNotice(converted.notices, timestamp, row);
  }

  return messages;
}
