// 注入层的核心：宿主、总线、在线的人、身份、参数、功能开关、启动器、悬浮窗。各功能模块只依赖这里。
import { createHost } from './host.js'
import { createBus } from './bus.js'
import { createStore } from './store.js'
import { createConfig } from './config.js'
import { createFeatures } from './features.js'
import { createLauncher } from './launcher.js'
import { createTopbar } from './topbar.js'
import { createWindowManager } from '../ui/windows.js'
import { attachTooltips } from '../ui/tooltip.js'

export function createOverlay({ adapter, runtime, config } = {}) {
  const host = createHost()
  const bus = createBus()
  const ctx = { host, bus, adapter, runtime: runtime ?? config ?? null }
  ctx.store = createStore(bus)
  ctx.config = createConfig(bus)
  // 悬浮窗不许压住 OpenCode 的输入框和发送按钮：把输入框的矩形交给窗口管理器当禁区
  ctx.windows = createWindowManager(host, bus, { keepOut: () => adapter.composer()?.getBoundingClientRect() || null })
  ctx.launcher = createLauncher(ctx) // 右下角：只放聊天
  ctx.topbar = createTopbar(ctx) // 会话标题栏右侧：文件、在线人数、这个会话里的人
  ctx.features = createFeatures(ctx)
  // 提示挂在最上面一层，对话框里的东西（比如昵称对话框的色条）也能显示提示
  attachTooltips(host.root, host.layers.modal)
  return ctx
}
