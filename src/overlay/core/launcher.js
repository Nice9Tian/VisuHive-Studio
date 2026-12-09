// 启动器：右下角一条竖着的胶囊，放各模块的入口（在线的人、文件、聊天）。
// 每帧检查一次，和 OpenCode 的输入框、发送按钮重叠就挪到输入框上方；吸附侧栏打开时让到侧栏左边。
import css from './launcher.css?inline'
import { icon } from '../ui/icons.js'
import { avatarEl } from '../ui/avatar.js'
import { h, fill } from '../ui/dom.js'

export function createLauncher(ctx) {
  const { host, adapter } = ctx
  const removeStyle = host.addStyle(css)
  const dock = document.createElement('div')
  dock.className = 'yj-dock yj-glass'
  dock.hidden = true
  host.layers.dock.appendChild(dock)
  const toast = document.createElement('div')
  toast.className = 'yj-peek yj-glass'
  host.layers.toast.appendChild(toast)
  const items = new Map()
  let toastTimer = 0
  let toastOwner = null
  const hideToast = () => {
    clearTimeout(toastTimer)
    toast.classList.remove('is-on')
    toast.onclick = null
    toastOwner = null
  }

  const render = () => {
    const list = [...items.values()].sort((a, b) => a.order - b.order)
    dock.hidden = list.length === 0
    list.forEach((it, i) => {
      dock.appendChild(it.btn)
      it.btn.classList.toggle('has-sep', i > 0 && it.group !== list[i - 1].group)
    })
  }

  const place = () => {
    if (dock.hidden) return
    const mobile = host.mobile
    // 移动端聊天入口已整合至顶栏，隐藏右下角悬浮启动器以避免遮挡底部操作栏与发送按钮
    dock.style.display = mobile ? 'none' : ''
    if (mobile) return
    // 有窗口吸附在右侧时：启动器横过来，放进吸附侧栏底部留出的那一条里，不压 OpenCode 的消息栏
    const foot = ctx.windows.dockFoot()
    dock.classList.toggle('is-row', mobile || !!foot)
    if (foot) {
      dock.style.right = `${innerWidth - foot.right + 10}px`
      dock.style.bottom = `${innerHeight - foot.bottom + (foot.height - dock.offsetHeight) / 2}px`
      return
    }
    const right = mobile ? 10 : 14
    let bottom = mobile ? 10 : 18
    const w = dock.offsetWidth
    const h = dock.offsetHeight
    const drawer = ctx.windows.drawerTop()
    const comp = adapter.composer()?.getBoundingClientRect()
    if (drawer != null) bottom = innerHeight - drawer + 10
    else if (comp && comp.width) {
      const box = { left: innerWidth - right - w, right: innerWidth - right, top: innerHeight - bottom - h, bottom: innerHeight - bottom }
      const hit = !(box.right < comp.left - 8 || box.left > comp.right + 8 || box.bottom < comp.top - 8 || box.top > comp.bottom + 8)
      if (hit) bottom = innerHeight - comp.top + 10
    }
    dock.style.right = `${right}px`
    dock.style.bottom = `${bottom}px`
  }
  const offFrame = host.onFrame(place)

  return {
    el: dock,
    rect: () => (dock.hidden ? null : dock.getBoundingClientRect()),
    register({ key, order = 0, group = 'main', iconName, label, onClick }) {
      const btn = document.createElement('button')
      btn.className = 'yj-dock-btn'
      btn.dataset.yjLauncher = key
      btn.dataset.tip = label
      btn.innerHTML = `${iconName ? icon(iconName) : ''}<span class="yj-dock-content"></span><span class="yj-badge" hidden></span><span class="yj-dock-slot" data-slot="presence:launcher-${key}"></span>`
      btn.addEventListener('click', () => onClick?.())
      const it = { key, order, group, btn }
      items.set(key, it)
      render()
      return {
        btn,
        content: btn.querySelector('.yj-dock-content'),
        setBadge(n) {
          const b = btn.querySelector('.yj-badge')
          b.hidden = !n
          b.textContent = n > 99 ? '99+' : n
        },
        setActive(on) {
          btn.classList.toggle('is-active', on)
        },
        // 短暂的小预览：从启动器旁边冒出来几秒
        peek({ who, where, text, onClick: onPeek }) {
          fill(toast, avatarEl(who, 20), h('div', { class: 'yj-peek-body' }, h('div', { class: 'yj-peek-name' }, who.name, where ? h('span', { class: 'yj-peek-where' }, ` · ${where}`) : null), h('div', { class: 'yj-peek-text' }, text)))
          toastOwner = key
          toast.onclick = () => {
            hideToast()
            onPeek?.()
          }
          toast.classList.add('is-on')
          // 从启动器上方冒出来，右边对齐启动器（不挡输入框和发送按钮）
          const dr = dock.getBoundingClientRect()
          toast.style.left = `${Math.max(8, dr.right - toast.offsetWidth)}px`
          toast.style.top = `${dr.top - toast.offsetHeight - 10}px`
          clearTimeout(toastTimer)
          toastTimer = setTimeout(() => toast.classList.remove('is-on'), 4200)
        },
        hidePeek() {
          if (toastOwner === key) hideToast()
        },
        remove() {
          // 模块关掉时，它冒出来的预览一起收掉（不留痕迹，也不让点击去开已经销毁的窗口）
          if (toastOwner === key) hideToast()
          btn.remove()
          items.delete(key)
          render()
        },
      }
    },
    destroy() {
      offFrame()
      clearTimeout(toastTimer)
      dock.remove()
      toast.remove()
      removeStyle()
    },
  }
}
