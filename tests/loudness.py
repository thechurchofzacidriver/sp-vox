"""Measure what reaches the speakers for every factory scene. python3 tests/loudness.py [--check]"""
import asyncio, pathlib, sys
from playwright.async_api import async_playwright
ROOT = pathlib.Path(__file__).resolve().parents[1]
TAP = """(() => { const orig = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (d, ...r) {
    if (d instanceof AudioDestinationNode && (this instanceof WaveShaperNode || (window.AudioWorkletNode && this.__final))) {
      const a = this.context.createAnalyser(); a.fftSize = 32768; orig.call(this, a); window.__tap = a; }
    return orig.call(this, d, ...r); }; })()"""
STATS = """() => { const b = new Float32Array(32768); window.__tap.getFloatTimeDomainData(b);
  let p = 0, s = 0; for (const v of b) { p = Math.max(p, Math.abs(v)); s += v * v; } return [Math.sqrt(s / b.length), p]; }"""

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        pg = await br.new_page(viewport={'width': 1366, 'height': 768})
        await pg.add_init_script(TAP)
        await pg.goto((ROOT / 'index.html').as_uri())
        async def measure(secs=8):
            rms, peak = [], 0
            for _ in range(int(secs / 0.7)):
                await pg.wait_for_timeout(700)
                r, pk = await pg.evaluate(STATS); rms.append(r); peak = max(peak, pk)
            tail = rms[len(rms) // 2:]
            return sum(tail) / len(tail), peak
        rows = []
        await pg.click('#seqBtn')
        for i in range(6):
            await pg.click(f'#snaps button >> nth={i}')
            for drums in (False, True):
                if drums: await pg.click('#drumBtn')
                r, pk = await measure()
                rows.append(r); print(f'scene {i+1} drums={int(drums)}  rms={r:.3f}  peak={pk:.3f}')
                if drums: await pg.click('#drumBtn')
        import math
        print('spread dB: %.1f' % (20 * math.log10(max(rows) / min(rows))))
        await br.close()
asyncio.run(main())
