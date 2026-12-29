'use strict';
/* SP-VOX — output colour: single-pivot TONE, BODY / HIGH / MAGIC macros, tape, tempo delay, pan, and final PUSH stage.
   Also the wow/flutter line that sits on the carrier before the vocoder. (v7.1 M2) */
(function (root) {
  function curve(fn) {
    const n = 2048, c = new Float32Array(n);
    for (let i = 0; i < n; i++) c[i] = fn((i * 2) / (n - 1) - 1);
    return c;
  }
  const satCurve = (a) => curve((x) => (a < 0.01 ? x : Math.tanh(x * (1 + a * 3)) / Math.tanh(1 + a * 3) * (1 - a * 0.25)));
  const extDriveCurve = (d) => curve((x) => {
    const k = 1 + Math.max(0, Math.min(1, d)) * 6;
    return Math.tanh(x * k) / Math.tanh(k);
  });

  /* Pure RBJ shelf magnitude helper for single-pivot Tone (1000 Hz, Q = 0.5, ±4.5·tone dB).
     Exported for Node verification tests (tests/tone.test.js). */
  function shelfCoeffs(type, freq, Q, gainDb, sr) {
    const A = Math.pow(10, gainDb / 40);
    const w0 = (2 * Math.PI * freq) / sr;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / (2 * Q);
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    let b0, b1, b2, a0, a1, a2;
    if (type === 'lowshelf') {
      b0 = A * ((A + 1) - (A - 1) * cosW + twoSqrtAAlpha);
      b1 = 2 * A * ((A - 1) - (A + 1) * cosW);
      b2 = A * ((A + 1) - (A - 1) * cosW - twoSqrtAAlpha);
      a0 = (A + 1) + (A - 1) * cosW + twoSqrtAAlpha;
      a1 = -2 * ((A - 1) + (A + 1) * cosW);
      a2 = (A + 1) + (A - 1) * cosW - twoSqrtAAlpha;
    } else {
      b0 = A * ((A + 1) + (A - 1) * cosW + twoSqrtAAlpha);
      b1 = -2 * A * ((A - 1) + (A + 1) * cosW);
      b2 = A * ((A + 1) + (A - 1) * cosW - twoSqrtAAlpha);
      a0 = (A + 1) - (A - 1) * cosW + twoSqrtAAlpha;
      a1 = 2 * ((A - 1) - (A + 1) * cosW);
      a2 = (A + 1) - (A - 1) * cosW - twoSqrtAAlpha;
    }
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }

  function biquadMagDb(c, freq, sr) {
    const w = (2 * Math.PI * freq) / sr;
    const cos1 = Math.cos(w), sin1 = Math.sin(w);
    const cos2 = Math.cos(2 * w), sin2 = Math.sin(2 * w);
    const nr = c.b0 + c.b1 * cos1 + c.b2 * cos2;
    const ni = -(c.b1 * sin1 + c.b2 * sin2);
    const dr = 1 + c.a1 * cos1 + c.a2 * cos2;
    const di = -(c.a1 * sin1 + c.a2 * sin2);
    const mag = Math.sqrt((nr * nr + ni * ni) / Math.max(1e-18, dr * dr + di * di));
    return 20 * Math.log10(Math.max(1e-9, mag));
  }

  function calcToneDb(freqHz, tone, sr = 48000) {
    const t = Math.max(-1, Math.min(1, tone || 0));
    const lo = shelfCoeffs('lowshelf', 1000, 0.5, -4.5 * t, sr);
    const hi = shelfCoeffs('highshelf', 1000, 0.5, 4.5 * t, sr);
    return biquadMagDb(lo, freqHz, sr) + biquadMagDb(hi, freqHz, sr);
  }

  function create(ctx) {
    const gain = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const filter = (type, f, q) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; if (q) n.Q.value = q; return n; };
    const set = (p, v, tau = 0.03) => p.setTargetAtTime(v, ctx.currentTime, tau);

    // carrier wow (slow) and flutter (fast)
    const carIn = gain(1), wobble = ctx.createDelay(0.05);
    wobble.delayTime.value = 0.006;
    carIn.connect(wobble);
    const lfo = (hz) => { const o = ctx.createOscillator(), d = gain(0); o.frequency.value = hz; o.connect(d); d.connect(wobble.delayTime); o.start(); return { o, d }; };
    const wow = lfo(0.6), flutter = lfo(7.3);

    const input = gain(1);
    // M2 single-pivot Tone: dual shelves at 1000 Hz, Q = 0.5 (±4.5 * tone dB)
    const toneLo = filter('lowshelf', 1000, 0.5);
    const toneHi = filter('highshelf', 1000, 0.5);
    const body = filter('peaking', 320, 0.8), high = filter('highshelf', 4500);
    const magicDry = gain(1), magicWet = gain(0), shaper = ctx.createWaveShaper(), comp = ctx.createDynamicsCompressor(), makeup = gain(1);
    shaper.curve = curve((x) => Math.tanh(x * 3.5));
    shaper.oversample = '2x';
    comp.attack.value = 0.018; comp.release.value = 0.11; comp.knee.value = 8;
    const tape = ctx.createWaveShaper(); tape.oversample = '2x';
    const bump = filter('peaking', 90, 1), tapeLp = filter('lowpass', 16000, 0.6);

    input.connect(toneLo); toneLo.connect(toneHi); toneHi.connect(body); body.connect(high);
    high.connect(magicDry); high.connect(shaper); shaper.connect(magicWet);
    magicDry.connect(comp); magicWet.connect(comp); comp.connect(makeup);
    makeup.connect(tape); tape.connect(bump); bump.connect(tapeLp);

    const panner = ctx.createStereoPanner(), output = gain(1);
    // momentary performance FX: sweep filter and tempo stutter
    const sweep = filter('lowpass', 20000, 6), chop = gain(1), chopDepth = gain(0), chopLfo = ctx.createOscillator();
    chopLfo.type = 'square'; chopLfo.frequency.value = 8; chopLfo.connect(chopDepth); chopDepth.connect(chop.gain); chopLfo.start();
    tapeLp.connect(sweep); sweep.connect(chop); chop.connect(panner); panner.connect(output);
    const throwSend = gain(0), throwDelay = ctx.createDelay(2), throwFb = gain(0.6);
    chop.connect(throwSend); throwSend.connect(throwDelay); throwDelay.connect(throwFb); throwFb.connect(throwDelay); throwDelay.connect(output);
    function perform(name, on, bpm) {
      const t = ctx.currentTime;
      if (name === 'stutter') {
        chopLfo.frequency.setValueAtTime(bpm / 15, t);
        chop.gain.setTargetAtTime(on ? 0.5 : 1, t, 0.004);
        chopDepth.gain.setTargetAtTime(on ? 0.5 : 0, t, 0.004);
      } else if (name === 'sweep') {
        sweep.frequency.cancelScheduledValues(t);
        sweep.frequency.setTargetAtTime(on ? 220 : 20000, t, on ? 0.45 : 0.06);
      } else if (name === 'echo') {
        throwDelay.delayTime.setValueAtTime(Math.min(1.9, 45 / bpm), t);
        throwSend.gain.setTargetAtTime(on ? 0.8 : 0, t, 0.01);
      }
    }

    // slap = one repeat in the centre; ping-pong = alternating, with feedback
    const send = gain(0), dl = ctx.createDelay(2), dr = ctx.createDelay(2), fbL = gain(0), fbR = gain(0);
    const damp = filter('lowpass', 3600), merger = ctx.createChannelMerger(2);
    tapeLp.connect(damp); damp.connect(send); send.connect(dl);
    dl.connect(merger, 0, 0); dr.connect(merger, 0, 1);
    dl.connect(fbL); fbL.connect(dr); dr.connect(fbR); fbR.connect(dl);
    merger.connect(output);

    let lastSat = -1;
    function update(p) {
      const tone = Math.max(-1, Math.min(1, p.tone || 0));
      set(toneLo.gain, -4.5 * tone);
      set(toneHi.gain, 4.5 * tone);
      set(body.gain, (p.body - 0.5) * 14);
      set(high.gain, (p.high - 0.5) * 16);
      set(magicWet.gain, p.magic * 0.55);
      set(magicDry.gain, 1 - p.magic * 0.25);
      set(comp.threshold, -4 - p.magic * 18);
      set(comp.ratio, 1 + p.magic * 4);
      set(makeup.gain, 1 - p.magic * 0.15);
      const sat = Math.round(p.tapeSat * 50) / 50;
      if (sat !== lastSat) { lastSat = sat; tape.curve = satCurve(sat); }
      const slow = p.ips === 7.5;
      set(tapeLp.frequency, slow ? 9000 : 16000);
      set(bump.gain, sat * (slow ? 4 : 2));
      set(wow.d.gain, p.wow * (slow ? 0.0036 : 0.0024), 0.08);
      set(flutter.d.gain, p.flutter * (slow ? 0.00022 : 0.00014), 0.08);

      const beat = 60 / p.bpm, ping = p.delayMode === 'ping';
      set(dl.delayTime, Math.min(1.9, beat * (ping ? 0.75 : 0.25)), 0.06);
      set(dr.delayTime, Math.min(1.9, beat * 0.75), 0.06);
      set(send.gain, p.delayMode === 'off' ? 0 : p.delayMix);
      set(fbL.gain, ping ? 0.55 : 0);
      set(fbR.gain, ping ? 0.55 : 0);
    }
    // stop: drop every feedback tail; the next update() restores the delay
    function flush() {
      const t = ctx.currentTime;
      [send, fbL, fbR, throwSend, throwFb].forEach((g) => { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(0, t); });
      setTimeout(() => throwFb.gain.setValueAtTime(0.6, ctx.currentTime), 1500);
    }
    return {
      flush, input, output, carrierIn: carIn, carrierOut: wobble, pan: panner.pan, update, perform,
      params: {
        toneLo: toneLo.gain, toneHi: toneHi.gain, body: body.gain, high: high.gain,
        magicWet: magicWet.gain, magicDry: magicDry.gain, compThreshold: comp.threshold,
        compRatio: comp.ratio, makeup: makeup.gain, delayMix: send.gain
      }
    };
  }

  /* Final stage after the SP-GRAVITY master: up to +12 dB into a clipper or a limiter. */
  function createPush(ctx) {
    const input = ctx.createGain(), output = ctx.createWaveShaper();
    const drive = ctx.createGain(), lim = ctx.createDynamicsCompressor(), trim = ctx.createGain();
    lim.threshold.value = -6; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.08;
    output.curve = curve((x) => { const m = Math.abs(x); return Math.sign(x) * (m < 0.7 ? m : 0.7 + 0.19 * Math.tanh((m - 0.7) / 0.19)); });
    output.oversample = '2x';
    input.connect(drive);
    let mode = '';
    function update(p) {
      drive.gain.setTargetAtTime(Math.pow(10, (p.push * 12) / 20), ctx.currentTime, 0.03);
      if (p.pushMode === mode) return;
      mode = p.pushMode;
      drive.disconnect(); lim.disconnect(); trim.disconnect();
      if (mode === 'limit') {
        trim.gain.value = 0.72;
        drive.connect(lim); lim.connect(trim); trim.connect(output);
      } else drive.connect(output);
    }
    return { input, output, update };
  }

  const COLOR = { create, createPush, extDriveCurve, calcToneDb };
  root.SP_VOX_COLOR = COLOR;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = COLOR;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
