'use strict';
/* SP-VOX — AudioWorkletProcessor wrapping globalThis.VocoderCore (v7.1 M1)
   Supports 16/24/32 band switching with 5 ms linear crossfade, range/Q/tilt/offset,
   a-rate dynDepth/sibExc/unvoicedLevel/makeupGain, bandLevels[32], UV detector v2.
   Load engine/vocoder-core.js BEFORE this file. */

class SpVoxVocoderProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'formantShift', defaultValue: 1.0, minValue: 0.5, maxValue: 2.0, automationRate: 'k-rate' },
      { name: 'minFreq', defaultValue: 100.0, minValue: 40.0, maxValue: 500.0, automationRate: 'k-rate' },
      { name: 'maxFreq', defaultValue: 8000.0, minValue: 2000.0, maxValue: 16000.0, automationRate: 'k-rate' },
      { name: 'qScale', defaultValue: 1.0, minValue: 0.5, maxValue: 2.5, automationRate: 'k-rate' },
      { name: 'dynDepth', defaultValue: 1.0, minValue: 0.0, maxValue: 2.0, automationRate: 'a-rate' },
      { name: 'envTilt', defaultValue: 0.0, minValue: -1.0, maxValue: 1.0, automationRate: 'k-rate' },
      { name: 'sibExc', defaultValue: 0.0, minValue: 0.0, maxValue: 1.0, automationRate: 'a-rate' },
      { name: 'attackMs', defaultValue: 5.0, minValue: 0.5, maxValue: 80.0, automationRate: 'k-rate' },
      { name: 'releaseMs', defaultValue: 40.0, minValue: 5.0, maxValue: 400.0, automationRate: 'k-rate' },
      { name: 'unvoicedLevel', defaultValue: 0.25, minValue: 0.0, maxValue: 1.5, automationRate: 'a-rate' },
      { name: 'unvoicedFreq', defaultValue: 5000.0, minValue: 2500.0, maxValue: 7500.0, automationRate: 'k-rate' },
      { name: 'makeupGain', defaultValue: 3.4, minValue: 0.2, maxValue: 12.0, automationRate: 'a-rate' },
      { name: 'gateDb', defaultValue: -90, minValue: -90, maxValue: 0, automationRate: 'k-rate' },
      { name: 'compDb', defaultValue: 0, minValue: -36, maxValue: 0, automationRate: 'k-rate' },
      { name: 'freeze', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }

  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.numBands = opts.numBands || 16;
    // Pre-build 16, 24, and 32 band cores so switching has zero allocation inside process()
    this.cores = {};
    if (globalThis.VocoderCore) {
      for (const n of [16, 24, 32]) {
        this.cores[n] = globalThis.VocoderCore.createVocoder(sampleRate, { numBands: n });
      }
    }
    this.core = this.cores[this.numBands] || this.cores[16] || null;
    this.prevCore = null;
    this.xfadeTotal = Math.max(1, Math.round(sampleRate * 0.005));
    this.xfadeRemaining = 0;

    this.meterCopy = new Float32Array(32);
    this.modScratch = new Float32Array(128);
    this.carScratch = new Float32Array(128);
    this.outScratch = new Float32Array(128);
    this.carRScratch = new Float32Array(128);
    this.outRScratch = new Float32Array(128);
    this.prevOutL = new Float32Array(128);
    this.prevOutR = new Float32Array(128);
    this.aRateView = { dynDepth: null, unvoicedLevel: null, sibExc: null, makeupGain: null };
    this.frameCounter = 0;

    this.port.onmessage = (e) => {
      const d = e.data;
      if (!d) return;
      if (d.type === 'reset') {
        for (const k of [16, 24, 32]) if (this.cores[k]) this.cores[k].reset();
        this.prevCore = null;
        this.xfadeRemaining = 0;
        return;
      }
      if (d.type === 'setBands') {
        const next = d.numBands;
        if (this.cores[next] && this.cores[next] !== this.core) {
          this.prevCore = this.core;
          this.cores[next].adoptFrom(this.core);
          this.numBands = next;
          this.core = this.cores[next];
          this.xfadeRemaining = this.xfadeTotal;
          this.meterCopy.fill(0);
        }
        return;
      }
      // Forward discrete/port params to all pre-built cores so band switches stay consistent
      if (d.type === 'params' || d.type === 'hfMode' || d.type === 'bandOffset' || d.type === 'bandLevels') {
        const payload = d.type === 'params' ? d : { [d.type]: d.value !== undefined ? d.value : d.levels };
        for (const k of [16, 24, 32]) if (this.cores[k]) this.cores[k].setParams(payload);
      }
    };
  }

  process(inputs, outputs, parameters) {
    const out = outputs[0];
    if (!out || !out.length) return true;
    const outL = out[0];
    const outR = out[1] || null;
    const n = outL.length;

    if (!this.core) {
      outL.fill(0);
      if (outR) outR.fill(0);
      return true;
    }

    const modIn = inputs[0] && inputs[0][0] ? inputs[0][0] : null;
    const carIn = inputs[1] && inputs[1][0] ? inputs[1][0] : null;

    if (this.modScratch.length < n) {
      this.modScratch = new Float32Array(n);
      this.carScratch = new Float32Array(n);
      this.outScratch = new Float32Array(n);
      this.carRScratch = new Float32Array(n);
      this.outRScratch = new Float32Array(n);
      this.prevOutL = new Float32Array(n);
      this.prevOutR = new Float32Array(n);
    }

    const modBuf = this.modScratch.subarray(0, n);
    const carBuf = this.carScratch.subarray(0, n);
    const carRBuf = this.carRScratch.subarray(0, n);
    const outBuf = this.outScratch.subarray(0, n);
    const outRBuf = this.outRScratch.subarray(0, n);

    if (modIn) modBuf.set(modIn); else modBuf.fill(0);
    if (carIn) carBuf.set(carIn); else carBuf.fill(0);
    const carRIn = inputs[1] && inputs[1][1] ? inputs[1][1] : carIn;
    if (carRIn) carRBuf.set(carRIn); else carRBuf.fill(0);

    const kParams = {
      formantShift: parameters.formantShift[0],
      minFreq: parameters.minFreq[0],
      maxFreq: parameters.maxFreq[0],
      qScale: parameters.qScale[0],
      envTilt: parameters.envTilt[0],
      attackMs: parameters.attackMs[0],
      releaseMs: parameters.releaseMs[0],
      unvoicedFreq: parameters.unvoicedFreq[0],
      gateDb: parameters.gateDb[0],
      compDb: parameters.compDb[0],
      freeze: parameters.freeze[0] >= 0.5,
      dynDepth: parameters.dynDepth[0],
      unvoicedLevel: parameters.unvoicedLevel[0],
      sibExc: parameters.sibExc[0],
      makeupGain: parameters.makeupGain[0]
    };

    const ar = this.aRateView;
    ar.dynDepth = parameters.dynDepth.length > 1 ? parameters.dynDepth : null;
    ar.unvoicedLevel = parameters.unvoicedLevel.length > 1 ? parameters.unvoicedLevel : null;
    ar.sibExc = parameters.sibExc.length > 1 ? parameters.sibExc : null;
    ar.makeupGain = parameters.makeupGain.length > 1 ? parameters.makeupGain : null;

    this.core.setParams(kParams);
    this.core.processBlock(modBuf, carBuf, outBuf, n, carRBuf, outRBuf, ar);

    if (this.prevCore && this.xfadeRemaining > 0) {
      const pL = this.prevOutL.subarray(0, n);
      const pR = this.prevOutR.subarray(0, n);
      this.prevCore.setParams(kParams);
      this.prevCore.processBlock(modBuf, carBuf, pL, n, carRBuf, pR, ar);

      const total = this.xfadeTotal;
      for (let i = 0; i < n; i++) {
        if (this.xfadeRemaining > 0) {
          const w = 1 - this.xfadeRemaining / total; // 0 -> 1 linear
          outBuf[i] = pL[i] * (1 - w) + outBuf[i] * w;
          outRBuf[i] = pR[i] * (1 - w) + outRBuf[i] * w;
          this.xfadeRemaining--;
        }
      }
      if (this.xfadeRemaining <= 0) this.prevCore = null;
    }

    outL.set(outBuf);
    if (outR) outR.set(outRBuf);

    this.frameCounter++;
    if (this.frameCounter >= 12) {
      this.frameCounter = 0;
      const m = this.core.meter;
      const nb = this.numBands;
      const snap = this.meterCopy.subarray(0, nb);
      for (let i = 0; i < nb; i++) snap[i] = m[i];
      this.port.postMessage({
        type: 'meter',
        numBands: nb,
        levels: snap,
        gr: this.core.reductionDb(),
        uvConf: this.core.getUvConf()
      });
    }
    return true;
  }
}

registerProcessor('sp-vox-vocoder', SpVoxVocoderProcessor);
