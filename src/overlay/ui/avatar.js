import { colorStyle, initialOf } from '../core/palette.js'
import { h } from './dom.js'

// 兜底用的转义；注入层的用户内容一律走 h()/textContent，不拼 innerHTML，这个函数现在没有调用方。
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

// 头像：彩色圆 + 首字
export function avatarEl(p, size = 20, tip) {
  return h('span', { class: 'yj-av u', style: `${colorStyle(p.colorIdx)}--s:${size}px`, 'data-tip': tip }, initialOf(p.name))
}

// 并排的头像，超过 max 个显示 +n。
// 只叠一小条（约 18%，见 host.css .yj-stack），首字在圆心、占宽度中间一半，所以每个人的首字都完整看得见。
export function stackEl(list, size = 20, max = 3, tip = (p) => p.name) {
  const shown = list.length > max ? list.slice(0, max - 1) : list
  const rest = list.length - shown.length
  return h(
    'span',
    { class: 'yj-stack', style: `--s:${size}px` },
    shown.map((p) => avatarEl(p, size, tip(p))),
    rest > 0 ? h('span', { class: 'yj-more', 'data-tip': list.slice(shown.length).map((p) => p.name).join('、') }, `+${rest}`) : null,
  )
}

export function userStyle(p) {
  return colorStyle(p.colorIdx)
}
