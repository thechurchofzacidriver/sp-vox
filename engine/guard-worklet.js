'use strict';
/* SP-VOX — the last thing before the speakers: rumble filter, slow leveler, look-ahead limiter,
   NaN guard and kill switch. makeGuard() is pure so it can be tested in Node. */
(function (root) {
  const TARGET = 0.14, BURST = 0.22, MAXGAIN = 6, CEIL = 0.89, GATE = 0.003;

  function makeGuard(sr) {
    const look = Math.round(sr * 0.005);
    const bufL = new Float32Array(look), bufR = new Float32Array(look), need = new Float32Array(look).fill(1);
    let at = 0, fast = 0, duck = 1, power = 0, level = 1, lim = 1, kill = 0, killTo = 1;
    let xl = 0, yl = 0, xr = 0, yr = 0;
    const k = (sec) => 1 - Math.exp(-1 / (sr * sec));
    const kFast = k(0.03), kDuck = k(0.006), kBack = k(0.25), kPower = k(0.4), kDown = k(0.35), kUp = k(1.5), kKill = k(0.008), kRel = k(0.12);
    const hp = Math.exp(-2 * Math.PI * 28 / sr);

    function process(inL, inR, outL, outR, len) {
      for (let i = 0; i < len; i++) {
        let l = Number.isFinite(inL[i]) ? inL[i] : 0, r = Number.isFinite(inR[i]) ? inR[i] : 0;
        const fl = hp * (yl + l - xl), fr = hp * (yr + r - xr);
        xl = l; xr = r; yl = fl; yr = fr; l = fl; r = fr;

        power += ((l * l + r * r) * 0.5 - power) * kPower;
        const rms = Math.sqrt(power);
        if (rms > GATE) { // hold the gain through silence so noise is never pumped up
          const want = Math.max(0.2, Math.min(MAXGAIN, TARGET / rms));
          level += (want - level) * (want < level ? kDown : kUp);
        }
        l *= level; r *= level;
        // sudden loud bursts are caught quickly, long before the slow leveler reacts
        fast += ((l * l + r * r) * 0.5 - fast) * kFast;
        const burst = Math.sqrt(fast), hold = burst > BURST ? BURST / burst : 1;
        duck += (hold - duck) * (hold < duck ? kDuck : kBack);
        l *= duck; r *= duck;

        // limiter: the gain is already down when the peak leaves the delay line
        const pk = Math.max(Math.abs(l), Math.abs(r));
        bufL[at] = l; bufR[at] = r; need[at] = pk > CEIL ? CEIL / pk : 1;
        at = (at + 1) % look;
        let low = 1;
        for (let j = 0; j < look; j++) if (need[j] < low) low = need[j];
        lim = low < lim ? low : lim + (low - lim) * kRel;

        kill += (killTo - kill) * kKill;
        outL[i] = Math.max(-CEIL, Math.min(CEIL, bufL[at] * lim)) * kill;
        outR[i] = Math.max(-CEIL, Math.min(CEIL, bufR[at] * lim)) * kill;
      }
    }
    return { process, setKill: (on) => { killTo = on ? 0 : 1; }, levelDb: () => 20 * Math.log10(level) };
  }

  root.SpVoxGuard = { makeGuard, CEIL };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SpVoxGuard;

  if (typeof registerProcessor === 'function') {
    registerProcessor('sp-vox-guard', class extends AudioWorkletProcessor {
      constructor() {
        super();
        this.g = makeGuard(sampleRate);
        this.zero = new Float32Array(128);
        this.port.onmessage = (e) => this.g.setKill(!!e.data.kill);
      }
      process(inputs, outputs) {
        const inp = inputs[0], out = outputs[0];
        const l = inp[0] || this.zero;
        this.g.process(l, inp[1] || l, out[0], out[1] || out[0], out[0].length);
        return true;
      }
    });
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
