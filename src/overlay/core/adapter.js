// OpenCode 适配层：注入层只经这里认识 OpenCode 的页面。
// 演示里认的是底图（src/replica）上的 data-oc-* 属性；以后真实现时只改这个文件，换成 OpenCode 2.4.4 真实的选择器和路由。
//
// 两种「位置」都不按像素传，按页面结构传，收到的一方按自己的布局还原：
//   视图位置 view   = { msgId, pct }      对方视口中线落在哪条消息、这条消息的百分之几
//   光标锚点 anchor = { region, ... fx, fy }  region: msg（带 msgId）| session（带 sessionId）| sidebar | header | composer | page
export function createOpenCodeAdapter({ shell, config } = {}) {
  const q = (s) => document.querySelector(s)
  // 外来的 id 放进选择器前一律转义（validate.js 已经限定了字符，这里再兜一层）
  const cssId = (v) => CSS.escape(String(v ?? ''))
  const isOpenCode = () => !shell || (shell.activeTool === 'opencode' && !shell.isMobileList)
  const api = {
    runtime: config ?? null,
    activeTool() {
      return shell?.activeTool || 'opencode'
    },
    onToolChange(fn) {
      return shell ? shell.onToolChange(fn) : () => {}
    },
    sessionId() {
      if (!isOpenCode()) return null
      return (location.hash.match(/^#\/session\/(\w+)/) || [])[1] || null
    },
    onSessionChange(fn) {
      const h = () => fn(api.sessionId())
      addEventListener('hashchange', h)
      return () => removeEventListener('hashchange', h)
    },
    openSession(id) {
      shell?.setTool('opencode', { openDetail: true })
      location.hash = `#/session/${id}`
    },
    sessionTitle(id) {
      return q(`[data-oc-session-item="${cssId(id)}"]`)?.textContent.trim() || id
    },
    sessionItems() {
      const sb = api.sidebar()
      if (!sb) return []
      return [...sb.querySelectorAll('[data-oc-session-item]')].map((el) => ({ id: el.dataset.ocSessionItem, el }))
    },
    projectPath() {
      return '~/yujian-studio-projects/demo'
    },
    // 把文件面板里的路径转成 OpenCode 输入框用的引用路径：项目内优先用相对路径，项目外保留完整路径
    formatFileRef(path) {
      const p = String(path || '').trim()
      if (!p) return ''
      const base = api.projectPath().replace(/\/+$/, '')
      if (base && p.startsWith(`${base}/`)) return p.slice(base.length + 1)
      return p
    },
    // 通过 OpenCode 2.4.4 原生的 document `drop` 协议（text/plain 以 `file:` 开头）插入 @file 引用块，不侵入 OpenCode 内部 DOM/状态
    referenceFile(path) {
      const refPath = api.formatFileRef(path)
      if (!refPath) return { ok: false, refPath: '' }
      if (!isOpenCode() || shell?.filesOpen) shell?.setTool('opencode', { openDetail: true })
      try {
        const dt = new DataTransfer()
        dt.setData('text/plain', `file:${refPath}`)
        const ev = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })
        document.dispatchEvent(ev)
        return { ok: true, refPath }
      } catch {
        return { ok: false, refPath }
      }
    },
    sidebar: () => (shell?.sidebarEl ? shell.sidebarEl() : isOpenCode() ? q('[data-oc-sidebar]') : null),
    filesSlot: shell?.filesSlotEl ? () => shell.filesSlotEl() : undefined,
    header: () => (shell?.activeHeader ? shell.activeHeader() : q('[data-oc-header]')),
    headerActions: () => (shell?.activeHeaderActions ? shell.activeHeaderActions() : q('[data-oc-header-actions]')),
    scroller: () => (isOpenCode() ? q('[data-oc-scroller]') : null),
    column: () => (isOpenCode() ? q('[data-oc-column]') : null),
    composer: () => (isOpenCode() ? q('[data-oc-composer]') : null),
    message: (id) => (isOpenCode() ? q(`[data-msg-id="${cssId(id)}"]`) : null),

    // 我的视图位置：视口中线所在的消息 + 百分比
    encodeView() {
      if (!isOpenCode()) return null
      const sc = api.scroller()
      if (!sc) return null
      const r = sc.getBoundingClientRect()
      const y = r.top + r.height / 2
      for (const m of sc.querySelectorAll('[data-msg-id]')) {
        const mr = m.getBoundingClientRect()
        if (mr.bottom >= y) {
          const pct = Math.max(0, Math.min(1, (y - mr.top) / Math.max(1, mr.height)))
          return { msgId: m.dataset.msgId, pct }
        }
      }
      return null
    },
    // 别人的视图位置 → 我这边的视口 y（像素，可能在视口外）
    viewToY(view) {
      const m = api.message(view.msgId)
      if (!m) return null
      const r = m.getBoundingClientRect()
      return r.top + view.pct * r.height
    },

    // 屏幕坐标 → 锚点（发送端用）
    encodeAnchor(x, y) {
      if (!isOpenCode()) return null
      const el = document.elementFromPoint(x, y)
      if (!el) return null
      const frac = (box) => {
        const r = box.getBoundingClientRect()
        return { fx: (x - r.left) / r.width, fy: (y - r.top) / r.height }
      }
      const msg = el.closest('[data-msg-id]')
      if (msg) return { region: 'msg', msgId: msg.dataset.msgId, ...frac(msg) }
      const item = el.closest('[data-oc-session-item]')
      if (item) return { region: 'session', sessionId: item.dataset.ocSessionItem, ...frac(item) }
      for (const [region, sel] of [['composer', '[data-oc-composer]'], ['header', '[data-oc-header]'], ['sidebar', '[data-oc-sidebar]']]) {
        const box = el.closest(sel)
        if (box) return { region, ...frac(box) }
      }
      return { region: 'page', fx: x / innerWidth, fy: y / innerHeight }
    },
    // 锚点 → 我这边的屏幕坐标；visible=false 表示那块现在不在我的视口里（比如消息滚出去了）
    resolveAnchor(a) {
      if (!a || !isOpenCode()) return null
      let box = null
      let clip = null
      switch (a.region) {
        case 'msg':
          box = api.message(a.msgId)
          clip = api.scroller()
          break
        case 'session':
          box = q(`[data-oc-session-item="${cssId(a.sessionId)}"]`)
          clip = api.sidebar()
          break
        case 'composer':
          box = api.composer()
          break
        case 'header':
          box = api.header()
          break
        case 'sidebar':
          box = api.sidebar()
          break
        case 'page':
          return { x: a.fx * innerWidth, y: a.fy * innerHeight, visible: true }
      }
      if (!box) return null
      const r = box.getBoundingClientRect()
      const x = r.left + a.fx * r.width
      const y = r.top + a.fy * r.height
      let visible = r.width > 0 && r.height > 0 && x >= 0 && x <= innerWidth
      if (clip) {
        const c = clip.getBoundingClientRect()
        visible = visible && c.width > 0 && y >= c.top && y <= c.bottom && x >= c.left && x <= c.right
      }
      return { x, y, visible }
    },
  }
  return api
}
