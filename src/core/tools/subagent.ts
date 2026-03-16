import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";

const singleSchema = Type.Object({
  task: Type.String({
    description:
      "Clear description of the task for the subagent to perform. Be specific about what files to examine, what to search for, or what to implement.",
  }),
  cwd: Type.Optional(
    Type.String({ description: "Working directory for the subagent (default: inherit)" })
  ),
});

const parallelSchema = Type.Object({
  tasks: Type.Array(
    Type.Object({
      task: Type.String({ description: "Task description for this subagent" }),
      cwd: Type.Optional(Type.String({ description: "Working directory (default: inherit)" })),
    }),
    {
      description: "Array of tasks to run in parallel. Each spawns an independent subagent.",
      minItems: 2,
      maxItems: 5,
    }
  ),
});

type SingleParams = Static<typeof singleSchema>;
type ParallelParams = Static<typeof parallelSchema>;

const MAX_OUTPUT = 50_000; // 50KB limit per subagent output
const DEFAULT_TIMEOUT = 300_000; // 5 minutes

interface SubagentOpts {
  parentSessionId: string;
  cwd: string;
  model?: string;
}

/** Run a single subagent and collect its JSON stream output. */
async function runChild(
  task: string,
  childCwd: string,
  opts: SubagentOpts,
  signal?: AbortSignal,
  onUpdate?: (partialResult: AgentToolResult<any>) => void
): Promise<{ result: string; childSessionId: string; exitCode: number }> {
  const args = [
    "bun",
    "run",
    `${import.meta.dir}/../../cli/index.ts`,
    "run",
    "--mode",
    "json",
    "-p",
    task,
    "--parent-session",
    opts.parentSessionId,
    "--cwd",
    childCwd,
  ];

  if (opts.model) {
    args.push("-m", opts.model);
  }

  const proc = Bun.spawn(args, {
    cwd: childCwd,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env },
  });

  if (signal) {
    signal.addEventListener("abort", () => {
      proc.kill("SIGTERM");
      setTimeout(() => proc.kill("SIGKILL"), 3000);
    });
  }

  const timer = setTimeout(() => {
    proc.kill("SIGTERM");
    setTimeout(() => proc.kill("SIGKILL"), 3000);
  }, DEFAULT_TIMEOUT);

  let finalResult = "";
  let childSessionId = "";
  const textChunks: string[] = [];

  try {
    const stdout = await new Response(proc.stdout).text();
    const stderr = await new Response(proc.stderr).text();
    clearTimeout(timer);

    const lines = stdout.trim().split("\n").filter(Boolean);
    for (const line of lines) {
      try {
        const event = JSON.parse(line);
        switch (event.type) {
          case "session_start":
            childSessionId = event.sessionId;
            break;
          case "text_delta":
            textChunks.push(event.delta);
            if (onUpdate) {
              onUpdate({
                content: [{ type: "text", text: textChunks.join("") }],
                details: { childSessionId, streaming: true },
              });
            }
            break;
          case "session_end":
            finalResult = event.result ?? textChunks.join("");
            break;
          case "error":
            finalResult = `Subagent error: ${event.message}`;
            break;
        }
      } catch {
        // Skip non-JSON lines
      }
    }

    if (!finalResult) finalResult = textChunks.join("");

    if (finalResult.length > MAX_OUTPUT) {
      finalResult =
        finalResult.slice(0, MAX_OUTPUT) +
        `\n...[truncated, total ${finalResult.length} chars]`;
    }

    const exitCode = await proc.exited;

    if (stderr) {
      finalResult += `\n[stderr]: ${stderr.slice(0, 1000)}`;
    }

    if (!finalResult) {
      finalResult = `(subagent completed with exit code ${exitCode}, no output)`;
    }

    return { result: finalResult, childSessionId, exitCode };
  } catch (err: unknown) {
    clearTimeout(timer);
    const message = err instanceof Error ? err.message : String(err);
    return { result: `Subagent execution failed: ${message}`, childSessionId, exitCode: 1 };
  }
}

/**
 * Create a subagent tool that spawns a single child MiniClaw process.
 */
export function createSubagentTool(opts: SubagentOpts): AgentTool<typeof singleSchema> {
  return {
    name: "subagent",
    label: "subagent",
    description:
      "Spawn an isolated sub-agent to handle a complex sub-task (deep search, code review, multi-file refactor). The subagent runs in its own process with independent context. Returns the subagent's final result.",
    parameters: singleSchema,
    async execute(
      _toolCallId: string,
      params: SingleParams,
      signal?: AbortSignal,
      onUpdate?: (partialResult: AgentToolResult<any>) => void
    ): Promise<AgentToolResult<unknown>> {
      const childCwd = params.cwd ?? opts.cwd;
      const { result, childSessionId, exitCode } = await runChild(
        params.task,
        childCwd,
        opts,
        signal,
        onUpdate
      );

      return {
        content: [{ type: "text", text: result }],
        details: { childSessionId, exitCode },
      };
    },
  };
}

/**
 * Create a parallel subagent tool that runs multiple sub-tasks concurrently.
 */
export function createParallelSubagentTool(opts: SubagentOpts): AgentTool<typeof parallelSchema> {
  return {
    name: "parallel_subagent",
    label: "parallel subagent",
    description:
      "Run 2-5 independent sub-tasks in parallel, each in its own isolated subagent process. Use when tasks don't depend on each other (e.g. searching multiple directories, reviewing multiple files). Returns all results.",
    parameters: parallelSchema,
    async execute(
      _toolCallId: string,
      params: ParallelParams,
      signal?: AbortSignal
    ): Promise<AgentToolResult<unknown>> {
      const promises = params.tasks.map((t, i) =>
        runChild(t.task, t.cwd ?? opts.cwd, opts, signal).then((r) => ({
          index: i,
          task: t.task.slice(0, 100),
          ...r,
        }))
      );

      const results = await Promise.all(promises);

      const output = results
        .map(
          (r) =>
            `--- Task ${r.index + 1}: ${r.task} ---\n${r.result}\n`
        )
        .join("\n");

      return {
        content: [{ type: "text", text: output }],
        details: {
          children: results.map((r) => ({
            childSessionId: r.childSessionId,
            exitCode: r.exitCode,
          })),
        },
      };
    },
  };
}
