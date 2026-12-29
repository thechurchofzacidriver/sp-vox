'use strict';
/* SP-VOX v7.1 M7 — Performance Benchmark: 10s stereo 32-band vocoder + active 8-ch ModCore.
   Acceptance threshold: >= 2.0x realtime. */

const assert = require('assert');
const { performance } = require('perf_hooks');
const VocoderCore = require('../engine/vocoder-core.js');
const ModCore = require('../engine/mod-core.js');

const SR = 48000;
const BLK = 128;
const SECONDS = 10;
const BLOCKS = Math.floor((SECONDS * SR) / BLK);

const voc = VocoderCore.createVocoder(SR, { numBands: 32, dynDepth: 1.4, envTilt: 0.3, hfMode: 1, sibExc: 0.3 });
const mod = ModCore.createModMatrix(SR, { seed: 12345 });
mod.noteOn();
mod.setParams({ lfo1: { shape: 'sine', rateHz: 2.5 }, lfo2: { shape: 'randSmooth', rateHz: 1.2 }, pt: 0.2, fr: 0.6, cc1: 0.4, cc2: 0.5 });

const modIn = new Float32Array(BLK);
const carL = new Float32Array(BLK);
const carR = new Float32Array(BLK);
const outL = new Float32Array(BLK);
const outR = new Float32Array(BLK);
const modOuts = Array.from({ length: 8 }, () => new Float32Array(BLK));
const aRate = { dynDepth: new Float32Array(BLK), unvoicedLevel: null, sibExc: null, makeupGain: null };

let seed = 42;
for (let i = 0; i < BLK; i++) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  modIn[i] = Math.sin(2 * Math.PI * 220 * i / SR) * 0.5 + ((seed / 4294967296) * 2 - 1) * 0.1;
  carL[i] = ((i * 110 / SR) % 1) * 2 - 1;
  carR[i] = ((i * 110.5 / SR) % 1) * 2 - 1;
}

const t0 = performance.now();
for (let b = 0; b < BLOCKS; b++) {
  mod.processBlock(modIn, modOuts, BLK);
  for (let i = 0; i < BLK; i++) aRate.dynDepth[i] = Math.max(0, Math.min(2, 1 + modOuts[0][i] * 0.5));
  voc.processBlock(modIn, carL, outL, BLK, carR, outR, aRate);
}
const elapsedMs = performance.now() - t0;
const msPerSec = elapsedMs / SECONDS;
const xRealtime = (SECONDS * 1000) / Math.max(1e-6, elapsedMs);

assert(Number.isFinite(outL[0]) && Number.isFinite(outR[0]), 'benchmark produced non-finite output');
assert(xRealtime >= 2.0, `bench failed threshold: ${xRealtime.toFixed(2)}x realtime (< 2.0x)`);
console.log(`PASS [M7 bench]: 10s stereo 32-band + active 8-ch mod = ${xRealtime.toFixed(2)}x realtime (${msPerSec.toFixed(1)} ms/s)`);
