// Zero-dependency Node 24 client for VisuHive-Studio collaboration and workspace files.
// Supports both Portal Bridge mode (TLS CA pinning, custom bridge header, Origin, non-chunked POST)
// and Local Direct mode (direct collab/files origins).

import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import { StringDecoder } from 'node:string_decoder'

export const DEFAULT_TIMEOUT_MS = 10_000
export const DEFAULT_MAX_READ_BYTES = 65_536 // 64 KiB strict UTF-8 output ceiling
export const DEFAULT_MAX_DOWNLOAD_BYTES = 1024 * 1024 // 1 MiB raw download safety cap
export const MAX_CHAT_LEN = 2000
export const MAX_NICK_LEN = 24

const HEADER_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const ID_RE = /^[\w-]{1,64}$/
const CTRL_RE = /[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g

function trimStr(value) {
  if (value === undefined || value === null) return ''
  return String(value).trim()
}

function cleanCollabText(value, maxLen) {
  if (typeof value !== 'string') return ''
  return value.replace(CTRL_RE, '').trim().slice(0, maxLen)
}

function normalizePrefix(raw) {
  const s = trimStr(raw)
  if (!s || s === '/') return ''
  const withLead = s.startsWith('/') ? s : `/${s}`
  return withLead.replace(/\/+$/, '')
}

function normalizeHttpBaseUrl(raw, fieldName) {
  const s = trimStr(raw)
  if (!s) return ''
  let parsed
  try {
    parsed = new URL(s)
  } catch {
    throw new Error(`Invalid ${fieldName}: must be an http(s) URL`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid ${fieldName}: protocol must be http: or https:`)
  }
  if (parsed.search || parsed.hash) {
    throw new Error(`Invalid ${fieldName}: must not contain query or hash fragments`)
  }
  return parsed.toString().replace(/\/+$/, '')
}

function normalizeOrigin(raw, fieldName) {
  const s = trimStr(raw)
  if (!s) return ''
  let parsed
  try {
    parsed = new URL(s)
  } catch {
    throw new Error(`Invalid ${fieldName}: must be a valid http(s) origin`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid ${fieldName}: protocol must be http: or https:`)
  }
  return parsed.origin
}

function parseList(raw) {
  if (!raw) return []
  const items = Array.isArray(raw) ? raw : String(raw).split(',')
  const out = []
  for (const item of items) {
    const trimmed = trimStr(item)
    if (trimmed) out.push(trimmed)
  }
  return out
}

export function normalizeRelPath(input) {
  const raw = trimStr(input)
  if (!raw || raw === '~' || raw === '~/' || raw === '/' || raw === '.') return ''
  let s = raw
  if (s.startsWith('~/')) s = s.slice(2)
  else if (s.startsWith('/')) s = s.slice(1)
  s = s.replace(/\/+$/, '')
  if (!s) return ''

  const out = []
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..' || seg.includes('\0')) {
      throw new Error(`Invalid path: "${seg === '..' ? '..' : '\\0'}" is not allowed`)
    }
    out.push(seg)
  }
  return out.join('/')
}

export function parseChannel(rawChannel, boards = null) {
  const raw = trimStr(rawChannel).replace(/^#/, '')
  if (!raw) return null

  let board = ''
  let channel = ''
  if (raw.includes('/')) {
    const parts = raw.split('/')
    if (parts.length !== 2 || !ID_RE.test(parts[0]) || !ID_RE.test(parts[1])) {
      throw new Error(`Invalid channel identifier: "${rawChannel}"`)
    }
    ;[board, channel] = parts
  } else {
    if (!ID_RE.test(raw)) {
      throw new Error(`Invalid channel identifier: "${rawChannel}"`)
    }
    channel = raw
    board = 'public'
    if (Array.isArray(boards)) {
      for (const b of boards) {
        if (b && Array.isArray(b.channels) && b.channels.some((c) => c && c.id === channel)) {
          board = b.id
          break
        }
      }
    }
  }

  return { board, channel, key: `${board}/${channel}` }
}

function channelExistsInBoards(target, boards) {
  if (!Array.isArray(boards)) return true
  for (const b of boards) {
    if (b && b.id === target.board && Array.isArray(b.channels)) {
      if (b.channels.some((c) => c && c.id === target.channel)) return true
    }
  }
  return false
}

function truncateUtf8Bytes(str, maxBytes) {
  if (maxBytes <= 0) return ''
  const buf = Buffer.from(str, 'utf8')
  if (buf.length <= maxBytes) return str
  let end = maxBytes
  // Walk back past UTF-8 continuation bytes (10xxxxxx) so we never split a codepoint.
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1
  }
  if (end === 0) return ''
  const candidate = buf.subarray(0, end).toString('utf8')
  // Guard against incomplete trailing multi-byte sequence decoded as replacement char.
  if (Buffer.byteLength(candidate, 'utf8') <= maxBytes && !candidate.endsWith('\uFFFD')) {
    return candidate
  }
  // Fallback: shrink by one codepoint at a time.
  let safeEnd = end
  while (safeEnd > 0) {
    safeEnd -= 1
    while (safeEnd > 0 && (buf[safeEnd] & 0xc0) === 0x80) safeEnd -= 1
    const sub = buf.subarray(0, safeEnd).toString('utf8')
    if (Buffer.byteLength(sub, 'utf8') <= maxBytes) return sub
  }
  return ''
}

function parseContentRange(headerValue) {
  if (!headerValue) return null
  const m = /^bytes\s+(?:(\d+)-(\d+)|\*)\/(\d+|\*)$/i.exec(String(headerValue).trim())
  if (!m) return null
  return {
    start: m[1] !== undefined ? Number(m[1]) : null,
    end: m[2] !== undefined ? Number(m[2]) : null,
    total: m[3] === '*' ? null : Number(m[3]),
  }
}

function makeHttpError(status, message, data = null) {
  const err = new Error(message || `HTTP ${status}`)
  err.status = status
  if (data !== null) err.data = data
  return err
}

function createSseParser(onEvent) {
  const decoder = new StringDecoder('utf8')
  let buffer = ''
  let eventName = 'message'
  let dataLines = []

  function dispatch() {
    if (dataLines.length === 0) {
      eventName = 'message'
      return
    }
    const rawData = dataLines.join('\n')
    const currentEvent = eventName || 'message'
    eventName = 'message'
    dataLines = []
    onEvent({ event: currentEvent, data: rawData })
  }

  function processLine(line) {
    if (line === '') {
      dispatch()
      return
    }
    if (line.startsWith(':')) return // SSE comment / heartbeat
    const colonIdx = line.indexOf(':')
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx)
    let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1)
    if (value.startsWith(' ')) value = value.slice(1)

    if (field === 'event') {
      eventName = value || 'message'
    } else if (field === 'data') {
      dataLines.push(value)
    }
  }

  return {
    push(chunk) {
      buffer += decoder.write(chunk)
      let start = 0
      for (let i = 0; i < buffer.length; i++) {
        const ch = buffer[i]
        if (ch === '\n') {
          const lineEnd = i > start && buffer[i - 1] === '\r' ? i - 1 : i
          processLine(buffer.slice(start, lineEnd))
          start = i + 1
        }
      }
      if (start > 0) buffer = buffer.slice(start)
    },
    end() {
      buffer += decoder.end()
      if (buffer.length > 0) {
        const clean = buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer
        processLine(clean)
        buffer = ''
      }
      dispatch()
    },
  }
}

export function loadStudioClientConfig(env = process.env) {
  const src = env && typeof env === 'object' ? env : {}
  const timeoutRaw = trimStr(src.STUDIO_TIMEOUT_MS)
  const parsedTimeout = timeoutRaw ? Number(timeoutRaw) : undefined

  return {
    portalUrl: trimStr(src.STUDIO_PORTAL_URL) || undefined,
    portalPrefix: normalizePrefix(src.STUDIO_PORTAL_PREFIX ?? ''),
    caFile: trimStr(src.STUDIO_PORTAL_CA_FILE) || undefined,
    portalServername: trimStr(src.STUDIO_PORTAL_SERVERNAME) || undefined,
    portalOrigin: trimStr(src.STUDIO_PORTAL_ORIGIN) || undefined,
    bridgeHeader: trimStr(src.STUDIO_BRIDGE_HEADER) || undefined,
    bridgeSecretFile: trimStr(src.STUDIO_BRIDGE_SECRET_FILE) || undefined,
    bridgeSecret: trimStr(src.STUDIO_BRIDGE_SECRET) || undefined,
    allowedAccounts: parseList(src.STUDIO_ALLOWED_ACCOUNTS),
    collabOrigin: trimStr(src.STUDIO_COLLAB_ORIGIN) || undefined,
    filesOrigin: trimStr(src.STUDIO_FILES_ORIGIN) || undefined,
    timeoutMs: Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS,
    senderLabel: trimStr(src.STUDIO_SENDER_LABEL) || 'MCP',
  }
}

export function createStudioClient(options = {}) {
  const portalUrl = normalizeHttpBaseUrl(options.portalUrl, 'portalUrl')
  const portalPrefix = normalizePrefix(options.portalPrefix ?? '')
  const directCollabOrigin = normalizeHttpBaseUrl(options.collabOrigin, 'collabOrigin')
  const directFilesOrigin = normalizeHttpBaseUrl(options.filesOrigin, 'filesOrigin')

  const collabBaseUrl = directCollabOrigin || (portalUrl ? `${portalUrl}${portalPrefix}/collab` : '')
  const filesBaseUrl = directFilesOrigin || (portalUrl ? `${portalUrl}${portalPrefix}/files` : '')

  if (!collabBaseUrl && !filesBaseUrl) {
    throw new Error('createStudioClient requires portalUrl or at least one of collabOrigin / filesOrigin')
  }

  const portalOrigin = normalizeOrigin(options.portalOrigin, 'portalOrigin')
  const portalServername = trimStr(options.portalServername) || undefined
  const caFile = trimStr(options.caFile) || undefined

  let caCert = options.caCert
  if (caCert === undefined && caFile) {
    caCert = fs.readFileSync(caFile, 'utf8')
  }

  const bridgeHeader = trimStr(options.bridgeHeader) || ''
  const bridgeSecretFile = trimStr(options.bridgeSecretFile) || ''
  let bridgeSecret = trimStr(options.bridgeSecret) || ''
  if (!bridgeSecret && bridgeSecretFile) {
    bridgeSecret = fs.readFileSync(bridgeSecretFile, 'utf8').trim()
  }

  if ((bridgeHeader && !bridgeSecret) || (!bridgeHeader && bridgeSecret)) {
    throw new Error('Both bridgeHeader and bridgeSecret (or bridgeSecretFile) must be provided together')
  }
  if (bridgeHeader && !HEADER_TOKEN_RE.test(bridgeHeader)) {
    throw new Error(`Invalid bridgeHeader name: "${bridgeHeader}"`)
  }

  const defaultTimeoutMs = Math.max(
    100,
    Number(options.timeoutMs ?? DEFAULT_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
  )
  const defaultSenderLabel = cleanCollabText(options.senderLabel ?? 'MCP', MAX_NICK_LEN) || 'MCP'
  const allowedAccounts = parseList(options.allowedAccounts)

  function buildRequestOptions(urlString, { method = 'GET', headers = {}, bodyBuf = null } = {}) {
    const parsedUrl = new URL(urlString)
    const isHttps = parsedUrl.protocol === 'https:'
    const reqHeaders = { ...headers }

    if (bridgeHeader && bridgeSecret) {
      reqHeaders[bridgeHeader] = bridgeSecret
    }

    const upperMethod = String(method).toUpperCase()
    if (upperMethod !== 'GET' && upperMethod !== 'HEAD') {
      if (!reqHeaders.Origin && !reqHeaders.origin) {
        reqHeaders.Origin = portalOrigin || parsedUrl.origin
      }
      const payload = bodyBuf ?? Buffer.alloc(0)
      reqHeaders['Content-Length'] = String(payload.length)
    } else if (portalOrigin && !reqHeaders.Origin && !reqHeaders.origin) {
      reqHeaders.Origin = portalOrigin
    }

    const reqOpts = {
      protocol: parsedUrl.protocol,
      hostname: parsedUrl.hostname,
      port: parsedUrl.port ? Number(parsedUrl.port) : isHttps ? 443 : 80,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method: upperMethod,
      headers: reqHeaders,
      agent: false,
    }

    if (isHttps) {
      reqOpts.rejectUnauthorized = true
      if (caCert !== undefined) reqOpts.ca = caCert
      if (portalServername) reqOpts.servername = portalServername
    }

    return { isHttps, reqOpts }
  }

  function sendRequest(urlString, { method = 'GET', headers = {}, bodyBuf = null, timeoutMs = defaultTimeoutMs, maxBodyBytes = 256 * 1024 } = {}) {
    return new Promise((resolve, reject) => {
      const { isHttps, reqOpts } = buildRequestOptions(urlString, { method, headers, bodyBuf })
      const mod = isHttps ? https : http
      let settled = false
      let timer = null

      const finish = (err, value) => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        if (err) reject(err)
        else resolve(value)
      }

      const req = mod.request(reqOpts, (res) => {
        const chunks = []
        let total = 0
        res.on('data', (chunk) => {
          if (settled) return
          total += chunk.length
          if (total > maxBodyBytes) {
            finish(makeHttpError(res.statusCode || 500, `Response exceeded ${maxBodyBytes} bytes`))
            req.destroy()
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => {
          finish(null, {
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          })
        })
        res.on('error', (err) => finish(err))
      })

      req.on('error', (err) => finish(err))

      timer = setTimeout(() => {
        const err = new Error(`Request timed out after ${timeoutMs}ms: ${method} ${urlString}`)
        err.code = 'ETIMEDOUT'
        finish(err)
        req.destroy()
      }, timeoutMs)

      if (bodyBuf && bodyBuf.length > 0) {
        req.end(bodyBuf)
      } else {
        req.end()
      }
    })
  }

  async function requestJson(urlString, { method = 'GET', headers = {}, jsonBody = undefined, timeoutMs = defaultTimeoutMs } = {}) {
    const reqHeaders = { Accept: 'application/json', ...headers }
    let bodyBuf = null
    if (jsonBody !== undefined) {
      bodyBuf = Buffer.from(JSON.stringify(jsonBody), 'utf8')
      reqHeaders['Content-Type'] = 'application/json; charset=utf-8'
    }

    const res = await sendRequest(urlString, { method, headers: reqHeaders, bodyBuf, timeoutMs })
    const text = res.body.toString('utf8')
    let data = {}
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = { error: text }
      }
    }

    if (res.status < 200 || res.status >= 300) {
      const msg = (data && typeof data.error === 'string' && data.error) || `HTTP ${res.status}`
      throw makeHttpError(res.status, msg, data)
    }

    return data
  }

  function requireCollabBase() {
    if (!collabBaseUrl) {
      throw new Error('Collab endpoint is not configured (set portalUrl or collabOrigin)')
    }
    return collabBaseUrl
  }

  function requireFilesBase() {
    if (!filesBaseUrl) {
      throw new Error('Files endpoint is not configured (set portalUrl or filesOrigin)')
    }
    return filesBaseUrl
  }

  function withCollabSession({ senderLabel = defaultSenderLabel, timeoutMs = defaultTimeoutMs } = {}, fn) {
    const base = requireCollabBase()
    const cleanSender = cleanCollabText(senderLabel, MAX_NICK_LEN) || defaultSenderLabel
    const effectiveTimeout = Math.max(100, Number(timeoutMs) || defaultTimeoutMs)
    const eventsUrl = `${base}/events`
    const sendUrl = `${base}/send`

    return new Promise((resolve, reject) => {
      const { isHttps, reqOpts } = buildRequestOptions(eventsUrl, {
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          'Cache-Control': 'no-cache',
        },
      })
      const mod = isHttps ? https : http

      let closed = false
      let settled = false
      let sseRes = null
      let timer = null
      let clientId = null
      let welcomePayload = null
      let welcomeWaiter = null
      let helloStarted = false

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        closed = true
        try {
          sseRes?.destroy()
        } catch {}
        try {
          req.destroy()
        } catch {}
      }

      const fail = (err) => {
        if (settled) return
        settled = true
        cleanup()
        if (welcomeWaiter) {
          const w = welcomeWaiter
          welcomeWaiter = null
          w.reject(err)
        }
        reject(err)
      }

      const succeed = (val) => {
        if (settled) return
        settled = true
        cleanup()
        resolve(val)
      }

      const waitForWelcomePayload = () => {
        if (welcomePayload) return Promise.resolve(welcomePayload)
        return new Promise((res, rej) => {
          welcomeWaiter = { resolve: res, reject: rej }
        })
      }

      const sendEvent = async (type, payload) => {
        if (!clientId) throw new Error('Collab SSE session has no clientId')
        const result = await requestJson(sendUrl, {
          method: 'POST',
          jsonBody: { clientId, type, payload },
          timeoutMs: effectiveTimeout,
        })
        if (!result || result.ok !== true) {
          throw new Error(`Collab /send rejected "${type}": ${JSON.stringify(result)}`)
        }
        return result
      }

      const parser = createSseParser(({ data }) => {
        if (closed || settled) return
        let msg
        try {
          msg = JSON.parse(data)
        } catch {
          return
        }
        if (!msg || typeof msg !== 'object') return

        // Frame 1: initial SSE session token
        if (!clientId && msg.type === 'welcome' && typeof msg.clientId === 'string') {
          clientId = msg.clientId
          if (!helloStarted) {
            helloStarted = true
            ;(async () => {
              const welcomePromise = waitForWelcomePayload()
              await sendEvent('hello', { name: cleanSender })
              const welcome = await welcomePromise
              const out = await fn({ clientId, sender: cleanSender, welcome, sendEvent })
              succeed(out)
            })().catch(fail)
          }
          return
        }

        // Frame 2: full room snapshot returned after `hello`
        if (msg.type === 'welcome' && msg.payload && typeof msg.payload === 'object' && msg.payload.self) {
          welcomePayload = msg.payload
          if (welcomeWaiter) {
            const w = welcomeWaiter
            welcomeWaiter = null
            w.resolve(welcomePayload)
          }
        }
      })

      const req = mod.request(reqOpts, (res) => {
        sseRes = res
        if ((res.statusCode || 0) !== 200) {
          const chunks = []
          let size = 0
          res.on('data', (chunk) => {
            if (size < 4096) {
              chunks.push(chunk.subarray(0, 4096 - size))
              size += chunk.length
            }
          })
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8').trim()
            let msg = `Collab SSE failed with HTTP ${res.statusCode}`
            try {
              const parsed = JSON.parse(text)
              if (parsed?.error) msg = parsed.error
            } catch {
              if (text) msg = `${msg}: ${text}`
            }
            fail(makeHttpError(res.statusCode || 500, msg))
          })
          res.on('error', fail)
          return
        }

        res.on('data', (chunk) => {
          if (!closed && !settled) parser.push(chunk)
        })
        res.on('end', () => {
          if (!closed && !settled) {
            parser.end()
            if (!settled) {
              fail(new Error('Collab SSE stream ended before session completed'))
            }
          }
        })
        res.on('error', (err) => {
          if (!closed && !settled) fail(err)
        })
      })

      req.on('error', (err) => {
        if (!closed && !settled) fail(err)
      })

      timer = setTimeout(() => {
        const err = new Error(`Collab session timed out after ${effectiveTimeout}ms`)
        err.code = 'ETIMEDOUT'
        fail(err)
      }, effectiveTimeout)

      req.end()
    })
  }

  async function collabSnapshot({ channel, senderLabel, timeoutMs } = {}) {
    if (channel !== undefined && channel !== null && trimStr(channel) !== '') {
      // Syntax validation before opening network connection
      parseChannel(channel)
    }

    return withCollabSession({ senderLabel, timeoutMs }, ({ welcome }) => {
      const boards = Array.isArray(welcome.boards) ? welcome.boards : []
      const target = channel !== undefined && channel !== null && trimStr(channel) !== ''
        ? parseChannel(channel, boards)
        : null

      const rawLocations = Array.isArray(welcome.locations) ? welcome.locations : []
      const locById = new Map()
      for (const item of rawLocations) {
        if (item && typeof item.id === 'string' && item.loc) {
          locById.set(item.id, item.loc)
        }
      }

      const rawPeers = Array.isArray(welcome.peers) ? welcome.peers : []
      const peers = rawPeers.map((p) => ({
        id: p.id,
        name: p.name,
        colorIdx: p.colorIdx,
        location: locById.get(p.id) || null,
      }))

      const selfId = welcome.self?.id
      const rawDirectory = Array.isArray(welcome.directory) ? welcome.directory : []
      const directory = selfId ? rawDirectory.filter((u) => u && u.id !== selfId) : rawDirectory

      const rawHistory = Array.isArray(welcome.history) ? welcome.history : []
      const history = target
        ? rawHistory.filter(
            (m) => m && m.to?.kind === 'channel' && m.to.board === target.board && m.to.channel === target.channel,
          )
        : rawHistory.filter((m) => m && m.to?.kind === 'channel')

      return {
        boards,
        channel: target ? target.key : null,
        onlineCount: peers.length,
        peers,
        locations: rawLocations,
        directory,
        history,
      }
    })
  }

  async function collabPost({ channel = 'public/lobby', text, senderLabel, timeoutMs } = {}) {
    if (typeof text !== 'string') {
      throw new Error('collabPost requires a non-empty string text')
    }
    const stripped = text.replace(CTRL_RE, '').trim()
    if (!stripped) {
      throw new Error('collabPost text must not be empty')
    }
    if (stripped.length > MAX_CHAT_LEN) {
      throw new Error(`collabPost text exceeds maximum length of ${MAX_CHAT_LEN} characters`)
    }
    const initialTarget = parseChannel(channel || 'public/lobby')
    if (!initialTarget) {
      throw new Error('collabPost requires a valid channel')
    }

    return withCollabSession({ senderLabel, timeoutMs }, async ({ sender, welcome, sendEvent }) => {
      const boards = Array.isArray(welcome.boards) ? welcome.boards : []
      const target = parseChannel(channel || 'public/lobby', boards)
      if (!target || !channelExistsInBoards(target, boards)) {
        const available = boards.flatMap((b) => (b.channels || []).map((c) => `${b.id}/${c.id}`))
        throw new Error(
          `Unknown collab channel "${channel}". Available channels: ${available.join(', ') || '(none)'}`,
        )
      }

      await sendEvent('local:chat', {
        text: stripped,
        to: { kind: 'channel', board: target.board, channel: target.channel },
      })

      return {
        ok: true,
        channel: target.key,
        board: target.board,
        channelId: target.channel,
        sender,
        text: stripped,
      }
    })
  }

  async function filesList({ path = '', showHidden = false, timeoutMs = defaultTimeoutMs } = {}) {
    const base = requireFilesBase()
    const relPath = normalizeRelPath(path)
    const qs = `path=${encodeURIComponent(relPath)}&hidden=${showHidden ? '1' : '0'}`
    const data = await requestJson(`${base}/api/list?${qs}`, {
      method: 'GET',
      headers: { 'X-Desktop-Files': '1' },
      timeoutMs,
    })

    const rawEntries = Array.isArray(data.entries) ? data.entries : []
    const entries = rawEntries.map((e) => {
      const isDir = e?.type === 'dir' || e?.dir === true || e?.kind === 'dir'
      return {
        name: String(e?.name ?? ''),
        type: isDir ? 'dir' : 'file',
        size: typeof e?.size === 'number' && Number.isFinite(e.size) ? e.size : 0,
        mtime: e?.mtime ?? null,
        link: Boolean(e?.link),
        protected: Boolean(e?.protected),
        broken: Boolean(e?.broken),
      }
    })

    const resolvedPath = typeof data.path === 'string' ? normalizeRelPath(data.path) : relPath
    return {
      path: resolvedPath,
      displayPath: resolvedPath ? `~/${resolvedPath}` : '~',
      entries,
      skipped: Number(data.skipped) || 0,
      free: data.free ?? null,
    }
  }

  function downloadFileCapped(urlString, { maxDownloadBytes, useRange, timeoutMs }) {
    return new Promise((resolve, reject) => {
      const headers = {}
      if (useRange) {
        headers.Range = `bytes=0-${maxDownloadBytes - 1}`
      }
      const { isHttps, reqOpts } = buildRequestOptions(urlString, { method: 'GET', headers })
      const mod = isHttps ? https : http

      let settled = false
      let abortedEarly = false
      let timer = null

      const finish = (err, value) => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        if (err) reject(err)
        else resolve(value)
      }

      const req = mod.request(reqOpts, (res) => {
        const status = res.statusCode || 0
        const contentRange = parseContentRange(res.headers['content-range'])
        const contentLengthHeader = res.headers['content-length']
        const contentLength = contentLengthHeader !== undefined ? Number(contentLengthHeader) : null

        if (status === 416) {
          res.resume()
          finish(null, {
            status: 416,
            buffer: Buffer.alloc(0),
            sourceTruncated: false,
            totalBytes: contentRange?.total ?? null,
          })
          return
        }

        if (status < 200 || status >= 300) {
          const errChunks = []
          let errLen = 0
          res.on('data', (chunk) => {
            if (errLen < 4096) {
              errChunks.push(chunk.subarray(0, 4096 - errLen))
              errLen += chunk.length
            }
          })
          res.on('end', () => {
            const text = Buffer.concat(errChunks).toString('utf8').trim()
            let msg = `Failed to read file (HTTP ${status})`
            try {
              const parsed = JSON.parse(text)
              if (parsed?.error) msg = parsed.error
            } catch {
              if (text) msg = `${msg}: ${text}`
            }
            finish(makeHttpError(status, msg))
          })
          res.on('error', (err) => finish(err))
          return
        }

        let totalBytes = null
        let sourceTruncated = false
        if (contentRange && contentRange.total !== null) {
          totalBytes = contentRange.total
          if (contentRange.end !== null && contentRange.end + 1 < contentRange.total) {
            sourceTruncated = true
          }
        } else if (status === 200 && Number.isFinite(contentLength)) {
          totalBytes = contentLength
          if (contentLength > maxDownloadBytes) {
            sourceTruncated = true
          }
        }

        const chunks = []
        let received = 0

        res.on('data', (chunk) => {
          if (settled || abortedEarly) return
          const remain = maxDownloadBytes - received
          const slice = chunk.length > remain ? chunk.subarray(0, remain) : chunk

          // Immediately reject binary files containing NUL bytes
          if (slice.includes(0)) {
            abortedEarly = true
            req.destroy()
            const err = new Error('Binary file detected (contains NUL bytes); cannot read as text')
            err.code = 'BINARY_FILE'
            finish(err)
            return
          }

          if (slice.length > 0) {
            chunks.push(slice)
            received += slice.length
          }

          if (chunk.length > remain) {
            sourceTruncated = true
            abortedEarly = true
            req.destroy()
            finish(null, {
              status,
              buffer: Buffer.concat(chunks, received),
              sourceTruncated,
              totalBytes,
            })
            return
          }

          if (received >= maxDownloadBytes && sourceTruncated) {
            abortedEarly = true
            req.destroy()
            finish(null, {
              status,
              buffer: Buffer.concat(chunks, received),
              sourceTruncated,
              totalBytes,
            })
          }
        })

        res.on('end', () => {
          if (!settled && !abortedEarly) {
            finish(null, {
              status,
              buffer: Buffer.concat(chunks, received),
              sourceTruncated,
              totalBytes: totalBytes ?? received,
            })
          }
        })

        res.on('error', (err) => {
          if (!settled && !abortedEarly) finish(err)
        })
      })

      req.on('error', (err) => {
        if (!settled && !abortedEarly) finish(err)
      })

      timer = setTimeout(() => {
        const err = new Error(`File read timed out after ${timeoutMs}ms`)
        err.code = 'ETIMEDOUT'
        abortedEarly = true
        req.destroy()
        finish(err)
      }, timeoutMs)

      req.end()
    })
  }

  async function filesRead({
    path,
    startLine = 1,
    endLine = null,
    maxBytes = DEFAULT_MAX_READ_BYTES,
    maxDownloadBytes = DEFAULT_MAX_DOWNLOAD_BYTES,
    timeoutMs = defaultTimeoutMs,
  } = {}) {
    const base = requireFilesBase()
    const relPath = normalizeRelPath(path)
    if (!relPath) {
      throw new Error('filesRead requires a non-empty file path')
    }

    const start = Number(startLine)
    if (!Number.isInteger(start) || start < 1) {
      throw new Error('startLine must be a positive integer (>= 1)')
    }

    let end = null
    if (endLine !== null && endLine !== undefined) {
      end = Number(endLine)
      if (!Number.isInteger(end) || end < start) {
        throw new Error('endLine must be an integer >= startLine')
      }
    }

    const parsedMaxBytes = Number(maxBytes)
    if (!Number.isFinite(parsedMaxBytes) || parsedMaxBytes < 1) {
      throw new Error('maxBytes must be a positive number')
    }
    const effectiveMaxBytes = Math.min(Math.floor(parsedMaxBytes), DEFAULT_MAX_READ_BYTES)
    const effectiveDownloadBytes = Math.max(
      effectiveMaxBytes,
      Math.min(Math.floor(Number(maxDownloadBytes) || DEFAULT_MAX_DOWNLOAD_BYTES), 4 * 1024 * 1024),
    )

    const url = `${base}/dl?p=${encodeURIComponent(relPath)}`
    let dl = await downloadFileCapped(url, {
      maxDownloadBytes: effectiveDownloadBytes,
      useRange: true,
      timeoutMs,
    })

    if (dl.status === 416) {
      if (dl.totalBytes === 0) {
        return {
          path: relPath,
          content: '',
          startLine: 0,
          endLine: 0,
          nextStartLine: null,
          totalLines: 0,
          loadedLines: 0,
          truncated: false,
          truncatedByBytes: false,
          sourceTruncated: false,
          byteLength: 0,
          totalBytes: 0,
        }
      }
      dl = await downloadFileCapped(url, {
        maxDownloadBytes: effectiveDownloadBytes,
        useRange: false,
        timeoutMs,
      })
    }

    if (dl.buffer.length === 0) {
      return {
        path: relPath,
        content: '',
        startLine: 0,
        endLine: 0,
        nextStartLine: null,
        totalLines: 0,
        loadedLines: 0,
        truncated: false,
        truncatedByBytes: false,
        sourceTruncated: false,
        byteLength: 0,
        totalBytes: dl.totalBytes ?? 0,
      }
    }

    let rawText = new TextDecoder('utf-8', { fatal: false }).decode(dl.buffer)
    rawText = rawText.replace(/\r\n/g, '\n')

    let lines
    if (dl.sourceTruncated) {
      const split = rawText.split('\n')
      // Drop potentially incomplete trailing fragment cut off at the raw download boundary
      lines = split.length > 1 ? split.slice(0, -1) : split
    } else {
      if (rawText.endsWith('\n')) rawText = rawText.slice(0, -1)
      lines = rawText.split('\n')
    }

    const totalLines = dl.sourceTruncated ? null : lines.length

    if (start > lines.length) {
      if (dl.sourceTruncated) {
        const notice = truncateUtf8Bytes(
          `--- [truncated: start_line=${start} exceeds ${lines.length} lines loaded within ${effectiveDownloadBytes}-byte download cap] ---`,
          effectiveMaxBytes,
        )
        return {
          path: relPath,
          content: notice,
          startLine: start,
          endLine: 0,
          nextStartLine: null,
          totalLines: null,
          loadedLines: lines.length,
          truncated: true,
          truncatedByBytes: false,
          sourceTruncated: true,
          byteLength: Buffer.byteLength(notice, 'utf8'),
          totalBytes: dl.totalBytes,
        }
      }
      return {
        path: relPath,
        content: '',
        startLine: start,
        endLine: 0,
        nextStartLine: null,
        totalLines: lines.length,
        loadedLines: lines.length,
        truncated: false,
        truncatedByBytes: false,
        sourceTruncated: false,
        byteLength: 0,
        totalBytes: dl.totalBytes,
      }
    }

    const sliceEndLine = end !== null ? Math.min(end, lines.length) : lines.length
    const gutterWidth = Math.max(4, String(sliceEndLine).length)

    const buildFooter = (fromLine, toLine, nextStart, reason) => {
      const totalPart = totalLines !== null ? ` of ${totalLines}` : ''
      const nextPart = nextStart !== null ? `; continue with start_line=${nextStart}` : ''
      return `\n--- [truncated (${reason}): lines ${fromLine}-${toLine}${totalPart}${nextPart}] ---`
    }

    const outLines = []
    let outBytes = 0
    let actualEndLine = start - 1
    let truncatedByBytes = false

    for (let lineNo = start; lineNo <= sliceEndLine; lineNo++) {
      const formatted = `${String(lineNo).padStart(gutterWidth, ' ')} | ${lines[lineNo - 1]}`
      const sepBytes = outLines.length > 0 ? 1 : 0
      const lineBytes = Buffer.byteLength(formatted, 'utf8')

      const moreAfterThis = lineNo < lines.length || dl.sourceTruncated
      // Reserve space using the longest reason label ("download-cap") so the final footer always fits.
      const footerIfMore = moreAfterThis
        ? buildFooter(start, lineNo, lineNo + 1, 'download-cap')
        : ''
      const footerBytes = footerIfMore ? Buffer.byteLength(footerIfMore, 'utf8') : 0

      if (outBytes + sepBytes + lineBytes + footerBytes <= effectiveMaxBytes) {
        outLines.push(formatted)
        outBytes += sepBytes + lineBytes
        actualEndLine = lineNo
      } else {
        truncatedByBytes = true
        if (outLines.length === 0) {
          // Even a single line exceeds maxBytes: safely slice it at a UTF-8 boundary.
          const footer = buildFooter(start, start, start + 1, 'max-bytes')
          const fBytes = Buffer.byteLength(footer, 'utf8')
          const budget = Math.max(0, effectiveMaxBytes - fBytes)
          if (budget > 0) {
            outLines.push(truncateUtf8Bytes(formatted, budget))
            actualEndLine = start
          } else {
            outLines.push(truncateUtf8Bytes(formatted, effectiveMaxBytes))
            actualEndLine = start
          }
        }
        break
      }
    }

    const hasMoreLoaded = actualEndLine < lines.length
    const hasMore = truncatedByBytes || hasMoreLoaded || dl.sourceTruncated
    const nextStartLine = hasMore && actualEndLine >= start ? actualEndLine + 1 : null

    let content = outLines.join('\n')
    if (hasMore) {
      const reason = truncatedByBytes
        ? 'max-bytes'
        : dl.sourceTruncated && !hasMoreLoaded
          ? 'download-cap'
          : 'range'
      const footer = buildFooter(start, actualEndLine, nextStartLine, reason)
      if (Buffer.byteLength(content, 'utf8') + Buffer.byteLength(footer, 'utf8') <= effectiveMaxBytes) {
        content += footer
      } else {
        content = truncateUtf8Bytes(content, effectiveMaxBytes)
      }
    }

    return {
      path: relPath,
      content,
      startLine: start,
      endLine: actualEndLine,
      nextStartLine,
      totalLines,
      loadedLines: lines.length,
      truncated: hasMore,
      truncatedByBytes,
      sourceTruncated: dl.sourceTruncated,
      byteLength: Buffer.byteLength(content, 'utf8'),
      totalBytes: dl.totalBytes,
    }
  }

  return {
    mode: portalUrl ? (directCollabOrigin || directFilesOrigin ? 'hybrid' : 'portal') : 'direct',
    collabBaseUrl,
    filesBaseUrl,
    portalOrigin: portalOrigin || null,
    allowedAccounts,
    collabSnapshot,
    collabPost,
    filesList,
    filesRead,
  }
}
