import { createEngine, type Engine } from "../core/engine.ts";
import { createSubagentTool, createParallelSubagentTool } from "../core/tools/subagent.ts";
import { createScheduler, type Scheduler } from "./scheduler.ts";
import { insertMessage, type StoredMessage } from "./db.ts";
import type { AgentEvent } from "@mariozechner/pi-agent-core";

export interface DaemonConfig {
  port?: number;
  host?: string;
  model?: string;
  systemPrompt?: string;
  cwd?: string;
  pollInterval?: number;
}

interface ConnectedClient {
  ws: any; // Bun WebSocket type
  id: string;
}

/**
 * MiniClaw Daemon Server.
 * Provides HTTP + WebSocket endpoints, runs scheduler, broadcasts events.
 */
export async function startDaemon(config: DaemonConfig = {}) {
  const port = config.port ?? Number(process.env.MINICLAW_PORT) ?? 7070;
  const host = config.host ?? "127.0.0.1";
  const cwd = config.cwd ?? process.cwd();

  // Create engine
  const engine = await createEngine({
    model: config.model,
    systemPrompt: config.systemPrompt,
    cwd,
    extraTools: [
      createSubagentTool({
        parentSessionId: "daemon",
        cwd,
        model: config.model,
      }),
      createParallelSubagentTool({
        parentSessionId: "daemon",
        cwd,
        model: config.model,
      }),
    ],
  });

  // Connected WebSocket clients
  const clients = new Map<string, ConnectedClient>();

  // Broadcast events to all connected clients
  function broadcast(event: AgentEvent) {
    const data = JSON.stringify(event);
    for (const client of clients.values()) {
      try {
        client.ws.send(data);
      } catch {
        // Client disconnected
        clients.delete(client.id);
      }
    }
  }

  engine.subscribe(broadcast);

  // Handle incoming messages from channels
  async function handleMessages(
    channel: string,
    messages: StoredMessage[]
  ): Promise<void> {
    for (const msg of messages) {
      console.log(
        `[daemon] processing message from ${channel}/${msg.sender}: ${msg.content.slice(0, 80)}`
      );
      try {
        await engine.prompt(msg.content);
      } catch (err) {
        console.error(`[daemon] error processing message ${msg.id}:`, err);
      }
    }
  }

  // Handle scheduled tasks
  async function handleScheduledTask(
    taskId: number,
    prompt: string,
    channel: string
  ): Promise<void> {
    console.log(`[daemon] running scheduled task #${taskId}: ${prompt.slice(0, 80)}`);
    try {
      await engine.prompt(prompt);
    } catch (err) {
      console.error(`[daemon] error running task #${taskId}:`, err);
    }
  }

  // Create scheduler
  const scheduler = createScheduler({
    pollInterval: config.pollInterval,
    onMessages: handleMessages,
    onScheduledTask: handleScheduledTask,
  });

  // Start HTTP/WS server
  const server = Bun.serve({
    port,
    hostname: host,

    routes: {
      // Health check
      "/health": new Response(JSON.stringify({ status: "ok", session: engine.getSessionId() }), {
        headers: { "Content-Type": "application/json" },
      }),

      // Send a prompt via HTTP
      "/api/prompt": {
        POST: async (req) => {
          try {
            const body = await req.json() as { prompt: string; channel?: string };
            if (!body.prompt) {
              return new Response(JSON.stringify({ error: "prompt required" }), {
                status: 400,
                headers: { "Content-Type": "application/json" },
              });
            }

            // Insert as message and let scheduler pick it up, or process directly
            const channel = body.channel ?? "api";
            await insertMessage(channel, "api", body.prompt);

            return new Response(
              JSON.stringify({ queued: true, channel }),
              { headers: { "Content-Type": "application/json" } }
            );
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            return new Response(JSON.stringify({ error: message }), {
              status: 500,
              headers: { "Content-Type": "application/json" },
            });
          }
        },
      },

      // Direct prompt (synchronous, waits for result)
      "/api/chat": {
        POST: async (req) => {
          try {
            const body = await req.json() as { prompt: string };
            if (!body.prompt) {
              return new Response(JSON.stringify({ error: "prompt required" }), {
                status: 400,
                headers: { "Content-Type": "application/json" },
              });
            }

            await engine.prompt(body.prompt);
            const messages = engine.getMessages();
            const lastAssistant = [...messages].reverse().find(
              (m) => "role" in m && m.role === "assistant"
            );

            const text = lastAssistant && "content" in lastAssistant
              ? (lastAssistant.content as any[])
                  .filter((c) => c.type === "text")
                  .map((c) => c.text)
                  .join("")
              : "";

            return new Response(
              JSON.stringify({ text, sessionId: engine.getSessionId() }),
              { headers: { "Content-Type": "application/json" } }
            );
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            return new Response(JSON.stringify({ error: message }), {
              status: 500,
              headers: { "Content-Type": "application/json" },
            });
          }
        },
      },

      // Session info
      "/api/session": new Response(
        JSON.stringify({
          sessionId: engine.getSessionId(),
          sessionPath: engine.getSessionPath(),
          model: engine.modelSpec,
        }),
        { headers: { "Content-Type": "application/json" } }
      ),
    },

    // WebSocket for streaming events
    websocket: {
      open(ws) {
        const id = crypto.randomUUID();
        clients.set(id, { ws, id });
        ws.send(JSON.stringify({
          type: "connected",
          sessionId: engine.getSessionId(),
          clientId: id,
        }));
        console.log(`[daemon] client connected: ${id.slice(0, 8)}`);
      },

      message(ws, message) {
        try {
          const data = JSON.parse(String(message));
          if (data.type === "prompt" && data.text) {
            engine.prompt(data.text).catch((err) => {
              ws.send(JSON.stringify({ type: "error", message: err.message }));
            });
          } else if (data.type === "steer" && data.text) {
            engine.steer(data.text);
          } else if (data.type === "abort") {
            engine.abort();
          }
        } catch {
          ws.send(JSON.stringify({ type: "error", message: "invalid JSON" }));
        }
      },

      close(ws) {
        for (const [id, client] of clients) {
          if (client.ws === ws) {
            clients.delete(id);
            console.log(`[daemon] client disconnected: ${id.slice(0, 8)}`);
            break;
          }
        }
      },
    },

    // Upgrade requests to the root path to WebSocket
    fetch(req, server) {
      const url = new URL(req.url);
      if (url.pathname === "/ws") {
        if (server.upgrade(req)) return;
        return new Response("WebSocket upgrade failed", { status: 400 });
      }
      return new Response("Not Found", { status: 404 });
    },
  });

  // Start scheduler
  scheduler.start();
  scheduler.addChannel("api");

  console.log(`[daemon] MiniClaw daemon running at http://${host}:${port}`);
  console.log(`[daemon] WebSocket: ws://${host}:${port}/ws`);
  console.log(`[daemon] Session: ${engine.getSessionId().slice(0, 8)}`);
  console.log(`[daemon] Model: ${engine.modelSpec}`);

  // Graceful shutdown
  process.on("SIGINT", () => {
    console.log("\n[daemon] shutting down...");
    scheduler.stop();
    server.stop();
    process.exit(0);
  });

  process.on("SIGTERM", () => {
    console.log("[daemon] shutting down...");
    scheduler.stop();
    server.stop();
    process.exit(0);
  });

  return { server, engine, scheduler };
}

// Allow direct execution: bun src/server/daemon.ts
if (import.meta.main) {
  startDaemon();
}
