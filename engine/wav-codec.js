'use strict';
/* SP-VOX — Pure 16-bit PCM, 24-bit PCM, and 32-bit IEEE Float WAV codecs (v7.1 M7).
   Zero Web Audio / DOM dependencies. */

(function (root) {
  function writeAscii(view, offset, str) {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  }

  function encodeWav(channels, sr, bitDepth) {
    const numCh = Math.max(1, Math.min(2, channels.length));
    const len = channels[0].length;
    const isFloat = bitDepth === 32;
    const bytesPerSample = isFloat ? 4 : (bitDepth === 24 ? 3 : 2);
    const dataBytes = len * numCh * bytesPerSample;
    const buf = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buf);

    writeAscii(view, 0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeAscii(view, 8, 'WAVE');
    writeAscii(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, isFloat ? 3 : 1, true); // 3 = IEEE float, 1 = PCM
    view.setUint16(22, numCh, true);
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * numCh * bytesPerSample, true);
    view.setUint16(32, numCh * bytesPerSample, true);
    view.setUint16(34, isFloat ? 32 : (bitDepth === 24 ? 24 : 16), true);
    writeAscii(view, 36, 'data');
    view.setUint32(40, dataBytes, true);

    let pos = 44;
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < numCh; c++) {
        const raw = channels[c][i];
        const s = Number.isFinite(raw) ? (raw > 1 ? 1 : raw < -1 ? -1 : raw) : 0;
        if (isFloat) {
          view.setFloat32(pos, raw, true);
          pos += 4;
        } else if (bitDepth === 24) {
          const v = Math.max(-8388608, Math.min(8388607, Math.round(s * 8388607)));
          view.setUint8(pos, v & 0xff);
          view.setUint8(pos + 1, (v >> 8) & 0xff);
          view.setUint8(pos + 2, (v >> 16) & 0xff);
          pos += 3;
        } else {
          const v = Math.max(-32768, Math.min(32767, Math.round(s * 32767)));
          view.setInt16(pos, v, true);
          pos += 2;
        }
      }
    }
    return buf;
  }

  function decodeWav(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const fmt = view.getUint16(20, true);
    const numCh = view.getUint16(22, true);
    const sr = view.getUint32(24, true);
    const bits = view.getUint16(34, true);
    const dataBytes = view.getUint32(40, true);
    const bytesPerSample = bits / 8;
    const frames = Math.floor(dataBytes / (numCh * bytesPerSample));
    const channels = Array.from({ length: numCh }, () => new Float32Array(frames));

    let pos = 44;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < numCh; c++) {
        if (fmt === 3 && bits === 32) {
          channels[c][i] = view.getFloat32(pos, true);
          pos += 4;
        } else if (fmt === 1 && bits === 24) {
          let v = view.getUint8(pos) | (view.getUint8(pos + 1) << 8) | (view.getUint8(pos + 2) << 16);
          if (v & 0x800000) v |= 0xff000000;
          channels[c][i] = v / 8388607;
          pos += 3;
        } else {
          channels[c][i] = view.getInt16(pos, true) / 32767;
          pos += 2;
        }
      }
    }
    return { format: fmt, numChannels: numCh, sampleRate: sr, bitDepth: bits, channels };
  }

  const encodeWav16 = (channels, sr) => encodeWav(channels, sr, 16);
  const encodeWav24 = (channels, sr) => encodeWav(channels, sr, 24);
  const encodeWavFloat32 = (channels, sr) => encodeWav(channels, sr, 32);

  const WAV = { encodeWav, encodeWav16, encodeWav24, encodeWavFloat32, decodeWav };
  root.SP_VOX_WAV = WAV;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = WAV;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
