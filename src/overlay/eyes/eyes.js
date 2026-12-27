// 视图位置小眼睛：同一个会话里，别人看到哪儿。
// 位置按「消息 id + 消息内百分比」收发，我这边按自己的布局还原成高度：
//   在我视口上方 → 贴消息区顶边，带 ↑；在下方 → 贴底边，带 ↓；在视口里 → 没有箭头，停在对应高度。
// 眼睛放在消息栏右侧；几个人都在上方（或下方）时并排；点眼睛平滑滚过去。
import css from './eyes.css?inline'
import { t } from '../../i18n/index.js'
import { createDisposer } from '../core/dispose.js'
import { icon } from '../ui/icons.js'
import { userStyle } from '../ui/avatar.js'
import { initialOf } from '../core/palette.js'

const EDGE = 8

export function mountEyes(ctx) {
  const { host, store, adapter, bus } = ctx
  const d = createDisposer(ctx)
  d.style(css)
  const layer = host.layers.eyes
  const eyes = new Map()

  // 我自己的视图位置（以后发给服务器）
  let lastSent = 0
  const sendMine = () => {
    const now = performance.now()
    if (now - lastSent < 250) return
    lastSent = now
    const v = adapter.encodeView()
    if (v) bus.emit('local:view', { sessionId: adapter.sessionId(), ...v })
  }
  const sc0 = adapter.scroller()
  if (sc0) d.listen(sc0, 'scroll', sendMine, { passive: true })

  function eyeFor(p) {
    let e = eyes.get(p.id)
    if (!e) {
      const el = document.createElement('button')
      el.className = 'yj-eye u'
      el.innerHTML = `<span class="yj-eye-line"></span><span class="yj-eye-pill">${icon('eye', 'yj-eye-ic')}<span class="yj-eye-name"></span><span class="yj-eye-init"></span><span class="yj-eye-arrow"></span></span>`
      el.addEventListener('click', () => jumpTo(p.id))
      layer.appendChild(el)
      e = { id: p.id, name: p.name, el, x: null, y: null, state: '', sig: '' }
      eyes.set(p.id, e)
    }
    const sig = `${p.name}|${p.colorIdx}`
    if (e.sig !== sig) {
      e.sig = sig
      e.name = p.name
      e.el.setAttribute('style', userStyle(p))
      e.el.querySelector('.yj-eye-name').textContent = p.name
      e.el.querySelector('.yj-eye-init').textContent = initialOf(p.name)
      e.el.dataset.tip = t('eyes.viewingHere', { name: p.name })
    }
    return e
  }
  d.add(() => eyes.forEach((e) => e.el.remove()))
  const drop = (id) => {
    eyes.get(id)?.el.remove()
    eyes.delete(id)
  }
  // 走了的人：小眼睛元素和记录一起删掉
  d.on('peer:leave', ({ id }) => drop(id))

  function jumpTo(id) {
    const p = store.peers.get(id)
    const sc = adapter.scroller()
    if (!p?.view || !sc) return
    const y = adapter.viewToY(p.view)
    if (y == null) return
    const r = sc.getBoundingClientRect()
    sc.scrollTo({ top: sc.scrollTop + (y - (r.top + r.height / 2)), behavior: 'smooth' })
  }

  // 对方在「晃」光标（发送端判断的）：眼睛也跟着脉冲一下，他的光标不在我视口里时也看得到「他在指东西」
  const pointing = new Map()
  d.on('peer:cursor', ({ id, shake }) => shake && pointing.set(id, performance.now() + 1800))

  const lerp = (a, b, k) => (a == null ? b : a + (b - a) * k)

  d.frame(() => {
    const mine = adapter.sessionId()
    const sc = adapter.scroller()
    const col = adapter.column()
    const sr = sc?.getBoundingClientRect()
    if (host.mobile || !mine || !sc || !col || !sr || !sr.width) {
      for (const e of eyes.values()) {
        e.el.classList.add('is-gone')
        e.x = null
      }
      return
    }
    const cr = col.getBoundingClientRect()
    const mobile = host.mobile
    // 眼睛排在消息正文右边的空白里；空白不够（窄屏、手机）就贴消息区右边缘，让开滚动条
    const content = col.querySelector('[data-msg-id]')?.getBoundingClientRect() || cr
    const rightEdge = mobile ? sr.right - 8 : Math.min(content.right + 80, sr.right - 74)
    // 右侧空白的左界：眼睛（贴边的那种）不越过它压到消息正文上
    const gutterLeft = mobile ? -Infinity : content.right + 6
    // 底边让开输入框上沿的「也在这个会话里」
    const nb = host.root.querySelector('.yj-pr-notice.is-on')?.getBoundingClientRect()
    const bottom = nb && nb.width ? Math.min(sr.bottom, nb.top - 2) : sr.bottom

    const groups = { up: [], down: [], in: [] }
    const seen = new Set()
    for (const p of store.list()) {
      if (p.loc?.kind !== 'session' || p.loc.sessionId !== mine || !p.view || p.view.sessionId !== mine) continue
      const y = adapter.viewToY(p.view)
      if (y == null) continue
      seen.add(p.id)
      const e = eyeFor(p)
      const state = y < sr.top + EDGE ? 'up' : y > bottom - EDGE ? 'down' : 'in'
      groups[state].push({ p, e, y })
    }
    for (const [id, e] of eyes) {
      if (!store.peers.has(id)) {
        drop(id)
        continue
      }
      if (!seen.has(id)) {
        e.el.classList.add('is-gone')
        e.x = null
      }
    }

    const place = (e, state, tx, ty) => {
      e.el.classList.remove('is-gone')
      if (e.state !== state) {
        e.el.dataset.state = state
        e.el.querySelector('.yj-eye-arrow').innerHTML = state === 'up' ? icon('arrowUp') : state === 'down' ? icon('arrowDown') : ''
        e.state = state
      }
      const jump = e.x == null
      e.x = jump ? tx : lerp(e.x, tx, 0.3)
      e.y = jump ? ty : lerp(e.y, ty, 0.3)
      e.el.style.transform = `translate(${Math.round(e.x)}px, ${Math.round(e.y)}px)`
      const pt = (pointing.get(e.id) || 0) > performance.now()
      if (pt !== e.el.classList.contains('is-pointing')) {
        e.el.classList.toggle('is-pointing', pt)
        e.el.dataset.tip = pt ? t('eyes.pointing', { name: e.name }) : t('eyes.viewingHere', { name: e.name })
      }
    }

    // 眼睛要待在右侧空白里：整名放不下就只留首字（悬停看全名），并排放不下就竖着叠
    const room = rightEdge - gutterLeft
    // 贴边的那几个可以往右多用一点空白（宽屏上整名并排放得下），但不进右边启动器那一列
    const pinRight = mobile ? rightEdge : Math.max(rightEdge, Math.min(content.right + 170, sr.right - 74))
    const pinRoom = pinRight - gutterLeft
    const setCompact = (list, on) => list.forEach(({ e }) => e.el.classList.toggle('is-compact', on))
    const rowWidth = (list) => list.reduce((s, { e }) => s + e.el.offsetWidth, 0) + 6 * Math.max(0, list.length - 1)
    const fit = (list) => {
      setCompact(list, false)
      if (rowWidth(list) <= pinRoom) return 'row'
      setCompact(list, true)
      return rowWidth(list) <= pinRoom ? 'row' : 'col'
    }

    // 上方、下方的几个：并排（从右往左）或竖着叠，按离我视口的远近排
    for (const [state, list] of [
      ['up', groups.up.sort((a, b) => b.y - a.y)],
      ['down', groups.down.sort((a, b) => a.y - b.y)],
    ]) {
      const mode = fit(list)
      let x = pinRight
      let off = 0
      for (const { e } of list) {
        const w = e.el.offsetWidth
        const h = e.el.offsetHeight
        if (mode === 'row') {
          x -= w
          place(e, state, x, state === 'up' ? sr.top + EDGE : bottom - EDGE - h)
          x -= 6
        } else {
          place(e, state, pinRight - w, state === 'up' ? sr.top + EDGE + off : bottom - EDGE - h - off)
          off += h + 4
        }
      }
    }
    // 视口里的：停在对应高度，彼此挤开不重叠
    const inside = groups.in.sort((a, b) => a.y - b.y)
    let lastBottom = -Infinity
    for (const item of inside) {
      const { e, y } = item
      setCompact([item], false)
      if (e.el.offsetWidth > room) setCompact([item], true)
      const w = e.el.offsetWidth
      const h = e.el.offsetHeight
      let top = Math.max(y - h / 2, lastBottom + 4)
      top = Math.min(Math.max(top, sr.top + EDGE), bottom - EDGE - h)
      lastBottom = top + h
      place(e, 'in', rightEdge - w, top)
    }
  })

  return { unmount: () => d.dispose() }
}
