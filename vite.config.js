import { defineConfig } from 'vite'

// Dev server configuration driven by environment variables:
//   MOCK_HOST          - bind address (default: 127.0.0.1)
//   MOCK_PORT          - listening port (required for `vite` dev server)
//   MOCK_ALLOWED_HOSTS - comma-separated allowed Host headers (default: localhost)
//   PROMPTCUT_TARGET   - PromptCut backend URL (default: http://127.0.0.1:20002)
//   OPENCODE_TARGET    - optional OpenCode backend URL (proxies /opencode with ws)
//   FILES_TARGET       - optional Files backend URL (proxies /files)
//   COLLAB_TARGET      - optional Collab backend URL (proxies /collab with ws)
const envAllowedHosts = (process.env.MOCK_ALLOWED_HOSTS || '')
  .split(',')
  .map((h) => h.trim())
  .filter(Boolean)
const allowedHosts = envAllowedHosts.length ? envAllowedHosts : ['localhost']

export default defineConfig(({ command }) => {
  const host = process.env.MOCK_HOST || '127.0.0.1'
  const port = process.env.MOCK_PORT ? Number(process.env.MOCK_PORT) : undefined
  if (command === 'serve' && !port) {
    throw new Error('MOCK_PORT environment variable is required for dev server')
  }

  const promptcutTarget = process.env.PROMPTCUT_TARGET?.trim() || 'http://127.0.0.1:20002'
  // Keep changeOrigin: false so Host matches Origin for PromptCut API guard checks
  const proxy = {
    '/promptcut': { target: promptcutTarget, ws: true },
    '/api': { target: promptcutTarget },
    '/docservice': { target: promptcutTarget, ws: true },
    '/@media': { target: promptcutTarget },
    '/catalog': { target: promptcutTarget },
    '/@cards-dom': { target: promptcutTarget },
  }

  const opencodeTarget = process.env.OPENCODE_TARGET?.trim()
  if (opencodeTarget) {
    proxy['/opencode'] = { target: opencodeTarget, ws: true }
  }

  const filesTarget = process.env.FILES_TARGET?.trim()
  if (filesTarget) {
    proxy['/files'] = { target: filesTarget }
  }

  const collabTarget = process.env.COLLAB_TARGET?.trim()
  if (collabTarget) {
    proxy['/collab'] = { target: collabTarget, ws: true }
  }

  const server = { host, port, strictPort: true, allowedHosts, proxy }
  return {
    base: './',
    server,
    preview: { host, port, strictPort: true, allowedHosts },
    build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
  }
})
