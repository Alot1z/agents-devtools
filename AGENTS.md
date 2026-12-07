# Agent policy

This repository follows the local governance in `../../../.agent-tools`.
The rules below are mandatory for every contributor and coding agent.

## Provenance

- Do not add AI-agent attribution trailers, generated-by markers, vendor
  attribution, or tool branding to commits, pull requests, issues, docs or
  generated artifacts.
- Use `../../../.agent-tools/skills/agent-principles/tools/gh-commit.mjs` for
  publication. Do not use the harness commit path or an ordinary `git push`.
- Run the range scanner before publication:
  `git log --format=%B <range> | node ../../../.agent-tools/skills/agent-principles/tools/scan-stdin.mjs`.
- Commit identity must be the verified GitHub noreply identity; run
  `gh-commit.mjs identity` and `gh-commit.mjs verify` before publishing.

## Personal data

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
watermark scanner with the owner exception disabled. A commit containing a
banned attribution line is rejected before it is created.

If the scanner cannot be found, the guard fails closed. Set
`AGENT_TOOLS_ROOT` only when the checkout is not beside the standard
`.agent-tools` directory.

## Scope

These rules govern metadata and publication only. They do not authorize
rewriting, deleting or changing business source behaviour. Preserve the
harness compatibility identifiers and the existing uncommitted worktree.
