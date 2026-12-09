// 演示：假用户上线 → 弹昵称对话框 → 时间线开始循环。演示控制条在左下角。
import { createFakeNet } from './fakenet.js'
import { createTimeline } from './timeline.js'
import { mountControls } from './controls.js'
import { promptIdentity, loadIdentity, identityFromName } from '../overlay/core/identity.js'
import { setColorScheme } from '../replica/replica.js'

const THEME_KEY = 'yj-demo-theme'
const read = (k) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const write = (k, v) => {
  try {
    localStorage.setItem(k, v)
  } catch {}
}

export async function startDemo(ctx, params, { shell } = {}) {
  let theme = params.get('theme') || read(THEME_KEY) || 'system'
  setColorScheme(theme)
  const net = createFakeNet(ctx.bus)
  const timeline = createTimeline(ctx, net)
  if (params.get('speed')) timeline.setSpeed(Number(params.get('speed')))
  if (params.get('rate')) ctx.config.set('sendRate', Number(params.get('rate')))
  if (params.get('interp')) ctx.config.set('interpMs', Number(params.get('interp')))

  const reNick = async () => {
    const me = await promptIdentity(ctx, { initial: ctx.store.me?.name || '' })
    ctx.store.setMe(me)
  }
  const applyTheme = (v) => {
    theme = v
    write(THEME_KEY, v)
    setColorScheme(v)
    controls.render()
  }
  const initialTool = params.get('tool') || 'opencode'
  const forceDemoOpen = params.get('demo') === 'open'
  const controls = mountControls({
    ctx,
    timeline,
    getTheme: () => theme,
    setTheme: applyTheme,
    reNick,
    collapsed:
      params.get('demo') === 'collapsed' ||
      (!forceDemoOpen && initialTool !== 'opencode') ||
      matchMedia('(max-width: 640px)').matches,
  })

  // 切到 PromptCut / Canvas 或处于移动端时自动收起并隐藏演示控制条（除非显式 ?demo=open）
  const isMobileView = () => params.get('mobile') === '1' || matchMedia('(max-width: 760px)').matches
  const syncControlsForTool = (tool) => {
    const onOpenCode = tool === 'opencode'
    if ((!onOpenCode || isMobileView()) && !forceDemoOpen) {
      controls.setCollapsed(true)
      controls.setVisible(false)
    } else {
      controls.setVisible(true)
    }
  }
  syncControlsForTool(shell?.activeTool || initialTool)
  shell?.onToolChange(syncControlsForTool)
  matchMedia('(max-width: 760px)').addEventListener('change', () => syncControlsForTool(shell?.activeTool || initialTool))

  // 允许 App Shell 左侧栏切换主题时与演示控制条同步
  const toggleTheme = () => {
    const isDark = document.documentElement.dataset.colorScheme === 'dark'
    applyTheme(isDark ? 'light' : 'dark')
  }
  window.__demo = { ctx, timeline, shell, toggleTheme, setTheme: applyTheme }

  timeline.joinAll()
  // 第一次打开（或者 ?nick= 没给、也没存过）先报昵称
  const nick = params.get('nick') || (params.has('ask') ? null : loadIdentity()?.name)
  ctx.store.setMe(nick ? identityFromName(ctx, nick) : await promptIdentity(ctx))

  for (const w of (params.get('open') || '').split(',').filter(Boolean)) {
    if (w === 'files') ctx.bus.emit('files:open', {})
    if (w === 'chat') ctx.windows && ctx.bus.emit('chat:open')
  }
  if (params.get('t')) timeline.seek(Number(params.get('t')))
  if (params.get('paused') == null) timeline.play()
  return { timeline, toggleTheme, setTheme: applyTheme }
}
