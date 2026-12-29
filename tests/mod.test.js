'use strict';
/* SP-VOX v7.1 M5 — ModCore 8-channel modulation matrix & clampModDepth tests. */

const assert = require('assert');
const LIMITS = require('../engine/limits.js');
const ModCore = require('../engine/mod-core.js');

const SR = 48000;
const BLK = 128;
const mk8 = (n = BLK) => Array.from({ length: 8 }, () => new Float32Array(n));

// 1) All 8 channels & all 6 LFO shapes finite and bounded [-1, 1]
{
  const m = ModCore.createModMatrix(SR, { seed: 42 });
  const modIn = new Float32Array(BLK).fill(0.5);
  const out = mk8(BLK);
  for (const shape of ModCore.LFO_SHAPES) {
    m.setParams({ lfo1: { shape, rateHz: 4 }, lfo2: { shape, rateHz: 2 } });
    for (let b = 0; b < 50; b++) {
      m.processBlock(modIn, out, BLK);
      for (let ch = 0; ch < 8; ch++) {
        for (let i = 0; i < BLK; i++) {
          const v = out[ch][i];
          assert(Number.isFinite(v), `NaN/Inf on ch${ch} shape=${shape}`);
          assert(v >= -1.0001 && v <= 1.0001, `out of range on ch${ch} shape=${shape}: ${v}`);
        }
      }
    }
  }
  console.log('PASS [M5.1]: all 8 channels x 6 LFO shapes finite and bounded [-1, 1]');
}

// 2) Deterministic S&H and randSmooth with seed
{
  const a = ModCore.createModMatrix(SR, { seed: 9001 });
  const b = ModCore.createModMatrix(SR, { seed: 9001 });
  a.setParams({ lfo1: { shape: 'sh', rateHz: 8 }, lfo2: { shape: 'randSmooth', rateHz: 5 } });
  b.setParams({ lfo1: { shape: 'sh', rateHz: 8 }, lfo2: { shape: 'randSmooth', rateHz: 5 } });
  const outA = mk8(2048), outB = mk8(2048);
  a.processBlock(null, outA, 2048);
  b.processBlock(null, outB, 2048);
  for (let i = 0; i < 2048; i++) {
    assert.strictEqual(outA[0][i], outB[0][i], 'S&H must be bit-identical for same seed');
    assert.strictEqual(outA[1][i], outB[1][i], 'randSmooth must be bit-identical for same seed');
  }
  console.log('PASS [M5.2]: S&H and randSmooth deterministic with seed');
}

// 3) ADSR1 triggers on noteOn, decays to sustain, releases on noteOff
{
  const m = ModCore.createModMatrix(SR);
  m.setParams({ aMs: 10, dMs: 40, sus: 0.5, rMs: 50 });
  const out = mk8(BLK);
  m.noteOn();
  let peak = 0;
  for (let b = 0; b < 10; b++) { m.processBlock(null, out, BLK); peak = Math.max(peak, m.getAdsr()); }
  assert(peak > 0.9, `ADSR1 peak should reach >0.9, got ${peak.toFixed(3)}`);
  for (let b = 0; b < 60; b++) m.processBlock(null, out, BLK);
  const sus = m.getAdsr();
  assert(Math.abs(sus - 0.5) < 0.08, `ADSR1 sustain expected ~0.5, got ${sus.toFixed(3)}`);
  m.noteOff();
  for (let b = 0; b < 100; b++) m.processBlock(null, out, BLK);
  assert(m.getAdsr() < 0.01, `ADSR1 release expected ~0, got ${m.getAdsr().toFixed(4)}`);
  console.log(`PASS [M5.3]: ADSR1 lifecycle (peak=${peak.toFixed(2)}, sus=${sus.toFixed(2)}, rel=${m.getAdsr().toFixed(4)})`);
}

// 4) AM envelope follower & port smoothing (pt, fr, cc1, cc2)
{
  const m = ModCore.createModMatrix(SR);
  const loud = new Float32Array(BLK).fill(0.8);
  const quiet = new Float32Array(BLK).fill(0);
  const out = mk8(BLK);
  m.setParams({ pt: 0.5, fr: 0.7, cc1: 0.9, cc2: 0.4, amAtkMs: 5, amRelMs: 30 });
  for (let b = 0; b < 40; b++) m.processBlock(loud, out, BLK);
  const amLoud = m.getAm();
  assert(amLoud > 0.6, `AM follower should rise on loud signal, got ${amLoud.toFixed(3)}`);
  assert(Math.abs(out[4][BLK - 1] - 0.5) < 0.05, 'pt should smooth toward 0.5');
  assert(Math.abs(out[5][BLK - 1] - 0.7) < 0.05, 'fr should smooth toward 0.7');
  assert(Math.abs(out[6][BLK - 1] - 0.9) < 0.05, 'cc1 should smooth toward 0.9');
  assert(Math.abs(out[7][BLK - 1] - 0.4) < 0.05, 'cc2 should smooth toward 0.4');
  for (let b = 0; b < 80; b++) m.processBlock(quiet, out, BLK);
  assert(m.getAm() < 0.1, `AM follower should decay in silence, got ${m.getAm().toFixed(3)}`);
  console.log(`PASS [M5.4]: AM follower (loud=${amLoud.toFixed(2)} -> quiet=${m.getAm().toFixed(3)}) & port smoothing`);
}

// 5) clampModDepth against central limits.js (RANGES & SAFE_LIMITS)
{
  // extDrive: RANGES [0,1], SAFE_LIMITS 0.7
  const safeRoom = ModCore.clampModDepth('extDrive', 0.5, 0.8, true, LIMITS);
  assert(Math.abs(safeRoom - 0.2) < 1e-6, `SAFE extDrive base=0.5 +0.8 should clamp to 0.2, got ${safeRoom}`);
  const unsafeRoom = ModCore.clampModDepth('extDrive', 0.5, 0.8, false, LIMITS);
  assert(Math.abs(unsafeRoom - 0.5) < 1e-6, `UNSAFE extDrive base=0.5 +0.8 should clamp to 0.5, got ${unsafeRoom}`);
  // non-modulatable destination must return 0
  assert.strictEqual(ModCore.clampModDepth('tapeSat', 0.3, 0.5, true, LIMITS), 0);
  assert.strictEqual(ModCore.clampModDepth('hfMode', 1, 0.5, true, LIMITS), 0);
  assert.strictEqual(ModCore.clampModDepth('bandOffset', 0, 0.5, true, LIMITS), 0);
  console.log('PASS [M5.5]: clampModDepth respects RANGES, SAFE_LIMITS, and non-modulatable locks');
}

// 6) Destination table consistency
{
  const keys = Object.keys(ModCore.DESTINATIONS);
  assert(keys.length >= 25, 'expected full M5 destination table');
  for (const k of ['tapeSat', 'ips', 'delayMode', 'wave', 'osc2Mode', 'carrierSource', 'hfMode', 'bandOffset', 'bands', 'arp']) {
    assert.strictEqual(ModCore.DESTINATIONS[k].rate, 'none', `${k} must be non-modulatable`);
  }
  for (const k of ['formantShift', 'qScale', 'minFreq', 'maxFreq', 'attackMs', 'releaseMs']) {
    assert.strictEqual(ModCore.DESTINATIONS[k].rate, 'k', `${k} must be k-rate`);
  }
  for (const k of ['dynDepth', 'unvoicedLevel', 'sibExc', 'makeupGain', 'cutoff', 'res', 'fmAmt', 'pw', 'noise', 'pitchBend', 'detune']) {
    assert.strictEqual(ModCore.DESTINATIONS[k].rate, 'a', `${k} must be a-rate`);
  }
  console.log(`PASS [M5.6]: destination table rates match PLAN-v7.1 (${keys.length} destinations)`);
}

console.log('MOD MATRIX TESTS PASSED');
