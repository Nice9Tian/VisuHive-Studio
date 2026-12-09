// 仿 OpenCode 的假数据：项目 demo 下的几个会话和它们的消息流。
// 每条消息有稳定的 id（data-msg-id），注入层的「小眼睛」和光标都按它定位。

const u = (text) => ({ role: 'user', parts: [{ t: 'text', v: text }] })
const a = (...parts) => ({ role: 'assistant', parts })
const txt = (v) => ({ t: 'text', v })
const tool = (kind, target, extra = {}) => ({ t: 'tool', kind, target, ...extra })
const code = (lang, v, extra = {}) => ({ t: 'code', lang, v: v.replace(/^\n/, '').replace(/\n\s*$/, ''), ...extra })
const diff = (file, v) => ({ t: 'diff', file, v: v.replace(/^\n/, '').replace(/\n\s*$/, '') })

const sessionA = [
  u('登录页现在是一个 600 多行的 Login.tsx，帮我拆一下：表单、校验、记住我、第三方登录分开。先看看现在的结构。'),
  a(
    txt('好的，先把相关文件读一遍。'),
    tool('read', 'src/pages/Login.tsx', { meta: '612 行' }),
    tool('read', 'src/hooks/useAuth.ts', { meta: '88 行' }),
    tool('grep', 'localStorage', { meta: '3 处匹配' }),
    txt('现在的结构大致是：\n- 第 1–140 行：表单状态和提交逻辑，`useState` 有 9 个\n- 第 141–260 行：校验，邮箱、密码、验证码三套规则混在一个函数里\n- 第 261–330 行：「记住我」，直接读写 `localStorage`\n- 第 331–612 行：第三方登录按钮和回调处理\n\n建议按这四块拆成独立的组件和 hook，`Login.tsx` 只负责组装。'),
  ),
  u('先拆表单。'),
  a(
    txt('新建 `LoginForm`，只管输入和提交，校验和存储都从外面传进来：'),
    tool('write', 'src/components/LoginForm.tsx', { meta: '新文件' }),
    code('tsx', `
type Props = {
  onSubmit: (v: Credentials) => Promise<void>
  validate: (v: Credentials) => FieldErrors
  initialEmail?: string
}

export function LoginForm({ onSubmit, validate, initialEmail = '' }: Props) {
  const [values, setValues] = useState({ email: initialEmail, password: '' })
  const [errors, setErrors] = useState<FieldErrors>({})
  const [pending, setPending] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const next = validate(values)
    setErrors(next)
    if (Object.keys(next).length) return
    setPending(true)
    try { await onSubmit(values) } finally { setPending(false) }
  }
  // …
}`),
  ),
  u('校验规则放哪？'),
  a(
    txt('放到 `src/lib/validators.ts`，纯函数，好测：'),
    code('ts', `
export const rules = {
  email: (v: string) => /^[^@\\s]+@[^@\\s]+$/.test(v) || '邮箱格式不对',
  password: (v: string) => v.length >= 8 || '密码至少 8 位',
}

export function validateLogin(v: Credentials): FieldErrors {
  const errors: FieldErrors = {}
  for (const [k, rule] of Object.entries(rules)) {
    const r = rule(v[k as keyof Credentials])
    if (r !== true) errors[k] = r
  }
  return errors
}`),
  ),
  u('好。把 Login.tsx 里的旧校验删掉。'),
  a(
    tool('edit', 'src/pages/Login.tsx', { meta: '+4 −58' }),
    diff('src/pages/Login.tsx', `
@@ -138,62 +138,8 @@
-function validate(values) {
-  const errors = {}
-  if (!values.email) errors.email = '请输入邮箱'
-  else if (!/@/.test(values.email)) errors.email = '邮箱格式不对'
-  if (values.password.length < 8) errors.password = '密码至少 8 位'
-  // …另外 50 行
-  return errors
-}
+import { validateLogin } from '../lib/validators'
+import { LoginForm } from '../components/LoginForm'

 export default function Login() {`),
    txt('旧的 `validate` 和它用到的 3 个常量都删了，调用处改成 `validateLogin`。'),
  ),
  u('跑一下测试'),
  a(
    tool('bash', 'npm test -- login', {
      out: ' PASS  src/lib/validators.test.ts\n FAIL  src/pages/Login.test.tsx\n  ● 登录 › 空邮箱时显示提示\n    期望文本 "请输入邮箱"，实际 "邮箱格式不对"\n\nTests: 1 failed, 12 passed, 13 total',
    }),
    txt('12 个通过，1 个失败：空邮箱时原来提示「请输入邮箱」，新规则把它归到了「邮箱格式不对」。'),
  ),
  u('那个失败的是什么情况？按原来的提示来。'),
  a(
    txt('原来对空值单独有一条提示。给 `email` 规则加一个空值分支：'),
    code('ts', `
email: (v: string) =>
  !v ? '请输入邮箱'
  : /^[^@\\s]+@[^@\\s]+$/.test(v) || '邮箱格式不对',`),
    tool('bash', 'npm test -- login', { out: 'Tests: 13 passed, 13 total' }),
  ),
  u('修好了。然后把「记住我」的逻辑抽成 hook。'),
  a(
    txt('抽成 `useRememberMe`：勾选时把邮箱存起来，下次进来自动填上；取消勾选就清掉。'),
    tool('write', 'src/hooks/useRememberMe.ts', { meta: '新文件' }),
    code('ts', `
const KEY = 'login.remember'

export function useRememberMe(email: string) {
  const [remember, setRemember] = useState(() => {
    return localStorage.getItem(KEY) !== null
  })

  useEffect(() => {
    if (remember) {
      localStorage.setItem(KEY, email)
    } else {
      localStorage.removeItem(KEY)
    }
  }, [remember])

  const saved = useMemo(() => localStorage.getItem(KEY) ?? '', [])
  return { remember, setRemember, saved }
}`, { anchor: 'useeffect', focusLine: 13 }),
    txt('`Login.tsx` 里原来的 70 行换成一行 `const { remember, setRemember, saved } = useRememberMe(values.email)`。'),
  ),
  u('这个 hook 在服务端渲染下会不会出问题？'),
  a(
    txt('会。`useState` 的初始化函数在服务端执行时没有 `localStorage`，会直接抛错。两个办法：\n- 初始化时判断 `typeof window`\n- 或者初始值给 `false`，在 `useEffect` 里再读\n\n我们现在是纯客户端渲染（Vite SPA），暂时不影响。要不要先加上判断？'),
    code('ts', `
const canUseStorage = typeof window !== 'undefined'
const [remember, setRemember] = useState(() =>
  canUseStorage && localStorage.getItem(KEY) !== null)`),
  ),
  u('加上吧。第三方登录按钮也拆出去。'),
  a(
    tool('edit', 'src/hooks/useRememberMe.ts', { meta: '+3 −2' }),
    tool('write', 'src/components/OAuthButtons.tsx', { meta: '新文件' }),
    code('tsx', `
const providers = [
  { id: 'github', label: '用 GitHub 登录', icon: GithubIcon },
  { id: 'google', label: '用 Google 登录', icon: GoogleIcon },
] as const

export function OAuthButtons({ onPick }: { onPick: (id: ProviderId) => void }) {
  return (
    <div className={s.oauth}>
      {providers.map((p) => (
        <button key={p.id} type="button" onClick={() => onPick(p.id)}>
          <p.icon /> {p.label}
        </button>
      ))}
    </div>
  )
}`),
  ),
  u('样式怎么处理？现在全写在 Login.module.css 里。'),
  a(
    txt('按组件拆到各自的 `.module.css`，公共的颜色和间距留在 `Login.module.css` 里当变量：'),
    diff('src/pages/Login.module.css', `
@@ -1,12 +1,6 @@
 .page { display: grid; place-items: center; min-height: 100vh; }
-.form { display: flex; flex-direction: column; gap: 12px; }
-.form input { height: 40px; border-radius: 8px; }
-.oauth { display: grid; gap: 8px; margin-top: 20px; }
-.oauth button { height: 40px; }
+:root { --login-gap: 12px; --login-radius: 8px; }`),
    tool('write', 'src/components/LoginForm.module.css', { meta: '新文件' }),
    tool('write', 'src/components/OAuthButtons.module.css', { meta: '新文件' }),
  ),
  u('跑一遍构建'),
  a(
    tool('bash', 'npm run build', {
      out: 'vite v6.3.5 building for production...\n✓ 412 modules transformed.\ndist/assets/index-3f1c2a.js   248.31 kB │ gzip: 79.02 kB\n✓ built in 3.12s',
    }),
    txt('构建通过。不过主包比上次大了约 30 KB。'),
  ),
  u('大了 30KB？查一下是哪来的。'),
  a(
    tool('bash', 'npx vite-bundle-visualizer --json', { meta: '分析完成' }),
    txt('多出来的是 Google 登录的 SDK：`OAuthButtons` 拆出去以后被静态 import 进了主包。改成点按钮时再动态加载：'),
    diff('src/components/OAuthButtons.tsx', `
@@ -1,4 +1,3 @@
-import { googleSignIn } from '@react-oauth/google'
+const loadGoogle = () => import('@react-oauth/google')`),
  ),
  u('好，动态加载的时候按钮要有 loading 状态。'),
  a(
    code('tsx', `
const [loading, setLoading] = useState<ProviderId | null>(null)

async function pick(id: ProviderId) {
  setLoading(id)
  try {
    const sdk = id === 'google' ? await loadGoogle() : null
    await onPick(id, sdk)
  } finally {
    setLoading(null)
  }
}`),
    txt('加载中按钮变灰、文字换成「正在连接…」，另一个按钮同时禁用，避免连点。'),
  ),
  u('现在 Login.tsx 还剩多少行？'),
  a(
    tool('read', 'src/pages/Login.tsx', { meta: '148 行' }),
    txt('148 行，结构是：\n- 组装 `LoginForm`、`OAuthButtons`\n- 调 `useAuth` 和 `useRememberMe`\n- 登录成功后的跳转\n\n剩下的主要是跳转逻辑，可以再抽，但不急。'),
  ),
  u('帮我写一下这次改动的提交说明'),
  a(
    code('text', `
重构登录页：拆分表单、校验、记住我、第三方登录

- 新增 LoginForm、OAuthButtons 组件
- 校验规则移到 lib/validators.ts，补上空邮箱的提示
- 「记住我」抽成 useRememberMe，兼容服务端渲染
- Google 登录 SDK 改为按需加载，主包减少约 30 KB
- Login.tsx 从 612 行减到 148 行`),
    txt('要我直接提交吗？'),
  ),
]

const sessionB = [
  u('上传大文件时进度条会卡在 99% 好几秒，然后突然完成。看一下怎么回事。'),
  a(tool('read', 'src/components/UploadProgress.tsx', { meta: '96 行' }), tool('read', 'src/hooks/useUpload.ts', { meta: '132 行' }),
    txt('进度用的是 `xhr.upload.onprogress`，它只表示「发出去了多少」。最后一段时间是服务端在合并分片、写盘，这段没有进度事件，所以停在 99%。')),
  u('那应该怎么显示？'),
  a(txt('分两段：上传阶段 0–90%，服务端处理阶段 90–100% 用轮询或者服务端推送的进度。处理阶段的文字换成「正在处理…」。')),
  u('服务端有进度接口吗？'),
  a(tool('grep', 'upload/status', { meta: '2 处匹配' }), txt('有：`GET /api/upload/status/:id` 返回 `{ merged, total }`，现在前端没用上。')),
  u('那就用它，轮询间隔多少合适？'),
  a(txt('500ms 比较合适：合并一般 2–10 秒，太密会白白打请求。处理完立刻停。'),
    code('ts', `
async function pollStatus(id: string, onProgress: (p: number) => void) {
  for (;;) {
    const { merged, total } = await api.get(\`/upload/status/\${id}\`)
    onProgress(0.9 + 0.1 * (merged / total))
    if (merged >= total) return
    await sleep(500)
  }
}`)),
  u('改 useUpload'),
  a(tool('edit', 'src/hooks/useUpload.ts', { meta: '+18 −4' }),
    diff('src/hooks/useUpload.ts', `
@@ -41,9 +41,23 @@
   xhr.upload.onprogress = (e) => {
-    setProgress(e.loaded / e.total)
+    setProgress(0.9 * (e.loaded / e.total))
   }
   xhr.onload = async () => {
-    setProgress(1)
+    setPhase('processing')
+    await pollStatus(res.id, setProgress)
+    setProgress(1)
+    setPhase('done')
   }`)),
  u('进度条组件要怎么配合？'),
  a(code('tsx', `
export function UploadProgress({ progress, phase }: Props) {
  return (
    <div className={s.bar} data-phase={phase}>
      <div className={s.fill} style={{ width: \`\${progress * 100}%\` }} />
      <span>{phase === 'processing' ? '正在处理…' : \`\${Math.round(progress * 100)}%\`}</span>
    </div>
  )
}`)),
  u('处理阶段加个条纹动画'),
  a(diff('src/components/UploadProgress.module.css', `
@@ -8,3 +8,9 @@
+.bar[data-phase='processing'] .fill {
+  background-image: repeating-linear-gradient(45deg, #fff3 0 8px, transparent 8px 16px);
+  animation: stripes 1s linear infinite;
+}
+@keyframes stripes { to { background-position: 32px 0; } }`)),
  u('取消上传的时候进度条没归零'),
  a(tool('read', 'src/hooks/useUpload.ts', { meta: '146 行' }),
    txt('`abort` 只调了 `xhr.abort()`，没重置状态，而且轮询没停。加一个 `AbortController` 贯穿上传和轮询：'),
    code('ts', `
const ctrl = new AbortController()
xhr.upload.addEventListener('abort', () => ctrl.abort())
await pollStatus(res.id, setProgress, ctrl.signal)`)),
  u('跑测试'),
  a(tool('bash', 'npm test -- upload', { out: 'Tests: 9 passed, 9 total' })),
  u('真实传个 2GB 的文件试试'),
  a(tool('bash', 'node scripts/fake-upload.mjs --size 2G', { out: '上传 0→90%：41.2s\n处理 90→100%：6.8s（轮询 14 次）\n完成' }),
    txt('99% 卡住的现象没了，处理阶段 6.8 秒里进度条在走，文字是「正在处理…」。')),
  u('移动端呢？'),
  a(txt('移动端网络切换时 `xhr` 会直接失败。建议出错时显示「网络中断，点此继续」，配合分片的断点续传。要现在做吗？')),
  u('先不做，记一个 TODO'),
  a(tool('edit', 'TODO.md', { meta: '+2' }), txt('记下了：上传断点续传、网络切换后的提示。')),
  u('进度文字要不要显示剩余时间？'),
  a(txt('可以按最近 5 秒的平均速度估算，处理阶段不显示（估不准）。'),
    code('ts', `
const rate = movingAverage(samples, 5_000) // 字节/秒
const eta = rate > 0 ? (total - loaded) / rate : Infinity`)),
  u('加上，格式「约 1 分 20 秒」'),
  a(tool('edit', 'src/components/UploadProgress.tsx', { meta: '+11 −1' }), txt('加好了，小于 10 秒显示「马上就好」。')),
  u('总结一下改了哪些'),
  a(txt('- 进度分上传、处理两段，处理阶段轮询服务端\n- 处理阶段条纹动画和「正在处理…」\n- 取消上传时归零、停止轮询\n- 显示剩余时间\n- TODO：断点续传')),
]

const sessionC = [
  u('写一个脚本，每周五从 git 记录生成周报，按人分组。'),
  a(txt('用 Python 写，读 `git log --since=1.week`，按作者分组，输出 Markdown。'),
    tool('write', 'scripts/weekly_report.py', { meta: '新文件' }),
    code('python', `
import subprocess, collections, datetime

def commits(since="1 week ago"):
    out = subprocess.run(
        ["git", "log", f"--since={since}", "--pretty=%an\\t%s"],
        capture_output=True, text=True, check=True,
    ).stdout
    for line in out.splitlines():
        author, subject = line.split("\\t", 1)
        yield author, subject

def main():
    by_author = collections.defaultdict(list)
    for author, subject in commits():
        by_author[author].append(subject)
    print(f"# 周报 {datetime.date.today()}")
    for author, items in sorted(by_author.items()):
        print(f"\\n## {author}（{len(items)}）")
        for s in items:
            print(f"- {s}")`)),
  u('合并提交不要算进去'),
  a(diff('scripts/weekly_report.py', `
@@ -4,7 +4,7 @@
-        ["git", "log", f"--since={since}", "--pretty=%an\\t%s"],
+        ["git", "log", "--no-merges", f"--since={since}", "--pretty=%an\\t%s"],`)),
  u('同一个人有两个邮箱'),
  a(txt('用 `.mailmap` 合并，`git log` 会自动按它归并作者。'),
    code('text', `
小王 <wang@example.com> <wang.old@example.com>
小李 <li@example.com> <lee@users.noreply.github.com>`)),
  u('跑一下看看'),
  a(tool('bash', 'python3 scripts/weekly_report.py', { out: '# 周报 2026-12-04\n\n## 小李（6）\n- 修复上传进度条卡在 99%\n- …\n\n## 小王（9）\n- 重构登录页\n- …' })),
  u('按提交前缀分类：feat、fix、docs'),
  a(code('python', `
KINDS = {"feat": "新功能", "fix": "修复", "docs": "文档"}

def kind_of(subject):
    head = subject.split(":", 1)[0].strip().lower()
    return KINDS.get(head, "其他")`), txt('每个人下面再按这四类分小节。')),
  u('输出到文件，文件名带日期'),
  a(tool('edit', 'scripts/weekly_report.py', { meta: '+6 −2' }), txt('写到 `reports/2026-12-04.md`，目录不存在会自动建。')),
  u('能自动发到群里吗？'),
  a(txt('可以用群机器人的 Webhook。Webhook 地址放环境变量 `REPORT_WEBHOOK`，不进仓库。')),
  u('先不发，只生成。加个定时任务'),
  a(code('text', `
# crontab -e
30 17 * * 5  cd ~/yujian-studio-projects/demo && python3 scripts/weekly_report.py`)),
  u('周五要是放假呢？'),
  a(txt('改成「最近一次运行以来」：把上次运行时间记在 `reports/.last`，下次从那之后算。漏一周也不会丢。')),
  u('好，改'),
  a(tool('edit', 'scripts/weekly_report.py', { meta: '+12 −3' })),
  u('写个 README 说明用法'),
  a(tool('write', 'scripts/README.md', { meta: '新文件' }), txt('写了用法、`.mailmap`、定时任务三节。')),
  u('最后跑一遍'),
  a(tool('bash', 'python3 scripts/weekly_report.py', { out: '已写入 reports/2026-12-04.md（2 人，15 条）' })),
]

const short = (topic, n) => {
  const out = []
  for (let i = 0; i < n; i++) {
    out.push(i % 2 === 0 ? u(`${topic}：第 ${i / 2 + 1} 步怎么做？`) : a(txt(`先看现状，再改。${topic}这一步需要读两个文件，改动不大。`), tool('read', 'package.json', { meta: '42 行' })))
  }
  return out
}

const raw = [
  { id: 'A', title: '重构登录页', updated: '刚刚', messages: sessionA },
  { id: 'B', title: '修复上传进度条', updated: '5 分钟前', messages: sessionB },
  { id: 'C', title: '写周报脚本', updated: '1 小时前', messages: sessionC },
  { id: 'D', title: '排查内存泄漏', updated: '昨天', messages: short('排查内存泄漏', 8) },
  { id: 'E', title: '整理 README', updated: '3 天前', messages: short('整理 README', 6) },
  { id: 'F', title: '升级到 Vite 6', updated: '上周', messages: short('升级到 Vite 6', 6) },
]

const SENDERS = [
  { id: 'me', name: '我', colorIdx: 0, isMe: true },
  { id: 'wang', name: '小王', colorIdx: 1, isMe: false },
  { id: 'li', name: '小李', colorIdx: 2, isMe: false },
  { id: 'chen', name: '小陈', colorIdx: 3, isMe: false },
]

// 按会话分配自然的多人协作发信人节奏（我和小王/小李/小陈交替提问）
const SENDER_PATTERNS = {
  A: [0, 0, 1, 0, 2, 1, 0, 2, 0, 1, 0, 2, 1, 0, 0],
  B: [1, 0, 1, 2, 0, 1, 0, 2, 1, 0, 3, 0, 1, 0, 1],
  C: [2, 0, 2, 1, 2, 0, 3, 2, 1, 2, 0, 2],
}

export const sessions = raw.map((s, si) => {
  let uIdx = 0
  const pat = SENDER_PATTERNS[s.id] || [0, 1, 2, 0, 3]
  const baseMin = 14 * 60 + 2 + si * 7
  return {
    ...s,
    messages: s.messages.map((m, i) => {
      const id = `${s.id.toLowerCase()}-${String(i + 1).padStart(2, '0')}`
      if (m.role !== 'user') return { ...m, id }
      const sender = SENDERS[pat[uIdx % pat.length]]
      const mins = baseMin + uIdx * 3
      const time = `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
      uIdx++
      return { ...m, id, sender, time }
    }),
  }
})

export const project = { name: 'demo', path: '~/yujian-studio-projects/demo' }
