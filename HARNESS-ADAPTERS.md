# HARNESS-ADAPTERS.md — harness data-source seam

Status: **seam v2 shipped** (2026-12). Four readable adapters are registered:
Claude (unchanged), Chat On Steroids (SQLite), Codex CLI (date-sharded rollouts)
and a generic JSON/JSONL adapter driven by declarative user profiles and field
maps. Fourteen more harnesses have read-only root probes only (Gemini CLI,
Continue, OpenCode, DeepSeek Harness, Cursor, Cline, Roo Code, Goose, Copilot
CLI, Qwen Code, Kimi Code, OpenHands, Antigravity and Windsurf), reported in
Settings as detection-only. Store-backed harnesses are routed through
`ProjectScanner`, `SessionParser`, IPC/HTTP and the sidebar. Zero Claude
behavior change: typecheck clean, lint clean (0 errors; the 5 pre-existing
warnings remain), full test suite **823/823 across 67 files** (83 tests in the
harness folder, fixture- and contract-tested).

See [docs/HARNESS-MATRIX.md](docs/HARNESS-MATRIX.md) for the verified path and
schema of every harness, and the pass-2 section below for what changed.

## Why

agents-devtools reads Claude Code's local session JSONL from `~/.claude` via
[src/main/utils/pathDecoder.ts](src/main/utils/pathDecoder.ts)
(`projects/` + `todos/` layout, `CLAUDE_ROOT` env override for
Docker/standalone, lossy `-Users-name-project` directory encoding). To let
non-Claude harnesses (Codex CLI, Chat On Steroids, DeepSeek Harness) plug in later
without touching Claude code, the data-source layer now has a harness
abstraction that sits **on top of** the existing seams instead of replacing
them:

- `ServiceContext` already accepted `projectsDir`/`todosDir` — unchanged.
- `pathDecoder.ts` is untouched — `ClaudeAdapter` *delegates to it* so its
  behavior (including the surviving `claudeBasePathOverride` singleton) is
  bit-identical to the pre-seam flow.

## What shipped (pass 1 — path seam, historical)

New module `src/main/harness/`:

| File | Contents |
|---|---|
| [types.ts](src/main/harness/types.ts) | `HarnessAdapter` interface, `HarnessIdentity`, `SessionSource` (`root`, `projectsDir`, `todosDir`, `SessionDiscovery`, `Encoding`) |
| [ClaudeAdapter.ts](src/main/harness/ClaudeAdapter.ts) | First adapter. `discoverRoot()` = `~/.claude` (config-override-free); `sessionSource(root?)` maps `<root>/projects` + `<root>/todos` and reports the resolved `root`; encode/decode delegate to `pathDecoder.ts`; `setRootOverride()` wraps `setClaudeBasePathOverride()` (the singleton survives, isolated here) |
| [registry.ts](src/main/harness/registry.ts) | `HarnessRegistry` with claude pre-registered; `get(id)` falls back to Claude for unknown ids (zero behavior change); `register()` lets new adapters join without modifying Claude code; `sessionSource(id)` is lookup-only (no env/root injection) |
| [index.ts](src/main/harness/index.ts) | Barrel |

**All pathDecoder root-resolution consumers now resolve through the seam**
— root resolution has one owner (the Claude adapter). One documented direct
reader remains: [pathValidation.ts:109](src/main/utils/pathValidation.ts#L109)
calls `getClaudeBasePath()` — deliberate: the allowed-directory basis is a
security contract, changed only with explicit review:

| Consumer | Resolved through |
|---|---|
| [standalone.ts](src/main/standalone.ts) | `harnessRegistry.sessionSource('claude')` after applying `setClaudeBasePathOverride(CLAUDE_ROOT)` (its pre-seam env contract) |
| [index.ts](src/main/index.ts) | Same, in both `initializeServices()` and `reconfigureLocalContextForClaudeRoot()` |
| [FileWatcher.ts](src/main/services/infrastructure/FileWatcher.ts) | `claudeAdapter.sessionSource()` constructor-default fallbacks |
| [MemoryReader.ts](src/main/services/discovery/MemoryReader.ts) | Same constructor fallback |
| [ProjectScanner.ts](src/main/services/discovery/ProjectScanner.ts) | Same constructor fallback |
| [ClaudeMdReader.ts](src/main/services/parsing/ClaudeMdReader.ts) | `claudeAdapter.sessionSource().root` for all CLAUDE.md/rules/memory locations |
| [ipc/config.ts](src/main/ipc/config.ts) | `claudeAdapter.sessionSource().root` (dialog default, resolved info) + `claudeAdapter.discoverRoot()` (default info) |

New tests: [test/main/harness/harness.test.ts](test/main/harness/harness.test.ts) —
identity, layout mapping, override round-trip, encoding delegation,
registry fallback + registration + isolation, env override lookup.

## Exact root-precedence contract (documented from the code, not intention)

1. **Explicit root arg** to `sessionSource(root)` / `sessionSource(id, root)`
   → that root (`<root>/projects`, `<root>/todos`).
2. **Config-driven override** — `claudeBasePathOverride` singleton in
   pathDecoder.ts, set by ConfigManager (`general.claudeRootPath`) and by
   standalone.ts (`CLAUDE_ROOT`). In effect whenever no explicit arg is
   given; the adapter's no-arg `sessionSource()` delegates to the
   override-aware pathDecoder getters.
3. **Harness default** — `claudeAdapter.discoverRoot()` = `~/.claude`,
   platform-home aware, ignoring any override (used only for
   `config:getClaudeRootInfo`'s `defaultPath` field).

**A bare `CLAUDE_ROOT` env var is inert by itself** — verified at runtime by
probe: reading `process.env.CLAUDE_ROOT` outside standalone.ts has no effect
on any path, exactly as pre-seam. The seam itself never reads environment
variables; the only CLAUDE_ROOT consumer remains standalone.ts applying it
through `setClaudeBasePathOverride()`.

## Why consumers use `claudeAdapter` directly instead of the registry's env-aware path

The registry offers `sessionSource(id, rootOverride?)`, which would inject
the env root — but that would CHANGE behavior: today a bare `CLAUDE_ROOT`
in the environment does not affect the Electron app's local context (only
standalone.ts, which explicitly applies it). Consumers therefore call the
adapter's no-arg `sessionSource()`, which follows the singleton-aware
getters — byte-identical to the pre-seam fallbacks (`arg ??
getProjectsBasePath()`). The env-aware registry convenience stays for a
future pass that makes harness selection env-driven deliberately.

## Interface shape

```ts
interface HarnessAdapter {
  identity: HarnessIdentity;           // { id: string, name, source: 'default'|'env'|'config', detectInfo }
  discoverRoot(): string;              // default root, override-free
  sessionSource(root?: string): SessionSource; // root + projectsDir/todosDir + discovery rules + encode/decode
  setRootOverride?(root): boolean;     // Claude → setClaudeBasePathOverride
}

interface SessionSource {
  root: string;                        // the root this source resolved from
  projectsDir: string;
  todosDir: string;
  discovery: SessionDiscovery;         // { sessionFileExtension, usesEncodedDirNames }
  encoding: Encoding;                  // { encode(absolutePath): encodedDirName, decode(encodedName): bestEffortPath }
}
```

`HarnessId` is deliberately a plain `string` (eslint-suppressed at
[types.ts](src/main/harness/types.ts)): new harnesses register
without schema changes, mirroring the `WorktreeSource` discriminated-union
extensibility precedent in [worktree grouping](src/main/types/domain.ts).

## Pass 2 — store-backed harnesses (2026-12)

Pass 1 modelled paths only. Pass 2 adds a second capability without changing
Claude's path contract: a **read-only session store** for harnesses whose
sessions are not one JSONL file per session.

### New modules

| File | Contents |
|---|---|
| `src/main/harness/stores/types.ts` | `HarnessSessionStore` (`isAvailable`, `listProjects`, `listSessions`, `readMessages`, `fingerprint`, `hasProject`, `listChangeTokens`, `dispose`) and its project/session/token shapes |
| `src/main/harness/stores/sqlite.ts` | Runtime `node:sqlite` probe, read-only opener, `busy_timeout`, failure-tolerant `all`/`get`, value coercion |
| `src/main/harness/stores/` | Chat On Steroids `desktop-v2.db` reader (one DB per project, thread = session, parts JSON = messages). Column set is read from `PRAGMA table_info`, so older/newer schemas degrade instead of failing. The internal file/id name is retained for compatibility |
| `src/main/harness/stores/CodexStore.ts` | Codex rollout reader; projects are derived by grouping rollout files on the recorded `cwd` |
| `src/main/harness/detection.ts` | Read-only root probes for Gemini CLI, Continue, OpenCode and DeepSeek Harness; never lists session contents |
| `src/main/harness/stores/JsonlExportStore.ts` | Generic adapter for JSONL lines or JSON record files; Claude-shaped JSONL uses the original parser, mapped formats use the profile field map |
| `src/main/harness/stores/jsonlFieldMap.ts` | Maps arbitrary JSON/JSONL records through a declarative profile: project/session ids, timestamps, role, text, tool fields and role aliases |
| `src/main/harness/normalize/parts.ts` | Chat On Steroids parts → `ParsedMessage` (text, reasoning, tool, changes, notice, ad) |
| `src/main/harness/normalize/codexRollout.ts` | Codex rollout entries → `ParsedMessage` |
| `src/main/harness/normalize/toolNames.ts` | Exact-equivalence tool renames (`read_files`→Read single path, `write_file`→Write, `str_replace`→Edit single replacement, `run_terminal_command`→Bash, `code_search`→Grep, `glob`→Glob, web tools) with `__originalTool` preserved |
| `src/main/harness/*Adapter.ts` | Adapters that supply stores; registered in `registry.ts` |
| `src/main/services/discovery/HarnessAggregator.ts` | Merges store projects/sessions into the domain model, routes by project id, searches, reports change tokens and Settings descriptors |

### Routing (why Claude is untouched)

`ProjectScanner.scan()` merges store projects after its existing Claude scan;
`listSessions`, `getSessionWithOptions`, `getSession`, `listSessionsPaginated`,
`searchSessions`, `hasSubagents`/`listSubagentFiles`, `readSessionMessages`,
`getSessionFingerprint` branch **only** when the aggregator owns the project id.
Claude projects follow the original code path byte-for-byte.

`SessionParser.parseSession()` now asks the scanner for messages
(`readSessionMessages`): a JSONL file for Claude, the store for a store-backed
project. `DataCache` keys stay project+session and the fingerprint is
harness-specific. `FileWatcher` polls per-project change tokens every 4 s
(SQLite/WAL does not emit reliable `fs.watch` events) and invalidates the cache
and emits `file-change` without inventing a session id.

Projects/sessions/worktrees carry an optional `harness` id (absent = `claude`).
`WorktreeGrouper` keeps harness projects in their own repository groups so a
Chat On Steroids project and a Claude project of the same repo do not look like
duplicate worktrees.

### Configuration

`~/.claude/agents-devtools-config.json` gains an optional `harnesses` section:

```json
{
  "harnesses": {
    "enabled": { "codex": false },
    "roots": { "codex": "D:\\codex-data" },
    "profiles": [
      { "id": "aider", "name": "Aider", "rootPath": "D:\\aider\\exports" },
      {
        "id": "acme",
        "name": "Acme sessions",
        "rootPath": "D:\\acme\\sessions",
        "format": "jsonl",
        "sessionGrouping": "field",
        "fieldMap": {
          "projectId": "meta.project",
          "sessionId": "meta.thread",
          "timestamp": "ts",
          "role": "speaker",
          "text": "message.text",
          "toolName": "tool.name",
          "toolInput": "tool.input",
          "toolOutput": "tool.output",
          "roleMap": { "human": "user", "agent": "assistant" }
        }
      }
    ]
  }
}
```

Missing entries mean “adapter default, enabled”. Roots/prefixes: Chat On Steroids
uses its auto-detected desktop store (`CHAT_ON_STEROIDS_HOME`, with the retired
home variable used only as a one-time migration source), Codex `~/.codex`
(`CODEX_HOME`), JSONL profiles
user-defined. The Settings descriptor reports the store's resolved root, so
these env overrides are reflected there too. Settings → Harnesses exposes
enable toggles, root overrides and profile add/edit/remove (including the
field-map JSON); a disabled JSONL profile still gets a row (marked disabled)
so it can be re-enabled. The base JSONL exports row is a container and has no
enable toggle; each profile owns its flag, so a legacy base-level disable
cannot strand profiles. On first launch a versioned migration copies the retired
default store into the canonical root, rewrites copied thread harness ids and
moves persisted config keys to `chat-on-steroids`; a second run is a no-op and
the retired source is retained. The synthetic root-override profile uses the reserved
`jsonl:__root` id and also has no enable toggle, so it cannot hide itself. Transcript
AI-group headers use the session's harness label, so Chat On Steroids/Codex/JSONL
sessions are not presented as Claude. Entries are validated by
`configValidation.ts`. Saving a change invalidates the active context's harness
stores and search caches immediately (`onHarnessConfigUpdated`), and the
renderer reloads projects/repository groups, so a disabled or re-rooted source
disappears without a restart. A `file-change` for a project id the sidebar has
never seen also reloads those lists, covering newly created harness projects.

### Declarative JSON/JSONL profiles

A profile with neither `format` nor `fieldMap` is Claude-shaped JSONL and goes
through `parseJsonlFile` exactly as before. A `fieldMap` without `format` is
treated as `jsonl`. `format: "jsonl"` maps every line through `fieldMap`;
`format: "json"` reads one document per file and takes the record array at
`recordsPath` (`turns` in the example). No adapter code is required for either.

`fieldMap` values are dot paths into a record. For `json` files they also fall
back to the document root, so project/session fields can live above the turn
array. Supported paths:

| Path | Meaning |
|---|---|
| `projectId`, `projectName` | Project split and display name. Absent = the profile is one project |
| `sessionId`, `sessionTitle` | Session identity and title. With `sessionGrouping: "field"` it also splits records across files; with `file` it names the file's single session, with the file's relative path mixed into the id hash so two files using the same mapped id stay distinct |
| `timestamp` | ISO date, epoch milliseconds or epoch seconds; file mtime when absent |
| `role`, `type`, `roleMap` | Speaker. Aliases include human/user, agent/assistant, system, tool; `roleMap` overrides them |
| `text` | String, or an array of strings/`{ text }` blocks |
| `uuid` | Message id; otherwise deterministic from file + record position |
| `model`, `cwd`, `gitBranch` | Optional metadata |
| `toolName`, `toolInput`, `toolOutput`, `toolCallId` | One tool call per record; output becomes an internal `tool_result` message |
| `toolCalls` | Array of `{ id, name, input }` calls |

`sessionGrouping` is `file` (default, one session per file; a mapped
`sessionId` still names that session, with the relative file path included in
the identity hash to prevent collisions) or `field` (group records across files
by `fieldMap.sessionId`). Mapped records with no role and
no text/tool content are skipped individually; a malformed JSONL line is
skipped without dropping the file, and a missing root yields no projects.

`format: "claude"` is the legacy parser only and cannot be combined with a
`fieldMap` or `sessionGrouping: "field"`; use `jsonl`/`json` for mapped data.

What still requires code: formats that are not JSON/JSONL records (SQLite,
binary/native stores, encrypted or authenticated remote APIs), records that
cannot be reached by a dot path, multi-record tool pairing beyond the fields
above, and any behavior that needs harness-specific semantics rather than a
field rename. Those use the `HarnessSessionStore` + adapter path below.

### Detection-only harnesses

`src/main/harness/detection.ts` probes the known roots of harnesses the app has
no reader for. It checks existence only — it does not list or parse session
files. `HarnessAggregator.listDescriptors()` appends one `kind: "detected"`
row per probe when no real adapter owns that id; Settings shows the root, a
"detection only" badge, and no enable toggle or root editor, because neither
would make the harness readable. `probeOtherHarnesses()` accepts injected
`home`/`env`/`isDirectory` for fixture tests and never throws for a missing
root. A regular file with the root's name does not count as detected.

| Harness | Candidates probed | Detection rule |
|---|---|---|
| Gemini CLI | `GEMINI_HOME`, `~/.gemini` | root directory exists |
| Continue | `CONTINUE_HOME`, `~/.continue` | root **and** `sessions/` are directories |
| OpenCode | `OPENCODE_HOME`, `XDG_DATA_HOME/opencode`, `LOCALAPPDATA/opencode`, `APPDATA/opencode`, `~/.local/share/opencode` | root directory exists |
| DeepSeek Harness | `DEEPSEEK_HOME`, `LOCALAPPDATA/DeepSeek`, `LOCALAPPDATA/deepseek`, `APPDATA/DeepSeek`, `~/.deepseek` | root directory exists |
| Cursor | `CURSOR_HOME`, `APPDATA/Cursor/User/globalStorage`, `XDG_CONFIG_HOME/Cursor/User/globalStorage`, macOS Application Support, `~/.cursor` | root directory exists |
| Cline | `CLINE_HOME`, `~/.cline`, VS Code `globalStorage/saoudrizwan.claude-dev` (Windows/Linux/macOS) | root directory exists |
| Roo Code | `ROO_HOME`, `~/.roo`, VS Code `globalStorage/rooveterinaryinc.roo-cline` and `roo-code` | root directory exists |
| Goose | `GOOSE_HOME`, `GOOSE_PATH_ROOT/data`, `~/.local/share/goose`, `APPDATA/Block/goose/data` | root **and** `sessions/` are directories |
| Copilot CLI | `COPILOT_HOME`, `~/.copilot`, `APPDATA/Copilot` | root **and** `session-state/` are directories |
| Qwen Code | `QWEN_HOME`, `~/.qwen`, `XDG_DATA_HOME/qwen` | root **and** `projects/` are directories |
| Kimi Code | `KIMI_CODE_HOME`, `~/.kimi-code`, `XDG_DATA_HOME/kimi-code` | root **and** `sessions/` are directories |
| OpenHands | `OPENHANDS_HOME`, `~/.openhands`, `~/.local/share/openhands` | root directory exists |
| Antigravity | `ANTIGRAVITY_HOME`, `~/.gemini/antigravity`, `~/.antigravity` | root directory exists |
| Windsurf | `WINDSURF_HOME`, `~/.codeium/windsurf`, `APPDATA/Windsurf`, `~/.config/Windsurf` | root directory exists |

Observed on this machine on 2026-12-07 (existence only): Gemini `~/.gemini`
found; Continue `~/.continue/sessions` absent (the root exists, so the probe
reports not detected); OpenCode `~/.local/share/opencode` found but logs/repos
only; DeepSeek no known root found. The expanded editor/agent probes are
fixture-tested for their root and session-directory rules; the local machine's
Antigravity directory is nested under Gemini and is reported separately.
**All fourteen are unverified as session sources**: their formats were not
read, so they have no store, no adapter and no project/session data in the app.

### Deliberate deviations from the approved plan

- **`spawn_agents` maps to `Task` only for one agent.** A single object entry
  with a non-blank prompt becomes a `Task` tool card with `description`,
  `prompt`, `subagent_type` and the original input preserved. It renders as a
  regular tool card, not a native Task subagent tree, because no Task file
  exists for the harness. Calls asking for several agents — including a
  malformed entry alongside a valid one — stay raw, since one Task cannot
  represent them without hiding work.
- **`pathValidation` was NOT widened to adapter roots.** Store reads happen in
the main process with `fs`, never through renderer path validation. Adding a
  harness root such as the Chat On Steroids data directory to the renderer allowlist
  would grant the renderer read access to app-private databases for no benefit.
  Sensitive-pattern denials are unchanged.
- **MemPalace project config now exists.** The global Claude/Codex configs
  agreed on the exact stdio command (`%USERPROFILE%\.local\bin\mempalace-mcp.exe`),
  so root `.mcp.json` declares it, and `.agents/skills/mempalace` is a junction
  to the installed skill. Facts were also written through the live MCP server.
- **No project `context/` entries.** The configured `context/` is empty.
  Local skill notes under `.agents/skills/keep-the-why/context/repo-upstream/`
  describe only the first seam, are outside the configured context, and are not
  project rationale. `.keep-the-why` also declares
  `canonical: hashicorp/harpc-playground` in this `agents-devtools` repository.
  Per the skill's rule 1 this is flagged, not silently “fixed”.

### Verification (2026-12-07 gate; runtime data 2026-12-06–07)

- `tsc --noEmit` clean; `eslint src/` 0 errors (5 pre-existing warnings).
- `vitest run`: **823/823 across 67 files** (83 harness-folder tests). New
  tests use generated fixture SQLite DBs and JSON/JSONL files in the OS temp
  dir only. Scanner-level tests cover global search routing and exact/partial
  ID lookup; follow-up tests cover config invalidation (disable → invalidate →
  re-enable), an older Chat On Steroids schema with no `model`, `created_at`,
  `metrics_json`, `ts` or `attachments_json` columns, a corrupt database
  degrading to empty, and a JSONL adapter with only missing profile roots
  reporting unavailable. Field-map tests cover a mapped single-JSON file, a
  mapped JSONL format grouped across files, malformed/missing records degrading
  per record, the aggregator route, and Claude-shaped JSONL producing the same
  parsed messages, session id and filename-based title fallback as
  `parseJsonlFile`/the previous store. Detection tests cover home and Windows
  local-app-data candidates, Continue's root-versus-`sessions/` distinction,
  env root overrides, and the Settings descriptor kind with no project count.
- `electron-vite build` clean (main, preload, renderer).
- Launched the built Electron app against a fresh isolated home with seeded
  fixtures: 1 Chat On Steroids project listed. A real 253-message Chat On Steroids
  thread opened with 243 chunks (124 user / 119 AI), thinking text, mapped
  names (Bash, Read, Edit, Write, Grep, Glob) with the raw tool name kept,
  12,886 tool-result blocks, and a working fingerprint short-circuit. A real
  Claude session still opened, as did the Codex project and its session.
- Post-audit fixes verified at runtime on that build: `searchAllProjects('bmad')`
  returned 200 hits spanning Claude plus four harness projects (141 harness
  hits); `findSessionById` and `findSessionsByPartialId` resolved a real
  Chat On Steroids thread to its project with `harness: 'chat-on-steroids'`. The app was then
  closed. (A first relaunch was still talking to a surviving earlier process;
  only after killing all app processes and relaunching did the fixed build
  answer, so these numbers are from the fresh process.)
- UI smoke test on the built app, isolated temp home, seeded fixtures:
  - **Nineteen Harnesses rows rendered:** Claude Code, Codex CLI, the base JSONL
    exports container, the `Acme exports` profile, Chat On Steroids, and
    Gemini CLI, Continue, OpenCode, DeepSeek Harness, Cursor, Cline, Roo Code,
    Goose, Copilot CLI, Qwen Code, Kimi Code, OpenHands, Antigravity and
    Windsurf. With seeded roots, the ten new probes and Gemini, Continue and
    DeepSeek reported detected; OpenCode reported no known root because the
    Windows probe looks in app-data rather than the seeded home path.
  - **Control matrix:** only Chat On Steroids, Codex and the profile expose an `Enabled`
    checkbox. Claude, the base JSONL container, the synthetic root override and
    all four detection-only rows expose no enable control by design. The base
    container reports where its counts live instead of a misleading `0
    projects`; the synthetic row reports `Always active … — 1 project`.
  - **Toggles:** Chat On Steroids `1 project` → disabled/`0 projects` → `1 project`;
    Codex `1 → 0 → 1`; the profile `1 → 0 → 1`, with the checkbox and status
    changing both ways and the config updating after each save.
  - **Profile save/rename:** after disabling the profile and renaming its id
    from `acme` to `acme-renamed`, the saved config dropped
    `enabled['jsonl:acme']`, the renamed profile reloaded enabled with its
    original `1 project`, and the edit form reset. This exercises the real IPC
    and config round trip, not only the renderer unit test.
  - **Legacy flags:** seeded `jsonl: false` and `jsonl:__root: false` did not
    hide the base container, the profile or the synthetic root row.
  - **Session header and Task card:** the Chat On Steroids transcript header read
    `Chat On Steroids`; the single-agent `spawn_agents` fixture rendered a `Task` card
    whose expanded Input showed `description`, `prompt`, `subagent_type`,
    `__originalTool: spawn_agents` and the preserved
    `__originalInput.agents[0]` (`agent_type`, `prompt`, `name`).
  - **Not verified:** Chat On Steroids attachment bytes (only names are shown),
    Chat On Steroids subagent trees (no session exposes one), and the generic profile
    adapter against a real third-party export (two synthetic formats and the
    Claude-shaped default are fixture-tested). These remain limitations below.

## Adding another harness (pass 3)

A JSON/JSONL harness whose records are objects reachable by dot paths needs
**no code**: add a profile with a field map in Settings → Harnesses. A native
harness needs three things and no Claude file changes:

1. **A store** implementing `HarnessSessionStore` (`src/main/harness/stores/`).
   Survey the real format first (read-only!) and normalise its messages into
   the existing `ParsedMessage` IR. Keep expected failures non-fatal: missing
   root, locked DB and bad rows return empty.
2. **An adapter** with `identity`, `discoverRoot()`, `sessionSource()` and
   `createStores(config)`, registered in `registry.ts`.
3. **Configuration** for an optional root override / enable toggle in the
   `harnesses` config section. The scanner, parser, watcher, IPC/HTTP and
   Settings descriptor list all pick it up generically.

Tool names should be mapped in `normalize/toolNames.ts` only when the meaning
is exact; otherwise keep the raw call so no information is hidden.

## Closed seams vs deliberately open ones

**Closed (single owner, stable):**

- Claude root override precedence (explicit arg → singleton → `~/.claude`) —
  bit-identical to pre-seam behavior, now enforced in ONE class
  (ClaudeAdapter) instead of eight call sites.
- Claude path encoding/decoding — delegated 1:1 to `pathDecoder.ts`.
- Registry fallback — unknown id ⇒ Claude adapter, no throw.

**Deliberately open (pass 3 candidates):**

- Chat On Steroids subagent/worker trees are not rendered (no verified sample yet).
- Field-map profiles cover JSON/JSONL record shapes only. A native format
  (SQLite, binary, encrypted/remote API) still needs a store.
- Harness change detection is a 4-second token poll; SQLite has no portable
  change stream.
- `SshConnectionManager` and SSH ServiceContexts still expose only the remote
  `~/.claude` tree; remote harness stores are out of scope.
- `pathValidation.ts` still reads `getClaudeBasePath()` directly and was
  deliberately not widened to harness roots (security boundary).

## Known tech debt

- **`claudeBasePathOverride` singleton survives.** ConfigManager
  ([ConfigManager.ts:104](src/main/services/infrastructure/ConfigManager.ts#L104)
  et al.) and standalone.ts call `setClaudeBasePathOverride()` on the
  module-level global in pathDecoder.ts; a full removal would change how the
  settings UI and Docker `CLAUDE_ROOT` re-resolve paths at runtime. The
  Claude adapter is now the *only* place that READS that mechanism's effect
  (via the delegated getters) and exposes `setRootOverride()` for it — when
  the singleton is retired, only that member and the writers change.
