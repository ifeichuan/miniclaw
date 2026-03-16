import { test, expect, describe, afterAll } from "bun:test";

const PORT = 17171;
let daemonProc: ReturnType<typeof Bun.spawn> | null = null;

async function waitForServer(url: string, maxMs = 10_000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // not ready yet
    }
    await Bun.sleep(200);
  }
  return false;
}

describe("Daemon Server", () => {
  test("starts and responds to health check", async () => {
    daemonProc = Bun.spawn(
      ["bun", "run", "src/server/daemon.ts"],
      {
        cwd: import.meta.dir.replace("/src/server", ""),
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, MINICLAW_PORT: String(PORT) },
      }
    );

    const ready = await waitForServer(`http://127.0.0.1:${PORT}/health`);
    expect(ready).toBe(true);

    const res = await fetch(`http://127.0.0.1:${PORT}/health`);
    expect(res.status).toBe(200);

    const body = await res.json() as any;
    expect(body.status).toBe("ok");
    expect(body.session).toBeTruthy();
  });

  test("POST /api/prompt queues a message", async () => {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "test message", channel: "test" }),
    });

    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.queued).toBe(true);
    expect(body.channel).toBe("test");
  });

  test("GET /api/session returns session info", async () => {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/session`);
    expect(res.status).toBe(200);

    const body = await res.json() as any;
    expect(body.sessionId).toBeTruthy();
    expect(body.sessionPath).toBeTruthy();
    expect(body.model).toBeTruthy();
  });

  test("WebSocket connects and receives connected event", async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);

    const result = await new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WS timeout")), 5000);
      ws.onmessage = (event) => {
        clearTimeout(timer);
        resolve(JSON.parse(String(event.data)));
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error("WS error"));
      };
    });

    expect(result.type).toBe("connected");
    expect(result.sessionId).toBeTruthy();
    expect(result.clientId).toBeTruthy();

    ws.close();
  });

  afterAll(() => {
    if (daemonProc) {
      daemonProc.kill("SIGTERM");
    }
  });
});
