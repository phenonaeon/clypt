// Tool tricks: selection, lasso, move, slice.
import { icon } from '../../ui/icons.js';
import { B } from '../../config.js';

/** Rasterise a polygon (grid coords) into a selection with a mask (scanline, even-odd). */
export function polygonSelection(poly, F) {
  let f0 = Infinity, f1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (const p of poly) { f0 = Math.min(f0, p.frame); f1 = Math.max(f1, p.frame); b0 = Math.min(b0, p.bin); b1 = Math.max(b1, p.bin); }
  f0 = Math.max(0, Math.floor(f0)); f1 = Math.min(F - 1, Math.ceil(f1)); b0 = Math.max(0, Math.floor(b0)); b1 = Math.min(B - 1, Math.ceil(b1));
  if (f1 < f0 || b1 < b0) return null;
  const h = b1 - b0 + 1, mask = new Uint8Array((f1 - f0 + 1) * h);
  const xs = [];
  for (let f = f0; f <= f1; f++) {
    xs.length = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], c = poly[(i + 1) % poly.length];
      if ((a.frame <= f && c.frame > f) || (c.frame <= f && a.frame > f)) xs.push(a.bin + (f - a.frame) / (c.frame - a.frame) * (c.bin - a.bin));
    }
    xs.sort((x, y) => x - y);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let b = Math.max(b0, Math.ceil(xs[k])); b <= Math.min(b1, Math.floor(xs[k + 1])); b++) mask[(f - f0) * h + (b - b0)] = 1;
    }
  }
  return { f0, f1, b0, b1, mask, poly: poly.slice() };
}

export const select = {
  id: 'select', name: 'Select box', kind: 'tool', icon: icon('select'), key: 'm', edits: false,
  hint: 'Drag a box around some sound. Filters then change only that part. Click once to let go.',
  sourceCard: { title: 'Marquee selection', origin: 'Cool Edit / every paint program', text: 'A time × pitch rectangle. Because time is linear and pitch monotonic in every view, a grid rectangle is always an axis-aligned rectangle on screen, whatever the orientation or scale.' },
  params: [],
  onDown(e) { this.a = e; this.b = e; this.view = e.view; },
  onMove(e, ctx) { if (this.a) { this.b = e; ctx.app.redraw(); } },
  onUp(e, ctx) {
    if (!this.a) return;
    const a = this.a, b = this.b; this.a = null;
    if (Math.abs(a.x - b.x) < 3 && Math.abs(a.y - b.y) < 3) { ctx.app.setSelection(null); return; }
    ctx.app.setSelection({ f0: Math.max(0, Math.floor(Math.min(a.frame, b.frame))), f1: Math.min(ctx.F - 1, Math.ceil(Math.max(a.frame, b.frame))), b0: Math.max(0, Math.floor(Math.min(a.bin, b.bin))), b1: Math.min(B - 1, Math.ceil(Math.max(a.bin, b.bin))), mask: null });
  },
  drawOverlay(g, view) {
    if (!this.a || view !== this.view) return;
    g.strokeStyle = '#1F2826'; g.lineWidth = 1.5; g.setLineDash([5, 4]);
    g.strokeRect(Math.min(this.a.x, this.b.x), Math.min(this.a.y, this.b.y), Math.abs(this.a.x - this.b.x), Math.abs(this.a.y - this.b.y));
    g.setLineDash([]);
  },
};

export const lasso = {
  id: 'lasso', name: 'Lasso', kind: 'tool', icon: icon('lasso'), key: 'l', edits: false,
  hint: 'Draw around any shape of sound to select it.',
  sourceCard: { title: 'Lasso', origin: 'Paint programs; spectral editors (AudioSculpt, SpectraLayers)', text: 'The loop is kept in grid coordinates and scan-converted (even–odd rule) into a cell mask, so it stays exact when you change the view.' },
  params: [],
  onDown(e) { this.poly = [{ frame: e.frame, bin: e.bin }]; this.view = e.view; },
  onMove(e, ctx) { if (this.poly) { this.poly.push({ frame: e.frame, bin: e.bin }); ctx.app.redraw(); } },
  onUp(e, ctx) {
    const poly = this.poly; this.poly = null;
    if (!poly || poly.length < 4) { ctx.app.setSelection(null); return; }
    ctx.app.setSelection(polygonSelection(poly, ctx.F));
  },
  drawOverlay(g, view) {
    if (!this.poly || view !== this.view) return;
    g.strokeStyle = '#1F2826'; g.lineWidth = 1.5; g.setLineDash([4, 3]); g.beginPath();
    this.poly.forEach((p, i) => { const [x, y] = view.axes.toPix(p.frame, p.bin); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.stroke(); g.setLineDash([]);
  },
};

export const move = {
  id: 'move', name: 'Move', kind: 'tool', icon: icon('move'), key: 'v', edits: false,
  hint: 'Drag the selected sound somewhere else. Hold Alt to copy it. Hold Shift to move only in time or only in pitch.',
  sourceCard: { title: 'Move / float', origin: 'Cool Edit cut-and-paste; paint-program floating selections', text: 'Lifts the masked cells into a floating copy and re-composites it (maximum, so nothing underneath is lost) at whole-frame, whole-bin offsets. Moving up by 9.0 bins is one equal-tempered semitone.' },
  params: [],
  onDown(e, ctx) {
    const sel = ctx.app.getSelection() || { f0: 0, f1: ctx.F - 1, b0: 0, b1: B - 1, mask: null };
    this.sel = sel; this.start = e; this.copy = e.alt;
    ctx.app.begin('Move');
    const c = ctx.app.layerCtx(sel);
    this.float = c.region();
    this.view = e.view;
  },
  onMove(e, ctx) {
    if (!this.float) return;
    let df = Math.round(e.frame - this.start.frame), db = Math.round(e.bin - this.start.bin);
    if (e.shift) { if (Math.abs(df) * 4 > Math.abs(db)) db = 0; else df = 0; }
    if (df === this.df && db === this.db) return;
    this.df = df; this.db = db;
    ctx.app.revert();
    const c = ctx.app.layerCtx(this.sel);
    if (!this.copy) c.clearSelection();
    const fl = this.float, s = this.sel, h = s.b1 - s.b0 + 1, L = c.raw.L, R = c.raw.R;
    for (let i = 0; i < fl.w; i++) {
      const f = fl.f0 + i + df; if (f < 0 || f >= ctx.F) continue;
      for (let j = 0; j < fl.h; j++) {
        if (s.mask && !s.mask[i * h + j]) continue;
        const b = fl.b0 + j + db; if (b < 0 || b >= B) continue;
        const k = f * B + b, q = i * fl.h + j;
        if (fl.L[q] > L[k]) L[k] = fl.L[q];
        if (fl.R[q] > R[k]) R[k] = fl.R[q];
      }
    }
    c.touch(Math.max(0, s.f0 + Math.min(0, df)), Math.min(ctx.F - 1, s.f1 + Math.max(0, df)));
  },
  onUp(e, ctx) {
    if (!this.float) return;
    ctx.app.commit();
    const df = this.df || 0, db = this.db || 0, s = this.sel;
    if (ctx.app.getSelection()) ctx.app.setSelection({ ...s, f0: s.f0 + df, f1: s.f1 + df, b0: s.b0 + db, b1: s.b1 + db, poly: s.poly && s.poly.map(p => ({ frame: p.frame + df, bin: p.bin + db })) });
    this.float = null; this.df = this.db = 0;
  },
};

export const slice = {
  id: 'slice', name: 'Slicer', kind: 'tool', icon: icon('slice'), key: 's', edits: false,
  hint: 'Finds each hit and cuts there. Drag a slice left or right to make a new beat.',
  sourceCard: { title: 'Slicer', origin: 'ReCycle (Propellerhead, 1994); linear drumming / one-voice choke groups', text: 'Onsets come from half-wave-rectified spectral flux with a moving-median threshold (Bello et al. 2005). Dragging moves a whole slice in time. "One at a time" makes the moved slice replace what was under it, so only one hit ever sounds at once, like a tracker lane or a choke group.' },
  params: [
    { id: 'sensitivity', label: 'Find more hits', type: 'range', min: 0, max: 1, step: 0.01, default: 0.5, big: 'Fewer|More' },
    { id: 'choke', label: 'One at a time', type: 'bool', default: true },
  ],
  onActivate(ctx, p) { this.detect(ctx, p); },
  onParams(ctx, p) { this.detect(ctx, p); },
  onLayerChange(ctx, p) { this.detect(ctx, p); },
  detect(ctx, p) {
    const sel = ctx.app.getSelection();
    const f0 = sel ? sel.f0 : 0, f1 = sel ? sel.f1 : ctx.F - 1;
    const lay = ctx.app.activeLayer();
    const on = ctx.dsp.onsets(lay, ctx.F, f0, f1, p.sensitivity, sel ? sel.b0 : 0, sel ? sel.b1 : B - 1);
    this.marks = [...new Set([f0, ...on, f1 + 1])].sort((a, b) => a - b);
    this.b0 = sel ? sel.b0 : 0; this.b1 = sel ? sel.b1 : B - 1;
    ctx.app.redraw();
  },
  onDown(e, ctx, p) {
    if (!this.marks) this.detect(ctx, p);
    const m = this.marks, f = e.frame;
    let i = -1;
    for (let k = 0; k + 1 < m.length; k++) if (f >= m[k] && f < m[k + 1]) { i = k; break; }
    if (i < 0) return;
    this.seg = { a: m[i], b: m[i + 1] }; this.start = e;
    ctx.app.begin('Move slice');
    const lay = ctx.app.activeLayer(), h = this.b1 - this.b0 + 1, w = this.seg.b - this.seg.a;
    this.segL = new Float32Array(w * h); this.segR = new Float32Array(w * h);
    for (let x = 0; x < w; x++) {
      const o = (this.seg.a + x) * B + this.b0;
      this.segL.set(lay.L.subarray(o, o + h), x * h); this.segR.set(lay.R.subarray(o, o + h), x * h);
    }
  },
  onMove(e, ctx, p) {
    if (!this.seg) return;
    const d = Math.round(e.frame - this.start.frame);
    if (d === this.d) return;
    this.d = d;
    ctx.app.revert();
    const lay = ctx.app.activeLayer(), h = this.b1 - this.b0 + 1, w = this.seg.b - this.seg.a;
    for (let x = 0; x < w; x++) { const o = (this.seg.a + x) * B + this.b0; lay.L.fill(0, o, o + h); lay.R.fill(0, o, o + h); }
    for (let x = 0; x < w; x++) {
      const f = this.seg.a + x + d; if (f < 0 || f >= ctx.F) continue;
      const o = f * B + this.b0;
      for (let j = 0; j < h; j++) {
        const q = x * h + j;
        if (p.choke) { lay.L[o + j] = this.segL[q]; lay.R[o + j] = this.segR[q]; }
        else { if (this.segL[q] > lay.L[o + j]) lay.L[o + j] = this.segL[q]; if (this.segR[q] > lay.R[o + j]) lay.R[o + j] = this.segR[q]; }
      }
    }
    // choke: the slice that was playing when this one lands is cut at its start
    ctx.app.touch(Math.min(this.seg.a, this.seg.a + d), Math.max(this.seg.b, this.seg.b + d));
  },
  onUp(e, ctx, p) {
    if (!this.seg) return;
    ctx.app.commit();
    this.seg = null; this.d = 0;
    this.detect(ctx, p);
  },
  drawOverlay(g, view, ctx) {
    if (!this.marks || ctx.app.activeLayer() !== view.editLayer()) return;
    const ax = view.axes;
    g.lineWidth = 2;
    for (const f of this.marks) {
      const [x1, y1] = ax.toPix(f, this.b0), [x2, y2] = ax.toPix(f, this.b1);
      g.strokeStyle = '#1F2826'; g.setLineDash([6, 4]); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      g.setLineDash([]); g.fillStyle = '#1F5A45'; g.beginPath(); g.ellipse(x2, y2, 6, 4, 0.6, 0, 7); g.fill();
    }
  },
};

export default [select, lasso, move, slice];
