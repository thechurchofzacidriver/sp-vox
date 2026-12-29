'use strict';
/* SP-VOX — AudioWorkletProcessor wrapping globalThis.CarrierCore (v7.1 M3).
   Load engine/carrier-core.js BEFORE this file. */

class SpVoxCarrierProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'cutoff', defaultValue: 18000, minValue: 20, maxValue: 18000, automationRate: 'a-rate' },
      { name: 'res', defaultValue: 0, minValue: 0, maxValue: 0.95, automationRate: 'a-rate' },
      { name: 'fmAmt', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'a-rate' },
      { name: 'pw', defaultValue: 0.25, minValue: 0.05, maxValue: 0.95, automationRate: 'a-rate' },
      { name: 'noise', defaultValue: 0.08, minValue: 0, maxValue: 1, automationRate: 'a-rate' },
      { name: 'pitchBend', defaultValue: 0, minValue: -24, maxValue: 24, automationRate: 'a-rate' },
      { name: 'detune', defaultValue: 12, minValue: 0, maxValue: 50, automationRate: 'a-rate' }
    ];
  }

  constructor() {
    super();
    this.core = globalThis.CarrierCore ? globalThis.CarrierCore.createCarrier(sampleRate) : null;
    this.outL = new Float32Array(128);
    this.outR = new Float32Array(128);
    this.aRate = { cutoff: null, res: null, fmAmt: null, pw: null, noise: null, pitchBend: null };

    this.port.onmessage = (e) => {
      const d = e.data;
      if (!d || !this.core) return;
      if (d.type === 'noteOn') this.core.noteOn(d.note, d.vel);
      else if (d.type === 'noteOff') this.core.noteOff(d.note);
      else if (d.type === 'allNotesOff') this.core.allNotesOff();
      else if (d.type === 'pans') this.core.setPans(d.pans);
      else if (d.type === 'params') this.core.setParams(d);
    };
  }

  process(inputs, outputs, parameters) {
    const out = outputs[0];
    if (!out || !out.length || !this.core) return true;
    const L = out[0], R = out[1] || L, n = L.length;
    if (this.outL.length < n) { this.outL = new Float32Array(n); this.outR = new Float32Array(n); }
    const bL = this.outL.subarray(0, n), bR = this.outR.subarray(0, n);

    const ar = this.aRate;
    ar.cutoff = parameters.cutoff.length > 1 ? parameters.cutoff : null;
    ar.res = parameters.res.length > 1 ? parameters.res : null;
    ar.fmAmt = parameters.fmAmt.length > 1 ? parameters.fmAmt : null;
    ar.pw = parameters.pw.length > 1 ? parameters.pw : null;
    ar.noise = parameters.noise.length > 1 ? parameters.noise : null;
    ar.pitchBend = parameters.pitchBend.length > 1 ? parameters.pitchBend : null;

    this.core.setParams({
      cutoff: parameters.cutoff[0],
      res: parameters.res[0],
      fmAmt: parameters.fmAmt[0],
      pw: parameters.pw[0],
      noise: parameters.noise[0],
      pitchBend: parameters.pitchBend[0],
      detune: parameters.detune[0]
    });
    this.core.processBlock(bL, bR, n, ar);
    L.set(bL);
    if (out[1]) out[1].set(bR);
    return true;
  }
}

registerProcessor('sp-vox-carrier', SpVoxCarrierProcessor);
