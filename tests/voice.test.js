'use strict';
const assert = require('assert');
const { createVoice } = require('../engine/voice-core.js');
const SR = 48000;
// pulse train through a resonance: a crude vowel at a known pitch
function vowel(hz, len) {
  const x = new Float32Array(len), r = 0.97, w = 2 * Math.PI * 800 / SR;
  let y1 = 0, y2 = 0, ph = 0;
  for (let i = 0; i < len; i++) {
    ph += hz / SR; let imp = 0; if (ph >= 1) { ph -= 1; imp = 1; }
    const y = imp + 2 * r * Math.cos(w) * y1 - r * r * y2; y2 = y1; y1 = y; x[i] = y * 0.15;
  }
  return x;
}
function run(params) {
  const v = createVoice(SR), x = vowel(150, SR), l = new Float32Array(SR), r = new Float32Array(SR);
  v.setParams(params);
  for (let i = 0; i + 128 <= SR; i += 128) v.processBlock(x.subarray(i, i + 128), l.subarray(i, i + 128), r.subarray(i, i + 128), 128);
  return { l: l.subarray(SR / 2, SR / 2 + 8192), r: r.subarray(SR / 2, SR / 2 + 8192) };
}
function f0(b) {
  let best = 0, at = 0; const c = [];
  for (let lag = 60; lag < 700; lag++) {
    let s = 0; for (let i = 0; i + lag < b.length; i++) s += b[i] * b[i + lag];
    c[lag] = s / (b.length - lag); if (c[lag] > best) { best = c[lag]; at = lag; }
  }
  for (let lag = 61; lag < at; lag++) if (c[lag] > best * 0.9 && c[lag] >= c[lag - 1] && c[lag] >= c[lag + 1]) return SR / lag;
  return SR / at;
}
const near = (got, want, name) => { console.log(`${name}: ${got.toFixed(1)} Hz (expected ${want})`); assert(Math.abs(got - want) / want < 0.03, name); };
near(f0(run({}).l), 150, 'unchanged');
near(f0(run({ semis: 7 }).l), 224.7, 'pitch +7');
near(f0(run({ semis: -5 }).l), 112.4, 'pitch -5');
near(f0(run({ formant: 1.4 }).l), 150, 'formant keeps pitch');
near(f0(run({ flatten: true, flatHz: 110 }).l), 110, 'flatten');
const h = run({ voices: [{ hz: 225, pan: 1 }] });
const e = (b) => b.reduce((s, v) => s + v * v, 0);
assert(e(h.r) > e(h.l) * 1.2, 'harmony voice panned right'); console.log('harmony voice pans right');
near(f0(run({ tune: true, retuneMs: 0, scale: [0, 2, 4, 5, 7, 9, 11] }).l), 146.83, 'hard tune snaps 150 Hz to D3');
console.log('VOICE TESTS PASSED');
