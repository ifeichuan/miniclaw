import {
  TUI,
  Container,
  Box,
  Text,
  Spacer,
  ProcessTerminal,
  StdinBuffer,
  Key,
  type Component,
  parseKey,
  matchesKey,
  decodeKittyPrintable,
} from "@mariozechner/pi-tui";

export interface TuiConfig {
  /** Daemon WebSocket URL (default: ws://127.0.0.1:7070/ws) */
  url?: string;
}

interface ChatMessage {
  role: "user" | "assistant" | "system";
  text: string;
}

/**
 * MiniClaw TUI client.
 * Connects to daemon via WebSocket, renders streaming output.
 */
export async function startTui(config: TuiConfig = {}): Promise<void> {
  const wsUrl = config.url ?? process.env.MINICLAW_WS_URL ?? "ws://127.0.0.1:7070/ws";

  const terminal = new ProcessTerminal();
  const tui = new TUI(terminal);

  const messages: ChatMessage[] = [];
  let isStreaming = false;
  let currentDelta = "";
  let connected = false;
  let ws: WebSocket | null = null;
  let inputBuffer = "";

  // UI components
  const statusText = new Text("Connecting...");
  const chatText = new Text("");
  const inputText = new Text("> ");

  const statusBox = new Box(1, 0);
  statusBox.addChild(statusText);

  const chatBox = new Box(1, 0);
  chatBox.addChild(chatText);

  const inputBox = new Box(1, 0);
  inputBox.addChild(inputText);

  // Layout
  const layout = new Container();
  layout.addChild(statusBox);
  layout.addChild(new Spacer());
  layout.addChild(chatBox);
  layout.addChild(new Spacer());
  layout.addChild(inputBox);

  tui.addChild(layout);

  function updateChat() {
    const lines: string[] = [];
    for (const msg of messages.slice(-50)) {
      const prefix = msg.role === "user" ? "> " : msg.role === "system" ? "[sys] " : "";
      lines.push(`${prefix}${msg.text}`);
      lines.push("");
    }
    if (isStreaming && currentDelta) {
      lines.push(currentDelta);
    }
    chatText.setText(lines.join("\n"));
    tui.requestRender();
  }

  function updateInput() {
    inputText.setText(`> ${inputBuffer}`);
    tui.requestRender();
  }

  function updateStatus(text: string) {
    statusText.setText(text);
    tui.requestRender();
  }

  // WebSocket connection
  function connect() {
    updateStatus(`Connecting to ${wsUrl}...`);

    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      connected = true;
      updateStatus(`Connected to daemon`);
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(String(event.data));
        handleEvent(data);
      } catch {
        // ignore
      }
    };

    ws.onclose = () => {
      connected = false;
      updateStatus("Disconnected. Press Ctrl+R to reconnect.");
      messages.push({ role: "system", text: "Disconnected from daemon." });
      updateChat();
    };

    ws.onerror = () => {
      updateStatus("Connection error");
    };
  }

  function handleEvent(event: any) {
    switch (event.type) {
      case "connected":
        updateStatus(`Connected (session: ${event.sessionId?.slice(0, 8)})`);
        break;

      case "message_update":
        if (event.assistantMessageEvent?.type === "text_delta") {
          isStreaming = true;
          currentDelta += event.assistantMessageEvent.delta;
          updateChat();
        }
        break;

      case "message_end":
        if (isStreaming) {
          messages.push({ role: "assistant", text: currentDelta });
          currentDelta = "";
          isStreaming = false;
          updateChat();
        }
        break;

      case "tool_execution_start":
        messages.push({
          role: "system",
          text: `[tool: ${event.toolName}]`,
        });
        updateChat();
        break;

      case "tool_execution_end":
        if (event.isError) {
          messages.push({ role: "system", text: `[tool error: ${event.toolName}]` });
          updateChat();
        }
        break;

      case "error":
        messages.push({ role: "system", text: `Error: ${event.message}` });
        updateChat();
        break;
    }
  }

  // Input handling via terminal
  function handleInput(data: string) {
    if (matchesKey(data, Key.ctrl("c"))) {
      cleanup();
      process.exit(0);
    }

    if (matchesKey(data, Key.ctrl("r"))) {
      if (!connected) connect();
      return;
    }

    if (matchesKey(data, Key.enter)) {
      if (inputBuffer.trim() && connected && ws) {
        const text = inputBuffer.trim();
        messages.push({ role: "user", text });
        inputBuffer = "";
        updateInput();
        updateChat();
        ws.send(JSON.stringify({ type: "prompt", text }));
      }
      return;
    }

    if (matchesKey(data, Key.backspace)) {
      inputBuffer = inputBuffer.slice(0, -1);
      updateInput();
      return;
    }

    if (matchesKey(data, Key.escape)) {
      if (connected && ws) {
        ws.send(JSON.stringify({ type: "abort" }));
      }
      return;
    }

    // Try to decode as printable character
    const printable = decodeKittyPrintable(data);
    if (printable) {
      inputBuffer += printable;
      updateInput();
      return;
    }

    // Fallback: single printable character
    const key = parseKey(data);
    if (key && key.length === 1) {
      inputBuffer += key;
      updateInput();
    }
  }

  function cleanup() {
    if (ws) ws.close();
    tui.stop();
    terminal.stop();
  }

  // Initial render
  messages.push({ role: "system", text: "MiniClaw TUI — connecting to daemon..." });
  updateChat();
  updateInput();

  // Start terminal and TUI
  terminal.start(handleInput, () => tui.requestRender(true));
  tui.start();

  // Connect to daemon
  connect();

  // Keep process alive
  await new Promise(() => {}); // Block forever until Ctrl+C
}

// Allow direct execution
if (import.meta.main) {
  startTui();
}
