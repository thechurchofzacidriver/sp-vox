'use strict';
/* SP-VOX — 40-Preset Bank (v7.1 M6).
   Categories: Robot, Pad, Bass, Glitch, Talk, Harmony, FX.
   Zero Web Audio / DOM dependencies. */

(function (root) {
  const CATEGORIES = ['Robot', 'Pad', 'Bass', 'Glitch', 'Talk', 'Harmony', 'FX'];

  const PRESETS = [
    // Robot (6)
    { label: 'Classic Robot', cat: 'Robot', tags: ['classic', '16b'], data: { bands: 16, pitch: -2, formantSemis: -2, link: true, unvoiced: 0.18, drive: 0.36, detune: 6, magic: 0.35, dynDepth: 1.2 } },
    { label: 'Cyber Guard', cat: 'Robot', tags: ['sharp', 'highQ'], data: { bands: 24, pitch: -5, formantSemis: -3, qScale: 1.8, dynDepth: 1.6, hfMode: 1, sibExc: 0.4, drive: 0.45 } },
    { label: 'Tin Droid', cat: 'Robot', tags: ['bright', 'narrow'], data: { bands: 16, minFreq: 240, maxFreq: 6500, qScale: 2.0, formantSemis: 4, bandOffset: 1, wave: 1, detune: 4 } },
    { label: 'Mainframe', cat: 'Robot', tags: ['cold', 'square'], data: { bands: 24, wave: 1, pitch: -1, formantSemis: 0, dynDepth: 1.4, tone: 0.25, delayMode: 'slap', delayMix: 0.18 } },
    { label: 'Android Radio', cat: 'Robot', tags: ['bandpass', 'lofi'], data: { bands: 16, minFreq: 350, maxFreq: 3600, qScale: 1.6, hfMode: 0, drive: 0.5, tone: 0.35 } },
    { label: 'Chrome Pilot', cat: 'Robot', tags: ['crisp', 'modern'], data: { bands: 32, wave: 0, qScale: 1.3, envTilt: 0.4, dynDepth: 1.35, unvoiced: 0.32, high: 0.7 } },
    // Pad (6)
    { label: 'Space Pad', cat: 'Pad', tags: ['wide', 'lush'], data: { bands: 32, wave: 3, formantSemis: 3, detune: 26, noise: 0.18, release: 0.9, space: 0.7, width: 1, delayMode: 'ping', wow: 0.35, gateDb: -72 } },
    { label: 'Velvet Choir', cat: 'Pad', tags: ['warm', 'soft'], data: { bands: 32, wave: 3, formantSemis: 1, attackMs: 18, releaseMs: 180, envTilt: -0.4, body: 0.7, space: 0.65, width: 0.95 } },
    { label: 'Cathedral Air', cat: 'Pad', tags: ['ethereal', 'reverb'], data: { bands: 24, wave: 2, noise: 0.25, dynDepth: 0.7, space: 0.85, delayMode: 'ping', delayMix: 0.35, tone: 0.2 } },
    { label: 'Glass Mist', cat: 'Pad', tags: ['airy', 'high'], data: { bands: 32, minFreq: 180, maxFreq: 11000, wave: 3, formantSemis: 5, envTilt: 0.6, high: 0.75, space: 0.75 } },
    { label: 'Tape Halo', cat: 'Pad', tags: ['analog', 'drift'], data: { bands: 24, wave: 0, ips: 7.5, wow: 0.45, flutter: 0.25, tapeSat: 0.4, release: 1.1, space: 0.6 } },
    { label: 'Night Horizon', cat: 'Pad', tags: ['dark', 'wide'], data: { bands: 32, wave: 3, maxFreq: 5500, tone: -0.4, release: 1.3, width: 1, space: 0.8, delayMode: 'ping', delayMix: 0.28 } },
    // Bass (6)
    { label: 'Deep Bass', cat: 'Bass', tags: ['heavy', 'low'], data: { bands: 16, wave: 1, pitch: -5, formantSemis: -5, link: true, body: 0.75, high: 0.4, drive: 0.48, detune: 18, release: 0.28, ips: 7.5, tapeSat: 0.45 } },
    { label: 'Sub Talker', cat: 'Bass', tags: ['sub', 'thick'], data: { bands: 16, minFreq: 60, maxFreq: 4200, pitch: -12, formantSemis: -4, body: 0.85, dynDepth: 1.5, hfMode: 0, tone: -0.5 } },
    { label: 'Growl Formant', cat: 'Bass', tags: ['dirty', 'growl'], data: { bands: 24, wave: 0, pitch: -7, formantSemis: -3, qScale: 2.1, drive: 0.6, magic: 0.6, dynDepth: 1.8 } },
    { label: 'Rubber Funk', cat: 'Bass', tags: ['snappy', 'funk'], data: { bands: 16, wave: 2, attackMs: 2, releaseMs: 25, envTilt: 0.5, detune: 8, body: 0.65, high: 0.6 } },
    { label: 'Acid Vox Bass', cat: 'Bass', tags: ['acid', 'resonant'], data: { bands: 24, wave: 0, qScale: 2.3, bandOffset: -1, drive: 0.55, push: 0.35, tone: 0.15 } },
    { label: 'Warm Upright', cat: 'Bass', tags: ['smooth', 'vintage'], data: { bands: 16, wave: 3, minFreq: 70, maxFreq: 5000, ips: 7.5, tapeSat: 0.5, body: 0.72, tone: -0.3 } },
    // Glitch (6)
    { label: 'Glitch Beat', cat: 'Glitch', tags: ['seq', 'pan'], data: { bands: 24, wave: 0, delayMode: 'slap', magic: 0.55, fSeqOn: true, fSeq: [0, 2, -2, 3, 0, 1, -3, 4, 0, 2, -1, 4, -2, 1, 3, -3], pSeqOn: true, pSeq: [-8, 8, -8, 8, 0, 0, -10, 10, -8, 8, -8, 8, 0, 0, 10, -10] } },
    { label: 'Stutter Step', cat: 'Glitch', tags: ['rhythmic', 'chop'], data: { bands: 16, fSeqOn: true, fSeqDiv: 1, fSeq: [5, -5, 3, -3, 7, 0, -4, 4, 6, -6, 2, -2, 0, 5, -7, 3], uSeqOn: true, uSeq: [0, 8, 0, 6, 0, 10, 0, 4, 0, 8, 0, 6, 0, 12, 0, 4] } },
    { label: 'Broken Modem', cat: 'Glitch', tags: ['wild', 'offset'], data: { bands: 32, bandOffset: 3, qScale: 2.2, dynDepth: 2.0, hfMode: 2, sibExc: 0.6, delayMode: 'ping', delayMix: 0.35 } },
    { label: 'Pixel Chopper', cat: 'Glitch', tags: ['lofi', 'fast'], data: { bands: 16, attackMs: 1, releaseMs: 12, envTilt: 1.0, dynDepth: 1.9, delayMode: 'slap', delayMix: 0.25 } },
    { label: 'Packet Loss', cat: 'Glitch', tags: ['scatter', 'pan'], data: { bands: 24, pSeqOn: true, pSeq: [-12, 12, -10, 10, -12, 0, 12, -8, 8, -12, 12, 0, -6, 6, -12, 12], delayMode: 'ping', delayMix: 0.4 } },
    { label: 'Shard Talk', cat: 'Glitch', tags: ['sharp', 'high'], data: { bands: 32, minFreq: 300, maxFreq: 12000, qScale: 2.4, bandOffset: -2, dynDepth: 1.75, high: 0.8 } },
    // Talk (6)
    { label: 'Clear', cat: 'Talk', tags: ['clean', 'speech'], data: { bands: 24, unvoiced: 0.42, high: 0.65, gateDb: -60, compThresh: -22, detune: 10 } },
    { label: 'Broadcast', cat: 'Talk', tags: ['radio', 'crisp'], data: { bands: 32, unvoiced: 0.48, hfMode: 1, sibExc: 0.25, compThresh: -24, body: 0.58, high: 0.72, tone: 0.2 } },
    { label: 'Whisper Box', cat: 'Talk', tags: ['breath', 'soft'], data: { bands: 24, unvoiced: 0.6, hfMode: 2, noise: 0.4, dynDepth: 0.8, space: 0.45 } },
    { label: 'Intimate Narrator', cat: 'Talk', tags: ['warm', 'close'], data: { bands: 32, minFreq: 80, maxFreq: 9500, attackMs: 4, releaseMs: 45, body: 0.65, tapeSat: 0.25, delayMode: 'off' } },
    { label: 'Megaphone', cat: 'Talk', tags: ['mid', 'shout'], data: { bands: 16, minFreq: 400, maxFreq: 3800, drive: 0.58, push: 0.4, tone: 0.5, space: 0.2 } },
    { label: 'Dry intelligibility', cat: 'Talk', tags: ['studio', 'neutral'], data: { bands: 32, qScale: 0.9, dynDepth: 1.0, envTilt: 0.2, unvoiced: 0.45, space: 0.08, delayMode: 'off' } },
    // Harmony (5)
    { label: 'Believe', cat: 'Harmony', tags: ['tune', 'pop'], data: { voice: 1, voiceLevel: 1.2, vocLevel: 0, tune: true, retuneMs: 0, high: 0.7, magic: 0.45, delayMode: 'slap', delayMix: 0.18, scale: 'minor' } },
    { label: 'Pop Stack', cat: 'Harmony', tags: ['blend', 'chord'], data: { voice: 0.7, voiceLevel: 0.84, vocLevel: 0.454, harmony: true, tune: true, retuneMs: 12, width: 0.9, space: 0.4 } },
    { label: 'Neo Soul', cat: 'Harmony', tags: ['warm', 'lush'], data: { voice: 0.55, voiceLevel: 0.66, vocLevel: 0.65, harmony: true, body: 0.62, ips: 7.5, wow: 0.2, delayMode: 'ping', delayMix: 0.22 } },
    { label: 'Robotic Choir', cat: 'Harmony', tags: ['wide', 'hybrid'], data: { voice: 0.45, voiceLevel: 0.54, vocLevel: 0.76, bands: 32, detune: 22, width: 1.0, space: 0.65, magic: 0.4 } },
    { label: 'Flat Drone', cat: 'Harmony', tags: ['flatten', 'monotone'], data: { voice: 0.9, voiceLevel: 1.08, vocLevel: 0.19, flatten: true, high: 0.65, delayMode: 'slap', delayMix: 0.25 } },
    // FX (5)
    { label: 'Alien Shifter', cat: 'FX', tags: ['weird', 'formant'], data: { bands: 24, formantSemis: 8, bandOffset: 2, qScale: 2.0, dynDepth: 1.7, delayMode: 'ping', delayMix: 0.4, space: 0.75 } },
    { label: 'Underwater', cat: 'FX', tags: ['dark', 'muffled'], data: { bands: 16, minFreq: 60, maxFreq: 2400, tone: -0.9, wow: 0.7, flutter: 0.3, space: 0.9, hfMode: 0 } },
    { label: 'Helium Ghost', cat: 'FX', tags: ['high', 'spooky'], data: { bands: 32, formantSemis: 10, bandOffset: 3, unvoiced: 0.5, noise: 0.3, space: 0.85, delayMode: 'ping', delayMix: 0.38 } },
    { label: 'Titan Giant', cat: 'FX', tags: ['huge', 'low'], data: { bands: 24, pitch: -10, formantSemis: -8, bandOffset: -2, body: 0.9, drive: 0.5, space: 0.6 } },
    { label: 'Solar Wind', cat: 'FX', tags: ['texture', 'carrier'], data: { bands: 32, dynDepth: 0.25, noise: 0.65, width: 1.0, space: 0.95, delayMode: 'ping', delayMix: 0.45, carrierLevel: 0.35 } }
  ];

  function search(query, category) {
    const q = (query || '').trim().toLowerCase();
    return PRESETS.filter((item) => {
      if (category && category !== 'All' && item.cat !== category) return false;
      if (!q) return true;
      return item.label.toLowerCase().includes(q)
        || item.cat.toLowerCase().includes(q)
        || (item.tags || []).some((t) => t.toLowerCase().includes(q));
    });
  }

  const API = { CATEGORIES, PRESETS, search };
  root.SP_VOX_PRESETS = API;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
