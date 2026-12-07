import { createHash } from 'crypto';
import { DatabaseSync } from 'node:sqlite';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  CHAT_ON_STEROIDS_HARNESS_ID,
  RETIRED_HARNESS_ID,
  RETIRED_HOME_ENV,
  RETIRED_SESSION_NOTICE,
  RETIRED_STORE_DIR,
  defaultChatOnSteroidsRoot,
  migrateChatOnSteroidsConfig,
  migrateChatOnSteroidsData,
  retiredChatOnSteroidsRoot,
} from '@main/harness/chatOnSteroidsMigration';
import { ChatOnSteroidsStore } from '@main/harness/stores/ChatOnSteroidsStore';

const PROJECT_DIR = 'legacy-project-11111111-2222-3333-4444-555555555555';
const THREAD_ID = 'legacy-thread';
const tempRoots: string[] = [];

let tempRoot: string | null = null;

function fixtureDir(prefix = 'chat-on-steroids-migration-'): string {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(tempRoot);
  return tempRoot;
}

function seedProject(
  root: string,
  projectDir: string,
  harnessId: string,
  title: string
): string {
  const dir = path.join(root, 'projects', projectDir);
  fs.mkdirSync(dir, { recursive: true });
  const databasePath = path.join(dir, 'desktop-v2.db');
  const db = new DatabaseSync(databasePath);
  db.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, root_path TEXT, created_at INTEGER);
    CREATE TABLE threads (
      id TEXT PRIMARY KEY, project_id TEXT, title TEXT, harness_id TEXT,
      model TEXT, created_at INTEGER, updated_at INTEGER, turn_state TEXT
    );
    CREATE TABLE messages (
      seq INTEGER, thread_id TEXT, role TEXT, parts_json TEXT,
      metrics_json TEXT, ts INTEGER, attachments_json TEXT,
      PRIMARY KEY (thread_id, seq)
    );
  `);
  const createdAt = 1_700_000_000_000;
  db.prepare('INSERT INTO projects VALUES (?, ?, ?)').run(
    'p1',
    path.join(root, 'workspace'),
    createdAt
  );
  db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    THREAD_ID,
    'p1',
    title,
    harnessId,
    'test/model',
    createdAt,
    createdAt + 1000,
    'idle'
  );
  const insert = db.prepare(
    `INSERT INTO messages (seq, thread_id, role, parts_json, metrics_json, ts, attachments_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  insert.run(
    1,
    THREAD_ID,
    'user',
    JSON.stringify([{ kind: 'text', text: 'legacy question' }]),
    null,
    createdAt,
    null
  );
  insert.run(
    2,
    THREAD_ID,
    'assistant',
    JSON.stringify([
      { kind: 'text', text: 'legacy answer' },
      { kind: 'notice', text: RETIRED_SESSION_NOTICE },
    ]),
    null,
    createdAt + 1000,
    null
  );
  db.close();
  return databasePath;
}

function readHarnessId(databasePath: string): string | null {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const row = db
      .prepare('SELECT harness_id FROM threads WHERE id = ?')
      .get(THREAD_ID) as { harness_id?: unknown } | undefined;
    return typeof row?.harness_id === 'string' ? row.harness_id : null;
  } finally {
    db.close();
  }
}

/** Stable content digest so an idempotent run can be compared byte-for-byte. */
function treeDigest(root: string): string {
  const hash = createHash('sha256');
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name)
    )) {
      const full = path.join(dir, entry.name);
      hash.update(path.relative(root, full));
      if (entry.isDirectory()) {
        walk(full);
      } else {
        hash.update(fs.readFileSync(full));
      }
    }
  };
  walk(root);
  return hash.digest('hex');
}

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
  tempRoot = null;
});

describe('Chat On Steroids migration', () => {
  it('copies the retired store forward, rewrites its ids and reads the sessions', async () => {
    const home = fixtureDir();
    const retiredRoot = path.join(home, '.config', RETIRED_STORE_DIR);
    const sourceDatabase = seedProject(retiredRoot, PROJECT_DIR, RETIRED_HARNESS_ID, 'Legacy thread');
    const sourceDigest = treeDigest(retiredRoot);

    const first = migrateChatOnSteroidsData({ home, env: {} });

    expect(first.status).toBe('migrated');
    expect(first.sourcePath).toBe(retiredRoot);
    expect(first.destinationPath).toBe(defaultChatOnSteroidsRoot(home));
    expect(first.copiedProjects).toBe(1);
    expect(first.rewrittenThreads).toBe(1);
    expect(fs.existsSync(sourceDatabase)).toBe(true);
    expect(treeDigest(retiredRoot)).toBe(sourceDigest);
    expect(readHarnessId(sourceDatabase)).toBe(RETIRED_HARNESS_ID);

    const destinationDatabase = path.join(
      first.destinationPath,
      'projects',
      PROJECT_DIR,
      'desktop-v2.db'
    );
    expect(readHarnessId(destinationDatabase)).toBe(CHAT_ON_STEROIDS_HARNESS_ID);

    const store = new ChatOnSteroidsStore({ rootPath: first.destinationPath });
    const projects = await store.listProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]?.id).toBe(PROJECT_DIR);

    const sessions = await store.listSessions(PROJECT_DIR);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ id: THREAD_ID, messageCount: 2 });

    const messages = await store.readMessages(PROJECT_DIR, THREAD_ID);
    expect(messages.map((message) => message.type)).toEqual(['user', 'assistant', 'system']);
    expect(messages[2]?.content[0]).toMatchObject({ type: 'text', text: 'session-ended' });
    store.dispose();

    const beforeSecondRun = treeDigest(first.destinationPath);
    const second = migrateChatOnSteroidsData({ home, env: {} });
    expect(second.status).toBe('skipped');
    expect(treeDigest(first.destinationPath)).toBe(beforeSecondRun);
    expect(readHarnessId(destinationDatabase)).toBe(CHAT_ON_STEROIDS_HARNESS_ID);
  });

  it('moves persisted harness preferences to the new id and keeps a custom root', () => {
    const home = fixtureDir();
    const legacyRoot = path.join(home, 'custom-store');
    const initial = {
      enabled: { [RETIRED_HARNESS_ID]: false, codex: true },
      roots: { [RETIRED_HARNESS_ID]: legacyRoot },
      profiles: [],
    };

    const first = migrateChatOnSteroidsConfig(initial, home);
    expect(first.changed).toBe(true);
    expect(first.config.enabled[CHAT_ON_STEROIDS_HARNESS_ID]).toBe(false);
    expect(first.config.enabled.codex).toBe(true);
    expect(first.config.enabled[RETIRED_HARNESS_ID]).toBeUndefined();
    expect(first.config.roots[CHAT_ON_STEROIDS_HARNESS_ID]).toBe(legacyRoot);
    expect(first.config.roots[RETIRED_HARNESS_ID]).toBeUndefined();

    const second = migrateChatOnSteroidsConfig(first.config, home);
    expect(second.changed).toBe(false);
    expect(second.config).toEqual(first.config);
  });

  it('maps a retired default-path override onto the canonical root', () => {
    const home = fixtureDir();
    const initial = {
      enabled: {},
      roots: { [RETIRED_HARNESS_ID]: retiredChatOnSteroidsRoot(home, {}) },
      profiles: [],
    };

    const migrated = migrateChatOnSteroidsConfig(initial, home, {});
    expect(migrated.config.roots[CHAT_ON_STEROIDS_HARNESS_ID]).toBe(
      defaultChatOnSteroidsRoot(home)
    );
    expect(migrated.config.roots[CHAT_ON_STEROIDS_HARNESS_ID]).not.toBe(
      retiredChatOnSteroidsRoot(home, {})
    );
  });

  it('uses the retired home environment variable as the migration source', () => {
    const home = fixtureDir();
    const customSource = path.join(home, 'custom-retired-store');
    seedProject(customSource, PROJECT_DIR, RETIRED_HARNESS_ID, 'Env thread');
    const destinationPath = path.join(home, 'destination');

    const result = migrateChatOnSteroidsData({
      home,
      env: { [RETIRED_HOME_ENV]: customSource },
      destinationPath,
    });

    expect(result.status).toBe('migrated');
    expect(result.sourcePath).toBe(customSource);
    expect(result.destinationPath).toBe(destinationPath);
    expect(fs.existsSync(path.join(destinationPath, 'projects', PROJECT_DIR, 'desktop-v2.db'))).toBe(
      true
    );
  });

  it('preserves both databases when a project directory already exists', () => {
    const home = fixtureDir();
    const retiredRoot = path.join(home, '.config', RETIRED_STORE_DIR);
    const destinationRoot = defaultChatOnSteroidsRoot(home);
    seedProject(retiredRoot, PROJECT_DIR, RETIRED_HARNESS_ID, 'Retired copy');
    seedProject(destinationRoot, PROJECT_DIR, CHAT_ON_STEROIDS_HARNESS_ID, 'Current copy');

    const result = migrateChatOnSteroidsData({ home, env: {} });
    expect(result.status).toBe('migrated');
    expect(result.copiedProjects).toBe(1);

    const currentDatabase = path.join(destinationRoot, 'projects', PROJECT_DIR, 'desktop-v2.db');
    const preservedDatabase = path.join(
      destinationRoot,
      'projects',
      `${PROJECT_DIR}--migrated-v1`,
      'desktop-v2.db'
    );
    expect(fs.existsSync(currentDatabase)).toBe(true);
    expect(fs.existsSync(preservedDatabase)).toBe(true);
    expect(readHarnessId(currentDatabase)).toBe(CHAT_ON_STEROIDS_HARNESS_ID);
    expect(readHarnessId(preservedDatabase)).toBe(CHAT_ON_STEROIDS_HARNESS_ID);
  });

  it('does nothing when there is no retired store', () => {
    const home = fixtureDir();
    const destinationPath = path.join(home, 'untouched-destination');
    const result = migrateChatOnSteroidsData({
      home,
      env: {},
      destinationPath,
    });
    expect(result.status).toBe('noop');
    expect(fs.existsSync(destinationPath)).toBe(false);
  });
});
