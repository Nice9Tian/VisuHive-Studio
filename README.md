# VisuHive-Studio

**VisuHive-Studio** 是一个统一的多工具协作工作区（Workspace App Shell），在同一浏览器标签页内整合：

- **OpenCode 2.4.4**：同源 `<iframe>` 实时接入（会话列表同步、新建会话、DOM 坐标桥接、拖拽/按钮 `@file` 引用、明暗主题同步与 503 离线降级）。
- **PromptCut 视觉剪辑器**：同源 `<iframe>` 嵌入与严格同源 `postMessage` 桥接（草稿列表、撤销/重做、面板工具联动、片段引用、超时未连接降级）。
- **Canvas 画布槽位**：为多画布视觉引擎（VibeFrontend）预留的工作区视图。
- **常驻共享协作层（`<yj-overlay>` Shadow DOM）**：
  - **文件面板**：实时对接 `desktop-files` API（目录浏览、8 MiB 分片上传、下载/打包、预览、回收站），在 `?mock=1` 下回退到内存虚拟文件系统。
  - **实时协作**：在场状态（在线名单、会话气泡）、视图位置小眼睛、跨端锚点光标共享与团队聊天板，内置零依赖 Node 24 协作服务端（`server/collab-server.mjs`，支持 WebSocket 与 SSE + POST 自动降级）。

生产环境部署与门户反向代理集成请参见 **[docs/PORTAL-INTEGRATION.md](./docs/PORTAL-INTEGRATION.md)**；在云端 AI 会话（以 Google Gemini 为例）中接入 Studio 在线 MCP 插件的图文教程请参见 **[docs/GEMINI-MCP-GUIDE.md](./docs/GEMINI-MCP-GUIDE.md)**（服务端插件说明见 **[mcp/README.md](./mcp/README.md)**）。

---

## 运行模式：生产 Live 模式 vs `?mock=1` 演示模式

运行时配置由 `src/config.js`（`resolveRuntimeConfig()`）统一解析，按优先级从低到高合并：
1. `location.pathname` 自动推导 `portalBase`（及可选 `<meta name="visuhive-portal-base">`），派生 `opencodeBase`、`filesBase`、`promptcutBase`、`collabBase`；
2. 可选门户注入全局对象 `window.__VISUHIVE_STUDIO_CONFIG__`；
3. URL 查询参数覆写（`?mock=1|0`、`?opencode=`、`?files=`、`?promptcut=`、`?collab=`，严格校验为同源安全路径）。

- **生产 Live 模式（默认，`mock: false`）**：
  - 连接真实同源 OpenCode、Files、PromptCut 与 Collab 后端；
  - 任一后端离线或返回 503 时优雅降级，不阻塞其余工作区界面；
  - 调试句柄挂载于 `window.__visuhiveStudio`。
- **离线演示模式（`?mock=1`）**：
  - 传入 `?mock=1` 或任意演示参数（`?demo=1`、`?demo=collapsed`、`?t=19`、`?speed=2`、`?paused`）自动进入离线演示模式；
  - 挂载仿 OpenCode 静态底图（`src/replica/`）、内存文件树（`fakefs.js`）与 60 秒循环的多人协作脚本（`src/demo/`），不依赖任何后端；
  - 传入 `?mock=0` 可强制进入 Live 模式。

---

## 快速开发启动

需要 **Node.js 24+**。先安装开发依赖：

```bash
npm ci
```

### 1. 启动前端开发服务器（Vite）

`vite.config.js` 全部通过环境变量驱动，不硬编码主机名或端口：

```bash
# 最简本地预览（打开 http://127.0.0.1:<port>/?mock=1）
MOCK_PORT=20100 npx vite

# 联调真实后端（按需提供各代理目标）
MOCK_HOST=127.0.0.1 \
MOCK_PORT=20100 \
MOCK_ALLOWED_HOSTS=localhost \
PROMPTCUT_TARGET=http://127.0.0.1:20002 \
OPENCODE_TARGET=http://127.0.0.1:<opencode-port> \
FILES_TARGET=http://127.0.0.1:<files-port> \
COLLAB_TARGET=http://127.0.0.1:20048 \
npx vite
```

环境变量说明：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MOCK_PORT` | *(必填)* | Vite 开发服务器监听端口（`strictPort: true`） |
| `MOCK_HOST` | `127.0.0.1` | Vite 监听地址 |
| `MOCK_ALLOWED_HOSTS` | `localhost` | 逗号分隔的允许 `Host` 白名单 |
| `PROMPTCUT_TARGET` | `http://127.0.0.1:20002` | PromptCut 代理目标（`/promptcut`、`/api`、`/docservice`、`/@media`、`/catalog`、`/@cards-dom`） |
| `OPENCODE_TARGET` | *(可选)* | 设置后代理 `/opencode`（含 WebSocket） |
| `FILES_TARGET` | *(可选)* | 设置后代理 `/files` |
| `COLLAB_TARGET` | *(可选)* | 设置后代理 `/collab`（含 WebSocket） |

### 2. 启动本地实时协作服务端

```bash
# 默认监听 127.0.0.1:20048，可通过 COLLAB_* 环境变量配置
npm run collab
```

### 3. 测试与生产构建

```bash
# 运行全部单元测试（Node 内置 node:test，零额外测试依赖）
npm test

# 构建生产静态包到 dist/（Vite base: './'，可挂载到任意子路径）
npx vite build
```

---

## 常用页面参数

| 参数 | 说明 |
| --- | --- |
| `?mock=1` / `?mock=0` | 强制开启演示模式 / 强制开启实时模式 |
| `?tool=opencode\|promptcut\|canvas` | 初始激活的工具视图 |
| `?nav=flat\|rail` | 左侧栏展开模式（平铺 / 紧凑图标栏） |
| `?theme=light\|dark\|system` | 主题偏好 |
| `?nick=<name>` / `?ask` | 跳过昵称弹窗直接使用指定昵称 / 强制重新弹出昵称框 |
| `?open=files,chat` | 启动时自动打开文件面板 / 聊天板 |
| `?off=eyes,cursors` | 启动时关闭指定协作模块 |
| `?t=19`、`?speed=2`、`?paused`、`?demo=collapsed` | 演示模式时间线与控制条参数 |
| `?opencode=`、`?files=`、`?promptcut=`、`?collab=` | 覆写同源服务端路径（须以 `/` 或 `./` 开头） |

---

## 目录结构

```text
index.html                  SPA 入口页面（挂载 #yj-shell-root）
vite.config.js              环境变量驱动的 Vite 开发代理与静态构建配置（base: './'）
server/
  collab-server.mjs         零依赖 Node 24 实时协作服务（WS /ws、SSE /events + /send、/state、/healthz）
src/
  config.js                 统一运行时配置解析与同源路径安全校验
  main.js                   工作区入口：区分 live / mock 模式并串联 shell、bridge、overlay 与 collab
  shell/                    Workspace App Shell（顶栏、平铺/图标侧栏、右栏、移动端视图、PromptCut 桥接）
  opencode/                 OpenCode 2.4.4 同源 iframe 桥接、REST/SSE 会话同步与 503 降级横幅
  overlay/                  Shadow DOM 共享协作层（<yj-overlay>）
    core/                   host、bus、store、transport、adapter、identity、palette、features、topbar、launcher
    files/                  文件面板（remote-fs.js 实时接口 + fakefs.js 演示数据）
    chat/                   团队聊天板（频道 + 私聊）
    presence/               在场状态、会话气泡、在线名单
    eyes/                   视图位置小眼睛（按消息 ID + 百分比跨端同步）
    cursors/                跨端锚点光标共享与摇晃提示
    ui/                     悬浮窗管理、图标、头像、提示
  replica/                  ?mock=1 离线演示用 OpenCode 静态底图与假数据
  demo/                     ?mock=1 离线演示时间线、假网络与演示控制条
tests/                      Node 原生 node:test 单元测试（config、remote-fs、opencode-adapter、collab-server）
mcp/                        在线 MCP 网关端侧插件（studio_collab_* 与 studio_files_* 工具）
docs/
  PORTAL-INTEGRATION.md     宿主机门户集成、反向代理、CSP 与 hardened systemd 部署指南
  GEMINI-MCP-GUIDE.md       会话连接 Studio MCP 图文教程（以 Google Gemini 为例）
  images/                   MCP 连接与会话调用教学截图
```
