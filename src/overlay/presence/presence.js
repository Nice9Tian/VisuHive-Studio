// 在场：谁在哪。
//  - 会话列表：别人正在看的会话项右侧浮一个彩色小气泡（首字），换会话时气泡滑过去
//  - 会话标题栏右侧：正在看这个会话的人的头像
//  - 和我在同一个会话时：输入框上方一条「小王 也在这个会话里」
//  - 会话标题栏上的「n人在线」按钮（点开是名单）；文件面板里的人（填进别的模块留出的 data-slot="presence:*"）
import css from './presence.css?inline'
import { joinList, t } from '../../i18n/index.js'
import { createDisposer } from '../core/dispose.js'
import { avatarEl, stackEl, userStyle } from '../ui/avatar.js'
import { h, fill, raw } from '../ui/dom.js'
import { icon } from '../ui/icons.js'

const BUBBLE = 18
// 同一个会话上的几个气泡错开 85% 宽度：只压住圆边，不压首字
const BUBBLE_STEP = BUBBLE * 0.85

export function mountPresence(ctx) {
  const { host, store, adapter, bus } = ctx
  const d = createDisposer(ctx)
  d.style(css)
  const layer = host.layers.presence

  // ---- 会话列表上的气泡：每人一个，位置逐帧追到目标（换会话时会滑过去） ----
  const bubbles = new Map()
  const bubbleFor = (p) => {
    let b = bubbles.get(p.id)
    if (!b) {
      const el = document.createElement('div')
      el.className = 'yj-pr-bubble'
      layer.appendChild(el)
      b = { el, x: null, y: null, sid: null, lastTx: null, lastTy: null, gliding: false, sig: '' }
      bubbles.set(p.id, b)
    }
    const sig = `${p.name}|${p.colorIdx}`
    if (b.sig !== sig) {
      b.sig = sig
      fill(b.el, avatarEl(p, BUBBLE, t('presence.viewing', { name: p.name })))
    }
    return b
  }
  d.add(() => bubbles.forEach((b) => b.el.remove()))

  // ---- 标题栏头像 ----
  const head = h('div', { class: 'yj-pr-head' })
  const headItem = ctx.topbar.register({ key: 'here', order: 30, el: head })
  d.add(() => headItem.remove())
  // ---- 「也在这个会话里」 ----
  const notice = d.el(Object.assign(document.createElement('div'), { className: 'yj-pr-notice yj-glass' }), layer)
  let noticeIds = ''

  // ---- 标题栏上的「n人在线」+ 名单弹层（不再占启动器的位置） ----
  const pop = d.el(Object.assign(document.createElement('div'), { className: 'yj-pr-pop yj-glass' }), host.layers.dock)
  pop.hidden = true
  const online = h('button', { class: 'yj-top-btn yj-pr-online', type: 'button' })
  const onlineItem = ctx.topbar.register({ key: 'online', order: 20, el: online })
  d.add(() => onlineItem.remove())
  d.listen(online, 'click', () => togglePop())

  const where = (p) => {
    if (p.loc?.kind === 'session') return t('presence.whereSession', { title: adapter.sessionTitle(p.loc.sessionId) })
    if (p.loc?.kind === 'files') return t('presence.whereFiles', { path: p.loc.path.replace(/^~\/yujian-studio-projects\//, '') })
    return t('presence.justJoined')
  }
  function myWhere() {
    const tool = adapter.activeTool?.() || 'opencode'
    if (tool === 'promptcut') return t('presence.myWherePromptCut')
    if (tool === 'canvas') return t('presence.myWhereCanvas')
    const sid = adapter.sessionId()
    return sid ? t('presence.whereSession', { title: adapter.sessionTitle(sid) }) : t('presence.myWhereWorkspace')
  }
  function renderPop() {
    const me = store.me
    const others = store.list()
    fill(
      pop,
      h('div', { class: 'yj-pr-pop-title' }, t('presence.popTitle', { n: others.length + (me ? 1 : 0) })),
      me
        ? h('div', { class: 'yj-pr-row is-me' }, avatarEl(me, 24), h('div', null, h('div', { class: 'yj-pr-name' }, me.name, h('span', null, t('common.meTag'))), h('div', { class: 'yj-pr-where' }, myWhere())))
        : null,
      others.map((p) => {
        const go = p.loc?.kind === 'session' ? p.loc.sessionId : ''
        return h(
          'button',
          { class: 'yj-pr-row', dataset: { go } },
          avatarEl(p, 24),
          h('div', null, h('div', { class: 'yj-pr-name' }, p.name), h('div', { class: 'yj-pr-where' }, where(p))),
          go ? h('span', { class: 'yj-pr-go' }, t('presence.goSee')) : null,
        )
      }),
    )
  }
  function togglePop(force) {
    pop.hidden = force === undefined ? !pop.hidden : !force
    online.classList.toggle('is-active', !pop.hidden)
    if (!pop.hidden) renderPop()
  }
  d.listen(pop, 'click', (e) => {
    const id = e.target.closest('[data-go]')?.dataset.go
    if (id) {
      adapter.openSession(id)
      togglePop(false)
    }
  })
  d.listen(document, 'pointerdown', (e) => {
    if (pop.hidden) return
    if (e.composedPath().includes(pop) || e.composedPath().includes(online)) return
    if (e.target instanceof Element && e.target.closest('[data-mobile-online-trigger]')) return
    togglePop(false)
  })
  d.on('presence:toggle-pop', () => togglePop())

  // 总在线人数（含我），和名单弹层一致；头像只在「这个会话里」那一组出现，这里只放图标和数字
  function renderOnline() {
    const all = [store.me, ...store.list()].filter(Boolean)
    fill(online, raw(icon('people')), h('span', { class: 'yj-pr-online-n' }, all.length), h('span', { class: 'yj-pr-online-l yj-top-label' }, t('presence.onlineLabel')))
    online.dataset.tip = t('presence.onlineTip', {
      n: all.length,
      names: joinList(all.map((p) => (p === store.me ? `${p.name}${t('common.meTag')}` : p.name))),
    })
  }

  // ---- 内容（位置在逐帧里算） ----
  function rebuild() {
    const mine = adapter.sessionId()
    const here = mine ? store.inSession(mine) : []
    fill(head, here.length ? stackEl(here, 24, 4, (p) => t('presence.viewingThisSession', { name: p.name })) : null)
    head.hidden = !here.length
    const ids = here.map((p) => p.id).join(',')
    if (here.length) {
      const sep = joinList(['a', 'b']).slice(1, -1)
      const names = here.flatMap((p, i) => [i ? sep : null, h('b', { class: 'u', style: userStyle(p) }, p.name)])
      fill(
        notice,
        stackEl(here, 18, 3),
        h('span', { class: 'yj-pr-notice-text' }, names, t('presence.alsoInSession')),
        h('span', { class: 'yj-pr-notice-sub' }, t('presence.multiPromptWarn', { n: here.length + 1 })),
      )
      if (ids !== noticeIds) {
        notice.classList.remove('is-new')
        void notice.offsetWidth
        notice.classList.add('is-new')
      }
    }
    notice.classList.toggle('is-on', here.length > 0)
    noticeIds = ids
    // 走了的人的气泡收掉
    for (const [id, b] of bubbles) {
      const p = store.peers.get(id)
      if (!p || p.loc?.kind !== 'session') {
        b.el.remove()
        bubbles.delete(id)
      }
    }
    renderOnline()
    const all = [store.me, ...store.list()].filter(Boolean)
    bus.emit('presence:summary', {
      total: all.length,
      hereNames: here.map((p) => p.name),
      here,
    })
    if (!pop.hidden) renderPop()
  }
  d.on('peers:changed', rebuild)
  d.on('me:changed', rebuild)
  d.add(adapter.onSessionChange(rebuild))
  if (adapter.onToolChange) d.add(adapter.onToolChange(rebuild))
  rebuild()

  // ---- 填别的模块留的槽（文件面板、启动器的文件按钮） ----
  const slotSig = new WeakMap()
  function fillSlots() {
    const inFiles = store.inFiles()
    for (const slot of host.root.querySelectorAll('[data-slot^="presence:"]')) {
      const kind = slot.dataset.slot
      const path = slot.dataset.path
      let list = []
      let make = null
      if (kind === 'presence:files-entry') {
        list = inFiles
        make = () => stackEl(list, 15, 2, (p) => t('presence.inFilesPanel', { name: p.name }))
      } else if (kind === 'presence:files-here') {
        list = inFiles.filter((p) => p.loc.path === path)
        make = () => [stackEl(list, 18, 3, (p) => t('presence.alsoInFolder', { name: p.name })), h('span', { class: 'yj-pr-here' }, t('presence.alsoHere', { names: joinList(list.map((p) => p.name)) }))]
      } else if (kind === 'presence:files-row') {
        list = inFiles.filter((p) => p.loc.path === path || p.loc.path.startsWith(`${path}/`))
        make = () => stackEl(list, 16, 2, (p) => t('presence.inPath', { name: p.name, path: p.loc.path.split('/').slice(-2).join('/') }))
      } else continue
      const sig = list.map((p) => `${p.id}|${p.name}|${p.colorIdx}`).join()
      if (slotSig.get(slot) !== sig) {
        slotSig.set(slot, sig)
        fill(slot, list.length ? make() : null)
        slot.classList.toggle('yj-pr-slot', list.length > 0)
      }
    }
  }
  d.add(() => {
    for (const slot of host.root.querySelectorAll('[data-slot^="presence:"]')) {
      slot.replaceChildren()
      slot.classList.remove('yj-pr-slot')
    }
  })

  // ---- 逐帧：把气泡、头像、提示摆到 OpenCode 页面对应的位置上 ----
  const lerp = (a, b, k) => (a == null ? b : a + (b - a) * k)
  d.frame(() => {
    const sb = adapter.sidebar()?.getBoundingClientRect()
    const items = new Map(adapter.sessionItems().map((it) => [it.id, it.el.getBoundingClientRect()]))
    const counts = new Map()
    for (const p of store.list()) {
      if (p.loc?.kind !== 'session') continue
      const r = items.get(p.loc.sessionId)
      if (!r || !sb || !sb.width) {
        const b = bubbles.get(p.id)
        if (b) {
          b.el.classList.add('is-hidden')
          b.x = null
          b.sid = null
          b.gliding = false
        }
        continue
      }
      const b = bubbleFor(p)
      const sid = p.loc.sessionId
      const i = counts.get(sid) || 0
      counts.set(sid, i + 1)
      const tx = r.right - 8 - BUBBLE - i * BUBBLE_STEP
      const ty = r.top + r.height / 2 - BUBBLE / 2
      const visible = sb && sb.width > 0 && sb.right > 4 && r.top >= sb.top - 4 && r.bottom <= sb.bottom + 4
      if (b.x == null || Math.abs(tx - b.x) > 400) {
        b.x = tx
        b.y = ty
        b.gliding = false
      } else if (b.sid !== sid) {
        // 换会话时平滑滑过去
        b.gliding = true
        b.x = lerp(b.x, tx, 0.16)
        b.y = lerp(b.y, ty, 0.16)
      } else {
        // 同一会话内（滚动列表或拖拽调宽）：1:1 立即叠加目标位移，零拖影
        if (b.lastTx != null && b.lastTy != null) {
          b.x += tx - b.lastTx
          b.y += ty - b.lastTy
        }
        if (b.gliding) {
          b.x = lerp(b.x, tx, 0.16)
          b.y = lerp(b.y, ty, 0.16)
          if (Math.abs(tx - b.x) < 0.5 && Math.abs(ty - b.y) < 0.5) {
            b.x = tx
            b.y = ty
            b.gliding = false
          }
        } else {
          b.x = tx
          b.y = ty
        }
      }
      b.sid = sid
      b.lastTx = tx
      b.lastTy = ty
      b.el.style.transform = `translate(${b.x}px, ${b.y}px)`
      b.el.style.zIndex = 10 - i
      b.el.classList.toggle('is-hidden', !visible)
    }


    const comp = adapter.composer()?.getBoundingClientRect()
    if (comp && comp.width) {
      notice.style.visibility = ''
      // 贴在输入框上沿（压住输入框 1px 描边，看起来是一体的）；和启动器在同一行时（手机上）让开它
      const inset = host.mobile ? 8 : 14
      const top = comp.top - notice.offsetHeight + 1
      const lr = ctx.launcher.rect()
      const avoid = lr && lr.bottom > top && lr.top < top + notice.offsetHeight ? lr.left - 8 : innerWidth
      notice.style.maxWidth = `${Math.min(comp.right - inset, avoid) - comp.left - inset}px`
      notice.style.transform = `translate(${comp.left + inset}px, ${top}px)`
    } else {
      notice.style.visibility = 'hidden'
    }
    if (!pop.hidden) {
      if (host.mobile) {
        const pw = pop.offsetWidth
        const x = Math.max(8, Math.round((innerWidth - pw) / 2))
        pop.style.transform = `translate(${x}px, 64px)`
      } else {
        // 从按钮下方展开，右边和按钮对齐
        const br = online.getBoundingClientRect()
        const pw = pop.offsetWidth
        const x = Math.max(8, Math.min(innerWidth - pw - 8, br.right - pw))
        pop.style.transform = `translate(${x}px, ${br.bottom + 6}px)`
      }
    }
    fillSlots()
  })

  return { unmount: () => d.dispose() }
}
