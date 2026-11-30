// CLYPT trick template. Copy this file, change it, then use Tricks ▸ Load a trick file
// (or drop the .js file onto CLYPT). See TRICKS.md for the full ctx reference.
//
// This example adds two tricks: a filter ("Wobble") and a brush ("Comb brush").

const wobble = {
  id: 'wobble',
  name: 'Wobble',
  kind: 'filter',            // shows up in the Filters menu
  menu: 'Loudness',          // which group
  hint: 'Makes the sound wobble up and down in loudness.',
  sourceCard: { title: 'Tremolo', origin: 'Your own trick', text: 'Subtracts a sine-shaped amount of dB from every lit cell.' },
  params: [
    // the first param without lab:true becomes the big kid-friendly slider
    { id: 'rate', label: 'Speed', type: 'range', min: 0.5, max: 20, step: 0.5, default: 6, big: 'Slow|Fast' },
    { id: 'depth', label: 'Depth (dB)', type: 'range', min: 1, max: 40, step: 1, default: 14, lab: true },
  ],
  apply(ctx, p) {
    ctx.mapRegion((A, w, h) => {
      for (let i = 0; i < w; i++) {
        const t = (ctx.sel.f0 + i) / ctx.dsp.FPS;
        const dv = -(p.depth / ctx.dsp.DB_RANGE) * (0.5 + 0.5 * Math.sin(2 * Math.PI * p.rate * t));
        for (let j = 0; j < h; j++) if (A[i * h + j] > 0) A[i * h + j] += dv;
      }
    });
  },
};

const comb = {
  id: 'comb-brush',
  name: 'Comb brush',
  kind: 'brush',             // shows up in the toolbar
  snap: true,                // follows the scale magnet
  icon: '<svg viewBox="0 0 48 48" fill="none" stroke="#1F2826" stroke-width="2.6" stroke-linecap="round"><path d="M10 10v28M18 10v28M26 10v28M34 10v28" stroke="#6A3F8F" stroke-width="4"/><path d="M8 38h32"/></svg>',
  hint: 'Paints a stack of notes an octave apart.',
  params: [
    { id: 'size', label: 'Size', type: 'range', min: 1, max: 20, step: 1, default: 2, big: 'Small|Big' },
    { id: 'count', label: 'How many octaves', type: 'range', min: 2, max: 8, step: 1, default: 4, lab: true },
  ],
  previewPartials(e, p) { return Array.from({ length: p.count }, (_, k) => ({ f: 110 * 2 ** k, a: 1 / (k + 1) })); },
  onDown(e, ctx, p) { this.last = null; this.onMove(e, ctx, p); },
  onMove(e, ctx, p) {
    const { rf, rb } = e.radius(p.size);
    const stampAll = (f, b, rf2, rb2, o) => {
      for (let k = 0; k < p.count; k++) ctx.stamp(f, b + k * ctx.dsp.BINS_PER_OCT, rf2, rb2, { ...o, strength: o.strength - k * 0.06 });
    };
    const opts = { strength: 0.8, pan: e.pan, soft: 0.4 };
    if (this.last) ctx.line(this.last.frame, this.last.bin, e.frame, e.bin, rf, rb, opts, stampAll);
    else stampAll(e.frame, e.bin, rf, rb, opts);
    this.last = { frame: e.frame, bin: e.bin };
  },
  onUp() { this.last = null; },
};

export default [wobble, comb];
