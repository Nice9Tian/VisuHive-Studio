// 身份：进来先自报昵称（不验证），按在线的人已占的颜色分一个颜色。
import css from './identity.css?inline'
import { assignColor, colorName, colorStyle, initialOf, PALETTE } from './palette.js'
import { h } from '../ui/dom.js'

const KEY = 'yj-identity'

export function loadIdentity() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null')
  } catch {
    return null
  }
}

function saveIdentity(v) {
  try {
    localStorage.setItem(KEY, JSON.stringify(v))
  } catch {}
}

export function promptIdentity(ctx, { initial = '', takenColors, online: previewOnline } = {}) {
  const { host, store } = ctx
  return new Promise((resolve) => {
    const removeStyle = host.addStyle(css)
    const wrap = document.createElement('div')
    wrap.className = 'yj-id-scrim'
    const taken = new Set(store.takenColors())
    if (takenColors) {
      for (const c of takenColors) {
        if (Number.isInteger(c)) taken.add(c)
      }
    }
    const onlineById = new Map()
    if (Array.isArray(previewOnline)) {
      for (const p of previewOnline) {
        if (p && typeof p.name === 'string') {
          onlineById.set(p.id || p.name, p)
          if (Number.isInteger(p.colorIdx)) taken.add(p.colorIdx)
        }
      }
    }
    for (const p of store.list()) {
      onlineById.set(p.id, p)
      if (Number.isInteger(p.colorIdx)) taken.add(p.colorIdx)
    }
    const online = [...onlineById.values()]
    const colorIdx = assignColor(taken)
    const owner = new Map(online.map((p) => [p.colorIdx, p.name]))
    // 色条：我的那格描边；别人占着的变淡，悬停说明被谁占了
    const swatch = (_, i) =>
      h('i', {
        class: `u${i === colorIdx ? ' is-me' : owner.has(i) ? ' is-taken' : ''}`,
        style: colorStyle(i),
        'data-tip': i === colorIdx ? `${PALETTE[i].name} · 分给你的` : owner.has(i) ? `${PALETTE[i].name} · 已被${owner.get(i)}占用` : `${PALETTE[i].name} · 空着`,
      })
    const input = h('input', { class: 'yj-input', name: 'nick', maxlength: 12, placeholder: '比如：小张' })
    input.value = initial
    wrap.append(
      h(
        'form',
        { class: 'yj-id yj-glass u', style: colorStyle(colorIdx), autocomplete: 'off' },
        h('div', { class: 'yj-id-av' }, h('span', { class: 'yj-av u', style: `${colorStyle(colorIdx)}--s:56px` }, '?')),
        h('h2', null, '你叫什么？'),
        h('p', { class: 'yj-id-sub' }, '几个人共用这个账号，用昵称区分彼此。自己起一个就好，不验证。'),
        input,
        h('div', { class: 'yj-id-hint', hidden: true }),
        h('div', { class: 'yj-id-color' }, '你的颜色：', h('b', null, colorName(colorIdx)), h('span', { class: 'yj-id-swatches' }, PALETTE.map(swatch))),
        h('p', { class: 'yj-id-note' }, '颜色按进来的先后分，淡的是别人占着的。人多时颜色会重复，所以头像、光标、小眼睛上都带着昵称首字。'),
        online.length ? h('p', { class: 'yj-id-online' }, `现在在线：${online.map((p) => p.name).join('、')}`) : null,
        h('button', { class: 'yj-btn is-primary yj-id-go', type: 'submit', disabled: true }, '进入'),
      ),
    )
    host.layers.modal.appendChild(wrap)
    const form = wrap.querySelector('form')
    const av = wrap.querySelector('.yj-id-av .yj-av')
    const hint = wrap.querySelector('.yj-id-hint')
    const go = wrap.querySelector('.yj-id-go')
    const sync = () => {
      const v = input.value.trim()
      av.textContent = v ? initialOf(v) : '?'
      go.disabled = !v
      const dup = v && online.some((p) => p.name === v)
      hint.hidden = !dup
      hint.textContent = dup ? `已经有人叫「${v}」了，换一个或者加个后缀，免得分不清。` : ''
    }
    input.addEventListener('input', sync)
    sync()
    requestAnimationFrame(() => input.focus())
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      const name = input.value.trim()
      if (!name) return
      const me = { id: 'me', name, colorIdx }
      saveIdentity({ name })
      wrap.classList.add('is-out')
      setTimeout(() => {
        wrap.remove()
        removeStyle()
      }, 160)
      resolve(me)
    })
  })
}

export function identityFromName(ctx, name) {
  return { id: 'me', name, colorIdx: assignColor(ctx.store.takenColors()) }
}
