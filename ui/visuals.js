'use strict';
/* SP-VOX — the VOX mouth (live band spectrum shaped as a singing mouth) and the stereo voice map. */
window.SP_VOX_VISUALS = (() => {
  function fit(cv) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    return { g, w, h };
  }

  function mouth(cv, levels, centers, o) {
    const { g, w, h } = fit(cv);
    if (!w || !h) return;
    const n = centers.length, mid = h * 0.52;
    const tint = o.freeze ? '143,216,255' : o.pitch < 0 ? '255,122,110' : '235,168,72';
    // grille: sound rings spreading from the mouth
    let energy = 0;
    for (let i = 0; i < n; i++) energy += levels[i];
    energy = Math.min(1, energy / (n * 0.12));
    g.lineWidth = 1;
    for (let r = 24; r < w; r += 22) {
      g.strokeStyle = `rgba(${tint},${0.03 + energy * 0.12 * (1 - r / w)})`;
      g.beginPath(); g.ellipse(w / 2, mid, r, r * (h / w) * 1.3, 0, 0, Math.PI * 2); g.stroke();
    }
    // a higher formant is a smaller head: the mouth narrows
    const width = w * Math.min(0.98, 0.88 * Math.pow(o.ratio, -0.28));
    const x0 = (w - width) / 2, step = width / n;
    const pts = [];
    for (let i = 0; i < n; i++) {
      const shape = Math.pow(Math.sin(Math.PI * (i + 0.5) / n), 0.5);
      pts.push({ x: x0 + (i + 0.5) * step, a: (0.07 + 0.93 * Math.min(1, Math.sqrt(levels[i] * 2.5))) * shape * h * 0.42, shape });
    }
    const lip = (dir) => {
      let px = x0, py = mid;
      for (const p of pts) {
        const y = mid + dir * p.a;
        g.quadraticCurveTo(px, py, (px + p.x) / 2, (py + y) / 2);
        px = p.x; py = y;
      }
      g.quadraticCurveTo(px, py, x0 + width, mid);
    };
    const grad = g.createLinearGradient(0, mid - h * 0.4, 0, mid + h * 0.4);
    grad.addColorStop(0, `rgba(${tint},.55)`); grad.addColorStop(0.5, 'rgba(60,10,30,.85)'); grad.addColorStop(1, `rgba(${tint},.55)`);
    g.beginPath(); g.moveTo(x0, mid); lip(-1);
    for (let i = n - 1, px = x0 + width, py = mid; i >= -1; i--) {
      const p = i >= 0 ? { x: pts[i].x, y: mid + pts[i].a } : { x: x0, y: mid };
      g.quadraticCurveTo(px, py, (px + p.x) / 2, (py + p.y) / 2);
      px = p.x; py = p.y;
      if (i === -1) g.lineTo(x0, mid);
    }
    g.fillStyle = grad; g.fill();
    g.strokeStyle = `rgb(${tint})`; g.lineWidth = 2.5; g.stroke();
    // the bands themselves are the teeth
    g.fillStyle = 'rgba(244,236,224,.88)';
    const bw = Math.max(2, step * 0.56);
    for (const p of pts) {
      const t = p.a * 0.34;
      g.fillRect(p.x - bw / 2, mid - p.a + 3, bw, t);
      g.fillRect(p.x - bw / 2, mid + p.a - 3 - t * 0.7, bw, t * 0.7);
    }
    g.fillStyle = 'rgba(168,156,146,.85)'; g.font = '9px monospace'; g.textAlign = 'center';
    const every = Math.ceil(n / Math.max(1, width / 30));
    for (let i = 0; i < n; i += every) {
      const f = centers[i];
      g.fillText(f >= 1000 ? (f / 1000).toFixed(1) + 'k' : String(Math.round(f)), pts[i].x, h - 4);
    }
  }

  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const geom = (w, h) => ({ cx: w / 2, cy: h - 14, r: Math.max(10, Math.min(w / 2 - 14, h - 30)) });
  function arc(cv, pans) {
    const { g, w, h } = fit(cv);
    if (!w || !h) return;
    const { cx, cy, r } = geom(w, h);
    cv._hits = [];
    g.strokeStyle = '#4a3d4e';
    for (const k of [1, 0.6]) { g.beginPath(); g.arc(cx, cy, r * k, Math.PI, 2 * Math.PI); g.stroke(); }
    g.fillStyle = '#a89c92'; g.font = '10px monospace'; g.textAlign = 'center';
    g.fillText('L', cx - r, cy + 11); g.fillText('R', cx + r, cy + 11);
    Object.keys(pans).map(Number).sort((a, b) => a - b).forEach((note, i) => {
      const ang = Math.PI * (1.5 + pans[note] * 0.46), rr = r * (i % 2 ? 0.6 : 0.95);
      const x = cx + Math.cos(ang) * rr, y = cy + Math.sin(ang) * rr;
      g.strokeStyle = '#a78bfa55'; g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke();
      cv._hits.push({ x, y, i });
      g.fillStyle = '#a78bfa'; g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#140b26'; g.font = 'bold 9px monospace'; g.fillText(NAMES[note % 12], x, y + 3);
    });
  }
  return { mouth, arc, fit, geom };
})();
