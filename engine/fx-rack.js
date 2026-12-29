'use strict';
/* SP-VOX — 3-slot Insert FX Rack (v7.1 M6).
   Supports: chorus (3 modulated delays), phaser (4–8 allpass + LFO), flanger, crusher (worklet), eq3 (shelf/bell/shelf).
   Position: 'pre' | 'post' relative to color-chain. Feedbacks zeroed on flush(). */

(function (root) {
  const FX_TYPES = ['chorus', 'phaser', 'flanger', 'crusher', 'eq3'];

  function defaultParams(type) {
    switch (type) {
      case 'chorus': return { rate: 0.7, depth: 0.4, width: 0.7 };
      case 'phaser': return { rate: 0.45, stages: 6, freq: 900, fb: 0.35 };
      case 'flanger': return { rate: 0.25, depth: 0.5, fb: 0.45 };
      case 'crusher': return { bits: 10, downsample: 3 };
      case 'eq3': return { loF: 180, loG: 0, midF: 1000, midG: 0, midQ: 1.0, hiF: 5000, hiG: 0 };
      default: return {};
    }
  }

  function defaultSlots() {
    return [
      { type: 'chorus', on: false, mix: 0.3, pos: 'post', params: defaultParams('chorus') },
      { type: 'eq3', on: false, mix: 1.0, pos: 'pre', params: defaultParams('eq3') },
      { type: 'crusher', on: false, mix: 0.35, pos: 'post', params: defaultParams('crusher') }
    ];
  }

  function clamp(v, lo, hi) {
    if (!Number.isFinite(v)) return lo;
    return v < lo ? lo : v > hi ? hi : v;
  }

  function sanitizeSlots(raw) {
    const base = defaultSlots();
    if (!Array.isArray(raw)) return base;
    return Array.from({ length: 3 }, (_, i) => {
      const s = raw[i] || base[i];
      const type = FX_TYPES.includes(s.type) ? s.type : base[i].type;
      const pos = s.pos === 'pre' ? 'pre' : 'post';
      const mix = clamp(Number.isFinite(+s.mix) ? +s.mix : base[i].mix, 0, 1);
      const params = Object.assign({}, defaultParams(type), s.params && typeof s.params === 'object' ? s.params : {});
      return { type, on: !!s.on, mix, pos, params };
    });
  }

  function reorderSlots(slots, fromIdx, toIdx) {
    const copy = slots.slice();
    const f = Math.max(0, Math.min(copy.length - 1, Math.round(fromIdx)));
    const t = Math.max(0, Math.min(copy.length - 1, Math.round(toIdx)));
    const [item] = copy.splice(f, 1);
    copy.splice(t, 0, item);
    return copy;
  }

  function createSlotNode(ctx, slot) {
    const input = ctx.createGain();
    const output = ctx.createGain();
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    const fbNodes = [];
    const lfos = [];

    input.connect(dry);
    dry.connect(output);
    wet.connect(output);

    const setMix = (m, on) => {
      const w = on ? clamp(m, 0, 1) : 0;
      const t = ctx.currentTime;
      wet.gain.setTargetAtTime(w, t, 0.02);
      dry.gain.setTargetAtTime(on ? 1 - w * 0.5 : 1, t, 0.02);
    };

    if (slot.type === 'chorus') {
      // 3 modulated delays (ensemble)
      const baseTimes = [0.015, 0.023, 0.031];
      const rates = [0.6, 0.9, 1.3];
      baseTimes.forEach((bt, idx) => {
        const d = ctx.createDelay(0.08);
        d.delayTime.value = bt;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = (slot.params.rate || 0.7) * rates[idx];
        const depth = ctx.createGain();
        depth.gain.value = (slot.params.depth || 0.4) * 0.004;
        const g = ctx.createGain();
        g.gain.value = 0.36;
        lfo.connect(depth); depth.connect(d.delayTime); lfo.start();
        input.connect(d); d.connect(g); g.connect(wet);
        lfos.push(lfo);
      });
    } else if (slot.type === 'phaser') {
      const stages = Math.max(4, Math.min(8, Math.round(slot.params.stages || 6)));
      const filters = [];
      for (let i = 0; i < stages; i++) {
        const ap = ctx.createBiquadFilter();
        ap.type = 'allpass';
        ap.frequency.value = slot.params.freq || 900;
        ap.Q.value = 0.8;
        filters.push(ap);
      }
      input.connect(filters[0]);
      for (let i = 0; i < stages - 1; i++) filters[i].connect(filters[i + 1]);
      const fb = ctx.createGain();
      fb.gain.value = clamp(slot.params.fb || 0.35, 0, 0.85);
      const loop = ctx.createDelay(0.05); // a cycle without a delay is muted by Web Audio
      loop.delayTime.value = 0.003;
      filters[stages - 1].connect(fb);
      fb.connect(loop);
      loop.connect(filters[0]);
      filters[stages - 1].connect(wet);
      fbNodes.push(fb);
      const lfo = ctx.createOscillator();
      lfo.frequency.value = slot.params.rate || 0.45;
      const depth = ctx.createGain();
      depth.gain.value = 600;
      lfo.connect(depth);
      filters.forEach((ap) => depth.connect(ap.frequency));
      lfo.start();
      lfos.push(lfo);
    } else if (slot.type === 'flanger') {
      const d = ctx.createDelay(0.03);
      d.delayTime.value = 0.004;
      const fb = ctx.createGain();
      fb.gain.value = clamp(slot.params.fb || 0.45, 0, 0.85);
      input.connect(d); d.connect(fb); fb.connect(d); d.connect(wet);
      fbNodes.push(fb);
      const lfo = ctx.createOscillator();
      lfo.frequency.value = slot.params.rate || 0.25;
      const depth = ctx.createGain();
      depth.gain.value = (slot.params.depth || 0.5) * 0.003;
      lfo.connect(depth); depth.connect(d.delayTime); lfo.start();
      lfos.push(lfo);
    } else if (slot.type === 'crusher') {
      try {
        const node = new AudioWorkletNode(ctx, 'sp-vox-crusher', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
        node.parameters.get('bits').value = clamp(slot.params.bits || 10, 4, 16);
        node.parameters.get('downsample').value = clamp(slot.params.downsample || 3, 1, 32);
        input.connect(node);
        node.connect(wet);
      } catch (e) {
        input.connect(wet);
      }
    } else if (slot.type === 'eq3') {
      const lo = ctx.createBiquadFilter(); lo.type = 'lowshelf'; lo.frequency.value = slot.params.loF || 180; lo.gain.value = slot.params.loG || 0;
      const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = slot.params.midF || 1000; mid.Q.value = slot.params.midQ || 1; mid.gain.value = slot.params.midG || 0;
      const hi = ctx.createBiquadFilter(); hi.type = 'highshelf'; hi.frequency.value = slot.params.hiF || 5000; hi.gain.value = slot.params.hiG || 0;
      input.connect(lo); lo.connect(mid); mid.connect(hi); hi.connect(wet);
    } else {
      input.connect(wet);
    }

    setMix(slot.mix, slot.on);
    return {
      input, output, mixParam: wet.gain, setMix,
      flush: () => { fbNodes.forEach((g) => { g.gain.cancelScheduledValues(ctx.currentTime); g.gain.setValueAtTime(0, ctx.currentTime); }); },
      dispose: () => { lfos.forEach((o) => { try { o.stop(); } catch (e) {} }); }
    };
  }

  function createRack(ctx, initialSlots) {
    const preIn = ctx.createGain(), preOut = ctx.createGain();
    const postIn = ctx.createGain(), postOut = ctx.createGain();
    let slots = sanitizeSlots(initialSlots);
    let nodes = [];

    function rebuild() {
      nodes.forEach((n) => { n.flush(); n.dispose(); });
      nodes = [];
      preIn.disconnect(); postIn.disconnect();
      const preNodes = [], postNodes = [];
      slots.forEach((s) => {
        const n = createSlotNode(ctx, s);
        nodes.push(n);
        if (s.pos === 'pre') preNodes.push(n); else postNodes.push(n);
      });
      const chain = (inp, out, list) => {
        if (!list.length) { inp.connect(out); return; }
        inp.connect(list[0].input);
        for (let i = 0; i < list.length - 1; i++) list[i].output.connect(list[i + 1].input);
        list[list.length - 1].output.connect(out);
      };
      chain(preIn, preOut, preNodes);
      chain(postIn, postOut, postNodes);
    }

    rebuild();
    return {
      preIn, preOut, postIn, postOut,
      getSlots: () => slots,
      setSlots: (next) => { slots = sanitizeSlots(next); rebuild(); },
      flush: () => { nodes.forEach((n) => n.flush()); }
    };
  }

  const FX_RACK = { FX_TYPES, defaultParams, defaultSlots, sanitizeSlots, reorderSlots, createRack };
  root.SP_VOX_FX_RACK = FX_RACK;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = FX_RACK;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
