'use strict';
/* SP-VOX v7.1 M8 — Pure DSP core audit & generated C ABI header consistency test. */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const LIMITS = require('../engine/limits.js');
const { renderHeader, toEnumName } = require('../tools/gen-header.js');

const ROOT = path.resolve(__dirname, '..');

// 1) Pure DSP cores must load cleanly in Node with zero DOM/WebAudio globals
const PURE_CORES = [
  'limits.js',
  'vocoder-core.js',
  'carrier-core.js',
  'sampler-core.js',
  'voice-core.js',
  'mod-core.js',
  'hq-core.js',
  'note-owner.js',
  'note-map.js',
  'arp.js',
  'schedule.js',
  'wav-codec.js'
];
for (const file of PURE_CORES) {
  const full = path.join(ROOT, 'engine', file);
  const src = fs.readFileSync(full, 'utf8');
  assert(!/\bdocument\./.test(src), `${file} references DOM document.*`);
  assert(!/\bAudioContext\b/.test(src), `${file} references WebAudio AudioContext`);
  assert(!/\bregisterProcessor\b/.test(src), `${file} calls registerProcessor`);
  const mod = require(full);
  assert(mod && typeof mod === 'object', `${file} must export an object`);
}
console.log(`PASS [M8.1]: all ${PURE_CORES.length} pure DSP/logic modules audited (zero DOM/WebAudio)`);

// 2) include/sp_vox.h freshness & ABI symbols
const headerPath = path.join(ROOT, 'include', 'sp_vox.h');
assert(fs.existsSync(headerPath), 'include/sp_vox.h is missing — run: node tools/gen-header.js');
const actual = fs.readFileSync(headerPath, 'utf8');
const expected = renderHeader();
assert.strictEqual(actual, expected, 'include/sp_vox.h is stale — run: node tools/gen-header.js');

for (const sym of ['sp_vox_create', 'sp_vox_process', 'sp_vox_set_param', 'sp_vox_destroy', 'SP_VOX_PARAM_COUNT']) {
  assert(actual.includes(sym), `include/sp_vox.h missing symbol ${sym}`);
}
for (const k of Object.keys(LIMITS.RANGES)) {
  assert(actual.includes(toEnumName(k)), `include/sp_vox.h missing enum for ${k}`);
}
console.log(`PASS [M8.2]: include/sp_vox.h fresh and covers all ${Object.keys(LIMITS.RANGES).length} RANGES enums`);

console.log('CORE ABI TESTS PASSED');
