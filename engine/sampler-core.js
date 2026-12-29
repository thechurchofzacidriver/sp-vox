'use strict';
/* SP-VOX — Pure DSP 8-slot Carrier Sampler Core (v7.1 M3)
   Modes: 'keys' (8 consecutive keys from C of base octave, interpolated pitch) and 'cycle' (round-robin per noteOn).
   Zero Web Audio / DOM dependencies. */

(function (root) {
  const MAX_SLOTS = 8;
  const MAX_VOICES = 8;

  function clamp(v, lo, hi) {
    if (!Number.isFinite(v)) return lo;
    return v < lo ? lo : v > hi ? hi : v;
  }

  function createSampler(sampleRate) {
    const sr = Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 48000;
    const slots = Array.from({ length: MAX_SLOTS }, () => ({
      data: null,
      root: 60,
      loop: false,
      start: 0,
      end: 1
    }));
    const voices = Array.from({ length: MAX_VOICES }, () => ({
      active: false,
      slot: 0,
      note: -1,
      pos: 0,
      rate: 1,
      vel: 0,
      releasing: false,
      env: 0
    }));
    let mode = 'keys'; // 'keys' | 'cycle'
    let baseOctave = 3;
    let cycleIdx = 0;

    function loadSlot(cfg) {
      if (!cfg) return;
      const idx = clamp(Math.round(cfg.slot || 0), 0, MAX_SLOTS - 1);
      const s = slots[idx];
      s.data = cfg.data && cfg.data.length ? (cfg.data instanceof Float32Array ? cfg.data : new Float32Array(cfg.data)) : null;
      s.root = clamp(Math.round(cfg.root !== undefined ? cfg.root : 60), 0, 127);
      s.loop = !!cfg.loop;
      s.start = clamp(cfg.start !== undefined ? cfg.start : 0, 0, 0.99);
      s.end = clamp(cfg.end !== undefined ? cfg.end : 1, s.start + 0.01, 1);
    }

    function setParams(p) {
      if (!p) return;
      if (p.mode === 'keys' || p.mode === 'cycle') mode = p.mode;
      if (p.baseOctave !== undefined) baseOctave = clamp(Math.round(p.baseOctave), 1, 7);
    }

    function pickSlot(note) {
      const loaded = [];
      for (let i = 0; i < MAX_SLOTS; i++) if (slots[i].data) loaded.push(i);
      if (!loaded.length) return -1;
      if (mode === 'cycle') {
        const s = loaded[cycleIdx % loaded.length];
        cycleIdx++;
        return s;
      }
      // keys mode: 8 consecutive keys starting at C of baseOctave
      const baseNote = (baseOctave + 1) * 12;
      const idx = note - baseNote;
      if (idx >= 0 && idx < MAX_SLOTS && slots[idx].data) return idx;
      return loaded[0];
    }

    function noteOn(note, vel = 0.8) {
      const sIdx = pickSlot(note);
      if (sIdx < 0) return -1;
      const s = slots[sIdx];
      let v = voices.find((x) => !x.active);
      if (!v) v = voices[0];
      v.active = true;
      v.slot = sIdx;
      v.note = note;
      v.pos = Math.floor(s.start * s.data.length);
      v.rate = mode === 'keys' ? Math.pow(2, (note - s.root) / 12) : 1;
      v.vel = clamp(vel, 0.05, 1);
      v.releasing = false;
      v.env = 1;
      return sIdx;
    }

    function noteOff(note) {
      for (const v of voices) {
        if (v.active && v.note === note) v.releasing = true;
      }
    }

    function allNotesOff() {
      for (const v of voices) {
        v.active = false;
        v.releasing = false;
        v.env = 0;
      }
    }

    function processBlock(outL, outR, len) {
      const n = len !== undefined ? len : outL.length;
      const relCoeff = Math.exp(-1 / Math.max(1, sr * 0.02));
      for (let i = 0; i < n; i++) {
        let sum = 0;
        for (let vi = 0; vi < MAX_VOICES; vi++) {
          const v = voices[vi];
          if (!v.active) continue;
          const s = slots[v.slot];
          if (!s.data) { v.active = false; continue; }
          const d = s.data;
          const startIdx = Math.floor(s.start * d.length);
          const endIdx = Math.max(startIdx + 1, Math.floor(s.end * d.length));
          const span = endIdx - startIdx;
          if (v.pos >= endIdx) {
            if (s.loop && span > 1) v.pos = startIdx + ((v.pos - startIdx) % span);
            else { v.active = false; continue; }
          }
          const idx = Math.floor(v.pos);
          const frac = v.pos - idx;
          const nextIdx = idx + 1 < endIdx ? idx + 1 : (s.loop ? startIdx : idx);
          const sample = d[idx] * (1 - frac) + d[nextIdx] * frac;
          if (v.releasing) {
            v.env *= relCoeff;
            if (v.env < 1e-4) { v.active = false; continue; }
          }
          sum += sample * v.vel * v.env;
          v.pos += v.rate;
        }
        const out = Number.isFinite(sum) ? clamp(sum, -1.5, 1.5) : 0;
        outL[i] = out;
        if (outR && outR !== outL) outR[i] = out;
      }
    }

    return {
      loadSlot,
      setParams,
      noteOn,
      noteOff,
      allNotesOff,
      processBlock,
      getActiveCount: () => voices.reduce((a, v) => a + (v.active ? 1 : 0), 0),
      getSlotCount: () => slots.reduce((a, s) => a + (s.data ? 1 : 0), 0),
      MAX_SLOTS
    };
  }

  const SamplerCore = { createSampler, MAX_SLOTS };
  root.SamplerCore = SamplerCore;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = SamplerCore;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
