// 身份：进来先自报昵称（不验证），按在线的人已占的颜色分一个颜色。
import css from './identity.css?inline'
import { joinList, t } from '../../i18n/index.js'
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
        'data-tip':
          i === colorIdx
            ? t('identity.swatchMine', { color: colorName(i) })
            : owner.has(i)
              ? t('identity.swatchTaken', { color: colorName(i), name: owner.get(i) })
              : t('identity.swatchFree', { color: colorName(i) }),
      })
    const input = h('input', { class: 'yj-input', name: 'nick', maxlength: 12, placeholder: t('identity.placeholder') })
    input.value = initial
    wrap.append(
      h(
        'form',
        { class: 'yj-id yj-glass u', style: colorStyle(colorIdx), autocomplete: 'off' },
        h('div', { class: 'yj-id-av' }, h('span', { class: 'yj-av u', style: `${colorStyle(colorIdx)}--s:56px` }, '?')),
        h('h2', null, t('identity.title')),
        h('p', { class: 'yj-id-sub' }, t('identity.sub')),
        input,
        h('div', { class: 'yj-id-hint', hidden: true }),
        h('div', { class: 'yj-id-color' }, t('identity.colorLabel'), h('b', null, colorName(colorIdx)), h('span', { class: 'yj-id-swatches' }, PALETTE.map(swatch))),
        h('p', { class: 'yj-id-note' }, t('identity.note')),
        online.length ? h('p', { class: 'yj-id-online' }, t('identity.online', { names: joinList(online.map((p) => p.name)) })) : null,
        h('button', { class: 'yj-btn is-primary yj-id-go', type: 'submit', disabled: true }, t('identity.enter')),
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
      hint.textContent = dup ? t('identity.dupHint', { name: v }) : ''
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
