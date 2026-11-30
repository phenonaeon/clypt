// Tool manager: routes pointer input from any view to the current trick, builds its ctx,
// wraps paint strokes in undoable transactions and drives the brush-preview voice.
import { createCtx } from './tricks/ctxcore.js';
import { snapBin } from './dsp/tuning.js';

const PKEY = 'clypt.params.v1';

export class Tools {
  constructor(app) {
    this.app = app;
    this.current = null;
    try { this.store = JSON.parse(localStorage.getItem(PKEY) || '{}'); } catch { this.store = {}; }
  }
  params(t) {
    if (!t) return {};
    const d = this.app.registry.defaults(t), s = this.store[t.id] || {};
    for (const k of Object.keys(s)) if (k in d) d[k] = s[k];
    return d;
  }
  setParam(t, id, v) {
    (this.store[t.id] ||= {})[id] = v;
    try { localStorage.setItem(PKEY, JSON.stringify(this.store)); } catch { /* storage may be blocked */ }
    if (t === this.current && t.onParams) t.onParams(this.ctxFor(null), this.params(t));
    this.app.emit('params', t);
  }
  select(id) {
    const t = this.app.registry.get(id);
    if (!t || t === this.current) return;
    const old = this.current;
    if (old && old.onDeactivate) old.onDeactivate(this.ctxFor(null), this.params(old));
    this.current = t;
    if (t.onActivate) t.onActivate(this.ctxFor(null), this.params(t));
    this.app.emit('tool', t);
  }

  /** Interactive ctx over a view's edit layer (or the active layer). */
  ctxFor(view) {
    const app = this.app, doc = app.doc;
    const layer = view ? view.editLayer() : doc.active;
    const ctx = createCtx({
      L: layer.L, R: layer.R, F: doc.F, sel: app.selection, params: this.params(this.current),
      layers: (id) => doc.layer(id), tuning: app.tuningInfo(), grid: app.gridInfo(),
      onTouch: (a, b) => { doc.touch(a, b); doc.changed(layer.id, a, b); },
    });
    ctx.app = app.api;
    ctx.layerId = layer.id;
    return ctx;
  }

  event(view, ev, x, y, t, phase = 'move') {
    const app = this.app, g = view.axes.toGrid(x, y);
    const e = { x, y, frame: g.frame, bin: g.bin, rawBin: g.bin, view, shift: ev.shiftKey, alt: ev.altKey, pressure: ev.pressure || 0.5, pan: app.pan() };
    if (t && t.snap && app.doc.project.settings.tuning.snap) { const bins = app.tuningBins(); if (bins.length) e.bin = snapBin(bins, g.bin); }
    e.rawFrame = g.frame;
    if (t && t.snapTime !== false && app.doc.project.settings.snapBeat) {
      // continuous strokes keep their shape and start on the beat; everything else lands on the grid
      const continuous = t.kind === 'brush' && t.edits !== false;
      if (!continuous) e.frame = app.snapFrame(g.frame);
      else if (phase === 'down') { this.dt = app.snapFrame(g.frame) - g.frame; e.frame += this.dt; }
      else e.frame += this.dt || 0;
    }
    e.radius = (px) => app.radiusIn(view, e, px);
    return e;
  }

  pointer(type, view, ev, x, y) {
    const t = this.current, app = this.app, doc = app.doc;
    if (!t) return;
    if (type === 'hover') { if (t.onHover) t.onHover(this.event(view, ev, x, y, t), this.ctxFor(view), this.params(t)); return; }
    const p = this.params(t);
    if (type === 'down') {
      const layer = view.editLayer();
      if (!layer) return;
      if (view.kind === 'tile') doc.setActive(layer.id);
      app.audio.resume();
      this.stroke = { view, ctx: this.ctxFor(view), paints: (t.kind === 'brush' || t.kind === 'shape') && t.edits !== false };
      if (this.stroke.paints) doc.begin(layer.id, t.name);
      const e = this.event(view, ev, x, y, t, 'down');
      if (t.previewPartials && !doc.isModifier(layer)) app.audio.previewStart(t.previewPartials(e, p));
      t.onDown && t.onDown(e, this.stroke.ctx, p);
    } else if (type === 'move') {
      if (!this.stroke || this.stroke.view !== view) return;
      const e = this.event(view, ev, x, y, t);
      if (t.previewPartials) app.audio.previewMove(t.previewPartials(e, p));
      t.onMove && t.onMove(e, this.stroke.ctx, p);
    } else if (type === 'up') {
      if (!this.stroke) return;
      const e = this.event(view, ev, x, y, t);
      t.onUp && t.onUp(e, this.stroke.ctx, p);
      if (this.stroke.paints) doc.commit();
      app.audio.previewStop();
      this.stroke = null;
    }
  }

  key(k) {
    const t = this.current;
    if (t && t.onKey) return t.onKey(k, this.ctxFor(null), this.params(t));
    return false;
  }
}
