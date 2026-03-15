import {
  TUI,
  Text,
  Input,
  ProcessTerminal,
  Loader,
  Markdown,
  Spacer,
  type Component,
  type MarkdownTheme,
  type DefaultTextStyle,
  visibleWidth,
} from "@mariozechner/pi-tui";
import chalk from "chalk";
import { createContext, sendMessage, finalizeMessage, model } from "./agent";

const terminal = new ProcessTerminal();

if (!process.stdin.isTTY) {
  console.error("TUI requires a real TTY. Run it in an interactive terminal.");
}
使用 while 循环的话，它怎么作为一个后台服务去调用呢？

比方说，我希望它作为 Linux 的 system service 作为服务，对吧？
// Create TUI
const tui = new TUI(terminal);
const context = createContext();

const palette = {
  bg: chalk.bgHex("#0d1117"),
  barBg: chalk.bgHex("#161b22"),
  fg: chalk.hex("#e6edf3"),
  muted: chalk.hex("#8b949e"),
  border: chalk.hex("#30363d"),
  accent: chalk.hex("#58a6ff"),
  warn: chalk.hex("#f0883e"),
};

const mdTheme: MarkdownTheme = {
  heading: (s) => chalk.bold(palette.fg(s)),
  link: (s) => palette.accent(s),
  linkUrl: (s) => palette.muted(s),
  code: (s) => chalk.hex("#e3b341")(s),
  codeBlock: (s) => chalk.hex("#e3b341")(s),
  codeBlockBorder: (s) => palette.border(s),
  quote: (s) => palette.muted(s),
  quoteBorder: (s) => palette.border(s),
  hr: (s) => palette.border(s),
  listBullet: (s) => chalk.hex("#7ee787")(s),
  bold: (s) => chalk.bold(s),
  italic: (s) => chalk.italic(s),
  strikethrough: (s) => chalk.strikethrough(s),
  underline: (s) => chalk.underline(s),
};

const mdDefault: DefaultTextStyle = {
  color: (s) => palette.fg(s),
};

class Divider implements Component {
  render(width: number): string[] {
    return [palette.border("─".repeat(Math.max(1, width)))];
  }
}

class Bar implements Component {
  constructor(
    private left: string,
    private right: string,
    private bg: (s: string) => string,
  ) {}

  setRight(text: string) {
    this.right = text;
  }

  render(width: number): string[] {
    const left = this.left;
    const right = this.right;
    const filler = Math.max(
      1,
      width - visibleWidth(left) - visibleWidth(right),
    );
    const line = left + " ".repeat(filler) + right;
    const padded = line + " ".repeat(Math.max(0, width - visibleWidth(line)));
    return [this.bg(padded)];
  }
}

const header = new Bar(
  palette.fg(" MiniClaw "),
  palette.muted(`Model: ${model.name}`),
  (s) => palette.barBg(s),
);
tui.addChild(header);

const loader = new Loader(
  tui,
  (s) => palette.accent(s),
  (s) => palette.muted(s),
  "idle",
);
loader.stop();
loader.setText("");
tui.addChild(loader);
tui.addChild(new Divider());
tui.addInputListener((event) => {
  if (event === "\u0003") {
    // Ctrl+C
    tui.stop();
    process.exit(0);
  }
});
const input = new Input();
let busy = false;

const statusBar = new Text("", 0, 0);
const footer = new Bar(
  palette.muted(" esc interrupt "),
  palette.muted("ctrl+t variants  tab agents  ctrl+p commands"),
  (s) => palette.barBg(s),
);
const sticky: Component[] = [statusBar, input, footer];

function appendBeforeInput(component: Component) {
  for (const s of sticky) tui.removeChild(s);
  tui.addChild(component);
  for (const s of sticky) tui.addChild(s);
}

function prefixLines(
  text: string,
  prefix: string,
  color: (s: string) => string,
) {
  if (!text.trim()) return "";
  return text
    .split("\n")
    .map((line) => `${color(prefix)}${line}`)
    .join("\n");
}

async function handleSubmit(text: string) {
  if (busy) return;
  const trimmed = text.trim();
  if (!trimmed) return;

  busy = true;
  input.setValue("");

  const userText = new Text(
    `${palette.fg("You")} ${palette.muted("·")} ${palette.fg(trimmed)}`,
    0,
    0,
  );
  const toolText = new Text("", 0, 0);
  const thinkingText = new Text("", 0, 0);
  const toolLabel = new Text("", 0, 0);
  const thinkingLabel = new Text("", 0, 0);
  const assistantLabel = new Text(palette.muted("Assistant"), 0, 0);
  const assistantText = new Markdown("", 0, 0, mdTheme, mdDefault);

  appendBeforeInput(new Spacer(1));
  appendBeforeInput(new Divider());
  appendBeforeInput(userText);
  appendBeforeInput(new Spacer(1));
  appendBeforeInput(assistantLabel);
  appendBeforeInput(assistantText);
  appendBeforeInput(thinkingLabel);
  appendBeforeInput(thinkingText);
  appendBeforeInput(toolLabel);
  appendBeforeInput(toolText);
  tui.requestRender();

  let buffer = "";
  let toolLog = "";
  let thinkingBuffer = "";
  let inThinking = false;
  let inResponding = false;

  const startLoader = (message: string) => {
    if (!inThinking && !inResponding) {
      loader.start();
    }
    loader.setMessage(message);
  };

  const stopLoader = () => {
    loader.stop();
    loader.setText("");
  };

  const refreshLoader = () => {
    if (inThinking) {
      startLoader("Thinking...");
    } else if (inResponding) {
      startLoader("Responding...");
    } else {
      stopLoader();
    }
  };

  const handleEvent = (event: any) => {
    if (event.type === "text_start") {
      inResponding = true;
      refreshLoader();
      statusBar.setText(palette.muted("responding…"));
      tui.requestRender();
    } else if (event.type === "text_delta") {
      buffer += event.delta;
      assistantText.setText(buffer);
      tui.requestRender();
    } else if (event.type === "text_end") {
      inResponding = false;
      refreshLoader();
      statusBar.setText(palette.muted("done"));
      tui.requestRender();
    } else if (event.type === "thinking_start") {
      thinkingBuffer = "";
      thinkingText.setText("");
      inThinking = true;
      refreshLoader();
      thinkingLabel.setText(palette.muted("Thinking:"));
      statusBar.setText(palette.muted("thinking…"));
      tui.requestRender();
    } else if (event.type === "thinking_delta") {
      thinkingBuffer += event.delta;
      thinkingText.setText(
        prefixLines(chalk.italic(thinkingBuffer), "│ ", palette.muted),
      );
      tui.requestRender();
    } else if (event.type === "thinking_end") {
      inThinking = false;
      refreshLoader();
      statusBar.setText(palette.muted("thinking done"));
      tui.requestRender();
    } else if (event.type === "toolcall_start") {
      toolLog += `• tool call started (index ${event.contentIndex})\n`;
      toolLabel.setText(palette.muted("Tools:"));
      toolText.setText(prefixLines(toolLog.trimEnd(), "│ ", palette.warn));
      tui.requestRender();
    } else if (event.type === "toolcall_delta") {
      const partialCall = event.partial.content[event.contentIndex];
      if (partialCall && partialCall.type === "toolCall") {
        toolLog += `• ${partialCall.name} (streaming args)\n`;
        toolLabel.setText(palette.muted("Tools:"));
        toolText.setText(prefixLines(toolLog.trimEnd(), "│ ", palette.warn));
        tui.requestRender();
      }
    } else if (event.type === "toolcall_end") {
      toolLog += `• ${event.toolCall.name} args=${JSON.stringify(event.toolCall.arguments)}\n`;
      toolLabel.setText(palette.muted("Tools:"));
      toolText.setText(prefixLines(toolLog.trimEnd(), "│ ", palette.warn));
      tui.requestRender();
    } else if (event.type === "done") {
      inResponding = false;
      inThinking = false;
      refreshLoader();
      statusBar.setText(palette.muted(`finished · ${event.reason}`));
      tui.requestRender();
    } else if (event.type === "error") {
      inResponding = false;
      inThinking = false;
      refreshLoader();
      assistantText.setText(`Error: ${String(event)}`);
      statusBar.setText(palette.muted("error"));
      tui.requestRender();
    }
  };
  try {
    const s = sendMessage(context, trimmed);
    for await (const event of s) {
      handleEvent(event);
    }

    const { continuations, toolResults, stoppedReason, continuationsStreamed } =
      await finalizeMessage(context, s, {
        maxSteps: Infinity,
        onEvent: handleEvent,
      });
    if (toolResults && toolResults.length > 0) {
      for (const tr of toolResults) {
        toolLog += `↳ result: ${tr.name}\n${tr.text}\n`;
      }
      toolLabel.setText(palette.muted("Tools:"));
      toolText.setText(prefixLines(toolLog.trimEnd(), "│ ", palette.warn));
      tui.requestRender();
    }
    if (!continuationsStreamed && continuations && continuations.length > 0) {
      for (const continuation of continuations) {
        const tail = continuation.content
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("");
        if (tail) {
          buffer += tail;
          assistantText.setText(buffer);
          tui.requestRender();
        }
      }
    }
    if (stoppedReason === "max_steps") {
      inResponding = false;
      inThinking = false;
      refreshLoader();
      statusBar.setText(palette.muted("stopped · max tool steps"));
      tui.requestRender();
    }
  } finally {
    busy = false;
    tui.setFocus(input);
  }
}

input.onSubmit = (text) => {
  void handleSubmit(text);
};
tui.addChild(input);
tui.setFocus(input);

// Start
tui.start();
