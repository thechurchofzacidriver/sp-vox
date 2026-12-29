'use strict';
/* SP-VOX v7.1 M7 — WAV 16/24/32f roundtrip, HQ 4x aliasing, and deterministic schedule tests. */

const assert = require('assert');
const WAV = require('../engine/wav-codec.js');
const HQ = require('../engine/hq-core.js');
const SCHED = require('../engine/schedule.js');

const SR = 48000;

// 1) WAV 16/24/32f roundtrip
{
  const len = 1024;
  const L = new Float32Array(len), R = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    L[i] = Math.sin(2 * Math.PI * 440 * i / SR) * 0.8;
    R[i] = Math.cos(2 * Math.PI * 660 * i / SR) * 0.6;
  }

  for (const [bits, tol] of [[16, 1e-4], [24, 1e-6], [32, 1e-7]]) {
    const ab = WAV.encodeWav([L, R], SR, bits);
    const dec = WAV.decodeWav(ab);
    assert.strictEqual(dec.numChannels, 2);
    assert.strictEqual(dec.sampleRate, SR);
    assert.strictEqual(dec.bitDepth, bits);
    assert.strictEqual(dec.channels[0].length, len);
    let maxErr = 0;
    for (let i = 0; i < len; i++) {
      maxErr = Math.max(maxErr, Math.abs(dec.channels[0][i] - L[i]), Math.abs(dec.channels[1][i] - R[i]));
    }
    assert(maxErr < tol, `WAV ${bits}-bit roundtrip error ${maxErr} >= ${tol}`);
  }
  console.log('PASS [M7.1]: WAV 16/24/32f roundtrip & headers verified');
}

// 2) HQ 4x oversampling aliasing check (10 kHz sine, max tanh drive -> alias < -60 dB)
{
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

  const N = 8192;
  const f0 = 10000;
  // 3rd harmonic of 10 kHz is 30 kHz -> aliases to 18 kHz at 48 kHz sr
  const fAlias = 18000;
  const shape = (x) => Math.tanh(x * 5.0);

  const measureAliasDb = (factor) => {
    const ov = HQ.createOversampler(factor);
    const out = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      out[i] = ov.process(Math.sin(2 * Math.PI * f0 * i / SR), shape);
    }
    const steady = out.subarray(1024);
    const fund = goertzelMag(steady, f0, SR);
    const alias = goertzelMag(steady, fAlias, SR);
    return 20 * Math.log10((alias + 1e-12) / (fund + 1e-12));
  };

  const alias1x = measureAliasDb(1);
  const alias4x = measureAliasDb(4);
  assert(alias4x < -60, `4x oversampling alias should be < -60 dB, got ${alias4x.toFixed(1)} dB`);
  assert(alias4x < alias1x - 20, `4x (${alias4x.toFixed(1)}dB) should strongly beat 1x (${alias1x.toFixed(1)}dB)`);
  console.log(`PASS [M7.2]: HQ 4x aliasing = ${alias4x.toFixed(1)} dB vs 1x = ${alias1x.toFixed(1)} dB`);
}

// 3) Deterministic schedule.js (two runs bit-identical)
{
  const cfg = {
    bpm: 120, bars: 4, fSeqOn: true, fSeq: [0, 2, -2, 3, 0, 1, -3, 4, 0, 2, -1, 4, -2, 1, 3, -3],
    uSeqOn: false, pSeqOn: true, pSeq: [-8, 8, 0, 0, -4, 4, 0, 0, -8, 8, 0, 0, -4, 4, 0, 0],
    seqOn: true, drumOn: true, arpOn: true, arpSeq: [60, 64, 67], seed: 12345
  };
  const s1 = JSON.stringify(SCHED.buildSchedule(cfg));
  const s2 = JSON.stringify(SCHED.buildSchedule(cfg));
  assert.strictEqual(s1, s2, 'schedule.js must be bit-identical across runs');
  assert(JSON.parse(s1).length > 64, 'schedule should contain drum/lane/chord/arp events');
  console.log(`PASS [M7.3]: deterministic schedule.js (${JSON.parse(s1).length} events, bit-identical)`);
}

console.log('ALL M7 TESTS PASSED');
