'use strict';
/* SP-VOX — Pure DSP Channel Vocoder Core (v7.1 M1)
   Features: 16/24/32 log-spaced bands (pre-allocated to 32), dynamic minFreq/maxFreq/qScale,
   bandLevels[32] trim, dynDepth (0..2 expansion), envTilt (-1..1), bandOffset (-8..8),
   UV detector v2 (ZCR + HF ratio + spectral flux with hysteresis), hfMode (0/1/2), sibExc,
   Freeze, tunable unvoiced HP, gate/comp dynamics, log-freq adoptFrom v2.
   Zero Web Audio / DOM dependencies. */

(function (root) {
  const MAX_BANDS = 32;
  const MIN_FREQ = 100;
  const MAX_FREQ = 8000;
  const DENORMAL_GUARD = 1e-20;
  const EPS = 1e-9;

  function clamp(v, lo, hi) {
    if (!Number.isFinite(v)) return lo;
    return v < lo ? lo : v > hi ? hi : v;
  }

  function sanitize(x) {
    if (!Number.isFinite(x)) return 0;
    return Math.abs(x) < DENORMAL_GUARD ? 0 : x;
  }

  function computeBandCenters(numBands, minFreq, maxFreq, target) {
    const centers = target || new Float32Array(numBands);
    const lo = clamp(minFreq || MIN_FREQ, 40, 2000);
    const hi = Math.max(lo * 1.25, maxFreq || MAX_FREQ);
    const ratio = hi / lo;
    if (numBands <= 1) {
      centers[0] = Math.sqrt(lo * hi);
      return centers;
    }
    for (let i = 0; i < numBands; i++) {
      centers[i] = lo * Math.pow(ratio, i / (numBands - 1));
    }
    return centers;
  }

  /* Exact M1 dynDepth gain curve (OVox-style Voice Dynamics expansion):
     e = min(env, 1)
     d <= 1: g = 1 + (e - 1) * d
     d >  1: g = e * (1 + (e - 1) * (d - 1))  [at d = 2, g = e^2]
     If env > 1: g += (env - 1)  [linear pass-through above unity, continuous at env = 1] */
  function calcDynGain(envVal, d) {
    const ev = envVal > 0 ? envVal : 0;
    const e = ev < 1 ? ev : 1;
    let g = d <= 1 ? 1 + (e - 1) * d : e * (1 + (e - 1) * (d - 1));
    if (ev > 1) g += (ev - 1);
    return g;
  }

  /* RBJ Audio EQ Cookbook constant-0-dB-peak bandpass biquad coefficients */
  function setBandpassCoeffs(b0Arr, b1Arr, b2Arr, a1Arr, a2Arr, idx, freq, Q, sr) {
    const nyq = sr * 0.45;
    const fc = clamp(freq, 40, nyq);
    const q = clamp(Q, 0.5, 24);
    const w0 = (2 * Math.PI * fc) / sr;
    const sinW = Math.sin(w0);
    const cosW = Math.cos(w0);
    const alpha = sinW / (2 * q);
    const a0Inv = 1 / (1 + alpha);
    b0Arr[idx] = alpha * a0Inv;
    b1Arr[idx] = 0;
    b2Arr[idx] = -alpha * a0Inv;
    a1Arr[idx] = -2 * cosW * a0Inv;
    a2Arr[idx] = (1 - alpha) * a0Inv;
  }

  /* RBJ highpass biquad coefficients for the unvoiced consonant path */
  function makeHighpassCoeffs(freq, Q, sr, target) {
    const fc = clamp(freq, 1500, sr * 0.45);
    const q = clamp(Q, 0.5, 4);
    const w0 = (2 * Math.PI * fc) / sr;
    const sinW = Math.sin(w0);
    const cosW = Math.cos(w0);
    const alpha = sinW / (2 * q);
    const a0Inv = 1 / (1 + alpha);
    const out = target || { b0: 0, b1: 0, b2: 0, a1: 0, a2: 0 };
    out.b0 = ((1 + cosW) * 0.5) * a0Inv;
    out.b1 = -(1 + cosW) * a0Inv;
    out.b2 = ((1 + cosW) * 0.5) * a0Inv;
    out.a1 = -2 * cosW * a0Inv;
    out.a2 = (1 - alpha) * a0Inv;
    return out;
  }

  function createVocoder(sampleRate, options) {
    const sr = Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 48000;
    const opts = options || {};
    const numBands = clamp(Math.round(opts.numBands || 16), 8, MAX_BANDS);
    const nyq = sr * 0.45;

    let minFreq = clamp(opts.minFreq !== undefined ? opts.minFreq : MIN_FREQ, 40, 500);
    let maxFreq = clamp(opts.maxFreq !== undefined ? opts.maxFreq : MAX_FREQ, 2000, nyq);
    let qScale = clamp(opts.qScale !== undefined ? opts.qScale : 1.0, 0.5, 2.5);
    let baseQ = 6.0;

    // Pre-allocated to MAX_BANDS (32) — zero allocation during processing or coeff updates
    const centersAll = new Float32Array(MAX_BANDS);
    const centers = centersAll.subarray(0, numBands);

    const anB0 = new Float32Array(MAX_BANDS);
    const anB1 = new Float32Array(MAX_BANDS);
    const anB2 = new Float32Array(MAX_BANDS);
    const anA1 = new Float32Array(MAX_BANDS);
    const anA2 = new Float32Array(MAX_BANDS);

    const syB0 = new Float32Array(MAX_BANDS);
    const syB1 = new Float32Array(MAX_BANDS);
    const syB2 = new Float32Array(MAX_BANDS);
    const syA1 = new Float32Array(MAX_BANDS);
    const syA2 = new Float32Array(MAX_BANDS);

    const an1Z1 = new Float32Array(MAX_BANDS);
    const an1Z2 = new Float32Array(MAX_BANDS);
    const an2Z1 = new Float32Array(MAX_BANDS);
    const an2Z2 = new Float32Array(MAX_BANDS);

    const sy1Z1 = new Float32Array(MAX_BANDS);
    const sy1Z2 = new Float32Array(MAX_BANDS);
    const sy2Z1 = new Float32Array(MAX_BANDS);
    const sy2Z2 = new Float32Array(MAX_BANDS);

    const ry1Z1 = new Float32Array(MAX_BANDS);
    const ry1Z2 = new Float32Array(MAX_BANDS);
    const ry2Z1 = new Float32Array(MAX_BANDS);
    const ry2Z2 = new Float32Array(MAX_BANDS);

    // Scratch arrays for per-sample synthesis output (supports bandOffset without double-running edge biquads)
    const syOutL = new Float32Array(MAX_BANDS);
    const syOutR = new Float32Array(MAX_BANDS);

    const envAll = new Float32Array(MAX_BANDS);
    const env = envAll.subarray(0, numBands);
    const meterAll = new Float32Array(MAX_BANDS);
    const meter = meterAll.subarray(0, numBands);
    const bandLevels = new Float32Array(MAX_BANDS);
    bandLevels.fill(1.0);

    // Per-band envelope attack/release coefficients (pre-allocated for envTilt)
    const atkC = new Float32Array(MAX_BANDS);
    const atkM = new Float32Array(MAX_BANDS);
    const relC = new Float32Array(MAX_BANDS);
    const relM = new Float32Array(MAX_BANDS);

    // Unvoiced consonant highpass (default 5 kHz, tunable 2.5 kHz - 7.5 kHz)
    let unvoicedFreq = clamp(opts.unvoicedFreq !== undefined ? opts.unvoicedFreq : 5000, 2500, Math.min(7500, sr * 0.42));
    const unv = makeHighpassCoeffs(unvoicedFreq, 0.707, sr);
    let unvZ1 = 0;
    let unvZ2 = 0;

    // Parameters
    let targetFormant = clamp(opts.formantShift !== undefined ? opts.formantShift : 1.0, 0.5, 2.0);
    let currentFormant = targetFormant;
    let lastUpdatedFormant = -1;

    let attackMs = clamp(opts.attackMs !== undefined ? opts.attackMs : 5, 0.5, 80);
    let releaseMs = clamp(opts.releaseMs !== undefined ? opts.releaseMs : 40, 5, 400);
    let envTilt = clamp(opts.envTilt !== undefined ? opts.envTilt : 0, -1, 1);
    let dynDepth = clamp(opts.dynDepth !== undefined ? opts.dynDepth : 1.0, 0, 2.0);
    let sibExc = clamp(opts.sibExc !== undefined ? opts.sibExc : 0, 0, 1);
    let unvoicedLevel = clamp(opts.unvoicedLevel !== undefined ? opts.unvoicedLevel : 0.25, 0, 1.5);
    let outputGain = clamp(opts.makeupGain !== undefined ? opts.makeupGain : 3.2, 0.1, 16);
    let freeze = !!opts.freeze;

    // Port / discrete parameters
    let hfMode = opts.hfMode !== undefined ? clamp(Math.round(opts.hfMode), 0, 2) : 1;
    let bandOffset = opts.bandOffset !== undefined ? clamp(Math.round(opts.bandOffset), -8, 8) : 0;
    let uvZcrTh = clamp(opts.uvZcrTh !== undefined ? opts.uvZcrTh : 0.25, 0.1, 0.6);
    let uvHfTh = clamp(opts.uvHfTh !== undefined ? opts.uvHfTh : 0.35, 0.1, 0.8);
    let uvFluxTh = clamp(opts.uvFluxTh !== undefined ? opts.uvFluxTh : 1.5, 0.5, 4.0);

    // UV detector v2 state (heuristic: ZCR + HF ratio + spectral flux)
    let uvConf = 0;
    let uvHyst = 0;
    let prevRms = 0;
    let prevModSample = 0;
    let uvRawNow = 0;
    const uvTauRel = 0.015; // 15 ms smoothing release
    const uvTauAtk = 0.0025; // fast attack so 5 ms /t/ bursts cross > 0.5

    // Modulator dynamics: gate then compressor, sample-accurate, ahead of analysis.
    let gateDb = -90;
    let compDb = 0;
    const COMP_RATIO = 4;
    let detEnv = 0, gateOpen = true, gateGain = 1, compGain = 1, compMin = 1;
    const coef = (ms) => 1 - Math.exp(-1 / (sr * ms * 0.001));
    const detRel = Math.exp(-1 / (sr * 0.03));
    const gAtk = coef(1.5), gRel = coef(45), cAtk = coef(4), cRel = coef(120);

    function dynamics(x) {
      const a = x < 0 ? -x : x;
      detEnv = a > detEnv ? a : detEnv * detRel;
      if (gateDb > -71.5) {
        const openAt = Math.pow(10, gateDb / 20);
        if (detEnv >= openAt) gateOpen = true;
        else if (detEnv < openAt * 0.63) gateOpen = false;
      } else gateOpen = true;
      const gt = gateOpen ? 1 : 0;
      gateGain += (gt - gateGain) * (gt > gateGain ? gAtk : gRel);
      let target = 1;
      if (compDb < -0.1) {
        const lvl = 20 * Math.log10(detEnv + 1e-9);
        if (lvl > compDb) target = Math.pow(10, -(lvl - compDb) * (1 - 1 / COMP_RATIO) / 20);
      }
      compGain += (target - compGain) * (target < compGain ? cAtk : cRel);
      if (compGain < compMin) compMin = compGain;
      const makeup = compDb < -0.1 ? Math.pow(10, -compDb * (1 - 1 / COMP_RATIO) * 0.5 / 20) : 1;
      return x * gateGain * compGain * makeup;
    }

    const bandScale = (16 / numBands) * 0.95;
    let bankDirty = true;
    let tiltDirty = true;

    function recomputeTilt() {
      for (let i = 0; i < numBands; i++) {
        const logRatio = Math.log2(centers[i] / 1000);
        const scale = envTilt === 0 ? 1 : clamp(Math.pow(2, -envTilt * logRatio), 0.25, 4.0);
        const aMs = Math.max(0.2, attackMs * scale);
        const rMs = Math.max(1.0, releaseMs * scale);
        const aC = Math.exp(-1 / (sr * (aMs * 0.001)));
        const rC = Math.exp(-1 / (sr * (rMs * 0.001)));
        atkC[i] = aC;
        atkM[i] = 1 - aC;
        relC[i] = rC;
        relM[i] = 1 - rC;
      }
      tiltDirty = false;
    }

    function recomputeBank() {
      const hi = Math.max(minFreq * 1.25, Math.min(maxFreq, nyq));
      computeBandCenters(numBands, minFreq, hi, centers);
      const octSpan = Math.log2(hi / minFreq);
      const bandsPerOct = (numBands - 1) / Math.max(0.5, octSpan);
      const rawQ = opts.q !== undefined ? opts.q : (bandsPerOct * 2.1);
      baseQ = clamp(rawQ * qScale, 0.5, 24.0);
      for (let i = 0; i < numBands; i++) {
        setBandpassCoeffs(anB0, anB1, anB2, anA1, anA2, i, centers[i], baseQ, sr);
        setBandpassCoeffs(syB0, syB1, syB2, syA1, syA2, i, centers[i] * currentFormant, baseQ, sr);
      }
      lastUpdatedFormant = currentFormant;
      bankDirty = false;
      tiltDirty = true;
    }

    function updateSynthCoeffs(shift) {
      for (let i = 0; i < numBands; i++) {
        setBandpassCoeffs(syB0, syB1, syB2, syA1, syA2, i, centers[i] * shift, baseQ, sr);
      }
      lastUpdatedFormant = shift;
    }

    recomputeBank();
    recomputeTilt();

    let coeffCountdown = 0;
    const smoothAlpha = 1 - Math.exp(-1 / (sr * 0.018));

    function setParams(p) {
      if (!p) return;
      if (p.formantShift !== undefined) targetFormant = clamp(p.formantShift, 0.5, 2.0);
      if (p.minFreq !== undefined) {
        const mf = clamp(p.minFreq, 40, 500);
        if (Math.abs(mf - minFreq) > 0.5) { minFreq = mf; bankDirty = true; }
      }
      if (p.maxFreq !== undefined) {
        const xf = clamp(p.maxFreq, 2000, nyq);
        if (Math.abs(xf - maxFreq) > 2) { maxFreq = xf; bankDirty = true; }
      }
      if (p.qScale !== undefined) {
        const qs = clamp(p.qScale, 0.5, 2.5);
        if (Math.abs(qs - qScale) > 0.001) { qScale = qs; bankDirty = true; }
      }
      if (p.attackMs !== undefined) {
        const a = clamp(p.attackMs, 0.5, 80);
        if (a !== attackMs) { attackMs = a; tiltDirty = true; }
      }
      if (p.releaseMs !== undefined) {
        const r = clamp(p.releaseMs, 5, 400);
        if (r !== releaseMs) { releaseMs = r; tiltDirty = true; }
      }
      if (p.envTilt !== undefined) {
        const et = clamp(p.envTilt, -1, 1);
        if (Math.abs(et - envTilt) > 0.001) { envTilt = et; tiltDirty = true; }
      }
      if (p.dynDepth !== undefined) dynDepth = clamp(p.dynDepth, 0, 2);
      if (p.sibExc !== undefined) sibExc = clamp(p.sibExc, 0, 1);
      if (p.unvoicedLevel !== undefined) unvoicedLevel = clamp(p.unvoicedLevel, 0, 1.5);
      if (p.unvoicedFreq !== undefined) {
        const uf = clamp(p.unvoicedFreq, 2500, Math.min(7500, sr * 0.42));
        if (Math.abs(uf - unvoicedFreq) > 10) {
          unvoicedFreq = uf;
          makeHighpassCoeffs(unvoicedFreq, 0.707, sr, unv);
        }
      }
      if (p.makeupGain !== undefined) outputGain = clamp(p.makeupGain, 0.1, 16);
      if (p.gateDb !== undefined) gateDb = clamp(p.gateDb, -90, 0);
      if (p.compDb !== undefined) compDb = clamp(p.compDb, -36, 0);
      if (p.freeze !== undefined) freeze = !!p.freeze;
      if (p.hfMode !== undefined) hfMode = clamp(Math.round(p.hfMode), 0, 2);
      if (p.bandOffset !== undefined) bandOffset = clamp(Math.round(p.bandOffset), -8, 8);
      if (p.uvZcrTh !== undefined) uvZcrTh = clamp(p.uvZcrTh, 0.1, 0.6);
      if (p.uvHfTh !== undefined) uvHfTh = clamp(p.uvHfTh, 0.1, 0.8);
      if (p.uvFluxTh !== undefined) uvFluxTh = clamp(p.uvFluxTh, 0.5, 4.0);
      if (p.bandLevels && p.bandLevels.length) {
        const count = Math.min(MAX_BANDS, p.bandLevels.length);
        for (let i = 0; i < count; i++) bandLevels[i] = clamp(p.bandLevels[i], 0, 2);
      }
    }

    function reset() {
      an1Z1.fill(0); an1Z2.fill(0);
      an2Z1.fill(0); an2Z2.fill(0);
      sy1Z1.fill(0); sy1Z2.fill(0);
      sy2Z1.fill(0); sy2Z2.fill(0);
      ry1Z1.fill(0); ry1Z2.fill(0);
      ry2Z1.fill(0); ry2Z2.fill(0);
      syOutL.fill(0); syOutR.fill(0);
      envAll.fill(0); meterAll.fill(0);
      detEnv = 0; gateOpen = true; gateGain = 1; compGain = 1;
      unvZ1 = 0; unvZ2 = 0;
      uvConf = 0; uvHyst = 0; prevRms = 0; prevModSample = 0; uvRawNow = 0;
    }

    /* Zero-allocation block processor.
       Optional aRate object may carry Float32Array(len) views for dynDepth, unvoicedLevel, sibExc, makeupGain. */
    function processBlock(modBuf, carBuf, outBuf, len, carR, outR, aRate) {
      if (bankDirty) recomputeBank();
      if (tiltDirty) recomputeTilt();

      compMin = 1;
      const n = len !== undefined ? len : outBuf.length;
      const isFrozen = freeze;
      const off = bandOffset;
      const mode = hfMode;
      const nb = numBands;
      const nbLast = nb - 1;

      const arDyn = aRate && aRate.dynDepth && aRate.dynDepth.length >= n ? aRate.dynDepth : null;
      const arUnv = aRate && aRate.unvoicedLevel && aRate.unvoicedLevel.length >= n ? aRate.unvoicedLevel : null;
      const arExc = aRate && aRate.sibExc && aRate.sibExc.length >= n ? aRate.sibExc : null;
      const arGain = aRate && aRate.makeupGain && aRate.makeupGain.length >= n ? aRate.makeupGain : null;

      let eTot = 0;
      let eHp = 0;
      let zc = 0;
      const uvB0 = unv.b0, uvB1 = unv.b1, uvB2 = unv.b2, uvA1 = unv.a1, uvA2 = unv.a2;

      for (let s = 0; s < n; s++) {
        if (Math.abs(targetFormant - currentFormant) > 0.0005) {
          currentFormant += (targetFormant - currentFormant) * smoothAlpha;
          if (coeffCountdown <= 0) {
            updateSynthCoeffs(currentFormant);
            coeffCountdown = 32;
          } else {
            coeffCountdown--;
          }
        } else if (Math.abs(currentFormant - lastUpdatedFormant) > 0.0005) {
          currentFormant = targetFormant;
          updateSynthCoeffs(currentFormant);
        }

        const modIn = dynamics(sanitize(modBuf[s]));
        const carIn = sanitize(carBuf[s]);
        const carInR = carR ? sanitize(carR[s]) : 0;

        // Track ZCR and total modulator energy for UV detector v2
        eTot += modIn * modIn;
        if ((modIn >= 0 && prevModSample < 0) || (modIn < 0 && prevModSample >= 0)) zc++;
        prevModSample = modIn;

        // Always run unvoiced HP on modulator when not frozen (feeds UV detector v2 even if hfMode=0)
        let hpOut = 0;
        if (!isFrozen) {
          hpOut = uvB0 * modIn + unvZ1;
          unvZ1 = sanitize(uvB1 * modIn - uvA1 * hpOut + unvZ2);
          unvZ2 = sanitize(uvB2 * modIn - uvA2 * hpOut);
          eHp += hpOut * hpOut;
        }

        // Analysis + Synthesis filterbanks (each band biquad runs exactly once per sample)
        for (let i = 0; i < nb; i++) {
          let bandEnv = envAll[i];

          if (!isFrozen) {
            const ab0 = anB0[i], ab1 = anB1[i], ab2 = anB2[i], aa1 = anA1[i], aa2 = anA2[i];
            const a1Out = ab0 * modIn + an1Z1[i];
            an1Z1[i] = sanitize(ab1 * modIn - aa1 * a1Out + an1Z2[i]);
            an1Z2[i] = sanitize(ab2 * modIn - aa2 * a1Out);

            const a2Out = ab0 * a1Out + an2Z1[i];
            an2Z1[i] = sanitize(ab1 * a1Out - aa1 * a2Out + an2Z2[i]);
            an2Z2[i] = sanitize(ab2 * a1Out - aa2 * a2Out);

            const rect = a2Out < 0 ? -a2Out : a2Out;
            bandEnv = rect > bandEnv
              ? bandEnv * atkC[i] + rect * atkM[i]
              : bandEnv * relC[i] + rect * relM[i];
            bandEnv = sanitize(bandEnv);
            envAll[i] = bandEnv;
          }

          const sb0 = syB0[i], sb1 = syB1[i], sb2 = syB2[i], sa1 = syA1[i], sa2 = syA2[i];
          const s1Out = sb0 * carIn + sy1Z1[i];
          sy1Z1[i] = sanitize(sb1 * carIn - sa1 * s1Out + sy1Z2[i]);
          sy1Z2[i] = sanitize(sb2 * carIn - sa2 * s1Out);

          const s2Out = sb0 * s1Out + sy2Z1[i];
          sy2Z1[i] = sanitize(sb1 * s1Out - sa1 * s2Out + sy2Z2[i]);
          sy2Z2[i] = sanitize(sb2 * s1Out - sa2 * s2Out);
          syOutL[i] = s2Out;

          if (carR) {
            const r1 = sb0 * carInR + ry1Z1[i];
            ry1Z1[i] = sanitize(sb1 * carInR - sa1 * r1 + ry1Z2[i]);
            ry1Z2[i] = sanitize(sb2 * carInR - sa2 * r1);
            const r2 = sb0 * r1 + ry2Z1[i];
            ry2Z1[i] = sanitize(sb1 * r1 - sa1 * r2 + ry2Z2[i]);
            ry2Z2[i] = sanitize(sb2 * r1 - sa2 * r2);
            syOutR[i] = r2;
          }
        }

        const dNow = arDyn ? clamp(arDyn[s], 0, 2) : dynDepth;
        const uNow = arUnv ? clamp(arUnv[s], 0, 1.5) : unvoicedLevel;
        const excNow = arExc ? clamp(arExc[s], 0, 1) : sibExc;
        const gainNow = (arGain ? clamp(arGain[s], 0.1, 16) : outputGain) * bandScale;

        // Band coupling: envelope i drives synthesis band j = clamp(i + bandOffset, 0, nb - 1)
        // Multiple i may map to the same edge j (energy sums intentionally).
        let sum = 0;
        let sumR = 0;
        for (let i = 0; i < nb; i++) {
          let j = i + off;
          if (j < 0) j = 0;
          else if (j > nbLast) j = nbLast;
          const g = calcDynGain(envAll[i], dNow) * bandLevels[i];
          sum += syOutL[j] * g;
          if (carR) sumR += syOutR[j] * g;
        }

        // Duck carrier during unvoiced consonants when sibExc > 0
        if (excNow > 0.0001 && uvConf > 0.0001) {
          const duck = 1 - excNow * uvConf;
          sum *= duck;
          if (carR) sumR *= duck;
        }

        // hfMode: 0 = off, 1 = switched by uvConf, 2 = direct
        let hfGain = 0;
        if (!isFrozen && uNow > 0.0001) {
          if (mode === 1) hfGain = uNow * uvConf;
          else if (mode === 2) hfGain = uNow;
        }

        const hpTerm = hpOut * hfGain * 0.5;
        const outSample = sum * gainNow + hpTerm;
        outBuf[s] = Number.isFinite(outSample)
          ? (outSample > 1.5 ? 1.5 : outSample < -1.5 ? -1.5 : outSample)
          : 0;
        if (outR) {
          const rs = sumR * gainNow + hpTerm;
          outR[s] = Number.isFinite(rs) ? (rs > 1.5 ? 1.5 : rs < -1.5 ? -1.5 : rs) : 0;
        }
      }

      // UV detector v2 block update (ZCR + HF ratio + spectral flux)
      if (!isFrozen && n > 0) {
        const rms = Math.sqrt(eTot / n);
        const zcr = zc / n;
        const hfRatio = eHp / (eTot + EPS);
        const flux = Math.abs(rms - prevRms) / (prevRms + 1e-4);
        prevRms = rms;

        const isSilent = rms < 1e-4;
        const uvRaw = !isSilent && (
          (zcr > uvZcrTh && hfRatio > uvHfTh) ||
          (flux > uvFluxTh && hfRatio > 0.6 * uvHfTh)
        );
        uvRawNow = uvRaw ? 1 : 0;
        const target = uvRaw ? 1 : 0;
        const tau = target > uvConf ? uvTauAtk : uvTauRel;
        const alpha = 1 - Math.exp(-n / (sr * tau));
        uvConf += (target - uvConf) * alpha;
        // Hysteresis state (enter > 0.6, exit < 0.4)
        if (uvConf > 0.6) uvHyst = 1;
        else if (uvConf < 0.4) uvHyst = 0;
      }

      for (let i = 0; i < nb; i++) {
        meterAll[i] = clamp(envAll[i] * 3.8, 0, 1);
      }
      return outBuf;
    }

    /* adoptFrom v2: reset biquad states; interpolate env and bandLevels on log-frequency axis */
    function adoptFrom(other) {
      reset();
      if (!other || !other.centers || !other.numBands) return;
      const oNb = other.numBands;
      const oLogMin = Math.log(Math.max(20, other.centers[0]));
      const oLogMax = Math.log(Math.max(21, other.centers[oNb - 1]));
      const oSpan = Math.max(1e-6, oLogMax - oLogMin);

      for (let i = 0; i < numBands; i++) {
        const logF = Math.log(Math.max(20, centers[i]));
        const pos = clamp(((logF - oLogMin) / oSpan) * (oNb - 1), 0, oNb - 1);
        const lo = Math.floor(pos);
        const hi = Math.min(oNb - 1, lo + 1);
        const frac = pos - lo;
        envAll[i] = other.env[lo] + (other.env[hi] - other.env[lo]) * frac;
        if (other.bandLevels) {
          bandLevels[i] = other.bandLevels[lo] + (other.bandLevels[hi] - other.bandLevels[lo]) * frac;
        }
      }
    }

    return {
      gateComp: dynamics,
      adoptFrom,
      reductionDb: () => 20 * Math.log10(compMin),
      getUvConf: () => uvConf,
      getUvState: () => uvHyst,
      getUvRaw: () => uvRawNow,
      getAttackMs: (i) => {
        if (tiltDirty) recomputeTilt();
        const c = centers[clamp(i, 0, numBands - 1)];
        const s = envTilt === 0 ? 1 : clamp(Math.pow(2, -envTilt * Math.log2(c / 1000)), 0.25, 4.0);
        return Math.max(0.2, attackMs * s);
      },
      getReleaseMs: (i) => {
        if (tiltDirty) recomputeTilt();
        const c = centers[clamp(i, 0, numBands - 1)];
        const s = envTilt === 0 ? 1 : clamp(Math.pow(2, -envTilt * Math.log2(c / 1000)), 0.25, 4.0);
        return Math.max(1.0, releaseMs * s);
      },
      numBands,
      sampleRate: sr,
      centers,
      env,
      meter,
      bandLevels,
      setParams,
      reset,
      processBlock
    };
  }

  const VocoderCore = {
    createVocoder,
    computeBandCenters,
    calcDynGain,
    MIN_FREQ,
    MAX_FREQ,
    MAX_BANDS
  };

  root.VocoderCore = VocoderCore;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = VocoderCore;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
