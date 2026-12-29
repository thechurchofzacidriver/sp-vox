# SP-VOX v7.1 — Spikes & Decision Log

## M0.1 — OfflineAudioContext AudioWorklet Spike
- **Date:** 2026-12-29
- **Environment:** Automated build sandbox (Node v18.20.4, Python 3.11.2; **no** Chromium/Playwright/WebKit browser binaries available).
- **Test Harness:** `tests/offline-spike.html`
  - **Test 1:** `OfflineAudioContext(2, sr*2, sr)` loading `engine/vocoder-core.js` then `engine/vocoder-worklet.js` (`data:` URL under `file:`, module URL under `http:`). Modulator = 220 Hz sine, Carrier = 110 Hz sawtooth. Checks non-zero samples > 0, zero non-finite values, and reasonable RMS (`1e-4 < rms < 2.0`).
  - **Test 2:** `OfflineAudioContext(8, sr, sr)` running an 8-channel experimental AudioWorklet (`sp-vox-8ch-spike`) outputting constant `(c+1)*0.1` per channel. Verifies multi-channel offline support (needed for M5 `sp-vox-mods`).
- **Browser Results:**
  - Chrome Desktop: *Pending manual run of `tests/offline-spike.html`*
  - WebKit (Safari / Playwright): *Pending manual run of `tests/offline-spike.html`*
  - Android Chrome: *Pending manual run of `tests/offline-spike.html`*
- **Decision (M7 Bounce Gate):** **Pending WebKit verification.** Keep a unified `bounce()` API boundary in M7. If Chrome + WebKit + Android Chrome all pass `tests/offline-spike.html` → **Plan A** (shared `buildGraph(ctx)` with worklets in `OfflineAudioContext`). If WebKit produces silence or rejects `addModule`/8-ch → **Plan B** (render pure DSP cores in a Worker over transferable `Float32Array` buffers; native FX chain only in `OfflineAudioContext`).

## M0.4 — Semantics Lock (Documented + Test-Locked)
- **`dynDepth` (UI label: `DYN (expand)`):** `d = 0` → free carrier, `d = 1` → full vocoder, `d > 1` → expansion (peaks unity, valleys compressed tighter). Final formula lands in M1:
  - `e = min(env, 1)`
  - `d <= 1`: `g = 1 + (e - 1) * d`
  - `d > 1`: `g = e * (1 + (e - 1) * (d - 1))` (at `d = 2`, `g = e^2`)
  - If `env > 1`: `g += (env - 1)` (linear pass-through above unity)
- **`envTilt`:** `+1` = high bands **faster**, low bands slower; base = `attackMs` / `releaseMs`. Formula lands in M1: `scale_i = clamp(2^(-envTilt * log2(center_i / 1000)), 0.25, 4)`.
- **`bandOffset`:** synthesis band uses `center[clamp(i + offset, 0, nb - 1)] * formantShift` (formantShift applied exactly once).
- **v6 `voice` slider migration (LOCKED by `tests/migration.test.js`):**
  - `voiceLevel = p.voice * 1.2`
  - `vocLevel = Math.cos(p.voice * Math.PI / 2)`
  - `voice = 0` → pure vocoder (`voiceLevel = 0`, `vocLevel = 1`)
  - `voice = 0.7` → `voiceLevel = 0.84`, `vocLevel ≈ 0.4540` (±1e-3)
  - `voice = 1` → PSOLA voice ("MY VOICE", `voiceLevel = 1.2`, `vocLevel ≈ 0`)
- **`NoteOwner`:** Full design and implementation land in M4 (`engine/note-owner.js`).
