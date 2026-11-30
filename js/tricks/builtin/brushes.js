// Paint tricks: the brushes. Each traces back to a tool from the Aphex Twin video.
import { icon } from '../../ui/icons.js';
import { binFreq, freqBin, BINS_PER_OCT, ratioToDv, FPS, freqToMidi } from '../../config.js';

const size = (def = 4, max = 80) => ({ id: 'size', label: 'Size', type: 'range', min: 1, max, step: 1, default: def, big: 'Small|Big' });
const strength = { id: 'strength', label: 'Loudness', type: 'range', min: 0.15, max: 1, step: 0.01, default: 0.8, lab: true };
const soft = { id: 'soft', label: 'Soft edge', type: 'range', min: 0, max: 1, step: 0.01, default: 0.5, lab: true };

// shared stroke helper: stamps from last point to this point
function stroke(ctx, e, st, stampOpts, radii, stampFn) {
  const { rf, rb } = radii;
  if (st.last) ctx.line(st.last.frame, st.last.bin, e.frame, e.bin, rf, rb, stampOpts, stampFn);
  else (stampFn || ctx.stamp)(e.frame, e.bin, rf, rb, stampOpts);
  st.last = { frame: e.frame, bin: e.bin };
}

export const brush = {
  id: 'brush', name: 'Brush', kind: 'brush', icon: icon('brush'), key: 'b', snap: true,
  hint: 'Draw a line. Up is higher, along is later.',
  sourceCard: { title: 'Additive brush', origin: 'MetaSynth Image Synth (U&I Software, 1990s); Xenakis UPIC (1977)', text: 'Every lit cell is one sine wave at that cell\'s exact pitch. A thin line is a pure tone; a fat line is a cluster of close tones that beat against each other. Colour sets left/right position, as in MetaSynth.' },
  params: [size(3), strength, soft, { id: 'pure', label: 'Pure tone (1 bin)', type: 'bool', default: false, lab: true }],
  previewPartials: (e) => [{ f: binFreq(e.bin), a: 1, pan: e.pan }],
  onDown(e, ctx, p) { this.st = {}; this.onMove(e, ctx, p); },
  onMove(e, ctx, p) {
    const r = e.radius(p.size);
    if (p.pure) r.rb = 0.6;
    stroke(ctx, e, this.st, { strength: p.strength, soft: p.soft, pan: e.pan }, r);
  },
  onUp() { this.st = {}; },
};

const TIMBRES = {
  horn:   { label: 'Horn',   r: [1, 2, 3, 4, 5, 6, 7, 8], a: [1, .85, .7, .55, .4, .28, .18, .1] },
  reed:   { label: 'Reed',   r: [1, 3, 5, 7, 9, 11], a: [1, .6, .4, .25, .15, .08] },
  string: { label: 'String', r: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], a: [1, .5, .33, .25, .2, .17, .14, .12, .11, .1] },
  bell:   { label: 'Bell',   r: [0.5, 1, 1.2, 1.5, 2, 2.5, 3, 4.2], a: [.6, 1, .8, .5, .7, .3, .2, .12] },
  glass:  { label: 'Glass',  r: [1, 2.76, 5.4, 8.93], a: [1, .5, .3, .15] },
};
export const harmonic = {
  id: 'harmonic', name: 'Harmonic brush', kind: 'brush', icon: icon('harmonic'), key: 'h', snap: true,
  hint: 'Draws a note with all its overtones, so it sounds like an instrument.',
  sourceCard: { title: 'Harmonic series brush', origin: 'MetaSynth "French horn" sampler voice; Helmholtz, On the Sensations of Tone (1863)', text: 'A pitched sound is a stack of partials. Each partial is drawn at ratio × the fundamental, i.e. log₂(ratio) × 107.7 bins higher, with its level set in dB relative to the fundamental. Bell and Glass use inharmonic ratios (church-bell hum/tierce/quint; free-bar modes 2.76, 5.40, 8.93).' },
  params: [
    { id: 'timbre', label: 'Sound', type: 'choice', default: 'horn', options: Object.entries(TIMBRES).map(([value, t]) => ({ value, label: t.label })) },
    size(2, 30), strength, soft,
  ],
  partials(f0, p) { const t = TIMBRES[p.timbre] || TIMBRES.horn; return t.r.map((r, i) => ({ f: f0 * r, a: t.a[i] })); },
  previewPartials(e, p) { return this.partials(binFreq(e.bin), p).slice(0, 6).map(x => ({ ...x, pan: e.pan })); },
  onDown(e, ctx, p) { this.st = {}; this.onMove(e, ctx, p); },
  onMove(e, ctx, p) {
    const r = e.radius(p.size), t = TIMBRES[p.timbre] || TIMBRES.horn;
    const stampFn = (f, b, rf, rb, o) => {
      t.r.forEach((ratio, i) => {
        const bb = b + Math.log2(ratio) * BINS_PER_OCT;
        const s = o.strength + ratioToDv(t.a[i]);
        if (s > 0.02) ctx.stamp(f, bb, rf, Math.max(0.6, rb * 0.6), { ...o, strength: s });
      });
    };
    stroke(ctx, e, this.st, { strength: p.strength, soft: p.soft, pan: e.pan }, r, stampFn);
  },
  onUp() { this.st = {}; },
};

export const spray = {
  id: 'spray', name: 'Spray can', kind: 'brush', icon: icon('spray'), key: 'n',
  hint: 'Sprays hissy noise. Bigger means a wider band of sound.',
  sourceCard: { title: 'Noise spray', origin: 'MetaSynth noise brushes; CDP noise sources', text: 'Random cells at random levels inside the spray circle. A dense patch of incommensurate sines is perceptually noise; its pitch range is set by how high the spray reaches.' },
  params: [size(22, 120), { id: 'density', label: 'How thick', type: 'range', min: 0.03, max: 1, step: 0.01, default: 0.22, lab: true }, strength],
  previewPartials: (e) => [{ f: binFreq(e.bin), a: 1, noise: true, pan: e.pan }],
  onDown(e, ctx, p) { this.st = {}; this.onMove(e, ctx, p); },
  onMove(e, ctx, p) { stroke(ctx, e, this.st, { strength: p.strength, soft: 0.6, pan: e.pan, density: p.density }, e.radius(p.size)); },
  onUp() { this.st = {}; },
};

export const eraser = {
  id: 'eraser', name: 'Eraser', kind: 'brush', icon: icon('eraser'), key: 'e',
  hint: 'Rub out sound.',
  sourceCard: { title: 'Eraser', origin: 'Every paint program', text: 'Multiplies cells by (1 − pressure × softness profile). Cells below −59.8 dB are cleared to true silence.' },
  params: [size(16, 120), { ...strength, default: 1 }, soft],
  onDown(e, ctx, p) { this.st = {}; this.onMove(e, ctx, p); },
  onMove(e, ctx, p) { stroke(ctx, e, this.st, { strength: p.strength, soft: p.soft, mode: 'erase' }, e.radius(p.size)); },
  onUp() { this.st = {}; },
};

// Peterson & Barney (1952) adult formants F1-F3 (Hz)
const VOWELS = [[730, 1090, 2440], [530, 1840, 2480], [270, 2290, 3010], [570, 840, 2410], [300, 870, 2240]];
const VOWEL_NAMES = ['a', 'e', 'i', 'o', 'u'];
function formants(morph, scale) {
  const i = Math.max(0, Math.min(3.999, morph)), k = i | 0, t = i - k;
  return VOWELS[k].map((f, j) => (f * (1 - t) + VOWELS[k + 1][j] * t) * scale);
}
export const vowel = {
  id: 'vowel', name: 'Vowel brush', kind: 'brush', icon: icon('vowel'), key: 'o', snap: true,
  hint: 'Paints a singing voice. Slide to change the vowel: a, e, i, o, u.',
  sourceCard: { title: 'Formant vowel brush', origin: 'Praat (Boersma & Weenink); Cylob\'s talking-303 sequencer; Peterson & Barney (1952)', text: 'Draws the harmonics n·f₀ of a voice, each weighted by a three-formant resonance envelope Σ gᵢ / (1 + ((f − Fᵢ)/(Bᵢ/2))²) with a −6 dB/oct source tilt. Morph interpolates formant frequencies between vowels.' },
  params: [
    { id: 'morph', label: 'Vowel', type: 'range', min: 0, max: 4, step: 0.01, default: 0, big: 'a|e|i|o|u' },
    size(2, 20), strength,
    { id: 'voice', label: 'Voice size', type: 'range', min: 0.8, max: 1.35, step: 0.01, default: 1, lab: true },
  ],
  harmonics(f0, p) {
    const F = formants(p.morph, p.voice), BW = [90, 110, 140], G = [1, 0.6, 0.35];
    const out = []; let max = 0;
    for (let n = 1; n * f0 < 6000 && n <= 60; n++) {
      const f = n * f0; let a = 0;
      for (let i = 0; i < 3; i++) a += G[i] / (1 + ((f - F[i]) / (BW[i] / 2)) ** 2);
      a *= 1 / n;
      out.push({ f, a }); if (a > max) max = a;
    }
    return out.map(h => ({ f: h.f, a: h.a / (max || 1) }));
  },
  previewPartials(e, p) { return this.harmonics(binFreq(e.bin), p).filter(h => h.a > 0.05).slice(0, 12).map(h => ({ ...h, pan: e.pan })); },
  onDown(e, ctx, p) { this.st = {}; this.onMove(e, ctx, p); },
  onMove(e, ctx, p) {
    const r = e.radius(p.size);
    const stampFn = (f, b, rf, rb, o) => {
      for (const h of this.harmonics(binFreq(b), p)) {
        const s = o.strength + ratioToDv(h.a);
        if (s > 0.03) ctx.stamp(f, freqBin(h.f), rf, 0.7, { ...o, strength: s });
      }
    };
    stroke(ctx, e, this.st, { strength: p.strength, soft: 0.4, pan: e.pan }, r, stampFn);
  },
  onUp() { this.st = {}; },
  vowelName: (m) => VOWEL_NAMES[Math.round(m)],
};

export function compileFormula(code) {
  // eslint-disable-next-line no-new-func
  const fn = new Function('t', 'f', 'n', 'b', 'x', 'y', `const {sin,cos,abs,exp,log,pow,sqrt,floor,round,min,max,PI,random}=Math; return (${code});`);
  return (t, f, n, b, x, y) => { const v = +fn(t, f, n, b, x, y); return isFinite(v) ? Math.max(0, Math.min(1, v)) : 0; };
}
export const formula = {
  id: 'formula', name: 'Formula brush', kind: 'brush', icon: icon('formula'), lab: true,
  hint: 'Paints the result of a maths expression.',
  sourceCard: { title: 'Formula brush', origin: 'SuperCollider (James McCartney, 1996); PlayerPro code synths', text: 'amp = f(t, f, n, b): t seconds, f Hz, n MIDI note, b bin. Returns loudness 0–1, painted wherever the brush passes. Math.* functions are in scope. Example: 0.8*(0.5+0.5*sin(2*PI*4*t)) is a 4 Hz tremolo.' },
  params: [size(30, 160), { id: 'code', label: 'amp(t, f, n, b) =', type: 'code', default: '0.85 * (0.5 + 0.5*sin(2*PI*6*t)) * (round(n) % 12 == 0 ? 1 : 0.5)' }],
  onDown(e, ctx, p) {
    this.st = {};
    try { this.fn = compileFormula(p.code); } catch (err) { ctx.app.toast(`The formula has a mistake: ${err.message}`); this.fn = null; return; }
    this.onMove(e, ctx, p);
  },
  onMove(e, ctx, p) {
    if (!this.fn) return;
    const fn = this.fn;
    const value = (f, b) => { const hz = binFreq(b); return fn(f / FPS, hz, freqToMidi(hz), b, 0, 0); };
    stroke(ctx, e, this.st, { soft: 0.3, pan: e.pan, value }, e.radius(p.size));
  },
  onUp() { this.st = {}; },
};

// Catmull-Rom through points
function spline(pts, steps = 24) {
  if (pts.length < 2) return pts.slice();
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 0; s < steps; s++) {
      const t = s / steps, t2 = t * t, t3 = t2 * t;
      const c = (a, b, c2, d) => 0.5 * ((2 * b) + (-a + c2) * t + (2 * a - 5 * b + 4 * c2 - d) * t2 + (-a + 3 * b - 3 * c2 + d) * t3);
      out.push({ frame: c(p0.frame, p1.frame, p2.frame, p3.frame), bin: c(p0.bin, p1.bin, p2.bin, p3.bin) });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
export const pen = {
  id: 'pen', name: 'Glide pen', kind: 'brush', icon: icon('pen'), key: 'p', snap: true, edits: false,
  hint: 'Click dots to make a smooth glide. Press Enter (or double-click) to finish.',
  sourceCard: { title: 'Glide pen', origin: 'UPIC arcs (Xenakis, 1977); IanniX curves', text: 'Control points are joined with a Catmull–Rom spline in (frame, bin) space, so a straight segment is a constant musical glide (equal cents per second), as UPIC arcs were.' },
  params: [size(3, 30), strength],
  onActivate() { this.pts = []; },
  onDeactivate(ctx) { this.pts = []; ctx.app.redraw(); },
  onDown(e, ctx, p) {
    const now = performance.now(), lc = this.lastClick;
    this.lastClick = { t: now, x: e.x, y: e.y };
    if (this.pts.length >= 2 && lc && now - lc.t < 350 && Math.hypot(e.x - lc.x, e.y - lc.y) < 10) { this.finish(ctx, p, e); return; }
    this.view = e.view;
    this.pts.push({ frame: e.frame, bin: e.bin });
    ctx.app.blip([{ f: binFreq(e.bin), a: 1 }]);
    ctx.app.redraw();
  },
  onMove() {},
  onKey(k, ctx, p) {
    if (k === 'Enter') { this.finish(ctx, p); return true; }
    if (k === 'Escape') { this.pts = []; ctx.app.redraw(); return true; }
    return false;
  },
  finish(ctx, p, e) {
    if (this.pts.length < 2) return;
    const pts = spline(this.pts);
    const r = ctx.app.radiusIn(this.view, this.pts[0], p.size);
    const pan = ctx.app.pan();
    ctx.app.edit('Glide', (c) => {
      for (let i = 1; i < pts.length; i++) c.line(pts[i - 1].frame, pts[i - 1].bin, pts[i].frame, pts[i].bin, r.rf, r.rb, { strength: p.strength, soft: 0.5, pan });
    });
    this.pts = [];
    ctx.app.redraw();
  },
  drawOverlay(g, view) {
    if (!this.pts || !this.pts.length || view !== this.view) return;
    const pts = spline(this.pts);
    g.strokeStyle = '#2C5AA0'; g.lineWidth = 2; g.setLineDash([6, 4]); g.beginPath();
    pts.forEach((q, i) => { const [x, y] = view.axes.toPix(q.frame, q.bin); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.stroke(); g.setLineDash([]);
    for (const q of this.pts) { const [x, y] = view.axes.toPix(q.frame, q.bin); g.fillStyle = '#E8FF3A'; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); g.stroke(); }
  },
};

export const text = {
  id: 'text', name: 'Words', kind: 'brush', icon: icon('text'), key: 't', edits: false,
  hint: 'Click where the words go, then type. You will see them and hear them.',
  sourceCard: { title: 'Spectral text', origin: 'Aphex Twin, "Windowlicker" EP (1999), made with MetaSynth', text: 'Letters are drawn in screen space and then sampled back into the grid through the view\'s axes, so they read upright in whatever orientation you are looking from. Each lit pixel becomes a sine; the word is literally visible in any spectrogram of the exported sound.' },
  params: [{ id: 'size', label: 'Size', type: 'range', min: 16, max: 260, step: 1, default: 90, big: 'Small|Big' }, strength,
    { id: 'font', label: 'Letters', type: 'choice', default: 'round', lab: true, options: [{ value: 'round', label: 'Round' }, { value: 'serif', label: 'Fancy' }, { value: 'mono', label: 'Typewriter' }] }],
  onDown(e, ctx, p) {
    const view = e.view, x = e.x, y = e.y;
    ctx.app.requestText('Type your words', (str) => {
      if (!str) return;
      const fam = p.font === 'serif' ? 'Georgia, serif' : p.font === 'mono' ? 'ui-monospace, monospace' : '"Bricolage Grotesque", system-ui, sans-serif';
      const font = `800 ${p.size}px ${fam}`;
      const meas = document.createElement('canvas').getContext('2d'); meas.font = font;
      const w = Math.ceil(meas.measureText(str).width) + 8, h = Math.ceil(p.size * 1.25);
      ctx.app.edit('Words', (c) => ctx.app.rasterToGrid(c, view, x, y - h / 2, w, h, (g) => {
        g.font = font; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.fillText(str, 4, h / 2);
      }, { strength: p.strength, pan: ctx.app.pan(), alpha: true }));
    }, e);
  },
  onMove() {},
};

export const stamp = {
  id: 'stamp', name: 'Picture stamp', kind: 'brush', icon: icon('stamp'), key: 'i', edits: false,
  hint: 'Pick a picture, then click to stamp it in. Bright parts become loud.',
  sourceCard: { title: 'Picture stamp', origin: 'Aphex Twin\'s face in "Equation" (ΔMi⁻¹=−α∑Dᵢ[η][…]); MetaSynth image import', text: 'Image luminance (Rec. 709 weights) becomes loudness, sampled through the current view so the picture lands exactly as you see it. Light-background photos are inverted automatically so the background stays silent.' },
  params: [{ id: 'size', label: 'Size', type: 'range', min: 40, max: 900, step: 1, default: 260, big: 'Small|Big' }, strength,
    { id: 'invert', label: 'Swap dark and light', type: 'bool', default: false, lab: true }],
  async onDown(e, ctx, p) {
    if (!this.img) { this.img = await ctx.app.pickImage(); if (!this.img) return; ctx.app.toast('Now click where the picture should go.'); return; }
    const img = this.img, ar = img.height / img.width, w = p.size, h = Math.round(p.size * ar);
    ctx.app.edit('Picture', (c) => ctx.app.rasterToGrid(c, e.view, e.x - w / 2, e.y - h / 2, w, h, (g) => g.drawImage(img, 0, 0, w, h),
      { strength: p.strength, pan: ctx.app.pan(), invert: p.invert, autoInvert: true }));
  },
  onMove() {},
  actions: [{ label: 'Pick another picture', run: async (ctx, self) => { self.img = await ctx.app.pickImage(); } }],
};

export default [brush, harmonic, spray, vowel, pen, text, stamp, formula, eraser];
