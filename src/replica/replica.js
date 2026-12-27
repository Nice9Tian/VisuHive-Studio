// 仿 OpenCode 2.4.4 网页的底图。只是演示用的背景，不是要审的设计。
// 它暴露的 data-oc-* 属性相当于以后真实现时 adapter 要在 OpenCode DOM 里找的那几处。
import './replica.css'
import { t } from '../i18n/index.js'
import { sessions, project } from './data.js'
import { colorStyle, initialOf } from '../overlay/core/palette.js'

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

const I = {
  plus: '<path d="M8 3.5v9M3.5 8h9"/>',
  menu: '<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/>',
  share: '<path d="M8 10V2.5M5 5.5l3-3 3 3M3 9.5v3.5h10V9.5"/>',
  more: '<circle cx="3.5" cy="8" r=".9"/><circle cx="8" cy="8" r=".9"/><circle cx="12.5" cy="8" r=".9"/>',
  gear: '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1"/>',
  help: '<circle cx="8" cy="8" r="6"/><path d="M6.3 6.2a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.7.6-.7 1.1v.4M8 11.4v.1"/>',
  read: '<path d="M3 2.5h6.5L13 6v7.5H3z"/><path d="M9.5 2.5V6H13"/>',
  edit: '<path d="M10.5 2.5l3 3-8 8H2.5v-3z"/>',
  write: '<path d="M3 2.5h6.5L13 6v7.5H3z"/><path d="M8 7.5v4M6 9.5h4"/>',
  bash: '<path d="M2.5 3.5h11v9h-11z"/><path d="M5 6.5l2 1.5-2 1.5M8.5 10h2.5"/>',
  grep: '<circle cx="7" cy="7" r="4"/><path d="M10 10l3.5 3.5"/>',
  send: '<path d="M8 13V3.5M4 7.5l4-4 4 4"/>',
  attach: '<path d="M10.5 5.5l-4.3 4.3a1.4 1.4 0 0 0 2 2l4.6-4.6a2.8 2.8 0 0 0-4-4L4.2 7.8a4.2 4.2 0 0 0 6 6l3.3-3.3"/>',
  chevron: '<path d="M6 4l4 4-4 4"/>',
}
const icon = (n, cls = '') => `<svg class="oc-i ${cls}" viewBox="0 0 16 16" aria-hidden="true">${I[n]}</svg>`

const TOOL_LABEL = {
  read: t('replica.tool.read'),
  edit: t('replica.tool.edit'),
  write: t('replica.tool.write'),
  bash: t('replica.tool.bash'),
  grep: t('replica.tool.grep'),
}
const KW = /\b(const|let|var|function|return|export|import|from|type|async|await|if|else|try|finally|for|of|in|def|yield|print|as|new|typeof|null|true|false|None|while|class|with)\b/g

function highlight(line, lang) {
  const comment = lang === 'python' || lang === 'text' ? /#.*$/ : /\/\/.*$/
  const re = new RegExp(`(${comment.source})|('(?:[^'\\\\]|\\\\.)*'|"(?:[^"\\\\]|\\\\.)*"|\`(?:[^\`\\\\]|\\\\.)*\`)`, 'g')
  let out = ''
  let last = 0
  const kw = (s) => esc(s).replace(KW, '<span class="tk-kw">$1</span>')
  for (const m of line.matchAll(re)) {
    out += kw(line.slice(last, m.index))
    out += m[1] ? `<span class="tk-cm">${esc(m[0])}</span>` : `<span class="tk-str">${esc(m[0])}</span>`
    last = m.index + m[0].length
  }
  return out + kw(line.slice(last))
}

function inline(s) {
  return esc(s).replace(/`([^`]+)`/g, '<code>$1</code>')
}

function renderText(v) {
  return v
    .split('\n\n')
    .map((block) => {
      const lines = block.split('\n')
      if (lines.every((l) => l.startsWith('- '))) return `<ul>${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`
      if (lines.slice(1).every((l) => l.startsWith('- ')) && lines.length > 1)
        return `<p>${inline(lines[0])}</p><ul>${lines.slice(1).map((l) => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`
      return `<p>${lines.map(inline).join('<br>')}</p>`
    })
    .join('')
}

function renderPart(p) {
  switch (p.t) {
    case 'text':
      return `<div class="oc-text">${renderText(p.v)}</div>`
    case 'tool':
      return `<div class="oc-tool${p.out ? ' has-out' : ''}">
        <div class="oc-tool-row">${icon(p.kind)}<span class="oc-tool-name">${TOOL_LABEL[p.kind]}</span><span class="oc-tool-target">${esc(p.target)}</span>${p.meta ? `<span class="oc-tool-meta">${esc(p.meta)}</span>` : ''}${p.out ? icon('chevron', 'oc-tool-chev') : ''}</div>
        ${p.out ? `<pre class="oc-tool-out">${esc(p.out)}</pre>` : ''}
      </div>`
    case 'code':
      return `<div class="oc-code" ${p.anchor ? `data-anchor="${p.anchor}"` : ''}>
        <div class="oc-code-head"><span>${p.lang}</span><span class="oc-code-copy">${t('common.copy')}</span></div>
        <pre>${p.v
          .split('\n')
          .map((l, i) => `<span class="oc-ln" data-line="${i + 1}"><span class="oc-ln-no">${i + 1}</span><span class="oc-ln-tx">${highlight(l, p.lang) || ' '}</span></span>`)
          .join('')}</pre>
      </div>`
    case 'diff':
      return `<div class="oc-diff">
        <div class="oc-code-head"><span>${esc(p.file)}</span></div>
        <pre>${p.v
          .split('\n')
          .map((l) => {
            const c = l.startsWith('@@') ? 'hunk' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : 'ctx'
            return `<span class="oc-dl oc-dl-${c}">${esc(l) || ' '}</span>`
          })
          .join('')}</pre>
      </div>`
  }
  return ''
}

function renderUserAvatar(sender, time) {
  const s = sender || { name: t('replica.me'), colorIdx: 0, isMe: true }
  const init = s.isMe && s.name === t('replica.me') ? initialOf(s.name) : initialOf(s.name)
  const tip = time ? `${s.name} · ${time}` : s.name
  return `<span class="oc-user-av" style="${colorStyle(s.colorIdx)}" title="${esc(tip)}" aria-label="${esc(tip)}">${esc(init)}</span>`
}

function renderMessage(m) {
  if (m.role === 'user') {
    const isSelf = !!m.sender?.isMe
    return `<div class="oc-msg oc-msg-user${isSelf ? ' is-self' : ''}" data-msg-id="${m.id}"><div class="oc-user-box${isSelf ? ' is-self' : ''}">${renderText(m.parts[0].v)}</div>${renderUserAvatar(m.sender, m.time)}</div>`
  }
  return `<div class="oc-msg oc-msg-assistant" data-msg-id="${m.id}">${m.parts.map(renderPart).join('')}</div>`
}

export function mountReplica(root) {
  root.innerHTML = `
  <div class="oc-root">
    <nav class="oc-rail">
      <div class="oc-rail-proj is-active" title="${project.name}">d</div>
      <div class="oc-rail-proj" title="${esc(t('replica.addProject'))}">${icon('plus')}</div>
      <div class="oc-rail-spacer"></div>
      <button class="oc-icon-btn" title="${esc(t('replica.settings'))}">${icon('gear')}</button>
      <button class="oc-icon-btn" title="${esc(t('replica.help'))}">${icon('help')}</button>
    </nav>
    <aside class="oc-sidebar" data-oc-sidebar>
      <div class="oc-proj-head">
        <div class="oc-proj-name">${project.name}</div>
        <div class="oc-proj-path">${project.path}</div>
      </div>
      <button class="oc-new-session">${icon('plus')}<span>${esc(t('replica.newSession'))}</span><kbd>⌘⇧S</kbd></button>
      <div class="oc-sess-label">${esc(t('replica.sessions'))}</div>
      <div class="oc-sess-list">
        ${sessions.map((s) => `<a class="oc-sess" href="#/session/${s.id}" data-oc-session-item="${s.id}"><span class="oc-sess-title">${s.title}</span></a>`).join('')}
      </div>
    </aside>
    <div class="oc-scrim"></div>
    <main class="oc-main">
      <header class="oc-header" data-oc-header>
        <button class="oc-icon-btn oc-hamburger" title="${esc(t('replica.sessionList'))}">${icon('menu')}</button>
        <div class="oc-header-title"><span class="oc-title"></span><span class="oc-title-meta"></span></div>
        <div class="oc-header-actions" data-oc-header-actions>
          <button class="oc-icon-btn" title="${esc(t('replica.share'))}">${icon('share')}</button>
          <button class="oc-icon-btn" title="${esc(t('replica.more'))}">${icon('more')}</button>
        </div>
      </header>
      <div class="oc-scroller" data-oc-scroller><div class="oc-col" data-oc-column></div></div>
      <div class="oc-composer-wrap">
        <div class="oc-composer" data-oc-composer>
          <div class="oc-composer-mentions" data-oc-mentions></div>
          <textarea rows="2" placeholder="${esc(t('replica.placeholder'))}"></textarea>
          <div class="oc-composer-foot">
            <span class="oc-chip oc-chip-agent">Build</span>
            <span class="oc-chip">Claude Sonnet 4.5</span>
            <span class="oc-composer-spacer"></span>
            <button class="oc-icon-btn" title="${esc(t('replica.attach'))}">${icon('attach')}</button>
            <button class="oc-send" title="${esc(t('replica.send'))}" data-oc-send>${icon('send')}</button>
          </div>
        </div>
      </div>
    </main>
  </div>`

  const $ = (s) => root.querySelector(s)
  const scroller = $('.oc-scroller')
  const col = $('.oc-col')
  const rootEl = $('.oc-root')
  let current = null

  function show(id) {
    const s = sessions.find((x) => x.id === id) || sessions[0]
    if (current === s.id) return
    current = s.id
    $('.oc-title').textContent = s.title
    $('.oc-title-meta').textContent = t('replica.meta', { count: s.messages.length, updated: s.updated })
    col.innerHTML = s.messages.map(renderMessage).join('') + '<div class="oc-col-end"></div>'
    root.querySelectorAll('.oc-sess').forEach((el) => el.classList.toggle('is-active', el.dataset.ocSessionItem === s.id))
    rootEl.classList.remove('sidebar-open')
    // OpenCode 打开会话时停在最底部
    scroller.scrollTop = scroller.scrollHeight
    requestAnimationFrame(() => (scroller.scrollTop = scroller.scrollHeight))
  }

  const fromHash = () => (location.hash.match(/^#\/session\/(\w+)/) || [])[1]
  window.addEventListener('hashchange', () => show(fromHash()))
  if (!fromHash()) history.replaceState(null, '', '#/session/A')
  show(fromHash())

  root.querySelector('.oc-hamburger').addEventListener('click', () => rootEl.classList.toggle('sidebar-open'))
  root.querySelector('.oc-scrim').addEventListener('click', () => rootEl.classList.remove('sidebar-open'))
  col.addEventListener('click', (e) => {
    const row = e.target.closest('.oc-tool.has-out .oc-tool-row')
    if (row) row.parentElement.classList.toggle('is-collapsed')
  })
  const textarea = root.querySelector('textarea')
  const mentionsEl = root.querySelector('[data-oc-mentions]')
  const mentions = []

  function renderMentions() {
    mentionsEl.innerHTML = mentions
      .map(
        (p, idx) =>
          `<span class="oc-mention-chip" data-mention="file" data-path="${esc(p)}" title="${esc(p)}"><span class="oc-mention-text">@${esc(p)}</span><button class="oc-mention-rm" type="button" data-rm-mention="${idx}" aria-label="${esc(t('replica.removeMention'))}">×</button></span>`,
      )
      .join('')
  }

  function addFileMention(path) {
    const clean = String(path || '').trim()
    if (!clean) return
    if (!mentions.includes(clean)) {
      mentions.push(clean)
      renderMentions()
    }
    const chip = mentionsEl.querySelector(`[data-path="${CSS.escape(clean)}"]`)
    if (chip) {
      chip.classList.remove('is-flash')
      void chip.offsetWidth
      chip.classList.add('is-flash')
    }
    textarea.focus()
  }

  mentionsEl.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm-mention]')
    if (!rm) return
    mentions.splice(Number(rm.dataset.rmMention), 1)
    renderMentions()
    textarea.focus()
  })

  // 模拟 OpenCode 2.4.4 原生 document `drop` 协议：text/plain 以 `file:` 开头时往输入框插入 @file 引用块
  document.addEventListener('dragover', (e) => {
    if ([...(e.dataTransfer?.types || [])].includes('text/plain')) e.preventDefault()
  })
  document.addEventListener('drop', (e) => {
    const raw = e.dataTransfer?.getData('text/plain') || ''
    if (!raw.startsWith('file:')) return
    e.preventDefault()
    addFileMention(raw.slice(5))
  })

  function sendUserMessage() {
    const text = textarea.value.trim()
    if (!text) return
    const s = sessions.find((x) => x.id === current) || sessions[0]
    const me = window.__demo?.ctx?.store?.me
    const now = new Date()
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    const msg = {
      id: `${s.id.toLowerCase()}-${String(s.messages.length + 1).padStart(2, '0')}`,
      role: 'user',
      parts: [{ t: 'text', v: text }],
      sender: { id: 'me', name: me?.name || t('replica.me'), colorIdx: me?.colorIdx ?? 0, isMe: true },
      time,
    }
    s.messages.push(msg)
    const endEl = col.querySelector('.oc-col-end')
    const wrap = document.createElement('div')
    wrap.innerHTML = renderMessage(msg)
    if (endEl) col.insertBefore(wrap.firstElementChild, endEl)
    else col.appendChild(wrap.firstElementChild)
    textarea.value = ''
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
  }

  root.querySelector('[data-oc-send]')?.addEventListener('click', sendUserMessage)
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendUserMessage()
    }
  })

  return {
    get sessionId() {
      return current
    },
  }
}

// 主题：OpenCode 用 <html data-color-scheme="light|dark">，注入层读同一个属性。
export function setColorScheme(pref) {
  const mq = matchMedia('(prefers-color-scheme: dark)')
  const apply = () => {
    const dark = pref === 'dark' || (pref === 'system' && mq.matches)
    document.documentElement.dataset.colorScheme = dark ? 'dark' : 'light'
  }
  apply()
  mq.onchange = pref === 'system' ? apply : null
}
