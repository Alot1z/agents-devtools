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
const message = fs.readFileSync(messagePath, 'utf8');
const bad = message
  .split(/\r?\n/)
  .filter((line) => hasWatermark(line, { allowOwner: false }));

if (bad.length > 0) {
  console.error('commit guard: refusing attribution or banned provenance:');
  for (const line of bad) console.error(`  ${line}`);
  console.error('Remove the flagged lines and commit again.');
  process.exit(1);
}

console.log('commit guard: message is provenance-clean');
