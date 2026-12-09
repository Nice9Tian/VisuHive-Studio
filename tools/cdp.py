"""无头 Chrome + DevTools 协议的小工具：开页面、执行 JS、截图、收集控制台报错。
用法：/opt/venvs/docs/bin/python tools/cdp.py <场景名>（场景见文件末尾）"""
import asyncio, base64, json, os, shutil, subprocess, sys, tempfile, time, urllib.request
import websockets

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = open(os.path.join(ROOT, '.devport')).read().strip()
BASE = os.environ.get('YJ_BASE') or f'http://127.0.0.1:{PORT}/'


class Page:
    def __init__(self, ws):
        self.ws, self.n, self.errors, self.pending = ws, 0, [], {}

    async def reader(self):
        async for raw in self.ws:
            m = json.loads(raw)
            if 'id' in m and m['id'] in self.pending:
                self.pending.pop(m['id']).set_result(m)
            elif m.get('method') == 'Runtime.exceptionThrown':
                d = m['params']['exceptionDetails']
                self.errors.append('exception: ' + (d.get('exception', {}).get('description') or d.get('text', '')))
            elif m.get('method') == 'Runtime.consoleAPICalled' and m['params']['type'] in ('error', 'warning', 'assert'):
                self.errors.append(m['params']['type'] + ': ' + ' '.join(str(a.get('value', a.get('description', ''))) for a in m['params']['args']))
            elif m.get('method') == 'Log.entryAdded' and m['params']['entry']['level'] in ('error', 'warning'):
                e = m['params']['entry']
                self.errors.append(f"log {e['level']}: {e.get('text')} {e.get('url', '')}")

    async def send(self, method, **params):
        self.n += 1
        fut = asyncio.get_event_loop().create_future()
        self.pending[self.n] = fut
        await self.ws.send(json.dumps({'id': self.n, 'method': method, 'params': params}))
        r = await asyncio.wait_for(fut, 30)
        if 'error' in r:
            raise RuntimeError(f'{method}: {r["error"]}')
        return r.get('result', {})

    async def js(self, expr):
        r = await self.send('Runtime.evaluate', expression=expr, awaitPromise=True, returnByValue=True)
        if 'exceptionDetails' in r:
            raise RuntimeError(r['exceptionDetails'].get('exception', {}).get('description') or r['exceptionDetails'])
        return r['result'].get('value')

    async def size(self, w, h, mobile=False):
        await self.send('Emulation.setDeviceMetricsOverride', width=w, height=h, deviceScaleFactor=1, mobile=mobile)

    async def goto(self, q):
        await self.send('Page.navigate', url=BASE + '?' + q)
        await asyncio.sleep(1.5)

    async def shot(self, name):
        r = await self.send('Page.captureScreenshot', format='png')
        path = os.path.join(ROOT, 'shots', name)
        open(path, 'wb').write(base64.b64decode(r['data']))
        print('shot', path)


async def run(scenario):
    prof = tempfile.mkdtemp(prefix='.chrome-', dir=ROOT)
    proc = subprocess.Popen(['google-chrome', '--headless=new', f'--user-data-dir={prof}', '--remote-debugging-port=0', '--no-first-run', '--hide-scrollbars', 'about:blank'],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            p = os.path.join(prof, 'DevToolsActivePort')
            if os.path.exists(p) and open(p).read().strip():
                break
            time.sleep(0.1)
        port = open(os.path.join(prof, 'DevToolsActivePort')).read().split()[0]
        req = urllib.request.Request(f'http://127.0.0.1:{port}/json/new?about:blank', method='PUT')
        tab = json.loads(urllib.request.urlopen(req).read())
        async with websockets.connect(tab['webSocketDebuggerUrl'], max_size=64 * 1024 * 1024) as ws:
            page = Page(ws)
            task = asyncio.create_task(page.reader())
            await page.send('Runtime.enable')
            await page.send('Log.enable')
            await page.send('Page.enable')
            await page.size(1600, 900)
            await SCENARIOS[scenario](page)
            print('ERRORS:', json.dumps(page.errors, ensure_ascii=False, indent=1) if page.errors else 'none')
            task.cancel()
    finally:
        proc.terminate()
        try:
            proc.wait(5)
        except subprocess.TimeoutExpired:
            proc.kill()
        for _ in range(5):  # Chrome 的子进程退出得晚，可能还在往目录里写
            shutil.rmtree(prof, ignore_errors=True)
            if not os.path.exists(prof):
                break
            time.sleep(0.5)


SCENARIOS = {}


def scenario(fn):
    SCENARIOS[fn.__name__] = fn
    return fn


EYES = """[...document.querySelector('yj-overlay').shadowRoot.querySelectorAll('.yj-eye')].map(e => ({
  name: e.querySelector('.yj-eye-name').textContent, state: e.dataset.state, gone: e.classList.contains('is-gone'),
  y: Math.round(e.getBoundingClientRect().top) }))"""
CURS = """[...document.querySelector('yj-overlay').shadowRoot.querySelectorAll('.yj-cur')].map(c => ({
  name: c.querySelector('.yj-cur-tag').textContent, cls: c.className, t: c.style.transform }))"""
STATE = "JSON.stringify(window.__demo.timeline.state())"


@scenario
async def probe(page):
    await page.goto('nick=我&theme=light')
    for i in range(4):
        print(await page.js(STATE), await page.js(EYES))
        await asyncio.sleep(1)


if __name__ == '__main__':
    sys.modules['cdp'] = sys.modules['__main__']
    import scenarios  # noqa: F401  场景写在 tools/scenarios.py
    import fixcheck  # noqa: F401  审查修复的复查
    asyncio.run(run(sys.argv[1]))
