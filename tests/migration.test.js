'use strict';
/* SP-VOX v7.1 M0.3 / M0.4 — Central SAFE limits + locked v6 migration semantics test. */

const assert = require('assert');
const LIMITS = require('../engine/limits.js');

const { RANGES, SAFE_LIMITS, safeCap, voiceMacro } = LIMITS;

// (1) Every RANGES entry must have finite min < max
const rangeKeys = Object.keys(RANGES);
assert(rangeKeys.length > 0, 'RANGES must not be empty');
for (const k of rangeKeys) {
  const pair = RANGES[k];
  assert(Array.isArray(pair) && pair.length === 2, `RANGES.${k} must be [min, max]`);
  assert(Number.isFinite(pair[0]) && Number.isFinite(pair[1]), `RANGES.${k} bounds must be finite`);
  assert(pair[0] < pair[1], `RANGES.${k} must satisfy min < max (got ${pair[0]}, ${pair[1]})`);
}
console.log(`PASS: all ${rangeKeys.length} RANGES entries satisfy min < max`);

// (2) Every SAFE_LIMITS entry must be inside its corresponding RANGES interval
const safeKeys = Object.keys(SAFE_LIMITS);
assert(safeKeys.length > 0, 'SAFE_LIMITS must not be empty');
for (const k of safeKeys) {
  assert(RANGES[k], `SAFE_LIMITS.${k} is missing from RANGES`);
  const [lo, hi] = RANGES[k];
  const val = SAFE_LIMITS[k];
  assert(Number.isFinite(val), `SAFE_LIMITS.${k} must be finite`);
  assert(val >= lo && val <= hi, `SAFE_LIMITS.${k}=${val} outside RANGES.${k}=[${lo}, ${hi}]`);
}
console.log(`PASS: all ${safeKeys.length} SAFE_LIMITS entries lie within RANGES`);

// (3) safeCap respects safeOn flag
assert.strictEqual(safeCap('drive', 0.9, true), SAFE_LIMITS.drive);
assert.strictEqual(safeCap('drive', 0.9, false), 0.9);
assert.strictEqual(safeCap('drive', 0.3, true), 0.3);
console.log('PASS: safeCap clamps only when SAFE is enabled');

// (4) Locked v6 voice slider macro semantics (PLAN-v7.1 M0.4)
// voice=0 -> pure vocoder, voice=1 -> PSOLA voice ("MY VOICE")
const v0 = voiceMacro(0);
assert(Math.abs(v0.voiceLevel - 0) < 1e-6, `voice=0 voiceLevel expected 0, got ${v0.voiceLevel}`);
assert(Math.abs(v0.vocLevel - 1) < 1e-6, `voice=0 vocLevel expected 1, got ${v0.vocLevel}`);

const v07 = voiceMacro(0.7);
assert(Math.abs(v07.voiceLevel - 0.84) < 1e-3, `voice=0.7 voiceLevel expected 0.84, got ${v07.voiceLevel}`);
assert(
  Math.abs(v07.vocLevel - Math.cos(0.35 * Math.PI)) < 1e-3,
  `voice=0.7 vocLevel expected ${Math.cos(0.35 * Math.PI).toFixed(4)}, got ${v07.vocLevel.toFixed(4)}`
);
assert(Math.abs(v07.vocLevel - 0.4540) < 1e-3, `voice=0.7 vocLevel expected ~0.4540, got ${v07.vocLevel.toFixed(4)}`);

const v1 = voiceMacro(1);
assert(Math.abs(v1.voiceLevel - 1.2) < 1e-6, `voice=1 voiceLevel expected 1.2, got ${v1.voiceLevel}`);
assert(Math.abs(v1.vocLevel) < 1e-6, `voice=1 vocLevel expected 0, got ${v1.vocLevel}`);
console.log(`PASS: voice migration locked (v=0.7 -> voiceLevel=${v07.voiceLevel.toFixed(2)}, vocLevel=${v07.vocLevel.toFixed(4)})`);

console.log('MIGRATION TESTS PASSED');
