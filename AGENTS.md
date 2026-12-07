# Agent policy

This repository follows the local governance in `../../../.agent-tools`.
The rules below are mandatory for every contributor and coding agent.

## Provenance

- Do not add AI-agent attribution trailers, generator footers, vendor
  attribution, or tool branding to commits, pull requests, issues, docs or
  generated artifacts.
- Use `../../../.agent-tools/skills/agent-principles/tools/gh-commit.mjs` for
  publication. Do not use the harness commit path or an ordinary `git push`.
- Run the range scanner before publication:
  `git log --format=%B <range> | node ../../../.agent-tools/skills/agent-principles/tools/scan-stdin.mjs`.
- Commit identity must be the verified GitHub noreply identity; run
  `gh-commit.mjs identity` and `gh-commit.mjs verify` before publishing.

The owner exception in the shared scanner is deliberately disabled here: no
trailer of any kind is accepted, including the owner's own co-author line.

## Retired brand

- The current product name is Chat On Steroids. The retired name must not
  appear as a literal in any tracked file: not in identifiers, file names,
  fixtures, docs, comments, screenshots or environment variables.
- Compatibility that still has to recognise data written by older builds
  assembles the retired name at runtime from code points, as
  `src/main/harness/chatOnSteroidsMigration.ts` and
  `scripts/audit-retired-brand.mjs` do. Never spell it out to satisfy a test.
- `node scripts/audit-retired-brand.mjs` is the audit: any tracked hit, or any
  unclassified hit outside `node_modules/` and `out/`, fails.
- Historical commits keep their original content. The rule governs the files
  in the tree, not the trees of already-published commits.

## Commit identity and personal data

- Author and committer email addresses in reachable history are masked to
  GitHub noreply form. A personal mailbox may not appear in a commit header,
  and the guard refuses one.
- Never commit personal home paths, usernames, private email addresses,
  credentials, tokens, private keys, session contents or machine-specific
  configuration.
- Use portable placeholders such as `%USERPROFILE%`, `$HOME` or `<HOME>` in
  documentation and fixtures.
- Keep secrets in the local secret store or environment, never in tracked
  files, fixtures, screenshots or logs.

## Local commit guard

Run `node scripts/install-git-hooks.mjs` once per clone. It sets
`core.hooksPath` to `.githooks`; `.githooks/commit-msg` invokes
`scripts/check-commit-message.mjs`, which imports the single `.agent-tools`
watermark scanner with the owner exception disabled and refuses the commit
when any of these fail:

1. the message contains a banned attribution or brand line;
2. a staged added line contains one — removals are still allowed, so a commit
   that takes the retired name out can always be made;
3. `GIT_AUTHOR_EMAIL` or `GIT_COMMITTER_EMAIL` is not a GitHub noreply address.

If the scanner cannot be found, the guard fails closed. Set
`AGENT_TOOLS_ROOT` only when the checkout is not beside the standard
`.agent-tools` directory.

## Scope

These rules govern metadata, identity and publication only. They do not
authorize rewriting, deleting or changing business source behaviour. Preserve
the existing uncommitted worktree when the task does not ask for it.
