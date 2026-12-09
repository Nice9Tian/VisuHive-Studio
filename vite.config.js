import { defineConfig } from 'vite'

// 端口必须取自本账号的 port-gate 段：MOCK_PORT=$(port-gate alloc)。
// MOCK_HOST 缺省只听本机；要从 Windows 经 Tailscale 看，设成本机的 Tailscale 地址，并通过 MOCK_ALLOWED_HOSTS 指定额外允许的 Host（逗号分隔）。
const envAllowedHosts = (process.env.MOCK_ALLOWED_HOSTS || '')
  .split(',')
  .map((h) => h.trim())
  .filter(Boolean)
const allowedHosts = envAllowedHosts.length ? envAllowedHosts : ['localhost']

export default defineConfig(({ command }) => {
  const host = process.env.MOCK_HOST || '127.0.0.1'
  const port = process.env.MOCK_PORT ? Number(process.env.MOCK_PORT) : undefined
  if (command === 'serve' && !port) {
    throw new Error('请设置 MOCK_PORT（用 port-gate alloc 拿一个本账号段内的端口）')
  }
  const promptcutTarget = process.env.PROMPTCUT_TARGET || 'http://127.0.0.1:20002'
  // 保持 changeOrigin: false，使 Host 与 Origin 一致，满足 PromptCut 的 apiGuardPlugin 校验
  const proxy = {
    '/promptcut': { target: promptcutTarget, ws: true },
    '/api': { target: promptcutTarget },
    '/docservice': { target: promptcutTarget, ws: true },
    '/@media': { target: promptcutTarget },
    '/catalog': { target: promptcutTarget },
    '/@cards-dom': { target: promptcutTarget },
  }
  const server = { host, port, strictPort: true, allowedHosts, proxy }
  return {
    base: './',
    server,
    preview: { host, port, strictPort: true, allowedHosts },
    build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
  }
})
