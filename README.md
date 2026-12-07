<p align="center">
  <img src="docs/assets/banner.png" alt="agents-devtools — the local flight recorder for coding agents" width="100%" />
</p>

<h1 align="center">agents-devtools</h1>

<p align="center">
  <strong>Every agent. Every turn. In plain sight.</strong>
</p>

<p align="center">
  <sub><strong>all .agents</strong> — one local flight recorder. Read Claude Code, Codex CLI, JSON/JSONL exports and Chat On Steroids in one fast, inspectable interface.</sub>
</p>

<p align="center">
  <a href="https://github.com/Alot1z/agents-devtools/stargazers"><img src="https://img.shields.io/github/stars/Alot1z/agents-devtools?style=flat-square&color=yellow&label=stars" alt="GitHub stars" /></a>&nbsp;
  <a href="https://alot1z.github.io/agents-devtools/"><img src="https://img.shields.io/badge/Website-agents--devtools-c8ff5e?style=flat-square" alt="Website" /></a>&nbsp;
  <a href="https://github.com/Alot1z/agents-devtools/blob/main/LICENSE"><img src="https://img.shields.io/github/license/Alot1z/agents-devtools?style=flat-square&color=blue" alt="MIT License" /></a>&nbsp;
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows%20%7C%20Docker-lightgrey?style=flat-square" alt="Platform" />
</p>

<br />

<p align="center">
  <a href="#build-from-source">
    <img src="https://img.shields.io/badge/Build_from_source-black?logo=gnubash&logoColor=white&style=flat" alt="Build from source" height="30" />
  </a>&nbsp;&nbsp;
  <a href="#docker--standalone">
    <img src="https://img.shields.io/badge/Docker-Deploy-2496ED?logo=docker&logoColor=white&style=flat" alt="Deploy with Docker" height="30" />
  </a>&nbsp;&nbsp;
  <a href="https://alot1z.github.io/agents-devtools/">
    <img src="https://img.shields.io/badge/Website-agents--devtools-c8ff5e?style=flat" alt="Website" height="30" />
  </a>
</p>

---

## One window into every coding agent

`agents-devtools` is a rebuilt, multi-harness fork of [claude-devtools](https://github.com/matt1398/claude-devtools). The original interface and Claude Code deep-dive are still here. The difference is the seam underneath it: session discovery, parsing and tool normalization now run through harness adapters, so the same transcript UI can also read other agents' local stores.

Everything is local and read-only. No wrappers, no API keys, no telemetry, no cloud round trip.

| Harness | Status | Where it reads from |
|---|---|---|
| **Claude Code** | Supported, unchanged | `~/.claude/projects/**/*.jsonl` |
| **Codex CLI** | Supported, read-only | `~/.codex/sessions/**/rollout-*.jsonl` |
| **JSON / JSONL exports** | Supported, configurable | Any local folder, with or without a field map |
| **Chat On Steroids** | Supported, read-only | Auto-detected desktop store: `projects/*/desktop-v2.db` (`CHAT_ON_STEROIDS_HOME` or Settings override) |
| **Gemini CLI** | Detection only | Root probe; no reader yet |
| **Continue** | Detection only | Root probe; no reader yet |
| **OpenCode** | Detection only | Root probe; no reader yet |
| **DeepSeek Harness** | Detection only | Root probe; no reader yet |
| **Cursor** | Detection only | Editor global storage / `~/.cursor`; no reader yet |
| **Cline** | Detection only | `~/.cline` / VS Code global storage; no reader yet |
| **Roo Code** | Detection only | `~/.roo` / VS Code global storage; no reader yet |
| **Goose** | Detection only | `~/.local/share/goose` / Windows app data; no reader yet |
| **Copilot CLI** | Detection only | `~/.copilot`; no reader yet |
| **Qwen Code** | Detection only | `~/.qwen`; no reader yet |
| **Kimi Code** | Detection only | `~/.kimi-code`; no reader yet |
| **OpenHands** | Detection only | `~/.openhands` / XDG data; no reader yet |
| **Antigravity** | Detection only | `~/.gemini/antigravity*`; no reader yet |
| **Windsurf** | Detection only | `~/.codeium/windsurf` / app data; no reader yet |

The full harness contract, storage formats and limitations live in [HARNESS-ADAPTERS.md](HARNESS-ADAPTERS.md) and the [harness matrix](docs/HARNESS-MATRIX.md).

## What it shows

| The terminal hides | agents-devtools reveals |
|---|---|
| `Read 3 files` | Exact paths, syntax-highlighted contents and line numbers |
| `Searched for 1 pattern` | The regex, matching files and matched lines |
| `Edited 2 files` | Inline diffs with additions and removals |
| A three-segment context bar | Per-turn attribution across context categories, including compaction |
| Collapsed subagent output | Full trees with tool traces, tokens, duration and cost |
| Nothing about thinking | Extended thinking, visible and inspectable |
| Raw `--verbose` JSON | A structured, filterable, navigable transcript |
| Wrapped terminal copy | Selectable messages and one-click Markdown / JSON / text export |

### Core features

- **Multi-harness transcripts** — session headers name their source; Chat On Steroids sessions never masquerade as Claude.
- **Tool inspector** — dedicated Read, Edit, Bash and generic tool viewers, plus the raw input when a normalized name would hide information.
- **Single-agent Task cards** — a one-agent `spawn_agents` call maps to the familiar `Task` card, preserving `__originalTool` and `__originalInput`.
- **Context reconstruction** — see what is in the window, what was compacted away, and what each turn actually costs.
- **Project memory** — browse `MEMORY.md` layers with frontmatter, wikilinks and an “Open in…” launcher.
- **SSH sessions** — inspect a remote machine's Claude sessions using your existing SSH config.
- **Notifications** — triggers for errors, `.env` access, token thresholds and custom regexes.
- **Command palette and split panes** — cross-session search with `Ctrl/Cmd+K`, and multiple sessions side by side.
- **Read-only by construction** — harness stores are opened read-only; the app never edits another agent's data.

## Why a fork?

The upstream project is an excellent Claude Code debugger. This fork keeps that foundation and extends it for people who use more than one coding agent:

1. **Harness seam** — one registry and adapter contract owns root discovery, parsing and normalization.
2. **Additional stores** — Chat On Steroids SQLite (legacy desktop store), Codex rollouts, and generic JSON / JSONL folders.
3. **Settings control** — every configurable source has a live row, enable state and root override in Settings → Harnesses.
4. **Honest detection** — installed harnesses without a verified reader appear as detection-only rows instead of pretending to work.
5. **Rebranded identity** — `agents-devtools` throughout the app, package, docs, Docker image and release pipeline.

The Claude adapter remains behavior-compatible with the upstream app. The fork is independent and is not affiliated with Anthropic or the upstream maintainers; Claude Code is a product of Anthropic.

## Install

### Build from source

**Prerequisites:** Node.js 22.13+, pnpm 10+

```bash
git clone https://github.com/Alot1z/agents-devtools.git
cd agents-devtools
pnpm install
pnpm dev
```

| Command | Description |
|---|---|
| `pnpm dev` | Development with hot reload |
| `pnpm build` | Production build |
| `pnpm typecheck` | TypeScript check |
| `pnpm test` | Full Vitest suite |
| `pnpm check` | Typecheck + lint + test + build |
| `pnpm dist:mac` / `dist:win` / `dist:linux` | Platform installers |

Prebuilt installers are not published on this fork yet. The release workflow is configured for `v*` tags; until a tagged build is published, use the source or Docker path below.

### Docker / standalone

Run the same UI without Electron, in Docker, Kiri or on a headless machine.

**Recommended runtime: [Kiri](https://runkiri.com).** Kiri speaks the Docker
Engine API, so the image, `docker-compose.yml`, healthcheck and every Docker
command are unchanged. Install it, select its context once, then run compose:

```bash
# macOS
brew install --cask libracoder/kiri/kiri
# Linux
curl -fsSL https://runkiri.com/install.sh | bash
# Windows: download the installer from https://runkiri.com/download

docker context use kiri
docker compose up --build
# Open http://localhost:3456
```

Docker Desktop, Colima, Podman's Docker API and a remote Docker host work the
same way; omit the `docker context` step if you already use one of them.

The compose file mounts the Claude, Codex and Chat On Steroids stores, plus the
detection-only roots for Cursor, Cline, Roo Code, Goose, Copilot CLI, Qwen Code,
Kimi Code, OpenHands, Antigravity and Windsurf — all read-only. Remove any
mounts you do not use, or set the matching `*_DIR` variable in `.env`.

Or run one container manually. Set `CHAT_ON_STEROIDS_DIR` to the path shown by
Settings → Harnesses for the Chat On Steroids row:

```bash
docker build -t agents-devtools .
docker run --rm -p 3456:3456 \
  -v "$HOME/.claude:/data/.claude:ro" \
  -v "$HOME/.codex:/data/.codex:ro" \
  -v "$CHAT_ON_STEROIDS_DIR:/data/chat-on-steroids:ro" \
  agents-devtools
```

| Variable | Default | Description |
|---|---|---|
| `CLAUDE_ROOT` | `~/.claude` | Claude data directory |
| `CODEX_HOME` | `~/.codex` | Codex rollout root |
| `CHAT_ON_STEROIDS_HOME` | auto-detected | Chat On Steroids desktop store (retired home variable is a one-time migration source) |
| `HOST` | `0.0.0.0` | Bind address |
| `PORT` | `3456` | Listen port |

The image runs as the non-root `node` user with `no-new-privileges`, drops all
capabilities and has a healthcheck at `/api/version`. The standalone server
makes no outbound calls of its own. For maximum isolation, add `--network none`
or use `network_mode: none`. See [docs/DOCKER.md](docs/DOCKER.md) for the full
container and Kiri guide.

## Harness configuration

Open **Settings → Harnesses**. The page lists every registered source, its availability and project count:

- **Claude Code** — always on; its root is configured in General settings.
- **Codex CLI**, **JSONL exports** and **Chat On Steroids** — enable/disable and optional root override.
- **JSONL exports** — the base row is a container; each profile or root override appears beneath it with its own count and control.
- **Detection-only rows** — Cursor, Cline, Roo Code, Goose, Copilot CLI, Qwen Code, Kimi Code, OpenHands, Antigravity, Windsurf, Gemini CLI, Continue, OpenCode and DeepSeek Harness display a probed root and “no reader yet”; they cannot be enabled because no reader exists.
- **Ordering** — deep, general-purpose readers lead; Chat On Steroids stays registered and supported but sits last among the readable sources.

A JSON / JSONL profile is data, not code:

```json
{
  "id": "acme",
  "name": "Acme sessions",
  "rootPath": "D:\\acme\\sessions",
  "format": "jsonl",
  "sessionGrouping": "field",
  "fieldMap": {
    "sessionId": "meta.thread",
    "timestamp": "ts",
    "role": "speaker",
    "text": "message.text"
  }
}
```

See [the profile contract](docs/HARNESS-MATRIX.md#generic-jsonjsonl-profile-contract) for the full field map.

## Configuration and data

- Configuration: `~/.claude/agents-devtools-config.json`
- Notifications: `~/.claude/agents-devtools-notifications.json`
- Existing legacy config and notification files from before the rebrand are read once and migrated automatically.
- Claude sessions: `~/.claude/projects/`
- Chat On Steroids and Codex stores are opened read-only.

No session data is uploaded. The only automatic network request is the GitHub Releases update check in the Electron build; SSH is user-initiated.

## Architecture

```text
Harness adapter
  ├─ identity + discoverRoot()
  ├─ sessionSource()
  └─ createStores()
        ↓
HarnessAggregator ── project/session routing, search, descriptors
        ↓
ProjectScanner / SessionParser / FileWatcher / IPC
        ↓
React renderer: dashboard, transcript, context, tools, Task cards
```

- `src/main/harness/` — adapters, registry, stores, normalizers
- `src/main/services/discovery/HarnessAggregator.ts` — the store/index seam
- `src/renderer/components/settings/sections/HarnessesSection.tsx` — Settings rows and profile editor
- `src/main/harness/DESIGN.md` and `REGISTERED.md` — implementation decisions and registered sources

## Documentation

- [Docker and Kiri guide](docs/DOCKER.md)
- [Harness adapters and limitations](HARNESS-ADAPTERS.md)
- [Harness matrix](docs/HARNESS-MATRIX.md)
- [Website](https://alot1z.github.io/agents-devtools/)
- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)
- [Security](SECURITY.md)

The website is static in `docs/` and deployed by [the Pages workflow](.github/workflows/pages.yml), which enables Pages on its first run. Pushes to `main` publish it at <https://alot1z.github.io/agents-devtools/>. If repository policy blocks automatic enablement, set **Settings → Pages → Build and deployment** to **GitHub Actions** once.

## Development quality gate

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Tests use generated fixture SQLite databases and JSON/JSONL files in the OS temp directory. Nothing in the test suite reads or writes a real harness store.

## Upstream and license

This project is a fork of [claude-devtools](https://github.com/matt1398/claude-devtools), released under the MIT license. The original copyright notice is preserved in [LICENSE](LICENSE). The fork's own changes are also MIT-licensed.

If you need the original Claude-only tool, use the upstream project. If you want a local session debugger that can see multiple agents, you are in the right place.
