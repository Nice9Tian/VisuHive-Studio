import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

import {
  parseOpenCodeSessionId,
  encodeOpenCodeServerKey,
  extractRoutePrefix,
  appendEmbedParams,
  buildSessionUrl,
  normalizeSessionList,
  extractProjectPath,
  OPENCODE_EMBED_CHROME_CSS,
  isBlockedOpenCodeShortcut,
  isNativeEmbedDocument,
  injectEmbedChromeStyle,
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

test('encodeOpenCodeServerKey and extractRoutePrefix handle OpenCode 2.4.4 and legacy routes', () => {
  const serverKey = encodeOpenCodeServerKey('https://visuhive.com/yj-studio/vihe/opencode')
  assert.equal(serverKey, 'aHR0cHM6Ly92aXN1aGl2ZS5jb20veWotc3R1ZGlvL3ZpaGUvb3BlbmNvZGU')
  assert.equal(encodeOpenCodeServerKey(''), '')

  // OpenCode 2.4.4 two-segment `/server/<key>`
  assert.equal(
    extractRoutePrefix(
      '/yj-studio/vihe/opencode',
      `/yj-studio/vihe/opencode/server/${serverKey}/session/ses_old`,
    ),
    `server/${serverKey}`,
  )
  assert.equal(
    extractRoutePrefix('/yj-studio/vihe/opencode', `/yj-studio/vihe/opencode/server/${serverKey}`),
    `server/${serverKey}`,
  )
  assert.equal(
    extractRoutePrefix('/yj-studio/vihe/opencode', `/server/${serverKey}/session/ses_old`),
    `server/${serverKey}`,
  )
  assert.equal(
    extractRoutePrefix(
      '/yj-studio/vihe/opencode',
      `https://visuhive.com/yj-studio/vihe/opencode/server/${serverKey}/session/ses_old?x=1`,
    ),
    `server/${serverKey}`,
  )

  // Legacy one-segment `/<encoded-dir>/session/`
  assert.equal(
    extractRoutePrefix('/yj-studio/opencode', '/yj-studio/opencode/L3dvcmtzcGFjZQ/session/ses_old'),
    'L3dvcmtzcGFjZQ',
  )
  assert.equal(
    extractRoutePrefix('/yj-studio/opencode', '/yj-studio/opencode/session/ses_old'),
    '',
  )
  assert.equal(extractRoutePrefix('/opencode', '/opencode/'), '')
})

test('buildSessionUrl preserves /server/<key>, legacy prefixes, and refuses bare /session/<id> from root', () => {
  const key = 'aHR0cHM6Ly92aXN1aGl2ZS5jb20'
  // OpenCode 2.4.4 two-segment `/server/<key>/session/<id>`
  assert.equal(
    buildSessionUrl(
      '/yj-studio/vihe/opencode',
      'ses_next',
      `/yj-studio/vihe/opencode/server/${key}/session/ses_old`,
    ),
    `/yj-studio/vihe/opencode/server/${key}/session/ses_next`,
  )
  // Cached fallbackPrefix when iframe is on root or settings
  assert.equal(
    buildSessionUrl('/yj-studio/vihe/opencode', 'ses_next', '/yj-studio/vihe/opencode/settings', {
      fallbackPrefix: `server/${key}`,
    }),
    `/yj-studio/vihe/opencode/server/${key}/session/ses_next`,
  )
  // Explicit serverUrl derivation
  assert.equal(
    buildSessionUrl('/yj-studio/vihe/opencode', 'ses_next', '/yj-studio/vihe/opencode/', {
      serverUrl: 'https://visuhive.com',
    }),
    `/yj-studio/vihe/opencode/server/${key}/session/ses_next`,
  )
  // Legacy 1-segment `<encoded-dir>/session/`
  assert.equal(
    buildSessionUrl('/yj-studio/opencode', 'ses_next', '/yj-studio/opencode/L3dvcmtzcGFjZQ/session/ses_old'),
    '/yj-studio/opencode/L3dvcmtzcGFjZQ/session/ses_next',
  )
  // Legacy 0-segment `/session/` is preserved only when already on `/session/`
  assert.equal(
    buildSessionUrl('/yj-studio/opencode/', 'ses_next', '/yj-studio/opencode/session/ses_old'),
    '/yj-studio/opencode/session/ses_next',
  )
  // On `${base}/` with no known prefix, returns null instead of crashing OpenCode 2.4.4 with `${base}/session/<id>`
  assert.equal(buildSessionUrl('/opencode', 'ses_1', '/opencode/'), null)
  assert.equal(buildSessionUrl('/opencode', '', '/opencode/'), '/opencode/')
  assert.equal(
    buildSessionUrl('http://127.0.0.1:20100/opencode', 'ses_2', '/opencode/L2FwcA/session/ses_1'),
    'http://127.0.0.1:20100/opencode/L2FwcA/session/ses_2',
  )
  assert.equal(
    buildSessionUrl(
      'http://127.0.0.1:20100/opencode',
      'ses_2',
      `/opencode/server/${key}/session/ses_1`,
    ),
    `http://127.0.0.1:20100/opencode/server/${key}/session/ses_2`,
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
  assert.equal(list[0].title, 'Untitled session')
  assert.equal(list[0].updated, '2m ago')
  assert.equal(list[0].directory, '/workspace/proj')
  assert.equal(list[0].messageCount, 2)

  assert.equal(list[1].id, 'ses_old')
  assert.equal(list[1].title, '旧会话')
  assert.equal(list[1].updated, '1h ago')
  assert.equal(list[1].messageCount, 4)
})

test('extractProjectPath resolves worktree, directory, canonical, nested project, and session fallback', () => {
  assert.equal(extractProjectPath({ worktree: '/workspace/repo' }, []), '/workspace/repo')
  assert.equal(extractProjectPath([{ directory: '/workspace/a' }], []), '/workspace/a')
  // OpenCode 2.4.4 /api/location shape (prefers top-level directory)
  assert.equal(
    extractProjectPath(
      {
        directory: '/workspace/active',
        project: { id: 'p1', directory: '/workspace/proj', canonical: '/workspace/canon' },
      },
      [],
    ),
    '/workspace/active',
  )
  // Nested project fallback when top-level directory is empty
  assert.equal(
    extractProjectPath(
      {
        directory: '',
        project: { id: 'p1', directory: '', canonical: '/workspace/canon-nested' },
      },
      [],
    ),
    '/workspace/canon-nested',
  )
  // OpenCode 2.4.4 /api/project array shape with canonical
  assert.equal(
    extractProjectPath([{ id: 'p1', canonical: '/workspace/canon-only', name: 'demo' }], []),
    '/workspace/canon-only',
  )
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

function createFakeBridgeDom({ initialPathname = '/yj-studio/vihe/opencode/', origin = '', links = [] } = {}) {
  const assignedUrls = []
  const clickedHrefs = []
  let currentPathname = initialPathname
  let currentLinks = links.slice()
  const iframeListeners = new Map()

  const makeLink = (href) => ({
    getAttribute: (attr) => (attr === 'href' ? href : null),
    click: () => {
      clickedHrefs.push(href)
      currentPathname = href
    },
  })

  const fakeIframeDoc = {
    documentElement: { dataset: {} },
    querySelectorAll(sel) {
      if (sel.includes('/server/')) {
        return currentLinks.filter((h) => h.includes('/server/')).map(makeLink)
      }
      if (sel.includes('/session/')) {
        return currentLinks.filter((h) => h.includes('/session/')).map(makeLink)
      }
      return []
    },
  }

  const fakeIframeWin = {
    location: {
      get origin() {
        return origin
      },
      get pathname() {
        return currentPathname
      },
      assign(url) {
        assignedUrls.push(url)
        currentPathname = url
      },
    },
    addEventListener() {},
    removeEventListener() {},
  }

  let createdIframe = null
  const makeEl = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      hidden: false,
      textContent: '',
      title: '',
      type: '',
      _src: '',
      get src() {
        return this._src
      },
      set src(v) {
        this._src = v
      },
      setAttribute() {},
      appendChild() {},
      addEventListener(ev, fn) {
        if (tag === 'iframe') {
          if (!iframeListeners.has(ev)) iframeListeners.set(ev, [])
          iframeListeners.get(ev).push(fn)
        }
      },
    }
    if (tag === 'iframe') {
      el.contentWindow = fakeIframeWin
      el.contentDocument = fakeIframeDoc
      createdIframe = el
    }
    return el
  }

  const hostDoc = {
    visibilityState: 'visible',
    createElement: makeEl,
    addEventListener() {},
    removeEventListener() {},
  }
  const root = {
    ownerDocument: hostDoc,
    replaceChildren() {},
  }

  return {
    root,
    hostDoc,
    assignedUrls,
    clickedHrefs,
    getFrame: () => createdIframe,
    setPathname: (p) => {
      currentPathname = p
    },
    setLinks: (next) => {
      currentLinks = next.slice()
    },
    fireIframeLoad: () => {
      for (const fn of iframeListeners.get('load') || []) fn()
    },
  }
}

test('mountOpenCodeBridge preserves /server/<key> on 2nd switch, extracts from DOM links, caches prefix, and reloads safely', async () => {
  const base = '/yj-studio/vihe/opencode'
  const key = 'aHR0cHM6Ly92aXN1aGl2ZS5jb20'
  const dom = createFakeBridgeDom({
    initialPathname: `${base}/`,
    links: [`${base}/server/${key}/session/ses_1`],
  })

  const prevDoc = globalThis.document
  globalThis.document = dom.hostDoc

  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => [
      { id: 'ses_1', title: 'S1', time: { updated: 1_700_000_001_000 } },
      { id: 'ses_2', title: 'S2', time: { updated: 1_700_000_002_000 } },
      { id: 'ses_3', title: 'S3', time: { updated: 1_700_000_003_000 } },
    ],
  })

  const bridge = mountOpenCodeBridge(dom.root, {
    config: { opencodeBase: base },
    fetchImpl: fakeFetch,
    EventSourceImpl: null,
    pollIntervalMs: 0,
    sessionCheckIntervalMs: 0,
  })

  try {
    await bridge.ready

    // 1st switch: clicks matching DOM link and caches `/server/<key>`
    bridge.openSession('ses_1')
    assert.deepEqual(dom.clickedHrefs, [`${base}/server/${key}/session/ses_1`])
    assert.deepEqual(dom.assignedUrls, [])

    // 2nd switch: target session is NOT in iframe DOM (e.g. sidebar collapsed);
    // must preserve `/server/<key>` instead of falling back to `${base}/session/ses_2`
    dom.setLinks([])
    bridge.openSession('ses_2')
    assert.deepEqual(dom.assignedUrls, [
      `${base}/server/${key}/session/ses_2?embed=yj-studio&skin=studio&theme=light`,
    ])

    // Iframe leaves session route (e.g. goes to `/settings`) with no DOM links;
    // cached `/server/<key>` prefix is still used for subsequent switches
    dom.setPathname(`${base}/settings`)
    dom.setLinks([])
    bridge.openSession('ses_3')
    assert.equal(
      dom.assignedUrls[1],
      `${base}/server/${key}/session/ses_3?embed=yj-studio&skin=studio&theme=light`,
    )

    // reload() while on a non-session route with cached prefix reloads the valid `/server/<key>/session/ses_3` URL
    dom.setPathname(`${base}/`)
    bridge.reload()
    assert.equal(
      dom.getFrame().src,
      `${base}/server/${key}/session/ses_3?embed=yj-studio&skin=studio&theme=light`,
    )
  } finally {
    bridge.destroy()
    globalThis.document = prevDoc
  }
})

test('mountOpenCodeBridge extracts /server/<key> from unrelated DOM link when target session link is absent', async () => {
  const base = '/yj-studio/vihe/opencode'
  const key = 'aHR0cHM6Ly92aXN1aGl2ZS5jb20'
  const dom = createFakeBridgeDom({
    initialPathname: `${base}/`,
    links: [`${base}/server/${key}/session/ses_other`],
  })

  const prevDoc = globalThis.document
  globalThis.document = dom.hostDoc

  const bridge = mountOpenCodeBridge(dom.root, {
    config: { opencodeBase: base },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => [] }),
    EventSourceImpl: null,
    pollIntervalMs: 0,
    sessionCheckIntervalMs: 0,
  })

  try {
    await bridge.ready
    bridge.openSession('ses_target')
    assert.deepEqual(dom.clickedHrefs, [])
    assert.deepEqual(dom.assignedUrls, [
      `${base}/server/${key}/session/ses_target?embed=yj-studio&skin=studio&theme=light`,
    ])
  } finally {
    bridge.destroy()
    globalThis.document = prevDoc
  }
})

test('mountOpenCodeBridge derives /server/<key> from origin + opencodeBase on first click when DOM has no links', async () => {
  const base = '/yj-studio/vihe/opencode'
  const origin = 'https://visuhive.com'
  const derivedKey = encodeOpenCodeServerKey(`${origin}${base}`)
  const dom = createFakeBridgeDom({
    initialPathname: `${base}/`,
    origin,
    links: [],
  })

  const prevDoc = globalThis.document
  globalThis.document = dom.hostDoc

  const bridge = mountOpenCodeBridge(dom.root, {
    config: { opencodeBase: base },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => [] }),
    EventSourceImpl: null,
    pollIntervalMs: 0,
    sessionCheckIntervalMs: 0,
  })

  try {
    await bridge.ready

    // Even with zero `<a>` links in DOM (e.g. button-based sidebar or collapsed sidebar),
    // first click derives valid `/server/<base64url(origin + base)>/session/<id>` immediately
    bridge.openSession('ses_btn_only')
    assert.deepEqual(dom.assignedUrls, [
      `${base}/server/${derivedKey}/session/ses_btn_only?embed=yj-studio&skin=studio&theme=light`,
    ])

    // reload() while back on `${base}/` also builds a valid `/server/<key>/session/<id>` URL
    dom.setPathname(`${base}/`)
    bridge.reload()
    assert.equal(
      dom.getFrame().src,
      `${base}/server/${derivedKey}/session/ses_btn_only?embed=yj-studio&skin=studio&theme=light`,
    )

    // Observed pathname/DOM prefix still takes precedence over derived serverUrl
    const observedKey = encodeOpenCodeServerKey(origin)
    dom.setPathname(`${base}/server/${observedKey}/session/ses_btn_only`)
    bridge.openSession('ses_observed_wins')
    assert.equal(
      dom.assignedUrls[1],
      `${base}/server/${observedKey}/session/ses_observed_wins?embed=yj-studio&skin=studio&theme=light`,
    )
  } finally {
    bridge.destroy()
    globalThis.document = prevDoc
  }
})

test('mountOpenCodeBridge never navigates to invalid /session/<id> when neither prefix nor origin is available', async () => {
  const base = '/yj-studio/vihe/opencode'
  const key = 'aHR0cHM6Ly92aXN1aGl2ZS5jb20'
  const dom = createFakeBridgeDom({
    initialPathname: `${base}/`,
    links: [],
  })

  const prevDoc = globalThis.document
  globalThis.document = dom.hostDoc

  const bridge = mountOpenCodeBridge(dom.root, {
    config: { opencodeBase: base },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => [] }),
    EventSourceImpl: null,
    pollIntervalMs: 0,
    sessionCheckIntervalMs: 0,
  })

  try {
    await bridge.ready

    // First click while iframe is on `${base}/` with no DOM links yet: must NOT navigate to `${base}/session/ses_early`
    bridge.openSession('ses_early')
    assert.deepEqual(dom.assignedUrls, [])
    assert.equal(dom.getFrame().src, `${base}/?embed=yj-studio&skin=studio&theme=light`)
    assert.equal(bridge.getSessionId(), 'ses_early')

    // reload() before prefix is known must stay on `${base}/`, never `${base}/session/ses_early`
    bridge.reload()
    assert.equal(dom.getFrame().src, `${base}/?embed=yj-studio&skin=studio&theme=light`)

    // Once iframe finishes loading and renders a `/server/<key>` link, pending navigation completes automatically
    dom.setLinks([`${base}/server/${key}/session/ses_unrelated`])
    dom.fireIframeLoad()
    assert.deepEqual(dom.assignedUrls, [
      `${base}/server/${key}/session/ses_early?embed=yj-studio&skin=studio&theme=light`,
    ])
  } finally {
    bridge.destroy()
    globalThis.document = prevDoc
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

test('OPENCODE_EMBED_CHROME_CSS hides redundant OpenCode 2.4.4 chrome and expands chat panel', () => {
  for (const selector of [
    '[data-slot="titlebar-v2"]',
    '[data-slot="vertical-tabs-sidebar"]',
    '[data-slot="collapsed-sidebar-toggle"]',
    '[data-session-title]',
    '.session-header-fade',
    '#review-panel',
    '[data-slot="session-bottom-pane"]',
    '#bottom-panel',
    '[data-slot="session-review-toggle"]',
    '[data-slot="session-review-panel-toggle"]',
    '[data-slot="session-chat-panel"]',
  ]) {
    assert.ok(OPENCODE_EMBED_CHROME_CSS.includes(selector), `expected CSS to target ${selector}`)
  }
})

test('isBlockedOpenCodeShortcut blocks hidden panel/sidebar hotkeys and allows normal editing keys', () => {
  // Blocked shortcuts
  assert.equal(isBlockedOpenCodeShortcut({ ctrlKey: true, altKey: true, key: 'r', code: 'KeyR' }), true)
  assert.equal(isBlockedOpenCodeShortcut({ ctrlKey: true, metaKey: true, key: 'r', code: 'KeyR' }), true)
  assert.equal(isBlockedOpenCodeShortcut({ ctrlKey: true, altKey: true, key: 't', code: 'KeyT' }), true)
  assert.equal(isBlockedOpenCodeShortcut({ ctrlKey: true, altKey: true, key: 'p', code: 'KeyP' }), true)
  assert.equal(isBlockedOpenCodeShortcut({ ctrlKey: true, key: '`', code: 'Backquote' }), true)
  assert.equal(isBlockedOpenCodeShortcut({ ctrlKey: true, key: 'b', code: 'KeyB' }), true)
  assert.equal(isBlockedOpenCodeShortcut({ metaKey: true, shiftKey: true, key: 'B', code: 'KeyB' }), true)
  assert.equal(isBlockedOpenCodeShortcut({ ctrlKey: true, shiftKey: true, key: 'F', code: 'KeyF' }), true)
  assert.equal(isBlockedOpenCodeShortcut({ metaKey: true, shiftKey: true, key: 'O', code: 'KeyO' }), true)
  assert.equal(isBlockedOpenCodeShortcut({ ctrlKey: true, altKey: true, key: 'w', code: 'KeyW' }), true)

  // Allowed normal keys
  assert.equal(isBlockedOpenCodeShortcut({ ctrlKey: true, key: 'c', code: 'KeyC' }), false)
  assert.equal(isBlockedOpenCodeShortcut({ ctrlKey: true, key: 'v', code: 'KeyV' }), false)
  assert.equal(isBlockedOpenCodeShortcut({ ctrlKey: true, key: 'f', code: 'KeyF' }), false)
  assert.equal(isBlockedOpenCodeShortcut({ key: 'Enter', code: 'Enter' }), false)
  assert.equal(isBlockedOpenCodeShortcut({ key: 'r', code: 'KeyR' }), false)
  assert.equal(isBlockedOpenCodeShortcut(null), false)
})

test('injectEmbedChromeStyle injects style idempotently into iframe document', () => {
  const appended = []
  const byId = new Map()
  const fakeDoc = {
    head: {
      appendChild(el) {
        appended.push(el)
        if (el.id) byId.set(el.id, el)
      },
    },
    getElementById(id) {
      return byId.get(id) || null
    },
    createElement(tag) {
      return { tagName: tag.toUpperCase(), id: '', textContent: '' }
    },
  }

  assert.equal(injectEmbedChromeStyle(fakeDoc), true)
  assert.equal(appended.length, 1)
  assert.equal(appended[0].id, 'yj-oc-embed-chrome')
  assert.equal(appended[0].textContent, OPENCODE_EMBED_CHROME_CSS)

  // Second call updates in-place without duplicating <style>
  assert.equal(injectEmbedChromeStyle(fakeDoc), true)
  assert.equal(appended.length, 1)

  // Null/invalid doc returns false safely
  assert.equal(injectEmbedChromeStyle(null), false)
})

test('mountOpenCodeBridge renders centered titlebar, injects chrome CSS, and intercepts blocked hotkeys on load', async () => {
  const prevDoc = globalThis.document
  const makeNode = (tag) => {
    const attrs = new Map()
    const listeners = new Map()
    const children = []
    return {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      hidden: false,
      children,
      attrs,
      listeners,
      setAttribute(k, v) {
        attrs.set(k, String(v))
      },
      getAttribute(k) {
        return attrs.get(k) ?? null
      },
      appendChild(child) {
        children.push(child)
        return child
      },
      replaceChildren(...els) {
        children.length = 0
        children.push(...els)
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, [])
        listeners.get(type).push(fn)
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type)
        if (!list) return
        const idx = list.indexOf(fn)
        if (idx >= 0) list.splice(idx, 1)
      },
      dispatch(type, ev = {}) {
        for (const fn of listeners.get(type) || []) fn(ev)
      },
    }
  }

  const hostDoc = {
    visibilityState: 'visible',
    createElement: makeNode,
    addEventListener() {},
    removeEventListener() {},
  }
  globalThis.document = hostDoc

  const root = makeNode('div')
  root.ownerDocument = hostDoc

  // Fake iframe document & window
  const iframeStyles = new Map()
  const iframeDocListeners = new Map()
  const iframeDoc = {
    documentElement: { dataset: {} },
    head: {
      appendChild(el) {
        iframeStyles.set(el.id, el)
      },
    },
    getElementById(id) {
      return iframeStyles.get(id) || null
    },
    createElement(tag) {
      return { tagName: tag.toUpperCase(), id: '', textContent: '' }
    },
    querySelector() {
      return null
    },
    querySelectorAll() {
      return []
    },
    addEventListener(type, fn) {
      if (!iframeDocListeners.has(type)) iframeDocListeners.set(type, [])
      iframeDocListeners.get(type).push(fn)
    },
    removeEventListener(type, fn) {
      const list = iframeDocListeners.get(type)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx >= 0) list.splice(idx, 1)
    },
  }
  const iframeWinListeners = new Map()
  const iframeWin = {
    location: {
      origin: 'http://localhost:5173',
      pathname: '/opencode/server/abc/session/ses_title_1',
      assign() {},
    },
    document: iframeDoc,
    addEventListener(type, fn) {
      if (!iframeWinListeners.has(type)) iframeWinListeners.set(type, [])
      iframeWinListeners.get(type).push(fn)
    },
    removeEventListener(type, fn) {
      const list = iframeWinListeners.get(type)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx >= 0) list.splice(idx, 1)
    },
  }

  const fakeFetch = async (url) => {
    if (String(url).endsWith('/api/session')) {
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: 'ses_title_1', title: 'Phase 3A: 商业计划书', time: { updated: Date.now() } }],
      }
    }
    return { ok: true, status: 200, json: async () => ({ worktree: '/workspace/demo' }) }
  }

  let bridge
  try {
    bridge = mountOpenCodeBridge(root, {
      config: { opencodeBase: '/opencode' },
      fetchImpl: fakeFetch,
      EventSourceImpl: null,
      pollIntervalMs: 0,
      sessionCheckIntervalMs: 0,
    })

    const wrap = root.children[0]
    assert.equal(wrap.className, 'yj-oc-bridge')
    const titlebar = wrap.children[0]
    assert.equal(titlebar.className, 'yj-oc-titlebar')
    const titleText = titlebar.children[0]
    assert.equal(titleText.className, 'yj-oc-titlebar-text')
    const frame = wrap.children[2]
    assert.equal(frame.className, 'yj-oc-frame')

    // Wire fake same-origin iframe document/window and trigger load
    frame.contentDocument = iframeDoc
    frame.contentWindow = iframeWin
    await bridge.ready
    frame.dispatch('load')

    // Titlebar reflects active session title without any interactive rename input
    assert.equal(titleText.textContent, 'Phase 3A: 商业计划书')
    assert.equal(titlebar.children.length, 1)

    // Style injected into iframe document
    assert.ok(iframeStyles.has('yj-oc-embed-chrome'))

    // Blocked shortcut prevented on iframe window
    let prevented = false
    let stopped = false
    const ev = {
      ctrlKey: true,
      altKey: true,
      key: 't',
      code: 'KeyT',
      preventDefault() {
        prevented = true
      },
      stopImmediatePropagation() {
        stopped = true
      },
      stopPropagation() {},
    }
    for (const fn of iframeWinListeners.get('keydown') || []) fn(ev)
    assert.equal(prevented, true)
    assert.equal(stopped, true)

    // Normal shortcut not prevented
    let normalPrevented = false
    const normalEv = {
      ctrlKey: true,
      key: 'c',
      code: 'KeyC',
      preventDefault() {
        normalPrevented = true
      },
    }
    for (const fn of iframeWinListeners.get('keydown') || []) fn(normalEv)
    assert.equal(normalPrevented, false)
  } finally {
    bridge?.destroy()
    globalThis.document = prevDoc
  }
})

test('appendEmbedParams adds embed, skin, and theme while preserving query and hash', () => {
  assert.equal(
    appendEmbedParams('/yj-studio/vihe/opencode/', 'dark'),
    '/yj-studio/vihe/opencode/?embed=yj-studio&skin=studio&theme=dark',
  )
  assert.equal(
    appendEmbedParams('/opencode/server/abc/session/ses_1?foo=bar#msg-2', 'light'),
    '/opencode/server/abc/session/ses_1?foo=bar&embed=yj-studio&skin=studio&theme=light#msg-2',
  )
  assert.equal(
    appendEmbedParams('https://visuhive.com/yj-studio/opencode/?theme=light&keep=1#top', 'dark'),
    'https://visuhive.com/yj-studio/opencode/?theme=dark&keep=1&embed=yj-studio&skin=studio#top',
  )
  assert.equal(appendEmbedParams('', 'dark'), '')
  assert.equal(appendEmbedParams(null, 'dark'), null)

  assert.equal(
    buildSessionUrl('/opencode', 'ses_9', '/opencode/server/k1/session/ses_1', { embedTheme: 'dark' }),
    '/opencode/server/k1/session/ses_9?embed=yj-studio&skin=studio&theme=dark',
  )
})

test('injectEmbedChromeStyle skips and removes fallback style when data-embed="yj-studio" is present', () => {
  const byId = new Map()
  let removedCount = 0
  const fakeDoc = {
    documentElement: { dataset: {} },
    head: {
      appendChild(el) {
        if (el.id) byId.set(el.id, el)
      },
    },
    getElementById(id) {
      return byId.get(id) || null
    },
    createElement(tag) {
      const el = {
        tagName: tag.toUpperCase(),
        id: '',
        textContent: '',
        remove() {
          removedCount++
          byId.delete(this.id)
        },
      }
      return el
    },
  }

  // Stock OpenCode: injects fallback style
  assert.equal(isNativeEmbedDocument(fakeDoc), false)
  assert.equal(injectEmbedChromeStyle(fakeDoc), true)
  assert.ok(byId.has('yj-oc-embed-chrome'))

  // Native Route A embed: removes existing fallback style and skips re-injection
  fakeDoc.documentElement.dataset.embed = 'yj-studio'
  assert.equal(isNativeEmbedDocument(fakeDoc), true)
  assert.equal(injectEmbedChromeStyle(fakeDoc), false)
  assert.equal(removedCount, 1)
  assert.equal(byId.has('yj-oc-embed-chrome'), false)
  assert.equal(injectEmbedChromeStyle(fakeDoc), false)
  assert.equal(byId.has('yj-oc-embed-chrome'), false)
})

test('mountOpenCodeBridge supports Route A initialTheme, postMessage theme sync, native embed bypass, clean openBtn URL, and titlebar fallback', async () => {
  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  const prevLoc = globalThis.location

  const openedWindows = []
  const makeNode = (tag) => {
    const attrs = new Map()
    const listeners = new Map()
    const children = []
    return {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      hidden: false,
      children,
      attrs,
      listeners,
      setAttribute(k, v) {
        attrs.set(k, String(v))
      },
      getAttribute(k) {
        return attrs.get(k) ?? null
      },
      appendChild(child) {
        children.push(child)
        return child
      },
      replaceChildren(...els) {
        children.length = 0
        children.push(...els)
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, [])
        listeners.get(type).push(fn)
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type)
        if (!list) return
        const idx = list.indexOf(fn)
        if (idx >= 0) list.splice(idx, 1)
      },
      dispatch(type, ev = {}) {
        for (const fn of listeners.get(type) || []) fn(ev)
      },
    }
  }

  const hostDoc = {
    visibilityState: 'visible',
    createElement: makeNode,
    addEventListener() {},
    removeEventListener() {},
  }
  globalThis.document = hostDoc
  globalThis.location = { origin: 'https://studio.example' }
  globalThis.window = {
    open(url, target, features) {
      openedWindows.push({ url, target, features })
    },
  }

  const root = makeNode('div')
  root.ownerDocument = hostDoc

  const postedMessages = []
  const iframeStyles = new Map()
  const iframeDocListeners = new Map()
  let domSessionTitle = 'DOM 回退标题'
  const iframeDoc = {
    documentElement: { dataset: { embed: 'yj-studio', skin: 'studio' } },
    head: {
      appendChild(el) {
        iframeStyles.set(el.id, el)
      },
    },
    getElementById(id) {
      return iframeStyles.get(id) || null
    },
    createElement(tag) {
      return { tagName: tag.toUpperCase(), id: '', textContent: '', remove() { iframeStyles.delete(this.id) } }
    },
    querySelector(sel) {
      if (domSessionTitle && sel.includes('data-session-title')) {
        return { textContent: domSessionTitle }
      }
      return null
    },
    querySelectorAll() {
      return []
    },
    addEventListener(type, fn) {
      if (!iframeDocListeners.has(type)) iframeDocListeners.set(type, [])
      iframeDocListeners.get(type).push(fn)
    },
    removeEventListener(type, fn) {
      const list = iframeDocListeners.get(type)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx >= 0) list.splice(idx, 1)
    },
  }

  const iframeWinListeners = new Map()
  let iframePathname = '/yj-studio/opencode/server/abc/session/ses_unknown'
  const iframeWin = {
    location: {
      origin: 'https://studio.example',
      get pathname() {
        return iframePathname
      },
      assign(url) {
        iframePathname = url
      },
    },
    document: iframeDoc,
    postMessage(payload, targetOrigin) {
      postedMessages.push({ payload, targetOrigin })
    },
    addEventListener(type, fn) {
      if (!iframeWinListeners.has(type)) iframeWinListeners.set(type, [])
      iframeWinListeners.get(type).push(fn)
    },
    removeEventListener(type, fn) {
      const list = iframeWinListeners.get(type)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx >= 0) list.splice(idx, 1)
    },
  }

  const fakeFetch = async (url) => {
    if (String(url).endsWith('/api/session')) {
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: 'ses_rest', title: 'REST 权威标题', time: { updated: Date.now() } }],
      }
    }
    return { ok: true, status: 200, json: async () => ({ worktree: '/workspace/demo' }) }
  }

  let bridge
  try {
    bridge = mountOpenCodeBridge(root, {
      config: { opencodeBase: '/yj-studio/opencode' },
      initialTheme: 'dark',
      fetchImpl: fakeFetch,
      EventSourceImpl: null,
      pollIntervalMs: 0,
      sessionCheckIntervalMs: 0,
    })

    const wrap = root.children[0]
    const titlebar = wrap.children[0]
    const titleText = titlebar.children[0]
    const banner = wrap.children[1]
    const frame = wrap.children[2]

    // Initial iframe src includes Route A embed params with initialTheme
    assert.equal(frame.src, '/yj-studio/opencode/?embed=yj-studio&skin=studio&theme=dark')

    // "Open in new tab" button opens clean rootUrl WITHOUT embed/skin/theme params
    const acts = banner.children[1]
    const openBtn = acts.children[1]
    assert.equal(openBtn.textContent, 'Open in new tab')
    openBtn.dispatch('click')
    assert.deepEqual(openedWindows, [
      { url: '/yj-studio/opencode/', target: '_blank', features: 'noopener' },
    ])

    // Wire native Route A iframe and fire load
    frame.contentDocument = iframeDoc
    frame.contentWindow = iframeWin
    await bridge.ready
    frame.dispatch('load')

    // Native embed skips fallback CSS injection and keydown listeners
    assert.equal(iframeStyles.has('yj-oc-embed-chrome'), false)
    assert.equal((iframeWinListeners.get('keydown') || []).length, 0)
    assert.equal((iframeDocListeners.get('keydown') || []).length, 0)

    // Theme synced via both data-color-scheme and same-origin postMessage (never '*')
    assert.equal(iframeDoc.documentElement.dataset.colorScheme, 'dark')
    assert.deepEqual(postedMessages[postedMessages.length - 1], {
      payload: { type: 'yj-studio:theme', theme: 'dark' },
      targetOrigin: 'https://studio.example',
    })

    // Live theme toggle posts updated theme with same-origin targetOrigin
    bridge.syncTheme('light')
    assert.equal(iframeDoc.documentElement.dataset.colorScheme, 'light')
    assert.deepEqual(postedMessages[postedMessages.length - 1], {
      payload: { type: 'yj-studio:theme', theme: 'light' },
      targetOrigin: 'https://studio.example',
    })
    for (const msg of postedMessages) {
      assert.notEqual(msg.targetOrigin, '*')
    }

    // Titlebar resolution: falls back to [data-session-title] DOM when session isn't in REST list
    assert.equal(titleText.textContent, 'DOM 回退标题')

    // Defaults to 'Session' when neither REST nor DOM has a title
    domSessionTitle = ''
    frame.dispatch('load')
    assert.equal(titleText.textContent, 'Session')

    // Prefers REST/SSE session title when session matches
    domSessionTitle = 'DOM 应被覆盖'
    iframePathname = '/yj-studio/opencode/server/abc/session/ses_rest'
    frame.dispatch('load')
    assert.equal(titleText.textContent, 'REST 权威标题')
    assert.equal(titlebar.children.length, 1)
  } finally {
    bridge?.destroy()
    globalThis.document = prevDoc
    globalThis.window = prevWin
    globalThis.location = prevLoc
  }
})

test('mountOpenCodeBridge does not open duplicate EventSource and refreshes on same-origin iframe yj-studio:session-event', async () => {
  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  const prevLoc = globalThis.location
  const prevEventSource = globalThis.EventSource

  let eventSourceConstructed = 0
  class GuardEventSource {
    constructor() {
      eventSourceConstructed++
      throw new Error('mountOpenCodeBridge should not open a duplicate EventSource')
    }
  }

  const hostMessageListeners = new Set()
  const mockHostWindow = {
    addEventListener(type, fn) {
      if (type === 'message') hostMessageListeners.add(fn)
    },
    removeEventListener(type, fn) {
      if (type === 'message') hostMessageListeners.delete(fn)
    },
  }

  const iframeWindow = {
    location: { origin: 'https://studio.example', pathname: '/yj-studio/opencode/' },
    addEventListener() {},
    removeEventListener() {},
    postMessage() {},
  }
  const iframeDoc = {
    documentElement: { dataset: { embed: 'yj-studio' } },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  }

  function makeEl(tag) {
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      hidden: false,
      textContent: '',
      src: '',
      children: [],
      attrs: {},
      setAttribute(k, v) {
        this.attrs[k] = v
      },
      appendChild(child) {
        this.children.push(child)
        return child
      },
      replaceChildren(...nodes) {
        this.children = [...nodes]
      },
      addEventListener() {},
      removeEventListener() {},
    }
    if (tag === 'iframe') {
      el.contentWindow = iframeWindow
      el.contentDocument = iframeDoc
    }
    return el
  }

  const mockDoc = {
    visibilityState: 'visible',
    createElement: (tag) => makeEl(tag),
    addEventListener() {},
    removeEventListener() {},
  }
  const root = makeEl('div')
  root.ownerDocument = mockDoc

  let sessionFetchCount = 0
  let currentSessions = [{ id: 'ses_1', title: '初始会话', time: { updated: 1_700_000_000 } }]
  const mockFetch = async (url) => {
    if (String(url).endsWith('/api/session')) {
      sessionFetchCount++
      return {
        ok: true,
        status: 200,
        async json() {
          return currentSessions
        },
      }
    }
    return { ok: false, status: 404, async json() { return {} } }
  }

  let latestSessions = []
  const shell = {
    setLiveSessions(list) {
      latestSessions = list
    },
    setOpenCodeHandlers() {},
  }

  let bridge = null
  try {
    globalThis.document = mockDoc
    globalThis.window = mockHostWindow
    globalThis.location = { origin: 'https://studio.example' }
    globalThis.EventSource = GuardEventSource

    bridge = mountOpenCodeBridge(root, {
      config: { opencodeBase: '/yj-studio/opencode' },
      shell,
      fetchImpl: mockFetch,
      pollIntervalMs: 0,
      sessionCheckIntervalMs: 0,
    })

    await bridge.ready
    assert.equal(eventSourceConstructed, 0)
    assert.equal(sessionFetchCount, 1)
    assert.equal(latestSessions.length, 1)
    assert.equal(hostMessageListeners.size, 1)

    const dispatchHostMessage = (ev) => {
      for (const fn of [...hostMessageListeners]) fn(ev)
    }

    // Wrong origin is ignored
    currentSessions = [
      { id: 'ses_2', title: '新会话', time: { updated: 1_700_000_100 } },
      { id: 'ses_1', title: '初始会话', time: { updated: 1_700_000_000 } },
    ]
    dispatchHostMessage({
      origin: 'https://evil.example',
      source: iframeWindow,
      data: { type: 'yj-studio:session-event', eventType: 'session.created' },
    })

    // Wrong source is ignored
    dispatchHostMessage({
      origin: 'https://studio.example',
      source: {},
      data: { type: 'yj-studio:session-event', eventType: 'session.created' },
    })

    // Wait past debounce window to ensure rejected messages did not trigger fetch
    await new Promise((r) => setTimeout(r, 360))
    assert.equal(sessionFetchCount, 1)

    // Valid same-origin iframe message triggers debounced refresh (burst collapses to 1 fetch)
    dispatchHostMessage({
      origin: 'https://studio.example',
      source: iframeWindow,
      data: { type: 'yj-studio:session-event', eventType: 'session.created' },
    })
    dispatchHostMessage({
      origin: 'https://studio.example',
      source: iframeWindow,
      data: { type: 'yj-studio:session-event', eventType: 'session.renamed' },
    })

    await new Promise((r) => setTimeout(r, 360))
    assert.equal(sessionFetchCount, 2)
    assert.equal(latestSessions.length, 2)
    assert.equal(latestSessions[0].id, 'ses_2')

    bridge.destroy()
    assert.equal(hostMessageListeners.size, 0)
  } finally {
    bridge?.destroy()
    globalThis.document = prevDoc
    globalThis.window = prevWin
    globalThis.location = prevLoc
    globalThis.EventSource = prevEventSource
  }
})

test('mountOpenCodeBridge uses postMessage SPA navigation after yj-studio:ready and syncs on yj-studio:navigated', async () => {
  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  const prevLoc = globalThis.location

  const hostMessageListeners = new Set()
  const mockHostWindow = {
    addEventListener(type, fn) {
      if (type === 'message') hostMessageListeners.add(fn)
    },
    removeEventListener(type, fn) {
      if (type === 'message') hostMessageListeners.delete(fn)
    },
  }
  const dispatchHostMessage = (ev) => {
    for (const fn of [...hostMessageListeners]) fn(ev)
  }

  const postedMessages = []
  const assignedUrls = []
  let iframePathname = '/yj-studio/vihe/opencode/'
  const iframeDoc = {
    documentElement: { dataset: { embed: 'yj-studio', colorScheme: '' } },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  }
  const iframeWin = {
    location: {
      origin: 'https://visuhive.com',
      get pathname() {
        return iframePathname
      },
      assign(url) {
        assignedUrls.push(url)
        iframePathname = url.split('?')[0]
      },
    },
    document: iframeDoc,
    postMessage(payload, targetOrigin) {
      postedMessages.push({ payload, targetOrigin })
    },
    addEventListener() {},
    removeEventListener() {},
  }

  function makeEl(tag) {
    const listeners = new Map()
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      hidden: false,
      textContent: '',
      src: '',
      children: [],
      attrs: {},
      setAttribute(k, v) {
        this.attrs[k] = v
      },
      appendChild(child) {
        this.children.push(child)
        return child
      },
      replaceChildren(...nodes) {
        this.children = [...nodes]
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, [])
        listeners.get(type).push(fn)
      },
      removeEventListener() {},
      dispatch(type) {
        for (const fn of listeners.get(type) || []) fn()
      },
    }
    if (tag === 'iframe') {
      el.contentWindow = iframeWin
      el.contentDocument = iframeDoc
    }
    return el
  }

  const mockDoc = {
    visibilityState: 'visible',
    createElement: (tag) => makeEl(tag),
    addEventListener() {},
    removeEventListener() {},
  }
  const root = makeEl('div')
  root.ownerDocument = mockDoc

  const mockFetch = async (url) => {
    if (String(url).endsWith('/api/session')) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          { id: 'ses_1', title: '会话一', time: { updated: 1_700_000_200 } },
          { id: 'ses_2', title: '会话二', time: { updated: 1_700_000_100 } },
          { id: 'ses_3', title: '会话三', time: { updated: 1_700_000_050 } },
        ],
      }
    }
    return { ok: true, status: 200, json: async () => ({ worktree: '/workspace/vihe' }) }
  }

  const shellUpdates = []
  const shell = {
    isMobileList: false,
    setLiveSessions(list, meta) {
      shellUpdates.push({ count: list.length, activeId: meta.activeId })
    },
    setOpenCodeHandlers() {},
    setProjectLabel() {},
  }

  let bridge = null
  try {
    globalThis.document = mockDoc
    globalThis.window = mockHostWindow
    globalThis.location = { origin: 'https://visuhive.com' }

    bridge = mountOpenCodeBridge(root, {
      config: { opencodeBase: '/yj-studio/vihe/opencode' },
      shell,
      initialTheme: 'light',
      fetchImpl: mockFetch,
      pollIntervalMs: 0,
      sessionCheckIntervalMs: 0,
      spaNavFallbackMs: 60,
    })

    await bridge.ready
    const wrap = root.children[0]
    const titleText = wrap.children[0].children[0]
    const frame = wrap.children[2]
    assert.equal(bridge.isMounted(), true)
    assert.equal(frame.src, '/yj-studio/vihe/opencode/?embed=yj-studio&skin=studio&theme=light')

    // 1. Before yj-studio:ready (older ocweb build), openSession falls back to location.assign
    bridge.openSession('ses_1')
    assert.equal(assignedUrls.length, 1)
    assert.match(assignedUrls[0], /\/yj-studio\/vihe\/opencode\/server\/[^/]+\/session\/ses_1\?embed=yj-studio/)
    assert.equal(
      postedMessages.filter((m) => m.payload?.type === 'yj-studio:navigate').length,
      0,
    )

    // 2. Untrusted origin or wrong source yj-studio:ready is ignored
    dispatchHostMessage({
      origin: 'https://evil.example',
      source: iframeWin,
      data: { type: 'yj-studio:ready', routePrefix: 'server/evilKey' },
    })
    dispatchHostMessage({
      origin: 'https://visuhive.com',
      source: {},
      data: { type: 'yj-studio:ready', routePrefix: 'server/wrongSource' },
    })

    // 3. Valid same-origin yj-studio:ready enables SPA navigation
    const serverKey = encodeOpenCodeServerKey('https://visuhive.com/yj-studio/vihe/opencode')
    dispatchHostMessage({
      origin: 'https://visuhive.com',
      source: iframeWin,
      data: { type: 'yj-studio:ready', routePrefix: `server/${serverKey}` },
    })

    // Open ses_2 -> uses postMessage, does NOT call location.assign
    const seenSessions = []
    bridge.onSessionChange((sid) => seenSessions.push(sid))
    bridge.openSession('ses_2')
    assert.equal(assignedUrls.length, 1, 'location.assign must NOT be called when nativeNavReady')
    const navMsgs = postedMessages.filter((m) => m.payload?.type === 'yj-studio:navigate')
    assert.equal(navMsgs.length, 1)
    assert.deepEqual(navMsgs[0], {
      payload: { type: 'yj-studio:navigate', sessionId: 'ses_2' },
      targetOrigin: 'https://visuhive.com',
    })
    assert.equal(bridge.getSessionId(), 'ses_2')
    assert.equal(titleText.textContent, '会话二')

    // Iframe replies with yj-studio:navigated -> cancels fallback timer & syncs state
    iframePathname = `/yj-studio/vihe/opencode/server/${serverKey}/session/ses_2`
    dispatchHostMessage({
      origin: 'https://visuhive.com',
      source: iframeWin,
      data: {
        type: 'yj-studio:navigated',
        sessionId: 'ses_2',
        pathname: iframePathname,
      },
    })

    // Wait past spaNavFallbackMs to verify fallback did NOT fire
    await new Promise((r) => setTimeout(r, 90))
    assert.equal(assignedUrls.length, 1, 'fallback location.assign must not fire after yj-studio:navigated')

    // 4. Iframe-initiated SPA navigation (e.g. clicking inside iframe) syncs host via yj-studio:navigated
    iframePathname = `/yj-studio/vihe/opencode/server/${serverKey}/session/ses_3`
    dispatchHostMessage({
      origin: 'https://visuhive.com',
      source: iframeWin,
      data: {
        type: 'yj-studio:navigated',
        sessionId: 'ses_3',
        pathname: iframePathname,
      },
    })
    assert.equal(bridge.getSessionId(), 'ses_3')
    assert.equal(titleText.textContent, '会话三')
    assert.equal(shellUpdates[shellUpdates.length - 1].activeId, 'ses_3')
    assert.deepEqual(seenSessions, ['ses_2', 'ses_3'])

    // Navigating to root (sessionId: null) clears currentSessionId cleanly
    dispatchHostMessage({
      origin: 'https://visuhive.com',
      source: iframeWin,
      data: {
        type: 'yj-studio:navigated',
        sessionId: null,
        pathname: `/yj-studio/vihe/opencode/server/${serverKey}`,
      },
    })
    assert.equal(bridge.getSessionId(), null)

    // 5. Fallback timer fires if iframe stops responding to yj-studio:navigate
    bridge.openSession('ses_1')
    assert.equal(assignedUrls.length, 1)
    assert.equal(postedMessages.filter((m) => m.payload?.type === 'yj-studio:navigate').length, 2)
    await new Promise((r) => setTimeout(r, 90))
    assert.equal(assignedUrls.length, 2, 'fallback location.assign should fire when SPA nav times out')
    assert.equal(
      assignedUrls[1],
      `/yj-studio/vihe/opencode/server/${serverKey}/session/ses_1?embed=yj-studio&skin=studio&theme=light`,
    )
  } finally {
    bridge?.destroy()
    globalThis.document = prevDoc
    globalThis.window = prevWin
    globalThis.location = prevLoc
  }
})

test('mountOpenCodeBridge defers iframe mount on mobile list view and loads target session directly on first tap', async () => {
  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  const prevLoc = globalThis.location

  const hostMessageListeners = new Set()
  const mockHostWindow = {
    addEventListener(type, fn) {
      if (type === 'message') hostMessageListeners.add(fn)
    },
    removeEventListener(type, fn) {
      if (type === 'message') hostMessageListeners.delete(fn)
    },
  }
  const dispatchHostMessage = (ev) => {
    for (const fn of [...hostMessageListeners]) fn(ev)
  }

  const postedMessages = []
  const assignedUrls = []
  const iframeDoc = {
    documentElement: { dataset: { embed: 'yj-studio', colorScheme: '' } },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  }
  let iframePathname = ''
  const iframeWin = {
    location: {
      origin: 'https://visuhive.com',
      get pathname() {
        return iframePathname
      },
      assign(url) {
        assignedUrls.push(url)
        iframePathname = url.split('?')[0]
      },
    },
    document: iframeDoc,
    postMessage(payload, targetOrigin) {
      postedMessages.push({ payload, targetOrigin })
    },
    addEventListener() {},
    removeEventListener() {},
  }

  const srcAssignments = []
  function makeEl(tag) {
    const listeners = new Map()
    let _src = ''
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      hidden: false,
      textContent: '',
      children: [],
      attrs: {},
      get src() {
        return _src
      },
      set src(v) {
        _src = v
        if (tag === 'iframe') srcAssignments.push(v)
      },
      setAttribute(k, v) {
        this.attrs[k] = v
      },
      appendChild(child) {
        this.children.push(child)
        return child
      },
      replaceChildren(...nodes) {
        this.children = [...nodes]
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, [])
        listeners.get(type).push(fn)
      },
      removeEventListener() {},
      dispatch(type) {
        for (const fn of listeners.get(type) || []) fn()
      },
    }
    if (tag === 'iframe') {
      el.contentWindow = iframeWin
      el.contentDocument = iframeDoc
    }
    return el
  }

  const mockDoc = {
    visibilityState: 'visible',
    createElement: (tag) => makeEl(tag),
    addEventListener() {},
    removeEventListener() {},
  }
  const root = makeEl('div')
  root.ownerDocument = mockDoc

  let sessionFetchCount = 0
  const mockFetch = async (url) => {
    if (String(url).endsWith('/api/session')) {
      sessionFetchCount++
      return {
        ok: true,
        status: 200,
        json: async () => [
          { id: 'ses_mob_1', title: '移动会话 1', time: { updated: 1_700_000_200 } },
          { id: 'ses_mob_2', title: '移动会话 2', time: { updated: 1_700_000_100 } },
        ],
      }
    }
    return { ok: true, status: 200, json: async () => ({ worktree: '/workspace/vihe' }) }
  }

  let registeredHandlers = null
  const shell = {
    isMobileList: true,
    setLiveSessions() {},
    setOpenCodeHandlers(handlers) {
      registeredHandlers = handlers
    },
    setProjectLabel() {},
  }

  let bridge = null
  try {
    globalThis.document = mockDoc
    globalThis.window = mockHostWindow
    globalThis.location = { origin: 'https://visuhive.com' }

    bridge = mountOpenCodeBridge(root, {
      config: { opencodeBase: '/yj-studio/vihe/opencode' },
      shell,
      initialTheme: 'light',
      fetchImpl: mockFetch,
      pollIntervalMs: 0,
      sessionCheckIntervalMs: 0,
      spaNavFallbackMs: 200,
    })

    await bridge.ready
    const frame = root.children[0].children[2]

    // 1. On initial mobile list mount, iframe src is NOT set, yet REST sessions are fetched
    assert.equal(bridge.isMounted(), false)
    assert.equal(frame.src, '')
    assert.equal(srcAssignments.length, 0)
    assert.equal(sessionFetchCount, 1)
    assert.equal(bridge.getSessions().length, 2)
    assert.equal(typeof registeredHandlers?.onEnsureMounted, 'function')

    // 2. Theme toggle & reload while still in mobile list view do NOT mount the hidden iframe
    bridge.syncTheme('dark')
    assert.equal(postedMessages.length, 0)
    bridge.reload()
    assert.equal(bridge.isMounted(), false)
    assert.equal(srcAssignments.length, 0)

    // 3. Tapping a session in mobile list mounts iframe directly to target session URL (single load!)
    shell.isMobileList = false
    bridge.openSession('ses_mob_2')
    const serverKey = encodeOpenCodeServerKey('https://visuhive.com/yj-studio/vihe/opencode')
    assert.equal(bridge.isMounted(), true)
    assert.equal(srcAssignments.length, 1, 'iframe must be loaded exactly once directly to target session')
    assert.equal(
      frame.src,
      `/yj-studio/vihe/opencode/server/${serverKey}/session/ses_mob_2?embed=yj-studio&skin=studio&theme=dark`,
    )
    assert.equal(assignedUrls.length, 0, 'first direct mount uses frame.src, not location.assign')

    // ensureMounted() is a no-op once already mounted
    assert.equal(registeredHandlers.onEnsureMounted(), false)
    assert.equal(srcAssignments.length, 1)

    // 4. Once iframe reports yj-studio:ready, switching to ses_mob_1 uses SPA postMessage (zero reload)
    iframePathname = `/yj-studio/vihe/opencode/server/${serverKey}/session/ses_mob_2`
    dispatchHostMessage({
      origin: 'https://visuhive.com',
      source: iframeWin,
      data: { type: 'yj-studio:ready', routePrefix: `server/${serverKey}` },
    })
    bridge.openSession('ses_mob_1')
    assert.equal(srcAssignments.length, 1)
    assert.equal(assignedUrls.length, 0)
    const navMsg = postedMessages.find((m) => m.payload?.type === 'yj-studio:navigate')
    assert.deepEqual(navMsg, {
      payload: { type: 'yj-studio:navigate', sessionId: 'ses_mob_1' },
      targetOrigin: 'https://visuhive.com',
    })
  } finally {
    bridge?.destroy()
    globalThis.document = prevDoc
    globalThis.window = prevWin
    globalThis.location = prevLoc
  }
})

test('mountOpenCodeBridge ensureMounted loads root URL when mobile switches to OpenCode pane without session tap', async () => {
  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  const prevLoc = globalThis.location

  function makeEl(tag) {
    return {
      tagName: String(tag).toUpperCase(),
      className: '',
      hidden: false,
      textContent: '',
      src: '',
      children: [],
      attrs: {},
      setAttribute(k, v) {
        this.attrs[k] = v
      },
      appendChild(child) {
        this.children.push(child)
        return child
      },
      replaceChildren(...nodes) {
        this.children = [...nodes]
      },
      addEventListener() {},
      removeEventListener() {},
    }
  }

  const mockDoc = {
    visibilityState: 'visible',
    createElement: (tag) => makeEl(tag),
    addEventListener() {},
    removeEventListener() {},
  }
  const root = makeEl('div')
  root.ownerDocument = mockDoc

  let registeredHandlers = null
  const shell = {
    isMobileList: true,
    setLiveSessions() {},
    setOpenCodeHandlers(handlers) {
      registeredHandlers = handlers
    },
    setProjectLabel() {},
  }

  let bridge = null
  try {
    globalThis.document = mockDoc
    globalThis.window = { addEventListener() {}, removeEventListener() {} }
    globalThis.location = { origin: 'https://visuhive.com' }

    bridge = mountOpenCodeBridge(root, {
      config: { opencodeBase: '/yj-studio/vihe/opencode' },
      shell,
      initialTheme: 'light',
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => [] }),
      pollIntervalMs: 0,
      sessionCheckIntervalMs: 0,
    })

    await bridge.ready
    const frame = root.children[0].children[2]
    assert.equal(bridge.isMounted(), false)
    assert.equal(frame.src, '')

    // Switching to desktop or opening OpenCode pane directly invokes onEnsureMounted
    assert.equal(registeredHandlers.onEnsureMounted(), true)
    assert.equal(bridge.isMounted(), true)
    assert.equal(frame.src, '/yj-studio/vihe/opencode/?embed=yj-studio&skin=studio&theme=light')
  } finally {
    bridge?.destroy()
    globalThis.document = prevDoc
    globalThis.window = prevWin
    globalThis.location = prevLoc
  }
})

test('mountOpenCodeBridge prefers /api/location, skips /api/project on success, and never requests /api/path', async () => {
  const requested = []
  let projectLabel = null
  const fakeFetch = async (url) => {
    const u = String(url)
    requested.push(u)
    if (u.endsWith('/api/session')) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          { id: 'ses_loc', title: 'Loc', directory: '/workspace/session-fallback', time: { updated: 1_700_000_000 } },
        ],
      }
    }
    if (u.endsWith('/api/location')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          directory: '/workspace/location-app',
          project: { id: 'p1', directory: '/workspace/proj', canonical: '/workspace/canon' },
        }),
      }
    }
    if (u.endsWith('/api/project')) {
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: 'p1', canonical: '/workspace/should-not-hit', name: 'unused' }],
      }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }

  const bridge = mountOpenCodeBridge(null, {
    config: { opencodeBase: '/opencode' },
    shell: {
      setLiveSessions() {},
      setOpenCodeHandlers() {},
      setProjectLabel(label) {
        projectLabel = label
      },
    },
    fetchImpl: fakeFetch,
    pollIntervalMs: 0,
    sessionCheckIntervalMs: 0,
  })

  try {
    await bridge.ready
    assert.equal(bridge.getProjectPath(), '/workspace/location-app')
    assert.equal(projectLabel, 'location-app')
    assert.deepEqual(requested, ['/opencode/api/session', '/opencode/api/location'])
    assert.equal(requested.some((u) => u.includes('/api/project')), false)
    assert.equal(requested.some((u) => u.includes('/api/path')), false)
  } finally {
    bridge.destroy()
  }
})

test('mountOpenCodeBridge falls back to /api/project canonical when /api/location 404s and never requests /api/path', async () => {
  const requested = []
  let projectLabel = null
  const fakeFetch = async (url) => {
    const u = String(url)
    requested.push(u)
    if (u.endsWith('/api/session')) {
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: 'ses_proj', title: 'Proj', time: { updated: 1_700_000_000 } }],
      }
    }
    if (u.endsWith('/api/location')) {
      return { ok: false, status: 404, json: async () => ({ error: 'not found' }) }
    }
    if (u.endsWith('/api/project')) {
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: 'p1', canonical: '/workspace/canon-app', name: 'canon-app' }],
      }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }

  const bridge = mountOpenCodeBridge(null, {
    config: { opencodeBase: '/opencode' },
    shell: {
      setLiveSessions() {},
      setOpenCodeHandlers() {},
      setProjectLabel(label) {
        projectLabel = label
      },
    },
    fetchImpl: fakeFetch,
    pollIntervalMs: 0,
    sessionCheckIntervalMs: 0,
  })

  try {
    await bridge.ready
    assert.equal(bridge.getProjectPath(), '/workspace/canon-app')
    assert.equal(projectLabel, 'canon-app')
    assert.deepEqual(requested, [
      '/opencode/api/session',
      '/opencode/api/location',
      '/opencode/api/project',
    ])
    assert.equal(requested.some((u) => u.includes('/api/path')), false)
  } finally {
    bridge.destroy()
  }
})

test('mountOpenCodeBridge falls back to session directory when /api/location and /api/project fail and never probes /api/path', async () => {
  const requested = []
  let projectLabel = null
  const fakeFetch = async (url) => {
    const u = String(url)
    requested.push(u)
    if (u.endsWith('/api/session')) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 'ses_fallback',
            title: 'Fallback',
            directory: '/workspace/from-session',
            time: { updated: 1_700_000_000 },
          },
        ],
      }
    }
    if (u.endsWith('/api/location')) {
      return { ok: false, status: 404, json: async () => ({}) }
    }
    if (u.endsWith('/api/project')) {
      return { ok: true, status: 200, json: async () => ({ unexpected: true }) }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }

  const bridge = mountOpenCodeBridge(null, {
    config: { opencodeBase: '/opencode' },
    shell: {
      setLiveSessions() {},
      setOpenCodeHandlers() {},
      setProjectLabel(label) {
        projectLabel = label
      },
    },
    fetchImpl: fakeFetch,
    pollIntervalMs: 0,
    sessionCheckIntervalMs: 0,
  })

  try {
    await bridge.ready
    assert.equal(bridge.getProjectPath(), '/workspace/from-session')
    assert.equal(projectLabel, 'from-session')
    assert.deepEqual(requested, [
      '/opencode/api/session',
      '/opencode/api/location',
      '/opencode/api/project',
    ])
    assert.equal(requested.some((u) => u.includes('/api/path')), false)
  } finally {
    bridge.destroy()
  }
})
