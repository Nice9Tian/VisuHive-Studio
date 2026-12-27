// 工作区入口：解析运行时配置，挂载 Workspace App Shell（左侧切换栏 + OpenCode/PromptCut/Canvas 舞台），
// 按模式渲染 OpenCode 演示底图或真实 OpenCode 2.4.4 同源 iframe 桥接层，再挂载常驻共享协作层。
import './opencode/bridge.css'
import { getLocale, syncSubmoduleLocales, t } from './i18n/index.js'
import { resolveRuntimeConfig } from './config.js'
import { mountShell } from './shell/shell.js'
import { mountReplica, setColorScheme } from './replica/replica.js'
import { mountOpenCodeBridge } from './opencode/bridge.js'
import { createOpenCodeAdapter } from './overlay/core/adapter.js'
import { createOverlay, installFeatures, FEATURES } from './overlay/index.js'
import { startLiveCollab } from './overlay/core/transport.js'
import { startDemo } from './demo/demo.js'

const LIVE_THEME_KEY = 'yj-studio-theme'
const activeLocale = getLocale()
document.documentElement.lang = activeLocale
document.title = t('app.title')
syncSubmoduleLocales(activeLocale)
const params = new URLSearchParams(location.search)
const config = resolveRuntimeConfig()

let opencodeBridge = null

function toggleLiveTheme() {
  const isDark = document.documentElement.dataset.colorScheme === 'dark'
  const next = isDark ? 'light' : 'dark'
  try {
    localStorage.setItem(LIVE_THEME_KEY, next)
  } catch {}
  setColorScheme(next)
  opencodeBridge?.syncTheme(next)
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

if (config.mock) {
  mountReplica(shell.ocRoot)
} else {
  let storedTheme = null
  try {
    storedTheme = localStorage.getItem(LIVE_THEME_KEY)
  } catch {}
  const initialTheme = params.get('theme') || storedTheme || 'system'
  setColorScheme(initialTheme)
  opencodeBridge = mountOpenCodeBridge(shell.ocRoot, { config, shell, initialTheme })
  opencodeBridge.syncTheme(initialTheme)
}

const ctx = createOverlay({
  adapter: createOpenCodeAdapter({ shell, config, opencodeBridge }),
  runtime: config,
})
shell.bindOverlay(ctx)

const off = (params.get('off') || '').split(',')
installFeatures(
  ctx,
  FEATURES.map((f) => f[0]).filter((k) => !off.includes(k)),
)

const studioHandle = { runtime: config, shell, ctx, opencodeBridge, collab: null }
window.__visuhiveStudio = studioHandle

if (config.mock) {
  startDemo(ctx, params, { shell })
} else {
  console.info('[VisuHive-Studio] live mode', config)
  startLiveCollab(ctx, { config, params })
    .then((collab) => {
      studioHandle.collab = collab
    })
    .catch((err) => {
      console.warn('[VisuHive-Studio] live collab unavailable:', err)
    })
}
