'use strict';
const assert = require('assert');
const { makeGuard, CEIL } = require('../engine/guard-worklet.js');
const SR = 48000;
function run(g, amp, secs, inject) {
  const n = SR * secs, x = new Float32Array(n), l = new Float32Array(n), r = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.sin(2 * Math.PI * 440 * i / SR) * amp;
  if (inject !== undefined) x[100] = inject;
  g.process(x, x, l, r, n);
  const tail = l.subarray(n - SR / 2);
  return { rms: Math.sqrt(tail.reduce((s, v) => s + v * v, 0) / tail.length), peak: l.reduce((m, v) => Math.max(m, Math.abs(v)), 0), ok: l.every(Number.isFinite) };
}
const quiet = run(makeGuard(SR), 0.1, 8), loud = run(makeGuard(SR), 0.8, 8);
const gap = 20 * Math.log10(loud.rms / quiet.rms);
console.log(`18 dB input gap becomes ${gap.toFixed(1)} dB`); assert(Math.abs(gap) < 4);
assert(run(makeGuard(SR), 6, 1).peak <= CEIL + 1e-6, 'ceiling');
assert(run(makeGuard(SR), 0.3, 1, NaN).ok, 'NaN guard');
const g = makeGuard(SR); g.setKill(true); assert(run(g, 0.8, 1).rms < 1e-6, 'kill');
console.log('GUARD TESTS PASSED');
