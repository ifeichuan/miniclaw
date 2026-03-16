#!/usr/bin/env bun

/**
 * MiniClaw CLI entry point.
 *
 * Usage:
 *   miniclaw chat [options]          Interactive chat mode
 *   miniclaw run [options] -p "..."  Single execution mode
 *   miniclaw sessions                List recent sessions
 */

import { parseArgs } from "node:util";

const HELP = `
MiniClaw — Lightweight AI coding assistant

Usage:
  miniclaw chat    [options]           Interactive chat
  miniclaw run     [options] -p "..."  Single execution
  miniclaw daemon  [options]           Start daemon server
  miniclaw tui     [options]           Terminal UI (connects to daemon)
  miniclaw sessions                    List recent sessions

Options:
  -m, --model <provider/id>   Model (default: anthropic/claude-sonnet-4-5)
  -p, --prompt <text>         Prompt text (required for 'run')
  -s, --session <path>        Resume session from file
  --parent-session <path>     Parent session (for subagent)
  --system-prompt <text>      Custom system prompt
  --mode <text|json>          Output mode (default: text)
  --thinking <level>          Thinking level: off|minimal|low|medium|high
  --cwd <path>                Working directory
  --port <number>             Daemon port (default: 7070)
  --url <ws://...>            Daemon WebSocket URL (for tui)
  -h, --help                  Show this help
`.trim();

async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0 || args[0] === "-h" || args[0] === "--help") {
    console.log(HELP);
    process.exit(0);
  }

  const command = args[0];
  const restArgs = args.slice(1);

  const { values } = parseArgs({
    args: restArgs,
    options: {
      model: { type: "string", short: "m" },
      prompt: { type: "string", short: "p" },
      session: { type: "string", short: "s" },
      "parent-session": { type: "string" },
      "system-prompt": { type: "string" },
      mode: { type: "string" },
      thinking: { type: "string" },
      cwd: { type: "string" },
      port: { type: "string" },
      url: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });

  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }

  const commonOpts = {
    model: values.model,
    session: values.session,
    parentSession: values["parent-session"],
    systemPrompt: values["system-prompt"],
    thinking: values.thinking as any,
    cwd: values.cwd,
  };

  switch (command) {
    case "chat": {
      const { runChat } = await import("./chat.ts");
      await runChat(commonOpts);
      break;
    }
    case "run": {
      const { runOnce } = await import("./run.ts");
      if (!values.prompt) {
        console.error("Error: --prompt (-p) is required for 'run' command");
        process.exit(1);
      }
      await runOnce({
        ...commonOpts,
        prompt: values.prompt,
        mode: (values.mode as "text" | "json") ?? "text",
      });
      break;
    }
    case "sessions": {
      const { listSessions } = await import("../core/session.ts");
      const sessions = await listSessions();
      if (sessions.length === 0) {
        console.log("No sessions found.");
      } else {
        for (const s of sessions) {
          const parent = s.parentSession ? ` (child of ${s.parentSession.slice(0, 8)})` : "";
          console.log(`  ${s.sessionId.slice(0, 8)}  ${s.createdAt.slice(0, 19)}  ${s.model}${parent}`);
        }
      }
      break;
    }
    case "daemon": {
      const { startDaemon } = await import("../server/daemon.ts");
      await startDaemon({
        ...commonOpts,
        port: values.port ? Number(values.port) : undefined,
      });
      break;
    }
    case "tui": {
      const { startTui } = await import("../tui/index.ts");
      await startTui({ url: values.url });
      break;
    }
    default:
      console.error(`Unknown command: ${command}`);
      console.log(HELP);
      process.exit(1);
  }
}

main().catch((err) => {
  console.error("Fatal:", err.message ?? err);
  process.exit(1);
});
