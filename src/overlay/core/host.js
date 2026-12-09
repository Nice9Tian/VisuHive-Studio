// 注入层的宿主：往 <html> 下挂一个 Shadow DOM 容器，所有界面都画在里面，不碰页面自己的 DOM。
import baseCss from './host.css?inline'

const LAYERS = ['presence', 'eyes', 'cursors', 'windows', 'dock', 'toast', 'modal']

export function createHost() {
  const el = document.createElement('yj-overlay')
  el.style.cssText = 'position:fixed;inset:0;display:block;pointer-events:none;z-index:2147483000;contain:layout style;'
  document.documentElement.appendChild(el)
  const root = el.attachShadow({ mode: 'open' })
  const base = document.createElement('style')
  base.textContent = baseCss
  root.appendChild(base)
  const wrap = document.createElement('div')
  wrap.className = 'yj-root'
  root.appendChild(wrap)
  const layers = {}
  for (const n of LAYERS) {
    const l = document.createElement('div')
    l.className = `yj-layer yj-layer-${n}`
    wrap.appendChild(l)
    layers[n] = l
  }

  // 主题跟着 OpenCode 走：读 <html data-color-scheme>
  const syncScheme = () => (el.dataset.scheme = document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light')
  syncScheme()
  const mo = new MutationObserver(syncScheme)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-scheme'] })

  // 手机宽度（<= 760px 或 ?mobile=1）：悬浮窗变底部抽屉、不显示光标与小眼睛
  const mq = matchMedia('(max-width: 760px)')
  const forceMobile = () => new URLSearchParams(location.search).get('mobile') === '1'
  const isMobile = () => forceMobile() || mq.matches
  const listeners = new Set()
  const syncMobile = () => {
    const m = isMobile()
    el.toggleAttribute('data-mobile', m)
    listeners.forEach((fn) => fn(m))
  }
  syncMobile()
  mq.addEventListener('change', syncMobile)

  // 一个共用的逐帧循环，各模块挂自己的布局函数
  const frames = new Set()
  let raf = 0
  const loop = (now) => {
    raf = 0
    for (const fn of [...frames]) {
      try {
        fn(now)
      } catch (e) {
        console.error('[yj] frame', e)
      }
    }
    if (frames.size) raf = requestAnimationFrame(loop)
  }

  return {
    el,
    root,
    layers,
    get scheme() {
      return el.dataset.scheme
    },
    get mobile() {
      return isMobile()
    },
    onMobileChange(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    addStyle(css) {
      const s = document.createElement('style')
      s.textContent = css
      root.insertBefore(s, wrap)
      return () => s.remove()
    },
    onFrame(fn) {
      frames.add(fn)
      if (!raf) raf = requestAnimationFrame(loop)
      return () => frames.delete(fn)
    },
    destroy() {
      mo.disconnect()
      mq.removeEventListener('change', syncMobile)
      cancelAnimationFrame(raf)
      el.remove()
    },
  }
}
