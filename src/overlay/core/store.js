// 在线的人：由 peer:* 事件维护。各模块只读它，变化时总线上发 peers:changed（同一帧合并成一次）。
export function createStore(bus) {
  const peers = new Map()
  let me = null
  let queued = false
  const changed = () => {
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      bus.emit('peers:changed')
    })
  }
  const upd = (id, patch) => {
    const p = peers.get(id)
    if (!p) return
    Object.assign(p, patch)
    changed()
  }
  bus.on('peer:join', (p) => {
    peers.set(p.id, { id: p.id, name: p.name, colorIdx: p.colorIdx, loc: null, view: null, joinedAt: Date.now() })
    changed()
  })
  bus.on('peer:leave', ({ id }) => {
    peers.delete(id)
    changed()
  })
  bus.on('peer:location', ({ id, loc }) => upd(id, { loc }))
  bus.on('peer:view', ({ id, sessionId, msgId, pct }) => {
    const p = peers.get(id)
    if (p) p.view = { sessionId, msgId, pct, at: performance.now() } // 视图位置变化频繁，不发 peers:changed
  })

  return {
    peers,
    get me() {
      return me
    },
    setMe(m) {
      me = m
      bus.emit('me:changed', m)
    },
    list() {
      return [...peers.values()]
    },
    inSession(sessionId) {
      return [...peers.values()].filter((p) => p.loc?.kind === 'session' && p.loc.sessionId === sessionId)
    },
    inFiles() {
      return [...peers.values()].filter((p) => p.loc?.kind === 'files')
    },
    takenColors() {
      return new Set([...peers.values()].map((p) => p.colorIdx))
    },
  }
}
