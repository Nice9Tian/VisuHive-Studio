// 用 DOM 构建代替拼 innerHTML：字符串一律作为文本节点放进去，属性一律走 setAttribute / dataset。
// 用户内容（昵称、聊天、文件名、路径、会话名……）只能这样进页面。
// innerHTML 只留给不含任何外部数据的静态模板和图标（icon() 的 SVG 字符串），用 raw() 明确标出来。
const RAW = Symbol('raw')

// 静态标记（图标 SVG 等），调用方保证里面没有外部数据
export const raw = (html) => ({ [RAW]: html })

function toNode(c) {
  if (c instanceof Node) return c
  if (c && c[RAW] != null) {
    const t = document.createElement('template')
    t.innerHTML = c[RAW]
    return t.content
  }
  return document.createTextNode(String(c))
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === '') continue
    el.append(toNode(c))
  }
}

// h('div', { class, style, dataset: {...}, onclick, 'data-tip': ... }, ...children)
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag)
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue
      if (k === 'class') el.className = v
      else if (k === 'dataset') Object.assign(el.dataset, v)
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v)
      else el.setAttribute(k, v === true ? '' : String(v))
    }
  }
  append(el, children)
  return el
}

// 换掉一个元素的全部内容
export function fill(el, ...children) {
  el.replaceChildren()
  append(el, children)
  return el
}
