'use strict';
/* SP-VOX — Polyphonic Carrier Synth & Pure Chord Helpers
   PolyBLEP oscillator & voice-stealing logic adapted from:
     thechurchofzacidriver/Hybrid-Web-Synthesizer | path: index.html (lines ~1541-1586)
   SCALES, ROOTS, voicing & name adapted from:
     thechurchofzacidriver/sp-chroma-djs | path: bass-engine.js, chord-engine.js
   (No S or SP_BASS globals required.) */

window.SP_VOX_CARRIER = (() => {
  const SCALES = {
    minor: [0, 2, 3, 5, 7, 8, 10],
    major: [0, 2, 4, 5, 7, 9, 11],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10],
    pentatonic: [0, 3, 5, 7, 10]
  };
  const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const DEFAULT_PROGS = [0, 5, 2, 6]; // i - VI - III - VII in minor

  function semi(scale, degree) {
    const s = SCALES[scale] || SCALES.minor;
    return 12 * Math.floor(degree / s.length) + s[degree % s.length];
  }

  function voicing(rootIdx, scale, degree, seventh) {
    const fold = (m) => 52 + (((m - 52) % 12) + 12) % 12;
    const tones = (seventh ? [0, 2, 4, 6] : [0, 2, 4]).map((i) =>
      fold(48 + rootIdx + semi(scale, degree + i))
    );
    if (!seventh) {
      tones.push(fold(48 + rootIdx + semi(scale, degree)) - 12);
    }
    return tones.sort((a, b) => a - b);
  }

  function chordName(rootIdx, scale, degree, seventh) {
    const base = semi(scale, degree);
    const [third, fifth, sev] = [2, 4, 6].map((i) => semi(scale, degree + i) - base);
    const root = ROOTS[(rootIdx + base) % 12];
    let q = third === 3
      ? (fifth === 6 ? 'dim' : 'm')
      : third === 4
        ? (fifth === 8 ? 'aug' : '')
        : third === 5
          ? 'sus4'
          : third === 2
            ? 'sus2'
            : '';
    if (seventh) q += sev === 11 ? 'maj7' : sev === 10 ? '7' : sev === 9 ? '6' : '';
    return root + q;
  }

  function midiToHz(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  /* Worklet source for slim 8-voice PolyBLEP carrier (2 osc + detune + noise + AR env) */
  const CARRIER_WORKLET_CODE = `
'use strict';
function blep(t, dt) {
  if (dt <= 0) return 0;
  if (t < dt) { const u = t / dt; return 2 * u - u * u - 1; }
  if (t > 1 - dt) { const u2 = (t - 1) / dt; return u2 * u2 + 2 * u2 + 1; }
  return 0;
}
function waveAt(w, x, inc) {
  if (w === 0) return 2 * x - 1 - blep(x, inc); // saw
  if (w === 1) return (x < 0.5 ? 1 : -1) + blep(x, inc) - blep((x + 0.5) % 1, inc); // square
  if (w === 2) return (x < 0.25 ? 1 : -1) + blep(x, inc) - blep((x + 0.75) % 1, inc); // pulse 25%
  return x < 0.5 ? 4 * x - 1 : 3 - 4 * x; // triangle
}

class SpVoxCarrierProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.maxVoices = 8;
    this.age = 0;
    this.wave = 0; // 0=saw, 1=square, 2=pulse, 3=tri
    this.detuneCents = 12;
    this.pitchSemis = 0;
    this.noiseAmt = 0.08;
    this.attackSec = 0.012;
    this.releaseSec = 0.22;
    this.voices = Array.from({ length: this.maxVoices }, () => ({
      on: false, rel: false, note: 60, vel: 0.8, age: 0,
      pan: 0, gl: 0.707, gr: 0.707, ph1: 0, ph2: 0, inc1: 0, inc2: 0, env: 0, coeff: 0, stage: 0
    }));
    this.seed = 0x5a7f31;

    this.port.onmessage = (e) => {
      const m = e.data;
      if (!m) return;
      if (m.type === 'noteOn') this.noteOn(m.note, m.vel || 0.8);
      else if (m.type === 'pans') this.setPans(m.pans || {});
      else if (m.type === 'noteOff') this.noteOff(m.note);
      else if (m.type === 'allNotesOff') {
        for (let i = 0; i < this.voices.length; i++) {
          if (this.voices[i].on && !this.voices[i].rel) this.release(this.voices[i], 0.04);
        }
      } else if (m.type === 'params') {
        if (m.wave !== undefined) this.wave = m.wave | 0;
        if (m.detune !== undefined) this.detuneCents = Math.max(0, Math.min(50, m.detune));
        if (m.pitchSemis !== undefined) this.pitchSemis = Math.max(-12, Math.min(12, m.pitchSemis));
        if (m.noise !== undefined) this.noiseAmt = Math.max(0, Math.min(1, m.noise));
        if (m.release !== undefined) this.releaseSec = Math.max(0.02, Math.min(2.5, m.release));
        this.updateDetune();
      }
    };
  }

  rnd() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return (this.seed / 0xffffffff) * 2 - 1;
  }

  setPans(pans) {
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (v.on && !v.rel && pans[v.note] !== undefined) v.pan = Math.max(-1, Math.min(1, pans[v.note]));
    }
  }

  updateDetune() {
    const ratio = Math.pow(2, this.detuneCents / 1200);
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (!v.on) continue;
      const base = 440 * Math.pow(2, (v.note + this.pitchSemis - 69) / 12);
      v.inc1 = Math.min((base / ratio) / sampleRate, 0.45);
      v.inc2 = Math.min((base * ratio) / sampleRate, 0.45);
    }
  }

  noteOn(note, vel) {
    // Re-trigger same note cleanly
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (v.on && !v.rel && v.note === note) this.release(v, 0.012);
    }
    let act = 0;
    for (let i = 0; i < this.voices.length; i++) {
      if (this.voices[i].on && !this.voices[i].rel) act++;
    }
    if (act >= this.maxVoices) {
      let old = null;
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i];
        if (v.on && !v.rel && (!old || v.age < old.age)) old = v;
      }
      if (old) this.release(old, 0.01);
    }
    let slot = null;
    for (let i = 0; i < this.voices.length; i++) {
      if (!this.voices[i].on) { slot = this.voices[i]; break; }
    }
    if (!slot) {
      let oldRel = null;
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i];
        if (v.rel && (!oldRel || v.age < oldRel.age)) oldRel = v;
      }
      slot = oldRel || this.voices[0];
    }
    const base = 440 * Math.pow(2, (note + this.pitchSemis - 69) / 12);
    const ratio = Math.pow(2, this.detuneCents / 1200);
    slot.on = true; slot.rel = false; slot.note = note; slot.vel = vel;
    slot.age = ++this.age;
    slot.ph1 = 0; slot.ph2 = 0.25;
    slot.inc1 = Math.min((base / ratio) / sampleRate, 0.45);
    slot.inc2 = Math.min((base * ratio) / sampleRate, 0.45);
    slot.env = 0; slot.stage = 1; slot.pan = 0; slot.gl = 0.707; slot.gr = 0.707;
    slot.coeff = 1 / Math.max(8, this.attackSec * sampleRate);
  }

  noteOff(note) {
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (v.on && !v.rel && v.note === note) this.release(v, 0);
    }
  }

  release(v, t) {
    v.rel = true;
    v.stage = 4;
    const rt = Math.max(t || this.releaseSec, 0.008);
    v.coeff = Math.exp(-4 / (rt * sampleRate));
  }

  process(inputs, outputs) {
    const out = outputs[0][0];
    const right = outputs[0][1] || null;
    const n = out.length;
    const w = this.wave;
    const nAmt = this.noiseAmt;

    for (let s = 0; s < n; s++) {
      let sum = 0;
      let sumR = 0;
      let activeAny = 0;
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i];
        if (!v.on) continue;
        if (v.stage === 1) {
          v.env += v.coeff;
          if (v.env >= 1) { v.env = 1; v.stage = 3; }
        } else if (v.stage === 4) {
          v.env *= v.coeff;
          if (v.env < 0.0005) { v.env = 0; v.on = false; v.stage = 0; continue; }
        }
        const o1 = waveAt(w, v.ph1, v.inc1);
        const o2 = waveAt(w, v.ph2, v.inc2);
        v.ph1 += v.inc1; if (v.ph1 >= 1) v.ph1 -= 1;
        v.ph2 += v.inc2; if (v.ph2 >= 1) v.ph2 -= 1;
        const a = (v.pan + 1) * 0.25 * Math.PI;
        v.gl += (Math.cos(a) - v.gl) * 0.002;
        v.gr += (Math.sin(a) - v.gr) * 0.002;
        const smp = ((o1 + o2) * 0.5) * v.env * v.vel * 1.414;
        sum += smp * v.gl;
        sumR += smp * v.gr;
        activeAny += v.env;
      }
      if (nAmt > 0.001 && activeAny > 0.001) {
        const hiss = this.rnd() * nAmt * Math.min(1, activeAny) * 0.45;
        sum += hiss;
        sumR += hiss;
      }
      // Gentle normalization for polyphony
      out[s] = sum * 0.28;
      if (right) right[s] = sumR * 0.28;
    }
    return true;
  }
}

registerProcessor('sp-vox-carrier', SpVoxCarrierProcessor);
`;

  function createFallbackCarrier(ctx, dest) {
    // Fallback if AudioWorklet is unavailable
    const voices = new Map();
    let params = { wave: 0, detune: 12, noise: 0.08, release: 0.22, pitchSemis: 0 };
    const waveMap = ['sawtooth', 'square', 'square', 'triangle'];
    const outGain = ctx.createGain();
    outGain.gain.value = 0.26;
    outGain.connect(dest);

    function noteOn(note, vel = 0.8) {
      noteOff(note);
      const t = ctx.currentTime;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(Math.max(0.05, vel * 0.5), t + 0.015);
      const o1 = ctx.createOscillator();
      const o2 = ctx.createOscillator();
      o1.type = waveMap[params.wave] || 'sawtooth';
      o2.type = waveMap[params.wave] || 'sawtooth';
      const f = midiToHz(note + (params.pitchSemis || 0));
      o1.frequency.setValueAtTime(f, t);
      o2.frequency.setValueAtTime(f, t);
      o1.detune.setValueAtTime(-params.detune, t);
      o2.detune.setValueAtTime(params.detune, t);
      o1.connect(g); o2.connect(g); g.connect(outGain);
      o1.start(t); o2.start(t);
      voices.set(note, { o1, o2, g });
    }
    function noteOff(note) {
      const v = voices.get(note);
      if (!v) return;
      voices.delete(note);
      const t = ctx.currentTime;
      v.g.gain.cancelScheduledValues(t);
      v.g.gain.setTargetAtTime(0.0001, t, Math.max(0.01, params.release * 0.3));
      const stopT = t + params.release + 0.08;
      try { v.o1.stop(stopT); v.o2.stop(stopT); } catch (e) {}
    }
    function allNotesOff() {
      Array.from(voices.keys()).forEach(noteOff);
    }
    function setParams(p) {
      params = Object.assign(params, p || {});
    }
    return { node: outGain, noteOn, noteOff, allNotesOff, setParams, setPans: () => {} };
  }

  async function create(ctx, dest) {
    if (ctx.audioWorklet) {
      try {
        await ctx.audioWorklet.addModule(window.__SPVOX_CARRIER_CORE_URL || './engine/carrier-core.js');
        await ctx.audioWorklet.addModule(window.__SPVOX_CARRIER_WORKLET_URL || './engine/carrier-worklet.js');
        const node = new AudioWorkletNode(ctx, 'sp-vox-carrier', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2]
        });
        node.connect(dest);
        return {
          node,
          noteOn: (note, vel = 0.8) => node.port.postMessage({ type: 'noteOn', note, vel }),
          noteOff: (note) => node.port.postMessage({ type: 'noteOff', note }),
          allNotesOff: () => node.port.postMessage({ type: 'allNotesOff' }),
          setParams: (p) => {
            node.port.postMessage(Object.assign({ type: 'params' }, p));
            // the worklet re-reads these AudioParams every block, so they must carry the value too
            ['cutoff', 'res', 'fmAmt', 'pw', 'noise', 'detune'].forEach((k) => {
              const a = node.parameters.get(k);
              if (a && Number.isFinite(p[k])) a.setTargetAtTime(p[k], ctx.currentTime, 0.015);
            });
          },
          setPans: (pans) => node.port.postMessage({ type: 'pans', pans })
        };
      } catch (e) {
        return createFallbackCarrier(ctx, dest);
      }
    }
    return createFallbackCarrier(ctx, dest);
  }

  return {
    SCALES,
    ROOTS,
    DEFAULT_PROGS,
    voicing,
    chordName,
    midiToHz,
    CARRIER_WORKLET_CODE,
    create
  };
})();
