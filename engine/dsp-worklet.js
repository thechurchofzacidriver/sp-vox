/* Copied from thechurchofzacidriver/sp-gravity | path: engine/dsp-worklet.js | source: sp-gravity-main.zip */
'use strict';
/* SP-GRAVITY — 4-Topology 2x Oversampled Harmonic Core (AudioWorklet)
   Modes: 0=Tape (soft symmetric), 1=Tube (warm asymmetric even-harmonics),
          2=Transformer (iron hysteresis), 3=Fold (West-Coast wavefolder).
   Includes 2x linear upsampling + averaging downsample + 10Hz DC blocker. */
class GravitySaturatorProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'drive', defaultValue: 0.35, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'warmth', defaultValue: 0.45, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'mode', defaultValue: 2, minValue: 0, maxValue: 3, automationRate: 'k-rate' },
      { name: 'mix', defaultValue: 1.0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }
  constructor() {
    super();
    this.prevL = 0; this.prevR = 0;
    this.dcXL = 0; this.dcYL = 0;
    this.dcXR = 0; this.dcYR = 0;
  }
  shape(x, drive, warmth, mode) {
    const m = Math.round(mode);
    const k = 1.0 + drive * 7.2;
    let y = x;
    if (m === 0) {
      // Tape: smooth compression + gentle odd/even saturation
      const amt = 1.0 + drive * 5.0;
      const bias = warmth * 0.06;
      y = Math.tanh((x + bias) * amt) - Math.tanh(bias * amt);
      y /= Math.tanh(amt);
    } else if (m === 1) {
      // Tube: asymmetric triode curve for rich even harmonics
      const xp = x * (1.0 + drive * 6.0);
      const asym = warmth * 0.24;
      y = xp >= 0
        ? Math.tanh(xp * (1 + asym))
        : Math.tanh(xp * (1 - asym * 0.5)) * (1 - asym * 0.18);
      y /= (1 + drive * 0.38);
    } else if (m === 2) {
      // Transformer: iron core hysteresis + harmonic body
      const tx = Math.tanh(x * k) * (1 - warmth * 0.14) +
                 Math.tanh((x + 0.09 * warmth * x * x) * k) * (warmth * 0.26);
      y = tx / (1 + drive * 0.62);
    } else {
      // Fold: musical harmonic wavefolder for growling modern bass
      const fAmt = 1.0 + drive * 3.8;
      const s = x * fAmt + warmth * 0.35 * x * x;
      y = Math.sin(s * 1.5707963);
      y = y * 0.85 + Math.tanh(x * (1.5 + drive * 2.5)) * 0.15;
    }
    return y;
  }
  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input.length) return true;
    const drv = parameters.drive[0];
    const wrm = parameters.warmth[0];
    const mode = parameters.mode[0];
    const mix = parameters.mix[0];
    const dry = 1.0 - mix;

    for (let ch = 0; ch < output.length; ch++) {
      const inp = input[ch] || input[0];
      const out = output[ch];
      let prev = ch === 0 ? this.prevL : this.prevR;
      let dcX = ch === 0 ? this.dcXL : this.dcXR;
      let dcY = ch === 0 ? this.dcYL : this.dcYR;

      for (let i = 0; i < out.length; i++) {
        const s = inp[i];
        // 2x linear upsample -> nonlinear shape -> simple anti-alias average
        const mid = 0.5 * (prev + s);
        const y0 = this.shape(mid, drv, wrm, mode);
        const y1 = this.shape(s, drv, wrm, mode);
        const wetRaw = 0.5 * (y0 + y1);
        // 1-pole DC blocker (~10 Hz)
        const wet = wetRaw - dcX + 0.9985 * dcY;
        dcX = wetRaw;
        dcY = wet;
        out[i] = s * dry + wet * mix;
        prev = s;
      }
      if (ch === 0) { this.prevL = prev; this.dcXL = dcX; this.dcYL = dcY; }
      else { this.prevR = prev; this.dcXR = dcX; this.dcYR = dcY; }
    }
    return true;
  }
}
registerProcessor('gravity-saturator', GravitySaturatorProcessor);
