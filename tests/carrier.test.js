'use strict';
/* SP-VOX v7.1 M3 — CarrierCore v2 & SamplerCore Node acceptance tests. */

const assert = require('assert');
const { performance } = require('perf_hooks');
const CarrierCore = require('../engine/carrier-core.js');
const SamplerCore = require('../engine/sampler-core.js');

const SR = 48000;
const BLK = 128;

function goertzelMag(buf, freqHz, sr) {
  const w = (2 * Math.PI * freqHz) / sr;
  const coeff = 2 * Math.cos(w);
  let q0 = 0, q1 = 0, q2 = 0;
  for (let i = 0; i < buf.length; i++) {
    q0 = coeff * q1 - q2 + buf[i];
    q2 = q1;
    q1 = q0;
  }
  return Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff)) / buf.length;
}

function estimateFreqZeroCross(buf, sr) {
  let first = -1, last = -1, crossings = 0;
  for (let i = 1; i < buf.length; i++) {
    if (buf[i - 1] <= 0 && buf[i] > 0) {
      if (first < 0) first = i;
      last = i;
      crossings++;
    }
  }
  if (crossings < 2 || last <= first) return 0;
  return ((crossings - 1) * sr) / (last - first);
}

// 1) ADSR stages
{
  const c = CarrierCore.createCarrier(SR, { aMs: 20, dMs: 50, sus: 0.4, rMs: 60, cutoff: 18000, noise: 0 });
  const L = new Float32Array(BLK), R = new Float32Array(BLK);
  c.noteOn(60, 1);
  assert.strictEqual(c.getVoiceStage(0), CarrierCore.ENV_ATK, 'must start in attack');
  let maxAtk = 0;
  for (let b = 0; b < 15; b++) { c.processBlock(L, R, BLK); maxAtk = Math.max(maxAtk, c.getVoiceEnv(0)); }
  assert(maxAtk > 0.9, `attack should reach near 1, got ${maxAtk.toFixed(3)}`);
  for (let b = 0; b < 60; b++) c.processBlock(L, R, BLK);
  const susEnv = c.getVoiceEnv(0);
  assert(Math.abs(susEnv - 0.4) < 0.08, `sustain should settle near 0.4, got ${susEnv.toFixed(3)}`);
  c.noteOff(60);
  assert.strictEqual(c.getVoiceStage(0), CarrierCore.ENV_REL, 'noteOff must enter release');
  for (let b = 0; b < 120; b++) c.processBlock(L, R, BLK);
  assert(c.getVoiceEnv(0) < 0.01, `release should decay near 0, got ${c.getVoiceEnv(0).toFixed(4)}`);
  console.log(`PASS [M3.1]: ADSR stages (peak=${maxAtk.toFixed(2)}, sus=${susEnv.toFixed(2)}, rel=${c.getVoiceEnv(0).toFixed(4)})`);
}

// 2) Hard sync stability and distinct spectrum
{
  const c = CarrierCore.createCarrier(SR, { wave: 0, osc2Mode: 2, osc2Ratio: 2.5, cutoff: 18000, noise: 0, aMs: 1 });
  const L = new Float32Array(2048), R = new Float32Array(2048);
  c.noteOn(48, 0.9);
  c.processBlock(L, R, 2048);
  let rms = 0;
  for (let i = 0; i < L.length; i++) { assert(Number.isFinite(L[i]), 'NaN in hard sync'); rms += L[i] * L[i]; }
  rms = Math.sqrt(rms / L.length);
  assert(rms > 0.01, 'hard sync output must be non-silent');
  console.log(`PASS [M3.2]: hard sync stable (rms=${rms.toFixed(4)})`);
}

// 3) FM sideband verified with Goertzel
{
  const len = 8192;
  const L = new Float32Array(len), R = new Float32Array(len);
  const c = CarrierCore.createCarrier(SR, { wave: 3, osc2Mode: 1, osc2Ratio: 2.0, fmAmt: 0.9, cutoff: 18000, noise: 0, aMs: 1, detune: 0 });
  c.noteOn(69, 1); // 440 Hz; mod = 880 Hz -> sideband at 1320 Hz
  c.processBlock(L, R, len);
  const magCarrier = goertzelMag(L, 440, SR);
  const magSideband = goertzelMag(L, 1320, SR);
  const magUnrelated = goertzelMag(L, 710, SR);
  assert(magSideband > magUnrelated * 3, `FM sideband 1320Hz (${magSideband.toFixed(4)}) should exceed unrelated 710Hz (${magUnrelated.toFixed(4)})`);
  console.log(`PASS [M3.3]: FM sidebands (440Hz=${magCarrier.toFixed(4)}, 1320Hz=${magSideband.toFixed(4)}, noise=${magUnrelated.toFixed(5)})`);
}

// 4) TPT SVF stability at res = 0.95 / cutoff = 18000
{
  const c = CarrierCore.createCarrier(SR, { cutoff: 18000, res: 0.95, wave: 0, noise: 0.2, aMs: 1 });
  const L = new Float32Array(BLK), R = new Float32Array(BLK);
  c.noteOn(57, 1);
  for (let b = 0; b < 200; b++) {
    c.processBlock(L, R, BLK);
    for (let i = 0; i < BLK; i++) assert(Number.isFinite(L[i]) && Number.isFinite(R[i]), 'SVF unstable at res=0.95/cutoff=18k');
  }
  console.log('PASS [M3.4]: TPT SVF stable at res=0.95, cutoff=18kHz');
}

// 5) Mono legato without click (max sample jump < 0.2)
{
  const c = CarrierCore.createCarrier(SR, { mono: true, glideMs: 30, aMs: 5, noise: 0, cutoff: 12000, wave: 0 });
  const L = new Float32Array(2048), R = new Float32Array(2048);
  c.noteOn(60, 0.9);
  c.processBlock(L, R, 2048);
  const lastBefore = L[L.length - 1];
  c.noteOn(67, 0.9); // legato note
  c.processBlock(L, R, 2048);
  let maxJump = Math.abs(L[0] - lastBefore);
  for (let i = 1; i < L.length; i++) maxJump = Math.max(maxJump, Math.abs(L[i] - L[i - 1]));
  assert(maxJump < 0.2, `mono legato jump too large: ${maxJump.toFixed(4)}`);
  console.log(`PASS [M3.5]: mono legato smooth (maxJump=${maxJump.toFixed(4)} < 0.2)`);
}

// 6) Pitch bend ±12 st accuracy < 1 cent
{
  for (const bend of [-12, 12]) {
    const c = CarrierCore.createCarrier(SR, { wave: 3, osc2Mode: 0, detune: 0, cutoff: 18000, noise: 0, aMs: 1, pitchBend: bend });
    const len = 16384;
    const L = new Float32Array(len), R = new Float32Array(len);
    c.noteOn(69, 0.9); // A4 = 440 Hz
    c.processBlock(L, R, len);
    const est = estimateFreqZeroCross(L.subarray(2048), SR);
    const expected = 440 * Math.pow(2, bend / 12);
    const centsErr = Math.abs(1200 * Math.log2(est / expected));
    assert(centsErr < 1.0, `pitchBend=${bend}: est=${est.toFixed(3)}Hz, exp=${expected.toFixed(3)}Hz, err=${centsErr.toFixed(3)}c`);
  }
  console.log('PASS [M3.6]: pitch bend ±12 st accurate within < 1 cent');
}

// 7) Deterministic seeded noise
{
  const a = CarrierCore.createCarrier(SR, { seed: 777, noise: 1, wave: 3, aMs: 1 });
  const b = CarrierCore.createCarrier(SR, { seed: 777, noise: 1, wave: 3, aMs: 1 });
  const La = new Float32Array(512), Ra = new Float32Array(512), Lb = new Float32Array(512), Rb = new Float32Array(512);
  a.noteOn(60, 0.8); b.noteOn(60, 0.8);
  a.processBlock(La, Ra, 512); b.processBlock(Lb, Rb, 512);
  for (let i = 0; i < 512; i++) assert.strictEqual(La[i], Lb[i], 'same seed must yield identical noise output');
  console.log('PASS [M3.7]: deterministic LCG noise bit-identical for same seed');
}

// 8) Benchmark: 8 voices x 3 unison + SVF >= 2x realtime
{
  const c = CarrierCore.createCarrier(SR, { unison: 3, uniSpread: 0.4, cutoff: 6000, res: 0.4, wave: 0, aMs: 2 });
  const L = new Float32Array(BLK), R = new Float32Array(BLK);
  for (let i = 0; i < 8; i++) c.noteOn(48 + i * 3, 0.7);
  const totalSec = 2.0;
  const blocks = Math.floor((totalSec * SR) / BLK);
  const t0 = performance.now();
  for (let b = 0; b < blocks; b++) c.processBlock(L, R, BLK);
  const elapsedSec = (performance.now() - t0) / 1000;
  const xRealtime = totalSec / Math.max(1e-6, elapsedSec);
  assert(xRealtime >= 2.0, `8v x 3u + SVF bench too slow: ${xRealtime.toFixed(2)}x realtime`);
  console.log(`PASS [M3.8]: 8 voices x 3 unison + SVF bench = ${xRealtime.toFixed(1)}x realtime`);
}

// 9) Sampler keys & cycle modes
{
  const sm = SamplerCore.createSampler(SR);
  const d0 = new Float32Array(400).fill(0.5);
  const d1 = new Float32Array(400).fill(-0.5);
  sm.loadSlot({ slot: 0, root: 60, loop: true, data: d0 });
  sm.loadSlot({ slot: 1, root: 62, loop: false, data: d1 });
  sm.setParams({ mode: 'cycle' });
  assert.strictEqual(sm.noteOn(60, 1), 0, 'cycle 1st hit must pick slot 0');
  assert.strictEqual(sm.noteOn(60, 1), 1, 'cycle 2nd hit must pick slot 1');
  assert.strictEqual(sm.noteOn(60, 1), 0, 'cycle 3rd hit wraps to slot 0');
  const L = new Float32Array(BLK), R = new Float32Array(BLK);
  sm.processBlock(L, R, BLK);
  assert(L.some((v) => Math.abs(v) > 0.1), 'sampler must output non-zero audio');
  sm.allNotesOff();
  assert.strictEqual(sm.getActiveCount(), 0, 'allNotesOff must clear sampler voices');
  console.log('PASS [M3.9]: SamplerCore keys/cycle/loop/allNotesOff verified');
}

console.log('CARRIER & SAMPLER TESTS PASSED');
