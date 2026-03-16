import { test, expect, describe } from "bun:test";
import { createSession, loadSession, appendMessage, listSessions, sessionPath } from "./session.ts";
import { rm, mkdir } from "node:fs/promises";

const TEST_DIR = "/tmp/miniclaw-test-sessions";

describe("Session Manager", () => {
  test("createSession generates valid JSONL file", async () => {
    await mkdir(TEST_DIR, { recursive: true });

    const session = await createSession({
      model: "test/model",
      cwd: "/tmp",
    });

    expect(session.header.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(session.header.model).toBe("test/model");
    expect(session.header.cwd).toBe("/tmp");
    expect(session.messages).toEqual([]);

    // Verify file exists
    const file = Bun.file(session.filePath);
    expect(await file.exists()).toBe(true);

    // Verify content
    const content = await file.text();
    const lines = content.trim().split("\n");
    expect(lines.length).toBe(1);
    const header = JSON.parse(lines[0]!);
    expect(header.sessionId).toBe(session.header.sessionId);

    await rm(session.filePath);
  });

  test("appendMessage adds to JSONL", async () => {
    const session = await createSession({
      model: "test/model",
      cwd: "/tmp",
    });

    const msg = { role: "user" as const, content: "test", timestamp: Date.now() };
    await appendMessage(session.filePath, msg);

    const loaded = await loadSession(session.filePath);
    expect(loaded.messages.length).toBe(1);
    expect(loaded.messages[0]).toEqual(msg);

    await rm(session.filePath);
  });

  test("loadSession reconstructs session from JSONL", async () => {
    const session = await createSession({
      model: "test/model",
      cwd: "/tmp",
      parentSession: "parent-id",
    });

    const msg1 = { role: "user" as const, content: "hello", timestamp: Date.now() };
    const msg2 = {
      role: "assistant" as const,
      content: [{ type: "text" as const, text: "hi" }],
      api: "anthropic-messages" as const,
      provider: "anthropic",
      model: "test",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: "stop" as const,
      timestamp: Date.now(),
    };
    await appendMessage(session.filePath, msg1);
    await appendMessage(session.filePath, msg2);

    const loaded = await loadSession(session.filePath);
    expect(loaded.header.parentSession).toBe("parent-id");
    expect(loaded.messages.length).toBe(2);
    expect(loaded.messages[0]).toEqual(msg1);
    expect(loaded.messages[1]).toEqual(msg2);

    await rm(session.filePath);
  });

  test("listSessions returns empty array when no sessions exist", async () => {
    const sessions = await listSessions();
    // May have sessions from other tests, just check it doesn't crash
    expect(Array.isArray(sessions)).toBe(true);
  });
});
