"""复查 2026-12-04 三路审查（handoff/issues.md）的修复：每条打印量化结果并截图到 shots/fix-*.png。
用法：YJ_BASE=http://<host>:<port>/ /opt/venvs/docs/bin/python tools/cdp.py <场景>（先 import 本文件）"""
import asyncio, json
from cdp import scenario, EYES, CURS, STATE

SR = "document.querySelector('yj-overlay').shadowRoot"
RECT = "(el => { if (!el) return null; const r = el.getBoundingClientRect(); return {l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom)} })"
def q(sel, root=SR):
    return f"{RECT}({root}.querySelector(`{sel}`))"
COMP = f"{RECT}(document.querySelector('[data-oc-composer]'))"

def overlap(a, b):
    return bool(a and b and a['l'] < b['r'] and a['r'] > b['l'] and a['t'] < b['b'] and a['b'] > b['t'])


@scenario
async def fix_layout(page):
    # 1/16：1600 打开聊天，再缩到 1280×800 / 1280×720，聊天窗不能压输入框
    await page.goto('nick=我&theme=light&t=19&open=files,chat')
    await asyncio.sleep(1.5)
    for w, h in [(1600, 900), (1280, 800), (1280, 720)]:
        await page.size(w, h)
        await asyncio.sleep(0.6)
        chat, files, comp = await page.js(q('[data-win=chat]')), await page.js(q('[data-win=files]')), await page.js(COMP)
        print(f'[1/16] {w}x{h} chat={chat} files={files} composer={comp} chat∩comp={overlap(chat, comp)} files∩comp={overlap(files, comp)}')
        await page.shot(f'fix-1-chat-{w}x{h}.png')
    # 5：1280 吸附两个面板，启动器要在侧栏底部那一条里
    await page.size(1280, 800)
    await page.js(f"{SR}.querySelector('[data-win=files] [data-act=dock]').click()")
    await page.js(f"{SR}.querySelector('[data-win=chat] [data-act=dock]').click()")
    await asyncio.sleep(0.6)
    dock, foot, col = await page.js(q('.yj-dock')), await page.js(q('.yj-dock-foot')), await page.js(f"{RECT}(document.querySelector('[data-oc-column]'))")
    print(f'[5] launcher={dock} foot={foot} column={col} launcher∩column={overlap(dock, col)} inFoot={dock and foot and dock["l"] >= foot["l"] and dock["t"] >= foot["t"]}')
    await page.shot('fix-5-docked-1280.png')
    # 10：吸附的两个都最小化 → 不再挤页面
    await page.js(f"{SR}.querySelector('[data-win=files] [data-act=min]').click()")
    await asyncio.sleep(0.3)
    print('[10] one minimized: squeeze', await page.js("document.body.style.marginRight || getComputedStyle(document.body).marginRight"))
    await page.shot('fix-10-one-min.png')
    await page.js(f"{SR}.querySelector('[data-win=chat] [data-act=min]').click()")
    await asyncio.sleep(0.5)
    print('[10] all minimized: body margin-right', await page.js("getComputedStyle(document.body).marginRight"),
          'wins hidden', await page.js(f"[...{SR}.querySelectorAll('.yj-win')].map(w => w.dataset.win + ':' + w.hidden)"))
    await page.shot('fix-10-all-min.png')
    await page.js(f"{SR}.querySelector('[data-yj-launcher=chat]').click()")
    await asyncio.sleep(0.5)
    print('[10] restore chat from launcher: margin', await page.js("getComputedStyle(document.body).marginRight"),
          'chat visible', await page.js(f"!{SR}.querySelector('[data-win=chat]').hidden"))
    # 17：两个都开着时变成手机宽度 → 只留一个
    await page.js(f"{SR}.querySelector('[data-yj-launcher=files]').click()")
    await asyncio.sleep(0.3)
    await page.js(f"{SR}.querySelector('[data-win=chat] [data-act=dock]').click()")
    await page.js(f"{SR}.querySelector('[data-win=files] [data-act=dock]').click()")
    await asyncio.sleep(0.3)
    await page.size(390, 844, mobile=True)
    await asyncio.sleep(0.6)
    print('[17] mobile open wins', await page.js(f"[...{SR}.querySelectorAll('.yj-win')].filter(w => !w.hidden).map(w => w.dataset.win)"))
    await page.shot('fix-17-mobile-one.png')


@scenario
async def fix_eyes(page):
    # 2/12/6：1280 和 1600 下，两个人都在上方时眼睛不压消息正文；底边让开「也在这个会话里」
    for w, h in [(1280, 800), (1600, 900), (1920, 1080)]:
        await page.size(w, h)
        await page.goto('nick=我&theme=light&t=21')
        await asyncio.sleep(2.2)
        content = await page.js(f"{RECT}(document.querySelector('[data-oc-column] [data-msg-id]'))")
        eyes = await page.js(f"[...{SR}.querySelectorAll('.yj-eye:not(.is-gone)')].map(e => ({{s: e.dataset.state, c: e.classList.contains('is-compact'), r: {RECT}(e.querySelector('.yj-eye-pill'))}}))")
        print(f'[2/12] {w} content.right={content["r"]} eyes=', [(e['s'], e['c'], e['r']) for e in eyes],
              'overContent=', [e['r']['l'] < content['r'] for e in eyes if e['s'] != 'in'])
        await page.shot(f'fix-2-eyes-up-{w}.png')
    # 往上滚到顶 → 两人在下方
    await page.size(1280, 800)
    await page.js("document.querySelector('[data-oc-scroller]').scrollTop = 0")
    await asyncio.sleep(0.8)
    notice = await page.js(q('.yj-pr-notice.is-on'))
    eyes = await page.js(f"[...{SR}.querySelectorAll('.yj-eye:not(.is-gone)')].map(e => ({{s: e.dataset.state, r: {RECT}(e.querySelector('.yj-eye-pill'))}}))")
    print('[6] notice', notice, 'composer', await page.js(COMP), 'eyes', eyes, 'eye∩notice', [overlap(e['r'], notice) for e in eyes])
    await page.shot('fix-6-eyes-down-1280.png')


@scenario
async def fix_visual(page):
    # 3/9/8：气泡、标题栏头像、启动器
    await page.goto('nick=我&theme=light&t=21')
    await asyncio.sleep(2.2)
    print('[9] bubbles', await page.js(f"[...{SR}.querySelectorAll('.yj-pr-bubble')].map(b => b.textContent + ':' + b.style.transform)"))
    print('[3] head', await page.js(f"[...{SR}.querySelectorAll('.yj-pr-head .yj-av')].map(a => a.textContent + {RECT}(a).l)"))
    print('[8] launcher', await page.js(f"{SR}.querySelector('[data-yj-launcher=people]').textContent"), await page.js(f"{SR}.querySelector('[data-yj-launcher=people]').dataset.tip"))
    await page.shot('fix-3-light.png')
    await page.js("window.__demo.ctx.host.root.host.setAttribute('data-scheme','dark'); document.documentElement.dataset.colorScheme='dark'")
    await asyncio.sleep(0.5)
    await page.shot('fix-3-dark.png')
    # 7：昵称对话框
    await page.goto('theme=light&ask')
    await asyncio.sleep(0.8)
    await page.js(f"(() => {{ const i = {SR}.querySelector('.yj-id input'); i.value = '小张'; i.dispatchEvent(new Event('input')) }})()")
    await asyncio.sleep(0.3)
    await page.shot('fix-7-dialog.png')


@scenario
async def fix_mobile_files(page):
    # 11：手机文件抽屉，点一行露出 下载/改名/删除
    await page.size(390, 844, mobile=True)
    await page.goto('nick=我&theme=light&t=20&open=files')
    await asyncio.sleep(1.5)
    vis = f"[...{SR}.querySelectorAll('.yj-fm-row[data-name]')].slice(0,6).map(r => r.dataset.name + ':' + [...r.querySelectorAll('.yj-fm-acts button')].filter(b => getComputedStyle(b).display !== 'none').map(b => b.dataset.act).join('/'))"
    print('[11] before', await page.js(vis))
    await page.shot('fix-11-mobile-files.png')
    await page.js(f"[...{SR}.querySelectorAll('.yj-fm-row[data-name]:not(.is-dir)')][0].click()")
    await asyncio.sleep(0.3)
    print('[11] after tap file', await page.js(vis))
    await page.shot('fix-11-mobile-file-selected.png')
    await page.js(f"[...{SR}.querySelectorAll('.yj-fm-row.is-dir [data-act=more]')][0].click()")
    await asyncio.sleep(0.3)
    print('[11] after ⋯ on dir', await page.js(vis))


@scenario
async def fix_robust(page):
    await page.goto('nick=我&theme=light&t=20')
    await asyncio.sleep(1.5)
    emit = "window.__demo.ctx.bus.emit"
    # 13/15：恶意 id、坏 colorIdx 都应被丢掉，不报错、不插入节点
    await page.js(f"""(() => {{
      {emit}('peer:join', {{ id: 'evil', name: '坏人<img src=x onerror=window.__pwn=1>', colorIdx: 4 }});
      {emit}('peer:location', {{ id: 'evil', loc: {{ kind: 'session', sessionId: '"><img src=x onerror=window.__pwn=2>' }} }});
      {emit}('peer:view', {{ id: 'wang', sessionId: 'A', msgId: 'a\\"]', pct: 0.5 }});
      {emit}('peer:join', {{ id: 'bad2', name: 'x', colorIdx: 'x' }});
      {emit}('peer:join', {{ id: 'a b', name: 'y', colorIdx: 1 }});
      {emit}('peer:cursor', {{ id: 'wang', sessionId: 'A', anchor: {{ region: 'msg', msgId: 'a\\"]', fx: .5, fy: .5 }} }});
      {emit}('chat:message', {{ from: 'evil', text: '<img src=x onerror=window.__pwn=3>', ts: Date.now() }});
    }})()""")
    await asyncio.sleep(0.8)
    await page.js(f"{SR}.querySelector('[data-yj-launcher=people]').click()")
    await asyncio.sleep(0.4)
    print('[13] pwn', await page.js('window.__pwn ?? null'), 'peers', await page.js("[...window.__demo.ctx.store.peers.keys()]"),
          'imgs in overlay', await page.js(f"{SR}.querySelectorAll('img').length"),
          'evil row text', await page.js(f"[...{SR}.querySelectorAll('.yj-pr-row')].map(r => r.textContent).filter(t => t.includes('坏人'))"))
    await page.shot('fix-13-pop-with-evil.png')
    # 18：聊天预览在时关掉聊天
    await page.js(f"{emit}('chat:message', {{ id: 'pk', from: 'wang', text: 'peek test', ts: Date.now() }})")
    await asyncio.sleep(0.2)
    on1 = await page.js(f"{SR}.querySelector('.yj-peek').className")
    await page.js("window.__demo.ctx.features.set('chat', false)")
    await asyncio.sleep(0.3)
    print('[18] peek before', on1, 'after chat off', await page.js(f"{SR}.querySelector('.yj-peek').className"))
    await page.js("window.__demo.ctx.features.set('chat', true)")
    # 19：peer:leave 后光标和眼睛都删掉
    cnt = f"[{SR}.querySelectorAll('.yj-cur').length, {SR}.querySelectorAll('.yj-eye').length]"
    print('[19] cur/eyes before', await page.js(cnt))
    await page.js(f"{emit}('peer:leave', {{ id: 'wang' }}); {emit}('peer:leave', {{ id: 'li' }})")
    await asyncio.sleep(0.5)
    print('[19] cur/eyes after leave', await page.js(cnt))


@scenario
async def round2(page):
    """第二轮：红色未读数、大按钮、标题栏「n人在线」、聊天里不再有「进入了」提示。"""
    await page.goto('nick=我&theme=light&t=17')
    await asyncio.sleep(16)
    print('badge', await page.js(f"(b => b.hidden ? null : b.textContent + ' ' + getComputedStyle(b).backgroundColor)({SR}.querySelector('[data-yj-launcher=chat] .yj-badge'))"))
    print('send btn', await page.js(f"{RECT}(document.querySelector('.oc-send'))"), 'files btn', await page.js(q('[data-yj-launcher=files]')), 'chat btn', await page.js(q('[data-yj-launcher=chat]')))
    print('online', await page.js(q('.yj-pr-online')), await page.js(f"{SR}.querySelector('.yj-pr-online').textContent"), 'head', await page.js(q('.yj-pr-head')), 'header', await page.js(f"{RECT}(document.querySelector('[data-oc-header]'))"))
    await page.shot('r2-light-badge.png')
    await page.js(f"{SR}.querySelector('.yj-pr-online').click()")
    await asyncio.sleep(0.4)
    await page.shot('r2-light-pop.png')
    await page.js(f"{SR}.querySelector('[data-yj-launcher=chat]').click()")
    await asyncio.sleep(0.5)
    print('system lines in chat', await page.js(f"{SR}.querySelectorAll('.yj-ch-sys').length"))
    await page.shot('r2-light-chat.png')
    await page.goto('nick=我&theme=dark&t=17')
    await asyncio.sleep(14)
    await page.shot('r2-dark-badge.png')
    await page.size(1280, 800)
    await page.js(f"{SR}.querySelector('[data-yj-launcher=files]').click()")
    await asyncio.sleep(0.3)
    await page.js(f"{SR}.querySelector('[data-win=files] [data-act=dock]').click()")
    await asyncio.sleep(0.6)
    print('docked launcher', await page.js(q('.yj-dock')), 'foot', await page.js(q('.yj-dock-foot')))
    await page.shot('r2-dark-docked.png')
    await page.size(390, 844, mobile=True)
    await page.goto('nick=我&theme=light&t=20')
    await asyncio.sleep(2)
    await page.shot('r2-mobile.png')


@scenario
async def round3(page):
    """第三轮：文件入口在标题栏；聊天 = 公共板频道 + 私信（通讯录含不在线的人）+ 小组板占位。"""
    await page.goto('nick=我&theme=light&t=28')
    await asyncio.sleep(10)
    print('top', await page.js(q('.yj-top')), await page.js(f"[...{SR}.querySelector('.yj-top').children].map(e => e.className + ':' + e.textContent)"))
    print('launcher btns', await page.js(f"[...{SR}.querySelectorAll('.yj-dock-btn')].map(b => b.dataset.yjLauncher)"), 'badge', await page.js(f"{SR}.querySelector('[data-yj-launcher=chat] .yj-badge').textContent"))
    await page.shot('r3-closed.png')
    await page.js(f"{SR}.querySelector('[data-yj-launcher=chat]').click()")
    await asyncio.sleep(0.5)
    nav = f"[...{SR}.querySelectorAll('.yj-ch-nav')].map(b => b.textContent + (b.classList.contains('is-on') ? '*' : ''))"
    print('nav', await page.js(nav))
    print('lobby msgs', await page.js(f"[...{SR}.querySelectorAll('.yj-ch-msg .yj-ch-text')].map(e => e.textContent)"))
    await page.shot('r3-lobby.png')
    await page.js(f"{SR}.querySelector('.yj-ch-nav[data-key=people]').click()")
    await asyncio.sleep(0.4)
    print('people', await page.js(f"[...{SR}.querySelectorAll('.yj-ch-plabel, .yj-ch-person b')].map(e => e.textContent)"))
    await page.shot('r3-people.png')
    await page.js(f"{SR}.querySelector('.yj-ch-person[data-key=\"dm:li\"]').click()")
    await asyncio.sleep(0.4)
    await page.js(f"(() => {{ const i = {SR}.querySelector('.yj-ch-form input'); i.value = '好，你改吧，我先不动 useRememberMe'; {SR}.querySelector('.yj-ch-form').requestSubmit() }})()")
    await asyncio.sleep(0.3)
    print('dm li msgs', await page.js(f"[...{SR}.querySelectorAll('.yj-ch-msg .yj-ch-text')].map(e => e.textContent)"), 'nav', await page.js(nav))
    await page.shot('r3-dm-li.png')
    await page.js(f"{SR}.querySelector('.yj-ch-person, .yj-ch-nav[data-key=people]').click()")
    await page.js(f"{SR}.querySelector('.yj-ch-nav[data-key=people]').click()")
    await asyncio.sleep(0.2)
    await page.js(f"{SR}.querySelector('.yj-ch-person[data-key=\"dm:liu\"]').click()")
    await asyncio.sleep(0.3)
    await page.shot('r3-dm-offline.png')
    # 公共板新消息在我看私信时：只记未读
    await page.js("window.__demo.ctx.bus.emit('chat:message', {id:'x1', from:'chen', text:'test help', ts: Date.now(), to:{kind:'channel', board:'public', channel:'help'}})")
    await asyncio.sleep(0.2)
    print('nav after help msg', await page.js(nav))
    # 小组板的口子：服务器多发一个只含部分人的 board
    await page.js("""window.__demo.ctx.bus.emit('chat:boards', {boards:[
      {id:'public', name:'公共', members:'*', note:'所有人都在', channels:[{id:'lobby',name:'大厅'},{id:'help',name:'求助'},{id:'random',name:'闲聊'}]},
      {id:'fe', name:'前端', members:['me','wang','li'], channels:[{id:'general',name:'综合'}]}]})""")
    await asyncio.sleep(0.3)
    print('nav with fe board', await page.js(nav))
    await page.shot('r3-group-board.png')
    await page.size(1280, 800)
    await asyncio.sleep(0.5)
    await page.shot('r3-1280.png')
    await page.size(390, 844, mobile=True)
    await page.goto('nick=我&theme=dark&t=40&open=chat')
    await asyncio.sleep(2)
    await page.shot('r3-mobile-chat.png')
    await page.js(f"{SR}.querySelector('.yj-ch-nav[data-key=people]').click()")
    await asyncio.sleep(0.4)
    await page.shot('r3-mobile-people.png')


@scenario
async def round3m(page):
    await page.size(390, 844, mobile=True)
    await page.goto('nick=我&theme=dark&t=40&open=chat')
    await asyncio.sleep(2)
    await page.shot('r3-mobile-chat.png')
    await page.js(f"{SR}.querySelector('.yj-ch-nav[data-key=people]').click()")
    await asyncio.sleep(0.4)
    await page.shot('r3-mobile-people.png')
    await page.size(1600, 900)
    await page.goto('nick=我&theme=dark&t=40&open=chat,files')
    await asyncio.sleep(2)
    await page.shot('r3-dark-both.png')
