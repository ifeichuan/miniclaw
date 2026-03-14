# MiniClaw 产品需求文档 (PRD)

> 参考项目：[NanoClaw](https://github.com/qwibitai/nanoclaw) v1.2.12 · [OpenClaw](https://github.com/openclaw/openclaw)

---

## 一、项目定位

MiniClaw 是一个**轻量级个人 AI 助手系统**，参考 NanoClaw 的架构设计，通过消息渠道（微信/飞书/Telegram 等）与用户交互，在隔离容器中安全执行 AI Agent 任务。

### 核心差异化

| 维度 | OpenClaw | NanoClaw | MiniClaw（目标） |
|------|----------|----------|-----------------|
| 代码规模 | ~50 万行 | ~35K tokens | 精简可控 |
| 进程模型 | Gateway + 多进程 | 单进程 | 单进程 |
| 隔离方式 | 应用级权限检查 | OS 级容器隔离 | OS 级容器隔离 |
| 渠道生态 | 20+ 平台 | 5 平台（Skill 扩展） | 按需适配（中国生态优先） |
| LLM 支持 | 多提供商 | 仅 Claude | 多模型（Claude/DeepSeek/Qwen 等） |
| 定制方式 | 配置文件 | 代码修改 + Skills | 代码修改 + 插件 |

---

## 二、设计哲学

1. **小巧可审计** — 单进程、少量源文件，整个代码库可以完整理解
2. **容器隔离** — Agent 运行在 Linux 容器中，OS 级文件系统隔离，非应用级权限检查
3. **为单一用户打造** — 不是框架，是可工作的个人软件；通过代码修改而非配置定制
4. **AI 原生** — 安装、调试、监控均由 AI 辅助完成
5. **本土化优先** — 优先适配中国消息生态（微信/飞书/钉钉）

---

## 三、整体架构

```
┌─────────────────────────────────────────────────────────┐
│                    MiniClaw 主进程                        │
│                                                         │
│  ┌──────────┐  ┌──────────┐  ┌───────────┐             │
│  │ 渠道适配器 │  │ 渠道适配器 │  │ 渠道适配器  │  ...        │
│  │ (微信)    │  │ (飞书)    │  │ (Telegram) │             │
│  └────┬─────┘  └────┬─────┘  └─────┬─────┘             │
│       └──────────────┼──────────────┘                   │
│                      ▼                                  │
│              ┌──────────────┐                           │
│              │  消息路由器    │ ← 触发词检测 / 消息格式化    │
│              └──────┬───────┘                           │
│                     ▼                                   │
│              ┌──────────────┐                           │
│              │ JSONL本地存储 │ ← 消息持久化 / 状态管理     │
│              └──────┬───────┘                           │
│                     ▼                                   │
│              ┌──────────────┐                           │
│              │  群组队列      │ ← 并发控制 / 优先级调度     │
│              └──────┬───────┘                           │
│                     ▼                                   │
│  ┌──────────────────────────────────┐                   │
│  │         容器运行器                 │                   │
│  │  ┌────────────┐ ┌─────────────┐  │                   │
│  │  │ 卷挂载构建   │ │ IPC 通信管道  │  │                   │
│  │  └────────────┘ └─────────────┘  │                   │
│  └──────────┬───────────────────────┘                   │
│             │                                           │
│  ┌──────────┼──────────────┐  ┌───────────────┐        │
│  │ 凭证代理  │              │  │ 任务调度器      │        │
│  │ (HTTP)   │              │  │ (Cron/Interval) │        │
│  └──────────┘              │  └───────────────┘        │
│                            │                            │
└────────────────────────────┼────────────────────────────┘
                             ▼
              ┌──────────────────────────┐
              │    Linux 容器 (Docker)     │
              │                          │
              │  ┌────────────────────┐  │
              │  │  AI Agent Runtime   │  │
              │  │  (Claude Agent SDK  │  │
              │  │   / 多模型适配)      │  │
              │  └────────────────────┘  │
              │                          │
              │  挂载:                    │
              │  /workspace/group (读写)  │
              │  /workspace/global (只读) │
              │  /workspace/project(只读) │
              └──────────────────────────┘
```

---

## 四、核心模块设计

### 4.1 主编排器 (`src/index.ts`)

系统中央协调器，负责：
- 启动初始化（数据库、凭证代理、渠道连接、调度器、IPC 监听）
- 消息轮询循环（默认 2 秒间隔）
- 触发词检测与消息分组
- Agent 容器调用与输出处理
- 优雅关闭（SIGTERM/SIGINT）

**核心流程：**
```
启动 → 初始化所有子系统 → 恢复待处理消息 → 进入轮询循环
                                                ↓
轮询新消息 → 按群组分组 → 检测触发词 → 入队 → 等待下次轮询
```

### 4.2 渠道系统 (`src/channels/`)

**自注册工厂模式** — 渠道在启动时动态注册，缺失凭证自动跳过。

```typescript
interface Channel {
  name: string;
  connect(): Promise<void>;
  sendMessage(jid: string, text: string): Promise<void>;
  isConnected(): boolean;
  ownsJid(jid: string): boolean;
  disconnect(): Promise<void>;
  setTyping?(jid: string, isTyping: boolean): Promise<void>;
  syncGroups?(force: boolean): Promise<void>;
}
```

**计划适配渠道（按优先级）：**

| 优先级 | 渠道 | 接入方案 |
|--------|------|---------|
| P0 | Telegram | grammY Bot API |
| P0 | 飞书 | 飞书开放平台 Bot SDK |
| P1 | 微信 | wechaty / itchat（受限） |
| P1 | 钉钉 | 钉钉开放平台 |
| P2 | Discord | discord.js |
| P2 | Slack | Bolt SDK |

### 4.3 数据库层 (`src/db.ts`)

SQLite 单文件数据库，核心表：

| 表 | 职责 |
|----|------|
| `chats` | 聊天元数据 |
| `messages` | 消息存储（轮询游标） |
| `registered_groups` | 群组配置 |
| `sessions` | 群组会话 ID 映射 |
| `scheduled_tasks` | 计划任务定义 |
| `task_run_logs` | 任务执行日志 |
| `router_state` | 系统状态检查点 |

**表关系：**
```
chats (jid)
├── messages (chat_jid → chats.jid)
└── registered_groups (jid → chats.jid)
    ├── scheduled_tasks (group_folder)
    │   └── task_run_logs (task_id)
    └── sessions (group_folder)
```

### 4.4 群组队列 (`src/group-queue.ts`)

并发控制与优先级调度：

| 参数 | 默认值 | 说明 |
|------|--------|------|
| `MAX_CONCURRENT_CONTAINERS` | 5 | 全局并发容器上限 |
| `MAX_RETRIES` | 5 | 最大重试次数 |
| `BASE_RETRY_MS` | 5000 | 基础退避时间 |

- 每个群组独立队列
- 消息与任务分优先级
- 支持向活跃容器追加消息（stdin 管道）
- 指数退避重试

### 4.5 容器运行器 (`src/container-runner.ts`)

容器生命周期管理：

```
buildVolumeMounts() → 构建安全挂载点
runContainerAgent() → 启动容器
  ├─ Docker 命令构建
  ├─ stdin 写入输入
  ├─ stdout 流式解析（标记协议）
  ├─ 会话 ID 追踪
  └─ 超时管理（默认 30 分钟）
```

**挂载安全策略：**
- Main 群组：项目根目录（只读）+ 群组文件夹（读写）
- 其他群组：仅自身文件夹（读写）
- 额外挂载：通过 `mount-allowlist.json` 白名单验证
- 默认阻止：`.ssh`, `.env`, `credentials`, 私钥等

**容器输出标记协议：**
```
---NANOCLAW_OUTPUT_START---
{result: "...", status: "success"}
---NANOCLAW_OUTPUT_END---
```

### 4.6 IPC 通信 (`src/ipc.ts`)

容器 → 主进程的文件系统通信：

```
/data/ipc/
├── messages/{groupFolder}/*.json   → 出站消息
└── tasks/{groupFolder}/*.json      → 任务操作 (create/update/delete)
```

主进程轮询 IPC 目录，读取 JSON、执行操作、删除文件（ACK）。IPC 操作有权限校验：Main 可跨群组，其他群组只能操作自身。

### 4.7 任务调度器 (`src/task-scheduler.ts`)

| 调度类型 | 示例 |
|---------|------|
| Cron | `"0 9 * * 1-5"` — 工作日 9 点 |
| Interval | `3600000` — 每小时 |
| Once | `"2026-03-13T10:00Z"` — 一次性 |

- 每分钟检查到期任务
- 任务在群组上下文的容器中执行
- 记录执行结果与耗时
- 支持暂停/恢复/取消

### 4.8 凭证代理 (`src/credential-proxy.ts`)

零凭证暴露设计：

```
容器请求 → HTTP 代理 (localhost:3001) → 注入真实凭证 → LLM API
```

容器内仅持有占位符 Token，真实 API Key / OAuth Token 由宿主机代理注入。支持 API Key 和 OAuth 两种认证模式。

### 4.9 消息路由 (`src/router.ts`)

- 消息格式化为 XML（含时区信息）
- 剥离 `<internal>` 标签（Agent 内部思考不外发）
- 根据 JID 路由到对应渠道

### 4.10 配置 (`src/config.ts`)

极简配置，核心常量：

```typescript
ASSISTANT_NAME       // 触发词，默认 "Andy"
POLL_INTERVAL        // 消息轮询间隔，默认 2000ms
SCHEDULER_POLL_INTERVAL  // 任务检查间隔，默认 60000ms
TRIGGER_PATTERN      // 正则触发模式
CONTAINER_TIMEOUT    // 容器超时，默认 1800000ms (30min)
MAX_CONCURRENT_CONTAINERS  // 最大并发，默认 5
CREDENTIAL_PROXY_PORT      // 凭证代理端口，默认 3001
```

### 4.11 记忆系统

文件即真相，无独立向量数据库：

| 层级 | 路径 | 权限 |
|------|------|------|
| 群组记忆 | `groups/{name}/CLAUDE.md` | 该群组 Agent 读写 |
| 全局记忆 | `groups/global/CLAUDE.md` | 所有群组只读，Main 读写 |

Agent 运行时自动加载两级记忆文件，会话过长时自动压缩。

---

## 五、数据流

### 5.1 消息处理流

```
1. 轮询 (2s)
   │  SQL: SELECT * FROM messages WHERE timestamp > lastTimestamp
   ▼
2. 触发词检测
   │  @触发词 存在 && 发送者在允许列表
   ▼
3. 消息格式化
   │  XML: <message sender="Alice" time="10:30"><content>...</message>
   ▼
4. 群组队列入队
   │  并发检查 → 排队等待 or 立即执行
   ▼
5. 容器启动
   │  挂载群组文件夹 + 会话 ID + stdin 输入
   ▼
6. 流式输出
   │  解析 OUTPUT_START / OUTPUT_END 标记
   ▼
7. 响应路由
   │  channel.sendMessage(jid, result)
   ▼
8. 游标更新
   lastAgentTimestamp[chatJid] = lastMsg.timestamp
```

### 5.2 IPC 通信流

```
容器内 Agent → 写入 JSON 文件到 /data/ipc/
                        ↓
宿主机 IPC Watcher → 轮询目录 → 读取 JSON → 权限校验
                        ↓
                    执行操作（发送消息 / 管理任务 / 注册群组）
                        ↓
                    删除文件（ACK）
```

### 5.3 任务调度流

```
调度器 (1min) → 查询到期任务 → 权限校验 → 容器执行 → 记录结果 → 计算下次运行
```

---

## 六、安全模型

### 信任边界

| 实体 | 信任级别 | 说明 |
|------|---------|------|
| Main 群组 | 完全信任 | 私有自聊，管理控制台 |
| 其他群组 | 不信任 | 可能有恶意用户/提示注入 |
| 容器 Agent | 沙箱隔离 | OS 级隔离 |
| 外部消息 | 用户输入 | 需触发词 + 白名单 |

### 三层隔离

1. **容器隔离** — Docker/Linux VM，非 root 用户（node:1000），显式挂载
2. **文件系统隔离** — 群组文件夹读写，全局/项目只读，阻止列表拦截敏感路径
3. **凭证隔离** — 代理注入，真实凭证不进入容器

### 默认阻止路径

```
.ssh, .gnupg, .aws, .azure, .gcloud, .kube, .docker,
credentials, .env, .netrc, .npmrc, id_rsa, id_ed25519,
private_key, .secret
```

---

## 七、技术栈

| 层级 | 技术选型 |
|------|---------|
| 运行时 | Node.js 20+ / TypeScript 5.7+ / ESM |
| 数据库 | better-sqlite3 |
| 日志 | pino |
| 校验 | zod |
| 调度 | cron-parser |
| 容器 | Docker（Linux）/ Apple Container（macOS 可选） |
| Agent | Claude Agent SDK + MCP |
| 测试 | vitest |
| 格式化 | prettier |

---

## 八、与 NanoClaw 的差异规划

| 方面 | NanoClaw 现状 | MiniClaw 调整方向 |
|------|-------------|-----------------|
| 渠道 | WhatsApp 优先 | 飞书/Telegram 优先，微信可选 |
| LLM | 仅 Claude Agent SDK | 凭证代理层支持多模型路由（Claude/DeepSeek/Qwen） |
| 记忆 | 纯文件 CLAUDE.md | 保持文件优先，后续可选加混合搜索 |
| 部署 | macOS launchd | Linux systemd 优先，支持 Docker Compose 一键部署 |
| 语言 | 英文 | 中文交互优先 |
| Skills | Claude Code Skills（git 分支） | 保留机制，按需本土化 |

---

## 九、里程碑

### M0 — 骨架搭建
- [ ] 项目初始化（TypeScript + ESM + 依赖）
- [ ] 核心类型定义（Channel / Message / Group / Task）
- [ ] SQLite 数据库层
- [ ] 配置模块
- [ ] 日志模块

### M1 — 消息通路
- [ ] 渠道注册机制
- [ ] 首个渠道适配器（Telegram）
- [ ] 消息路由器（触发词 + 格式化）
- [ ] 消息轮询循环

### M2 — Agent 执行
- [ ] 容器运行器（Docker）
- [ ] 容器镜像构建（Dockerfile + Agent Runtime）
- [ ] 凭证代理
- [ ] 群组队列与并发控制
- [ ] IPC 通信机制
- [ ] 会话持久化

### M3 — 调度与记忆
- [ ] 任务调度器（Cron/Interval/Once）
- [ ] 群组记忆（CLAUDE.md 两级结构）
- [ ] 挂载安全模块

### M4 — 渠道扩展
- [ ] 飞书渠道适配
- [ ] 微信渠道适配（如可行）
- [ ] 多模型路由支持

### M5 — 生产化
- [ ] systemd 服务配置
- [ ] Docker Compose 部署方案
- [ ] 错误恢复与优雅关闭
- [ ] 监控与告警
