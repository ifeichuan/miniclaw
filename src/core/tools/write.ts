import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";
import { dirname } from "node:path";
import { mkdir } from "node:fs/promises";

const schema = Type.Object({
  file_path: Type.String({ description: "Absolute path to the file to write" }),
  content: Type.String({ description: "The content to write to the file" }),
});

type WriteParams = Static<typeof schema>;

export function createWriteTool(): AgentTool<typeof schema> {
  return {
    name: "write",
    label: "write",
    description:
      "Write content to a file. Creates the file if it doesn't exist, overwrites if it does. Creates parent directories automatically.",
    parameters: schema,
    async execute(
      _toolCallId: string,
      params: WriteParams
    ): Promise<AgentToolResult<unknown>> {
      try {
        const dir = dirname(params.file_path);
        await mkdir(dir, { recursive: true });
        await Bun.write(params.file_path, params.content);

        const lines = params.content.split("\n").length;
        return {
          content: [
            {
              type: "text",
              text: `Successfully wrote ${lines} lines to ${params.file_path}`,
            },
          ],
          details: { lines, bytes: params.content.length },
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Error writing file: ${message}` }],
          details: { error: message },
        };
      }
    },
  };
}
