// 光标共享：整页（侧边栏、消息区、输入框都算）。
// 只显示和我在同一个会话里的人；收到的位置做平滑插值；几秒不动变淡；对方「晃」时名牌放大、脉冲一圈。
// 手机宽度不显示。
import css from './cursors.css?inline'
import { createDisposer } from '../core/dispose.js'
import { createCursorSender } from './sampler.js'
import { userStyle } from '../ui/avatar.js'

const ease = (k) => 1 - (1 - k) * (1 - k)

export function mountCursors(ctx) {
  const { host, store, adapter, bus, config } = ctx
  const d = createDisposer(ctx)
  d.style(css)
  const layer = host.layers.cursors
  const cursors = new Map()

  // ---- 发送：我自己的鼠标（以后发给服务器） ----
  const mySender = createCursorSender({
    rate: () => config.get('sendRate'),
    send: (s) => bus.emit('local:cursor', { sessionId: adapter.sessionId(), ...s }),
  })
  d.listen(
    document,
    'pointermove',
    (e) => {
      if (host.mobile || e.pointerType === 'touch') return
      const a = adapter.encodeAnchor(e.clientX, e.clientY)
      if (a) mySender.push(a, { x: e.clientX, y: e.clientY })
    },
    { passive: true },
  )

  // ---- 接收 ----
  function cursorFor(id) {
    let c = cursors.get(id)
    if (!c) {
      const el = document.createElement('div')
      el.className = 'yj-cur u'
      el.innerHTML = `<span class="yj-cur-pulse"></span><span class="yj-cur-pulse is-2"></span>
        <svg class="yj-cur-arrow" viewBox="0 0 20 22" aria-hidden="true"><path d="M2.5 1.8l14 8.6-6.3 1.4-3.3 5.7z"/></svg>
        <span class="yj-cur-tag"></span>`
      layer.appendChild(el)
      c = { el, anchor: null, from: null, pos: null, t0: 0, lastMove: 0, shakeUntil: 0, sig: '' }
      cursors.set(id, c)
    }
    return c
  }
  d.add(() => cursors.forEach((c) => c.el.remove()))
  const drop = (id) => {
    cursors.get(id)?.el.remove()
    cursors.delete(id)
  }
  // 走了的人：光标元素和记录一起删掉（重连、换 id 的人不会越积越多）
  d.on('peer:leave', ({ id }) => drop(id))

  d.on('peer:cursor', ({ id, sessionId, anchor, shake }) => {
    const p = store.peers.get(id)
    if (!p) return
    const c = cursorFor(id)
    const now = performance.now()
    const prev = c.anchor ? adapter.resolveAnchor(c.anchor) : null
    const next = adapter.resolveAnchor(anchor)
    if (!prev || !next || Math.hypot(next.x - prev.x, next.y - prev.y) > 1.5) c.lastMove = now
    c.from = c.pos ? { ...c.pos } : null
    c.anchor = anchor
    c.sessionId = sessionId
    c.t0 = now
    if (shake) c.shakeUntil = now + 1600
  })

  d.frame((now) => {
    const mine = adapter.sessionId()
    const dur = config.get('interpMs')
    const idleMs = config.get('idleMs')
    for (const [id, c] of cursors) {
      const p = store.peers.get(id)
      if (!p) {
        drop(id)
        continue
      }
      const here = p && !host.mobile && p.loc?.kind === 'session' && p.loc.sessionId === mine && c.sessionId === mine
      const target = here && c.anchor ? adapter.resolveAnchor(c.anchor) : null
      if (!target) {
        c.el.classList.add('is-gone')
        c.pos = null
        continue
      }
      const sig = `${p.name}|${p.colorIdx}`
      if (c.sig !== sig) {
        c.sig = sig
        c.el.setAttribute('style', userStyle(p))
        c.el.querySelector('.yj-cur-tag').textContent = p.name
      }
      // 平滑插值：从收到新位置那一刻的显示位置滑到新位置（目标每帧重算，页面滚动时跟着内容走）
      const k = dur > 0 ? Math.min(1, (now - c.t0) / dur) : 1
      const from = c.from || target
      c.pos = { x: from.x + (target.x - from.x) * ease(k), y: from.y + (target.y - from.y) * ease(k) }
      if (k >= 1) c.from = null
      c.el.style.transform = `translate(${c.pos.x}px, ${c.pos.y}px)`
      c.el.classList.toggle('is-gone', !target.visible)
      c.el.classList.toggle('is-idle', now - c.lastMove > idleMs)
      const shaking = now < c.shakeUntil
      if (shaking !== c.el.classList.contains('is-shaking')) c.el.classList.toggle('is-shaking', shaking)
    }
  })

  return { unmount: () => d.dispose() }
}
