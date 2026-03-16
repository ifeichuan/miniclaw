import { createEngine, type EngineConfig } from "../core/engine.ts";
import type { AgentEvent } from "@mariozechner/pi-agent-core";

export interface RunOptions {
  model?: string;
  prompt: string;
  session?: string;
  parentSession?: string;
  systemPrompt?: string;
  thinking?: string;
  cwd?: string;
  mode: "text" | "json";
}

/** JSON event emitted in --mode json (used by subagent communication). */
interface JsonEvent {
  type: string;
  [key: string]: any;
}

/**
 * Single execution mode.
 * Runs one prompt, outputs result, then exits.
 * In --mode json, outputs JSON events to stdout for subagent communication.
 */
export async function runOnce(opts: RunOptions): Promise<void> {
  const engine = await createEngine({
    model: opts.model,
    resumeSession: opts.session,
    parentSession: opts.parentSession,
    systemPrompt: opts.systemPrompt,
    thinkingLevel: (opts.thinking as EngineConfig["thinkingLevel"]) ?? "off",
    cwd: opts.cwd,
  });

  if (opts.mode === "json") {
    // JSON stream mode: emit structured events to stdout
    emitJson({ type: "session_start", sessionId: engine.getSessionId() });

    engine.subscribe((event: AgentEvent) => {
      switch (event.type) {
        case "message_update": {
          const e = event.assistantMessageEvent;
          if (e.type === "text_delta") {
            emitJson({ type: "text_delta", delta: e.delta });
          }
          break;
        }
        case "message_end": {
          if ("role" in event.message && event.message.role === "assistant") {
            const text = extractAssistantText(event.message);
            emitJson({ type: "message_end", text });
          }
          break;
        }
        case "tool_execution_start":
          emitJson({
            type: "tool_start",
            tool: event.toolName,
            args: event.args,
          });
          break;
        case "tool_execution_end":
          emitJson({
            type: "tool_end",
            tool: event.toolName,
            isError: event.isError,
          });
          break;
      }
    });

    try {
      await engine.prompt(opts.prompt);
      const finalText = extractFinalAssistantText(engine.getMessages());
      emitJson({ type: "session_end", result: finalText, sessionId: engine.getSessionId() });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      emitJson({ type: "error", message });
      process.exit(1);
    }
  } else {
    // Text mode: stream to stdout
    engine.subscribe((event: AgentEvent) => {
      switch (event.type) {
        case "message_update": {
          const e = event.assistantMessageEvent;
          if (e.type === "text_delta") {
            process.stdout.write(e.delta);
          }
          break;
        }
        case "message_end": {
          if ("role" in event.message && event.message.role === "assistant") {
            process.stdout.write("\n");
          }
          break;
        }
        case "tool_execution_start":
          process.stderr.write(
            `[tool: ${event.toolName}] ${formatToolPreview(event.args)}\n`
          );
          break;
        case "tool_execution_end":
          break;
      }
    });

    try {
      await engine.prompt(opts.prompt);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`Error: ${message}`);
      process.exit(1);
    }
  }
}

function emitJson(event: JsonEvent): void {
  console.log(JSON.stringify(event));
}

function extractAssistantText(message: any): string {
  if (!message?.content) return "";
  return message.content
    .filter((c: any) => c.type === "text")
    .map((c: any) => c.text)
    .join("");
}

function extractFinalAssistantText(messages: any[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if ("role" in m && m.role === "assistant") {
      return extractAssistantText(m);
    }
  }
  return "";
}

function formatToolPreview(args: any): string {
  if (!args) return "";
  if (args.command) return args.command.slice(0, 120);
  if (args.file_path) return args.file_path;
  if (args.pattern) return args.pattern;
  return JSON.stringify(args).slice(0, 120);
}
