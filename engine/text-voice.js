'use strict';
/* SP-VOX — a tiny offline formant voice: typed Persian or Finglish → mono samples.
   A modulator for the vocoder, not a natural TTS. */
(function (root) {
  const VOWELS = { a: [700, 1650, 2500], e: [500, 1900, 2600], o: [480, 900, 2500], A: [650, 1050, 2550], i: [300, 2300, 3000], u: [320, 800, 2300] };
  // type, noise band Hz, voiced, seconds, formants
  const C = {
    p: ['stop', 800, 0], b: ['stop', 600, 1], t: ['stop', 3800, 0], d: ['stop', 3200, 1], k: ['stop', 1800, 0], g: ['stop', 1600, 1], q: ['stop', 1100, 1], "'": ['stop', 500, 0],
    f: ['fric', 4200, 0], v: ['fric', 3600, 1], s: ['fric', 6500, 0], z: ['fric', 6000, 1], S: ['fric', 3000, 0], Z: ['fric', 2800, 1], x: ['fric', 1400, 0], h: ['fric', 1100, 0],
    C: ['affr', 3000, 0], j: ['affr', 2800, 1],
    m: ['son', 0, 1, [280, 1000, 2200]], n: ['son', 0, 1, [280, 1550, 2500]], l: ['son', 0, 1, [380, 1200, 2700]], r: ['son', 0, 1, [420, 1350, 1800]], y: ['son', 0, 1, [300, 2200, 3000]], w: ['son', 0, 1, [320, 700, 2300]]
  };
  const FA = { 'ب': 'b', 'پ': 'p', 'ت': 't', 'ط': 't', 'ث': 's', 'س': 's', 'ص': 's', 'ج': 'j', 'چ': 'C', 'ح': 'h', 'ه': 'h', 'خ': 'x', 'د': 'd', 'ذ': 'z', 'ز': 'z', 'ض': 'z', 'ظ': 'z',
    'ر': 'r', 'ژ': 'Z', 'ش': 'S', 'ع': "'", 'ئ': "'", 'ء': "'", 'غ': 'q', 'ق': 'q', 'ف': 'f', 'ک': 'k', 'ك': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm', 'ن': 'n' };

  function persianWord(w) {
    const out = [], ch = Array.from(w);
    const isVowel = (p) => p !== undefined && VOWELS[p] !== undefined;
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i], next = ch[i + 1], prev = out[out.length - 1];
      if (c === '\u064E') out.push('a');
      else if (c === '\u0650') out.push('e');
      else if (c === '\u064F') out.push('o');
      else if (c === 'آ') out.push('A');
      else if (c === 'ا' || c === 'أ') {
        if (i === 0 && next === 'ی') { out.push('i'); i++; }
        else if (i === 0 && next === 'و') { out.push('u'); i++; }
        else out.push(i === 0 ? 'a' : 'A');
      } else if (c === 'و') out.push(i === 0 || isVowel(prev) || next === 'ا' ? 'v' : 'u');
      else if (c === 'ی' || c === 'ي') out.push(i === 0 || isVowel(prev) || next === 'ا' || next === 'آ' ? 'y' : 'i');
      else if (c === 'ه' && i === ch.length - 1 && i > 0 && !isVowel(prev)) out.push('e');
      else if (FA[c]) out.push(FA[c]);
    }
    // unwritten short vowels: Persian has no initial cluster and no three consonants in a row
    const full = [];
    out.forEach((p, i) => {
      const first = full.length === 1 && !isVowel(full[0]);
      const triple = full.length > 1 && !isVowel(full[full.length - 1]) && !isVowel(full[full.length - 2]);
      if (!isVowel(p) && (first || triple)) full.push('a');
      full.push(p);
    });
    if (full.length === 1 && !isVowel(full[0])) full.push('e');
    return full;
  }

  function latinWord(w) {
    const out = [];
    const pairs = { sh: 'S', ch: 'C', zh: 'Z', kh: 'x', gh: 'q', aa: 'A', oo: 'u', ou: 'u', ee: 'i' };
    for (let i = 0; i < w.length; i++) {
      const two = w.substr(i, 2).toLowerCase();
      if (pairs[two]) { out.push(pairs[two]); i++; continue; }
      const c = w[i] === 'A' || w[i] === 'â' ? 'A' : w[i].toLowerCase();
      if (VOWELS[c] || C[c]) out.push(c === 'c' ? 'k' : c);
      else if (c === 'c') out.push('k');
    }
    return out;
  }

  const phonemes = (text) => String(text).replace(/\u200c/g, ' ').split(/[\s.,!?؟،؛:;\-]+/).filter(Boolean)
    .map((w) => (/[\u0600-\u06FF]/.test(w) ? persianWord(w) : latinWord(w))).filter((w) => w.length);

  /* notes: optional list of Hz; each vowel takes the next one (singing) */
  function render(text, sr, opts = {}) {
    const words = phonemes(text), segs = [];
    let syl = 0;
    const notes = opts.notes && opts.notes.length ? opts.notes : null;
    const sing = [0, 1, 2, 1, 3, 2, 1, 0];
    let hz = notes ? notes[0] : 135;
    for (const w of words) {
      for (const p of w) {
        if (VOWELS[p]) {
          hz = notes ? notes[sing[syl % sing.length] % notes.length] : 140 - (syl % 4) * 7;
          syl++;
          segs.push({ dur: notes ? 0.3 : p === 'A' || p === 'i' || p === 'u' ? 0.17 : 0.12, f: VOWELS[p], v: 1, n: 0, hz });
          continue;
        }
        const [type, band, voiced, f] = C[p];
        if (type === 'stop' || type === 'affr') {
          segs.push({ dur: 0.045, v: voiced * 0.12, n: 0, hz });
          segs.push({ dur: type === 'affr' ? 0.08 : 0.022, v: voiced * 0.2, n: type === 'affr' ? 0.5 : 0.6, band, hz });
        } else if (type === 'fric') segs.push({ dur: 0.095, v: voiced * 0.35, n: p === 's' || p === 'S' ? 0.45 : 0.28, band, hz });
        else segs.push({ dur: p === 'r' ? 0.045 : 0.075, f, v: 0.55, n: 0, hz });
      }
      segs.push({ dur: 0.08, v: 0, n: 0, hz });
    }
    if (!segs.length) return new Float32Array(1);
    const total = Math.min(10, segs.reduce((s, x) => s + x.dur, 0));
    const out = new Float32Array(Math.max(1, Math.round(total * sr)));
    const res = [0, 1, 2].map(() => ({ y1: 0, y2: 0 })), noise = { y1: 0, y2: 0, x1: 0, x2: 0 };
    let f = [500, 1500, 2500], v = 0, n = 0, pitch = hz, band = 3000, ph = 0, seed = 1, at = 0, end = 0, k = -1;
    const slew = 1 - Math.exp(-1 / (sr * 0.012));
    for (; at < out.length; at++) {
      while (at >= end && k < segs.length - 1) { k++; end += segs[k].dur * sr; }
      const s = segs[k];
      if (s.f) for (let i = 0; i < 3; i++) f[i] += (s.f[i] - f[i]) * slew;
      v += (s.v - v) * slew; n += (s.n - n) * slew * 2; pitch += (s.hz - pitch) * slew;
      if (s.band) band = s.band;
      ph += pitch / sr; if (ph >= 1) ph -= 1;
      const src = (1 - 2 * ph) * v;
      let y = 0;
      for (let i = 0; i < 3; i++) {
        const r = Math.exp(-Math.PI * (90 + i * 50) / sr), a1 = 2 * r * Math.cos(2 * Math.PI * f[i] / sr), st = res[i];
        const o = src * (1 - r) + a1 * st.y1 - r * r * st.y2;
        st.y2 = st.y1; st.y1 = o;
        y += o * [1, 0.7, 0.4][i];
      }
      seed = (seed * 16807) % 2147483647;
      const w = seed / 1073741824 - 1;
      const w0 = 2 * Math.PI * Math.min(band, sr * 0.45) / sr, al = Math.sin(w0) / 3, a0 = 1 + al;
      const ny = (al * (w - noise.x2) + 2 * Math.cos(w0) * noise.y1 - (1 - al) * noise.y2) / a0;
      noise.x2 = noise.x1; noise.x1 = w; noise.y2 = noise.y1; noise.y1 = ny;
      out[at] = y * 2.2 + ny * n;
    }
    return out;
  }

  const api = { phonemes, render };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TextVoice = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
