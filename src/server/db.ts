import { Database } from "bun:sqlite";
import { dirname } from "node:path";
import { mkdir } from "node:fs/promises";

const DB_PATH =
  process.env.MINICLAW_DB_PATH ??
  `${process.env.HOME}/.local/share/miniclaw/daemon.db`;

export interface StoredMessage {
  id: number;
  channel: string;
  sender: string;
  content: string;
  createdAt: string;
  processedAt: string | null;
}

export interface ChannelCursor {
  channel: string;
  lastProcessedId: number;
}

export interface ScheduledTask {
  id: number;
  name: string;
  cron: string;
  prompt: string;
  channel: string;
  lastRunAt: string | null;
  nextRunAt: string;
  enabled: boolean;
}

let _db: Database | null = null;

/** Get or create the singleton database instance. */
export async function getDb(): Promise<Database> {
  if (_db) return _db;

  await mkdir(dirname(DB_PATH), { recursive: true });
  _db = new Database(DB_PATH);
  _db.run("PRAGMA journal_mode=WAL");
  _db.run("PRAGMA foreign_keys=ON");

  // Create tables
  _db.run(`
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL,
      sender TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      processed_at TEXT
    )
  `);

  _db.run(`
    CREATE TABLE IF NOT EXISTS channel_cursors (
      channel TEXT PRIMARY KEY,
      last_processed_id INTEGER NOT NULL DEFAULT 0
    )
  `);

  _db.run(`
    CREATE TABLE IF NOT EXISTS scheduled_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      cron TEXT NOT NULL,
      prompt TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'system',
      last_run_at TEXT,
      next_run_at TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1
    )
  `);

  _db.run(`
    CREATE INDEX IF NOT EXISTS idx_messages_channel_id
    ON messages(channel, id)
  `);

  return _db;
}

/** Insert a new inbound message. */
export async function insertMessage(
  channel: string,
  sender: string,
  content: string
): Promise<number> {
  const db = await getDb();
  const result = db
    .prepare("INSERT INTO messages (channel, sender, content) VALUES (?, ?, ?)")
    .run(channel, sender, content);
  return Number(result.lastInsertRowid);
}

/** Get unprocessed messages for a channel (after cursor). */
export async function getNewMessages(channel: string): Promise<StoredMessage[]> {
  const db = await getDb();

  // Get cursor
  const cursor = db
    .prepare("SELECT last_processed_id FROM channel_cursors WHERE channel = ?")
    .get(channel) as { last_processed_id: number } | null;

  const lastId = cursor?.last_processed_id ?? 0;

  const rows = db
    .prepare(
      "SELECT id, channel, sender, content, created_at as createdAt, processed_at as processedAt FROM messages WHERE channel = ? AND id > ? ORDER BY id ASC"
    )
    .all(channel, lastId) as StoredMessage[];

  return rows;
}

/** Advance the cursor for a channel. */
export async function advanceCursor(
  channel: string,
  lastId: number
): Promise<void> {
  const db = await getDb();
  db.prepare(
    "INSERT INTO channel_cursors (channel, last_processed_id) VALUES (?, ?) ON CONFLICT(channel) DO UPDATE SET last_processed_id = ?"
  ).run(channel, lastId, lastId);
}

/** Mark a message as processed. */
export async function markProcessed(id: number): Promise<void> {
  const db = await getDb();
  db.prepare(
    "UPDATE messages SET processed_at = datetime('now') WHERE id = ?"
  ).run(id);
}

/** Get all enabled scheduled tasks. */
export async function getScheduledTasks(): Promise<ScheduledTask[]> {
  const db = await getDb();
  return db
    .prepare(
      "SELECT id, name, cron, prompt, channel, last_run_at as lastRunAt, next_run_at as nextRunAt, enabled FROM scheduled_tasks WHERE enabled = 1"
    )
    .all() as ScheduledTask[];
}

/** Update last_run_at and next_run_at for a task. */
export async function updateTaskRun(
  id: number,
  nextRunAt: string
): Promise<void> {
  const db = await getDb();
  db.prepare(
    "UPDATE scheduled_tasks SET last_run_at = datetime('now'), next_run_at = ? WHERE id = ?"
  ).run(nextRunAt, id);
}

/** Close the database. */
export function closeDb(): void {
  if (_db) {
    _db.close();
    _db = null;
  }
}
