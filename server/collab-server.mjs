#!/usr/bin/env node
// Zero-dependency Node 24 collaboration server for VisuHive-Studio.
// Provides RFC 6455 WebSocket (/ws) + SSE (/events) & HTTP POST (/send) fallback,
// health check (/healthz), and read-only room snapshot (/state).

import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const PALETTE_SIZE = 12
const ID_RE = /^[\w-]{1,64}$/
const CTRL_RE = /[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g
const REGIONS = new Set(['msg', 'session', 'sidebar', 'header', 'composer', 'page'])

const DEFAULT_MAX_PAYLOAD = 16 * 1024 // 16 KiB
const DEFAULT_MAX_HISTORY = 200
const MAX_DIRECTORY = 500
const MAX_CHAT_LEN = 2000
const MAX_NICK_LEN = 24
const MAX_PATH_LEN = 512

const SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "sandbox; default-src 'none'; frame-ancestors 'none'",
})

export const DEFAULT_BOARDS = Object.freeze([
  {
    id: 'public',
    name: '公共',
    members: '*',
    note: '所有人都在',
    channels: [
      { id: 'lobby', name: '大厅', topic: '所有人都能看到' },
      { id: 'help', name: '求助', topic: '卡住了在这里喊一声' },
      { id: 'random', name: '闲聊', topic: '随便聊' },
    ],
  },
])

const VALID_CHANNELS = new Set()
for (const b of DEFAULT_BOARDS) {
  for (const c of b.channels) VALID_CHANNELS.add(`${b.id}/${c.id}`)
}

function isId(v) {
  return typeof v === 'string' && ID_RE.test(v)
}

function cleanStr(v, max) {
  if (typeof v !== 'string') return null
  return v.replace(CTRL_RE, '').trim().slice(0, max)
}

function clampNum(v, lo, hi) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  return Math.min(hi, Math.max(lo, v))
}

function validateLoc(raw) {
  const l = raw && typeof raw === 'object' && 'loc' in raw && raw.loc && typeof raw.loc === 'object' ? raw.loc : raw
  if (!l || typeof l !== 'object') return null
  if (l.kind === 'session') {
    return isId(l.sessionId) ? { kind: 'session', sessionId: l.sessionId } : null
  }
  if (l.kind === 'files') {
    const p = cleanStr(l.path, MAX_PATH_LEN)
    return p && p.startsWith('~') ? { kind: 'files', path: p } : null
  }
  return null
}

function validateAnchor(a) {
  if (!a || typeof a !== 'object' || !REGIONS.has(a.region)) return null
  const fx = clampNum(a.fx, -0.5, 1.5)
  const fy = clampNum(a.fy, -0.5, 1.5)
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

function validateAddress(to) {
  if (to == null) return { kind: 'channel', board: 'public', channel: 'lobby' }
  if (typeof to !== 'object') return null
  if (to.kind === 'channel') {
    if (!isId(to.board) || !isId(to.channel)) return null
    if (!VALID_CHANNELS.has(`${to.board}/${to.channel}`)) return null
    return { kind: 'channel', board: to.board, channel: to.channel }
  }
  if (to.kind === 'dm') {
    if (!isId(to.user)) return null
    return { kind: 'dm', user: to.user }
  }
  return null
}

function createTokenBucket(ratePerSec, burst) {
  let tokens = burst
  let last = Date.now()
  return () => {
    const now = Date.now()
    const elapsed = (now - last) / 1000
    last = now
    tokens = Math.min(burst, tokens + elapsed * ratePerSec)
    if (tokens < 1) return false
    tokens -= 1
    return true
  }
}

function normalizePrefix(raw) {
  const s = String(raw || '').trim()
  if (!s || s === '/') return ''
  const withLead = s.startsWith('/') ? s : `/${s}`
  return withLead.replace(/\/+$/, '')
}

function parseAllowedOrigins(raw) {
  if (!raw) return new Set()
  const list = Array.isArray(raw) ? raw : String(raw).split(',')
  const set = new Set()
  for (const item of list) {
    const trimmed = String(item || '').trim()
    if (trimmed) set.add(trimmed)
  }
  return set
}

function isOriginAllowed(req, allowedOrigins, { requireWhenRestricted = true } = {}) {
  const origin = req.headers.origin
  if (allowedOrigins.size > 0) {
    if (!origin) return !requireWhenRestricted
    return allowedOrigins.has(origin)
  }
  if (!origin) return true
  let parsed
  try {
    parsed = new URL(origin)
  } catch {
    return false
  }
  const host = req.headers.host
  const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string'
    ? req.headers['x-forwarded-host'].split(',')[0].trim()
    : ''
  if (!host && !forwardedHost) return true
  return parsed.host === host || (Boolean(forwardedHost) && parsed.host === forwardedHost)
}

// ---- RFC 6455 WebSocket Frame Helpers ----

function wsEncodeFrame(opcode, payload = Buffer.alloc(0)) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
  const len = buf.length
  let header
  if (len < 126) {
    header = Buffer.allocUnsafe(2)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = len
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.allocUnsafe(10)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([header, buf])
}

function wsSend(socket, opcode, payload) {
  if (!socket || socket.destroyed || !socket.writable) return false
  try {
    socket.write(wsEncodeFrame(opcode, payload))
    return true
  } catch {
    return false
  }
}

function wsClose(socket, code = 1000, reason = '') {
  if (!socket || socket.destroyed) return
  try {
    const reasonBuf = Buffer.from(String(reason || ''), 'utf8').subarray(0, 123)
    const body = Buffer.allocUnsafe(2 + reasonBuf.length)
    body.writeUInt16BE(code, 0)
    reasonBuf.copy(body, 2)
    wsSend(socket, 0x8, body)
  } catch {}
  try {
    socket.end()
  } catch {}
}

function createWsDecoder({ maxPayloadBytes, onText, onPing, onPong, onClose, onError }) {
  let buf = Buffer.alloc(0)
  let fragOpcode = 0
  let fragChunks = []
  let fragBytes = 0

  return function push(chunk) {
    if (!chunk || !chunk.length) return
    buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk)

    while (buf.length >= 2) {
      const b0 = buf[0]
      const b1 = buf[1]
      const fin = (b0 & 0x80) !== 0
      const rsv = b0 & 0x70
      const opcode = b0 & 0x0f
      const masked = (b1 & 0x80) !== 0
      let len = b1 & 0x7f
      let offset = 2

      if (rsv !== 0 || !masked) {
        onError(1002, 'protocol error')
        return
      }

      if (len === 126) {
        if (buf.length < 4) return
        len = buf.readUInt16BE(2)
        offset = 4
      } else if (len === 127) {
        if (buf.length < 10) return
        const hi = buf.readUInt32BE(2)
        const lo = buf.readUInt32BE(6)
        if (hi > 0 || lo > maxPayloadBytes) {
          onError(1009, 'frame too large')
          return
        }
        len = lo
        offset = 10
      }

      const isControl = opcode >= 0x8
      if (isControl && (!fin || len > 125)) {
        onError(1002, 'invalid control frame')
        return
      }
      if (len > maxPayloadBytes) {
        onError(1009, 'frame too large')
        return
      }

      const frameSize = offset + 4 + len
      if (buf.length < frameSize) return

      const mask0 = buf[offset]
      const mask1 = buf[offset + 1]
      const mask2 = buf[offset + 2]
      const mask3 = buf[offset + 3]
      const payloadStart = offset + 4
      const payload = Buffer.allocUnsafe(len)
      const mask = [mask0, mask1, mask2, mask3]
      for (let i = 0; i < len; i++) {
        payload[i] = buf[payloadStart + i] ^ mask[i & 3]
      }
      buf = buf.subarray(frameSize)

      if (opcode === 0x8) {
        onClose(payload)
        return
      }
      if (opcode === 0x9) {
        onPing(payload)
        continue
      }
      if (opcode === 0xA) {
        onPong(payload)
        continue
      }
      if (opcode === 0x1 || opcode === 0x2) {
        if (fragOpcode !== 0) {
          onError(1002, 'unexpected data frame during fragmentation')
          return
        }
        if (fin) {
          if (opcode === 0x1) onText(payload.toString('utf8'))
        } else {
          fragOpcode = opcode
          fragChunks = [payload]
          fragBytes = payload.length
        }
        continue
      }
      if (opcode === 0x0) {
        if (fragOpcode === 0) {
          onError(1002, 'unexpected continuation frame')
          return
        }
        fragBytes += payload.length
        if (fragBytes > maxPayloadBytes) {
          onError(1009, 'fragmented message too large')
          return
        }
        fragChunks.push(payload)
        if (fin) {
          const full = Buffer.concat(fragChunks)
          const doneOpcode = fragOpcode
          fragOpcode = 0
          fragChunks = []
          fragBytes = 0
          if (doneOpcode === 0x1) onText(full.toString('utf8'))
        }
        continue
      }
      onError(1002, 'unsupported opcode')
      return
    }
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

function rejectUpgrade(socket, statusCode, statusText) {
  if (!socket || socket.destroyed) return
  try {
    socket.write(
      `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
        `X-Content-Type-Options: nosniff\r\n` +
        `Content-Security-Policy: sandbox; default-src 'none'; frame-ancestors 'none'\r\n` +
        `Connection: close\r\n\r\n`,
    )
  } catch {}
  try {
    socket.destroy()
  } catch {}
}

function readHttpBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let done = false
    req.on('data', (chunk) => {
      if (done) return
      total += chunk.length
      if (total > maxBytes) {
        done = true
        const err = new Error('Payload too large')
        err.code = 'TOO_LARGE'
        reject(err)
        req.resume()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!done) {
        done = true
        resolve(Buffer.concat(chunks))
      }
    })
    req.on('error', (err) => {
      if (!done) {
        done = true
        reject(err)
      }
    })
  })
}

export function createCollabServer(options = {}) {
  const host = options.host ?? process.env.COLLAB_HOST ?? '127.0.0.1'
  const port = options.port !== undefined
    ? Number(options.port)
    : process.env.COLLAB_PORT !== undefined
      ? Number(process.env.COLLAB_PORT)
      : 20048
  const socketPath = options.socketPath ?? process.env.COLLAB_SOCKET ?? ''
  const prefix = normalizePrefix(options.prefix ?? process.env.COLLAB_PREFIX ?? '')
  const allowedOrigins = parseAllowedOrigins(options.allowedOrigins ?? process.env.COLLAB_ALLOWED_ORIGIN ?? '')
  const maxHistory = Math.max(1, Number(options.maxHistory ?? process.env.COLLAB_MAX_HISTORY ?? DEFAULT_MAX_HISTORY) || DEFAULT_MAX_HISTORY)
  const maxPayloadBytes = Math.max(1024, Number(options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD) || DEFAULT_MAX_PAYLOAD)
  const pingIntervalMs = Math.max(1000, Number(options.pingIntervalMs ?? 25_000) || 25_000)
  const sseHeartbeatMs = Math.max(1000, Number(options.sseHeartbeatMs ?? 20_000) || 20_000)

  const clients = new Map() // clientId -> Client
  const directory = new Map() // peerId -> { id, name, colorIdx, lastSeen }
  const channelHistory = new Map() // `${board}/${channel}` -> Message[]
  const dmHistory = new Map() // `${idA}:${idB}` -> Message[]
  let msgSeq = 0

  function joinedClients() {
    const out = []
    for (const c of clients.values()) {
      if (c.joined && c.peer) out.push(c)
    }
    return out
  }

  function assignColor(preferredColorIdx) {
    const taken = new Set()
    let onlineCount = 0
    for (const c of clients.values()) {
      if (c.joined && c.peer) {
        taken.add(c.peer.colorIdx)
        onlineCount++
      }
    }
    if (Number.isInteger(preferredColorIdx) && preferredColorIdx >= 0 && preferredColorIdx < PALETTE_SIZE && !taken.has(preferredColorIdx)) {
      return preferredColorIdx
    }
    for (let i = 0; i < PALETTE_SIZE; i++) {
      if (!taken.has(i)) return i
    }
    return onlineCount % PALETTE_SIZE
  }

  function generatePeerId() {
    for (let i = 0; i < 16; i++) {
      const id = `u_${crypto.randomBytes(4).toString('hex')}`
      if (!directory.has(id)) return id
    }
    return `u_${crypto.randomBytes(8).toString('hex')}`
  }

  function pruneDirectory() {
    if (directory.size <= MAX_DIRECTORY) return
    const onlineIds = new Set(joinedClients().map((c) => c.peer.id))
    const offline = [...directory.values()]
      .filter((u) => !onlineIds.has(u.id))
      .sort((a, b) => (a.lastSeen || 0) - (b.lastSeen || 0))
    for (const u of offline) {
      if (directory.size <= MAX_DIRECTORY) break
      directory.delete(u.id)
    }
  }

  function pushRing(map, key, msg) {
    let arr = map.get(key)
    if (!arr) {
      arr = []
      map.set(key, arr)
    }
    arr.push(msg)
    if (arr.length > maxHistory) arr.splice(0, arr.length - maxHistory)
  }

  function collectHistoryFor(peerId) {
    const out = []
    for (const arr of channelHistory.values()) {
      for (const m of arr) out.push({ ...m, seen: true })
    }
    for (const [key, arr] of dmHistory.entries()) {
      const [a, b] = key.split(':')
      if (a === peerId || b === peerId) {
        for (const m of arr) out.push({ ...m, seen: true })
      }
    }
    out.sort((x, y) => x.ts - y.ts)
    return out
  }

  function broadcast(envelope, excludeClientId = null) {
    for (const c of clients.values()) {
      if (!c.joined || c.clientId === excludeClientId) continue
      c.send(envelope)
    }
  }

  function broadcastDirectory(excludeClientId = null) {
    broadcast({ type: 'chat:directory', payload: { users: [...directory.values()] } }, excludeClientId)
  }

  function removeClient(client) {
    if (!clients.has(client.clientId)) return
    clients.delete(client.clientId)
    if (client.joined && client.peer) {
      const peerId = client.peer.id
      const entry = directory.get(peerId)
      if (entry) entry.lastSeen = Date.now()
      broadcast({ type: 'peer:leave', payload: { id: peerId } })
      broadcastDirectory()
    }
  }

  function handleMessage(client, rawMsg) {
    if (!rawMsg || typeof rawMsg !== 'object') return
    const type = rawMsg.type
    const payload = rawMsg.payload
    if (typeof type !== 'string') return

    const isHighFreq = type === 'local:cursor' || type === 'local:view'
    if (isHighFreq) {
      if (!client.allowHighFreq()) return
    } else {
      if (!client.allowGeneral()) return
    }

    if (type === 'hello') {
      const name = cleanStr(payload?.name, MAX_NICK_LEN)
      if (!name) return
      const pref = Number.isInteger(payload?.preferredColorIdx) ? payload.preferredColorIdx : null

      if (client.joined && client.peer) {
        client.peer.name = name
        const dEntry = directory.get(client.peer.id)
        if (dEntry) {
          dEntry.name = name
          dEntry.lastSeen = Date.now()
        }
        const self = { id: client.peer.id, name: client.peer.name, colorIdx: client.peer.colorIdx }
        broadcast({ type: 'peer:join', payload: self }, client.clientId)
        broadcastDirectory(client.clientId)
        const others = joinedClients().filter((c) => c.clientId !== client.clientId)
        client.send({
          type: 'welcome',
          payload: {
            self,
            boards: DEFAULT_BOARDS,
            directory: [...directory.values()],
            peers: others.map((c) => ({ id: c.peer.id, name: c.peer.name, colorIdx: c.peer.colorIdx })),
            locations: others.filter((c) => c.peer.loc).map((c) => ({ id: c.peer.id, loc: c.peer.loc })),
            history: collectHistoryFor(client.peer.id),
          },
        })
        return
      }

      const id = generatePeerId()
      const colorIdx = assignColor(pref)
      client.peer = { id, name, colorIdx, loc: null }
      client.joined = true
      directory.set(id, { id, name, colorIdx, lastSeen: Date.now() })
      pruneDirectory()

      const self = { id, name, colorIdx }
      const others = joinedClients().filter((c) => c.clientId !== client.clientId)
      client.send({
        type: 'welcome',
        payload: {
          self,
          boards: DEFAULT_BOARDS,
          directory: [...directory.values()],
          peers: others.map((c) => ({ id: c.peer.id, name: c.peer.name, colorIdx: c.peer.colorIdx })),
          locations: others.filter((c) => c.peer.loc).map((c) => ({ id: c.peer.id, loc: c.peer.loc })),
          history: collectHistoryFor(id),
        },
      })
      broadcast({ type: 'peer:join', payload: self }, client.clientId)
      broadcastDirectory(client.clientId)
      return
    }

    // All other events require client to have joined via `hello`.
    if (!client.joined || !client.peer) return
    const authorId = client.peer.id

    if (type === 'local:location') {
      const loc = validateLoc(payload)
      if (!loc) return
      client.peer.loc = loc
      broadcast({ type: 'peer:location', payload: { id: authorId, loc } }, client.clientId)
      return
    }

    if (type === 'local:view') {
      if (!payload || typeof payload !== 'object') return
      const pct = clampNum(payload.pct, 0, 1)
      if (!isId(payload.sessionId) || !isId(payload.msgId) || pct == null) return
      broadcast(
        { type: 'peer:view', payload: { id: authorId, sessionId: payload.sessionId, msgId: payload.msgId, pct } },
        client.clientId,
      )
      return
    }

    if (type === 'local:cursor') {
      if (!payload || typeof payload !== 'object') return
      const anchor = validateAnchor(payload.anchor)
      if (!isId(payload.sessionId) || !anchor) return
      broadcast(
        {
          type: 'peer:cursor',
          payload: { id: authorId, sessionId: payload.sessionId, anchor, shake: payload.shake === true },
        },
        client.clientId,
      )
      return
    }

    if (type === 'local:chat') {
      if (!payload || typeof payload !== 'object') return
      const text = cleanStr(payload.text, MAX_CHAT_LEN)
      if (!text) return
      const to = validateAddress(payload.to)
      if (!to) return
      if (to.kind === 'dm' && to.user === authorId) return

      const ts = Date.now()
      const msg = {
        id: `m_${ts.toString(36)}_${(++msgSeq).toString(36)}`,
        from: authorId,
        name: client.peer.name,
        colorIdx: client.peer.colorIdx,
        text,
        ts,
        to,
      }

      if (to.kind === 'channel') {
        pushRing(channelHistory, `${to.board}/${to.channel}`, msg)
        broadcast({ type: 'chat:message', payload: msg }, client.clientId)
      } else {
        const dmKey = [authorId, to.user].sort().join(':')
        pushRing(dmHistory, dmKey, msg)
        for (const c of clients.values()) {
          if (c.joined && c.peer && c.peer.id === to.user && c.clientId !== client.clientId) {
            c.send({ type: 'chat:message', payload: msg })
          }
        }
      }
    }
  }

  function stripPrefix(pathname) {
    if (!prefix) return pathname
    if (pathname === prefix) return '/'
    if (pathname.startsWith(`${prefix}/`)) return pathname.slice(prefix.length)
    return null
  }

  const server = http.createServer(async (req, res) => {
    let url
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1')
    } catch {
      return sendJson(res, 400, { error: 'Invalid URL' })
    }

    const route = stripPrefix(url.pathname)
    if (route === null) {
      return sendJson(res, 404, { error: 'Not found' })
    }

    // GET /healthz
    if (req.method === 'GET' && route === '/healthz') {
      return sendJson(res, 200, { ok: true, peers: joinedClients().length })
    }

    // GET /state
    if (req.method === 'GET' && route === '/state') {
      const online = joinedClients().map((c) => ({
        id: c.peer.id,
        name: c.peer.name,
        colorIdx: c.peer.colorIdx,
      }))
      const takenColors = [...new Set(online.map((p) => p.colorIdx))].sort((a, b) => a - b)
      return sendJson(res, 200, {
        peers: online.length,
        takenColors,
        online,
      })
    }

    // GET /events (SSE fallback)
    if (req.method === 'GET' && route === '/events') {
      if (!isOriginAllowed(req, allowedOrigins, { requireWhenRestricted: false })) {
        return sendJson(res, 403, { error: 'Origin not allowed' })
      }
      const clientId = `c_${crypto.randomBytes(12).toString('hex')}`
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      res.flushHeaders?.()

      const client = {
        clientId,
        kind: 'sse',
        peer: null,
        joined: false,
        alive: true,
        allowGeneral: createTokenBucket(15, 30),
        allowHighFreq: createTokenBucket(40, 60),
        send(obj) {
          if (res.destroyed || !res.writable) return
          try {
            res.write(`data: ${JSON.stringify(obj)}\n\n`)
          } catch {}
        },
        heartbeat() {
          if (res.destroyed || !res.writable) return
          try {
            res.write(': ping\n\n')
          } catch {}
        },
        close() {
          try {
            res.end()
          } catch {}
        },
      }
      clients.set(clientId, client)

      // Issue session token via initial `welcome` SSE event
      res.write(`event: welcome\ndata: ${JSON.stringify({ type: 'welcome', clientId })}\n\n`)

      req.on('close', () => removeClient(client))
      res.on('error', () => removeClient(client))
      return
    }

    // POST /send (SSE client outbound messages)
    if (req.method === 'POST' && route === '/send') {
      if (!isOriginAllowed(req, allowedOrigins, { requireWhenRestricted: true })) {
        return sendJson(res, 403, { error: 'Origin not allowed' })
      }
      let raw
      try {
        raw = await readHttpBody(req, maxPayloadBytes)
      } catch (err) {
        if (err?.code === 'TOO_LARGE') return sendJson(res, 413, { error: 'Payload too large' })
        return sendJson(res, 400, { error: 'Failed to read request body' })
      }
      let body
      try {
        body = JSON.parse(raw.toString('utf8'))
      } catch {
        return sendJson(res, 400, { error: 'Invalid JSON' })
      }
      if (!body || typeof body !== 'object' || typeof body.clientId !== 'string') {
        return sendJson(res, 400, { error: 'Missing clientId' })
      }
      const client = clients.get(body.clientId)
      if (!client || client.kind !== 'sse') {
        return sendJson(res, 404, { error: 'Unknown SSE client' })
      }
      handleMessage(client, { type: body.type, payload: body.payload })
      return sendJson(res, 200, { ok: true })
    }

    return sendJson(res, 404, { error: 'Not found' })
  })

  // WebSocket upgrade (/ws)
  server.on('upgrade', (req, socket, head) => {
    let url
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1')
    } catch {
      return rejectUpgrade(socket, 400, 'Bad Request')
    }

    const route = stripPrefix(url.pathname)
    if (route !== '/ws') {
      return rejectUpgrade(socket, 404, 'Not Found')
    }

    if (!isOriginAllowed(req, allowedOrigins, { requireWhenRestricted: true })) {
      return rejectUpgrade(socket, 403, 'Forbidden')
    }

    const upgrade = String(req.headers.upgrade || '').toLowerCase()
    const version = String(req.headers['sec-websocket-version'] || '')
    const key = req.headers['sec-websocket-key']
    if (upgrade !== 'websocket' || version !== '13' || typeof key !== 'string' || !key.trim()) {
      return rejectUpgrade(socket, 400, 'Bad Request')
    }

    const accept = crypto.createHash('sha1').update(`${key.trim()}${WS_GUID}`).digest('base64')
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Accept: ${accept}\r\n` +
        `X-Content-Type-Options: nosniff\r\n` +
        `Content-Security-Policy: sandbox; default-src 'none'; frame-ancestors 'none'\r\n\r\n`,
    )
    socket.setNoDelay?.(true)

    const clientId = `ws_${crypto.randomBytes(12).toString('hex')}`
    const client = {
      clientId,
      kind: 'ws',
      socket,
      peer: null,
      joined: false,
      alive: true,
      allowGeneral: createTokenBucket(15, 30),
      allowHighFreq: createTokenBucket(40, 60),
      send(obj) {
        wsSend(socket, 0x1, Buffer.from(JSON.stringify(obj), 'utf8'))
      },
      close(code = 1000, reason = '') {
        wsClose(socket, code, reason)
      },
    }
    clients.set(clientId, client)

    const pushBytes = createWsDecoder({
      maxPayloadBytes,
      onText(text) {
        client.alive = true
        let msg
        try {
          msg = JSON.parse(text)
        } catch {
          return
        }
        handleMessage(client, msg)
      },
      onPing(payload) {
        client.alive = true
        wsSend(socket, 0xA, payload)
      },
      onPong() {
        client.alive = true
      },
      onClose() {
        wsClose(socket, 1000)
        removeClient(client)
      },
      onError(code, reason) {
        wsClose(socket, code, reason)
        socket.destroy()
        removeClient(client)
      },
    })

    if (head && head.length) pushBytes(head)
    socket.on('data', pushBytes)
    socket.on('close', () => removeClient(client))
    socket.on('end', () => removeClient(client))
    socket.on('error', () => {
      try {
        socket.destroy()
      } catch {}
      removeClient(client)
    })
  })

  let pingTimer = null
  let sseTimer = null
  let listeningSocketPath = null

  function startTimers() {
    if (!pingTimer) {
      pingTimer = setInterval(() => {
        for (const c of [...clients.values()]) {
          if (c.kind !== 'ws') continue
          if (!c.alive) {
            try {
              c.socket?.destroy()
            } catch {}
            removeClient(c)
            continue
          }
          c.alive = false
          wsSend(c.socket, 0x9, Buffer.alloc(0))
        }
      }, pingIntervalMs)
      pingTimer.unref?.()
    }
    if (!sseTimer) {
      sseTimer = setInterval(() => {
        for (const c of [...clients.values()]) {
          if (c.kind !== 'sse') continue
          c.heartbeat?.()
        }
      }, sseHeartbeatMs)
      sseTimer.unref?.()
    }
  }

  function stopTimers() {
    if (pingTimer) {
      clearInterval(pingTimer)
      pingTimer = null
    }
    if (sseTimer) {
      clearInterval(sseTimer)
      sseTimer = null
    }
  }

  function start() {
    return new Promise((resolve, reject) => {
      const onErr = (err) => {
        server.off('listening', onListen)
        reject(err)
      }
      const onListen = () => {
        server.off('error', onErr)
        startTimers()
        resolve(server.address())
      }
      server.once('error', onErr)
      server.once('listening', onListen)

      if (socketPath) {
        try {
          if (fs.existsSync(socketPath)) fs.unlinkSync(socketPath)
        } catch {}
        listeningSocketPath = socketPath
        server.listen(socketPath)
      } else {
        server.listen(port, host)
      }
    })
  }

  function stop() {
    stopTimers()
    for (const c of [...clients.values()]) {
      try {
        c.close()
        c.socket?.destroy()
      } catch {}
      clients.delete(c.clientId)
    }
    return new Promise((resolve) => {
      if (!server.listening) {
        if (listeningSocketPath) {
          try {
            fs.unlinkSync(listeningSocketPath)
          } catch {}
          listeningSocketPath = null
        }
        return resolve()
      }
      server.close(() => {
        if (listeningSocketPath) {
          try {
            fs.unlinkSync(listeningSocketPath)
          } catch {}
          listeningSocketPath = null
        }
        resolve()
      })
    })
  }

  return {
    server,
    start,
    stop,
    address: () => server.address(),
    state: { clients, directory, channelHistory, dmHistory },
  }
}

// Direct CLI execution
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const srv = createCollabServer()
  let shuttingDown = false
  const shutdown = async (sig) => {
    if (shuttingDown) return
    shuttingDown = true
    console.info(`[collab-server] received ${sig}, shutting down...`)
    await srv.stop()
    process.exit(0)
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))

  srv
    .start()
    .then((addr) => {
      const where = typeof addr === 'string' ? addr : `${addr.address}:${addr.port}`
      console.info(`[collab-server] listening on ${where}`)
    })
    .catch((err) => {
      console.error('[collab-server] failed to start:', err)
      process.exit(1)
    })
}
