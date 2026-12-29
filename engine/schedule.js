'use strict';
/* SP-VOX — Deterministic Event Schedule Generator (v7.1 M7).
   Shared by live look-ahead clock and offline bounce().
   Zero Web Audio / DOM dependencies. */

(function (root) {
  function lcg(seed) {
    let s = (seed >>> 0) || 1;
    return () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function buildSchedule(cfg) {
    const o = cfg || {};
    const bpm = Math.max(40, Math.min(240, o.bpm || 112));
    const bars = Math.max(1, Math.min(64, o.bars || 4));
    const stepsPerBar = 16;
    const totalSteps = bars * stepsPerBar;
    const stepDur = 60 / bpm / 4; // 1/16 note
    const div = o.fSeqDiv === 2 ? 2 : 1;
    const rnd = lcg(o.seed !== undefined ? o.seed : 12345);
    const events = [];

    for (let s = 0; s < totalSteps; s++) {
      const t = s * stepDur;
      if (o.drumOn) events.push({ t, step: s, type: 'drum' });
      if (s % div === 0) {
        const i = Math.floor(s / div) % 16;
        events.push({
          t,
          step: s,
          idx: i,
          type: 'lane',
          formant: o.fSeqOn && Array.isArray(o.fSeq) ? (o.fSeq[i] || 0) : 0,
          unvoiced: o.uSeqOn && Array.isArray(o.uSeq) ? (o.uSeq[i] || 0) : 0,
          pan: o.pSeqOn && Array.isArray(o.pSeq) ? (o.pSeq[i] || 0) : 0
        });
      }
      if (o.seqOn && s % 16 === 0) {
        events.push({
          t,
          step: s,
          type: 'chord',
          chordIdx: Math.floor(s / 16) % 4
        });
      }
      if (o.arpOn && Array.isArray(o.arpSeq) && o.arpSeq.length) {
        const note = o.arpSeq[s % o.arpSeq.length];
        events.push({
          t,
          step: s,
          type: 'arp',
          note,
          dur: stepDur * (o.arpGate || 0.8),
          jitter: rnd() * 0 // deterministic placeholder keeping RNG stream consumed consistently
        });
      }
    }

    return events;
  }

  const API = { buildSchedule };
  root.SP_VOX_SCHEDULE = API;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
