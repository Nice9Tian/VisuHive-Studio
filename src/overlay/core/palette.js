// 用户色表：以 Okabe-Ito 色盲友好色为底，扩到 12 种。
// 每种颜色浅色、深色主题各一份；ink 是压在这个颜色上的文字色。
// 黄色系（琥珀、芥黄）上面的字用深色，其余用白字。每种颜色和压在它上面的字对比度都 ≥ 4.5:1（明暗两套都验过），
// 颜色本身在白底 / 深底上作为线条、光标也 ≥ 3:1。
export const PALETTE = [
  { key: 'blue', name: '蓝', light: '#0072B2', dark: '#4FA8E8', inkL: '#ffffff', inkD: '#06141f' },
  { key: 'amber', name: '琥珀', light: '#B87800', dark: '#F2AA3C', inkL: '#1f1400', inkD: '#1f1400' },
  { key: 'green', name: '绿', light: '#007F5B', dark: '#33C493', inkL: '#ffffff', inkD: '#04170f' },
  { key: 'purple', name: '紫', light: '#7B4FC4', dark: '#B395F7', inkL: '#ffffff', inkD: '#150b29' },
  { key: 'vermillion', name: '朱红', light: '#BF4F00', dark: '#FF8040', inkL: '#ffffff', inkD: '#230d00' },
  { key: 'sky', name: '天蓝', light: '#1F78AD', dark: '#83CFF7', inkL: '#ffffff', inkD: '#04202f' },
  { key: 'pink', name: '粉紫', light: '#B5498A', dark: '#F299CB', inkL: '#ffffff', inkD: '#2a0a1c' },
  { key: 'mustard', name: '芥黄', light: '#9C8C00', dark: '#EBDD45', inkL: '#1c1900', inkD: '#1c1900' },
  { key: 'teal', name: '青', light: '#00808C', dark: '#45CCD8', inkL: '#ffffff', inkD: '#03191b' },
  { key: 'brown', name: '棕', light: '#8D5A2B', dark: '#D6A06B', inkL: '#ffffff', inkD: '#1f1206' },
  { key: 'slate', name: '石板灰', light: '#566788', dark: '#A8B6D4', inkL: '#ffffff', inkD: '#0f1522' },
  { key: 'crimson', name: '绯红', light: '#C42B48', dark: '#FF7088', inkL: '#ffffff', inkD: '#2a0610' },
]

// 颜色以 CSS 变量挂在元素上，由 :host([data-scheme]) 选浅色或深色那份（见 host.css 的 .u）。
// 下标一律规范成色表范围内的整数（外来的 colorIdx 已在 validate.js 校验过，这里再兜一层）
export const colorAt = (idx) => PALETTE[Number.isInteger(idx) ? ((idx % PALETTE.length) + PALETTE.length) % PALETTE.length : 0]

export function colorStyle(idx) {
  const c = colorAt(idx)
  return `--c-l:${c.light};--c-d:${c.dark};--ci-l:${c.inkL};--ci-d:${c.inkD};`
}

export function colorName(idx) {
  return colorAt(idx).name
}

// 按在线的人已占的颜色，给新来的人挑第一个空着的颜色；都占满了就按人数循环（颜色会重复，所以到处都带首字）。
export function assignColor(taken, count = taken.size) {
  for (let i = 0; i < PALETTE.length; i++) if (!taken.has(i)) return i
  return count % PALETTE.length
}

// 首字：中文昵称常带「小、老、阿、大」前缀（小王、小李），这时取后面那个字，否则大家都是「小」。
export function initialOf(name) {
  const chars = Array.from((name || '?').trim())
  const i = chars.length > 1 && /^[小老阿大]$/.test(chars[0]) ? 1 : 0
  return (chars[i] || '?').toUpperCase()
}
