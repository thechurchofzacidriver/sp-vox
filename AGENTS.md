# SP-VOX — Agent Notes

- Vanilla JS, no build step, no framework, no CDN. Offline-first.
- UI is Persian (RTL) with bundled `assets/Vazirmatn.woff2`. Code & identifiers in English.
- AudioWorklet load order: `engine/vocoder-core.js` MUST be loaded with `addModule` before `engine/vocoder-worklet.js`.
- Routing: vocoder -> saturator -> colour chain -> `autoMix.fxIn` and `space.input` (never `autoMix.bassIn`).
- Mic capture explicitly sets `{ echoCancellation: false, noiseSuppression: false, autoGainControl: false }`.
- Pure DSP core (`engine/vocoder-core.js`) has zero Web Audio dependencies and is tested with `node tests/core.test.js`.
- Never copy from `Hybrid-Web-Synthesizer/web` or `/Source` (AGPL).
