// The trick context: one stable API every trick uses, on the main thread or in a worker.
// It works on plain arrays, so the same trick code runs anywhere.
import * as C from '../config.js';
import { fft, hann } from '../dsp/fft.js';
import { detectOnsets } from '../dsp/onsets.js';
import { snapBin } from '../dsp/tuning.js';

const { B } = C;

export function seededRand(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

export const dsp = {
  B, FPS: C.FPS, SR: C.SR, BINS_PER_OCT: C.BINS_PER_OCT, DB_RANGE: C.DB_RANGE,
  binFreq: C.binFreq, freqBin: C.freqBin, vToAmp: C.vToAmp, ampToV: C.ampToV, ratioToDv: C.ratioToDv,
  midiToFreq: C.midiToFreq, freqToMidi: C.freqToMidi,
  semis: (n) => n * C.BINS_PER_OCT / 12,
  panDv: C.panDv, panV: C.panV, cellPan: C.cellPan,
  fft, hann, onsets: detectOnsets, snapBin, rand: seededRand,
  smoothstep: (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); },
};

/**
 * Build a ctx over a layer's arrays.
 * o: { L, R, F, sel?, params?, layers?: (id) => {L,R}, tuning?: { bins }, onTouch?(f0,f1) }
 */
export function createCtx(o) {
  const { L, R, F } = o;
  const full = { f0: 0, f1: F - 1, b0: 0, b1: B - 1, mask: null };
  const sel = o.sel ? { ...o.sel } : full;
  const sh = sel.b1 - sel.b0 + 1;
  const touched = { f0: Infinity, f1: -Infinity };
  const touch = (a, b) => { if (a < touched.f0) touched.f0 = a; if (b > touched.f1) touched.f1 = b; o.onTouch && o.onTouch(a, b); };
  const arr = (ch) => (ch === 'R' || ch === 1 ? R : L);

  const ctx = {
    F, B, sel, params: o.params || {}, dsp, touched, hasSelection: !!o.sel,
    tuning: o.tuning || { bins: [] },
    has(f, b) {
      if (f < sel.f0 || f > sel.f1 || b < sel.b0 || b > sel.b1) return false;
      return !sel.mask || sel.mask[(f - sel.f0) * sh + (b - sel.b0)] > 0;
    },
    get(ch, f, b) { if (f < 0 || f >= F || b < 0 || b >= B) return 0; return arr(ch)[f * B + b]; },
    set(ch, f, b, v) {
      f |= 0; b |= 0;
      if (f < 0 || f >= F || b < 0 || b >= B) return;
      arr(ch)[f * B + b] = v < 0 ? 0 : v > 1 ? 1 : v;
      touch(f, f);
    },
    /** Raw arrays (advanced). Call ctx.touch(f0,f1) after writing directly. */
    raw: { L, R }, touch,
    /** Copy the selection's bounding box: index (f - f0) * h + (b - b0). */
    region() {
      const w = sel.f1 - sel.f0 + 1, h = sh;
      const rL = new Float32Array(w * h), rR = new Float32Array(w * h);
      for (let i = 0; i < w; i++) {
        const o2 = (sel.f0 + i) * B + sel.b0;
        rL.set(L.subarray(o2, o2 + h), i * h); rR.set(R.subarray(o2, o2 + h), i * h);
      }
      return { w, h, f0: sel.f0, b0: sel.b0, L: rL, R: rR };
    },
    /** Write a region back; cells outside the selection mask are left alone. */
    putRegion(reg) {
      for (let i = 0; i < reg.w; i++) {
        const f = reg.f0 + i; if (f < 0 || f >= F) continue;
        for (let j = 0; j < reg.h; j++) {
          const b = reg.b0 + j; if (b < 0 || b >= B) continue;
          if (sel.mask && sel.mask[i * sh + j] === 0) continue;
          const k = i * reg.h + j, v1 = reg.L[k], v2 = reg.R[k];
          L[f * B + b] = v1 < 0 ? 0 : v1 > 1 ? 1 : v1;
          R[f * B + b] = v2 < 0 ? 0 : v2 > 1 ? 1 : v2;
        }
      }
      touch(reg.f0, reg.f0 + reg.w - 1);
    },
    /** fn(channelArray, w, h, chName) edits a region copy in place; result is written back. */
    mapRegion(fn) {
      const reg = ctx.region();
      fn(reg.L, reg.w, reg.h, 'L'); fn(reg.R, reg.w, reg.h, 'R');
      ctx.putRegion(reg);
      return reg;
    },
    clearSelection() {
      for (let f = sel.f0; f <= sel.f1; f++) for (let b = sel.b0; b <= sel.b1; b++) if (ctx.has(f, b)) { L[f * B + b] = 0; R[f * B + b] = 0; }
      touch(sel.f0, sel.f1);
    },
    layer(id) { return o.layers ? o.layers(id) : null; },
    snap(bin) { return ctx.tuning.bins.length ? snapBin(ctx.tuning.bins, bin) : bin; },
    /** Beat grid: { bpm, beat, steps, groups, f0, stepFrames }. */
    grid: o.grid || null,
    /** Nearest beat-grid step (frames). Returns the frame unchanged if there is no grid. */
    snapTime(frame) { const g = ctx.grid; if (!g) return frame; return g.f0 + Math.round((frame - g.f0) / g.stepFrames) * g.stepFrames; },
    overlays: [],
    overlay(data) { ctx.overlays.push(data); },
    /** Ask for a new layer holding { L, R } (Float32Array(F*B) each). Added only when the
     *  trick is applied (not while previewing), in the same undo step. */
    newLayers: [],
    newLayer(name, nL, nR, props = {}) { ctx.newLayers.push({ name, L: nL, R: nR, ...props }); },

    /**
     * Stamp a soft ellipse centred at (fc, bc) with radii rf (frames), rb (bins).
     * opts: { strength 0..1, pan -1..1, soft 0..1, mode 'paint'|'erase'|'add', density 0..1, rand, value(f,b)->0..1, limit: bool }
     */
    stamp(fc, bc, rf, rb, opts = {}) {
      const s = opts.strength ?? 0.8, soft = opts.soft ?? 0.5, mode = opts.mode || 'paint';
      const [dl, dr] = C.panDv(opts.pan || 0);
      const dens = opts.density ?? 1, rnd = opts.rand || Math.random, val = opts.value;
      rf = Math.max(0.5, rf); rb = Math.max(0.5, rb);
      const fa = Math.max(0, Math.ceil(fc - rf)), fz = Math.min(F - 1, Math.floor(fc + rf));
      const ba = Math.max(0, Math.ceil(bc - rb)), bz = Math.min(B - 1, Math.floor(bc + rb));
      if (fz < fa || bz < ba) return;
      for (let f = fa; f <= fz; f++) {
        const dfn = (f - fc) / rf;
        for (let b = ba; b <= bz; b++) {
          if (opts.limit && !ctx.has(f, b)) continue;
          const dbn = (b - bc) / rb, d = Math.sqrt(dfn * dfn + dbn * dbn);
          if (d > 1) continue;
          let a = soft <= 0 ? 1 : d < 1 - soft ? 1 : 1 - dsp.smoothstep(1 - soft, 1, d);
          if (dens < 1 && rnd() > dens) continue;
          a *= val ? val(f, b) : s;
          if (dens < 1) a *= 0.55 + 0.45 * rnd();
          const k = f * B + b;
          if (mode === 'erase') { L[k] *= 1 - a; R[k] *= 1 - a; if (L[k] < 0.004) L[k] = 0; if (R[k] < 0.004) R[k] = 0; }
          else if (mode === 'add') { if (a + dl > 0) L[k] = Math.min(1, L[k] + (a + dl) * 0.25); if (a + dr > 0) R[k] = Math.min(1, R[k] + (a + dr) * 0.25); }
          else { const l = a + dl, r = a + dr; if (l > L[k]) L[k] = l; if (r > R[k]) R[k] = r; }
        }
      }
      touch(fa, fz);
    },
    /** Stamp along a segment, spaced so the stroke has no gaps. */
    line(fA, bA, fB, bB, rf, rb, opts = {}, stampFn = ctx.stamp) {
      const df = fB - fA, db = bB - bA;
      const step = Math.max(0.25, Math.min(Math.max(0.5, rf), Math.max(0.5, rb)) * 0.5);
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(df), Math.abs(db)) / step));
      for (let i = 1; i <= n; i++) stampFn(fA + df * i / n, bA + db * i / n, rf, rb, opts);
    },
  };
  return ctx;
}
