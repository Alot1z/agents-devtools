import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import { probeOtherHarnesses } from '@main/harness';

let tempRoot: string | null = null;

function makeHome(): string {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-detect-'));
  return tempRoot;
}

afterEach(() => {
  if (tempRoot) {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    tempRoot = null;
  }
});

describe('detection-only harness probes', () => {
  it('detects known home roots and does not invent an absent one', () => {
    const home = makeHome();
    fs.mkdirSync(path.join(home, '.gemini'));
    fs.mkdirSync(path.join(home, '.continue', 'sessions'), { recursive: true });
    fs.mkdirSync(path.join(home, '.local', 'share', 'opencode'), { recursive: true });

    const results = probeOtherHarnesses({ home, env: {} });
    expect(results.find((result) => result.id === 'gemini')).toMatchObject({
      detected: true,
      root: path.join(home, '.gemini'),
    });
    expect(results.find((result) => result.id === 'continue')?.detected).toBe(true);
    expect(results.find((result) => result.id === 'opencode')?.detected).toBe(true);
    expect(results.find((result) => result.id === 'deepseek')).toMatchObject({
      detected: false,
      detail: 'no known root found; no reader yet',
    });
  });

  it('distinguishes an existing Continue root from its missing sessions directory', () => {
    const home = makeHome();
    fs.mkdirSync(path.join(home, '.continue'));

    const result = probeOtherHarnesses({ home, env: {} }).find(
      (entry) => entry.id === 'continue'
    );
    expect(result?.detected).toBe(false);
    expect(result?.detail).toContain('sessions/ is missing');
  });

  it('checks Windows local-app-data roots for OpenCode and DeepSeek', () => {
    const home = makeHome();
    const localAppData = path.join(home, 'localappdata');
    fs.mkdirSync(path.join(localAppData, 'opencode'), { recursive: true });
    fs.mkdirSync(path.join(localAppData, 'DeepSeek'), { recursive: true });

    const results = probeOtherHarnesses({ home, env: { LOCALAPPDATA: localAppData } });
    expect(results.find((result) => result.id === 'opencode')?.detected).toBe(true);
    expect(results.find((result) => result.id === 'deepseek')?.detected).toBe(true);
  });

  it('does not treat a regular file as a harness root', () => {
    const home = makeHome();
    fs.writeFileSync(path.join(home, '.gemini'), 'not a directory');

    const result = probeOtherHarnesses({ home, env: {} }).find(
      (entry) => entry.id === 'gemini'
    );
    expect(result?.detected).toBe(false);
    expect(result?.detail).toBe('no known root found; no reader yet');
  });

  it('detects the expanded editor and agent roots', () => {
    const home = makeHome();
    const roots: [string, string[]][] = [
      ['cursor', ['.cursor']],
      ['cline', ['.cline']],
      ['roo', ['.roo']],
      ['goose', ['.local', 'share', 'goose', 'sessions']],
      ['copilot', ['.copilot', 'session-state']],
      ['qwen', ['.qwen', 'projects']],
      ['kimi', ['.kimi-code', 'sessions']],
      ['openhands', ['.openhands']],
      ['antigravity', ['.antigravity']],
      ['windsurf', ['.codeium', 'windsurf']],
    ];
    for (const [, segments] of roots) {
      fs.mkdirSync(path.join(home, ...segments), { recursive: true });
    }

    const results = probeOtherHarnesses({ home, env: {} });
    for (const [id] of roots) {
      expect(results.find((result) => result.id === id)?.detected, id).toBe(true);
    }
  });

  it('honours harness root overrides without reading session contents', () => {
    const home = makeHome();
    const geminiHome = path.join(home, 'custom-gemini');
    fs.mkdirSync(geminiHome);

    const result = probeOtherHarnesses({
      home,
      env: { GEMINI_HOME: geminiHome },
    }).find((entry) => entry.id === 'gemini');
    expect(result).toMatchObject({ detected: true, root: geminiHome });
    expect(result?.detail).toContain('root detected');
  });
});