// 演示控制条（不属于设计）：左下角，可收起。时间线、速度、五个功能开关、主题、光标参数、重报昵称。
// 挂在自己的 Shadow DOM 里，和要审的注入层分开。
import css from './controls.css?inline'
import { t } from '../i18n/index.js'

const seg = (name, opts, cur) =>
  `<div class="seg" data-seg="${name}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(v) === String(cur) ? 'on' : ''}">${l}</button>`).join('')}</div>`

export function mountControls({ ctx, timeline, setTheme, getTheme, reNick, collapsed }) {
  const host = document.createElement('yj-demo-controls')
  document.body.appendChild(host)
  const root = host.attachShadow({ mode: 'open' })
  root.innerHTML = `<style>${css}</style><div class="panel"></div>`
  const panel = root.querySelector('.panel')
  let isCollapsed = collapsed

  const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`

  function render() {
    const st = timeline.state()
    panel.classList.toggle('collapsed', isCollapsed)
    if (isCollapsed) {
      panel.innerHTML = `<button class="pill" data-act="expand"><span class="tag">DEMO</span>${t('demo.title')} ▸</button>`
      return
    }
    panel.innerHTML = `
      <div class="head"><span class="tag">DEMO</span><b>${t('demo.title')}</b><span class="not">${t('demo.notDesign')}</span><button class="x" data-act="collapse" title="${t('demo.collapse')}">▾</button></div>
      <div class="row"><label>${t('demo.timeline')}</label>
        <button class="b" data-act="play">${st.playing ? t('demo.pause') : t('demo.play')}</button>
        <button class="b" data-act="restart">${t('demo.restart')}</button>
        <span class="time"><span data-time>${fmt(st.t)}</span> / ${fmt(st.duration)}</span>
      </div>
      <div class="bar"><i data-bar style="width:${(st.t / st.duration) * 100}%"></i></div>
      <div class="row"><label>${t('demo.speed')}</label>${seg('speed', [[0.5, '0.5×'], [1, '1×'], [2, '2×']], st.speed)}</div>
      <div class="row top"><label>${t('demo.features')}</label><div class="toggles">
        ${ctx.features
          .list()
          .map((f) => `<label class="tg"><input type="checkbox" data-feature="${f.key}" ${f.on ? 'checked' : ''}/><span>${f.label}</span></label>`)
          .join('')}
      </div></div>
      <div class="row"><label>${t('demo.theme')}</label>${seg('theme', [['system', t('demo.themeSystem')], ['light', t('demo.themeLight')], ['dark', t('demo.themeDark')]], getTheme())}</div>
      <div class="row"><label>${t('demo.cursorRate')}</label>${seg('rate', [[2, '2'], [4, '4'], [8, '8']], ctx.config.get('sendRate'))}<span class="unit">${t('demo.perSec')}</span></div>
      <div class="row"><label>${t('demo.interp')}</label>${seg('interp', [[150, '150'], [300, '300'], [600, '600']], ctx.config.get('interpMs'))}<span class="unit">ms</span></div>
      <div class="row"><label>${t('demo.identity')}</label><button class="b" data-act="nick">${t('demo.changeNick')}</button><span class="me">${ctx.store.me ? t('demo.currentMe', { name: ctx.store.me.name }) : ''}</span></div>
      <div class="foot">${t('demo.footer')}</div>`
  }

  panel.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act
    if (act === 'expand') isCollapsed = false
    if (act === 'collapse') isCollapsed = true
    if (act === 'play') timeline.state().playing ? timeline.pause() : timeline.play()
    if (act === 'restart') timeline.restart()
    if (act === 'nick') reNick()
    const s = e.target.closest('[data-seg] button')
    if (s) {
      const name = s.parentElement.dataset.seg
      const v = s.dataset.v
      if (name === 'speed') timeline.setSpeed(Number(v))
      if (name === 'theme') setTheme(v)
      if (name === 'rate') ctx.config.set('sendRate', Number(v))
      if (name === 'interp') ctx.config.set('interpMs', Number(v))
    }
    render()
  })
  panel.addEventListener('change', (e) => {
    const key = e.target.dataset.feature
    if (key) ctx.features.set(key, e.target.checked)
  })
  let wasPlaying = null
  timeline.onTick((st) => {
    if (st.playing !== wasPlaying) {
      wasPlaying = st.playing
      return render()
    }
    const t = root.querySelector('[data-time]')
    const b = root.querySelector('[data-bar]')
    if (t) t.textContent = fmt(st.t)
    if (b) b.style.width = `${(st.t / st.duration) * 100}%`
  })
  ctx.bus.on('me:changed', render)
  ctx.bus.on('features:changed', render)
  render()
  return {
    render,
    setCollapsed(v) {
      isCollapsed = !!v
      render()
    },
    setVisible(v) {
      host.style.display = v ? 'block' : 'none'
    },
  }
}
