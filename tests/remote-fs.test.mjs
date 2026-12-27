import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import crypto from 'node:crypto'

import {
  createRemoteFs,
  toRelPath,
  toDisplayPath,
  joinRelPath,
  formatTime,
  formatBytes,
} from '../src/overlay/files/remote-fs.js'

function createMockDesktopFilesServer({ prefix = '/yj-studio/files' } = {}) {
  const state = {
    infoHits: 0,
    apiRequests: [],
    cancelledUploads: [],
    simulateConflictOnce: false,
    ignoreRangeOnce: false,
    dirs: new Map([
      ['', [
        { name: 'projects', type: 'dir', link: false, broken: false, size: null, mtime: 1733700000, protected: false },
        { name: 'clipboard', type: 'dir', link: false, broken: false, size: null, mtime: 1733690000, protected: true },
        { name: '.env', type: 'file', link: false, broken: false, size: 24, mtime: 1733680000, protected: false },
        { name: 'README.md', type: 'file', link: false, broken: false, size: 13, mtime: 1733700100, protected: false },
      ]],
      ['projects', [
        { name: 'demo', type: 'dir', link: false, broken: false, size: null, mtime: 1733700200, protected: false },
      ]],
      ['projects/demo', [
        { name: 'notes.txt', type: 'file', link: false, broken: false, size: 11, mtime: 1733700300, protected: false },
        { name: 'locked.txt', type: 'file', link: false, broken: false, size: 9, mtime: 1733700350, protected: true },
        { name: 'broken-link', type: 'other', link: true, broken: true, size: 0, mtime: 1733700360, protected: false },
        { name: 'photo.png', type: 'file', link: false, broken: false, size: 128, mtime: 1733700400, protected: false },
        { name: 'clip.mp4', type: 'file', link: false, broken: false, size: 2048, mtime: 1733700410, protected: false },
        { name: 'song.mp3', type: 'file', link: false, broken: false, size: 1024, mtime: 1733700420, protected: false },
        { name: 'doc.pdf', type: 'file', link: false, broken: false, size: 4096, mtime: 1733700430, protected: false },
        { name: 'archive.zip', type: 'file', link: false, broken: false, size: 512, mtime: 1733700440, protected: false },
        { name: 'big.log', type: 'file', link: false, broken: false, size: 5000, mtime: 1733700450, protected: false },
        { name: 'empty.txt', type: 'file', link: false, broken: false, size: 0, mtime: 1733700460, protected: false },
      ]],
      ['clipboard', []],
    ]),
    files: new Map([
      ['README.md', Buffer.from('# Hello World')],
      ['.env', Buffer.from('APP_ENV=test\nDEBUG=true\n')],
      ['projects/demo/notes.txt', Buffer.from('hello notes')],
      ['projects/demo/locked.txt', Buffer.from('protected')],
      ['projects/demo/big.log', Buffer.from('A'.repeat(5000))],
      ['projects/demo/empty.txt', Buffer.alloc(0)],
    ]),
    uploads: new Map(),
    trash: [
      {
        id: 't-initial-1',
        name: 'old.txt',
        origin: 'projects/demo',
        deleted: '2026-12-09T10:00:00',
        type: 'file',
        size: 42,
        mtime: 1733600000,
      },
    ],
    free: 12345678900,
  }

  function sendJson(res, status, payload) {
    const body = JSON.stringify(payload)
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(body)
  }

  async function readBody(req) {
    const chunks = []
    for await (const c of req) chunks.push(c)
    return Buffer.concat(chunks)
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (!url.pathname.startsWith(prefix)) {
      return sendJson(res, 404, { error: 'not found' })
    }
    const sub = url.pathname.slice(prefix.length)

    if (sub.startsWith('/api/')) {
      state.apiRequests.push({
        method: req.method,
        path: sub + url.search,
        header: req.headers['x-desktop-files'],
        contentType: req.headers['content-type'],
      })
      if (req.headers['x-desktop-files'] !== '1') {
        return sendJson(res, 403, { error: 'missing X-Desktop-Files header' })
      }
    }

    // GET /api/info
    if (req.method === 'GET' && sub === '/api/info') {
      state.infoHits++
      return sendJson(res, 200, {
        account: 'studio-user',
        home: '/home/studio-user',
        clipboardDir: 'clipboard',
      })
    }

    // GET /api/list
    if (req.method === 'GET' && sub === '/api/list') {
      const rel = url.searchParams.get('path') || ''
      const hidden = url.searchParams.get('hidden') === '1'
      if (!state.dirs.has(rel)) {
        return sendJson(res, 404, { error: `目录不存在: ${rel}` })
      }
      const all = state.dirs.get(rel)
      const entries = hidden ? all : all.filter((e) => !e.name.startsWith('.'))
      return sendJson(res, 200, {
        path: rel,
        entries,
        skipped: 0,
        free: state.free,
      })
    }

    // POST /api/mkdir
    if (req.method === 'POST' && sub === '/api/mkdir') {
      const body = JSON.parse((await readBody(req)).toString('utf8'))
      const parent = body.path || ''
      const name = body.name || ''
      if (!state.dirs.has(parent) && !body.parents) {
        return sendJson(res, 404, { error: '父目录不存在' })
      }
      const relPath = parent ? `${parent}/${name}` : name
      if (state.dirs.has(relPath)) {
        return sendJson(res, 409, { error: '目录已存在' })
      }
      // Create intermediate dirs when parents === true
      const segs = relPath.split('/').filter(Boolean)
      let acc = ''
      for (const seg of segs) {
        const next = acc ? `${acc}/${seg}` : seg
        if (!state.dirs.has(next)) {
          state.dirs.set(next, [])
          const parentList = state.dirs.get(acc)
          if (parentList && !parentList.some((e) => e.name === seg)) {
            parentList.push({
              name: seg,
              type: 'dir',
              link: false,
              broken: false,
              size: null,
              mtime: Math.floor(Date.now() / 1000),
              protected: false,
            })
          }
        }
        acc = next
      }
      return sendJson(res, 200, { path: relPath })
    }

    // POST /api/rename
    if (req.method === 'POST' && sub === '/api/rename') {
      const body = JSON.parse((await readBody(req)).toString('utf8'))
      const dir = body.path || ''
      const list = state.dirs.get(dir)
      if (!list) return sendJson(res, 404, { error: '目录不存在' })
      const entry = list.find((e) => e.name === body.from)
      if (!entry) return sendJson(res, 404, { error: '目标不存在' })
      if (entry.protected) return sendJson(res, 403, { error: '受保护项目不可改名' })
      if (list.some((e) => e.name === body.to)) return sendJson(res, 409, { error: '目标名称已存在' })
      const oldRel = dir ? `${dir}/${body.from}` : body.from
      const newRel = dir ? `${dir}/${body.to}` : body.to
      entry.name = body.to
      if (state.files.has(oldRel)) {
        state.files.set(newRel, state.files.get(oldRel))
        state.files.delete(oldRel)
      }
      if (state.dirs.has(oldRel)) {
        state.dirs.set(newRel, state.dirs.get(oldRel))
        state.dirs.delete(oldRel)
      }
      return sendJson(res, 200, { name: body.to })
    }

    // POST /api/delete
    if (req.method === 'POST' && sub === '/api/delete') {
      const body = JSON.parse((await readBody(req)).toString('utf8'))
      const dir = body.path || ''
      const list = state.dirs.get(dir)
      if (!list) return sendJson(res, 404, { error: '目录不存在' })
      const trashed = []
      const failed = []
      for (const name of body.names || []) {
        const idx = list.findIndex((e) => e.name === name)
        if (idx < 0) {
          failed.push({ name, error: '文件不存在' })
          continue
        }
        const entry = list[idx]
        if (entry.protected) {
          failed.push({ name, error: '受保护项目不可删除' })
          continue
        }
        list.splice(idx, 1)
        const id = `t-${crypto.randomBytes(4).toString('hex')}`
        state.trash.unshift({
          id,
          name: entry.name,
          origin: dir,
          deleted: '2026-12-09T12:00:00',
          type: entry.type === 'dir' ? 'dir' : 'file',
          size: entry.size || 0,
          mtime: entry.mtime,
        })
        trashed.push({ name: entry.name, id })
      }
      return sendJson(res, 200, { trashed, failed })
    }

    // POST /api/upload (start)
    if (req.method === 'POST' && sub === '/api/upload') {
      const body = JSON.parse((await readBody(req)).toString('utf8'))
      const id = crypto.randomBytes(16).toString('hex')
      state.uploads.set(id, {
        id,
        dir: body.path || '',
        name: body.name,
        size: body.size,
        mtime: body.mtime,
        have: 0,
        chunks: [],
      })
      return sendJson(res, 200, { id, have: 0 })
    }

    // PUT /api/upload/{id}?offset=<bytes>
    const putMatch = /^\/api\/upload\/([0-9a-f]+)$/.exec(sub)
    if (req.method === 'PUT' && putMatch) {
      const id = putMatch[1]
      const up = state.uploads.get(id)
      if (!up) return sendJson(res, 404, { error: '上传任务不存在' })
      const offset = Number(url.searchParams.get('offset'))
      const chunk = await readBody(req)
      if (state.simulateConflictOnce && offset > 0) {
        state.simulateConflictOnce = false
        return sendJson(res, 409, { error: 'offset conflict', have: up.have })
      }
      if (offset !== up.have) {
        return sendJson(res, 409, { error: 'offset mismatch', have: up.have })
      }
      if (chunk.length > 0) {
        up.chunks.push(chunk)
        up.have += chunk.length
      }
      if (up.have >= up.size) {
        const full = Buffer.concat(up.chunks)
        const relPath = up.dir ? `${up.dir}/${up.name}` : up.name
        state.files.set(relPath, full)
        const list = state.dirs.get(up.dir) || []
        const existing = list.find((e) => e.name === up.name)
        if (existing) {
          existing.size = full.length
        } else {
          list.push({
            name: up.name,
            type: 'file',
            link: false,
            broken: false,
            size: full.length,
            mtime: Math.floor((up.mtime || Date.now()) / 1000),
            protected: false,
          })
          state.dirs.set(up.dir, list)
        }
        state.uploads.delete(id)
        return sendJson(res, 200, { have: up.have, done: true, name: up.name })
      }
      return sendJson(res, 200, { have: up.have })
    }

    // DELETE /api/upload/{id}
    if (req.method === 'DELETE' && putMatch) {
      const id = putMatch[1]
      state.uploads.delete(id)
      state.cancelledUploads.push(id)
      return sendJson(res, 200, {})
    }

    // GET /api/trash
    if (req.method === 'GET' && sub === '/api/trash') {
      return sendJson(res, 200, { items: state.trash })
    }

    // POST /api/trash/restore
    if (req.method === 'POST' && sub === '/api/trash/restore') {
      const body = JSON.parse((await readBody(req)).toString('utf8'))
      const ids = body.all ? state.trash.map((x) => x.id) : body.ids || []
      const done = []
      const failed = []
      for (const id of ids) {
        const idx = state.trash.findIndex((x) => x.id === id)
        if (idx < 0) {
          failed.push({ id, error: '回收站项目不存在' })
          continue
        }
        const [item] = state.trash.splice(idx, 1)
        const dirList = state.dirs.get(item.origin) || []
        dirList.push({
          name: item.name,
          type: item.type,
          link: false,
          broken: false,
          size: item.type === 'dir' ? null : item.size,
          mtime: item.mtime,
          protected: false,
        })
        state.dirs.set(item.origin, dirList)
        done.push({ id, path: item.origin ? `${item.origin}/${item.name}` : item.name })
      }
      return sendJson(res, 200, { done, failed })
    }

    // POST /api/trash/purge
    if (req.method === 'POST' && sub === '/api/trash/purge') {
      const body = JSON.parse((await readBody(req)).toString('utf8'))
      const ids = body.all ? state.trash.map((x) => x.id) : body.ids || []
      const done = []
      const failed = []
      for (const id of ids) {
        const idx = state.trash.findIndex((x) => x.id === id)
        if (idx < 0) {
          failed.push({ id, error: '回收站项目不存在' })
          continue
        }
        state.trash.splice(idx, 1)
        done.push({ id })
      }
      return sendJson(res, 200, { done, failed })
    }

    // GET /view?p=<relPath>
    if (req.method === 'GET' && sub === '/view') {
      const rel = url.searchParams.get('p') || ''
      if (!state.files.has(rel)) {
        return sendJson(res, 404, { error: '文件不存在' })
      }
      const buf = state.files.get(rel)
      const rangeHeader = req.headers.range
      if (rangeHeader && !state.ignoreRangeOnce) {
        if (buf.length === 0) {
          res.writeHead(416, { 'Content-Range': 'bytes */0' })
          return res.end()
        }
        const m = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader)
        if (m) {
          const start = Number(m[1])
          const end = m[2] ? Math.min(buf.length - 1, Number(m[2])) : buf.length - 1
          const slice = buf.subarray(start, end + 1)
          res.writeHead(206, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Range': `bytes ${start}-${end}/${buf.length}`,
            'Content-Length': String(slice.length),
          })
          return res.end(slice)
        }
      }
      state.ignoreRangeOnce = false
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': String(buf.length),
      })
      return res.end(buf)
    }

    return sendJson(res, 404, { error: `unknown endpoint ${req.method} ${sub}` })
  })

  return { server, state, prefix }
}

test('path helpers normalize paths and block traversal', () => {
  assert.equal(toRelPath(''), '')
  assert.equal(toRelPath('~'), '')
  assert.equal(toRelPath('~/'), '')
  assert.equal(toRelPath('/'), '')
  assert.equal(toRelPath('~/projects/demo/'), 'projects/demo')
  assert.equal(toRelPath('/projects/./demo'), 'projects/demo')
  assert.equal(toDisplayPath(''), '~')
  assert.equal(toDisplayPath('projects/demo'), '~/projects/demo')
  assert.equal(joinRelPath('~/projects', 'demo/file.txt'), 'projects/demo/file.txt')
  assert.equal(joinRelPath('~', 'README.md'), 'README.md')

  assert.throws(() => toRelPath('../secret'), /Invalid path/)
  assert.throws(() => toRelPath('projects/../../etc/passwd'), /Invalid path/)
  assert.throws(() => toRelPath('~/..'), /Invalid path/)
  assert.throws(() => toRelPath('bad\0name'), /Invalid path/)

  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(2048), '2.0 KB')
  assert.equal(formatBytes(5 * 1024 ** 3), '5.0 GB')

  const now = new Date('2026-12-09T15:30:00').getTime()
  const todayTs = Math.floor(new Date('2026-12-09T09:05:00').getTime() / 1000)
  assert.equal(formatTime(todayTs, now), 'Today 09:05')
})

test('remote-fs full desktop-files API contract', async (t) => {
  const { server, state, prefix } = createMockDesktopFilesServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))

  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}${prefix}`
  const fs = createRemoteFs({ baseUrl, chunkSize: 1024 })
  assert.equal(fs.isRemote, true)

  await t.test('info() fetches and caches /api/info', async () => {
    const first = await fs.info()
    const second = await fs.info()
    assert.deepEqual(first, {
      account: 'studio-user',
      home: '/home/studio-user',
      clipboardDir: 'clipboard',
    })
    assert.deepEqual(second, first)
    assert.equal(state.infoHits, 1)

    await fs.info({ force: true })
    assert.equal(state.infoHits, 2)
  })

  await t.test('list() supports hidden toggle, protected/broken flags, and path normalization', async () => {
    const rootDefault = await fs.list('~')
    assert.equal(rootDefault.path, '')
    assert.equal(rootDefault.free, state.free)
    assert.equal(rootDefault.entries.some((e) => e.name === '.env'), false)
    const clip = rootDefault.entries.find((e) => e.name === 'clipboard')
    assert.equal(clip.kind, 'dir')
    assert.equal(clip.dir, true)
    assert.equal(clip.protected, true)

    const rootHidden = await fs.list('', { hidden: true })
    assert.equal(rootHidden.entries.some((e) => e.name === '.env'), true)

    const demo = await fs.list('~/projects/demo')
    const broken = demo.entries.find((e) => e.name === 'broken-link')
    assert.equal(broken.kind, 'file')
    assert.equal(broken.link, true)
    assert.equal(broken.broken, true)
    assert.equal(typeof broken.updated, 'string')
  })

  await t.test('mkdir() creates single and nested directories', async () => {
    const res1 = await fs.mkdir('~/projects/demo', 'assets')
    assert.equal(res1.path, 'projects/demo/assets')

    const res2 = await fs.mkdir('projects/demo', 'deep/sub', { parents: true })
    assert.equal(res2.path, 'projects/demo/deep/sub')

    await assert.rejects(() => fs.mkdir('projects/demo', 'bad/name'), /Invalid folder name/)
    await assert.rejects(() => fs.mkdir('projects/demo', 'assets'), /目录已存在/)
  })

  await t.test('rename() renames normal entries and rejects protected items', async () => {
    const renamed = await fs.rename('~/projects/demo', 'notes.txt', 'notes-v2.txt')
    assert.equal(renamed.name, 'notes-v2.txt')

    const demo = await fs.list('projects/demo')
    assert.equal(demo.entries.some((e) => e.name === 'notes-v2.txt'), true)
    assert.equal(demo.entries.some((e) => e.name === 'notes.txt'), false)

    await assert.rejects(() => fs.rename('projects/demo', 'locked.txt', 'unlocked.txt'), /受保护/)
    await assert.rejects(() => fs.rename('projects/demo', 'notes-v2.txt', '../escape'), /Invalid new name/)
  })

  await t.test('remove() handles partial failures cleanly', async () => {
    const res = await fs.remove('~/projects/demo', ['notes-v2.txt', 'locked.txt'])
    assert.equal(res.trashed.length, 1)
    assert.equal(res.trashed[0].name, 'notes-v2.txt')
    assert.ok(res.trashed[0].id)
    assert.equal(res.failed.length, 1)
    assert.equal(res.failed[0].name, 'locked.txt')
    assert.match(res.error, /locked\.txt/)
  })

  await t.test('uploadFile() handles multi-chunk upload, 409 conflict retry, 0-byte file, and abort/cancel', async () => {
    // 1. Multi-chunk upload (2600 bytes with 1024-byte chunks => 3 PUTs)
    const payload = new Uint8Array(2600)
    for (let i = 0; i < payload.length; i++) payload[i] = i % 251
    const file = new File([payload], 'multi.bin', { lastModified: 1733700500000 })
    const progressEvents = []
    state.simulateConflictOnce = true

    const upRes = await fs.uploadFile('~/projects/demo', file, {
      onProgress: (p) => progressEvents.push(p),
    })
    assert.equal(upRes.done, true)
    assert.equal(upRes.have, 2600)
    assert.equal(upRes.name, 'multi.bin')
    assert.ok(progressEvents.length >= 4)
    assert.equal(progressEvents.at(-1).ratio, 1)
    assert.deepEqual(state.files.get('projects/demo/multi.bin'), Buffer.from(payload))

    // 2. Zero-byte file upload (still sends 0-byte PUT ?offset=0)
    const zeroFile = new File([], 'zero.txt', { lastModified: 1733700501000 })
    const zeroRes = await fs.uploadFile('projects/demo', zeroFile)
    assert.equal(zeroRes.done, true)
    assert.equal(zeroRes.have, 0)
    assert.equal(state.files.get('projects/demo/zero.txt').length, 0)

    // 2b. Relative path upload via relativeName option
    const relFile = new File([new TextEncoder().encode('nested')], 'ignored.txt')
    const relRes = await fs.uploadFile('projects/demo', relFile, { relativeName: 'nested/sub.txt' })
    assert.equal(relRes.done, true)
    assert.equal(relRes.name, 'nested/sub.txt')
    assert.equal(state.files.get('projects/demo/nested/sub.txt').toString('utf8'), 'nested')

    // 3. Cancel / abort mid-upload triggers DELETE /api/upload/{id}
    const cancelCountBefore = state.cancelledUploads.length
    const bigPayload = new Uint8Array(4096).fill(7)
    const abortFile = new File([bigPayload], 'aborted.bin')
    const ac = new AbortController()
    await assert.rejects(
      () =>
        fs.uploadFile('projects/demo', abortFile, {
          signal: ac.signal,
          onProgress: ({ loaded }) => {
            if (loaded >= 1024) ac.abort()
          },
        }),
      (err) => err.name === 'AbortError',
    )
    assert.equal(state.cancelledUploads.length, cancelCountBefore + 1)
    assert.equal(state.files.has('projects/demo/aborted.bin'), false)
  })

  await t.test('trashList(), trashRestore(), and trashPurge()', async () => {
    const listed = await fs.trashList()
    assert.ok(listed.items.length >= 2)
    const notesItem = listed.items.find((x) => x.name === 'notes-v2.txt')
    assert.ok(notesItem)
    assert.equal(notesItem.origin, 'projects/demo')
    assert.equal(notesItem.from, '~/projects/demo')
    assert.equal(notesItem.kind, 'file')

    const restored = await fs.trashRestore([notesItem.id])
    assert.equal(restored.done.length, 1)
    assert.equal(restored.done[0].path, 'projects/demo/notes-v2.txt')
    assert.equal(restored.failed.length, 0)

    const purged = await fs.trashPurge(['t-initial-1'])
    assert.equal(purged.done.length, 1)
    assert.equal(purged.done[0].id, 't-initial-1')

    const afterPurge = await fs.trashList()
    assert.equal(afterPurge.items.some((x) => x.id === 't-initial-1'), false)

    // Test restore all & purge all
    await fs.remove('projects/demo', ['photo.png', 'song.mp3'])
    const beforeRestoreAll = await fs.trashList()
    assert.equal(beforeRestoreAll.items.length, 2)
    const restoreAllRes = await fs.trashRestore('all')
    assert.equal(restoreAllRes.done.length, 2)
    assert.equal((await fs.trashList()).items.length, 0)

    await fs.remove('projects/demo', ['photo.png', 'song.mp3'])
    const purgeAllRes = await fs.trashPurge({ all: true })
    assert.equal(purgeAllRes.done.length, 2)
    assert.equal((await fs.trashList()).items.length, 0)
  })

  await t.test('downloadUrl(), zipUrl(), and viewUrl() encode paths safely', () => {
    assert.equal(
      fs.downloadUrl('~/projects/中文 文件夹/a#b&c.txt'),
      `${baseUrl}/dl?p=${encodeURIComponent('projects/中文 文件夹/a#b&c.txt')}`,
    )
    assert.equal(
      fs.zipUrl('~/projects/demo', ['a b.txt', 'c+d.md']),
      `${baseUrl}/zip?dir=${encodeURIComponent('projects/demo')}&n=${encodeURIComponent('a b.txt')}&n=${encodeURIComponent('c+d.md')}`,
    )
    assert.equal(
      fs.viewUrl('projects/demo/photo.png'),
      `${baseUrl}/view?p=${encodeURIComponent('projects/demo/photo.png')}`,
    )
    assert.throws(() => fs.downloadUrl('../escape.txt'), /Invalid path/)
  })

  await t.test('preview() handles image, video, audio, pdf, text, truncation, empty file, binary fallback, and HTTP errors', async () => {
    const img = await fs.preview('~/projects/demo/photo.png')
    assert.deepEqual(img, { mode: 'image', url: fs.viewUrl('projects/demo/photo.png') })

    const vid = await fs.preview('projects/demo/clip.mp4')
    assert.deepEqual(vid, { mode: 'video', url: fs.viewUrl('projects/demo/clip.mp4') })

    const aud = await fs.preview('projects/demo/song.mp3')
    assert.deepEqual(aud, { mode: 'audio', url: fs.viewUrl('projects/demo/song.mp3') })

    const pdf = await fs.preview('projects/demo/doc.pdf')
    assert.deepEqual(pdf, { mode: 'pdf', url: fs.viewUrl('projects/demo/doc.pdf') })

    const bin = await fs.preview('projects/demo/archive.zip')
    assert.deepEqual(bin, { mode: 'download', url: fs.downloadUrl('projects/demo/archive.zip') })

    const md = await fs.preview('~/README.md')
    assert.deepEqual(md, { mode: 'text', text: '# Hello World', truncated: false })

    // Range truncation (206 Partial Content)
    const bigRange = await fs.preview('projects/demo/big.log', 'big.log', { maxBytes: 1024 })
    assert.equal(bigRange.mode, 'text')
    assert.equal(bigRange.text.length, 1024)
    assert.equal(bigRange.truncated, true)

    // Truncation when server ignores Range (200 full body)
    state.ignoreRangeOnce = true
    const bigNoRange = await fs.preview('projects/demo/big.log', 'big.log', { maxBytes: 1024 })
    assert.equal(bigNoRange.mode, 'text')
    assert.equal(bigNoRange.text.length, 1024)
    assert.equal(bigNoRange.truncated, true)

    // Empty text file (416 bytes */0)
    const emptyText = await fs.preview('projects/demo/empty.txt')
    assert.deepEqual(emptyText, { mode: 'text', text: '', truncated: false })

    // Missing text file returns clear error
    await assert.rejects(
      () => fs.preview('projects/demo/missing.md'),
      (err) => err.status === 404 && /文件不存在/.test(err.message),
    )
  })

  await t.test('every /api/* request carried X-Desktop-Files: 1 header', () => {
    assert.ok(state.apiRequests.length > 0)
    for (const r of state.apiRequests) {
      assert.equal(r.header, '1', `missing X-Desktop-Files header on ${r.method} ${r.path}`)
      if (r.method === 'POST') {
        assert.match(r.contentType || '', /^application\/json/i)
      }
      if (r.method === 'PUT') {
        assert.match(r.contentType || '', /^application\/octet-stream/i)
      }
    }
  })
})
