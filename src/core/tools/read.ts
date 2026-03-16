import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";

const schema = Type.Object({
  file_path: Type.String({ description: "Absolute path to the file to read" }),
  offset: Type.Optional(
    Type.Number({ description: "Line number to start reading from (1-based)" })
  ),
  limit: Type.Optional(
    Type.Number({ description: "Maximum number of lines to read" })
  ),
});

type ReadParams = Static<typeof schema>;

const MAX_LINES = 2000;

export function createReadTool(): AgentTool<typeof schema> {
  return {
    name: "read",
    label: "read",
    description:
      "Read a file from the filesystem. Returns content with line numbers. Supports offset and limit for large files. Default reads up to 2000 lines.",
    parameters: schema,
    async execute(
      _toolCallId: string,
      params: ReadParams
    ): Promise<AgentToolResult<unknown>> {
      try {
        const file = Bun.file(params.file_path);
        const exists = await file.exists();
        if (!exists) {
          return {
            content: [
              { type: "text", text: `Error: File not found: ${params.file_path}` },
            ],
            details: { error: "not_found" },
          };
        }

        const text = await file.text();
        const allLines = text.split("\n");
        const offset = (params.offset ?? 1) - 1; // Convert to 0-based
        const limit = params.limit ?? MAX_LINES;
        const lines = allLines.slice(offset, offset + limit);

        const numbered = lines
          .map((line, i) => `${String(offset + i + 1).padStart(6)}│${line}`)
          .join("\n");

        let output = numbered;
        if (offset + limit < allLines.length) {
          output += `\n... (${allLines.length - offset - limit} more lines, total ${allLines.length})`;
        }

        return {
          content: [{ type: "text", text: output || "(empty file)" }],
          details: { totalLines: allLines.length, readLines: lines.length },
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Error reading file: ${message}` }],
          details: { error: message },
        };
      }
    },
  };
}
