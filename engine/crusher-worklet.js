'use strict';
/* SP-VOX — Bitcrusher & Downsampler AudioWorkletProcessor (v7.1 M6).
   Zero allocation inside process(). */

class SpVoxCrusherProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'bits', defaultValue: 16, minValue: 4, maxValue: 16, automationRate: 'a-rate' },
      { name: 'downsample', defaultValue: 1, minValue: 1, maxValue: 32, automationRate: 'k-rate' }
    ];
  }

  constructor() {
    super();
    this.holdL = 0;
    this.holdR = 0;
    this.counter = 0;
  }

  process(inputs, outputs, parameters) {
    const out = outputs[0];
    if (!out || !out.length) return true;
    const inp = inputs[0] || [];
    const inL = inp[0] || null;
    const inR = inp[1] || inL;
    const outL = out[0];
    const outR = out[1] || null;
    const n = outL.length;

    const bitsArr = parameters.bits;
    const ds = Math.max(1, Math.min(32, Math.round(parameters.downsample[0] || 1)));

    for (let i = 0; i < n; i++) {
      const b = bitsArr.length > 1 ? bitsArr[i] : bitsArr[0];
      const bits = Math.max(4, Math.min(16, b));
      const steps = Math.pow(2, bits - 1);

      if (this.counter === 0) {
        const xL = inL ? inL[i] : 0;
        const xR = inR ? inR[i] : 0;
        this.holdL = Number.isFinite(xL) ? Math.round(xL * steps) / steps : 0;
        this.holdR = Number.isFinite(xR) ? Math.round(xR * steps) / steps : 0;
      }
      this.counter++;
      if (this.counter >= ds) this.counter = 0;

      outL[i] = this.holdL;
      if (outR) outR[i] = this.holdR;
    }
    return true;
  }
}

registerProcessor('sp-vox-crusher', SpVoxCrusherProcessor);
