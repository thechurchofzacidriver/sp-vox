'use strict';
const assert = require('assert');
const VocoderCore = require('../engine/vocoder-core.js');

const SR = 48000;
const BLOCK = 128;

function testBandSelection(numBands) {
  const voc = VocoderCore.createVocoder(SR, { numBands });
  const mod = new Float32Array(BLOCK);
  const car = new Float32Array(BLOCK);
  const out = new Float32Array(BLOCK);

  let ph = 0;
  const inc = 1000 / SR;
  const blocks = Math.floor((SR * 0.3) / BLOCK);
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < BLOCK; i++) {
      mod[i] = Math.sin(2 * Math.PI * ph) * 0.7;
      ph += inc;
      if (ph >= 1) ph -= 1;
      car[i] = (Math.sin(i * 12.9898 + b) * 43758.5453) % 1;
    }
    voc.processBlock(mod, car, out, BLOCK);
  }

  let bestIdx = 0;
  let bestEnv = -1;
  let closestIdx = 0;
  let minDiff = Infinity;
  for (let i = 0; i < voc.numBands; i++) {
    if (voc.env[i] > bestEnv) { bestEnv = voc.env[i]; bestIdx = i; }
    const d = Math.abs(voc.centers[i] - 1000);
    if (d < minDiff) { minDiff = d; closestIdx = i; }
  }

  assert.strictEqual(bestIdx, closestIdx, `(${numBands}b) Expected band ${closestIdx}, got ${bestIdx}`);
  assert(bestEnv > 0.15, `(${numBands}b) Expected strong envelope peak, got ${bestEnv}`);
  console.log(`PASS [${numBands}b]: 1 kHz opened band ${bestIdx} (${voc.centers[bestIdx].toFixed(1)} Hz), env=${bestEnv.toFixed(3)}`);
}

function testSilentModulator() {
  const voc = VocoderCore.createVocoder(SR, { numBands: 16 });
  const mod = new Float32Array(BLOCK);
  const car = new Float32Array(BLOCK);
  const out = new Float32Array(BLOCK);

  const blocks = Math.floor((SR * 0.2) / BLOCK);
  let maxAbs = 0;
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < BLOCK; i++) {
      car[i] = Math.sin(2 * Math.PI * (220 / SR) * (b * BLOCK + i)) * 0.8;
    }
    voc.processBlock(mod, car, out, BLOCK);
    for (let i = 0; i < BLOCK; i++) maxAbs = Math.max(maxAbs, Math.abs(out[i]));
  }
  assert(maxAbs < 1e-6, `Expected silent output, got maxAbs=${maxAbs}`);
  console.log(`PASS: silent modulator produced silent output (maxAbs=${maxAbs})`);
}

function testFreezeHoldsEnvelope() {
  const voc = VocoderCore.createVocoder(SR, { numBands: 24 });
  const mod = new Float32Array(BLOCK);
  const car = new Float32Array(BLOCK);
  const out = new Float32Array(BLOCK);
  let ph = 0;
  for (let b = 0; b < 60; b++) {
    for (let i = 0; i < BLOCK; i++) {
      mod[i] = Math.sin(2 * Math.PI * ph) * 0.7;
      ph += 1000 / SR; if (ph >= 1) ph -= 1;
      car[i] = Math.sin(2 * Math.PI * (220 / SR) * (b * BLOCK + i)) * 0.6;
    }
    voc.processBlock(mod, car, out, BLOCK);
  }
  const snap = Float32Array.from(voc.env);
  voc.setParams({ freeze: true });
  mod.fill(0); // Silence modulator completely
  for (let b = 0; b < 100; b++) {
    for (let i = 0; i < BLOCK; i++) car[i] = Math.sin(2 * Math.PI * (220 / SR) * (b * BLOCK + i)) * 0.6;
    voc.processBlock(mod, car, out, BLOCK);
  }
  let maxDiff = 0;
  for (let i = 0; i < voc.numBands; i++) maxDiff = Math.max(maxDiff, Math.abs(voc.env[i] - snap[i]));
  assert(maxDiff < 1e-7, `Freeze failed to hold envelope, maxDiff=${maxDiff}`);
  console.log(`PASS: Freeze held all 24 band envelopes steady during silence (maxDiff=${maxDiff})`);
}

function testNoNaNAfter10sNoise() {
  const voc = VocoderCore.createVocoder(SR, { numBands: 32 });
  const mod = new Float32Array(BLOCK);
  const car = new Float32Array(BLOCK);
  const out = new Float32Array(BLOCK);
  let seed = 0x12345678;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  const totalBlocks = Math.ceil((SR * 10) / BLOCK);
  for (let b = 0; b < totalBlocks; b++) {
    if (b % 50 === 0) {
      voc.setParams({
        formantShift: 0.5 + (b / totalBlocks) * 1.5,
        unvoicedFreq: 3500 + (b % 3) * 1500
      });
    }
    for (let i = 0; i < BLOCK; i++) { mod[i] = rnd(); car[i] = rnd(); }
    voc.processBlock(mod, car, out, BLOCK);
    for (let i = 0; i < BLOCK; i++) {
      assert(Number.isFinite(out[i]), `Non-finite output at block ${b}, sample ${i}`);
    }
  }
  console.log(`PASS: 32-band 10s noise stress test (${totalBlocks} blocks) produced zero NaN/Infinity`);
}

for (const n of [16, 24, 32]) testBandSelection(n);
testSilentModulator();
testFreezeHoldsEnvelope();
testNoNaNAfter10sNoise();
console.log('ALL CORE TESTS PASSED');

/* Modulator gate + compressor, and stereo carrier */
function run(voc, level, carL, carR) {
  const mod = new Float32Array(BLOCK), a = new Float32Array(BLOCK), b = new Float32Array(BLOCK), o = new Float32Array(BLOCK), r = new Float32Array(BLOCK);
  let peakL = 0, peakR = 0;
  for (let k = 0; k < 200; k++) {
    for (let i = 0; i < BLOCK; i++) {
      const t = (k * BLOCK + i) / SR;
      mod[i] = Math.sin(2 * Math.PI * 1000 * t) * level;
      a[i] = ((t * 220) % 1) * 2 * carL - carL;
      b[i] = ((t * 220) % 1) * 2 * carR - carR;
    }
    voc.processBlock(mod, a, o, BLOCK, b, r);
    if (k > 150) for (let i = 0; i < BLOCK; i++) { peakL = Math.max(peakL, Math.abs(o[i])); peakR = Math.max(peakR, Math.abs(r[i])); }
  }
  return { peakL, peakR };
}
{
  const v = VocoderCore.createVocoder(SR, { numBands: 16, unvoicedLevel: 0 });
  v.setParams({ gateDb: -30 });
  assert(run(v, 0.005, 0.8, 0.8).peakL < 1e-4, 'gate must close on quiet input');
  v.reset();
  assert(run(v, 0.5, 0.8, 0.8).peakL > 0.02, 'gate must open on speech level');
  console.log('PASS: gate closes on quiet input and opens on loud input');
  v.reset(); v.setParams({ gateDb: -90, compDb: -24 });
  run(v, 0.7, 0.8, 0.8);
  assert(v.reductionDb() < -10, 'compressor should reduce a loud signal');
  console.log(`PASS: compressor reduction ${v.reductionDb().toFixed(1)} dB`);
  v.reset(); v.setParams({ compDb: 0 });
  const s = run(v, 0.5, 0.8, 0);
  assert(s.peakL > 0.02 && s.peakR < 1e-6, 'left-only carrier must stay left');
  console.log('PASS: stereo carrier keeps its image');
  const w = VocoderCore.createVocoder(SR, { numBands: 32 });
  w.adoptFrom(v);
  assert(Math.max(...w.env) > 0.05, 'band switch should keep the spectrum');
  console.log('PASS: band switch carries the envelope over');
}
console.log('ALL v4 CHECKS PASSED');
