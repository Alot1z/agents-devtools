/**
 * Mapper for declarative JSON/JSONL harness profiles.
 *
 * The generic adapter cannot know every harness's key names, so a profile
 * carries an explicit field map (dot paths into each record). Mapping is
 * record-local and failure-tolerant: a record missing its role, text or tool
 * fields is skipped, but the rest of the file is still read.
 *
 * Claude-shaped JSONL never goes through this module: JsonlExportStore sends
 * profiles without a custom format to the original parser unchanged.
 */

import { extractToolCalls, extractToolResults } from '@main/utils/toolExtraction';
import { createHash } from 'crypto';

import type { HarnessJsonlFieldMap } from '../types';
import type { ContentBlock, ParsedMessage } from '@main/types';

export interface MappedJsonRecord {
  /** Raw project key from the record, or '' when the profile is the project */
  projectKey: string;
  projectName?: string;
  /** Raw session key; used when the profile groups records by field */
  sessionKey: string;
  sessionTitle?: string;
  messages: ParsedMessage[];
  /** Record timestamp used to order records that span files */
  timestamp: number;
}

export interface MapJsonRecordsOptions {
  fieldMap: HarnessJsonlFieldMap;
  /** Session key to use for one-file-per-session formats */
  fallbackSessionKey: string;
  /** File-relative key used in generated message ids */
  fileKey: string;
  /** File timestamp used when a record has none */
  fallbackTimestamp: number;
  /**
   * Document-level object for single-JSON-session files. Project/session
   * metadata can live above the turn array; mapped record values win.
   */
  context?: unknown;
}

function hashId(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 12);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Resolves `a.b.c` against a record. Missing or malformed paths return undefined. */
export function readField(record: unknown, fieldPath: string | undefined): unknown {
  if (!fieldPath) {
    return undefined;
  }
  let current = record;
  for (const segment of fieldPath.split('.')) {
    if (!isObject(current) && !Array.isArray(current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
    if (current === undefined) {
      return undefined;
    }
  }
  return current;
}

function stringValue(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function timestampValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Epoch seconds are common in exported transcripts; epoch ms is the rest.
    return value > 0 && value < 100_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) {
      return timestampValue(numeric);
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function textValue(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (typeof entry === 'string') {
          return entry;
        }
        if (isObject(entry)) {
          return stringValue(entry.text) ?? stringValue(entry.content) ?? '';
        }
        return '';
      })
      .filter((entry) => entry.length > 0)
      .join('\n');
  }
  if (isObject(value)) {
    return stringValue(value.text) ?? stringValue(value.content) ?? '';
  }
  return '';
}

function inputValue(value: unknown): Record<string, unknown> {
  if (isObject(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    return { items: value };
  }
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      return isObject(parsed) ? parsed : { value: parsed };
    } catch {
      return { text: value };
    }
  }
  return {};
}

function resultContent(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value === undefined || value === null) {
    return '';
  }
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

function normalizeRole(
  value: unknown,
  roleMap: Record<string, string> | undefined
): 'user' | 'assistant' | 'system' | null {
  const raw = stringValue(value)?.trim().toLowerCase();
  if (!raw) {
    return null;
  }
  const mapped = roleMap?.[raw] ?? raw;
  switch (mapped) {
    case 'user':
    case 'human':
    case 'tool':
    case 'tool_result':
    case 'tool-result':
    case 'function':
      return 'user';
    case 'assistant':
    case 'ai':
    case 'agent':
    case 'model':
      return 'assistant';
    case 'system':
    case 'developer':
      return 'system';
    default:
      return null;
  }
}

function toolUseBlocks(record: Record<string, unknown>, fieldMap: HarnessJsonlFieldMap): ContentBlock[] {
  const blocks: ContentBlock[] = [];

  const arrayValue = readField(record, fieldMap.toolCalls);
  if (Array.isArray(arrayValue)) {
    for (const [index, entry] of arrayValue.entries()) {
      if (!isObject(entry)) {
        continue;
      }
      const name = stringValue(entry.name);
      if (!name) {
        continue;
      }
      blocks.push({
        type: 'tool_use',
        id: stringValue(entry.id) ?? `call-${index + 1}`,
        name,
        input: inputValue(entry.input),
      });
    }
  }

  const name = stringValue(readField(record, fieldMap.toolName));
  if (name) {
    const id = stringValue(readField(record, fieldMap.toolCallId)) ?? 'call-1';
    const input = readField(record, fieldMap.toolInput);
    blocks.push({
      type: 'tool_use',
      id,
      name,
      input: inputValue(input),
    });
  }

  return blocks;
}

function toolResultMessage(
  parent: ParsedMessage,
  toolUseId: string,
  output: unknown,
  index: number
): ParsedMessage {
  const content: ContentBlock[] = [
    {
      type: 'tool_result',
      tool_use_id: toolUseId,
      content: resultContent(output),
      is_error: false,
    },
  ];
  return {
    uuid: `${parent.uuid}-result-${index}`,
    parentUuid: parent.uuid,
    type: 'user',
    timestamp: new Date(parent.timestamp.getTime() + 1),
    role: 'user',
    content,
    isSidechain: false,
    isMeta: true,
    toolCalls: [],
    toolResults: extractToolResults(content),
  };
}

/**
 * Maps raw parsed records through a profile field map. Invalid records are
 * skipped individually; nothing here throws for record-level problems.
 */
export function mapJsonRecords(
  records: unknown[],
  options: MapJsonRecordsOptions
): MappedJsonRecord[] {
  const { fieldMap, fallbackSessionKey, fileKey, fallbackTimestamp, context } = options;
  const metadata = (record: Record<string, unknown>, fieldPath: string | undefined): unknown =>
    readField(record, fieldPath) ?? readField(context, fieldPath);
  const mapped: MappedJsonRecord[] = [];
  let previousTimestamp = fallbackTimestamp;

  for (const [index, record] of records.entries()) {
    if (!isObject(record)) {
      continue;
    }

    const role = normalizeRole(
      readField(record, fieldMap.role) ?? readField(record, fieldMap.type),
      fieldMap.roleMap
    );
    const text = textValue(readField(record, fieldMap.text));
    const uses = toolUseBlocks(record, fieldMap);
    const output = readField(record, fieldMap.toolOutput);
    const hasOutput = output !== undefined;

    // Without a role and without content there is nothing renderable. This is
    // a record-level skip, not a file-level failure.
    if (!role || (!text && uses.length === 0 && !(role === 'user' && hasOutput))) {
      continue;
    }

    const timestamp =
      timestampValue(readField(record, fieldMap.timestamp)) ?? previousTimestamp ?? fallbackTimestamp;
    previousTimestamp = timestamp;
    const uuid =
      stringValue(readField(record, fieldMap.uuid)) ?? `json-${hashId(fileKey)}-${index + 1}`;
    const messageType = role;
    const content: ContentBlock[] = [];
    if (text) {
      content.push({ type: 'text', text });
    }
    if (messageType === 'assistant') {
      content.push(...uses);
    }
    if (messageType === 'user' && hasOutput) {
      const toolUseId =
        stringValue(readField(record, fieldMap.toolCallId)) ??
        (uses[0]?.type === 'tool_use' ? uses[0].id : 'call-1');
      content.push({
        type: 'tool_result',
        tool_use_id: toolUseId,
        content: resultContent(output),
        is_error: false,
      });
    }

    const message: ParsedMessage = {
      uuid,
      parentUuid: null,
      type: messageType,
      timestamp: new Date(timestamp),
      role: messageType,
      content,
      isSidechain: false,
      isMeta: false,
      toolCalls: extractToolCalls(content),
      toolResults: extractToolResults(content),
      ...(stringValue(readField(record, fieldMap.model))
        ? { model: stringValue(readField(record, fieldMap.model)) }
        : {}),
      ...(stringValue(readField(record, fieldMap.cwd))
        ? { cwd: stringValue(readField(record, fieldMap.cwd)) }
        : {}),
      ...(stringValue(readField(record, fieldMap.gitBranch))
        ? { gitBranch: stringValue(readField(record, fieldMap.gitBranch)) }
        : {}),
    };

    const messages: ParsedMessage[] = [message];
    // A record that carries both a call and its output gets one internal user
    // message so tool viewers see a normal call/result pair.
    if (messageType === 'assistant' && uses.length > 0 && hasOutput) {
      const firstUse = uses[0];
      if (firstUse.type === 'tool_use') {
        messages.push(toolResultMessage(message, firstUse.id, output, index + 1));
      }
    }

    const projectKey = stringValue(metadata(record, fieldMap.projectId)) ?? '';
    const projectName = stringValue(metadata(record, fieldMap.projectName));
    // The mapped session id is authoritative for the session's identity. When
    // records are grouped by file it does not change the grouping boundary, but
    // it still names the resulting session.
    const recordSessionKey =
      stringValue(metadata(record, fieldMap.sessionId)) ?? fallbackSessionKey;
    const sessionTitle = stringValue(metadata(record, fieldMap.sessionTitle));

    mapped.push({
      projectKey,
      ...(projectName ? { projectName } : {}),
      sessionKey: recordSessionKey,
      ...(sessionTitle ? { sessionTitle } : {}),
      messages,
      timestamp,
    });
  }

  return mapped;
}