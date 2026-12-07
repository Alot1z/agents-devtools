import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import { FIXTURE_PROJECT_DIR, writeChatOnSteroidsFixture } from './helpers';

import { ProjectScanner } from '@main/services/discovery/ProjectScanner';
import { HarnessAggregator } from '@main/services/discovery/HarnessAggregator';

let tempRoot: string | null = null;
let disposeScanner: (() => void) | null = null;

function makeScanner(root: string): ProjectScanner {
  // An existing but empty Claude tree: harness-only operation without the
  // "projects directory does not exist" warning path.
  const emptyClaudeDir = path.join(root, 'empty-claude-projects');
  fs.mkdirSync(emptyClaudeDir, { recursive: true });
  const aggregator = new HarnessAggregator({
    getConfig: () => ({
      enabled: { codex: false, jsonl: false },
      roots: { 'chat-on-steroids': root },
      profiles: [],
    }),
  });
  disposeScanner = () => aggregator.dispose();
  return new ProjectScanner(
    emptyClaudeDir,
    path.join(root, 'no-claude-todos'),
    undefined,
    aggregator
  );
}

afterEach(async () => {
  disposeScanner?.();
  disposeScanner = null;
  if (tempRoot) {
    // SQLite handle release on Windows is not always synchronous.
    await new Promise((resolve) => setTimeout(resolve, 50));
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    tempRoot = null;
  }
});

describe('ProjectScanner harness routing', () => {
  it('lists harness projects even without a Claude projects directory', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scanner-harness-'));
    writeChatOnSteroidsFixture(tempRoot);
    const scanner = makeScanner(tempRoot);

    const projects = await scanner.scan();
    expect(projects.some((project) => project.id === FIXTURE_PROJECT_DIR)).toBe(true);
  });

  it('returns harness sessions from global search', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scanner-harness-'));
    writeChatOnSteroidsFixture(tempRoot);
    const scanner = makeScanner(tempRoot);

    const result = await scanner.searchAllProjects('needle', 10);
    expect(result.results.length).toBeGreaterThanOrEqual(2);
    expect(result.results.every((hit) => hit.projectId === FIXTURE_PROJECT_DIR)).toBe(true);
  });

  it('finds harness sessions by exact and partial id', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scanner-harness-'));
    writeChatOnSteroidsFixture(tempRoot);
    const scanner = makeScanner(tempRoot);

    const exact = await scanner.findSessionById('thread-one');
    expect(exact.found).toBe(true);
    expect(exact.projectId).toBe(FIXTURE_PROJECT_DIR);
    expect(exact.session?.harness).toBe('chat-on-steroids');

    const partial = await scanner.findSessionsByPartialId('thread', 10);
    expect(partial.found).toBe(true);
    expect(partial.results[0]?.session.id).toBe('thread-one');

    const missing = await scanner.findSessionById('00000000-0000-0000-0000-000000000000');
    expect(missing.found).toBe(false);
  });
});
