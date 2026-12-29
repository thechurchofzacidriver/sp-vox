'use strict';
/* SP-VOX — AudioWorkletProcessor wrapping globalThis.ModCore (v7.1 M5).
   Input 0: modulator audio (for AM envelope follower).
   Output 0: 8 channels [0:lfo1, 1:lfo2, 2:adsr1, 3:am, 4:pt, 5:fr, 6:cc1, 7:cc2].
   Load engine/mod-core.js BEFORE this file. */

class SpVoxModsProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.core = globalThis.ModCore ? globalThis.ModCore.createModMatrix(sampleRate, opts) : null;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (!d || !this.core) return;
      if (d.type === 'noteOn') this.core.noteOn();
      else if (d.type === 'noteOff') this.core.noteOff();
      else if (d.type === 'reset') this.core.reset();
      else if (d.type === 'params') this.core.setParams(d);
    };
  }

  process(inputs, outputs) {
    const out = outputs[0];
    if (!out || !out.length || !this.core) return true;
    const modIn = inputs[0] && inputs[0][0] ? inputs[0][0] : null;
    const n = out[0].length;
    this.core.processBlock(modIn, out, n);
    return true;
  }
}

registerProcessor('sp-vox-mods', SpVoxModsProcessor);
