import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveRuntimeConfig, normalizeSameOriginPath } from '../src/config.js'

const ORIGIN = 'https://studio.example'

test('default derivation at root /', () => {
  const cfg = resolveRuntimeConfig({ origin: ORIGIN, pathname: '/', search: '' })
  assert.deepEqual(cfg, {
    portalBase: '',
    opencodeBase: '/opencode',
    filesBase: '/files',
    promptcutBase: '/promptcut/',
    collabBase: '/collab',
    mock: false,
  })
})

test('default derivation at /index.html and /studio/', () => {
  const rootIndex = resolveRuntimeConfig({ origin: ORIGIN, pathname: '/index.html', search: '' })
  assert.equal(rootIndex.portalBase, '')
  assert.equal(rootIndex.promptcutBase, '/promptcut/')

  const studioMount = resolveRuntimeConfig({ origin: ORIGIN, pathname: '/studio/', search: '' })
  assert.equal(studioMount.portalBase, '')
  assert.equal(studioMount.opencodeBase, '/opencode')
  assert.equal(studioMount.promptcutBase, '/promptcut/')
})

test('default derivation under /yj-studio/', () => {
  const cfg = resolveRuntimeConfig({ origin: ORIGIN, pathname: '/yj-studio/', search: '' })
  assert.deepEqual(cfg, {
    portalBase: '/yj-studio',
    opencodeBase: '/yj-studio/opencode',
    filesBase: '/yj-studio/files',
    promptcutBase: '/yj-studio/promptcut/',
    collabBase: '/yj-studio/collab',
    mock: false,
  })
})

test('default derivation under /yj-studio/studio/ and generic /<portal>/studio/', () => {
  for (const pathname of ['/yj-studio/studio/', '/yj-studio/studio', '/yj-studio/studio/index.html']) {
    const cfg = resolveRuntimeConfig({ origin: ORIGIN, pathname, search: '' })
    assert.deepEqual(cfg, {
      portalBase: '/yj-studio',
      opencodeBase: '/yj-studio/opencode',
      filesBase: '/yj-studio/files',
      promptcutBase: '/yj-studio/promptcut/',
      collabBase: '/yj-studio/collab',
      mock: false,
    })
  }

  const generic = resolveRuntimeConfig({ origin: ORIGIN, pathname: '/workspace/portal/studio/', search: '' })
  assert.deepEqual(generic, {
    portalBase: '/workspace/portal',
    opencodeBase: '/workspace/portal/opencode',
    filesBase: '/workspace/portal/files',
    promptcutBase: '/workspace/portal/promptcut/',
    collabBase: '/workspace/portal/collab',
    mock: false,
  })
})

test('meta portal base overrides pathname derivation', () => {
  const cfg = resolveRuntimeConfig({
    origin: ORIGIN,
    pathname: '/nested/app/',
    search: '',
    metaPortalBase: '/portal-meta',
  })
  assert.equal(cfg.portalBase, '/portal-meta')
  assert.equal(cfg.opencodeBase, '/portal-meta/opencode')
  assert.equal(cfg.filesBase, '/portal-meta/files')
  assert.equal(cfg.promptcutBase, '/portal-meta/promptcut/')
  assert.equal(cfg.collabBase, '/portal-meta/collab')
})

test('mock mode query parameter handling', () => {
  assert.equal(resolveRuntimeConfig({ origin: ORIGIN, pathname: '/', search: '?mock=1' }).mock, true)
  assert.equal(resolveRuntimeConfig({ origin: ORIGIN, pathname: '/', search: '?mock=0' }).mock, false)
  assert.equal(resolveRuntimeConfig({ origin: ORIGIN, pathname: '/', search: '?t=19' }).mock, true)
  assert.equal(resolveRuntimeConfig({ origin: ORIGIN, pathname: '/', search: '?demo=1' }).mock, true)
  assert.equal(resolveRuntimeConfig({ origin: ORIGIN, pathname: '/', search: '?demo=collapsed' }).mock, true)
  assert.equal(resolveRuntimeConfig({ origin: ORIGIN, pathname: '/', search: '?speed=2' }).mock, true)
  assert.equal(resolveRuntimeConfig({ origin: ORIGIN, pathname: '/', search: '?paused' }).mock, true)

  // Explicit ?mock=0 forces live mode even when demo params or global mock are present
  assert.equal(
    resolveRuntimeConfig({
      origin: ORIGIN,
      pathname: '/',
      search: '?mock=0&t=19',
      globalConfig: { mock: true },
    }).mock,
    false,
  )
})

test('URL search param path overrides', () => {
  const cfg = resolveRuntimeConfig({
    origin: ORIGIN,
    pathname: '/yj-studio/studio/',
    search: '?promptcut=/custom/pc/&opencode=/custom/oc/&files=./files-local&collab=/custom/ws/',
  })
  assert.equal(cfg.promptcutBase, '/custom/pc/')
  assert.equal(cfg.opencodeBase, '/custom/oc')
  assert.equal(cfg.filesBase, '/yj-studio/studio/files-local')
  assert.equal(cfg.collabBase, '/custom/ws')
})

test('security validation rejects unsafe paths and cross-origin URLs', () => {
  const malicious = [
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'https://evil.example/x',
    'http://evil.example/x',
    '//evil.example/x',
    '/../etc/passwd',
    '/a/../etc/passwd',
    '../etc/passwd',
    './../etc/passwd',
    '/%2e%2e/etc/passwd',
    '/\\evil.example/x',
    '/custom/pc?inject=1',
    '/custom/pc#frag',
  ]

  for (const bad of malicious) {
    assert.equal(
      normalizeSameOriginPath(bad, '/promptcut/', { trailingSlash: true, origin: ORIGIN }),
      '/promptcut/',
      `normalizeSameOriginPath should reject ${bad}`,
    )

    const viaQuery = resolveRuntimeConfig({
      origin: ORIGIN,
      pathname: '/yj-studio/studio/',
      search: `?promptcut=${encodeURIComponent(bad)}&opencode=${encodeURIComponent(bad)}&files=${encodeURIComponent(bad)}&collab=${encodeURIComponent(bad)}`,
    })
    assert.equal(viaQuery.promptcutBase, '/yj-studio/promptcut/', `query promptcut should reject ${bad}`)
    assert.equal(viaQuery.opencodeBase, '/yj-studio/opencode', `query opencode should reject ${bad}`)
    assert.equal(viaQuery.filesBase, '/yj-studio/files', `query files should reject ${bad}`)
    assert.equal(viaQuery.collabBase, '/yj-studio/collab', `query collab should reject ${bad}`)

    const viaGlobal = resolveRuntimeConfig({
      origin: ORIGIN,
      pathname: '/yj-studio/studio/',
      search: '',
      globalConfig: {
        portalBase: bad,
        promptcutBase: bad,
        opencodeBase: bad,
        filesBase: bad,
        collabBase: bad,
      },
    })
    assert.equal(viaGlobal.portalBase, '/yj-studio', `global portalBase should reject ${bad}`)
    assert.equal(viaGlobal.promptcutBase, '/yj-studio/promptcut/', `global promptcutBase should reject ${bad}`)
    assert.equal(viaGlobal.opencodeBase, '/yj-studio/opencode', `global opencodeBase should reject ${bad}`)
    assert.equal(viaGlobal.filesBase, '/yj-studio/files', `global filesBase should reject ${bad}`)
    assert.equal(viaGlobal.collabBase, '/yj-studio/collab', `global collabBase should reject ${bad}`)
  }
})

test('window.__VISUHIVE_STUDIO_CONFIG__ merging and query param precedence', () => {
  const prevWindow = globalThis.window
  globalThis.window = {
    __VISUHIVE_STUDIO_CONFIG__: {
      portalBase: '/portal-a',
      opencodeBase: `${ORIGIN}/portal-a/oc-v2/`,
      filesBase: '/portal-a/fs/',
      promptcutBase: '/portal-a/pc',
      collabBase: '/portal-a/rt',
      mock: true,
    },
  }

  try {
    // Global config overrides defaults and accepts same-origin absolute URL
    const fromGlobal = resolveRuntimeConfig({
      origin: ORIGIN,
      pathname: '/',
      search: '',
    })
    assert.deepEqual(fromGlobal, {
      portalBase: '/portal-a',
      opencodeBase: '/portal-a/oc-v2',
      filesBase: '/portal-a/fs',
      promptcutBase: '/portal-a/pc/',
      collabBase: '/portal-a/rt',
      mock: true,
    })

    // Query params override global config; invalid query params preserve global config values
    const withQuery = resolveRuntimeConfig({
      origin: ORIGIN,
      pathname: '/',
      search: '?mock=0&promptcut=/override/pc&opencode=https://evil.example/bad&files=https://studio.example/abs-not-allowed',
    })
    assert.deepEqual(withQuery, {
      portalBase: '/portal-a',
      opencodeBase: '/portal-a/oc-v2',
      filesBase: '/portal-a/fs',
      promptcutBase: '/override/pc/',
      collabBase: '/portal-a/rt',
      mock: false,
    })
  } finally {
    if (prevWindow === undefined) delete globalThis.window
    else globalThis.window = prevWindow
  }
})

test('normalizeSameOriginPath trailing slash normalization', () => {
  assert.equal(
    normalizeSameOriginPath('/custom/pc', '/promptcut/', { trailingSlash: true, origin: ORIGIN }),
    '/custom/pc/',
  )
  assert.equal(
    normalizeSameOriginPath('/custom/pc/', '/promptcut/', { trailingSlash: false, origin: ORIGIN }),
    '/custom/pc',
  )
  assert.equal(
    normalizeSameOriginPath('/', '/opencode', { trailingSlash: false, origin: ORIGIN }),
    '/',
  )
  assert.equal(
    normalizeSameOriginPath(`${ORIGIN}/same/origin/pc`, '/promptcut/', { trailingSlash: true, origin: ORIGIN }),
    '/same/origin/pc/',
  )
})
