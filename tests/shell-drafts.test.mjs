import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_DRAFTS,
  isSeedDraftId,
  createInitialDraftsState,
  buildPromptCutProjectsUrl,
  normalizeDraftEntry,
  normalizeProjectsPayload,
  fetchPromptCutDrafts,
  applyDraftsSnapshot,
  planOpenDraft,
} from '../src/shell/drafts.js'

test('Live vs Mock initial drafts state', () => {
  const live = createInitialDraftsState(true)
  assert.deepEqual(live, {
    drafts: [],
    activeDraftId: null,
    projectName: '',
    draftsLoading: true,
    draftsError: null,
  })
  assert.equal(
    live.drafts.some((d) => isSeedDraftId(d.id)),
    false,
  )

  const mock = createInitialDraftsState(false)
  assert.equal(mock.drafts.length, DEFAULT_DRAFTS.length)
  assert.deepEqual(
    mock.drafts.map((d) => d.id),
    ['seed-product', 'seed-team', 'seed-final'],
  )
  assert.equal(mock.activeDraftId, 'seed-product')
  assert.equal(mock.projectName, 'Product Intro')
  assert.equal(mock.draftsLoading, false)
  assert.equal(mock.draftsError, null)
  // Mutating mock state must not mutate DEFAULT_DRAFTS
  mock.drafts[0].name = 'changed'
  assert.equal(DEFAULT_DRAFTS[0].name, 'Product Intro')
})

test('buildPromptCutProjectsUrl normalizes trailing slash', () => {
  assert.equal(buildPromptCutProjectsUrl('/promptcut/'), '/promptcut/api/projects')
  assert.equal(buildPromptCutProjectsUrl('/yj-studio/promptcut/'), '/yj-studio/promptcut/api/projects')
  assert.equal(buildPromptCutProjectsUrl('/yj-studio/promptcut'), '/yj-studio/promptcut/api/projects')
  assert.equal(buildPromptCutProjectsUrl(''), '/promptcut/api/projects')
})

test('normalizeDraftEntry filters broken items and maps clips -> clipCount', () => {
  assert.equal(normalizeDraftEntry({ id: 'p1', name: 'Bad', broken: true, clips: 5 }), null)
  assert.equal(normalizeDraftEntry({ id: '  ', name: 'No ID', clips: 1 }), null)
  assert.equal(normalizeDraftEntry({ id: 'seed-product', name: '产品介绍', clips: 2 }, { rejectSeed: true }), null)

  assert.deepEqual(
    normalizeDraftEntry({ id: '20261210-abc', name: ' 宣传片 ', updatedAt: '2026-12-10T01:00:00Z', clips: 4, broken: false }),
    {
      id: '20261210-abc',
      name: '宣传片',
      updatedAt: '2026-12-10T01:00:00Z',
      clipCount: 4,
    },
  )

  assert.deepEqual(normalizeDraftEntry({ id: 'p2', name: '', clipCount: 7 }), {
    id: 'p2',
    name: 'Untitled',
    updatedAt: null,
    clipCount: 7,
  })
})

test('fetchPromptCutDrafts normalizes real projects, filters broken & seed-* in Live mode', async () => {
  const seenUrls = []
  const fakeFetch = async (url) => {
    seenUrls.push(url)
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          ok: true,
          projects: [
            { id: '20261210-a1', name: '开场剪辑', updatedAt: '2026-12-10T01:00:00Z', clips: 3, broken: false },
            { id: '20261210-bad', name: '损坏项目', updatedAt: '2026-12-10T01:01:00Z', clips: 1, broken: true },
            { id: 'seed-team', name: '团队介绍', updatedAt: '2026-12-10T01:02:00Z', clips: 2, broken: false },
            { id: '20261210-b2', name: '终版', updatedAt: '2026-12-10T01:03:00Z', clips: 0, broken: false },
          ],
        }
      },
    }
  }

  const list = await fetchPromptCutDrafts('/yj-studio/promptcut/', { fetchImpl: fakeFetch, isLiveMode: true })
  assert.deepEqual(seenUrls, ['/yj-studio/promptcut/api/projects'])
  assert.deepEqual(list, [
    { id: '20261210-a1', name: '开场剪辑', updatedAt: '2026-12-10T01:00:00Z', clipCount: 3 },
    { id: '20261210-b2', name: '终版', updatedAt: '2026-12-10T01:03:00Z', clipCount: 0 },
  ])
})

test('fetchPromptCutDrafts handles empty projects list and offline/error responses', async () => {
  const emptyList = await fetchPromptCutDrafts('/promptcut/', {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { ok: true, projects: [] }
      },
    }),
    isLiveMode: true,
  })
  assert.deepEqual(emptyList, [])

  await assert.rejects(
    () =>
      fetchPromptCutDrafts('/promptcut/', {
        fetchImpl: async () => ({
          ok: false,
          status: 502,
          async json() {
            return { ok: false, error: 'Bad Gateway' }
          },
        }),
      }),
    /Bad Gateway/,
  )

  await assert.rejects(
    () =>
      fetchPromptCutDrafts('/promptcut/', {
        fetchImpl: async () => {
          throw new TypeError('Failed to fetch')
        },
      }),
    /Failed to fetch/,
  )

  assert.throws(() => normalizeProjectsPayload({ ok: false, error: 'PromptCut offline' }), /PromptCut offline/)
})

test('applyDraftsSnapshot in Live mode accepts empty drafts array and clears stale activeDraftId', () => {
  const prev = {
    drafts: [{ id: '20261210-old', name: '旧剪辑', updatedAt: null, clipCount: 2 }],
    activeDraftId: '20261210-old',
    projectName: '旧剪辑',
    draftsLoading: true,
    draftsError: 'old error',
  }

  const { nextState, openDraftId, nextPendingDraftName } = applyDraftsSnapshot(prev, {
    drafts: [],
    activeDraftId: null,
    isLiveMode: true,
  })

  assert.deepEqual(nextState, {
    drafts: [],
    activeDraftId: null,
    projectName: '',
    draftsLoading: false,
    draftsError: null,
  })
  assert.equal(openDraftId, null)
  assert.equal(nextPendingDraftName, null)
})

test('applyDraftsSnapshot in Live mode rejects seed-* drafts and stale activeDraftId', () => {
  const prev = createInitialDraftsState(true)
  const { nextState, openDraftId } = applyDraftsSnapshot(prev, {
    drafts: [
      { id: 'seed-product', name: '产品介绍', clipCount: 0 },
      { id: '20261210-real', name: '真实剪辑', clipCount: 5 },
    ],
    activeDraftId: '20261210-missing',
    isLiveMode: true,
    pendingDraftName: '产品介绍',
  })

  assert.deepEqual(nextState.drafts, [{ id: '20261210-real', name: '真实剪辑', updatedAt: null, clipCount: 5 }])
  assert.equal(nextState.activeDraftId, null)
  assert.equal(openDraftId, null)
})

test('applyDraftsSnapshot in Mock mode preserves DEFAULT_DRAFTS on empty array and never posts seed-* via pendingDraftName', () => {
  const prev = createInitialDraftsState(false)

  // Empty promptcut:drafts in mock mode keeps DEFAULT_DRAFTS
  const res1 = applyDraftsSnapshot(prev, {
    drafts: [],
    activeDraftId: null,
    isLiveMode: false,
    pendingDraftName: '团队介绍',
  })
  assert.equal(res1.nextState.drafts.length, 3)
  assert.equal(res1.openDraftId, null)
  assert.equal(res1.nextPendingDraftName, null)

  // Real draft matching pendingDraftName in mock mode opens the real ID
  const res2 = applyDraftsSnapshot(prev, {
    drafts: [{ id: 'real-team-1', name: '团队介绍', clipCount: 2 }],
    activeDraftId: 'real-other',
    isLiveMode: false,
    pendingDraftName: '团队介绍',
  })
  assert.equal(res2.openDraftId, 'real-team-1')
  assert.equal(res2.nextState.activeDraftId, 'real-team-1')
  assert.equal(res2.nextState.projectName, '团队介绍')
})

test('planOpenDraft blocks seed-* IDs in Live mode and posts real IDs', () => {
  assert.deepEqual(planOpenDraft('seed-product', '产品介绍', { isLiveMode: true }), { action: 'ignore' })
  assert.deepEqual(planOpenDraft('  ', '空白', { isLiveMode: true }), { action: 'ignore' })

  assert.deepEqual(planOpenDraft('20261210-xyz', '真实项目', { isLiveMode: true }), {
    action: 'open',
    activeDraftId: '20261210-xyz',
    projectName: '真实项目',
    pendingDraftName: null,
    message: { type: 'promptcut:openDraft', id: '20261210-xyz' },
  })

  // Mock mode still allows seed-* placeholder selection without posting promptcut:openDraft
  assert.deepEqual(planOpenDraft('seed-team', '团队介绍', { isLiveMode: false }), {
    action: 'mock-seed',
    activeDraftId: 'seed-team',
    projectName: '团队介绍',
    pendingDraftName: '团队介绍',
    message: null,
  })
})
