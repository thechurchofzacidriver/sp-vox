'use strict';
/* SP-VOX v7.1 M4 — NoteMap, Arp, and NoteOwner arbiter tests. */

const assert = require('assert');
const NoteMap = require('../engine/note-map.js');
const Arp = require('../engine/arp.js');
const NoteOwner = require('../engine/note-owner.js');

// 1) NoteMap
{
  assert.deepStrictEqual(NoteMap.map(60, { type: 'off' }).map((n) => n.note), [60]);
  assert.deepStrictEqual(NoteMap.map(60, { type: 'chord', preset: 'triad' }).map((n) => n.note), [60, 64, 67]);
  assert.deepStrictEqual(NoteMap.map(60, { type: 'chord', preset: '7th' }).map((n) => n.note), [60, 64, 67, 70]);
  assert.deepStrictEqual(NoteMap.map(60, { type: 'chord', preset: 'sus4' }).map((n) => n.note), [60, 65, 67]);
  assert.deepStrictEqual(NoteMap.map(60, { type: 'chord', preset: 'oct5' }).map((n) => n.note), [60, 67, 72]);
  assert.deepStrictEqual(NoteMap.map(60, { type: 'chord', preset: '3rd_up' }).map((n) => n.note), [60, 64]);
  assert.deepStrictEqual(NoteMap.map(60, { type: 'chord', preset: '3rd_dn' }).map((n) => n.note), [60, 57]);
  assert.deepStrictEqual(NoteMap.map(60, { type: 'chord', preset: '5th_stack' }).map((n) => n.note), [60, 67, 74]);

  // fold keeps 5th_stack inside ±12 semitones of base
  const folded = NoteMap.map(60, { type: 'chord', preset: '5th_stack', fold: true }).map((n) => n.note);
  assert(folded.every((n) => n >= 48 && n <= 72), `fold out of range: ${folded}`);

  // scale quantization: C# (61) in C major (root=0) -> C (60) or D (62)
  const q = NoteMap.map(61, { type: 'scale', root: 0, scale: 'major' })[0].note;
  assert(q === 60 || q === 62, `expected C or D, got ${q}`);

  // custom intervals with vel
  const custom = NoteMap.map(60, { type: 'chord', intervals: [{ semi: 0, vel: 1 }, { semi: 7, vel: 0.5 }] });
  assert.strictEqual(custom.length, 2);
  assert.strictEqual(custom[1].note, 67);
  assert.strictEqual(custom[1].vel, 0.5);
  console.log('PASS [M4.1]: NoteMap presets, scale quantize, custom intervals, and fold');
}

// 2) Arp all 6 directions + octaves + latch
{
  const notes = [60, 64, 67];
  assert.deepStrictEqual(Arp.buildSequence(notes, { dir: 'up', oct: 1 }), [60, 64, 67]);
  assert.deepStrictEqual(Arp.buildSequence(notes, { dir: 'down', oct: 1 }), [67, 64, 60]);
  assert.deepStrictEqual(Arp.buildSequence(notes, { dir: 'updown', oct: 1 }), [60, 64, 67, 64]);
  assert.deepStrictEqual(Arp.buildSequence(notes, { dir: 'downup', oct: 1 }), [67, 64, 60, 64]);
  assert.deepStrictEqual(Arp.buildSequence(notes, { dir: 'updown2', oct: 1 }), [60, 64, 67, 67, 64, 60]);
  assert.deepStrictEqual(Arp.buildSequence(notes, { dir: 'downup2', oct: 1 }), [67, 64, 60, 60, 64, 67]);
  assert.strictEqual(Arp.buildSequence([60, 64], { dir: 'up', oct: 3 }).length, 6);

  const arp = Arp.createArp({ dir: 'up', oct: 1, gate: 0.75, latch: true });
  arp.noteOn(60); arp.noteOn(67);
  arp.noteOff(60); arp.noteOff(67);
  assert.strictEqual(arp.next().note, 60);
  assert.strictEqual(arp.next().note, 67);
  arp.clear();
  assert.strictEqual(arp.next(), null);
  console.log('PASS [M4.2]: Arp all 6 directions, octaves, and latch');
}

// 3) NoteOwner overlap, sustain isolation, auto yield, panic
{
  const events = [];
  const no = NoteOwner.createNoteOwner({
    onNoteOn: (n) => events.push(`on:${n}`),
    onNoteOff: (n) => events.push(`off:${n}`),
    onAllOff: () => events.push('allOff')
  });

  // User + gen overlap on note 60
  no.noteOn(60, 'kbd', 0.9);
  no.noteOn(60, 'gen', 0.6);
  assert.deepStrictEqual(events, ['on:60'], 'second owner must not re-trigger noteOn');
  assert(no.hasUserOwner(), 'kbd must register as user owner');

  // Releasing gen keeps note ON
  no.noteOff(60, 'gen');
  assert(no.isActive(60), 'note must stay active while kbd holds it');
  assert.deepStrictEqual(events, ['on:60']);

  // Releasing kbd turns note OFF
  no.noteOff(60, 'kbd');
  assert(!no.isActive(60), 'note must turn off after last owner releases');
  assert.deepStrictEqual(events, ['on:60', 'off:60']);

  // Sustain applies ONLY to kbd/midi, NOT gen
  no.setSustain(true);
  no.noteOn(64, 'gen', 0.7);
  no.noteOff(64, 'gen');
  assert(!no.isActive(64), 'gen must NOT be held by CC64 sustain');

  // Sustain holds kbd until sustain pedal lifts
  no.noteOn(67, 'kbd', 0.8);
  no.noteOff(67, 'kbd');
  assert(no.isActive(67) && no.isSustained(67), 'kbd must stay sustained while CC64 is down');
  no.setSustain(false);
  assert(!no.isActive(67), 'kbd must release when CC64 lifts');

  // panic clears everything
  no.noteOn(60, 'seq', 0.7);
  no.noteOn(64, 'arp', 0.7);
  no.panic();
  assert.strictEqual(no.activeNotes().length, 0);
  assert.strictEqual(events[events.length - 1], 'allOff');
  console.log('PASS [M4.3]: NoteOwner overlap, sustain isolation, auto yield, and panic');
}

console.log('MAP & ARP TESTS PASSED');
