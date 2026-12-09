// 极简提示：给带 data-tip 的元素在悬停时显示一行字。挂在某个 Shadow DOM 层上。
export function attachTooltips(root, layer) {
  const tip = document.createElement('div')
  tip.className = 'yj-tip'
  layer.appendChild(tip)
  let cur = null
  const over = (e) => {
    const t = e.composedPath().find((n) => n instanceof Element && n.dataset && n.dataset.tip)
    if (t === cur) return
    cur = t
    if (!t) return tip.classList.remove('is-on')
    tip.textContent = t.dataset.tip
    const r = t.getBoundingClientRect()
    tip.style.left = '0px'
    tip.style.top = '0px'
    const w = tip.offsetWidth
    const h = tip.offsetHeight
    let x = r.left + r.width / 2 - w / 2
    x = Math.max(6, Math.min(innerWidth - w - 6, x))
    let y = r.top - h - 6
    if (y < 6) y = r.bottom + 6
    tip.style.left = `${x}px`
    tip.style.top = `${y}px`
    tip.classList.add('is-on')
  }
  const out = (e) => {
    if (!e.relatedTarget || !root.contains(e.relatedTarget)) {
      cur = null
      tip.classList.remove('is-on')
    }
  }
  root.addEventListener('pointerover', over)
  root.addEventListener('pointerout', out)
  return () => {
    root.removeEventListener('pointerover', over)
    root.removeEventListener('pointerout', out)
    tip.remove()
  }
}
