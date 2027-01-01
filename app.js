'use strict';
/* SP-VOX v4 — one-screen vocoder console: state, audio graph, clock and UI wiring. */
(() => {
  const $ = (id) => document.getElementById(id);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const UI = SP_VOX_UI, VIS = SP_VOX_VISUALS;
  const LIMITS = SP_VOX_LIMITS, SAFE_LIMITS = LIMITS.SAFE_LIMITS, RANGES = LIMITS.RANGES;
  const STORE = 'sp-vox-snapshots-v7', STORE_V6 = 'sp-vox-snapshots-v6';

  const BASE = {
    bands: 16, wave: 0, pitch: 0, formantSemis: 0, link: false,
    gateDb: -66, compThresh: -18, vol: 0.82,
    unvoiced: 0.35, unvoicedFreq: 5000, attackMs: 5, releaseMs: 40,
    detune: 12, noise: 0.08, release: 0.22, width: 0.6,
    body: 0.5, high: 0.55, magic: 0.25, push: 0.2, pushMode: 'limit', drive: 0.22, space: 0.25,
    ips: 15, wow: 0.12, flutter: 0.08, tapeSat: 0.2, delayMode: 'off', delayMix: 0.3,
    voice: 0, harmony: false, flatten: false, tune: false, retuneMs: 0,
    bpm: 112, root: 9, scale: 'minor',
    seqSmoothMs: 35, fSeqDiv: 1,
    fSeqOn: false, fSeq: new Array(16).fill(0),
    uSeqOn: false, uSeq: new Array(16).fill(0),
    pSeqOn: false, pSeq: new Array(16).fill(0),
    // v7.1 M1
    minFreq: 100, maxFreq: 8000, qScale: 1, dynDepth: 1, envTilt: 0,
    sibExc: 0, hfMode: 1, bandOffset: 0,
    uvZcrTh: 0.25, uvHfTh: 0.35, uvFluxTh: 1.5,
    bandLevels: new Array(32).fill(1),
    // v7.1 M2
    carrierSource: 'synth', extDrive: 0.3, extGain: 1,
    carrierLevel: 0, vocLevel: 1, voiceLevel: 0, tone: 0,
    // v7.1 M5
    seed: 12345, bendRange: 2,
    modSlots: Array.from({ length: 8 }, () => ({ src: 'lfo1', dst: 'cutoff', depth: 0, on: false })),
    midiMap: {},
    // carrier+ voice shaping
    cutoff: 18000, res: 0, filtEnv: 0, aMs: 12, dMs: 200, sus: 1, unison: 1, uniSpread: 0.3, glideMs: 0, mono: false,
    // arpeggiator
    arpOn: false, arpLatch: false, arpDir: 'up', arpOct: 1, arpDiv: 4, arpGate: 0.8,
    // LFOs of the mod matrix
    lfo1Shape: 'sine', lfo1Rate: 1.5, lfo2Shape: 'tri', lfo2Rate: 0.5,
    // v7.1 M6
    fxSlots: SP_VOX_FX_RACK.defaultSlots()
  };
  const LANES = { formant: { on: 'fSeqOn', data: 'fSeq' }, unvoiced: { on: 'uSeqOn', data: 'uSeq' }, pan: { on: 'pSeqOn', data: 'pSeq' } };
  const FACTORY = [
    { label: 'Clear', bands: 24, unvoiced: 0.42, high: 0.65, gateDb: -60, compThresh: -22, detune: 10 },
    { label: 'Classic Robot', bands: 16, pitch: -2, formantSemis: -2, link: true, unvoiced: 0.18, drive: 0.36, detune: 6, magic: 0.35 },
    { label: 'Glitch Beat', bands: 24, wave: 0, formantSemis: 0, delayMode: 'slap', magic: 0.55, fSeqOn: true,
      fSeq: [0, 2, -2, 3, 0, 1, -3, 4, 0, 2, -1, 4, -2, 1, 3, -3], pSeqOn: true,
      pSeq: [-8, 8, -8, 8, 0, 0, -10, 10, -8, 8, -8, 8, 0, 0, 10, -10] },
    { label: 'Deep Bass', wave: 1, pitch: -5, formantSemis: -5, link: true, body: 0.75, high: 0.4, drive: 0.48, detune: 18, release: 0.28, ips: 7.5, tapeSat: 0.45 },
    { label: 'Space Pad', bands: 32, wave: 3, formantSemis: 3, detune: 26, noise: 0.18, release: 0.9, space: 0.7, width: 1, delayMode: 'ping', wow: 0.35, gateDb: -72 },
    { label: 'Believe', voice: 1, tune: true, retuneMs: 0, high: 0.7, magic: 0.45, delayMode: 'slap', delayMix: 0.18, scale: 'minor' }
  ];

  // Anything from storage, a file or a link goes through here.
  function sanitize(src, base = BASE) {
    const out = {};
    for (const k of Object.keys(BASE)) {
      const d = base[k], v = src && src[k];
      if (k === 'bandLevels') out[k] = Array.isArray(v) && v.length >= 16 ? Array.from({ length: 32 }, (_, i) => clamp(Number.isFinite(+v[i]) ? +v[i] : 1, RANGES.bandLevel[0], RANGES.bandLevel[1])) : d.slice();
      else if (k === 'modSlots') out[k] = Array.from({ length: 8 }, (_, i) => {
        const s = Array.isArray(v) && v[i] ? v[i] : d[i];
        const srcName = ModCore.CHANNELS.includes(s.src) ? s.src : 'lfo1';
        const dstName = ModCore.DESTINATIONS[s.dst] ? s.dst : 'cutoff';
        return { src: srcName, dst: dstName, depth: clamp(Number.isFinite(+s.depth) ? +s.depth : 0, -1, 1), on: !!s.on };
      });
      else if (k === 'midiMap') out[k] = (v && typeof v === 'object' && !Array.isArray(v)) ? Object.assign({}, v) : {};
      else if (k === 'fxSlots') out[k] = SP_VOX_FX_RACK.sanitizeSlots(v);
      else if (Array.isArray(d)) out[k] = Array.isArray(v) && v.length === 16 ? v.map((n) => clamp(Math.round(+n) || 0, -12, 12)) : d.slice();
      else if (typeof d === 'number') out[k] = Number.isFinite(v) ? v : d;
      else out[k] = typeof v === typeof d ? v : d;
    }
    for (const k in out) {
      if (RANGES[k] && typeof out[k] === 'number') out[k] = clamp(out[k], RANGES[k][0], RANGES[k][1]);
    }
    out.pitch = Math.round(out.pitch);
    out.unison = Math.round(out.unison);
    out.arpOct = Math.round(out.arpOct);
    if (!SP_VOX_ARP.DIRS.includes(out.arpDir)) out.arpDir = 'up';
    if (![2, 4, 6, 8].includes(out.arpDiv)) out.arpDiv = 4;
    ['lfo1Shape', 'lfo2Shape'].forEach((k) => { if (!ModCore.LFO_SHAPES.includes(out[k])) out[k] = BASE[k]; });
    out.root = Math.round(out.root);
    if (![16, 24, 32].includes(out.bands)) out.bands = 16;
    out.hfMode = [0, 1, 2].includes(Math.round(out.hfMode)) ? Math.round(out.hfMode) : 1;
    out.bandOffset = clamp(Math.round(out.bandOffset), RANGES.bandOffset[0], RANGES.bandOffset[1]);
    if (![0, 1, 2, 3].includes(out.wave)) out.wave = 0;
    if (![1, 2].includes(out.fSeqDiv)) out.fSeqDiv = 1;
    if (![7.5, 15].includes(out.ips)) out.ips = 15;
    if (!['off', 'slap', 'ping'].includes(out.delayMode)) out.delayMode = 'off';
    if (!['clip', 'limit'].includes(out.pushMode)) out.pushMode = 'limit';
    if (!SP_VOX_CARRIER.SCALES[out.scale]) out.scale = 'minor';
    if (!['synth', 'file', 'live'].includes(out.carrierSource)) out.carrierSource = 'synth';
    // v6 preset migration: if vocLevel/voiceLevel absent in src, derive from v6 voice slider
    if (src && src.voice !== undefined && src.vocLevel === undefined && src.voiceLevel === undefined) {
      const vm = LIMITS.voiceMacro(out.voice);
      out.voiceLevel = vm.voiceLevel;
      out.vocLevel = vm.vocLevel;
    }
    return out;
  }

  let snapshots = FACTORY.map((s) => ({ label: s.label, data: sanitize(s) }));
  try {
    const rawV7 = localStorage.getItem(STORE);
    const saved = JSON.parse(rawV7 || localStorage.getItem(STORE_V6));
    if (Array.isArray(saved)) saved.slice(0, snapshots.length).forEach((s, i) => { if (s && s.data) snapshots[i].data = sanitize(s.data, snapshots[i].data); });
    if (!rawV7 && Array.isArray(saved)) { try { localStorage.setItem(STORE, JSON.stringify(snapshots)); } catch (e) {} }
  } catch (e) {}

  let p = sanitize(snapshots[0].data);
  const live = { safe: true, activeSnap: 0, saveArmed: false, freeze: false, hold: false, seqOn: false, drumOn: false, lane: 'formant', octave: 3 };
  const offset = { formant: 0, unvoiced: 0, pan: 0 };

  let ctx = null, ready = null, mix = null, space = null, drums = null, color = null, push = null;
  let sat = null, voc = null, modIn = null, carrier = null, recorder = null, wavUrl = null;
  let micStream = null, micSrc = null, linkOffset = 0;
  let guard = null, silenced = false, voice = null, voiceGain = null, vocGain = null;
  let synthBus = null, carDryGain = null, extIn = null, extShaper = null, extGainNode = null;
  let extFileBuf = null, extFileSrc = null, extMicStream = null, extMicSrc = null, lastExtDrive = -1;
  let modsNode = null, modSplitter = null, modGains = [], midiLearnArmed = false, midiLearnKey = 'formantSemis';
  let fxKey = '', toneInvert = null, arpTimer = 0, arpNote = null;
  const arp = SP_VOX_ARP.createArp();
  let fxRack = null, abSlot = 'A', abBuf = { A: null, B: null }, undoStack = [], bypassOn = false, presetCat = 'All';
  const dragPans = [];
  const levels = new Float32Array(32), targets = new Float32Array(32);
  let gr = 0, uvConf = 0;
  let centers = VocoderCore.computeBandCenters(p.bands, 100, 8000);

  let toastTimer = 0;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }
  const status = (s) => { $('status').textContent = s; };

  /* ===== audio graph ===== */
  async function initAudio() {
    if (!ready) ready = createAudio().catch((err) => { ready = null; status('audio failed'); toast('Audio could not start; try a current Chrome or Edge'); throw err; });
    await ready;
    if (ctx.state !== 'running') { try { await ctx.resume(); } catch (e) {} }
  }

  function useInlineWorklets() {
    // blob: URLs are refused for worklets on file:// pages; data: URLs are accepted
    const blob = (code) => 'data:text/javascript;charset=utf-8,' + encodeURIComponent(code);
    const s = window.SP_VOX_SOURCES;
    window.__SPVOX_CORE_URL = blob(s.core);
    window.__SPVOX_VOC_WORKLET_URL = blob(s.vocoder);
    window.__SPVOX_VOICE_CORE_URL = blob(s.voiceCore);
    window.__SPVOX_VOICE_URL = blob(s.voice);
    window.__SPVOX_SAT_WORKLET_URL = blob(s.sat);
    window.__SPVOX_CAPTURE_URL = blob(s.capture);
    window.__SPVOX_GUARD_URL = blob(s.guard);
    window.__SPVOX_CARRIER_CORE_URL = blob(s.carrierCore);
    window.__SPVOX_CARRIER_WORKLET_URL = blob(s.carrier);
    window.__SPVOX_SAMPLER_CORE_URL = blob(s.samplerCore);
    window.__SPVOX_SAMPLER_WORKLET_URL = blob(s.sampler);
    window.__SPVOX_MOD_CORE_URL = blob(s.modCore);
    window.__SPVOX_MODS_URL = blob(s.mods);
    window.__SPVOX_CRUSHER_URL = blob(s.crusher);
  }

  async function createAudio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!ctx) ctx = new AC();
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch (e) {} }
    if (!ctx.audioWorklet) throw new Error('AudioWorklet unavailable');
    if (location.protocol === 'file:') useInlineWorklets();
    await ctx.audioWorklet.addModule(window.__SPVOX_CORE_URL || './engine/vocoder-core.js');
    await ctx.audioWorklet.addModule(window.__SPVOX_VOC_WORKLET_URL || './engine/vocoder-worklet.js');

    push = SP_VOX_COLOR.createPush(ctx);
    await ctx.audioWorklet.addModule(window.__SPVOX_GUARD_URL || './engine/guard-worklet.js');
    guard = new AudioWorkletNode(ctx, 'sp-vox-guard', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
    guard.__final = true;
    push.output.connect(guard);
    guard.connect(ctx.destination);
    mix = SP_AUTOMIX.create(ctx, { masterVol: p.vol, dest: push.input });
    space = SP_SPACE.create(ctx, mix.fxIn);
    drums = SP_VOX_DRUMS.create(ctx, mix.drumIn, space.drumSend);
    color = SP_VOX_COLOR.create(ctx);
    // 3-slot insert rack: "pre" sits before the colour chain, "post" after it
    await ctx.audioWorklet.addModule(window.__SPVOX_CRUSHER_URL || './engine/crusher-worklet.js');
    fxRack = SP_VOX_FX_RACK.createRack(ctx, p.fxSlots);
    fxKey = JSON.stringify(p.fxSlots);
    fxRack.preOut.connect(color.input);
    color.output.connect(fxRack.postIn);
    fxRack.postOut.connect(mix.fxIn);
    fxRack.postOut.connect(space.input);

    try {
      await ctx.audioWorklet.addModule(window.__SPVOX_SAT_WORKLET_URL || './engine/dsp-worklet.js');
      sat = new AudioWorkletNode(ctx, 'gravity-saturator', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
      sat.parameters.get('mode').value = 0;
      sat.parameters.get('warmth').value = 0.45;
      sat.connect(fxRack.preIn);
    } catch (e) { sat = null; }

    voc = new AudioWorkletNode(ctx, 'sp-vox-vocoder', {
      numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { numBands: p.bands }
    });
    vocGain = ctx.createGain();
    voc.connect(vocGain); vocGain.connect(sat || fxRack.preIn);
    await ctx.audioWorklet.addModule(window.__SPVOX_VOICE_CORE_URL || './engine/voice-core.js');
    await ctx.audioWorklet.addModule(window.__SPVOX_VOICE_URL || './engine/voice-worklet.js');
    voice = new AudioWorkletNode(ctx, 'sp-vox-voice', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    voiceGain = ctx.createGain(); voiceGain.gain.value = 0;
    voice.connect(voiceGain); voiceGain.connect(fxRack.preIn);
    voc.port.onmessage = (e) => {
      if (!e.data || e.data.type !== 'meter') return;
      targets.set(e.data.levels.subarray(0, 32));
      gr = e.data.gr || 0;
      uvConf = e.data.uvConf || 0;
    };
    modIn = ctx.createGain();
    modIn.connect(voc, 0, 0);
    modIn.connect(voice);
    color.carrierOut.connect(voc, 0, 1);
    carDryGain = ctx.createGain(); carDryGain.gain.value = 0;
    color.carrierOut.connect(carDryGain); carDryGain.connect(fxRack.preIn);
    synthBus = ctx.createGain(); synthBus.gain.value = 1;
    synthBus.connect(color.carrierIn);
    extIn = ctx.createGain(); extIn.gain.value = 1;
    extShaper = ctx.createWaveShaper(); extShaper.oversample = '2x';
    extGainNode = ctx.createGain(); extGainNode.gain.value = 0;
    extIn.connect(extShaper); extShaper.connect(extGainNode); extGainNode.connect(color.carrierIn);
    carrier = await SP_VOX_CARRIER.create(ctx, synthBus);

    // v7.1 M5 render-thread modulation matrix (1 worklet + 1 splitter + up to 8 slot gains)
    try {
      await ctx.audioWorklet.addModule(window.__SPVOX_MOD_CORE_URL || './engine/mod-core.js');
      await ctx.audioWorklet.addModule(window.__SPVOX_MODS_URL || './engine/mod-worklet.js');
      modsNode = new AudioWorkletNode(ctx, 'sp-vox-mods', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [8], processorOptions: { seed: p.seed }
      });
      modSplitter = ctx.createChannelSplitter(8);
      modIn.connect(modsNode);
      modsNode.connect(modSplitter);
      modGains = Array.from({ length: 8 }, () => ctx.createGain());
      toneInvert = ctx.createGain(); toneInvert.gain.value = -1;
      routeModSlots();
    } catch (e) { modsNode = null; }

    recorder = SP_VOX_RECORDER.create(ctx, modIn);
    recorder.setPhraseBuffer(textBuffer(DEMO));
    drawWave(); apply(); sendPans();
    status('audio on');
  }

  function apply() {
    if (!ctx || !voc) return;
    const t = ctx.currentTime;
    const par = (name, v, tau = 0.03) => voc.parameters.get(name).setTargetAtTime(v, t, tau);
    par('formantShift', ratio());
    par('unvoicedLevel', unvoicedNow());
    par('unvoicedFreq', p.unvoicedFreq);
    par('attackMs', p.attackMs);
    par('releaseMs', p.releaseMs);
    par('gateDb', p.gateDb <= -71.5 ? -90 : p.gateDb, 0.01);
    par('compDb', p.compThresh);
    par('minFreq', p.minFreq);
    par('maxFreq', p.maxFreq);
    par('qScale', p.qScale);
    par('dynDepth', safe(p.dynDepth, SAFE_LIMITS.dynDepth));
    par('envTilt', p.envTilt);
    par('sibExc', p.sibExc);
    voc.parameters.get('freeze').setValueAtTime(live.freeze ? 1 : 0, t);
    voc.port.postMessage({ type: 'params', hfMode: p.hfMode, bandOffset: p.bandOffset, uvZcrTh: p.uvZcrTh, uvHfTh: p.uvHfTh, uvFluxTh: p.uvFluxTh, bandLevels: p.bandLevels });
    carrier.setParams({ wave: p.wave, pitchSemis: p.pitch, detune: p.detune, noise: p.noise, release: p.release,
      cutoff: p.cutoff, res: safe(p.res, 0.75), filtEnv: p.filtEnv, aMs: p.aMs, dMs: p.dMs, sus: p.sus,
      unison: p.unison, uniSpread: p.uniSpread, glideMs: p.glideMs, mono: p.mono });
    const nextFx = JSON.stringify(p.fxSlots);
    if (fxRack && nextFx !== fxKey) { fxKey = nextFx; fxRack.setSlots(p.fxSlots); }
    if (modsNode) modsNode.port.postMessage({ type: 'params', lfo1: { shape: p.lfo1Shape, rateHz: p.lfo1Rate }, lfo2: { shape: p.lfo2Shape, rateHz: p.lfo2Rate } });
    syncArp();
    if (sat) sat.parameters.get('drive').setTargetAtTime(safe(p.drive, SAFE_LIMITS.drive), t, 0.03);
    voiceGain.gain.setTargetAtTime(bypassOn ? 1 : p.voiceLevel, t, 0.03);
    vocGain.gain.setTargetAtTime(bypassOn ? 0 : p.vocLevel, t, 0.03);
    if (carDryGain) carDryGain.gain.setTargetAtTime(bypassOn ? 0 : p.carrierLevel, t, 0.03);
    const isExt = p.carrierSource !== 'synth';
    if (synthBus) synthBus.gain.setTargetAtTime(isExt ? 0 : 1, t, 0.02);
    if (extShaper) {
      const ed = safe(p.extDrive, SAFE_LIMITS.extDrive);
      if (Math.abs(ed - lastExtDrive) > 0.005) { lastExtDrive = ed; extShaper.curve = SP_VOX_COLOR.extDriveCurve(ed); }
    }
    if (extGainNode) extGainNode.gain.setTargetAtTime(isExt && !silenced ? p.extGain : 0, t, 0.02);
    sendVoice();
    color.update(live.safe ? Object.assign({}, p, { magic: safe(p.magic, SAFE_LIMITS.magic), high: safe(p.high, SAFE_LIMITS.high), delayMix: safe(p.delayMix, SAFE_LIMITS.delayMix), tapeSat: safe(p.tapeSat, SAFE_LIMITS.tapeSat) }) : p);
    push.update(p);
    color.pan.setTargetAtTime(p.pSeqOn ? offset.pan / 12 : 0, t, 0.02);
    // the space engine's own delay stays muted (space.y = 0): tempo delay lives in the colour chain
    space.update({ v: { space: { x: p.space, y: 0, z: p.space * 0.5 }, flow: { z: 0 } }, bpm: p.bpm, gravity: 0, fx: { wash: false }, delayDiv: '3/16', freeze: false, t });
    mix.masterOut.gain.setTargetAtTime(p.vol, t, 0.025);
  }
  const midiHz = (n) => 440 * Math.pow(2, (n - 69) / 12);
  const singable = (hz) => { while (hz > 520) hz /= 2; while (hz < 90) hz *= 2; return hz; };
  function sendVoice() {
    if (!voice) return;
    const map = pans();
    voice.port.postMessage({
      gateDb: p.gateDb <= -71.5 ? -90 : p.gateDb, compDb: p.compThresh,
      semis: p.pitch, formant: ratio(), flatten: p.flatten, tune: p.tune, retuneMs: p.retuneMs,
      scale: SP_VOX_CARRIER.SCALES[p.scale].map((n) => (n + p.root) % 12), flatHz: midiHz(48 + p.root),
      voices: p.harmony && p.voice > 0 ? Object.keys(map).map(Number).sort((a, b) => a - b).slice(0, 6).map((n) => ({ hz: singable(midiHz(n)), pan: map[n] })) : []
    });
  }
  // SAFE keeps the ranges that turn into quacks and shrieks out of reach during a show
  const safe = (v, max) => (live.safe ? Math.min(v, max) : v);
  const ratio = () => { const lim = live.safe ? SAFE_LIMITS.formantSemis : RANGES.formantSemis[1]; return Math.pow(2, clamp(p.formantSemis + (p.fSeqOn ? offset.formant : 0), -lim, lim) / 12); };
  const unvoicedNow = () => safe(clamp(p.unvoiced + (p.uSeqOn ? offset.unvoiced / 12 : 0), RANGES.unvoiced[0], RANGES.unvoiced[1]), SAFE_LIMITS.unvoiced);

  /* ===== knobs ===== */
  const pct = (v) => Math.round(v * 100) + '%';
  const signed = (v) => (v > 0 ? '+' : '') + Math.round(v);
  function param(key, label, min, max, fmt, extra = {}) {
    return Object.assign({
      key, label, min, max, fmt, def: BASE[key],
      get: () => p[key],
      set: (v) => { p[key] = v; apply(); refresh(key); }
    }, extra);
  }
  const controls = {};
  function refresh(key) { if (controls[key]) controls[key].sync(); }

  // LINK keeps the distance between pitch and formant fixed, so nothing drifts.
  function setPitch(v, linked = true) {
    p.pitch = clamp(Math.round(v), -12, 12);
    if (p.link && linked) p.formantSemis = clamp(p.pitch - linkOffset, -12, 12);
    apply(); refresh('pitch'); refresh('formantSemis');
  }
  function setFormant(v, linked = true) {
    p.formantSemis = clamp(v, -12, 12);
    if (p.link && linked) p.pitch = clamp(Math.round(p.formantSemis + linkOffset), -12, 12);
    apply(); refresh('pitch'); refresh('formantSemis');
  }

  function buildControls() {
    const add = (host, o, maker = UI.knob) => { controls[o.key] = maker($(host), o); };
    add('pitchHost', param('pitch', 'PITCH', -12, 12, (v) => signed(v) + ' st', { step: 1, set: (v) => setPitch(v) }));
    add('formantHost', param('formantSemis', 'FORMANT', -12, 12, (v) => Math.pow(2, v / 12).toFixed(2) + 'x', { color: '#a78bfa', set: (v) => setFormant(v) }));
    add('faders', param('gateDb', 'GATE', -72, -6, (v) => (v <= -71.5 ? 'off' : Math.round(v) + ' dB')), UI.fader);
    add('faders', param('compThresh', 'COMP', -36, 0, (v) => (v > -0.5 ? 'off' : Math.round(v) + ' dB')), UI.fader);
    add('faders', param('vol', 'GAIN', 0, 1, pct), UI.fader);

    add('colorKnobs', param('body', 'BODY', 0, 1, pct, { color: '#ff8a65' }));
    add('colorKnobs', param('high', 'HIGH', 0, 1, pct, { color: '#8fd8ff' }));
    add('colorKnobs', param('magic', 'MAGIC', 0, 1, pct, { color: '#ff6bd0' }));
    add('colorKnobs', param('push', 'PUSH', 0, 1, (v) => '+' + (v * 12).toFixed(1) + ' dB', { color: '#ff6b7a' }));
    add('colorKnobs', param('unvoiced', 'SIBILANCE', 0, 1, pct));
    add('colorKnobs', param('unvoicedFreq', 'SIB FREQ', 2500, 7500, (v) => (v / 1000).toFixed(1) + ' kHz', { step: 100 }));
    add('colorKnobs', param('drive', 'DRIVE', 0, 1, pct));
    add('colorKnobs', param('space', 'SPACE', 0, 1, pct, { color: '#a78bfa' }));

    add('tapeKnobs', param('wow', 'WOW', 0, 1, pct));
    add('tapeKnobs', param('flutter', 'FLUTTER', 0, 1, pct));
    add('tapeKnobs', param('tapeSat', 'BIAS/SAT', 0, 1, pct));
    add('tapeKnobs', param('delayMix', 'DELAY', 0, 0.8, pct, { color: '#5fd6a4' }));

    add('carKnobs', param('detune', 'DETUNE', 0, 50, (v) => Math.round(v) + ' ct', { step: 1 }));
    add('carKnobs', param('noise', 'AIR', 0, 1, pct));
    add('carKnobs', param('width', 'WIDTH', 0, 1, pct, { color: '#a78bfa', set: (v) => { p.width = v; dragPans.length = 0; sendPans(); refresh('width'); } }));
    add('carKnobs', param('release', 'DECAY', 0.03, 2, (v) => v.toFixed(2) + ' s'));
    add('carKnobs', param('attackMs', 'ATTACK', 1, 60, (v) => Math.round(v) + ' ms', { step: 1 }));
    add('carKnobs', param('releaseMs', 'HOLD', 10, 300, (v) => Math.round(v) + ' ms', { step: 1 }));
  }

  /* ===== switches ===== */
  function seg(id, get, set) {
    $(id).addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      set(b.dataset.v); paint(); apply();
    });
    segs.push(() => $$(`#${id} button`).forEach((b) => b.classList.toggle('on', b.dataset.v === String(get()))));
  }
  const segs = [];

  function paint() {
    segs.forEach((fn) => fn());
    const on = (id, v) => $(id).classList.toggle('on', !!v);
    on('linkBtn', p.link); on('freezeBtn', live.freeze); on('holdBtn', live.hold);
    on('seqBtn', live.seqOn); on('drumBtn', live.drumOn);
    on('snapSave', live.saveArmed);
    on('safeBtn', live.safe);
    on('harmBtn', p.harmony); on('flatBtn', p.flatten); on('tuneBtn', p.tune);
    $('voiceMix').value = Math.round(p.voice * 100);
    on('laneOn', p[LANES[live.lane].on]);
    on('loopBtn', recorder && recorder.isPlaying());
    on('liveBtn', micStream);
    $('bpmVal').textContent = p.bpm;
    $('octVal').textContent = 'C' + (live.octave - 1);
    $$('#snaps button').forEach((b, i) => b.classList.toggle('on', i === live.activeSnap));
    $('root').value = p.root; $('scale').value = p.scale;
    paintGrid();
    if ($('minFreqIn')) {
      $('minFreqIn').value = p.minFreq; $('minFreqVal').textContent = Math.round(p.minFreq);
      $('maxFreqIn').value = p.maxFreq; $('maxFreqVal').textContent = (p.maxFreq / 1000).toFixed(p.maxFreq >= 10000 ? 0 : 1) + 'k';
      $('qScaleIn').value = p.qScale; $('qScaleVal').textContent = p.qScale.toFixed(1);
      $('dynDepthIn').value = p.dynDepth; $('dynDepthVal').textContent = p.dynDepth.toFixed(2);
      $('envTiltIn').value = p.envTilt; $('envTiltVal').textContent = p.envTilt.toFixed(1);
      $('sibExcIn').value = p.sibExc; $('sibExcVal').textContent = Math.round(p.sibExc * 100) + '%';
      $('offVal').textContent = (p.bandOffset > 0 ? '+' : '') + p.bandOffset;
    }
    if ($('extDriveIn')) {
      $('extDriveIn').value = p.extDrive; $('extDriveVal').textContent = Math.round(p.extDrive * 100) + '%';
      $('extGainIn').value = p.extGain; $('extGainVal').textContent = Math.round(p.extGain * 100) + '%';
      $('vocLevelIn').value = p.vocLevel; $('vocLevelVal').textContent = Math.round(p.vocLevel * 100) + '%';
      $('voiceLevelIn').value = p.voiceLevel; $('voiceLevelVal').textContent = Math.round(p.voiceLevel * 100) + '%';
      $('carrierLevelIn').value = p.carrierLevel; $('carrierLevelVal').textContent = Math.round(p.carrierLevel * 100) + '%';
      $('toneIn').value = p.tone; $('toneVal').textContent = p.tone.toFixed(2);
      $('bendRangeIn').value = p.bendRange; $('bendRangeVal').textContent = p.bendRange + ' st';
    }
    if ($('synthDrawer')) paintSynth();
    if ($('lfoRows')) {
    }
  }

  /* ===== carrier+, arp, insert FX and LFO panels ===== */
  const SYNTH_SLIDERS = [
    ['cutoff', 'CUTOFF', 80, 18000, 10, (v) => (v >= 1000 ? (v / 1000).toFixed(1) + 'k' : Math.round(v))],
    ['res', 'RESO', 0, 0.9, 0.01], ['filtEnv', 'FILT ENV', -1, 1, 0.02],
    ['aMs', 'ATTACK', 1, 2000, 1, (v) => Math.round(v) + 'ms'], ['dMs', 'DECAY', 5, 3000, 5, (v) => Math.round(v) + 'ms'],
    ['sus', 'SUSTAIN', 0, 1, 0.01], ['unison', 'UNISON', 1, 5, 1, (v) => v + 'x'], ['uniSpread', 'SPREAD', 0, 1, 0.01],
    ['glideMs', 'GLIDE', 0, 500, 5, (v) => Math.round(v) + 'ms']
  ];
  const ARP_SLIDERS = [['arpOct', 'OCTAVES', 1, 4, 1, (v) => v], ['arpGate', 'GATE', 0.1, 1, 0.05]];
  const LFO_SLIDERS = [['lfo1Rate', 'LFO1 Hz', 0.05, 10, 0.05, (v) => v.toFixed(2)], ['lfo2Rate', 'LFO2 Hz', 0.05, 10, 0.05, (v) => v.toFixed(2)]];
  function sliderRows(host, rows) {
    rows.forEach(([key, label, min, max, stp, fmt]) => {
      const l = document.createElement('label');
      const i = document.createElement('input'), o = document.createElement('output');
      i.type = 'range'; i.min = min; i.max = max; i.step = stp; i.dataset.p = key;
      i.setAttribute('aria-label', label);
      i.addEventListener('input', () => { p[key] = +i.value; apply(); paint(); });
      o.dataset.o = key; o.fmt = fmt || ((v) => Math.round(v * 100) + '%');
      l.append(label, i, o); host.appendChild(l);
    });
  }
  const select = (values, value, onChange, label) => {
    const s = document.createElement('select');
    s.setAttribute('aria-label', label);
    values.forEach(([v, t]) => s.add(new Option(t, v)));
    s.value = value; s.addEventListener('change', () => onChange(s.value));
    return s;
  };
  function paintSynth() {
    $$('[data-p]').forEach((i) => { i.value = p[i.dataset.p]; });
    $$('[data-o]').forEach((o) => { o.textContent = o.fmt(p[o.dataset.o]); });
    ['mono', 'arpOn', 'arpLatch'].forEach((k) => $(k + 'Btn').classList.toggle('on', p[k]));
    $('arpDir').value = p.arpDir; $('arpDiv').value = p.arpDiv;
    $('lfo1Shape').value = p.lfo1Shape; $('lfo2Shape').value = p.lfo2Shape;
  }
  function buildFxRows() {
    const host = $('fxSlots'); host.innerHTML = '';
    p.fxSlots.forEach((slot, idx) => {
      const row = document.createElement('div'); row.className = 'fx-row';
      const patch = (k, v) => {
        const next = p.fxSlots.map((s) => Object.assign({}, s));
        next[idx][k] = v;
        if (k === 'type') next[idx].params = SP_VOX_FX_RACK.defaultParams(v);
        p.fxSlots = SP_VOX_FX_RACK.sanitizeSlots(next); apply(); buildFxRows();
      };
      const on = document.createElement('button');
      on.type = 'button'; on.className = 'btn' + (slot.on ? ' on' : ''); on.textContent = slot.on ? 'ON' : 'OFF';
      on.addEventListener('click', () => patch('on', !slot.on));
      const type = select(SP_VOX_FX_RACK.FX_TYPES.map((t) => [t, t.toUpperCase()]), slot.type, (v) => patch('type', v), 'Effect ' + (idx + 1));
      const pos = select([['pre', 'PRE'], ['post', 'POST']], slot.pos, (v) => patch('pos', v), 'Position');
      const mixIn = document.createElement('input');
      mixIn.type = 'range'; mixIn.min = 0; mixIn.max = 1; mixIn.step = 0.02; mixIn.value = slot.mix; mixIn.setAttribute('aria-label', 'Effect mix');
      mixIn.addEventListener('change', () => patch('mix', +mixIn.value));
      row.append(on, type, pos, mixIn);
      // EQ needs its three gains to do anything
      if (slot.type === 'eq3') ['loG', 'midG', 'hiG'].forEach((k) => {
        const l = document.createElement('label'); l.className = 'eq-band'; l.textContent = k.replace('G', '').toUpperCase();
        const g = document.createElement('input');
        g.type = 'range'; g.min = -12; g.max = 12; g.step = 1; g.value = slot.params[k];
        g.addEventListener('change', () => patch('params', Object.assign({}, p.fxSlots[idx].params, { [k]: +g.value })));
        l.appendChild(g); row.appendChild(l);
      });
      host.appendChild(row);
    });
  }
  function buildPanels() {
    sliderRows($('synthSliders'), SYNTH_SLIDERS);
    sliderRows($('arpSliders'), ARP_SLIDERS);
    sliderRows($('lfoRows'), LFO_SLIDERS);
    const shapes = ModCore.LFO_SHAPES.map((s) => [s, s.toUpperCase()]);
    ['lfo1Shape', 'lfo2Shape'].forEach((k, i) => {
      const s = select(shapes, p[k], (v) => { p[k] = v; apply(); }, 'LFO' + (i + 1) + ' shape');
      s.id = k; $('lfoShapes').append('LFO' + (i + 1), s);
    });
    const dir = select(SP_VOX_ARP.DIRS.map((d) => [d, d.toUpperCase()]), p.arpDir, (v) => { p.arpDir = v; apply(); }, 'Arp direction');
    dir.id = 'arpDir';
    const div = select([['2', '1/8'], ['4', '1/16'], ['6', '1/16T'], ['8', '1/32']], p.arpDiv, (v) => { p.arpDiv = +v; apply(); }, 'Arp rate');
    div.id = 'arpDiv';
    $('arpRow').append(dir, div);
    const toggle = (k) => $(k + 'Btn').addEventListener('click', () => {
      initAudio().then(() => {
        if (k === 'mono') releaseAll();
        p[k] = !p[k];
        if (k === 'arpLatch' && !p[k]) releaseAll();
        apply(); paint();
      }).catch(() => {});
    });
    ['mono', 'arpOn', 'arpLatch'].forEach(toggle);
    const drawer = (btn, id, onOpen) => {
      $(btn).addEventListener('click', () => {
        const open = $(id).hidden;
        $$('.drawer').forEach((d) => { d.hidden = true; });
        $(id).hidden = !open;
        if (open && onOpen) onOpen();
      });
    };
    drawer('mixDrawerBtn', 'mixDrawer');
    drawer('modDrawerBtn', 'modDrawer', () => { buildModUI(); paint(); });
    drawer('synthDrawerBtn', 'synthDrawer', paint);
    drawer('fxDrawerBtn', 'fxDrawer', buildFxRows);
    drawer('moreDrawerBtn', 'moreDrawer');
    $$('.drawer .drawer-close').forEach((b) => b.addEventListener('click', () => { b.closest('.drawer').hidden = true; }));
  }

  function setBands(n) {
    p.bands = n;
    centers = VocoderCore.computeBandCenters(n, p.minFreq, p.maxFreq);
    if (voc) voc.port.postMessage({ type: 'setBands', numBands: n });
  }

  /* ===== sequencer lanes ===== */
  const cells = [];
  function buildGrid() {
    const grid = $('grid16');
    for (let i = 0; i < 16; i++) {
      const c = document.createElement('div');
      c.className = 'step'; c.innerHTML = '<i></i>';
      grid.appendChild(c); cells.push(c);
    }
    let drawing = false;
    const draw = (e) => {
      const r = grid.getBoundingClientRect();
      const i = clamp(Math.floor(((e.clientX - r.left) / r.width) * 16), 0, 15);
      p[LANES[live.lane].data][i] = Math.round((1 - clamp((e.clientY - r.top) / r.height, 0, 1) * 2) * 12);
      paintGrid();
    };
    grid.addEventListener('pointerdown', (e) => { e.preventDefault(); drawing = true; grid.setPointerCapture(e.pointerId); draw(e); });
    grid.addEventListener('pointermove', (e) => { if (drawing) draw(e); });
    grid.addEventListener('pointerup', () => { drawing = false; });
    grid.addEventListener('pointercancel', () => { drawing = false; });
  }
  function paintGrid() {
    const data = p[LANES[live.lane].data];
    cells.forEach((c, i) => {
      const bar = c.firstChild, h = Math.abs(data[i]) / 12 * 48;
      bar.style.top = (data[i] >= 0 ? 50 - h : 50) + '%';
      bar.style.height = Math.max(2, h) + '%';
    });
    $('grid16').classList.toggle('off', !p[LANES[live.lane].on]);
  }

  /* ===== clock: look-ahead scheduling, tempo changes never restart the bar ===== */
  let timer = 0, step = 0, nextTime = 0, seqNotes = [], generation = 0;
  const running = () => live.seqOn || live.drumOn || p.fSeqOn || p.uSeqOn || p.pSeqOn;
  const later = (t, fn) => { const gen = generation; setTimeout(() => { if (gen === generation) fn(); }, Math.max(0, (t - ctx.currentTime) * 1000)); };

  function releaseSeqChord() {
    seqNotes.forEach((n) => releaseNote(n, 'seq')); seqNotes = [];
    $$('#chords button').forEach((b) => b.classList.remove('seq'));
  }
  function schedule(s, t) {
    if (live.drumOn) drums.playStep(s, t);
    if (s % p.fSeqDiv === 0) {
      const i = Math.floor(s / p.fSeqDiv) % 16;
      later(t, () => {
        cells.forEach((c, k) => c.classList.toggle('now', k === i));
        offset.formant = p.fSeqOn ? p.fSeq[i] : 0;
        offset.unvoiced = p.uSeqOn ? p.uSeq[i] : 0;
        offset.pan = p.pSeqOn ? p.pSeq[i] : 0;
        const tau = Math.max(0.004, p.seqSmoothMs / 1000), now = ctx.currentTime;
        voc.parameters.get('formantShift').setTargetAtTime(ratio(), now, tau);
        voc.parameters.get('unvoicedLevel').setTargetAtTime(unvoicedNow(), now, tau);
        color.pan.setTargetAtTime(offset.pan / 12, now, tau);
        sendVoice();
      });
    }
    if (live.seqOn && s % 16 === 0) {
      later(t, () => {
        if (!live.seqOn) return;
        releaseSeqChord();
        const idx = Math.floor(s / 16) % 4;
        seqNotes = SP_VOX_CARRIER.voicing(p.root, p.scale, SP_VOX_CARRIER.DEFAULT_PROGS[idx], false);
        seqNotes.forEach((n) => pressNote(n, 0.72, 'seq'));
        const b = $$('#chords button')[idx]; if (b) b.classList.add('seq');
      });
    }
  }
  function tick() {
    if (nextTime < ctx.currentTime - 0.1) nextTime = ctx.currentTime + 0.05; // after a sleeping tab
    while (nextTime < ctx.currentTime + 0.12) {
      schedule(step, nextTime);
      nextTime += 60 / p.bpm / 4;
      step = (step + 1) % 64;
    }
  }
  function updateClock() {
    if (!ctx || !voc) return;
    if (live.seqOn || live.drumOn) kill(false);
    if (running() && !timer) { step = 0; nextTime = ctx.currentTime + 0.05; timer = setInterval(tick, 25); tick(); }
    else if (!running() && timer) {
      clearInterval(timer); timer = 0; generation++;
      cells.forEach((c) => c.classList.remove('now'));
      offset.formant = offset.unvoiced = offset.pan = 0;
      apply();
    }
    if (!live.seqOn) releaseSeqChord();
  }

  /* ===== notes (v7.1 M4 NoteOwner arbiter) ===== */
  const noteEls = new Map(), pointers = new Map(), keysDown = new Map();
  let chordNotes = [], chordIdx = -1, sustain = false;
  const noteOwner = SP_VOX_NOTE_OWNER.createNoteOwner({
    onNoteOn: (note, vel) => {
      if (p.arpOn) arp.noteOn(note); else if (carrier) carrier.noteOn(note, vel);
      if (modsNode) modsNode.port.postMessage({ type: 'noteOn' });
      const el = noteEls.get(note); if (el) el.classList.add('on');
    },
    onNoteOff: (note) => {
      arp.noteOff(note);
      if (carrier && !p.arpOn) carrier.noteOff(note);
      if (modsNode && !noteOwner.activeNotes().length) modsNode.port.postMessage({ type: 'noteOff' });
      const el = noteEls.get(note); if (el) el.classList.remove('on');
    },
    onAllOff: () => {
      arp.clear(); arpNote = null;
      if (carrier) carrier.allNotesOff();
      if (modsNode) modsNode.port.postMessage({ type: 'noteOff' });
      $$('.key.on, #chords button.on').forEach((b) => b.classList.remove('on'));
    }
  });

  /* ===== arpeggiator: held (or latched) notes are played one by one ===== */
  function arpStep() {
    arpTimer = 0;
    if (!p.arpOn) return;
    const ms = 60000 / p.bpm / p.arpDiv;
    const n = !silenced && carrier ? arp.next() : null;
    if (n) {
      const note = n.note;
      arpNote = note; carrier.noteOn(note, 0.85);
      setTimeout(() => { if (p.arpOn && carrier) carrier.noteOff(note); }, ms * Math.min(0.97, n.gate));
    }
    arpTimer = setTimeout(arpStep, ms);
  }
  let arpWas = false;
  function syncArp() {
    arp.setParams({ dir: p.arpDir, oct: p.arpOct, gate: p.arpGate, latch: p.arpLatch });
    if (p.arpOn !== arpWas) {
      arpWas = p.arpOn;
      clearTimeout(arpTimer); arpTimer = 0; arpNote = null;
      // switching mode must not leave a note hanging
      arp.clear(); if (carrier) carrier.allNotesOff();
      if (p.arpOn) { noteOwner.activeNotes().forEach((n) => arp.noteOn(n)); arpStep(); }
      else noteOwner.activeNotes().forEach((n) => carrier && carrier.noteOn(n, 0.8));
    }
  }

  // Root stays in the centre; upper voices fan out left and right.
  function pans() {
    const notes = noteOwner.activeNotes(), out = {};
    const tiers = Math.max(1, Math.ceil((notes.length - 1) / 2));
    notes.forEach((n, i) => {
      out[n] = dragPans[i] !== undefined ? dragPans[i] : i === 0 ? 0 : (i % 2 ? -1 : 1) * p.width * Math.ceil(i / 2) / tiers;
    });
    return out;
  }
  function sendPans() { const m = pans(); if (carrier) carrier.setPans(m); VIS.arc($('arc'), m); sendVoice(); }

  function pressNote(note, vel = 0.8, owner = 'kbd') {
    const wasActive = noteOwner.isActive(note);
    const carrierReady = !!(ctx && ctx.state === 'running' && carrier);
    noteOwner.noteOn(note, owner, vel);
    const start = () => {
      if (!noteOwner.isActive(note)) return;
      kill(false);
      if (!carrierReady && !wasActive && carrier && !p.arpOn) carrier.noteOn(note, vel);
      sendPans();
      if (!micStream && !recorder.isMicRecording() && recorder.getPhraseBuffer() && !recorder.isPlaying()) { recorder.playPhrase(true); paint(); }
    };
    if (carrierReady) start();
    else initAudio().then(start).catch(() => {});
  }
  function releaseNote(note, owner = 'kbd') {
    noteOwner.noteOff(note, owner);
    sendPans();
  }
  function releaseChord() {
    chordNotes.forEach((n) => releaseNote(n, 'chord')); chordNotes = []; chordIdx = -1;
    $$('#chords button').forEach((b) => b.classList.remove('on'));
  }
  function releaseAll() {
    pointers.clear(); keysDown.clear(); sustain = false;
    chordNotes = []; seqNotes = []; chordIdx = -1;
    noteOwner.panic();
    sendPans();
  }

  function renderChords() {
    const row = $('chords'); row.innerHTML = '';
    SP_VOX_CARRIER.DEFAULT_PROGS.forEach((deg, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = SP_VOX_CARRIER.chordName(p.root, p.scale, deg, false);
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (live.hold && chordIdx === i) { releaseChord(); return; }
        releaseChord();
        chordIdx = i; b.classList.add('on');
        chordNotes = SP_VOX_CARRIER.voicing(p.root, p.scale, deg, false);
        chordNotes.forEach((n) => pressNote(n, 0.72));
      });
      const stop = () => { if (!live.hold && chordIdx === i) releaseChord(); };
      ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => b.addEventListener(ev, stop));
      row.appendChild(b);
    });
  }

  function buildKeys() {
    const kb = $('keys'); kb.innerHTML = ''; noteEls.clear();
    const black = new Set([1, 3, 6, 8, 10]), lo = live.octave * 12, hi = lo + 24;
    let whites = 0;
    for (let m = lo; m <= hi; m++) if (!black.has(m % 12)) whites++;
    const w = 100 / whites;
    let before = 0;
    for (let m = lo; m <= hi; m++) {
      const isBlack = black.has(m % 12), b = document.createElement('div');
      b.className = 'key ' + (isBlack ? 'black' : 'white') + (noteOwner.isActive(m) ? ' on' : '');
      b.dataset.note = m;
      b.style.left = (isBlack ? before * w - w * 0.31 : before * w) + '%';
      b.style.width = (isBlack ? w * 0.62 : w) + '%';
      if (!isBlack) { if (m % 12 === 0) b.textContent = 'C' + (m / 12 - 1); before++; }
      noteEls.set(m, b); kb.appendChild(b);
    }
  }
  function setOctave(d) { live.octave = clamp(live.octave + d, 2, 6); buildKeys(); paint(); }

  const typing = (t) => !!(t && t.closest && t.closest('textarea, select, input:not([type=range]):not([type=checkbox]):not([type=file])'));

  function bindKeys() {
    const kb = $('keys');
    const under = (e) => { const el = document.elementFromPoint(e.clientX, e.clientY); const k = el && el.closest('.key'); return k ? +k.dataset.note : null; };
    const end = (e) => { if (!pointers.has(e.pointerId)) return; const n = pointers.get(e.pointerId); pointers.delete(e.pointerId); if (n !== null) releaseNote(n); };
    kb.addEventListener('contextmenu', (e) => e.preventDefault());
    kb.addEventListener('pointerdown', (e) => {
      e.preventDefault(); end(e);
      const n = under(e); if (n === null) return;
      try { kb.setPointerCapture(e.pointerId); } catch (err) {}
      pointers.set(e.pointerId, n); pressNote(n, 0.85);
    });
    kb.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      const cur = pointers.get(e.pointerId), next = under(e);
      if (next === cur) return;
      if (cur !== null) releaseNote(cur);
      pointers.set(e.pointerId, next); if (next !== null) pressNote(next, 0.85);
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => kb.addEventListener(ev, end));

    const CODES = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK', 'KeyO', 'KeyL', 'KeyP'];
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      const i = CODES.indexOf(e.code);
      if (i >= 0) {
        e.preventDefault(); if (e.repeat || keysDown.has(e.code)) return;
        const n = live.octave * 12 + i; keysDown.set(e.code, n); pressNote(n, e.shiftKey ? 1 : 0.82);
      } else if (e.code === 'KeyZ' && !e.repeat) setOctave(-1);
      else if (e.code === 'KeyX' && !e.repeat) setOctave(1);
    });
    window.addEventListener('keyup', (e) => {
      if (!keysDown.has(e.code)) return;
      releaseNote(keysDown.get(e.code)); keysDown.delete(e.code);
    });
    window.addEventListener('blur', releaseAll);
    // give the keyboard back after choosing from a list
    document.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT') e.target.blur(); });
  }

  /* ===== modulator ===== */
  function drawWave() {
    const { g, w, h } = VIS.fit($('wave'));
    const buf = recorder && recorder.getPhraseBuffer();
    $('phraseInfo').textContent = buf ? buf.duration.toFixed(1) + ' s' : '';
    if (!buf) return;
    const d = buf.getChannelData(0), stp = Math.max(1, Math.floor(d.length / w));
    g.fillStyle = '#eba848';
    for (let x = 0; x < w; x++) {
      let peak = 0;
      for (let i = x * stp; i < (x + 1) * stp && i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
      g.fillRect(x, h / 2 - peak * h / 2, 1, Math.max(1, peak * h));
    }
  }
  function stopExtCarrier() {
    if (extFileSrc) { try { extFileSrc.stop(); extFileSrc.disconnect(); } catch (e) {} extFileSrc = null; }
    if (extMicSrc) { try { extMicSrc.disconnect(); } catch (e) {} extMicSrc = null; }
    if (extMicStream) { extMicStream.getTracks().forEach((t) => t.stop()); extMicStream = null; }
  }
  async function setCarrierSource(src) {
    p.carrierSource = ['synth', 'file', 'live'].includes(src) ? src : 'synth';
    stopExtCarrier();
    if (!ctx) return;
    if (p.carrierSource === 'file') {
      if (extFileBuf) {
        extFileSrc = ctx.createBufferSource();
        extFileSrc.buffer = extFileBuf;
        extFileSrc.loop = true;
        extFileSrc.connect(extIn);
        extFileSrc.start(0);
      } else toast('Load an external carrier audio file');
    } else if (p.carrierSource === 'live') {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        toast('This browser has no microphone support'); p.carrierSource = 'synth';
      } else {
        try {
          extMicStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
          extMicSrc = ctx.createMediaStreamSource(extMicStream);
          extMicSrc.connect(extIn);
          status('ext carrier live: use headphones');
        } catch (e) { toast('Microphone access denied'); p.carrierSource = 'synth'; }
      }
    }
    apply(); paint();
  }
  function stopLive() {
    if (!micStream) return;
    if (micSrc) micSrc.disconnect();
    micStream.getTracks().forEach((t) => t.stop());
    micStream = null; micSrc = null;
    status('audio on'); paint();
  }
  // A new phrase replaces the live mic, so the two never stack.
  function playNewPhrase(msg) { kill(false); stopLive(); drawWave(); recorder.playPhrase(true); paint(); toast(msg); }

  let liveBusy = false;
  async function toggleLive() {
    if (liveBusy) return;
    liveBusy = true;
    try {
      await initAudio();
      if (micStream) { stopLive(); return; }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('This browser has no microphone support'); return; }
      try {
        micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      } catch (e) { toast('Microphone access denied'); return; }
      recorder.stopPhrase();
      micSrc = ctx.createMediaStreamSource(micStream);
      kill(false);
      micSrc.connect(modIn);
      status('live mic: use headphones'); paint();
    } finally { liveBusy = false; }
  }

  let micBusy = false, recTimer = 0;
  const idleRec = () => { clearInterval(recTimer); $('micBtn').classList.remove('on'); $('micBtn').textContent = '🎙 RECORD MY VOICE'; };
  // After a take, hold the first chord so it is heard without touching anything else.
  function hearTake(label = 'your take is looping', msg = 'Recorded and playing (Space = stop)') {
    status(label); playNewPhrase(msg);
    if (!noteOwner.activeNotes().length) {
      live.hold = true; releaseChord(); chordIdx = 0; $$('#chords button')[0].classList.add('on');
      chordNotes = SP_VOX_CARRIER.voicing(p.root, p.scale, SP_VOX_CARRIER.DEFAULT_PROGS[0], false);
      chordNotes.forEach((n) => pressNote(n, 0.72));
      paint();
    }
  }
  const DEMO = 'ye zarre sedA ro kamesh mikoni?';
  function textBuffer(text, notes) {
    const data = TextVoice.render(text, ctx.sampleRate, { notes });
    const buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
    buf.getChannelData(0).set(data);
    return buf;
  }
  // typed sentence → built-in formant voice → same path as a recording
  async function speak(sing) {
    const text = $('sayText').value.trim();
    if (!text) { toast('Type a phrase first'); $('sayText').focus(); return; }
    await initAudio();
    const chord = SP_VOX_CARRIER.voicing(p.root, p.scale, SP_VOX_CARRIER.DEFAULT_PROGS[0], false);
    const notes = sing ? chord.map((n) => { let hz = midiHz(n); while (hz > 260) hz /= 2; while (hz < 110) hz *= 2; return hz; }).sort((a, b) => a - b) : null;
    if (!TextVoice.phonemes(text).length) { toast('Cannot read this text'); return; }
    recorder.setPhraseBuffer(textBuffer(text, notes));
    hearTake('typed phrase looping', 'Phrase ready (Space = stop)');
  }

  const MIC_ERRORS = { NotAllowedError: 'Microphone blocked: click Allow next to the address bar', NotFoundError: 'No microphone: type a phrase and press SAY, or load a file', NotReadableError: 'Microphone is used by another app' };
  async function toggleRecord() {
    if (micBusy) return;
    micBusy = true;
    try {
      await initAudio();
      if (recorder.isMicRecording()) { recorder.stopMicRecord(); idleRec(); return; }
      stopLive(); releaseAll();
      const ok = await recorder.startMicRecord(
        () => { idleRec(); hearTake(); },
        (err) => { idleRec(); toast(MIC_ERRORS[err && err.name] || 'Recording failed'); });
      if (ok) {
        const t0 = Date.now();
        const tickRec = () => { $('micBtn').textContent = '■ DONE (' + Math.max(0, 10 - Math.floor((Date.now() - t0) / 1000)) + ')'; };
        $('micBtn').classList.add('on'); tickRec(); recTimer = setInterval(tickRec, 250);
        status('recording: speak now'); paint();
      }
    } finally { micBusy = false; }
  }

  function kill(on) {
    if (silenced === on || !guard) return;
    silenced = on;
    guard.port.postMessage({ kill: on });
    if (on) { stopExtCarrier(); color.flush(); if (fxRack) fxRack.flush(); arp.clear(); }
    else { fxKey = ''; apply(); if (p.carrierSource !== 'synth') setCarrierSource(p.carrierSource); }
  }
  function panic() {
    live.seqOn = live.drumOn = live.freeze = live.hold = false;
    if (recorder) recorder.stopPhrase();
    stopLive(); releaseAll(); updateClock(); apply(); kill(true); paint();
  }

  // Space = play / stop, the same as the other instruments (Esc stays a pure panic).
  let spaceBusy = false;
  async function spaceToggle() {
    if (spaceBusy) return;
    const sounding = !silenced && (live.seqOn || live.drumOn || live.freeze || live.hold || !!micStream || (recorder && recorder.isPlaying()) || noteOwner.activeNotes().length > 0);
    if (sounding) { panic(); return; }
    spaceBusy = true;
    try {
      await initAudio();
      if (!recorder.getPhraseBuffer()) { $('sayText').value = DEMO; recorder.setPhraseBuffer(textBuffer(DEMO)); }
      hearTake('looping', 'Playing (Space = stop)');
    } finally { spaceBusy = false; }
  }

  /* ===== presets ===== */
  function applyPreset(data) {
    const oldRoot = p.root, oldScale = p.scale;
    p = sanitize(data, p);
    linkOffset = p.pitch - p.formantSemis;
    offset.formant = offset.unvoiced = offset.pan = 0;
    setBands(p.bands);
    if (p.root !== oldRoot || p.scale !== oldScale) { releaseChord(); renderChords(); }
    apply(); sendPans(); updateClock(); UI.syncAll(); paint();
  }
  function buildSnaps() {
    snapshots.forEach((s, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn'; b.title = s.label;
      b.innerHTML = `${i + 1}<span> ${s.label}</span>`;
      b.addEventListener('click', () => {
        if (live.saveArmed) {
          s.data = sanitize(p);
          live.saveArmed = false; live.activeSnap = i;
          try { localStorage.setItem(STORE, JSON.stringify(snapshots)); toast('Saved to scene ' + (i + 1) + ''); }
          catch (e) { toast('Saved only until the page closes'); }
          paint(); return;
        }
        live.activeSnap = i;
        applyPreset(s.data); toast(s.label);
      });
      $('snaps').appendChild(b);
    });
  }
  const encode = () => btoa(JSON.stringify(p));
  function loadHash() {
    const m = location.hash.match(/preset=([^&]+)/);
    if (!m) return;
    try { live.activeSnap = -1; applyPreset(JSON.parse(atob(decodeURIComponent(m[1])))); }
    catch (e) { toast('Broken preset link'); }
  }

  /* ===== dice: a new sound from curated ranges; key, tempo and phrase stay put ===== */
  function dice() {
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    const rnd = (lo, hi) => Math.round((lo + Math.random() * (hi - lo)) * 100) / 100;
    const formant = pick([-3, -2, 0, 0, 0, 2, 3]);
    const seqOn = Math.random() < 0.3;
    const sung = Math.random() < 0.3;
    live.activeSnap = -1;
    applyPreset(Object.assign({}, BASE, {
      bpm: p.bpm, root: p.root, scale: p.scale, vol: p.vol, gateDb: p.gateDb, compThresh: p.compThresh,
      bands: pick([16, 24, 24, 32]), wave: pick([0, 0, 0, 1, 3]), formantSemis: formant, pitch: 0,
      unvoiced: rnd(0.25, 0.45), detune: Math.round(rnd(6, 22)), noise: rnd(0.02, 0.14), release: rnd(0.15, 0.6), width: rnd(0.4, 0.9),
      body: rnd(0.4, 0.65), high: rnd(0.45, 0.65), magic: rnd(0.15, 0.45), drive: rnd(0.1, 0.35), space: rnd(0.1, 0.5),
      wow: rnd(0, 0.25), flutter: rnd(0, 0.15), tapeSat: rnd(0.1, 0.4), ips: pick([7.5, 15, 15]),
      delayMode: pick(['off', 'off', 'slap', 'ping']), delayMix: rnd(0.15, 0.3),
      voice: sung ? 1 : 0, tune: sung, retuneMs: 0,
      fSeqOn: seqOn, fSeq: Array.from({ length: 16 }, () => pick([0, 0, 0, 2, -2, 3]))
    }));
    toast('🎲 new sound');
  }

  /* ===== MIDI ===== */
  function resolveModParam(dst) {
    if (!ctx) return null;
    if (voc && ['dynDepth', 'unvoicedLevel', 'sibExc', 'makeupGain', 'formantShift', 'qScale', 'minFreq', 'maxFreq', 'attackMs', 'releaseMs'].includes(dst)) return voc.parameters.get(dst);
    if (carrier && carrier.node && carrier.node.parameters && ['cutoff', 'res', 'fmAmt', 'pw', 'noise', 'pitchBend', 'detune'].includes(dst)) return carrier.node.parameters.get(dst);
    if (color && color.params && dst === 'body') return color.params.body;
    if (color && color.params && dst === 'high') return color.params.high;
    if (color && color.params && dst === 'delayMix') return color.params.delayMix;
    if (color && dst === 'pan') return color.pan;
    if (dst === 'carrierLevel' && carDryGain) return carDryGain.gain;
    if (dst === 'vocLevel' && vocGain) return vocGain.gain;
    if (dst === 'voiceLevel' && voiceGain) return voiceGain.gain;
    return null;
  }
  function routeModSlots() {
    if (!modsNode || !modSplitter || !modGains.length) return;
    modSplitter.disconnect();
    if (toneInvert) toneInvert.disconnect();
    modGains.forEach((g) => { g.disconnect(); g.gain.value = 0; });
    p.modSlots.forEach((slot, i) => {
      if (!slot || !slot.on || Math.abs(slot.depth) < 1e-4) return;
      const info = ModCore.DESTINATIONS[slot.dst];
      if (!info || info.rate === 'none') return;
      const ch = ModCore.CHANNELS.indexOf(slot.src);
      if (ch < 0) return;
      const clampedDepth = ModCore.clampModDepth(slot.dst, p[slot.dst] !== undefined ? p[slot.dst] : 0, slot.depth, live.safe, LIMITS);
      const g = modGains[i];
      g.gain.value = clampedDepth * (info.scale || 1);
      if (slot.dst === 'magic' && color && color.params) {
        modSplitter.connect(g, ch);
        g.connect(color.params.magicWet);
        g.connect(color.params.compThreshold);
        g.connect(color.params.compRatio);
        g.connect(color.params.makeup);
      } else if (slot.dst === 'tone' && color && color.params) {
        modSplitter.connect(g, ch);
        g.connect(color.params.toneHi);
        g.connect(toneInvert); toneInvert.connect(color.params.toneLo);
      } else {
        const paramNode = resolveModParam(slot.dst);
        if (paramNode) {
          modSplitter.connect(g, ch);
          g.connect(paramNode);
        }
      }
    });
  }
  function buildModUI() {
    const host = $('modSlots');
    if (!host) return;
    host.innerHTML = '';
    const dstKeys = Object.keys(ModCore.DESTINATIONS);
    p.modSlots.forEach((slot, idx) => {
      const row = document.createElement('div');
      row.className = 'mod-row';
      const onBtn = document.createElement('button');
      onBtn.className = 'btn' + (slot.on ? ' on' : '');
      onBtn.textContent = slot.on ? '●' : '○';
      onBtn.addEventListener('click', () => { slot.on = !slot.on; onBtn.classList.toggle('on', slot.on); onBtn.textContent = slot.on ? '●' : '○'; routeModSlots(); });
      const srcSel = document.createElement('select');
      ModCore.CHANNELS.filter((c) => (c !== 'pt' && c !== 'fr') || c === slot.src).forEach((c) => { const o = document.createElement('option'); o.value = c; o.textContent = c.toUpperCase(); srcSel.appendChild(o); });
      srcSel.value = slot.src;
      srcSel.addEventListener('change', () => { slot.src = srcSel.value; routeModSlots(); });
      const dstSel = document.createElement('select');
      dstKeys.forEach((k) => {
        const info = ModCore.DESTINATIONS[k];
        const o = document.createElement('option');
        o.value = k;
        o.textContent = info.rate === 'k' ? `${k} [q]` : k;
        if (info.rate === 'none' || k === 'extDrive') return;
        dstSel.appendChild(o);
      });
      dstSel.value = slot.dst;
      dstSel.addEventListener('change', () => { slot.dst = dstSel.value; routeModSlots(); });
      const rng = document.createElement('input');
      rng.type = 'range'; rng.min = '-1'; rng.max = '1'; rng.step = '0.01'; rng.value = slot.depth;
      const out = document.createElement('output');
      out.textContent = Math.round(slot.depth * 100) + '%';
      rng.addEventListener('input', () => { slot.depth = +rng.value; out.textContent = Math.round(slot.depth * 100) + '%'; routeModSlots(); });
      row.append(onBtn, srcSel, dstSel, rng, out);
      host.appendChild(row);
    });
  }
  function onMIDI(e) {
    const [st, d1, d2] = e.data, cmd = st & 0xf0;
    if (cmd === 0x90 && d2 > 0) pressNote(d1, d2 / 127, 'midi');
    else if (cmd === 0x80 || cmd === 0x90) releaseNote(d1, 'midi');
    else if (cmd === 0xe0) {
      const raw = ((d2 << 7) | d1) - 8192;
      const semis = (raw / 8192) * safe(p.bendRange, SAFE_LIMITS.bendRange);
      if (carrier && carrier.node && carrier.node.parameters && carrier.node.parameters.get('pitchBend')) {
        carrier.node.parameters.get('pitchBend').setTargetAtTime(semis, ctx.currentTime, 0.008);
      }
    } else if (cmd === 0xd0) {
      if (modsNode) modsNode.port.postMessage({ type: 'params', cc1: d1 / 127 });
    } else if (cmd === 0xb0 && d1 === 64) {
      sustain = d2 >= 64; noteOwner.setSustain(sustain); sendPans();
    } else if (cmd === 0xb0) {
      if (midiLearnArmed) {
        p.midiMap[d1] = midiLearnKey;
        midiLearnArmed = false;
        if ($('midiLearnBtn')) $('midiLearnBtn').classList.remove('on');
        toast(`CC ${d1} -> ${midiLearnKey}`);
        return;
      }
      if (modsNode) modsNode.port.postMessage({ type: 'params', cc2: d2 / 127 });
      const mapped = p.midiMap[d1] || (d1 === 1 ? 'formantSemis' : null);
      if (mapped === 'formantSemis') setFormant((d2 / 127) * 24 - 12, false);
      else if (mapped && RANGES[mapped]) {
        const [lo, hi] = RANGES[mapped];
        p[mapped] = lo + (d2 / 127) * (hi - lo);
        apply(); refresh(mapped); paint();
      }
    }
  }
  async function connectMIDI() {
    if (!navigator.requestMIDIAccess) { toast('This browser has no Web MIDI'); return; }
    try {
      await initAudio();
      const access = await navigator.requestMIDIAccess();
      const hook = () => {
        let n = 0;
        access.inputs.forEach((i) => { i.onmidimessage = onMIDI; n++; });
        $('midiBtn').classList.toggle('on', n > 0);
        return n;
      };
      access.onstatechange = hook;
      const n = hook();
      toast(n ? n + ' MIDI device(s) connected' : 'No MIDI device found');
    } catch (e) { toast('MIDI connection failed'); }
  }

  /* ===== wiring ===== */
  function bind() {
    seg('bands', () => p.bands, (v) => setBands(+v));
    seg('pushMode', () => p.pushMode, (v) => { p.pushMode = v; });
    seg('ips', () => p.ips, (v) => { p.ips = +v; });
    seg('delayMode', () => p.delayMode, (v) => { p.delayMode = v; });
    seg('waveSel', () => p.wave, (v) => { p.wave = +v; });
    seg('seqDiv', () => p.fSeqDiv, (v) => { p.fSeqDiv = +v; });
    seg('lanes', () => live.lane, (v) => { live.lane = v; });
    seg('hfMode', () => p.hfMode, (v) => { p.hfMode = +v; });
    seg('carrierSource', () => p.carrierSource, (v) => { initAudio().then(() => setCarrierSource(v)).catch(() => {}); });

    const click = (id, fn) => $(id).addEventListener('click', fn);
    $('voiceMix').addEventListener('input', async (e) => {
      await initAudio();
      p.voice = e.target.value / 100;
      const vm = LIMITS.voiceMacro(p.voice);
      p.voiceLevel = vm.voiceLevel; p.vocLevel = vm.vocLevel;
      apply(); paint();
    });
    click('harmBtn', async () => {
      await initAudio(); p.harmony = !p.harmony;
      if (p.harmony && p.voice < 0.05) p.voice = 0.7; // harmony is made from the voice, so bring it up
      apply(); paint();
    });
    click('flatBtn', async () => {
      await initAudio(); p.flatten = !p.flatten;
      if (p.flatten && p.voice < 0.05) p.voice = 1;
      apply(); paint();
    });

    click('tuneBtn', async () => {
      await initAudio(); p.tune = !p.tune;
      if (p.tune) { p.flatten = false; if (p.voice < 0.05) p.voice = 1; }
      apply(); paint();
    });

    // performance pads: held = on. Space = freeze, 6/7/8 = stutter, echo, sweep; 1-5 and 0 = scenes
    const fx = async (name, on) => {
      const el = $('fx-' + name);
      el.classList.toggle('on', on);
      if (on) await initAudio();
      if (color) color.perform(name, el.classList.contains('on'), p.bpm);
    };
    ['stutter', 'echo', 'sweep'].forEach((name) => {
      const el = $('fx-' + name);
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); fx(name, true); });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => el.addEventListener(ev, () => fx(name, false)));
    });
    const FXKEYS = { Digit7: 'stutter', Digit8: 'echo', Digit9: 'sweep' };
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') { e.preventDefault(); if (document.activeElement) document.activeElement.blur(); panic(); return; }
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
      const scene = /^Digit([1-6])$/.exec(e.code);
      if (e.code === 'KeyR') dice();
      if (scene) $$('#snaps button')[scene[1] - 1].click();
      else if (FXKEYS[e.code]) fx(FXKEYS[e.code], true);
      else if (e.code === 'Digit0') $('freezeBtn').click();
      else if (e.code === 'Space') { e.preventDefault(); spaceToggle(); }
    });
    window.addEventListener('keyup', (e) => {
      if (FXKEYS[e.code]) fx(FXKEYS[e.code], false);
      if (e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('blur', () => ['stutter', 'echo', 'sweep'].forEach((n) => fx(n, false)));
    click('panicBtn', panic);
    click('diceBtn', async () => { await initAudio(); dice(); });
    click('safeBtn', () => { live.safe = !live.safe; apply(); paint(); toast(live.safe ? 'SAFE on' : 'SAFE off: extreme ranges unlocked'); });
    click('fullBtn', () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen().catch(() => toast('Fullscreen not available'));
    });

    // drag a voice on the stereo map to place it; double click restores the automatic spread
    const map = $('arc');
    let held = null;
    map.addEventListener('pointerdown', (e) => {
      const x = e.offsetX, y = e.offsetY;
      const hit = (map._hits || []).find((h) => Math.hypot(h.x - x, h.y - y) < 18);
      if (hit) { held = hit.i; map.setPointerCapture(e.pointerId); }
    });
    map.addEventListener('pointermove', (e) => {
      if (held === null) return;
      const g = VIS.geom(map.clientWidth, map.clientHeight);
      dragPans[held] = clamp((e.offsetX - g.cx) / g.r, -1, 1);
      sendPans();
    });
    ['pointerup', 'pointercancel'].forEach((ev) => map.addEventListener(ev, () => { held = null; }));
    map.addEventListener('dblclick', () => { dragPans.length = 0; sendPans(); });

    click('linkBtn', () => { p.link = !p.link; linkOffset = p.pitch - p.formantSemis; paint(); });
    click('freezeBtn', async () => { await initAudio(); live.freeze = !live.freeze; apply(); paint(); });
    click('laneOn', async () => {
      await initAudio();
      const l = LANES[live.lane]; p[l.on] = !p[l.on];
      if (!p[l.on]) offset[live.lane] = 0;
      apply(); updateClock(); paint();
    });
    click('seqRand', () => { p[LANES[live.lane].data] = Array.from({ length: 16 }, () => Math.round((Math.random() * 2 - 1) * 9)); paintGrid(); });
    click('seqClear', () => { p[LANES[live.lane].data] = new Array(16).fill(0); offset[live.lane] = 0; paintGrid(); apply(); });
    click('seqBtn', async () => { await initAudio(); live.seqOn = !live.seqOn; updateClock(); paint(); });
    click('drumBtn', async () => { await initAudio(); live.drumOn = !live.drumOn; updateClock(); paint(); });
    const tempo = (d) => { p.bpm = clamp(p.bpm + d, 60, 160); apply(); paint(); };
    click('bpmDown', (e) => tempo(e.shiftKey ? -10 : -2));
    click('bpmUp', (e) => tempo(e.shiftKey ? 10 : 2));
    click('holdBtn', () => { live.hold = !live.hold; if (!live.hold) releaseChord(); paint(); });
    click('octDown', () => setOctave(-1));
    click('octUp', () => setOctave(1));
    SP_VOX_CARRIER.ROOTS.forEach((name, i) => $('root').add(new Option(name, i)));
    const key = () => { p.root = +$('root').value; p.scale = $('scale').value; releaseChord(); renderChords(); sendVoice(); };
    $('root').addEventListener('change', key);
    $('scale').addEventListener('change', key);

    click('micBtn', toggleRecord);
    click('sayBtn', () => speak(false));
    click('singBtn', () => speak(true));
    $('sayText').addEventListener('keydown', (e) => { if (e.key === 'Enter') speak(false); });
    click('liveBtn', toggleLive);
    click('loopBtn', async () => {
      await initAudio();
      if (recorder.isPlaying()) recorder.stopPhrase(); else { kill(false); stopLive(); recorder.playPhrase(true); }
      paint();
    });
    click('demoBtn', async () => { await initAudio(); $('sayText').value = DEMO; recorder.setPhraseBuffer(textBuffer(DEMO)); playNewPhrase('Demo phrase'); });
    $('fileInput').addEventListener('change', async (e) => {
      const f = e.target.files[0]; e.target.value = ''; // same file can be picked again
      if (!f) return;
      try { await initAudio(); await recorder.loadFile(f); playNewPhrase('File looping'); }
      catch (err) { toast('Could not read the file'); }
    });

    click('midiBtn', connectMIDI);
    click('wavBtn', async () => {
      await initAudio();
      const btn = $('wavBtn');
      if (recorder.isOutputRecording()) {
        recorder.stopOutputRecord(); return;
      }
      const ok = await recorder.startOutputRecord(guard, (blob, dur) => {
        btn.classList.remove('on'); btn.textContent = '● REC WAV';
        if (!blob) { toast('WAV failed'); return; }
        if (wavUrl) URL.revokeObjectURL(wavUrl);
        wavUrl = URL.createObjectURL(blob);
        $('wavLink').href = wavUrl; $('wavLink').hidden = false;
        $('wavLink').textContent = 'Download ' + dur.toFixed(1) + 's';
      }, +$('wavDepth').value);
      if (ok) { btn.classList.add('on'); btn.textContent = '■ STOP REC'; } else toast('Output recording not supported here');
    });
    click('snapSave', () => { live.saveArmed = !live.saveArmed; paint(); if (live.saveArmed) toast('Now press a scene number'); });
    click('exportBtn', () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = 'sp-vox-preset.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    $('importInput').addEventListener('change', async (e) => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      try { live.activeSnap = -1; applyPreset(JSON.parse(await f.text())); toast('Preset loaded'); }
      catch (err) { toast('Invalid JSON'); }
    });
    click('shareBtn', async () => {
      history.replaceState(null, '', '#preset=' + encodeURIComponent(encode()));
      try { await navigator.clipboard.writeText(location.href); toast('Link copied'); }
      catch (e) { toast('Link is in the address bar'); }
    });
    window.addEventListener('hashchange', loadHash);
    window.addEventListener('resize', () => { drawWave(); VIS.arc($('arc'), pans()); });

    // drag on the mouth: across = formant, up/down = pitch
    const cv = $('mouth');
    let drag = null;
    cv.addEventListener('pointerdown', (e) => { e.preventDefault(); drag = { id: e.pointerId, x: e.clientX, y: e.clientY, f: p.formantSemis, p: p.pitch }; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const f = drag.f + (e.clientX - drag.x) / cv.clientWidth * 24, pit = drag.p + (drag.y - e.clientY) / cv.clientHeight * 24;
      if (p.link) setFormant(f); else { setFormant(f, false); setPitch(pit, false); }
    });
    cv.addEventListener('pointerup', () => { drag = null; });
    cv.addEventListener('pointercancel', () => { drag = null; });
    cv.addEventListener('dblclick', () => {
      p.bandLevels.fill(1);
      if (voc) voc.port.postMessage({ type: 'bandLevels', levels: p.bandLevels });
      toast('Band trims reset');
    });

    // M1 BANK row bindings
    const bindRange = (id, key, onVal) => {
      const el = $(id); if (!el) return;
      el.addEventListener('input', async (e) => {
        p[key] = +e.target.value;
        if (onVal) onVal(p[key]);
        apply(); paint();
      });
    };
    bindRange('minFreqIn', 'minFreq', () => { centers = VocoderCore.computeBandCenters(p.bands, p.minFreq, p.maxFreq); });
    bindRange('maxFreqIn', 'maxFreq', () => { centers = VocoderCore.computeBandCenters(p.bands, p.minFreq, p.maxFreq); });
    bindRange('qScaleIn', 'qScale');
    bindRange('dynDepthIn', 'dynDepth');
    bindRange('envTiltIn', 'envTilt');
    bindRange('sibExcIn', 'sibExc');
    if ($('offDown')) $('offDown').addEventListener('click', () => { p.bandOffset = clamp(p.bandOffset - 1, RANGES.bandOffset[0], RANGES.bandOffset[1]); apply(); paint(); });
    if ($('offUp')) $('offUp').addEventListener('click', () => { p.bandOffset = clamp(p.bandOffset + 1, RANGES.bandOffset[0], RANGES.bandOffset[1]); apply(); paint(); });

    // M2 MIX drawer bindings
    const pushUndo = () => { undoStack.push(JSON.stringify(p)); if (undoStack.length > 20) undoStack.shift(); };
    const renderPresets = () => {
      const list = $('presetList'); if (!list) return;
      const q = $('presetSearch') ? $('presetSearch').value : '';
      const hits = SP_VOX_PRESETS.search(q, presetCat);
      list.innerHTML = '';
      hits.forEach((item) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'preset-item';
        b.innerHTML = `<span>${item.label}</span><small>${item.cat}</small>`;
        b.addEventListener('click', () => { pushUndo(); live.activeSnap = -1; applyPreset(item.data); toast(item.label); });
        list.appendChild(b);
      });
    };
    if ($('presetsBtn')) $('presetsBtn').addEventListener('click', () => {
      const open = $('presetsDrawer').hidden;
      $$('.drawer').forEach((d) => { d.hidden = true; });
      $('presetsDrawer').hidden = !open;
      const cats = $('presetCats');
      if (cats && !cats.childElementCount) {
        ['All', ...SP_VOX_PRESETS.CATEGORIES].forEach((c) => {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'btn' + (c === presetCat ? ' on' : ''); b.textContent = c;
          b.addEventListener('click', () => { presetCat = c; Array.from(cats.children).forEach((el) => el.classList.toggle('on', el.textContent === c)); renderPresets(); });
          cats.appendChild(b);
        });
      }
      renderPresets();
    });
    if ($('presetSearch')) $('presetSearch').addEventListener('input', renderPresets);
    if ($('abBtn')) $('abBtn').addEventListener('click', () => {
      abBuf[abSlot] = sanitize(p);
      abSlot = abSlot === 'A' ? 'B' : 'A';
      $('abBtn').textContent = 'A/B (' + abSlot + ')';
      if (abBuf[abSlot]) { applyPreset(abBuf[abSlot]); toast('Switched to ' + abSlot); }
      else toast('Saved ' + (abSlot === 'B' ? 'A' : 'B') + '; now editing ' + abSlot);
    });
    if ($('undoBtn')) $('undoBtn').addEventListener('click', () => {
      if (!undoStack.length) { toast('Nothing to undo'); return; }
      applyPreset(JSON.parse(undoStack.pop()));
      toast('Undone');
    });
    if ($('bypassBtn')) $('bypassBtn').addEventListener('click', () => {
      bypassOn = !bypassOn;
      $('bypassBtn').classList.toggle('on', bypassOn);
      apply();
      toast(bypassOn ? 'BYPASS: your voice without the vocoder' : 'Bypass off');
    });
    if ($('midiLearnBtn')) $('midiLearnBtn').addEventListener('click', () => {
      midiLearnArmed = !midiLearnArmed;
      $('midiLearnBtn').classList.toggle('on', midiLearnArmed);
      if (midiLearnArmed) toast('Send a MIDI CC to bind');
    });
    if ($('bendRangeIn')) $('bendRangeIn').addEventListener('input', (e) => {
      p.bendRange = +e.target.value;
      live.bendTouched = true;
      $('bendRangeVal').textContent = p.bendRange + ' st';
    });
    bindRange('extDriveIn', 'extDrive');
    bindRange('extGainIn', 'extGain');
    bindRange('vocLevelIn', 'vocLevel');
    bindRange('voiceLevelIn', 'voiceLevel');
    bindRange('carrierLevelIn', 'carrierLevel');
    bindRange('toneIn', 'tone');
    if ($('extFileInput')) $('extFileInput').addEventListener('change', async (e) => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      try {
        await initAudio();
        extFileBuf = await ctx.decodeAudioData(await f.arrayBuffer());
        await setCarrierSource('file');
        toast('External carrier loaded');
      } catch (err) { toast('Could not decode carrier file'); }
    });
  }

  function frame() {
    for (let i = 0; i < p.bands; i++) {
      levels[i] += (targets[i] - levels[i]) * (targets[i] > levels[i] ? 0.55 : 0.16);
      targets[i] *= live.freeze ? 1 : 0.92;
    }
    VIS.mouth($('mouth'), levels, centers, { ratio: ratio(), pitch: p.pitch, freeze: live.freeze });
    if (controls.compThresh) controls.compThresh.gr.style.height = clamp(-gr / 24, 0, 1) * 100 + '%';
    requestAnimationFrame(frame);
  }

  buildControls(); buildGrid(); buildSnaps(); renderChords(); buildKeys(); bind(); bindKeys(); buildPanels();
  linkOffset = p.pitch - p.formantSemis;
  paint(); VIS.arc($('arc'), {}); loadHash();
  requestAnimationFrame(frame);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js').catch(() => {});
})();
