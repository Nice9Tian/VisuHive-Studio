// 事件总线：假用户的数据（demo/）和以后服务器推来的数据都从这里进；
// 本机要发出去的东西以 local:* 发到这里，以后由连接层转给服务器。
//
// 进来的事件（服务器 → 各模块）：
//   peer:join      { id, name, colorIdx }
//   peer:leave     { id }
//   peer:location  { id, loc: { kind: 'session', sessionId } | { kind: 'files', path } }
//   peer:view      { id, sessionId, msgId, pct }            视图位置：消息 id + 消息内百分比
//   peer:cursor    { id, sessionId, anchor, shake }          光标：锚点（见 adapter.resolveAnchor）
//   chat:message   { id, from, text, ts, to, system?, seen? }   to: { kind:'channel', board, channel } | { kind:'dm', user }
//   chat:boards    { boards: [{ id, name, members: '*' | [id], channels: [{ id, name, topic }] }] }
//   chat:directory { users: [{ id, name, colorIdx, lastSeen }] }   所有登记过的昵称（含不在线的）
// 发出去的事件（各模块 → 服务器）：local:location / local:view / local:cursor / local:chat
// 本机内部：peers:changed、me:changed、features:changed、config:changed
import { sanitizeInbound } from './validate.js'

// 进来的事件（peer:*、chat:message）先经 validate.js 校验，不合规的丢掉，各模块收不到。
export function createBus() {
  const handlers = new Map()
  return {
    on(type, fn) {
      if (!handlers.has(type)) handlers.set(type, new Set())
      handlers.get(type).add(fn)
      return () => handlers.get(type)?.delete(fn)
    },
    emit(type, payload) {
      payload = sanitizeInbound(type, payload)
      if (payload === null) return
      for (const fn of [...(handlers.get(type) || [])]) {
        try {
          fn(payload)
        } catch (e) {
          console.error(`[yj] handler error for ${type}`, e)
        }
      }
    },
  }
}
