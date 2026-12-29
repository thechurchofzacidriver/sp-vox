'use strict';
/* SP-VOX — output colour: BODY / HIGH / MAGIC macros, tape, tempo delay, pan, and the final PUSH stage.
   Also the wow/flutter line that sits on the carrier before the vocoder. */
window.SP_VOX_COLOR = (() => {
  function curve(fn) {
    const n = 2048, c = new Float32Array(n);
    for (let i = 0; i < n; i++) c[i] = fn((i * 2) / (n - 1) - 1);
    return c;
  }
  const satCurve = (a) => curve((x) => (a < 0.01 ? x : Math.tanh(x * (1 + a * 3)) / Math.tanh(1 + a * 3) * (1 - a * 0.25)));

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
    const body = filter('peaking', 320, 0.8), high = filter('highshelf', 4500);
    const magicDry = gain(1), magicWet = gain(0), shaper = ctx.createWaveShaper(), comp = ctx.createDynamicsCompressor(), makeup = gain(1);
    shaper.curve = curve((x) => Math.tanh(x * 3.5));
    shaper.oversample = '2x';
    comp.attack.value = 0.018; comp.release.value = 0.11; comp.knee.value = 8;
    const tape = ctx.createWaveShaper(); tape.oversample = '2x';
    const bump = filter('peaking', 90, 1), tapeLp = filter('lowpass', 16000, 0.6);

    input.connect(body); body.connect(high);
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
        chopLfo.frequency.setValueAtTime(bpm / 15, t); // 1/16 notes
        chop.gain.setTargetAtTime(on ? 0.5 : 1, t, 0.004);
        chopDepth.gain.setTargetAtTime(on ? 0.5 : 0, t, 0.004);
      } else if (name === 'sweep') {
        sweep.frequency.cancelScheduledValues(t);
        sweep.frequency.setTargetAtTime(on ? 220 : 20000, t, on ? 0.45 : 0.06);
      } else if (name === 'echo') {
        throwDelay.delayTime.setValueAtTime(Math.min(1.9, 45 / bpm), t); // dotted eighth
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
    return { flush, input, output, carrierIn: carIn, carrierOut: wobble, pan: panner.pan, update, perform };
  }

  /* Final stage after the SP-GRAVITY master: up to +12 dB into a clipper or a limiter. */
  function createPush(ctx) {
    const input = ctx.createGain(), output = ctx.createWaveShaper();
    const drive = ctx.createGain(), lim = ctx.createDynamicsCompressor(), trim = ctx.createGain();
    lim.threshold.value = -6; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.08;
    // unity up to 0.7, then a soft knee that never passes about -1 dBFS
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
        // DynamicsCompressor adds its own makeup gain; trim it back
        trim.gain.value = 0.72;
        drive.connect(lim); lim.connect(trim); trim.connect(output);
      } else drive.connect(output);
    }
    return { input, output, update };
  }

  return { create, createPush };
})();
