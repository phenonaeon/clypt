// More brushes: plucked strings, Xenakis's wandering machine sound, and chords in the key.
import { icon } from '../../ui/icons.js';
import { binFreq, BINS_PER_OCT, ratioToDv, FPS, SR, DB_RANGE } from '../../config.js';
import { seededRand } from '../ctxcore.js';

const size = (def = 2, max = 30) => ({ id: 'size', label: 'Size', type: 'range', min: 1, max, step: 1, default: def, big: 'Small|Big' });
const strength = { id: 'strength', label: 'Loudness', type: 'range', min: 0.15, max: 1, step: 0.01, default: 0.8, lab: true };

function stroke(ctx, e, st, opts, r, stampFn) {
  if (st.last) ctx.line(st.last.frame, st.last.bin, e.frame, e.bin, r.rf, r.rb, opts, stampFn);
  else stampFn(e.frame, e.bin, r.rf, r.rb, opts);
  st.last = { frame: e.frame, bin: e.bin };
}

/** Karplus–Strong string: per-harmonic level (dB) after s seconds. */
export function ksLevel(f0, n, s, sustain, pick) {
  const loss1 = -60 / (sustain * f0);                                 // dB per period at the fundamental
  const lossN = loss1 + 20 * Math.log10(Math.max(1e-6, Math.abs(Math.cos(Math.PI * n * f0 / SR))));
  const start = 20 * Math.log10(Math.max(1e-3, Math.abs(Math.sin(Math.PI * n * pick)))) - 3 * Math.log2(n);
  return start + lossN * f0 * s;
}

export const pluck = {
  id: 'pluck', name: 'Pluck brush', kind: 'brush', icon: icon('pluck'), key: 'k', snap: true,
  hint: 'Each tap plucks a string. Drag to strum.',
  sourceCard: { title: 'Plucked string', origin: 'Karplus & Strong, "Digital synthesis of plucked-string and drum timbres" (CMJ, 1983); Jaffe & Smith extensions (1983)', text: 'The Karplus–Strong string is a delay line one period long with a two-point average in the loop. Each trip round the loop multiplies harmonic n by ρ·|cos(πnf₀/SR)|, so high harmonics die first and low notes ring longest. That decay is drawn exactly, per harmonic, in dB per frame. Pluck position β shapes the start: harmonic n starts at |sin(πnβ)| (Jaffe & Smith), so plucking near the end of the string sounds brighter.' },
  params: [
    { id: 'sustain', label: 'Ring (seconds)', type: 'range', min: 0.2, max: 8, step: 0.1, default: 2, big: 'Short|Long' },
    { id: 'pick', label: 'Pluck position', type: 'range', min: 0.05, max: 0.5, step: 0.01, default: 0.14, lab: true },
    { id: 'gap', label: 'Strum spacing (frames)', type: 'range', min: 2, max: 40, step: 1, default: 7, lab: true },
    strength,
  ],
  previewPartials(e, p) { const f0 = binFreq(e.bin); return [1, 2, 3, 4].map(n => ({ f: n * f0, a: Math.pow(10, ksLevel(f0, n, 0, p.sustain, p.pick) / 20), pan: e.pan })); },
  pluckAt(ctx, fr, bin, p, pan) {
    const f0 = binFreq(bin), fs = Math.round(fr);
    for (let n = 1; n <= 40 && n * f0 < 12000; n++) {
      const b = bin + Math.log2(n) * BINS_PER_OCT;
      for (let k = 0; ; k++) {
        const f = fs + k; if (f >= ctx.F) break;
        const v = p.strength + ksLevel(f0, n, k / FPS, p.sustain, p.pick) / DB_RANGE;
        if (v < 0.02) break;
        ctx.stamp(f, b, 0.5, 0.6, { strength: v, pan, soft: 0 });
      }
    }
  },
  onDown(e, ctx, p) { this.st = { last: e }; this.pluckAt(ctx, e.frame, e.bin, p, e.pan); },
  onMove(e, ctx, p) {
    const l = this.st?.last; if (!l) return;
    if (Math.abs(e.frame - l.frame) >= p.gap || Math.abs(e.bin - l.bin) >= BINS_PER_OCT / 12) { this.st.last = e; this.pluckAt(ctx, e.frame, e.bin, p, e.pan); }
  },
  onUp() { this.st = null; },
};

export const gendy = {
  id: 'gendy', name: 'Wobbly machine', kind: 'brush', icon: icon('wobble'), key: 'w',
  hint: 'Draws a strange machine sound whose pitch and colour wander by themselves.',
  sourceCard: { title: 'Dynamic stochastic synthesis', origin: 'Xenakis, GENDYN ("GENDY3", 1991); Formalized Music (1992 edition)', text: 'GENDYN builds each wave period from breakpoints that take bounded random walks (with mirror barriers), so pitch and timbre drift on their own. This is its spectral counterpart: the stroke\'s pitch takes a mirrored random walk around your line, and each of eight harmonics\' levels takes its own mirrored random walk. Wildness sets the step sizes and how far the pitch may roam. Same stroke, different dice: every stroke is new.' },
  params: [
    { id: 'wild', label: 'Wildness', type: 'range', min: 0, max: 1, step: 0.01, default: 0.45, big: 'Calm|Wild' },
    size(2, 20), strength,
  ],
  previewPartials(e) { const f = binFreq(e.bin); return [{ f, a: 1, pan: e.pan }, { f: 2 * f, a: 0.5, pan: e.pan }, { f: 3 * f, a: 0.3, pan: e.pan }]; },
  onDown(e, ctx, p) {
    const rnd = seededRand((Math.random() * 1e9) | 0);
    this.st = { rnd, po: 0, amps: Array.from({ length: 8 }, (_, i) => 1 / (i + 1)) };
    this.onMove(e, ctx, p);
  },
  onMove(e, ctx, p) {
    const st = this.st; if (!st) return;
    const mirror = (x, lo, hi) => { while (x < lo || x > hi) x = x < lo ? 2 * lo - x : 2 * hi - x; return x; };
    const roam = 2 + p.wild * 40, step = 0.3 + p.wild * 4;
    const stampFn = (f, b, rf, rb, o) => {
      st.po = mirror(st.po + (st.rnd() - 0.5) * 2 * step, -roam, roam);
      for (let n = 0; n < 8; n++) {
        st.amps[n] = mirror(st.amps[n] + (st.rnd() - 0.5) * 0.25 * (0.2 + p.wild), 0, 1);
        const s = o.strength + ratioToDv(st.amps[n]);
        if (s > 0.03) ctx.stamp(f, b + st.po + Math.log2(n + 1) * BINS_PER_OCT, rf, Math.max(0.6, rb * 0.5), { ...o, strength: s });
      }
    };
    stroke(ctx, e, st, { strength: p.strength, soft: 0.3, pan: e.pan }, e.radius(p.size), stampFn);
  },
  onUp() { this.st = null; },
};

const CHORDS = {
  triad:   { label: 'Three notes (1-3-5)', steps: [0, 2, 4], semis: [0, 4, 7] },
  seventh: { label: 'Four notes (1-3-5-7)', steps: [0, 2, 4, 6], semis: [0, 4, 7, 11] },
  power:   { label: 'Power (1-5-8)', steps: [0, 4, 7], semis: [0, 7, 12] },
  sus4:    { label: 'Hanging (1-4-5)', steps: [0, 3, 4], semis: [0, 5, 7] },
  stack:   { label: 'Stacked fourths', steps: [0, 3, 6], semis: [0, 5, 10] },
};
function nearestIndex(bins, b) {
  let lo = 0, hi = bins.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (bins[m] < b) lo = m; else hi = m; }
  return Math.abs(bins[lo] - b) <= Math.abs(bins[hi] - b) ? lo : hi;
}

export const chord = {
  id: 'chord', name: 'Chord brush', kind: 'brush', icon: icon('chord'), key: 'c',
  hint: 'Every line plays a chord that fits your key. Try "one at a time" for an arpeggio.',
  how: 'The chord is built from the scale chosen next to the magnet, starting from the note under the brush.',
  sourceCard: { title: 'Diatonic chords and arpeggios', origin: 'Tertian harmony (Rameau, Traité de l\'harmonie, 1722); arpeggiators (e.g. Roland Jupiter-8, 1981)', text: 'A chord is built by stacking scale steps: 1-3-5 means the note under the brush plus the notes two and four scale steps above, so the chord type (major, minor, diminished, or a maqam or gamelan colour) comes from your scale. With all twelve notes as the scale, fixed semitone shapes are used instead. In "one at a time" mode the notes take turns, one per beat-grid step (an arpeggio).' },
  params: [
    { id: 'chord', label: 'Chord', type: 'choice', default: 'triad', options: Object.entries(CHORDS).map(([value, c]) => ({ value, label: c.label })) },
    { id: 'mode', label: 'Play', type: 'choice', default: 'together', options: [{ value: 'together', label: 'All together' }, { value: 'arp', label: 'One at a time' }] },
    { id: 'pattern', label: 'Arpeggio order', type: 'choice', default: 'up', lab: true, options: [{ value: 'up', label: 'Up' }, { value: 'down', label: 'Down' }, { value: 'updown', label: 'Up and down' }] },
    { id: 'full', label: 'Rich sound (overtones)', type: 'bool', default: true, lab: true },
    size(2, 12), strength,
  ],
  tones(ctx, b, p) {
    const c = CHORDS[p.chord] || CHORDS.triad, bins = ctx.tuning.bins;
    if (!bins.length || ctx.tuning.scale === 'chromatic') return c.semis.map(s => Math.round(b) + s * BINS_PER_OCT / 12);
    const i = nearestIndex(bins, b);
    return c.steps.map(s => bins[i + s]).filter(x => x !== undefined);
  },
  previewPartials(e, p) {
    const c = CHORDS[p.chord] || CHORDS.triad;
    return (p.mode === 'arp' ? [0] : c.semis).map(s => ({ f: binFreq(e.bin) * Math.pow(2, s / 12), a: 0.7, pan: e.pan }));
  },
  onDown(e, ctx, p) { this.st = { f0: e.frame }; this.onMove(e, ctx, p); },
  onMove(e, ctx, p) {
    const st = this.st; if (!st) return;
    const stepLen = ctx.grid ? ctx.grid.stepFrames : FPS / 8;
    const stampFn = (f, b, rf, rb, o) => {
      let tones = this.tones(ctx, b, p);
      if (p.mode === 'arp' && tones.length) {
        const k = Math.floor((f - st.f0) / stepLen), n = tones.length;
        let idx = k % n;
        if (p.pattern === 'down') idx = n - 1 - idx;
        else if (p.pattern === 'updown') { const per = Math.max(1, 2 * n - 2), q = k % per; idx = q < n ? q : per - q; }
        tones = [tones[idx]];
      }
      for (const t of tones) {
        ctx.stamp(f, t, rf, rb, o);
        if (p.full) for (const [r, g] of [[2, 0.45], [3, 0.25]]) ctx.stamp(f, t + Math.log2(r) * BINS_PER_OCT, rf, rb, { ...o, strength: o.strength + ratioToDv(g) });
      }
    };
    const r = e.radius(p.size); r.rb = Math.min(r.rb, 1.2);
    stroke(ctx, e, st, { strength: p.strength, soft: 0.2, pan: e.pan }, r, stampFn);
  },
  onUp() { this.st = null; },
};

export default [pluck, gendy, chord];
