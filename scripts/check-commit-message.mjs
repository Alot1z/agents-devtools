import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const messagePath = process.argv[2];
const repoRoot = path.resolve(process.argv[3] || process.cwd());
const toolsRoot = path.resolve(
  process.env.AGENT_TOOLS_ROOT || path.join(repoRoot, '../../../.agent-tools')
);
const scannerPath = path.join(
  toolsRoot,
  'skills/agent-principles/tools/watermark.mjs'
);

const failures = [];

if (!messagePath || !fs.existsSync(messagePath)) {
  console.error('commit guard: no commit message file was supplied');
  process.exit(1);
}

if (!fs.existsSync(scannerPath)) {
  console.error(`commit guard: scanner not found at ${scannerPath}`);
  console.error('commit guard: refusing the commit because the policy cannot be checked');
  process.exit(1);
}

const { hasWatermark } = await import(pathToFileURL(scannerPath).href);

// 1. The message must be free of attribution and retired brand names.
const message = fs.readFileSync(messagePath, 'utf8');
for (const line of message.split(/\r?\n/)) {
  if (hasWatermark(line, { allowOwner: false })) {
    failures.push(`message: ${line}`);
  }
}

// 2. Committed content must be free of them too. Only added lines are checked:
// a commit that removes a banned line has to stay possible. The pattern comes
// from the shared scanner, so this file never restates it.
let stagedDiff = '';
try {
  stagedDiff = execFileSync(
    'git',
    [
      '-c',
      'safe.directory=*',
      'diff',
      '--cached',
      '--no-color',
      '--no-ext-diff',
      '--unified=0',
    ],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }
  );
} catch (error) {
  console.error(
    `commit guard: could not read the staged diff: ${
      error instanceof Error ? error.message : String(error)
    }`
  );
  process.exit(1);
}

for (const line of stagedDiff.split(/\r?\n/)) {
  if (!line.startsWith('+') || line.startsWith('+++')) {
    continue;
  }
  const added = line.slice(1);
  if (hasWatermark(added, { allowOwner: false })) {
    failures.push(`staged: ${added.trim()}`);
  }
}

// 3. Identity must be the GitHub noreply address, never a personal mailbox.
// A partial commit does not export the identity variables, so fall back to the
// identity Git itself resolved for this commit.
const NOREPLY = /@users\.noreply\.github\.com$/i;
const GITHUB_NOREPLY = /^noreply@github\.com$/i;

function resolvedEmail(variable, identVariable) {
  const fromEnvironment = (process.env[variable] || '').trim();
  if (fromEnvironment) {
    return { email: fromEnvironment, source: variable };
  }
  try {
    const ident = execFileSync(
      'git',
      ['-c', 'safe.directory=*', 'var', identVariable],
      { cwd: repoRoot, encoding: 'utf8' }
    ).trim();
    const match = ident.match(/<([^>]*)>/);
    return { email: (match?.[1] ?? '').trim(), source: `git config (${identVariable})` };
  } catch {
    return { email: '', source: variable };
  }
}

for (const [variable, identVariable] of [
  ['GIT_AUTHOR_EMAIL', 'GIT_AUTHOR_IDENT'],
  ['GIT_COMMITTER_EMAIL', 'GIT_COMMITTER_IDENT'],
]) {
  const { email, source } = resolvedEmail(variable, identVariable);
  if (!email) {
    failures.push(`identity: ${source} is unset; configure a GitHub noreply email`);
  } else if (!NOREPLY.test(email) && !GITHUB_NOREPLY.test(email)) {
    failures.push(`identity: ${source}=${email} is not a GitHub noreply address`);
  }
}

if (failures.length > 0) {
  console.error('commit guard: refusing this commit;');
  for (const line of failures) console.error(`  ${line}`);
  console.error('Remove the flagged lines, or commit with a GitHub noreply identity.');
  process.exit(1);
}

console.log('commit guard: message, staged content and identity are policy-clean');
