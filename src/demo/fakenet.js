// 假网络：假用户发出的事件延迟 0.5～1 秒才到总线（每人的延迟慢慢漂移，同一人的事件保持先后顺序）。
export function createFakeNet(bus, { min = 500, max = 1000 } = {}) {
  const last = new Map()
  const timers = new Set()
  const phase = new Map()
  return {
    send(userId, type, payload) {
      const now = performance.now()
      if (!phase.has(userId)) phase.set(userId, phase.size * 2.1)
      const lat = min + (max - min) * (0.5 + 0.5 * Math.sin(now / 3100 + phase.get(userId)))
      const at = Math.max(now + lat, (last.get(userId) || 0) + 1)
      last.set(userId, at)
      const id = setTimeout(() => {
        timers.delete(id)
        bus.emit(type, payload)
      }, at - now)
      timers.add(id)
    },
    flush() {
      timers.forEach(clearTimeout)
      timers.clear()
      last.clear()
    },
  }
}
