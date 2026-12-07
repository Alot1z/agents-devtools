# Harness matrix

Which agent harnesses `agents-devtools` can read, how each one is located, and
what was actually verified. “Verified” means checked against a real local store
on 2026-12-06 (read-only), not merely implemented; detection-only roots were
probed for existence on 2026-12-07.

| Harness | Status | Root | Session unit | Messages | Verified |
|---|---|---|---|---|---|
| Claude Code | Supported, unchanged | `~/.claude` (`CLAUDE_ROOT` via standalone, `general.claudeRootPath`) | `projects/<encoded>/<uuid>.jsonl` | Claude JSONL | Yes — existing suite + real session opened |
| Codex CLI | Supported (store) | `~/.codex` (`CODEX_HOME`, Settings override) | `sessions/YYYY/MM/DD/rollout-*.jsonl` | `response_item` entries | Yes — 1 real rollout, project + session listed and opened |
| Generic JSON/JSONL | Supported (profiles + field map) | user-configured folder | one `.jsonl`/`.json` file, or grouped by `sessionId` | Claude-shaped by default; otherwise mapped by profile | Fixtures only — Claude-shaped default plus two synthetic mapped formats; no real third-party export available |
| Chat On Steroids | Supported (store) | auto-detected desktop store (`CHAT_ON_STEROIDS_HOME`, Settings override; retired home variable used only as a migration source) | `projects/<slug>-<uuid>/desktop-v2.db` → `threads` row | `messages.parts_json` | Yes — 35 DBs, 9 projects with sessions, 253-message thread opened |
| Gemini CLI | Detection only (probe) | `~/.gemini` exists (Antigravity dirs) | unknown | unknown | Root probe found; no reader; format unverified |
| Continue | Detection only (probe) | `~/.continue` exists; `sessions/` absent | unknown | unknown | Probe reports not detected (`sessions/` missing); no reader; format unverified |
| OpenCode | Detection only (probe) | `~/.local/share/opencode` exists (logs/repos only); Windows local-app-data candidates too | unknown | unknown | Root probe found; no reader; format unverified |
| DeepSeek Harness | Detection only (probe) | no known root found | unknown | unknown | No real data; no reader; format unverified |
| Cursor | Detection only (probe) | `~/.cursor`, editor global storage and platform app data | unknown | unknown | Root probe only; no reader; format unverified |
| Cline | Detection only (probe) | `~/.cline` and VS Code global storage | unknown | unknown | Root probe only; no reader; format unverified |
| Roo Code | Detection only (probe) | `~/.roo` and VS Code global storage | unknown | unknown | Root probe only; no reader; format unverified |
| Goose | Detection only (probe) | `~/.local/share/goose`, `GOOSE_HOME`, Windows app data | unknown | unknown | Root + `sessions/` probe; no reader; format unverified |
| Copilot CLI | Detection only (probe) | `~/.copilot`, `COPILOT_HOME` | unknown | unknown | Root + `session-state/` probe; no reader; format unverified |
| Qwen Code | Detection only (probe) | `~/.qwen`, `QWEN_HOME`, XDG data | unknown | unknown | Root + `projects/` probe; no reader; format unverified |
| Kimi Code | Detection only (probe) | `~/.kimi-code`, `KIMI_CODE_HOME`, XDG data | unknown | unknown | Root + `sessions/` probe; no reader; format unverified |
| OpenHands | Detection only (probe) | `~/.openhands`, `OPENHANDS_HOME`, XDG data | unknown | unknown | Root probe only; no reader; format unverified |
| Antigravity | Detection only (probe) | `~/.gemini/antigravity*`, `ANTIGRAVITY_HOME` | unknown | unknown | Root probe only; no reader; format unverified |
| Windsurf | Detection only (probe) | `~/.codeium/windsurf`, platform app data, `WINDSURF_HOME` | unknown | unknown | Root probe only; no reader; format unverified |

## How these rows appear in Settings

Each readable adapter is one Settings row, labelled by kind: `JSONL tree`
(Claude's own file tree), `store` (a native session store it reads), or
`container` (`JSONL exports`, which owns no root and only groups its
`jsonl:<profile>` rows — so its row carries a profile summary, never a project
count). The 14 probe-only harnesses are `detection only` rows, and each can be
prefilled into a JSON/JSONL profile from its row: that is how a detected root
becomes readable without writing a reader for the harness's native format.

## Chat On Steroids schema (verified read-only)

```
<root>/projects/<project-dir>/desktop-v2.db   (+ -wal)

projects(id TEXT, root_path TEXT, default_branch TEXT, created_at INTEGER)
threads(id TEXT, project_id TEXT, project_path TEXT, title TEXT, status TEXT,
        harness_id TEXT, model TEXT, created_at INTEGER, updated_at INTEGER,
        turn_state TEXT, coordinator INTEGER, ...)
messages(seq INTEGER, thread_id TEXT, request_id TEXT, input_id TEXT,
         role TEXT, parts_json TEXT, attachments_json TEXT,
         metrics_json TEXT, ts INTEGER, steering TEXT, origin TEXT)
```

- Project id = database directory name; session id = thread UUID; timestamps are
  epoch milliseconds.
- `parts_json` part kinds observed across 737 messages: `tool` (2588),
  `text` (2241), `reasoning` (1541), `ad` (81), `changes` (19), `notice` (10).
- `metrics_json.usage` = `{ inputTokens, cachedInputTokens, outputTokens,
  reasoningOutputTokens, totalTokens }`. `inputTokens` includes cached tokens;
  the store subtracts them so `input_tokens` means the same as in Claude JSONL.
- `turn_state` values that mean “not running”: `idle`, `done`, `complete`,
  `completed`, `failed`, `cancelled`.
- Column sets differ between app versions; the store (adapter id
  `chat-on-steroids`, producer-owned SQLite file name) reads
  `PRAGMA table_info(threads)` and selects missing columns as `NULL`.

Mapping choices: `reasoning` → thinking block; `tool` → `tool_use` + a
synthesised `tool_result` (empty output allowed; explicit `running` stays
pending); `changes` → synthetic `FileChanges` call with a per-file result;
`notice` → system message (hidden by the default noise filter); `ad` → dropped;
attachments → a text note with file names (bytes are not read).

## Detection-only probes

`src/main/harness/detection.ts` checks root existence for every harness below
without reading session contents. The aggregator reports them in Settings as
`kind: "detected"` rows (no enable/root controls, zero projects), and only when
no real adapter owns the id. Candidate roots and the exact detection rules are
listed in [HARNESS-ADAPTERS.md](../HARNESS-ADAPTERS.md#detection-only-harnesses).

These are **not supported session sources**: their formats are unverified, so
none of them appears as a project or session. The observed local state on
2026-12-07 is in the table above; a probe finding a directory says nothing
about whether a reader could parse it. Detection is deliberately shallow: the
row proves an install location exists, not that any conversation can be read.

## Codex rollout schema (verified on one real file)

```
<root>/sessions/YYYY/MM/DD/rollout-<timestamp>-<uuid>.jsonl

{ timestamp, type: 'session_meta', payload: { id, timestamp, cwd, ... } }
{ timestamp, type: 'turn_context', payload: { cwd, model, ... } }
{ timestamp, type: 'response_item', payload: { type: 'message'|'reasoning'|'function_call'|'function_call_output', ... } }
{ timestamp, type: 'event_msg', payload: {...} }   // duplicated stream events, ignored
```

Projects are derived by grouping on the recorded `cwd` (hashed into
`codex-<sha256-prefix>`), because Codex does not shard by project directory.

## Generic JSON/JSONL profile contract

A profile is `{ id, name, rootPath }` (Claude-shaped JSONL) or carries an
explicit record map:

```json
{
  "id": "acme",
  "name": "Acme sessions",
  "rootPath": "D:\\acme\\sessions",
  "format": "jsonl",
  "sessionGrouping": "field",
  "fieldMap": {
    "projectId": "meta.project",
    "projectName": "meta.projectName",
    "sessionId": "meta.thread",
    "sessionTitle": "meta.title",
    "timestamp": "ts",
    "role": "speaker",
    "text": "message.text",
    "uuid": "id",
    "toolName": "tool.name",
    "toolInput": "tool.input",
    "toolOutput": "tool.output",
    "toolCallId": "tool.id",
    "roleMap": { "human": "user", "agent": "assistant" }
  }
}
```

- `format`: omitted with no `fieldMap`, or `claude` = Claude-shaped JSONL
  parsed by the original parser; omitted with a `fieldMap` = `jsonl`; `jsonl`
  = one mapped record per line; `json` = one document per file, with the
  record array at `recordsPath` (e.g. `turns`).
- `sessionId` names the session in both grouping modes. `sessionGrouping`:
  `file` (default) makes one session per file; the file's relative path is
  mixed into the id hash so two files with the same mapped id remain distinct.
  `field` groups records across files by `fieldMap.sessionId`.
- `format: "claude"` cannot be combined with a `fieldMap` or field grouping;
  use `jsonl`/`json` for mapped records.
- Dot paths address record fields. For `json` files, project/session/title
  metadata may also live at the document root (record values win).
- Timestamps accept ISO strings, epoch milliseconds or epoch seconds; missing
  values fall back to the previous record or file mtime.
- Roles accept user/human/tool/function, assistant/agent/ai/model and
  system/developer, or whatever `roleMap` declares.
- `text` may be a string or an array of strings/`{ text }` blocks.
- Tool fields may be one call per record (`toolName`/`toolInput`/`toolOutput`/
  `toolCallId`) or an array at `toolCalls` of `{ id, name, input }`; an output
  becomes a synthesised internal `tool_result` message.
- Malformed lines and records without a mapped role/text/tool are skipped
  individually; the rest of the file still lists. Missing roots produce no
  projects.

Still code-only: native stores (SQLite/binary), encrypted or authenticated
remote APIs, records not reachable by a dot path, and harness-specific tool
semantics. Those need the `HarnessSessionStore` + adapter path.

## Limitations

- Chat On Steroids and Codex stores are read-only; the app never writes a harness DB.
- Chat On Steroids subagent trees are not rendered (no verified sample); `hasSubagents`
  only reflects `threads.coordinator = 1`.
- Attachment contents are not fetched, only names.
- `node:sqlite` is experimental in Node 22. If the runtime probe fails, the
  Chat On Steroids store reports itself unavailable and the rest of the app keeps
  working. No native rebuild or extra dependency is used.
- The generic profile adapter is fixture-verified only (Claude-shaped default,
  mapped JSONL across files, and mapped single-JSON files); no real third-party
  export was available.
- Harness data is local to the machine running the app; SSH contexts read only
  the remote `~/.claude` tree.
