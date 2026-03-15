import { file, write } from "bun";
import { createContext, sendMessage, finalizeMessage } from "./agent";
import { execCommand } from "../pi-mono/packages/coding-agent/src/core/exec";
console.log("Welcome to use Miniclaw!");

if (import.meta.main) {
  const context = createContext();

  const s = sendMessage(context, "搜索一下今天的新闻,先获取当前日期");

  const File = file("events.log.json");
  File.write(JSON.stringify(""));
  const writer = File.writer();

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
      case "toolcall_delta": {
        const partialCall = event.partial.content[event.contentIndex];
        if (partialCall && partialCall.type === "toolCall") {
          console.log(`[Streaming args for ${partialCall.name}]`);
        }
        break;
      }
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

  const { finalMessage, continuation, toolResults } = await finalizeMessage(
    context,
    s,
  );

  if (continuation) {
    writer.write(JSON.stringify(continuation) + "\n");
    console.log("After tool execution:", continuation.content);
  }
  if (toolResults && toolResults.length > 0) {
    console.log("Tool results:", toolResults);
  }

  console.log(
    `Total tokens: ${finalMessage.usage.input} in, ${finalMessage.usage.output} out`,
  );
  console.log(`Cost: $${finalMessage.usage.cost.total.toFixed(4)}`);
}
