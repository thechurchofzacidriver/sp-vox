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

/* ===== v7.1 M1 Acceptance Tests ===== */
(function testM1() {
  const SR = 48000;
  const BLK = 128;

  function goertzelMag(buf, freqHz, sr) {
    const k = Math.round((buf.length * freqHz) / sr);
    const w = (2 * Math.PI * k) / buf.length;
    const coeff = 2 * Math.cos(w);
    let q0 = 0, q1 = 0, q2 = 0;
    for (let i = 0; i < buf.length; i++) {
      q0 = coeff * q1 - q2 + buf[i];
      q2 = q1;
      q1 = q0;
    }
    return Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff)) / buf.length;
  }

  function lcg(seed) {
    let s = seed >>> 0;
    return () => { s = (1664525 * s + 1013904223) >>> 0; return (s / 4294967296) * 2 - 1; };
  }

  // 1) Stability at extreme range/Q
  {
    const v = VocoderCore.createVocoder(SR, { numBands: 32, minFreq: 40, maxFreq: 16000, qScale: 2.5 });
    const mod = new Float32Array(BLK), car = new Float32Array(BLK), out = new Float32Array(BLK);
    const rnd = lcg(42);
    for (let b = 0; b < 400; b++) {
      for (let i = 0; i < BLK; i++) { mod[i] = rnd(); car[i] = rnd(); }
      v.processBlock(mod, car, out, BLK);
      for (let i = 0; i < BLK; i++) assert(Number.isFinite(out[i]), 'NaN/Inf at extreme range/Q');
    }
    console.log('PASS [M1.1]: extreme range/Q (40–16kHz, qScale=2.5) stable');
  }

  // 2) dynDepth exact curve & continuity
  {
    for (const e of [0, 0.1, 0.4, 0.75, 1.0]) {
      const g2 = VocoderCore.calcDynGain(e, 2);
      assert(Math.abs(g2 - e * e) < 1e-6, `dynDepth d=2 expected ${e * e}, got ${g2}`);
      const g1Minus = VocoderCore.calcDynGain(e, 1 - 1e-7);
      const g1Plus = VocoderCore.calcDynGain(e, 1 + 1e-7);
      assert(Math.abs(g1Minus - g1Plus) < 1e-5, 'dynDepth not continuous at d=1');
      assert(Math.abs(VocoderCore.calcDynGain(e, 0) - 1) < 1e-6, 'dynDepth d=0 must be 1');
    }
    for (const d of [0, 0.5, 1, 1.5, 2]) {
      const gOver = VocoderCore.calcDynGain(1.2, d);
      assert(Math.abs(gOver - 1.2) < 1e-6, `dynDepth env=1.2, d=${d} expected 1.2, got ${gOver}`);
    }
    console.log('PASS [M1.2]: dynDepth curve exact (d=0, d=1 continuity, d=2=e^2, env>1 linear)');
  }

  // 3) envTilt direction, clamp, zero=base
  {
    const v = VocoderCore.createVocoder(SR, { numBands: 16, attackMs: 10, releaseMs: 100 });
    v.setParams({ envTilt: 0 });
    assert(Math.abs(v.getAttackMs(0) - 10) < 1e-6 && Math.abs(v.getReleaseMs(15) - 100) < 1e-6, 'tilt=0 must match base');
    v.setParams({ envTilt: 1 });
    assert(v.getAttackMs(15) < v.getAttackMs(0), 'tilt=+1 must make high bands faster than low bands');
    assert(v.getAttackMs(0) <= 40.001 && v.getAttackMs(15) >= 2.499, 'tilt scale must clamp to [0.25, 4]');
    console.log(`PASS [M1.3]: envTilt verified (low=${v.getAttackMs(0).toFixed(2)}ms, high=${v.getAttackMs(15).toFixed(2)}ms)`);
  }

  // 4) bandOffset + formantShift (Goertzel x3)
  {
    function probe(shift, off) {
      const v = VocoderCore.createVocoder(SR, { numBands: 16, unvoicedLevel: 0, dynDepth: 1 });
      v.setParams({ formantShift: shift, bandOffset: off });
      const srcIdx = 6; // ~630 Hz region
      const tgtIdx = Math.max(0, Math.min(15, srcIdx + off));
      const modF = v.centers[srcIdx];
      const expectedF = v.centers[tgtIdx] * shift;
      const otherF = v.centers[Math.max(0, tgtIdx - 2)] * shift;
      const len = 4096;
      const mod = new Float32Array(len), car = new Float32Array(len), out = new Float32Array(len);
      const rnd = lcg(99);
      for (let i = 0; i < len; i++) {
        mod[i] = Math.sin(2 * Math.PI * modF * i / SR) * 0.8;
        car[i] = rnd() * 0.6;
      }
      // Warmup
      for (let b = 0; b < 32; b++) v.processBlock(mod.subarray(0, BLK), car.subarray(0, BLK), out.subarray(0, BLK), BLK);
      v.processBlock(mod, car, out, len);
      const mExp = goertzelMag(out, expectedF, SR);
      const mOth = goertzelMag(out, otherF, SR);
      return { expectedF, mExp, mOth };
    }
    const p1 = probe(1.0, 0);
    const p2 = probe(1.0, 2);
    const p3 = probe(1.5, 0);
    assert(p1.mExp > p1.mOth * 1.5, `shift=1,off=0 expected peak at ${p1.expectedF.toFixed(1)}Hz`);
    assert(p2.mExp > p2.mOth * 1.5, `shift=1,off=+2 expected peak at ${p2.expectedF.toFixed(1)}Hz`);
    assert(p3.mExp > p3.mOth * 1.5, `shift=1.5,off=0 expected peak at ${p3.expectedF.toFixed(1)}Hz`);
    console.log(`PASS [M1.4]: bandOffset Goertzel x3 (1/0:${p1.expectedF.toFixed(0)}Hz, 1/+2:${p2.expectedF.toFixed(0)}Hz, 1.5/0:${p3.expectedF.toFixed(0)}Hz)`);
  }

  // 5) UV detector v2: vowel -> ~0, HP noise (/s/) -> ~1, 5ms burst (/t/) -> >0.5
  {
    const v = VocoderCore.createVocoder(SR, { numBands: 16, hfMode: 1 });
    const mod = new Float32Array(BLK), car = new Float32Array(BLK), out = new Float32Array(BLK);
    // Synthetic vowel (150 Hz + harmonics < 1.2 kHz)
    for (let b = 0; b < 60; b++) {
      for (let i = 0; i < BLK; i++) {
        const t = (b * BLK + i) / SR;
        mod[i] = 0.5 * Math.sin(2 * Math.PI * 150 * t) + 0.3 * Math.sin(2 * Math.PI * 300 * t) + 0.15 * Math.sin(2 * Math.PI * 600 * t);
      }
      v.processBlock(mod, car, out, BLK);
    }
    const uvVowel = v.getUvConf();
    assert(uvVowel < 0.1, `vowel uvConf expected ~0, got ${uvVowel.toFixed(3)}`);

    // HP noise (/s/)
    const rnd = lcg(7);
    let prev = 0;
    for (let b = 0; b < 60; b++) {
      for (let i = 0; i < BLK; i++) {
        const x = rnd() * 0.6;
        mod[i] = x - prev; // simple differentiator -> bright HP noise
        prev = x;
      }
      v.processBlock(mod, car, out, BLK);
    }
    const uvS = v.getUvConf();
    assert(uvS > 0.8, `/s/ HP noise uvConf expected ~1, got ${uvS.toFixed(3)}`);

    // 5 ms burst (/t/) after quiet vowel
    v.reset();
    for (let b = 0; b < 10; b++) {
      for (let i = 0; i < BLK; i++) mod[i] = 0.02 * Math.sin(2 * Math.PI * 150 * i / SR);
      v.processBlock(mod, car, out, BLK);
    }
    let maxBurstUv = 0;
    for (let b = 0; b < 2; b++) { // ~5.3 ms
      for (let i = 0; i < BLK; i++) {
        const x = rnd() * 0.9;
        mod[i] = x - prev;
        prev = x;
      }
      v.processBlock(mod, car, out, BLK);
      if (v.getUvConf() > maxBurstUv) maxBurstUv = v.getUvConf();
    }
    assert(maxBurstUv > 0.5, `5ms /t/ burst uvConf expected >0.5, got ${maxBurstUv.toFixed(3)}`);
    console.log(`PASS [M1.5]: UV v2 (vowel=${uvVowel.toFixed(3)}, /s/=${uvS.toFixed(3)}, /t/ burst=${maxBurstUv.toFixed(3)})`);
  }

  // 6) Parameter sweep + adoptFrom v2 (env + bandLevels log-freq interpolation)
  {
    const a = VocoderCore.createVocoder(SR, { numBands: 16 });
    const mod = new Float32Array(BLK), car = new Float32Array(BLK), out = new Float32Array(BLK);
    const rnd = lcg(123);
    for (let i = 0; i < 32; i++) a.bandLevels[i] = 0.5 + (i / 31) * 1.2;
    for (let b = 0; b < 40; b++) {
      for (let i = 0; i < BLK; i++) { mod[i] = Math.sin(2 * Math.PI * 1000 * i / SR) * 0.6; car[i] = rnd() * 0.5; }
      a.setParams({
        minFreq: 60 + b * 5,
        maxFreq: 4000 + b * 200,
        qScale: 0.6 + (b / 40) * 1.8,
        dynDepth: (b / 40) * 2,
        envTilt: -1 + (b / 40) * 2,
        sibExc: b / 40,
        hfMode: b % 3,
        bandOffset: (b % 9) - 4
      });
      a.processBlock(mod, car, out, BLK);
      for (let i = 0; i < BLK; i++) assert(Number.isFinite(out[i]), 'NaN/Inf during M1 param sweep');
    }
    const bCore = VocoderCore.createVocoder(SR, { numBands: 32 });
    bCore.adoptFrom(a);
    assert(bCore.bandLevels[0] >= 0.45 && bCore.bandLevels[31] <= 1.8, 'adoptFrom v2 must interpolate bandLevels');
    assert(Math.max(...bCore.env) > 0.05, 'adoptFrom v2 must interpolate env');
    console.log('PASS [M1.6]: parameter sweep stable & adoptFrom v2 interpolates env + bandLevels');
  }
})();
console.log('ALL M1 TESTS PASSED');
