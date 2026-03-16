import { Agent, type AgentEvent, type AgentTool, type AgentMessage } from "@mariozechner/pi-agent-core";
import { getModel, getEnvApiKey, type Message, type Model } from "@mariozechner/pi-ai";
import { createCodingTools } from "./tools/index.ts";
import {
  createSession,
  loadSession,
  appendMessages,
  type Session,
} from "./session.ts";

/** Configuration for creating an engine instance. */
export interface EngineConfig {
  /** Model specification: "provider/model-id" (default: auto-detected) */
  model?: string;
  /** System prompt */
  systemPrompt?: string;
  /** Working directory for tools */
  cwd?: string;
  /** Resume from existing session file */
  resumeSession?: string;
  /** Parent session ID (for subagent tracking) */
  parentSession?: string;
  /** Additional tools to register */
  extraTools?: AgentTool<any>[];
  /** Thinking level */
  thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high";
  /** Max retry delay for provider rate limits (ms) */
  maxRetryDelayMs?: number;
}

const DEFAULT_SYSTEM_PROMPT = `You are MiniClaw, a capable AI coding assistant. You have access to tools for reading, writing, editing files, running bash commands, and searching the codebase.

Guidelines:
- Read files before editing them
- Use exact string matching for edits
- Prefer editing existing files over creating new ones
- Run commands to verify your changes work
- Be concise in responses`;

/** Model defaults ordered by preference. First available key wins. */
const MODEL_DEFAULTS: { provider: string; model: string; envKey: string }[] = [
  { provider: "anthropic", model: "anthropic/claude-sonnet-4-5", envKey: "ANTHROPIC_API_KEY" },
  { provider: "openrouter", model: "openrouter/anthropic/claude-sonnet-4.5", envKey: "OPENROUTER_API_KEY" },
  { provider: "openai", model: "openai/gpt-4o", envKey: "OPENAI_API_KEY" },
];

/** Auto-detect the best default model based on available API keys. */
function detectDefaultModel(): string {
  // Check env override first
  const envModel = process.env.MINICLAW_MODEL;
  if (envModel) return envModel;

  // Try each provider
  for (const entry of MODEL_DEFAULTS) {
    if (getEnvApiKey(entry.provider) || process.env[entry.envKey]) {
      return entry.model;
    }
  }

  // Fallback with warning
  console.error(
    "Warning: No API key found. Set ANTHROPIC_API_KEY, OPENROUTER_API_KEY, or OPENAI_API_KEY in .env"
  );
  return "anthropic/claude-sonnet-4-5";
}

/** Parse a "provider/model-id" string into a Model object. */
function parseModel(spec: string): Model<any> {
  const slashIdx = spec.indexOf("/");
  if (slashIdx === -1) {
    throw new Error(
      `Invalid model spec "${spec}". Expected "provider/model-id" (e.g. "anthropic/claude-sonnet-4-5")`
    );
  }
  const provider = spec.slice(0, slashIdx);
  const modelId = spec.slice(slashIdx + 1);
  try {
    return getModel(provider as any, modelId as any);
  } catch {
    throw new Error(
      `Unknown model "${spec}". Examples: anthropic/claude-sonnet-4-5, openrouter/deepseek/deepseek-chat`
    );
  }
}

/**
 * Create and configure a MiniClaw engine instance.
 * Wraps pi-agent-core's Agent with session persistence and coding tools.
 */
export async function createEngine(config: EngineConfig = {}) {
  const cwd = config.cwd ?? process.cwd();
  const modelSpec = config.model ?? detectDefaultModel();
  const model = parseModel(modelSpec);

  // Build tools
  const tools: AgentTool<any>[] = [
    ...createCodingTools(cwd),
    ...(config.extraTools ?? []),
  ];

  // Load or create session
  let session: Session;
  if (config.resumeSession) {
    session = await loadSession(config.resumeSession);
  } else {
    session = await createSession({
      model: modelSpec,
      cwd,
      parentSession: config.parentSession,
    });
  }

  // Create Agent with retry support
  const agent = new Agent({
    initialState: {
      systemPrompt: config.systemPrompt ?? DEFAULT_SYSTEM_PROMPT,
      model,
      thinkingLevel: config.thinkingLevel ?? "off",
      tools,
      messages: session.messages,
    },
    convertToLlm: (messages: AgentMessage[]): Message[] => {
      return messages.filter(
        (m): m is Message =>
          "role" in m &&
          (m.role === "user" || m.role === "assistant" || m.role === "toolResult")
      );
    },
    maxRetryDelayMs: config.maxRetryDelayMs ?? 60_000,
  });

  // Track messages for persistence
  let lastPersistedCount = session.messages.length;

  /** Persist new messages to session file. */
  async function persistMessages() {
    const currentMessages = agent.state.messages;
    if (currentMessages.length > lastPersistedCount) {
      const newMessages = currentMessages.slice(lastPersistedCount);
      await appendMessages(session.filePath, newMessages);
      lastPersistedCount = currentMessages.length;
    }
  }

  return {
    agent,
    session,
    model,
    modelSpec,

    /** Subscribe to agent events. */
    subscribe(fn: (e: AgentEvent) => void): () => void {
      return agent.subscribe(fn);
    },

    /** Send a user message and run the agent loop. */
    async prompt(message: string): Promise<void> {
      await agent.prompt(message);
      await persistMessages();
    },

    /** Continue the agent (after tool results, etc). */
    async continueAgent(): Promise<void> {
      await agent.continue();
      await persistMessages();
    },

    /** Steer the agent mid-execution. */
    steer(message: string): void {
      agent.steer({ role: "user", content: message, timestamp: Date.now() });
    },

    /** Abort the current execution. */
    abort(): void {
      agent.abort();
    },

    /** Wait for the agent to finish. */
    async waitForIdle(): Promise<void> {
      await agent.waitForIdle();
    },

    /** Get current messages. */
    getMessages(): AgentMessage[] {
      return agent.state.messages;
    },

    /** Get session file path. */
    getSessionPath(): string {
      return session.filePath;
    },

    /** Get session ID. */
    getSessionId(): string {
      return session.header.sessionId;
    },
  };
}

export type Engine = Awaited<ReturnType<typeof createEngine>>;
