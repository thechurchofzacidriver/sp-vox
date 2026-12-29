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
    el.innerHTML = `<span class="k-label">${o.label}</span>
      <svg viewBox="0 0 100 92" aria-hidden="true">
        <path d="M19 79 A44 44 0 1 1 81 79" fill="none" stroke="#342a36" stroke-width="9" stroke-linecap="round"/>
        <path class="arc" d="M19 79 A44 44 0 1 1 81 79" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round" pathLength="100"/>
        <circle cx="50" cy="48" r="30" fill="#241d29" stroke="#4a3d4e"/>
        <line class="needle" x1="50" y1="23" x2="50" y2="38" stroke="${color}" stroke-width="5" stroke-linecap="round"/>
      </svg><span class="k-val" data-val></span>`;
    host.appendChild(el);
    const arc = el.querySelector('.arc'), needle = el.querySelector('.needle');
    return control(el, Object.assign({}, o, {
      draw: (n) => {
        arc.setAttribute('stroke-dasharray', `${Math.max(0.01, n * 100)} 200`);
        needle.setAttribute('transform', `rotate(${-135 + n * 270} 50 48)`);
      }
    }));
  }

  function fader(host, o) {
    const el = document.createElement('div');
    el.className = 'fader';
    el.dataset.key = o.key;
    el.innerHTML = `<span class="f-label">${o.label}</span><span class="f-val" data-val></span>
      <div class="f-track"><div class="f-fill"></div><div class="f-gr"></div><div class="f-cap"></div></div>`;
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
