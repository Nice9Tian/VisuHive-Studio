import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

import {
  parseOpenCodeSessionId,
  buildSessionUrl,
  normalizeSessionList,
  extractProjectPath,
  mountOpenCodeBridge,
} from '../src/opencode/bridge.js'
import {
  createOpenCodeAdapter,
  resolveTurnId,
  translateRectToHost,
  intersectRects,
} from '../src/overlay/core/adapter.js'
import { project as replicaProject } from '../src/replica/data.js'

test('parseOpenCodeSessionId extracts session IDs from paths and URLs', () => {
  assert.equal(parseOpenCodeSessionId('/yj-studio/opencode/L3dvcmtzcGFjZQ/session/ses_abc123'), 'ses_abc123')
  assert.equal(parseOpenCodeSessionId('/opencode/session/ses_42?foo=bar'), 'ses_42')
  assert.equal(parseOpenCodeSessionId('https://studio.example/yj-studio/opencode/session/ses_99#top'), 'ses_99')
  assert.equal(parseOpenCodeSessionId('/yj-studio/opencode/'), null)
  assert.equal(parseOpenCodeSessionId(''), null)
  assert.equal(parseOpenCodeSessionId(null), null)
})

test('buildSessionUrl preserves encoded directory prefix when inside project route', () => {
  assert.equal(
    buildSessionUrl('/yj-studio/opencode', 'ses_next', '/yj-studio/opencode/L3dvcmtzcGFjZQ/session/ses_old'),
    '/yj-studio/opencode/L3dvcmtzcGFjZQ/session/ses_next',
  )
  assert.equal(
    buildSessionUrl('/yj-studio/opencode/', 'ses_next', '/yj-studio/opencode/session/ses_old'),
    '/yj-studio/opencode/session/ses_next',
  )
  assert.equal(
    buildSessionUrl('/opencode', 'ses_1', '/opencode/'),
    '/opencode/session/ses_1',
  )
  assert.equal(
    buildSessionUrl('http://127.0.0.1:20100/opencode', 'ses_2', '/opencode/L2FwcA/session/ses_1'),
    'http://127.0.0.1:20100/opencode/L2FwcA/session/ses_2',
  )
})

test('normalizeSessionList normalizes fields and sorts newest first', () => {
  const now = 1_700_000_600_000
  const list = normalizeSessionList(
    [
      {
        id: 'ses_old',
        title: '旧会话',
        directory: '/workspace/proj',
        time: { created: now - 7_200_000, updated: now - 3_600_000 },
        messageCount: 4,
      },
      {
        id: 'ses_new',
        title: '   ',
        cwd: '/workspace/proj',
        updatedAt: new Date(now - 120_000).toISOString(),
        messages: [{}, {}],
      },
      { title: 'missing-id' },
      null,
    ],
    { now },
  )

  assert.equal(list.length, 2)
  assert.equal(list[0].id, 'ses_new')
  assert.equal(list[0].title, '未命名会话')
  assert.equal(list[0].updated, '2 分钟前')
  assert.equal(list[0].directory, '/workspace/proj')
  assert.equal(list[0].messageCount, 2)

  assert.equal(list[1].id, 'ses_old')
  assert.equal(list[1].title, '旧会话')
  assert.equal(list[1].updated, '1 小时前')
  assert.equal(list[1].messageCount, 4)
})

test('extractProjectPath resolves worktree, directory, and session fallback', () => {
  assert.equal(extractProjectPath({ worktree: '/workspace/repo' }, []), '/workspace/repo')
  assert.equal(extractProjectPath([{ directory: '/workspace/a' }], []), '/workspace/a')
  assert.equal(
    extractProjectPath(null, [
      { id: 'ses_1', directory: '/workspace/one' },
      { id: 'ses_2', directory: '/workspace/two' },
    ], 'ses_2'),
    '/workspace/two',
  )
  assert.equal(extractProjectPath(null, []), '')
})

test('resolveTurnId and geometry helpers work reliably', () => {
  const mkEl = (attrs = {}, inner = null) => ({
    getAttribute: (k) => attrs[k] ?? null,
    querySelector: () => inner,
  })
  assert.equal(resolveTurnId(mkEl({ 'data-message-id': 'msg_1' })), 'msg_1')
  assert.equal(resolveTurnId(mkEl({ 'data-msg-id': 'msg_2' })), 'msg_2')
  assert.equal(resolveTurnId(mkEl({ id: 'turn_abc' })), 'turn_abc')
  assert.equal(resolveTurnId(mkEl({}, mkEl({ 'data-message-id': 'nested_1' }))), 'nested_1')
  assert.equal(resolveTurnId(mkEl({}), 3), 'turn-3')

  const translated = translateRectToHost(
    { left: 40, top: 100, right: 840, bottom: 260, width: 800, height: 160 },
    { left: 248, top: 48 },
  )
  assert.deepEqual(translated, {
    left: 288,
    top: 148,
    right: 1088,
    bottom: 308,
    width: 800,
    height: 160,
    x: 288,
    y: 148,
  })

  const inter = intersectRects(
    { left: 248, top: 48, right: 1384, bottom: 892 },
    { left: 248, top: 100, right: 1300, bottom: 700 },
  )
  assert.deepEqual(inter, {
    left: 248,
    top: 100,
    right: 1300,
    bottom: 700,
    width: 1052,
    height: 600,
  })
})

test('mountOpenCodeBridge lists sessions, creates sessions via POST, and degrades cleanly on 503', async () => {
  let offline = false
  const serverSessions = [
    {
      id: 'ses_existing',
      title: '初始会话',
      directory: '/workspace/demo-app',
      time: { created: Date.now() - 60_000, updated: Date.now() - 30_000 },
    },
  ]

  const server = http.createServer((req, res) => {
    if (offline) {
      res.writeHead(503, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'OpenCode service is stopped' }))
      return
    }
    if (req.url === '/opencode/api/session' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(serverSessions))
      return
    }
    if (req.url === '/opencode/api/session' && req.method === 'POST') {
      let raw = ''
      req.on('data', (chunk) => {
        raw += chunk
      })
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : {}
        const created = {
          id: 'ses_created_1',
          title: body.title || '新建会话',
          directory: '/workspace/demo-app',
          time: { created: Date.now(), updated: Date.now() + 1000 },
        }
        serverSessions.unshift(created)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(created))
      })
      return
    }
    if (req.url === '/opencode/api/project' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ worktree: '/workspace/demo-app' }))
      return
    }
    res.writeHead(404)
    res.end()
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}/opencode`

  const shellCalls = []
  let handlers = null
  let projectLabel = null
  const fakeShell = {
    setLiveSessions(list, meta) {
      shellCalls.push({ list, meta })
    },
    setOpenCodeHandlers(h) {
      handlers = h
    },
    setProjectLabel(label) {
      projectLabel = label
    },
  }

  const bridge = mountOpenCodeBridge(null, {
    config: { opencodeBase: baseUrl },
    shell: fakeShell,
    pollIntervalMs: 0,
    sessionCheckIntervalMs: 0,
  })

  try {
    const initial = await bridge.ready
    assert.equal(initial.ok, true)
    assert.equal(bridge.getSessions().length, 1)
    assert.equal(bridge.getSessions()[0].id, 'ses_existing')
    assert.equal(bridge.getProjectPath(), '/workspace/demo-app')
    assert.equal(projectLabel, 'demo-app')
    assert.equal(bridge.getStatus().online, true)
    assert.equal(typeof handlers?.onSelectSession, 'function')
    assert.equal(typeof handlers?.onNewSession, 'function')

    const seenChanges = []
    bridge.onSessionChange((sid) => seenChanges.push(sid))

    const created = await bridge.createSession({ title: '测试创建' })
    assert.equal(created.id, 'ses_created_1')
    assert.equal(bridge.getSessionId(), 'ses_created_1')
    assert.deepEqual(seenChanges, ['ses_created_1'])
    assert.equal(bridge.getSessions().length, 2)
    assert.equal(bridge.getSessions()[0].id, 'ses_created_1')

    // Simulate 503 outage
    offline = true
    const degraded = await bridge.refreshSessions()
    assert.equal(degraded.ok, false)
    assert.equal(degraded.status, 503)
    assert.equal(degraded.error, 'OpenCode service is stopped')
    assert.equal(bridge.getStatus().online, false)
    assert.equal(bridge.getStatus().statusCode, 503)
    const lastShellCall = shellCalls[shellCalls.length - 1]
    assert.equal(lastShellCall.meta.error, 'OpenCode service is stopped')
  } finally {
    bridge.destroy()
    await new Promise((resolve) => server.close(resolve))
  }
})

test('createOpenCodeAdapter translates iframe coordinates and dispatches drop to session-dropzone in live mode', () => {
  const frameRect = { left: 248, top: 48, right: 1384, bottom: 892, width: 1136, height: 844 }

  const makeEl = ({ attrs = {}, rect, closestMap = {}, children = [] } = {}) => {
    const el = {
      dataset: {},
      getAttribute: (k) => attrs[k] ?? null,
      getBoundingClientRect: () => ({ ...rect }),
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel.includes('session-turn')) return children
        return []
      },
      closest: (sel) => {
        for (const [key, target] of Object.entries(closestMap)) {
          if (sel.includes(key)) return target
        }
        return null
      },
    }
    return el
  }

  const turnOff = makeEl({
    attrs: { 'data-component': 'session-turn', 'data-message-id': 'msg_off' },
    rect: { left: 40, top: -200, right: 840, bottom: -60, width: 800, height: 140 },
  })
  const turn1 = makeEl({
    attrs: { 'data-component': 'session-turn', 'data-message-id': 'msg_1' },
    rect: { left: 40, top: 100, right: 840, bottom: 260, width: 800, height: 160 },
  })
  const turn2 = makeEl({
    attrs: { 'data-component': 'session-turn', 'data-message-id': 'msg_2' },
    rect: { left: 40, top: 280, right: 840, bottom: 480, width: 800, height: 200 },
  })
  const allTurns = [turnOff, turn1, turn2]

  const scrollerEl = makeEl({
    attrs: { 'data-slot': 'session-timeline-scroll' },
    rect: { left: 0, top: 0, right: 1136, bottom: 700, width: 1136, height: 700 },
    children: allTurns,
  })
  const chatPanelEl = makeEl({
    attrs: { 'data-slot': 'session-chat-panel' },
    rect: { left: 0, top: 0, right: 1136, bottom: 844, width: 1136, height: 844 },
  })
  const composerEl = makeEl({
    attrs: { 'data-component': 'dock-prompt' },
    rect: { left: 40, top: 720, right: 840, bottom: 820, width: 800, height: 100 },
  })

  const dispatchedDrops = []
  const dropzoneEl = {
    dispatchEvent(ev) {
      dispatchedDrops.push(ev)
      return true
    },
  }

  const turn2Child = makeEl({ closestMap: { 'session-turn': turn2 } })
  const composerChild = makeEl({ closestMap: { 'dock-prompt': composerEl } })

  class FakeDataTransfer {
    constructor() {
      this._data = new Map()
    }
    setData(type, val) {
      this._data.set(type, val)
    }
    getData(type) {
      return this._data.get(type) || ''
    }
  }

  class FakeDragEvent {
    constructor(type, init = {}) {
      this.type = type
      this.bubbles = !!init.bubbles
      this.cancelable = !!init.cancelable
      this.dataTransfer = init.dataTransfer || null
    }
  }

  const fakeDoc = {
    querySelector(sel) {
      if (sel.includes('session-timeline-scroll')) return scrollerEl
      if (sel.includes('session-chat-panel')) return chatPanelEl
      if (sel.includes('dock-prompt')) return composerEl
      if (sel.includes('session-dropzone')) return dropzoneEl
      if (sel.includes('msg_off')) return turnOff
      if (sel.includes('msg_1')) return turn1
      if (sel.includes('msg_2')) return turn2
      return null
    },
    querySelectorAll(sel) {
      if (sel.includes('session-turn')) return allTurns
      return []
    },
    elementFromPoint(ix, iy) {
      if (ix >= 40 && ix <= 840 && iy >= 280 && iy <= 480) return turn2Child
      if (ix >= 40 && ix <= 840 && iy >= 720 && iy <= 820) return composerChild
      return null
    },
  }

  const fakeWindow = {
    DataTransfer: FakeDataTransfer,
    DragEvent: FakeDragEvent,
  }

  const openedSessions = []
  let activeSession = 'ses_live_1'
  const fakeBridge = {
    getFrame: () => ({ getBoundingClientRect: () => ({ ...frameRect }) }),
    getDocument: () => fakeDoc,
    getWindow: () => fakeWindow,
    getSessionId: () => activeSession,
    getSessionTitle: (id) => (id === 'ses_live_1' ? '实时会话' : null),
    getProjectPath: () => '/workspace/project-a',
    openSession: (id) => {
      activeSession = id
      openedSessions.push(id)
    },
    onSessionChange: () => () => {},
  }

  const prevW = globalThis.innerWidth
  const prevH = globalThis.innerHeight
  globalThis.innerWidth = 1440
  globalThis.innerHeight = 900

  try {
    const adapter = createOpenCodeAdapter({
      shell: { activeTool: 'opencode', isMobileList: false, setTool: () => {} },
      opencodeBridge: fakeBridge,
    })

    // Element rect translation
    assert.equal(adapter.scroller().getBoundingClientRect().left, 248)
    assert.equal(adapter.scroller().getBoundingClientRect().top, 48)
    assert.equal(adapter.composer().getBoundingClientRect().left, 288)
    assert.equal(adapter.composer().getBoundingClientRect().top, 768)

    // encodeView & viewToY round-trip
    const view = adapter.encodeView()
    assert.equal(view.msgId, 'msg_2')
    assert.ok(Math.abs(view.pct - 0.35) < 1e-6)
    const hostY = adapter.viewToY(view)
    assert.ok(Math.abs(hostY - 398) < 1e-6)

    // encodeAnchor & resolveAnchor for message inside iframe
    const msgAnchor = adapter.encodeAnchor(248 + 440, 48 + 380)
    assert.deepEqual(msgAnchor, { region: 'msg', msgId: 'msg_2', fx: 0.5, fy: 0.5 })
    const resolvedMsg = adapter.resolveAnchor(msgAnchor)
    assert.deepEqual(resolvedMsg, { x: 688, y: 428, visible: true })

    // Off-screen turn clipped against scroller + iframe rect
    const resolvedOff = adapter.resolveAnchor({ region: 'msg', msgId: 'msg_off', fx: 0.5, fy: 0.5 })
    assert.equal(resolvedOff.visible, false)

    // Composer anchor translation
    const compAnchor = adapter.encodeAnchor(248 + 440, 48 + 770)
    assert.deepEqual(compAnchor, { region: 'composer', fx: 0.5, fy: 0.5 })
    const resolvedComp = adapter.resolveAnchor(compAnchor)
    assert.deepEqual(resolvedComp, { x: 688, y: 818, visible: true })

    // Project path & @file reference drop protocol
    assert.equal(adapter.projectPath(), '/workspace/project-a')
    const refRes = adapter.referenceFile('/workspace/project-a/src/app.js')
    assert.deepEqual(refRes, { ok: true, refPath: 'src/app.js' })
    assert.equal(dispatchedDrops.length, 1)
    assert.equal(dispatchedDrops[0].type, 'drop')
    assert.equal(dispatchedDrops[0].dataTransfer.getData('text/plain'), 'file:src/app.js')

    // Session delegation
    assert.equal(adapter.sessionId(), 'ses_live_1')
    assert.equal(adapter.sessionTitle('ses_live_1'), '实时会话')
    adapter.openSession('ses_live_2')
    assert.deepEqual(openedSessions, ['ses_live_2'])
    assert.equal(adapter.sessionId(), 'ses_live_2')
  } finally {
    globalThis.innerWidth = prevW
    globalThis.innerHeight = prevH
  }
})

test('createOpenCodeAdapter preserves mock mode fallback when opencodeBridge is absent', () => {
  const prevLocation = globalThis.location
  const prevDoc = globalThis.document
  const prevDT = globalThis.DataTransfer
  const prevDE = globalThis.DragEvent

  const drops = []
  const msgEl = {
    dataset: { msgId: 'a-01' },
    getBoundingClientRect: () => ({ left: 100, top: 200, right: 700, bottom: 300, width: 600, height: 100 }),
    closest: (s) => (s === '[data-msg-id]' ? msgEl : null),
  }
  const scrollerEl = {
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 500, width: 1000, height: 500 }),
    querySelectorAll: () => [msgEl],
  }

  globalThis.location = { hash: '#/session/B' }
  globalThis.document = {
    querySelector: (sel) => {
      if (sel === '[data-oc-scroller]') return scrollerEl
      if (sel.includes('a-01')) return msgEl
      return null
    },
    elementFromPoint: () => msgEl,
    dispatchEvent: (ev) => {
      drops.push(ev)
      return true
    },
  }
  globalThis.DataTransfer = class {
    constructor() {
      this._m = new Map()
    }
    setData(k, v) {
      this._m.set(k, v)
    }
    getData(k) {
      return this._m.get(k) || ''
    }
  }
  globalThis.DragEvent = class {
    constructor(type, init) {
      this.type = type
      this.dataTransfer = init?.dataTransfer
    }
  }

  try {
    const adapter = createOpenCodeAdapter()
    assert.equal(adapter.sessionId(), 'B')
    assert.equal(adapter.projectPath(), replicaProject.path)
    assert.equal(adapter.formatFileRef(`${replicaProject.path}/src/index.js`), 'src/index.js')

    const v = adapter.encodeView()
    assert.deepEqual(v, { msgId: 'a-01', pct: 0.5 })
    assert.equal(adapter.viewToY(v), 250)

    const res = adapter.referenceFile(`${replicaProject.path}/README.md`)
    assert.deepEqual(res, { ok: true, refPath: 'README.md' })
    assert.equal(drops.length, 1)
    assert.equal(drops[0].dataTransfer.getData('text/plain'), 'file:README.md')
  } finally {
    globalThis.location = prevLocation
    globalThis.document = prevDoc
    globalThis.DataTransfer = prevDT
    globalThis.DragEvent = prevDE
  }
})
