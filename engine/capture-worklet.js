'use strict';
/* SP-VOX — raw PCM capture of the master output (for lossless WAV export). */
class SpVoxCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.l = new Float32Array(4096); this.r = new Float32Array(4096); this.n = 0; this.done = false;
    this.port.onmessage = () => { this.flush(); this.port.postMessage({ type: 'end' }); this.done = true; };
  }
  flush() {
    if (!this.n) return;
    this.port.postMessage({ type: 'chunk', l: this.l.slice(0, this.n), r: this.r.slice(0, this.n) });
    this.n = 0;
  }
  process(inputs) {
    if (this.done) return false;
    const inp = inputs[0];
    const len = inp && inp[0] ? inp[0].length : 128;
    if (this.n + len > this.l.length) this.flush();
    if (inp && inp[0]) { this.l.set(inp[0], this.n); this.r.set(inp[1] || inp[0], this.n); }
    else { this.l.fill(0, this.n, this.n + len); this.r.fill(0, this.n, this.n + len); }
    this.n += len;
    return true;
  }
}
registerProcessor('sp-vox-capture', SpVoxCapture);
