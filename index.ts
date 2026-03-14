import Config from "./config.json";
import { file, write, $ } from "bun";
export let API_KEY = Config.API_KEY;
export let Provider = Config.Provider;
export let API_URL = Config.API_URL;

console.log("Welcome to use Miniclaw!");

import {
  Type,
  getModel,
  stream,
  complete,
  type Context,
  type Tool,
  StringEnum,
  type Model,
} from "@mariozechner/pi-ai";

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
// Fully typed with auto-complete support for both providers and models
const model = customModel;

// Define tools with TypeBox schemas for type safety and validation
const tools: Tool[] = [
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
];

// Build a conversation context (easily serializable and transferable between models)
const context: Context = {
  systemPrompt: "You are a helpful assistant.",
  messages: [
    {
      role: "user",
      content: "获取当前时间(Shanghai)并执行一个随机的shell命令,并告诉我结果",
      timestamp: Date.now(),
    },
  ],
  tools,
};

// Option 1: Streaming with all event types
const s = stream(model, context);
let File = file("events.log.json");
File.write(JSON.stringify(""));
let writer = File.writer();
for await (const event of s) {
  writer.write(JSON.stringify(event) + "\n");
  switch (event.type) {
    case "start":
      console.log(`Starting with ${event.partial.model}`);
      break;
    case "text_start":
      console.log("\n[Text started]");
      break;
    case "text_delta":
      process.stdout.write(event.delta);
      break;
    case "text_end":
      console.log("\n[Text ended]");
      break;
    case "thinking_start":
      console.log("[Model is thinking...]");
      break;
    case "thinking_delta":
      process.stdout.write(event.delta);
      break;
    case "thinking_end":
      console.log("[Thinking complete]");
      break;
    case "toolcall_start":
      console.log(`\n[Tool call started: index ${event.contentIndex}]`);
      break;
    case "toolcall_delta":
      // Partial tool arguments are being streamed
      const partialCall = event.partial.content[event.contentIndex];
      if (partialCall && partialCall.type === "toolCall") {
        console.log(`[Streaming args for ${partialCall.name}]`);
      }
      break;
    case "toolcall_end":
      console.log(`\nTool called: ${event.toolCall.name}`);
      console.log(`Arguments: ${JSON.stringify(event.toolCall.arguments)}`);
      break;
    case "done":
      console.log(`\nFinished: ${event.reason}`);
      break;
    case "error":
      write("error.log.json", JSON.stringify(event));
      console.error(`Error: ${event}`);
      break;
  }
}

// Get the final message after streaming, add it to the context
const finalMessage = await s.result();
context.messages.push(finalMessage);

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

// Handle tool calls if any
const toolCalls = finalMessage.content.filter((b) => b.type === "toolCall");
for (const call of toolCalls) {
  let result = [];
  // Execute the tool
  switch (call.name) {
    case "get_time": {
      let time = new Date().toLocaleString("en-US", {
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
      // Handle the excute tool call
      const command = call.arguments.command;
      console.log(`[Tool excute] command: ${JSON.stringify(command)}`);
      try {
        const output = await $`sh -c ${command}`.text();
        // console.log(`Command output: ${output}`);
        result.push({
          type: "text",
          tool_name: call.name,
          text: `Command output:\n${output}`,
        });
      } catch (e: any) {
        console.error(`[Tool excute] error: ${e?.message ?? e}`);
        result.push({
          type: "text",
          tool_name: call.name,
          text: `Error: ${e.message}`,
        });
      }
      break;
    }
  }

  // Add tool result to context (supports text and images)
  addToolResult(context, call, result);
}

// Continue if there were tool calls
if (toolCalls.length > 0) {
  const continuation = await complete(model, context);
  context.messages.push(continuation);
  writer.write(JSON.stringify(continuation) + "\n");
  console.log("After tool execution:", continuation.content);
}

console.log(
  `Total tokens: ${finalMessage.usage.input} in, ${finalMessage.usage.output} out`,
);
console.log(`Cost: $${finalMessage.usage.cost.total.toFixed(4)}`);

// // Option 2: Get complete response without streaming
// const response = await complete(model, context);

// for (const block of response.content) {
//   if (block.type === "text") {
//     console.log(block.text);
//   } else if (block.type === "toolCall") {
//     console.log(`Tool: ${block.name}(${JSON.stringify(block.arguments)})`);
//   }
// }
