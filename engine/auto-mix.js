/* Copied from thechurchofzacidriver/sp-gravity | path: engine/auto-mix.js | source: sp-gravity-main.zip */
'use strict';
/* SP-GRAVITY — Invisible Smart Auto-Mix & Mastering Engine
   Keeps sub mono (<110Hz), carves dynamic kick-bass pocket (75Hz),
   adds psychoacoustic sub harmonics, soft bus glue & -1dBTP safety ceiling. */
window.SP_AUTOMIX = (() => {
  function create(ctx, opts = {}) {
    const bassIn = ctx.createGain();
    const drumIn = ctx.createGain();
    const fxIn = ctx.createGain();

    // Dynamic kick-bass pocket (75Hz surgical dip fired on kick transient)
    const pocket = ctx.createBiquadFilter();
    pocket.type = 'peaking';
    pocket.frequency.value = 75;
    pocket.Q.value = 2.0;
    pocket.gain.value = 0;

    // Parallel psychoacoustic sub-harmonic translator (helps small speakers hear sub)
    const subBP = ctx.createBiquadFilter();
    subBP.type = 'bandpass';
    subBP.frequency.value = 84;
    subBP.Q.value = 1.1;
    const subShaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i * 2) / 256 - 1;
      curve[i] = Math.tanh(x * 3.2);
    }
    subShaper.curve = curve;
    const subHP = ctx.createBiquadFilter();
    subHP.type = 'highpass';
    subHP.frequency.value = 128;
    const subTransGain = ctx.createGain();
    subTransGain.gain.value = 0.24;

    // Sidechain duck node on bass bus
    const duck = ctx.createGain();
    duck.gain.value = 1.0;

    // Master EQ tilt + sweep filters
    const masterHP = ctx.createBiquadFilter();
    masterHP.type = 'highpass';
    masterHP.frequency.value = 24;
    masterHP.Q.value = 0.7;

    const masterLP = ctx.createBiquadFilter();
    masterLP.type = 'lowpass';
    masterLP.frequency.value = 18500;
    masterLP.Q.value = 0.75;

    // Warm sub lift (55Hz) + gentle air shelf (4.2kHz)
    const subLift = ctx.createBiquadFilter();
    subLift.type = 'peaking';
    subLift.frequency.value = 55;
    subLift.Q.value = 1.2;
    subLift.gain.value = 1.5;

    const airLift = ctx.createBiquadFilter();
    airLift.type = 'highshelf';
    airLift.frequency.value = 4200;
    airLift.gain.value = 0.8;

    // True Mid/Side Sub Mono Maker (collapses Side below 110Hz so club subs stay razor tight)
    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    const mL = ctx.createGain(); mL.gain.value = 0.5;
    const mR = ctx.createGain(); mR.gain.value = 0.5;
    const sL = ctx.createGain(); sL.gain.value = 0.5;
    const sR = ctx.createGain(); sR.gain.value = -0.5;
    const mSum = ctx.createGain();
    const sSum = ctx.createGain();
    const sHP = ctx.createBiquadFilter();
    sHP.type = 'highpass';
    sHP.frequency.value = 110;
    sHP.Q.value = 0.707;
    const sInv = ctx.createGain(); sInv.gain.value = -1;

    // Gentle bus glue + safety limiter (-1 dBTP style)
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -14;
    glue.knee.value = 14;
    glue.ratio.value = 2.6;
    glue.attack.value = 0.018;
    glue.release.value = 0.16;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2.2;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.09;

    const masterOut = ctx.createGain();
    masterOut.gain.value = opts.masterVol ?? 0.82;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.78;

    // Wire bass path
    bassIn.connect(pocket);
    pocket.connect(duck);
    bassIn.connect(subBP);
    subBP.connect(subShaper);
    subShaper.connect(subHP);
    subHP.connect(subTransGain);
    subTransGain.connect(duck);

    // Sum buses -> EQ -> Master Sweep -> M/S Mono Maker -> Glue -> Limiter -> Out
    const mixSum = ctx.createGain();
    duck.connect(mixSum);
    drumIn.connect(mixSum);
    fxIn.connect(mixSum);

    mixSum.connect(subLift);
    subLift.connect(airLift);
    airLift.connect(masterHP);
    masterHP.connect(masterLP);

    masterLP.connect(splitter);
    splitter.connect(mL, 0); splitter.connect(mR, 1);
    mL.connect(mSum); mR.connect(mSum);
    splitter.connect(sL, 0); splitter.connect(sR, 1);
    sL.connect(sSum); sR.connect(sSum);
    sSum.connect(sHP); sHP.connect(sInv);
    mSum.connect(merger, 0, 0); sHP.connect(merger, 0, 0);
    mSum.connect(merger, 0, 1); sInv.connect(merger, 0, 1);

    // مسیر «سیاه‌چاله»: فیلتر کل میکس
    const holeLP = ctx.createBiquadFilter();
    holeLP.type = 'lowpass'; holeLP.frequency.value = 20000; holeLP.Q.value = 0.7;
    merger.connect(holeLP);
    holeLP.connect(glue);
    glue.connect(limiter);
    limiter.connect(masterOut);
    // سقف نرم پس از ولوم: ولوم ۱۲۰٪ دیگر کلیپ دیجیتال نمی‌سازد
    const ceiling = ctx.createWaveShaper();
    const cc = new Float32Array(2049);
    for (let i = 0; i < cc.length; i++) {
      const x = i / 1024 - 1, m = Math.abs(x);
      cc[i] = Math.sign(x) * (m < 0.8 ? m : 0.8 + 0.17 * Math.tanh((m - 0.8) / 0.17));
    }
    ceiling.curve = cc;
    masterOut.connect(ceiling);
    ceiling.connect(analyser);
    analyser.connect(opts.dest || ctx.destination);

    function triggerKickPocket(time, punch = 0.8, pumpDepth = 0.5) {
      pocket.gain.cancelScheduledValues(time);
      pocket.gain.setValueAtTime(-8.5 * punch, time);
      pocket.gain.linearRampToValueAtTime(0, time + 0.14);

      if (pumpDepth > 0.04) {
        duck.gain.cancelScheduledValues(time);
        duck.gain.setValueAtTime(Math.max(0.12, 1 - pumpDepth * 0.82), time);
        duck.gain.exponentialRampToValueAtTime(1.0, time + 0.16 + pumpDepth * 0.18);
      }
    }

    function setSweep(val01, dropActive, washActive, t) {
      if (dropActive) {
        masterLP.frequency.setTargetAtTime(240, t, 0.04);
        masterHP.frequency.setTargetAtTime(24, t, 0.04);
      } else if (washActive) {
        masterLP.frequency.setTargetAtTime(1850, t, 0.07);
        masterHP.frequency.setTargetAtTime(210, t, 0.07);
      } else if (val01 < 0.48) {
        masterLP.frequency.setTargetAtTime(Math.min(18500, 140 * Math.pow(125, val01 / 0.48)), t, 0.03);
        masterHP.frequency.setTargetAtTime(24, t, 0.03);
      } else if (val01 > 0.52) {
        masterLP.frequency.setTargetAtTime(18500, t, 0.03);
        masterHP.frequency.setTargetAtTime(Math.min(2400, 24 * Math.pow(90, (val01 - 0.52) / 0.48)), t, 0.03);
      } else {
        masterLP.frequency.setTargetAtTime(18500, t, 0.03);
        masterHP.frequency.setTargetAtTime(24, t, 0.03);
      }
    }

    return {
      bassIn, drumIn, fxIn, subLift, airLift, subTransGain, sHP, masterOut, analyser,
      holeLP, glue, output: ceiling,
      triggerKickPocket, setSweep
    };
  }
  return { create };
})();
