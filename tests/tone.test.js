'use strict';
/* SP-VOX v7.1 M2 — Single-pivot Tone & extDriveCurve test. */

const assert = require('assert');
const COLOR = require('../engine/color-chain.js');

const { calcToneDb, extDriveCurve } = COLOR;
const SR = 48000;
const freqs = [100, 300, 1000, 3000, 10000];

// (1) Unity at 1 kHz pivot (|gain(1kHz)| < 0.5 dB) for all tone settings
for (const tone of [-1, -0.5, 0, 0.5, 1]) {
  const pivotDb = calcToneDb(1000, tone, SR);
  assert(Math.abs(pivotDb) < 0.5, `tone=${tone}: pivot gain at 1 kHz = ${pivotDb.toFixed(4)} dB (>= 0.5 dB)`);
}
console.log('PASS: single-pivot Tone stays within ±0.5 dB at 1 kHz for all tone values');

// (2) tone = 0 is flat across spectrum
for (const f of freqs) {
  const g = calcToneDb(f, 0, SR);
  assert(Math.abs(g) < 1e-4, `tone=0 at ${f} Hz expected 0 dB, got ${g.toFixed(5)} dB`);
}
console.log('PASS: tone=0 is flat (0 dB) across 100 Hz – 10 kHz');

// (3) tone = +1 monotonically increases with frequency
const pos = freqs.map((f) => calcToneDb(f, 1, SR));
for (let i = 1; i < pos.length; i++) {
  assert(pos[i] > pos[i - 1], `tone=+1 not monotonic at ${freqs[i]} Hz: ${pos.map((v) => v.toFixed(2)).join(', ')}`);
}
console.log(`PASS: tone=+1 monotonic tilt [${pos.map((v) => v.toFixed(2) + 'dB').join(', ')}]`);

// (4) tone = -1 monotonically decreases with frequency
const neg = freqs.map((f) => calcToneDb(f, -1, SR));
for (let i = 1; i < neg.length; i++) {
  assert(neg[i] < neg[i - 1], `tone=-1 not monotonic at ${freqs[i]} Hz: ${neg.map((v) => v.toFixed(2)).join(', ')}`);
}
console.log(`PASS: tone=-1 monotonic tilt [${neg.map((v) => v.toFixed(2) + 'dB').join(', ')}]`);

// (5) extDriveCurve is finite, odd-symmetric, and bounded to [-1, 1]
for (const d of [0, 0.3, 0.7, 1.0]) {
  const c = extDriveCurve(d);
  assert.strictEqual(c.length, 2048, 'extDriveCurve length must be 2048');
  for (let i = 0; i < c.length; i++) {
    assert(Number.isFinite(c[i]) && Math.abs(c[i]) <= 1.0001, `extDriveCurve(${d}) out of bounds at ${i}: ${c[i]}`);
  }
  assert(Math.abs(c[0] + c[c.length - 1]) < 1e-4, `extDriveCurve(${d}) must be odd-symmetric`);
}
console.log('PASS: extDriveCurve is finite, odd-symmetric, and bounded [-1, 1]');

console.log('TONE TESTS PASSED');
