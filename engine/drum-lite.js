'use strict';
/* SP-VOX — Lightweight Drum Groove (Phase 3)
   Simple synthesized kick, snare, and closed hi-hat groove synced to BPM.
   Routes to SP-GRAVITY autoMix.drumIn and space.drumSend. */

window.SP_VOX_DRUMS = (() => {
  function create(ctx, dest, spaceSend) {
    const out = ctx.createGain();
    out.gain.value = 0.55;
    out.connect(dest);
    if (spaceSend) out.connect(spaceSend);

    // Pre-generate short white noise buffer for snare & hat
    const noiseLen = Math.floor(ctx.sampleRate * 0.25);
    const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) nd[i] = Math.random() * 2 - 1;

    function triggerKick(t) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, t);
      osc.frequency.exponentialRampToValueAtTime(46, t + 0.09);
      g.gain.setValueAtTime(0.95, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.26);
    }

    function triggerSnare(t) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1800;
      bp.Q.value = 1.0;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.55, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      src.connect(bp);
      bp.connect(g);
      g.connect(out);
      src.start(t);
      src.stop(t + 0.18);
    }

    function triggerHat(t, accent = false) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 7200;
      const g = ctx.createGain();
      g.gain.setValueAtTime(accent ? 0.22 : 0.13, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
      src.connect(hp);
      hp.connect(g);
      g.connect(out);
      src.start(t);
      src.stop(t + 0.06);
    }

    // 16-step pattern per bar (classic steady electro groove)
    function playStep(step16, t) {
      const s = step16 % 16;
      if (s === 0 || s === 6 || s === 8) triggerKick(t);
      if (s === 4 || s === 12) triggerSnare(t);
      if (s % 2 === 0) triggerHat(t, s === 2 || s === 10);
    }

    return {
      output: out,
      playStep,
      setLevel: (v) => { out.gain.setTargetAtTime(Math.max(0, Math.min(1, v)), ctx.currentTime, 0.02); }
    };
  }

  return { create };
})();
