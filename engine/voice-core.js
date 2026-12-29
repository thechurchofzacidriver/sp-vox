'use strict';
/* SP-VOX — the voice itself: monophonic TD-PSOLA pitch / formant shifter with flatten and harmony.
   v7.1 M4: octave-guard autocorrelation, 5-period median, voiced hysteresis (0.5/0.35),
   confidence output, voiceLatency ('full' | 'low').
   Pure DSP, no Web Audio. */
(function (root) {
  const MAX_VOICES = 6, SIZE = 16384, MASK = SIZE - 1;

  function median5(arr, count) {
    if (count <= 0) return 0;
    const tmp = [];
    for (let i = 0; i < count; i++) tmp.push(arr[i]);
    tmp.sort((a, b) => a - b);
    return tmp[Math.floor(tmp.length / 2)];
  }

  function createVoice(sr, options) {
    const opts = options || {};
    const inp = new Float32Array(SIZE), outL = new Float32Array(SIZE), outR = new Float32Array(SIZE);
    const minP = Math.floor(sr / 600);
    let latencyMode = opts.voiceLatency === 'low' ? 'low' : 'full';
    let LAT = latencyMode === 'low' ? 700 : 1400;
    let maxP = latencyMode === 'low' ? Math.min(Math.floor(sr / 100), LAT - 100) : Math.min(Math.floor(sr / 70), LAT - 100);

    let now = 0, period = Math.round(sr * 0.008), voiced = false, conf = 0, lastMark = 0, hop = 0;
    const periodHist = new Float32Array(5);
    let periodCount = 0, periodIdx = 0;
    const marks = [];
    let tunedMidi = null;
    let params = { tune: false, retuneMs: 0, scale: [0, 2, 3, 5, 7, 8, 10], semis: 0, formant: 1, flatten: false, flatHz: 110, voices: [], voiceLatency: latencyMode };
    const next = new Float64Array(MAX_VOICES + 1);
    const corr = new Float32Array(1500);

    function setParams(p) {
      params = Object.assign({}, params, p);
      params.formant = Math.max(0.5, Math.min(2, +params.formant || 1));
      params.voices = (params.voices || []).slice(0, MAX_VOICES);
      if (p && (p.voiceLatency === 'full' || p.voiceLatency === 'low') && p.voiceLatency !== latencyMode) {
        latencyMode = p.voiceLatency;
        LAT = latencyMode === 'low' ? 700 : 1400;
        maxP = latencyMode === 'low' ? Math.min(Math.floor(sr / 100), LAT - 100) : Math.min(Math.floor(sr / 70), LAT - 100);
      }
    }

    // Normalised autocorrelation with octave guard, 5-period median, and voiced hysteresis (0.5 / 0.35)
    function detect() {
      const W = 1024, start = now - W - maxP;
      if (start < 0) return;
      let e0 = 0;
      for (let i = 0; i < W; i += 2) { const a = inp[(start + maxP + i) & MASK]; e0 += a * a; }
      if (e0 / (W / 2) < 1e-6) { voiced = false; conf = 0; return; }
      let best = 0;
      for (let lag = minP; lag <= maxP; lag++) {
        let c = 0, e1 = 0;
        for (let i = 0; i < W; i += 2) {
          const a = inp[(start + maxP + i) & MASK], b = inp[(start + maxP + i - lag) & MASK];
          c += a * b; e1 += b * b;
        }
        corr[lag] = c / Math.sqrt(e0 * e1 + 1e-12);
        if (corr[lag] > best) best = corr[lag];
      }
      conf = Math.max(0, Math.min(1, best));
      // Hysteresis: enter > 0.5, exit < 0.35
      if (!voiced && best > 0.5) voiced = true;
      else if (voiced && best < 0.35) voiced = false;
      if (!voiced) return;

      // Octave guard: among candidates >= 0.85 * best, pick smallest peak with corr >= 0.9 * best
      // and corr(lag) >= 0.95 * corr(2 * lag) when 2 * lag fits inside maxP.
      let picked = -1;
      for (let lag = minP + 1; lag < maxP; lag++) {
        const c = corr[lag];
        if (c < best * 0.85) continue;
        if (c >= corr[lag - 1] && c >= corr[lag + 1]) {
          const dbl = lag * 2;
          const dblOk = dbl > maxP || c >= 0.95 * corr[dbl];
          if (c >= best * 0.9 && dblOk) { picked = lag; break; }
          if (picked < 0) picked = lag;
        }
      }
      if (picked > 0) {
        periodHist[periodIdx] = picked;
        periodIdx = (periodIdx + 1) % 5;
        if (periodCount < 5) periodCount++;
        period = Math.round(median5(periodHist, periodCount));
      }
    }

    // place analysis marks one period apart, snapped to the local peak
    function mark() {
      const P = voiced ? period : Math.round(sr * 0.008);
      const slack = voiced ? Math.round(P * 0.2) : 0;
      while (lastMark + P + slack + maxP < now) {
        let m = lastMark + P;
        if (slack) {
          let best = -Infinity;
          for (let i = lastMark + P - slack; i <= lastMark + P + slack; i++) if (inp[i & MASK] > best) { best = inp[i & MASK]; m = i; }
        }
        marks.push({ at: m, P, voiced });
        lastMark = m;
        if (marks.length > 64) marks.shift();
      }
    }

    function grain(at, hz, gl, gr) {
      const target = at - LAT;
      let m = null;
      for (let i = marks.length - 1; i >= 0; i--) {
        if (!m || Math.abs(marks[i].at - target) < Math.abs(m.at - target)) m = marks[i];
        if (marks[i].at < target) break;
      }
      const P = m ? m.P : Math.round(sr * 0.008);
      const f = params.formant;
      const T = m && m.voiced && hz ? sr / hz : P;
      if (m) {
        const half = Math.round(P / f);
        const norm = Math.min(2, T / half);
        for (let k = -half; k < half; k++) {
          const pos = m.at + k * f, i = Math.floor(pos), fr = pos - i;
          const s = inp[i & MASK] * (1 - fr) + inp[(i + 1) & MASK] * fr;
          const v = s * (0.5 + 0.5 * Math.cos(Math.PI * k / half)) * norm;
          const o = (at + maxP * 2 + k) & MASK;
          outL[o] += v * gl; outR[o] += v * gr;
        }
      }
      return Math.max(24, T);
    }

    function tuned(hz, grainSec) {
      const midi = 69 + 12 * Math.log2(hz / 440);
      let target = Math.round(midi), best = Infinity;
      for (let n = Math.floor(midi) - 3; n <= Math.ceil(midi) + 3; n++) {
        if (params.scale.indexOf(((n % 12) + 12) % 12) >= 0 && Math.abs(n - midi) < best) { best = Math.abs(n - midi); target = n; }
      }
      const k = params.retuneMs > 0 ? 1 - Math.exp(-grainSec * 1000 / params.retuneMs) : 1;
      tunedMidi = tunedMidi === null ? target : tunedMidi + (target - tunedMidi) * k;
      return 440 * Math.pow(2, (tunedMidi - 69) / 12);
    }

    function processBlock(input, left, right, len) {
      for (let s = 0; s < len; s++) {
        const x = input[s];
        inp[now & MASK] = Number.isFinite(x) ? x : 0;
        if (++hop >= 384) { hop = 0; detect(); }
        mark();
        const sung = sr / period;
        const list = params.voices;
        if (now >= next[0]) {
          const base = params.flatten ? params.flatHz : params.tune && voiced ? tuned(sung, period / sr) : sung;
          const hz = base * Math.pow(2, params.semis / 12);
          const g = list.length ? 0.7 : 0.9;
          next[0] = now + grain(now, hz, g, g);
        }
        for (let v = 0; v < MAX_VOICES; v++) {
          const note = list[v];
          if (!note) continue;
          if (now >= next[v + 1]) {
            const a = (Math.max(-1, Math.min(1, note.pan)) + 1) * Math.PI / 4;
            next[v + 1] = now + grain(now, note.hz, Math.cos(a) * 0.7, Math.sin(a) * 0.7);
          }
        }
        const r = now & MASK;
        left[s] = outL[r]; right[s] = outR[r];
        outL[r] = 0; outR[r] = 0;
        now++;
      }
    }

    return {
      setParams,
      processBlock,
      pitchHz: () => (voiced ? sr / period : 0),
      getConf: () => conf,
      isVoiced: () => voiced,
      getLatencyMode: () => latencyMode,
      get latency() { return LAT + maxP * 2; }
    };
  }

  const api = { createVoice, MAX_VOICES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.VoiceCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
