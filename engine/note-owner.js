'use strict';
/* SP-VOX — NoteOwner arbiter (v7.1 M4).
   Tracks note -> Map<ownerId, count> across kbd/midi/chord/seq/gen/arp.
   Sustain (CC64) applies ONLY to 'kbd' and 'midi' owners.
   In 'auto' mode, gen yields whenever any user owner holds a note.
   Zero Web Audio / DOM dependencies. */

(function (root) {
  const USER_OWNERS = new Set(['kbd', 'midi', 'chord', 'seq']);
  const SUSTAIN_OWNERS = new Set(['kbd', 'midi']);

  function createNoteOwner(callbacks) {
    const cb = callbacks || {};
    const onNoteOn = cb.onNoteOn || (() => {});
    const onNoteOff = cb.onNoteOff || (() => {});
    const onAllOff = cb.onAllOff || (() => {});

    // note -> Map<ownerId, count>
    const notes = new Map();
    // note -> Set<ownerId> sustained while CC64 is down
    const sustained = new Map();
    let sustainDown = false;

    function totalOwners(note) {
      const m = notes.get(note);
      const s = sustained.get(note);
      return (m ? m.size : 0) + (s ? s.size : 0);
    }

    function hasUserOwner() {
      for (const m of notes.values()) {
        for (const owner of m.keys()) {
          if (USER_OWNERS.has(owner)) return true;
        }
      }
      for (const s of sustained.values()) {
        for (const owner of s.values()) {
          if (USER_OWNERS.has(owner)) return true;
        }
      }
      return false;
    }

    function releaseOwnerNotes(ownerId) {
      const list = [];
      for (const [note, m] of notes.entries()) {
        if (m.has(ownerId)) list.push(note);
      }
      for (const note of list) {
        const m = notes.get(note);
        if (!m) continue;
        m.delete(ownerId);
        if (m.size === 0) notes.delete(note);
        if (totalOwners(note) === 0) onNoteOff(note);
      }
    }

    function noteOn(note, owner = 'kbd', vel = 0.8) {
      const n = Math.round(note);
      const wasActive = totalOwners(n) > 0;
      let m = notes.get(n);
      if (!m) { m = new Map(); notes.set(n, m); }
      m.set(owner, (m.get(owner) || 0) + 1);
      // If re-pressed by the same owner while sustained, drop its sustain hold
      const s = sustained.get(n);
      if (s && s.has(owner)) {
        s.delete(owner);
        if (s.size === 0) sustained.delete(n);
      }
      if (!wasActive) onNoteOn(n, vel);
      return !wasActive;
    }

    function noteOff(note, owner = 'kbd') {
      const n = Math.round(note);
      const m = notes.get(n);
      if (!m || !m.has(owner)) return false;
      const nextCount = m.get(owner) - 1;
      if (nextCount > 0) {
        m.set(owner, nextCount);
        return false;
      }
      m.delete(owner);
      if (m.size === 0) notes.delete(n);

      if (sustainDown && SUSTAIN_OWNERS.has(owner)) {
        let s = sustained.get(n);
        if (!s) { s = new Set(); sustained.set(n, s); }
        s.add(owner);
        return false;
      }

      if (totalOwners(n) === 0) {
        onNoteOff(n);
        return true;
      }
      return false;
    }

    function setSustain(down) {
      const d = !!down;
      if (sustainDown === d) return;
      sustainDown = d;
      if (!sustainDown) {
        const toCheck = Array.from(sustained.keys());
        sustained.clear();
        for (const n of toCheck) {
          if (totalOwners(n) === 0) onNoteOff(n);
        }
      }
    }

    function panic() {
      notes.clear();
      sustained.clear();
      sustainDown = false;
      onAllOff();
    }

    function activeNotes() {
      const out = new Set();
      for (const n of notes.keys()) out.add(n);
      for (const n of sustained.keys()) out.add(n);
      return Array.from(out).sort((a, b) => a - b);
    }

    return {
      noteOn,
      noteOff,
      setSustain,
      releaseOwnerNotes,
      hasUserOwner,
      isSustained: (note) => sustained.has(Math.round(note)),
      isActive: (note) => totalOwners(Math.round(note)) > 0,
      activeNotes,
      panic
    };
  }

  const NoteOwner = { createNoteOwner, USER_OWNERS, SUSTAIN_OWNERS };
  root.SP_VOX_NOTE_OWNER = NoteOwner;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = NoteOwner;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
