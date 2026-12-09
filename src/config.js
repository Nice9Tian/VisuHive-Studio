// Unified runtime configuration resolver for VisuHive-Studio.
// Merges (lowest -> highest priority):
//   1. Auto-derived defaults from location.pathname (plus optional <meta name="visuhive-portal-base">)
//   2. Optional window.__VISUHIVE_STUDIO_CONFIG__
//   3. URL search params (?mock=1|0, ?opencode=, ?files=, ?promptcut=, ?collab=)

const CONTROL_OR_BACKSLASH_RE = /[\u0000-\u001f\u007f\\]/
const HTTP_URL_RE = /^https?:\/\//i

function hasPathTraversal(pathPart) {
  const segments = pathPart.split('/')
  for (const seg of segments) {
    if (seg === '..') return true
    if (seg.includes('%')) {
      let decoded
      try {
        decoded = decodeURIComponent(seg)
      } catch {
        return true
      }
      if (decoded === '..' || decoded.includes('/') || decoded.includes('\\')) return true
    }
  }
  try {
    const fullDecoded = decodeURIComponent(pathPart)
    if (fullDecoded.includes('\\')) return true
    for (const seg of fullDecoded.split('/')) {
      if (seg === '..') return true
    }
  } catch {
    return true
  }
  return false
}

/**
 * Validate and normalize a same-origin path (or same-origin HTTP(S) URL when allowAbsoluteUrl is true).
 * Rejects javascript:, data:, cross-origin URLs, protocol-relative URLs (//...), backslashes,
 * query/hash injection, and path traversal (..).
 */
export function normalizeSameOriginPath(
  raw,
  fallback,
  { trailingSlash = false, origin, baseHref, allowAbsoluteUrl = true } = {},
) {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  if (!trimmed) return fallback
  if (CONTROL_OR_BACKSLASH_RE.test(trimmed)) return fallback
  if (trimmed.startsWith('//')) return fallback

  const safeOrigin = origin || globalThis.location?.origin || 'http://localhost'
  const safeBaseHref = baseHref || (origin ? `${origin}/` : globalThis.location?.href || `${safeOrigin}/`)

  let pathname = null

  if (HTTP_URL_RE.test(trimmed)) {
    if (!allowAbsoluteUrl) return fallback
    let parsed
    try {
      parsed = new URL(trimmed)
    } catch {
      return fallback
    }
    if (parsed.origin !== safeOrigin) return fallback
    if (parsed.search || parsed.hash) return fallback
    const afterScheme = trimmed.slice(trimmed.indexOf('://') + 3)
    const slashIdx = afterScheme.indexOf('/')
    const rawPath = slashIdx === -1 ? '/' : afterScheme.slice(slashIdx)
    if (hasPathTraversal(rawPath)) return fallback
    pathname = parsed.pathname
  } else if (trimmed.startsWith('/') || trimmed.startsWith('./')) {
    if (trimmed.includes('?') || trimmed.includes('#')) return fallback
    if (hasPathTraversal(trimmed)) return fallback
    let parsed
    try {
      parsed = new URL(trimmed, safeBaseHref)
    } catch {
      return fallback
    }
    if (parsed.origin !== safeOrigin) return fallback
    pathname = parsed.pathname
  } else {
    return fallback
  }

  pathname = pathname.replace(/\/{2,}/g, '/')
  if (!pathname.startsWith('/')) pathname = `/${pathname}`

  if (trailingSlash) {
    if (!pathname.endsWith('/')) pathname += '/'
  } else if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.replace(/\/+$/, '')
  }

  return pathname
}

function normalizePortalBase(raw, fallback, ctx) {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed === '/') return ''
  const normalized = normalizeSameOriginPath(trimmed, null, {
    trailingSlash: false,
    origin: ctx.origin,
    baseHref: ctx.baseHref,
    allowAbsoluteUrl: true,
  })
  if (normalized === null) return fallback
  return normalized === '/' ? '' : normalized
}

function derivePortalBase(pathname) {
  if (typeof pathname !== 'string' || !pathname) return ''
  let path = pathname.replace(/\/{2,}/g, '/')
  if (!path.startsWith('/')) path = `/${path}`
  // Strip document filename (e.g. /index.html)
  path = path.replace(/\/[^/]+\.html?$/i, '/')
  // Strip trailing slashes
  path = path.replace(/\/+$/, '')
  // If mounted under a /studio subpath (e.g. /studio or /<portal>/studio), derive parent portal prefix
  if (path === '/studio' || path.endsWith('/studio')) {
    path = path.slice(0, -'/studio'.length)
  }
  return path
}

function readMetaPortalBase() {
  try {
    return globalThis.document?.querySelector?.('meta[name="visuhive-portal-base"]')?.getAttribute('content') ?? null
  } catch {
    return null
  }
}

function hasDemoQueryParam(params) {
  if (params.has('demo')) {
    const val = (params.get('demo') || '').trim().toLowerCase()
    if (val !== '0' && val !== 'false') return true
  }
  if (params.has('t') && params.get('t') !== '') return true
  if (params.has('speed') && params.get('speed') !== '') return true
  if (params.has('paused')) {
    const val = (params.get('paused') || '').trim().toLowerCase()
    if (val !== '0' && val !== 'false') return true
  }
  return false
}

/**
 * Resolve runtime configuration for VisuHive-Studio.
 * Accepts optional overrides in `options` for deterministic testing.
 */
export function resolveRuntimeConfig(options = {}) {
  const loc = options.location || globalThis.location || {
    origin: 'http://localhost',
    pathname: '/',
    search: '',
    href: 'http://localhost/',
  }

  const origin = options.origin ?? loc.origin ?? 'http://localhost'
  const pathname = options.pathname ?? loc.pathname ?? '/'
  const search = options.search ?? loc.search ?? ''
  const hasCustomLoc =
    options.origin !== undefined || options.pathname !== undefined || options.search !== undefined
  const baseHref =
    options.href ?? (hasCustomLoc ? `${origin}${pathname}${search}` : loc.href || `${origin}${pathname}${search}`)

  const normCtx = { origin, baseHref }

  const globalConfig =
    options.globalConfig !== undefined
      ? options.globalConfig
      : (globalThis.window?.__VISUHIVE_STUDIO_CONFIG__ ?? globalThis.__VISUHIVE_STUDIO_CONFIG__ ?? null)

  const metaPortalBase =
    options.metaPortalBase !== undefined ? options.metaPortalBase : readMetaPortalBase()

  // Layer 1: auto-derived portalBase (with optional <meta> and globalConfig portalBase override)
  let portalBase = derivePortalBase(pathname)
  if (metaPortalBase !== null && metaPortalBase !== undefined) {
    portalBase = normalizePortalBase(metaPortalBase, portalBase, normCtx)
  }
  if (globalConfig && typeof globalConfig === 'object' && 'portalBase' in globalConfig) {
    portalBase = normalizePortalBase(globalConfig.portalBase, portalBase, normCtx)
  }

  const config = {
    portalBase,
    opencodeBase: `${portalBase}/opencode`,
    filesBase: `${portalBase}/files`,
    promptcutBase: `${portalBase}/promptcut/`,
    collabBase: `${portalBase}/collab`,
    mock: false,
  }

  // Layer 2: window.__VISUHIVE_STUDIO_CONFIG__
  if (globalConfig && typeof globalConfig === 'object') {
    if ('opencodeBase' in globalConfig) {
      config.opencodeBase = normalizeSameOriginPath(globalConfig.opencodeBase, config.opencodeBase, {
        trailingSlash: false,
        ...normCtx,
        allowAbsoluteUrl: true,
      })
    }
    if ('filesBase' in globalConfig) {
      config.filesBase = normalizeSameOriginPath(globalConfig.filesBase, config.filesBase, {
        trailingSlash: false,
        ...normCtx,
        allowAbsoluteUrl: true,
      })
    }
    if ('promptcutBase' in globalConfig) {
      config.promptcutBase = normalizeSameOriginPath(globalConfig.promptcutBase, config.promptcutBase, {
        trailingSlash: true,
        ...normCtx,
        allowAbsoluteUrl: true,
      })
    }
    if ('collabBase' in globalConfig) {
      config.collabBase = normalizeSameOriginPath(globalConfig.collabBase, config.collabBase, {
        trailingSlash: false,
        ...normCtx,
        allowAbsoluteUrl: true,
      })
    }
    if (typeof globalConfig.mock === 'boolean') {
      config.mock = globalConfig.mock
    }
  }

  // Layer 3: URL search params (highest priority; path overrides must start with '/' or './')
  const params = new URLSearchParams(search)

  if (params.has('opencode')) {
    config.opencodeBase = normalizeSameOriginPath(params.get('opencode'), config.opencodeBase, {
      trailingSlash: false,
      ...normCtx,
      allowAbsoluteUrl: false,
    })
  }
  if (params.has('files')) {
    config.filesBase = normalizeSameOriginPath(params.get('files'), config.filesBase, {
      trailingSlash: false,
      ...normCtx,
      allowAbsoluteUrl: false,
    })
  }
  if (params.has('promptcut')) {
    config.promptcutBase = normalizeSameOriginPath(params.get('promptcut'), config.promptcutBase, {
      trailingSlash: true,
      ...normCtx,
      allowAbsoluteUrl: false,
    })
  }
  if (params.has('collab')) {
    config.collabBase = normalizeSameOriginPath(params.get('collab'), config.collabBase, {
      trailingSlash: false,
      ...normCtx,
      allowAbsoluteUrl: false,
    })
  }

  if (params.has('mock')) {
    const mockParam = (params.get('mock') || '').trim().toLowerCase()
    if (mockParam === '0' || mockParam === 'false') {
      config.mock = false
    } else if (mockParam === '1' || mockParam === 'true' || mockParam === '') {
      config.mock = true
    }
  } else if (hasDemoQueryParam(params)) {
    config.mock = true
  }

  return config
}
