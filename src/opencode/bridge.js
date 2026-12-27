// Real OpenCode 2.4.4 same-origin iframe bridge & session synchronization (REST + iframe postMessage).
// Pure ES module (CSS is imported in src/main.js) so helpers and bridge logic can be tested directly in Node.
import { getLocale, syncOpenCodeLocale, t } from '../i18n/index.js'

const SESSION_ID_RE = /\/session\/([A-Za-z0-9_-]+)/
const DEFAULT_POLL_MS = 10_000
const DEFAULT_SESSION_CHECK_MS = 500
const DEFAULT_SPA_NAV_FALLBACK_MS = 2_500
const SESSION_EVENT_DEBOUNCE_MS = 300
const THEME_STORAGE_KEY = 'opencode-color-scheme'
const EMBED_CHROME_STYLE_ID = 'yj-oc-embed-chrome'

/**
 * CSS injected into the same-origin OpenCode 2.4.4 iframe to hide redundant
 * chrome (top tab bar, session breadcrumb header, left sidebar, right/bottom
 * review/terminal/file panels, and panel toggles) and expand the chat column.
 */
export const OPENCODE_EMBED_CHROME_CSS = `
:root {
  --shell-top-inset: 0px !important;
  --shell-inline-inset: 0px !important;
  --shell-bottom-inset: 0px !important;
}

header[data-slot="titlebar-v2"],
[data-slot="titlebar-v2"],
[data-slot="vertical-tabs-sidebar"],
[data-slot="collapsed-sidebar-toggle"],
[data-session-title],
.session-header-fade,
[data-slot="session-location-bar"],
#review-panel,
aside#review-panel,
[data-slot="session-bottom-pane"],
#bottom-panel,
[data-slot="session-review-toggle"],
[data-slot="session-review-panel-toggle"],
[data-pane-row] > [data-component="resize-handle"] {
  display: none !important;
}

[data-pane-row] {
  gap: 0 !important;
}

[data-pane-row] > [data-slot="session-chat-panel"] {
  flex: 1 1 100% !important;
  width: 100% !important;
  max-width: 100% !important;
  min-width: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
}
`.trim()

/**
 * Return true if a keyboard event inside the embedded OpenCode iframe matches
 * a shortcut for a hidden panel or workspace chrome feature (review, terminal,
 * file browser, internal sidebar, global search, project switcher, tab close).
 */
export function isBlockedOpenCodeShortcut(event) {
  if (!event || typeof event !== 'object') return false
  const key = typeof event.key === 'string' ? event.key.toLowerCase() : ''
  const code = typeof event.code === 'string' ? event.code : ''
  const ctrl = !!event.ctrlKey
  const alt = !!event.altKey
  const meta = !!event.metaKey
  const shift = !!event.shiftKey
  const mod = ctrl || meta

  // Ctrl+Alt+R / Ctrl+Meta+R (review), T (terminal), P (open file)
  if (ctrl && (alt || meta) && !shift) {
    if (key === 'r' || key === 't' || key === 'p' || code === 'KeyR' || code === 'KeyT' || code === 'KeyP') {
      return true
    }
  }

  // Ctrl+` (toggle bottom/side terminal)
  if (ctrl && !alt && !meta && (key === '`' || code === 'Backquote')) {
    return true
  }

  // Mod+B / Mod+Shift+B (OpenCode sidebar / browse)
  if (mod && !alt && (key === 'b' || code === 'KeyB')) {
    return true
  }

  // Mod+Shift+F (OpenCode global session search) & Mod+Shift+O (project switcher)
  if (mod && shift && !alt && (key === 'f' || key === 'o' || code === 'KeyF' || code === 'KeyO')) {
    return true
  }

  // Mod+Alt+W (close OpenCode session tab)
  if (mod && alt && !shift && (key === 'w' || code === 'KeyW')) {
    return true
  }

  return false
}

/**
 * Return true when the iframe document declares native Route A embed mode
 * (`<html data-embed="yj-studio">`), so the host bridge skips fallback chrome
 * CSS injection and keydown interception.
 */
export function isNativeEmbedDocument(doc) {
  try {
    return doc?.documentElement?.dataset?.embed === 'yj-studio'
  } catch {
    return false
  }
}

/**
 * Inject (or update) the embedded chrome-cleanup stylesheet inside an OpenCode
 * iframe document. Idempotent and safe to call on every iframe load.
 * Skips injection (and removes any previously injected fallback style) when the
 * iframe is running in native Route A embed mode (`data-embed="yj-studio"`).
 */
export function injectEmbedChromeStyle(doc, cssText = OPENCODE_EMBED_CHROME_CSS) {
  if (!doc || typeof doc.createElement !== 'function') return false
  try {
    let styleEl = typeof doc.getElementById === 'function' ? doc.getElementById(EMBED_CHROME_STYLE_ID) : null
    if (isNativeEmbedDocument(doc)) {
      if (styleEl) {
        if (typeof styleEl.remove === 'function') {
          styleEl.remove()
        } else if (styleEl.parentNode && typeof styleEl.parentNode.removeChild === 'function') {
          styleEl.parentNode.removeChild(styleEl)
        }
      }
      return false
    }
    if (!styleEl) {
      styleEl = doc.createElement('style')
      styleEl.id = EMBED_CHROME_STYLE_ID
      const target = doc.head || doc.documentElement
      if (!target || typeof target.appendChild !== 'function') return false
      target.appendChild(styleEl)
    }
    if (styleEl.textContent !== cssText) {
      styleEl.textContent = cssText
    }
    return true
  } catch {
    return false
  }
}

/**
 * Append Route A embed query parameters (`embed=yj-studio&skin=studio&theme=<light|dark>`)
 * to a relative or absolute OpenCode URL while preserving any existing query
 * parameters and hash fragment.
 */
export function appendEmbedParams(url, scheme = 'light') {
  if (typeof url !== 'string' || !url.trim()) return url
  const raw = url.trim()
  const resolved = resolveColorScheme(scheme)
  const isAbsolute = /^https?:\/\//i.test(raw)
  try {
    const parsed = isAbsolute ? new URL(raw) : new URL(raw, 'http://yj.invalid')
    parsed.searchParams.set('embed', 'yj-studio')
    parsed.searchParams.set('skin', 'studio')
    parsed.searchParams.set('theme', resolved)
    if (isAbsolute) return parsed.toString()
    const path = !raw.startsWith('/') && parsed.pathname.startsWith('/') ? parsed.pathname.slice(1) : parsed.pathname
    return `${path}${parsed.search}${parsed.hash}`
  } catch {
    return raw
  }
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizeBase(base) {
  const raw = typeof base === 'string' && base.trim() ? base.trim() : '/opencode'
  return raw.replace(/\/+$/, '') || '/opencode'
}

/**
 * Extract an OpenCode session ID from a pathname or full URL.
 * Matches `/session/<id>` (e.g. `/yj-studio/opencode/<encoded-dir>/session/ses_xxx`).
 */
export function parseOpenCodeSessionId(urlOrPath) {
  if (typeof urlOrPath !== 'string' || !urlOrPath.trim()) return null
  let pathname = urlOrPath.trim()
  if (/^https?:\/\//i.test(pathname)) {
    try {
      pathname = new URL(pathname).pathname
    } catch {
      return null
    }
  } else {
    pathname = pathname.split(/[?#]/, 1)[0]
  }
  const m = pathname.match(SESSION_ID_RE)
  return m ? m[1] : null
}

function getBasePath(base) {
  if (/^https?:\/\//i.test(base)) {
    try {
      return new URL(base).pathname.replace(/\/+$/, '')
    } catch {
      return ''
    }
  }
  return base
}

function extractPathname(urlOrPath) {
  if (typeof urlOrPath !== 'string' || !urlOrPath.trim()) return ''
  const trimmed = urlOrPath.trim()
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).pathname
    } catch {
      return ''
    }
  }
  return trimmed.split(/[?#]/, 1)[0]
}

function resolveDefaultServerUrl(opencodeBase, iframeWin = null) {
  const base = normalizeBase(opencodeBase)
  if (/^https?:\/\//i.test(base)) {
    return base.replace(/\/+$/, '')
  }
  let origin = ''
  try {
    const iframeOrigin = iframeWin?.location?.origin
    if (typeof iframeOrigin === 'string' && /^https?:\/\//i.test(iframeOrigin)) {
      origin = iframeOrigin.replace(/\/+$/, '')
    }
  } catch {}
  if (!origin) {
    try {
      const globalOrigin = globalThis.location?.origin
      if (typeof globalOrigin === 'string' && /^https?:\/\//i.test(globalOrigin)) {
        origin = globalOrigin.replace(/\/+$/, '')
      }
    } catch {}
  }
  if (!origin) return ''
  return `${origin}${getBasePath(base)}`
}

/**
 * Encode an OpenCode 2.4.4 server key (URL) as URL-safe base64 without padding,
 * matching OpenCode's own router (`Qn(e, t)` = `/server/${we(e)}/session/${t}`).
 */
export function encodeOpenCodeServerKey(serverUrl) {
  const raw = String(serverUrl ?? '').trim()
  if (!raw) return ''
  const bytes = new TextEncoder().encode(raw)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i])
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

/**
 * Extract the route prefix preceding `/session/<id>` from an OpenCode pathname or URL:
 * - OpenCode 2.4.4 two-segment prefix: `server/<encoded-server-key>`
 * - Legacy one-segment project prefix: `<encoded-dir>`
 * Returns `''` when no route prefix is present.
 */
export function extractRoutePrefix(opencodeBase, urlOrPath) {
  const pathname = extractPathname(urlOrPath)
  if (!pathname) return ''

  const base = normalizeBase(opencodeBase)
  const basePath = getBasePath(base)

  let rel = pathname
  let matchedBase = false
  if (basePath && (pathname === basePath || pathname.startsWith(`${basePath}/`))) {
    rel = pathname.slice(basePath.length)
    matchedBase = true
  }

  // OpenCode 2.4.4: `/server/<encoded-server-key>` (with or without `/session/...`)
  const serverMatch = rel.match(/^\/?server\/([^/]+)(?:\/|$)/)
  if (serverMatch && serverMatch[1]) {
    return `server/${serverMatch[1]}`
  }

  // Proxied OpenCode 2.4.4 with an extra segment before `/server/<key>/session/`
  if (matchedBase) {
    const nestedServerMatch = rel.match(/^\/([^/]+\/server\/[^/]+)\/session(?:\/|$)/)
    if (nestedServerMatch && nestedServerMatch[1]) {
      return nestedServerMatch[1]
    }
  }

  // Legacy OpenCode 1-segment `<encoded-dir>/session/`
  if (matchedBase || !basePath) {
    const legacyMatch = rel.match(/^\/([^/]+)\/session(?:\/|$)/)
    if (
      legacyMatch &&
      legacyMatch[1] &&
      legacyMatch[1] !== 'session' &&
      legacyMatch[1] !== 'api' &&
      legacyMatch[1] !== 'server'
    ) {
      return legacyMatch[1]
    }
  }

  return ''
}

/**
 * Build the navigation URL for an OpenCode session, preserving any existing
 * OpenCode 2.4.4 `/server/<key>` prefix or legacy `<encoded-dir>` project prefix.
 *
 * Returns `null` when no valid route prefix can be determined (e.g. iframe is still
 * on `${base}/` with no known `/server/<key>` yet) so callers never navigate
 * OpenCode 2.4.4 to an invalid `${base}/session/<id>` route that throws
 * `Error: Unrecognised route!`.
 */
export function buildSessionUrl(
  opencodeBase,
  sessionId,
  currentIframePathname = '',
  { fallbackPrefix = '', serverUrl = '', embedTheme = null } = {},
) {
  const finalize = (url) => (embedTheme ? appendEmbedParams(url, embedTheme) : url)
  const base = normalizeBase(opencodeBase)
  const sid = String(sessionId ?? '').trim()
  if (!sid) return finalize(`${base}/`)
  const encodedId = encodeURIComponent(sid)

  const currentPrefix = extractRoutePrefix(base, currentIframePathname)
  if (currentPrefix) {
    return finalize(`${base}/${currentPrefix}/session/${encodedId}`)
  }

  const cleanFallback = String(fallbackPrefix ?? '').trim().replace(/^\/+|\/+$/g, '')
  if (cleanFallback) {
    return finalize(`${base}/${cleanFallback}/session/${encodedId}`)
  }

  const encodedServer = encodeOpenCodeServerKey(serverUrl)
  if (encodedServer) {
    return finalize(`${base}/server/${encodedServer}/session/${encodedId}`)
  }

  // Only keep 0-segment `${base}/session/${id}` when the iframe is already on a legacy `/session/` route
  const pathname = extractPathname(currentIframePathname)
  const basePath = getBasePath(base)
  if (pathname && new RegExp(`^${escapeRegExp(basePath)}/session(?:/|$)`).test(pathname)) {
    return finalize(`${base}/session/${encodedId}`)
  }

  return null
}

/**
 * Format an epoch timestamp or ISO date string into a concise relative label.
 */
export function formatRelativeUpdated(ts, now = Date.now()) {
  if (ts == null || ts === '') return ''
  let ms = null
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    ms = ts < 1e12 ? ts * 1000 : ts
  } else if (typeof ts === 'string') {
    const trimmed = ts.trim()
    if (!trimmed) return ''
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed)
      ms = n < 1e12 ? n * 1000 : n
    } else {
      const parsed = Date.parse(trimmed)
      if (!Number.isNaN(parsed)) ms = parsed
      else return trimmed
    }
  }
  if (ms == null) return ''

  const diffSec = Math.max(0, Math.floor((now - ms) / 1000))
  if (diffSec < 60) return t('common.justNow')
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return t('common.minutesAgo', { n: diffMin })
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return t('common.hoursAgo', { n: diffHr })
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay < 7) return t('common.daysAgo', { n: diffDay })
  const d = new Date(ms)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

function toTimestampMs(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v
  if (typeof v === 'string' && v.trim()) {
    if (/^\d+(\.\d+)?$/.test(v.trim())) {
      const n = Number(v.trim())
      return n < 1e12 ? n * 1000 : n
    }
    const parsed = Date.parse(v)
    if (!Number.isNaN(parsed)) return parsed
  }
  return 0
}

/**
 * Normalize raw JSON from `GET {opencodeBase}/api/session` into a sorted array of
 * `{ id, title, updated, updatedAt, directory, messageCount }`.
 */
export function normalizeSessionList(raw, { now = Date.now() } = {}) {
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.sessions)
      ? raw.sessions
      : Array.isArray(raw?.data)
        ? raw.data
        : Array.isArray(raw?.items)
          ? raw.items
          : []

  const normalized = []
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i]
    if (!item || typeof item !== 'object') continue
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    if (!id) continue

    const rawTitle = item.title ?? item.name ?? item.slug ?? ''
    const title = typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle.trim() : t('oc.untitledSession')

    const rawUpdated = item.time?.updated ?? item.updatedAt ?? item.updated ?? item.time?.created ?? item.createdAt ?? null
    const updatedAt = toTimestampMs(rawUpdated)
    const updated = formatRelativeUpdated(rawUpdated, now)

    const directory =
      typeof item.directory === 'string'
        ? item.directory.trim()
        : typeof item.cwd === 'string'
          ? item.cwd.trim()
          : ''

    let messageCount = null
    if (typeof item.messageCount === 'number' && Number.isFinite(item.messageCount)) {
      messageCount = item.messageCount
    } else if (Array.isArray(item.messages)) {
      messageCount = item.messages.length
    } else if (typeof item.summary?.messages === 'number' && Number.isFinite(item.summary.messages)) {
      messageCount = item.summary.messages
    }

    normalized.push({
      id,
      title,
      updated,
      updatedAt,
      directory,
      messageCount,
      _idx: i,
    })
  }

  normalized.sort((a, b) => (b.updatedAt - a.updatedAt) || (a._idx - b._idx))
  return normalized.map(({ _idx, ...rest }) => rest)
}

/**
 * Extract project working directory path from `/api/location` or `/api/project` payloads,
 * falling back to session directory metadata.
 */
export function extractProjectPath(projectInfo, sessionsList = [], activeId = null) {
  const keys = ['worktree', 'directory', 'canonical', 'cwd', 'path']
  const pickFromObj = (obj) => {
    if (!obj || typeof obj !== 'object') return ''
    for (const key of keys) {
      if (typeof obj[key] === 'string' && obj[key].trim()) return obj[key].trim()
    }
    if (obj.project && typeof obj.project === 'object') {
      for (const key of keys) {
        if (typeof obj.project[key] === 'string' && obj.project[key].trim()) {
          return obj.project[key].trim()
        }
      }
    }
    return ''
  }

  if (Array.isArray(projectInfo)) {
    for (const item of projectInfo) {
      const found = pickFromObj(item)
      if (found) return found
    }
  } else {
    const found = pickFromObj(projectInfo)
    if (found) return found
  }

  if (Array.isArray(sessionsList) && sessionsList.length) {
    if (activeId) {
      const cur = sessionsList.find((s) => s.id === activeId)
      if (cur?.directory) return cur.directory
    }
    const withDir = sessionsList.find((s) => s.directory)
    if (withDir?.directory) return withDir.directory
  }

  return ''
}

function basenameOfPath(p) {
  const clean = String(p || '').replace(/\/+$/, '')
  if (!clean) return ''
  const parts = clean.split('/')
  return parts[parts.length - 1] || ''
}

async function readErrorMessage(res, fallback) {
  try {
    const text = await res.text()
    if (!text) return fallback
    try {
      const data = JSON.parse(text)
      if (typeof data?.error === 'string' && data.error.trim()) {
        return data.error.trim().slice(0, 180)
      }
      if (typeof data?.message === 'string' && data.message.trim()) {
        return data.message.trim().slice(0, 180)
      }
    } catch {
      // ignore non-JSON body
    }
  } catch {
    // ignore read failure
  }
  return fallback
}

function resolveColorScheme(scheme) {
  if (scheme === 'dark' || scheme === 'light') return scheme
  try {
    return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

/**
 * Mount the live OpenCode 2.4.4 same-origin iframe bridge and session synchronizer.
 */
export function mountOpenCodeBridge(
  root,
  {
    config = null,
    shell = null,
    initialTheme = 'light',
    deferMount = Boolean(shell?.isMobileList),
    fetchImpl = globalThis.fetch,
    pollIntervalMs = DEFAULT_POLL_MS,
    sessionCheckIntervalMs = DEFAULT_SESSION_CHECK_MS,
    spaNavFallbackMs = DEFAULT_SPA_NAV_FALLBACK_MS,
  } = {},
) {
  const opencodeBase = normalizeBase(config?.opencodeBase)
  const rootUrl = `${opencodeBase}/`
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl.bind(globalThis) : null

  let destroyed = false
  let frame = null
  let frameMounted = false
  let nativeNavReady = false
  let spaNavTargetId = null
  let spaNavFallbackTimer = null
  let titlebarEl = null
  let titlebarTextEl = null
  let bannerEl = null
  let bannerMsgEl = null
  let sessions = []
  let currentSessionId = null
  let knownRoutePrefix = ''
  let pendingSessionId = null
  let projectPath = ''
  let projectFetched = false
  let lastError = null
  let lastStatusCode = null
  let online = false
  let loading = true
  let currentThemePref =
    initialTheme === 'dark' || initialTheme === 'light' || initialTheme === 'system'
      ? initialTheme
      : 'light'

  let pollTimer = null
  let sessionCheckTimer = null
  let sessionRefreshDebounceTimer = null
  let detachIframeListeners = () => {}

  const sessionListeners = new Set()

  const notifySessionListeners = (sid) => {
    for (const fn of sessionListeners) {
      try {
        fn(sid)
      } catch {}
    }
  }

  const resolveCurrentTitle = () => {
    if (currentSessionId) {
      const found = sessions.find((s) => s.id === currentSessionId)
      if (found?.title) return found.title
    }
    try {
      const doc = getDocument()
      const titleNode =
        doc?.querySelector?.('[data-session-title] .session-header-title') ||
        doc?.querySelector?.('[data-session-title]')
      const text = titleNode?.textContent?.trim()
      if (text) return text
    } catch {}
    return t('oc.session')
  }

  const updateTitleBar = () => {
    if (!titlebarTextEl) return
    const title = resolveCurrentTitle()
    if (titlebarTextEl.textContent !== title) {
      titlebarTextEl.textContent = title
    }
    if (typeof titlebarTextEl.setAttribute === 'function') {
      titlebarTextEl.setAttribute('title', title)
    }
  }

  const pushToShell = () => {
    const updater = shell?.setLiveSessions || shell?.setSessions
    if (typeof updater === 'function') {
      updater(sessions, {
        activeId: currentSessionId,
        loading,
        error: lastError,
      })
    }
    const label = basenameOfPath(projectPath)
    if (label && typeof shell?.setProjectLabel === 'function') {
      shell.setProjectLabel(label)
    }
    updateTitleBar()
  }

  const setBanner = (errorText) => {
    if (!bannerEl || !bannerMsgEl) return
    if (!errorText) {
      bannerEl.hidden = true
      bannerMsgEl.textContent = ''
      return
    }
    bannerMsgEl.textContent = String(errorText)
    bannerEl.hidden = false
  }

  // Build DOM safely using createElement / textContent (no innerHTML with dynamic data)
  if (root && typeof globalThis.document?.createElement === 'function') {
    const doc = root.ownerDocument || globalThis.document
    const wrap = doc.createElement('div')
    wrap.className = 'yj-oc-bridge'

    bannerEl = doc.createElement('div')
    bannerEl.className = 'yj-oc-banner'
    bannerEl.hidden = true
    bannerEl.setAttribute('role', 'status')

    const info = doc.createElement('div')
    info.className = 'yj-oc-banner-info'

    const dot = doc.createElement('span')
    dot.className = 'yj-oc-banner-dot'
    bannerMsgEl = doc.createElement('span')
    bannerMsgEl.className = 'yj-oc-banner-msg'
    info.appendChild(dot)
    info.appendChild(bannerMsgEl)

    const acts = doc.createElement('div')
    acts.className = 'yj-oc-banner-acts'

    const retryBtn = doc.createElement('button')
    retryBtn.type = 'button'
    retryBtn.className = 'yj-oc-banner-btn is-primary'
    retryBtn.textContent = t('oc.retryConnect')
    retryBtn.addEventListener('click', () => {
      reload()
    })

    const openBtn = doc.createElement('button')
    openBtn.type = 'button'
    openBtn.className = 'yj-oc-banner-btn'
    openBtn.textContent = t('oc.openInNewTab')
    openBtn.addEventListener('click', () => {
      try {
        globalThis.window?.open?.(rootUrl, '_blank', 'noopener')
      } catch {}
    })

    acts.appendChild(retryBtn)
    acts.appendChild(openBtn)
    bannerEl.appendChild(info)
    bannerEl.appendChild(acts)

    titlebarEl = doc.createElement('header')
    titlebarEl.className = 'yj-oc-titlebar'
    titlebarEl.setAttribute('data-oc-titlebar', '')
    titlebarTextEl = doc.createElement('span')
    titlebarTextEl.className = 'yj-oc-titlebar-text'
    titlebarTextEl.setAttribute('data-oc-titlebar-text', '')
    titlebarTextEl.textContent = t('oc.session')
    titlebarEl.appendChild(titlebarTextEl)

    frame = doc.createElement('iframe')
    frame.className = 'yj-oc-frame'
    frame.title = 'OpenCode'
    frame.setAttribute('allow', 'clipboard-read; clipboard-write')
    if (!deferMount) {
      syncOpenCodeLocale(getLocale())
      frameMounted = true
      frame.src = appendEmbedParams(rootUrl, currentThemePref)
    }

    wrap.appendChild(titlebarEl)
    wrap.appendChild(bannerEl)
    wrap.appendChild(frame)
    root.replaceChildren(wrap)
  }

  function getFrame() {
    return frame
  }

  function getWindow() {
    try {
      return frame?.contentWindow || null
    } catch {
      return null
    }
  }

  function getDocument() {
    try {
      return frame?.contentDocument || frame?.contentWindow?.document || null
    } catch {
      return null
    }
  }

  function readIframePathname() {
    try {
      return frame?.contentWindow?.location?.pathname || ''
    } catch {
      return ''
    }
  }

  function resolveSameOriginTarget() {
    try {
      const iframeOrigin = frame?.contentWindow?.location?.origin
      if (typeof iframeOrigin === 'string' && /^https?:\/\//i.test(iframeOrigin)) {
        return iframeOrigin
      }
    } catch {}
    try {
      const hostOrigin = globalThis.location?.origin
      if (typeof hostOrigin === 'string' && /^https?:\/\//i.test(hostOrigin)) {
        return hostOrigin
      }
    } catch {}
    return ''
  }

  function syncThemeToIframe(scheme = currentThemePref) {
    if (!frameMounted) return
    const resolved = resolveColorScheme(scheme)
    try {
      const doc = getDocument()
      if (doc?.documentElement) {
        doc.documentElement.dataset.colorScheme = resolved
      }
    } catch {}
    try {
      const win = getWindow()
      const targetOrigin = resolveSameOriginTarget()
      if (targetOrigin && typeof win?.postMessage === 'function') {
        win.postMessage({ type: 'yj-studio:theme', theme: resolved }, targetOrigin)
      }
    } catch {}
  }

  function syncTheme(scheme) {
    const pref = scheme === 'dark' || scheme === 'light' || scheme === 'system' ? scheme : 'light'
    currentThemePref = pref
    try {
      globalThis.localStorage?.setItem(THEME_STORAGE_KEY, pref)
    } catch {}
    syncThemeToIframe(pref)
  }

  function rememberRoutePrefix(urlOrPath) {
    const prefix = extractRoutePrefix(opencodeBase, urlOrPath)
    if (prefix) {
      knownRoutePrefix = prefix
    }
    return prefix
  }

  function discoverRoutePrefixFromDom() {
    try {
      const doc = getDocument()
      if (!doc?.querySelectorAll) return ''
      const serverLinks = doc.querySelectorAll('a[href*="/server/"]')
      for (const link of serverLinks) {
        const href = link.getAttribute?.('href') || ''
        const prefix = rememberRoutePrefix(href)
        if (prefix) return prefix
      }
      const sessionLinks = doc.querySelectorAll('a[href*="/session/"]')
      for (const link of sessionLinks) {
        const href = link.getAttribute?.('href') || ''
        const prefix = rememberRoutePrefix(href)
        if (prefix) return prefix
      }
    } catch {}
    return ''
  }

  function clearSpaNavFallback() {
    if (spaNavFallbackTimer != null) {
      clearTimeout(spaNavFallbackTimer)
      spaNavFallbackTimer = null
    }
    spaNavTargetId = null
  }

  function assignSessionUrl(sid) {
    if (!frame) return true
    const pathname = frameMounted ? readIframePathname() : ''
    if (pathname) {
      rememberRoutePrefix(pathname)
    }
    if (!knownRoutePrefix && frameMounted) {
      discoverRoutePrefixFromDom()
    }
    const targetUrl = buildSessionUrl(opencodeBase, sid, pathname, {
      fallbackPrefix: knownRoutePrefix,
      serverUrl: resolveDefaultServerUrl(opencodeBase, getWindow()),
      embedTheme: currentThemePref,
    })
    if (!targetUrl) {
      return false
    }

    clearSpaNavFallback()
    nativeNavReady = false
    syncOpenCodeLocale(getLocale())
    const wasMounted = frameMounted
    frameMounted = true
    if (!wasMounted) {
      frame.src = targetUrl
      return true
    }

    try {
      if (frame.contentWindow?.location?.assign) {
        frame.contentWindow.location.assign(targetUrl)
      } else {
        frame.src = targetUrl
      }
    } catch {
      frame.src = targetUrl
    }
    return true
  }

  function ensureMounted() {
    if (destroyed || !frame || frameMounted) return false
    clearSpaNavFallback()
    nativeNavReady = false
    syncOpenCodeLocale(getLocale())
    frameMounted = true
    let target = appendEmbedParams(rootUrl, currentThemePref)
    if (currentSessionId) {
      const sessionUrl = buildSessionUrl(opencodeBase, currentSessionId, '', {
        fallbackPrefix: knownRoutePrefix,
        serverUrl: resolveDefaultServerUrl(opencodeBase, getWindow()),
        embedTheme: currentThemePref,
      })
      if (sessionUrl) {
        target = sessionUrl
        pendingSessionId = null
      } else {
        pendingSessionId = currentSessionId
      }
    }
    frame.src = target
    return true
  }

  function navigateToSession(sid) {
    if (!frame) return true

    // Deferred/lazy mobile mount: load the target session URL directly on first open (no double load).
    if (!frameMounted) {
      if (assignSessionUrl(sid)) {
        return true
      }
      ensureMounted()
      return false
    }

    // Native Route A SPA navigation via same-origin postMessage (zero iframe reload).
    if (nativeNavReady) {
      const win = getWindow()
      const targetOrigin = resolveSameOriginTarget()
      if (targetOrigin && typeof win?.postMessage === 'function') {
        clearSpaNavFallback()
        spaNavTargetId = sid
        try {
          win.postMessage({ type: 'yj-studio:navigate', sessionId: sid }, targetOrigin)
          if (spaNavFallbackMs > 0) {
            spaNavFallbackTimer = setTimeout(() => {
              spaNavFallbackTimer = null
              if (destroyed || spaNavTargetId !== sid) return
              const cur = parseOpenCodeSessionId(readIframePathname())
              if (cur === sid) {
                spaNavTargetId = null
                return
              }
              spaNavTargetId = null
              nativeNavReady = false
              assignSessionUrl(sid)
            }, spaNavFallbackMs)
          }
          return true
        } catch {
          clearSpaNavFallback()
        }
      }
    }

    try {
      const doc = getDocument()
      if (doc?.querySelectorAll) {
        const links = doc.querySelectorAll('a[href*="/session/"]')
        for (const link of links) {
          const href = link.getAttribute?.('href') || ''
          rememberRoutePrefix(href)
          if (parseOpenCodeSessionId(href) === sid) {
            link.click?.()
            return true
          }
        }
      }
    } catch {}

    return assignSessionUrl(sid)
  }

  function checkSessionChange() {
    if (destroyed || !frameMounted) return
    injectEmbedChromeStyle(getDocument())
    const pathname = readIframePathname()
    rememberRoutePrefix(pathname)
    if (!knownRoutePrefix) {
      discoverRoutePrefixFromDom()
    }

    const detected = parseOpenCodeSessionId(pathname)
    if (spaNavTargetId) {
      if (detected === spaNavTargetId) {
        clearSpaNavFallback()
      } else {
        return
      }
    }

    if (pendingSessionId) {
      if (detected === pendingSessionId) {
        pendingSessionId = null
      } else if (detected && detected !== currentSessionId) {
        pendingSessionId = null
      } else {
        if (navigateToSession(pendingSessionId)) {
          pendingSessionId = null
        }
        return
      }
    }

    if (detected !== currentSessionId) {
      currentSessionId = detected
      if (!projectPath) {
        projectPath = extractProjectPath(null, sessions, currentSessionId)
      }
      pushToShell()
      notifySessionListeners(currentSessionId)
    } else {
      updateTitleBar()
    }
  }

  function clearSessionRefreshDebounce() {
    if (sessionRefreshDebounceTimer != null) {
      clearTimeout(sessionRefreshDebounceTimer)
      sessionRefreshDebounceTimer = null
    }
  }

  function scheduleSessionRefresh() {
    if (destroyed || sessionRefreshDebounceTimer != null) return
    sessionRefreshDebounceTimer = setTimeout(() => {
      sessionRefreshDebounceTimer = null
      refreshSessions()
    }, SESSION_EVENT_DEBOUNCE_MS)
  }

  async function fetchProjectInfoOnce() {
    if (destroyed || projectFetched || !doFetch) return
    projectFetched = true
    for (const ep of [`${opencodeBase}/api/location`, `${opencodeBase}/api/project`]) {
      try {
        const res = await doFetch(ep, { headers: { Accept: 'application/json' } })
        if (!res.ok) continue
        const data = await res.json()
        const extracted = extractProjectPath(data, sessions, currentSessionId)
        if (extracted) {
          projectPath = extracted
          return
        }
      } catch {
        // optional endpoint; ignore failures
      }
    }
  }

  async function refreshSessions() {
    if (destroyed || !doFetch) {
      return { ok: false, sessions, status: null, error: 'fetch unavailable' }
    }
    try {
      const res = await doFetch(`${opencodeBase}/api/session`, {
        headers: { Accept: 'application/json' },
      })
      if (destroyed) return { ok: false, sessions, status: res.status, error: null }
      lastStatusCode = res.status

      if (!res.ok) {
        online = false
        loading = false
        const fallbackMsg =
          res.status === 503
            ? t('oc.err.unavailable503')
            : t('oc.err.httpError', { status: res.status })
        lastError = await readErrorMessage(res, fallbackMsg)
        setBanner(lastError)
        pushToShell()
        return { ok: false, sessions, status: res.status, error: lastError }
      }

      const payload = await res.json()
      if (destroyed) return { ok: true, sessions, status: res.status, error: null }

      sessions = normalizeSessionList(payload)
      online = true
      loading = false
      lastError = null
      setBanner(null)

      if (!projectFetched) {
        await fetchProjectInfoOnce()
      }
      if (!projectPath) {
        projectPath = extractProjectPath(null, sessions, currentSessionId)
      }

      pushToShell()
      return { ok: true, sessions, status: res.status, error: null }
    } catch {
      if (destroyed) return { ok: false, sessions, status: null, error: null }
      online = false
      loading = false
      lastStatusCode = null
      lastError = t('oc.err.cannotConnect')
      setBanner(lastError)
      pushToShell()
      return { ok: false, sessions, status: null, error: lastError }
    }
  }

  function openSession(id) {
    const sid = String(id ?? '').trim()
    if (!sid || destroyed) return

    const navigated = navigateToSession(sid)
    pendingSessionId = navigated ? null : sid

    if (currentSessionId !== sid) {
      currentSessionId = sid
      pushToShell()
      notifySessionListeners(currentSessionId)
    }
  }

  async function createSession({ title } = {}) {
    if (destroyed || !doFetch) return null
    const body = title ? { title: String(title) } : {}
    try {
      const res = await doFetch(`${opencodeBase}/api/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
      })
      if (destroyed) return null
      lastStatusCode = res.status

      if (!res.ok) {
        online = false
        const fallbackMsg =
          res.status === 503
            ? t('oc.err.createUnavailable503')
            : t('oc.err.createFailed', { status: res.status })
        lastError = await readErrorMessage(res, fallbackMsg)
        setBanner(lastError)
        pushToShell()
        return null
      }

      const created = await res.json()
      if (destroyed) return null
      const createdId = typeof created?.id === 'string' ? created.id.trim() : ''
      await refreshSessions()
      if (createdId) {
        if (!sessions.some((s) => s.id === createdId)) {
          sessions = normalizeSessionList([created, ...sessions])
          pushToShell()
        }
        openSession(createdId)
      }
      return created
    } catch {
      if (destroyed) return null
      online = false
      lastError = t('oc.err.createCannotConnect')
      setBanner(lastError)
      pushToShell()
      return null
    }
  }

  function reload() {
    if (destroyed) return
    projectFetched = false
    clearSpaNavFallback()
    if (frame && (frameMounted || !shell?.isMobileList)) {
      const pathname = frameMounted ? readIframePathname() : ''
      if (pathname) {
        rememberRoutePrefix(pathname)
      }
      if (!knownRoutePrefix && frameMounted) {
        discoverRoutePrefixFromDom()
      }
      let target = appendEmbedParams(rootUrl, currentThemePref)
      if (currentSessionId) {
        const sessionUrl = buildSessionUrl(opencodeBase, currentSessionId, pathname, {
          fallbackPrefix: knownRoutePrefix,
          serverUrl: resolveDefaultServerUrl(opencodeBase, getWindow()),
          embedTheme: currentThemePref,
        })
        if (sessionUrl) {
          target = sessionUrl
          pendingSessionId = null
        } else {
          pendingSessionId = currentSessionId
        }
      } else {
        pendingSessionId = null
      }
      nativeNavReady = false
      frameMounted = true
      frame.src = target
    }
    refreshSessions()
  }

  if (frame) {
    frame.addEventListener('load', () => {
      if (destroyed || !frameMounted) return
      detachIframeListeners()
      syncThemeToIframe()
      const doc = getDocument()
      const nativeEmbed = isNativeEmbedDocument(doc)
      injectEmbedChromeStyle(doc)
      try {
        const win = frame.contentWindow
        const onNav = () => checkSessionChange()
        const onPageHide = () => {
          nativeNavReady = false
        }
        const onKeyDown = (event) => {
          if (isNativeEmbedDocument(getDocument())) return
          if (isBlockedOpenCodeShortcut(event)) {
            event.preventDefault?.()
            event.stopImmediatePropagation?.()
            event.stopPropagation?.()
          }
        }
        const cleanups = []
        if (win?.addEventListener) {
          win.addEventListener('popstate', onNav)
          win.addEventListener('hashchange', onNav)
          win.addEventListener('pagehide', onPageHide)
          if (!nativeEmbed) {
            win.addEventListener('keydown', onKeyDown, true)
          }
          cleanups.push(() => {
            try {
              win.removeEventListener('popstate', onNav)
              win.removeEventListener('hashchange', onNav)
              win.removeEventListener('pagehide', onPageHide)
              if (!nativeEmbed) {
                win.removeEventListener('keydown', onKeyDown, true)
              }
            } catch {}
          })
        }
        if (!nativeEmbed && doc?.addEventListener) {
          doc.addEventListener('keydown', onKeyDown, true)
          cleanups.push(() => {
            try {
              doc.removeEventListener('keydown', onKeyDown, true)
            } catch {}
          })
        }
        detachIframeListeners = () => {
          for (const fn of cleanups) fn()
        }
      } catch {
        detachIframeListeners = () => {}
      }
      checkSessionChange()
      updateTitleBar()
    })
  }

  const onHostMessage = (event) => {
    if (destroyed) return
    const expectedOrigin = resolveSameOriginTarget()
    if (expectedOrigin && event?.origin !== expectedOrigin) return
    const iframeWin = getWindow()
    if (!iframeWin || event?.source !== iframeWin) return
    const data = event?.data
    if (!data || typeof data !== 'object') return

    if (data.type === 'yj-studio:session-event') {
      scheduleSessionRefresh()
      return
    }

    if (data.type === 'yj-studio:ready') {
      nativeNavReady = true
      frameMounted = true
      if (typeof data.routePrefix === 'string' && data.routePrefix.trim()) {
        const extracted = rememberRoutePrefix(data.routePrefix)
        if (!extracted) {
          const clean = data.routePrefix.trim().replace(/^\/+|\/+$/g, '')
          if (clean) knownRoutePrefix = clean
        }
      }
      syncThemeToIframe()
      if (pendingSessionId) {
        const targetSid = pendingSessionId
        if (navigateToSession(targetSid)) {
          pendingSessionId = null
        }
      }
      return
    }

    if (data.type === 'yj-studio:navigated') {
      nativeNavReady = true
      frameMounted = true
      clearSpaNavFallback()
      if (typeof data.pathname === 'string' && data.pathname.trim()) {
        rememberRoutePrefix(data.pathname)
      }
      let navSessionId = null
      if (typeof data.sessionId === 'string' && data.sessionId.trim()) {
        navSessionId = data.sessionId.trim()
      } else if (data.sessionId === null) {
        navSessionId = null
      } else if (typeof data.pathname === 'string') {
        navSessionId = parseOpenCodeSessionId(data.pathname)
      }

      if (pendingSessionId) {
        if (navSessionId === pendingSessionId || (navSessionId && navSessionId !== currentSessionId)) {
          pendingSessionId = null
        }
      }

      if (navSessionId !== currentSessionId) {
        currentSessionId = navSessionId
        if (!projectPath) {
          projectPath = extractProjectPath(null, sessions, currentSessionId)
        }
        pushToShell()
        notifySessionListeners(currentSessionId)
      } else {
        updateTitleBar()
      }
    }
  }
  if (typeof globalThis.window?.addEventListener === 'function') {
    globalThis.window.addEventListener('message', onHostMessage)
  }

  const onVisibilityChange = () => {
    if (destroyed) return
    if (globalThis.document?.visibilityState !== 'hidden') {
      refreshSessions()
      checkSessionChange()
    }
  }
  if (typeof globalThis.document?.addEventListener === 'function') {
    globalThis.document.addEventListener('visibilitychange', onVisibilityChange)
  }

  if (pollIntervalMs > 0) {
    pollTimer = setInterval(() => {
      if (destroyed) return
      if (globalThis.document?.visibilityState === 'hidden') return
      refreshSessions()
    }, pollIntervalMs)
  }

  if (frame && sessionCheckIntervalMs > 0) {
    sessionCheckTimer = setInterval(() => {
      if (destroyed) return
      if (globalThis.document?.visibilityState === 'hidden') return
      checkSessionChange()
    }, sessionCheckIntervalMs)
  }

  shell?.setOpenCodeHandlers?.({
    onSelectSession: openSession,
    onNewSession: () => createSession(),
    onReload: reload,
    onEnsureMounted: ensureMounted,
  })

  // Initial sync
  pushToShell()
  const ready = refreshSessions()

  return {
    ready,
    refreshSessions,
    createSession,
    openSession,
    ensureMounted,
    syncTheme,
    getFrame,
    getDocument,
    getWindow,
    isMounted: () => frameMounted,
    getSessionId: () => currentSessionId,
    getSessionTitle: (id) => {
      const target = id || currentSessionId
      if (target) {
        const found = sessions.find((s) => s.id === target)
        if (found?.title) return found.title
      }
      if (!id || id === currentSessionId) {
        try {
          const el = getDocument()?.querySelector?.('[data-session-title]')
          const text = el?.textContent?.trim()
          if (text) return text
        } catch {}
      }
      return null
    },
    getProjectPath: () => projectPath || extractProjectPath(null, sessions, currentSessionId),
    getSessions: () => sessions.slice(),
    getStatus: () => ({ online, loading, error: lastError, statusCode: lastStatusCode }),
    onSessionChange(fn) {
      sessionListeners.add(fn)
      return () => sessionListeners.delete(fn)
    },
    reload,
    destroy() {
      if (destroyed) return
      destroyed = true
      clearSpaNavFallback()
      clearSessionRefreshDebounce()
      detachIframeListeners()
      if (pollTimer != null) {
        clearInterval(pollTimer)
        pollTimer = null
      }
      if (sessionCheckTimer != null) {
        clearInterval(sessionCheckTimer)
        sessionCheckTimer = null
      }
      if (typeof globalThis.window?.removeEventListener === 'function') {
        globalThis.window.removeEventListener('message', onHostMessage)
      }
      if (typeof globalThis.document?.removeEventListener === 'function') {
        globalThis.document.removeEventListener('visibilitychange', onVisibilityChange)
      }
      sessionListeners.clear()
    },
  }
}
