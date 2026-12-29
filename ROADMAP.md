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
