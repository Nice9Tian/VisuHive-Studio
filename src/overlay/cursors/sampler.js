// 发送端：把连续的光标移动按「每秒 N 次」抽样发出去，并在本地判断「晃」。
// 晃要在发送端判断：接收端每秒只收到几次位置，看不出来回的快速移动。
// 真实现时我自己的鼠标走这里；演示里假用户的光标也走同一段代码。
export function createCursorSender({ rate, send }) {
  let lastSend = -Infinity
  let pending = null
  const hist = []
  let shakeUntil = 0

  function detectShake(now) {
    // 最近 900ms 里横向来回 ≥4 次、每次 ≥10px，就算在晃
    while (hist.length && now - hist[0].t > 900) hist.shift()
    let dir = 0
    let turns = 0
    let anchorX = hist[0]?.x
    for (const h of hist) {
      const dx = h.x - anchorX
      if (Math.abs(dx) < 10) continue
      const s = Math.sign(dx)
      if (dir && s !== dir) turns++
      dir = s
      anchorX = h.x
    }
    if (turns >= 4) shakeUntil = now + 1400
  }

  return {
    // anchor：页面结构锚点；px：发送端自己屏幕上的坐标（只用来判断晃）
    push(anchor, px, now = performance.now()) {
      pending = anchor
      if (px) {
        hist.push({ x: px.x, t: now })
        detectShake(now)
      }
      if (now - lastSend >= 1000 / rate()) {
        lastSend = now
        send({ anchor: pending, shake: now < shakeUntil })
      }
    },
  }
}
