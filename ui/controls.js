'use strict';
/* SP-VOX — knobs and faders. Value changes at once; the pointer eases towards it for a weighted feel. */
window.SP_VOX_UI = (() => {
  const all = [];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  let raf = 0;

  function animate() {
    let moving = false;
    for (const c of all) {
      const d = c.target - c.shown;
      if (Math.abs(d) < 0.001) { if (d) { c.shown = c.target; c.draw(c.shown); } continue; }
      c.shown += d * 0.25; c.draw(c.shown); moving = true;
    }
    raf = moving ? requestAnimationFrame(animate) : 0;
  }

  function control(el, o) {
    const span = o.max - o.min;
    const c = { shown: 0, target: 0, draw: o.draw };
    const norm = (v) => (v - o.min) / span;
    let raw = o.get();
    const commit = (v) => {
      raw = clamp(v, o.min, o.max);
      o.set(o.step ? Math.round(raw / o.step) * o.step : raw);
    };
    c.sync = () => {
      const v = o.get();
      c.target = norm(v);
      el.setAttribute('aria-valuenow', String(v));
      el.querySelector('[data-val]').textContent = o.fmt(v);
      if (!raf) raf = requestAnimationFrame(animate);
    };
    el.tabIndex = 0;
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-label', o.label);
    el.setAttribute('aria-valuemin', String(o.min));
    el.setAttribute('aria-valuemax', String(o.max));
    let id = null, y = 0;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault(); el.focus({ preventScroll: true });
      id = e.pointerId; y = e.clientY; raw = o.get();
      try { el.setPointerCapture(id); } catch (err) {}
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      commit(raw + ((y - e.clientY) / 160) * span * (e.shiftKey ? 0.25 : 1));
      y = e.clientY;
    });
    const end = () => { id = null; };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('dblclick', () => commit(o.def));
    el.addEventListener('wheel', (e) => {
      e.preventDefault(); raw = o.get();
      commit(raw - Math.sign(e.deltaY) * (o.step || span / 50));
    }, { passive: false });
    el.addEventListener('keydown', (e) => {
      const dir = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.code];
      if (!dir) return;
      e.preventDefault(); e.stopPropagation(); raw = o.get();
      commit(raw + dir * (o.step || span / 50));
    });
    all.push(c);
    c.shown = norm(o.get()); c.draw(c.shown); c.sync();
    return c;
  }

  function knob(host, o) {
    const el = document.createElement('div');
    el.className = 'knob';
    el.dataset.key = o.key;
    const color = o.color || '#eba848';
    const at = (deg, r) => { const a = (deg - 90) * Math.PI / 180; return [(60 + Math.cos(a) * r).toFixed(1), (58 + Math.sin(a) * r).toFixed(1)]; };
    let scale = '';
    for (let i = 0; i <= 20; i++) {
      const big = i % 5 === 0, d = -135 + i * 13.5, [x1, y1] = at(d, big ? 43 : 45), [x2, y2] = at(d, 50);
      scale += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${big ? '#e9e2d8' : '#6b6370'}" stroke-width="${big ? 1.6 : 0.8}"/>`;
    }
    // end and centre values printed around the dial, like a hardware panel
    const short = (v) => o.fmt(v).replace(/ (dB|st|ct|ms|kHz|s)$/, '').replace(/x$/, '');
    for (const [d, v, anchor] of [[-135, o.min, 'end'], [0, (o.min + o.max) / 2, 'middle'], [135, o.max, 'start']]) {
      const [x, y] = at(d, d ? 55 : 54);
      scale += `<text x="${x}" y="${d ? +y + 6 : y}" text-anchor="${anchor}" class="k-mark">${short(v)}</text>`;
    }
    const small = /colorKnobs|carKnobs/.test(host.id);
    el.innerHTML = `<span class="k-label">${o.label}</span>
      <svg viewBox="${small ? '8 6 104 98' : '-4 -2 128 108'}" aria-hidden="true">${scale}
        <path class="arc" d="M34.6 83.4 A36 36 0 1 1 85.4 83.4" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round" pathLength="100"/>
        <ellipse cx="60" cy="64" rx="32" ry="31" fill="#000" opacity=".55"/>
        <circle cx="60" cy="58" r="31" fill="url(#kRim)"/>
        <circle cx="60" cy="58" r="28" fill="none" stroke="#141117" stroke-width="3" stroke-dasharray="2.2 2.2"/>
        <circle cx="60" cy="58" r="24" fill="url(#kBody)" stroke="#0b090d"/>
        <line class="needle" x1="60" y1="35" x2="60" y2="47" stroke="${color}" stroke-width="4" stroke-linecap="round"/>
      </svg><span class="k-val" data-val></span>`;
    host.appendChild(el);
    const arc = el.querySelector('.arc'), needle = el.querySelector('.needle');
    return control(el, Object.assign({}, o, {
      draw: (n) => {
        arc.setAttribute('stroke-dasharray', `${Math.max(0.01, n * 100)} 200`);
        needle.setAttribute('transform', `rotate(${-135 + n * 270} 60 58)`);
      }
    }));
  }

  function fader(host, o) {
    const el = document.createElement('div');
    el.className = 'fader';
    el.dataset.key = o.key;
    el.innerHTML = `<span class="f-label">${o.label}</span><span class="f-val" data-val></span>
      <div class="f-body"><div class="f-scale">${[1, 0.75, 0.5, 0.25, 0].map((n) => `<i>${o.fmt(o.min + n * (o.max - o.min)).replace(/ dB$|%$/, '')}</i>`).join('')}</div>
      <div class="f-track"><div class="f-fill"></div><div class="f-gr"></div><div class="f-cap"></div></div></div>`;
    host.appendChild(el);
    const fill = el.querySelector('.f-fill'), cap = el.querySelector('.f-cap');
    const c = control(el, Object.assign({}, o, {
      draw: (n) => { fill.style.height = (n * 100) + '%'; cap.style.bottom = clamp(n * 100, 4, 96) + '%'; }
    }));
    c.gr = el.querySelector('.f-gr');
    return c;
  }

  return { knob, fader, syncAll: () => all.forEach((c) => c.sync()) };
})();
