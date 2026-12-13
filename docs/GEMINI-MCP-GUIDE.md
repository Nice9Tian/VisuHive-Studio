# 会话连接 Studio MCP 教程（以 Google Gemini 为例）

本教程说明如何将 **VisuHive-Studio MCP 插件**（`@visuhive/studio-mcp`，挂载于 `visuhive-mcp` 统一网关）接入云端 AI 会话客户端（以 **Google Gemini 网页版**为例），让 AI 在会话中读取 Studio 实时协作空间快照、浏览与按行读取工作区代码文件，或向协作频道发送消息。

> 服务端插件架构、环境变量与安全白名单说明请参见 **[mcp/README.md](../mcp/README.md)**。

---

## 一、准备 Studio MCP 接入地址

先在网关对应的账号管理页面创建一把 MCP 密钥（形如 `mcpk_...`），并确认你的账号 ID 已被列入服务端 `STUDIO_ALLOWED_ACCOUNTS` 白名单。根据需求选择以下任一 HTTPS 路由（将 `https://mcp.example.com` 替换为你的实际网关域名，`mcpk_your_token_here` 替换为你的密钥）：

| 接入地址格式 | 可见的 Studio 与公共工具 | 适用场景 |
| --- | --- | --- |
| `https://mcp.example.com/studio/mcpk_your_token_here` | `studio_collab_snapshot`、`studio_collab_post`、`studio_files_list`、`studio_files_read`、`visuhive_gateway_info`（及已授权的 `github_*` 工具） | **推荐**：仅暴露 Studio 工作区与代码仓库相关工具，上下文最精简 |
| `https://mcp.example.com/mcpk_your_token_here` | 上述全部工具 + 个人端 `assistant` 命名空间工具 | 同一会话需同时联动 Studio 工作区与个人端记事本时使用 |

> **安全提示**：URL 中的密钥即访问凭据，切勿粘贴到公开仓库、公开频道或截图中；若密钥泄露，请立即在账号后台撤销并重新签发。

---

## 二、在 Gemini 中添加自定义 MCP 连接器

### 第 1 步：打开「关联应用」并点击「+ 自定义」

登录 Gemini 网页版，从左侧栏进入 **更多 → 自定义 → 关联应用**，点击右上角的 **`+ 自定义`** 按钮：

![在 Gemini 关联应用页点击自定义](./images/gemini-1-connectors.png)

### 第 2 步：输入 MCP 服务器网址并完成关联

在弹出的 **「连接到 MCP 服务器」** 窗口中，填入你的 Studio MCP 地址（必须以 `https://` 开头，例如 `https://mcp.example.com/studio/mcpk_your_token_here` 或全量入口 `https://mcp.example.com/mcpk_your_token_here`），点击 **「下一步」**：

![填入 MCP 服务器网址](./images/gemini-2-enter-url.png)

勾选安全与隐私风险确认框并点击 **「关联」**。Gemini 会自动与网关完成握手并列出可用工具，确认应用名称（默认 `Visuhive Mcp`，可按需改为 `Visuhive Studio` 等）后点击保存。

### 第 3 步（推荐）：将「只读」工具设为「始终允许」

Studio 插件中的 `studio_collab_snapshot`、`studio_files_list`、`studio_files_read` 均显式声明为只读（`readOnlyHint: true, destructiveHint: false`），而频道发言工具 `studio_collab_post` 归类在写入组：

1. 在「自定义应用」列表中点开刚关联的 **`Visuhive Mcp`**；
2. 在 **「可执行的操作」** 下，将 **「只读」** 右侧权限切换为 **「始终允许」**（浏览目录、读取代码与查看在线快照时无需每次手动点击确认）；
3. 将 **「写入/删除」** 保留为 **「始终询问」**，以便在 AI 向协作频道发消息前由人工审核确认。

![将只读操作设为始终允许](./images/gemini-3-permissions.png)

---

## 三、在 Gemini 对话中调用 Studio 工具（必读）

在会话中实际调用自定义 MCP 连接器时，请注意以下三点：

1. **对话时必须先 `@连接器` 才会加载工具**：在输入框键入 `@`（如 `@Visuhive`），从弹出菜单中点选 **`Visuhive Mcp`** 生成连接器标签后再输入指令；未 `@` 点名时当前轮次不会挂载自定义 MCP。
2. **推荐使用 `Carbon` 模型**：将输入框右下角的模型切换为 **`Carbon`**（默认的轻量模型 `Hydrogen` 可能拒答自定义工具调用）。
3. **保持在「对话」模式**：使用底部的 **「对话」** 模式提问，不要切换到「任务」模式。

![选择 Carbon 模型并通过 @ 挂载连接器](./images/gemini-4-chat-mention.png)

### 常用 Studio 会话提示词示例

- **查看协作空间在线成员与频道动态（只读）**：
  ```text
  @Visuhive Mcp 请调用 studio_collab_snapshot 查看当前协作空间有哪些频道、在线成员以及 public/lobby 的最近消息。
  ```
- **浏览并按行读取工作区源码（只读）**：
  ```text
  @Visuhive Mcp 请先用 studio_files_list 查看根目录结构，再用 studio_files_read 读取 README.md 的前 60 行。
  ```
- **向协作大厅发送进展留言（写入，会触发一次确认）**：
  ```text
  @Visuhive Mcp 请调用 studio_collab_post 向 public/lobby 发送一条消息：“已完成阶段联调，请查收”。
  ```
