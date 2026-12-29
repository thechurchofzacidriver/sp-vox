'use strict';
/* SP-VOX — Pure DSP Modulation Matrix Core (v7.1 M5).
   8-channel output: [0:lfo1, 1:lfo2, 2:adsr1, 3:am, 4:pt, 5:fr, 6:cc1, 7:cc2].
   Deterministic S&H / random-smooth seeded from p.seed.
   Zero Web Audio / DOM dependencies. */

(function (root) {
  const CHANNELS = ['lfo1', 'lfo2', 'adsr1', 'am', 'pt', 'fr', 'cc1', 'cc2'];
  const LFO_SHAPES = ['sine', 'tri', 'saw', 'square', 'sh', 'randSmooth'];

  /* Destination registry matching PLAN-v7.1 M5 contract table.
     rate: 'a' (a-rate AudioParam), 'k' (k-rate quantum-sampled), 'none' (port/state, non-modulatable). */
  const DESTINATIONS = {
    // vocoder a-rate
    dynDepth:      { rate: 'a', target: 'voc', scale: 1.0 },
    unvoicedLevel: { rate: 'a', target: 'voc', scale: 1.0 },
    sibExc:        { rate: 'a', target: 'voc', scale: 1.0 },
    makeupGain:    { rate: 'a', target: 'voc', scale: 4.0 },
    // carrier a-rate
    cutoff:        { rate: 'a', target: 'car', scale: 8000 },
    res:           { rate: 'a', target: 'car', scale: 0.95 },
    fmAmt:         { rate: 'a', target: 'car', scale: 1.0 },
    pw:            { rate: 'a', target: 'car', scale: 0.45 },
    noise:         { rate: 'a', target: 'car', scale: 1.0 },
    pitchBend:     { rate: 'a', target: 'car', scale: 12.0 },
    detune:        { rate: 'a', target: 'car', scale: 50.0 },
    // color / mix linear a-rate
    extDrive:      { rate: 'a', target: 'mix', scale: 1.0 },
    carrierLevel:  { rate: 'a', target: 'mix', scale: 1.0 },
    vocLevel:      { rate: 'a', target: 'mix', scale: 1.5 },
    voiceLevel:    { rate: 'a', target: 'mix', scale: 1.2 },
    tone:          { rate: 'a', target: 'color', scale: 4.5 },
    pan:           { rate: 'a', target: 'color', scale: 1.0 },
    delayMix:      { rate: 'a', target: 'color', scale: 0.8 },
    body:          { rate: 'a', target: 'color', scale: 7.0 },
    high:          { rate: 'a', target: 'color', scale: 8.0 },
    // fan-out macro
    magic:         { rate: 'a', target: 'fanout', scale: 1.0 },
    // vocoder k-rate (quantum-sampled, internal smoothing)
    formantShift:  { rate: 'k', target: 'voc', scale: 1.0 },
    qScale:        { rate: 'k', target: 'voc', scale: 1.0 },
    minFreq:       { rate: 'k', target: 'voc', scale: 200 },
    maxFreq:       { rate: 'k', target: 'voc', scale: 4000 },
    attackMs:      { rate: 'k', target: 'voc', scale: 30 },
    releaseMs:     { rate: 'k', target: 'voc', scale: 150 },
    // non-modulatable (port / state)
    tapeSat:       { rate: 'none', target: 'state', scale: 0 },
    ips:           { rate: 'none', target: 'state', scale: 0 },
    delayMode:     { rate: 'none', target: 'state', scale: 0 },
    wave:          { rate: 'none', target: 'state', scale: 0 },
    osc2Mode:      { rate: 'none', target: 'state', scale: 0 },
    carrierSource: { rate: 'none', target: 'state', scale: 0 },
    hfMode:        { rate: 'none', target: 'state', scale: 0 },
    bandOffset:    { rate: 'none', target: 'state', scale: 0 },
    bands:         { rate: 'none', target: 'state', scale: 0 },
    arp:           { rate: 'none', target: 'state', scale: 0 }
  };

  function clamp(v, lo, hi) {
    if (!Number.isFinite(v)) return lo;
    return v < lo ? lo : v > hi ? hi : v;
  }

  /* Clamp modulation depth so base ± depth stays inside RANGES (and SAFE_LIMITS when safeOn). */
  function clampModDepth(dst, base, depth, safeOn, limits) {
    const info = DESTINATIONS[dst];
    if (!info || info.rate === 'none') return 0;
    const lims = limits || (root.SP_VOX_LIMITS || null);
    const rangeKey = dst === 'unvoicedLevel' ? 'unvoiced' : (dst === 'formantShift' ? 'formantSemis' : dst);
    const r = lims && lims.RANGES && lims.RANGES[rangeKey];
    let d = clamp(depth, -1, 1);
    if (!r) return d;
    const lo = r[0];
    let hi = r[1];
    if (safeOn && lims && lims.SAFE_LIMITS && lims.SAFE_LIMITS[rangeKey] !== undefined) {
      hi = Math.min(hi, lims.SAFE_LIMITS[rangeKey]);
    }
    const b = clamp(base, lo, hi);
    const roomPos = Math.max(0, hi - b);
    const roomNeg = Math.max(0, b - lo);
    const cap = Math.min(roomPos, roomNeg);
    return clamp(d, -cap, cap);
  }

  function createModMatrix(sampleRate, options) {
    const sr = Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 48000;
    const opts = options || {};

    let seed = (opts.seed !== undefined ? opts.seed : 12345) >>> 0;
    let rngState = seed || 1;
    function rand() {
      rngState = (Math.imul(1664525, rngState) + 1013904223) >>> 0;
      return (rngState / 4294967296) * 2 - 1;
    }

    const lfos = [
      { shape: 'sine', rateHz: 1.5, phase: 0, retrigger: false, cur: 0, next: rand() },
      { shape: 'tri', rateHz: 0.5, phase: 0, retrigger: false, cur: 0, next: rand() }
    ];

    // ADSR1 (triggered by carrier noteOn/noteOff)
    let aMs = 15, dMs = 180, sus = 0.6, rMs = 220;
    let envStage = 0; // 0=off,1=atk,2=dec,3=sus,4=rel
    let envVal = 0;

    // AM envelope follower
    let amAtkMs = 10, amRelMs = 120, amVal = 0;

    // Port-smoothed external control sources (pt, fr, cc1, cc2)
    const extTarget = new Float32Array(4); // [pt, fr, cc1, cc2]
    const extVal = new Float32Array(4);
    const extAlpha = 1 - Math.exp(-1 / (sr * 0.02));

    function setParams(p) {
      if (!p) return;
      if (p.seed !== undefined && (p.seed >>> 0) !== seed) {
        seed = (p.seed >>> 0) || 1;
        rngState = seed;
        lfos[0].cur = 0; lfos[0].next = rand();
        lfos[1].cur = 0; lfos[1].next = rand();
      }
      for (let i = 0; i < 2; i++) {
        const cfg = p['lfo' + (i + 1)];
        if (!cfg) continue;
        if (LFO_SHAPES.includes(cfg.shape)) lfos[i].shape = cfg.shape;
        if (cfg.rateHz !== undefined) lfos[i].rateHz = clamp(cfg.rateHz, 0.05, 10);
        if (cfg.retrigger !== undefined) lfos[i].retrigger = !!cfg.retrigger;
        if (cfg.phase !== undefined) lfos[i].phase = ((cfg.phase % 1) + 1) % 1;
      }
      if (p.aMs !== undefined) aMs = clamp(p.aMs, 0.5, 2000);
      if (p.dMs !== undefined) dMs = clamp(p.dMs, 5, 3000);
      if (p.sus !== undefined) sus = clamp(p.sus, 0, 1);
      if (p.rMs !== undefined) rMs = clamp(p.rMs, 5, 4000);
      if (p.amAtkMs !== undefined) amAtkMs = clamp(p.amAtkMs, 1, 1000);
      if (p.amRelMs !== undefined) amRelMs = clamp(p.amRelMs, 1, 1000);
      if (p.pt !== undefined) extTarget[0] = clamp(p.pt, -1, 1);
      if (p.fr !== undefined) extTarget[1] = clamp(p.fr, 0, 1);
      if (p.cc1 !== undefined) extTarget[2] = clamp(p.cc1, 0, 1);
      if (p.cc2 !== undefined) extTarget[3] = clamp(p.cc2, 0, 1);
    }

    function noteOn() {
      envStage = 1;
      if (lfos[0].retrigger) lfos[0].phase = 0;
      if (lfos[1].retrigger) lfos[1].phase = 0;
    }

    function noteOff() {
      if (envStage !== 0) envStage = 4;
    }

    function reset() {
      envStage = 0; envVal = 0; amVal = 0;
      extVal.fill(0); extTarget.fill(0);
      rngState = seed || 1;
      lfos[0].phase = 0; lfos[0].cur = 0; lfos[0].next = rand();
      lfos[1].phase = 0; lfos[1].cur = 0; lfos[1].next = rand();
    }

    function stepLfo(lfo) {
      const ph = lfo.phase;
      let val = 0;
      switch (lfo.shape) {
        case 'sine': val = Math.sin(ph * 2 * Math.PI); break;
        case 'tri': val = ph < 0.5 ? ph * 4 - 1 : 3 - ph * 4; break;
        case 'saw': val = ph * 2 - 1; break;
        case 'square': val = ph < 0.5 ? 1 : -1; break;
        case 'sh': val = lfo.cur; break;
        case 'randSmooth': val = lfo.cur + (lfo.next - lfo.cur) * ph; break;
      }
      lfo.phase += lfo.rateHz / sr;
      if (lfo.phase >= 1) {
        lfo.phase -= 1;
        lfo.cur = lfo.next;
        lfo.next = rand();
      }
      return val;
    }

    /* outputs8: array of 8 Float32Array buffers (length >= len). Zero allocation. */
    function processBlock(modIn, outputs8, len) {
      const n = len !== undefined ? len : (outputs8[0] ? outputs8[0].length : 128);
      const atkRate = 1 / Math.max(1, sr * (aMs * 0.001));
      const decC = Math.exp(-1 / Math.max(1, sr * (dMs * 0.001) * 0.25));
      const relC = Math.exp(-1 / Math.max(1, sr * (rMs * 0.001) * 0.2));
      const amA = 1 - Math.exp(-1 / Math.max(1, sr * (amAtkMs * 0.001)));
      const amR = 1 - Math.exp(-1 / Math.max(1, sr * (amRelMs * 0.001)));

      const o0 = outputs8[0], o1 = outputs8[1], o2 = outputs8[2], o3 = outputs8[3];
      const o4 = outputs8[4], o5 = outputs8[5], o6 = outputs8[6], o7 = outputs8[7];

      for (let s = 0; s < n; s++) {
        // LFO 1 & 2
        if (o0) o0[s] = stepLfo(lfos[0]);
        if (o1) o1[s] = stepLfo(lfos[1]);

        // ADSR1
        if (envStage === 1) {
          envVal += atkRate;
          if (envVal >= 1) { envVal = 1; envStage = 2; }
        } else if (envStage === 2) {
          envVal = sus + (envVal - sus) * decC;
          if (Math.abs(envVal - sus) < 1e-4) { envVal = sus; envStage = 3; }
        } else if (envStage === 4) {
          envVal *= relC;
          if (envVal < 1e-4) { envVal = 0; envStage = 0; }
        }
        if (o2) o2[s] = envVal;

        // AM envelope follower
        const x = modIn ? Math.abs(modIn[s] || 0) : 0;
        const aC = x > amVal ? amA : amR;
        amVal += (x - amVal) * aC;
        if (o3) o3[s] = clamp(amVal, 0, 1);

        // Smoothed port sources: pt, fr, cc1, cc2
        for (let k = 0; k < 4; k++) extVal[k] += (extTarget[k] - extVal[k]) * extAlpha;
        if (o4) o4[s] = extVal[0];
        if (o5) o5[s] = extVal[1];
        if (o6) o6[s] = extVal[2];
        if (o7) o7[s] = extVal[3];
      }
    }

    return {
      setParams,
      noteOn,
      noteOff,
      reset,
      processBlock,
      getAdsr: () => envVal,
      getAm: () => amVal
    };
  }

  const ModCore = { CHANNELS, LFO_SHAPES, DESTINATIONS, clampModDepth, createModMatrix };
  root.ModCore = ModCore;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ModCore;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
