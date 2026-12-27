// Demo in-memory file tree (mock mode fallback for desktop-files API).
import { getIntlLocale, getLocale, t } from '../../i18n/index.js'

const L = (en, zh, ja) => {
  const loc = getLocale()
  return loc === 'zh-CN' ? zh : loc === 'ja' ? ja : en
}

const todayAt = (time) => t('common.todayAt', { time })
const yestAt = (time) => t('common.yesterdayAt', { time })
const daysAgo = (n) => t('common.daysAgo', { n })
const dateLabel = (m, d) =>
  new Intl.DateTimeFormat(getIntlLocale(), { month: 'short', day: 'numeric' }).format(new Date(2026, m - 1, d))

const D = (name, mtime = todayAt('09:12'), extra = {}) => ({ name, dir: true, mtime, ...extra })
const F = (name, size, mtime = todayAt('09:12')) => ({ name, dir: false, size, mtime })

export const HOME = '~'
export const PROJECT = '~/yujian-studio-projects/demo'

export function createFakeFs() {
  const clipDir = t('fs.dir.clipboard')
  const deskDir = t('fs.dir.desktop')
  const assetsDir = t('fs.dir.assets')
  const oldReportsDir = t('fs.dir.oldReports')
  const clipPath = `${HOME}/${clipDir}`
  const deskPath = `${HOME}/${deskDir}`
  const assetsPath = `~/yujian-studio-projects/${assetsDir}`
  const tree = {
    '~': [D('yujian-studio-projects', todayAt('10:41')), D(clipDir, yestAt('18:20')), D(deskDir, dateLabel(11, 28))],
    [clipPath]: [F(L('Screenshot 2026-12-03 18.20.png', '截图 2026-12-03 18.20.png', 'スクリーンショット 2026-12-03 18.20.png'), 482_113, yestAt('18:20'))],
    [deskPath]: [],
    '~/yujian-studio-projects': [D('demo', todayAt('10:41')), D(assetsDir, dateLabel(12, 1)), F(L('notes.md', '笔记.md', 'メモ.md'), 3_912, dateLabel(12, 2))],
    [assetsPath]: [
      F(L('login-design.pdf', '登录页设计稿.pdf', 'ログイン画面デザイン.pdf'), 2_481_220, dateLabel(12, 1)),
      F(L('palette.png', '配色.png', 'カラーパレット.png'), 188_402, dateLabel(12, 1)),
    ],
    '~/yujian-studio-projects/demo': [
      D('src', todayAt('10:41')), D('scripts', todayAt('09:30')), D('public', dateLabel(11, 30)), D('reports', todayAt('09:31')),
      F('package.json', 1_284, todayAt('10:02')), F('README.md', 4_210, daysAgo(3)), F('tsconfig.json', 612, dateLabel(11, 30)), F('vite.config.ts', 402, dateLabel(11, 30)), F('.mailmap', 98, todayAt('09:20')),
    ],
    '~/yujian-studio-projects/demo/src': [
      D('components', todayAt('10:41')), D('hooks', todayAt('10:38')), D('lib', todayAt('10:12')), D('pages', todayAt('10:40')),
      F('App.tsx', 2_311, todayAt('10:02')), F('main.tsx', 386, dateLabel(11, 30)), F('styles.css', 5_806, dateLabel(12, 2)),
    ],
    '~/yujian-studio-projects/demo/src/components': [F('LoginForm.tsx', 2_904, todayAt('10:41')), F('LoginForm.module.css', 712, todayAt('10:30')), F('OAuthButtons.tsx', 1_630, todayAt('10:35')), F('OAuthButtons.module.css', 402, todayAt('10:30')), F('UploadProgress.tsx', 1_877, todayAt('10:20')), F('Header.tsx', 1_140, dateLabel(12, 2))],
    '~/yujian-studio-projects/demo/src/hooks': [F('useAuth.ts', 3_120, dateLabel(12, 2)), F('useRememberMe.ts', 702, todayAt('10:38')), F('useUpload.ts', 4_388, todayAt('10:18'))],
    '~/yujian-studio-projects/demo/src/lib': [F('validators.ts', 811, todayAt('10:12')), F('api.ts', 2_045, dateLabel(12, 1))],
    '~/yujian-studio-projects/demo/src/pages': [F('Login.tsx', 4_982, todayAt('10:40')), F('Login.module.css', 388, todayAt('10:30')), F('Upload.tsx', 3_301, todayAt('10:20'))],
    '~/yujian-studio-projects/demo/scripts': [F('weekly_report.py', 3_402, todayAt('09:30')), F('README.md', 1_210, todayAt('09:28')), F('fake-upload.mjs', 1_660, yestAt('16:02'))],
    '~/yujian-studio-projects/demo/public': [F('logo.svg', 1_902, dateLabel(11, 30)), F('og.png', 64_210, dateLabel(11, 30))],
    '~/yujian-studio-projects/demo/reports': [F('2026-11-27.md', 2_114, dateLabel(11, 27)), F('2026-12-04.md', 2_390, todayAt('09:31'))],
  }
  const trash = [
    { ...F('Login.old.tsx', 21_440, todayAt('09:58')), from: '~/yujian-studio-projects/demo/src/pages' },
    { ...F(L('temp.txt', '临时.txt', '一時メモ.txt'), 120, yestAt('20:11')), from: '~/yujian-studio-projects' },
    { ...D(oldReportsDir, dateLabel(11, 29)), from: '~/yujian-studio-projects/demo' },
  ]
  return {
    list: (path) => (tree[path] || []).slice().sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, getIntlLocale()) : a.dir ? -1 : 1)),
    count: (path) => (tree[path] || []).length,
    exists: (path) => path in tree,
    add(path, entry) {
      tree[path] = tree[path] || []
      tree[path].push(entry)
      if (entry.dir) tree[`${path}/${entry.name}`] = []
    },
    remove(path, name) {
      const i = (tree[path] || []).findIndex((e) => e.name === name)
      if (i < 0) return null
      const [e] = tree[path].splice(i, 1)
      trash.unshift({ ...e, from: path, mtime: t('common.justNow') })
      return e
    },
    rename(path, name, next) {
      const e = (tree[path] || []).find((x) => x.name === name)
      if (!e) return
      if (e.dir) {
        tree[`${path}/${next}`] = tree[`${path}/${name}`] || []
        delete tree[`${path}/${name}`]
      }
      e.name = next
      e.mtime = t('common.justNow')
    },
    trash: () => trash,
    restore(i) {
      const [e] = trash.splice(i, 1)
      if (e) {
        const { from, ...rest } = e
        tree[from] = tree[from] || []
        tree[from].push(rest)
      }
    },
    purge(i) {
      trash.splice(i, 1)
    },
  }
}

export function fmtSize(n) {
  if (n == null) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function fileIcon(name) {
  if (/\.(png|jpe?g|gif|svg|webp)$/i.test(name)) return 'fileImg'
  if (/\.(tsx?|jsx?|mjs|py|css|json)$/i.test(name)) return 'fileCode'
  if (/\.(md|txt|pdf)$/i.test(name)) return 'fileText'
  return 'file'
}

export function fileKind(name) {
  const lower = String(name || '').toLowerCase()
  if (lower.endsWith('.md')) return { kind: 'md', badge: 'MD' }
  if (lower.endsWith('.tsx')) return { kind: 'code', badge: 'TSX' }
  if (lower.endsWith('.ts')) return { kind: 'code', badge: 'TS' }
  if (lower.endsWith('.jsx')) return { kind: 'code', badge: 'JSX' }
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return { kind: 'code', badge: 'JS' }
  if (lower.endsWith('.py')) return { kind: 'code', badge: 'PY' }
  if (lower.endsWith('.css')) return { kind: 'code', badge: 'CSS' }
  if (lower.endsWith('.json')) return { kind: 'json', badge: 'JSON' }
  if (/\.(png|jpe?g|gif|svg|webp)$/i.test(lower)) return { kind: 'img', badge: lower.split('.').pop().toUpperCase() }
  if (lower.endsWith('.pdf')) return { kind: 'pdf', badge: 'PDF' }
  if (lower.endsWith('.txt')) return { kind: 'pdf', badge: 'TXT' }
  return { kind: 'generic', badge: '' }
}

const getSampleContent = () => ({
  'package.json': `{
  "name": "yujian-demo-app",
  "version": "1.2.0",
  "private": true,
  "scripts": {
    "dev": "vite --port 5173",
    "build": "tsc && vite build",
    "test": "vitest run"
  },
  "dependencies": {
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  }
}`,
  'README.md': L(
    `# Demo Project\n\nSample frontend app illustrating the collaborative workspace, file manager, and login flow.\n\n## Quick start\n\n\`\`\`bash\nnpm install\nnpm run dev\n\`\`\`\n\n## Structure\n- \`src/components\` — login form, OAuth buttons, upload progress\n- \`src/hooks\` — auth and upload state\n- \`scripts/\` — automated weekly report script`,
    `# Demo 项目\n\n用于演示协作工作区、文件管理与登录流程的前端示例。\n\n## 快速开始\n\n\`\`\`bash\nnpm install\nnpm run dev\n\`\`\`\n\n## 目录结构\n- \`src/components\` — 登录表单、OAuth 按钮、上传进度条\n- \`src/hooks\` — 认证与上传状态管理\n- \`scripts/\` — 周报自动生成脚本`,
    `# Demo プロジェクト\n\nコラボワークスペース、ファイル管理、ログインフローのサンプルフロントエンド。\n\n## クイックスタート\n\n\`\`\`bash\nnpm install\nnpm run dev\n\`\`\`\n\n## ディレクトリ構成\n- \`src/components\` — ログインフォーム、OAuth ボタン、アップロード進捗\n- \`src/hooks\` — 認証・アップロード状態管理\n- \`scripts/\` — 週報自動生成スクリプト`,
  ),
  'tsconfig.json': `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "jsx": "react-jsx",
    "strict": true,
    "moduleResolution": "bundler"
  },
  "include": ["src"]
}`,
  'vite.config.ts': `import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true },
})`,
  '.mailmap': `Lin Xiao <lin@yujian.studio> <xiao.lin@old.dev>
Wang Kai <wang@yujian.studio> <wkai@yujian.studio>`,
  'App.tsx': `import { Login } from './pages/Login'
import { Header } from './components/Header'
import './styles.css'

export function App() {
  return (
    <main className="app-shell">
      <Header />
      <Login />
    </main>
  )
}`,
  'LoginForm.tsx': `import { useState } from 'react'
import { useAuth } from '../hooks/useAuth'
import styles from './LoginForm.module.css'

export function LoginForm() {
  const { signIn, loading } = useAuth()
  const [email, setEmail] = useState('')
  return (
    <form className={styles.form} onSubmit={(e) => { e.preventDefault(); signIn(email) }}>
      <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="${L('Work email', '工作邮箱', '業務用メール')}" />
      <button disabled={loading}>{loading ? '${L('Signing in…', '登录中…', 'ログイン中…')}' : '${L('Continue', '继续', '次へ')}'}</button>
    </form>
  )
}`,
  'weekly_report.py': `#!/usr/bin/env python3
"""Aggregate git commits into a weekly markdown report."""
from datetime import date

def build_report(commits: list[str]) -> str:
    header = f"# ${L('Weekly Report', '周报', '週報')} {date.today().isoformat()}\\n"
    return header + "\\n".join(f"- {c}" for c in commits)
`,
})

export function previewContent(path, name, entry) {
  const fk = fileKind(name)
  const samples = getSampleContent()
  if (fk.kind === 'img') {
    return {
      mode: 'visual',
      kind: 'img',
      badge: fk.badge,
      meta: `${fmtSize(entry?.size)} · ${L('Image asset', '图片资源', '画像リソース')}`,
      caption: `${path.replace(/^~\/?/, '')}/${name}`,
    }
  }
  if (name.toLowerCase().endsWith('.pdf')) {
    return {
      mode: 'visual',
      kind: 'pdf',
      badge: 'PDF',
      meta: `${fmtSize(entry?.size)} · ${L('PDF document (12 pages)', 'PDF 文档（12 页）', 'PDF ドキュメント（12ページ）')}`,
      caption: `${path.replace(/^~\/?/, '')}/${name}`,
    }
  }
  if (samples[name]) {
    return { mode: 'text', text: samples[name] }
  }
  if (fk.kind === 'md') {
    return {
      mode: 'text',
      text: L(
        `# ${name.replace(/\.md$/i, '')}\n\n- Path: \`${path}/${name}\`\n- Updated: ${entry?.mtime || t('common.justNow')}\n\n> Stored in the workspace for collaborative viewing and download.`,
        `# ${name.replace(/\.md$/i, '')}\n\n- 路径：\`${path}/${name}\`\n- 更新时间：${entry?.mtime || t('common.justNow')}\n\n> 该文档保存在工作区中，支持协作查看与下载。`,
        `# ${name.replace(/\.md$/i, '')}\n\n- パス：\`${path}/${name}\`\n- 更新日時：${entry?.mtime || t('common.justNow')}\n\n> ワークスペースに保存され、共同閲覧とダウンロードが可能です。`,
      ),
    }
  }
  if (fk.kind === 'code') {
    return {
      mode: 'text',
      text: `// ${path}/${name}\n// Updated: ${entry?.mtime || t('common.justNow')}\n\nexport const moduleName = ${JSON.stringify(name)}\n`,
    }
  }
  return {
    mode: 'text',
    text: L(
      `File: ${name}\nPath: ${path}/${name}\nSize: ${fmtSize(entry?.size)}\nModified: ${entry?.mtime || t('common.justNow')}`,
      `文件：${name}\n路径：${path}/${name}\n大小：${fmtSize(entry?.size)}\n修改时间：${entry?.mtime || t('common.justNow')}`,
      `ファイル：${name}\nパス：${path}/${name}\nサイズ：${fmtSize(entry?.size)}\n更新日時：${entry?.mtime || t('common.justNow')}`,
    ),
  }
}
