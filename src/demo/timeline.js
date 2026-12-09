// 时间线引擎：按演示时间推进假用户，把他们的动作经假网络发到总线（和以后服务器推来的事件一样）。
import { createCursorSender } from '../overlay/cursors/sampler.js'
import { USERS, SCRIPTS, DURATION, DIRECTORY, SEED_CHAT, measureTarget } from './script.js'

export function createTimeline(ctx, net) {
  const { bus, adapter, config } = ctx
  let t = 0
  let playing = false
  let speed = 1
  let last = performance.now()
  let raf = 0
  const listeners = new Set()

  const users = USERS.map((u) => {
    const s = { u, script: SCRIPTS[u.id], loc: null, sessionId: null, lastView: 0, joined: false }
    s.sender = createCursorSender({
      rate: () => config.get('sendRate'),
      send: (sample) => net.send(u.id, 'peer:cursor', { id: u.id, sessionId: s.sessionId, ...sample }),
    })
    return s
  })

  // 刚连上时服务器给的：通讯录（含不在线的人）和以前的聊天记录
  function seedChat() {
    const now = Date.now()
    bus.emit('chat:directory', { users: DIRECTORY.map(({ ago, ...u }) => ({ ...u, lastSeen: ago ? now - ago * 60_000 : now })) })
    SEED_CHAT.forEach((m, i) => bus.emit('chat:message', { id: `seed-${i}`, from: m.from, to: m.to, text: m.text, seen: m.seen, ts: now - m.ago * 60_000 }))
  }

  const same = (a, b) => a && b && a.kind === b.kind && a.sessionId === b.sessionId && a.path === b.path

  function fireEvents(from, to, s) {
    for (const ev of s.script.events) {
      if (ev.at > from && ev.at <= to && ev.chat) net.send(s.u.id, 'chat:message', { id: `${s.u.id}-${String(ev.at).replace('.', '_')}-${Date.now()}`, from: s.u.id, text: ev.chat, to: ev.to, ts: Date.now() })
    }
  }

  // direct=true：不经假网络、立刻到（相当于刚连上时服务器给的一份现状）
  function apply(now, emitCursor = true, direct = false) {
    const send = direct ? (_id, type, payload) => bus.emit(type, payload) : net.send
    if (adapter.sessionId() === 'A') measureTarget()
    for (const s of users) {
      if (!s.joined) {
        s.joined = true
        send(s.u.id, 'peer:join', { id: s.u.id, name: s.u.name, colorIdx: s.u.colorIdx })
      }
      const st = s.script.state(t)
      if (!same(st.loc, s.loc)) {
        s.loc = st.loc
        send(s.u.id, 'peer:location', { id: s.u.id, loc: st.loc })
      }
      s.sessionId = st.loc.kind === 'session' ? st.loc.sessionId : null
      if (st.view && now - s.lastView > 200) {
        s.lastView = now
        send(s.u.id, 'peer:view', { id: s.u.id, ...st.view })
      }
      if (emitCursor && st.cursor) {
        // 假用户的屏幕坐标按我的布局近似（只用来在发送端判断「晃」）
        const px = st.view?.sessionId === adapter.sessionId() ? adapter.resolveAnchor(st.cursor) : null
        s.sender.push(st.cursor, px, now)
      }
    }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame)
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    if (!playing) return
    const prev = t
    t += dt * speed
    if (t >= DURATION) {
      for (const s of users) fireEvents(prev, DURATION, s)
      t -= DURATION
      for (const s of users) fireEvents(-1, t, s)
    } else for (const s of users) fireEvents(prev, t, s)
    apply(now)
    listeners.forEach((fn) => fn(api.state()))
  }

  const api = {
    state: () => ({ t, playing, speed, duration: DURATION }),
    onTick(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    play() {
      playing = true
      last = performance.now()
      if (!raf) raf = requestAnimationFrame(frame)
      listeners.forEach((fn) => fn(api.state()))
    },
    pause() {
      playing = false
      listeners.forEach((fn) => fn(api.state()))
    },
    setSpeed(v) {
      speed = v
      listeners.forEach((fn) => fn(api.state()))
    },
    // 跳到某一时刻：之前该发的聊天按当时的时间补上
    seek(sec) {
      t = Math.max(0, Math.min(DURATION - 0.01, sec))
      for (const s of users)
        for (const ev of s.script.events)
          if (ev.at <= t && ev.chat) bus.emit('chat:message', { id: `${s.u.id}-${String(ev.at).replace('.', '_')}`, from: s.u.id, text: ev.chat, to: ev.to, ts: Date.now() - (t - ev.at) * 1000 })
      listeners.forEach((fn) => fn(api.state()))
    },
    restart() {
      net.flush()
      t = 0
      bus.emit('chat:clear')
      seedChat()
      for (const s of users) {
        s.loc = null
        s.lastView = 0
      }
      apply(performance.now(), false, true)
      listeners.forEach((fn) => fn(api.state()))
    },
    // 让假用户先上线（显示在线名单、占好颜色），时间线还不走
    joinAll() {
      apply(performance.now(), false, true)
      seedChat()
      if (!raf) raf = requestAnimationFrame(frame)
    },
  }
  return api
}
