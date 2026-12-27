// 悬浮窗：能拖动、缩放、最小化，能吸附到右侧变成侧栏（拖到右边缘松手也会吸附）。
// 手机宽度下变成底部抽屉，同时只开一个。文件面板和聊天板共用。
import css from './windows.css?inline'
import { t } from '../../i18n/index.js'
import { icon } from './icons.js'

const DOCK_MIN = 300
const DOCK_MAX = 560
const BAR_H = 40
const FOOT_H = 64 // 吸附侧栏底部留给启动器的一条

const load = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null')
  } catch {
    return null
  }
}
const save = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v))
  } catch {}
}

// keepOut()：返回一个矩形（OpenCode 的输入框），悬浮窗摆放时躲开它
export function createWindowManager(host, bus, { keepOut } = {}) {
  const removeStyle = host.addStyle(css)
  const layer = host.layers.windows
  const wins = new Map()
  let z = 10
  let dockWidth = load('yj-dock-width') || 380
  const squeeze = document.createElement('style')
  squeeze.dataset.yj = 'dock-squeeze'
  const preview = document.createElement('div')
  preview.className = 'yj-snap-preview'
  layer.appendChild(preview)
  const scrim = document.createElement('div')
  scrim.className = 'yj-drawer-scrim'
  layer.appendChild(scrim)
  scrim.addEventListener('click', () => wins.forEach((w) => w.state.open && w.close()))
  const foot = document.createElement('div')
  foot.className = 'yj-dock-foot'
  layer.appendChild(foot)
  let footRect = null

  const docked = () => (host.mobile ? [] : [...wins.values()].filter((w) => w.state.open && w.state.docked).sort((a, b) => a.order - b.order))

  function layout() {
    const mobile = host.mobile
    const d = docked()
    // 吸附的窗口全都最小化了：侧栏收起、不再挤页面，窗口收进启动器（点启动器上它的按钮就还原回侧栏）
    const dockOn = d.some((w) => !w.state.minimized)
    // 吸附时把页面往左挤出一条侧栏的宽度（只加一条 body 的样式，不改 OpenCode 的节点）
    if (dockOn) {
      squeeze.textContent = `body{margin-right:${dockWidth}px !important;transition:margin-right .18s}`
      if (!squeeze.isConnected) document.head.appendChild(squeeze)
    } else squeeze.remove()
    footRect = dockOn ? { left: innerWidth - dockWidth, right: innerWidth, top: innerHeight - FOOT_H, bottom: innerHeight, width: dockWidth, height: FOOT_H } : null
    foot.classList.toggle('is-on', !!footRect)
    if (footRect) Object.assign(foot.style, { left: `${footRect.left}px`, top: `${footRect.top}px`, width: `${dockWidth}px`, height: `${FOOT_H}px` })
    // 吸附的窗口竖着分右侧这一栏（底部留一条给启动器）；最小化的只占一条标题栏
    const H = innerHeight - (dockOn ? FOOT_H : 0)
    const mins = d.filter((w) => w.state.minimized)
    const full = d.filter((w) => !w.state.minimized)
    const free = H - mins.length * BAR_H
    const weights = full.map((w) => w.dockWeight)
    const sum = weights.reduce((a, b) => a + b, 0) || 1
    let y = 0
    if (dockOn) {
      for (const w of d) {
        const h = w.state.minimized ? BAR_H : Math.round((free * w.dockWeight) / sum)
        w.place({ x: innerWidth - dockWidth, y, w: dockWidth, h })
        y += h
      }
    }
    let anyDrawer = false
    for (const w of wins.values()) {
      const stowed = !mobile && w.state.open && w.state.docked && !dockOn
      w.el.hidden = !w.state.open || stowed
      const isShellDocked = w.el.classList.contains('is-shell-docked')
      w.el.classList.toggle('is-drawer', mobile && !isShellDocked)
      w.el.classList.toggle('is-docked', !mobile && w.state.open && w.state.docked)
      if (!w.state.open || stowed) continue
      if (mobile && !isShellDocked) {
        anyDrawer = anyDrawer || !w.state.minimized
        const h = w.state.minimized ? BAR_H + 8 : Math.round(innerHeight * 0.91)
        w.place({ x: 0, y: innerHeight - h, w: innerWidth, h })
      } else if (!w.state.docked && !isShellDocked) {
        const r = w.state.minimized ? { ...w.state.rect, h: BAR_H, w: Math.min(w.state.rect.w, 260) } : w.state.rect
        w.place(avoidKeepOut(clampRect(r)))
      }
    }
    scrim.classList.toggle('is-on', anyDrawer)
    bus.emit('windows:changed')
  }

  function clampRect(r) {
    const w = Math.min(r.w, innerWidth - 72)
    const h = Math.min(r.h, innerHeight - 16)
    // 整个窗口留在视口里（换窗口大小、从侧栏拖出来时也是）
    // 右边留出启动器那一列（76px）
    return { w, h, x: Math.max(8, Math.min(innerWidth - w - 76, r.x)), y: Math.max(8, Math.min(innerHeight - h - 8, r.y)) }
  }

  // 躲开输入框：和它（外扩 12px）有重叠就整体挪到它上方；上方放不下就压矮。
  // 只改摆放，不改用户保存的位置——窗口变回够大时，窗口回到原来的地方。
  function avoidKeepOut(r) {
    const k = keepOut?.()
    if (!k || !k.width || !k.height) return r
    const pad = 12
    const hitX = r.x < k.right + pad && r.x + r.w > k.left - pad
    const hitY = r.y < k.bottom + pad && r.y + r.h > k.top - pad
    if (!hitX || !hitY) return r
    const bottom = k.top - pad
    if (r.h <= bottom - 8) return { ...r, y: Math.min(r.y, bottom - r.h) }
    if (bottom - 8 < Math.min(160, r.h)) return r // 视口太矮，躲不开就不躲（总比窗口缩没了强）
    return { ...r, y: 8, h: bottom - 8 }
  }

  const onResize = () => layout()
  addEventListener('resize', onResize)
  // 变成手机宽度时只留最上面那个窗口（抽屉同时只开一个），其余关掉
  const offMobile = host.onMobileChange(() => {
    if (host.mobile) {
      const open = [...wins.values()].filter((w) => w.state.open)
      const top = open.sort((a, b) => (Number(b.el.style.zIndex) || 0) - (Number(a.el.style.zIndex) || 0))[0]
      for (const w of open) if (w !== top) w.close()
    }
    layout()
  })

  function create({ key, title, iconName, order = 0, dockWeight = 1, defaultRect, minW = 300, minH = 220 }) {
    const saved = load(`yj-win2-${key}`) // v2：第三轮改了默认尺寸，旧位置作废
    const state = {
      open: false,
      minimized: false,
      docked: saved?.docked || false,
      rect: saved?.rect || defaultRect(),
    }
    const el = document.createElement('section')
    el.className = 'yj-win yj-glass'
    el.dataset.win = key
    el.innerHTML = `
      <header class="yj-win-bar">
        <span class="yj-win-grip"></span>
        <span class="yj-win-icon">${icon(iconName)}</span>
        <span class="yj-win-title">${title}</span>
        <span class="yj-win-extra"></span>
        <span class="yj-win-actions">
          <button class="yj-btn yj-ibtn" data-act="dock" data-tip="${t('win.dockRight')}">${icon('dockRight')}</button>
          <button class="yj-btn yj-ibtn" data-act="min" data-tip="${t('win.minimize')}">${icon('minimize')}</button>
          <button class="yj-btn yj-ibtn" data-act="close" data-tip="${t('win.close')}">${icon('close')}</button>
        </span>
      </header>
      <div class="yj-win-body"></div>
      <div class="yj-rs yj-rs-e" data-rs="e"></div><div class="yj-rs yj-rs-s" data-rs="s"></div>
      <div class="yj-rs yj-rs-se" data-rs="se"></div><div class="yj-rs yj-rs-w" data-rs="w"></div>`
    el.hidden = true
    layer.appendChild(el)
    const bar = el.querySelector('.yj-win-bar')
    const listeners = new Set()

    const persist = () => save(`yj-win2-${key}`, { docked: state.docked, rect: state.rect })
    const notify = () => listeners.forEach((fn) => fn(state))
    const syncButtons = () => {
      const b = el.querySelector('[data-act="dock"]')
      b.innerHTML = icon(state.docked ? 'undock' : 'dockRight')
      b.dataset.tip = state.docked ? t('win.undock') : t('win.dockRight')
      const m = el.querySelector('[data-act="min"]')
      m.innerHTML = icon(state.minimized ? 'maximize' : 'minimize')
      m.dataset.tip = state.minimized ? t('win.restore') : t('win.minimize')
      el.classList.toggle('is-min', state.minimized)
    }

    const win = {
      key,
      order,
      dockWeight,
      el,
      state,
      body: el.querySelector('.yj-win-body'),
      extra: el.querySelector('.yj-win-extra'),
      place({ x, y, w, h }) {
        el.style.left = `${x}px`
        el.style.top = `${y}px`
        el.style.width = `${w}px`
        el.style.height = `${h}px`
      },
      open() {
        if (host.mobile) wins.forEach((o) => o !== win && o.state.open && o.close())
        state.open = true
        state.minimized = false
        win.focus()
        syncButtons()
        layout()
        notify()
      },
      close() {
        state.open = false
        layout()
        notify()
      },
      toggle() {
        if (state.open && !state.minimized) win.close()
        else win.open()
      },
      minimize(on = !state.minimized) {
        state.minimized = on
        syncButtons()
        layout()
        notify()
      },
      dock(on = !state.docked) {
        state.docked = on
        el.classList.add('is-animating')
        setTimeout(() => el.classList.remove('is-animating'), 220)
        syncButtons()
        persist()
        layout()
        notify()
      },
      focus() {
        el.style.zIndex = ++z
      },
      isVisible: () => state.open && !state.minimized,
      onChange(fn) {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
      destroy() {
        el.remove()
        wins.delete(key)
        layout()
      },
    }

    // 开始拖动、缩放前，以眼前看到的位置为准（它可能因为躲输入框、视口变小而和保存的位置不同）
    const adoptShown = () => {
      if (state.docked || state.minimized) return
      const r = el.getBoundingClientRect()
      state.rect = { x: r.left, y: r.top, w: r.width, h: r.height }
    }
    el.addEventListener('pointerdown', () => win.focus())
    el.querySelector('.yj-win-actions').addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act
      if (act === 'close') win.close()
      if (act === 'min') win.minimize()
      if (act === 'dock') win.dock()
    })
    bar.addEventListener('dblclick', (e) => !e.target.closest('button') && win.minimize())

    // 拖动标题栏；拖到右边缘出现吸附预览，松手吸附
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button') || host.mobile || el.classList.contains('is-shell-docked')) return
      e.preventDefault()
      const r0 = el.getBoundingClientRect()
      adoptShown()
      let ox = e.clientX - r0.left
      const oy = e.clientY - r0.top
      let started = false
      let snap = false
      const move = (ev) => {
        if (!started && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return
        if (!started) {
          started = true
          el.classList.add('is-dragging')
          if (state.docked) {
            // 从侧栏里拖出来：变回悬浮窗，抓着标题栏同样的相对位置
            state.docked = false
            const w = state.rect.w
            ox = Math.min(ox, w - 60) * (w / r0.width)
            syncButtons()
            layout()
          }
        }
        state.rect = { ...state.rect, x: ev.clientX - ox, y: ev.clientY - oy }
        win.place(clampRect(state.minimized ? { ...state.rect, h: BAR_H, w: Math.min(state.rect.w, 260) } : state.rect))
        snap = ev.clientX >= innerWidth - 18
        preview.style.width = `${dockWidth}px`
        preview.classList.toggle('is-on', snap)
      }
      const up = () => {
        removeEventListener('pointermove', move)
        removeEventListener('pointerup', up)
        el.classList.remove('is-dragging')
        preview.classList.remove('is-on')
        if (!started) return
        state.rect = clampRect(state.rect)
        if (snap) win.dock(true)
        else {
          persist()
          layout()
        }
      }
      addEventListener('pointermove', move)
      addEventListener('pointerup', up)
    })

    // 缩放：悬浮时右、下、右下角；吸附时左边缘调侧栏宽度
    el.addEventListener('pointerdown', (e) => {
      const dir = e.target.dataset?.rs
      if (!dir || host.mobile) return
      e.preventDefault()
      e.stopPropagation()
      adoptShown()
      const r0 = { ...state.rect }
      const sx = e.clientX
      const sy = e.clientY
      const dw0 = dockWidth
      el.classList.add('is-resizing')
      const move = (ev) => {
        if (state.docked) {
          if (dir !== 'w') return
          dockWidth = Math.max(DOCK_MIN, Math.min(DOCK_MAX, dw0 - (ev.clientX - sx)))
          layout()
          return
        }
        const r = { ...r0 }
        if (dir.includes('e')) r.w = Math.max(minW, r0.w + ev.clientX - sx)
        if (dir.includes('s')) r.h = Math.max(minH, r0.h + ev.clientY - sy)
        if (dir === 'w') {
          r.w = Math.max(minW, r0.w - (ev.clientX - sx))
          r.x = r0.x + r0.w - r.w
        }
        state.rect = r
        win.place(clampRect(r))
      }
      const up = () => {
        removeEventListener('pointermove', move)
        removeEventListener('pointerup', up)
        el.classList.remove('is-resizing')
        save('yj-dock-width', dockWidth)
        persist()
        layout()
      }
      addEventListener('pointermove', move)
      addEventListener('pointerup', up)
    })

    wins.set(key, win)
    syncButtons()
    return win
  }

  return {
    create,
    layout,
    dockedWidth: () => (footRect ? dockWidth : 0),
    // 吸附侧栏底部留给启动器的那一条（没有吸附的窗口时为 null）
    dockFoot: () => footRect,
    // 手机上开着的抽屉的上沿（启动器要让到它上面）
    drawerTop() {
      if (!host.mobile) return null
      const open = [...wins.values()].filter((w) => w.state.open)
      return open.length ? Math.min(...open.map((w) => w.el.getBoundingClientRect().top)) : null
    },
    destroy() {
      removeEventListener('resize', onResize)
      offMobile()
      squeeze.remove()
      preview.remove()
      foot.remove()
      scrim.remove()
      removeStyle()
    },
  }
}
