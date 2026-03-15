import { Agent } from "@mariozechner/pi-agent-core";
import type {
  AfterToolCallContext,
  AfterToolCallResult,
  AgentEvent,
  AgentMessage,
  AgentTool,
  BeforeToolCallContext,
  BeforeToolCallResult,
  ThinkingLevel,
  ToolExecutionMode,
} from "@mariozechner/pi-agent-core";
import type {
  ImageContent,
  Model,
  SimpleStreamOptions,
  ThinkingBudgets,
  Transport,
} from "@mariozechner/pi-ai";
import { execCommand } from "../pi-mono/packages/coding-agent/src/core/exec";
execCommand;
export interface AgentHooks {
  beforeRun?: (ctx: RunContext) => void | Promise<void>;
  afterRun?: (ctx: RunContext) => void | Promise<void>;
  onEvent?: (event: AgentEvent, agent: Agent) => void | Promise<void>;
  onError?: (err: unknown, agent: Agent) => void | Promise<void>;
  beforeToolCall?: (
    ctx: BeforeToolCallContext,
    signal?: AbortSignal,
  ) => Promise<BeforeToolCallResult | undefined>;
  afterToolCall?: (
    ctx: AfterToolCallContext,
    signal?: AbortSignal,
  ) => Promise<AfterToolCallResult | undefined>;
}

export interface AgentPlugin {
  name: string;
  setup?: (api: AgentPluginAPI) => void | Promise<void>;
  hooks?: Partial<AgentHooks>;
}

export interface AgentPluginAPI {
  agent: Agent;
  addHook: (hooks: Partial<AgentHooks>) => void;
  addTool: (tool: AgentTool<any>) => void;
  addTools: (tools: AgentTool<any>[]) => void;
}

export interface AgentConfig {
  systemPrompt: string;
  model: Model<any>;
  tools?: AgentTool<any>[];
  messages?: AgentMessage[];
  thinkingLevel?: ThinkingLevel;
  toolExecution?: ToolExecutionMode;

  // Agent options passthrough
  convertToLlm?: (messages: AgentMessage[]) => any;
  transformContext?: (
    messages: AgentMessage[],
    signal?: AbortSignal,
  ) => Promise<AgentMessage[]>;
  steeringMode?: "all" | "one-at-a-time";
  followUpMode?: "all" | "one-at-a-time";
  streamFn?: any;
  sessionId?: string;
  getApiKey?: (
    provider: string,
  ) => Promise<string | undefined> | string | undefined;
  onPayload?: SimpleStreamOptions["onPayload"];
  thinkingBudgets?: ThinkingBudgets;
  transport?: Transport;
  maxRetryDelayMs?: number;

  hooks?: Partial<AgentHooks>;
  plugins?: AgentPlugin[];
}

export interface RunContext {
  input: string | AgentMessage | AgentMessage[];
  images?: ImageContent[];
  agent: Agent;
}

export function createAgent(config: AgentConfig) {
  const hookBuckets = {
    beforeRun: [] as NonNullable<AgentHooks["beforeRun"]>[],
    afterRun: [] as NonNullable<AgentHooks["afterRun"]>[],
    onEvent: [] as NonNullable<AgentHooks["onEvent"]>[],
    onError: [] as NonNullable<AgentHooks["onError"]>[],
    beforeToolCall: [] as NonNullable<AgentHooks["beforeToolCall"]>[],
    afterToolCall: [] as NonNullable<AgentHooks["afterToolCall"]>[],
  };

  const addHook = (hooks: Partial<AgentHooks>) => {
    if (hooks.beforeRun) hookBuckets.beforeRun.push(hooks.beforeRun);
    if (hooks.afterRun) hookBuckets.afterRun.push(hooks.afterRun);
    if (hooks.onEvent) hookBuckets.onEvent.push(hooks.onEvent);
    if (hooks.onError) hookBuckets.onError.push(hooks.onError);
    if (hooks.beforeToolCall)
      hookBuckets.beforeToolCall.push(hooks.beforeToolCall);
    if (hooks.afterToolCall)
      hookBuckets.afterToolCall.push(hooks.afterToolCall);
  };

  if (config.hooks) addHook(config.hooks);

  const agent = new Agent({
    initialState: {
      systemPrompt: config.systemPrompt,
      model: config.model,
      thinkingLevel: config.thinkingLevel ?? "off",
      tools: config.tools ?? [],
      messages: config.messages ?? [],
    },
    convertToLlm: config.convertToLlm,
    transformContext: config.transformContext,
    steeringMode: config.steeringMode,
    followUpMode: config.followUpMode,
    streamFn: config.streamFn,
    sessionId: config.sessionId,
    getApiKey: config.getApiKey,
    onPayload: config.onPayload,
    thinkingBudgets: config.thinkingBudgets,
    transport: config.transport,
    maxRetryDelayMs: config.maxRetryDelayMs,
    toolExecution: config.toolExecution ?? "parallel",
    beforeToolCall: async (ctx, signal) => {
      let finalResult: BeforeToolCallResult | undefined;
      for (const hook of hookBuckets.beforeToolCall) {
        const res = await hook(ctx, signal);
        if (res?.block) return res;
        if (res) finalResult = res;
      }
      return finalResult;
    },
    afterToolCall: async (ctx, signal) => {
      let finalResult: AfterToolCallResult | undefined;
      for (const hook of hookBuckets.afterToolCall) {
        const res = await hook(ctx, signal);
        if (res) {
          finalResult = {
            content: res.content ?? finalResult?.content,
            details: res.details ?? finalResult?.details,
            isError: res.isError ?? finalResult?.isError,
          };
        }
      }
      return finalResult;
    },
  });

  agent.subscribe((event) => {
    for (const hook of hookBuckets.onEvent) {
      void hook(event, agent);
    }
  });

  const api: AgentPluginAPI = {
    agent,
    addHook,
    addTool: (tool) => agent.setTools([...(agent.state.tools ?? []), tool]),
    addTools: (tools) =>
      agent.setTools([...(agent.state.tools ?? []), ...tools]),
  };

  const use = async (plugin: AgentPlugin) => {
    if (plugin.hooks) addHook(plugin.hooks);
    if (plugin.setup) await plugin.setup(api);
  };

  if (config.plugins && config.plugins.length > 0) {
    for (const plugin of config.plugins) {
      void use(plugin);
    }
  }

  const run = async (
    input: string | AgentMessage | AgentMessage[],
    images?: ImageContent[],
  ) => {
    const ctx: RunContext = { input, images, agent };
    try {
      for (const hook of hookBuckets.beforeRun) {
        await hook(ctx);
      }
      if (typeof input === "string") {
        await agent.prompt(input, images);
      } else {
        await agent.prompt(input as AgentMessage | AgentMessage[]);
      }
      for (const hook of hookBuckets.afterRun) {
        await hook(ctx);
      }
    } catch (err) {
      for (const hook of hookBuckets.onError) {
        await hook(err, agent);
      }
      throw err;
    }
  };

  return {
    agent,
    run,
    use,
    hooks: hookBuckets,
  };
}

import question from "../pi-mono/packages/coding-agent/examples/extensions/question";
