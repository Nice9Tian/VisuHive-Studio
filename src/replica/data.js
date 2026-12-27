// Mock OpenCode data: sessions and message streams under project `demo`.
// Every message has a stable id (`data-msg-id`) used by overlay eyes and cursors.
import { getLocale, t } from '../i18n/index.js'

const L = (en, zh, ja) => {
  const loc = getLocale()
  return loc === 'zh-CN' ? zh : loc === 'ja' ? ja : en
}

const u = (text) => ({ role: 'user', parts: [{ t: 'text', v: text }] })
const a = (...parts) => ({ role: 'assistant', parts })
const txt = (v) => ({ t: 'text', v })
const tool = (kind, target, extra = {}) => ({ t: 'tool', kind, target, ...extra })
const code = (lang, v, extra = {}) => ({ t: 'code', lang, v: v.replace(/^\n/, '').replace(/\n\s*$/, ''), ...extra })
const diff = (file, v) => ({ t: 'diff', file, v: v.replace(/^\n/, '').replace(/\n\s*$/, '') })

const lineMeta = (n) => L(`${n} lines`, `${n} 行`, `${n} 行`)
const matchMeta = (n) => L(`${n} matches`, `${n} 处匹配`, `${n} 件一致`)
const newFileMeta = () => L('new file', '新文件', '新規ファイル')

const sessionA = [
  u(
    L(
      'Login.tsx is over 600 lines now. Help me split it into form, validation, remember-me, and OAuth login. First inspect the current structure.',
      '登录页现在是一个 600 多行的 Login.tsx，帮我拆一下：表单、校验、记住我、第三方登录分开。先看看现在的结构。',
      'Login.tsx が 600 行を超えています。フォーム、バリデーション、ログイン保持、OAuth に分割したいです。まず現在の構成を見てください。',
    ),
  ),
  a(
    txt(L('Sure, let me read the relevant files first.', '好的，先把相关文件读一遍。', 'はい、まず関連ファイルを確認します。')),
    tool('read', 'src/pages/Login.tsx', { meta: lineMeta(612) }),
    tool('read', 'src/hooks/useAuth.ts', { meta: lineMeta(88) }),
    tool('grep', 'localStorage', { meta: matchMeta(3) }),
    txt(
      L(
        'Here is how it is currently organized:\n- Lines 1–140: form state and submit logic (9 `useState` calls)\n- Lines 141–260: validation — email, password, and OTP rules mixed in one function\n- Lines 261–330: "Remember me" reading/writing `localStorage` directly\n- Lines 331–612: OAuth buttons and callback handlers\n\nI recommend splitting these into separate components and hooks so `Login.tsx` only wires them together.',
        '现在的结构大致是：\n- 第 1–140 行：表单状态和提交逻辑，`useState` 有 9 个\n- 第 141–260 行：校验，邮箱、密码、验证码三套规则混在一个函数里\n- 第 261–330 行：「记住我」，直接读写 `localStorage`\n- 第 331–612 行：第三方登录按钮和回调处理\n\n建议按这四块拆成独立的组件和 hook，`Login.tsx` 只负责组装。',
        '現在の構成は以下の通りです。\n- 1–140 行：フォーム状態と送信処理（`useState` が 9 個）\n- 141–260 行：バリデーション（メール・パスワード・OTP が混在）\n- 261–330 行：「ログイン保持」が `localStorage` を直接参照\n- 331–612 行：OAuth ボタンとコールバック処理\n\nこれらを独立したコンポーネントとフックに分割し、`Login.tsx` は組み立てのみにすることを勧めます。',
      ),
    ),
  ),
  u(L('Split out the form first.', '先拆表单。', 'まずフォームを分割してください。')),
  a(
    txt(
      L(
        'Create `LoginForm` to own input and submission only, receiving validation and storage from props:',
        '新建 `LoginForm`，只管输入和提交，校验和存储都从外面传进来：',
        '入力と送信のみを担当する `LoginForm` を作成し、バリデーションと保存処理は外から渡します：',
      ),
    ),
    tool('write', 'src/components/LoginForm.tsx', { meta: newFileMeta() }),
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
  u(L('Where should validation rules live?', '校验规则放哪？', 'バリデーションルールはどこに置きますか？')),
  a(
    txt(
      L(
        'Put them in `src/lib/validators.ts` as pure functions so they are easy to test:',
        '放到 `src/lib/validators.ts`，纯函数，好测：',
        'テストしやすい純粋関数として `src/lib/validators.ts` に置きます：',
      ),
    ),
    code('ts', `
export const rules = {
  email: (v: string) => /^[^@\\s]+@[^@\\s]+$/.test(v) || '${L('Invalid email format', '邮箱格式不对', 'メールアドレスの形式が不正です')}',
  password: (v: string) => v.length >= 8 || '${L('Password must be at least 8 characters', '密码至少 8 位', 'パスワードは8文字以上必要です')}',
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
  u(L('Looks good. Remove the old validation from Login.tsx.', '好。把 Login.tsx 里的旧校验删掉。', 'OK。Login.tsx の古いバリデーションを削除してください。')),
  a(
    tool('edit', 'src/pages/Login.tsx', { meta: '+4 −58' }),
    diff('src/pages/Login.tsx', `
@@ -138,62 +138,8 @@
-function validate(values) {
-  const errors = {}
-  if (!values.email) errors.email = '${L('Email is required', '请输入邮箱', 'メールアドレスを入力してください')}'
-  else if (!/@/.test(values.email)) errors.email = '${L('Invalid email format', '邮箱格式不对', 'メールアドレスの形式が不正です')}'
-  if (values.password.length < 8) errors.password = '${L('Password must be at least 8 characters', '密码至少 8 位', 'パスワードは8文字以上必要です')}'
-  // …${L('50 more lines', '另外 50 行', '他 50 行')}
-  return errors
-}
+import { validateLogin } from '../lib/validators'
+import { LoginForm } from '../components/LoginForm'

 export default function Login() {`),
    txt(
      L(
        'Removed the old `validate` function and its 3 constants; callers now use `validateLogin`.',
        '旧的 `validate` 和它用到的 3 个常量都删了，调用处改成 `validateLogin`。',
        '古い `validate` 関数と 3 つの定数を削除し、呼び出し元を `validateLogin` に変更しました。',
      ),
    ),
  ),
  u(L('Run the tests', '跑一下测试', 'テストを実行してください')),
  a(
    tool('bash', 'npm test -- login', {
      out: L(
        ' PASS  src/lib/validators.test.ts\n FAIL  src/pages/Login.test.tsx\n  ● Login › shows message when email is empty\n    Expected "Email is required", received "Invalid email format"\n\nTests: 1 failed, 12 passed, 13 total',
        ' PASS  src/lib/validators.test.ts\n FAIL  src/pages/Login.test.tsx\n  ● 登录 › 空邮箱时显示提示\n    期望文本 "请输入邮箱"，实际 "邮箱格式不对"\n\nTests: 1 failed, 12 passed, 13 total',
        ' PASS  src/lib/validators.test.ts\n FAIL  src/pages/Login.test.tsx\n  ● ログイン › 空メール時にエラー表示\n    期待値 "メールアドレスを入力してください"、実際 "メールアドレスの形式が不正です"\n\nTests: 1 failed, 12 passed, 13 total',
      ),
    }),
    txt(
      L(
        '12 passed, 1 failed: empty email used to report "Email is required", while the new rule reports "Invalid email format".',
        '12 个通过，1 个失败：空邮箱时原来提示「请输入邮箱」，新规则把它归到了「邮箱格式不对」。',
        '12 件成功、1 件失敗：空メール時は以前「メールアドレスを入力してください」でしたが、新ルールでは「形式が不正です」になっています。',
      ),
    ),
  ),
  u(L('What happened there? Keep the original message.', '那个失败的是什么情况？按原来的提示来。', '元のメッセージに合わせてください。')),
  a(
    txt(
      L(
        'The old rule had a dedicated branch for empty input. Let’s add it back to `email`:',
        '原来对空值单独有一条提示。给 `email` 规则加一个空值分支：',
        '空値専用の分岐がありました。`email` ルールに追加します：',
      ),
    ),
    code('ts', `
email: (v: string) =>
  !v ? '${L('Email is required', '请输入邮箱', 'メールアドレスを入力してください')}'
  : /^[^@\\s]+@[^@\\s]+$/.test(v) || '${L('Invalid email format', '邮箱格式不对', 'メールアドレスの形式が不正です')}',`),
    tool('bash', 'npm test -- login', { out: 'Tests: 13 passed, 13 total' }),
  ),
  u(L('Fixed. Next, extract the "Remember me" logic into a hook.', '修好了。然后把「记住我」的逻辑抽成 hook。', '直りました。次に「ログイン保持」をフックに切り出してください。')),
  a(
    txt(
      L(
        'Extracted to `useRememberMe`: saves email when checked, restores it next visit, and clears when unchecked.',
        '抽成 `useRememberMe`：勾选时把邮箱存起来，下次进来自动填上；取消勾选就清掉。',
        '`useRememberMe` に切り出しました。チェック時にメールを保存し、次回自動入力し、解除時に削除します。',
      ),
    ),
    tool('write', 'src/hooks/useRememberMe.ts', { meta: newFileMeta() }),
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
    txt(
      L(
        'Those 70 lines in `Login.tsx` become `const { remember, setRemember, saved } = useRememberMe(values.email)`.',
        '`Login.tsx` 里原来的 70 行换成一行 `const { remember, setRemember, saved } = useRememberMe(values.email)`。',
        '`Login.tsx` の 70 行が `const { remember, setRemember, saved } = useRememberMe(values.email)` の 1 行になります。',
      ),
    ),
  ),
  u(L('Will this hook break during SSR?', '这个 hook 在服务端渲染下会不会出问题？', 'このフックは SSR で問題になりませんか？')),
  a(
    txt(
      L(
        'Yes — the `useState` initializer runs on the server where `localStorage` is undefined. Two fixes:\n- Guard with `typeof window !== "undefined"`\n- Or initialize to `false` and read inside `useEffect`\n\nWe are a client-only Vite SPA right now, so it is fine today. Want me to add the guard?',
        '会。`useState` 的初始化函数在服务端执行时没有 `localStorage`，会直接抛错。两个办法：\n- 初始化时判断 `typeof window`\n- 或者初始值给 `false`，在 `useEffect` 里再读\n\n我们现在是纯客户端渲染（Vite SPA），暂时不影响。要不要先加上判断？',
        'はい。サーバー側では `localStorage` が存在しないため例外になります。\n- `typeof window !== "undefined"` で判定する\n- または初期値を `false` にして `useEffect` で読み込む\n\n現在は Vite SPA なので影響はありませんが、ガードを入れておきますか？',
      ),
    ),
    code('ts', `
const canUseStorage = typeof window !== 'undefined'
const [remember, setRemember] = useState(() =>
  canUseStorage && localStorage.getItem(KEY) !== null)`),
  ),
  u(L('Add it. Also extract the OAuth buttons.', '加上吧。第三方登录按钮也拆出去。', '入れてください。OAuth ボタンも分離しましょう。')),
  a(
    tool('edit', 'src/hooks/useRememberMe.ts', { meta: '+3 −2' }),
    tool('write', 'src/components/OAuthButtons.tsx', { meta: newFileMeta() }),
    code('tsx', `
const providers = [
  { id: 'github', label: '${L('Sign in with GitHub', '用 GitHub 登录', 'GitHub でログイン')}', icon: GithubIcon },
  { id: 'google', label: '${L('Sign in with Google', '用 Google 登录', 'Google でログイン')}', icon: GoogleIcon },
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
  u(L('What about styles? Everything is in Login.module.css.', '样式怎么处理？现在全写在 Login.module.css 里。', 'スタイルはどうしますか？今は全部 Login.module.css にあります。')),
  a(
    txt(
      L(
        'Split them into per-component `.module.css` files and keep shared colors and spacing as variables in `Login.module.css`:',
        '按组件拆到各自的 `.module.css`，公共的颜色和间距留在 `Login.module.css` 里当变量：',
        '各コンポーネントごとの `.module.css` に分割し、共通の色や余白は `Login.module.css` の変数に残します：',
      ),
    ),
    diff('src/pages/Login.module.css', `
@@ -1,12 +1,6 @@
 .page { display: grid; place-items: center; min-height: 100vh; }
-.form { display: flex; flex-direction: column; gap: 12px; }
-.form input { height: 40px; border-radius: 8px; }
-.oauth { display: grid; gap: 8px; margin-top: 20px; }
-.oauth button { height: 40px; }
+:root { --login-gap: 12px; --login-radius: 8px; }`),
    tool('write', 'src/components/LoginForm.module.css', { meta: newFileMeta() }),
    tool('write', 'src/components/OAuthButtons.module.css', { meta: newFileMeta() }),
  ),
  u(L('Run a production build', '跑一遍构建', 'ビルドを実行してください')),
  a(
    tool('bash', 'npm run build', {
      out: 'vite v6.3.5 building for production...\n✓ 412 modules transformed.\ndist/assets/index-3f1c2a.js   248.31 kB │ gzip: 79.02 kB\n✓ built in 3.12s',
    }),
    txt(
      L(
        'Build passed, though the main chunk grew by ~30 KB.',
        '构建通过。不过主包比上次大了约 30 KB。',
        'ビルドは通りましたが、メインバンドルが約 30 KB 増えています。',
      ),
    ),
  ),
  u(L('30 KB larger? Check where it came from.', '大了 30KB？查一下是哪来的。', '30 KB 増加？原因を調べてください。')),
  a(
    tool('bash', 'npx vite-bundle-visualizer --json', { meta: L('done', '分析完成', '解析完了') }),
    txt(
      L(
        'It is the Google Sign-In SDK: after splitting `OAuthButtons`, it got statically imported into the main bundle. Switch to dynamic import on click:',
        '多出来的是 Google 登录的 SDK：`OAuthButtons` 拆出去以后被静态 import 进了主包。改成点按钮时再动态加载：',
        'Google ログイン SDK が原因です。クリック時に動的インポートするよう変更します：',
      ),
    ),
    diff('src/components/OAuthButtons.tsx', `
@@ -1,4 +1,3 @@
-import { googleSignIn } from '@react-oauth/google'
+const loadGoogle = () => import('@react-oauth/google')`),
  ),
  u(L('Nice — add a loading state while importing.', '好，动态加载的时候按钮要有 loading 状态。', '読み込み中のローディング状態も追加してください。')),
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
    txt(
      L(
        'While loading, the active button dims and shows "Connecting…" and the other button is disabled.',
        '加载中按钮变灰、文字换成「正在连接…」，另一个按钮同时禁用，避免连点。',
        '読み込み中はボタンをグレー表示にして「接続中…」とし、他方のボタンも無効化します。',
      ),
    ),
  ),
  u(L('How many lines is Login.tsx now?', '现在 Login.tsx 还剩多少行？', 'Login.tsx は今何行ですか？')),
  a(
    tool('read', 'src/pages/Login.tsx', { meta: lineMeta(148) }),
    txt(
      L(
        '148 lines:\n- Composes `LoginForm` and `OAuthButtons`\n- Calls `useAuth` and `useRememberMe`\n- Handles redirect after sign-in\n\nOnly redirect logic remains, which can stay for now.',
        '148 行，结构是：\n- 组装 `LoginForm`、`OAuthButtons`\n- 调 `useAuth` 和 `useRememberMe`\n- 登录成功后的跳转\n\n剩下的主要是跳转逻辑，可以再抽，但不急。',
        '148 行です：\n- `LoginForm` と `OAuthButtons` の組み立て\n- `useAuth` と `useRememberMe` の呼び出し\n- ログイン後のリダイレクト処理',
      ),
    ),
  ),
  u(L('Draft a commit message for these changes.', '帮我写一下这次改动的提交说明', '今回の変更のコミットメッセージを書いてください。')),
  a(
    code('text', L(
      `refactor(login): split form, validation, remember-me, and OAuth\n\n- Add LoginForm and OAuthButtons components\n- Move validation to lib/validators.ts and restore empty-email message\n- Extract useRememberMe with SSR guard\n- Lazy-load Google SDK (~30 KB smaller main bundle)\n- Reduce Login.tsx from 612 to 148 lines`,
      `重构登录页：拆分表单、校验、记住我、第三方登录\n\n- 新增 LoginForm、OAuthButtons 组件\n- 校验规则移到 lib/validators.ts，补上空邮箱的提示\n- 「记住我」抽成 useRememberMe，兼容服务端渲染\n- Google 登录 SDK 改为按需加载，主包减少约 30 KB\n- Login.tsx 从 612 行减到 148 行`,
      `refactor(login): フォーム・検証・ログイン保持・OAuth を分割\n\n- LoginForm / OAuthButtons コンポーネントを追加\n- バリデーションを lib/validators.ts に移動し空メール判定を復元\n- useRememberMe に SSR ガードを追加\n- Google SDK を遅延読み込みに変更（メインバンドル約 30 KB 削減）\n- Login.tsx を 612 行から 148 行に縮小`,
    )),
    txt(L('Want me to commit this directly?', '要我直接提交吗？', 'このままコミットしますか？')),
  ),
]

const sessionB = [
  u(L('Uploading large files stalls at 99% for seconds before finishing. What is happening?', '上传大文件时进度条会卡在 99% 好几秒，然后突然完成。看一下怎么回事。', '大きなファイルをアップロードすると 99% で数秒止まります。原因を調べてください。')),
  a(
    tool('read', 'src/components/UploadProgress.tsx', { meta: lineMeta(96) }),
    tool('read', 'src/hooks/useUpload.ts', { meta: lineMeta(132) }),
    txt(L(
      '`xhr.upload.onprogress` only tracks bytes sent. The final pause is the server merging chunks and flushing to disk.',
      '进度用的是 `xhr.upload.onprogress`，它只表示「发出去了多少」。最后一段时间是服务端在合并分片、写盘，这段没有进度事件，所以停在 99%。',
      '`xhr.upload.onprogress` は送信バイト数のみを追跡します。最後の待機時間はサーバー側のチャンク結合処理です。',
    )),
  ),
  u(L('How should we display it?', '那应该怎么显示？', 'どう表示すべきですか？')),
  a(txt(L(
    'Split into two phases: 0–90% for upload, 90–100% for server processing with polling and a "Processing…" label.',
    '分两段：上传阶段 0–90%，服务端处理阶段 90–100% 用轮询或者服务端推送的进度。处理阶段的文字换成「正在处理…」。',
    '送信フェーズを 0–90%、サーバー処理フェーズを 90–100% に分け、処理中は「処理中…」と表示します。',
  ))),
  u(L('Does the server expose a progress endpoint?', '服务端有进度接口吗？', 'サーバーに進捗 API はありますか？')),
  a(
    tool('grep', 'upload/status', { meta: matchMeta(2) }),
    txt(L(
      'Yes: `GET /api/upload/status/:id` returns `{ merged, total }`.',
      '有：`GET /api/upload/status/:id` 返回 `{ merged, total }`，现在前端没用上。',
      'はい。`GET /api/upload/status/:id` が `{ merged, total }` を返します。',
    )),
  ),
  u(L('Great — what polling interval?', '那就用它，轮询间隔多少合适？', 'ポーリング間隔はどれくらいがいいですか？')),
  a(
    txt(L(
      '500 ms works well: merging usually takes 2–10 seconds. Stop immediately once complete.',
      '500ms 比较合适：合并一般 2–10 秒，太密会白白打请求。处理完立刻停。',
      '500ms が適切です。完了したらすぐに停止します。',
    )),
    code('ts', `
async function pollStatus(id: string, onProgress: (p: number) => void) {
  for (;;) {
    const { merged, total } = await api.get(\`/upload/status/\${id}\`)
    onProgress(0.9 + 0.1 * (merged / total))
    if (merged >= total) return
    await sleep(500)
  }
}`),
  ),
  u(L('Update useUpload', '改 useUpload', 'useUpload を更新してください')),
  a(
    tool('edit', 'src/hooks/useUpload.ts', { meta: '+18 −4' }),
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
   }`),
  ),
  u(L('How should the progress bar adapt?', '进度条组件要怎么配合？', 'プログレスバーはどう対応しますか？')),
  a(code('tsx', `
export function UploadProgress({ progress, phase }: Props) {
  return (
    <div className={s.bar} data-phase={phase}>
      <div className={s.fill} style={{ width: \`\${progress * 100}%\` }} />
      <span>{phase === 'processing' ? '${L('Processing…', '正在处理…', '処理中…')}' : \`\${Math.round(progress * 100)}%\`}</span>
    </div>
  )
}`)),
  u(L('Add a stripe animation during processing', '处理阶段加个条纹动画', '処理中にストライプアニメーションを追加してください')),
  a(diff('src/components/UploadProgress.module.css', `
@@ -8,3 +8,9 @@
+.bar[data-phase='processing'] .fill {
+  background-image: repeating-linear-gradient(45deg, #fff3 0 8px, transparent 8px 16px);
+  animation: stripes 1s linear infinite;
+}
+@keyframes stripes { to { background-position: 32px 0; } }`)),
  u(L('Cancelling does not reset the bar', '取消上传的时候进度条没归零', 'キャンセル時にバーが 0 に戻りません')),
  a(
    tool('read', 'src/hooks/useUpload.ts', { meta: lineMeta(146) }),
    txt(L(
      '`abort` called `xhr.abort()` without resetting state or stopping polling. Wire an `AbortController` through both:',
      '`abort` 只调了 `xhr.abort()`，没重置状态，而且轮询没停。加一个 `AbortController` 贯穿上传和轮询：',
      '`AbortController` を送信とポーリングの両方に通します：',
    )),
    code('ts', `
const ctrl = new AbortController()
xhr.upload.addEventListener('abort', () => ctrl.abort())
await pollStatus(res.id, setProgress, ctrl.signal)`),
  ),
  u(L('Run tests', '跑测试', 'テストを実行')),
  a(tool('bash', 'npm test -- upload', { out: 'Tests: 9 passed, 9 total' })),
  u(L('Test with a 2 GB file', '真实传个 2GB 的文件试试', '2 GB のファイルで試してください')),
  a(
    tool('bash', 'node scripts/fake-upload.mjs --size 2G', {
      out: L(
        'Upload 0→90%: 41.2s\nProcess 90→100%: 6.8s (14 polls)\nDone',
        '上传 0→90%：41.2s\n处理 90→100%：6.8s（轮询 14 次）\n完成',
        '送信 0→90%: 41.2s\n処理 90→100%: 6.8s（14回ポーリング）\n完了',
      ),
    }),
    txt(L(
      'No more stall at 99%. During the 6.8s processing window the bar advances smoothly with "Processing…".',
      '99% 卡住的现象没了，处理阶段 6.8 秒里进度条在走，文字是「正在处理…」。',
      '99% で止まらなくなりました。6.8 秒の処理中も滑らかに進みます。',
    )),
  ),
  u(L('What about mobile?', '移动端呢？', 'モバイルはどうですか？')),
  a(txt(L(
    'Network switches abort `xhr` on mobile. Consider resumable chunked uploads with a retry prompt.',
    '移动端网络切换时 `xhr` 会直接失败。建议出错时显示「网络中断，点此继续」，配合分片的断点续传。要现在做吗？',
    'モバイルの回線切替では `xhr` が失敗します。レジューム対応と再試行 UI を検討しましょう。',
  ))),
  u(L('Leave a TODO for now', '先不做，记一个 TODO', '今は TODO だけ残しておいてください')),
  a(tool('edit', 'TODO.md', { meta: '+2' }), txt(L('Added TODO for resumable uploads and network-drop recovery.', '记下了：上传断点续传、网络切换后的提示。', 'レジューム対応と回線切断時メッセージを TODO に追加しました。'))),
  u(L('Should we show ETA?', '进度文字要不要显示剩余时间？', '残り時間も表示しますか？')),
  a(
    txt(L(
      'Estimate using a 5-second moving average during upload only.',
      '可以按最近 5 秒的平均速度估算，处理阶段不显示（估不准）。',
      '直近 5 秒の移動平均で推定し、処理フェーズ中は非表示にします。',
    )),
    code('ts', `
const rate = movingAverage(samples, 5_000) // bytes/s
const eta = rate > 0 ? (total - loaded) / rate : Infinity`),
  ),
  u(L('Add it as "about 1m 20s"', '加上，格式「约 1 分 20 秒」', '「約 1分20秒」形式で追加してください')),
  a(tool('edit', 'src/components/UploadProgress.tsx', { meta: '+11 −1' }), txt(L('Added; shows "Almost done" under 10 seconds.', '加好了，小于 10 秒显示「马上就好」。', '追加しました。10 秒未満は「まもなく完了」と表示します。'))),
  u(L('Summarize the changes', '总结一下改了哪些', '変更点をまとめてください')),
  a(txt(L(
    '- Split progress into upload and server processing phases\n- Added stripe animation and "Processing…" label\n- Reset state and abort polling on cancel\n- Added ETA estimate\n- TODO: resumable uploads',
    '- 进度分上传、处理两段，处理阶段轮询服务端\n- 处理阶段条纹动画和「正在处理…」\n- 取消上传时归零、停止轮询\n- 显示剩余时间\n- TODO：断点续传',
    '- 送信とサーバー処理の 2 フェーズに分割\n- 処理中のストライプアニメーションを追加\n- キャンセル時のリセットとポーリング中断\n- 残り時間の推定を追加\n- TODO：レジューム対応',
  ))),
]

const sessionC = [
  u(L('Write a script to generate a Friday weekly report from git history, grouped by author.', '写一个脚本，每周五从 git 记录生成周报，按人分组。', '毎週金曜に git 履歴から著者別の週報を生成するスクリプトを書いてください。')),
  a(
    txt(L('Using Python to read `git log --since=1.week`, group by author, and emit Markdown.', '用 Python 写，读 `git log --since=1.week`，按作者分组，输出 Markdown。', 'Python で `git log --since=1.week` を読み取り、著者ごとに Markdown を出力します。')),
    tool('write', 'scripts/weekly_report.py', { meta: newFileMeta() }),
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
    print(f"# ${L('Weekly Report', '周报', '週報')} {datetime.date.today()}")
    for author, items in sorted(by_author.items()):
        print(f"\\n## {author} ({len(items)})")
        for s in items:
            print(f"- {s}")`)),
  u(L('Exclude merge commits', '合并提交不要算进去', 'マージコミットは除外してください')),
  a(diff('scripts/weekly_report.py', `
@@ -4,7 +4,7 @@
-        ["git", "log", f"--since={since}", "--pretty=%an\\t%s"],
+        ["git", "log", "--no-merges", f"--since={since}", "--pretty=%an\\t%s"],`)),
  u(L('Same person has two emails', '同一个人有两个邮箱', '同じ人が 2 つのメールアドレスを使っています')),
  a(
    txt(L('Merge them with `.mailmap`; `git log` respects it automatically.', '用 `.mailmap` 合并，`git log` 会自动按它归并作者。', '`.mailmap` で統合すれば `git log` が自動でまとめます。')),
    code('text', `
${L('Alex', '小王', '佐藤')} <alex@example.com> <alex.old@example.com>
${L('Maya', '小李', '鈴木')} <maya@example.com> <maya@users.noreply.github.com>`)),
  u(L('Run it', '跑一下看看', '実行してみてください')),
  a(tool('bash', 'python3 scripts/weekly_report.py', {
    out: L(
      '# Weekly Report 2026-12-04\n\n## Maya (6)\n- Fix upload bar stalling at 99%\n- …\n\n## Alex (9)\n- Refactor login page\n- …',
      '# 周报 2026-12-04\n\n## 小李（6）\n- 修复上传进度条卡在 99%\n- …\n\n## 小王（9）\n- 重构登录页\n- …',
      '# 週報 2026-12-04\n\n## 鈴木（6）\n- アップロード進捗 99% 停止を修正\n- …\n\n## 佐藤（9）\n- ログイン画面をリファクタリング\n- …',
    ),
  })),
  u(L('Group by prefix: feat, fix, docs', '按提交前缀分类：feat、fix、docs', 'feat / fix / docs で分類してください')),
  a(
    code('python', `
KINDS = {"feat": "${L('Features', '新功能', '新機能')}", "fix": "${L('Fixes', '修复', '修正')}", "docs": "${L('Docs', '文档', 'ドキュメント')}"}

def kind_of(subject):
    head = subject.split(":", 1)[0].strip().lower()
    return KINDS.get(head, "${L('Other', '其他', 'その他')}")`),
    txt(L('Subsections per author are grouped into those four buckets.', '每个人下面再按这四类分小节。', '著者ごとにこの 4 区分で整理します。')),
  ),
  u(L('Write to a dated file', '输出到文件，文件名带日期', '日付付きファイルに出力してください')),
  a(tool('edit', 'scripts/weekly_report.py', { meta: '+6 −2' }), txt(L('Writes to `reports/2026-12-04.md`, creating the directory if missing.', '写到 `reports/2026-12-04.md`，目录不存在会自动建。', '`reports/2026-12-04.md` に出力します。'))),
  u(L('Can it post to chat automatically?', '能自动发到群里吗？', 'チャットに自動投稿できますか？')),
  a(txt(L('Yes, via a webhook stored in `REPORT_WEBHOOK` env var.', '可以用群机器人的 Webhook。Webhook 地址放环境变量 `REPORT_WEBHOOK`，不进仓库。', '環境変数 `REPORT_WEBHOOK` に設定した Webhook で送信できます。'))),
  u(L('Not yet — just add a cron job.', '先不发，只生成。加个定时任务', 'まずは cron だけ設定します。')),
  a(code('text', `
# crontab -e
30 17 * * 5  cd ~/yujian-studio-projects/demo && python3 scripts/weekly_report.py`)),
  u(L('What if Friday is a holiday?', '周五要是放假呢？', '金曜が祝日の場合は？')),
  a(txt(L('Track the last run in `reports/.last` so a skipped week is never lost.', '改成「最近一次运行以来」：把上次运行时间记在 `reports/.last`，下次从那之后算。漏一周也不会丢。', '前回実行日時を `reports/.last` に保存して差分を取ります。'))),
  u(L('Do it', '好，改', 'それで変更してください')),
  a(tool('edit', 'scripts/weekly_report.py', { meta: '+12 −3' })),
  u(L('Add a README explaining usage', '写个 README 说明用法', '使い方の README を書いてください')),
  a(tool('write', 'scripts/README.md', { meta: newFileMeta() }), txt(L('Documented usage, `.mailmap`, and cron setup.', '写了用法、`.mailmap`、定时任务三节。', '使い方、`.mailmap`、定期実行の 3 節を記載しました。'))),
  u(L('Run it once more', '最后跑一遍', '最後にもう一度実行してください')),
  a(tool('bash', 'python3 scripts/weekly_report.py', {
    out: L(
      'Wrote reports/2026-12-04.md (2 authors, 15 commits)',
      '已写入 reports/2026-12-04.md（2 人，15 条）',
      'reports/2026-12-04.md を書き込みました（2人、15件）',
    ),
  })),
]

const short = (topic, n) => {
  const out = []
  for (let i = 0; i < n; i++) {
    out.push(
      i % 2 === 0
        ? u(L(`${topic}: how should we do step ${i / 2 + 1}?`, `${topic}：第 ${i / 2 + 1} 步怎么做？`, `${topic}：ステップ ${i / 2 + 1} はどう進めますか？`))
        : a(
            txt(L(`Check the current state first. This step of ${topic} touches two small files.`, `先看现状，再改。${topic}这一步需要读两个文件，改动不大。`, `まず現状を確認します。${topic} のこの手順は 2 ファイルの小さな変更です。`)),
            tool('read', 'package.json', { meta: lineMeta(42) }),
          ),
    )
  }
  return out
}

const raw = [
  { id: 'A', title: L('Refactor login page', '重构登录页', 'ログイン画面のリファクタ'), updated: t('common.justNow'), messages: sessionA },
  { id: 'B', title: L('Fix upload progress bar', '修复上传进度条', 'アップロード進捗バー修正'), updated: t('common.minutesAgo', { n: 5 }), messages: sessionB },
  { id: 'C', title: L('Weekly report script', '写周报脚本', '週報スクリプト作成'), updated: t('common.hoursAgo', { n: 1 }), messages: sessionC },
  { id: 'D', title: L('Investigate memory leak', '排查内存泄漏', 'メモリリーク調査'), updated: L('Yesterday', '昨天', '昨日'), messages: short(L('Investigate memory leak', '排查内存泄漏', 'メモリリーク調査'), 8) },
  { id: 'E', title: L('Clean up README', '整理 README', 'README 整理'), updated: t('common.daysAgo', { n: 3 }), messages: short(L('Clean up README', '整理 README', 'README 整理'), 6) },
  { id: 'F', title: L('Upgrade to Vite 6', '升级到 Vite 6', 'Vite 6 へ更新'), updated: L('Last week', '上周', '先週'), messages: short(L('Upgrade to Vite 6', '升级到 Vite 6', 'Vite 6 へ更新'), 6) },
]

const SENDERS = [
  { id: 'me', name: t('replica.me'), colorIdx: 0, isMe: true },
  { id: 'wang', name: L('Alex', '小王', '佐藤'), colorIdx: 1, isMe: false },
  { id: 'li', name: L('Maya', '小李', '鈴木'), colorIdx: 2, isMe: false },
  { id: 'chen', name: L('Sam', '小陈', '高橋'), colorIdx: 3, isMe: false },
]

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
