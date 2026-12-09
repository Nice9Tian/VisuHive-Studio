// 可调参数。真实现时由仪表盘下发；演示里由演示控制条改。
export function createConfig(bus) {
  const values = {
    sendRate: 4, // 光标每秒发几次
    interpMs: 300, // 接收端插值时长
    idleMs: 3000, // 几毫秒不动算闲置（变淡）
    // 已归档（默认关）：聊天板里「某某 进入了「某会话」」的系统提示。人一多会刷屏，代码留着，改成 true 就恢复
    chatJoinNotices: false,
  }
  return {
    get: (k) => values[k],
    set(k, v) {
      values[k] = v
      bus.emit('config:changed', { key: k, value: v })
    },
    all: () => ({ ...values }),
  }
}
