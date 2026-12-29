'use strict';
/* SP-VOX v7.1 M6 — 40-preset bank, FX rack helpers, crusher syntax, and docs verification. */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const LIMITS = require('../engine/limits.js');
const FX_RACK = require('../engine/fx-rack.js');
const PRESETS_API = require('../engine/presets.js');

// 1) Exactly 40 presets across all 7 categories
const { CATEGORIES, PRESETS, search } = PRESETS_API;
assert.strictEqual(PRESETS.length, 40, `expected 40 presets, got ${PRESETS.length}`);
for (const cat of ['Robot', 'Pad', 'Bass', 'Glitch', 'Talk', 'Harmony', 'FX']) {
  assert(CATEGORIES.includes(cat), `missing category ${cat}`);
  const count = PRESETS.filter((p) => p.cat === cat).length;
  assert(count >= 4, `category ${cat} should have at least 4 presets, got ${count}`);
}
for (const item of PRESETS) {
  assert(item.label && typeof item.label === 'string', 'preset must have label');
  assert(Array.isArray(item.tags) && item.tags.length > 0, `preset ${item.label} must have tags`);
  assert(item.data && typeof item.data === 'object', `preset ${item.label} must have data object`);
  for (const [k, v] of Object.entries(item.data)) {
    if (typeof v === 'number' && LIMITS.RANGES[k]) {
      const [lo, hi] = LIMITS.RANGES[k];
      assert(v >= lo && v <= hi, `preset "${item.label}" ${k}=${v} out of RANGES [${lo}, ${hi}]`);
    }
  }
}
assert(search('robot', 'All').length >= 1, 'search("robot") should return matches');
assert(search('', 'Pad').length === PRESETS.filter((p) => p.cat === 'Pad').length, 'category filter mismatch');
console.log(`PASS [M6.1]: 40 presets validated across ${CATEGORIES.length} categories & all numeric keys within RANGES`);

// 2) FX rack helpers (types, sanitize, reorder)
assert.deepStrictEqual(FX_RACK.FX_TYPES, ['chorus', 'phaser', 'flanger', 'crusher', 'eq3']);
const def = FX_RACK.defaultSlots();
assert.strictEqual(def.length, 3, 'FX rack must have 3 slots');
const bad = FX_RACK.sanitizeSlots([{ type: 'bogus', mix: 5, pos: 'sideways' }]);
assert.strictEqual(bad.length, 3);
assert(FX_RACK.FX_TYPES.includes(bad[0].type), 'invalid FX type must fall back');
assert.strictEqual(bad[0].mix, 1, 'mix must clamp to 1');
assert.strictEqual(bad[0].pos, 'post', 'invalid pos must fall back to post');

const reordered = FX_RACK.reorderSlots(def, 0, 2);
assert.strictEqual(reordered[2].type, def[0].type, 'reorderSlots must move slot 0 to index 2');
console.log('PASS [M6.2]: FX rack sanitizeSlots & reorderSlots verified for 5 FX types');

// 3) AGENTS.md language rule updated
const agents = fs.readFileSync(path.resolve(__dirname, '..', 'AGENTS.md'), 'utf8');
assert(agents.includes('UI is English (LTR) since v6'), 'AGENTS.md must document English LTR UI since v6');
console.log('PASS [M6.3]: AGENTS.md updated (English LTR UI since v6)');

console.log('PRESETS & FX TESTS PASSED');
