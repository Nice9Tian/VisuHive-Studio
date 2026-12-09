// 演示用的假文件树（以后换成 yj-studio 门户里 desktop-files 的接口）。
const D = (name, mtime = '今天 09:12', extra = {}) => ({ name, dir: true, mtime, ...extra })
const F = (name, size, mtime = '今天 09:12') => ({ name, dir: false, size, mtime })

export const HOME = '~'
export const PROJECT = '~/yujian-studio-projects/demo'

export function createFakeFs() {
  const tree = {
    '~': [D('yujian-studio-projects', '今天 10:41'), D('剪贴板', '昨天 18:20'), D('桌面', '11月28日')],
    '~/剪贴板': [F('截图 2026-12-03 18.20.png', 482_113, '昨天 18:20')],
    '~/桌面': [],
    '~/yujian-studio-projects': [D('demo', '今天 10:41'), D('素材', '12月1日'), F('笔记.md', 3_912, '12月2日')],
    '~/yujian-studio-projects/素材': [F('登录页设计稿.pdf', 2_481_220, '12月1日'), F('配色.png', 188_402, '12月1日')],
    '~/yujian-studio-projects/demo': [
      D('src', '今天 10:41'), D('scripts', '今天 09:30'), D('public', '11月30日'), D('reports', '今天 09:31'),
      F('package.json', 1_284, '今天 10:02'), F('README.md', 4_210, '3天前'), F('tsconfig.json', 612, '11月30日'), F('vite.config.ts', 402, '11月30日'), F('.mailmap', 98, '今天 09:20'),
    ],
    '~/yujian-studio-projects/demo/src': [
      D('components', '今天 10:41'), D('hooks', '今天 10:38'), D('lib', '今天 10:12'), D('pages', '今天 10:40'),
      F('App.tsx', 2_311, '今天 10:02'), F('main.tsx', 386, '11月30日'), F('styles.css', 5_806, '12月2日'),
    ],
    '~/yujian-studio-projects/demo/src/components': [F('LoginForm.tsx', 2_904, '今天 10:41'), F('LoginForm.module.css', 712, '今天 10:30'), F('OAuthButtons.tsx', 1_630, '今天 10:35'), F('OAuthButtons.module.css', 402, '今天 10:30'), F('UploadProgress.tsx', 1_877, '今天 10:20'), F('Header.tsx', 1_140, '12月2日')],
    '~/yujian-studio-projects/demo/src/hooks': [F('useAuth.ts', 3_120, '12月2日'), F('useRememberMe.ts', 702, '今天 10:38'), F('useUpload.ts', 4_388, '今天 10:18')],
    '~/yujian-studio-projects/demo/src/lib': [F('validators.ts', 811, '今天 10:12'), F('api.ts', 2_045, '12月1日')],
    '~/yujian-studio-projects/demo/src/pages': [F('Login.tsx', 4_982, '今天 10:40'), F('Login.module.css', 388, '今天 10:30'), F('Upload.tsx', 3_301, '今天 10:20')],
    '~/yujian-studio-projects/demo/scripts': [F('weekly_report.py', 3_402, '今天 09:30'), F('README.md', 1_210, '今天 09:28'), F('fake-upload.mjs', 1_660, '昨天 16:02')],
    '~/yujian-studio-projects/demo/public': [F('logo.svg', 1_902, '11月30日'), F('og.png', 64_210, '11月30日')],
    '~/yujian-studio-projects/demo/reports': [F('2026-11-27.md', 2_114, '11月27日'), F('2026-12-04.md', 2_390, '今天 09:31')],
  }
  const trash = [
    { ...F('Login.old.tsx', 21_440, '今天 09:58'), from: '~/yujian-studio-projects/demo/src/pages' },
    { ...F('临时.txt', 120, '昨天 20:11'), from: '~/yujian-studio-projects' },
    { ...D('旧周报', '11月29日'), from: '~/yujian-studio-projects/demo' },
  ]
  return {
    list: (path) => (tree[path] || []).slice().sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, 'zh') : a.dir ? -1 : 1)),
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
      trash.unshift({ ...e, from: path, mtime: '刚刚' })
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
      e.mtime = '刚刚'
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

const SAMPLE_CONTENT = {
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
  'README.md': `# Demo 项目

用于演示协作工作区、文件管理与登录流程的前端示例。

## 快速开始

\`\`\`bash
npm install
npm run dev
\`\`\`

## 目录结构
- \`src/components\` — 登录表单、OAuth 按钮、上传进度条
- \`src/hooks\` — 认证与上传状态管理
- \`scripts/\` — 周报自动生成脚本`,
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
      <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="工作邮箱" />
      <button disabled={loading}>{loading ? '登录中…' : '继续'}</button>
    </form>
  )
}`,
  'weekly_report.py': `#!/usr/bin/env python3
"""Aggregate git commits into a weekly markdown report."""
from datetime import date

def build_report(commits: list[str]) -> str:
    header = f"# 周报 {date.today().isoformat()}\\n"
    return header + "\\n".join(f"- {c}" for c in commits)
`,
}

export function previewContent(path, name, entry) {
  const fk = fileKind(name)
  if (fk.kind === 'img') {
    return {
      mode: 'visual',
      kind: 'img',
      badge: fk.badge,
      meta: `${fmtSize(entry?.size)} · 图片资源`,
      caption: `${path.replace(/^~\/?/, '')}/${name}`,
    }
  }
  if (name.toLowerCase().endsWith('.pdf')) {
    return {
      mode: 'visual',
      kind: 'pdf',
      badge: 'PDF',
      meta: `${fmtSize(entry?.size)} · PDF 文档（12 页）`,
      caption: `${path.replace(/^~\/?/, '')}/${name}`,
    }
  }
  if (SAMPLE_CONTENT[name]) {
    return { mode: 'text', text: SAMPLE_CONTENT[name] }
  }
  if (fk.kind === 'md') {
    return {
      mode: 'text',
      text: `# ${name.replace(/\.md$/i, '')}\n\n- 路径：\`${path}/${name}\`\n- 更新时间：${entry?.mtime || '刚刚'}\n\n> 该文档保存在工作区中，支持协作查看与下载。`,
    }
  }
  if (fk.kind === 'code') {
    return {
      mode: 'text',
      text: `// ${path}/${name}\n// Updated: ${entry?.mtime || '刚刚'}\n\nexport const moduleName = ${JSON.stringify(name)}\n`,
    }
  }
  return {
    mode: 'text',
    text: `文件：${name}\n路径：${path}/${name}\n大小：${fmtSize(entry?.size)}\n修改时间：${entry?.mtime || '刚刚'}`,
  }
}
