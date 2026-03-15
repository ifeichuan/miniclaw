import Config from "../config.json";
import { $ } from "bun";
import {
  Type,
  stream,
  complete,
  type Context,
  type Tool,
  type Model,
  type AssistantMessage,
} from "@mariozechner/pi-ai";

export const API_KEY = Config.API_KEY;
export const Provider = Config.Provider;
export const API_URL = Config.API_URL;

const customModel: Model<"openai-completions"> = {
  id: "qwen3.5-plus",
  name: "qwen3.5-plus",
  api: "openai-completions",
  provider: "aliyun",
  baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  cost: {
    input: 0.8,
    output: 4.7,
    cacheRead: 0.000005,
    cacheWrite: 0.000005,
  },
  contextWindow: 1000000,
  maxTokens: 32000,
  reasoning: true,
  input: ["text"],
  compat: {
    supportsDeveloperRole: false,
  },
};

export const model = customModel;

export const tools: Tool[] = [
  {
    name: "get_time",
    description: "Get the current time",
    parameters: Type.Object({
      timezone: Type.Optional(
        Type.String({
          description: "Optional timezone (e.g., America/New_York)",
        }),
      ),
    }),
  },
  {
    name: "excute",
    description: "Execute a Shell command",
    parameters: Type.Object({
      command: Type.String({
        description: "The shell command to execute",
      }),
    }),
  },
  {
    name: "web_search",
    description:
      "Search the web for up-to-date information. Returns top results with title, url, and snippet.",
    parameters: Type.Object({
      query: Type.String({ description: "Search query" }),
      max_results: Type.Optional(
        Type.Number({
          description: "Max results to return (default: 5)",
        }),
      ),
    }),
  },
];

export function createContext(
  systemPrompt = "You are a helpful assistant.",
): Context {
  return {
    systemPrompt,
    messages: [],
    tools,
  };
}

export const sendMessage = (context: Context, userMessage: string) => {
  context.messages.push({
    role: "user",
    content: userMessage,
    timestamp: Date.now(),
  });
  return stream(model, context);
};

function addToolResult(
  context: Context,
  call: { id: string; name: string },
  result: {
    type: "text";
    tool_name: string;
    text: string;
  }[],
) {
  context.messages.push({
    role: "toolResult",
    toolCallId: call.id,
    toolName: call.name,
    content: result,
    isError: false,
    timestamp: Date.now(),
  });
}

function extractToolCalls(message: AssistantMessage) {
  return message.content.filter((b) => b.type === "toolCall");
}

export async function finalizeMessage(
  context: Context,
  s: ReturnType<typeof stream>,
  opts?: { maxSteps?: number; onEvent?: (event: any) => void | Promise<void> },
): Promise<{
  finalMessage: AssistantMessage;
  continuations?: AssistantMessage[];
  toolResults?: Array<{ name: string; text: string }>;
  stoppedReason?: "max_steps";
  continuationsStreamed?: boolean;
}> {
  const maxSteps = Math.max(1, opts?.maxSteps ?? 8);
  const finalMessage = await s.result();
  context.messages.push(finalMessage);

  const toolResults: Array<{ name: string; text: string }> = [];
  const continuations: AssistantMessage[] = [];

  let toolCalls = extractToolCalls(finalMessage);
  let steps = 0;
  while (toolCalls.length > 0) {
    steps += 1;
    if (steps > maxSteps) {
      return {
        finalMessage,
        continuations,
        toolResults,
        stoppedReason: "max_steps",
      };
    }

    const toolCallResults = await Promise.all(
      toolCalls.map(async (call) => {
        const result = [];
        switch (call.name) {
          case "get_time": {
            const time = new Date().toLocaleString("en-US", {
              timeZone: call.arguments.timezone || "UTC",
              dateStyle: "full",
              timeStyle: "long",
            });
            result.push({
              type: "text",
              tool_name: call.name,
              text: `The current time is ${time}`,
            });
            break;
          }
          case "excute": {
            const command = call.arguments.command;
            try {
              const output = await $`sh -c ${command}`.text();
              result.push({
                type: "text",
                tool_name: call.name,
                text: `Command output:\n${output}`,
              });
            } catch (e: any) {
              result.push({
                type: "text",
                tool_name: call.name,
                text: `Error: ${e.message}`,
              });
            }
            break;
          }
          case "web_search": {
            const apiKey = process.env.TAVILY_API_KEY || "";
            if (!apiKey) {
              result.push({
                type: "text",
                tool_name: call.name,
                text: "Error: TAVILY_API_KEY is not set.",
              });
              break;
            }
            const query = call.arguments.query;
            const maxResults = Math.max(
              1,
              Math.min(10, call.arguments.max_results ?? 5),
            );
            try {
              const resp = await fetch("https://api.tavily.com/search", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${apiKey}`,
                },
                body: JSON.stringify({
                  query,
                  max_results: maxResults,
                  include_answer: false,
                  include_raw_content: false,
                }),
              });
              if (!resp.ok) {
                const text = await resp.text();
                throw new Error(`HTTP ${resp.status}: ${text}`);
              }
              const data = await resp.json();
              const items = (data?.results ?? []).map((r: any) => ({
                title: r.title,
                url: r.url,
                snippet: r.content,
              }));
              result.push({
                type: "text",
                tool_name: call.name,
                text: JSON.stringify({ query, results: items }, null, 2),
              });
            } catch (e: any) {
              result.push({
                type: "text",
                tool_name: call.name,
                text: `Error: ${e.message ?? e}`,
              });
            }
            break;
          }
        }
        return { call, result };
      }),
    );

    for (const { call, result } of toolCallResults) {
      addToolResult(context, call, result);
      toolResults.push({
        name: call.name,
        text: result.map((r) => r.text).join("\n"),
      });
    }

    const continuationStream = stream(model, context);
    if (opts?.onEvent) {
      for await (const event of continuationStream) {
        await opts.onEvent(event);
      }
    } else {
      for await (const _event of continuationStream) {
        // Drain stream if no event handler provided.
      }
    }
    const continuation = await continuationStream.result();
    context.messages.push(continuation);
    continuations.push(continuation);
    toolCalls = extractToolCalls(continuation);
  }

  return {
    finalMessage,
    continuations,
    toolResults,
    continuationsStreamed: Boolean(opts?.onEvent),
  };
}
