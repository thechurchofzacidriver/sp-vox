'use strict';
/* SP-VOX — Note Mapper (v7.1 M4).
   map(midi, { type, root, scale, intervals, fold, preset }) -> [{ note, vel }]
   Zero Web Audio / DOM dependencies. */

(function (root) {
  const SCALES = {
    minor: [0, 2, 3, 5, 7, 8, 10],
    major: [0, 2, 4, 5, 7, 9, 11],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10],
    pentatonic: [0, 3, 5, 7, 10]
  };

  const PRESETS = {
    triad: [0, 4, 7],
    '7th': [0, 4, 7, 10],
    sus4: [0, 5, 7],
    oct5: [0, 7, 12],
    '3rd_up': [0, 4],
    '3rd_dn': [0, -3],
    '5th_stack': [0, 7, 14]
  };

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function quantizeToScale(midi, rootIdx = 0, scaleName = 'minor') {
    const sc = SCALES[scaleName] || SCALES.minor;
    const base = Math.round(midi);
    let best = base, bestDist = 99;
    for (let d = -2; d <= 2; d++) {
      const cand = base + d;
      const pc = (((cand - rootIdx) % 12) + 12) % 12;
      if (sc.includes(pc) && Math.abs(d) < bestDist) {
        bestDist = Math.abs(d);
        best = cand;
      }
    }
    return best;
  }

  function foldNote(note, base) {
    let n = note;
    while (n > base + 12) n -= 12;
    while (n < base - 12) n += 12;
    return clamp(n, 0, 127);
  }

  function map(midi, opts) {
    const o = opts || {};
    const type = o.type || 'off';
    const base = clamp(Math.round(midi), 0, 127);
    const vel = clamp(o.vel !== undefined ? o.vel : 0.85, 0.05, 1);

    if (type === 'off') return [{ note: base, vel }];

    if (type === 'scale') {
      return [{ note: clamp(quantizeToScale(base, o.root || 0, o.scale || 'minor'), 0, 127), vel }];
    }

    const rawIntervals = Array.isArray(o.intervals) && o.intervals.length
      ? o.intervals.slice(0, 8)
      : (PRESETS[o.preset] || PRESETS.triad);

    const out = [];
    for (const item of rawIntervals) {
      const semi = typeof item === 'number' ? item : (item && Number.isFinite(item.semi) ? item.semi : 0);
      const v = typeof item === 'object' && item && Number.isFinite(item.vel) ? clamp(item.vel, 0.05, 1) : vel;
      let n = base + Math.round(semi);
      if (type === 'harmony') n = quantizeToScale(n, o.root || 0, o.scale || 'minor');
      if (o.fold) n = foldNote(n, base);
      out.push({ note: clamp(n, 0, 127), vel: v });
    }
    return out;
  }

  const NoteMap = { map, quantizeToScale, PRESETS, SCALES };
  root.SP_VOX_NOTE_MAP = NoteMap;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = NoteMap;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
