"""截图和检查的场景。"""
import asyncio, json
from cdp import scenario, EYES, CURS, STATE

SR = "document.querySelector('yj-overlay').shadowRoot"


async def t_now(page):
    return json.loads(await page.js(STATE))['t']


async def wait_t(page, target):
    while True:
        t = await t_now(page)
        if t >= target:
            return t
        await asyncio.sleep(min(0.25, max(0.05, target - t)))


@scenario
async def timeline(page):
    """浅色 1600×900，从头跑一圈里的几个时刻；顺带记录小眼睛状态、光标是否在晃。"""
    await page.goto('nick=我&theme=light')
    seen = {'eye_states': set(), 'shaking': False, 'idle': False}
    shots = {3.5: 'light-01-start.png', 12: 'light-02-wang-scrolling-up.png', 19.6: 'light-03-wang-shaking.png', 27.5: 'light-04-li-header.png', 46: 'light-05-wang-in-view.png', 57.5: 'light-06-idle.png'}
    for target, name in shots.items():
        while True:
            t = await t_now(page)
            eyes = await page.js(EYES)
            curs = await page.js(CURS)
            for e in eyes:
                if not e['gone']:
                    seen['eye_states'].add(f"{e['name']}:{e['state']}")
            for c in curs:
                if 'is-shaking' in c['cls']:
                    seen['shaking'] = True
                if 'is-idle' in c['cls'] and 'is-gone' not in c['cls']:
                    seen['idle'] = True
            if t >= target:
                break
            await asyncio.sleep(0.2)
        await page.shot(name)
        print(f't={t:.1f}', 'eyes', eyes)
        print('   cursors', [(c['name'], c['cls'].replace('yj-cur u', '').strip()) for c in curs])
    print('SEEN', {k: sorted(v) if isinstance(v, set) else v for k, v in seen.items()})
    print('chat badge', await page.js(f"{SR}.querySelector('[data-yj-launcher=chat] .yj-badge').textContent"))


@scenario
async def arrows(page):
    """我往上滚到顶：小王在我下方 → ↓；再慢慢往下滚到他看的地方 → 箭头消失。"""
    await page.goto('nick=我&theme=light&t=8')
    await asyncio.sleep(1.5)
    print('at bottom', await page.js(EYES))
    await page.js("document.querySelector('[data-oc-scroller]').scrollTop = 0")
    await asyncio.sleep(0.6)
    print('at top', await page.js(EYES))
    await page.shot('arrows-1-down.png')
    await page.js("window.__demo.timeline.pause()")
    await asyncio.sleep(1.2)
    # 一点一点往下滚，记录小王的眼睛什么时候从 down 变成 in
    log = []
    for i in range(60):
        await page.js("document.querySelector('[data-oc-scroller]').scrollTop += 120")
        await asyncio.sleep(0.12)
        e = [x for x in await page.js(EYES) if x['name'] == '小王'][0]
        st = await page.js("document.querySelector('[data-oc-scroller]').scrollTop")
        log.append((st, e['state']))
        if e['state'] == 'in':
            break
    print('scroll log', log[-4:])
    await page.shot('arrows-2-in-after-scroll.png')
    # 点小王的眼睛：平滑滚回他看的位置
    await page.js("document.querySelector('[data-oc-scroller]').scrollTop = 99999")
    await asyncio.sleep(0.5)
    print('back at bottom', await page.js(EYES))
    await page.js(f"[...{SR}.querySelectorAll('.yj-eye')].find(e => e.textContent.includes('小王')).click()")
    await asyncio.sleep(1.2)
    print('after click', await page.js(EYES))


@scenario
async def dark(page):
    await page.goto('nick=我&theme=dark&t=18.5')
    await asyncio.sleep(1.6)
    await page.shot('dark-00-plain.png')
    await page.js(f"{SR}.querySelector('[data-yj-launcher=files]').click()")
    await asyncio.sleep(0.5)
    await page.shot('dark-01-shaking-files.png')
    await page.js(f"{SR}.querySelector('[data-yj-launcher=chat]').click()")
    await asyncio.sleep(0.4)
    await page.shot('dark-02-chat.png')


@scenario
async def panels(page):
    await page.goto('nick=我&theme=light&t=24&open=files')
    await asyncio.sleep(1.5)
    await page.js(f"{SR}.querySelector('[data-yj-launcher=chat]').click()")
    await asyncio.sleep(0.5)
    await page.shot('panels-1-floating.png')
    await page.js(f"{SR}.querySelector('[data-win=files] [data-act=dock]').click()")
    await asyncio.sleep(0.4)
    await page.js(f"{SR}.querySelector('[data-win=chat] [data-act=dock]').click()")
    await asyncio.sleep(0.6)
    await page.shot('panels-2-docked.png')
    await page.size(1280, 800)
    await asyncio.sleep(0.6)
    await page.shot('panels-3-docked-1280.png')
    await page.js(f"{SR}.querySelector('[data-win=chat] [data-act=dock]').click()")
    await page.js(f"{SR}.querySelector('[data-win=files] [data-act=dock]').click()")
    await page.js(f"{SR}.querySelector('[data-win=files] [data-act=min]').click()")
    await asyncio.sleep(0.5)
    await page.shot('panels-4-1280-minimized.png')


@scenario
async def wide(page):
    await page.size(1920, 1080)
    await page.goto('nick=我&theme=light&t=19')
    await asyncio.sleep(1.6)
    await page.shot('wide-1920.png')
    await page.size(1280, 800)
    await asyncio.sleep(0.5)
    await page.shot('narrow-1280.png')


@scenario
async def mobile(page):
    await page.size(390, 844, mobile=True)
    await page.goto('nick=我&theme=light&t=20')
    await asyncio.sleep(1.5)
    await page.shot('mobile-1.png')
    print('cursors on mobile', await page.js(CURS))
    await page.js(f"{SR}.querySelector('[data-yj-launcher=files]').click()")
    await asyncio.sleep(0.6)
    await page.shot('mobile-2-files-drawer.png')
    await page.js(f"{SR}.querySelector('[data-yj-launcher=chat]').click()")
    await asyncio.sleep(0.6)
    await page.shot('mobile-3-chat-drawer.png')


@scenario
async def dialog(page):
    await page.goto('theme=light')
    await asyncio.sleep(0.5)
    await page.js(f"(() => {{ const i = {SR}.querySelector('.yj-id input'); i.value = '小张'; i.dispatchEvent(new Event('input')) }})()")
    await asyncio.sleep(0.3)
    await page.shot('dialog-light.png')


@scenario
async def toggles(page):
    """五个开关逐个关掉再打开：关掉的模块不留节点、不留样式，其余不受影响。"""
    await page.goto('nick=我&theme=light&t=20&open=files')
    await asyncio.sleep(1.5)
    count = f"""(() => {{ const r = {SR};
      return {{ styles: r.querySelectorAll('style').length, nodes: r.querySelectorAll('.yj-layer *').length,
        eyes: r.querySelectorAll('.yj-eye').length, curs: r.querySelectorAll('.yj-cur').length, bubbles: r.querySelectorAll('.yj-pr-bubble').length,
        wins: [...r.querySelectorAll('.yj-win')].map(w => w.dataset.win), dock: [...r.querySelectorAll('.yj-dock-btn')].map(b => b.dataset.yjLauncher),
        slots: [...r.querySelectorAll('[data-slot^="presence:"]')].filter(s => s.innerHTML).length,
        squeeze: !!document.querySelector('style[data-yj]') }} }})()"""
    base = await page.js(count)
    print('all on ', base)
    for key in ['files', 'chat', 'presence', 'eyes', 'cursors']:
        await page.js(f"window.__demo.ctx.features.set('{key}', false)")
        await asyncio.sleep(0.4)
        print(f'{key} off', await page.js(count))
        await page.js(f"window.__demo.ctx.features.set('{key}', true)")
        await asyncio.sleep(0.4)
    for key in ['files', 'chat', 'presence', 'eyes', 'cursors']:
        await page.js(f"window.__demo.ctx.features.set('{key}', false)")
    await asyncio.sleep(0.5)
    print('all off', await page.js(count))
    await page.shot('toggles-all-off.png')
    for key in ['files', 'chat', 'presence', 'eyes', 'cursors']:
        await page.js(f"window.__demo.ctx.features.set('{key}', true)")
    await asyncio.sleep(1.5)
    print('all on again', await page.js(count))


@scenario
async def follow(page):
    """点小王的眼睛跟过去，看他晃光标指着 useEffect 的依赖。"""
    await page.goto('nick=我&theme=light&t=13.5')
    await asyncio.sleep(1.2)
    await page.js(f"[...{SR}.querySelectorAll('.yj-eye')].find(e => e.textContent.includes('小王')).click()")
    await wait_t(page, 18.4)
    await asyncio.sleep(0.9)
    print('eyes', await page.js(EYES))
    print('cursors', await page.js(CURS))
    await page.shot('follow-1-wang-shaking-in-view.png')
    await wait_t(page, 24.5)
    await page.shot('follow-2-wang-idle-pointing.png')
    print('cursors', await page.js(CURS))


@scenario
async def switch(page):
    """我切到会话 B：小李在那里，气泡、头像、「也在这个会话里」、眼睛、光标都跟着换。"""
    await page.goto('nick=我&theme=light&t=4')
    await asyncio.sleep(1.0)
    await page.js("document.querySelector('[data-oc-session-item=B]').click()")
    await asyncio.sleep(1.5)
    print('session', await page.js("location.hash"))
    print('eyes', await page.js(EYES))
    print('cursors', await page.js(CURS))
    print('notice', await page.js(f"{SR}.querySelector('.yj-pr-notice').textContent"))
    await page.shot('switch-session-b.png')
