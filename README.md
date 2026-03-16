# MiniClaw

轻量级 AI 编码助手系统，基于 Bun 和 pi-agent-core 构建。

## 快速开始

```bash
bun install
```

在 `.env` 中配置至少一个 API Key：

```bash
ANTHROPIC_API_KEY=sk-ant-...
OPENROUTER_API_KEY=sk-or-...
# 可选：指定默认模型
MINICLAW_MODEL=openrouter/deepseek/deepseek-chat
```

### 使用

```bash
# 交互式对话
bun run chat

# 单次执行
bun run src/cli/index.ts run -p "What is 2+2?"

# 启动 Daemon 服务
bun run daemon

# TUI 客户端 (连接 Daemon)
bun run tui

# 查看会话历史
bun run src/cli/index.ts sessions
```

### 测试

```bash
bun test src/core/ src/server/
bun run typecheck
```

## 架构

```
src/
├── core/               # 核心引擎 (engine.ts, session.ts, tools/)
├── cli/                # 命令行 (chat, run, sessions)
├── server/             # Daemon (HTTP/WS, scheduler, SQLite, channels)
└── tui/                # 终端 UI (WebSocket 客户端)
```

工具集：`bash` / `read` / `write` / `edit` / `glob` / `grep` / `subagent` / `parallel_subagent`

详细设计见 [PRD.md](./PRD.md)。
