# SP-VOX Roadmap

- [x] **Phase 0 — Core DSP**: `engine/vocoder-core.js` (16/24/32 log-spaced bands, 100 Hz – 8 kHz, cascaded BP biquads, attack/release envelope follower, tunable unvoiced HP path, smoothed formant shift, Freeze, NaN/denormal guards) + `tests/core.test.js` passing in Node.
- [x] **Phase 1 — Playable V1**: Phrase capture (max 10s, mic processing disabled), file loader, silence trim, built-in synthetic demo phrase, loop playback, 8-voice PolyBLEP carrier, touch & computer keyboard, 4-chord one-tap row, live band meter, SP-GRAVITY saturator/space/auto-mix mastering, 16-bit WAV output recording.
- [x] **Phase 2 — Clarity & Character**: Switchable 16/24/32 bands, Freeze hold, tunable unvoiced consonant HP (`3.5 / 5.0 / 6.5 kHz`), Attack/Release controls (added in v4), 5 factory snapshots.
- [x] **Phase 3 — Live Performance**: Live mic modulation mode (headphone warning), 4-step chord sequencer with BPM control, lightweight SP-GRAVITY-style drum groove, Web MIDI input (with Mod Wheel -> Formant).
- [x] **Phase 4 — Release**: Offline PWA (`sw.js` + `manifest.json`), preset JSON export/import and URL hash sharing, Persian user guide (`docs/USER_GUIDE.fa.md`).

- [x] **Phase 5 — v4 one-screen console**: VOX mouth, Gate/Comp on the modulator, linked Pitch/Formant, BODY/HIGH/MAGIC/PUSH, tape + synced delay, 3-lane sequencer, stereo carrier map, persistent snapshots, lossless WAV.
- [x] Pitch shifting of the voice itself, flatten, and harmonies generated from the voice.
- [x] Draggable voices.
- [x] Phase 6 — hard tune, performance pads, one-tap recording, hardware look.
- [ ] Extra LFOs, MIDI learn (pads over MIDI).
- [ ] Listening tests on real Persian speech and tuning on real phones.

## v7.2 — fixes and wiring
- [x] DETUNE, AIR and WIDTH reach the carrier again (AudioParam overwrite, pan format).
- [x] Performance keys keep working after a slider or list is used; header no longer overlaps the scene buttons.
- [x] Wired into the app: SYNTH drawer (filter, ADSR, unison, glide, mono), arpeggiator, 3-slot FX rack (phaser was silent), LFO shape/rate, 16/24/32-bit WAV.
- [ ] Core exists but is **not** wired into the app: sampler, voice-to-note generator (`note-map.js`), offline bounce (`schedule.js`), HQ oversampling (`hq-core.js`).
- [ ] Not verified: listening by ear, real microphone and MIDI hardware, Safari, Firefox, phones.

## v7.1 Progress
_Items below describe the core modules; see v7.2 for what is actually reachable from the UI._
- [~] **M0 — Spikes & Contract Fixes**:
  - [x] `engine/limits.js`: central `SAFE_LIMITS` + `RANGES` + `voiceMacro`, wired into `app.js` and `index.html`.
  - [x] `tools_build.js`: exports `{ files, render, build }`.
  - [x] `tests/registry.test.js`: verifies map files, `useInlineWorklets()` keys, inline freshness, and `index.html` script tags.
  - [x] `tests/migration.test.js`: validates `RANGES`/`SAFE_LIMITS` and locks v6 `voice` slider semantics (`v=0.7 -> voiceLevel=0.84, vocLevel≈0.4540`).
  - [x] `tests/offline-spike.html` + `docs/SPIKES.md`: harness ready and M0.4 semantics documented.
  - [ ] M0.1 browser matrix run (Chrome Desktop, WebKit, Android Chrome) to lock Plan A vs Plan B.
- [x] **M1 — Vocoder core depth**: `minFreq/maxFreq/qScale/dynDepth/envTilt/sibExc/hfMode/bandOffset/bandLevels[32]`, UV detector v2, log-freq `adoptFrom v2`, 5 ms crossfade in worklet, BANK row UI, all M1 Node tests green.
- [x] **M2 — External carrier + 3-part mixer + single-pivot tone**: `carrierSource` (`synth|file|live`), `tanh` 2x drive (`extDrive` SAFE≤0.7) + `extGain`, dry carrier tap (`carrierLevel`), 3-part mixer (`vocLevel/voiceLevel/carrierLevel`) preserving locked v6 `voiceMix` macro, single-pivot Tone (1 kHz, Q=0.5, ±4.5 dB), `STORE` migrated to `v7` with v6 fallback, `MIX` drawer UI, `tests/tone.test.js` green.
- [x] **M3 — Carrier v2 + sampler**: `engine/carrier-core.js` (2-osc PolyBLEP, detune/FM/sync/fixed, PWM, unison 1–3, glide, mono legato, TPT SVF, ADSR, deterministic seeded white/pink noise, a-rate pitchBend), `engine/sampler-core.js` (8 slots, keys/cycle), worklet wrappers registered in all 3 places, `tests/carrier.test.js` green (12.6x realtime).
- [x] **M4 — Voice intelligence + NoteOwner**: octave-guard `detect()` + 5-period median + voiced hysteresis (0.5/0.35) + `conf` + `voiceLatency` (`full|low`), `{type:"pitch",hz,midi,conf}` ≤30Hz, `engine/note-owner.js` wired into `app.js`, `engine/note-map.js`, `engine/arp.js`, `tests/map-arp.test.js` + `tests/voice.test.js` green.
- [x] **M5 — Render-thread mod matrix + MIDI**: `engine/mod-core.js` + `engine/mod-worklet.js` (`lfo1/lfo2/adsr1/am/pt/fr/cc1/cc2`, deterministic S&H/randSmooth, 37-dest table, bipolar `clampModDepth` vs `engine/limits.js`), 8-slot `ChannelSplitter(8)` graph + `magic` fan-out + `MOD` drawer, pitch bend (`bendRange` SAFE≤12) + aftertouch + MIDI learn, `tests/mod.test.js` green.
- [x] **M6 — FX inserts + 40-preset bank + A/B/undo/bypass + docs**: `engine/fx-rack.js` (3 slots, pre/post, chorus/phaser/flanger/crusher/eq3, reorder, flush), `engine/crusher-worklet.js`, `engine/presets.js` (40 presets across 7 categories + search drawer), A/B buffers + 20-step Undo + Bypass, `AGENTS.md` & `README.md` updated, `tests/presets-fx.test.js` green.
- [x] **M7 — 24/32f WAV + HQ 2x/4x + perf/bench + deterministic bounce**: `engine/wav-codec.js` (16/24/32f roundtrip), `tools/gen-halfband.js` → `engine/hq-core.js` (4x alias `-60.6 dB`), `engine/schedule.js` (deterministic), `tests/bench.js` (**15.02x realtime** 32-band stereo + active 8-ch mod), `sw.js` bumped to `sp-vox-v7.1.0`, `tests/m7.test.js` green.
- [x] **M8 — C ABI prep (optional)**: `docs/DSP-ABI.md`, `tools/gen-header.js` → `include/sp_vox.h` (48 parameter enums from `engine/limits.js`), `tests/core-abi.test.js` (12 pure modules audited, zero DOM/WebAudio).
