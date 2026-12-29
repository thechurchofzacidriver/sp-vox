'use strict';
// The app sends pans keyed by MIDI note; the carrier core has to honour them.
const assert = require('assert');
const { createCarrier } = require('../engine/carrier-core.js');
const energy = (pan) => {
  const c = createCarrier(48000, { noise: 0 });
  c.noteOn(60, 1); c.setPans({ 60: pan });
  const l = new Float32Array(4800), r = new Float32Array(4800);
  c.processBlock(l, r, 4800);
  return [l, r].map((b) => b.reduce((s, v) => s + v * v, 0));
};
const [ll, lr] = energy(-1), [rl, rr] = energy(1);
assert(ll > lr * 100 && rr > rl * 100, 'note pans ignored');
console.log('pans ok');
