// OpenCode 适配层：注入层只经这里认识 OpenCode 的页面。
// - mock 模式（未传入 opencodeBridge）：操作 src/replica 底图上的 data-oc-* DOM。
// - live 模式（传入 opencodeBridge）：操作同源 OpenCode 2.4.4 iframe 内的真实 DOM，并完成 iframe ↔ 宿主视口坐标换算。
//
// 两种「位置」都不按像素传，按页面结构传，收到的一方按自己的布局还原：
//   视图位置 view   = { msgId, pct }         对方视口中线落在哪条消息、这条消息的百分之几
//   光标锚点 anchor = { region, ... fx, fy } region: msg（带 msgId）| session（带 sessionId）| sidebar | header | composer | page

import { project as replicaProject } from '../../replica/data.js'

const TURN_SELECTOR = '[data-component="session-turn"]'
const TURN_FALLBACK_SELECTOR = '[data-message-id], [data-msg-id]'
const TURN_ANY_SELECTOR = `${TURN_SELECTOR}, ${TURN_FALLBACK_SELECTOR}`
const SCROLLER_SELECTORS = ['[data-slot="session-timeline-scroll"]', '[data-scrollable]', '[data-oc-scroller]']
const COLUMN_SELECTORS = ['[data-slot="session-chat-panel"]', '[data-oc-column]']
const COMPOSER_SELECTORS = ['[data-component="dock-prompt"]', 'textarea', '[contenteditable="true"]', '[data-oc-composer]']
const COMPOSER_ANY_SELECTOR = COMPOSER_SELECTORS.join(', ')
const DROPZONE_SELECTOR = '[data-component="session-dropzone"]'

const cssId = (v) => {
  const s = String(v ?? '')
  return typeof globalThis.CSS?.escape === 'function' ? globalThis.CSS.escape(s) : s.replace(/([^\w-])/g, '\\$1')
}

export function translateRectToHost(rect, frameRect) {
  if (!rect) return null
  const ox = frameRect?.left || 0
  const oy = frameRect?.top || 0
  return {
    left: rect.left + ox,
    top: rect.top + oy,
    right: rect.right + ox,
    bottom: rect.bottom + oy,
    width: rect.width,
    height: rect.height,
    x: (rect.x ?? rect.left) + ox,
    y: (rect.y ?? rect.top) + oy,
  }
}

export function intersectRects(a, b) {
  if (!a) return b || null
  if (!b) return a
  const left = Math.max(a.left, b.left)
  const top = Math.max(a.top, b.top)
  const right = Math.min(a.right, b.right)
  const bottom = Math.min(a.bottom, b.bottom)
  return {
    left,
    top,
    right,
    bottom,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  }
}

export function resolveTurnId(el, fallbackIndex = -1) {
  if (!el) return null
  const candidates = [
    el.getAttribute?.('data-message-id'),
    el.getAttribute?.('data-msg-id'),
    el.getAttribute?.('data-turn-id'),
    el.getAttribute?.('id'),
    el.dataset?.messageId,
    el.dataset?.msgId,
    el.dataset?.turnId,
  ]
  for (const v of candidates) {
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  const inner = el.querySelector?.('[data-message-id], [data-msg-id]')
  if (inner) {
    const iv = inner.getAttribute?.('data-message-id') || inner.getAttribute?.('data-msg-id')
    if (typeof iv === 'string' && iv.trim()) return iv.trim()
  }
  if (fallbackIndex >= 0) return `turn-${fallbackIndex}`
  return null
}

export function listTurnElements(root) {
  if (!root?.querySelectorAll) return []
  const turns = [...root.querySelectorAll(TURN_SELECTOR)]
  if (turns.length) return turns
  return [...root.querySelectorAll(TURN_FALLBACK_SELECTOR)]
}

export function findMessageElement(doc, id) {
  if (!doc || id == null) return null
  const sid = String(id).trim()
  if (!sid) return null
  const esc = cssId(sid)
  const direct = doc.querySelector?.(
    `[data-message-id="${esc}"], [data-msg-id="${esc}"], [data-turn-id="${esc}"], [id="${esc}"]`,
  )
  if (direct) return direct
  if (typeof doc.getElementById === 'function') {
    const byId = doc.getElementById(sid)
    if (byId) return byId
  }
  const turns = listTurnElements(doc)
  for (let i = 0; i < turns.length; i++) {
    if (resolveTurnId(turns[i], i) === sid) return turns[i]
  }
  return null
}

function queryFirst(root, selectors) {
  if (!root?.querySelector) return null
  for (const sel of selectors) {
    const found = root.querySelector(sel)
    if (found) return found
  }
  return null
}

function wrapIframeElement(el, getFrameRect) {
  if (!el) return null
  return new Proxy(el, {
    get(target, prop) {
      if (prop === '__raw') return target
      if (prop === 'getBoundingClientRect') {
        return () => translateRectToHost(target.getBoundingClientRect(), getFrameRect())
      }
      if (prop === 'querySelector') {
        return (sel) => {
          const found = target.querySelector?.(sel)
          return found ? wrapIframeElement(found, getFrameRect) : null
        }
      }
      const val = Reflect.get(target, prop, target)
      return typeof val === 'function' ? val.bind(target) : val
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target)
    },
  })
}

export function createOpenCodeAdapter({ shell, config, opencodeBridge } = {}) {
  const hasBridge = !!opencodeBridge
  const q = (s) => (typeof globalThis.document?.querySelector === 'function' ? globalThis.document.querySelector(s) : null)
  const isOpenCode = () => !shell || (shell.activeTool === 'opencode' && !shell.isMobileList)
  const viewportW = () => (typeof globalThis.innerWidth === 'number' ? globalThis.innerWidth : 1280)
  const viewportH = () => (typeof globalThis.innerHeight === 'number' ? globalThis.innerHeight : 720)

  const getDoc = () => {
    if (!hasBridge) return null
    try {
      return opencodeBridge.getDocument?.() || null
    } catch {
      return null
    }
  }

  const getFrameRect = () => {
    if (!hasBridge) return null
    try {
      return opencodeBridge.getFrame?.()?.getBoundingClientRect?.() || null
    } catch {
      return null
    }
  }

  const rawScroller = () => {
    const doc = getDoc()
    return doc ? queryFirst(doc, SCROLLER_SELECTORS) : null
  }

  const rawColumn = () => {
    const doc = getDoc()
    if (!doc) return null
    return queryFirst(doc, COLUMN_SELECTORS) || rawScroller()
  }

  const rawComposer = () => {
    const doc = getDoc()
    return doc ? queryFirst(doc, COMPOSER_SELECTORS) : null
  }

  const rawMessage = (id) => {
    const doc = getDoc()
    return doc ? findMessageElement(doc, id) : null
  }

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
      if (hasBridge) return opencodeBridge.getSessionId?.() || null
      return (globalThis.location?.hash?.match(/^#\/session\/(\w+)/) || [])[1] || null
    },
    onSessionChange(fn) {
      if (hasBridge) {
        return typeof opencodeBridge.onSessionChange === 'function'
          ? opencodeBridge.onSessionChange(() => fn(api.sessionId()))
          : () => {}
      }
      const h = () => fn(api.sessionId())
      globalThis.addEventListener?.('hashchange', h)
      return () => globalThis.removeEventListener?.('hashchange', h)
    },
    openSession(id) {
      shell?.setTool('opencode', { openDetail: true })
      if (hasBridge) {
        opencodeBridge.openSession?.(id)
        return
      }
      if (globalThis.location) globalThis.location.hash = `#/session/${id}`
    },
    sessionTitle(id) {
      const fromDom = q(`[data-oc-session-item="${cssId(id)}"]`)?.textContent?.trim()
      if (fromDom) return fromDom
      if (hasBridge) {
        const fromBridge = opencodeBridge.getSessionTitle?.(id)
        if (fromBridge) return fromBridge
      }
      return id
    },
    sessionItems() {
      const sb = api.sidebar()
      if (!sb) return []
      return [...sb.querySelectorAll('[data-oc-session-item]')].map((el) => ({ id: el.dataset.ocSessionItem, el }))
    },
    projectPath() {
      if (hasBridge) return opencodeBridge.getProjectPath?.() || ''
      return replicaProject.path
    },
    // 把文件面板里的路径转成 OpenCode 输入框用的引用路径：项目内优先用相对路径，项目外保留完整路径
    formatFileRef(path) {
      const p = String(path || '').trim()
      if (!p) return ''
      const base = api.projectPath().replace(/\/+$/, '')
      if (base && p.startsWith(`${base}/`)) return p.slice(base.length + 1)
      return p
    },
    // 通过 OpenCode 2.4.4 原生的 `drop` 协议（text/plain 以 `file:` 开头）插入 @file 引用块，不侵入 OpenCode 内部 DOM/状态
    referenceFile(path) {
      const refPath = api.formatFileRef(path)
      if (!refPath) return { ok: false, refPath: '' }
      if (!isOpenCode() || shell?.filesOpen) shell?.setTool('opencode', { openDetail: true })

      if (hasBridge) {
        try {
          const doc = getDoc()
          if (!doc) return { ok: false, refPath }
          const target = doc.querySelector?.(DROPZONE_SELECTOR) || doc
          if (!target || typeof target.dispatchEvent !== 'function') return { ok: false, refPath }
          const win = opencodeBridge.getWindow?.() || globalThis
          const DT = win.DataTransfer || globalThis.DataTransfer
          const DE = win.DragEvent || globalThis.DragEvent
          if (!DT || !DE) return { ok: false, refPath }
          const dt = new DT()
          dt.setData('text/plain', `file:${refPath}`)
          const ev = new DE('drop', { bubbles: true, cancelable: true, dataTransfer: dt })
          target.dispatchEvent(ev)
          return { ok: true, refPath }
        } catch {
          return { ok: false, refPath }
        }
      }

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
    scroller: () => {
      if (!isOpenCode()) return null
      if (hasBridge) return wrapIframeElement(rawScroller(), getFrameRect)
      return q('[data-oc-scroller]')
    },
    column: () => {
      if (!isOpenCode()) return null
      if (hasBridge) return wrapIframeElement(rawColumn(), getFrameRect)
      return q('[data-oc-column]')
    },
    composer: () => {
      if (!isOpenCode()) return null
      if (hasBridge) return wrapIframeElement(rawComposer(), getFrameRect)
      return q('[data-oc-composer]')
    },
    message: (id) => {
      if (!isOpenCode()) return null
      if (hasBridge) return wrapIframeElement(rawMessage(id), getFrameRect)
      return q(`[data-msg-id="${cssId(id)}"]`)
    },

    // 我的视图位置：视口中线所在的消息 + 百分比
    encodeView() {
      if (!isOpenCode()) return null
      if (hasBridge) {
        const doc = getDoc()
        const frameRect = getFrameRect()
        const sc = rawScroller()
        if (!doc || !frameRect || !sc) return null
        const hostSc = translateRectToHost(sc.getBoundingClientRect(), frameRect)
        const vis = intersectRects(hostSc, frameRect)
        if (!vis || vis.height <= 0) return null
        const y = vis.top + vis.height / 2
        const turns = listTurnElements(sc)
        const list = turns.length ? turns : listTurnElements(doc)
        for (let i = 0; i < list.length; i++) {
          const m = list[i]
          const mr = translateRectToHost(m.getBoundingClientRect(), frameRect)
          if (mr.bottom >= y) {
            const msgId = resolveTurnId(m, i)
            if (!msgId) continue
            const pct = Math.max(0, Math.min(1, (y - mr.top) / Math.max(1, mr.height)))
            return { msgId, pct }
          }
        }
        return null
      }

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

    // 别人的视图位置 → 我这边的宿主视口 y（像素，可能在视口外）
    viewToY(view) {
      if (!view?.msgId || !isOpenCode()) return null
      if (hasBridge) {
        const frameRect = getFrameRect()
        const m = rawMessage(view.msgId)
        if (!frameRect || !m) return null
        const r = translateRectToHost(m.getBoundingClientRect(), frameRect)
        return r.top + view.pct * r.height
      }
      const m = api.message(view.msgId)
      if (!m) return null
      const r = m.getBoundingClientRect()
      return r.top + view.pct * r.height
    },

    // 屏幕坐标（宿主视口）→ 锚点（发送端用）
    encodeAnchor(x, y) {
      if (!isOpenCode()) return null
      const vw = viewportW()
      const vh = viewportH()

      if (hasBridge) {
        const frameRect = getFrameRect()
        if (
          frameRect &&
          x >= frameRect.left &&
          x <= frameRect.right &&
          y >= frameRect.top &&
          y <= frameRect.bottom
        ) {
          const doc = getDoc()
          if (doc?.elementFromPoint) {
            const ix = x - frameRect.left
            const iy = y - frameRect.top
            const el = doc.elementFromPoint(ix, iy)
            if (el) {
              const fracInner = (box) => {
                const r = box.getBoundingClientRect()
                return {
                  fx: (ix - r.left) / Math.max(1, r.width),
                  fy: (iy - r.top) / Math.max(1, r.height),
                }
              }
              const turn = el.closest?.(TURN_ANY_SELECTOR)
              if (turn) {
                const idx = listTurnElements(doc).indexOf(turn)
                const msgId = resolveTurnId(turn, idx)
                if (msgId) return { region: 'msg', msgId, ...fracInner(turn) }
              }
              const comp = el.closest?.(COMPOSER_ANY_SELECTOR)
              if (comp) return { region: 'composer', ...fracInner(comp) }
            }
          }
          return { region: 'page', fx: x / vw, fy: y / vh }
        }

        const hostEl = globalThis.document?.elementFromPoint?.(x, y)
        if (hostEl) {
          const fracHost = (box) => {
            const r = box.getBoundingClientRect()
            return {
              fx: (x - r.left) / Math.max(1, r.width),
              fy: (y - r.top) / Math.max(1, r.height),
            }
          }
          const item = hostEl.closest?.('[data-oc-session-item]')
          if (item) return { region: 'session', sessionId: item.dataset.ocSessionItem, ...fracHost(item) }
          for (const [region, sel] of [
            ['header', '[data-shell-header], [data-oc-header]'],
            ['sidebar', '[data-yj-sidebar-flat], [data-yj-sidebar-drawer], [data-oc-sidebar]'],
          ]) {
            const box = hostEl.closest?.(sel)
            if (box) return { region, ...fracHost(box) }
          }
        }
        return { region: 'page', fx: x / vw, fy: y / vh }
      }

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
      for (const [region, sel] of [
        ['composer', '[data-oc-composer]'],
        ['header', '[data-oc-header]'],
        ['sidebar', '[data-oc-sidebar]'],
      ]) {
        const box = el.closest(sel)
        if (box) return { region, ...frac(box) }
      }
      return { region: 'page', fx: x / vw, fy: y / vh }
    },

    // 锚点 → 我这边的宿主视口坐标；visible=false 表示那块现在不在我的视口里（比如消息滚出去了）
    resolveAnchor(a) {
      if (!a || !isOpenCode()) return null
      const vw = viewportW()
      const vh = viewportH()
      if (a.region === 'page') {
        return { x: a.fx * vw, y: a.fy * vh, visible: true }
      }

      if (hasBridge && (a.region === 'msg' || a.region === 'composer')) {
        const frameRect = getFrameRect()
        if (!frameRect) return null
        const rawBox = a.region === 'msg' ? rawMessage(a.msgId) : rawComposer()
        if (!rawBox) return null
        const r = translateRectToHost(rawBox.getBoundingClientRect(), frameRect)
        const sc = a.region === 'msg' ? rawScroller() : null
        const scRect = sc ? translateRectToHost(sc.getBoundingClientRect(), frameRect) : null
        const clip = a.region === 'msg' ? intersectRects(frameRect, scRect) : frameRect
        const x = r.left + a.fx * r.width
        const y = r.top + a.fy * r.height
        const visible =
          r.width > 0 &&
          r.height > 0 &&
          x >= 0 &&
          x <= vw &&
          y >= 0 &&
          y <= vh &&
          !!clip &&
          clip.width > 0 &&
          clip.height > 0 &&
          x >= clip.left &&
          x <= clip.right &&
          y >= clip.top &&
          y <= clip.bottom
        return { x, y, visible }
      }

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
      }
      if (!box) return null
      const r = box.getBoundingClientRect()
      const x = r.left + a.fx * r.width
      const y = r.top + a.fy * r.height
      let visible = r.width > 0 && r.height > 0 && x >= 0 && x <= vw
      if (clip) {
        const c = clip.getBoundingClientRect()
        visible = visible && c.width > 0 && y >= c.top && y <= c.bottom && x >= c.left && x <= c.right
      }
      return { x, y, visible }
    },
  }
  return api
}
