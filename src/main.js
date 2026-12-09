// 工作区演示页入口：先挂 Workspace App Shell（左侧切换栏 + OpenCode/PromptCut/Canvas 舞台），
// 再渲染 OpenCode 底图、挂载常驻共享协作层，最后启动演示时间线。
import { mountShell } from './shell/shell.js'
import { mountReplica } from './replica/replica.js'
import { createOpenCodeAdapter } from './overlay/core/adapter.js'
import { createOverlay, installFeatures, FEATURES } from './overlay/index.js'
import { startDemo } from './demo/demo.js'

const params = new URLSearchParams(location.search)

const shell = mountShell(document.getElementById('yj-shell-root'), {
  initialTool: params.get('tool') || 'opencode',
  initialNav: params.get('nav'),
  onToggleTheme: () => window.__demo?.toggleTheme?.(),
})

mountReplica(shell.ocRoot)

const ctx = createOverlay({ adapter: createOpenCodeAdapter({ shell }) })
shell.bindOverlay(ctx)
const off = (params.get('off') || '').split(',')
installFeatures(
  ctx,
  FEATURES.map((f) => f[0]).filter((k) => !off.includes(k)),
)

startDemo(ctx, params, { shell })
