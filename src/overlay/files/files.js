// 文件面板：Finder / Explorer 风格的文件管理（网格图标视图 + 列表视图 + 侧边栏目录树 + 快速预览）。
// 谁也在看哪个文件夹由「在场」模块填进这里留的 data-slot（关掉在场就什么都不显示）。
import css from './files.css?inline'
import { createDisposer } from '../core/dispose.js'
import { icon } from '../ui/icons.js'
import { h, fill, raw } from '../ui/dom.js'
import { createFakeFs, fmtSize, fileKind, previewContent, HOME, PROJECT } from './fakefs.js'

const TRASH = '#trash'

const SORT_MODES = [
  { key: 'name', label: '名称' },
  { key: 'size', label: '大小' },
  { key: 'time', label: '时间' },
]

// 相对时间排序权重（越大越新）
function timeRank(s = '') {
  if (s === '刚刚') return 9_000_000
  const mToday = /^今天\s+(\d+):(\d+)/.exec(s)
  if (mToday) return 8_000_000 + Number(mToday[1]) * 60 + Number(mToday[2])
  const mYest = /^昨天\s+(\d+):(\d+)/.exec(s)
  if (mYest) return 7_000_000 + Number(mYest[1]) * 60 + Number(mYest[2])
  const mDays = /^(\d+)天前/.exec(s)
  if (mDays) return 6_000_000 - Number(mDays[1]) * 1440
  const mDate = /^(\d+)月(\d+)日/.exec(s)
  if (mDate) return Number(mDate[1]) * 100 + Number(mDate[2])
  return 0
}

// 双色 macOS 风格文件夹图标（44×44 用于图标视图，18×18 用于列表与侧边栏）
function folderSvg(size = 44) {
  if (size <= 20) {
    return raw(
      `<svg class="yj-fm-svg is-folder is-sm" viewBox="0 0 20 20" aria-hidden="true">` +
        `<path d="M2 5.2C2 4.1 2.9 3.2 4 3.2h3.7c.5 0 1 .25 1.3.68l.8 1.02H16c1.1 0 2 .9 2 2v1.1H2V5.2z" fill="var(--yj-fm-folder-back)"/>` +
        `<rect x="2" y="6.6" width="16" height="10.2" rx="2.1" fill="var(--yj-fm-folder-front)"/>` +
        `<path d="M3.5 7.3h13" stroke="rgba(255,255,255,0.34)" stroke-width="0.9" stroke-linecap="round"/>` +
        `</svg>`,
    )
  }
  return raw(
    `<svg class="yj-fm-svg is-folder is-lg" viewBox="0 0 48 48" aria-hidden="true">` +
      `<path d="M4 12.5C4 10 6 8 8.5 8h9.2c1.2 0 2.3.58 3 1.55l1.9 2.45H39.5c2.5 0 4.5 2 4.5 4.5v3.5H4v-7.5z" fill="var(--yj-fm-folder-back)"/>` +
      `<rect x="4" y="15.5" width="40" height="25.5" rx="4.5" fill="var(--yj-fm-folder-front)"/>` +
      `<path d="M7.5 17.2h33" stroke="rgba(255,255,255,0.34)" stroke-width="1.4" stroke-linecap="round"/>` +
      `<path d="M4 36.5v.5c0 2.2 1.8 4 4 4h32c2.2 0 4-1.8 4-4v-.5c0 1.8-1.5 3.2-3.4 3.2H7.4C5.5 39.7 4 38.3 4 36.5z" fill="rgba(0,0,0,0.1)"/>` +
      `</svg>`,
  )
}

// 差异化文件类型图标（纸张 + 折角 + 彩色类型角标）
function fileSvg(name, size = 44) {
  const { kind, badge } = fileKind(name)
  const colorVar =
    kind === 'md'
      ? 'var(--yj-fm-md)'
      : kind === 'code'
        ? 'var(--yj-fm-code)'
        : kind === 'json'
          ? 'var(--yj-fm-json)'
          : kind === 'img'
            ? 'var(--yj-fm-img)'
            : kind === 'pdf'
              ? 'var(--yj-fm-pdf)'
              : 'var(--yj-text-weak)'

  if (size <= 20) {
    const inner =
      kind === 'img'
        ? `<circle cx="8" cy="9.2" r="1.1" fill="${colorVar}"/><path d="M5.6 14.2l2.6-2.8 1.8 1.8 1.2-1.2 2.4 2.2z" fill="${colorVar}" opacity="0.82"/>`
        : `<path d="M6.8 10h6.4M6.8 12.6h4.6" stroke="${colorVar}" stroke-width="1.35" stroke-linecap="round"/>`
    return raw(
      `<svg class="yj-fm-svg is-file is-sm" viewBox="0 0 20 20" aria-hidden="true">` +
        `<path d="M4.2 3.2c0-.9.7-1.6 1.6-1.6h6l4 4v11.2c0 .9-.7 1.6-1.6 1.6H5.8c-.9 0-1.6-.7-1.6-1.6V3.2z" fill="var(--yj-fm-doc-bg)" stroke="var(--yj-fm-doc-stroke)" stroke-width="1.1"/>` +
        `<path d="M11.6 1.8v3.6c0 .4.3.7.7.7h3.3" fill="none" stroke="var(--yj-fm-doc-stroke)" stroke-width="1.1"/>` +
        inner +
        `</svg>`,
    )
  }

  // 44×44 大图标
  let body = ''
  if (kind === 'img') {
    body =
      `<rect x="13" y="16" width="22" height="15" rx="2.5" fill="color-mix(in srgb, ${colorVar} 14%, transparent)" stroke="${colorVar}" stroke-width="1.2"/>` +
      `<circle cx="19" cy="21" r="2" fill="${colorVar}"/>` +
      `<path d="M14.6 29.5l5.5-5.6 3.7 3.6 2.8-2.8 6.8 4.8H14.6z" fill="${colorVar}" opacity="0.78"/>`
  } else {
    body =
      `<path d="M14.5 18h14M14.5 22.5h18.5M14.5 27h12.5" stroke="var(--yj-text-weaker)" stroke-width="1.6" stroke-linecap="round" opacity="0.72"/>`
  }

  const pill = badge
    ? `<rect x="5" y="29.5" width="${Math.max(20, badge.length * 6.5 + 8)}" height="12.5" rx="3.5" fill="${colorVar}"/>` +
      `<text x="${5 + Math.max(20, badge.length * 6.5 + 8) / 2}" y="38.1" text-anchor="middle" fill="#ffffff" font-size="7.6" font-weight="700" font-family="var(--yj-font)">${badge}</text>`
    : ''

  return raw(
    `<svg class="yj-fm-svg is-file is-lg" viewBox="0 0 48 48" aria-hidden="true">` +
      `<path d="M10 7.5C10 5.6 11.6 4 13.5 4h15l9.5 9.5v27c0 1.9-1.6 3.5-3.5 3.5h-21c-1.9 0-3.5-1.6-3.5-3.5v-33z" fill="var(--yj-fm-doc-bg)" stroke="var(--yj-fm-doc-stroke)" stroke-width="1.35"/>` +
      `<path d="M28 4v7.5c0 1.4 1.1 2.5 2.5 2.5H38" fill="none" stroke="var(--yj-fm-doc-stroke)" stroke-width="1.35" stroke-linejoin="round"/>` +
      body +
      pill +
      `</svg>`,
  )
}

export function mountFiles(ctx) {
  const { bus, adapter, host } = ctx
  const d = createDisposer(ctx)
  d.style(css)
  const fs = createFakeFs()
  const ic = (name, cls) => raw(icon(name, cls))

  let cwd = PROJECT
  let hist = [PROJECT]
  let histIdx = 0
  let view = 'grid' // 默认图标视图
  let sortIdx = 0 // 0: name, 1: size, 2: time
  const hasShellSlot = typeof adapter.filesSlot === 'function'
  let sideCollapsed = hasShellSlot // 停靠在右侧卡片槽时默认收起内部目录树，给文件区最大空间
  let sideOverlay = false
  let selected = null
  let renaming = null
  let preview = null
  const expanded = new Set([PROJECT, `${PROJECT}/src`])
  const uploads = []

  const win = ctx.windows.create({
    key: 'files',
    title: '文件',
    iconName: 'folder',
    order: 0,
    dockWeight: 1.4,
    minW: 340,
    minH: 260,
    defaultRect: () => {
      const w = Math.min(680, Math.max(580, innerWidth - 700))
      return { w, h: Math.min(500, innerHeight - 240), x: Math.max(16, innerWidth - 84 - 580 - 16 - w), y: 60 }
    },
  })
  d.add(() => win.destroy())
  if (hasShellSlot) {
    win.state.docked = false
    win.el.classList.add('is-shell-docked')
  }

  let entry = null
  if (!hasShellSlot) {
    entry = h(
      'button',
      { class: 'yj-top-btn yj-fm-entry', type: 'button', 'data-yj-entry': 'files', 'data-tip': '文件面板' },
      ic('folder'),
      h('span', { class: 'yj-top-label' }, '文件'),
      h('span', { class: 'yj-fm-entry-slot', 'data-slot': 'presence:files-entry' }),
    )
    const topItem = ctx.topbar.register({ key: 'files', order: 10, el: entry })
    d.add(() => topItem.remove())
    d.listen(entry, 'click', () => win.toggle())
  }
  d.add(
    win.onChange(() => {
      entry?.classList.toggle('is-active', win.isVisible())
      bus.emit('files:state', { open: win.isVisible() })
      sendLocation()
    }),
  )
  if (hasShellSlot) {
    d.frame(() => {
      if (!win.isVisible()) return
      const slot = adapter.filesSlot()
      if (!slot) return
      const r = slot.getBoundingClientRect()
      win.el.classList.toggle('is-mobile-tab', host.mobile)
      if (r.width > 0 && r.height > 0) {
        win.place({ x: r.left, y: r.top, w: r.width, h: r.height })
      }
    })
  }

  const root = document.createElement('div')
  root.className = 'yj-fm'
  root.tabIndex = -1
  win.body.appendChild(root)

  const rel = (p) => p.replace(/^~\/?/, '')
  const sortMode = () => SORT_MODES[sortIdx]

  function sortedList(path) {
    const mode = sortMode().key
    const items = fs.list(path)
    return items.sort((a, b) => {
      if (a.dir !== b.dir) return a.dir ? -1 : 1
      if (mode === 'size') {
        const av = a.dir ? fs.count(`${path}/${a.name}`) : a.size || 0
        const bv = b.dir ? fs.count(`${path}/${b.name}`) : b.size || 0
        if (av !== bv) return bv - av
      } else if (mode === 'time') {
        const diff = timeRank(b.mtime) - timeRank(a.mtime)
        if (diff !== 0) return diff
      }
      return a.name.localeCompare(b.name, 'zh')
    })
  }

  function crumbs() {
    if (cwd === TRASH) {
      return [
        h('button', { class: 'yj-fm-crumb', type: 'button', dataset: { cd: PROJECT } }, ic('chevronRight', 'yj-flip'), '返回'),
        h('span', { class: 'yj-fm-crumb is-cur' }, '回收站'),
      ]
    }
    const parts = rel(cwd).split('/').filter(Boolean)
    let acc = HOME
    const out = [
      h(
        'button',
        { class: `yj-fm-crumb${parts.length ? '' : ' is-cur'}`, type: 'button', dataset: { cd: HOME }, 'data-tip': '主目录' },
        ic('home'),
      ),
    ]
    parts.forEach((p, i) => {
      acc += `/${p}`
      out.push(
        h('span', { class: 'yj-fm-sep' }, '/'),
        h('button', { class: `yj-fm-crumb${i === parts.length - 1 ? ' is-cur' : ''}`, type: 'button', dataset: { cd: acc } }, p),
      )
    })
    return out
  }

  function renderTreeNodes(path, depth = 0) {
    const dirs = fs.list(path).filter((e) => e.dir)
    const nodes = []
    for (const dir of dirs) {
      const p = `${path}/${dir.name}`
      const subDirs = fs.list(p).filter((e) => e.dir)
      const hasKids = subDirs.length > 0
      const isExp = expanded.has(p)
      const isCur = cwd === p
      nodes.push(
        h(
          'div',
          { class: `yj-fm-tree-item${isCur ? ' is-on' : ''}`, style: `--depth:${depth}` },
          hasKids
            ? h(
                'button',
                {
                  class: `yj-fm-tree-twisty${isExp ? ' is-open' : ''}`,
                  type: 'button',
                  'data-toggle-tree': p,
                  'aria-label': isExp ? '收起' : '展开',
                },
                ic('chevronRight'),
              )
            : h('span', { class: 'yj-fm-tree-twisty is-leaf' }),
          h(
            'button',
            { class: 'yj-fm-tree-btn', type: 'button', dataset: { cd: p } },
            folderSvg(18),
            h('span', { class: 'yj-fm-tree-label' }, dir.name),
            h('span', { class: 'yj-fm-tree-pr', 'data-slot': 'presence:files-row', 'data-path': p }),
          ),
        ),
      )
      if (hasKids && isExp) {
        nodes.push(...renderTreeNodes(p, depth + 1))
      }
    }
    return nodes
  }

  function renderSidebar() {
    const quick = [
      { label: '当前项目', path: PROJECT, iconName: 'folder', accent: true },
      { label: '主目录', path: HOME, iconName: 'home' },
      { label: '剪贴板', path: `${HOME}/剪贴板`, iconName: 'clipboard' },
      { label: '桌面', path: `${HOME}/桌面`, iconName: 'desktop' },
    ]
    const trashCount = fs.trash().length
    return h(
      'aside',
      { class: 'yj-fm-side' },
      h(
        'div',
        { class: 'yj-fm-side-sec is-quick' },
        h('div', { class: 'yj-fm-side-title' }, '快速访问'),
        quick.map((q) =>
          h(
            'button',
            { class: `yj-fm-nav-item${cwd === q.path ? ' is-on' : ''}`, type: 'button', dataset: { cd: q.path } },
            q.accent ? folderSvg(18) : ic(q.iconName),
            h('span', { class: 'yj-fm-nav-label' }, q.label),
          ),
        ),
      ),
      h(
        'div',
        { class: 'yj-fm-side-sec is-tree' },
        h('div', { class: 'yj-fm-side-title' }, '目录树'),
        h(
          'div',
          { class: 'yj-fm-tree' },
          h(
            'div',
            { class: `yj-fm-tree-item${cwd === PROJECT ? ' is-on' : ''}`, style: '--depth:0' },
            h(
              'button',
              {
                class: `yj-fm-tree-twisty${expanded.has(PROJECT) ? ' is-open' : ''}`,
                type: 'button',
                'data-toggle-tree': PROJECT,
              },
              ic('chevronRight'),
            ),
            h(
              'button',
              { class: 'yj-fm-tree-btn', type: 'button', dataset: { cd: PROJECT } },
              folderSvg(18),
              h('span', { class: 'yj-fm-tree-label' }, 'demo'),
              h('span', { class: 'yj-fm-tree-pr', 'data-slot': 'presence:files-row', 'data-path': PROJECT }),
            ),
          ),
          expanded.has(PROJECT) ? renderTreeNodes(PROJECT, 1) : null,
        ),
      ),
      h(
        'div',
        { class: 'yj-fm-side-foot' },
        h(
          'button',
          { class: `yj-fm-nav-item is-trash${cwd === TRASH ? ' is-on' : ''}`, type: 'button', 'data-cmd': 'trash' },
          ic('trash'),
          h('span', { class: 'yj-fm-nav-label' }, '回收站'),
          h('span', { class: 'yj-fm-count' }, trashCount),
        ),
      ),
    )
  }

  const ibtn = (act, iconName, tip) => h('button', { class: 'yj-btn yj-ibtn', type: 'button', 'data-act': act, 'data-tip': tip }, ic(iconName))

  function renderGrid() {
    if (cwd === TRASH) {
      const t = fs.trash()
      if (!t.length) return h('div', { class: 'yj-fm-empty' }, '回收站是空的')
      return h(
        'div',
        { class: 'yj-fm-grid' },
        t.map((e, i) =>
          h(
            'div',
            { class: `yj-fm-card is-trash-item${e.dir ? ' is-dir' : ''}` },
            h('div', { class: 'yj-fm-card-ic' }, e.dir ? folderSvg(44) : fileSvg(e.name, 44)),
            h('span', { class: 'yj-fm-card-name' }, e.name),
            h('span', { class: 'yj-fm-card-meta' }, `来自 ${rel(e.from)}`),
            h(
              'div',
              { class: 'yj-fm-trash-acts' },
              h('button', { class: 'yj-btn is-quiet', type: 'button', 'data-restore': i }, ic('restore'), '还原'),
              h('button', { class: 'yj-btn yj-ibtn', type: 'button', 'data-purge': i, 'data-tip': '彻底删除' }, ic('trash')),
            ),
          ),
        ),
      )
    }

    const list = sortedList(cwd)
    const up = uploads.filter((u) => u.dir === cwd)
    if (!list.length && !up.length) return h('div', { class: 'yj-fm-empty' }, '这个文件夹是空的')

    return h(
      'div',
      { class: 'yj-fm-grid' },
      up.map((u) =>
        h(
          'div',
          { class: 'yj-fm-card is-uploading', 'data-upload-name': u.name },
          h('div', { class: 'yj-fm-card-ic' }, fileSvg(u.name, 44)),
          h('span', { class: 'yj-fm-card-name' }, u.name),
          h('span', { class: 'yj-fm-progress' }, h('i', { style: `width:${Math.round(u.p * 100)}%` })),
          h('span', { class: 'yj-fm-card-meta yj-fm-up-pct' }, `上传中 ${Math.round(u.p * 100)}%`),
        ),
      ),
      list.map((e) => {
        const p = `${cwd}/${e.name}`
        const isRenaming = renaming === e.name
        let labelNode
        if (isRenaming) {
          labelNode = h('input', { class: 'yj-input yj-fm-rename' })
          labelNode.value = e.name
        } else {
          labelNode = h('span', { class: 'yj-fm-card-name' }, e.name)
        }
        const meta = e.dir ? `${fs.count(p)} 项` : fmtSize(e.size)
        return h(
          'div',
          {
            class: `yj-fm-card${e.dir ? ' is-dir' : ''}${selected === e.name ? ' is-sel' : ''}`,
            'data-name': e.name,
            'data-yj-file-path': p,
            draggable: !e.dir && !isRenaming ? 'true' : null,
          },
          h(
            'div',
            { class: 'yj-fm-card-acts' },
            e.dir ? null : ibtn('reference', 'at', '引用到输入框'),
            e.dir ? null : ibtn('download', 'download', '下载'),
            ibtn('rename', 'rename', '改名'),
            ibtn('delete', 'trash', '删除（移到回收站）'),
          ),
          h(
            'div',
            { class: 'yj-fm-card-ic' },
            e.dir ? folderSvg(44) : fileSvg(e.name, 44),
            e.dir ? h('span', { class: 'yj-fm-card-pr', 'data-slot': 'presence:files-row', 'data-path': p }) : null,
          ),
          labelNode,
          h('span', { class: 'yj-fm-card-meta' }, meta),
        )
      }),
    )
  }

  function renderList() {
    if (cwd === TRASH) {
      const t = fs.trash()
      return [
        h('div', { class: 'yj-fm-cols' }, h('span'), h('span', null, '名字'), h('span', null, '大小'), h('span', null, '修改时间'), h('span')),
        h(
          'div',
          { class: 'yj-fm-list' },
          !t.length
            ? h('div', { class: 'yj-fm-empty' }, '回收站是空的')
            : t.map((e, i) =>
                h(
                  'div',
                  { class: 'yj-fm-row' },
                  h('span', { class: 'yj-fm-ic' }, e.dir ? folderSvg(18) : fileSvg(e.name, 18)),
                  h('span', { class: 'yj-fm-name' }, h('span', null, e.name), h('span', { class: 'yj-fm-from' }, `来自 ${rel(e.from)}`)),
                  h('span', { class: 'yj-fm-size' }, e.dir ? '—' : fmtSize(e.size)),
                  h('span', { class: 'yj-fm-time' }, e.mtime),
                  h(
                    'span',
                    { class: 'yj-fm-acts is-on' },
                    h('button', { class: 'yj-btn is-quiet', type: 'button', 'data-restore': i }, ic('restore'), '还原'),
                    h('button', { class: 'yj-btn yj-ibtn', type: 'button', 'data-purge': i, 'data-tip': '彻底删除' }, ic('trash')),
                  ),
                ),
              ),
        ),
      ]
    }

    const list = sortedList(cwd)
    const up = uploads.filter((u) => u.dir === cwd)
    return [
      h('div', { class: 'yj-fm-cols' }, h('span'), h('span', null, '名字'), h('span', null, '大小'), h('span', null, '修改时间'), h('span')),
      h(
        'div',
        { class: 'yj-fm-list' },
        !list.length && !up.length
          ? h('div', { class: 'yj-fm-empty' }, '这个文件夹是空的')
          : [
              ...up.map((u) =>
                h(
                  'div',
                  { class: 'yj-fm-row is-uploading', 'data-upload-name': u.name },
                  h('span', { class: 'yj-fm-ic' }, fileSvg(u.name, 18)),
                  h('span', { class: 'yj-fm-name' }, h('span', null, u.name), h('span', { class: 'yj-fm-progress' }, h('i', { style: `width:${Math.round(u.p * 100)}%` }))),
                  h('span', { class: 'yj-fm-size' }, fmtSize(u.size)),
                  h('span', { class: 'yj-fm-time yj-fm-up-pct' }, `上传中 ${Math.round(u.p * 100)}%`),
                  h('span', { class: 'yj-fm-acts' }),
                ),
              ),
              ...list.map((e) => {
                const p = `${cwd}/${e.name}`
                let name
                if (renaming === e.name) {
                  name = h('input', { class: 'yj-input yj-fm-rename' })
                  name.value = e.name
                } else {
                  name = [
                    h('span', { class: 'yj-fm-label' }, e.name),
                    e.dir ? h('span', { 'data-slot': 'presence:files-row', 'data-path': p }) : null,
                  ]
                }
                return h(
                  'div',
                  {
                    class: `yj-fm-row${e.dir ? ' is-dir' : ''}${selected === e.name ? ' is-sel' : ''}`,
                    'data-name': e.name,
                    'data-yj-file-path': p,
                    draggable: !e.dir && renaming !== e.name ? 'true' : null,
                  },
                  h('span', { class: 'yj-fm-ic' }, e.dir ? folderSvg(18) : fileSvg(e.name, 18)),
                  h('span', { class: 'yj-fm-name' }, name),
                  h('span', { class: 'yj-fm-size' }, e.dir ? `${fs.count(p)} 项` : fmtSize(e.size)),
                  h('span', { class: 'yj-fm-time' }, e.mtime),
                  h(
                    'span',
                    { class: 'yj-fm-acts' },
                    e.dir ? null : ibtn('reference', 'at', '引用到输入框'),
                    e.dir ? null : ibtn('download', 'download', '下载'),
                    ibtn('rename', 'rename', '改名'),
                    ibtn('delete', 'trash', '删除（移到回收站）'),
                    h('button', { class: 'yj-btn yj-ibtn yj-fm-more', type: 'button', 'data-act': 'more', 'data-tip': '更多操作' }, '⋯'),
                  ),
                )
              }),
            ],
      ),
    ]
  }

  function renderPreview() {
    if (!preview) return null
    const data = previewContent(preview.path, preview.name, preview.entry)
    return h(
      'div',
      { class: 'yj-fm-preview' },
      h(
        'div',
        { class: 'yj-fm-pv-head' },
        fileSvg(preview.name, 18),
        h(
          'div',
          { class: 'yj-fm-pv-title' },
          h('b', null, preview.name),
          h('span', null, `${fmtSize(preview.entry?.size)} · ${preview.entry?.mtime || ''}`),
        ),
        h('button', { class: 'yj-btn is-primary yj-fm-pv-ref', type: 'button', 'data-cmd': 'pv-reference', 'data-tip': '插入 @文件 引用到输入框' }, ic('at'), '引用'),
        h('button', { class: 'yj-btn yj-fm-sec', type: 'button', 'data-cmd': 'pv-download' }, ic('download'), '下载'),
        h('button', { class: 'yj-btn yj-ibtn', type: 'button', 'data-cmd': 'pv-close', 'data-tip': '关闭预览 (Esc)' }, ic('close')),
      ),
      data.mode === 'visual'
        ? h(
            'div',
            { class: 'yj-fm-pv-visual' },
            h(
              'div',
              { class: `yj-fm-pv-card is-${data.kind}` },
              fileSvg(preview.name, 44),
              h('b', null, preview.name),
              h('span', null, data.meta),
              h('code', null, data.caption),
            ),
          )
        : h('pre', { class: 'yj-fm-pv-code' }, h('code', null, data.text)),
    )
  }

  function renderFooterContent() {
    const inTrash = cwd === TRASH
    const items = inTrash ? fs.trash() : fs.list(cwd)
    const dirCount = items.filter((x) => x.dir).length
    const fileCount = items.length - dirCount
    const summary = inTrash
      ? `${items.length} 项`
      : dirCount && fileCount
        ? `${dirCount} 个文件夹，${fileCount} 个文件 · 剩余 41.2 GB`
        : `${items.length} 项 · 剩余 41.2 GB`

    const selEntry = !inTrash && selected ? items.find((x) => x.name === selected) : null
    return [
      inTrash
        ? null
        : h(
            'button',
            { class: 'yj-btn is-quiet yj-fm-foot-trash', type: 'button', 'data-cmd': 'trash' },
            ic('trash'),
            '回收站',
            h('span', { class: 'yj-fm-count' }, fs.trash().length),
          ),
      selEntry
        ? h(
            'div',
            { class: 'yj-fm-selbar' },
            h('span', { class: 'yj-fm-selbar-name' }, `已选「${selEntry.name}」`),
            selEntry.dir
              ? null
              : h('button', { class: 'yj-btn is-quiet is-accent', type: 'button', 'data-sel-act': 'reference', 'data-tip': '插入 @文件 引用到输入框' }, h('span', { class: 'yj-fm-sel-ic' }, ic('at')), h('span', null, '引用')),
            h('button', { class: 'yj-btn is-quiet', type: 'button', 'data-sel-act': selEntry.dir ? 'open' : 'preview' }, h('span', { class: 'yj-fm-sel-ic' }, ic(selEntry.dir ? 'folder' : 'eye')), h('span', null, selEntry.dir ? '打开' : '预览')),
            selEntry.dir ? null : h('button', { class: 'yj-btn is-quiet', type: 'button', 'data-sel-act': 'download' }, h('span', { class: 'yj-fm-sel-ic' }, ic('download')), h('span', null, '下载')),
            h('button', { class: 'yj-btn is-quiet', type: 'button', 'data-sel-act': 'rename' }, h('span', { class: 'yj-fm-sel-ic' }, ic('rename')), h('span', null, '改名')),
            h('button', { class: 'yj-btn is-quiet is-danger', type: 'button', 'data-sel-act': 'delete' }, h('span', { class: 'yj-fm-sel-ic' }, ic('trash')), h('span', null, '删除')),
          )
        : null,
      h('span', { class: 'yj-fm-spacer' }),
      h('span', { class: 'yj-fm-summary' }, summary),
    ]
  }

  function syncSelectionDom() {
    for (const el of root.querySelectorAll('[data-name]')) {
      el.classList.toggle('is-sel', el.dataset.name === selected)
    }
    const foot = root.querySelector('.yj-fm-foot')
    if (foot) fill(foot, ...renderFooterContent())
  }

  function render() {
    const inTrash = cwd === TRASH
    const canBack = histIdx > 0
    const canForward = histIdx < hist.length - 1
    const canUp = cwd !== HOME && !inTrash
    const awayFromProject = cwd !== PROJECT

    root.classList.toggle('is-side-collapsed', sideCollapsed)
    root.classList.toggle('is-side-overlay', sideOverlay)

    fill(
      root,
      // Zone A — 导航栏
      h(
        'div',
        { class: 'yj-fm-nav' },
        h(
          'div',
          { class: 'yj-fm-hist' },
          h(
            'button',
            {
              class: `yj-btn yj-ibtn yj-fm-side-btn${!sideCollapsed || sideOverlay ? ' is-active' : ''}`,
              type: 'button',
              'data-cmd': 'toggle-sidebar',
              'data-tip': '切换侧边栏',
            },
            ic('sidebar'),
          ),
          h(
            'button',
            { class: `yj-btn yj-ibtn${canBack ? '' : ' is-disabled'}`, type: 'button', 'data-cmd': 'back', 'data-tip': '后退', disabled: !canBack },
            ic('back'),
          ),
          h(
            'button',
            {
              class: `yj-btn yj-ibtn yj-fm-fwd${canForward ? '' : ' is-disabled'}`,
              type: 'button',
              'data-cmd': 'forward',
              'data-tip': '前进',
              disabled: !canForward,
            },
            ic('chevronRight'),
          ),
          h(
            'button',
            { class: `yj-btn yj-ibtn${canUp ? '' : ' is-disabled'}`, type: 'button', 'data-cmd': 'up', 'data-tip': '上一级', disabled: !canUp },
            ic('arrowUp'),
          ),
        ),
        h(
          'div',
          { class: 'yj-fm-path-pill' },
          h('nav', { class: 'yj-fm-crumbs' }, crumbs()),
          h(
            'button',
            {
              class: `yj-btn yj-ibtn yj-fm-locate${awayFromProject ? ' is-away' : ''}`,
              type: 'button',
              'data-cmd': 'locate',
              'data-tip': `定位到当前项目（${rel(PROJECT)}）`,
            },
            ic('target'),
          ),
        ),
      ),
      // Zone B — 操作与视图工具栏
      h(
        'div',
        { class: 'yj-fm-tools' },
        inTrash
          ? [
              h('span', { class: 'yj-fm-note' }, '删除的文件在这里保留 30 天'),
              h('button', { class: 'yj-btn yj-fm-sec', type: 'button', 'data-cmd': 'locate' }, '返回项目'),
            ]
          : [
              h('button', { class: 'yj-btn is-primary yj-fm-cta', type: 'button', 'data-cmd': 'upload' }, ic('upload'), h('span', null, '上传')),
              h('button', { class: 'yj-btn yj-fm-sec', type: 'button', 'data-cmd': 'mkdir' }, ic('folderPlus'), h('span', null, '新建文件夹')),
            ],
        h('span', { class: 'yj-fm-spacer' }),
        h('span', { class: 'yj-fm-here', 'data-slot': 'presence:files-here', 'data-path': cwd }),
        h(
          'div',
          { class: 'yj-fm-seg', role: 'group', 'aria-label': '视图切换' },
          h(
            'button',
            { class: `yj-fm-seg-btn${view === 'grid' ? ' is-on' : ''}`, type: 'button', 'data-view': 'grid', 'data-tip': '图标视图' },
            ic('grid'),
          ),
          h(
            'button',
            { class: `yj-fm-seg-btn${view === 'list' ? ' is-on' : ''}`, type: 'button', 'data-view': 'list', 'data-tip': '列表视图' },
            ic('list'),
          ),
        ),
        h(
          'button',
          { class: 'yj-btn yj-fm-sort', type: 'button', 'data-cmd': 'sort', 'data-tip': `排序方式：${sortMode().label}（点击切换）` },
          ic('sort'),
          h('span', null, sortMode().label),
        ),
        h('button', { class: 'yj-btn yj-ibtn', type: 'button', 'data-cmd': 'refresh', 'data-tip': '刷新' }, ic('refresh')),
      ),
      // Zone C — 侧边栏 + 主内容区
      h(
        'div',
        { class: 'yj-fm-body' },
        renderSidebar(),
        h(
          'div',
          { class: 'yj-fm-main' },
          view === 'grid' ? renderGrid() : renderList(),
          inTrash ? null : h('div', { class: 'yj-fm-drop' }, ic('upload'), h('span', null, '把文件拖到这里上传到 ', h('b', null, cwd.split('/').pop() || '~'))),
          renderPreview(),
        ),
      ),
      // Zone D — 底部状态栏
      h('footer', { class: 'yj-fm-foot' }, ...renderFooterContent()),
      // 拖放蒙层 & Toast
      h('div', { class: 'yj-fm-dropover' }, h('div', null, ic('upload'), h('b', null, '松手上传'), h('span', null, `到 ${rel(cwd) || '~'}`))),
      h('div', { class: 'yj-fm-toast' }),
    )

    const inp = root.querySelector('.yj-fm-rename')
    if (inp) {
      inp.focus()
      inp.setSelectionRange(0, inp.value.replace(/\.[^.]+$/, '').length || inp.value.length)
    }
  }

  function expandAncestors(p) {
    if (!p.startsWith(PROJECT)) return
    let acc = PROJECT
    expanded.add(acc)
    const rest = p.slice(PROJECT.length).split('/').filter(Boolean)
    for (const seg of rest) {
      acc += `/${seg}`
      expanded.add(acc)
    }
  }

  function cd(p, pushHist = true) {
    if (!p) return
    if (p !== TRASH && !fs.exists(p)) return
    if (p === cwd && !preview) {
      sideOverlay = false
      root.classList.remove('is-side-overlay')
      return
    }
    cwd = p
    selected = null
    renaming = null
    preview = null
    sideOverlay = false
    expandAncestors(p)
    if (pushHist && hist[histIdx] !== p) {
      hist = hist.slice(0, histIdx + 1)
      hist.push(p)
      histIdx = hist.length - 1
    }
    render()
    sendLocation()
  }

  function openItem(name) {
    const e = fs.list(cwd).find((x) => x.name === name)
    if (!e) return
    if (e.dir) return cd(`${cwd}/${e.name}`)
    preview = { path: cwd, name: e.name, entry: e }
    selected = e.name
    render()
  }

  function deleteItem(name) {
    fs.remove(cwd, name)
    if (selected === name) selected = null
    if (preview?.name === name) preview = null
    render()
    toast(`已把 ${name} 移到回收站`, () => {
      fs.restore(0)
      render()
    })
  }

  function referenceItem(fullPath) {
    const res = adapter.referenceFile?.(fullPath)
    if (res?.ok) {
      toast(`已引用 @${res.refPath} 到输入框`)
    } else {
      toast('引用失败：当前页面未就绪')
    }
  }

  let toastTimer = 0
  function toast(text, undo) {
    const t = root.querySelector('.yj-fm-toast')
    if (!t) return
    fill(t, h('span', null, text), undo ? h('button', { class: 'yj-btn is-quiet', type: 'button', 'data-undo': true }, '撤销') : null)
    t.classList.add('is-on')
    t.onclick = (e) => {
      if (e.target.closest('[data-undo]')) {
        undo()
        t.classList.remove('is-on')
      }
    }
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => t.classList.remove('is-on'), 3600)
  }
  d.add(() => clearTimeout(toastTimer))

  function fakeUpload(names) {
    for (const name of names) {
      const u = { dir: cwd, name, size: 120_000 + Math.round(Math.random() * 900_000), p: 0 }
      uploads.push(u)
      const t0 = performance.now()
      const step = () => {
        if (!root.isConnected) return
        u.p = Math.min(1, (performance.now() - t0) / 2400)
        if (u.p >= 1) {
          const idx = uploads.indexOf(u)
          if (idx >= 0) uploads.splice(idx, 1)
          fs.add(u.dir, { name: u.name, dir: false, size: u.size, mtime: '刚刚' })
          render()
          toast(`已上传 ${u.name}`)
          return
        }
        const pct = Math.round(u.p * 100)
        for (const el of root.querySelectorAll('.is-uploading[data-upload-name]')) {
          if (el.dataset.uploadName !== u.name) continue
          const bar = el.querySelector('.yj-fm-progress i')
          if (bar) bar.style.width = `${pct}%`
          const txt = el.querySelector('.yj-fm-up-pct')
          if (txt) txt.textContent = `上传中 ${pct}%`
        }
        requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    }
    render()
  }

  function commitRename(inp = root.querySelector('.yj-fm-rename'), { cancel = false, rerender = true } = {}) {
    if (!renaming) return false
    if (!cancel && inp) {
      const v = inp.value.trim()
      if (v && v !== renaming) {
        fs.rename(cwd, renaming, v)
        if (selected === renaming) selected = v
      }
    }
    renaming = null
    if (rerender) render()
    return true
  }

  let pointerDownInRoot = false
  d.listen(root, 'pointerdown', (e) => {
    pointerDownInRoot = !e.target.closest?.('.yj-fm-rename')
  })
  d.listen(document, 'pointerdown', (e) => {
    if (renaming && !e.composedPath().includes(root)) commitRename()
  })
  d.listen(document, 'pointerup', () => {
    if (!pointerDownInRoot) return
    pointerDownInRoot = false
    if (renaming) {
      setTimeout(() => {
        if (renaming && !host.root.activeElement?.classList?.contains('yj-fm-rename')) commitRename()
      }, 0)
    }
  })
  d.listen(document, 'pointercancel', () => {
    pointerDownInRoot = false
  })
  d.listen(root, 'focusout', (e) => {
    if (!renaming || !e.target.classList?.contains('yj-fm-rename')) return
    if (!pointerDownInRoot) commitRename(e.target)
  })

  d.listen(root, 'click', (e) => {
    const t = e.target
    if (t.closest('.yj-fm-rename')) return
    const didCommitRename = renaming ? commitRename(root.querySelector('.yj-fm-rename'), { rerender: false }) : false

    const toggleTree = t.closest('[data-toggle-tree]')?.dataset.toggleTree
    if (toggleTree) {
      if (expanded.has(toggleTree)) expanded.delete(toggleTree)
      else expanded.add(toggleTree)
      return render()
    }

    const viewBtn = t.closest('[data-view]')?.dataset.view
    if (viewBtn) {
      if (viewBtn !== view || didCommitRename) {
        view = viewBtn
        render()
      }
      return
    }

    const cdTo = t.closest('[data-cd]')?.dataset.cd
    if (cdTo) {
      if (cdTo === cwd && didCommitRename) return render()
      return cd(cdTo)
    }

    const cmd = t.closest('[data-cmd]')?.dataset.cmd
    if (cmd === 'toggle-sidebar') {
      if (root.clientWidth < 540) {
        sideOverlay = !sideOverlay
      } else {
        sideCollapsed = !sideCollapsed
      }
      return render()
    }
    if (cmd === 'back') {
      if (histIdx > 0) {
        histIdx--
        cd(hist[histIdx], false)
      } else if (didCommitRename) render()
      return
    }
    if (cmd === 'forward') {
      if (histIdx < hist.length - 1) {
        histIdx++
        cd(hist[histIdx], false)
      } else if (didCommitRename) render()
      return
    }
    if (cmd === 'up') {
      if (cwd !== HOME && cwd !== TRASH) {
        const parent = cwd.slice(0, cwd.lastIndexOf('/')) || HOME
        cd(parent)
      } else if (didCommitRename) render()
      return
    }
    if (cmd === 'locate') {
      if (cwd === PROJECT && didCommitRename) return render()
      return cd(PROJECT)
    }
    if (cmd === 'trash') return cd(TRASH)
    if (cmd === 'sort') {
      sortIdx = (sortIdx + 1) % SORT_MODES.length
      return render()
    }
    if (cmd === 'refresh') {
      if (didCommitRename) render()
      const b = root.querySelector('[data-cmd="refresh"]')
      if (b) b.classList.add('is-spin')
      setTimeout(() => render(), 500)
      return
    }
    if (cmd === 'upload') {
      return fakeUpload([`截图 ${new Date().toLocaleTimeString('zh-CN', { hour12: false }).replace(/:/g, '.')}.png`])
    }
    if (cmd === 'mkdir') {
      let n = '新建文件夹'
      for (let i = 2; fs.list(cwd).some((x) => x.name === n); i++) n = `新建文件夹 ${i}`
      fs.add(cwd, { name: n, dir: true, mtime: '刚刚' })
      renaming = n
      selected = n
      return render()
    }
    if (cmd === 'pv-close') {
      preview = null
      return render()
    }
    if (cmd === 'pv-reference') {
      if (didCommitRename) render()
      if (preview) referenceItem(`${preview.path}/${preview.name}`)
      return
    }
    if (cmd === 'pv-download') {
      if (didCommitRename) render()
      if (preview) toast(`开始下载 ${preview.name}`)
      return
    }

    const selAct = t.closest('[data-sel-act]')?.dataset.selAct
    if (selAct && selected) {
      if (selAct === 'reference') {
        if (didCommitRename) render()
        return referenceItem(`${cwd}/${selected}`)
      }
      if (selAct === 'open' || selAct === 'preview') return openItem(selected)
      if (selAct === 'download') {
        if (didCommitRename) render()
        return toast(`开始下载 ${selected}`)
      }
      if (selAct === 'rename') {
        renaming = selected
        return render()
      }
      if (selAct === 'delete') return deleteItem(selected)
    }

    const ri = t.closest('[data-restore]')?.dataset.restore
    if (ri != null) {
      fs.restore(Number(ri))
      return render()
    }
    const pi = t.closest('[data-purge]')?.dataset.purge
    if (pi != null) {
      fs.purge(Number(pi))
      return render()
    }

    // 点主区域空白时关闭中屏侧边栏浮层或取消选中
    if (sideOverlay && t.closest('.yj-fm-main')) {
      sideOverlay = false
      root.classList.remove('is-side-overlay')
    }

    const item = t.closest('.yj-fm-card[data-name], .yj-fm-row[data-name]')
    if (!item) {
      const inBlankMain = t.closest('.yj-fm-grid') || t.closest('.yj-fm-list') || (t.closest('.yj-fm-main') && !t.closest('.yj-fm-drop, .yj-fm-preview'))
      const cleared = Boolean(selected && inBlankMain)
      if (cleared) selected = null
      if (didCommitRename) render()
      else if (cleared) syncSelectionDom()
      return
    }

    const name = item.dataset.name
    const act = t.closest('[data-act]')?.dataset.act
    if (act === 'reference') {
      if (didCommitRename) render()
      return referenceItem(`${cwd}/${name}`)
    }
    if (act === 'delete') return deleteItem(name)
    if (act === 'rename') {
      renaming = name
      selected = name
      return render()
    }
    if (act === 'download') {
      if (didCommitRename) render()
      return toast(`开始下载 ${name}`)
    }
    if (act === 'more') {
      selected = selected === name ? null : name
      return didCommitRename ? render() : syncSelectionDom()
    }

    // 手机触控：单击文件夹直接进入，单击文件选中
    if (host.mobile && item.classList.contains('is-dir')) {
      return cd(`${cwd}/${name}`)
    }

    // 桌面：单击选中（原地更新 DOM 以便 dblclick 稳定触发）
    selected = name
    if (didCommitRename) render()
    else syncSelectionDom()
  })

  d.listen(root, 'dblclick', (e) => {
    const t = e.target
    if (t.closest('[data-act], .yj-fm-rename, button')) return
    const item = t.closest('.yj-fm-card[data-name], .yj-fm-row[data-name]')
    if (!item) return
    openItem(item.dataset.name)
  })

  d.listen(root, 'keydown', (e) => {
    if (e.target.classList?.contains('yj-fm-rename')) {
      if (e.key === 'Enter') {
        commitRename(e.target)
      } else if (e.key === 'Escape') {
        commitRename(e.target, { cancel: true })
      }
      return
    }
    if (e.target.matches?.('input, textarea')) return
    if (e.key === 'Escape') {
      if (preview) {
        preview = null
        render()
      } else if (selected) {
        selected = null
        syncSelectionDom()
      }
    } else if (e.key === 'Enter' && selected && cwd !== TRASH) {
      e.preventDefault()
      openItem(selected)
    } else if (e.key === 'Backspace' && cwd !== HOME && cwd !== TRASH) {
      e.preventDefault()
      const parent = cwd.slice(0, cwd.lastIndexOf('/')) || HOME
      cd(parent)
    }
  })

  // 拖文件出去引用到 OpenCode 输入框（复用 OpenCode 2.4.4 原生 `file:` 拖放协议）
  d.listen(root, 'dragstart', (e) => {
    const item = e.target.closest?.('.yj-fm-card[data-yj-file-path]:not(.is-dir), .yj-fm-row[data-yj-file-path]:not(.is-dir)')
    if (!item || !e.dataTransfer) return
    const p = item.dataset.yjFilePath
    const refPath = adapter.formatFileRef?.(p) || p
    e.dataTransfer.setData('text/plain', `file:${refPath}`)
    e.dataTransfer.effectAllowed = 'copy'
  })

  // 拖文件进来上传
  let dragDepth = 0
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files')
  d.listen(root, 'dragenter', (e) => {
    if (!hasFiles(e) || cwd === TRASH) return
    e.preventDefault()
    dragDepth++
    root.classList.add('is-dragover')
  })
  d.listen(root, 'dragover', (e) => hasFiles(e) && e.preventDefault())
  d.listen(root, 'dragleave', () => {
    if (--dragDepth <= 0) {
      dragDepth = 0
      root.classList.remove('is-dragover')
    }
  })
  d.listen(root, 'drop', (e) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    dragDepth = 0
    root.classList.remove('is-dragover')
    const names = [...(e.dataTransfer?.files || [])].map((f) => f.name)
    if (names.length) fakeUpload(names)
  })

  function sendLocation() {
    const loc = win.isVisible() && cwd !== TRASH ? { kind: 'files', path: cwd } : { kind: 'session', sessionId: adapter.sessionId() }
    bus.emit('local:location', loc)
  }

  d.on('files:open', ({ path } = {}) => {
    if (path && fs.exists(path)) cd(path)
    win.open()
  })
  d.on('files:close', () => {
    if (win.isVisible()) win.close()
  })
  d.on('files:toggle', () => win.toggle())

  render()
  return { unmount: () => d.dispose(), win }
}
