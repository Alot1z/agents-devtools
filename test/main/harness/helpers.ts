import { DatabaseSync } from 'node:sqlite';
import * as fs from 'fs';
import * as path from 'path';

import { ChatOnSteroidsAdapter } from '@main/harness';

export const chatOnSteroidsAdapter = new ChatOnSteroidsAdapter();

export const FIXTURE_PROJECT_DIR = 'aggregator-fixture-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

/**
 * Creates a minimal but schema-faithful ChatOnSteroids store under `root`.
 * The thread has one user message and one assistant message with a tool call.
 */
export function writeChatOnSteroidsFixture(root: string): string {
  const projectDir = path.join(root, 'projects', FIXTURE_PROJECT_DIR);
  fs.mkdirSync(projectDir, { recursive: true });

  const db = new DatabaseSync(path.join(projectDir, 'desktop-v2.db'));
  db.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, root_path TEXT, created_at INTEGER);
    CREATE TABLE threads (
      id TEXT PRIMARY KEY, project_id TEXT, title TEXT, model TEXT,
      created_at INTEGER, updated_at INTEGER, turn_state TEXT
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
  db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'thread-one',
    'p1',
    'Aggregator fixture',
    'test/model',
    createdAt,
    createdAt + 1000,
    'idle'
  );
  const insert = db.prepare(
    'INSERT INTO messages (seq, thread_id, role, parts_json, metrics_json, ts) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insert.run(1, 'thread-one', 'user', JSON.stringify([{ kind: 'text', text: 'find the needle' }]), null, createdAt);
  insert.run(
    2,
    'thread-one',
    'assistant',
    JSON.stringify([{ kind: 'text', text: 'the needle is here' }]),
    null,
    createdAt + 1000
  );
  db.close();
  return FIXTURE_PROJECT_DIR;
}
