// 注入层入口。以后真实现时：一个 <script> 调 createOverlay + installFeatures，开关来自仪表盘。
import { createOverlay } from './core/index.js'
import { t } from '../i18n/index.js'
import { mountFiles } from './files/files.js'
import { mountChat } from './chat/chat.js'
import { mountPresence } from './presence/presence.js'
import { mountEyes } from './eyes/eyes.js'
import { mountCursors } from './cursors/cursors.js'

export { createOverlay }

export const FEATURES = [
  ['files', t('feature.files'), mountFiles],
  ['chat', t('feature.chat'), mountChat],
  ['presence', t('feature.presence'), mountPresence],
  ['eyes', t('feature.eyes'), mountEyes],
  ['cursors', t('feature.cursors'), mountCursors],
]

export function installFeatures(ctx, enabled = FEATURES.map((f) => f[0])) {
  for (const [key, label, mount] of FEATURES) ctx.features.define(key, label, mount)
  for (const [key] of FEATURES) if (enabled.includes(key)) ctx.features.set(key, true)
}
