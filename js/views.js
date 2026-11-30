// Views: the main canvas and the live tiles. A view is an Axes + viewport over the shared
// model; every view of a layer repaints when the layer changes.
import { B, H, FMIN, FMAX, FPS, midiToFreq, binFreq, freqBin, noteName } from './config.js';
import { Axes, defaultAxes } from './axes.js';
import { paint, groundTexture, PALETTE } from './render.js';
import { icon } from './ui/icons.js';

const RULER = 20;

export class View {
  constructor(app, { kind = 'main', layerId = null, axes = null } = {}) {
    this.app = app; this.kind = kind; this.layerId = layerId;
    this.axesState = axes || (kind === 'main' && app.doc.project.settings.mainAxes) || defaultAxes(app.doc.F);
    this.transport = kind === 'main' ? 'main' : `tile:${layerId}`;
    this.speed = 1; this.loop = false;
    this.el = document.createElement('section');
    this.el.className = `view view-${kind}`;
    this.el.innerHTML = `
      <header class="view-head">
        <span class="view-name"></span>
        <span class="view-tools">
          <button class="iconbtn sm v-play" title="Play this tile (Space plays everything)">${icon('play')}</button>
          <button class="iconbtn sm v-loop" title="Loop">${icon('loop')}</button>
          <label class="v-speed lab-only" title="Tape speed (unlinked tiles)">×<input type="range" min="0.25" max="2" step="0.01" value="1"></label>
          <button class="iconbtn sm v-axes" title="Which way is time? Which pitch scale?">${icon('axes')}</button>
          <button class="iconbtn sm v-close" title="Put this tile back">${icon('close')}</button>
        </span>
      </header>
      <div class="stage"><canvas class="spec"></canvas><canvas class="ov"></canvas></div>`;
    this.spec = this.el.querySelector('.spec'); this.ov = this.el.querySelector('.ov');
    this.stage = this.el.querySelector('.stage');
    this.sctx = this.spec.getContext('2d', { alpha: false });
    this.octx = this.ov.getContext('2d');
    this.axes = new Axes(this.axesState, 1, 1);
    this.dirty = null;
    this.hover = null;
    this.wireHeader();
    this.wirePointer();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.stage);
    this.updateName();
  }

  editLayer() { return this.kind === 'main' ? this.app.doc.active : this.app.doc.layer(this.layerId); }
  updateName() {
    const n = this.el.querySelector('.view-name');
    if (this.kind === 'main') n.textContent = 'Everything';
    else { const l = this.app.doc.layer(this.layerId); n.textContent = l ? l.name : ''; }
    this.el.querySelector('.v-close').hidden = this.kind === 'main';
    this.el.querySelector('.v-play').hidden = this.kind === 'main';
    this.el.querySelector('.v-loop').hidden = this.kind === 'main';
    this.el.querySelector('.v-speed').hidden = this.kind === 'main' || this.app.linked();
  }

  wireHeader() {
    const q = (s) => this.el.querySelector(s);
    q('.v-play').onclick = () => this.app.toggleTransport(this.transport);
    q('.v-loop').onclick = () => { this.loop = !this.loop; q('.v-loop').classList.toggle('on', this.loop); this.app.updateLoop(this.transport); };
    q('.v-speed input').oninput = (e) => { this.speed = +e.target.value; this.app.audio.head(this.transport, { speed: this.speed }); };
    q('.v-axes').onclick = (e) => this.app.ui.openAxes(this, e.currentTarget);
    q('.v-close').onclick = () => this.app.doc.setProp(this.layerId, 'tiled', false);
  }

  resize() {
    const r = this.stage.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const W = Math.max(8, Math.round(r.width * dpr)), H = Math.max(8, Math.round(r.height * dpr));
    if (W === this.spec.width && H === this.spec.height) return;
    this.scale = dpr;
    for (const c of [this.spec, this.ov]) { c.width = W; c.height = H; }
    this.img = this.sctx.createImageData(W, H);
    this.buf = new Uint32Array(this.img.data.buffer);
    this.tex = groundTexture(W, H);
    this.axes.resize(W, H);
    this.invalidate();
  }
  setAxes(patch) {
    Object.assign(this.axesState, patch);
    this.axes.clampRange(this.app.doc.F);
    this.axes.build();
    if (this.kind === 'main') this.app.doc.project.settings.mainAxes = this.axesState;
    this.app.ui.syncLayerAxes?.();
    this.invalidate();
  }

  /** Mark frames f0..f1 (or everything) for repaint. */
  invalidate(f0 = -Infinity, f1 = Infinity) {
    if (!this.axes.frameAt) return;
    const fa = this.axes.frameAt, n = fa.length;
    let i0 = 0, i1 = n - 1;
    if (isFinite(f0)) {
      // frameAt is monotonic increasing in i
      let lo = 0, hi = n - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (fa[m] < f0) lo = m + 1; else hi = m; } i0 = Math.max(0, lo - 1);
      lo = 0; hi = n - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fa[m] > f1 + 1) hi = m - 1; else lo = m; } i1 = Math.min(n - 1, lo + 1);
      if (i1 < i0) return;
    }
    this.dirty = this.dirty ? [Math.min(this.dirty[0], i0), Math.max(this.dirty[1], i1)] : [i0, i1];
  }

  source() {
    const doc = this.app.doc;
    if (this.kind === 'main') {
      const act = doc.active;
      return { src: this.app.composite, mod: act && doc.isModifier(act) ? act : null };
    }
    const l = doc.layer(this.layerId);
    if (!l) return { src: null, mod: null };
    return doc.isModifier(l) ? { src: { L: EMPTY(doc.F), R: EMPTY(doc.F) }, mod: l } : { src: l, mod: null };
  }

  flush() {
    if (!this.dirty || !this.buf) return;
    const [i0, i1] = this.dirty; this.dirty = null;
    const { src, mod } = this.source();
    paint(this.buf, this.tex, this.axes, this.app.doc.F, src, mod, i0, i1);
    // dirty rect along the time axis
    const W = this.spec.width, H = this.spec.height, d = this.axesState.timeDir;
    let x = 0, y = 0, w = W, h = H;
    if (d === 'ltr') { x = i0; w = i1 - i0 + 1; } else if (d === 'rtl') { x = W - 1 - i1; w = i1 - i0 + 1; }
    else if (d === 'ttb') { y = i0; h = i1 - i0 + 1; } else { y = H - 1 - i1; h = i1 - i0 + 1; }
    this.sctx.putImageData(this.img, 0, 0, x, y, w, h);
  }

  // ---- overlay -------------------------------------------------------------------------
  drawOverlay(t) {
    const g = this.octx, W = this.ov.width, H = this.ov.height, ax = this.axes, app = this.app, lab = app.isLab();
    g.clearRect(0, 0, W, H);
    g.save();
    g.font = `${Math.round(10 * (this.scale || 1))}px "IBM Plex Mono", ui-monospace, monospace`;
    // pitch guides
    if (this.axesState.pitchScale === 'keys') {
      for (let m = 21; m <= 120; m++) {
        if (![1, 3, 6, 8, 10].includes(m % 12)) continue;
        const a = freqBin(midiToFreq(m - 0.5)), b = freqBin(midiToFreq(m + 0.5));
        this.band(g, a, b, 'rgba(31,40,38,0.06)');
      }
    }
    let lastLabel = null;
    for (let m = 24; m <= 120; m += 12) {
      const b = freqBin(midiToFreq(m));
      this.pitchLine(g, b, 'rgba(31,40,38,0.18)', 1);
      if (!lab) continue;
      const text = ax.horizontal ? `${noteName(binFreq(b))} · ${Math.round(binFreq(b))} Hz` : noteName(binFreq(b));
      const [px, py] = ax.toPix(s0(ax), b);
      const room = ax.horizontal ? 14 * (this.scale || 1) : g.measureText(text).width + 10;
      const here = ax.horizontal ? py : px;
      if (lastLabel !== null && Math.abs(here - lastLabel) < room) continue;
      lastLabel = here;
      this.pitchLabel(g, b, text);
    }
    const tun = app.tuningBins();
    if (app.doc.project.settings.tuning.snap && tun.length < 400) {
      for (const b of tun) this.pitchLine(g, b, 'rgba(148,88,92,0.28)', 1);
    }
    // beat grid from the last rhythm placed (bars strong, groups faint)
    const bg = app.doc.project.settings.grid || app.doc.project.settings.snapBeat ? app.gridInfo() : null;
    if (bg && bg.bpm) {
      const sf = 60 / bg.bpm / bg.beat * FPS, cyc = sf * bg.steps;
      const px = Math.abs(ax.toPix(ax.s.t0 + sf, 0)[ax.horizontal ? 0 : 1] - ax.toPix(ax.s.t0, 0)[ax.horizontal ? 0 : 1]);
      const lo = freqBin(Math.max(FMIN, ax.s.fLo)), hi = freqBin(Math.min(FMAX, ax.s.fHi));
      for (let c = Math.floor((ax.s.t0 - bg.f0) / cyc); bg.f0 + c * cyc <= ax.s.t1; c++) {
        let acc = 0;
        bg.groups.forEach((gsz, gi) => {
          const f = bg.f0 + c * cyc + acc * sf; acc += gsz;
          if (f < ax.s.t0 || f > ax.s.t1 || (gi && px * gsz < 6)) return;
          const a = ax.toPix(f, lo), b = ax.toPix(f, hi);
          g.strokeStyle = gi ? 'rgba(148,88,92,0.16)' : 'rgba(148,88,92,0.42)'; g.lineWidth = gi ? 1 : 1.5;
          g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
        });
      }
    }
    // ruler
    this.drawRuler(g, lab);
    // analyser overlays
    for (const o of app.overlays) if (o.layerId === this.editLayer()?.id || this.kind === 'main') this.drawData(g, o.data);
    // selection
    const sel = app.selection;
    if (sel && this.editLayer() === app.doc.active) this.drawSelection(g, sel, t);
    // tool overlay
    const tool = app.tools.current;
    if (tool && tool.drawOverlay) tool.drawOverlay(g, this, app.tools.ctxFor(this));
    // brush cursor
    if (this.hover && tool && tool.kind === 'brush' && tool.params.find(p => p.id === 'size') && tool.id !== 'text' && tool.id !== 'stamp') {
      const r = app.tools.params(tool).size * (this.scale || 1);
      g.strokeStyle = 'rgba(31,40,38,0.75)'; g.lineWidth = 1.5; g.setLineDash([3, 3]);
      g.beginPath(); g.arc(this.hover.x, this.hover.y, Math.max(3, r), 0, 7); g.stroke(); g.setLineDash([]);
    }
    // keyboard cursor: a bold crosshair, filled while the pen is down
    if (this.kbOn && this.kb) {
      const { x, y, down } = this.kb, sc = this.scale || 1, R = 10 * sc;
      g.lineWidth = 3 * sc; g.strokeStyle = '#fff';
      g.beginPath(); g.moveTo(x - R * 1.8, y); g.lineTo(x + R * 1.8, y); g.moveTo(x, y - R * 1.8); g.lineTo(x, y + R * 1.8); g.stroke();
      g.lineWidth = 1.5 * sc; g.strokeStyle = PALETTE.ink; g.stroke();
      g.beginPath(); g.arc(x, y, R, 0, 7);
      if (down) { g.fillStyle = 'rgba(255,79,139,0.55)'; g.fill(); }
      g.lineWidth = 2.5 * sc; g.strokeStyle = PALETTE.ink; g.stroke();
    }
    // playheads
    this.drawPlayhead(g, this.transport);
    g.restore();
  }
  pitchLine(g, b, color, w) {
    const ax = this.axes, s = ax.s;
    const p1 = ax.toPix(s.t0, b), p2 = ax.toPix(s.t1, b);
    g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.moveTo(p1[0], p1[1]); g.lineTo(p2[0], p2[1]); g.stroke();
  }
  band(g, b0, b1, color) {
    const ax = this.axes, s = ax.s;
    const a = ax.toPix(s.t0, b0), c = ax.toPix(s.t1, b1);
    g.fillStyle = color; g.fillRect(Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.abs(c[0] - a[0]) || 1, Math.abs(c[1] - a[1]) || 1);
  }
  pitchLabel(g, b, text) {
    const ax = this.axes, s = ax.s;
    const [x, y] = ax.toPix(s.t0 + (s.t1 - s.t0) * 0.005, b);
    g.fillStyle = 'rgba(31,40,38,0.7)';
    g.fillText(text, Math.min(x + 4, this.ov.width - 90), Math.max(12, y - 3));
  }
  drawRuler(g, lab) {
    const ax = this.axes, s = ax.s, W = this.ov.width, H = this.ov.height, sc = this.scale || 1, R = RULER * sc;
    const hor = ax.horizontal;
    g.fillStyle = 'rgba(217,188,140,0.92)';
    if (hor) g.fillRect(0, 0, W, R); else g.fillRect(0, 0, R, H);
    g.strokeStyle = PALETTE.ink; g.fillStyle = PALETTE.ink; g.lineWidth = 1;
    const secs = (s.t1 - s.t0) / FPS, step = secs > 40 ? 5 : secs > 16 ? 2 : secs > 6 ? 1 : secs > 2 ? 0.5 : 0.1;
    for (let tt = Math.ceil(s.t0 / FPS / step) * step; tt <= s.t1 / FPS; tt += step) {
      const u = ax.frameToU(tt * FPS);
      const [px, py] = ax.uToPix(u, 0);
      const major = Math.abs(tt - Math.round(tt)) < 1e-6;
      g.beginPath();
      if (hor) { g.moveTo(px, R); g.lineTo(px, R - (major ? 8 : 4) * sc); } else { g.moveTo(R, py); g.lineTo(R - (major ? 8 : 4) * sc, py); }
      g.stroke();
      if (major && (lab || tt % (step >= 1 ? step * 2 : 1) === 0)) {
        const label = lab ? `${tt.toFixed(step < 1 ? 1 : 0)}s` : `${Math.round(tt)}`;
        if (hor) g.fillText(label, px + 3, R - 8 * sc); else g.fillText(label, 3, py - 3);
      }
    }
    if (this.loopRange()) {
      const [a, b] = this.loopRange();
      g.fillStyle = 'rgba(255,79,139,0.45)';
      const pa = ax.uToPix(ax.frameToU(a), 0), pb = ax.uToPix(ax.frameToU(b), 0);
      if (hor) g.fillRect(Math.min(pa[0], pb[0]), R - 4 * sc, Math.abs(pb[0] - pa[0]), 4 * sc);
      else g.fillRect(R - 4 * sc, Math.min(pa[1], pb[1]), 4 * sc, Math.abs(pb[1] - pa[1]));
    }
  }
  loopRange() {
    const id = this.transport, l = this.app.audio.pos[id]?.loop;
    return l ? [l[0] / H, l[1] / H] : null;
  }
  drawSelection(g, sel, t) {
    const ax = this.axes;
    g.lineWidth = 1.5; g.setLineDash([6, 4]); g.lineDashOffset = -(t / 60) % 10;
    g.strokeStyle = PALETTE.ink;
    g.beginPath();
    if (sel.poly) sel.poly.forEach((p, i) => { const [x, y] = ax.toPix(p.frame, p.bin); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    else {
      const a = ax.toPix(sel.f0, sel.b0), b = ax.toPix(sel.f1 + 1, sel.b1 + 1);
      g.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    }
    g.closePath(); g.stroke();
    g.strokeStyle = '#fff'; g.lineDashOffset += 5; g.stroke();
    g.setLineDash([]);
  }
  drawData(g, d) {
    const ax = this.axes;
    if (d.type === 'polyline') {
      g.strokeStyle = d.color || PALETTE.ink; g.lineWidth = 2.5 * (this.scale || 1); g.beginPath();
      let pen = false;
      for (const p of d.points) {
        if (!p) { pen = false; continue; }
        const [x, y] = ax.toPix(p.frame + 0.5, p.bin);
        if (pen) g.lineTo(x, y); else { g.moveTo(x, y); pen = true; }
      }
      g.stroke();
    } else if (d.type === 'marks') {
      g.strokeStyle = d.color || PALETTE.ink; g.lineWidth = 2;
      for (const f of d.frames) { const a = ax.toPix(f, d.b0), b = ax.toPix(f, d.b1); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }
    }
  }
  drawPlayhead(g, id) {
    const p = this.app.audio.pos[id];
    if (!p || (!p.playing && !p.pos)) return;
    const f = this.app.audio.frameOf(id);
    const ax = this.axes, s = ax.s;
    const a = ax.toPix(f, freqBin(Math.max(FMIN, s.fLo))), b = ax.toPix(f, freqBin(Math.min(FMAX, s.fHi)));
    g.strokeStyle = 'rgba(255,79,139,0.35)'; g.lineWidth = 7 * (this.scale || 1);
    g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    g.strokeStyle = PALETTE.ink; g.lineWidth = 2 * (this.scale || 1); g.stroke();
  }

  // ---- input ---------------------------------------------------------------------------
  local(ev) {
    const r = this.ov.getBoundingClientRect(), s = this.scale || 1;
    return { x: (ev.clientX - r.left) * s, y: (ev.clientY - r.top) * s };
  }
  inRuler(x, y) { const R = RULER * (this.scale || 1); return this.axes.horizontal ? y < R : x < R; }
  /**
   * Keyboard drawing: arrows move a cursor (Shift = bigger steps), Enter puts the pen down /
   * lifts it (one press = a click for click tools), Shift+Enter finishes a glide, Esc lifts.
   */
  wireKeyboard() {
    const ov = this.ov, app = this.app;
    ov.tabIndex = 0;
    ov.setAttribute('role', 'application');
    ov.setAttribute('aria-roledescription', 'sound canvas');
    ov.setAttribute('aria-label', `${this.kind === 'main' ? 'Picture' : 'Tile'} canvas. Arrow keys move the cursor, Shift for big steps. Enter starts and stops drawing. Space plays.`);
    const fake = { shiftKey: false, altKey: false, pressure: 0.5, clientX: 0, clientY: 0, button: 0 };
    ov.addEventListener('focus', () => { if (!this.kb) this.kb = { x: this.ov.width * 0.3, y: this.ov.height * 0.5, down: false }; this.kbOn = true; this.hover = { x: this.kb.x, y: this.kb.y }; this.announce(); });
    ov.addEventListener('blur', () => { this.kbOn = false; if (this.kb && this.kb.down) { this.kb.down = false; app.tools.pointer('up', this, fake, this.kb.x, this.kb.y); } });
    ov.addEventListener('keydown', (e) => {
      if (!this.kb) { this.kb = { x: this.ov.width * 0.3, y: this.ov.height * 0.5, down: false }; this.kbOn = true; }
      const s = (e.shiftKey ? 40 : 8) * (this.scale || 1), k = this.kb, W = this.ov.width, Hh = this.ov.height;
      const t = app.tools.current;
      const dragKind = t && (t.kind === 'shape' || t.kind === 'tool' || (t.kind === 'brush' && t.edits !== false));
      let moved = false;
      if (e.key === 'ArrowLeft') { k.x = Math.max(0, k.x - s); moved = true; }
      else if (e.key === 'ArrowRight') { k.x = Math.min(W - 1, k.x + s); moved = true; }
      else if (e.key === 'ArrowUp') { k.y = Math.max(0, k.y - s); moved = true; }
      else if (e.key === 'ArrowDown') { k.y = Math.min(Hh - 1, k.y + s); moved = true; }
      else if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); e.stopPropagation(); app.tools.key('Enter'); return; }
      else if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        if (!dragKind) { app.tools.pointer('down', this, fake, k.x, k.y); app.tools.pointer('up', this, fake, k.x, k.y); return; }
        k.down = !k.down;
        app.tools.pointer(k.down ? 'down' : 'up', this, fake, k.x, k.y);
        this.announce(k.down ? 'drawing' : 'stopped');
        return;
      } else if (e.key === 'Escape' && k.down) { e.preventDefault(); e.stopPropagation(); k.down = false; app.tools.pointer('up', this, fake, k.x, k.y); this.announce('stopped'); return; }
      if (!moved) return;
      e.preventDefault(); e.stopPropagation();
      this.hover = { x: k.x, y: k.y };
      app.ui.info(this, k.x, k.y);
      app.tools.pointer(k.down ? 'move' : 'hover', this, fake, k.x, k.y);
      this.announce();
    });
  }
  /** Tell screen readers where the keyboard cursor is (throttled). */
  announce(extra) {
    const sr = document.getElementById('sr'); if (!sr || !this.kb) return;
    clearTimeout(this._annT);
    this._annT = setTimeout(() => {
      const g = this.axes.toGrid(this.kb.x, this.kb.y);
      sr.textContent = `${extra ? extra + ', ' : ''}${noteName(binFreq(g.bin))}, ${(g.frame / FPS).toFixed(1)} seconds`;
    }, extra ? 0 : 250);
  }

  wirePointer() {
    const ov = this.ov;
    this.wireKeyboard();
    ov.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      const { x, y } = this.local(ev);
      if (this.inRuler(x, y)) { this.seeking = true; ov.setPointerCapture(ev.pointerId); this.app.seek(this.transport, this.axes.toGrid(x, y).frame, true); return; }
      ov.setPointerCapture(ev.pointerId);
      this.pressed = true;
      this.app.tools.pointer('down', this, ev, x, y);
    });
    ov.addEventListener('pointermove', (ev) => {
      const { x, y } = this.local(ev);
      this.hover = { x, y };
      this.app.ui.info(this, x, y);
      if (this.seeking) { this.app.seek(this.transport, this.axes.toGrid(x, y).frame, false); return; }
      if (this.pressed) {
        const evs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev];
        for (const ce of evs) { const p = this.local(ce); this.app.tools.pointer('move', this, ce, p.x, p.y); }
      } else this.app.tools.pointer('hover', this, ev, x, y);
    });
    const up = (ev) => {
      if (this.seeking) { this.seeking = false; return; }
      if (!this.pressed) return;
      this.pressed = false;
      const { x, y } = this.local(ev);
      this.app.tools.pointer('up', this, ev, x, y);
    };
    ov.addEventListener('pointerup', up);
    ov.addEventListener('pointercancel', up);
    ov.addEventListener('pointerleave', () => { this.hover = null; this.app.ui.info(null); });
    ov.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const { x, y } = this.local(ev), s = this.axesState, F = this.app.doc.F;
      const g = this.axes.toGrid(x, y);
      if (ev.ctrlKey || ev.metaKey) {
        const k = Math.exp(ev.deltaY * 0.002), span = Math.max(16, Math.min(F, (s.t1 - s.t0) * k));
        const t0 = g.frame - (g.frame - s.t0) * span / (s.t1 - s.t0);
        this.setAxes({ t0, t1: t0 + span });
      } else if (ev.altKey) {
        const k = Math.exp(ev.deltaY * 0.002), f = binFreq(g.bin);
        const lo = Math.log2(s.fLo), hi = Math.log2(s.fHi), c = Math.log2(f);
        this.setAxes({ fLo: Math.pow(2, c - (c - lo) * k), fHi: Math.pow(2, c + (hi - c) * k) });
      } else if (s.t1 - s.t0 < F - 1) {
        const d = (ev.deltaY + ev.deltaX) * (s.t1 - s.t0) / 1500;
        this.setAxes({ t0: s.t0 + d, t1: s.t1 + d });
      }
    }, { passive: false });
  }
  destroy() { this.ro.disconnect(); this.el.remove(); }
}

const s0 = (ax) => ax.s.t0 + (ax.s.t1 - ax.s.t0) * 0.005;
const empties = new Map();
function EMPTY(F) { let e = empties.get(F); if (!e) { e = new Float32Array(F * B); empties.set(F, e); } return e; }
