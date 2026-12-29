# SP-VOX DSP C ABI Specification (`v7.1 M8`)

This document defines the portable C ABI boundary matching the pure JavaScript DSP cores (`engine/vocoder-core.js`, `engine/carrier-core.js`, `engine/voice-core.js`, `engine/mod-core.js`, `engine/sampler-core.js`, `engine/hq-core.js`). Building a C++/VST3 binary is explicitly a non-goal of v7.1.

## Header
Generated automatically from `engine/limits.js`:
```bash
node tools/gen-header.js   # -> include/sp_vox.h
```

## Opaque Handle & Lifecycle
- `typedef struct sp_vox_handle sp_vox_handle;`
- `sp_vox_handle* sp_vox_create(double sample_rate, int num_bands);`
  - Supported `num_bands`: `16`, `24`, `32` (clamped `[8, 32]`).
  - Pre-allocates all internal filterbank, envelope, delay, and voice buffers.
- `void sp_vox_reset(sp_vox_handle* h);`
- `void sp_vox_destroy(sp_vox_handle* h);`

## Audio Processing (Real-Time Safe, Zero Allocation)
```c
void sp_vox_process(
  sp_vox_handle* h,
  const float* mod_in,
  const float* car_l,
  const float* car_r,
  float* out_l,
  float* out_r,
  int num_frames
);
```
- `mod_in`: mono modulator buffer (`num_frames` samples).
- `car_l`, `car_r`: stereo carrier buffers (`car_r` may be `NULL` for mono).
- `out_l`, `out_r`: stereo output buffers (`out_r` may be `NULL` for mono).

## Parameter Control
- `int sp_vox_set_param(sp_vox_handle* h, sp_vox_param_id id, float value);`
  - Returns `0` on success, non-zero on invalid handle or parameter ID.
  - Values are clamped against `SP_VOX_PARAM_MIN[id]` / `SP_VOX_PARAM_MAX[id]`.
- `int sp_vox_set_band_levels(sp_vox_handle* h, const float* levels, int count);`
- `float sp_vox_get_uv_conf(const sp_vox_handle* h);`
- `float sp_vox_get_reduction_db(const sp_vox_handle* h);`

## Pure Core Audit Rules
- Zero DOM (`document`, `window.location`) or WebAudio (`AudioContext`, `AudioWorkletProcessor`) dependencies.
- Zero per-sample heap allocations inside `processBlock`.
- All random generators seeded explicitly from `seed`.
