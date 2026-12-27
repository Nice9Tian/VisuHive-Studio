import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_LOCALE,
  DICTS,
  LOCALES,
  LOCALE_STORAGE_KEY,
  OPENCODE_LOCALE_KEY,
  PROMPTCUT_LOCALE_KEY,
  detectLocale,
  formatOpenCodeLocaleValue,
  matchLocale,
  normalizeLocale,
  setActiveLocale,
  switchLocale,
  syncOpenCodeLocale,
  syncPromptCutLocale,
  syncSubmoduleLocales,
  t,
  toOpenCodeLocale,
} from '../src/i18n/index.js'
import { buildPromptCutUrl } from '../src/shell/drafts.js'

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map.entries()),
  }
}

test('matchLocale normalizes BCP 47 tags and skips unsupported languages', () => {
  assert.equal(matchLocale('zh'), 'zh-CN')
  assert.equal(matchLocale('zh-CN'), 'zh-CN')
  assert.equal(matchLocale('zh-Hans'), 'zh-CN')
  assert.equal(matchLocale('zh-TW'), 'zh-CN')
  assert.equal(matchLocale('zh-HK'), 'zh-CN')
  assert.equal(matchLocale('ja'), 'ja')
  assert.equal(matchLocale('ja-JP'), 'ja')
  assert.equal(matchLocale('en'), 'en')
  assert.equal(matchLocale('en-US'), 'en')
  assert.equal(matchLocale('en-GB'), 'en')
  assert.equal(matchLocale('fr-FR'), null)
  assert.equal(matchLocale('de'), null)
  assert.equal(matchLocale(''), null)
  assert.equal(matchLocale(null), null)
  assert.equal(normalizeLocale('fr-FR'), DEFAULT_LOCALE)
  assert.equal(DEFAULT_LOCALE, 'en')
})

test('detectLocale enforces priority: ?lang= > localStorage > navigator.languages > en', () => {
  const storageZh = createMemoryStorage({ [LOCALE_STORAGE_KEY]: 'zh-CN' })

  // 1. URL ?lang= overrides localStorage and navigator
  assert.equal(
    detectLocale({ search: '?lang=ja', storage: storageZh, languages: ['en-US'] }),
    'ja',
  )
  // Traditional Chinese query param normalizes to zh-CN
  assert.equal(
    detectLocale({ search: '?lang=zh-TW', storage: createMemoryStorage(), languages: ['en'] }),
    'zh-CN',
  )
  // Unsupported ?lang= falls through to localStorage
  assert.equal(
    detectLocale({ search: '?lang=fr', storage: storageZh, languages: ['ja-JP'] }),
    'zh-CN',
  )

  // 2. localStorage overrides navigator
  assert.equal(
    detectLocale({ search: '', storage: storageZh, languages: ['ja-JP'] }),
    'zh-CN',
  )

  // 3. navigator.languages skips unsupported entries and takes first match
  assert.equal(
    detectLocale({ search: '', storage: createMemoryStorage(), languages: ['fr-FR', 'de-DE', 'ja-JP', 'zh-CN'] }),
    'ja',
  )
  assert.equal(
    detectLocale({ search: '', storage: createMemoryStorage(), language: 'zh-Hans-CN' }),
    'zh-CN',
  )

  // 4. Default fallback is always English
  assert.equal(
    detectLocale({ search: '', storage: createMemoryStorage(), languages: ['fr-FR', 'ko-KR'] }),
    'en',
  )
  assert.equal(detectLocale({ search: '', storage: createMemoryStorage(), languages: [] }), 'en')
  assert.equal(detectLocale(), 'en')
})

test('en, zh-CN, and ja dictionaries have identical keys and non-empty values', () => {
  assert.deepEqual(
    LOCALES.map((l) => l.id),
    ['en', 'zh-CN', 'ja'],
  )
  const enKeys = Object.keys(DICTS.en).sort()
  const zhKeys = Object.keys(DICTS['zh-CN']).sort()
  const jaKeys = Object.keys(DICTS.ja).sort()

  assert.deepEqual(zhKeys, enKeys, 'zh-CN dictionary keys must match en keys exactly')
  assert.deepEqual(jaKeys, enKeys, 'ja dictionary keys must match en keys exactly')

  for (const locale of ['en', 'zh-CN', 'ja']) {
    for (const key of enKeys) {
      const val = DICTS[locale][key]
      assert.equal(typeof val, 'string', `${locale}.${key} must be a string`)
      assert.ok(val.trim().length > 0, `${locale}.${key} must not be empty`)
    }
  }

  // Interpolation check
  assert.equal(t('shell.onlineCount', { n: 3 }, 'en'), '3 online')
  assert.equal(t('shell.onlineCount', { n: 3 }, 'zh-CN'), '3人在线')
  assert.equal(t('shell.onlineCount', { n: 3 }, 'ja'), '3人オンライン')
})

test('PromptCut iframe URL always carries matching lang parameter', () => {
  for (const locale of ['en', 'zh-CN', 'ja']) {
    const raw = buildPromptCutUrl('/promptcut/', {
      baseHref: 'https://studio.example.com/',
      theme: 'dark',
      locale,
    })
    const url = new URL(raw)
    assert.equal(url.searchParams.get('lang'), locale)
    assert.equal(url.searchParams.get('embed'), 'yj-studio')
    assert.equal(url.searchParams.get('theme'), 'dark')
    assert.ok(url.search.includes('?editor&') || url.search.startsWith('?editor'))
  }
})

test('OpenCode locale mapping and localStorage synchronization match OpenCode v2.4.4 schema', () => {
  assert.equal(toOpenCodeLocale('en'), 'en')
  assert.equal(toOpenCodeLocale('zh-CN'), 'zh')
  assert.equal(toOpenCodeLocale('ja'), 'ja')
  assert.equal(toOpenCodeLocale('zh-TW'), 'zh')
  assert.equal(toOpenCodeLocale('fr'), 'en')

  assert.deepEqual(JSON.parse(formatOpenCodeLocaleValue('en')), { locale: 'en' })
  assert.deepEqual(JSON.parse(formatOpenCodeLocaleValue('zh-CN')), { locale: 'zh' })
  assert.deepEqual(JSON.parse(formatOpenCodeLocaleValue('ja')), { locale: 'ja' })

  const storage = createMemoryStorage()
  syncOpenCodeLocale('zh-CN', storage)
  assert.equal(storage.getItem(OPENCODE_LOCALE_KEY), '{"locale":"zh"}')

  syncPromptCutLocale('ja', storage)
  assert.equal(storage.getItem(PROMPTCUT_LOCALE_KEY), 'ja')

  syncSubmoduleLocales('en', storage)
  assert.equal(storage.getItem(PROMPTCUT_LOCALE_KEY), 'en')
  assert.equal(storage.getItem(OPENCODE_LOCALE_KEY), '{"locale":"en"}')
})

test('switchLocale persists all keys, removes stale ?lang=, and reloads target URL', () => {
  const storage = createMemoryStorage()
  let replaced = null
  const url = new URL('https://studio.example.com/?tool=promptcut&lang=en#top')
  const prev = 'en'
  try {
    setActiveLocale('en')
    const next = switchLocale('ja', {
      url,
      storage,
      replace: (u) => {
        replaced = u
      },
    })
    assert.equal(next, 'ja')
    assert.equal(storage.getItem(LOCALE_STORAGE_KEY), 'ja')
    assert.equal(storage.getItem(PROMPTCUT_LOCALE_KEY), 'ja')
    assert.equal(storage.getItem(OPENCODE_LOCALE_KEY), '{"locale":"ja"}')
    assert.equal(replaced, 'https://studio.example.com/?tool=promptcut#top')
  } finally {
    setActiveLocale(prev)
  }
})
