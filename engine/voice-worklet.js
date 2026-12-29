'use strict';
/* Input 0 = modulator. Applies the same gate/comp as the vocoder, then the voice shifter. */
class SpVoxVoice extends AudioWorkletProcessor {
  constructor() {
    super();
    this.core = globalThis.VoiceCore.createVoice(sampleRate);
    this.dyn = globalThis.VocoderCore.createVocoder(sampleRate, { numBands: 16 });
    this.tmp = new Float32Array(128);
    this.silence = new Float32Array(128);
    this.port.onmessage = (e) => {
      const d = e.data || {};
      this.dyn.setParams(d);
      this.core.setParams(d);
    };
  }
  process(inputs, outputs) {
    const inp = (inputs[0] && inputs[0][0]) || this.silence;
    const out = outputs[0], n = out[0].length;
    for (let i = 0; i < n; i++) this.tmp[i] = this.dyn.gateComp(inp[i] || 0);
    this.core.processBlock(this.tmp, out[0], out[1] || out[0], n);
    return true;
  }
}
registerProcessor('sp-vox-voice', SpVoxVoice);
