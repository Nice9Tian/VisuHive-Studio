import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

import { createMcpGateway, AuthError } from 'visuhive-mcp'
import { createCollabServer } from '../../server/collab-server.mjs'
import { createStudioPlugin } from '../index.mjs'

const ALLOWED_TOKEN = 'mcpk_studio_allowed_token_0001'
const DENIED_TOKEN = 'mcpk_studio_denied_token_0002'

function createMultiAccountResolver() {
  const accounts = new Map([
    [
      ALLOWED_TOKEN,
      {
        mode: 'account',
        account: { id: 'acc_studio_test_1', name: 'Studio Member' },
        keyId: 'key_allowed',
        keyName: 'allowed',
        accessToken: 'at_1',
        dataKey: null,
        reauth: async () => {
          throw new AuthError()
        },
      },
    ],
    [
      DENIED_TOKEN,
      {
        mode: 'account',
        account: { id: 'acc_other_user_2', name: 'Other User' },
        keyId: 'key_denied',
        keyName: 'denied',
        accessToken: 'at_2',
        dataKey: null,
        reauth: async () => {
          throw new AuthError()
        },
      },
    ],
  ])

  return {
    async resolve(token) {
      const hit = accounts.get(token)
      if (!hit) throw new AuthError()
      return hit
    },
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

async function rpcPost(baseUrl, routePath, body) {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json()
  return { status: res.status, json }
}

function createMockFilesServer() {
  const largeLines = []
  for (let i = 1; i <= 1400; i++) {
    largeLines.push(`row-${String(i).padStart(4, '0')}: ${'a'.repeat(72)}`)
  }
  const files = new Map([
    ['src/app.mjs', Buffer.from('export const a = 1\nexport const b = 2\nexport const c = 3\n', 'utf8')],
    ['logs/big.txt', Buffer.from(`${largeLines.join('\n')}\n`, 'utf8')],
    ['bin/sample.dat', Buffer.from([0x01, 0x02, 0x00, 0x03])],
  ])

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')

    if (req.method === 'GET' && url.pathname === '/api/list') {
      if (req.headers['x-desktop-files'] !== '1') {
        res.writeHead(403, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'Missing X-Desktop-Files header' }))
        return
      }
      const rel = url.searchParams.get('path') || ''
      const hidden = url.searchParams.get('hidden') === '1'
      if (rel === '') {
        const entries = [
          { name: 'src', type: 'dir', size: 0, mtime: 1700000000, link: false },
          { name: 'logs', type: 'dir', size: 0, mtime: 1700000001, link: false },
          { name: 'linked-docs', type: 'dir', size: 0, mtime: 1700000002, link: true },
          ...(hidden ? [{ name: '.gitignore', type: 'file', size: 32, mtime: 1700000003, link: false }] : []),
        ]
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ path: '', entries, skipped: 0 }))
        return
      }
      if (rel === 'src') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            path: 'src',
            entries: [{ name: 'app.mjs', type: 'file', size: 57, mtime: 1700000010, link: false }],
            skipped: 0,
          }),
        )
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: `Directory not found: ${rel}` }))
      return
    }

    if (req.method === 'GET' && url.pathname === '/dl') {
      const rel = url.searchParams.get('p') || ''
      const buf = files.get(rel)
      if (!buf) {
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: `File not found: ${rel}` }))
        return
      }
      const range = req.headers.range
      if (range) {
        const m = /^bytes=(\d+)-(\d*)$/i.exec(String(range))
        if (m) {
          const start = Number(m[1])
          const end = Math.min(m[2] ? Number(m[2]) : buf.length - 1, buf.length - 1)
          const slice = buf.subarray(start, end + 1)
          res.writeHead(206, {
            'content-type': 'application/octet-stream',
            'content-range': `bytes ${start}-${end}/${buf.length}`,
            'content-length': String(slice.length),
          })
          res.end(slice)
          return
        }
      }
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(buf.length),
      })
      res.end(buf)
      return
    }

    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'Not found' }))
  })

  return server
}

test('End-to-end visuhive-mcp gateway integration: routes, allowlist gating, annotations, and all 4 Studio tools', async () => {
  const collabSrv = createCollabServer({ host: '127.0.0.1', port: 0 })
  const collabAddr = await collabSrv.start()
  const collabOrigin = `http://127.0.0.1:${collabAddr.port}`

  const filesSrv = createMockFilesServer()
  await new Promise((resolve) => filesSrv.listen(0, '127.0.0.1', resolve))
  const filesAddr = filesSrv.address()
  const filesOrigin = `http://127.0.0.1:${filesAddr.port}`

  // Initialize plugin directly from an env-like object (as a host gateway does with process.env)
  const studioPlugin = createStudioPlugin({
    STUDIO_COLLAB_ORIGIN: collabOrigin,
    STUDIO_FILES_ORIGIN: filesOrigin,
    STUDIO_ALLOWED_ACCOUNTS: 'acc_studio_test_1',
  })

  const gateway = createMcpGateway({
    resolver: createMultiAccountResolver(),
    plugins: [studioPlugin],
    log: () => {},
  })

  const gatewaySrv = http.createServer(gateway)
  await new Promise((resolve) => gatewaySrv.listen(0, '127.0.0.1', resolve))
  const gwAddr = gatewaySrv.address()
  const gwUrl = `http://127.0.0.1:${gwAddr.port}`

  let alice = null
  try {
    // Seed real online collaborator + location + channel history
    alice = await createWsClient(`ws://127.0.0.1:${collabAddr.port}/ws`)
    alice.send({ type: 'hello', payload: { name: 'Alice' } })
    await alice.next((m) => m.type === 'welcome')
    alice.send({ type: 'local:location', payload: { kind: 'session', sessionId: 'sess_e2e_1' } })
    for (let i = 1; i <= 4; i++) {
      alice.send({
        type: 'local:chat',
        payload: { text: `msg-${i}`, to: { kind: 'channel', board: 'public', channel: 'lobby' } },
      })
    }
    alice.send({
      type: 'local:chat',
      payload: { text: 'help-item', to: { kind: 'channel', board: 'public', channel: 'help' } },
    })

    // 1. Allowlisted account on /studio/<token> and /<token>
    for (const routePath of [`/studio/${ALLOWED_TOKEN}`, `/${ALLOWED_TOKEN}`]) {
      const initRes = await rpcPost(gwUrl, routePath, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18' },
      })
      assert.equal(initRes.status, 200)
      assert.match(initRes.json.result.instructions || '', /studio_collab_snapshot/)

      const listRes = await rpcPost(gwUrl, routePath, {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      })
      assert.equal(listRes.status, 200)
      const studioTools = listRes.json.result.tools.filter((t) => t.name.startsWith('studio_'))
      assert.deepEqual(
        studioTools.map((t) => t.name).sort(),
        ['studio_collab_post', 'studio_collab_snapshot', 'studio_files_list', 'studio_files_read'],
      )

      for (const tool of studioTools) {
        if (tool.name === 'studio_collab_post') {
          assert.equal(tool.annotations.readOnlyHint, false)
          assert.equal(tool.annotations.destructiveHint, false)
          assert.equal(tool.annotations.idempotentHint, false)
        } else {
          assert.equal(tool.annotations.readOnlyHint, true)
          assert.equal(tool.annotations.destructiveHint, false)
          assert.equal(tool.annotations.idempotentHint, true)
        }
      }
    }

    // 2. Route isolation: /assistant/<token> MUST NOT expose studio_* tools
    const assistantList = await rpcPost(gwUrl, `/assistant/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/list',
    })
    assert.equal(assistantList.status, 200)
    assert.equal(
      assistantList.json.result.tools.filter((t) => t.name.startsWith('studio_')).length,
      0,
    )
    const assistantCall = await rpcPost(gwUrl, `/assistant/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'studio_collab_snapshot', arguments: {} },
    })
    assert.equal(assistantCall.status, 200)
    assert.equal(assistantCall.json.error?.code, -32602)

    // 3. Unauthorized account on /studio/<token> and /<token>: hidden from list & rejected on call (-32602)
    for (const routePath of [`/studio/${DENIED_TOKEN}`, `/${DENIED_TOKEN}`]) {
      const deniedInit = await rpcPost(gwUrl, routePath, {
        jsonrpc: '2.0',
        id: 5,
        method: 'initialize',
        params: {},
      })
      assert.doesNotMatch(deniedInit.json.result.instructions || '', /studio_collab_snapshot/)

      const deniedList = await rpcPost(gwUrl, routePath, {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/list',
      })
      assert.equal(
        deniedList.json.result.tools.filter((t) => t.name.startsWith('studio_')).length,
        0,
      )

      const deniedCall = await rpcPost(gwUrl, routePath, {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'studio_files_list', arguments: { path: '' } },
      })
      assert.equal(deniedCall.status, 200)
      assert.equal(deniedCall.json.error?.code, -32602)
    }

    // 4. tools/call: studio_collab_snapshot (with limit & channel filter + error case)
    const snapCall = await rpcPost(gwUrl, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'studio_collab_snapshot',
        arguments: { channel: 'lobby', limit: 2 },
      },
    })
    assert.equal(snapCall.json.result.isError, undefined)
    const snapText = snapCall.json.result.content[0].text
    assert.match(snapText, /Alice/)
    assert.match(snapText, /sess_e2e_1/)
    assert.match(snapText, /msg-3/)
    assert.match(snapText, /msg-4/)
    assert.doesNotMatch(snapText, /msg-1/)
    assert.doesNotMatch(snapText, /help-item/)

    const badSnapCall = await rpcPost(gwUrl, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'studio_collab_snapshot',
        arguments: { channel: '../bad' },
      },
    })
    assert.equal(badSnapCall.json.result.isError, true)

    // 5. tools/call: studio_collab_post (happy path + live WS receipt + error cases)
    const postCall = await rpcPost(gwUrl, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: {
        name: 'studio_collab_post',
        arguments: {
          channel: 'public/lobby',
          text: 'stage b gateway test',
          sender_label: 'Gateway Bot',
        },
      },
    })
    assert.equal(postCall.json.result.isError, undefined)
    assert.match(postCall.json.result.content[0].text, /public\/lobby/)
    assert.match(postCall.json.result.content[0].text, /Gateway Bot/)

    const liveMsg = await alice.next(
      (m) => m.type === 'chat:message' && m.payload.text === 'stage b gateway test',
    )
    assert.equal(liveMsg.payload.name, 'Gateway Bot')

    const badPostChannel = await rpcPost(gwUrl, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: {
        name: 'studio_collab_post',
        arguments: { channel: 'public/unknown', text: 'hello' },
      },
    })
    assert.equal(badPostChannel.json.result.isError, true)

    // 6. tools/call: studio_files_list (happy paths + 404 & traversal errors)
    const listRoot = await rpcPost(gwUrl, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: {
        name: 'studio_files_list',
        arguments: { path: '.', show_hidden: true },
      },
    })
    assert.equal(listRoot.json.result.isError, undefined)
    const listRootText = listRoot.json.result.content[0].text
    assert.match(listRootText, /\[DIR\] src/)
    assert.match(listRootText, /\[DIR\] linked-docs \[SYMLINK\]/)
    assert.match(listRootText, /\[FILE\] \.gitignore/)

    const listTraversal = await rpcPost(gwUrl, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 15,
      method: 'tools/call',
      params: {
        name: 'studio_files_list',
        arguments: { path: '../etc' },
      },
    })
    assert.equal(listTraversal.json.result.isError, true)

    const listMissing = await rpcPost(gwUrl, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 16,
      method: 'tools/call',
      params: {
        name: 'studio_files_list',
        arguments: { path: 'no-such-dir' },
      },
    })
    assert.equal(listMissing.json.result.isError, true)
    assert.match(listMissing.json.result.content[0].text, /404/)

    // 7. tools/call: studio_files_read (line slice, 64KB truncation, binary error, 404, bad range)
    const readSlice = await rpcPost(gwUrl, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 17,
      method: 'tools/call',
      params: {
        name: 'studio_files_read',
        arguments: { path: 'src/app.mjs', start_line: 2, end_line: 3 },
      },
    })
    assert.equal(readSlice.json.result.isError, undefined)
    const readSliceText = readSlice.json.result.content[0].text
    assert.match(readSliceText, /~\/src\/app\.mjs/)
    assert.match(readSliceText, /2 \| export const b = 2/)
    assert.match(readSliceText, /3 \| export const c = 3/)
    assert.match(readSliceText, /截断：否/)

    const readBig = await rpcPost(gwUrl, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 18,
      method: 'tools/call',
      params: {
        name: 'studio_files_read',
        arguments: { path: 'logs/big.txt', start_line: 1 },
      },
    })
    assert.equal(readBig.json.result.isError, undefined)
    const readBigText = readBig.json.result.content[0].text
    assert.match(readBigText, /截断：是/)
    assert.match(readBigText, /start_line=\d+/)

    const readBinary = await rpcPost(gwUrl, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 19,
      method: 'tools/call',
      params: {
        name: 'studio_files_read',
        arguments: { path: 'bin/sample.dat' },
      },
    })
    assert.equal(readBinary.json.result.isError, true)
    assert.match(readBinary.json.result.content[0].text, /二进制/)

    const readMissing = await rpcPost(gwUrl, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 20,
      method: 'tools/call',
      params: {
        name: 'studio_files_read',
        arguments: { path: 'does/not/exist.txt' },
      },
    })
    assert.equal(readMissing.json.result.isError, true)
    assert.match(readMissing.json.result.content[0].text, /404/)

    const readBadRange = await rpcPost(gwUrl, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: {
        name: 'studio_files_read',
        arguments: { path: 'src/app.mjs', start_line: 5, end_line: 2 },
      },
    })
    assert.equal(readBadRange.json.result.isError, true)
  } finally {
    if (alice) await alice.close()
    await new Promise((resolve) => gatewaySrv.close(resolve))
    await new Promise((resolve) => filesSrv.close(resolve))
    await collabSrv.stop()
  }
})

test('Fail-closed defaults: empty allowedAccounts and unconfigured endpoints never crash gateway or leak tools', async () => {
  // 1. Empty allowlist denies every account even when endpoints exist
  const noAllowlistPlugin = createStudioPlugin({
    collabOrigin: 'http://127.0.0.1:20048',
    filesOrigin: 'http://127.0.0.1:20049',
    allowedAccounts: [],
  })
  const gw1 = createMcpGateway({
    resolver: createMultiAccountResolver(),
    plugins: [noAllowlistPlugin],
    log: () => {},
  })
  const srv1 = http.createServer(gw1)
  await new Promise((resolve) => srv1.listen(0, '127.0.0.1', resolve))
  const url1 = `http://127.0.0.1:${srv1.address().port}`

  // 2. Unconfigured endpoints initialize cleanly without crashing gateway
  const unconfiguredPlugin = createStudioPlugin({
    env: { STUDIO_ALLOWED_ACCOUNTS: 'acc_studio_test_1' },
  })
  const gw2 = createMcpGateway({
    resolver: createMultiAccountResolver(),
    plugins: [unconfiguredPlugin],
    log: () => {},
  })
  const srv2 = http.createServer(gw2)
  await new Promise((resolve) => srv2.listen(0, '127.0.0.1', resolve))
  const url2 = `http://127.0.0.1:${srv2.address().port}`

  // 3. Partial config (filesOrigin only) hides collab tools and exposes only files tools
  const filesOnlyPlugin = createStudioPlugin({
    filesOrigin: 'http://127.0.0.1:20049',
    allowedAccounts: new Set(['acc_studio_test_1']),
  })
  const gw3 = createMcpGateway({
    resolver: createMultiAccountResolver(),
    plugins: [filesOnlyPlugin],
    log: () => {},
  })
  const srv3 = http.createServer(gw3)
  await new Promise((resolve) => srv3.listen(0, '127.0.0.1', resolve))
  const url3 = `http://127.0.0.1:${srv3.address().port}`

  try {
    const list1 = await rpcPost(url1, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    })
    assert.equal(list1.json.result.tools.filter((t) => t.name.startsWith('studio_')).length, 0)

    const call1 = await rpcPost(url1, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'studio_collab_snapshot', arguments: {} },
    })
    assert.equal(call1.json.error?.code, -32602)

    const list2 = await rpcPost(url2, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/list',
    })
    assert.equal(list2.json.result.tools.filter((t) => t.name.startsWith('studio_')).length, 0)

    const list3 = await rpcPost(url3, `/studio/${ALLOWED_TOKEN}`, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/list',
    })
    assert.deepEqual(
      list3.json.result.tools
        .filter((t) => t.name.startsWith('studio_'))
        .map((t) => t.name)
        .sort(),
      ['studio_files_list', 'studio_files_read'],
    )
  } finally {
    await new Promise((resolve) => srv1.close(resolve))
    await new Promise((resolve) => srv2.close(resolve))
    await new Promise((resolve) => srv3.close(resolve))
  }
})

test('studio plugin authorizes accounts with yj_studio permission group without needing STUDIO_ALLOWED_ACCOUNTS', async () => {
  const plugin = createStudioPlugin({
    filesOrigin: 'http://127.0.0.1:20049',
    allowedAccounts: [],
  })
  const resolver = {
    async resolve(token) {
      if (token === 'mcpk_group_member_token_0001') {
        return {
          mode: 'account',
          account: { id: 'acc_group_user_1', name: 'Studio Group User', groups: ['yj_studio'] },
          groups: ['yj_studio'],
          keyId: 'k1',
          keyName: 'g1',
          accessToken: 'at_1',
          dataKey: null,
          reauth: async () => {
            throw new AuthError()
          },
        }
      }
      if (token === 'mcpk_non_member_token_00002') {
        return {
          mode: 'account',
          account: { id: 'acc_other_user_2', name: 'Other User', groups: ['render_streams'] },
          groups: ['render_streams'],
          keyId: 'k2',
          keyName: 'g2',
          accessToken: 'at_2',
          dataKey: null,
          reauth: async () => {
            throw new AuthError()
          },
        }
      }
      throw new AuthError()
    },
  }
  const gw = createMcpGateway({ resolver, plugins: [plugin], log: () => {} })
  const srv = http.createServer(gw)
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${srv.address().port}`
  try {
    const memberList = await rpcPost(url, '/studio/mcpk_group_member_token_0001', {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    })
    assert.deepEqual(
      memberList.json.result.tools
        .filter((t) => t.name.startsWith('studio_'))
        .map((t) => t.name)
        .sort(),
      ['studio_files_list', 'studio_files_read'],
    )

    const nonMemberList = await rpcPost(url, '/studio/mcpk_non_member_token_00002', {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    })
    assert.equal(nonMemberList.json.result.tools.filter((t) => t.name.startsWith('studio_')).length, 0)
  } finally {
    await new Promise((resolve) => srv.close(resolve))
  }
})
