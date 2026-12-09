// 真实协作连接层：连接 collab-server（优先 WebSocket，失败自动降级 SSE + POST /send），
// 支持断线指数退避重连，并把服务端事件桥接到 ctx.bus / ctx.store。
import { assignColor } from './palette.js'

const DEFAULT_RETRY_BASE_MS = 1000
const DEFAULT_RETRY_MAX_MS = 15_000
const DEFAULT_WS_CONNECT_TIMEOUT_MS = 5000
const STATE_FETCH_TIMEOUT_MS = 1500

function resolveEndpoints(baseUrl) {
  const clean = String(baseUrl || '').trim().replace(/\/+$/, '')
  if (!clean) throw new Error('createCollabTransport requires a non-empty baseUrl')

  let httpBase
  let wsBase
  if (/^https?:\/\//i.test(clean)) {
    httpBase = clean
    wsBase = clean.replace(/^http/i, 'ws')
  } else {
    const loc = globalThis.location
    const origin = loc?.origin || 'http://localhost'
    const wsProto = (loc?.protocol || 'http:') === 'https:' ? 'wss:' : 'ws:'
    const host = loc?.host || 'localhost'
    const normalizedPath = clean.startsWith('/') ? clean : `/${clean}`
    httpBase = `${origin}${normalizedPath}`
    wsBase = `${wsProto}//${host}${normalizedPath}`
  }

  return {
    httpBase,
    wsBase,
    wsUrl: `${wsBase}/ws`,
    eventsUrl: `${httpBase}/events`,
    sendUrl: `${httpBase}/send`,
    stateUrl: `${httpBase}/state`,
  }
}

function normalizeOutboundLocation(payload) {
  const loc = payload && typeof payload === 'object' && 'loc' in payload ? payload.loc : payload
  if (!loc || typeof loc !== 'object') return null
  if (loc.kind === 'session' && typeof loc.sessionId === 'string' && loc.sessionId) {
    return { kind: 'session', sessionId: loc.sessionId }
  }
  if (loc.kind === 'files' && typeof loc.path === 'string' && loc.path.startsWith('~')) {
    return { kind: 'files', path: loc.path }
  }
  return null
}

// 兼容无浏览器 EventSource 环境（如 Node 测试）的轻量 fetch SSE 读取器
function createFetchSseStream(url, fetchImpl, { onWelcome, onMessage, onError }) {
  const ac = new AbortController()
  let closed = false

  ;(async () => {
    try {
      const res = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'text/event-stream' },
        credentials: 'same-origin',
        signal: ac.signal,
      })
      if (!res.ok || !res.body) {
        if (!closed) onError(new Error(`SSE HTTP ${res.status}`))
        return
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder('utf-8')
      let buffer = ''
      while (!closed) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let idx
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, idx)
          buffer = buffer.slice(idx + 2)
          let eventName = 'message'
          const dataLines = []
          for (const rawLine of block.split(/\r?\n/)) {
            if (!rawLine || rawLine.startsWith(':')) continue
            if (rawLine.startsWith('event:')) eventName = rawLine.slice(6).trim()
            else if (rawLine.startsWith('data:')) dataLines.push(rawLine.slice(5).trimStart())
          }
          if (!dataLines.length) continue
          const dataStr = dataLines.join('\n')
          if (eventName === 'welcome') onWelcome(dataStr)
          else onMessage(dataStr)
        }
      }
      if (!closed) onError(new Error('SSE stream ended'))
    } catch (err) {
      if (!closed && err?.name !== 'AbortError') onError(err)
    }
  })()

  return {
    close() {
      closed = true
      try {
        ac.abort()
      } catch {}
    },
  }
}

export function createCollabTransport(
  ctx,
  {
    baseUrl,
    WebSocketImpl = globalThis.WebSocket,
    EventSourceImpl = globalThis.EventSource,
    fetchImpl = globalThis.fetch,
    retryBaseMs = DEFAULT_RETRY_BASE_MS,
    retryMaxMs = DEFAULT_RETRY_MAX_MS,
    wsConnectTimeoutMs = DEFAULT_WS_CONNECT_TIMEOUT_MS,
  } = {},
) {
  const { bus, store, adapter } = ctx
  const urls = resolveEndpoints(baseUrl)
  const statusListeners = new Set()

  let status = 'offline'
  let destroyed = false
  let mode = typeof WebSocketImpl === 'function' ? 'ws' : 'sse'
  let ws = null
  let wsOpenTimer = 0
  let sse = null
  let sseClientId = null
  let retryTimer = 0
  let retryDelay = retryBaseMs
  let helloPayload = null
  let selfId = null
  let lastLocalLocation = null
  let wsEverOpened = false

  function setStatus(next) {
    if (status === next) return
    status = next
    for (const fn of [...statusListeners]) {
      try {
        fn(status)
      } catch {}
    }
    bus.emit('collab:status', { status })
  }

  function clearTimers() {
    if (wsOpenTimer) {
      clearTimeout(wsOpenTimer)
      wsOpenTimer = 0
    }
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = 0
    }
  }

  function closeActiveLink() {
    clearTimers()
    if (ws) {
      const sock = ws
      ws = null
      sock.onopen = null
      sock.onmessage = null
      sock.onerror = null
      sock.onclose = null
      try {
        sock.close()
      } catch {}
    }
    if (sse) {
      const stream = sse
      sse = null
      sseClientId = null
      try {
        stream.close()
      } catch {}
    }
  }

  function postSseMessage(type, payload) {
    if (!sseClientId || typeof fetchImpl !== 'function') return
    fetchImpl(urls.sendUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ clientId: sseClientId, type, payload }),
    }).catch(() => {})
  }

  function send(type, payload) {
    if (destroyed) return false
    if (ws && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify({ type, payload }))
        return true
      } catch {
        return false
      }
    }
    if (sse && sseClientId) {
      postSseMessage(type, payload)
      return true
    }
    return false
  }

  function sendHello() {
    if (!helloPayload) return
    send('hello', helloPayload)
  }

  function emitAdapterLocation() {
    if (!adapter) return
    const sid = adapter.sessionId?.()
    if (sid) {
      const loc = { kind: 'session', sessionId: sid }
      lastLocalLocation = loc
      send('local:location', { loc })
    }
  }

  function handleServerMessage(msg) {
    if (destroyed || !msg || typeof msg !== 'object') return
    const { type, payload } = msg

    if (type === 'welcome' && payload && typeof payload === 'object') {
      const { self, boards, directory, peers, locations, history } = payload
      if (self && typeof self.id === 'string') {
        selfId = self.id
        helloPayload = { name: self.name, preferredColorIdx: self.colorIdx }
        store.setMe({ id: self.id, name: self.name, colorIdx: self.colorIdx })
      }

      // 清理断线期间已离开的旧 peer，避免残留幽灵状态
      const incomingPeerIds = new Set(Array.isArray(peers) ? peers.map((p) => p?.id).filter(Boolean) : [])
      for (const existingId of [...store.peers.keys()]) {
        if (!incomingPeerIds.has(existingId)) {
          bus.emit('peer:leave', { id: existingId })
        }
      }

      if (Array.isArray(boards) && boards.length) {
        bus.emit('chat:boards', { boards })
      }
      if (Array.isArray(directory)) {
        bus.emit('chat:directory', { users: directory.filter((u) => u && u.id !== selfId) })
      }
      if (Array.isArray(peers)) {
        for (const p of peers) {
          if (p && p.id !== selfId) bus.emit('peer:join', p)
        }
      }
      if (Array.isArray(locations)) {
        for (const item of locations) {
          if (item && item.id !== selfId && item.loc) {
            bus.emit('peer:location', { id: item.id, loc: item.loc })
          }
        }
      }
      if (Array.isArray(history)) {
        for (const m of history) {
          if (!m || typeof m !== 'object') continue
          const normalized = m.from === selfId ? { ...m, from: 'me', seen: true } : { ...m, seen: true }
          bus.emit('chat:message', normalized)
        }
      }

      retryDelay = retryBaseMs
      setStatus('connected')

      if (lastLocalLocation) {
        send('local:location', { loc: lastLocalLocation })
      } else {
        emitAdapterLocation()
      }
      return
    }

    if (type === 'peer:join' || type === 'peer:leave' || type === 'peer:location' || type === 'peer:view' || type === 'peer:cursor') {
      if (payload?.id && payload.id === selfId) return
      bus.emit(type, payload)
      return
    }

    if (type === 'chat:boards') {
      bus.emit('chat:boards', payload)
      return
    }

    if (type === 'chat:directory') {
      if (Array.isArray(payload?.users)) {
        bus.emit('chat:directory', { users: payload.users.filter((u) => u && u.id !== selfId) })
      }
      return
    }

    if (type === 'chat:message' && payload && typeof payload === 'object') {
      const normalized = payload.from === selfId ? { ...payload, from: 'me' } : payload
      bus.emit('chat:message', normalized)
    }
  }

  function scheduleReconnect() {
    if (destroyed || retryTimer) return
    setStatus('reconnecting')
    const wait = retryDelay
    retryDelay = Math.min(retryMaxMs, Math.round(retryDelay * 2))
    retryTimer = setTimeout(() => {
      retryTimer = 0
      if (destroyed) return
      openConnection()
    }, wait)
  }

  function connectSse() {
    if (destroyed) return
    closeActiveLink()
    mode = 'sse'

    const onWelcomeRaw = (dataStr) => {
      if (destroyed) return
      try {
        const parsed = JSON.parse(dataStr)
        if (parsed?.clientId) {
          sseClientId = parsed.clientId
          sendHello()
        }
      } catch {}
    }
    const onMessageRaw = (dataStr) => {
      if (destroyed) return
      try {
        handleServerMessage(JSON.parse(dataStr))
      } catch {}
    }
    const onStreamError = () => {
      if (destroyed) return
      closeActiveLink()
      scheduleReconnect()
    }

    if (typeof EventSourceImpl === 'function') {
      const es = new EventSourceImpl(urls.eventsUrl)
      sse = es
      es.addEventListener('welcome', (ev) => onWelcomeRaw(ev.data))
      es.onmessage = (ev) => onMessageRaw(ev.data)
      es.onerror = () => onStreamError()
      return
    }

    if (typeof fetchImpl === 'function') {
      sse = createFetchSseStream(urls.eventsUrl, fetchImpl, {
        onWelcome: onWelcomeRaw,
        onMessage: onMessageRaw,
        onError: onStreamError,
      })
      return
    }

    scheduleReconnect()
  }

  function connectWs() {
    if (destroyed) return
    if (typeof WebSocketImpl !== 'function') {
      connectSse()
      return
    }
    closeActiveLink()
    mode = 'ws'
    let opened = false
    let sock
    try {
      sock = new WebSocketImpl(urls.wsUrl)
    } catch {
      connectSse()
      return
    }
    ws = sock

    wsOpenTimer = setTimeout(() => {
      wsOpenTimer = 0
      if (!opened && ws === sock) {
        closeActiveLink()
        if (!wsEverOpened) connectSse()
        else scheduleReconnect()
      }
    }, wsConnectTimeoutMs)

    sock.onopen = () => {
      if (ws !== sock || destroyed) return
      opened = true
      wsEverOpened = true
      if (wsOpenTimer) {
        clearTimeout(wsOpenTimer)
        wsOpenTimer = 0
      }
      sendHello()
    }

    sock.onmessage = (ev) => {
      if (ws !== sock || destroyed) return
      let parsed
      try {
        parsed = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data))
      } catch {
        return
      }
      handleServerMessage(parsed)
    }

    sock.onerror = () => {
      // onclose 会紧随其后处理重连或降级
    }

    sock.onclose = () => {
      if (ws !== sock) return
      closeActiveLink()
      if (destroyed) return
      if (!opened && !wsEverOpened) {
        // WebSocket 首次握手失败 → 自动降级到 SSE + POST /send
        connectSse()
      } else {
        scheduleReconnect()
      }
    }
  }

  function openConnection() {
    if (destroyed) return
    if (status === 'offline') setStatus('connecting')
    if (mode === 'ws') connectWs()
    else connectSse()
  }

  // 订阅本机出站事件并转发到服务器
  const offs = [
    bus.on('local:location', (payload) => {
      const loc = normalizeOutboundLocation(payload)
      if (!loc) return
      lastLocalLocation = loc
      send('local:location', { loc })
    }),
    bus.on('local:view', (payload) => {
      if (!payload || typeof payload !== 'object') return
      send('local:view', {
        sessionId: payload.sessionId,
        msgId: payload.msgId,
        pct: payload.pct,
      })
    }),
    bus.on('local:cursor', (payload) => {
      if (!payload || typeof payload !== 'object') return
      send('local:cursor', {
        sessionId: payload.sessionId,
        anchor: payload.anchor,
        shake: payload.shake === true,
      })
    }),
    bus.on('local:chat', (payload) => {
      if (!payload || typeof payload !== 'object') return
      send('local:chat', {
        text: payload.text,
        to: payload.to,
      })
    }),
  ]

  if (adapter?.onSessionChange) {
    offs.push(adapter.onSessionChange(() => emitAdapterLocation()))
  }
  if (adapter?.onToolChange) {
    offs.push(adapter.onToolChange(() => emitAdapterLocation()))
  }

  async function fetchState({ timeoutMs = STATE_FETCH_TIMEOUT_MS } = {}) {
    if (typeof fetchImpl !== 'function') return null
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeoutMs)
    try {
      const res = await fetchImpl(urls.stateUrl, {
        method: 'GET',
        credentials: 'same-origin',
        signal: ac.signal,
      })
      if (!res.ok) return null
      return await res.json()
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  function connect({ name, preferredColorIdx } = {}) {
    if (destroyed) return
    helloPayload = {
      name: String(name || '').trim(),
      ...(Number.isInteger(preferredColorIdx) ? { preferredColorIdx } : {}),
    }
    if (!helloPayload.name) return
    if (status === 'connected') {
      sendHello()
      return
    }
    setStatus('connecting')
    openConnection()
  }

  function rename(name) {
    const clean = String(name || '').trim()
    if (!clean || destroyed) return
    helloPayload = {
      name: clean,
      ...(Number.isInteger(store.me?.colorIdx) ? { preferredColorIdx: store.me.colorIdx } : {}),
    }
    if (status === 'connected') sendHello()
    else connect(helloPayload)
  }

  function destroy() {
    if (destroyed) return
    destroyed = true
    closeActiveLink()
    for (const off of offs) {
      try {
        off?.()
      } catch {}
    }
    offs.length = 0
    setStatus('offline')
    statusListeners.clear()
  }

  return {
    get status() {
      return status
    },
    get mode() {
      return mode
    },
    get selfId() {
      return selfId
    },
    onStatusChange(fn) {
      statusListeners.add(fn)
      return () => statusListeners.delete(fn)
    },
    fetchState,
    connect,
    rename,
    send,
    destroy,
  }
}

export async function startLiveCollab(
  ctx,
  { config, params, WebSocketImpl, EventSourceImpl, fetchImpl } = {},
) {
  const { loadIdentity, promptIdentity } = await import('./identity.js')
  const collabBase = config?.collabBase || ctx?.runtime?.collabBase || '/collab'
  const searchParams =
    params || (typeof globalThis.location !== 'undefined' ? new URLSearchParams(globalThis.location.search) : new URLSearchParams())

  const transport = createCollabTransport(ctx, {
    baseUrl: collabBase,
    WebSocketImpl,
    EventSourceImpl,
    fetchImpl,
  })

  // 非阻塞预取当前在线颜色/名单，用于昵称弹窗展示
  const previewState = await transport.fetchState()
  const taken = new Set(ctx.store.takenColors())
  if (Array.isArray(previewState?.takenColors)) {
    for (const c of previewState.takenColors) {
      if (Number.isInteger(c)) taken.add(c)
    }
  }

  const nickParam = searchParams.get('nick')
  const savedNick = searchParams.has('ask') ? null : loadIdentity()?.name
  const resolvedNick = (nickParam || savedNick || '').trim()

  let chosen
  if (resolvedNick) {
    chosen = { id: 'me', name: resolvedNick, colorIdx: assignColor(taken) }
  } else {
    chosen = await promptIdentity(ctx, {
      takenColors: taken,
      online: Array.isArray(previewState?.online) ? previewState.online : [],
    })
  }

  ctx.store.setMe(chosen)
  transport.connect({ name: chosen.name, preferredColorIdx: chosen.colorIdx })

  for (const w of (searchParams.get('open') || '').split(',').filter(Boolean)) {
    if (w === 'files') ctx.bus.emit('files:open', {})
    if (w === 'chat') ctx.bus.emit('chat:open')
  }

  const reNick = async () => {
    const latest = await transport.fetchState()
    const next = await promptIdentity(ctx, {
      initial: ctx.store.me?.name || '',
      takenColors: latest?.takenColors,
      online: latest?.online,
    })
    ctx.store.setMe({ ...(ctx.store.me || {}), name: next.name })
    transport.rename(next.name)
  }

  return {
    transport,
    reNick,
    destroy: () => transport.destroy(),
  }
}
