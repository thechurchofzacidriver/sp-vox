'use strict';
/* SP-VOX — AudioWorkletProcessor wrapping globalThis.SamplerCore (v7.1 M3).
   Load engine/sampler-core.js BEFORE this file. */

class SpVoxSamplerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.core = globalThis.SamplerCore ? globalThis.SamplerCore.createSampler(sampleRate) : null;
    this.outL = new Float32Array(128);
    this.outR = new Float32Array(128);

    this.port.onmessage = (e) => {
      const d = e.data;
      if (!d || !this.core) return;
      if (d.type === 'load') this.core.loadSlot(d);
      else if (d.type === 'noteOn') this.core.noteOn(d.note, d.vel);
      else if (d.type === 'noteOff') this.core.noteOff(d.note);
      else if (d.type === 'allNotesOff') this.core.allNotesOff();
      else if (d.type === 'params') this.core.setParams(d);
    };
  }

  process(inputs, outputs) {
    const out = outputs[0];
    if (!out || !out.length || !this.core) return true;
    const L = out[0], R = out[1] || L, n = L.length;
    if (this.outL.length < n) { this.outL = new Float32Array(n); this.outR = new Float32Array(n); }
    const bL = this.outL.subarray(0, n), bR = this.outR.subarray(0, n);
    this.core.processBlock(bL, bR, n);
    L.set(bL);
    if (out[1]) out[1].set(bR);
    return true;
  }
}

registerProcessor('sp-vox-sampler', SpVoxSamplerProcessor);
