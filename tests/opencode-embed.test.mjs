import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const repoRoot = resolve(import.meta.dirname, '..')
const buildScriptPath = resolve(repoRoot, 'opencode-embed/build.sh')
const patchPath = resolve(repoRoot, 'opencode-embed/patches/0001-embed-yj-studio-skin.patch')

function extractFileDiff(patchText, relPath) {
  const marker = `diff --git a/${relPath} b/${relPath}`
  const start = patchText.indexOf(marker)
  assert.notEqual(start, -1, `patch is missing diff section for ${relPath}`)
  const next = patchText.indexOf('\ndiff --git ', start + marker.length)
  return next === -1 ? patchText.slice(start) : patchText.slice(start, next)
}

test('opencode-embed/build.sh runs request-queue unit tests and enforces preload-helper isolation and 8s stall threshold', () => {
  const script = readFileSync(buildScriptPath, 'utf8')

  assert.match(
    script,
    /test\s+src\/runtime\/server\/request-queue-machine\.test\.ts\s+src\/runtime\/server\/request-queue\.test\.ts/,
    'build.sh must run request-queue unit tests before building',
  )
  assert.ok(
    script.includes('PRELOAD_OLD = "var e=function(e){return`/`+e}"'),
    'build.sh must keep exact PRELOAD_OLD check for portal rewrite compatibility',
  )
  assert.ok(
    script.includes('n.startswith("preload-helper-")'),
    'build.sh must enforce that PRELOAD_OLD stays isolated in a preload-helper-* chunk',
  )
  assert.ok(
    script.includes('server thrashing detected'),
    'build.sh must verify the request-queue stall threshold in built JS',
  )
  assert.match(
    script,
    /8e3\|8000/,
    'build.sh must verify the relaxed 8000ms stallMs threshold',
  )
})

test('opencode-embed patch preserves preload-helper chunk isolation and tunes request-queue for high-RTT portals', () => {
  const patch = readFileSync(patchPath, 'utf8')

  const viteDiff = extractFileDiff(patch, 'packages/app/vite.config.ts')
  assert.ok(
    viteDiff.includes('+            name: "preload-helper",'),
    'vite.config.ts patch must preserve isolated preload-helper chunk',
  )
  assert.ok(
    viteDiff.includes('+              return id.includes("preload-helper")'),
    'vite.config.ts patch must match preload-helper module into its own chunk',
  )

  const machineDiff = extractFileDiff(patch, 'packages/app/src/runtime/server/request-queue-machine.ts')
  assert.ok(
    machineDiff.includes('+export const REQUEST_QUEUE_H2_LIMIT = 6'),
    'request-queue-machine.ts patch must export REQUEST_QUEUE_H2_LIMIT = 6',
  )
  assert.ok(
    machineDiff.includes('+export const REQUEST_STALL_MS = 8_000'),
    'request-queue-machine.ts patch must raise REQUEST_STALL_MS to 8_000',
  )
  assert.ok(
    machineDiff.includes('+export function resolveRequestQueueLimit('),
    'request-queue-machine.ts patch must export resolveRequestQueueLimit',
  )

  const clientDiff = extractFileDiff(patch, 'packages/app/src/runtime/server/client.tsx')
  assert.ok(
    clientDiff.includes('resolveRequestQueueLimit'),
    'client.tsx patch must wire resolveRequestQueueLimit into createServerTransport',
  )
  assert.ok(
    clientDiff.includes('detectPageNextHopProtocol'),
    'client.tsx patch must detect nextHopProtocol via navigation timing',
  )
})
