import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";

const schema = Type.Object({
  file_path: Type.String({ description: "Absolute path to the file to edit" }),
  old_string: Type.String({ description: "The exact string to find and replace" }),
  new_string: Type.String({ description: "The replacement string" }),
  replace_all: Type.Optional(
    Type.Boolean({
      description: "Replace all occurrences (default: false, replace first only)",
    })
  ),
});

type EditParams = Static<typeof schema>;

export function createEditTool(): AgentTool<typeof schema> {
  return {
    name: "edit",
    label: "edit",
    description:
      "Perform exact string replacement in a file. The old_string must match exactly (including whitespace/indentation). Use replace_all to replace all occurrences.",
    parameters: schema,
    async execute(
      _toolCallId: string,
      params: EditParams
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

        const content = await file.text();

        if (!content.includes(params.old_string)) {
          return {
            content: [
              {
                type: "text",
                text: `Error: old_string not found in file. Make sure it matches exactly including whitespace and indentation.`,
              },
            ],
            details: { error: "not_found" },
          };
        }

        // Check uniqueness unless replace_all
        if (!params.replace_all) {
          const count = content.split(params.old_string).length - 1;
          if (count > 1) {
            return {
              content: [
                {
                  type: "text",
                  text: `Error: old_string found ${count} times. Provide more surrounding context to make it unique, or use replace_all: true.`,
                },
              ],
              details: { error: "ambiguous", count },
            };
          }
        }

        let newContent: string;
        if (params.replace_all) {
          newContent = content.replaceAll(params.old_string, params.new_string);
        } else {
          newContent = content.replace(params.old_string, params.new_string);
        }

        await Bun.write(params.file_path, newContent);

        return {
          content: [
            {
              type: "text",
              text: `Successfully edited ${params.file_path}`,
            },
          ],
          details: { replaced: params.replace_all ? content.split(params.old_string).length - 1 : 1 },
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Error editing file: ${message}` }],
          details: { error: message },
        };
      }
    },
  };
}
