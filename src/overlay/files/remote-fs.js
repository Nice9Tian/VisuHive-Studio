// Real Files Panel adapter for the `desktop-files` HTTP API under `{baseUrl}`.
// Every `/api/*` request sends `X-Desktop-Files: 1`.

import { getIntlLocale, getLocale, t } from '../../i18n/index.js'

const API_HEADER = { 'X-Desktop-Files': '1' }
const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024 // 8 MiB (safe under 80 MiB proxy limit)
const DEFAULT_PREVIEW_BYTES = 128 * 1024 // 128 KiB text preview cap
const MAX_CONFLICT_RETRIES = 5

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'avif'])
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov'])
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus'])
const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'mdx', 'json', 'jsonc', 'jsonl',
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx',
  'css', 'scss', 'less', 'html', 'htm', 'xml', 'svg',
  'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env',
  'py', 'pyi', 'rb', 'rs', 'go', 'java', 'kt', 'c', 'h',
  'cpp', 'hpp', 'cc', 'cs', 'php', 'sh', 'bash', 'zsh', 'fish', 'ps1',
  'sql', 'graphql', 'gql', 'vue', 'svelte', 'astro', 'lua', 'pl', 'r',
  'swift', 'dart', 'ex', 'exs', 'erl', 'hs', 'clj', 'scala', 'zig', 'nix',
  'tf', 'hcl', 'cmake', 'csv', 'tsv', 'log', 'diff', 'patch', 'rst', 'tex',
  'bib', 'properties', 'lock', 'editorconfig', 'gitignore', 'gitattributes',
  'npmrc', 'nvmrc', 'mailmap',
])
const TEXT_NAMES = new Set([
  'readme', 'license', 'licence', 'makefile', 'dockerfile', 'procfile',
  'gemfile', 'rakefile', 'justfile', 'vagrantfile', 'changelog', 'authors',
  'contributors', 'notice', 'todo', '.gitignore', '.gitattributes', '.mailmap',
  '.env', '.editorconfig', '.npmrc', '.nvmrc', '.bashrc', '.zshrc', '.profile',
])

export function toRelPath(input) {
  const raw = String(input ?? '').trim()
  if (!raw || raw === '~' || raw === '~/' || raw === '/') return ''
  let s = raw
  if (s.startsWith('~/')) s = s.slice(2)
  else if (s.startsWith('/')) s = s.slice(1)
  s = s.replace(/\/+$/, '')
  if (!s) return ''

  const out = []
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..' || seg.includes('\0')) {
      throw new Error(t('fs.err.illegalPath', { seg: seg === '..' ? '..' : '\\0' }))
    }
    out.push(seg)
  }
  return out.join('/')
}

export function toDisplayPath(input) {
  const rel = toRelPath(input)
  return rel ? `~/${rel}` : '~'
}

export function joinRelPath(dir, name) {
  const cleanDir = toRelPath(dir)
  const cleanName = toRelPath(name)
  if (!cleanName) return cleanDir
  return cleanDir ? `${cleanDir}/${cleanName}` : cleanName
}

function assertSingleName(name, label = t('fs.err.nameLabel')) {
  const s = String(name ?? '').trim()
  if (!s || s === '.' || s === '..' || s.includes('/') || s.includes('\0')) {
    throw new Error(t('fs.err.illegalName', { label, value: s || t('fs.err.empty') }))
  }
  return s
}

export function formatTime(mtime, nowMs = Date.now(), locale = getLocale()) {
  if (mtime == null || mtime === '') return ''
  let ms
  if (typeof mtime === 'number') {
    if (!Number.isFinite(mtime)) return ''
    ms = mtime < 1e12 ? mtime * 1000 : mtime
  } else {
    const parsed = Date.parse(String(mtime))
    if (Number.isNaN(parsed)) return String(mtime)
    ms = parsed
  }

  const d = new Date(ms)
  const now = new Date(nowMs)
  const pad = (n) => String(n).padStart(2, '0')
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`

  const startOfDay = (dt) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime()
  const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000)

  if (diffDays === 0) return t('common.todayAt', { time: hm }, locale)
  if (diffDays === 1) return t('common.yesterdayAt', { time: hm }, locale)
  if (d.getFullYear() === now.getFullYear()) {
    return new Intl.DateTimeFormat(getIntlLocale(locale), { month: 'short', day: 'numeric' }).format(d)
  }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function formatBytes(n) {
  if (n == null || !Number.isFinite(n)) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  if (n < 1024 ** 4) return `${(n / 1024 ** 3).toFixed(1)} GB`
  return `${(n / 1024 ** 4).toFixed(1)} TB`
}

function getExtension(name) {
  const base = String(name || '').split('/').pop() || ''
  const idx = base.lastIndexOf('.')
  if (idx <= 0 || idx === base.length - 1) return ''
  return base.slice(idx + 1).toLowerCase()
}

function isTextFileName(name) {
  const base = (String(name || '').split('/').pop() || '').toLowerCase()
  if (!base) return false
  if (TEXT_NAMES.has(base) || base.startsWith('.env.') || base.startsWith('dockerfile.')) return true
  const ext = getExtension(base)
  return ext ? TEXT_EXTS.has(ext) : false
}

async function readResponseJson(res) {
  const text = await res.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { error: text }
  }
}

function makeHttpError(res, data) {
  const statusText = res.statusText ? ` ${res.statusText}` : ''
  const msg =
    (data && typeof data.error === 'string' && data.error) ||
    t('fs.err.requestFailed', { status: res.status, statusText })
  const err = new Error(msg)
  err.status = res.status
  err.data = data
  return err
}

function makeAbortError() {
  const err = new Error(t('fs.err.aborted'))
  err.name = 'AbortError'
  return err
}

async function sliceChunkBytes(file, start, end) {
  if (end <= start) return new Uint8Array(0)
  if (typeof file.slice === 'function' && typeof Blob !== 'undefined' && file instanceof Blob) {
    return new Uint8Array(await file.slice(start, end).arrayBuffer())
  }
  if (file instanceof Uint8Array) {
    return file.subarray(start, end)
  }
  if (file instanceof ArrayBuffer) {
    return new Uint8Array(file, start, end - start)
  }
  if (ArrayBuffer.isView(file)) {
    return new Uint8Array(file.buffer, file.byteOffset + start, end - start)
  }
  if (typeof file.slice === 'function') {
    const part = file.slice(start, end)
    if (part && typeof part.arrayBuffer === 'function') {
      return new Uint8Array(await part.arrayBuffer())
    }
    return part
  }
  throw new Error(t('fs.err.unsupportedUpload'))
}

function getFileSize(file) {
  if (typeof file?.size === 'number') return file.size
  if (typeof file?.byteLength === 'number') return file.byteLength
  return 0
}

async function readBodyCapped(res, maxBytes) {
  let truncated = false
  const contentRange = res.headers?.get?.('content-range') || ''
  const rangeMatch = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange)
  if (rangeMatch) {
    const end = Number(rangeMatch[2])
    const total = rangeMatch[3] === '*' ? null : Number(rangeMatch[3])
    if (total != null && end + 1 < total) truncated = true
  }

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    const chunks = []
    let received = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || !value.byteLength) continue
        const remain = maxBytes - received
        if (value.byteLength > remain) {
          if (remain > 0) chunks.push(value.subarray(0, remain))
          received = maxBytes
          truncated = true
          try {
            await reader.cancel()
          } catch {}
          break
        }
        chunks.push(value)
        received += value.byteLength
        if (received >= maxBytes) {
          // Peek whether more bytes exist only if Content-Range didn't already tell us.
          if (!rangeMatch) {
            const next = await reader.read()
            if (!next.done && next.value && next.value.byteLength > 0) {
              truncated = true
              try {
                await reader.cancel()
              } catch {}
            }
          }
          break
        }
      }
    } finally {
      try {
        reader.releaseLock()
      } catch {}
    }

    const merged = new Uint8Array(received)
    let pos = 0
    for (const c of chunks) {
      merged.set(c, pos)
      pos += c.byteLength
    }
    return { bytes: merged, truncated }
  }

  const buf = new Uint8Array(await res.arrayBuffer())
  if (buf.byteLength > maxBytes) {
    return { bytes: buf.subarray(0, maxBytes), truncated: true }
  }
  return { bytes: buf, truncated }
}

export function createRemoteFs({ baseUrl, fetchImpl = globalThis.fetch, chunkSize = DEFAULT_CHUNK_SIZE } = {}) {
  const base = String(baseUrl || '').replace(/\/+$/, '')
  if (!base) throw new Error('createRemoteFs requires a non-empty baseUrl')
  if (typeof fetchImpl !== 'function') throw new Error('createRemoteFs requires a fetch implementation')
  const effectiveChunkSize = Math.max(1, Math.min(Number(chunkSize) || DEFAULT_CHUNK_SIZE, DEFAULT_CHUNK_SIZE))

  let infoPromise = null

  async function apiJson(path, { method = 'GET', body, signal } = {}) {
    const headers = { ...API_HEADER }
    const init = { method, headers, credentials: 'same-origin', signal }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
    const res = await fetchImpl(`${base}${path}`, init)
    const data = await readResponseJson(res)
    if (!res.ok) throw makeHttpError(res, data)
    return data
  }

  function downloadUrl(relPath) {
    return `${base}/dl?p=${encodeURIComponent(toRelPath(relPath))}`
  }

  function zipUrl(dir, names) {
    const relDir = toRelPath(dir)
    const list = (Array.isArray(names) ? names : [names]).map((n) => assertSingleName(n, t('fs.err.fileNameLabel')))
    const qs = [`dir=${encodeURIComponent(relDir)}`, ...list.map((n) => `n=${encodeURIComponent(n)}`)].join('&')
    return `${base}/zip?${qs}`
  }

  function viewUrl(relPath) {
    return `${base}/view?p=${encodeURIComponent(toRelPath(relPath))}`
  }

  async function info({ force = false, signal } = {}) {
    if (!force && infoPromise) return infoPromise
    const p = apiJson('/api/info', { signal }).catch((err) => {
      if (infoPromise === p) infoPromise = null
      throw err
    })
    infoPromise = p
    return p
  }

  async function list(path = '', { hidden = false, signal } = {}) {
    const relPath = toRelPath(path)
    const qs = `path=${encodeURIComponent(relPath)}&hidden=${hidden ? '1' : '0'}`
    const data = await apiJson(`/api/list?${qs}`, { signal })
    const rawEntries = Array.isArray(data.entries) ? data.entries : []
    const entries = rawEntries.map((e) => {
      const isDir = e.type === 'dir'
      const updated = formatTime(e.mtime)
      return {
        name: e.name,
        kind: isDir ? 'dir' : 'file',
        dir: isDir,
        type: e.type,
        size: e.size || 0,
        mtime: e.mtime ?? null,
        updated,
        protected: !!e.protected,
        link: !!e.link,
        broken: !!e.broken,
      }
    })
    return {
      path: data.path ?? relPath,
      entries,
      skipped: data.skipped || 0,
      free: data.free ?? null,
    }
  }

  async function mkdir(dir, name, { parents = false, signal } = {}) {
    const relDir = toRelPath(dir)
    const cleanName = parents ? toRelPath(name) : assertSingleName(name, t('fs.err.folderNameLabel'))
    if (!cleanName) throw new Error(t('fs.err.emptyFolderName'))
    return apiJson('/api/mkdir', {
      method: 'POST',
      body: { path: relDir, name: cleanName, parents: !!parents },
      signal,
    })
  }

  async function rename(dir, oldName, newName, { signal } = {}) {
    const relDir = toRelPath(dir)
    const from = assertSingleName(oldName, t('fs.err.oldNameLabel'))
    const to = assertSingleName(newName, t('fs.err.newNameLabel'))
    return apiJson('/api/rename', {
      method: 'POST',
      body: { path: relDir, from, to },
      signal,
    })
  }

  async function remove(dir, names, { signal } = {}) {
    const relDir = toRelPath(dir)
    const listNames = (Array.isArray(names) ? names : [names]).map((n) => assertSingleName(n, t('fs.err.nameLabel')))
    if (!listNames.length) return { trashed: [], failed: [], error: null }
    const data = await apiJson('/api/delete', {
      method: 'POST',
      body: { path: relDir, names: listNames },
      signal,
    })
    const trashed = Array.isArray(data.trashed) ? data.trashed : []
    const failed = Array.isArray(data.failed) ? data.failed : []
    const sep = getLocale() === 'en' ? '; ' : '；'
    const error = failed.length
      ? failed.map((f) => `${f.name}: ${f.error || t('fs.err.deleteFailed')}`).join(sep)
      : null
    return { trashed, failed, error }
  }

  async function cancelUpload(id) {
    if (!id) return
    try {
      await fetchImpl(`${base}/api/upload/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { ...API_HEADER },
        credentials: 'same-origin',
      })
    } catch {}
  }

  async function uploadFile(dir, file, { relativeName, onProgress, signal } = {}) {
    if (signal?.aborted) throw makeAbortError()
    const relDir = toRelPath(dir)
    const rawName = relativeName || file?.webkitRelativePath || file?.name
    const cleanName = toRelPath(rawName)
    if (!cleanName) throw new Error(t('fs.err.emptyUploadName'))

    const size = getFileSize(file)
    const mtime = typeof file?.lastModified === 'number' ? file.lastModified : Date.now()

    const started = await apiJson('/api/upload', {
      method: 'POST',
      body: { path: relDir, name: cleanName, size, mtime },
      signal,
    })
    const id = started.id
    if (!id) throw new Error(t('fs.err.missingUploadId'))

    let offset = typeof started.have === 'number' ? started.have : 0
    let done = false
    let finalRes = started
    let conflictRetries = 0

    onProgress?.({ loaded: offset, total: size, ratio: size > 0 ? offset / size : 0 })

    try {
      while (!done) {
        if (signal?.aborted) throw makeAbortError()
        const end = size === 0 ? 0 : Math.min(size, offset + effectiveChunkSize)
        const chunk = await sliceChunkBytes(file, offset, end)

        const res = await fetchImpl(`${base}/api/upload/${encodeURIComponent(id)}?offset=${offset}`, {
          method: 'PUT',
          headers: {
            ...API_HEADER,
            'Content-Type': 'application/octet-stream',
          },
          body: chunk,
          credentials: 'same-origin',
          signal,
        })
        const data = await readResponseJson(res)

        if (res.status === 409 && typeof data?.have === 'number' && data.have >= 0 && data.have <= size && conflictRetries < MAX_CONFLICT_RETRIES) {
          conflictRetries++
          offset = data.have
          onProgress?.({ loaded: offset, total: size, ratio: size > 0 ? offset / size : 0 })
          continue
        }
        if (!res.ok) throw makeHttpError(res, data)

        conflictRetries = 0
        offset = typeof data.have === 'number' ? data.have : end
        done = Boolean(data.done) || (size === 0 && offset === 0)
        finalRes = data
        onProgress?.({ loaded: offset, total: size, ratio: size > 0 ? Math.min(1, offset / size) : 1 })

        if (!done && offset >= size && size > 0) {
          done = true
        }
      }
      return {
        id,
        have: finalRes.have ?? size,
        done: true,
        name: finalRes.name ?? cleanName,
      }
    } catch (err) {
      await cancelUpload(id)
      throw err
    }
  }

  async function trashList({ signal } = {}) {
    const data = await apiJson('/api/trash', { signal })
    const rawItems = Array.isArray(data.items) ? data.items : []
    const items = rawItems.map((item) => {
      const isDir = item.type === 'dir'
      const origin = toRelPath(item.origin || '')
      return {
        id: item.id,
        name: item.name,
        origin,
        from: toDisplayPath(origin),
        deleted: item.deleted || '',
        kind: isDir ? 'dir' : 'file',
        dir: isDir,
        type: item.type,
        size: item.size || 0,
        mtime: item.mtime ?? null,
        updated: formatTime(item.deleted || item.mtime),
      }
    })
    return { items }
  }

  function trashBody(idsOrAll) {
    if (idsOrAll === 'all' || idsOrAll === true || idsOrAll?.all === true) return { all: true }
    const ids = (Array.isArray(idsOrAll) ? idsOrAll : [idsOrAll]).filter((x) => x != null && x !== '')
    if (!ids.length) throw new Error(t('fs.err.missingTrashIds'))
    return { ids }
  }

  async function trashRestore(idsOrAll, { signal } = {}) {
    const data = await apiJson('/api/trash/restore', {
      method: 'POST',
      body: trashBody(idsOrAll),
      signal,
    })
    const done = Array.isArray(data.done) ? data.done : []
    const failed = Array.isArray(data.failed) ? data.failed : []
    const sep = getLocale() === 'en' ? '; ' : '；'
    const error = failed.length
      ? failed.map((f) => `${f.id}: ${f.error || t('fs.err.restoreFailed')}`).join(sep)
      : null
    return { done, failed, error }
  }

  async function trashPurge(idsOrAll, { signal } = {}) {
    const data = await apiJson('/api/trash/purge', {
      method: 'POST',
      body: trashBody(idsOrAll),
      signal,
    })
    const done = Array.isArray(data.done) ? data.done : []
    const failed = Array.isArray(data.failed) ? data.failed : []
    const sep = getLocale() === 'en' ? '; ' : '；'
    const error = failed.length
      ? failed.map((f) => `${f.id}: ${f.error || t('fs.err.purgeFailed')}`).join(sep)
      : null
    return { done, failed, error }
  }

  async function preview(relPath, name, { maxBytes = DEFAULT_PREVIEW_BYTES, signal } = {}) {
    const cleanRel = toRelPath(relPath)
    const fileName = name || cleanRel.split('/').pop() || ''
    const ext = getExtension(fileName)

    if (IMAGE_EXTS.has(ext)) {
      return { mode: 'image', url: viewUrl(cleanRel) }
    }
    if (VIDEO_EXTS.has(ext)) {
      return { mode: 'video', url: viewUrl(cleanRel) }
    }
    if (AUDIO_EXTS.has(ext)) {
      return { mode: 'audio', url: viewUrl(cleanRel) }
    }
    if (ext === 'pdf') {
      return { mode: 'pdf', url: viewUrl(cleanRel) }
    }
    if (isTextFileName(fileName)) {
      const cap = Math.max(1, Number(maxBytes) || DEFAULT_PREVIEW_BYTES)
      const url = viewUrl(cleanRel)
      let res = await fetchImpl(url, {
        method: 'GET',
        headers: { Range: `bytes=0-${cap - 1}` },
        credentials: 'same-origin',
        signal,
      })
      if (res.status === 416) {
        const cr = res.headers?.get?.('content-range') || ''
        if (/\/0$/.test(cr)) {
          return { mode: 'text', text: '', truncated: false }
        }
        res = await fetchImpl(url, {
          method: 'GET',
          credentials: 'same-origin',
          signal,
        })
      }
      if (!res.ok) {
        const data = await readResponseJson(res)
        throw makeHttpError(res, data)
      }
      const { bytes, truncated } = await readBodyCapped(res, cap)
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
      return { mode: 'text', text, truncated }
    }

    return { mode: 'download', url: downloadUrl(cleanRel) }
  }

  return {
    isRemote: true,
    baseUrl: base,
    info,
    list,
    mkdir,
    rename,
    remove,
    uploadFile,
    trashList,
    trashRestore,
    trashPurge,
    downloadUrl,
    zipUrl,
    viewUrl,
    preview,
  }
}
