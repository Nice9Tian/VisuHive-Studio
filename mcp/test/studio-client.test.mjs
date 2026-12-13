import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

import { createCollabServer } from '../../server/collab-server.mjs'
import {
  createStudioClient,
  loadStudioClientConfig,
  normalizeRelPath,
  parseChannel,
  DEFAULT_MAX_READ_BYTES,
} from '../studio-client.mjs'

function generateSelfSignedCert(dir, prefix, cn) {
  const keyPath = path.join(dir, `${prefix}.key.pem`)
  const certPath = path.join(dir, `${prefix}.cert.pem`)
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-sha256',
      '-days',
      '1',
      '-subj',
      `/CN=${cn}`,
      '-addext',
      `subjectAltName=DNS:${cn}`,
      '-keyout',
      keyPath,
      '-out',
      certPath,
    ],
    { stdio: 'pipe' },
  )
  return {
    keyPath,
    certPath,
    key: fs.readFileSync(keyPath, 'utf8'),
    cert: fs.readFileSync(certPath, 'utf8'),
  }
}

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

async function waitForPeerCount(baseUrl, expected, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl}/state`)
    const data = await res.json()
    last = data.peers
    if (data.peers === expected) return data
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error(`Expected ${expected} peers at ${baseUrl}/state, got ${last}`)
}

test('loadStudioClientConfig, URL modes, normalizeRelPath, and parseChannel', () => {
  const cfg = loadStudioClientConfig({
    STUDIO_PORTAL_URL: 'https://127.0.0.1:2225/',
    STUDIO_PORTAL_PREFIX: 'workspace/',
    STUDIO_PORTAL_CA_FILE: '/tmp/example-ca.pem',
    STUDIO_PORTAL_SERVERNAME: 'portal.example.test',
    STUDIO_PORTAL_ORIGIN: 'https://portal.example.test/',
    STUDIO_BRIDGE_HEADER: 'X-Studio-Bridge',
    STUDIO_BRIDGE_SECRET_FILE: '/tmp/example-secret',
    STUDIO_ALLOWED_ACCOUNTS: 'acc_studio_test_1, acc_studio_test_2',
    STUDIO_TIMEOUT_MS: '5000',
    STUDIO_SENDER_LABEL: 'Studio Bot',
  })

  assert.equal(cfg.portalUrl, 'https://127.0.0.1:2225/')
  assert.equal(cfg.portalPrefix, '/workspace')
  assert.equal(cfg.portalServername, 'portal.example.test')
  assert.equal(cfg.portalOrigin, 'https://portal.example.test/')
  assert.equal(cfg.bridgeHeader, 'X-Studio-Bridge')
  assert.deepEqual(cfg.allowedAccounts, ['acc_studio_test_1', 'acc_studio_test_2'])
  assert.equal(cfg.timeoutMs, 5000)
  assert.equal(cfg.senderLabel, 'Studio Bot')

  const portalClient = createStudioClient({
    portalUrl: 'https://127.0.0.1:2225/',
    portalPrefix: 'workspace/',
    portalOrigin: 'https://portal.example.test',
    bridgeHeader: 'X-Studio-Bridge',
    bridgeSecret: 'secret-token-123',
    allowedAccounts: cfg.allowedAccounts,
  })
  assert.equal(portalClient.mode, 'portal')
  assert.equal(portalClient.collabBaseUrl, 'https://127.0.0.1:2225/workspace/collab')
  assert.equal(portalClient.filesBaseUrl, 'https://127.0.0.1:2225/workspace/files')
  assert.equal(portalClient.portalOrigin, 'https://portal.example.test')

  const directClient = createStudioClient({
    collabOrigin: 'http://127.0.0.1:20048/',
    filesOrigin: 'http://127.0.0.1:20049/',
  })
  assert.equal(directClient.mode, 'direct')
  assert.equal(directClient.collabBaseUrl, 'http://127.0.0.1:20048')
  assert.equal(directClient.filesBaseUrl, 'http://127.0.0.1:20049')

  assert.throws(() => createStudioClient({}), /requires portalUrl/i)
  assert.throws(
    () => createStudioClient({ portalUrl: 'https://127.0.0.1:2225', bridgeHeader: 'X-Studio-Bridge' }),
    /must be provided together/i,
  )
  assert.throws(
    () =>
      createStudioClient({
        portalUrl: 'https://127.0.0.1:2225',
        bridgeHeader: 'Bad Header',
        bridgeSecret: 'abc',
      }),
    /Invalid bridgeHeader/i,
  )

  assert.equal(normalizeRelPath(''), '')
  assert.equal(normalizeRelPath('/'), '')
  assert.equal(normalizeRelPath('.'), '')
  assert.equal(normalizeRelPath('~'), '')
  assert.equal(normalizeRelPath('~/'), '')
  assert.equal(normalizeRelPath('~/src/index.js'), 'src/index.js')
  assert.equal(normalizeRelPath('/src//sub/./file.mjs/'), 'src/sub/file.mjs')
  assert.throws(() => normalizeRelPath('../etc/passwd'), /Invalid path/i)
  assert.throws(() => normalizeRelPath('a/../../b'), /Invalid path/i)
  assert.throws(() => normalizeRelPath('a/\0b'), /Invalid path/i)

  assert.deepEqual(parseChannel('lobby'), { board: 'public', channel: 'lobby', key: 'public/lobby' })
  assert.deepEqual(parseChannel('#help'), { board: 'public', channel: 'help', key: 'public/help' })
  assert.deepEqual(parseChannel('public/random'), { board: 'public', channel: 'random', key: 'public/random' })
  assert.equal(parseChannel(''), null)
  assert.throws(() => parseChannel('bad/path/extra'), /Invalid channel/i)
  assert.throws(() => parseChannel('../lobby'), /Invalid channel/i)
})

test('Direct mode against real createCollabServer: snapshot, channel filtering, live chat broadcast, and zero ghost peers', async () => {
  const srv = createCollabServer({ host: '127.0.0.1', port: 0 })
  const addr = await srv.start()
  const baseUrl = `http://127.0.0.1:${addr.port}`
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws`

  let alice = null
  let bob = null
  try {
    alice = await createWsClient(wsUrl)
    alice.send({ type: 'hello', payload: { name: 'Alice' } })
    const aliceWelcome = await alice.next((m) => m.type === 'welcome')
    assert.equal(aliceWelcome.payload.self.name, 'Alice')

    bob = await createWsClient(wsUrl)
    bob.send({ type: 'hello', payload: { name: 'Bob' } })
    await bob.next((m) => m.type === 'welcome')
    await alice.next((m) => m.type === 'peer:join' && m.payload.name === 'Bob')

    alice.send({ type: 'local:location', payload: { kind: 'session', sessionId: 'sess_alpha_1' } })
    bob.send({ type: 'local:location', payload: { kind: 'files', path: '~/src/main.js' } })
    await bob.next((m) => m.type === 'peer:location' && m.payload.loc?.sessionId === 'sess_alpha_1')
    await alice.next((m) => m.type === 'peer:location' && m.payload.loc?.path === '~/src/main.js')

    alice.send({
      type: 'local:chat',
      payload: { text: 'lobby ping', to: { kind: 'channel', board: 'public', channel: 'lobby' } },
    })
    await bob.next((m) => m.type === 'chat:message' && m.payload.text === 'lobby ping')

    bob.send({
      type: 'local:chat',
      payload: { text: 'help needed', to: { kind: 'channel', board: 'public', channel: 'help' } },
    })
    await alice.next((m) => m.type === 'chat:message' && m.payload.text === 'help needed')

    const client = createStudioClient({ collabOrigin: baseUrl })

    // Full snapshot
    const fullSnap = await client.collabSnapshot()
    assert.equal(fullSnap.onlineCount, 2)
    assert.equal(fullSnap.channel, null)
    assert.equal(fullSnap.boards[0].id, 'public')

    const alicePeer = fullSnap.peers.find((p) => p.name === 'Alice')
    const bobPeer = fullSnap.peers.find((p) => p.name === 'Bob')
    assert.ok(alicePeer)
    assert.ok(bobPeer)
    assert.deepEqual(alicePeer.location, { kind: 'session', sessionId: 'sess_alpha_1' })
    assert.deepEqual(bobPeer.location, { kind: 'files', path: '~/src/main.js' })
    assert.equal(fullSnap.locations.length, 2)
    assert.equal(fullSnap.history.length, 2)
    assert.ok(fullSnap.directory.every((u) => u.name !== 'MCP'))

    // Channel-filtered snapshot using shorthand "lobby"
    const lobbySnap = await client.collabSnapshot({ channel: 'lobby' })
    assert.equal(lobbySnap.channel, 'public/lobby')
    assert.equal(lobbySnap.history.length, 1)
    assert.equal(lobbySnap.history[0].text, 'lobby ping')

    // Channel-filtered snapshot using full "public/help"
    const helpSnap = await client.collabSnapshot({ channel: 'public/help' })
    assert.equal(helpSnap.channel, 'public/help')
    assert.equal(helpSnap.history.length, 1)
    assert.equal(helpSnap.history[0].text, 'help needed')

    // Post message via MCP client and verify live broadcast to online browser clients
    const postRes = await client.collabPost({
      channel: 'public/lobby',
      text: 'hello from mcp',
      senderLabel: 'MCP Bot',
    })
    assert.equal(postRes.ok, true)
    assert.equal(postRes.channel, 'public/lobby')
    assert.equal(postRes.sender, 'MCP Bot')
    assert.equal(postRes.text, 'hello from mcp')

    const delivered = await alice.next(
      (m) => m.type === 'chat:message' && m.payload.text === 'hello from mcp',
    )
    assert.equal(delivered.payload.name, 'MCP Bot')
    assert.deepEqual(delivered.payload.to, { kind: 'channel', board: 'public', channel: 'lobby' })

    // Verify no ghost peers remain after collabSnapshot & collabPost complete
    const state = await waitForPeerCount(baseUrl, 2)
    assert.deepEqual(
      state.online.map((p) => p.name).sort(),
      ['Alice', 'Bob'],
    )

    // Verify history retains the posted message
    const afterSnap = await client.collabSnapshot({ channel: 'lobby' })
    assert.equal(afterSnap.history.length, 2)
    assert.equal(afterSnap.history[1].text, 'hello from mcp')
    assert.equal(afterSnap.history[1].name, 'MCP Bot')

    // Reject unknown channel and ensure no ghost peer remains
    await assert.rejects(
      () => client.collabPost({ channel: 'public/does-not-exist', text: 'oops' }),
      /Unknown collab channel/i,
    )
    await assert.rejects(() => client.collabPost({ channel: 'lobby', text: '   ' }), /must not be empty/i)
    await waitForPeerCount(baseUrl, 2)
  } finally {
    if (alice) await alice.close()
    if (bob) await bob.close()
    await srv.stop()
  }
})

test('Portal TLS pinned mode: strict proxy checks, collab proxy, TLS mismatch rejection, and Files API list/read edge cases', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-client-test-'))
  const portalCert = generateSelfSignedCert(tmpDir, 'portal', 'portal.example.test')
  const wrongCert = generateSelfSignedCert(tmpDir, 'other', 'other.example.test')
  const secretPath = path.join(tmpDir, 'bridge.secret')
  const bridgeSecret = 'bridge-secret-acc_studio_test_1'
  fs.writeFileSync(secretPath, `${bridgeSecret}\n`, 'utf8')

  const portalOrigin = 'https://portal.example.test'
  const portalPrefix = '/workspace'
  const collabSrv = createCollabServer({
    host: '127.0.0.1',
    port: 0,
    allowedOrigins: portalOrigin,
  })
  const collabAddr = await collabSrv.start()

  // Prepare synthetic test files served by the mock portal /files/dl endpoint
  const smallText = 'line one\nline two\nline three\n'
  const utf8Text = '第一行：协作空间\n第二行：测试编码\n第三行：完成\n'
  const largeLines = []
  for (let i = 1; i <= 1500; i++) {
    largeLines.push(`entry-${String(i).padStart(4, '0')}: ${'x'.repeat(80)}`)
  }
  const largeText = `${largeLines.join('\n')}\n` // ~142 KB (> 64 KiB)
  const hugeLines = []
  for (let i = 1; i <= 2500; i++) {
    hugeLines.push(`huge-${String(i).padStart(4, '0')}: ${'y'.repeat(120)}`)
  }
  const hugeText = `${hugeLines.join('\n')}\n` // ~330 KB
  const binaryBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])
  const giantLine = `单行超长测试：${'汉'.repeat(3000)}`

  const mockFiles = new Map([
    ['src/hello.js', Buffer.from(smallText, 'utf8')],
    ['docs/notes.txt', Buffer.from(utf8Text, 'utf8')],
    ['empty.txt', Buffer.alloc(0)],
    ['logs/large.log', Buffer.from(largeText, 'utf8')],
    ['logs/huge.log', Buffer.from(hugeText, 'utf8')],
    ['logs/giant-line.txt', Buffer.from(giantLine, 'utf8')],
    ['assets/logo.png', binaryBuf],
  ])

  const recordedPostChecks = []
  let hugeBytesSent = 0

  const portalServer = https.createServer(
    { key: portalCert.key, cert: portalCert.cert },
    (req, res) => {
      // 1. Strict bridge header check on EVERY request
      if (req.headers['x-studio-bridge'] !== bridgeSecret) {
        res.writeHead(403, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Forbidden: missing or invalid bridge secret' }))
        return
      }

      // 2. Strict non-GET/HEAD rules: Origin + explicit Content-Length + NO Transfer-Encoding: chunked
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        if (req.headers['transfer-encoding']) {
          res.writeHead(400, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'Chunked request bodies are not allowed' }))
          return
        }
        if (!req.headers['content-length'] || !/^\d+$/.test(String(req.headers['content-length']))) {
          res.writeHead(411, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'Explicit Content-Length required' }))
          return
        }
        if (req.headers.origin !== portalOrigin) {
          res.writeHead(403, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'Invalid Origin' }))
          return
        }
        recordedPostChecks.push({
          path: req.url,
          origin: req.headers.origin,
          contentLength: Number(req.headers['content-length']),
          transferEncoding: req.headers['transfer-encoding'] ?? null,
        })
      }

      const url = new URL(req.url || '/', 'https://portal.example.test')

      // 3. Proxy /workspace/collab/* -> real local collab server
      if (url.pathname.startsWith(`${portalPrefix}/collab/`)) {
        const upstreamPath = url.pathname.slice(`${portalPrefix}/collab`.length) + url.search
        const proxyHeaders = { ...req.headers }
        delete proxyHeaders['x-studio-bridge']
        proxyHeaders.host = `127.0.0.1:${collabAddr.port}`

        const proxyReq = http.request(
          {
            hostname: '127.0.0.1',
            port: collabAddr.port,
            path: upstreamPath,
            method: req.method,
            headers: proxyHeaders,
            agent: false,
          },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode || 502, proxyRes.headers)
            proxyRes.pipe(res)
          },
        )
        proxyReq.on('error', () => {
          if (!res.headersSent) res.writeHead(502)
          res.end()
        })
        res.on('close', () => {
          if (!res.writableEnded) proxyReq.destroy()
        })
        req.pipe(proxyReq)
        return
      }

      // 4. Mock /workspace/files/api/list
      if (req.method === 'GET' && url.pathname === `${portalPrefix}/files/api/list`) {
        if (req.headers['x-desktop-files'] !== '1') {
          res.writeHead(403, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'Missing X-Desktop-Files: 1 header' }))
          return
        }
        const rel = url.searchParams.get('path') || ''
        const hidden = url.searchParams.get('hidden') === '1'
        const allEntries =
          rel === ''
            ? [
                { name: 'src', type: 'dir', size: 0, mtime: 1700000000, link: false },
                { name: 'README.md', type: 'file', size: 128, mtime: 1700000100, link: false },
                { name: 'shared', type: 'dir', size: 0, mtime: 1700000200, link: true },
                ...(hidden ? [{ name: '.env.example', type: 'file', size: 42, mtime: 1700000300, link: false }] : []),
              ]
            : rel === 'src'
              ? [{ name: 'hello.js', type: 'file', size: smallText.length, mtime: 1700000400, link: false }]
              : null

        if (!allEntries) {
          res.writeHead(404, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'Directory not found' }))
          return
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ path: rel, entries: allEntries, skipped: 0, free: 1024 * 1024 }))
        return
      }

      // 5. Mock /workspace/files/dl?p=<rel> with Range support (and an un-ranged stream endpoint)
      if (req.method === 'GET' && url.pathname === `${portalPrefix}/files/dl`) {
        const rel = url.searchParams.get('p') || ''
        if (rel === 'logs/stream-unbounded.log') {
          res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
          const chunk = Buffer.from(`${'stream-line-data-'.repeat(4)}\n`.repeat(128), 'utf8')
          for (let i = 0; i < 12; i++) {
            if (res.destroyed) break
            res.write(chunk)
          }
          res.end()
          return
        }
        const buf = mockFiles.get(rel)
        if (!buf) {
          res.writeHead(404, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: `File not found: ${rel}` }))
          return
        }

        const rangeHeader = req.headers.range
        if (rangeHeader) {
          const m = /^bytes=(\d+)-(\d*)$/i.exec(String(rangeHeader))
          if (buf.length === 0 || (m && Number(m[1]) >= buf.length)) {
            res.writeHead(416, { 'Content-Range': `bytes */${buf.length}` })
            res.end()
            return
          }
          if (m) {
            const start = Number(m[1])
            const reqEnd = m[2] ? Number(m[2]) : buf.length - 1
            const end = Math.min(reqEnd, buf.length - 1)
            const slice = buf.subarray(start, end + 1)
            if (rel === 'logs/huge.log') hugeBytesSent += slice.length
            res.writeHead(206, {
              'Content-Type': 'application/octet-stream',
              'Content-Disposition': 'attachment',
              'Content-Range': `bytes ${start}-${end}/${buf.length}`,
              'Content-Length': String(slice.length),
            })
            res.end(slice)
            return
          }
        }

        if (rel === 'logs/huge.log') hugeBytesSent += buf.length
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment',
          'Content-Length': String(buf.length),
        })
        res.end(buf)
        return
      }

      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Not found' }))
    },
  )

  await new Promise((resolve) => portalServer.listen(0, '127.0.0.1', resolve))
  const portalAddr = portalServer.address()
  const portalUrl = `https://127.0.0.1:${portalAddr.port}`

  try {
    const client = createStudioClient({
      portalUrl,
      portalPrefix,
      caFile: portalCert.certPath,
      portalServername: 'portal.example.test',
      portalOrigin,
      bridgeHeader: 'X-Studio-Bridge',
      bridgeSecretFile: secretPath,
    })

    // 1. Collab over TLS-pinned portal proxy
    const postRes = await client.collabPost({
      channel: 'lobby',
      text: 'portal tls message',
      senderLabel: 'Portal MCP',
    })
    assert.equal(postRes.ok, true)
    assert.equal(postRes.channel, 'public/lobby')
    assert.ok(recordedPostChecks.length >= 2) // hello + local:chat
    for (const check of recordedPostChecks) {
      assert.equal(check.origin, portalOrigin)
      assert.equal(check.transferEncoding, null)
      assert.ok(check.contentLength > 0)
    }

    const snap = await client.collabSnapshot({ channel: 'public/lobby' })
    assert.equal(snap.history.length, 1)
    assert.equal(snap.history[0].text, 'portal tls message')
    assert.equal(snap.history[0].name, 'Portal MCP')

    // 2. TLS verification MUST reject untrusted CA, wrong servername, and unpinned default CA
    const wrongCaClient = createStudioClient({
      portalUrl,
      portalPrefix,
      caFile: wrongCert.certPath,
      portalServername: 'portal.example.test',
      portalOrigin,
      bridgeHeader: 'X-Studio-Bridge',
      bridgeSecretFile: secretPath,
    })
    await assert.rejects(() => wrongCaClient.filesList(), /certificate|self-signed|unable to verify/i)

    const wrongNameClient = createStudioClient({
      portalUrl,
      portalPrefix,
      caFile: portalCert.certPath,
      portalServername: 'wrong.example.test',
      portalOrigin,
      bridgeHeader: 'X-Studio-Bridge',
      bridgeSecretFile: secretPath,
    })
    await assert.rejects(() => wrongNameClient.filesList(), /Hostname\/IP does not match|ALTNAME|certificate/i)

    const unpinnedClient = createStudioClient({
      portalUrl,
      portalPrefix,
      portalServername: 'portal.example.test',
      portalOrigin,
      bridgeHeader: 'X-Studio-Bridge',
      bridgeSecretFile: secretPath,
    })
    await assert.rejects(() => unpinnedClient.filesList(), /certificate|self-signed|unable to verify/i)

    // 3. Bridge secret mismatch MUST be rejected with 403
    const badSecretClient = createStudioClient({
      portalUrl,
      portalPrefix,
      caFile: portalCert.certPath,
      portalServername: 'portal.example.test',
      portalOrigin,
      bridgeHeader: 'X-Studio-Bridge',
      bridgeSecret: 'wrong-secret',
    })
    await assert.rejects(
      () => badSecretClient.filesList(),
      (err) => err.status === 403,
    )

    // 4. filesList: root, hidden toggle, subdir normalization, traversal rejection
    const rootList = await client.filesList()
    assert.equal(rootList.path, '')
    assert.equal(rootList.displayPath, '~')
    assert.equal(rootList.entries.length, 3)
    assert.equal(rootList.entries.find((e) => e.name === 'shared')?.link, true)
    assert.equal(rootList.entries.find((e) => e.name === 'src')?.type, 'dir')
    assert.equal(rootList.entries.find((e) => e.name === 'README.md')?.type, 'file')

    const hiddenList = await client.filesList({ path: '/', showHidden: true })
    assert.ok(hiddenList.entries.some((e) => e.name === '.env.example'))

    const subList = await client.filesList({ path: '~/src/' })
    assert.equal(subList.path, 'src')
    assert.equal(subList.displayPath, '~/src')
    assert.equal(subList.entries[0].name, 'hello.js')

    await assert.rejects(() => client.filesList({ path: '../outside' }), /Invalid path/i)

    // 5. filesRead: normal small file, UTF-8 multi-byte, empty file (416 /0)
    const smallRead = await client.filesRead({ path: '~/src/hello.js' })
    assert.equal(smallRead.truncated, false)
    assert.equal(smallRead.startLine, 1)
    assert.equal(smallRead.endLine, 3)
    assert.equal(smallRead.totalLines, 3)
    assert.equal(smallRead.nextStartLine, null)
    assert.equal(smallRead.content, '   1 | line one\n   2 | line two\n   3 | line three')

    const utf8Read = await client.filesRead({ path: 'docs/notes.txt', startLine: 2, endLine: 2 })
    assert.equal(utf8Read.startLine, 2)
    assert.equal(utf8Read.endLine, 2)
    assert.equal(utf8Read.truncated, true)
    assert.equal(utf8Read.nextStartLine, 3)
    assert.match(utf8Read.content, /2 \| 第二行：测试编码/)
    assert.match(utf8Read.content, /start_line=3/)

    const emptyRead = await client.filesRead({ path: 'empty.txt' })
    assert.equal(emptyRead.content, '')
    assert.equal(emptyRead.totalLines, 0)
    assert.equal(emptyRead.truncated, false)

    // 6. filesRead: large file > 64 KiB strict byte cap + continuation read
    const chunk1 = await client.filesRead({ path: 'logs/large.log', startLine: 1 })
    assert.equal(chunk1.truncated, true)
    assert.equal(chunk1.truncatedByBytes, true)
    assert.ok(chunk1.byteLength <= DEFAULT_MAX_READ_BYTES)
    assert.equal(Buffer.byteLength(chunk1.content, 'utf8'), chunk1.byteLength)
    assert.ok(chunk1.endLine > 100 && chunk1.endLine < 1500)
    assert.equal(chunk1.nextStartLine, chunk1.endLine + 1)
    assert.match(chunk1.content, new RegExp(`start_line=${chunk1.nextStartLine}`))

    // Caller asking for > 64 KiB maxBytes is still clamped to 64 KiB
    const overCap = await client.filesRead({ path: 'logs/large.log', startLine: 1, maxBytes: 500_000 })
    assert.ok(overCap.byteLength <= DEFAULT_MAX_READ_BYTES)

    // Continue reading from nextStartLine
    const chunk2 = await client.filesRead({ path: 'logs/large.log', startLine: chunk1.nextStartLine })
    assert.equal(chunk2.startLine, chunk1.nextStartLine)
    assert.ok(chunk2.byteLength <= DEFAULT_MAX_READ_BYTES)
    assert.match(chunk2.content, new RegExp(`${chunk1.nextStartLine} \\| entry-`))

    // 7. filesRead: huge file capped at download limit via Range without fetching whole file
    hugeBytesSent = 0
    const hugeRead = await client.filesRead({
      path: 'logs/huge.log',
      startLine: 1,
      maxBytes: 4096,
      maxDownloadBytes: 16_384,
    })
    assert.equal(hugeRead.sourceTruncated, true)
    assert.equal(hugeRead.truncated, true)
    assert.ok(hugeRead.byteLength <= 4096)
    assert.ok(hugeBytesSent <= 16_384, `Expected Range download <= 16384 bytes, sent ${hugeBytesSent}`)

    // 7b. filesRead: unbounded 200 OK stream (ignoring Range) aborts early at maxDownloadBytes
    const streamRead = await client.filesRead({
      path: 'logs/stream-unbounded.log',
      startLine: 1,
      maxBytes: 2048,
      maxDownloadBytes: 8192,
    })
    assert.equal(streamRead.sourceTruncated, true)
    assert.equal(streamRead.truncated, true)
    assert.ok(streamRead.byteLength <= 2048)

    // 7c. filesRead: single giant multi-byte UTF-8 line > maxBytes truncates cleanly at codepoint boundary
    const giantRead = await client.filesRead({
      path: 'logs/giant-line.txt',
      startLine: 1,
      maxBytes: 1024,
    })
    assert.equal(giantRead.truncated, true)
    assert.equal(giantRead.truncatedByBytes, true)
    assert.ok(giantRead.byteLength <= 1024)
    assert.equal(Buffer.byteLength(giantRead.content, 'utf8'), giantRead.byteLength)
    assert.ok(!giantRead.content.includes('\uFFFD'))

    // 8. filesRead: binary NUL detection
    await assert.rejects(
      () => client.filesRead({ path: 'assets/logo.png' }),
      (err) => err.code === 'BINARY_FILE' && /Binary file/i.test(err.message),
    )

    // 9. filesRead: 404 handling
    await assert.rejects(
      () => client.filesRead({ path: 'missing/file.txt' }),
      (err) => err.status === 404,
    )
  } finally {
    await new Promise((resolve) => portalServer.close(resolve))
    await collabSrv.stop()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
