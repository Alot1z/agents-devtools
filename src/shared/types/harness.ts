/**
 * Declarative harness profile types shared by main, preload and renderer.
 *
 * The persisted `harnesses.profiles` config and the adapter consume the same
 * shape; keeping it here prevents the field-map key list from drifting.
 */

export const HARNESS_JSONL_FIELD_MAP_KEYS = [
  'projectId',
  'projectName',
  'sessionId',
  'sessionTitle',
  'timestamp',
  'role',
  'type',
  'text',
  'uuid',
  'model',
  'cwd',
  'gitBranch',
  'toolName',
  'toolInput',
  'toolOutput',
  'toolCallId',
  'toolCalls',
] as const;

/**
 * Declarative record map for a generic JSON/JSONL harness profile. Each value
 * is a dot path into a record (for example `message.text` or `meta.thread`),
 * never code. Omitted fields fall back to the Claude-shaped parser when the
 * profile has no custom format.
 */
export interface HarnessJsonlFieldMap {
  /** Dot path to a project id; absent means the whole profile is one project */
  projectId?: string;
  /** Dot path to a project display name */
  projectName?: string;
  /** Dot path to a session id; names the session and can group records */
  sessionId?: string;
  /** Dot path to a session title */
  sessionTitle?: string;
  /** Dot path to an ISO date, epoch milliseconds or epoch seconds */
  timestamp?: string;
  /** Dot path to the speaker/role value */
  role?: string;
  /** Dot path to a record type value (used when `role` is absent) */
  type?: string;
  /** Dot path to message text (string, or an array of strings/text blocks) */
  text?: string;
  /** Dot path to a stable message id; otherwise a deterministic id is made */
  uuid?: string;
  /** Dot path to the model name */
  model?: string;
  /** Dot path to the working directory */
  cwd?: string;
  /** Dot path to a git branch */
  gitBranch?: string;
  /** Dot path to a tool call name */
  toolName?: string;
  /** Dot path to tool input (object or JSON string) */
  toolInput?: string;
  /** Dot path to a tool output shown as an internal tool_result message */
  toolOutput?: string;
  /** Dot path to a tool call id */
  toolCallId?: string;
  /** Dot path to an array of `{ id, name, input }` tool calls */
  toolCalls?: string;
  /** Optional role aliases, e.g. `{ human: "user", agent: "assistant" }` */
  roleMap?: Record<string, string>;
}

/**
 * User-configurable harness profile for the generic JSONL/JSON export adapter.
 * Added in Settings -> Harnesses; no code change is needed per harness.
 */
export interface HarnessJsonlProfile {
  /** Lowercase profile id, unique within the app */
  id: string;
  /** Display name */
  name: string;
  /** Absolute folder containing JSONL/JSON exports */
  rootPath: string;
  /**
   * `claude` (default) uses the original Claude JSONL parser bit-identically.
   * `jsonl` maps each line through `fieldMap`; `json` reads an array of records
   * from each JSON file at `recordsPath`.
   */
  format?: 'claude' | 'jsonl' | 'json';
  /** Dot path to the records array inside a `json` file (e.g. `turns`) */
  recordsPath?: string;
  /** `file` (default) = one session per file; `field` groups by sessionId */
  sessionGrouping?: 'file' | 'field';
  /** Explicit record-to-message map for custom formats */
  fieldMap?: HarnessJsonlFieldMap;
}