'use strict';
/* SP-VOX — Pure DSP Carrier Synth Core v2 (v7.1 M3)
   8-voice PolyBLEP (2 osc: detune/FM/sync/fixed, PWM, unison 1–3, glide, mono legato),
   TPT SVF (cutoff/res/filtEnv/keyTrack), ADSR, deterministic seeded white/pink noise + tone,
   a-rate cutoff/res/fmAmt/pw/noise/pitchBend.
   Zero Web Audio / DOM dependencies. */

(function (root) {
  const MAX_VOICES = 8;
  const MAX_UNI = 3;
  const ENV_OFF = 0, ENV_ATK = 1, ENV_DEC = 2, ENV_SUS = 3, ENV_REL = 4;

  function clamp(v, lo, hi) {
    if (!Number.isFinite(v)) return lo;
    return v < lo ? lo : v > hi ? hi : v;
  }

  function blep(t, dt) {
    if (dt <= 0) return 0;
    if (t < dt) { const u = t / dt; return 2 * u - u * u - 1; }
    if (t > 1 - dt) { const u2 = (t - 1) / dt; return u2 * u2 + 2 * u2 + 1; }
    return 0;
  }

  function waveAt(w, x, inc, pw) {
    if (w === 0) return 2 * x - 1 - blep(x, inc); // saw
    if (w === 1) return (x < 0.5 ? 1 : -1) + blep(x, inc) - blep((x + 0.5) % 1, inc); // square
    if (w === 2) {
      const p = clamp(pw, 0.05, 0.95);
      return (x < p ? 1 : -1) + blep(x, inc) - blep((x + (1 - p)) % 1, inc); // PWM pulse
    }
    return x < 0.5 ? 4 * x - 1 : 3 - 4 * x; // triangle
  }

  function createCarrier(sampleRate, options) {
    const sr = Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 48000;
    const nyq = sr * 0.45;
    const opts = options || {};

    // Parameters
    let wave = clamp(Math.round(opts.wave || 0), 0, 3);
    let pitchSemis = clamp(opts.pitchSemis || 0, -24, 24);
    let detuneCents = clamp(opts.detune !== undefined ? opts.detune : 12, 0, 50);
    let osc2Mode = clamp(Math.round(opts.osc2Mode || 0), 0, 3); // 0=detune, 1=fm, 2=sync, 3=fixed
    let osc2Ratio = clamp(opts.osc2Ratio !== undefined ? opts.osc2Ratio : 0.5, 0.25, 8000);
    let fmAmt = clamp(opts.fmAmt || 0, 0, 1);
    let pw = clamp(opts.pw !== undefined ? opts.pw : 0.25, 0.05, 0.95);
    let unison = clamp(Math.round(opts.unison || 1), 1, MAX_UNI);
    let uniSpread = clamp(opts.uniSpread !== undefined ? opts.uniSpread : 0.3, 0, 1);
    let glideMs = clamp(opts.glideMs || 0, 0, 500);
    let mono = !!opts.mono;

    let cutoff = clamp(opts.cutoff !== undefined ? opts.cutoff : 18000, 20, 18000);
    let res = clamp(opts.res || 0, 0, 0.95);
    let filtEnv = clamp(opts.filtEnv || 0, -1, 1);
    let keyTrack = clamp(opts.keyTrack !== undefined ? opts.keyTrack : 0.5, 0, 1);

    let aMs = clamp(opts.aMs !== undefined ? opts.aMs : 12, 0.5, 2000);
    let dMs = clamp(opts.dMs !== undefined ? opts.dMs : 200, 5, 3000);
    let sus = clamp(opts.sus !== undefined ? opts.sus : 1, 0, 1);
    let rMs = clamp(opts.rMs !== undefined ? opts.rMs : (opts.release !== undefined ? opts.release * 1000 : 220), 10, 4000);

    let noiseLevel = clamp(opts.noise !== undefined ? opts.noise : 0.08, 0, 1);
    let pink = !!opts.pink;
    let noiseTone = clamp(opts.noiseTone || 0, -1, 1);
    let pitchBend = clamp(opts.pitchBend || 0, -24, 24);

    // Deterministic LCG seeded from p.seed
    let seed = (opts.seed !== undefined ? opts.seed : 12345) >>> 0;
    let rngState = seed || 1;
    let b0 = 0, b1 = 0, b2 = 0; // 3-pole pinking state
    let ntLp = 0; // noise tone LP state

    // Voice pool (pre-allocated)
    let ageCounter = 0;
    const monoStack = [];
    const customPans = new Float32Array(MAX_VOICES);
    let hasCustomPans = false;
    const notePans = new Float32Array(128).fill(NaN); // app sends {note: pan}
    const voices = [];
    for (let i = 0; i < MAX_VOICES; i++) {
      voices.push({
        active: false,
        note: -1,
        curNote: 60,
        targetNote: 60,
        vel: 0,
        age: 0,
        stage: ENV_OFF,
        env: 0,
        ph1: new Float64Array(MAX_UNI),
        ph2: new Float64Array(MAX_UNI),
        // TPT SVF state per voice
        ic1eq: 0,
        ic2eq: 0,
        pan: 0
      });
    }

    function nextNoise() {
      rngState = (Math.imul(1664525, rngState) + 1013904223) >>> 0;
      const white = (rngState / 4294967296) * 2 - 1;
      let n = white;
      if (pink) {
        b0 = 0.99765 * b0 + white * 0.0990460;
        b1 = 0.96300 * b1 + white * 0.2965164;
        b2 = 0.57000 * b2 + white * 1.0526913;
        n = (b0 + b1 + b2 + white * 0.1848) * 0.25;
      }
      if (noiseTone !== 0) {
        const cut = noiseTone < 0 ? 0.08 + (1 + noiseTone) * 0.4 : 0.25;
        ntLp += (n - ntLp) * cut;
        n = noiseTone < 0 ? ntLp : (n - ntLp) * (0.4 + noiseTone * 0.8);
      }
      return n;
    }

    function triggerVoice(v, note, vel, legato) {
      v.active = true;
      v.note = note;
      v.targetNote = note;
      v.vel = clamp(vel !== undefined ? vel : 0.8, 0.05, 1);
      v.age = ++ageCounter;
      if (!legato) {
        v.curNote = glideMs > 0 && v.stage !== ENV_OFF ? v.curNote : note;
        v.stage = ENV_ATK;
      } else if (v.stage === ENV_OFF || v.stage === ENV_REL) {
        v.stage = ENV_ATK;
      }
    }

    function findVoiceForNoteOn(note) {
      if (mono) return voices[0];
      for (let i = 0; i < MAX_VOICES; i++) if (voices[i].active && voices[i].note === note) return voices[i];
      for (let i = 0; i < MAX_VOICES; i++) if (!voices[i].active) return voices[i];
      // Voice stealing: oldest / quietest
      let best = voices[0];
      for (let i = 1; i < MAX_VOICES; i++) {
        if (voices[i].age < best.age) best = voices[i];
      }
      return best;
    }

    function noteOn(note, vel = 0.8) {
      const n = clamp(Math.round(note), 0, 127);
      if (mono) {
        const already = monoStack.indexOf(n);
        if (already >= 0) monoStack.splice(already, 1);
        const legato = monoStack.length > 0;
        monoStack.push(n);
        triggerVoice(voices[0], n, vel, legato);
        return;
      }
      const v = findVoiceForNoteOn(n);
      triggerVoice(v, n, vel, false);
    }

    function noteOff(note) {
      const n = clamp(Math.round(note), 0, 127);
      if (mono) {
        const idx = monoStack.indexOf(n);
        if (idx >= 0) monoStack.splice(idx, 1);
        if (monoStack.length > 0) {
          voices[0].targetNote = monoStack[monoStack.length - 1];
          voices[0].note = voices[0].targetNote;
        } else if (voices[0].active) {
          voices[0].stage = ENV_REL;
        }
        return;
      }
      for (let i = 0; i < MAX_VOICES; i++) {
        const v = voices[i];
        if (v.active && v.note === n && v.stage !== ENV_REL) v.stage = ENV_REL;
      }
    }

    function allNotesOff() {
      monoStack.length = 0;
      for (let i = 0; i < MAX_VOICES; i++) {
        voices[i].active = false;
        voices[i].stage = ENV_OFF;
        voices[i].env = 0;
        voices[i].ic1eq = 0;
        voices[i].ic2eq = 0;
      }
    }

    function setPans(pans) {
      notePans.fill(NaN);
      if (pans && !pans.length) Object.keys(pans).forEach((k) => { if (+k >= 0 && +k < 128) notePans[+k] = clamp(pans[k], -1, 1); });
      if (!pans || !pans.length) { hasCustomPans = false; return; }
      hasCustomPans = true;
      for (let i = 0; i < MAX_VOICES; i++) {
        customPans[i] = clamp(pans[i] !== undefined ? pans[i] : 0, -1, 1);
      }
    }

    function setParams(p) {
      if (!p) return;
      if (p.wave !== undefined) wave = clamp(Math.round(p.wave), 0, 3);
      if (p.pitchSemis !== undefined) pitchSemis = clamp(p.pitchSemis, -24, 24);
      if (p.detune !== undefined) detuneCents = clamp(p.detune, 0, 50);
      if (p.osc2Mode !== undefined) osc2Mode = clamp(Math.round(p.osc2Mode), 0, 3);
      if (p.osc2Ratio !== undefined) osc2Ratio = clamp(p.osc2Ratio, 0.25, 8000);
      if (p.fmAmt !== undefined) fmAmt = clamp(p.fmAmt, 0, 1);
      if (p.pw !== undefined) pw = clamp(p.pw, 0.05, 0.95);
      if (p.unison !== undefined) unison = clamp(Math.round(p.unison), 1, MAX_UNI);
      if (p.uniSpread !== undefined) uniSpread = clamp(p.uniSpread, 0, 1);
      if (p.glideMs !== undefined) glideMs = clamp(p.glideMs, 0, 500);
      if (p.mono !== undefined) mono = !!p.mono;
      if (p.cutoff !== undefined) cutoff = clamp(p.cutoff, 20, 18000);
      if (p.res !== undefined) res = clamp(p.res, 0, 0.95);
      if (p.filtEnv !== undefined) filtEnv = clamp(p.filtEnv, -1, 1);
      if (p.keyTrack !== undefined) keyTrack = clamp(p.keyTrack, 0, 1);
      if (p.aMs !== undefined) aMs = clamp(p.aMs, 0.5, 2000);
      if (p.dMs !== undefined) dMs = clamp(p.dMs, 5, 3000);
      if (p.sus !== undefined) sus = clamp(p.sus, 0, 1);
      if (p.rMs !== undefined) rMs = clamp(p.rMs, 10, 4000);
      else if (p.release !== undefined) rMs = clamp(p.release * 1000, 10, 4000);
      if (p.noise !== undefined) noiseLevel = clamp(p.noise, 0, 1);
      if (p.pink !== undefined) pink = !!p.pink;
      if (p.noiseTone !== undefined) noiseTone = clamp(p.noiseTone, -1, 1);
      if (p.pitchBend !== undefined) pitchBend = clamp(p.pitchBend, -24, 24);
      if (p.seed !== undefined && (p.seed >>> 0) !== seed) {
        seed = (p.seed >>> 0) || 1;
        rngState = seed;
        b0 = b1 = b2 = ntLp = 0;
      }
    }

    function processBlock(outL, outR, len, aRate) {
      const n = len !== undefined ? len : outL.length;
      const arCut = aRate && aRate.cutoff && aRate.cutoff.length >= n ? aRate.cutoff : null;
      const arRes = aRate && aRate.res && aRate.res.length >= n ? aRate.res : null;
      const arFm = aRate && aRate.fmAmt && aRate.fmAmt.length >= n ? aRate.fmAmt : null;
      const arPw = aRate && aRate.pw && aRate.pw.length >= n ? aRate.pw : null;
      const arNoise = aRate && aRate.noise && aRate.noise.length >= n ? aRate.noise : null;
      const arBend = aRate && aRate.pitchBend && aRate.pitchBend.length >= n ? aRate.pitchBend : null;

      const atkRate = 1 / Math.max(1, sr * (aMs * 0.001));
      const decCoeff = Math.exp(-1 / Math.max(1, sr * (dMs * 0.001) * 0.25));
      const relCoeff = Math.exp(-1 / Math.max(1, sr * (rMs * 0.001) * 0.2));
      const glideAlpha = glideMs > 0.1 ? 1 - Math.exp(-1 / Math.max(1, sr * (glideMs * 0.001) * 0.35)) : 1;
      const uniCount = unison;
      const uniGain = 1 / Math.sqrt(uniCount);
      const detRatio = Math.pow(2, detuneCents / 1200);
      const mode = osc2Mode;
      const ratio2 = mode === 3 ? clamp(osc2Ratio, 20, 8000) : clamp(osc2Ratio, 0.25, 8);
      const wType = wave;
      const fEnvOct = filtEnv * 4;
      const kt = keyTrack;

      const maxV = mono ? 1 : MAX_VOICES;

      for (let s = 0; s < n; s++) {
        const cutNow = arCut ? clamp(arCut[s], 20, 18000) : cutoff;
        const resNow = arRes ? clamp(arRes[s], 0, 0.95) : res;
        const fmNow = arFm ? clamp(arFm[s], 0, 1) : fmAmt;
        const pwNow = arPw ? clamp(arPw[s], 0.05, 0.95) : pw;
        const noiseNow = arNoise ? clamp(arNoise[s], 0, 1) : noiseLevel;
        const bendNow = arBend ? clamp(arBend[s], -24, 24) : pitchBend;
        const noiseSample = noiseNow > 0.0001 ? nextNoise() * noiseNow * 0.35 : 0;

        let sumL = 0, sumR = 0;
        let activeCount = 0;

        for (let vi = 0; vi < maxV; vi++) {
          const v = voices[vi];
          if (!v.active || v.stage === ENV_OFF) continue;
          activeCount++;

          // ADSR update
          if (v.stage === ENV_ATK) {
            v.env += atkRate;
            if (v.env >= 1) { v.env = 1; v.stage = ENV_DEC; }
          } else if (v.stage === ENV_DEC) {
            v.env = sus + (v.env - sus) * decCoeff;
            if (Math.abs(v.env - sus) < 1e-4) { v.env = sus; v.stage = ENV_SUS; }
          } else if (v.stage === ENV_REL) {
            v.env *= relCoeff;
            if (v.env < 1e-4) { v.env = 0; v.stage = ENV_OFF; v.active = false; continue; }
          }

          // Glide
          if (glideAlpha >= 1) v.curNote = v.targetNote;
          else v.curNote += (v.targetNote - v.curNote) * glideAlpha;

          const baseHz = 440 * Math.pow(2, (v.curNote + pitchSemis + bendNow - 69) / 12);
          let vL = 0, vR = 0;

          for (let u = 0; u < uniCount; u++) {
            const uOff = uniCount === 1 ? 0 : (u / (uniCount - 1)) * 2 - 1; // -1..+1
            const uDet = uOff * uniSpread * 0.012; // ~±20 cents spread
            const f1 = baseHz * (1 + uDet);
            const inc1 = clamp(f1 / sr, 1e-6, 0.45);
            const f2 = mode === 3 ? ratio2 * (1 + uDet) : (mode === 0 ? f1 * detRatio : f1 * ratio2);
            const inc2 = clamp(f2 / sr, 1e-6, 0.45);

            let p1 = v.ph1[u];
            let p2 = v.ph2[u];
            const prevP2 = p2;
            p2 += inc2;
            const wrapped2 = p2 >= 1;
            if (wrapped2) p2 -= 1;

            let osc2 = waveAt(wType, p2, inc2, pwNow);
            if (mode === 2 && wrapped2) p1 = 0; // hard sync reset

            let sig;
            if (mode === 1) {
              const modPh = (p1 + osc2 * fmNow * 0.25 + 10) % 1;
              sig = Math.sin(modPh * 2 * Math.PI);
              p1 += inc1;
              if (p1 >= 1) p1 -= 1;
            } else {
              const osc1 = waveAt(wType, p1, inc1, pwNow);
              sig = mode === 2 ? osc1 : 0.6 * osc1 + 0.4 * osc2;
              p1 += inc1;
              if (p1 >= 1) p1 -= 1;
            }

            v.ph1[u] = p1;
            v.ph2[u] = p2;

            const uPan = uniCount === 1 ? 0 : uOff * uniSpread * 0.7;
            const byNote = notePans[v.note];
            const pan = byNote === byNote ? clamp(byNote + uPan * 0.5, -1, 1) : (hasCustomPans ? clamp(customPans[vi] + uPan * 0.5, -1, 1) : uPan);
            const ang = (pan + 1) * Math.PI * 0.25;
            vL += sig * Math.cos(ang);
            vR += sig * Math.sin(ang);
          }

          // TPT SVF (Cytomic) lowpass
          const envOct = fEnvOct * v.env + kt * ((v.curNote - 60) / 12);
          const fc = clamp(cutNow * Math.pow(2, envOct), 20, nyq);
          const g = Math.tan((Math.PI * fc) / sr);
          const k = 2 - 2 * resNow; // res=0.95 -> k=0.10 (safe, resonant)
          const a1 = 1 / (1 + g * (g + k));
          const a2 = g * a1;
          const a3 = g * a2;

          const xMono = ((vL + vR) * 0.5) * uniGain;
          const v3 = xMono - v.ic2eq;
          const v1 = a1 * v.ic1eq + a2 * v3;
          const v2 = v.ic2eq + a2 * v.ic1eq + a3 * v3;
          v.ic1eq = 2 * v1 - v.ic1eq;
          v.ic2eq = 2 * v2 - v.ic2eq;
          if (!Number.isFinite(v.ic1eq) || Math.abs(v.ic1eq) > 1e4) v.ic1eq = 0;
          if (!Number.isFinite(v.ic2eq) || Math.abs(v.ic2eq) > 1e4) v.ic2eq = 0;

          // Blend filtered magnitude back across stereo pan
          const scale = Math.abs(xMono) > 1e-6 ? clamp(v2 / xMono, -4, 4) : 1;
          const amp = v.env * v.vel * uniGain * 0.35;
          sumL += vL * scale * amp;
          sumR += vR * scale * amp;
        }

        const outSampleL = sumL + (activeCount > 0 ? noiseSample : 0);
        const outSampleR = sumR + (activeCount > 0 ? noiseSample : 0);
        outL[s] = Number.isFinite(outSampleL) ? clamp(outSampleL, -1.5, 1.5) : 0;
        if (outR && outR !== outL) outR[s] = Number.isFinite(outSampleR) ? clamp(outSampleR, -1.5, 1.5) : 0;
      }
    }

    return {
      noteOn,
      noteOff,
      allNotesOff,
      setPans,
      setParams,
      processBlock,
      getActiveCount: () => voices.reduce((acc, v) => acc + (v.active ? 1 : 0), 0),
      getVoiceEnv: (i) => (voices[i] ? voices[i].env : 0),
      getVoiceStage: (i) => (voices[i] ? voices[i].stage : ENV_OFF),
      MAX_VOICES,
      MAX_UNI
    };
  }

  const CarrierCore = { createCarrier, MAX_VOICES, MAX_UNI, ENV_OFF, ENV_ATK, ENV_DEC, ENV_SUS, ENV_REL };
  root.CarrierCore = CarrierCore;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CarrierCore;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
