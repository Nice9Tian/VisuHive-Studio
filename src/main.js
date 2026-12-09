// 工作区入口：解析运行时配置，挂载 Workspace App Shell（左侧切换栏 + OpenCode/PromptCut/Canvas 舞台），
// 渲染 OpenCode 视图并挂载常驻共享协作层；仅在 mock 模式下启动演示时间线。
import { resolveRuntimeConfig } from './config.js'
import { mountShell } from './shell/shell.js'
import { mountReplica, setColorScheme } from './replica/replica.js'
import { createOpenCodeAdapter } from './overlay/core/adapter.js'
import { createOverlay, installFeatures, FEATURES } from './overlay/index.js'
import { startDemo } from './demo/demo.js'

const LIVE_THEME_KEY = 'yj-studio-theme'
const params = new URLSearchParams(location.search)
const config = resolveRuntimeConfig()

function toggleLiveTheme() {
  const isDark = document.documentElement.dataset.colorScheme === 'dark'
  const next = isDark ? 'light' : 'dark'
  try {
    localStorage.setItem(LIVE_THEME_KEY, next)
  } catch {}
  setColorScheme(next)
}

const shell = mountShell(document.getElementById('yj-shell-root'), {
  config,
  initialTool: params.get('tool') || 'opencode',
  initialNav: params.get('nav'),
  onToggleTheme: () => {
    if (window.__demo?.toggleTheme) window.__demo.toggleTheme()
    else toggleLiveTheme()
  },
})

mountReplica(shell.ocRoot)

const ctx = createOverlay({
  adapter: createOpenCodeAdapter({ shell, config }),
  runtime: config,
})
shell.bindOverlay(ctx)

const off = (params.get('off') || '').split(',')
installFeatures(
  ctx,
  FEATURES.map((f) => f[0]).filter((k) => !off.includes(k)),
)

window.__visuhiveStudio = { runtime: config, shell, ctx }

if (config.mock) {
  startDemo(ctx, params, { shell })
} else {
  let storedTheme = null
  try {
    storedTheme = localStorage.getItem(LIVE_THEME_KEY)
  } catch {}
  setColorScheme(params.get('theme') || storedTheme || 'system')
  console.info('[VisuHive-Studio] live mode', config)
}
