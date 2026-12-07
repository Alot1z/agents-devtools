# Harness seam design notes

**Id:** harness-seam-design-001
**Type:** decision
**Status:** active (pass 1 path seam shipped; pass 2 stores shipped)
**Evidence:** source, harness tests, fixture and real-store verification recorded in HARNESS-ADAPTERS.md
**Source:** staged harness diff; harness tests; this session's code review
**Revisit when:** a new native store needs harness-specific semantics, or the Claude root-override singleton is retired

## What the seam models

The registry owns four adapters:

| Adapter | What it reads |
|---|---|
| `claude` | Existing Claude JSONL tree, through `pathDecoder.ts` unchanged |
| `freebuff` | Chat On Steroids `desktop-v2.db` stores, read-only SQLite (internal id retained) |
| `codex` | Codex CLI date-sharded `rollout-*.jsonl` files |
| `jsonl` | User-configured Claude-shaped or field-mapped JSON/JSONL exports |

A `HarnessAdapter` describes WHERE a harness keeps its session data and WHO it
is: root discovery, projects/todos layout, session-file discovery naming, path
encoding/decoding and static identity. Adapters whose sessions are not one
file per session additionally implement `createStores()` and return a
`HarnessSessionStore` (projects, sessions, messages, fingerprint, change
tokens). Message normalisation lives in `normalize/` and produces the existing
`ParsedMessage` IR, so the renderer needs no harness-specific transcript path.

## Why a registry and stores

The registry gives the app one lookup surface by harness id. New native
harnesses register an adapter; JSON/JSONL exports need only a Settings profile.
The aggregator merges store projects into the existing domain model and routes
Claude projects through the original scanner/parser path unchanged.

Claude's path behaviour remains the contract: explicit root argument →
config-driven `claudeBasePathOverride` singleton → `~/.claude`. The Claude
adapter is the only place that owns the singleton knowledge, so it can later be
moved behind `setRootOverride()` or removed without touching other consumers.
A bare `CLAUDE_ROOT` is still read only by standalone.ts, exactly as before.

## Read-only boundary

Harness stores and probes are read-only. They never write a native database or
session file. Renderer path validation was deliberately not widened to harness
roots: store reads happen in the main process with `fs`, while the renderer
allowlist remains the Claude data boundary. Detection-only probes check root
existence only and never list session contents.

## Known gaps

- Chat On Steroids subagent trees have no verified sample and are not rendered.
- Detection-only harness formats (Gemini, Continue, OpenCode, DeepSeek, Cursor,
  Cline, Roo Code, Goose, Copilot CLI, Qwen Code, Kimi Code, OpenHands,
  Antigravity and Windsurf) are unverified; they appear in Settings but are not
  session sources.
- Harness change detection is a 4-second token poll where the store cannot
  emit a portable change stream.
- Remote/SSH contexts still read only the remote `~/.claude` tree.
