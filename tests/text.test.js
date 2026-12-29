'use strict';
const assert = require('assert');
const T = require('../engine/text-voice.js');
const s = (t) => T.phonemes(t).map((w) => w.join('')).join(' ');
assert.strictEqual(s('salAm donyA'), 'salAm donyA');
assert.strictEqual(s('سلام دنیا'), 'salAm danyA');
assert.strictEqual(s('شب'), 'Sab');
assert.strictEqual(s('سَلام'), 'salAm');
for (const text of ['سلام دنیا', 'man to ro dust dAram', 'x'.repeat(500), '!!!']) {
  const d = T.render(text, 48000);
  assert(d.length <= 480000 && d.every(Number.isFinite));
}
assert(Math.max(...T.render('salAm', 48000).map(Math.abs)) > 0.05);
console.log('TEXT VOICE TESTS PASSED');
