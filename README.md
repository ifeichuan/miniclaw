# miniclaw

To install dependencies:

```bash
bun install
```

To run:

```bash
bun run index.ts
```

This project was created using `bun init` in bun v1.3.9. [Bun](https://bun.com) is a fast all-in-one JavaScript runtime.

## OpenClaw Roadmap (CLI-First, TUI as CI Layer)

### Scope and Objectives
- Primary goal: a stable CLI agent runtime with streaming, tool execution, and context persistence.
- Secondary goal: a TUI that reuses the CLI core without duplicating logic.

### Milestone 1: CLI MVP (Core Functionality)
**Deliverables**
- Core types: `Context`, `Message`, `Tool`, `ToolCall`, `ToolResult`, `Model`
- Unified model API: `complete()` and `stream()` with one OpenAI-compatible provider
- Tool execution loop: `toolCall -> exec -> toolResult -> continue`
- Context persistence: JSON save/restore keyed by `sessionId`
- CLI commands:
  - `openclaw chat` (streaming)
  - `openclaw run <prompt>` (one-shot)
  - `openclaw history` (context inspection)

**Acceptance Criteria**
- CLI can complete a multi-turn chat with streaming output.
- A tool call executes and its result is used to continue the response.
- Context can be saved, restored, and used to continue a session.

### Milestone 2: CLI Engineering (Reliability and Safety)
**Deliverables**
- Safety controls for `exec` (whitelist/confirmation, restricted cwd/paths)
- Tool argument validation with structured errors returned to the model
- Provider retry/backoff for 429 and timeout errors
- JSONL event logs and token/cost reporting
- Configuration via `config.json` and environment overrides

**Acceptance Criteria**
- Invalid tool arguments are rejected with a model-visible error result.
- Provider transient errors are retried and logged deterministically.
- Event logs include request/response boundaries and tool executions.

### Milestone 3: TUI (Thin Layer over CLI Core)
**Deliverables**
- TUI that imports and reuses CLI core modules
- Streaming output with tool-call state display
- Status panels for model, token usage, and cost
- Debug panels for event traces and recent tool runs

**Acceptance Criteria**
- TUI uses the same core execution path as CLI (no duplicated logic).
- Streaming and tool calls are rendered correctly in the terminal.

### Non-Goals (Current Phase)
- Multi-tenant user management
- Multi-channel integrations (WeChat/Slack/etc.)
- Distributed execution or job queueing

## OpenClaw 路线图（CLI 优先，TUI 作为持续集成层）

### 范围与目标
- 主要目标：稳定的 CLI Agent 运行时，支持流式输出、工具执行与上下文持久化。
- 次要目标：TUI 作为薄 UI 层，复用 CLI 核心逻辑，不重复实现。

### 里程碑 1：CLI MVP（核心功能）
**交付内容**
- 核心类型：`Context`、`Message`、`Tool`、`ToolCall`、`ToolResult`、`Model`
- 统一模型 API：`complete()` 与 `stream()`（先接入一个 OpenAI 兼容提供商）
- 工具执行回路：`toolCall -> exec -> toolResult -> continue`
- 上下文持久化：按 `sessionId` 做 JSON 保存与恢复
- CLI 命令：
  - `openclaw chat`（流式对话）
  - `openclaw run <prompt>`（一次性执行）
  - `openclaw history`（查看上下文）

**验收标准**
- CLI 支持多轮对话并且可流式输出。
- 工具调用可以执行且结果被用于继续生成。
- 上下文可保存、恢复并继续会话。

### 里程碑 2：CLI 工程化（可靠性与安全）
**交付内容**
- `exec` 安全控制（白名单/确认，限制 cwd/路径）
- 工具参数校验，结构化错误回传给模型
- Provider 429/超时重试与退避
- JSONL 事件日志与 token/cost 统计
- `config.json` + 环境变量覆盖配置

**验收标准**
- 不合法工具参数能被拒绝并返回可读错误。
- Provider 短暂异常可重试且记录清晰可复现。
- 事件日志包含请求/响应边界与工具执行记录。

### 里程碑 3：TUI（复用 CLI 核心的薄 UI）
**交付内容**
- TUI 直接复用 CLI 核心模块
- 流式输出与工具调用状态展示
- 模型、token、cost 状态面板
- 事件追踪与工具历史调试面板

**验收标准**
- TUI 与 CLI 共享同一执行链路（无逻辑重复）。
- 流式输出与工具调用可在终端正确渲染。

### 当前阶段非目标
- 多租户用户管理
- 多渠道接入（微信/Slack 等）
- 分布式执行或任务队列
