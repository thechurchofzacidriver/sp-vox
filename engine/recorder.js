'use strict';
/* SP-VOX — Phrase Recorder, File Loader, Silence Trimmer, Loop Player & WAV Export
   encodeWav16 & LIMITER_CEIL copied from:
     thechurchofzacidriver/sp-chroma-djs | path: audio-engine.js
   MediaRecorder + decodeAudioData flow adapted from:
     thechurchofzacidriver/sp-chroma-djs | path: app.js (~line 1745)
   CRITICAL: echoCancellation, noiseSuppression, autoGainControl explicitly FALSE. */

window.SP_VOX_RECORDER = (() => {
  const LIMITER_CEIL_DB = -1.0;
  const LIMITER_CEIL = Math.pow(10, LIMITER_CEIL_DB / 20); // ~0.8912509
  const MAX_PHRASE_SEC = 10.0;

  function encodeWav16(audioBuffer) {
    const numCh = Math.min(2, audioBuffer.numberOfChannels);
    const sr = audioBuffer.sampleRate;
    const len = audioBuffer.length;
    const bytesPerSample = 2;
    const blockAlign = numCh * bytesPerSample;
    const dataSize = len * blockAlign;
    const buf = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buf);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numCh, true);
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);

    const chData = [];
    for (let c = 0; c < numCh; c++) chData.push(audioBuffer.getChannelData(c));
    let offset = 44;
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < numCh; c++) {
        let s = chData[c][i];
        if (s > LIMITER_CEIL) s = LIMITER_CEIL;
        else if (s < -LIMITER_CEIL) s = -LIMITER_CEIL;
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
        offset += 2;
      }
    }
    return new Blob([buf], { type: 'audio/wav' });
  }

  /* Trim leading/trailing silence and clamp max phrase length to 10 s */
  function trimSilence(ctx, audioBuffer, threshold = 0.015) {
    const ch0 = audioBuffer.getChannelData(0);
    const sr = audioBuffer.sampleRate;
    const maxSamples = Math.min(ch0.length, Math.floor(sr * MAX_PHRASE_SEC));
    let start = 0;
    let end = maxSamples - 1;
    while (start < maxSamples && Math.abs(ch0[start]) < threshold) start++;
    while (end > start && Math.abs(ch0[end]) < threshold) end--;
    // Pad slightly so consonants aren't clipped
    const pad = Math.floor(sr * 0.02);
    start = Math.max(0, start - pad);
    end = Math.min(maxSamples, end + pad);
    const outLen = Math.max(Math.floor(sr * 0.1), end - start);
    const trimmed = ctx.createBuffer(1, outLen, sr);
    const dst = trimmed.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < outLen; i++) {
      const s = ch0[start + i] || 0;
      dst[i] = s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
    }
    // Gentle normalize so modulator hits the analysis bank consistently
    if (peak > 0.01) {
      const gain = Math.min(4.0, 0.85 / peak);
      for (let i = 0; i < outLen; i++) dst[i] *= gain;
    }
    return trimmed;
  }

  /* Generates a built-in synthetic speech-like formant demo phrase ("SA-LAAM / AA-EE-OO")
     so the vocoder can be tested immediately with no microphone or file. */
  function createDemoPhrase(ctx) {
    const sr = ctx.sampleRate;
    const dur = 2.4;
    const len = Math.floor(sr * dur);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);

    // Syllables with resonant formant sweeps [startSec, endSec, f1, f2, f3, isSibilant]
    const segs = [
      [0.00, 0.14, 0, 0, 0, true],      // "s"
      [0.14, 0.55, 720, 1180, 2600, false], // "aa"
      [0.62, 1.05, 500, 1650, 2500, false], // "ee"
      [1.12, 1.55, 420, 820, 2400, false],  // "oo"
      [1.62, 1.76, 0, 0, 0, true],      // "sh"
      [1.76, 2.28, 700, 1250, 2550, false]  // "aa"
    ];

    let seed = 0x9e3779b9;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed / 0xffffffff) * 2 - 1;
    };

    let y1 = 0, y2 = 0, z1 = 0, z2 = 0;
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let sample = 0;
      for (let s = 0; s < segs.length; s++) {
        const [a, b, f1, f2, f3, sib] = segs[s];
        if (t >= a && t < b) {
          const u = (t - a) / (b - a);
          const env = Math.sin(Math.PI * u);
          if (sib) {
            const n = rnd();
            sample = (n - y1) * 0.55 * env;
            y1 = n * 0.6;
          } else {
            // Glottal-like pulse train excites resonant vowel peaks
            const f0 = 135 + 18 * Math.sin(2 * Math.PI * t * 1.4);
            ph += f0 / sr;
            if (ph >= 1) ph -= 1;
            const src = (2 * ph - 1) * 0.55;
            const r1 = Math.exp(-Math.PI * 110 / sr);
            const r2 = Math.exp(-Math.PI * 140 / sr);
            const c1 = 2 * r1 * Math.cos(2 * Math.PI * f1 / sr);
            const c2 = 2 * r2 * Math.cos(2 * Math.PI * f2 / sr);
            const v1 = src + c1 * y1 - r1 * r1 * y2;
            y2 = y1; y1 = v1;
            const v2 = src + c2 * z1 - r2 * r2 * z2;
            z2 = z1; z1 = v2;
            sample = (v1 * 0.045 + v2 * 0.035 + rnd() * 0.03) * env;
          }
          break;
        }
      }
      d[i] = Math.max(-0.9, Math.min(0.9, sample));
    }
    return buf;
  }

  function create(ctx, modulatorDest) {
    let micRec = null;
    let micStream = null;
    let micChunks = [];
    let autoStopTimer = null;

    let phraseBuffer = null;
    let phraseSource = null;
    let isPlaying = false;

    function stopPhrase() {
      if (phraseSource) {
        try { phraseSource.stop(); } catch (e) {}
        try { phraseSource.disconnect(); } catch (e) {}
        phraseSource = null;
      }
      isPlaying = false;
    }

    function playPhrase(loop = true) {
      if (!phraseBuffer) return false;
      stopPhrase();
      const src = ctx.createBufferSource();
      src.buffer = phraseBuffer;
      src.loop = loop;
      src.connect(modulatorDest);
      src.onended = () => {
        if (phraseSource === src) {
          phraseSource = null;
          isPlaying = false;
        }
      };
      src.start(0);
      phraseSource = src;
      isPlaying = true;
      return true;
    }

    function setPhraseBuffer(buf) {
      phraseBuffer = buf ? trimSilence(ctx, buf) : null;
      return phraseBuffer;
    }

    async function loadFile(file) {
      const ab = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(ab);
      return setPhraseBuffer(decoded);
    }

    async function startMicRecord(onStopped, onError) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (onError) onError(new Error('Mic API unavailable'));
        return false;
      }
      stopPhrase(); // otherwise the running loop bleeds into the new take
      try {
        micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false
          }
        });
        micChunks = [];
        micRec = new MediaRecorder(micStream);
        micRec.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) micChunks.push(e.data);
        };
        micRec.onstop = async () => {
          clearTimeout(autoStopTimer);
          const tracks = micStream ? micStream.getTracks() : [];
          tracks.forEach((t) => t.stop());
          micStream = null;
          try {
            const blob = new Blob(micChunks, { type: micRec.mimeType || 'audio/webm' });
            const ab = await blob.arrayBuffer();
            const decoded = await ctx.decodeAudioData(ab);
            const trimmed = setPhraseBuffer(decoded);
            if (onStopped) onStopped(trimmed);
          } catch (err) {
            if (onError) onError(err);
          }
        };
        micRec.start();
        autoStopTimer = setTimeout(() => {
          if (micRec && micRec.state === 'recording') micRec.stop();
        }, MAX_PHRASE_SEC * 1000);
        return true;
      } catch (err) {
        if (onError) onError(err);
        return false;
      }
    }

    function stopMicRecord() {
      clearTimeout(autoStopTimer);
      if (micRec && micRec.state === 'recording') {
        micRec.stop();
        return true;
      }
      return false;
    }

    function isMicRecording() {
      return !!(micRec && micRec.state === 'recording');
    }

    /* Record the master output as raw PCM (no lossy codec) and write a 16-bit WAV */
    let capNode = null, capChunks = null, capReady = null;

    async function startOutputRecord(masterNode, onReady, bitDepth = 16) {
      if (!ctx.audioWorklet) return false;
      if (!capReady) capReady = ctx.audioWorklet.addModule(window.__SPVOX_CAPTURE_URL || './engine/capture-worklet.js');
      try { await capReady; } catch (e) { capReady = null; return false; }
      if (capNode) return true;
      capChunks = [];
      capNode = new AudioWorkletNode(ctx, 'sp-vox-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
      const node = capNode, chunks = capChunks;
      let limitTimer = null;
      node.port.onmessage = (e) => {
        if (e.data.type === 'chunk') { chunks.push(e.data); return; }
        clearTimeout(limitTimer);
        try { masterNode.disconnect(node); } catch (err) {}
        node.disconnect();
        const len = chunks.reduce((n, c) => n + c.l.length, 0);
        if (!len) { onReady(null, 0, new Error('empty')); return; }
        const buf = ctx.createBuffer(2, len, ctx.sampleRate);
        let at = 0;
        for (const c of chunks) { buf.getChannelData(0).set(c.l, at); buf.getChannelData(1).set(c.r, at); at += c.l.length; }
        const wav = window.SP_VOX_WAV;
        const out = bitDepth !== 16 && wav
          ? new Blob([wav.encodeWav([buf.getChannelData(0), buf.getChannelData(1)], buf.sampleRate, bitDepth)], { type: 'audio/wav' })
          : encodeWav16(buf);
        onReady(out, buf.duration);
      };
      masterNode.connect(node);
      node.connect(ctx.destination); // keeps the node pulled; it outputs silence
      limitTimer = setTimeout(stopOutputRecord, 10 * 60 * 1000);
      return true;
    }

    function stopOutputRecord() {
      if (!capNode) return false;
      capNode.port.postMessage('stop');
      capNode = null;
      return true;
    }

    function isOutputRecording() {
      return !!capNode;
    }

    return {
      MAX_PHRASE_SEC,
      LIMITER_CEIL,
      encodeWav16,
      trimSilence,
      createDemoPhrase,
      setPhraseBuffer,
      getPhraseBuffer: () => phraseBuffer,
      isPlaying: () => isPlaying,
      playPhrase,
      stopPhrase,
      loadFile,
      startMicRecord,
      stopMicRecord,
      isMicRecording,
      startOutputRecord,
      stopOutputRecord,
      isOutputRecording
    };
  }

  return { create, encodeWav16, LIMITER_CEIL, MAX_PHRASE_SEC };
})();
