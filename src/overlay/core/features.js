// 功能开关：五个模块互相独立。开 = 挂上（mount），关 = 整个卸掉（unmount 清掉它加的一切）。
// 真实现时开关在仪表盘上；演示里放在演示控制条。没有个人的「暂停共享」。
export function createFeatures(ctx) {
  const defs = new Map()
  const live = new Map()
  const api = {
    define(key, label, mount) {
      defs.set(key, { key, label, mount })
    },
    set(key, on) {
      const def = defs.get(key)
      if (!def) return
      if (on && !live.has(key)) {
        live.set(key, def.mount(ctx))
      } else if (!on && live.has(key)) {
        live.get(key).unmount()
        live.delete(key)
      } else return
      ctx.bus.emit('features:changed', { key, on })
    },
    isOn: (key) => live.has(key),
    list: () => [...defs.values()].map((d) => ({ key: d.key, label: d.label, on: live.has(d.key) })),
  }
  return api
}
