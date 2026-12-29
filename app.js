'use strict';
/* SP-VOX v4 — one-screen vocoder console: state, audio graph, clock and UI wiring. */
(() => {
  const $ = (id) => document.getElementById(id);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const UI = SP_VOX_UI, VIS = SP_VOX_VISUALS;
  const STORE = 'sp-vox-snapshots-v6';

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
    pSeqOn: false, pSeq: new Array(16).fill(0)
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
      if (Array.isArray(d)) out[k] = Array.isArray(v) && v.length === 16 ? v.map((n) => clamp(Math.round(+n) || 0, -12, 12)) : d.slice();
      else if (typeof d === 'number') out[k] = Number.isFinite(v) ? v : d;
      else out[k] = typeof v === typeof d ? v : d;
    }
    const ranges = { pitch: [-12, 12], formantSemis: [-12, 12], gateDb: [-72, -6], compThresh: [-36, 0], vol: [0, 1],
      unvoiced: [0, 1], unvoicedFreq: [2500, 7500], attackMs: [1, 60], releaseMs: [10, 300], detune: [0, 50], noise: [0, 1],
      release: [0.03, 2], width: [0, 1], body: [0, 1], high: [0, 1], magic: [0, 1], push: [0, 1], drive: [0, 1], space: [0, 1],
      retuneMs: [0, 200], voice: [0, 1], wow: [0, 1], flutter: [0, 1], tapeSat: [0, 1], delayMix: [0, 0.8], bpm: [60, 160], root: [0, 11], seqSmoothMs: [4, 180] };
    for (const k in ranges) out[k] = clamp(out[k], ranges[k][0], ranges[k][1]);
    out.pitch = Math.round(out.pitch);
    out.root = Math.round(out.root);
    if (![16, 24, 32].includes(out.bands)) out.bands = 16;
    if (![0, 1, 2, 3].includes(out.wave)) out.wave = 0;
    if (![1, 2].includes(out.fSeqDiv)) out.fSeqDiv = 1;
    if (![7.5, 15].includes(out.ips)) out.ips = 15;
    if (!['off', 'slap', 'ping'].includes(out.delayMode)) out.delayMode = 'off';
    if (!['clip', 'limit'].includes(out.pushMode)) out.pushMode = 'limit';
    if (!SP_VOX_CARRIER.SCALES[out.scale]) out.scale = 'minor';
    return out;
  }

  let snapshots = FACTORY.map((s) => ({ label: s.label, data: sanitize(s) }));
  try {
    const saved = JSON.parse(localStorage.getItem(STORE));
    if (Array.isArray(saved)) saved.slice(0, snapshots.length).forEach((s, i) => { if (s && s.data) snapshots[i].data = sanitize(s.data, snapshots[i].data); });
  } catch (e) {}

  let p = sanitize(snapshots[0].data);
  const live = { safe: true, activeSnap: 0, saveArmed: false, freeze: false, hold: false, seqOn: false, drumOn: false, lane: 'formant', octave: 3 };
  const offset = { formant: 0, unvoiced: 0, pan: 0 };

  let ctx = null, ready = null, mix = null, space = null, drums = null, color = null, push = null;
  let sat = null, voc = null, modIn = null, carrier = null, recorder = null, wavUrl = null;
  let micStream = null, micSrc = null, linkOffset = 0;
  let guard = null, silenced = false, voice = null, voiceGain = null, vocGain = null;
  const dragPans = [];
  const levels = new Float32Array(32), targets = new Float32Array(32);
  let gr = 0;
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
    color.output.connect(mix.fxIn);
    color.output.connect(space.input);

    try {
      await ctx.audioWorklet.addModule(window.__SPVOX_SAT_WORKLET_URL || './engine/dsp-worklet.js');
      sat = new AudioWorkletNode(ctx, 'gravity-saturator', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
      sat.parameters.get('mode').value = 0;
      sat.parameters.get('warmth').value = 0.45;
      sat.connect(color.input);
    } catch (e) { sat = null; }

    voc = new AudioWorkletNode(ctx, 'sp-vox-vocoder', {
      numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { numBands: p.bands }
    });
    vocGain = ctx.createGain();
    voc.connect(vocGain); vocGain.connect(sat || color.input);
    await ctx.audioWorklet.addModule(window.__SPVOX_VOICE_CORE_URL || './engine/voice-core.js');
    await ctx.audioWorklet.addModule(window.__SPVOX_VOICE_URL || './engine/voice-worklet.js');
    voice = new AudioWorkletNode(ctx, 'sp-vox-voice', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    voiceGain = ctx.createGain(); voiceGain.gain.value = 0;
    voice.connect(voiceGain); voiceGain.connect(color.input);
    voc.port.onmessage = (e) => {
      if (!e.data || e.data.type !== 'meter') return;
      targets.set(e.data.levels.subarray(0, 32));
      gr = e.data.gr || 0;
    };
    modIn = ctx.createGain();
    modIn.connect(voc, 0, 0);
    modIn.connect(voice);
    color.carrierOut.connect(voc, 0, 1);
    carrier = await SP_VOX_CARRIER.create(ctx, color.carrierIn);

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
    voc.parameters.get('freeze').setValueAtTime(live.freeze ? 1 : 0, t);
    carrier.setParams({ wave: p.wave, pitchSemis: p.pitch, detune: p.detune, noise: p.noise, release: p.release });
    if (sat) sat.parameters.get('drive').setTargetAtTime(safe(p.drive, 0.6), t, 0.03);
    voiceGain.gain.setTargetAtTime(p.voice * 1.2, t, 0.03);
    vocGain.gain.setTargetAtTime(Math.cos(p.voice * Math.PI / 2), t, 0.03);
    sendVoice();
    color.update(live.safe ? Object.assign({}, p, { magic: safe(p.magic, 0.7), high: safe(p.high, 0.8), delayMix: safe(p.delayMix, 0.45), tapeSat: safe(p.tapeSat, 0.7) }) : p);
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
  const ratio = () => { const lim = live.safe ? 5 : 12; return Math.pow(2, clamp(p.formantSemis + (p.fSeqOn ? offset.formant : 0), -lim, lim) / 12); };
  const unvoicedNow = () => safe(clamp(p.unvoiced + (p.uSeqOn ? offset.unvoiced / 12 : 0), 0, 1), 0.6);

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
    add('carKnobs', param('release', 'RELEASE', 0.03, 2, (v) => v.toFixed(2) + ' s'));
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
  }

  function setBands(n) {
    p.bands = n;
    centers = VocoderCore.computeBandCenters(n, 100, 8000);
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
    seqNotes.forEach(releaseNote); seqNotes = [];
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
        seqNotes.forEach((n) => pressNote(n, 0.72));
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

  /* ===== notes ===== */
  const counts = new Map(), noteEls = new Map(), pointers = new Map(), keysDown = new Map();
  let chordNotes = [], chordIdx = -1, sustain = false;
  const sustained = new Set();

  // Root stays in the centre; upper voices fan out left and right.
  function pans() {
    const notes = Array.from(counts.keys()).sort((a, b) => a - b), out = {};
    const tiers = Math.max(1, Math.ceil((notes.length - 1) / 2));
    notes.forEach((n, i) => {
      out[n] = dragPans[i] !== undefined ? dragPans[i] : i === 0 ? 0 : (i % 2 ? -1 : 1) * p.width * Math.ceil(i / 2) / tiers;
    });
    return out;
  }
  function sendPans() { const m = pans(); if (carrier) carrier.setPans(m); VIS.arc($('arc'), m); sendVoice(); }

  function pressNote(note, vel = 0.8) {
    const prev = counts.get(note) || 0;
    counts.set(note, prev + 1);
    const el = noteEls.get(note); if (el) el.classList.add('on');
    const start = () => {
      if (!counts.has(note)) return; // released while audio was still starting
      kill(false);
      if (prev === 0) carrier.noteOn(note, vel);
      sendPans();
      if (!micStream && !recorder.isMicRecording() && recorder.getPhraseBuffer() && !recorder.isPlaying()) { recorder.playPhrase(true); paint(); }
    };
    if (ctx && ctx.state === 'running' && carrier) start();
    else initAudio().then(start).catch(() => {});
  }
  function releaseNote(note) {
    const prev = counts.get(note) || 0;
    if (!prev) return;
    if (prev > 1) { counts.set(note, prev - 1); return; }
    counts.delete(note);
    if (carrier) carrier.noteOff(note);
    const el = noteEls.get(note); if (el) el.classList.remove('on');
    sendPans();
  }
  function releaseChord() {
    chordNotes.forEach(releaseNote); chordNotes = []; chordIdx = -1;
    $$('#chords button').forEach((b) => b.classList.remove('on'));
  }
  function releaseAll() {
    pointers.clear(); keysDown.clear(); sustained.clear(); counts.clear();
    chordNotes = []; seqNotes = []; chordIdx = -1;
    if (carrier) carrier.allNotesOff();
    $$('.key.on, #chords button.on').forEach((b) => b.classList.remove('on'));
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
      b.className = 'key ' + (isBlack ? 'black' : 'white') + (counts.has(m) ? ' on' : '');
      b.dataset.note = m;
      b.style.left = (isBlack ? before * w - w * 0.31 : before * w) + '%';
      b.style.width = (isBlack ? w * 0.62 : w) + '%';
      if (!isBlack) { if (m % 12 === 0) b.textContent = 'C' + (m / 12 - 1); before++; }
      noteEls.set(m, b); kb.appendChild(b);
    }
  }
  function setOctave(d) { live.octave = clamp(live.octave + d, 2, 6); buildKeys(); paint(); }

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
      if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest('select,input')) return;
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
    if (!counts.size) {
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
    if (on) color.flush(); else apply();
  }
  function panic() {
    live.seqOn = live.drumOn = live.freeze = live.hold = false;
    if (recorder) recorder.stopPhrase();
    stopLive(); releaseAll(); updateClock(); apply(); kill(true); paint();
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
  function onMIDI(e) {
    const [st, d1, d2] = e.data, cmd = st & 0xf0;
    if (cmd === 0x90 && d2 > 0) { sustained.delete(d1); pressNote(d1, d2 / 127); }
    else if (cmd === 0x80 || cmd === 0x90) { if (sustain) sustained.add(d1); else releaseNote(d1); }
    else if (cmd === 0xb0 && d1 === 64) { sustain = d2 >= 64; if (!sustain) { sustained.forEach(releaseNote); sustained.clear(); } }
    else if (cmd === 0xb0 && d1 === 1) setFormant((d2 / 127) * 24 - 12, false);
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

    const click = (id, fn) => $(id).addEventListener('click', fn);
    $('voiceMix').addEventListener('input', async (e) => { await initAudio(); p.voice = e.target.value / 100; apply(); });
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
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target.closest('select,input')) return;
      const scene = /^Digit([1-6])$/.exec(e.code);
      if (e.code === 'KeyR') dice();
      if (scene) $$('#snaps button')[scene[1] - 1].click();
      else if (FXKEYS[e.code]) fx(FXKEYS[e.code], true);
      else if (e.code === 'Digit0') $('freezeBtn').click();
      else if (e.code === 'Space' || e.code === 'Escape') { e.preventDefault(); panic(); }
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
      });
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

  buildControls(); buildGrid(); buildSnaps(); renderChords(); buildKeys(); bind(); bindKeys();
  linkOffset = p.pitch - p.formantSemis;
  paint(); VIS.arc($('arc'), {}); loadHash();
  requestAnimationFrame(frame);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js').catch(() => {});
})();
