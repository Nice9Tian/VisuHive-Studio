// Workspace App Shell Phase 6：
// - nav=rail 切换条目时保持左侧面板展开，仅手动关闭
// - 左侧面板 & 右侧停靠文件面板均支持 8px 拖拽调宽（持久化 + 透明遮罩防 iframe 抢事件 + 实时重排）
// - 全三工具统一右侧 56px 工具栏 + 停靠式 12px 圆角文件面板（PromptCut 上与 5 个工具互斥）
import './shell.css'
import { normalizeSameOriginPath } from '../config.js'
import { sessions, project } from '../replica/data.js'
import { colorStyle, initialOf } from '../overlay/core/palette.js'
import {
  DEFAULT_LOCALE,
  LOCALES,
  getLocale,
  joinList,
  switchLocale,
  syncPromptCutLocale,
  t,
} from '../i18n/index.js'
import {
  createInitialDraftsState,
  fetchPromptCutDrafts,
  applyDraftsSnapshot,
  planOpenDraft,
  buildPromptCutUrl,
} from './drafts.js'

const VALID_TOOLS = ['opencode', 'promptcut', 'canvas']
const VALID_NAVS = ['flat', 'rail']
const NAV_STORAGE_KEY = 'yj-shell-nav'
const LEFT_W_KEY = 'yj-shell-left-w'
const RIGHT_W_KEY = 'yj-shell-right-w'
const LEFT_MIN = 190
const LEFT_MAX = 380
const RIGHT_MIN = 220
const RIGHT_MAX = 420
const RIGHT_RAIL_W = 56
const PC_READY_TIMEOUT_MS = 8000

const ICONS = {
  opencode: '<path d="M2.5 3.6A1.3 1.3 0 0 1 3.8 2.3h8.4a1.3 1.3 0 0 1 1.3 1.3v6.2a1.3 1.3 0 0 1-1.3 1.3H6.5L3.6 13.7v-2.6h-.1a1 1 0 0 1-1-1z"/>',
  promptcut:
    '<rect x="2.1" y="3.1" width="11.8" height="9.8" rx="1.8"/><path d="M5.1 3.1v9.8M10.9 3.1v9.8M2.1 6.3h3M10.9 6.3h3M2.1 9.7h3M10.9 9.7h3"/>',
  canvas:
    '<path d="M3.2 2.4h6.3L12.8 5.7v7.9H3.2z"/><path d="M9.5 2.4v3.3h3.3"/><path d="M5.4 10.6l3.9-3.9 1.2 1.2-3.9 3.9-1.6.4z"/>',
  sun: '<circle cx="8" cy="8" r="3"/><path d="M8 1.6v1.5M8 12.9v1.5M1.6 8h1.5M12.9 8h1.5M3.5 3.5l1.1 1.1M11.4 11.4l1.1 1.1M3.5 12.5l1.1-1.1M11.4 4.6l1.1-1.1"/>',
  moon: '<path d="M12.8 10.2A5.2 5.2 0 0 1 5.8 3.2a5.4 5.4 0 1 0 7 7z"/>',
  globe: '<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2a9.2 9.2 0 0 1 0 12M8 2a9.2 9.2 0 0 0 0 12"/>',
  reload: '<path d="M13 8a5 5 0 1 1-1.3-3.4M13 2.8v2.6h-2.6"/>',
  ext: '<path d="M9.5 2.5h4v4M13.5 2.5L7.8 8.2M12 9v3.5a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1H7"/>',
  collapse: '<rect x="2" y="2.5" width="12" height="11" rx="1.8"/><path d="M6 2.5v11M10.5 6.3L8.7 8l1.8 1.7"/>',
  expand: '<rect x="2" y="2.5" width="12" height="11" rx="1.8"/><path d="M6 2.5v11M8.8 6.3L10.6 8l-1.8 1.7"/>',
  plus: '<path d="M8 3.5v9M3.5 8h9"/>',
  undo: '<path d="M4.2 6.5H10a3.2 3.2 0 1 1 0 6.4H7.2"/><path d="M6.4 4.2L4 6.5l2.4 2.3"/>',
  redo: '<path d="M11.8 6.5H6a3.2 3.2 0 1 0 0 6.4h2.8"/><path d="M9.6 4.2L12 6.5 9.6 8.8"/>',
  folder: '<path d="M2.2 4.5a1.2 1.2 0 0 1 1.2-1.2h3l1.3 1.4h4.9a1.2 1.2 0 0 1 1.2 1.2v5.8a1.2 1.2 0 0 1-1.2 1.2H3.4a1.2 1.2 0 0 1-1.2-1.2z"/>',
  mic: '<rect x="5.8" y="2.2" width="4.4" height="7" rx="2.2"/><path d="M3.8 7.8a4.2 4.2 0 0 0 8.4 0M8 12v2.2M5.8 14.2h4.4"/>',
  export: '<path d="M8 10V2.6M5.2 5.4L8 2.6l2.8 2.8M2.8 9.8v2.6a1 1 0 0 0 1 1h8.4a1 1 0 0 0 1-1V9.8"/>',
  sec_media: '<rect x="2.2" y="2.6" width="11.6" height="10.8" rx="1.8"/><circle cx="6" cy="6.2" r="1.2"/><path d="M2.6 11.4l3.3-3.1 2.4 2.2 2-1.8 3.1 2.7"/>',
  sec_anim: '<path d="M3 12.5c2.2 0 3.2-9 5.5-9s2.5 9 4.5 9"/><circle cx="3" cy="12.5" r="1"/><circle cx="13" cy="12.5" r="1"/>',
  sec_fx: '<path d="M8 2.2l1.2 3.4 3.4 1.2-3.4 1.2L8 11.4 6.8 8 3.4 6.8l3.4-1.2z"/><path d="M12.3 10.6l.6 1.7 1.7.6-1.7.6-.6 1.7-.6-1.7-1.7-.6 1.7-.6z"/>',
  sec_edit: '<path d="M3 4.5h10M3 8h10M3 11.5h10"/><circle cx="6" cy="4.5" r="1.3" fill="currentColor" stroke="none"/><circle cx="10.5" cy="8" r="1.3" fill="currentColor" stroke="none"/><circle cx="7.5" cy="11.5" r="1.3" fill="currentColor" stroke="none"/>',
  sec_sub: '<rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.6"/><path d="M4.6 8.2h4.2M10 8.2h1.4M4.6 10.4h2M7.8 10.4h3.6"/>',
  chat: '<path d="M2.5 3.6A1.3 1.3 0 0 1 3.8 2.3h8.4a1.3 1.3 0 0 1 1.3 1.3v6.2a1.3 1.3 0 0 1-1.3 1.3H6.5L3.6 13.7v-2.6h-.1a1 1 0 0 1-1-1z"/><path d="M5.5 5.8h5M5.5 8h3.2"/>',
  back: '<path d="M10.2 3.2L5.4 8l4.8 4.8"/>',
  chevRight: '<path d="M6 3.5L10.5 8 6 12.5"/>',
  close: '<path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/>',
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const svg = (name, cls = 'yj-rail-ic') => `<svg class="${cls}" viewBox="0 0 16 16" aria-hidden="true">${ICONS[name] || ICONS.sec_edit}</svg>`
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)))

const DEFAULT_PC_SECTIONS = [
  { id: 'library', label: t('pc.section.library'), icon: 'sec_media' },
  { id: 'animations', label: t('pc.section.animations'), icon: 'sec_anim' },
  { id: 'effects', label: t('pc.section.effects'), icon: 'sec_fx' },
  { id: 'edit', label: t('pc.section.edit'), icon: 'sec_edit' },
  { id: 'captions', label: t('pc.section.captions'), icon: 'sec_sub' },
]

const INITIAL_CANVASES = [
  {
    id: 'team-poster',
    name: t('canvas.seed.teamPoster.name'),
    subtitle: t('canvas.seed.teamPoster.sub'),
    refNote: t('canvas.seed.teamPoster.refNote'),
    refDraftId: 'seed-team',
    refDraftName: t('pc.seed.team'),
  },
  {
    id: 'product-arch',
    name: t('canvas.seed.productFlow.name'),
    subtitle: t('canvas.seed.productFlow.sub'),
    refNote: t('canvas.seed.productFlow.refNote'),
    refDraftId: 'seed-product',
    refDraftName: t('pc.seed.product'),
  },
]

function iconForSection(sec) {
  const id = String(sec.id || '').toLowerCase()
  const label = String(sec.label || '')
  const lower = label.toLowerCase()
  if (
    id.includes('media') ||
    id.includes('lib') ||
    id.includes('asset') ||
    id.includes('material') ||
    label.includes('素材') ||
    lower.includes('library') ||
    lower.includes('media') ||
    lower.includes('asset') ||
    label.includes('ライブラリ')
  ) return 'sec_media'
  if (
    id.includes('anim') ||
    id.includes('motion') ||
    label.includes('动画') ||
    lower.includes('anim') ||
    lower.includes('motion') ||
    label.includes('アニメ') ||
    label.includes('モーション')
  ) return 'sec_anim'
  if (
    id.includes('fx') ||
    id.includes('effect') ||
    id.includes('filter') ||
    label.includes('特效') ||
    lower.includes('effect') ||
    lower.includes('filter') ||
    label.includes('エフェクト')
  ) return 'sec_fx'
  if (
    id.includes('sub') ||
    id.includes('cap') ||
    id.includes('text') ||
    label.includes('字幕') ||
    lower.includes('caption') ||
    lower.includes('subtitle') ||
    label.includes('テロップ')
  ) return 'sec_sub'
  return 'sec_edit'
}

export const PROMPTCUT_EMBED = {
  basePath: '/promptcut/',
}

const readNum = (k, def, lo, hi) => {
  try {
    const n = Number(localStorage.getItem(k))
    return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n) : def
  } catch {
    return def
  }
}
const writeStore = (k, v) => {
  try {
    localStorage.setItem(k, String(v))
  } catch {}
}
const readStoredNav = () => {
  try {
    const v = localStorage.getItem(NAV_STORAGE_KEY)
    return VALID_NAVS.includes(v) ? v : null
  } catch {
    return null
  }
}

export function mountShell(root, { config = null, initialTool = 'opencode', initialNav = null, onToggleTheme } = {}) {
  const startTool = VALID_TOOLS.includes(initialTool) ? initialTool : 'opencode'
  const startNav = VALID_NAVS.includes(initialNav) ? initialNav : readStoredNav() || 'flat'
  const isLiveMode = config?.mock === false
  const promptcutBase = normalizeSameOriginPath(config?.promptcutBase, PROMPTCUT_EMBED.basePath, {
    trailingSlash: true,
  })

  const activeLocale = getLocale()
  const langOptionsHtml = LOCALES.map(
    (l) => `<option value="${esc(l.id)}"${l.id === activeLocale ? ' selected' : ''}>${esc(l.label)}</option>`,
  ).join('')

  root.innerHTML = `
  <div class="yj-shell" data-shell-tool="${startTool}" data-nav="${startNav}">
    <div class="yj-drag-shield" data-drag-shield></div>

    <!-- Full-width desktop top navigation bar -->
    <header class="yj-global-bar" data-shell-header>
      <div class="yj-bar-brand">
        <div class="yj-brand" title="${esc(t('app.brandTooltip'))}">YJ</div>
        <span class="yj-brand-title">${esc(t('app.brandTitle'))}</span>
        <span class="yj-brand-proj" data-brand-proj>${esc(isLiveMode ? 'OpenCode' : project.name)}</span>
        <button type="button" class="yj-tool-btn" data-nav-cycle title="${esc(t('shell.collapseSidebar'))}" aria-label="${esc(t('shell.toggleSidebarAria'))}">
          <span data-nav-icon>${svg(startNav === 'flat' ? 'collapse' : 'expand')}</span>
        </button>
      </div>

      <span class="yj-bar-sep"></span>

      <div class="yj-bar-context">
        <div class="yj-bar-ctx-group" data-ctx="promptcut">
          <span class="yj-tool-ic-badge">${svg('promptcut')}</span>
          <span class="yj-tool-name" data-pc-project-name>${esc(isLiveMode ? t('pc.title') : t('pc.seed.product'))}</span>
          <span class="yj-dirty-dot" data-pc-dirty title="${esc(t('pc.unsavedChanges'))}"></span>
          <span class="yj-bar-sep"></span>
          <button type="button" class="yj-tool-btn" data-pc-cmd="undo" title="${esc(t('common.undo'))}" disabled>${svg('undo', 'oc-i')}</button>
          <button type="button" class="yj-tool-btn" data-pc-cmd="redo" title="${esc(t('common.redo'))}" disabled>${svg('redo', 'oc-i')}</button>
          <span class="yj-tool-status" data-pc-status>
            <span class="yj-tool-dot"></span>
            <span data-pc-status-text>${esc(t('pc.connecting'))}</span>
          </span>
        </div>

        <div class="yj-bar-ctx-group" data-ctx="opencode">
          <span class="yj-tool-ic-badge">${svg('opencode')}</span>
          <span class="yj-tool-name" data-oc-bar-title>${esc(t('oc.session'))}</span>
          <span class="yj-tool-meta" data-oc-bar-meta></span>
        </div>

        <div class="yj-bar-ctx-group" data-ctx="canvas">
          <span class="yj-tool-ic-badge">${svg('canvas')}</span>
          <span class="yj-tool-name" data-canvas-bar-title>${esc(INITIAL_CANVASES[0].name)}</span>
          <span class="yj-tool-status"><span class="yj-tool-dot"></span><span>${esc(t('canvas.badge'))}</span></span>
        </div>
      </div>

      <div class="yj-bar-actions" data-shell-header-actions>
        <span class="yj-pc-bar-acts">
          <button type="button" class="yj-bar-pill" data-pc-cmd="openProjects" title="${esc(t('pc.openProjects'))}">
            ${svg('folder')}<span>${esc(t('pc.projects'))}</span>
          </button>
          <button type="button" class="yj-bar-pill" data-pc-cmd="openVoice" title="${esc(t('pc.openVoice'))}">
            ${svg('mic')}<span>${esc(t('pc.voice'))}</span>
          </button>
          <button type="button" class="yj-bar-pill is-primary" data-pc-cmd="openExport" title="${esc(t('pc.exportVideo'))}">
            ${svg('export')}<span>${esc(t('pc.exportVideo'))}</span>
          </button>
          <span class="yj-bar-sep"></span>
          <button type="button" class="yj-tool-btn" data-pc-reload title="${esc(t('pc.reload'))}">${svg('reload', 'oc-i')}</button>
          <button type="button" class="yj-tool-btn" data-pc-open title="${esc(t('pc.openNewTab'))}">${svg('ext', 'oc-i')}</button>
        </span>
        <span class="yj-bar-sep"></span>
        <label class="yj-lang-wrap" title="${esc(t('common.switchLanguage'))}">
          ${svg('globe', 'yj-lang-ic')}
          <select class="yj-lang-select" data-shell-lang aria-label="${esc(t('common.switchLanguage'))}">${langOptionsHtml}</select>
        </label>
        <button type="button" class="yj-tool-btn" data-shell-theme title="${esc(t('shell.toggleTheme'))}" aria-label="${esc(t('shell.toggleThemeAria'))}">
          <span data-theme-icon>${svg('moon')}</span>
        </button>
      </div>
    </header>

    <!-- Mobile top navigation bar -->
    <header class="yj-mob-topbar" data-mob-topbar>
      <div class="yj-mob-bar-list">
        <div class="yj-mob-list-brand">
          <div class="yj-brand">YJ</div>
          <span class="yj-brand-title">${esc(t('app.brandTitle'))}</span>
          <span class="yj-mob-list-tabname" data-mob-list-tabname>${esc(t('shell.mobileListTabPrefix', { tab: t('tab.opencode') }))}</span>
        </div>
        <div class="yj-mob-list-actions">
          <label class="yj-lang-mob-btn" title="${esc(t('common.switchLanguage'))}">
            ${svg('globe')}
            <select class="yj-lang-mob-select" data-shell-lang aria-label="${esc(t('common.switchLanguage'))}">${langOptionsHtml}</select>
          </label>
          <button type="button" class="yj-tool-btn" data-shell-theme title="${esc(t('shell.toggleTheme'))}" aria-label="${esc(t('shell.toggleThemeAria'))}">
            <span data-theme-icon>${svg('moon')}</span>
          </button>
          <button type="button" class="yj-tool-btn yj-mobile-chat-btn" data-mobile-chat-toggle title="${esc(t('shell.teamChat'))}" aria-label="${esc(t('shell.teamChat'))}">
            ${svg('chat')}
            <span class="yj-mobile-chat-badge" data-mobile-chat-badge hidden></span>
          </button>
          <button type="button" class="yj-mob-online-pill" data-mobile-online-trigger title="${esc(t('shell.viewOnlineMembers'))}">
            <span class="yj-mob-online-dot"></span>
            <span data-mob-online-count>4</span>
          </button>
        </div>
      </div>

      <div class="yj-mob-bar-detail">
        <button type="button" class="yj-mob-back-btn" data-mobile-back title="${esc(t('shell.backToList'))}" aria-label="${esc(t('shell.backToList'))}">
          ${svg('back')}
        </button>
        <button type="button" class="yj-mob-detail-center" data-mobile-online-trigger title="${esc(t('shell.viewOnlineMembers'))}">
          <span class="yj-mob-detail-title" data-mob-detail-title></span>
          <span class="yj-mob-detail-sub">
            <span class="yj-mob-online-dot"></span>
            <span data-mob-detail-sub>${esc(t('shell.onlineCount', { n: 4 }))}</span>
          </span>
        </button>
        <div class="yj-mob-detail-right">
          <button type="button" class="yj-mob-export-btn" data-pc-cmd="openExport" title="${esc(t('pc.exportVideo'))}">${esc(t('pc.export'))}</button>
          <button type="button" class="yj-mob-icon-40 yj-mobile-chat-btn" data-mobile-chat-toggle title="${esc(t('shell.teamChat'))}" aria-label="${esc(t('shell.teamChat'))}">
            ${svg('chat')}
            <span class="yj-mobile-chat-badge" data-mobile-chat-badge hidden></span>
          </button>
        </div>
      </div>
    </header>

    <!-- Mode 1: Flat multi-document sidebar (nav=flat) -->
    <aside class="yj-sidebar" data-yj-sidebar-flat aria-label="${esc(t('shell.sidebarAria'))}">
      <div class="yj-sb-scroll">
        <div class="yj-sb-section">
          <div class="yj-sb-sec-head">
            <span class="yj-sb-sec-label">${esc(t('tab.promptcut'))}</span>
            <button type="button" class="yj-sb-add-btn" data-create-draft title="${esc(t('shell.newEdit'))}">
              ${svg('plus')}<span>${esc(t('common.new'))}</span>
            </button>
          </div>
          <div class="yj-sb-list" data-flat-drafts></div>
        </div>

        <div class="yj-sb-divider"></div>

        <div class="yj-sb-section">
          <div class="yj-sb-sec-head">
            <span class="yj-sb-sec-label">${esc(t('tab.canvas'))}</span>
            <button type="button" class="yj-sb-add-btn" data-create-canvas title="${esc(t('shell.newCanvas'))}">
              ${svg('plus')}<span>${esc(t('common.new'))}</span>
            </button>
          </div>
          <div class="yj-sb-list" data-flat-canvases></div>
        </div>

        <div class="yj-sb-divider"></div>

        <div class="yj-sb-section">
          <div class="yj-sb-sec-head">
            <span class="yj-sb-sec-label">${esc(t('tab.opencode'))}</span>
            <button type="button" class="yj-sb-add-btn" data-new-session title="${esc(t('shell.newSession'))}">
              ${svg('plus')}<span>${esc(t('common.new'))}</span>
            </button>
          </div>
          <div class="yj-sb-list" data-flat-sessions></div>
        </div>
      </div>
    </aside>

    <!-- Mode 2: Compact icon rail (nav=rail) -->
    <nav class="yj-app-rail" aria-label="${esc(t('shell.appRailAria'))}">
      <div class="yj-rail-nav">
        <button type="button" class="yj-rail-btn" data-rail-cat="promptcut" title="${esc(t('shell.listEdits'))}">
          ${svg('promptcut')}
          <span class="yj-rail-label">${esc(t('tab.promptcut'))}</span>
        </button>
        <button type="button" class="yj-rail-btn" data-rail-cat="canvas" title="${esc(t('shell.listCanvases'))}">
          ${svg('canvas')}
          <span class="yj-rail-label">${esc(t('tab.canvas'))}</span>
        </button>
        <button type="button" class="yj-rail-btn" data-rail-cat="opencode" title="${esc(t('shell.listSessions'))}">
          ${svg('opencode')}
          <span class="yj-rail-label">${esc(t('tab.opencode'))}</span>
        </button>
      </div>
    </nav>

    <!-- Rail mode drawer -->
    <aside class="yj-rail-drawer" data-yj-sidebar-drawer aria-label="${esc(t('shell.drawerAria'))}">
      <div class="yj-rail-drawer-head">
        <span class="yj-rail-drawer-title" data-drawer-title>${esc(t('tab.opencode'))}</span>
        <div style="display:flex;gap:2px;">
          <button type="button" class="yj-tool-btn" data-nav-toggle="flat" title="${esc(t('shell.pinSidebar'))}">${svg('expand')}</button>
          <button type="button" class="yj-tool-btn" data-drawer-close title="${esc(t('shell.closePanel'))}">${svg('close')}</button>
        </div>
      </div>
      <div class="yj-rail-drawer-body" data-drawer-list></div>
      <div class="yj-rail-drawer-foot" data-drawer-foot></div>
    </aside>

    <!-- Resize handles -->
    <div class="yj-resize-handle yj-resize-left" data-left-resize></div>

    <div class="yj-right-files-slot" data-right-files-slot></div>
    <div class="yj-resize-handle yj-resize-right" data-right-resize></div>

    <!-- Global right 56px tool rail -->
    <aside class="yj-right-rail" data-right-rail aria-label="${esc(t('shell.rightRailAria'))}">
      <div class="yj-pc-sections-wrap" data-pc-right-sections></div>
      <button type="button" class="yj-pc-sec-btn" data-toggle-files title="${esc(t('shell.filesPanel'))}" aria-pressed="false">
        ${svg('folder')}
        <span class="yj-pc-sec-label">${esc(t('tab.files'))}</span>
        <span class="yj-files-badge" data-files-badge></span>
      </button>
    </aside>

    <!-- Center stage -->
    <div class="yj-stage">
      <section class="yj-view" data-view="opencode">
        <div id="oc-app"></div>
      </section>

      <section class="yj-view" data-view="promptcut">
        <div class="yj-pc-body">
          <div class="yj-pc-loading" data-pc-loading>
            <div class="yj-pc-spinner"></div>
            <div data-pc-loading-text>${esc(t('pc.loading'))}</div>
          </div>
          <iframe
            class="yj-pc-frame"
            data-pc-frame
            title="PromptCut"
            allow="clipboard-read; clipboard-write"
          ></iframe>
        </div>
      </section>

      <section class="yj-view" data-view="canvas">
        <div class="yj-canvas-body" data-canvas-body></div>
      </section>
    </div>

    <!-- Mobile list view -->
    <section class="yj-mobile-list-view" data-mobile-list-view aria-label="${esc(t('shell.mobileTabsAria'))}"></section>

    <!-- Mobile 4-tab bottom navigation bar -->
    <nav class="yj-mobile-tabbar" data-mobile-tabbar aria-label="${esc(t('shell.mobileTabsAria'))}">
      <button type="button" class="yj-mob-tab" data-mobile-tab="opencode">
        ${svg('opencode')}
        <span class="yj-mob-tab-label">${esc(t('tab.opencode'))}</span>
      </button>
      <button type="button" class="yj-mob-tab" data-mobile-tab="promptcut">
        ${svg('promptcut')}
        <span class="yj-mob-tab-label">${esc(t('tab.promptcut'))}</span>
      </button>
      <button type="button" class="yj-mob-tab" data-mobile-tab="canvas">
        ${svg('canvas')}
        <span class="yj-mob-tab-label">${esc(t('tab.canvas'))}</span>
      </button>
      <button type="button" class="yj-mob-tab" data-mobile-tab="files">
        ${svg('folder')}
        <span class="yj-mob-tab-label">${esc(t('tab.files'))}</span>
        <span class="yj-files-badge" data-files-badge-mobile></span>
      </button>
    </nav>
  </div>`

  const shellEl = root.querySelector('.yj-shell')
  const brandProjEl = root.querySelector('[data-brand-proj]')
  const globalHeader = root.querySelector('[data-shell-header]')
  const globalHeaderActions = root.querySelector('[data-shell-header-actions]')
  const navCycleBtn = root.querySelector('[data-nav-cycle]')
  const navIconEl = root.querySelector('[data-nav-icon]')
  const flatSidebar = root.querySelector('[data-yj-sidebar-flat]')
  const railDrawer = root.querySelector('[data-yj-sidebar-drawer]')
  const flatDraftsEl = root.querySelector('[data-flat-drafts]')
  const flatCanvasesEl = root.querySelector('[data-flat-canvases]')
  const flatSessionsEl = root.querySelector('[data-flat-sessions]')
  const drawerTitleEl = root.querySelector('[data-drawer-title]')
  const drawerListEl = root.querySelector('[data-drawer-list]')
  const drawerFootEl = root.querySelector('[data-drawer-foot]')
  const railCatBtns = [...root.querySelectorAll('.yj-rail-btn[data-rail-cat]')]
  const views = new Map([...root.querySelectorAll('.yj-view[data-view]')].map((el) => [el.dataset.view, el]))
  const themeBtns = [...root.querySelectorAll('[data-shell-theme]')]
  const pcFrame = root.querySelector('[data-pc-frame]')
  const pcLoading = root.querySelector('[data-pc-loading]')
  const pcStatus = root.querySelector('[data-pc-status]')
  const pcStatusText = root.querySelector('[data-pc-status-text]')
  const pcReload = root.querySelector('[data-pc-reload]')
  const pcOpen = root.querySelector('[data-pc-open]')
  const pcProjectName = root.querySelector('[data-pc-project-name]')
  const pcDirty = root.querySelector('[data-pc-dirty]')
  const pcUndoBtn = root.querySelector('[data-pc-cmd="undo"]')
  const pcRedoBtn = root.querySelector('[data-pc-cmd="redo"]')
  const pcSectionsWrap = root.querySelector('[data-pc-right-sections]')
  const filesToggleBtn = root.querySelector('[data-toggle-files]')
  const filesBadgeEl = root.querySelector('[data-files-badge]')
  const rightFilesSlot = root.querySelector('[data-right-files-slot]')
  const leftResizeHandle = root.querySelector('[data-left-resize]')
  const rightResizeHandle = root.querySelector('[data-right-resize]')
  const ocBarTitle = root.querySelector('[data-oc-bar-title]')
  const ocBarMeta = root.querySelector('[data-oc-bar-meta]')
  const canvasBarTitle = root.querySelector('[data-canvas-bar-title]')
  const canvasBody = root.querySelector('[data-canvas-body]')
  const mobileChatBtns = [...root.querySelectorAll('[data-mobile-chat-toggle]')]
  const mobileChatBadges = [...root.querySelectorAll('[data-mobile-chat-badge]')]
  const mobileFilesBadge = root.querySelector('[data-files-badge-mobile]')
  const mobileTabBtns = [...root.querySelectorAll('[data-mobile-tab]')]
  const mobileListView = root.querySelector('[data-mobile-list-view]')
  const mobListTabname = root.querySelector('[data-mob-list-tabname]')
  const mobOnlineCount = root.querySelector('[data-mob-online-count]')
  const mobDetailTitle = root.querySelector('[data-mob-detail-title]')
  const mobDetailSub = root.querySelector('[data-mob-detail-sub]')

  const mobileMq = matchMedia('(max-width: 760px)')
  const urlParams = new URLSearchParams(location.search)
  const isMobile = () => urlParams.get('mobile') === '1' || mobileMq.matches

  // 移动端每个 Tab 独立记忆列表/详情状态（默认从列表开始；传 ?view=detail 可直达详情）
  const initViewMode = urlParams.get('view') === 'detail' ? 'detail' : 'list'
  const mobileViewState = {
    opencode: initViewMode,
    promptcut: initViewMode,
    canvas: initViewMode,
  }
  let presenceSummary = { total: 4, hereNames: [] }

  let activeTool = startTool
  let navMode = startNav
  let drawerCat = null // 'promptcut' | 'canvas' | 'opencode' | null
  let leftPanelW = readNum(LEFT_W_KEY, 240, LEFT_MIN, LEFT_MAX)
  let rightPanelW = readNum(RIGHT_W_KEY, 320, RIGHT_MIN, RIGHT_MAX)
  let filesOpen = false
  let pcLoadedMobile = null
  let overlayCtx = null
  let pcMounted = false
  let pcReady = false
  let pcReadyTimer = null
  let pcLoadSeq = 0
  let pendingPcMessages = []
  let pendingDraftName = null
  const listeners = new Set()

  const canvases = INITIAL_CANVASES.map((c) => ({ ...c }))
  let activeCanvasId = canvases[0].id
  let untitledCanvasSeq = 1

  const initDrafts = createInitialDraftsState(isLiveMode)
  const pcState = {
    sections: DEFAULT_PC_SECTIONS,
    activeSection: null,
    drawerOpen: false,
    projectName: initDrafts.projectName,
    dirty: false,
    canUndo: false,
    canRedo: false,
    drafts: initDrafts.drafts,
    activeDraftId: initDrafts.activeDraftId,
    draftsLoading: initDrafts.draftsLoading,
    draftsError: initDrafts.draftsError,
    upperHeight: null,
  }
  let untitledDraftSeq = 1
  let draftsFetchSeq = 0
  let draftsFetchController = null

  let liveSessionsEnabled = isLiveMode
  let liveSessions = []
  let liveActiveSessionId = null
  let liveSessionsLoading = isLiveMode
  let liveSessionsError = null
  let liveProjectLabel = ''
  let openCodeHandlers = {
    onSelectSession: null,
    onNewSession: null,
    onReload: null,
    onEnsureMounted: null,
  }
  let deferringOpenCodeMount = false

  function maybeEnsureOpenCodeMounted() {
    if (deferringOpenCodeMount) return
    if (activeTool === 'opencode' && (!isMobile() || (!filesOpen && mobileViewState.opencode !== 'list'))) {
      openCodeHandlers.onEnsureMounted?.()
    }
  }

  const activeSessions = () => (liveSessionsEnabled ? liveSessions : sessions)
  const formatSessionMeta = (s) => {
    if (!s) return ''
    const count =
      typeof s.messageCount === 'number'
        ? s.messageCount
        : Array.isArray(s.messages)
          ? s.messages.length
          : null
    const parts = []
    if (count != null) parts.push(t('shell.messageCount', { n: count }))
    if (s.updated) parts.push(s.updated)
    return parts.join(' · ')
  }

  const currentScheme = () => (document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light')
  const currentSessionId = () => {
    if (liveSessionsEnabled) return liveActiveSessionId || liveSessions[0]?.id || null
    return (location.hash.match(/^#\/session\/(\w+)/) || [])[1] || sessions[0]?.id || 'A'
  }
  const currentLeftInset = () => {
    if (isMobile()) return 0
    if (navMode === 'flat') return 8 + leftPanelW
    return drawerCat ? 56 + leftPanelW : 56
  }
  const currentRightInset = () => {
    if (isMobile()) return 0
    return filesOpen ? RIGHT_RAIL_W + rightPanelW : RIGHT_RAIL_W
  }

  function buildPromptCutSrc(scheme) {
    const locale = getLocale() || DEFAULT_LOCALE
    syncPromptCutLocale(locale)
    return buildPromptCutUrl(promptcutBase, {
      baseHref: location.href,
      search: location.search,
      mobile: isMobile(),
      leftInset: currentLeftInset(),
      rightInset: currentRightInset(),
      theme: scheme,
      locale,
    })
  }

  function postToPromptCut(payload, { queueIfNotReady = false } = {}) {
    if (!pcMounted || !pcFrame.contentWindow) {
      if (queueIfNotReady) pendingPcMessages.push(payload)
      return
    }
    if (queueIfNotReady && !pcReady) {
      pendingPcMessages.push(payload)
      return
    }
    try {
      pcFrame.contentWindow.postMessage(payload, location.origin)
    } catch {}
  }

  function flushPendingPcMessages() {
    if (!pcReady || !pendingPcMessages.length) return
    const q = pendingPcMessages
    pendingPcMessages = []
    for (const msg of q) postToPromptCut(msg)
  }

  function postInsetsToPromptCut() {
    postToPromptCut({ type: 'promptcut:setInsets', left: currentLeftInset(), right: currentRightInset() })
  }

  function postThemeToPromptCut(scheme) {
    postToPromptCut({ type: 'promptcut:setTheme', theme: scheme })
    postToPromptCut({ type: 'yj-studio:theme', theme: scheme })
  }

  function applyUpperHeight(px) {
    if (!Number.isFinite(px) || px < 160) return
    pcState.upperHeight = Math.round(px)
    shellEl.style.setProperty('--shell-pc-upper-h', `${pcState.upperHeight}px`)
  }

  function syncThemeUI(scheme = currentScheme()) {
    const ic = svg(scheme === 'dark' ? 'sun' : 'moon')
    for (const btn of themeBtns) {
      const icEl = btn.querySelector('[data-theme-icon]')
      if (icEl) icEl.innerHTML = ic
      btn.title = scheme === 'dark' ? t('shell.switchToLight') : t('shell.switchToDark')
    }
    postThemeToPromptCut(scheme)
  }

  function syncOpenCodeBar() {
    const list = activeSessions()
    const sid = currentSessionId()
    const s = list.find((x) => x.id === sid) || list[0]
    if (s) {
      ocBarTitle.textContent = s.title
      ocBarMeta.textContent = formatSessionMeta(s)
      return
    }
    if (liveSessionsEnabled) {
      if (liveSessionsError) {
        ocBarTitle.textContent = t('oc.notConnected')
        ocBarMeta.textContent = ''
      } else if (liveSessionsLoading) {
        ocBarTitle.textContent = t('oc.loadingSessions')
        ocBarMeta.textContent = ''
      } else {
        ocBarTitle.textContent = t('oc.noSessions')
        ocBarMeta.textContent = ''
      }
    }
  }

  const TAB_LABELS = {
    opencode: t('tab.opencode'),
    promptcut: t('tab.promptcut'),
    canvas: t('tab.canvas'),
    files: t('tab.files'),
  }

  function renderMobileHeader() {
    const curTab = filesOpen ? 'files' : activeTool
    const mode = filesOpen ? 'list' : mobileViewState[activeTool] || 'list'
    shellEl.dataset.mobileMode = mode
    if (mobListTabname) mobListTabname.textContent = t('shell.mobileListTabPrefix', { tab: TAB_LABELS[curTab] || t('tab.opencode') })
    if (mobOnlineCount) mobOnlineCount.textContent = String(presenceSummary.total || 1)

    let title = ''
    if (activeTool === 'promptcut') title = pcState.projectName || (isLiveMode ? t('pc.title') : t('pc.seed.product'))
    else if (activeTool === 'canvas') title = (canvases.find((x) => x.id === activeCanvasId) || canvases[0]).name
    else {
      const list = activeSessions()
      title = (list.find((x) => x.id === currentSessionId()) || list[0])?.title || t('tab.opencode')
    }
    if (mobDetailTitle) mobDetailTitle.textContent = title

    const totalTxt = t('shell.onlineCount', { n: presenceSummary.total || 1 })
    const hereTxt =
      activeTool === 'opencode' && presenceSummary.hereNames?.length
        ? ` · ${t('shell.alsoViewing', { names: joinList(presenceSummary.hereNames.slice(0, 2)) })}`
        : ''
    if (mobDetailSub) mobDetailSub.textContent = `${totalTxt}${hereTxt}`
  }

  function renderMobileListView() {
    if (!mobileListView || !isMobile()) return
    if (filesOpen || mobileViewState[activeTool] !== 'list') return
    if (activeTool === 'promptcut') {
      const rowsHtml = pcState.drafts.length
        ? pcState.drafts
            .map((d) => {
              const active = pcState.activeDraftId === d.id
              return `<button type="button" class="yj-mob-row${active ? ' is-active' : ''}" data-open-draft="${esc(d.id)}" data-draft-name="${esc(d.name)}">
                <span class="yj-mob-row-ic">${svg('promptcut')}</span>
                <span class="yj-mob-row-body">
                  <span class="yj-mob-row-title">${esc(d.name)}</span>
                  <span class="yj-mob-row-sub">${esc(t('shell.promptCutEditSub'))}</span>
                </span>
                <span class="yj-mob-row-right">
                  ${d.clipCount ? `<span class="yj-mob-row-pill">${esc(t('shell.clipCount', { n: d.clipCount }))}</span>` : ''}
                  ${svg('chevRight', 'yj-rail-ic yj-mob-chev')}
                </span>
              </button>`
            })
            .join('')
        : isLiveMode
          ? pcState.draftsError
            ? `<div class="yj-mob-empty" data-pc-drafts-empty="error"><span>${esc(t('pc.notConnected'))}</span><button type="button" class="yj-mob-retry-btn" data-pc-drafts-reload>${esc(t('common.retry'))}</button></div>`
            : pcState.draftsLoading
              ? `<div class="yj-mob-empty" data-pc-drafts-empty="loading"><span>${esc(t('pc.loading'))}</span></div>`
              : `<div class="yj-mob-empty" data-pc-drafts-empty="empty"><span>${esc(t('pc.empty'))}</span><button type="button" class="yj-mob-retry-btn" data-create-draft>+ ${esc(t('common.new'))}</button></div>`
          : ''
      mobileListView.innerHTML = `
        <div class="yj-mob-list-head">
          <span class="yj-mob-list-heading">${esc(t('shell.mobileListHeadingEdits'))}</span>
          <button type="button" class="yj-mob-list-create" data-create-draft>${svg('plus')}<span>${esc(t('shell.newEdit'))}</span></button>
        </div>
        <div class="yj-mob-card-list">
          ${rowsHtml}
        </div>`
    } else if (activeTool === 'canvas') {
      mobileListView.innerHTML = `
        <div class="yj-mob-list-head">
          <span class="yj-mob-list-heading">${esc(t('shell.mobileListHeadingCanvases'))}</span>
          <button type="button" class="yj-mob-list-create" data-create-canvas>${svg('plus')}<span>${esc(t('shell.newCanvas'))}</span></button>
        </div>
        <div class="yj-mob-card-list">
          ${canvases
            .map((c) => {
              const active = activeCanvasId === c.id
              return `<button type="button" class="yj-mob-row${active ? ' is-active' : ''}" data-open-canvas="${esc(c.id)}">
                <span class="yj-mob-row-ic">${svg('canvas')}</span>
                <span class="yj-mob-row-body">
                  <span class="yj-mob-row-title">${esc(c.name)}</span>
                  <span class="yj-mob-row-sub">${esc(c.refNote || c.subtitle)}</span>
                </span>
                <span class="yj-mob-row-right">${svg('chevRight', 'yj-rail-ic yj-mob-chev')}</span>
              </button>`
            })
            .join('')}
        </div>`
    } else {
      const list = activeSessions()
      const sid = currentSessionId()
      const rowsHtml = list.length
        ? list
            .map((s) => {
              const peers = overlayCtx?.store?.inSession?.(s.id) || []
              const avs = peers.length
                ? `<span class="yj-mob-row-avs">${peers
                    .slice(0, 3)
                    .map((p) => `<span class="yj-mob-av" style="${colorStyle(p.colorIdx)}" title="${esc(p.name)}">${esc(initialOf(p.name))}</span>`)
                    .join('')}</span>`
                : ''
              const sub = formatSessionMeta(s) || t('shell.openCodeSessionSub')
              const inner = `
                <span class="yj-mob-row-ic">${svg('opencode')}</span>
                <span class="yj-mob-row-body">
                  <span class="yj-mob-row-title">${esc(s.title)}</span>
                  <span class="yj-mob-row-sub">${esc(sub)}</span>
                </span>
                <span class="yj-mob-row-right">
                  ${avs}
                  ${svg('chevRight', 'yj-rail-ic yj-mob-chev')}
                </span>`
              if (liveSessionsEnabled) {
                return `<button type="button" class="yj-mob-row${s.id === sid ? ' is-active' : ''}" data-oc-session-item="${esc(s.id)}">${inner}</button>`
              }
              return `<a class="yj-mob-row${s.id === sid ? ' is-active' : ''}" href="#/session/${esc(s.id)}" data-oc-session-item="${esc(s.id)}">${inner}</a>`
            })
            .join('')
        : `<div class="yj-mob-empty"><span>${esc(liveSessionsError ? t('oc.serviceOffline') : liveSessionsLoading ? t('oc.loadingSessions') : t('oc.noSessions'))}</span>${
            liveSessionsError && openCodeHandlers.onReload
              ? `<button type="button" class="yj-mob-retry-btn" data-oc-reload>${esc(t('common.retry'))}</button>`
              : ''
          }</div>`
      mobileListView.innerHTML = `
        <div class="yj-mob-list-head">
          <span class="yj-mob-list-heading">${esc(t('shell.mobileListHeadingSessions'))}</span>
          <button type="button" class="yj-mob-list-create" data-new-session>${svg('plus')}<span>${esc(t('shell.newSession'))}</span></button>
        </div>
        <div class="yj-mob-card-list">
          ${rowsHtml}
        </div>`
    }
  }

  function syncMobileTabs() {
    const mobile = isMobile()
    shellEl.toggleAttribute('data-mobile', mobile)
    if (mobile) shellEl.dataset.mobile = '1'
    else delete shellEl.dataset.mobile
    shellEl.classList.toggle('is-mobile-files', mobile && filesOpen)
    const curTab = mobile && filesOpen ? 'files' : activeTool
    for (const btn of mobileTabBtns) {
      btn.classList.toggle('is-active', btn.dataset.mobileTab === curTab)
    }
    if (mobile) {
      renderMobileHeader()
      renderMobileListView()
    }
    if (pcMounted && pcLoadedMobile !== null && pcLoadedMobile !== mobile) {
      ensurePromptCutLoaded(true)
    }
  }

  function syncLayoutVars() {
    const leftInset = currentLeftInset()
    const rightInset = currentRightInset()
    document.documentElement.style.setProperty('--shell-sidebar-w', `${leftPanelW}px`)
    document.documentElement.style.setProperty('--shell-right-panel-w', `${rightPanelW}px`)
    document.documentElement.style.setProperty('--shell-left-w', `${leftInset + 8}px`)
    document.documentElement.style.setProperty('--shell-right-w', `${rightInset + 8}px`)
    navIconEl.innerHTML = svg(navMode === 'flat' ? 'collapse' : 'expand')
    navCycleBtn.title = navMode === 'flat' ? t('shell.collapseToRail') : t('shell.expandFlatSidebar')
    syncMobileTabs()
    maybeEnsureOpenCodeMounted()
    postInsetsToPromptCut()
  }

  function setFilesOpenUI(open) {
    filesOpen = !!open
    shellEl.classList.toggle('is-files-open', filesOpen)
    filesToggleBtn.classList.toggle('is-active', filesOpen)
    filesToggleBtn.setAttribute('aria-pressed', String(filesOpen))
    if (filesOpen && activeTool === 'promptcut' && !isMobile()) {
      // 在桌面端 PromptCut 上打开文件面板时，收起 PromptCut 内部抽屉，保持右侧单面板整洁
      pcState.drawerOpen = false
      postToPromptCut({ type: 'promptcut:setSection', section: null })
      renderRightRail()
    }
    syncLayoutVars()
  }

  function syncFilesBadge() {
    if (!overlayCtx) return
    const inFiles = overlayCtx.store.inFiles()
    const targets = [filesBadgeEl, mobileFilesBadge].filter(Boolean)
    if (!inFiles.length) {
      for (const el of targets) {
        el.classList.remove('is-on')
        el.textContent = ''
        el.removeAttribute('style')
      }
      return
    }
    const p = inFiles[0]
    const txt = inFiles.length > 1 ? `${initialOf(p.name)}+` : initialOf(p.name)
    for (const el of targets) {
      el.classList.add('is-on')
      el.setAttribute('style', colorStyle(p.colorIdx))
      el.textContent = txt
    }
    filesToggleBtn.title = t('shell.filesPanelViewing', { names: joinList(inFiles.map((x) => x.name)) })
  }

  function renderDraftItemsHtml() {
    if (isLiveMode && !pcState.drafts.length) {
      if (pcState.draftsError) {
        return `<div class="yj-sb-empty" data-pc-drafts-empty="error"><span>${esc(t('pc.notConnected'))}</span><button type="button" class="yj-sb-retry-btn" data-pc-drafts-reload>${esc(t('common.retry'))}</button></div>`
      }
      if (pcState.draftsLoading) {
        return `<div class="yj-sb-empty" data-pc-drafts-empty="loading"><span>${esc(t('pc.loading'))}</span></div>`
      }
      return `<div class="yj-sb-empty" data-pc-drafts-empty="empty"><span>${esc(t('pc.empty'))}</span><button type="button" class="yj-sb-retry-btn" data-create-draft>+ ${esc(t('common.new'))}</button></div>`
    }
    return pcState.drafts
      .map((d) => {
        const active = activeTool === 'promptcut' && pcState.activeDraftId === d.id
        const meta = d.clipCount ? `${d.clipCount}` : ''
        return `<button type="button" class="yj-sb-item${active ? ' is-active' : ''}" data-open-draft="${esc(d.id)}" data-draft-name="${esc(d.name)}" title="${esc(d.name)}">
          ${svg('promptcut')}
          <span class="yj-sb-item-title">${esc(d.name)}</span>
          ${meta ? `<span class="yj-sb-item-meta">${meta}</span>` : ''}
        </button>`
      })
      .join('')
  }

  function renderCanvasItemsHtml() {
    return canvases
      .map((c) => {
        const active = activeTool === 'canvas' && activeCanvasId === c.id
        return `<button type="button" class="yj-sb-item${active ? ' is-active' : ''}" data-open-canvas="${esc(c.id)}" title="${esc(c.name)}">
          ${svg('canvas')}
          <span class="yj-sb-item-title">${esc(c.name)}</span>
        </button>`
      })
      .join('')
  }

  function renderSessionItemsHtml() {
    const list = activeSessions()
    const sid = currentSessionId()
    const isOc = activeTool === 'opencode'
    if (liveSessionsEnabled && !list.length) {
      const msg = liveSessionsError ? t('oc.notConnected') : liveSessionsLoading ? t('oc.loadingSessions') : t('oc.noSessions')
      const retry =
        liveSessionsError && openCodeHandlers.onReload
          ? `<button type="button" class="yj-sb-retry-btn" data-oc-reload>${esc(t('common.retry'))}</button>`
          : ''
      return `<div class="yj-sb-empty" data-oc-empty><span>${esc(msg)}</span>${retry}</div>`
    }
    return list
      .map((s) => {
        const active = isOc && s.id === sid
        if (liveSessionsEnabled) {
          return `<button type="button" class="yj-sb-item${active ? ' is-active' : ''}" data-oc-session-item="${esc(s.id)}" title="${esc(s.title)}">
            ${svg('opencode')}
            <span class="yj-sb-item-title">${esc(s.title)}</span>
          </button>`
        }
        return `<a class="yj-sb-item${active ? ' is-active' : ''}" href="#/session/${esc(s.id)}" data-oc-session-item="${esc(s.id)}" title="${esc(s.title)}">
          ${svg('opencode')}
          <span class="yj-sb-item-title">${esc(s.title)}</span>
        </a>`
      })
      .join('')
  }

  function renderSidebarLists() {
    const dHtml = renderDraftItemsHtml()
    const cHtml = renderCanvasItemsHtml()
    const sHtml = renderSessionItemsHtml()
    flatDraftsEl.innerHTML = dHtml
    flatCanvasesEl.innerHTML = cHtml
    flatSessionsEl.innerHTML = sHtml
    renderDrawerContent()
    syncOpenCodeBar()
    if (isMobile()) {
      renderMobileHeader()
      renderMobileListView()
    }
  }

  function renderDrawerContent() {
    if (!drawerCat) return
    if (drawerCat === 'promptcut') {
      drawerTitleEl.textContent = t('shell.drawerTitleEdits')
      drawerListEl.innerHTML = renderDraftItemsHtml()
      drawerFootEl.innerHTML = `<button type="button" class="yj-drawer-create" data-create-draft>${svg('plus', 'oc-i')}<span>${esc(t('shell.newEdit'))}</span></button>`
    } else if (drawerCat === 'canvas') {
      drawerTitleEl.textContent = t('shell.drawerTitleCanvases')
      drawerListEl.innerHTML = renderCanvasItemsHtml()
      drawerFootEl.innerHTML = `<button type="button" class="yj-drawer-create" data-create-canvas>${svg('plus', 'oc-i')}<span>${esc(t('shell.newCanvas'))}</span></button>`
    } else {
      const label = liveSessionsEnabled ? liveProjectLabel || 'OpenCode' : project.name
      drawerTitleEl.textContent = t('shell.drawerTitleSessions', { label })
      drawerListEl.innerHTML = renderSessionItemsHtml()
      drawerFootEl.innerHTML = `<button type="button" class="yj-drawer-create" data-new-session>${svg('plus', 'oc-i')}<span>${esc(t('shell.newSession'))}</span></button>`
    }
  }

  function renderCanvasView() {
    const c = canvases.find((x) => x.id === activeCanvasId) || canvases[0]
    canvasBarTitle.textContent = c.name
    const refDraft = c.refDraftId
      ? pcState.drafts.find((d) => d.id === c.refDraftId)
      : c.refDraftName
        ? pcState.drafts.find((d) => d.name === c.refDraftName)
        : null
    canvasBody.innerHTML = `
      <div class="yj-canvas-card">
        <div class="yj-canvas-head">
          <div class="yj-canvas-badge">${svg('canvas', 'yj-rail-ic')}</div>
          <div>
            <h2 class="yj-canvas-title">${esc(c.name)}</h2>
            <p class="yj-canvas-sub">${esc(c.subtitle)}</p>
          </div>
        </div>
        ${
          c.refNote
            ? `<div class="yj-canvas-ref-pill"><span class="yj-canvas-ref-dot"></span><span>${esc(c.refNote)}</span></div>`
            : ''
        }
        <p class="yj-canvas-desc">${t('canvas.desc')}</p>
        <div class="yj-canvas-map">
          <div class="yj-canvas-node">
            <span class="yj-canvas-node-k">OpenCode</span>
            <span class="yj-canvas-node-v">${esc(t('canvas.nodeOcSub'))}</span>
            <span class="yj-canvas-node-st is-live">${esc(t('canvas.nodeOcCount', { n: activeSessions().length }))}</span>
          </div>
          <div class="yj-canvas-node">
            <span class="yj-canvas-node-k">PromptCut</span>
            <span class="yj-canvas-node-v">${esc(t('canvas.nodePcSub'))}</span>
            <span class="yj-canvas-node-st is-live">${esc(t('canvas.nodePcCount', { n: pcState.drafts.length }))}</span>
          </div>
          <div class="yj-canvas-node is-next">
            <span class="yj-canvas-node-k">Canvas</span>
            <span class="yj-canvas-node-v">${esc(t('canvas.nodeCvSub'))}</span>
            <span class="yj-canvas-node-st">${esc(t('canvas.nodeCvCount', { n: canvases.length }))}</span>
          </div>
        </div>
        <div class="yj-canvas-actions">
          ${
            refDraft
              ? `<button type="button" class="yj-canvas-cta is-primary" data-open-draft="${esc(refDraft.id)}" data-draft-name="${esc(refDraft.name)}">${esc(t('canvas.openLinkedEdit', { name: refDraft.name }))}</button>`
              : `<button type="button" class="yj-canvas-cta is-primary" data-jump="promptcut">${esc(t('canvas.goToPromptCut'))}</button>`
          }
          <button type="button" class="yj-canvas-cta" data-jump="opencode">${esc(t('canvas.backToOpenCode'))}</button>
        </div>
      </div>`
  }

  function renderRightRail() {
    pcSectionsWrap.innerHTML =
      pcState.sections
        .map((sec) => {
          const active = !filesOpen && pcState.drawerOpen && pcState.activeSection === sec.id
          const ic = sec.icon || iconForSection(sec)
          return `<button type="button" class="yj-pc-sec-btn${active ? ' is-active' : ''}" data-pc-section="${esc(sec.id)}" title="${esc(sec.label)}" aria-pressed="${active}">
          ${svg(ic)}
          <span class="yj-pc-sec-label">${esc(sec.label)}</span>
        </button>`
        })
        .join('') + '<div class="yj-rail-sep" aria-hidden="true"></div>'
  }

  function renderPromptCutChrome() {
    pcProjectName.textContent = pcState.projectName || (isLiveMode ? t('pc.title') : t('common.untitled'))
    pcDirty.classList.toggle('is-dirty', !!pcState.dirty)
    pcUndoBtn.disabled = !pcState.canUndo
    pcRedoBtn.disabled = !pcState.canRedo
    renderRightRail()
  }

  function syncRailButtons() {
    for (const btn of railCatBtns) {
      const cat = btn.dataset.railCat
      btn.classList.toggle('is-active', cat === activeTool)
      btn.classList.toggle('is-drawer-target', !!drawerCat && cat === drawerCat)
      btn.setAttribute('aria-expanded', String(drawerCat === cat))
    }
  }

  function setDrawerCategory(cat) {
    drawerCat = navMode === 'rail' ? cat : null
    shellEl.classList.toggle('is-drawer-open', !!drawerCat)
    if (drawerCat) renderDrawerContent()
    syncRailButtons()
    syncLayoutVars()
  }

  function setNavMode(next, { updateUrl = true, persist = true } = {}) {
    if (!VALID_NAVS.includes(next)) return
    navMode = next
    shellEl.dataset.nav = next
    if (next === 'flat') setDrawerCategory(null)
    syncLayoutVars()
    if (persist) writeStore(NAV_STORAGE_KEY, next)
    if (updateUrl) {
      const url = new URL(location.href)
      url.searchParams.set('nav', next)
      history.replaceState(null, '', url.pathname + url.search + url.hash)
    }
    listeners.forEach((fn) => fn(activeTool))
  }

  function clearPcReadyTimer() {
    if (pcReadyTimer != null) {
      clearTimeout(pcReadyTimer)
      pcReadyTimer = null
    }
  }

  function markPromptCutOffline() {
    clearPcReadyTimer()
    if (!pcMounted || pcReady) return
    pcLoading.classList.add('is-hidden')
    pcStatus.classList.remove('is-ready')
    pcStatus.classList.add('is-offline')
    pcStatusText.textContent = t('pc.offline')
  }

  function schedulePromptCutTimeout(seq) {
    clearPcReadyTimer()
    pcReadyTimer = setTimeout(() => {
      if (seq !== pcLoadSeq || pcReady) return
      markPromptCutOffline()
    }, PC_READY_TIMEOUT_MS)
  }

  async function loadLiveDrafts() {
    if (!isLiveMode) return
    const seq = ++draftsFetchSeq
    draftsFetchController?.abort()
    draftsFetchController = typeof AbortController === 'function' ? new AbortController() : null
    pcState.draftsLoading = true
    pcState.draftsError = null
    renderSidebarLists()
    try {
      const projects = await fetchPromptCutDrafts(promptcutBase, {
        isLiveMode: true,
        signal: draftsFetchController?.signal,
      })
      if (seq !== draftsFetchSeq) return
      const { nextState } = applyDraftsSnapshot(pcState, {
        drafts: projects,
        isLiveMode: true,
      })
      Object.assign(pcState, nextState)
    } catch (err) {
      if (seq !== draftsFetchSeq || err?.name === 'AbortError') return
      pcState.draftsLoading = false
      pcState.draftsError = err?.message || t('pc.notConnected')
    }
    renderSidebarLists()
    renderPromptCutChrome()
    renderCanvasView()
  }

  function ensurePromptCutLoaded(forceReload = false) {
    if (forceReload && isLiveMode) loadLiveDrafts()
    if (pcMounted && !forceReload) return
    pcMounted = true
    pcReady = false
    const seq = ++pcLoadSeq
    pcLoadedMobile = isMobile()
    pcLoading.classList.remove('is-hidden')
    pcStatus.classList.remove('is-ready', 'is-offline')
    pcStatusText.textContent = t('pc.connecting')
    schedulePromptCutTimeout(seq)
    pcFrame.src = buildPromptCutSrc(currentScheme())
  }

  const markPromptCutReady = () => {
    if (!pcMounted) return
    clearPcReadyTimer()
    pcReady = true
    pcLoading.classList.add('is-hidden')
    pcStatus.classList.remove('is-offline')
    pcStatus.classList.add('is-ready')
    pcStatusText.textContent = t('pc.connected')
    postThemeToPromptCut(currentScheme())
    postInsetsToPromptCut()
    if (filesOpen) postToPromptCut({ type: 'promptcut:setSection', section: null })
    flushPendingPcMessages()
  }

  pcFrame.addEventListener('load', () => {
    if (!pcMounted) return
    if (!pcReady) schedulePromptCutTimeout(pcLoadSeq)
    postToPromptCut({ type: 'promptcut:ping' })
    postToPromptCut({ type: 'yj-studio:ping' })
    postToPromptCut({ type: 'promptcut:listDrafts' })
  })

  pcFrame.addEventListener('error', () => {
    markPromptCutOffline()
  })

  const onMessage = (e) => {
    if (e.origin !== location.origin) return
    if (!pcMounted || !pcFrame.contentWindow || e.source !== pcFrame.contentWindow) return
    const d = e.data
    if (!d || typeof d !== 'object') return
    if (d.type === 'promptcut:ready') {
      markPromptCutReady()
      postToPromptCut({ type: 'promptcut:listDrafts' })
    } else if (d.type === 'promptcut:layout') {
      if (typeof d.upperHeight === 'number') applyUpperHeight(d.upperHeight)
    } else if (d.type === 'promptcut:drafts') {
      draftsFetchSeq++
      draftsFetchController?.abort()
      const { nextState, openDraftId, nextPendingDraftName } = applyDraftsSnapshot(pcState, {
        drafts: d.drafts,
        activeDraftId: d.activeDraftId,
        isLiveMode,
        pendingDraftName,
      })
      Object.assign(pcState, nextState)
      pendingDraftName = nextPendingDraftName
      if (openDraftId) {
        postToPromptCut({ type: 'promptcut:openDraft', id: openDraftId })
      }
      renderSidebarLists()
      renderPromptCutChrome()
      renderCanvasView()
    } else if (d.type === 'promptcut:quoteClip') {
      const label = d.label || d.clipId || t('shell.clipFallback')
      mobileViewState.opencode = 'detail'
      setTool('opencode')
      if (overlayCtx?.adapter?.referenceFile) {
        overlayCtx.adapter.referenceFile(`clip/${label}`)
      } else {
        try {
          const dt = new DataTransfer()
          dt.setData('text/plain', `file:clip/${label}`)
          document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
        } catch {}
      }
    } else if (d.type === 'promptcut:state') {
      markPromptCutReady()
      if (Array.isArray(d.sections) && d.sections.length) {
        pcState.sections = d.sections.map((s) => ({
          id: s.id,
          label: s.label,
          icon: iconForSection(s),
        }))
      }
      if ('activeSection' in d) pcState.activeSection = d.activeSection
      if ('drawerOpen' in d) pcState.drawerOpen = !!d.drawerOpen
      if (typeof d.projectName === 'string') pcState.projectName = d.projectName
      if ('dirty' in d) pcState.dirty = !!d.dirty
      if ('canUndo' in d) pcState.canUndo = !!d.canUndo
      if ('canRedo' in d) pcState.canRedo = !!d.canRedo
      renderPromptCutChrome()
    }
  }
  window.addEventListener('message', onMessage)

  function setTool(next, { updateUrl = true, openDetail = false, deferOpenCodeMount = false } = {}) {
    if (!VALID_TOOLS.includes(next)) return
    const prevDefer = deferringOpenCodeMount
    deferringOpenCodeMount = !!deferOpenCodeMount
    try {
      if (openDetail && next in mobileViewState) mobileViewState[next] = 'detail'
      activeTool = next
      shellEl.dataset.shellTool = next
      for (const [k, el] of views) {
        el.classList.toggle('is-active', k === next)
      }
      if (isMobile() && filesOpen) {
        if (overlayCtx) overlayCtx.bus.emit('files:close')
        else setFilesOpenUI(false)
      }
      // 注意：桌面端 nav=rail 模式下切换条目不再自动关闭左侧抽屉，方便连续对比条目
      if (next === 'promptcut') {
        ensurePromptCutLoaded(false)
        postInsetsToPromptCut()
        if (filesOpen && !isMobile()) postToPromptCut({ type: 'promptcut:setSection', section: null })
      }
      if (next === 'canvas') renderCanvasView()
      renderSidebarLists()
      syncRailButtons()
      syncMobileTabs()
      maybeEnsureOpenCodeMounted()
      if (updateUrl) {
        const url = new URL(location.href)
        url.searchParams.set('tool', next)
        history.replaceState(null, '', url.pathname + url.search + url.hash)
      }
      listeners.forEach((fn) => fn(next))
    } finally {
      deferringOpenCodeMount = prevDefer
    }
  }

  function openDraftItem(id, name) {
    const plan = planOpenDraft(id, name, { isLiveMode })
    if (plan.action === 'ignore') return
    pcState.activeDraftId = plan.activeDraftId
    if (plan.projectName) pcState.projectName = plan.projectName
    pendingDraftName = plan.pendingDraftName
    mobileViewState.promptcut = 'detail'
    setTool('promptcut')
    if (plan.message) {
      postToPromptCut(plan.message, { queueIfNotReady: true })
    }
    renderSidebarLists()
    renderPromptCutChrome()
  }

  function createNewDraft() {
    const existing = new Set(pcState.drafts.map((d) => d.name))
    let name = t('shell.untitledEdit', { n: untitledDraftSeq++ })
    while (existing.has(name)) name = t('shell.untitledEdit', { n: untitledDraftSeq++ })
    mobileViewState.promptcut = 'detail'
    setTool('promptcut')
    postToPromptCut({ type: 'promptcut:createDraft', name }, { queueIfNotReady: true })
  }

  function createNewCanvas() {
    const existing = new Set(canvases.map((c) => c.name))
    let name = t('shell.untitledCanvas', { n: untitledCanvasSeq++ })
    while (existing.has(name)) name = t('shell.untitledCanvas', { n: untitledCanvasSeq++ })
    const item = {
      id: `canvas-${Date.now()}-${untitledCanvasSeq}`,
      name,
      subtitle: t('canvas.newCanvasSub'),
      refNote: t('canvas.newCanvasRefNote'),
      refDraftId: null,
      refDraftName: null,
    }
    canvases.push(item)
    activeCanvasId = item.id
    mobileViewState.canvas = 'detail'
    setTool('canvas')
  }

  // 左右 8px 拖拽调宽逻辑（带透明遮罩防 iframe 抢占指针）
  function startResize(side, e) {
    if (e.button !== 0) return
    e.preventDefault()
    const startX = e.clientX
    const startW = side === 'left' ? leftPanelW : rightPanelW
    const handle = side === 'left' ? leftResizeHandle : rightResizeHandle
    shellEl.classList.add('is-resizing')
    handle.classList.add('is-active')

    const onMove = (ev) => {
      const dx = ev.clientX - startX
      if (side === 'left') {
        leftPanelW = clamp(startW + dx, LEFT_MIN, LEFT_MAX)
      } else {
        rightPanelW = clamp(startW - dx, RIGHT_MIN, RIGHT_MAX)
      }
      syncLayoutVars()
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      shellEl.classList.remove('is-resizing')
      handle.classList.remove('is-active')
      if (side === 'left') writeStore(LEFT_W_KEY, leftPanelW)
      else writeStore(RIGHT_W_KEY, rightPanelW)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  leftResizeHandle.addEventListener('pointerdown', (e) => startResize('left', e))
  rightResizeHandle.addEventListener('pointerdown', (e) => startResize('right', e))

  navCycleBtn.addEventListener('click', () => setNavMode(navMode === 'flat' ? 'rail' : 'flat'))

  for (const btn of railCatBtns) {
    btn.addEventListener('click', () => {
      const cat = btn.dataset.railCat
      setDrawerCategory(drawerCat === cat ? null : cat)
    })
  }

  root.querySelectorAll('[data-nav-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => setNavMode(btn.dataset.navToggle))
  })
  root.querySelector('[data-drawer-close]').addEventListener('click', () => setDrawerCategory(null))

  filesToggleBtn.addEventListener('click', () => {
    if (overlayCtx) overlayCtx.bus.emit('files:toggle')
    else setFilesOpenUI(!filesOpen)
  })

  // 移动端 Plan A：返回列表、点击在线状态、聊天按钮、4-Tab 底部导航（重复点当前 Tab 回列表！）
  root.querySelector('[data-mobile-back]')?.addEventListener('click', () => {
    mobileViewState[activeTool] = 'list'
    syncMobileTabs()
    listeners.forEach((fn) => fn(activeTool))
  })
  root.querySelectorAll('[data-mobile-online-trigger]').forEach((el) => {
    el.addEventListener('click', () => {
      if (overlayCtx) overlayCtx.bus.emit('presence:toggle-pop')
    })
  })
  for (const btn of mobileChatBtns) {
    btn.addEventListener('click', () => {
      if (overlayCtx) overlayCtx.bus.emit('chat:toggle')
    })
  }
  for (const btn of mobileTabBtns) {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.mobileTab
      if (tab === 'files') {
        if (overlayCtx) overlayCtx.bus.emit('files:open', {})
        else setFilesOpenUI(true)
        return
      }
      // 重复点击当前激活的 Tab（且正在详情页）：单手一键回到该 Tab 的列表页
      if (!filesOpen && activeTool === tab && mobileViewState[tab] === 'detail') {
        mobileViewState[tab] = 'list'
        syncMobileTabs()
        listeners.forEach((fn) => fn(activeTool))
        return
      }
      setTool(tab)
    })
  }

  // 移动端虚拟键盘弹出检测：键盘弹出时隐藏 56px 底部 Tab 栏
  const onViewportResize = () => {
    if (!isMobile() || !window.visualViewport) {
      shellEl.classList.remove('is-kb-open')
      return
    }
    shellEl.classList.toggle('is-kb-open', window.visualViewport.height < window.innerHeight * 0.75)
  }
  window.visualViewport?.addEventListener('resize', onViewportResize)
  mobileMq.addEventListener('change', syncLayoutVars)

  root.addEventListener('click', (e) => {
    const draftBtn = e.target.closest('[data-open-draft]')
    if (draftBtn) {
      openDraftItem(draftBtn.dataset.openDraft, draftBtn.dataset.draftName)
      return
    }
    if (e.target.closest('[data-create-draft]')) {
      createNewDraft()
      return
    }
    if (e.target.closest('[data-pc-drafts-reload]')) {
      loadLiveDrafts()
      return
    }
    const canvasBtn = e.target.closest('[data-open-canvas]')
    if (canvasBtn) {
      activeCanvasId = canvasBtn.dataset.openCanvas
      mobileViewState.canvas = 'detail'
      setTool('canvas')
      return
    }
    if (e.target.closest('[data-create-canvas]')) {
      createNewCanvas()
      return
    }
    const sess = e.target.closest('[data-oc-session-item]')
    if (sess) {
      const sid = sess.dataset.ocSessionItem
      mobileViewState.opencode = 'detail'
      const hasLiveSelect = liveSessionsEnabled && !!openCodeHandlers.onSelectSession
      setTool('opencode', { deferOpenCodeMount: hasLiveSelect })
      if (hasLiveSelect) {
        e.preventDefault()
        liveActiveSessionId = sid
        openCodeHandlers.onSelectSession(sid)
        renderSidebarLists()
      }
      return
    }
    if (e.target.closest('[data-oc-reload]')) {
      openCodeHandlers.onReload?.()
      return
    }
    if (e.target.closest('[data-new-session]')) {
      mobileViewState.opencode = 'detail'
      const hasLiveNew = liveSessionsEnabled && !!openCodeHandlers.onNewSession
      setTool('opencode', { deferOpenCodeMount: hasLiveNew })
      if (hasLiveNew) {
        openCodeHandlers.onNewSession()
      } else {
        root.querySelector('#oc-app textarea')?.focus()
      }
      return
    }
    const jump = e.target.closest('[data-jump]')
    if (jump) {
      setTool(jump.dataset.jump)
      return
    }
    const cmdBtn = e.target.closest('[data-pc-cmd]')
    if (cmdBtn && !cmdBtn.disabled) {
      postToPromptCut({ type: 'promptcut:command', command: cmdBtn.dataset.pcCmd })
      return
    }
    const secBtn = e.target.closest('[data-pc-section]')
    if (secBtn) {
      const secId = secBtn.dataset.pcSection
      // 点击 5 个 PromptCut 工具按钮时，关闭右侧停靠文件面板并切回 PromptCut 内部抽屉
      if (filesOpen) {
        if (overlayCtx) overlayCtx.bus.emit('files:close')
        else setFilesOpenUI(false)
      }
      postToPromptCut({ type: 'promptcut:setSection', section: secId, toggle: true })
      if (pcState.drawerOpen && pcState.activeSection === secId) {
        pcState.drawerOpen = false
      } else {
        pcState.activeSection = secId
        pcState.drawerOpen = true
      }
      renderRightRail()
    }
  })

  for (const btn of themeBtns) {
    btn.addEventListener('click', () => onToggleTheme?.())
  }
  for (const sel of root.querySelectorAll('[data-shell-lang]')) {
    sel.addEventListener('change', (e) => {
      switchLocale(e.target.value)
    })
  }
  pcReload.addEventListener('click', () => ensurePromptCutLoaded(true))
  pcOpen.addEventListener('click', () => window.open(buildPromptCutSrc(currentScheme()), '_blank', 'noopener'))

  const onKeyDown = (e) => {
    if (e.key === 'Escape' && drawerCat) setDrawerCategory(null)
  }
  window.addEventListener('keydown', onKeyDown)
  const onHash = () => renderSidebarLists()
  window.addEventListener('hashchange', onHash)
  window.addEventListener('resize', syncLayoutVars)

  const mo = new MutationObserver(() => syncThemeUI())
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-scheme'] })

  renderSidebarLists()
  renderCanvasView()
  renderPromptCutChrome()
  syncLayoutVars()
  syncThemeUI()
  setTool(startTool, { updateUrl: false })
  if (isLiveMode) loadLiveDrafts()

  let unbindOverlay = () => {}

  function setLiveSessions(list, { activeId, loading = false, error = null } = {}) {
    liveSessionsEnabled = true
    liveSessions = Array.isArray(list) ? list.slice() : []
    if (activeId !== undefined) liveActiveSessionId = activeId || null
    liveSessionsLoading = !!loading
    liveSessionsError = error || null
    renderSidebarLists()
    if (activeTool === 'canvas') renderCanvasView()
  }

  function setOpenCodeHandlers({ onSelectSession, onNewSession, onReload, onEnsureMounted } = {}) {
    openCodeHandlers = {
      onSelectSession: typeof onSelectSession === 'function' ? onSelectSession : null,
      onNewSession: typeof onNewSession === 'function' ? onNewSession : null,
      onReload: typeof onReload === 'function' ? onReload : null,
      onEnsureMounted: typeof onEnsureMounted === 'function' ? onEnsureMounted : null,
    }
    if (liveSessionsEnabled) renderSidebarLists()
  }

  function setProjectLabel(label) {
    const clean = typeof label === 'string' ? label.trim() : ''
    liveProjectLabel = clean
    if (brandProjEl && clean) brandProjEl.textContent = clean
    if (drawerCat === 'opencode') renderDrawerContent()
  }

  return {
    get activeTool() {
      return activeTool
    },
    get navMode() {
      return navMode
    },
    get filesOpen() {
      return filesOpen
    },
    get isMobileList() {
      return isMobile() && (filesOpen || mobileViewState[activeTool] === 'list')
    },
    ocRoot: root.querySelector('#oc-app'),
    setTool,
    setNavMode,
    setLiveSessions,
    setSessions: setLiveSessions,
    setOpenCodeHandlers,
    setProjectLabel,
    bindOverlay(ctx) {
      overlayCtx = ctx
      const off1 = ctx.bus.on('files:state', ({ open }) => setFilesOpenUI(open))
      const off2 = ctx.bus.on('peers:changed', () => {
        syncFilesBadge()
        if (isMobile()) renderMobileListView()
      })
      const off3 = ctx.bus.on('chat:unread', (n) => {
        for (const el of mobileChatBadges) {
          el.hidden = !n
          el.textContent = n > 99 ? '99+' : String(n)
        }
      })
      const off4 = ctx.bus.on('chat:state', ({ open }) => {
        for (const btn of mobileChatBtns) btn.classList.toggle('is-active', !!open)
      })
      const off5 = ctx.bus.on('presence:summary', (s) => {
        presenceSummary = s || presenceSummary
        if (isMobile()) renderMobileHeader()
      })
      syncFilesBadge()
      unbindOverlay = () => {
        off1()
        off2()
        off3()
        off4()
        off5()
      }
    },
    onToolChange(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    sidebarEl() {
      if (isMobile()) return null
      if (navMode === 'flat') return flatSidebar
      if (navMode === 'rail' && drawerCat === 'opencode') return railDrawer
      return null
    },
    filesSlotEl() {
      return filesOpen ? rightFilesSlot : null
    },
    activeHeader() {
      return globalHeader
    },
    activeHeaderActions() {
      return globalHeaderActions
    },
    syncTheme: syncThemeUI,
    reloadPromptCut: () => ensurePromptCutLoaded(true),
    destroy() {
      draftsFetchSeq++
      draftsFetchController?.abort()
      clearPcReadyTimer()
      unbindOverlay()
      mo.disconnect()
      window.removeEventListener('message', onMessage)
      window.removeEventListener('hashchange', onHash)
      window.removeEventListener('resize', syncLayoutVars)
      window.removeEventListener('keydown', onKeyDown)
      window.visualViewport?.removeEventListener('resize', onViewportResize)
      mobileMq.removeEventListener('change', syncLayoutVars)
    },
  }
}
