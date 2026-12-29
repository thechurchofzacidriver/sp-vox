'use strict';
/* SP-VOX — Central SAFE limits and sanitize parameter ranges (v7.1 M0.3 + M1 + M2).
   Pure JS: zero Web Audio / DOM dependencies.
   Attaches to globalThis.SP_VOX_LIMITS and exports via module.exports in Node. */

(function (root) {
  const RANGES = {
    pitch: [-12, 12],
    formantSemis: [-12, 12],
    gateDb: [-72, -6],
    compThresh: [-36, 0],
    vol: [0, 1],
    unvoiced: [0, 1],
    unvoicedFreq: [2500, 7500],
    attackMs: [1, 60],
    releaseMs: [10, 300],
    detune: [0, 50],
    noise: [0, 1],
    release: [0.03, 2],
    width: [0, 1],
    body: [0, 1],
    high: [0, 1],
    magic: [0, 1],
    push: [0, 1],
    drive: [0, 1],
    space: [0, 1],
    retuneMs: [0, 200],
    voice: [0, 1],
    wow: [0, 1],
    flutter: [0, 1],
    tapeSat: [0, 1],
    delayMix: [0, 0.8],
    bpm: [60, 160],
    root: [0, 11],
    seqSmoothMs: [4, 180],
    // M1 — Vocoder core depth
    minFreq: [40, 500],
    maxFreq: [2000, 16000],
    qScale: [0.5, 2.5],
    dynDepth: [0, 2],
    envTilt: [-1, 1],
    sibExc: [0, 1],
    hfMode: [0, 2],
    bandOffset: [-8, 8],
    uvZcrTh: [0.1, 0.6],
    uvHfTh: [0.1, 0.8],
    uvFluxTh: [0.5, 4],
    bandLevel: [0, 2],
    // M2 — External carrier + 3-part mixer + single-pivot tone
    extDrive: [0, 1],
    extGain: [0, 2],
    carrierLevel: [0, 1],
    vocLevel: [0, 1.5],
    voiceLevel: [0, 1.2],
    tone: [-1, 1],
    // Forward-reserved for M5–M7
    bendRange: [0, 24],
    cutoff: [80, 18000],
    res: [0, 0.9],
    filtEnv: [-1, 1],
    aMs: [1, 2000],
    dMs: [5, 3000],
    sus: [0, 1],
    unison: [1, 5],
    uniSpread: [0, 1],
    glideMs: [0, 500],
    lfo1Rate: [0.05, 10],
    lfo2Rate: [0.05, 10],
    arpOct: [1, 4],
    arpGate: [0.1, 1],
    hq: [1, 4]
  };

  const SAFE_LIMITS = {
    drive: 0.6,
    extDrive: 0.7,
    magic: 0.7,
    high: 0.8,
    delayMix: 0.45,
    tapeSat: 0.7,
    unvoiced: 0.6,
    formantSemis: 5,
    bendRange: 12,
    hq: 2,
    dynDepth: 2
  };

  function clamp(v, lo, hi) {
    if (!Number.isFinite(v)) return lo;
    return v < lo ? lo : v > hi ? hi : v;
  }

  function safeCap(key, value, safeOn) {
    const lim = SAFE_LIMITS[key];
    if (!safeOn || lim === undefined) return value;
    return Math.min(value, lim);
  }

  /* Locked v6 voice slider macro semantics (PLAN-v7.1 M0.4):
     voice = 0 -> pure vocoder, voice = 1 -> PSOLA voice ("MY VOICE") */
  function voiceMacro(voice) {
    const v = clamp(voice, 0, 1);
    return {
      voiceLevel: v * 1.2,
      vocLevel: Math.cos(v * Math.PI / 2)
    };
  }

  const LIMITS = { RANGES, SAFE_LIMITS, clamp, safeCap, voiceMacro };
  root.SP_VOX_LIMITS = LIMITS;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = LIMITS;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
