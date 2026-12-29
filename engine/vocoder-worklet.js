'use strict';
/* SP-VOX — AudioWorkletProcessor wrapping globalThis.VocoderCore (v2)
   Supports runtime 16/24/32 band switching, Freeze, Attack/Release,
   and tunable unvoiced consonant highpass frequency.
   Load engine/vocoder-core.js BEFORE this file. */

class SpVoxVocoderProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'formantShift', defaultValue: 1.0, minValue: 0.5, maxValue: 2.0, automationRate: 'k-rate' },
      { name: 'attackMs', defaultValue: 5.0, minValue: 0.5, maxValue: 80.0, automationRate: 'k-rate' },
      { name: 'releaseMs', defaultValue: 40.0, minValue: 5.0, maxValue: 400.0, automationRate: 'k-rate' },
      { name: 'unvoicedLevel', defaultValue: 0.25, minValue: 0.0, maxValue: 1.5, automationRate: 'k-rate' },
      { name: 'unvoicedFreq', defaultValue: 5000.0, minValue: 2500.0, maxValue: 7500.0, automationRate: 'k-rate' },
      { name: 'makeupGain', defaultValue: 3.4, minValue: 0.2, maxValue: 12.0, automationRate: 'k-rate' },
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
    this.meterCopy = new Float32Array(32);

    this.modScratch = new Float32Array(128);
    this.carScratch = new Float32Array(128);
    this.outScratch = new Float32Array(128);
    this.carRScratch = new Float32Array(128);
    this.outRScratch = new Float32Array(128);
    this.frameCounter = 0;

    this.port.onmessage = (e) => {
      if (!e.data) return;
      if (e.data.type === 'reset' && this.core) this.core.reset();
      if (e.data.type === 'setBands') {
        const next = e.data.numBands;
        if (this.cores[next]) {
          if (this.cores[next] !== this.core) this.cores[next].adoptFrom(this.core);
          this.numBands = next;
          this.core = this.cores[next];
          this.meterCopy.fill(0);
        }
      }
      if (e.data.type === 'params' && this.core) this.core.setParams(e.data);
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

    const modBuf = this.modScratch.length === n ? this.modScratch : new Float32Array(n);
    const carBuf = this.carScratch.length === n ? this.carScratch : new Float32Array(n);
    const outBuf = this.outScratch.length === n ? this.outScratch : new Float32Array(n);

    if (modIn) modBuf.set(modIn); else modBuf.fill(0);
    if (carIn) carBuf.set(carIn); else carBuf.fill(0);
    const carRIn = inputs[1] && inputs[1][1] ? inputs[1][1] : carIn;
    if (carRIn) this.carRScratch.set(carRIn); else this.carRScratch.fill(0);

    this.core.setParams({
      formantShift: parameters.formantShift[0],
      attackMs: parameters.attackMs[0],
      releaseMs: parameters.releaseMs[0],
      unvoicedLevel: parameters.unvoicedLevel[0],
      unvoicedFreq: parameters.unvoicedFreq[0],
      makeupGain: parameters.makeupGain[0],
      gateDb: parameters.gateDb[0],
      compDb: parameters.compDb[0],
      freeze: parameters.freeze[0] >= 0.5
    });

    this.core.processBlock(modBuf, carBuf, outBuf, n, this.carRScratch, this.outRScratch);

    outL.set(outBuf);
    if (outR) outR.set(this.outRScratch);

    this.frameCounter++;
    if (this.frameCounter >= 12) {
      this.frameCounter = 0;
      const m = this.core.meter;
      const nb = this.numBands;
      const snap = this.meterCopy.subarray(0, nb);
      for (let i = 0; i < nb; i++) snap[i] = m[i];
      this.port.postMessage({ type: 'meter', numBands: nb, levels: snap, gr: this.core.reductionDb() });
    }
    return true;
  }
}

registerProcessor('sp-vox-vocoder', SpVoxVocoderProcessor);
