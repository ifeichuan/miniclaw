import { createEngine, type EngineConfig } from "../core/engine.ts";
import type { AgentEvent } from "@mariozechner/pi-agent-core";
import type { AssistantMessage, AssistantMessageEvent, TextContent, ThinkingContent, ToolCall } from "@mariozechner/pi-ai";
import { createInterface } from "node:readline";

export interface ChatOptions {
  model?: string;
  session?: string;
  parentSession?: string;
  systemPrompt?: string;
  thinking?: string;
  cwd?: string;
}

/**
 * Interactive chat mode.
 * Reads user input from stdin, streams agent responses to stdout.
 */
export async function runChat(opts: ChatOptions): Promise<void> {
  const engine = await createEngine({
    model: opts.model,
    resumeSession: opts.session,
    parentSession: opts.parentSession,
    systemPrompt: opts.systemPrompt,
    thinkingLevel: (opts.thinking as EngineConfig["thinkingLevel"]) ?? "off",
    cwd: opts.cwd,
  });

  console.log(`MiniClaw chat (${engine.modelSpec})`);
  console.log(`Session: ${engine.getSessionId().slice(0, 8)}`);
  console.log(`Type your message. Ctrl+C to exit.\n`);

  // Subscribe to events for streaming output
  let currentText = "";
  engine.subscribe((event: AgentEvent) => {
    switch (event.type) {
      case "message_update": {
        const e = event.assistantMessageEvent;
        if (e.type === "text_delta") {
          process.stdout.write(e.delta);
          currentText += e.delta;
        }
        break;
      }
      case "message_end": {
        if ("role" in event.message && event.message.role === "assistant") {
          if (currentText) {
            process.stdout.write("\n");
            currentText = "";
          }
        }
        break;
      }
      case "tool_execution_start": {
        process.stdout.write(
          `\n[tool: ${event.toolName}] ${formatToolArgs(event.args)}\n`
        );
        break;
      }
      case "tool_execution_end": {
        const resultText = event.result?.content
          ?.filter((c: any) => c.type === "text")
          .map((c: any) => c.text)
          .join("\n");
        if (resultText) {
          const preview =
            resultText.length > 500
              ? resultText.slice(0, 500) + "..."
              : resultText;
          process.stdout.write(`[result] ${preview}\n`);
        }
        break;
      }
    }
  });

  // REPL loop
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: "\n> ",
  });

  rl.prompt();

  rl.on("line", async (line: string) => {
    const input = line.trim();
    if (!input) {
      rl.prompt();
      return;
    }

    if (input === "/quit" || input === "/exit") {
      console.log("Bye!");
      rl.close();
      process.exit(0);
    }

    if (input === "/session") {
      console.log(`Session: ${engine.getSessionPath()}`);
      rl.prompt();
      return;
    }

    if (input === "/abort") {
      engine.abort();
      rl.prompt();
      return;
    }

    try {
      await engine.prompt(input);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`\nError: ${message}`);
    }

    rl.prompt();
  });

  rl.on("close", () => {
    process.exit(0);
  });
}

function formatToolArgs(args: any): string {
  if (!args) return "";
  if (typeof args === "string") return args;
  // For bash, show command; for read/write/edit show file_path
  if (args.command) return args.command.slice(0, 120);
  if (args.file_path) return args.file_path;
  if (args.pattern) return args.pattern;
  return JSON.stringify(args).slice(0, 120);
}
