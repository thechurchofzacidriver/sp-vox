/* Copied from thechurchofzacidriver/sp-gravity | path: engine/space-engine.js | source: sp-gravity-main.zip */
'use strict';
/* SP-GRAVITY — Stereo Ping-Pong Dub Delay + Abyssal Dark Reverb Engine
   Features: BPM-synced divisions, feedback LP/HP damping, tape wow/flutter,
   live Freeze hold, and pre-delayed stereo dark plate impulse response. */
window.SP_SPACE = (() => {
  const DIVS = [
    { id: '1/8',  label: '1/8',   mult: 0.5 },
    { id: '3/16', label: '3/16',  mult: 0.75 },
    { id: '1/4',  label: '1/4',   mult: 1.0 },
    { id: '3/8',  label: '1/4.',  mult: 1.5 },
    { id: '1/2',  label: '1/2',   mult: 2.0 }
  ];

  function makeDarkIR(ctx, sec = 3.4, dec = 2.4) {
    const len = Math.floor(ctx.sampleRate * sec);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      let hpPrev = 0;
      let hpOut = 0;
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, dec);
        const n = (Math.random() * 2 - 1) * env;
        // Soft stereo damping + gentle diffusion
        lp = lp * (ch === 0 ? 0.72 : 0.75) + n * (ch === 0 ? 0.28 : 0.25);
        hpOut = 0.985 * (hpOut + lp - hpPrev);
        hpPrev = lp;
        d[i] = hpOut * 0.68;
      }
    }
    return buf;
  }

  function create(ctx, dest) {
    const input = ctx.createGain();
    const drumSend = ctx.createGain(); drumSend.gain.value = 0.22;

    // Anti-mud highpass on send
    const sendHP = ctx.createBiquadFilter();
    sendHP.type = 'highpass'; sendHP.frequency.value = 165; sendHP.Q.value = 0.7;

    // --- Stereo Ping-Pong Dub Delay ---
    const dL = ctx.createDelay(2.4); dL.delayTime.value = 0.34;
    const dR = ctx.createDelay(2.4); dR.delayTime.value = 0.34;

    const fbLP = ctx.createBiquadFilter(); fbLP.type = 'lowpass'; fbLP.frequency.value = 2100; fbLP.Q.value = 0.65;
    const fbHP = ctx.createBiquadFilter(); fbHP.type = 'highpass'; fbHP.frequency.value = 210; fbHP.Q.value = 0.65;

    const fbL = ctx.createGain(); fbL.gain.value = 0.42;
    const fbR = ctx.createGain(); fbR.gain.value = 0.42;
    const dWet = ctx.createGain(); dWet.gain.value = 0.22;

    // Subtle tape wow/flutter drift LFO
    const driftLfo = ctx.createOscillator(); driftLfo.type = 'sine'; driftLfo.frequency.value = 0.42;
    const driftG = ctx.createGain(); driftG.gain.value = 0.0018;
    driftLfo.connect(driftG);
    driftG.connect(dL.delayTime);
    driftG.connect(dR.delayTime);
    driftLfo.start();

    const dMerge = ctx.createChannelMerger(2);

    // Ping-pong topology: sendHP -> dL -> fbLP -> fbHP -> fbL -> dR -> fbR -> dL
    // در حالت Freeze ورودی تازه به حلقهٔ دیلی بسته می‌شود
    const freezeGate = ctx.createGain();
    input.connect(sendHP);
    drumSend.connect(sendHP);

    sendHP.connect(freezeGate); freezeGate.connect(dL);
    dL.connect(fbLP); fbLP.connect(fbHP);
    fbHP.connect(fbL); fbL.connect(dR);
    dR.connect(fbR); fbR.connect(dL);

    dL.connect(dMerge, 0, 0);
    dR.connect(dMerge, 0, 1);
    dMerge.connect(dWet);
    dWet.connect(dest);

    // --- Abyssal Dark Reverb with Pre-Delay ---
    const preDelay = ctx.createDelay(0.25); preDelay.delayTime.value = 0.028;
    const rev = ctx.createConvolver(); rev.buffer = makeDarkIR(ctx);
    const revWet = ctx.createGain(); revWet.gain.value = 0.24;
    const revLP = ctx.createBiquadFilter(); revLP.type = 'lowpass'; revLP.frequency.value = 4800;

    sendHP.connect(preDelay);
    preDelay.connect(rev);
    rev.connect(revLP);
    revLP.connect(revWet);
    revWet.connect(dest);

    let frozen = false;

    function update(opts) {
      const { v, bpm, gravity, fx, delayDiv = '3/16', freeze = false, t = ctx.currentTime } = opts;
      frozen = !!freeze;
      const divObj = DIVS.find(d => d.id === delayDiv) || DIVS[1];
      const baseDt = Math.max(0.06, Math.min(1.85, (60 / bpm) * divObj.mult));

      dL.delayTime.setTargetAtTime(baseDt, t, 0.09);
      dR.delayTime.setTargetAtTime(baseDt * 1.0, t, 0.09);

      // Tape drift increases gently in AntiGravity space
      const driftAmt = 0.0008 + v.space.z * 0.0032 + (gravity > 0 ? gravity * 0.0018 : 0);
      driftG.gain.setTargetAtTime(driftAmt, t, 0.08);

      const washBoost = fx.wash ? 0.62 : 0;
      const gSpace = gravity > 0 ? gravity * 0.44 : -Math.abs(gravity) * 0.16;

      freezeGate.gain.setTargetAtTime(frozen ? 0 : 1, t, 0.02);
      fbLP.Q.setTargetAtTime(frozen ? -3 : 0.65, t, 0.02);
      fbHP.Q.setTargetAtTime(frozen ? -3 : 0.65, t, 0.02);
      const fbVal = frozen ? 0.995 : Math.max(0.08, Math.min(0.86, 0.18 + v.space.z * 0.64 + (fx.wash ? 0.16 : 0)));
      fbL.gain.setTargetAtTime(fbVal, t, 0.05);
      fbR.gain.setTargetAtTime(fbVal, t, 0.05);

      const dampFreq = frozen ? 7500 : (1100 + v.space.x * 2800 + (gravity > 0 ? gravity * 1800 : 0));
      fbLP.frequency.setTargetAtTime(Math.min(7500, Math.max(450, dampFreq)), t, 0.06);

      dWet.gain.setTargetAtTime(Math.max(0.0, Math.min(0.88, v.space.y * 0.68 + gSpace * 0.42 + washBoost * 0.42)), t, 0.05);
      revWet.gain.setTargetAtTime(Math.max(0.02, Math.min(0.95, v.space.x * 0.74 + gSpace + washBoost)), t, 0.06);
      revLP.frequency.setTargetAtTime(Math.min(9500, 2200 + v.space.x * 4200 + (gravity > 0 ? gravity * 2200 : 0)), t, 0.06);

      drumSend.gain.setTargetAtTime(Math.max(0, Math.min(0.9, v.flow.z * 0.65 + (gravity > 0 ? gravity * 0.25 : 0))), t, 0.05);
    }

    return { input, drumSend, update, DIVS };
  }

  return { create, DIVS };
})();
