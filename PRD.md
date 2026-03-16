# MiniClaw 产品需求文档 (PRD)

> 参考项目：[NanoClaw](https://github.com/qwibitai/nanoclaw) v1.2.12 · [OpenClaw](https://github.com/openclaw/openclaw)

---

## 一、项目定位

MiniClaw 是一个**轻量级个人 AI 助手系统**。它摒弃了传统 Web 框架（如 Express/Hono）的请求-响应模型，采用**核心引擎 + 多端接口（C/S 架构）**的设计，既能作为 Linux Systemd 守护进程 24*7 稳定运行，又能提供 CLI、TUI 以及未来的 Web UI 交互。

### 核心差异化

| 维度 | OpenClaw | NanoClaw | MiniClaw（目标） |
|------|----------|----------|-----------------|
| 代码规模 | ~50 万行 | ~35K tokens | 精简可控 |
| 进程模型 | Gateway + 多进程 | 单进程 | **核心引擎 + 多端接口 (Daemon/CLI/TUI)** |
| 隔离方式 | 应用级权限检查 | OS 级容器隔离 | **进程级隔离 (Subprocess) / 容器隔离 (可选)** |
| 渠道生态 | 20+ 平台 | 5 平台（Skill 扩展） | 按需适配（中国生态优先） |
| LLM 支持 | 多提供商 | 仅 Claude | 多模型（Claude/DeepSeek/Qwen 等） |
| 运行时 | Node.js | Node.js | **Bun (原生 API 优先)** |

---

## 二、设计哲学

1. **小巧可审计** — 核心逻辑纯粹，无副作用，整个代码库可以完整理解。
2. **Bun 原生优先** — 拒绝臃肿的 Web 框架（如 Hono/Express），使用 `Bun.serve()` 实现 HTTP/WebSocket 服务。
3. **异步解耦** — 接收消息与执行任务分离，通过数据库游标和事件队列保证消息不丢失。
4. **多端复用** — CLI、TUI、Web UI 共享同一个核心引擎，拒绝逻辑重复。
5. **透明可观测的进程隔离** — 复杂的子任务（Subagent）通过 `spawn` 子进程执行。子进程的输出完全透明可观测，且支持独立的 Session 追踪。

---

## 三、整体架构设计

系统采用 **Core Engine + Multi-Interfaces** 架构，彻底解决 `while(true)` 阻塞主线程的问题。

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                          MiniClaw 架构图                                │
│                                                                         │
│  [ 客户端 / 交互端 ]                                                    │
│  ┌──────────────┐   ┌──────────────┐   ┌──────────────┐                 │
│  │  CLI (终端)  │   │  TUI (界面)  │   │ Web UI (未来)│                 │
│  └──────┬───────┘   └──────┬───────┘   └──────┬───────┘                 │
│         │ (直接调用)       │ (WebSocket)      │ (HTTP/WS)               │
│         ▼                  ▼                  ▼                         │
│  ┌────────────────────────────────────────────────────┐                 │
│  │                 Server 层 (Daemon)                 │                 │
│  │  ┌────────────────┐  ┌──────────────────────────┐  │                 │
│  │  │ Bun.serve()    │  │ 异步轮询器 (Scheduler)   │  │                 │
│  │  │ (HTTP/WS 路由) │  │ (setTimeout 驱动)        │  │                 │
│  │  └───────┬────────┘  └────────────┬─────────────┘  │                 │
│  └──────────┼────────────────────────┼────────────────┘                 │
│             │                        │                                  │
│             ▼                        ▼                                  │
│  ┌────────────────────────────────────────────────────┐                 │
│  │                 Core 层 (核心引擎)                 │                 │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────┐  │                 │
│  │  │ 状态管理器   │  │ 执行循环     │  │ 工具集合 │  │                 │
│  │  │ (Context)    │  │ (LLM 交互)   │  │ (Tools)  │  │                 │
│  │  └──────────────┘  └──────────────┘  └──────┬───┘  │                 │
│  │  * 基于 EventEmitter 广播状态 (onToken, onTool)    │                 │
│  └─────────────────────────────────────────────┼──────┘                 │
│                                                │                        │
│                                                ▼                        │
│  ┌────────────────────────────────────────────────────┐                 │
│  │                 隔离执行层 (Isolation)             │                 │
│  │  ┌──────────────────────────────────────────────┐  │                 │
│  │  │ Subagent / 高危工具执行 (spawn child_process)│  │                 │
│  │  │ * 独立的内存空间、独立的上下文窗口           │  │                 │
│  │  │ * 通过 JSON Stream (stdout) 与主进程通信     │  │                 │
│  │  │ * 支持 --session 追踪子任务历史              │  │                 │
│  │  └──────────────────────────────────────────────┘  │                 │
│  └────────────────────────────────────────────────────┘                 │
└─────────────────────────────────────────────────────────────────────────┘
```

### 3.1 目录结构规划

```text
src/
├── core/               # 核心引擎（纯逻辑，无副作用）
│   ├── engine.ts       # 封装 pi-agent-core 的 Agent 实例
│   ├── session.ts      # 基于 JSONL 的会话管理 (借鉴 pi-coding-agent)
│   └── tools/          # 工具实现 (复用 pi-coding-agent 工具集)
├── server/             # 后台服务模式 (Daemon)
│   ├── daemon.ts       # 启动 Bun.serve() 提供 HTTP/WebSocket
│   ├── scheduler.ts    # 异步轮询逻辑 (替代 while 循环)
│   └── channels/       # 微信/Telegram 等外部渠道接入
├── cli/                # 命令行入口
│   ├── index.ts        # 解析命令行参数
│   ├── chat.ts         # 交互式对话 (直接调用 core)
│   └── run.ts          # 单次执行
└── tui/                # 终端 UI
    └── index.ts        # 基于 ink/blessed 的 UI，通过 WS 连接 server
```

---

## 四、核心模块设计原理

### 4.1 核心引擎 (Core Engine)
引擎是系统的“大脑”，它**不关心**自己是怎么被启动的，也不关心输入输出是来自终端还是网络。
- **底层依赖**：直接复用 `@mariozechner/pi-agent-core` 作为核心引擎，处理 LLM 交互、工具调用循环、事件流（Event Streaming）和中断（Steering）。
- **工具集**：复用 `@mariozechner/pi-coding-agent` 提供的强大工具集（如 `bashTool`, `readTool`, `editTool`），这些工具已经处理了截断（Truncation）、大文件读取、模糊匹配替换等复杂逻辑。
- **输出**：通过事件发射器（Event Emitter）向外广播事件（如 `message_update`, `tool_execution_start`）。

### 4.2 透明可观测的进程隔离 (Subagent Orchestration)
为了保证主进程的稳定性和上下文的纯净，复杂的子任务（如深度搜索、代码审查）采用**进程级隔离**，并且必须是**透明可观测**的：
1. **Spawn 子进程**：当主 Agent 调用 `subagent` 工具时，系统通过 `Bun.spawn` 启动一个新的 CLI 进程。
   - **为什么不用 Bun 的 `$` (Bun Shell)？**
     - **进程树清理**：Agent 可能会执行启动后台服务的命令（如 `npm run dev`）。使用 `spawn` 配合 `detached: true` 可以在超时或中断时，通过 `process.kill(-pid, "SIGKILL")` 连根拔起整个进程组，防止留下僵尸进程。
     - **流式输出与截断**：`spawn` 允许我们通过监听 `stdout.on("data")` 实现实时的滚动缓冲区（Rolling Buffer）。当输出超过限制（如 30KB）时，可以立刻截断并将多余输出重定向到临时文件，防止撑爆 LLM 的上下文窗口。
     - **环境一致性**：`spawn` 可以精确控制环境变量，并调用系统中真正的 `bash`，保证执行环境与人类开发者完全一致。
2. **JSON 流通信与观测**：子进程启动时带有 `--mode json -p` 参数，将其思考过程和结果以 JSON 格式打印到终端（`stdout`）。主进程通过 `.text()` 或流式读取获取输出，作为 `ToolResult` 返回给主 Agent。
3. **Session 追踪与关联**：
   - **推荐方案：基于纯文件系统的层级关系 (Hierarchical Sessions)**。
   - 采用类似 `pi-coding-agent` 的 JSONL 追加写入（Append-only）模式。
   - 在 Session Header 中增加一个 `parentSession` 字段。
   - 当主 Agent 启动子 Agent 时，生成一个全新的 UUID 作为子 Session ID，并在其 JSONL 文件的 Header 中记录 `parentSession` 为主 Agent 的 Session 文件路径。
   - 这样，开发者可以通过解析 JSONL 文件，清晰地构建出整个任务的“会话树（Session Tree）”，既保证了 ID 的唯一性，又完美保留了任务的层级上下文，且无需依赖 SQLite 数据库。
4. **前置依赖**：此功能依赖于 CLI 模式（`miniclaw run`）的完善，因此在 M1 阶段优先构建 CLI。

### 4.3 后台守护进程 (Daemon Server)
为了实现 24*7 运行且不阻塞主线程，Daemon 采用**事件驱动 + 异步递归**的设计。
1. **网络接口**：使用 `Bun.serve()` 暴露本地 HTTP 和 WebSocket 端口。
2. **异步轮询器 (Scheduler)**：放弃阻塞的 `while(true)`，使用 `setTimeout` 实现异步递归轮询数据库或消息队列。

### 4.4 客户端接入 (CLI & TUI)
- **CLI 模式**：直接在当前进程实例化 Core Engine，读取 `stdin`，输出到 `stdout`。用完即走，无后台服务。同时作为 Subagent 的底层执行器。
- **TUI 模式**：作为**纯客户端**运行。它不包含 Agent 逻辑，而是通过 WebSocket 连接到正在运行的 Daemon Server，接收事件流并渲染漂亮的终端界面。

---

## 五、里程碑规划 (Roadmap)

### M1：CLI MVP（核心引擎与命令行）
- [x] 引入 `@mariozechner/pi-agent-core` 和 `@mariozechner/pi-coding-agent` 依赖。
- [x] 封装 `src/core/engine.ts`，集成核心 Agent 和工具集。
- [x] 实现基于纯文件系统 JSONL 的上下文持久化（`src/core/session.ts`）。
- [x] CLI 命令：`miniclaw chat` 和 `miniclaw run` (支持 `--mode json -p` 供子进程调用)。

### M2：进程级隔离与 Subagent
- [x] 实现 `subagent` 工具，通过 `Bun.spawn` 调用 `miniclaw run`。
- [x] 实现主进程与子进程之间的 JSON Stream 通信解析。
- [x] 支持单任务 (Single) 和并行任务 (Parallel) 的子 Agent 编排。
- [x] 实现基于纯文件系统的层级 Session 追踪（`parentSession`）。

### M3：Daemon 化与异步调度
- [x] 编写 `server/daemon.ts`，使用 `Bun.serve()` 启动本地服务。
- [x] 实现异步轮询器（Scheduler），替代阻塞循环。
- [x] 引入 SQLite 记录消息游标，实现崩溃恢复。
- [x] 提供 WebSocket 接口，广播 Core Engine 的事件流。

### M4：TUI 与多端接入
- [x] 编写 TUI 客户端，通过 WebSocket 连接 Daemon。
- [x] TUI 界面展示流式输出、工具调用状态、Token 消耗。
- [x] 渠道适配器（Telegram/飞书）接入 Daemon。

### M5：工程化与安全
- [x] 工具参数校验与错误回传。
- [x] Provider 429/超时重试机制。
- [x] Systemd 服务配置脚本。
