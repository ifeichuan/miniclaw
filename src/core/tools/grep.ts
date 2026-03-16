import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";

const schema = Type.Object({
  pattern: Type.String({ description: "Regex pattern to search for" }),
  path: Type.Optional(
    Type.String({ description: "File or directory to search in (default: cwd)" })
  ),
  glob: Type.Optional(
    Type.String({
      description: 'Glob to filter files (e.g. "*.ts", "*.{ts,tsx}")',
    })
  ),
  context: Type.Optional(
    Type.Number({ description: "Lines of context around matches (default: 0)" })
  ),
  max_results: Type.Optional(
    Type.Number({ description: "Maximum number of matching lines (default: 100)" })
  ),
});

type GrepParams = Static<typeof schema>;

/** Check if a command is available in PATH. */
async function isCommandAvailable(cmd: string): Promise<boolean> {
  try {
    const proc = Bun.spawn(["which", cmd], { stdout: "pipe", stderr: "ignore" });
    await proc.exited;
    return proc.exitCode === 0;
  } catch {
    return false;
  }
}

export function createGrepTool(cwd: string): AgentTool<typeof schema> {
  return {
    name: "grep",
    label: "grep",
    description:
      "Search file contents using regex (ripgrep). Returns matching lines with file paths and line numbers. Supports filtering by glob pattern.",
    parameters: schema,
    async execute(
      _toolCallId: string,
      params: GrepParams,
      signal?: AbortSignal
    ): Promise<AgentToolResult<unknown>> {
      try {
        // Detect if rg is available, fall back to grep
        const useRg = await isCommandAvailable("rg");
        const args: string[] = [];

        if (useRg) {
          args.push("rg", "--no-heading", "--line-number", "--color=never");
        } else {
          args.push("grep", "-rn", "--color=never");
        }

        if (params.context && params.context > 0) {
          args.push(`-C${params.context}`);
        }

        const maxResults = params.max_results ?? 100;
        if (useRg) {
          args.push(`-m${maxResults}`);
        } else {
          args.push(`-m`, String(maxResults));
        }

        if (params.glob && useRg) {
          args.push(`--glob=${params.glob}`);
        } else if (params.glob && !useRg) {
          args.push(`--include=${params.glob}`);
        }

        args.push(params.pattern);
        args.push(params.path ?? cwd);

        const proc = Bun.spawn(args, {
          cwd,
          stdout: "pipe",
          stderr: "pipe",
        });

        if (signal) {
          signal.addEventListener("abort", () => proc.kill());
        }

        const [stdout, stderr] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
        ]);

        const exitCode = await proc.exited;

        if (exitCode === 1) {
          return {
            content: [{ type: "text", text: "No matches found." }],
            details: { count: 0 },
          };
        }

        if (exitCode !== 0 && exitCode !== 1) {
          return {
            content: [{ type: "text", text: `Error: ${stderr || "rg failed"}` }],
            details: { error: stderr, exitCode },
          };
        }

        const lines = stdout.trim().split("\n").filter(Boolean);
        let output = stdout.trim();

        if (lines.length >= maxResults) {
          output += `\n... (results limited to ${maxResults} matches)`;
        }

        return {
          content: [{ type: "text", text: output || "No matches found." }],
          details: { count: lines.length },
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Error: ${message}` }],
          details: { error: message },
        };
      }
    },
  };
}
