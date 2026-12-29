'use strict';
/* SP-VOX — Arpeggiator (v7.1 M4).
   Directions: up | down | updown | downup | updown2 | downup2
   oct: 1..4, rate (relative to bpm), gate: 0.1..1, latch.
   Zero Web Audio / DOM dependencies. */

(function (root) {
  const DIRS = ['up', 'down', 'updown', 'downup', 'updown2', 'downup2'];

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function buildSequence(inputNotes, opts) {
    const o = opts || {};
    const dir = DIRS.includes(o.dir) ? o.dir : 'up';
    const oct = clamp(Math.round(o.oct || 1), 1, 4);
    const uniq = Array.from(new Set((inputNotes || []).map((n) => clamp(Math.round(n), 0, 127)))).sort((a, b) => a - b);
    if (!uniq.length) return [];

    const pool = [];
    for (let k = 0; k < oct; k++) {
      for (const n of uniq) {
        const shifted = n + k * 12;
        if (shifted <= 127) pool.push(shifted);
      }
    }
    if (pool.length <= 1) return pool.slice();

    if (dir === 'up') return pool;
    if (dir === 'down') return pool.slice().reverse();
    if (dir === 'updown') return pool.concat(pool.slice(1, -1).reverse());
    if (dir === 'downup') {
      const rev = pool.slice().reverse();
      return rev.concat(rev.slice(1, -1).reverse());
    }
    if (dir === 'updown2') return pool.concat(pool.slice().reverse());
    if (dir === 'downup2') {
      const rev = pool.slice().reverse();
      return rev.concat(rev.slice().reverse());
    }
    return pool;
  }

  function createArp(initial) {
    let opts = Object.assign({ dir: 'up', oct: 1, rate: 1, gate: 0.8, latch: false, on: false }, initial || {});
    const held = new Set();
    const latched = new Set();
    let idx = 0;

    function setParams(p) {
      if (!p) return;
      opts = Object.assign({}, opts, p);
      opts.dir = DIRS.includes(opts.dir) ? opts.dir : 'up';
      opts.oct = clamp(Math.round(opts.oct || 1), 1, 4);
      opts.gate = clamp(opts.gate !== undefined ? opts.gate : 0.8, 0.1, 1);
      if (!opts.latch) latched.clear();
    }

    function noteOn(note) {
      const n = clamp(Math.round(note), 0, 127);
      if (opts.latch && held.size === 0) latched.clear();
      held.add(n);
      if (opts.latch) latched.add(n);
    }

    function noteOff(note) {
      held.delete(clamp(Math.round(note), 0, 127));
    }

    function clear() {
      held.clear();
      latched.clear();
      idx = 0;
    }

    function getSequence() {
      const src = opts.latch ? latched : held;
      return buildSequence(Array.from(src), opts);
    }

    function next() {
      const seq = getSequence();
      if (!seq.length) return null;
      const note = seq[idx % seq.length];
      idx = (idx + 1) % seq.length;
      return { note, gate: opts.gate };
    }

    return { setParams, noteOn, noteOff, clear, getSequence, next, getParams: () => Object.assign({}, opts) };
  }

  const Arp = { DIRS, buildSequence, createArp };
  root.SP_VOX_ARP = Arp;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Arp;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
