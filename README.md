# SP-VOX — Vocal Synth (v7.2)

Offline-first 16/24/32-band channel vocoder synthesizer with pure JS DSP cores, render-thread modulation matrix, 3-slot insert FX rack, and 40 curated presets.

## Run
No build step: open `index.html` directly from disk (`file://`) or serve locally:
```bash
python3 -m http.server 8000
```
Whenever a worklet or core file under `engine/` changes, regenerate inline sources:
```bash
node tools_build.js
```

## Node Tests
```bash
node tests/core.test.js
node tests/carrier.test.js
node tests/voice.test.js
node tests/map-arp.test.js
node tests/mod.test.js
node tests/tone.test.js
node tests/presets-fx.test.js
node tests/registry.test.js
node tests/migration.test.js
node tests/guard.test.js
node tests/text.test.js
node tests/pans.test.js
```

## Signal Path (v7.1)
- Modulator (recorded, file, text-voice, or live mic with EC/NS/AGC disabled) → Gate/Comp → Analysis bank + UV detector v2 + TD-PSOLA voice shifter
- Carrier (8-voice PolyBLEP v2 / external file or live mic + tanh 2x drive) → Wow/Flutter → Synthesis bank (`formantShift`, `bandOffset`, `dynDepth`, `envTilt`, `bandLevels[32]`)
- 3-part mixer (`vocLevel` + `voiceLevel` + dry `carrierLevel`) → `SP-GRAVITY` saturator → Insert FX rack (`pre`) → Single-pivot Tone (1 kHz) → BODY / HIGH / MAGIC → Tape → Pan → Synced Delay → Insert FX rack (`post`) → `autoMix.fxIn` & `space.input`
- Master `auto-mix` → PUSH (Limit/Clip) → Guard (`sp-vox-guard`) → Output & WAV recorder
