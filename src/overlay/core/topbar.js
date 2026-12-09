// 顶栏：挂在 OpenCode 会话标题栏右侧（标题栏自己的按钮左边）的一排入口。
// 不改 OpenCode 的节点：一个浮在标题栏上的横排容器，逐帧对齐到标题栏按钮组的左边。
// 各模块 register({ key, order, el }) 把自己的东西放进来，order 小的在左。
export function createTopbar(ctx) {
  const { host, adapter } = ctx
  const bar = document.createElement('div')
  bar.className = 'yj-top'
  bar.hidden = true
  host.layers.dock.appendChild(bar)
  const removeStyle = host.addStyle(`
.yj-top { position: absolute; left: 0; top: 0; display: flex; align-items: center; gap: 8px; will-change: transform; }
.yj-top[hidden] { display: none; }
.yj-top > [hidden] { display: none; }
/* 顶栏按钮：和标题栏一样高的胶囊 */
.yj-top-btn { position: relative; height: 30px; padding: 0 11px 0 9px; border: 0; border-radius: 15px; display: inline-flex; align-items: center; gap: 6px; background: var(--yj-hover); color: var(--yj-text-base); font-size: 12.5px; cursor: pointer; white-space: nowrap; box-shadow: inset 0 0 0 1px var(--yj-border); }
.yj-top-btn:hover, .yj-top-btn.is-active { background: var(--yj-active); color: var(--yj-text); }
.yj-top-btn .yj-icon { width: 17px; height: 17px; }
:host([data-mobile]) .yj-top { gap: 6px; }
:host([data-mobile]) .yj-top-btn { padding: 0 8px; }
:host([data-mobile]) .yj-top-label { display: none; }
`)
  const items = new Map()
  const render = () => {
    const list = [...items.values()].sort((a, b) => a.order - b.order)
    list.forEach((it) => bar.appendChild(it.el))
    bar.hidden = list.length === 0
  }
  const offFrame = host.onFrame(() => {
    if (bar.hidden || host.mobile) {
      bar.style.visibility = 'hidden'
      return
    }
    const acts = adapter.headerActions()?.getBoundingClientRect()
    const hdr = adapter.header()?.getBoundingClientRect()
    if (!acts || !hdr || !hdr.width) {
      bar.style.visibility = 'hidden'
      return
    }
    bar.style.visibility = ''
    bar.style.transform = `translate(${Math.round(acts.left - 10 - bar.offsetWidth)}px, ${Math.round(hdr.top + hdr.height / 2 - bar.offsetHeight / 2)}px)`
  })
  return {
    el: bar,
    register({ key, order = 0, el }) {
      items.set(key, { key, order, el })
      render()
      return {
        remove() {
          el.remove()
          items.delete(key)
          render()
        },
      }
    },
    destroy() {
      offFrame()
      bar.remove()
      removeStyle()
    },
  }
}
