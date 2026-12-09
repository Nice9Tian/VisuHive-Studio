# yj-studio 协作层 · 设计演示（mockup）

给用户审 UI 用的演示页：在一个仿 OpenCode 2.4.4 网页的底图上，挂一层我们自己的「协作层」（文件面板、聊天板、在场、视图位置小眼睛、光标共享）。
**不连任何后端**，数据全是假的；小王、小李、小陈三个假用户按 60 秒一圈的固定时间线循环动作，事件经一个「假网络」延迟 0.5～1 秒到达。

以后真实现时，协作层由一个 `<script>` 注入 visuhive.com/yj-studio/opencode/ 的页面：往 `<html>` 下挂一个 Shadow DOM 容器（`<yj-overlay>`），不碰 OpenCode 自己的 DOM。

## 启动

端口必须用本账号 port-gate 段里的（不要用 20002、20003，别的东西在用）：

```bash
cd ~/yj-studio-mockup
P=$(port-gate alloc)            # 本账号段里的一个空闲端口
MOCK_PORT=$P npx vite            # 只听 127.0.0.1
```

从 Windows 经 Tailscale 看：监听本机的 Tailscale 地址，再用主机名打开。

```bash
MOCK_HOST=$(tailscale ip -4) MOCK_PORT=$P npx vite
# Windows 上打开 http://neco9tian-fn60g-we:$P/
```

- `MOCK_HOST`：监听地址，缺省 `127.0.0.1`。
- `MOCK_PORT`：端口，必填（不填 vite 会报错退出），`strictPort`，端口被占就失败、不会换端口。
- `allowedHosts`：`neco9tian-fn60g-we`、`neco9tian-fn60g-we.local`、`localhost`。
- `npx vite build` 编到 `dist/`（`base: './'`，可以放在任何子路径下）。

### 页面参数（给截图和复查用，平时不用）

| 参数 | 作用 |
| --- | --- |
| `?nick=我` | 跳过昵称对话框，直接用这个昵称 |
| `?ask` | 已经报过昵称也再弹一次对话框 |
| `?theme=light\|dark\|system` | 主题（演示控制条里也能切） |
| `?t=19` | 时间线从第 19 秒开始（之前的聊天会补上） |
| `?speed=2`、`?paused` | 时间线速度、开始时暂停 |
| `?rate=8`、`?interp=600` | 光标每秒发送次数、插值时长 |
| `?open=files,chat` | 一进来就打开文件面板、聊天板 |
| `?off=eyes,cursors` | 一进来就关掉这些功能 |
| `?demo=collapsed` | 演示控制条收起 |

昵称、主题、窗口位置存在浏览器的 localStorage 里（读写失败也不影响演示）。

## 怎么看

- 第一次打开先弹「你叫什么？」：输入昵称，看到分到的颜色（演示里你是蓝色），点「进入」，时间线开始。
- 左下角是**演示控制（不属于设计）**：暂停/继续/重来、速度、五个功能开关、主题、光标发送频率（2/4/8 次每秒）和插值时长（150/300/600ms）、重报昵称。可收起。
- 时间线（60 秒一圈）：
  - 小王（琥珀）一直在「重构登录页」。0–6 秒在靠下的地方看；6–16 秒慢慢往上滚到「记住我」的 hook；18–20.6 秒晃光标指着第 14 行 `}, [remember])`；19 秒发「看这个 useEffect，依赖是不是漏了」；停一会（光标变淡）；30 秒光标移到输入框；34–44 秒往下滚回底部；42 秒再发一条；48 秒光标到会话列表上；之后不动（变淡）。
  - 小李（绿）0–16 秒在「修复上传进度条」，16 秒切到「重构登录页」（会话气泡滑过去，出现「小李 也在这个会话里」），看最上面，26 秒光标到标题栏，31 秒发「上传那个我来改」，34 秒回去。
  - 小陈（紫）大部分时间在文件面板里看 `demo/src`（22–30 秒进 `components`），30–40 秒回「写周报脚本」，46 秒发一条。
- 想看小王晃光标：大约 15 秒时点他的小眼睛跟过去。他的光标不在你视口里时，他的小眼睛会跟着脉冲。
- 想看小眼睛的 ↓：自己往上滚到顶，小王在你下方。

## 目录结构

```
index.html               入口页面（#oc-app 是底图的挂载点）
vite.config.js           MOCK_HOST / MOCK_PORT / allowedHosts
src/main.js              先画底图，再挂协作层，最后跑演示
src/replica/             仿 OpenCode 的底图（不是要审的东西）
  data.js                项目 demo 的 6 个会话、消息（每条有 data-msg-id）
  replica.js/.css        侧边栏、会话标题栏、消息流（文字、工具调用、代码块、diff）、输入框、明暗主题、手机宽度的抽屉
src/overlay/             要审的协作层（以后真实现就是这一部分）
  index.js               createOverlay + installFeatures（五个功能的注册表）
  core/host.js/.css      Shadow DOM 宿主、分层、设计变量（明暗两套）、主题跟随 <html data-color-scheme>、手机判断、共用的逐帧循环
  core/bus.js            事件总线：假用户和以后服务器推来的数据都走它（事件清单写在文件头）
  core/store.js          在线的人（peer:* 事件维护）
  core/palette.js        用户色表（Okabe-Ito 为底 12 色，明暗各一份；首字的取法）
  core/identity.js/.css  自报昵称的对话框、分颜色
  core/config.js         可调参数（光标发送频率、插值时长、闲置变淡的时间）
  core/features.js       功能开关：开 = mount，关 = unmount（清掉这个模块加的一切）
  core/dispose.js        每个模块收集自己加的节点、样式、监听、逐帧函数，卸载时一次清掉
  core/launcher.js/.css  右下角的启动器（文件、聊天，44px 大按钮，未读数红色）和新消息小预览；在线人数在会话标题栏上
  core/adapter.js        OpenCode 适配层：注入层只经这里认识 OpenCode 的页面
  ui/windows.js/.css     悬浮窗：拖动、缩放、最小化、吸附到右侧侧栏；手机上变底部抽屉
  ui/icons.js avatar.js tooltip.js   图标、头像、悬停提示
  files/                 文件面板（fakefs.js 是假文件树）
  chat/                  聊天板
  presence/              在场：会话列表气泡、标题栏头像、「也在这个会话里」、在线名单、文件面板里的人
  eyes/                  视图位置小眼睛
  cursors/               光标共享（sampler.js 是发送端：按频率抽样、判断「晃」）
src/demo/                演示用（不属于设计）
  script.js              三个假用户的时间线
  timeline.js            时间线引擎
  fakenet.js             假网络（0.5～1 秒延迟，同一人保序）
  controls.js/.css       演示控制条
tools/cdp.py scenarios.py  无头 Chrome + DevTools 协议的截图和检查：先起 vite，把端口写进 .devport，再跑 /opt/venvs/docs/bin/python tools/cdp.py <场景>
shots/                   截图
```

## 各模块对应以后真实现的哪部分

| 这里 | 以后 |
| --- | --- |
| `src/replica/` | 真的 OpenCode 2.4.4 网页（/yj-studio/opencode/），不归我们写 |
| `core/adapter.js` | 唯一要按 OpenCode 真实 DOM 和路由改写的地方：会话列表项、标题栏、消息滚动区、每条消息的 id、输入框；路由从 URL 读会话 id |
| `core/bus.js` + `demo/fakenet.js` | 连接层：WebSocket（或 SSE）收发同样的事件；`local:*` 是要发给服务器的，`peer:*`、`chat:message` 是服务器推来的 |
| `demo/script.js`、`demo/timeline.js` | 没有对应：真的是别的人在操作 |
| `core/identity.js` | 同样的对话框；颜色由服务器按在线的人分配（防两人同时进来撞色） |
| `core/features.js` | 开关从仪表盘下发；演示里放在演示控制条上 |
| `files/fakefs.js` | yj-studio 门户里 desktop-files 的接口（列目录、上传、下载、改名、删除、回收站） |
| `cursors/sampler.js` | 原样用：我的鼠标 → 锚点 → 按频率发出，「晃」在发送端判断 |
| 其余 `overlay/*` | 原样搬过去，由注入的 `<script>` 调 `createOverlay` + `installFeatures` |

## 几个设计上的约定

- **位置不按像素传**：视图位置是「视口中线所在的消息 id + 在这条消息里的百分比」；光标是锚点 `{region, msgId|sessionId, fx, fy}`（region：消息、会话列表项、标题栏、输入框、侧边栏）。收的一方按自己的布局还原，所以窗口大小、侧栏宽度不同也对得上；页面滚动时光标跟着内容走。
- **小眼睛**：对方位置在我视口上方 → 贴消息区顶边、带 ↑；下方 → 贴底边、带 ↓；在视口里 → 没有箭头，停在对应高度，左边拖一条淡线指向那一行。几个人都在上方时并排。点一下平滑滚过去。
- **光标**：只显示和我在同一个会话里的人；接收端插值；3 秒不动变淡；「晃」（发送端 900ms 内横向来回 ≥4 次）时名牌放大、光标一圈圈脉冲，对方的小眼睛也跟着脉冲。手机宽度不显示。
- **首字**：颜色会重复，所以头像、气泡、小眼睛（手机上）、光标名牌都带昵称首字；「小、老、阿、大」开头的昵称取第二个字（小王 → 王），不然大家都是「小」。
- **吸附到右侧**：给 `body` 加一条 `margin-right` 的样式把页面挤出一条侧栏，不改 OpenCode 的节点。**在真 OpenCode 上要验证**它的根布局吃不吃这一条（如果是 `position: fixed` 撑满的，就要换成别的挤法，或者干脆让侧栏盖在页面上）。
- **层的先后**：在场 < 小眼睛 < 光标 < 悬浮窗 < 启动器 < 小预览 < 对话框。启动器和输入框、发送按钮重叠时自动挪到输入框上方；手机上开着抽屉时挪到抽屉上方。
