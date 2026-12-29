'use strict';
/* SP-VOX — Pure DSP Channel Vocoder Core (v2: 16/24/32 bands, Freeze, tunable unvoiced HP)
   Fresh implementation for SP-VOX (no Web Audio API dependencies).
   Attaches to globalThis.VocoderCore (shared with vocoder-worklet.js)
   and exports via module.exports when run under Node.js. */

(function (root) {
  const MIN_FREQ = 100;
  const MAX_FREQ = 8000;
  const DENORMAL_GUARD = 1e-20;

  function clamp(v, lo, hi) {
    if (!Number.isFinite(v)) return lo;
    return v < lo ? lo : v > hi ? hi : v;
  }

  function sanitize(x) {
    if (!Number.isFinite(x)) return 0;
    return Math.abs(x) < DENORMAL_GUARD ? 0 : x;
  }

  function computeBandCenters(numBands, minFreq, maxFreq) {
    const centers = new Float32Array(numBands);
    const ratio = maxFreq / minFreq;
    if (numBands <= 1) {
      centers[0] = Math.sqrt(minFreq * maxFreq);
      return centers;
    }
    for (let i = 0; i < numBands; i++) {
      centers[i] = minFreq * Math.pow(ratio, i / (numBands - 1));
    }
    return centers;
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
  function makeHighpassCoeffs(freq, Q, sr) {
    const fc = clamp(freq, 1500, sr * 0.45);
    const q = clamp(Q, 0.5, 4);
    const w0 = (2 * Math.PI * fc) / sr;
    const sinW = Math.sin(w0);
    const cosW = Math.cos(w0);
    const alpha = sinW / (2 * q);
    const a0Inv = 1 / (1 + alpha);
    return {
      b0: ((1 + cosW) * 0.5) * a0Inv,
      b1: -(1 + cosW) * a0Inv,
      b2: ((1 + cosW) * 0.5) * a0Inv,
      a1: -2 * cosW * a0Inv,
      a2: (1 - alpha) * a0Inv
    };
  }

  function createVocoder(sampleRate, options) {
    const sr = Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 48000;
    const opts = options || {};
    const numBands = clamp(Math.round(opts.numBands || 16), 8, 32);
    const minFreq = clamp(opts.minFreq || MIN_FREQ, 40, 500);
    const maxFreq = clamp(opts.maxFreq || MAX_FREQ, 2000, sr * 0.45);

    const centers = computeBandCenters(numBands, minFreq, maxFreq);
    const octSpan = Math.log2(maxFreq / minFreq);
    const bandsPerOct = (numBands - 1) / Math.max(0.5, octSpan);
    const baseQ = clamp(opts.q || (bandsPerOct * 2.1), 2.5, 16.0);

    // Analysis filterbank coefficients (2 cascaded BP biquads per band)
    const anB0 = new Float32Array(numBands);
    const anB1 = new Float32Array(numBands);
    const anB2 = new Float32Array(numBands);
    const anA1 = new Float32Array(numBands);
    const anA2 = new Float32Array(numBands);

    // Synthesis filterbank coefficients (2 cascaded BP biquads per band)
    const syB0 = new Float32Array(numBands);
    const syB1 = new Float32Array(numBands);
    const syB2 = new Float32Array(numBands);
    const syA1 = new Float32Array(numBands);
    const syA2 = new Float32Array(numBands);

    // States for 2 cascaded biquads per band (Transposed Direct Form II)
    const an1Z1 = new Float32Array(numBands);
    const an1Z2 = new Float32Array(numBands);
    const an2Z1 = new Float32Array(numBands);
    const an2Z2 = new Float32Array(numBands);

    const sy1Z1 = new Float32Array(numBands);
    const sy1Z2 = new Float32Array(numBands);
    const sy2Z1 = new Float32Array(numBands);
    const sy2Z2 = new Float32Array(numBands);

    // Right-channel synthesis states (stereo carrier, shared envelopes)
    const ry1Z1 = new Float32Array(numBands);
    const ry1Z2 = new Float32Array(numBands);
    const ry2Z1 = new Float32Array(numBands);
    const ry2Z2 = new Float32Array(numBands);
    let unvoicedNow = 0;

    // Per-band envelope follower states
    const env = new Float32Array(numBands);
    const meter = new Float32Array(numBands);

    // Unvoiced consonant highpass (default 5 kHz, tunable 2.5 kHz - 7.5 kHz)
    let unvoicedFreq = clamp(opts.unvoicedFreq !== undefined ? opts.unvoicedFreq : 5000, 2500, Math.min(7500, sr * 0.42));
    let unv = makeHighpassCoeffs(unvoicedFreq, 0.707, sr);
    let unvZ1 = 0;
    let unvZ2 = 0;

    // Parameters (smoothed where needed to prevent clicks)
    let targetFormant = clamp(opts.formantShift !== undefined ? opts.formantShift : 1.0, 0.5, 2.0);
    let currentFormant = targetFormant;
    let lastUpdatedFormant = -1;

    let attackMs = clamp(opts.attackMs !== undefined ? opts.attackMs : 5, 0.5, 80);
    let releaseMs = clamp(opts.releaseMs !== undefined ? opts.releaseMs : 40, 5, 400);
    let attackCoeff = Math.exp(-1 / (sr * (attackMs * 0.001)));
    let releaseCoeff = Math.exp(-1 / (sr * (releaseMs * 0.001)));
    let unvoicedLevel = clamp(opts.unvoicedLevel !== undefined ? opts.unvoicedLevel : 0.25, 0, 1.5);
    let outputGain = clamp(opts.makeupGain !== undefined ? opts.makeupGain : 3.2, 0.1, 16);
    let freeze = !!opts.freeze;

    // Modulator dynamics: gate then compressor, sample-accurate, ahead of analysis.
    let gateDb = -90;          // <= -71.5 means off
    let compDb = 0;            // >= -0.1 means off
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
        else if (detEnv < openAt * 0.63) gateOpen = false; // 4 dB hysteresis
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

    // Makeup scaling normalized gently for band count
    const bandScale = (16 / numBands) * 0.95;

    for (let i = 0; i < numBands; i++) {
      setBandpassCoeffs(anB0, anB1, anB2, anA1, anA2, i, centers[i], baseQ, sr);
      setBandpassCoeffs(syB0, syB1, syB2, syA1, syA2, i, centers[i] * currentFormant, baseQ, sr);
    }
    lastUpdatedFormant = currentFormant;

    let coeffCountdown = 0;
    const smoothAlpha = 1 - Math.exp(-1 / (sr * 0.018));

    function updateSynthCoeffs(shift) {
      for (let i = 0; i < numBands; i++) {
        setBandpassCoeffs(syB0, syB1, syB2, syA1, syA2, i, centers[i] * shift, baseQ, sr);
      }
      lastUpdatedFormant = shift;
    }

    function setParams(p) {
      if (!p) return;
      if (p.formantShift !== undefined) {
        targetFormant = clamp(p.formantShift, 0.5, 2.0);
      }
      if (p.attackMs !== undefined) {
        const a = clamp(p.attackMs, 0.5, 80);
        if (a !== attackMs) {
          attackMs = a;
          attackCoeff = Math.exp(-1 / (sr * (attackMs * 0.001)));
        }
      }
      if (p.releaseMs !== undefined) {
        const r = clamp(p.releaseMs, 5, 400);
        if (r !== releaseMs) {
          releaseMs = r;
          releaseCoeff = Math.exp(-1 / (sr * (releaseMs * 0.001)));
        }
      }
      if (p.unvoicedLevel !== undefined) {
        unvoicedLevel = clamp(p.unvoicedLevel, 0, 1.5);
      }
      if (p.unvoicedFreq !== undefined) {
        const uf = clamp(p.unvoicedFreq, 2500, Math.min(7500, sr * 0.42));
        if (Math.abs(uf - unvoicedFreq) > 10) {
          unvoicedFreq = uf;
          unv = makeHighpassCoeffs(unvoicedFreq, 0.707, sr);
        }
      }
      if (p.makeupGain !== undefined) {
        outputGain = clamp(p.makeupGain, 0.1, 16);
      }
      if (p.gateDb !== undefined) gateDb = clamp(p.gateDb, -90, 0);
      if (p.compDb !== undefined) compDb = clamp(p.compDb, -36, 0);
      if (p.freeze !== undefined) {
        freeze = !!p.freeze;
      }
    }

    function reset() {
      an1Z1.fill(0); an1Z2.fill(0);
      an2Z1.fill(0); an2Z2.fill(0);
      sy1Z1.fill(0); sy1Z2.fill(0);
      sy2Z1.fill(0); sy2Z2.fill(0);
      env.fill(0); meter.fill(0);
      ry1Z1.fill(0); ry1Z2.fill(0); ry2Z1.fill(0); ry2Z2.fill(0);
      detEnv = 0; gateOpen = true; gateGain = 1; compGain = 1;
      unvZ1 = 0; unvZ2 = 0;
    }

    /* Zero-allocation block processor */
    function processBlock(modBuf, carBuf, outBuf, len, carR, outR) {
      compMin = 1;
      const n = len !== undefined ? len : outBuf.length;
      const aC = attackCoeff;
      const rC = releaseCoeff;
      const aM = 1 - aC;
      const rM = 1 - rC;
      const unvGain = unvoicedLevel;
      const gain = outputGain * bandScale;
      const isFrozen = freeze;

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
        let sum = 0;
        let sumR = 0;

        for (let i = 0; i < numBands; i++) {
          let bandEnv = env[i];

          if (!isFrozen) {
            // Analysis biquad 1
            const ab0 = anB0[i], ab1 = anB1[i], ab2 = anB2[i], aa1 = anA1[i], aa2 = anA2[i];
            const a1Out = ab0 * modIn + an1Z1[i];
            an1Z1[i] = sanitize(ab1 * modIn - aa1 * a1Out + an1Z2[i]);
            an1Z2[i] = sanitize(ab2 * modIn - aa2 * a1Out);

            // Analysis biquad 2 (cascaded)
            const a2Out = ab0 * a1Out + an2Z1[i];
            an2Z1[i] = sanitize(ab1 * a1Out - aa1 * a2Out + an2Z2[i]);
            an2Z2[i] = sanitize(ab2 * a1Out - aa2 * a2Out);

            // Envelope follower
            const rect = a2Out < 0 ? -a2Out : a2Out;
            bandEnv = rect > bandEnv
              ? bandEnv * aC + rect * aM
              : bandEnv * rC + rect * rM;
            bandEnv = sanitize(bandEnv);
            env[i] = bandEnv;
          }

          // Synthesis biquad 1
          const sb0 = syB0[i], sb1 = syB1[i], sb2 = syB2[i], sa1 = syA1[i], sa2 = syA2[i];
          const s1Out = sb0 * carIn + sy1Z1[i];
          sy1Z1[i] = sanitize(sb1 * carIn - sa1 * s1Out + sy1Z2[i]);
          sy1Z2[i] = sanitize(sb2 * carIn - sa2 * s1Out);

          // Synthesis biquad 2 (cascaded)
          const s2Out = sb0 * s1Out + sy2Z1[i];
          sy2Z1[i] = sanitize(sb1 * s1Out - sa1 * s2Out + sy2Z2[i]);
          sy2Z2[i] = sanitize(sb2 * s1Out - sa2 * s2Out);

          sum += s2Out * bandEnv;

          if (carR) {
            const r1 = sb0 * carInR + ry1Z1[i];
            ry1Z1[i] = sanitize(sb1 * carInR - sa1 * r1 + ry1Z2[i]);
            ry1Z2[i] = sanitize(sb2 * carInR - sa2 * r1);
            const r2 = sb0 * r1 + ry2Z1[i];
            ry2Z1[i] = sanitize(sb1 * r1 - sa1 * r2 + ry2Z2[i]);
            ry2Z2[i] = sanitize(sb2 * r1 - sa2 * r2);
            sumR += r2 * bandEnv;
          }
        }

        // Unvoiced consonant path (muted while frozen so spectral pad stays clean)
        let hpOut = 0;
        if (!isFrozen && unvGain > 0.0001) {
          hpOut = unv.b0 * modIn + unvZ1;
          unvZ1 = sanitize(unv.b1 * modIn - unv.a1 * hpOut + unvZ2);
          unvZ2 = sanitize(unv.b2 * modIn - unv.a2 * hpOut);
        }

        const outSample = sum * gain + hpOut * unvGain * 0.5;
        outBuf[s] = Number.isFinite(outSample)
          ? (outSample > 1.5 ? 1.5 : outSample < -1.5 ? -1.5 : outSample)
          : 0;
        if (outR) {
          const rs = sumR * gain + hpOut * unvGain * 0.5;
          outR[s] = Number.isFinite(rs) ? (rs > 1.5 ? 1.5 : rs < -1.5 ? -1.5 : rs) : 0;
        }
      }

      for (let i = 0; i < numBands; i++) {
        meter[i] = clamp(env[i] * 3.8, 0, 1);
      }
      return outBuf;
    }

    /* Carry the spectrum over when the band count changes (keeps Freeze audible) */
    function adoptFrom(other) {
      reset();
      for (let i = 0; i < numBands; i++) {
        const pos = (i / (numBands - 1)) * (other.numBands - 1);
        const lo = Math.floor(pos), hi = Math.min(other.numBands - 1, lo + 1);
        env[i] = other.env[lo] + (other.env[hi] - other.env[lo]) * (pos - lo);
      }
    }

    return {
      gateComp: dynamics,
      adoptFrom,
      reductionDb: () => 20 * Math.log10(compMin),
      numBands,
      sampleRate: sr,
      centers,
      env,
      meter,
      setParams,
      reset,
      processBlock
    };
  }

  const VocoderCore = {
    createVocoder,
    computeBandCenters,
    MIN_FREQ,
    MAX_FREQ
  };

  root.VocoderCore = VocoderCore;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = VocoderCore;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
