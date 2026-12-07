/**
 * Codex CLI rollout normalisation.
 *
 * Verified shape (codex-cli 0.157) — one JSON object per line:
 *
 *   { timestamp, type: 'session_meta', payload: { id, timestamp, cwd, ... } }
 *   { timestamp, type: 'turn_context', payload: { cwd, model?, ... } }
 *   { timestamp, type: 'response_item',
 *     payload: { type: 'message', role: 'user'|'assistant', content: [{ type, text }] } }
 *   { timestamp, type: 'response_item',
 *     payload: { type: 'function_call', name, arguments, call_id } }
 *   { timestamp, type: 'response_item',
 *     payload: { type: 'function_call_output', call_id, output } }
 *   { timestamp, type: 'response_item', payload: { type: 'reasoning', summary/content } }
 *   { timestamp, type: 'event_msg', payload: { ... } }
 *
 * `function_call_output` lines are separate entries, so they become internal
 * user messages carrying tool_result blocks — the same shape Claude sessions
 * produce. `event_msg` lines duplicate response items and are ignored.
 */

import { extractToolCalls, extractToolResults } from '@main/utils/toolExtraction';

import { normalizeToolCall } from './toolNames';

import type { ContentBlock, ParsedMessage, ToolResultContent } from '@main/types';

export interface CodexSessionMeta {
  sessionId?: string;
  cwd?: string;
  startedAt?: number;
  model?: string;
}

export interface CodexNormalizeResult {
  messages: ParsedMessage[];
  meta: CodexSessionMeta;
  firstUserText?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function parseTimestamp(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

/** Extracts text from a Codex content array (`input_text`, `output_text`, ...). */
function contentBlocks(value: unknown): ContentBlock[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const blocks: ContentBlock[] = [];
  for (const item of value) {
    if (!isRecord(item)) {
      if (typeof item === 'string' && item.length > 0) {
        blocks.push({ type: 'text', text: item });
      }
      continue;
    }
    const text = asString(item.text);
    if (text && text.length > 0) {
      blocks.push({ type: 'text', text });
    }
  }
  return blocks;
}

/** Reasoning entries carry either `summary` or `content` arrays. */
function reasoningText(payload: Record<string, unknown>): string | undefined {
  for (const key of ['summary', 'content'] as const) {
    const value = payload[key];
    if (!Array.isArray(value)) {
      continue;
    }
    const parts = value
      .map((item) => (isRecord(item) ? asString(item.text) : asString(item)))
      .filter((text): text is string => typeof text === 'string' && text.length > 0);
    if (parts.length > 0) {
      return parts.join('\n\n');
    }
  }
  return asString(payload.text);
}

function parseArguments(raw: unknown): Record<string, unknown> {
  if (isRecord(raw)) {
    return raw;
  }
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return isRecord(parsed) ? parsed : { raw };
    } catch {
      return { raw };
    }
  }
  return {};
}

/**
 * Normalises all lines of one rollout file.
 *
 * `fallbackTimestamp` is used for lines without a usable timestamp (and is
 * usually the file's mtime).
 */
export function normalizeCodexRollout(
  lines: unknown[],
  options: { sessionId: string; fallbackTimestamp: number }
): CodexNormalizeResult {
  const messages: ParsedMessage[] = [];
  const meta: CodexSessionMeta = {};
  let firstUserText: string | undefined;
  let previousUuid: string | null = null;
  let previousTimestamp = options.fallbackTimestamp;
  let index = 0;

  for (const line of lines) {
    if (!isRecord(line)) {
      continue;
    }

    const type = asString(line.type);
    const payload = isRecord(line.payload) ? line.payload : {};
    const timestamp = parseTimestamp(line.timestamp, previousTimestamp);
    previousTimestamp = timestamp;

    if (type === 'session_meta') {
      meta.sessionId = asString(payload.id) ?? asString(payload.session_id) ?? meta.sessionId;
      meta.cwd = asString(payload.cwd) ?? meta.cwd;
      meta.startedAt = parseTimestamp(payload.timestamp, timestamp);
      continue;
    }

    if (type === 'turn_context') {
      meta.cwd = asString(payload.cwd) ?? meta.cwd;
      meta.model = asString(payload.model) ?? meta.model;
      continue;
    }

    if (type !== 'response_item') {
      // event_msg duplicates response_item content; other types are metadata.
      continue;
    }

    const itemType = asString(payload.type);
    index += 1;
    const uuid = `cx-${options.sessionId}-${index}`;

    if (itemType === 'message') {
      const role = asString(payload.role) ?? 'user';
      const blocks = contentBlocks(payload.content);
      if (blocks.length === 0) {
        continue;
      }

      const isUser = role === 'user';
      const text = blocks
        .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
        .map((block) => block.text)
        .join('\n');

      if (isUser && !firstUserText && text.trim()) {
        firstUserText = text.trim().slice(0, 500);
      }

      const isSystem = role === 'system' || role === 'developer';
      messages.push({
        uuid,
        parentUuid: previousUuid,
        type: isSystem ? 'system' : isUser ? 'user' : 'assistant',
        timestamp: new Date(timestamp),
        role,
        content: blocks,
        isSidechain: false,
        isMeta: false,
        toolCalls: extractToolCalls(blocks),
        toolResults: [],
        ...(asString(payload.model) ? { model: asString(payload.model) } : {}),
      });
      previousUuid = uuid;
      continue;
    }

    if (itemType === 'reasoning') {
      const thinking = reasoningText(payload);
      if (!thinking) {
        continue;
      }
      const blocks: ContentBlock[] = [
        { type: 'thinking', thinking, signature: '' },
      ];
      messages.push({
        uuid,
        parentUuid: previousUuid,
        type: 'assistant',
        timestamp: new Date(timestamp),
        role: 'assistant',
        content: blocks,
        isSidechain: false,
        isMeta: false,
        toolCalls: [],
        toolResults: [],
      });
      previousUuid = uuid;
      continue;
    }

    if (itemType === 'function_call' || itemType === 'custom_tool_call') {
      const rawName = asString(payload.name) ?? 'tool';
      const callId = asString(payload.call_id) ?? asString(payload.id) ?? `call-${index}`;
      const normalized = normalizeToolCall(rawName, parseArguments(payload.arguments ?? payload.input));
      const blocks: ContentBlock[] = [
        { type: 'tool_use', id: callId, name: normalized.name, input: normalized.input },
      ];
      messages.push({
        uuid,
        parentUuid: previousUuid,
        type: 'assistant',
        timestamp: new Date(timestamp),
        role: 'assistant',
        content: blocks,
        isSidechain: false,
        isMeta: false,
        toolCalls: extractToolCalls(blocks),
        toolResults: [],
      });
      previousUuid = uuid;
      continue;
    }

    if (itemType === 'function_call_output' || itemType === 'custom_tool_call_output') {
      const callId = asString(payload.call_id) ?? asString(payload.id) ?? `call-${index}`;
      const output = payload.output;
      const text =
        typeof output === 'string'
          ? output
          : output === undefined
            ? ''
            : JSON.stringify(output);
      const blocks: ToolResultContent[] = [
        { type: 'tool_result', tool_use_id: callId, content: text, is_error: false },
      ];
      messages.push({
        uuid,
        parentUuid: previousUuid,
        type: 'user',
        timestamp: new Date(timestamp),
        role: 'user',
        content: blocks,
        isSidechain: false,
        // Internal user message: carries a tool result, not new user input.
        isMeta: true,
        toolCalls: [],
        toolResults: extractToolResults(blocks),
      });
      previousUuid = uuid;
    }
  }

  return { messages, meta, ...(firstUserText ? { firstUserText } : {}) };
}
