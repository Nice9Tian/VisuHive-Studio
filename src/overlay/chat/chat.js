// 聊天：类 Discord，几个人互相留言（不发给 AI）。
//  左栏：聊天板和它的频道（现在只有「公共」板，所有人默认都在）；下面是「私信」。
//  右边：当前频道 / 私信对话；点「私信」本身是通讯录（所有登记过的昵称，在线的在前），点一个人开始私信。
//  关着时来新消息：启动器上记未读总数（红色），并冒一个几秒的小预览；左栏各频道、私信各自记未读。
//
// 以后的「小组聊天板」（前端、后端……只含部分人）留了口子：
//  - 数据：服务器发 chat:boards，每个 board 是 { id, name, members: '*' | [id...], channels }；
//    小组板 members 是成员 id 列表，服务器只把它发给成员、只把它的消息转给成员。
//  - 界面：左栏按 boards 逐个渲染（板名 + 频道），多一个板不用改结构；底部「小组聊天板 · 以后」是占位入口。
//  - 地址：消息的 to = { kind:'channel', board, channel } 已经带了 board，小组板的消息天然分开。
import css from './chat.css?inline'
import { getIntlLocale, t } from '../../i18n/index.js'
import { createDisposer } from '../core/dispose.js'
import { avatarEl, userStyle } from '../ui/avatar.js'
import { h, fill, raw } from '../ui/dom.js'
import { icon } from '../ui/icons.js'

const hhmm = (ts) => new Date(ts).toLocaleTimeString(getIntlLocale(), { hour: '2-digit', minute: '2-digit', hour12: false })
const dayTime = (ts) => {
  const d = new Date(ts)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) return hhmm(ts)
  const y = new Date(today - 86400_000)
  if (d.toDateString() === y.toDateString()) return t('common.yesterdayAt', { time: hhmm(ts) })
  const datePart = new Intl.DateTimeFormat(getIntlLocale(), { month: 'short', day: 'numeric' }).format(d)
  return `${datePart} ${hhmm(ts)}`
}
const ago = (ts) => {
  if (!ts) return t('chat.longAgo')
  const m = Math.round((Date.now() - ts) / 60000)
  if (m < 60) return t('chat.seenMinutesAgo', { n: Math.max(1, m) })
  if (m < 60 * 24) return t('chat.seenHoursAgo', { n: Math.round(m / 60) })
  return t('chat.seenDaysAgo', { n: Math.round(m / 60 / 24) })
}
const ic = (name, cls) => raw(icon(name, cls))

// Default board before the server sends chat:boards
export const DEFAULT_BOARDS = [
  {
    id: 'public',
    name: t('chat.board.publicName'),
    members: '*',
    note: t('chat.board.publicNote'),
    channels: [
      { id: 'lobby', name: t('chat.ch.lobby'), topic: t('chat.ch.lobbyTopic') },
      { id: 'help', name: t('chat.ch.help'), topic: t('chat.ch.helpTopic') },
      { id: 'random', name: t('chat.ch.random'), topic: t('chat.ch.randomTopic') },
    ],
  },
]

const LOBBY = { kind: 'channel', board: 'public', channel: 'lobby' }
const keyOf = (v) => (v.kind === 'dm' ? `dm:${v.user}` : v.kind === 'channel' ? `ch:${v.board}/${v.channel}` : 'people')

export function mountChat(ctx) {
  const { bus, store, adapter } = ctx
  const d = createDisposer(ctx)
  d.style(css)

  let boards = DEFAULT_BOARDS
  const directory = new Map() // 登记过的人（含不在线的）
  const convs = new Map() // 会话 key → 消息
  const unread = new Map() // 会话 key → 未读数
  const dmOrder = [] // 有过私信的人，最近的在前
  let view = { ...LOBBY }
  let search = ''
  let mobileStep = 'list' // 移动端两步导航：'list'（频道/私信列表）↔ 'thread'（对话详情）

  const win = ctx.windows.create({
    key: 'chat',
    title: t('chat.title'),
    iconName: 'chat',
    order: 1,
    dockWeight: 1,
    minW: 300,
    minH: 260,
    // 默认在右侧、输入框上方，不挡输入框和发送按钮
    defaultRect: () => {
      const top = adapter.composer()?.getBoundingClientRect().top || innerHeight - 140
      const h = Math.max(300, Math.min(500, top - 12 - 64))
      return { w: 580, h, x: innerWidth - 84 - 580, y: top - 12 - h }
    },
  })
  d.add(() => win.destroy())
  const item = ctx.launcher.register({ key: 'chat', order: 20, iconName: 'chat', label: t('chat.title'), onClick: () => win.toggle() })
  d.add(() => item.remove())

  // ---- 骨架：左栏、消息区、通讯录、输入框（输入框常驻，换频道不丢正在打的字） ----
  const side = h('nav', { class: 'yj-ch-side' })
  const list = h('div', { class: 'yj-ch-list' })
  const peopleSearch = h('input', { class: 'yj-input yj-ch-search', placeholder: t('chat.searchPlaceholder'), maxlength: 24 })
  const peopleList = h('div', { class: 'yj-ch-plist' })
  const people = h('div', { class: 'yj-ch-people' }, h('div', { class: 'yj-ch-people-head' }, ic('search', 'yj-ch-search-ic'), peopleSearch), peopleList)
  const input = h('input', { class: 'yj-input', maxlength: 500 })
  const form = h('form', { class: 'yj-ch-form' }, input, h('button', { class: 'yj-btn yj-ibtn', type: 'submit', 'data-tip': t('chat.sendTip') }, ic('enter')))
  const main = h('div', { class: 'yj-ch-main' }, list, people, form)
  const chWrap = h('div', { class: 'yj-ch', 'data-mobile-step': mobileStep }, side, main)
  win.body.append(chWrap)

  // Mobile chat detail back button
  const mobBackBtn = h('button', { class: 'yj-btn yj-ibtn yj-ch-mob-back', type: 'button', 'aria-label': t('chat.backToChannels'), title: t('shell.backToList') }, ic('back'))
  const winBar = win.el.querySelector('.yj-win-bar')
  if (winBar) winBar.insertBefore(mobBackBtn, winBar.firstChild)

  function setMobileStep(next) {
    mobileStep = next
    chWrap.dataset.mobileStep = next
    win.el.classList.toggle('is-mobile-list', next === 'list')
    win.el.classList.toggle('is-mobile-thread', next === 'thread')
    renderHead()
  }
  d.listen(mobBackBtn, 'click', () => setMobileStep('list'))

  const personOf = (id) => (id === 'me' ? store.me : store.peers.get(id) || directory.get(id) || null)
  const online = (id) => store.peers.has(id)
  const boardOf = (id) => boards.find((b) => b.id === id)
  const channelOf = (v) => boardOf(v.board)?.channels.find((c) => c.id === v.channel)
  const convKey = (m) => (m.to.kind === 'dm' ? `dm:${m.from === 'me' ? m.to.user : m.from}` : keyOf(m.to))
  const isHere = (k) => win.isVisible() && keyOf(view) === k
  const totalUnread = () => [...unread.values()].reduce((a, b) => a + b, 0)
  const dmUnread = () => [...unread].filter(([k]) => k.startsWith('dm:')).reduce((a, [, n]) => a + n, 0)

  // ---- 左栏 ----
  const count = (n, cls = '') => (n ? h('span', { class: `yj-ch-count ${cls}` }, n > 99 ? '99+' : n) : null)
  function navBtn(v, children, n, extra = {}) {
    const k = keyOf(v)
    const on = keyOf(view) === k
    return h('button', { class: `yj-ch-nav${on ? ' is-on' : ''}${n ? ' is-unread' : ''}`, type: 'button', 'data-key': k, ...extra }, children, count(n, v.kind === 'channel' ? '' : 'is-red'))
  }
  const onlineDot = (id) => h('i', { class: `yj-ch-presence${online(id) ? ' is-on' : ''}` })
  function renderSide() {
    fill(
      side,
      boards.map((b) =>
        h(
          'div',
          { class: 'yj-ch-group' },
          h(
            'div',
            {
              class: 'yj-ch-board',
              'data-tip': b.members === '*' ? t('chat.board.publicTip') : t('chat.board.privateTip', { n: b.members.length }),
            },
            b.members === '*' ? null : ic('lock', 'yj-ch-lock'),
            h('b', null, b.name),
            h('span', null, b.note || (b.members === '*' ? t('chat.board.everyone') : t('chat.board.peopleCount', { n: b.members.length }))),
          ),
          b.channels.map((c) => {
            const v = { kind: 'channel', board: b.id, channel: c.id }
            return navBtn(v, [h('span', { class: 'yj-ch-badge-ic' }, ic('hash', 'yj-ch-hash')), h('span', { class: 'yj-ch-nav-name' }, c.name)], unread.get(keyOf(v)) || 0)
          }),
        ),
      ),
      h(
        'div',
        { class: 'yj-ch-group is-dm' },
        navBtn({ kind: 'people' }, [h('span', { class: 'yj-ch-badge-ic' }, ic('mail', 'yj-ch-hash')), h('span', { class: 'yj-ch-nav-name' }, t('chat.dm'))], dmUnread(), { 'data-tip': t('chat.dmTip') }),
        dmOrder.map((id) => {
          const p = personOf(id)
          if (!p) return null
          const v = { kind: 'dm', user: id }
          return navBtn(v, [h('span', { class: 'yj-ch-avwrap' }, avatarEl(p, 18), onlineDot(id)), h('span', { class: 'yj-ch-nav-name' }, p.name)], unread.get(keyOf(v)) || 0)
        }),
      ),
      // 以后的小组聊天板：现在只是占位，不能点
      h('div', { class: 'yj-ch-future', 'data-tip': t('chat.futureGroupTip') }, ic('plus'), h('span', null, t('chat.futureGroup')), h('em', null, t('chat.futureTag'))),
    )
  }

  // ---- 右边：消息 ----
  function rowEl(m, prev) {
    if (m.system) return h('div', { class: 'yj-ch-sys' }, m.text, h('span', null, hhmm(m.ts)))
    const p = personOf(m.from) || { name: m.name || '?', colorIdx: m.colorIdx ?? 0 }
    const cont = prev && !prev.system && prev.from === m.from && m.ts - prev.ts < 120_000
    return h(
      'div',
      { class: `yj-ch-msg${cont ? ' is-cont' : ''}${m.from === 'me' ? ' is-me' : ''}` },
      cont ? null : h('div', { class: 'yj-ch-meta' }, h('i', { class: 'yj-ch-dot u', style: userStyle(p) }), h('b', null, p.name), h('span', null, dayTime(m.ts))),
      h('div', { class: 'yj-ch-text' }, m.text),
    )
  }
  function emptyEl() {
    if (view.kind === 'dm') {
      const p = personOf(view.user)
      return h('div', { class: 'yj-ch-empty' }, ic('mail'), h('p', null, t('chat.emptyDm', { name: p?.name || '?' }), h('br'), online(view.user) ? t('chat.peerOnline') : t('chat.peerOffline')))
    }
    const c = channelOf(view)
    return h('div', { class: 'yj-ch-empty' }, ic('hash'), h('p', null, t('chat.emptyChannel', { name: c?.name || '' }), h('br'), t('chat.channelNote')))
  }
  function renderList() {
    const msgs = convs.get(keyOf(view)) || []
    if (msgs.length) fill(list, msgs.map((m, i) => rowEl(m, msgs[i - 1])))
    else fill(list, emptyEl())
    list.scrollTop = list.scrollHeight
  }

  // ---- 右边：通讯录（点「私信」） ----
  function personRow(p) {
    const peer = store.peers.get(p.id)
    let where = ago(p.lastSeen)
    if (peer) where = peer.loc?.kind === 'session' ? t('chat.onlineWhereSession', { title: adapter.sessionTitle(peer.loc.sessionId) }) : peer.loc?.kind === 'files' ? t('chat.onlineWhereFiles') : t('chat.online')
    const n = unread.get(`dm:${p.id}`) || 0
    return h(
      'button',
      { class: `yj-ch-person${peer ? '' : ' is-off'}`, type: 'button', 'data-key': `dm:${p.id}` },
      h('span', { class: 'yj-ch-avwrap' }, avatarEl(p, 28), onlineDot(p.id)),
      h('span', { class: 'yj-ch-person-main' }, h('b', null, p.name), h('span', null, where)),
      n ? count(n, 'is-red') : h('span', { class: 'yj-ch-person-go' }, t('chat.dmStart')),
    )
  }
  function renderPeople() {
    const all = new Map(directory)
    for (const p of store.list()) if (!all.has(p.id)) all.set(p.id, { id: p.id, name: p.name, colorIdx: p.colorIdx })
    const q = search.trim()
    const ppl = [...all.values()].filter((p) => p.id !== 'me' && (!q || p.name.includes(q)))
    const intl = getIntlLocale()
    const on = ppl.filter((p) => online(p.id)).sort((a, b) => a.name.localeCompare(b.name, intl))
    const off = ppl.filter((p) => !online(p.id)).sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))
    fill(
      peopleList,
      on.length ? [h('div', { class: 'yj-ch-plabel' }, t('chat.onlineGroup', { n: on.length })), on.map(personRow)] : null,
      off.length ? [h('div', { class: 'yj-ch-plabel' }, t('chat.offlineGroup', { n: off.length })), off.map(personRow)] : null,
      !on.length && !off.length ? h('div', { class: 'yj-ch-empty' }, h('p', null, q ? t('chat.noMatch', { q }) : t('chat.noPeers'))) : null,
    )
  }

  // Header context
  function renderHead() {
    if (view.kind === 'people') return fill(win.extra, h('span', { class: 'yj-ch-where' }, ic('mail', 'yj-ch-hash'), h('b', null, t('chat.dm'))), h('span', { class: 'yj-ch-sub' }, t('chat.dmSubTitle')))
    if (view.kind === 'dm') {
      const p = personOf(view.user)
      return fill(win.extra, h('span', { class: 'yj-ch-where' }, p ? avatarEl(p, 18) : null, h('b', null, p?.name || '?')), h('span', { class: 'yj-ch-sub' }, t('chat.dmHeaderSub', { status: online(view.user) ? t('chat.online') : t('chat.offline') })))
    }
    const b = boardOf(view.board)
    const c = channelOf(view)
    fill(win.extra, h('span', { class: 'yj-ch-where' }, ic('hash', 'yj-ch-hash'), h('b', null, c?.name || '')), h('span', { class: 'yj-ch-sub' }, t('chat.chHeaderSub', { board: b?.name || '', topic: c?.topic || t('chat.notSentToAi') })))
  }

  function render() {
    const isPeople = view.kind === 'people'
    list.hidden = isPeople
    form.hidden = isPeople
    people.hidden = !isPeople
    renderSide()
    renderHead()
    if (isPeople) renderPeople()
    else {
      renderList()
      input.placeholder = view.kind === 'dm' ? t('chat.dmPlaceholder', { name: personOf(view.user)?.name || '' }) : t('chat.chPlaceholder', { name: channelOf(view)?.name || '' })
    }
  }

  function syncBadge() {
    const n = totalUnread()
    item.setBadge(n)
    bus.emit('chat:unread', n)
  }
  function go(v, { focus = true, enterThread = true } = {}) {
    view = v
    if (v.kind !== 'people') unread.delete(keyOf(v))
    if (enterThread) setMobileStep('thread')
    syncBadge()
    render()
    if (focus && !ctx.host.mobile) setTimeout(() => (v.kind === 'people' ? peopleSearch : input).focus(), 0)
  }
  const parseKey = (k) => {
    if (k === 'people') return { kind: 'people' }
    if (k.startsWith('dm:')) return { kind: 'dm', user: k.slice(3) }
    const [board, channel] = k.slice(3).split('/')
    return { kind: 'channel', board, channel }
  }

  function add(m) {
    const k = convKey(m)
    if (!convs.has(k)) convs.set(k, [])
    const arr = convs.get(k)
    if (m.id && arr.some((x) => x.id === m.id)) return
    arr.push(m)
    arr.sort((a, b) => a.ts - b.ts)
    if (arr.length > 200) arr.shift()
    if (k.startsWith('dm:')) {
      const id = k.slice(3)
      const i = dmOrder.indexOf(id)
      if (i >= 0) dmOrder.splice(i, 1)
      dmOrder.unshift(id)
    }
    if (m.from !== 'me' && !m.system && !m.seen && !isHere(k)) {
      unread.set(k, (unread.get(k) || 0) + 1)
      syncBadge()
      const p = personOf(m.from)
      if (p && !win.isVisible()) {
        const where = m.to.kind === 'dm' ? t('chat.dmLabel') : `#${channelOf(m.to)?.name || ''}`
        item.peek({ who: p, where, text: m.text, onClick: () => (go(parseKey(k), { focus: false }), win.open()) })
      }
    }
    render()
  }

  d.on('chat:message', (m) => add(m))
  d.on('chat:clear', () => {
    convs.clear()
    unread.clear()
    dmOrder.length = 0
    syncBadge()
    render()
  })
  d.on('chat:boards', ({ boards: b }) => {
    boards = b
    if (view.kind === 'channel' && !channelOf(view)) view = { kind: 'channel', board: b[0].id, channel: b[0].channels[0].id }
    render()
  })
  d.on('chat:directory', ({ users }) => {
    directory.clear()
    for (const u of users) directory.set(u.id, u)
    render()
  })
  // 已归档：聊天里「谁进了哪个会话」的系统提示，默认不发（会刷屏），config.chatJoinNotices = true 时恢复
  const lastLoc = new Map()
  d.on('peer:location', ({ id, loc }) => {
    const p = store.peers.get(id)
    const prev = lastLoc.get(id)
    lastLoc.set(id, loc)
    if (!ctx.config.get('chatJoinNotices')) return
    if (!p || loc.kind !== 'session' || !prev || (prev.kind === 'session' && prev.sessionId === loc.sessionId)) return
    add({ system: true, to: LOBBY, text: t('chat.enteredSession', { name: p.name, title: adapter.sessionTitle(loc.sessionId) }), ts: Date.now() })
  })
  // 在线状态变了：左栏的在线点、通讯录、私信标题跟着变
  d.on('peers:changed', () => {
    renderSide()
    renderHead()
    if (view.kind === 'people') renderPeople()
  })
  d.on('me:changed', render)
  d.on('chat:open', (v) => {
    if (v?.kind) go(v, { focus: false, enterThread: true })
    else setMobileStep('list')
    win.open()
  })
  d.on('chat:toggle', () => {
    if (!win.isVisible()) setMobileStep('list')
    win.toggle()
  })
  d.add(win.onChange(() => bus.emit('chat:state', { open: win.isVisible() })))
  setMobileStep('list')

  d.listen(side, 'click', (e) => {
    const k = e.target.closest('[data-key]')?.dataset.key
    if (k) go(parseKey(k))
  })
  d.listen(peopleList, 'click', (e) => {
    const k = e.target.closest('[data-key]')?.dataset.key
    if (k) go(parseKey(k))
  })
  d.listen(peopleSearch, 'input', () => {
    search = peopleSearch.value
    renderPeople()
  })

  d.add(
    win.onChange(() => {
      item.setActive(win.isVisible())
      if (win.isVisible()) {
        item.hidePeek()
        if (view.kind !== 'people') unread.delete(keyOf(view))
        syncBadge()
        render()
        if (!ctx.host.mobile) setTimeout(() => input.focus(), 0)
      }
    }),
  )

  d.listen(form, 'submit', (e) => {
    e.preventDefault()
    const text = input.value.trim()
    if (!text || !store.me || view.kind === 'people') return
    input.value = ''
    const to = view.kind === 'dm' ? { kind: 'dm', user: view.user } : { kind: 'channel', board: view.board, channel: view.channel }
    const m = { id: `m${Date.now()}`, from: 'me', text, ts: Date.now(), to }
    add(m)
    bus.emit('local:chat', m)
  })

  render()
  return { unmount: () => d.dispose(), win, open: (v) => (go(v, { focus: false }), win.open()) }
}
