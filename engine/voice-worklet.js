'use strict';
/* Input 0 = modulator. Applies the same gate/comp as the vocoder, then the voice shifter.
   v7.1 M4: emits { type: 'pitch', hz, midi, conf } <= 30 Hz. */
class SpVoxVoice extends AudioWorkletProcessor {
  constructor() {
    super();
    this.core = globalThis.VoiceCore.createVoice(sampleRate);
    this.dyn = globalThis.VocoderCore.createVocoder(sampleRate, { numBands: 16 });
    this.tmp = new Float32Array(128);
    this.silence = new Float32Array(128);
    this.pitchEvery = Math.max(1, Math.round(sampleRate / 128 / 30));
    this.pitchTick = 0;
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
    if (++this.pitchTick >= this.pitchEvery) {
      this.pitchTick = 0;
      const hz = this.core.pitchHz();
      const midi = hz > 20 ? 69 + 12 * Math.log2(hz / 440) : 0;
      this.port.postMessage({ type: 'pitch', hz, midi, conf: this.core.getConf() });
    }
    return true;
  }
}
registerProcessor('sp-vox-voice', SpVoxVoice);
