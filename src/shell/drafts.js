import { t } from '../i18n/index.js'

export const DEFAULT_DRAFTS = [
  { id: 'seed-product', name: t('pc.seed.product'), clipCount: 0, placeholder: true },
  { id: 'seed-team', name: t('pc.seed.team'), clipCount: 0, placeholder: true },
  { id: 'seed-final', name: t('pc.seed.final'), clipCount: 0, placeholder: true },
]

export function isSeedDraftId(id) {
  return typeof id === 'string' && id.startsWith('seed-')
}

export function createInitialDraftsState(isLiveMode) {
  if (isLiveMode) {
    return {
      drafts: [],
      activeDraftId: null,
      projectName: '',
      draftsLoading: true,
      draftsError: null,
    }
  }
  return {
    drafts: DEFAULT_DRAFTS.map((d) => ({ ...d })),
    activeDraftId: DEFAULT_DRAFTS[0].id,
    projectName: DEFAULT_DRAFTS[0].name,
    draftsLoading: false,
    draftsError: null,
  }
}

export function buildPromptCutProjectsUrl(promptcutBase) {
  const base = typeof promptcutBase === 'string' && promptcutBase ? promptcutBase : '/promptcut/'
  return `${base.endsWith('/') ? base : `${base}/`}api/projects`
}

export function buildPromptCutUrl(
  promptcutBase,
  {
    baseHref = 'http://localhost/',
    search = '',
    mobile = false,
    leftInset = 0,
    rightInset = 0,
    theme = null,
    locale = 'en',
  } = {},
) {
  const base = typeof promptcutBase === 'string' && promptcutBase ? promptcutBase : '/promptcut/'
  const pageParams = new URLSearchParams(search)
  const url = new URL(base, baseHref)
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  const params = new URLSearchParams()
  params.set('editor', '')
  if (mobile) params.set('layout', 'mobile')
  params.set('embed', 'yj-studio')
  if (!mobile) params.set('rail', 'right')
  params.set('chrome', 'host')
  params.set('skin', 'studio')
  params.set('leftInset', String(leftInset))
  params.set('rightInset', String(rightInset))
  if (theme) params.set('theme', theme)
  if (locale) params.set('lang', locale)
  for (const key of ['draft', 'join']) {
    const val = pageParams.get(key)
    if (val) params.set(key, val)
  }
  const qs = params.toString().replace(/(^|&)editor=(&|$)/, '$1editor$2')
  return `${url.origin}${url.pathname}?${qs}`
}

export function normalizeDraftEntry(item, { rejectSeed = false } = {}) {
  if (!item || typeof item !== 'object') return null
  if (item.broken) return null
  const id = typeof item.id === 'string' ? item.id.trim() : ''
  if (!id) return null
  if (rejectSeed && isSeedDraftId(id)) return null
  const rawCount =
    typeof item.clipCount === 'number'
      ? item.clipCount
      : typeof item.clips === 'number'
        ? item.clips
        : 0
  const clipCount = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0
  const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Untitled'
  return {
    id,
    name,
    updatedAt: item.updatedAt ?? null,
    clipCount,
  }
}

export function normalizeProjectsPayload(payload, { isLiveMode = true } = {}) {
  if (!payload || typeof payload !== 'object' || payload.ok === false) {
    const msg = typeof payload?.error === 'string' && payload.error.trim() ? payload.error.trim() : t('pc.notConnected')
    throw new Error(msg)
  }
  if (!Array.isArray(payload.projects)) {
    throw new Error(t('pc.err.invalidProjects'))
  }
  return payload.projects.map((item) => normalizeDraftEntry(item, { rejectSeed: isLiveMode })).filter(Boolean)
}

export async function fetchPromptCutDrafts(promptcutBase, { fetchImpl = globalThis.fetch, isLiveMode = true, signal } = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error(t('pc.err.fetchUnavailable'))
  }
  const url = buildPromptCutProjectsUrl(promptcutBase)
  const res = await fetchImpl(url, {
    cache: 'no-store',
    credentials: 'same-origin',
    ...(signal ? { signal } : {}),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const msg = typeof data?.error === 'string' && data.error.trim() ? data.error.trim() : `HTTP ${res.status}`
    throw new Error(msg)
  }
  return normalizeProjectsPayload(data, { isLiveMode })
}

export function applyDraftsSnapshot(
  state,
  { drafts, activeDraftId, isLiveMode = false, pendingDraftName = null } = {},
) {
  let nextDrafts = Array.isArray(state?.drafts) ? state.drafts.slice() : []
  let nextActiveDraftId = state?.activeDraftId ?? null
  let nextProjectName = typeof state?.projectName === 'string' ? state.projectName : ''
  let nextPendingDraftName = pendingDraftName || null
  let openDraftId = null

  if (Array.isArray(drafts)) {
    const normalized = drafts.map((item) => normalizeDraftEntry(item, { rejectSeed: isLiveMode })).filter(Boolean)
    if (isLiveMode || normalized.length > 0) {
      nextDrafts = normalized
    }
  }

  if (isLiveMode && isSeedDraftId(nextActiveDraftId)) {
    nextActiveDraftId = null
  }

  if (nextPendingDraftName) {
    const match = nextDrafts.find((x) => x.name === nextPendingDraftName && !isSeedDraftId(x.id))
    nextPendingDraftName = null
    if (match) {
      nextActiveDraftId = match.id
      nextProjectName = match.name
      if (match.id !== activeDraftId) {
        openDraftId = match.id
      }
    }
  }

  if (!openDraftId) {
    if (activeDraftId !== undefined) {
      const candidate = typeof activeDraftId === 'string' && activeDraftId.trim() ? activeDraftId.trim() : null
      const allowedCandidate = candidate && (!isLiveMode || !isSeedDraftId(candidate)) ? candidate : null
      if (allowedCandidate) {
        const cur = nextDrafts.find((x) => x.id === allowedCandidate)
        if (cur) {
          nextActiveDraftId = cur.id
          nextProjectName = cur.name
        } else if (isLiveMode) {
          nextActiveDraftId = null
          if (!nextDrafts.length) nextProjectName = ''
        } else {
          nextActiveDraftId = allowedCandidate
        }
      } else if (isLiveMode) {
        const stillExists = nextActiveDraftId ? nextDrafts.find((x) => x.id === nextActiveDraftId) : null
        if (!stillExists) {
          nextActiveDraftId = null
          if (!nextDrafts.length) nextProjectName = ''
        }
      }
    } else if (isLiveMode) {
      const stillExists = nextActiveDraftId ? nextDrafts.find((x) => x.id === nextActiveDraftId) : null
      if (stillExists) {
        nextProjectName = stillExists.name
      } else {
        nextActiveDraftId = null
        if (!nextDrafts.length) nextProjectName = ''
      }
    }
  }

  return {
    nextState: {
      drafts: nextDrafts,
      activeDraftId: nextActiveDraftId,
      projectName: nextProjectName,
      draftsLoading: false,
      draftsError: null,
    },
    openDraftId,
    nextPendingDraftName,
  }
}

export function planOpenDraft(id, name, { isLiveMode = false } = {}) {
  const cleanId = typeof id === 'string' ? id.trim() : ''
  if (!cleanId) return { action: 'ignore' }
  const isSeed = isSeedDraftId(cleanId)
  if (isLiveMode && isSeed) {
    return { action: 'ignore' }
  }
  const cleanName = typeof name === 'string' && name.trim() ? name.trim() : null
  if (isSeed) {
    return {
      action: 'mock-seed',
      activeDraftId: cleanId,
      projectName: cleanName,
      pendingDraftName: cleanName,
      message: null,
    }
  }
  return {
    action: 'open',
    activeDraftId: cleanId,
    projectName: cleanName,
    pendingDraftName: null,
    message: { type: 'promptcut:openDraft', id: cleanId },
  }
}
