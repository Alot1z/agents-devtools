import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import { RETIRED_HARNESS_ID } from '@main/harness/chatOnSteroidsMigration';
import { ConfigManager } from '@main/services/infrastructure/ConfigManager';

let tempRoot: string | null = null;

function fixtureDir(): string {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-devtools-config-'));
  return tempRoot;
}

afterEach(() => {
  if (tempRoot) {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    tempRoot = null;
  }
});

describe('ConfigManager branding migration', () => {
  it('reads a legacy claude-devtools config and writes the agents-devtools filename', async () => {
    const root = fixtureDir();
    const legacyPath = path.join(root, 'claude-devtools-config.json');
    const nextPath = path.join(root, 'agents-devtools-config.json');
    fs.writeFileSync(
      legacyPath,
      JSON.stringify({
        general: { theme: 'light' },
        harnesses: {
          enabled: { [RETIRED_HARNESS_ID]: false },
          roots: {},
          profiles: [],
        },
      }),
      'utf8'
    );

    const manager = new ConfigManager(nextPath);
    await manager.initialize();

    expect(manager.getConfig().general.theme).toBe('light');
    expect(manager.getConfig().harnesses.enabled['chat-on-steroids']).toBe(false);
    expect(manager.getConfig().harnesses.enabled[RETIRED_HARNESS_ID]).toBeUndefined();
    expect(fs.existsSync(nextPath)).toBe(true);
    const migrated = JSON.parse(fs.readFileSync(nextPath, 'utf8')) as {
      general: { theme: string };
      harnesses: { enabled: Record<string, boolean> };
    };
    expect(migrated.general.theme).toBe('light');
    expect(migrated.harnesses.enabled['chat-on-steroids']).toBe(false);
    expect(migrated.harnesses.enabled[RETIRED_HARNESS_ID]).toBeUndefined();
  });

  it('prefers the new config file when both names exist', async () => {
    const root = fixtureDir();
    const legacyPath = path.join(root, 'claude-devtools-config.json');
    const nextPath = path.join(root, 'agents-devtools-config.json');
    fs.writeFileSync(legacyPath, JSON.stringify({ general: { theme: 'light' } }), 'utf8');
    fs.writeFileSync(nextPath, JSON.stringify({ general: { theme: 'dark' } }), 'utf8');

    const manager = new ConfigManager(nextPath);
    await manager.initialize();

    expect(manager.getConfig().general.theme).toBe('dark');
  });
});
