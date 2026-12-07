# Harness registry decision

**Id:** adopt-harness-registry-001
**Type:** decision
**Status:** active
**Evidence:** harness tests, fixture stores, real local stores read read-only (see HARNESS-ADAPTERS.md)
**Source:** staged harness diff; harness test coverage; this session's seamed code review
**Revisit when:** a new native store needs semantics the `HarnessSessionStore` contract cannot express, or the registry fallback behavior changes

## Decision

Use a single harness registry (`HarnessRegistry` + `harnessRegistry`) with four
built-in adapters: Claude (`claude`), Codex CLI (`codex`), generic JSON/JSONL
exports (`jsonl`) and Chat On Steroids (`freebuff`, internal id retained). Route path consumers through
`harnessRegistry.sessionSource('claude')` or `claudeAdapter.sessionSource()`;
route store-backed projects through `HarnessAggregator`.

## Scope of the seam

The seam covers four concerns that would otherwise leak into every consumer:

1. Root discovery, projects/todos layout, session-file discovery naming and
   path encoding/decoding for Claude (delegated bit-identically to the existing
   `pathDecoder.ts`).
2. Read-only session stores for harnesses that are not one-file-per-session
   (SQLite, date-sharded rollouts, JSON/JSONL profiles).
3. Normalisation of store messages and exact-equivalence tool renames into the
   existing `ParsedMessage` / tool IR.
4. Project/session routing and Settings descriptors through the aggregator, so
   the sidebar, parser, watcher, search and IPC stay harness-agnostic.

It does not replace Claude's JSONL parser. A project the aggregator does not
own follows the original scanner/parser path byte-for-byte.

## Rejected alternatives

- Leave every consumer reading `pathDecoder` directly. Rejected because adding a
  second harness would require editing each Claude consumer instead of
  registering an adapter.
- Make the registry the only root-resolution authority on day one. Rejected
  because the path seam must preserve the surviving
  `claudeBasePathOverride` singleton exactly until it is deliberately retired.
- Parse every harness into a separate renderer model. Rejected because the
  normalisation layer already converts stores into the shared IR, and a second
  model would duplicate the tool viewers and chunk builder.

## Known tech debt carried by this decision

The module-level `claudeBasePathOverride` singleton in
`src/main/utils/pathDecoder.ts` still exists. The Claude adapter owns the only
knowledge of that mechanism today, so it can be moved behind
`setRootOverride()` or removed later without touching other code.

## Evidence gap

No maintainer rationale was captured in this session for the original pass-1
seam. The decision is inferred from the shape of the staged change and the test
coverage, not confirmed by the person who chose the seam; pass 2's behavior is
recorded and verified in `HARNESS-ADAPTERS.md`.
