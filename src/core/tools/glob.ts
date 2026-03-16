import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";
import { Glob as BunGlob } from "bun";

const schema = Type.Object({
  pattern: Type.String({
    description:
      'Glob pattern to match files (e.g. "**/*.ts", "src/**/*.tsx")',
  }),
  path: Type.Optional(
    Type.String({ description: "Directory to search in (default: cwd)" })
  ),
});

type GlobParams = Static<typeof schema>;

const MAX_RESULTS = 200;

export function createGlobTool(cwd: string): AgentTool<typeof schema> {
  return {
    name: "glob",
    label: "glob",
    description:
      "Find files matching a glob pattern. Returns up to 200 matching file paths sorted alphabetically. Use for finding files by name or extension.",
    parameters: schema,
    async execute(
      _toolCallId: string,
      params: GlobParams
    ): Promise<AgentToolResult<unknown>> {
      try {
        const searchDir = params.path ?? cwd;
        const glob = new BunGlob(params.pattern);
        const matches: string[] = [];

        for await (const entry of glob.scan({ cwd: searchDir, absolute: true })) {
          matches.push(entry);
          if (matches.length >= MAX_RESULTS + 1) break;
        }

        matches.sort();

        let output: string;
        if (matches.length === 0) {
          output = "No files matched the pattern.";
        } else {
          const truncated = matches.length > MAX_RESULTS;
          const display = truncated ? matches.slice(0, MAX_RESULTS) : matches;
          output = display.join("\n");
          if (truncated) {
            output += `\n... (truncated, showing ${MAX_RESULTS} of ${matches.length}+ results)`;
          }
        }

        return {
          content: [{ type: "text", text: output }],
          details: { count: Math.min(matches.length, MAX_RESULTS) },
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
