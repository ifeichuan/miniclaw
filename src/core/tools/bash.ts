import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";

const schema = Type.Object({
  command: Type.String({ description: "The bash command to execute" }),
  timeout: Type.Optional(
    Type.Number({
      description: "Timeout in milliseconds (default: 30000)",
    })
  ),
});

type BashParams = Static<typeof schema>;

const MAX_OUTPUT = 30_000; // 30KB rolling buffer limit

export function createBashTool(cwd: string): AgentTool<typeof schema> {
  return {
    name: "bash",
    label: "bash",
    description:
      "Execute a bash command. Use for running scripts, installing packages, git operations, compiling, etc. Output is truncated to 30KB.",
    parameters: schema,
    async execute(
      _toolCallId: string,
      params: BashParams,
      signal?: AbortSignal
    ): Promise<AgentToolResult<unknown>> {
      const timeout = params.timeout ?? 30_000;

      try {
        const proc = Bun.spawn(["bash", "-c", params.command], {
          cwd,
          stdout: "pipe",
          stderr: "pipe",
          env: { ...process.env, TERM: "dumb" },
        });

        // Handle abort
        if (signal) {
          signal.addEventListener("abort", () => {
            proc.kill("SIGTERM");
            setTimeout(() => proc.kill("SIGKILL"), 3000);
          });
        }

        // Timeout handling
        const timer = setTimeout(() => {
          proc.kill("SIGTERM");
          setTimeout(() => proc.kill("SIGKILL"), 3000);
        }, timeout);

        const [stdout, stderr] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
        ]);

        clearTimeout(timer);
        const exitCode = await proc.exited;

        let output = "";
        if (stdout) output += stdout;
        if (stderr) output += (output ? "\n" : "") + `[stderr]\n${stderr}`;

        // Truncate if too large
        let truncated = false;
        if (output.length > MAX_OUTPUT) {
          output =
            output.slice(0, MAX_OUTPUT) +
            `\n...[truncated, total ${output.length} chars]`;
          truncated = true;
        }

        if (!output) output = "(no output)";
        output = `Exit code: ${exitCode}\n${output}`;

        return {
          content: [{ type: "text", text: output }],
          details: { exitCode, truncated },
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Error executing command: ${message}` }],
          details: { error: message },
        };
      }
    },
  };
}
