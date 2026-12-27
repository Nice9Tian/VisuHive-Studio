// 进来的事件（以后来自服务器，等于来自任何一个能连上的人）在进总线前统一校验、规范化。
// 不合规的直接丢掉：各模块拿到的 id 一定是 [\w-]{1,64}，colorIdx 一定是色表范围内的整数，
// 坐标、百分比一定是有限数并夹在范围里。这样选择器、属性、颜色都不会被外部数据带歪。
import { PALETTE } from './palette.js'

const ID_RE = /^[\w-]{1,64}$/
const REGIONS = new Set(['msg', 'session', 'sidebar', 'header', 'composer', 'page'])
// 去掉控制字符（含换行以外的不可见字符）
const CTRL_RE = /[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g

export const isId = (v) => typeof v === 'string' && ID_RE.test(v)
const str = (v, max) => (typeof v === 'string' ? v.replace(CTRL_RE, '').trim().slice(0, max) : null)
const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null)
const color = (v) => (Number.isInteger(v) ? ((v % PALETTE.length) + PALETTE.length) % PALETTE.length : null)

function loc(l) {
  if (!l || typeof l !== 'object') return null
  if (l.kind === 'session') return isId(l.sessionId) ? { kind: 'session', sessionId: l.sessionId } : null
  if (l.kind === 'files') {
    const path = str(l.path, 512)
    return path && path.startsWith('~') ? { kind: 'files', path } : null
  }
  return null
}

function anchor(a) {
  if (!a || typeof a !== 'object' || !REGIONS.has(a.region)) return null
  const fx = num(a.fx, -0.5, 1.5)
  const fy = num(a.fy, -0.5, 1.5)
  if (fx == null || fy == null) return null
  const out = { region: a.region, fx, fy }
  if (a.region === 'msg') {
    if (!isId(a.msgId)) return null
    out.msgId = a.msgId
  }
  if (a.region === 'session') {
    if (!isId(a.sessionId)) return null
    out.sessionId = a.sessionId
  }
  return out
}

// 聊天消息发到哪：频道 { kind:'channel', board, channel } 或私信 { kind:'dm', user }（user 是对方 id）。
// 没写 to 的旧消息算公共板的大厅。写了但不合规 → null（丢掉）。
const LOBBY = { kind: 'channel', board: 'public', channel: 'lobby' }
function address(to) {
  if (to == null) return LOBBY
  if (to.kind === 'channel') return isId(to.board) && isId(to.channel) ? { kind: 'channel', board: to.board, channel: to.channel } : null
  if (to.kind === 'dm') return isId(to.user) ? { kind: 'dm', user: to.user } : null
  return null
}

// 一个登记过的人（通讯录里的一项，可能不在线）
function person(u) {
  const name = str(u?.name, 24)
  const colorIdx = color(u?.colorIdx)
  return isId(u?.id) && name && colorIdx != null ? { id: u.id, name, colorIdx, lastSeen: num(u.lastSeen, 0, 8.64e15) } : null
}

// 聊天板：公共板 members:'*'（所有人）；以后的小组板 members 是成员 id 列表，只发给成员
function board(b) {
  const name = str(b?.name, 24)
  if (!isId(b?.id) || !name || !Array.isArray(b.channels)) return null
  const members = b.members === '*' ? '*' : Array.isArray(b.members) ? b.members.filter(isId).slice(0, 500) : null
  if (!members) return null
  const channels = b.channels
    .slice(0, 50)
    .map((c) => (isId(c?.id) && str(c.name, 24) ? { id: c.id, name: str(c.name, 24), topic: str(c.topic, 80) || '' } : null))
    .filter(Boolean)
  return channels.length ? { id: b.id, name, members, channels, note: str(b.note, 80) || '' } : null
}

// 返回规范化后的 payload；返回 null 表示丢掉。不在表里的事件类型原样放行（本机内部事件）。
const RULES = {
  // 通讯录：所有登记过的昵称（在线和不在线），私信列表从这里来
  'chat:directory'(p) {
    if (!Array.isArray(p?.users)) return null
    return { users: p.users.slice(0, 1000).map(person).filter(Boolean) }
  },
  // 我能看到的聊天板（服务器只发我是成员的那些）
  'chat:boards'(p) {
    if (!Array.isArray(p?.boards)) return null
    const boards = p.boards.slice(0, 50).map(board).filter(Boolean)
    return boards.length ? { boards } : null
  },
  'peer:join'(p) {
    const name = str(p?.name, 24)
    const colorIdx = color(p?.colorIdx)
    return isId(p?.id) && name && colorIdx != null ? { id: p.id, name, colorIdx } : null
  },
  'peer:leave': (p) => (isId(p?.id) ? { id: p.id } : null),
  'peer:location'(p) {
    const l = loc(p?.loc)
    return isId(p?.id) && l ? { id: p.id, loc: l } : null
  },
  'peer:view'(p) {
    const pct = num(p?.pct, 0, 1)
    return isId(p?.id) && isId(p?.sessionId) && isId(p?.msgId) && pct != null ? { id: p.id, sessionId: p.sessionId, msgId: p.msgId, pct } : null
  },
  'peer:cursor'(p) {
    const a = anchor(p?.anchor)
    return isId(p?.id) && isId(p?.sessionId) && a ? { id: p.id, sessionId: p.sessionId, anchor: a, shake: p.shake === true } : null
  },
  'chat:message'(m) {
    const text = str(m?.text, 500)
    const ts = num(m?.ts, 0, 8.64e15)
    if (!text || ts == null) return null
    const to = address(m.to)
    if (to === null) return null
    if (m.system === true) return { system: true, text, ts, to }
    if (!isId(m.from)) return null
    const out = { id: isId(m.id) ? m.id : `m${ts}`, from: m.from, text, ts, to }
    if (m.seen === true) out.seen = true // 服务器记着我已经读过（历史记录），不算未读
    const name = str(m.name, 24)
    const c = color(m.colorIdx)
    if (name) out.name = name
    if (c != null) out.colorIdx = c
    return out
  },
}

export function sanitizeInbound(type, payload) {
  const rule = RULES[type]
  if (!rule) return payload
  const out = rule(payload)
  if (!out) console.info(`[yj] dropped invalid ${type}`, payload)
  return out
}
