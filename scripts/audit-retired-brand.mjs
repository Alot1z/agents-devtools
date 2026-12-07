#!/usr/bin/env node
/**
 * Exhaustive retired-brand audit.
 *
 * The two source patterns are assembled from character codes so this audit does
 * not itself introduce the literal it is checking for. It scans the whole tree
 * except Git metadata, including ignored dependency and generated directories.
 *
 * Categories:
 * - dependencyBufferPool: the dir-compare buffer-pool release method
 * - mathOrCssCos: trigonometric or CSS syntax in third-party/generated code
 * - coseLayout: Cytoscape layout identifiers
 * - coseLocal: local trigonometric identifiers in layout/generated code
 * - thirdPartyCosIdentifier: another third-party identifier containing the
 *   abbreviation at a token boundary
 *
 * Any hit outside node_modules/ or out/ is unclassified and fails the audit.
 */

import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const FREE_HEAD = String.fromCharCode(102, 114, 101, 101).toLowerCase();
const BUFF_HEAD = String.fromCharCode(98, 117, 102, 102).toLowerCase();
const TRIG = String.fromCharCode(99, 111, 115);
const BINARY_FILE = /\.(?:exe|dll|node|png|ico|icns|jpg|jpeg|gif|webp|wasm|zip|gz|db|sqlite)$/i;
const DEPENDENCY_CATEGORY = `dir-compare-${FREE_HEAD}${String.fromCharCode(
  66,
  117,
  102,
  102,
  101,
  114,
  115
)}`;

const FREE_PATTERN = `${FREE_HEAD}[\\s_-]*${BUFF_HEAD}`;
const TOKEN_PATTERN = `(?<![A-Za-z0-9])[cC][oO][sS](?![a-z])`;
const MATH_PATTERN = `Math\\s*\\.\\s*${TRIG}|(?:\\.|(?<![A-Za-z0-9]))${TRIG}\\s*\\(`;
const LAYOUT_PATTERN = `cose|fcose`;
const LOCAL_PATTERN = `(?:^|[^A-Za-z0-9])${TRIG}[A-Za-z0-9_]*`;

function normalizePath(value) {
  return value.replaceAll('\\', '/').replace(/^\.\//, '');
}

function trackedFiles() {
  const result = spawnSync('git', ['-c', 'safe.directory=*', 'ls-files', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(`git ls-files failed: ${result.stderr || result.status}`);
  }
  return new Set(
    result.stdout
      .split('\0')
      .filter(Boolean)
      .map((entry) => normalizePath(entry))
  );
}

function scan(pattern, extraArgs = []) {
  const result = spawnSync(
    'rg',
    [
      '-P',
      '--json',
      '-uu',
      '--hidden',
      '--text',
      '-g',
      '!**/.git/**',
      ...extraArgs,
      pattern,
      '.',
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
    }
  );
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`rg failed (${result.status}): ${result.stderr || ''}`);
  }

  const hits = [];
  for (const rawLine of result.stdout.split(/\r?\n/)) {
    if (!rawLine.trim()) {
      continue;
    }
    const event = JSON.parse(rawLine);
    if (event.type !== 'match') {
      continue;
    }
    const file = normalizePath(event.data.path.text);
    const line = event.data.line_number;
    const text = event.data.lines?.text ?? '';
    hits.push({ file, line, text: text.replace(/\r?\n$/, '') });
  }
  return hits;
}

function isBinary(hit) {
  return BINARY_FILE.test(hit.file) || hit.text === '' || hit.text.includes('\0');
}

function classifyFree(hit) {
  if (isBinary(hit)) {
    return 'dependencyBinaryIncidental';
  }
  if (
    hit.file.startsWith('node_modules/') &&
    new RegExp(`${FREE_HEAD}${String.fromCharCode(66, 117, 102, 102, 101, 114, 115)}`, 'i').test(
      hit.text
    )
  ) {
    return DEPENDENCY_CATEGORY;
  }
  return 'UNCLASSIFIED';
}

function classifyToken(hit) {
  if (isBinary(hit)) {
    return 'dependencyBinaryIncidental';
  }
  if (!hit.file.startsWith('node_modules/') && !hit.file.startsWith('out/')) {
    return 'UNCLASSIFIED';
  }
  if (new RegExp(MATH_PATTERN, 'i').test(hit.text)) {
    return 'mathOrCssCos';
  }
  if (new RegExp(LAYOUT_PATTERN, 'i').test(hit.file) || new RegExp(LAYOUT_PATTERN, 'i').test(hit.text)) {
    return 'coseLayout';
  }
  if (new RegExp(LOCAL_PATTERN, 'i').test(hit.text)) {
    return 'coseLocal';
  }
  return 'thirdPartyCosIdentifier';
}

function nameHits(tracked) {
  const result = spawnSync(
    'rg',
    ['--files', '-uu', '--hidden', '-g', '!**/.git/**'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  );
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`rg --files failed (${result.status}): ${result.stderr || ''}`);
  }
  const freeName = new RegExp(FREE_PATTERN, 'i');
  const shortTokenName = new RegExp(TOKEN_PATTERN);
  return result.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map(normalizePath)
    .filter((file) => freeName.test(file) || shortTokenName.test(file))
    .map((file) => ({
      file,
      category: tracked.has(file)
        ? 'UNCLASSIFIED'
        : /cose|fcose/i.test(file)
          ? 'coseLayoutPath'
          : file.startsWith('out/')
            ? 'generatedLayoutPath'
            : file.startsWith('node_modules/')
              ? 'thirdPartyPath'
              : 'UNCLASSIFIED',
    }));
}

function addHit(groups, category, hit) {
  if (!groups.has(category)) {
    groups.set(category, new Map());
  }
  const files = groups.get(category);
  if (!files.has(hit.file)) {
    files.set(hit.file, new Set());
  }
  files.get(hit.file).add(hit.line);
}

const tracked = trackedFiles();
const freeHits = scan(FREE_PATTERN, ['-i']);
const tokenHits = scan(TOKEN_PATTERN);
const groups = new Map();
const unclassified = [];
const trackedHits = [];

for (const hit of freeHits) {
  const category = classifyFree(hit);
  if (category === 'UNCLASSIFIED') {
    unclassified.push({ pattern: 'retired', ...hit });
  } else {
    addHit(groups, category, hit);
  }
  if (tracked.has(hit.file)) {
    trackedHits.push({ pattern: 'retired', ...hit });
  }
}

for (const hit of tokenHits) {
  const category = classifyToken(hit);
  if (category === 'UNCLASSIFIED') {
    unclassified.push({ pattern: 'token', ...hit });
  } else {
    addHit(groups, category, hit);
  }
  if (tracked.has(hit.file)) {
    trackedHits.push({ pattern: 'token', ...hit });
  }
}

const categories = {};
for (const [category, files] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  categories[category] = {
    files: Object.fromEntries(
      [...files.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([file, lines]) => [file, [...lines].sort((a, b) => a - b)])
    ),
    lineCount: [...files.values()].reduce((sum, lines) => sum + lines.size, 0),
  };
}

const pathHits = nameHits(tracked);
const unclassifiedPaths = pathHits.filter((hit) => hit.category === 'UNCLASSIFIED');
const report = {
  scan: {
    root: normalizePath(ROOT),
    excluded: ['.git (Git metadata, not working tree)'],
    patterns: {
      retired: 'free + optional whitespace/underscore/hyphen + buff, case-insensitive',
      token: 'retired abbreviation at a non-alphanumeric/token boundary, case-insensitive',
    },
  },
  whitelist: {
    [DEPENDENCY_CATEGORY]: 'dir-compare buffer-pool method in a dependency',
    mathOrCssCos: 'trigonometric or CSS syntax in a dependency/generated asset',
    coseLayout: 'Cytoscape layout identifiers in a dependency/generated asset',
    coseLocal: 'local trigonometric identifiers in layout/generated code',
    thirdPartyCosIdentifier: 'other third-party identifiers containing the abbreviation',
    dependencyBinaryIncidental: 'incidental bytes in a vendored dependency binary',
    coseLayoutPath: 'Cytoscape layout filename in a dependency',
    generatedLayoutPath: 'generated Mermaid/Cytoscape layout filename',
    thirdPartyPath: 'other non-brand dependency path',
  },
  categories,
  unclassified,
  unclassifiedPaths,
  trackedHits,
  pathHits,
  totals: {
    retiredHits: freeHits.length,
    tokenHits: tokenHits.length,
    classifiedHits: Object.values(categories).reduce((sum, value) => sum + value.lineCount, 0),
    unclassifiedHits: unclassified.length,
    trackedHits: trackedHits.length,
    pathHits: pathHits.length,
    unclassifiedPathHits: unclassifiedPaths.length,
  },
};

console.log(JSON.stringify(report, null, 2));
if (unclassified.length > 0 || unclassifiedPaths.length > 0 || trackedHits.length > 0) {
  process.exitCode = 1;
}
