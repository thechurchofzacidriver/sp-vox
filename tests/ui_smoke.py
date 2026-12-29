"""Browser smoke test: python3 tests/ui_smoke.py [screenshot_dir]  (needs playwright + chromium)."""
import asyncio, functools, http.server, pathlib, sys, threading
from playwright.async_api import async_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
SHOTS = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_address[1]}/'

# taps the signal that reaches the speakers so the test can measure it
TAP = """(() => { const orig = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (d, ...r) {
    if (d instanceof AudioDestinationNode && this.__final) {
      const a = this.context.createAnalyser(); a.fftSize = 2048; orig.call(this, a); window.__tap = a; }
    return orig.call(this, d, ...r); }; })()"""
RMS = """() => { const b = new Float32Array(2048); window.__tap.getFloatTimeDomainData(b);
  return Math.sqrt(b.reduce((s, v) => s + v * v, 0) / b.length); }"""

async def level(pg, ms=1500):
    best = 0
    for _ in range(ms // 100):
        await pg.wait_for_timeout(100)
        best = max(best, await pg.evaluate(RMS))
    return best

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        for w, h in [(1366, 768), (1920, 1080), (1366, 650), (1280, 620), (390, 844)]:
            pg = await br.new_page(viewport={'width': w, 'height': h})
            errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.on('console', lambda m: m.type == 'error' and errors.append(m.text))
            await pg.add_init_script(TAP)
            await pg.goto(URL); await pg.wait_for_timeout(300)
            size = await pg.evaluate('[document.documentElement.scrollWidth, document.documentElement.scrollHeight]')
            clipped = await pg.evaluate("""() => Array.from(document.querySelectorAll('.panel, .bar')).filter(
                e => e.scrollWidth > e.clientWidth + 2 || e.scrollHeight > e.clientHeight + 2).map(e => e.className)""")
            tiny = await pg.evaluate("""() => Array.from(document.querySelectorAll('.knob svg, .f-track')).filter(
                e => e.getBoundingClientRect().height < 24).length""")
            print(f'{w}x{h}: page {size}, overflowing {clipped}, tiny controls {tiny}')
            assert size[0] <= w, 'horizontal scroll'
            if w >= 1100: assert size[1] <= h and not clipped and not tiny, 'desktop must fit one screen'
            if (w, h) in [(1366, 768), (1920, 1080), (1366, 650), (390, 844)]:
                await pg.keyboard.down('KeyA'); await pg.keyboard.down('KeyD')
                sound = await level(pg, 2500)
                print('  output rms while playing:', round(sound, 4)); assert sound > 0.01
                if SHOTS: await pg.screenshot(path=str(SHOTS / f"{w}x{h}.png"))
                await pg.keyboard.up('KeyA'); await pg.keyboard.up('KeyD')
            if w == 1366:
                for sel in ['#seqBtn', '#drumBtn', '#laneOn', '#bpmUp', '#freezeBtn', '#bands [data-v="32"]',
                            '#delayMode [data-v="ping"]', '#pushMode [data-v="clip"]', '#ips [data-v="7.5"]']:
                    await pg.click(sel)
                await pg.wait_for_timeout(1500)
                await pg.click('#wavBtn'); await pg.wait_for_timeout(1200); await pg.click('#wavBtn')
                await pg.wait_for_selector('#wavLink:not([hidden])')
                wav = await pg.evaluate("""async () => { const b = new DataView(await (await fetch(document.querySelector('#wavLink').href)).arrayBuffer());
                    let peak = 0; for (let i = 44; i < b.byteLength; i += 2) peak = Math.max(peak, Math.abs(b.getInt16(i, true)));
                    return [b.byteLength, peak / 32768]; }""")
                print('  wav bytes / peak:', wav); assert wav[0] > 100000 and 0.02 < wav[1] <= 0.9
                await pg.click('#seqBtn'); await pg.click('#drumBtn')
                # snapshot save survives a reload
                await pg.click('#waveSel [data-v="3"]'); await pg.click('#snapSave'); await pg.click('#snaps button >> nth=2')
                await pg.reload(); await pg.click('#snaps button >> nth=2')
                assert await pg.get_attribute('#waveSel .on', 'data-v') == '3', 'snapshot not persisted'
                # LINK keeps the distance between pitch and formant
                await pg.click('#snaps button >> nth=0'); await pg.click('#linkBtn')
                await pg.focus('[data-key="pitch"]')
                for _ in range(3): await pg.keyboard.press('ArrowUp')
                v = [await pg.get_attribute(f'[data-key="{k}"]', 'aria-valuenow') for k in ('pitch', 'formantSemis')]
                print('  linked pitch/formant:', v); assert v == ['3', '3']
                assert await pg.evaluate('navigator.serviceWorker.ready.then(() => true)')
                await pg.wait_for_timeout(800)
                await pg.context.set_offline(True); await pg.reload()
                await pg.keyboard.down('KeyA'); off = await level(pg); await pg.keyboard.up('KeyA')
                print('  offline reload, output rms:', round(off, 4)); assert off > 0.01
                await pg.context.set_offline(False)
            if w == 1366 and h == 650:
                # Space must silence everything, loop included; dice must always give a sane level
                await pg.click('#seqBtn'); await pg.click('#drumBtn'); await pg.wait_for_timeout(1500)
                await pg.keyboard.press('Space'); await pg.wait_for_timeout(1200)
                stopped = await level(pg, 2000); print('  after Space:', round(stopped, 6)); assert stopped < 1e-4
                await pg.click('#seqBtn'); await pg.click('#drumBtn')
                got = []
                for _ in range(8):
                    await pg.click('#diceBtn'); await pg.wait_for_timeout(2500); got.append(await level(pg, 2000))
                print('  dice levels:', [round(v, 3) for v in got]); assert min(got) > 0.03 and max(got) < 0.35
            print('  console errors:', errors); assert not errors
            await pg.close()
        await br.close()
    print('UI SMOKE PASSED')

asyncio.run(main()); srv.shutdown()
