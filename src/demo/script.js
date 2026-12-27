// 假用户的固定循环时间线（60 秒一圈）。
// 每人一个 state(t)：在哪（会话 / 文件面板）、视图位置（消息序号的小数：13.6 = 第 14 条的 60% 处）、光标锚点。
// 光标锚点和视图位置都按页面结构给（消息 id + 百分比），和以后服务器传的一样。
import { getLocale } from '../i18n/index.js'

const L = (en, zh, ja) => {
  const loc = getLocale()
  return loc === 'zh-CN' ? zh : loc === 'ja' ? ja : en
}

export const DURATION = 60

export const USERS = [
  { id: 'wang', name: L('Alex', '小王', '佐藤'), colorIdx: 1 },
  { id: 'li', name: L('Maya', '小李', '鈴木'), colorIdx: 2 },
  { id: 'chen', name: L('Sam', '小陈', '高橋'), colorIdx: 3 },
]

// Chat destinations (same shape as server `to`)
const CH = (channel) => ({ kind: 'channel', board: 'public', channel })
const DM_ME = { kind: 'dm', user: 'me' }

export const DIRECTORY = [
  ...USERS.map((u) => ({ ...u, ago: 0 })),
  { id: 'zhou', name: L('Dan', '老周', '田中'), colorIdx: 4, ago: 95 },
  { id: 'may', name: L('May', '阿May', 'メイ'), colorIdx: 6, ago: 60 * 26 },
  { id: 'zhao', name: L('Kai', '小赵', '伊藤'), colorIdx: 8, ago: 60 * 24 * 3 },
  { id: 'liu', name: L('Leo', '大刘', '渡辺'), colorIdx: 9, ago: 60 * 24 * 12 },
]

export const SEED_CHAT = [
  {
    from: 'zhou',
    to: CH('random'),
    text: L(
      'Friday team hangout moved to next Wednesday, same place.',
      '周五的团建改到下周三了，地点不变',
      '金曜のチーム交流会は来週の水曜に変更になりました。場所は同じです。',
    ),
    ago: 130,
    seen: true,
  },
  {
    from: 'may',
    to: CH('random'),
    text: L('Got it!', '收到～', '了解です！'),
    ago: 126,
    seen: true,
  },
  {
    from: 'zhao',
    to: CH('help'),
    text: L(
      'Anyone know where to rotate the OpenCode API key?',
      '有人知道 opencode 的 key 在哪换吗？',
      'OpenCode の API キーはどこで変更できますか？',
    ),
    ago: 60 * 24 * 3 + 20,
    seen: true,
  },
  {
    from: 'zhou',
    to: CH('help'),
    text: L(
      'Dashboard -> Settings -> API key, then reopen the session.',
      '仪表盘 → 设置 → API key，换完要重开一下会话',
      'ダッシュボード → 設定 → API キーで変更して、セッションを開き直してください。',
    ),
    ago: 60 * 24 * 3,
    seen: true,
  },
  {
    from: 'zhou',
    to: DM_ME,
    text: L(
      'I put last week’s deploy doc in docs/deploy.md — let me know if anything is unclear.',
      '上周的部署文档我放在 docs/deploy.md 了，有空帮我看看哪里没写清楚',
      '先週のデプロイ手順書を docs/deploy.md に置きました。分かりにくい点があれば教えてください。',
    ),
    ago: 60 * 20,
  },
]

const smooth = (k) => k * k * (3 - 2 * k)
// 关键帧插值：[[t, v], ...]
function keys(t, ks) {
  if (t <= ks[0][0]) return ks[0][1]
  for (let i = 1; i < ks.length; i++) {
    if (t <= ks[i][0]) {
      const [t0, v0] = ks[i - 1]
      const [t1, v1] = ks[i]
      return v0 + (v1 - v0) * smooth((t - t0) / (t1 - t0))
    }
  }
  return ks[ks.length - 1][1]
}
const noise = (t, s = 0) => 0.6 * Math.sin(t * 0.9 + s) + 0.3 * Math.sin(t * 2.3 + s * 1.7) + 0.1 * Math.sin(t * 5.1 + s * 0.3)
const pad = (n) => String(n).padStart(2, '0')
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

function at(prefix, p, count) {
  p = clamp(p, 0, count - 0.001)
  const i = Math.floor(p)
  return { msgId: `${prefix}-${pad(i + 1)}`, pct: p - i }
}
function reading(prefix, p, count, t, seed, fx0 = 0.55) {
  const v = at(prefix, p, count)
  return { region: 'msg', msgId: v.msgId, fx: clamp(fx0 + 0.12 * noise(t, seed), 0.05, 0.95), fy: clamp(v.pct + 0.04 * noise(t * 0.8, seed + 3), 0.02, 0.98) }
}

// 小王指着的那一行：「记住我」hook 里 useEffect 的依赖数组（a-14 第 14 行的 [remember]）。
// 位置按我这边的布局算一次（假装他的布局和我差不多），算不到时用估计值。
const target = { pct: 0.64, fx: 0.17, fy: 0.64, ok: false }
export function measureTarget() {
  const msg = document.querySelector('[data-msg-id="a-14"]')
  const line = msg?.querySelector('[data-anchor="useeffect"] [data-line="14"] .oc-ln-tx')
  if (!msg || !line) return
  const mr = msg.getBoundingClientRect()
  const lr = line.getBoundingClientRect()
  if (!mr.height || !lr.width) return
  const cw = lr.width / Math.max(1, line.textContent.length)
  target.fy = (lr.top + lr.height / 2 - mr.top) / mr.height
  target.fx = (lr.left + cw * 10 - mr.left) / mr.width
  target.pct = target.fy
  target.ok = true
}

export const SCRIPTS = {
  // 小王：一直在会话 A。先在靠下的位置看，慢慢往上滚到「记住我」的代码块，晃光标指着依赖数组那一行，停一会，再往下滚。
  wang: {
    events: [
      {
        at: 19.2,
        chat: L(
          'Look at this useEffect — is a dependency missing?',
          '看这个 useEffect，依赖是不是漏了',
          'この useEffect、依存配列が抜けていませんか？',
        ),
        to: CH('lobby'),
      },
      {
        at: 42,
        chat: L(
          'Yep, missing email. I’ll update useRememberMe.',
          '嗯，漏了 email，我来改 useRememberMe',
          'そうですね、email が抜けていました。useRememberMe を直します。',
        ),
        to: CH('lobby'),
      },
      {
        at: 53,
        chat: L(
          'Does optimizeDeps.include in Vite 6 need full paths now?',
          'vite 6 的 optimizeDeps.include 现在要写完整路径吗？',
          'Vite 6 の optimizeDeps.include はフルパス指定が必要ですか？',
        ),
        to: CH('help'),
      },
    ],
    state(t) {
      const N = 30
      const PT = 13 + target.pct
      const p = keys(t, [[0, 26.5], [6, 26.5], [16, PT], [34, PT], [44, 29.35], [52, 29.35], [60, 26.5]])
      const view = { sessionId: 'A', ...at('a', p, N) }
      let cursor
      if (t < 16) cursor = reading('a', p, N, t, 1)
      else if (t < 18) {
        const k = smooth((t - 16) / 2)
        const r = reading('a', PT, N, 16, 1)
        cursor = { region: 'msg', msgId: 'a-14', fx: r.fx + (target.fx - r.fx) * k, fy: r.fy + (target.fy - r.fy) * k }
      } else if (t < 20.6) {
        // 晃：来回快速移动（每秒 5 个来回）
        cursor = { region: 'msg', msgId: 'a-14', fx: target.fx + 0.04 * Math.sin((t - 18) * Math.PI * 2 * 5), fy: target.fy + 0.002 * Math.sin((t - 18) * 31) }
      } else if (t < 30) cursor = { region: 'msg', msgId: 'a-14', fx: target.fx + 0.01, fy: target.fy + 0.004 }
      else if (t < 33) cursor = { region: 'composer', fx: 0.32 + 0.05 * noise(t, 2), fy: 0.38 }
      else if (t < 48) cursor = reading('a', p, N, t, 5, 0.6)
      else if (t < 51) cursor = { region: 'session', sessionId: 'B', fx: 0.45 + 0.1 * noise(t, 7), fy: 0.5 }
      else cursor = { region: 'msg', msgId: 'a-29', fx: 0.7, fy: 0.5 }
      return { loc: { kind: 'session', sessionId: 'A' }, view, cursor }
    },
  },
  // 小李：先在会话 B，中途切到会话 A（看最上面），再回会话 B。
  li: {
    events: [
      {
        at: 31,
        chat: L('I’ll handle the upload fix.', '上传那个我来改', 'アップロードの方は私が直します。'),
        to: CH('lobby'),
      },
      {
        at: 36,
        chat: L(
          'Are you also refactoring Login? Want me to update "Remember me" too so we don’t conflict?',
          '你也在重构登录页吧？「记住我」那块要不要我顺手一起改了，免得我们俩改冲突',
          'ログイン画面をリファクタリング中ですよね？コンフリクトを避けるため「ログイン保持」も一緒に直しましょうか？',
        ),
        to: DM_ME,
      },
    ],
    state(t) {
      if (t >= 16 && t < 34) {
        const p = keys(t, [[16, 0.25], [21, 0.25], [32, 3.2], [34, 3.2]])
        let cursor
        if (t < 19) cursor = { region: 'session', sessionId: 'A', fx: 0.35 + 0.1 * noise(t, 4), fy: 0.55 }
        else if (t >= 26 && t < 29.5) cursor = { region: 'header', fx: 0.22 + 0.08 * noise(t, 9), fy: 0.5 }
        else cursor = reading('a', p, 30, t, 8, 0.4)
        return { loc: { kind: 'session', sessionId: 'A' }, view: { sessionId: 'A', ...at('a', p, 30) }, cursor }
      }
      const p = 12 + 4 * Math.sin(t / 6)
      return { loc: { kind: 'session', sessionId: 'B' }, view: { sessionId: 'B', ...at('b', p, 30) }, cursor: reading('b', p, 30, t, 11) }
    },
  },
  // 小陈：大部分时间在文件面板里看 demo/src，偶尔回会话 C。
  chen: {
    events: [
      {
        at: 46,
        chat: L(
          'Updated the weekly report script in scripts/ — take a look when you can.',
          'scripts/ 里的周报脚本我改好了，有空看看',
          'scripts/ の週報スクリプトを更新しました。時間のある時に確認してください。',
        ),
        to: CH('lobby'),
      },
    ],
    state(t) {
      const base = '~/yujian-studio-projects/demo/src'
      if (t >= 30 && t < 40) {
        const p = 8 + (t - 30) * 0.5
        return { loc: { kind: 'session', sessionId: 'C' }, view: { sessionId: 'C', ...at('c', p, 24) }, cursor: reading('c', p, 24, t, 13) }
      }
      const path = t >= 22 && t < 30 ? `${base}/components` : base
      return { loc: { kind: 'files', path }, view: null, cursor: null }
    },
  },
}
