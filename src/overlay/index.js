// 注入层入口。以后真实现时：一个 <script> 调 createOverlay + installFeatures，开关来自仪表盘。
import { createOverlay } from './core/index.js'
import { mountFiles } from './files/files.js'
import { mountChat } from './chat/chat.js'
import { mountPresence } from './presence/presence.js'
import { mountEyes } from './eyes/eyes.js'
import { mountCursors } from './cursors/cursors.js'

export { createOverlay }

export const FEATURES = [
  ['files', '文件面板', mountFiles],
  ['chat', '聊天板', mountChat],
  ['presence', '在场与会话气泡', mountPresence],
  ['eyes', '视图位置小眼睛', mountEyes],
  ['cursors', '光标', mountCursors],
]

export function installFeatures(ctx, enabled = FEATURES.map((f) => f[0])) {
  for (const [key, label, mount] of FEATURES) ctx.features.define(key, label, mount)
  for (const [key] of FEATURES) if (enabled.includes(key)) ctx.features.set(key, true)
}
