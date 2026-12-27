// 每个功能模块用一个 disposer 收集自己加的东西；关掉模块时一次清干净，不留痕迹。
export function createDisposer(ctx) {
  const fns = []
  const d = {
    add(fn) {
      fns.push(fn)
      return fn
    },
    on(type, fn) {
      return d.add(ctx.bus.on(type, fn))
    },
    listen(target, type, fn, opts) {
      target.addEventListener(type, fn, opts)
      return d.add(() => target.removeEventListener(type, fn, opts))
    },
    style(css) {
      return d.add(ctx.host.addStyle(css))
    },
    el(node, parent) {
      parent.appendChild(node)
      d.add(() => node.remove())
      return node
    },
    frame(fn) {
      return d.add(ctx.host.onFrame(fn))
    },
    timeout(fn, ms) {
      const id = setTimeout(fn, ms)
      d.add(() => clearTimeout(id))
      return id
    },
    dispose() {
      while (fns.length) {
        try {
          fns.pop()()
        } catch (e) {
          console.error('[yj] dispose error', e)
        }
      }
    },
  }
  return d
}
