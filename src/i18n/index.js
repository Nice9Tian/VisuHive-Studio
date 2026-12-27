// Zero-dependency i18n module for VisuHive-Studio.
// Node-safe: works without DOM globals (`document`, `location`, `navigator`, `localStorage`).
// Default language is English (`en`). Changing the language saves to localStorage,
// aligns PromptCut (`pc.locale`) and OpenCode (`opencode.global.dat:language`), and reloads.
import en from './en.js'
import zhCN from './zh-CN.js'
import ja from './ja.js'

export const DEFAULT_LOCALE = 'en'
export const LOCALE_STORAGE_KEY = 'yj-studio.locale'
export const PROMPTCUT_LOCALE_KEY = 'pc.locale'
export const OPENCODE_LOCALE_KEY = 'opencode.global.dat:language'

export const LOCALES = [
  { id: 'en', label: 'English' },
  { id: 'zh-CN', label: '简体中文' },
  { id: 'ja', label: '日本語' },
]

export const DICTS = {
  en,
  'zh-CN': zhCN,
  ja,
}

const SUPPORTED_IDS = new Set(LOCALES.map((l) => l.id))

/**
 * Normalize a BCP 47 language tag to a supported locale ID, or null if unsupported.
 * - zh* (zh, zh-CN, zh-Hans, zh-TW, zh-HK, ...) -> 'zh-CN'
 * - ja* (ja, ja-JP, ...) -> 'ja'
 * - en* (en, en-US, en-GB, ...) -> 'en'
 */
export function matchLocale(tag) {
  if (typeof tag !== 'string') return null
  const lower = tag.trim().toLowerCase()
  if (!lower) return null
  if (lower === 'zh' || lower.startsWith('zh-') || lower.startsWith('zh_')) return 'zh-CN'
  if (lower === 'ja' || lower.startsWith('ja-') || lower.startsWith('ja_')) return 'ja'
  if (lower === 'en' || lower.startsWith('en-') || lower.startsWith('en_')) return 'en'
  return null
}

/**
 * Normalize any value to a supported locale ID, falling back to DEFAULT_LOCALE ('en').
 */
export function normalizeLocale(value) {
  if (typeof value === 'string' && SUPPORTED_IDS.has(value)) return value
  return matchLocale(value) || DEFAULT_LOCALE
}

/**
 * Resolve active locale using priority:
 *   1. URL query param `?lang=`
 *   2. localStorage `yj-studio.locale`
 *   3. navigator.languages (or [navigator.language])
 *   4. DEFAULT_LOCALE ('en')
 *
 * Accepts injectable options for deterministic unit testing in Node.
 */
export function detectLocale(options) {
  const hasExplicit = options && typeof options === 'object'

  if (!hasExplicit) {
    if (
      typeof document === 'undefined' ||
      typeof location === 'undefined' ||
      typeof navigator === 'undefined'
    ) {
      return DEFAULT_LOCALE
    }
  }

  const search = hasExplicit
    ? (options.search ?? '')
    : typeof location !== 'undefined'
      ? location.search
      : ''

  if (search) {
    try {
      const fromUrl = new URLSearchParams(search).get('lang')
      if (fromUrl) {
        const hit = matchLocale(fromUrl)
        if (hit) return hit
      }
    } catch {
      // ignore malformed query string
    }
  }

  const storage = hasExplicit
    ? options.storage
    : typeof localStorage !== 'undefined'
      ? localStorage
      : null

  if (storage && typeof storage.getItem === 'function') {
    try {
      const saved = storage.getItem(LOCALE_STORAGE_KEY)
      if (saved) {
        const hit = SUPPORTED_IDS.has(saved) ? saved : matchLocale(saved)
        if (hit) return hit
      }
    } catch {
      // ignore storage errors
    }
  }

  let candidates = []
  if (hasExplicit) {
    if (Array.isArray(options.languages) && options.languages.length > 0) {
      candidates = options.languages
    } else if (options.language) {
      candidates = [options.language]
    }
  } else if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
      candidates = navigator.languages
    } else if (navigator.language) {
      candidates = [navigator.language]
    }
  }

  for (const tag of candidates) {
    const hit = matchLocale(tag)
    if (hit) return hit
  }

  return DEFAULT_LOCALE
}

/**
 * Map a VisuHive-Studio locale to OpenCode v2.4.4's internal locale code.
 *   'en'    -> 'en'
 *   'zh-CN' -> 'zh'
 *   'ja'    -> 'ja'
 */
export function toOpenCodeLocale(locale) {
  const norm = normalizeLocale(locale)
  if (norm === 'zh-CN') return 'zh'
  if (norm === 'ja') return 'ja'
  return 'en'
}

/**
 * Serialize OpenCode's `opencode.global.dat:language` localStorage value.
 * Verified against OpenCode v2.4.4 `packages/app/src/runtime/i18n/language.tsx`
 * (`StoredLocaleSchema = Schema.Struct({ locale: Schema.String.pipe(...) })`).
 */
export function formatOpenCodeLocaleValue(locale) {
  return JSON.stringify({ locale: toOpenCodeLocale(locale) })
}

/**
 * Persist OpenCode language preference in same-origin localStorage.
 */
export function syncOpenCodeLocale(locale = currentLocale, storage = globalThis.localStorage) {
  const value = formatOpenCodeLocaleValue(locale)
  if (!storage || typeof storage.setItem !== 'function') return value
  try {
    storage.setItem(OPENCODE_LOCALE_KEY, value)
  } catch {
    // ignore storage quota / privacy mode errors
  }
  return value
}

/**
 * Persist PromptCut language preference in same-origin localStorage.
 */
export function syncPromptCutLocale(locale = currentLocale, storage = globalThis.localStorage) {
  const value = normalizeLocale(locale)
  if (!storage || typeof storage.setItem !== 'function') return value
  try {
    storage.setItem(PROMPTCUT_LOCALE_KEY, value)
  } catch {
    // ignore storage quota / privacy mode errors
  }
  return value
}

/**
 * Synchronize both PromptCut and OpenCode language preferences in localStorage.
 */
export function syncSubmoduleLocales(locale = currentLocale, storage = globalThis.localStorage) {
  return {
    promptcut: syncPromptCutLocale(locale, storage),
    opencode: syncOpenCodeLocale(locale, storage),
  }
}

let currentLocale = detectLocale()

if (typeof document !== 'undefined' && document.documentElement) {
  document.documentElement.lang = currentLocale
}

/**
 * Return the active locale for this page lifetime.
 */
export function getLocale() {
  return currentLocale
}

/**
 * BCP 47 tag suitable for Intl / Date.toLocaleTimeString / String.localeCompare.
 */
export function getIntlLocale(locale = currentLocale) {
  return normalizeLocale(locale)
}

/**
 * Join localized list items using locale-appropriate separator.
 */
export function joinList(items, locale = currentLocale) {
  const arr = Array.isArray(items) ? items.filter(Boolean) : []
  const norm = normalizeLocale(locale)
  return arr.join(norm === 'en' ? ', ' : '、')
}

/**
 * Translate a dictionary key with optional `{name}` placeholder interpolation.
 */
export function t(key, vars, locale = currentLocale) {
  const dict = DICTS[locale] || DICTS[DEFAULT_LOCALE]
  const raw =
    dict && Object.prototype.hasOwnProperty.call(dict, key)
      ? dict[key]
      : Object.prototype.hasOwnProperty.call(DICTS[DEFAULT_LOCALE], key)
        ? DICTS[DEFAULT_LOCALE][key]
        : key
  if (!vars || typeof vars !== 'object') return raw
  return String(raw).replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  )
}

/**
 * Save the user's locale choice, align PromptCut & OpenCode localStorage keys,
 * remove stale `?lang=` from the address bar, and reload the page so all DOM,
 * overlays, and iframes switch consistently.
 */
export function switchLocale(
  next,
  {
    url = typeof location !== 'undefined' ? new URL(location.href) : null,
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    replace = typeof location !== 'undefined' && typeof location.replace === 'function'
      ? (u) => location.replace(u)
      : null,
    force = false,
  } = {},
) {
  const target = normalizeLocale(next)
  const hadLangParam = Boolean(url?.searchParams?.has('lang'))
  if (target === currentLocale && !hadLangParam && !force) return target

  currentLocale = target
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = target
  }
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(LOCALE_STORAGE_KEY, target)
    } catch {
      // ignore storage errors
    }
  }
  syncSubmoduleLocales(target, storage)

  if (url) {
    url.searchParams.delete('lang')
    if (replace) replace(url.toString())
  }
  return target
}

/**
 * Override the in-memory active locale (for tests or controlled embedding).
 */
export function setActiveLocale(next) {
  const target = normalizeLocale(next)
  currentLocale = target
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = target
  }
  return target
}
