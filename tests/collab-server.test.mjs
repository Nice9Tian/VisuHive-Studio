import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import crypto from 'node:crypto'

import { createCollabServer } from '../server/collab-server.mjs'
import { createBus } from '../src/overlay/core/bus.js'
import { createStore } from '../src/overlay/core/store.js'
import { createCollabTransport } from '../src/overlay/core/transport.js'

function createWsClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const queue = []
    const waiters = []

    const dispatch = (msg) => {
      for (let i = 0; i < waiters.length; i++) {
        const w = waiters[i]
        if (w.predicate(msg)) {
          waiters.splice(i, 1)
          clearTimeout(w.timer)
          w.resolve(msg)
          return
        }
      }
      queue.push(msg)
    }

    ws.onmessage = (ev) => {
      try {
        dispatch(JSON.parse(String(ev.data)))
      } catch {}
    }

    ws.onopen = () => {
      resolve({
        ws,
        send(obj) {
          ws.send(JSON.stringify(obj))
        },
        sendRaw(str) {
          ws.send(str)
        },
        next(predicate = () => true, timeoutMs = 3000) {
          for (let i = 0; i < queue.length; i++) {
            if (predicate(queue[i])) {
              return Promise.resolve(queue.splice(i, 1)[0])
            }
          }
          return new Promise((res, rej) => {
            const w = {
              predicate,
              resolve: res,
              timer: setTimeout(() => {
                const idx = waiters.indexOf(w)
                if (idx >= 0) waiters.splice(idx, 1)
                rej(new Error(`Timed out waiting for WS message (${timeoutMs}ms)`))
              }, timeoutMs),
            }
            waiters.push(w)
          })
        },
        expectNone(predicate, waitMs = 150) {
          return new Promise((res, rej) => {
            for (const m of queue) {
              if (predicate(m)) return rej(new Error(`Unexpected message received: ${JSON.stringify(m)}`))
            }
            const w = {
              predicate,
              resolve: (m) => rej(new Error(`Unexpected message received: ${JSON.stringify(m)}`)),
              timer: setTimeout(() => {
                const idx = waiters.indexOf(w)
                if (idx >= 0) waiters.splice(idx, 1)
                res()
              }, waitMs),
            }
            waiters.push(w)
          })
        },
        close() {
          return new Promise((res) => {
            if (ws.readyState === WebSocket.CLOSED) return res()
            ws.addEventListener('close', () => res(), { once: true })
            ws.close()
          })
        },
      })
    }
    ws.onerror = (err) => reject(err)
  })
}

function rawUpgradeRequest({ port, path = '/ws', origin }) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64')
    const headers = {
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': key,
    }
    if (origin !== undefined) headers.Origin = origin

    const req = http.request({
      host: '127.0.0.1',
      port,
      path,
      method: 'GET',
      headers,
    })

    req.on('upgrade', (res, socket) => {
      socket.destroy()
      resolve({ statusCode: res.statusCode, headers: res.headers })
    })
    req.on('response', (res) => {
      res.resume()
      resolve({ statusCode: res.statusCode, headers: res.headers })
    })
    req.on('error', reject)
    req.end()
  })
}

function createSseTestClient(eventsUrl, sendUrl) {
  const ac = new AbortController()
  const queue = []
  const waiters = []
  let clientId = null

  const dispatch = (item) => {
    for (let i = 0; i < waiters.length; i++) {
      const w = waiters[i]
      if (w.predicate(item)) {
        waiters.splice(i, 1)
        clearTimeout(w.timer)
        w.resolve(item)
        return
      }
    }
    queue.push(item)
  }

  const ready = (async () => {
    const res = await fetch(eventsUrl, { signal: ac.signal })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    const reader = res.body.getReader()
    const dec = new TextDecoder()
    let buf = ''
    ;(async () => {
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          let idx
          while ((idx = buf.indexOf('\n\n')) !== -1) {
            const block = buf.slice(0, idx)
            buf = buf.slice(idx + 2)
            let event = 'message'
            const dataLines = []
            for (const line of block.split(/\r?\n/)) {
              if (!line || line.startsWith(':')) continue
              if (line.startsWith('event:')) event = line.slice(6).trim()
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
            }
            if (!dataLines.length) continue
            const parsed = JSON.parse(dataLines.join('\n'))
            if (event === 'welcome' && parsed.clientId) clientId = parsed.clientId
            dispatch({ event, data: parsed })
          }
        }
      } catch {}
    })()
  })()

  return {
    ready,
    get clientId() {
      return clientId
    },
    next(predicate = () => true, timeoutMs = 3000) {
      for (let i = 0; i < queue.length; i++) {
        if (predicate(queue[i])) return Promise.resolve(queue.splice(i, 1)[0])
      }
      return new Promise((res, rej) => {
        const w = {
          predicate,
          resolve: res,
          timer: setTimeout(() => {
            const idx = waiters.indexOf(w)
            if (idx >= 0) waiters.splice(idx, 1)
            rej(new Error(`Timed out waiting for SSE event (${timeoutMs}ms)`))
          }, timeoutMs),
        }
        waiters.push(w)
      })
    },
    async send(type, payload) {
      const res = await fetch(sendUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, type, payload }),
      })
      return { status: res.status, body: await res.json() }
    },
    close() {
      ac.abort()
    },
  }
}

test('healthz, state, prefix routing, security headers, and Origin enforcement', async (t) => {
  const srv = createCollabServer({
    host: '127.0.0.1',
    port: 0,
    prefix: '/yj-studio/collab',
    allowedOrigins: 'https://allowed.example',
  })
  const addr = await srv.start()
  t.after(() => srv.stop())

  const base = `http://127.0.0.1:${addr.port}/yj-studio/collab`

  // GET /healthz
  const hRes = await fetch(`${base}/healthz`)
  assert.equal(hRes.status, 200)
  assert.equal(hRes.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(
    hRes.headers.get('content-security-policy'),
    "sandbox; default-src 'none'; frame-ancestors 'none'",
  )
  assert.equal(hRes.headers.get('set-cookie'), null)
  assert.deepEqual(await hRes.json(), { ok: true, peers: 0 })

  // GET /state
  const sRes = await fetch(`${base}/state`)
  assert.equal(sRes.status, 200)
  assert.equal(sRes.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(await sRes.json(), { peers: 0, takenColors: [], online: [] })

  // POST /send rejected without allowed Origin
  const pNoOrigin = await fetch(`${base}/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: 'c_missing', type: 'hello', payload: { name: 'a' } }),
  })
  assert.equal(pNoOrigin.status, 403)
  assert.equal(pNoOrigin.headers.get('x-content-type-options'), 'nosniff')

  const pBadOrigin = await fetch(`${base}/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ clientId: 'c_missing', type: 'hello', payload: { name: 'a' } }),
  })
  assert.equal(pBadOrigin.status, 403)

  // WS upgrade rejected on wrong Origin, allowed on whitelisted Origin
  const wsBad = await rawUpgradeRequest({
    port: addr.port,
    path: '/yj-studio/collab/ws',
    origin: 'https://evil.example',
  })
  assert.equal(wsBad.statusCode, 403)
  assert.equal(wsBad.headers['x-content-type-options'], 'nosniff')

  const wsGood = await rawUpgradeRequest({
    port: addr.port,
    path: '/yj-studio/collab/ws',
    origin: 'https://allowed.example',
  })
  assert.equal(wsGood.statusCode, 101)
  assert.equal(wsGood.headers['x-content-type-options'], 'nosniff')
})

test('WebSocket multi-client collaboration, anti-spoofing, DMs, history, validation, and color release', async (t) => {
  const srv = createCollabServer({ host: '127.0.0.1', port: 0 })
  const addr = await srv.start()
  t.after(() => srv.stop())

  const httpBase = `http://127.0.0.1:${addr.port}`
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws`

  const clientA = await createWsClient(wsUrl)
  const clientB = await createWsClient(wsUrl)
  t.after(async () => {
    await clientA.close()
    await clientB.close()
  })

  // Join A & B -> non-colliding colorIdx
  clientA.send({ type: 'hello', payload: { name: '小王' } })
  const wA = await clientA.next((m) => m.type === 'welcome')
  assert.match(wA.payload.self.id, /^u_[0-9a-f]+$/)
  assert.equal(wA.payload.self.name, '小王')
  assert.equal(wA.payload.self.colorIdx, 0)
  assert.equal(wA.payload.boards[0].id, 'public')
  assert.equal(wA.payload.peers.length, 0)

  clientB.send({ type: 'hello', payload: { name: '小李' } })
  const wB = await clientB.next((m) => m.type === 'welcome')
  assert.equal(wB.payload.self.name, '小李')
  assert.equal(wB.payload.self.colorIdx, 1)
  assert.notEqual(wB.payload.self.colorIdx, wA.payload.self.colorIdx)
  assert.equal(wB.payload.peers.length, 1)
  assert.equal(wB.payload.peers[0].id, wA.payload.self.id)

  const joinOnA = await clientA.next((m) => m.type === 'peer:join')
  assert.deepEqual(joinOnA.payload, wB.payload.self)

  // /state reflects both online peers
  const stateSnap = await (await fetch(`${httpBase}/state`)).json()
  assert.equal(stateSnap.peers, 2)
  assert.deepEqual(stateSnap.takenColors, [0, 1])

  // Location, view, cursor stamped with server-authoritative id (spoofing ignored)
  clientA.send({
    type: 'local:location',
    payload: { id: 'spoofed_id', loc: { kind: 'session', sessionId: 'sess_42' } },
  })
  const locOnB = await clientB.next((m) => m.type === 'peer:location')
  assert.deepEqual(locOnB.payload, {
    id: wA.payload.self.id,
    loc: { kind: 'session', sessionId: 'sess_42' },
  })

  clientA.send({
    type: 'local:view',
    payload: { id: 'spoofed_id', sessionId: 'sess_42', msgId: 'msg_9', pct: 0.75 },
  })
  const viewOnB = await clientB.next((m) => m.type === 'peer:view')
  assert.deepEqual(viewOnB.payload, {
    id: wA.payload.self.id,
    sessionId: 'sess_42',
    msgId: 'msg_9',
    pct: 0.75,
  })

  clientA.send({
    type: 'local:cursor',
    payload: {
      id: 'spoofed_id',
      sessionId: 'sess_42',
      anchor: { region: 'msg', msgId: 'msg_9', fx: 0.4, fy: 0.6 },
      shake: true,
    },
  })
  const curOnB = await clientB.next((m) => m.type === 'peer:cursor')
  assert.deepEqual(curOnB.payload, {
    id: wA.payload.self.id,
    sessionId: 'sess_42',
    anchor: { region: 'msg', msgId: 'msg_9', fx: 0.4, fy: 0.6 },
    shake: true,
  })

  // Channel chat broadcast + no echo to sender
  clientA.send({
    type: 'local:chat',
    payload: { text: '大家好！', to: { kind: 'channel', board: 'public', channel: 'lobby' } },
  })
  const msgOnB = await clientB.next((m) => m.type === 'chat:message')
  assert.equal(msgOnB.payload.from, wA.payload.self.id)
  assert.equal(msgOnB.payload.text, '大家好！')
  assert.deepEqual(msgOnB.payload.to, { kind: 'channel', board: 'public', channel: 'lobby' })
  await clientA.expectNone((m) => m.type === 'chat:message')

  // Late joiner C gets channel history & current locations
  const clientC = await createWsClient(wsUrl)
  t.after(() => clientC.close())
  clientC.send({ type: 'hello', payload: { name: '小张' } })
  const wC = await clientC.next((m) => m.type === 'welcome')
  assert.equal(wC.payload.self.colorIdx, 2)
  assert.ok(wC.payload.history.some((m) => m.text === '大家好！' && m.seen === true))
  assert.ok(wC.payload.locations.some((l) => l.id === wA.payload.self.id && l.loc.sessionId === 'sess_42'))

  // DM privacy: A -> B reaches B, does NOT leak to C
  clientA.send({
    type: 'local:chat',
    payload: { text: '私密消息', to: { kind: 'dm', user: wB.payload.self.id } },
  })
  const dmOnB = await clientB.next((m) => m.type === 'chat:message' && m.payload.to.kind === 'dm')
  assert.equal(dmOnB.payload.from, wA.payload.self.id)
  assert.equal(dmOnB.payload.text, '私密消息')
  await clientC.expectNone((m) => m.type === 'chat:message' && m.payload.text === '私密消息')

  // Malformed & invalid payloads dropped safely without crashing server
  clientA.sendRaw('{not valid json')
  clientA.send({ type: 'local:location', payload: { loc: { kind: 'files', path: '/etc/passwd' } } })
  clientA.send({ type: 'local:view', payload: { sessionId: 'bad id!', msgId: 'm1', pct: 0.5 } })
  clientA.send({ type: 'local:chat', payload: { text: '   ', to: { kind: 'channel', board: 'public', channel: 'lobby' } } })

  // Oversized > 16 KiB frame closes offending socket cleanly without hurting others
  const clientBad = await createWsClient(wsUrl)
  clientBad.send({ type: 'hello', payload: { name: 'Oversize' } })
  await clientBad.next((m) => m.type === 'welcome')
  const closedPromise = new Promise((res) => clientBad.ws.addEventListener('close', res, { once: true }))
  clientBad.sendRaw('x'.repeat(20 * 1024))
  await closedPromise

  // Disconnect A -> B gets peer:leave, and colorIdx 0 is freed for a new joiner D
  await clientA.close()
  const leaveOnB = await clientB.next((m) => m.type === 'peer:leave' && m.payload.id === wA.payload.self.id)
  assert.equal(leaveOnB.payload.id, wA.payload.self.id)

  const clientD = await createWsClient(wsUrl)
  t.after(() => clientD.close())
  clientD.send({ type: 'hello', payload: { name: '小赵' } })
  const wD = await clientD.next((m) => m.type === 'welcome')
  assert.equal(wD.payload.self.colorIdx, 0)
})

test('SSE (/events) + POST (/send) fallback works end-to-end and enforces 16 KiB body cap', async (t) => {
  const srv = createCollabServer({ host: '127.0.0.1', port: 0 })
  const addr = await srv.start()
  t.after(() => srv.stop())

  const base = `http://127.0.0.1:${addr.port}`
  const wsClient = await createWsClient(`ws://127.0.0.1:${addr.port}/ws`)
  const sseClient = createSseTestClient(`${base}/events`, `${base}/send`)
  t.after(async () => {
    sseClient.close()
    await wsClient.close()
  })

  await sseClient.ready
  const initEvt = await sseClient.next((e) => e.event === 'welcome')
  assert.ok(initEvt.data.clientId)

  // Oversized POST rejected with 413
  const bigRes = await fetch(`${base}/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: sseClient.clientId, type: 'local:chat', payload: { text: 'a'.repeat(20 * 1024) } }),
  })
  assert.equal(bigRes.status, 413)

  // WS client joins
  wsClient.send({ type: 'hello', payload: { name: 'WS同学' } })
  const wWs = await wsClient.next((m) => m.type === 'welcome')

  // SSE client joins via POST /send
  const helloRes = await sseClient.send('hello', { name: 'SSE同学' })
  assert.equal(helloRes.status, 200)
  const sseWelcome = await sseClient.next((e) => e.data?.type === 'welcome')
  assert.equal(sseWelcome.data.payload.self.name, 'SSE同学')
  assert.notEqual(sseWelcome.data.payload.self.colorIdx, wWs.payload.self.colorIdx)

  // SSE -> WS chat
  await sseClient.send('local:chat', {
    text: '来自 SSE 的消息',
    to: { kind: 'channel', board: 'public', channel: 'help' },
  })
  const msgOnWs = await wsClient.next((m) => m.type === 'chat:message')
  assert.equal(msgOnWs.payload.text, '来自 SSE 的消息')
  assert.equal(msgOnWs.payload.from, sseWelcome.data.payload.self.id)

  // WS -> SSE chat
  wsClient.send({
    type: 'local:chat',
    payload: { text: '来自 WS 的回复', to: { kind: 'channel', board: 'public', channel: 'help' } },
  })
  const msgOnSse = await sseClient.next((e) => e.data?.type === 'chat:message')
  assert.equal(msgOnSse.data.payload.text, '来自 WS 的回复')
  assert.equal(msgOnSse.data.payload.from, wWs.payload.self.id)
})

test('createCollabTransport bridges ctx.bus/ctx.store across WS and SSE fallback clients', async (t) => {
  const srv = createCollabServer({ host: '127.0.0.1', port: 0 })
  const addr = await srv.start()
  t.after(() => srv.stop())

  const baseUrl = `http://127.0.0.1:${addr.port}`

  const makeCtx = () => {
    const bus = createBus()
    const store = createStore(bus)
    return { bus, store, adapter: null }
  }

  const ctx1 = makeCtx()
  const ctx2 = makeCtx()

  const t1 = createCollabTransport(ctx1, { baseUrl })
  const t2 = createCollabTransport(ctx2, { baseUrl, WebSocketImpl: null, EventSourceImpl: null })
  t.after(() => {
    t1.destroy()
    t2.destroy()
  })

  const waitConnected = (tr) =>
    new Promise((resolve, reject) => {
      if (tr.status === 'connected') return resolve()
      const timer = setTimeout(() => reject(new Error('transport connect timeout')), 3000)
      const off = tr.onStatusChange((st) => {
        if (st === 'connected') {
          clearTimeout(timer)
          off()
          resolve()
        }
      })
    })

  t1.connect({ name: '客户端一' })
  await waitConnected(t1)
  assert.equal(t1.mode, 'ws')
  assert.equal(ctx1.store.me.name, '客户端一')
  assert.match(ctx1.store.me.id, /^u_[0-9a-f]+$/)

  t2.connect({ name: '客户端二' })
  await waitConnected(t2)
  assert.equal(t2.mode, 'sse')
  assert.equal(ctx2.store.me.name, '客户端二')
  assert.notEqual(ctx2.store.me.colorIdx, ctx1.store.me.colorIdx)

  // Wait until ctx1 sees ctx2 in store.peers
  await new Promise((resolve, reject) => {
    if (ctx1.store.peers.has(t2.selfId)) return resolve()
    const timer = setTimeout(() => reject(new Error('peer join timeout')), 3000)
    const off = ctx1.bus.on('peer:join', (p) => {
      if (p.id === t2.selfId) {
        clearTimeout(timer)
        off()
        resolve()
      }
    })
  })

  // Bridge local:location (direct loc form emitted by files.js) from ctx1 -> ctx2
  const locPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('peer:location timeout')), 3000)
    const off = ctx2.bus.on('peer:location', (ev) => {
      clearTimeout(timer)
      off()
      resolve(ev)
    })
  })
  ctx1.bus.emit('local:location', { kind: 'files', path: '~/demo' })
  const receivedLoc = await locPromise
  assert.deepEqual(receivedLoc, { id: t1.selfId, loc: { kind: 'files', path: '~/demo' } })

  // Bridge local:chat from ctx2 (SSE) -> ctx1 (WS)
  const chatPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('chat:message timeout')), 3000)
    const off = ctx1.bus.on('chat:message', (m) => {
      clearTimeout(timer)
      off()
      resolve(m)
    })
  })
  ctx2.bus.emit('local:chat', {
    id: 'm_local_1',
    from: 'me',
    text: '跨传输层互通测试',
    ts: Date.now(),
    to: { kind: 'channel', board: 'public', channel: 'lobby' },
  })
  const receivedChat = await chatPromise
  assert.equal(receivedChat.from, t2.selfId)
  assert.equal(receivedChat.text, '跨传输层互通测试')
})

test('createCollabTransport auto-falls back from failed WS to SSE and reconnects after drop', async (t) => {
  const srv = createCollabServer({ host: '127.0.0.1', port: 0 })
  const addr = await srv.start()
  t.after(() => srv.stop())

  const baseUrl = `http://127.0.0.1:${addr.port}`
  const bus = createBus()
  const store = createStore(bus)

  // Fake WebSocket that always fails before opening -> triggers automatic SSE fallback
  class FailingWebSocket {
    constructor() {
      this.readyState = 0
      queueMicrotask(() => {
        this.readyState = 3
        this.onerror?.(new Error('WS upgrade blocked'))
        this.onclose?.({ code: 1006 })
      })
    }
    close() {
      this.readyState = 3
    }
  }

  const tr = createCollabTransport(
    { bus, store, adapter: null },
    { baseUrl, WebSocketImpl: FailingWebSocket, EventSourceImpl: null, retryBaseMs: 50, retryMaxMs: 200 },
  )
  t.after(() => tr.destroy())

  const waitStatus = (target) =>
    new Promise((resolve, reject) => {
      if (tr.status === target) return resolve()
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for status ${target}`)), 3000)
      const off = tr.onStatusChange((st) => {
        if (st === target) {
          clearTimeout(timer)
          off()
          resolve()
        }
      })
    })

  tr.connect({ name: '自动降级用户' })
  await waitStatus('connected')
  assert.equal(tr.mode, 'sse')
  assert.equal(store.me.name, '自动降级用户')

  // Simulate server-side drop -> transport enters reconnecting and recovers automatically
  const firstId = tr.selfId
  const reconnectingPromise = waitStatus('reconnecting')
  for (const c of srv.state.clients.values()) c.close()
  await reconnectingPromise
  await waitStatus('connected')
  assert.ok(tr.selfId && tr.selfId !== firstId)
})
