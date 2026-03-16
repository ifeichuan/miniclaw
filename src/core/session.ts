import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { mkdir } from "node:fs/promises";
import type { AgentMessage } from "@mariozechner/pi-agent-core";
import type { Message } from "@mariozechner/pi-ai";

/** Header stored as the first line of a JSONL session file. */
export interface SessionHeader {
  sessionId: string;
  parentSession?: string;
  model: string;
  createdAt: string;
  cwd: string;
}

/** A loaded session with header and messages. */
export interface Session {
  header: SessionHeader;
  messages: AgentMessage[];
  filePath: string;
}

const SESSIONS_DIR = `${process.env.HOME}/.local/share/miniclaw/sessions`;

/**
 * Get the session directory path.
 */
export function getSessionsDir(): string {
  return SESSIONS_DIR;
}

/**
 * Build a session file path from an ID.
 */
export function sessionPath(sessionId: string): string {
  // Organize by date prefix: 2026-03/16/uuid.jsonl
  const date = new Date();
  const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  const day = String(date.getDate()).padStart(2, "0");
  return `${SESSIONS_DIR}/${month}/${day}/${sessionId}.jsonl`;
}

/**
 * Create a new session file with header. Returns the session.
 */
export async function createSession(opts: {
  model: string;
  cwd: string;
  parentSession?: string;
}): Promise<Session> {
  const sessionId = randomUUID();
  const filePath = sessionPath(sessionId);
  const header: SessionHeader = {
    sessionId,
    parentSession: opts.parentSession,
    model: opts.model,
    createdAt: new Date().toISOString(),
    cwd: opts.cwd,
  };

  await mkdir(dirname(filePath), { recursive: true });
  await Bun.write(filePath, JSON.stringify(header) + "\n");

  return { header, messages: [], filePath };
}

/**
 * Append a message to the session file.
 */
export async function appendMessage(
  filePath: string,
  message: AgentMessage
): Promise<void> {
  const file = Bun.file(filePath);
  const existing = await file.text();
  await Bun.write(filePath, existing + JSON.stringify(message) + "\n");
}

/**
 * Append multiple messages to the session file.
 */
export async function appendMessages(
  filePath: string,
  messages: AgentMessage[]
): Promise<void> {
  if (messages.length === 0) return;
  const file = Bun.file(filePath);
  const existing = await file.text();
  const lines = messages.map((m) => JSON.stringify(m)).join("\n");
  await Bun.write(filePath, existing + lines + "\n");
}

/**
 * Load a session from a JSONL file.
 */
export async function loadSession(filePath: string): Promise<Session> {
  const file = Bun.file(filePath);
  const exists = await file.exists();
  if (!exists) {
    throw new Error(`Session file not found: ${filePath}`);
  }

  const text = await file.text();
  const lines = text.trim().split("\n").filter(Boolean);

  if (lines.length === 0) {
    throw new Error(`Empty session file: ${filePath}`);
  }

  const header = JSON.parse(lines[0]!) as SessionHeader;
  const messages: AgentMessage[] = [];

  for (let i = 1; i < lines.length; i++) {
    try {
      messages.push(JSON.parse(lines[i]!) as AgentMessage);
    } catch {
      // Skip corrupted lines
    }
  }

  return { header, messages, filePath };
}

/**
 * Load a session by its ID (searches in sessions directory).
 */
export async function loadSessionById(sessionId: string): Promise<Session | null> {
  // Try the expected path first
  const expectedPath = sessionPath(sessionId);
  const file = Bun.file(expectedPath);
  if (await file.exists()) {
    return loadSession(expectedPath);
  }

  // Fallback: search all session files
  const glob = new Bun.Glob(`**/${sessionId}.jsonl`);
  for await (const entry of glob.scan({ cwd: SESSIONS_DIR, absolute: true })) {
    return loadSession(entry);
  }

  return null;
}

/**
 * List recent sessions.
 */
export async function listSessions(limit = 20): Promise<SessionHeader[]> {
  // Check if sessions directory exists
  const dir = Bun.file(SESSIONS_DIR);
  try {
    const { stat } = await import("node:fs/promises");
    await stat(SESSIONS_DIR);
  } catch {
    return [];
  }

  const glob = new Bun.Glob("**/*.jsonl");
  const files: string[] = [];

  for await (const entry of glob.scan({ cwd: SESSIONS_DIR, absolute: true })) {
    files.push(entry);
  }

  // Sort by modification time (newest first)
  const stats = await Promise.all(
    files.map(async (f) => {
      const file = Bun.file(f);
      const text = await file.text();
      const firstLine = text.split("\n")[0];
      if (!firstLine) return null;
      try {
        const header = JSON.parse(firstLine) as SessionHeader;
        return { header, path: f };
      } catch {
        return null;
      }
    })
  );

  return stats
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .sort((a, b) => b.header.createdAt.localeCompare(a.header.createdAt))
    .slice(0, limit)
    .map((s) => s.header);
}
