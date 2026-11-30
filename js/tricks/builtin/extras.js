// Analysers (look, don't touch) and generators (make new sound in the selection).
import { icon } from '../../ui/icons.js';
import { compileFormula } from './brushes.js';

export const pitchLine = {
  id: 'pitch-line', name: 'Show the tune', kind: 'analyser', menu: 'Look', icon: icon('look'),
  hint: 'Draws a line along the main note, so you can see the melody.',
  sourceCard: { title: 'Pitch tracking', origin: 'Praat pitch analysis; harmonic product spectrum (Schroeder, 1968)', text: 'For each frame, every candidate fundamental is scored by summing loudness at its first five harmonics (log₂(h)·107.7 bins above it). The best candidate above a voicing threshold is drawn as an ink line. Analysers never change the sound.' },
  params: [{ id: 'th', label: 'Voicing threshold', type: 'range', min: 0.05, max: 0.9, step: 0.01, default: 0.3 }],
  apply(ctx, p) {
    const { sel, B } = ctx, BPO = ctx.dsp.BINS_PER_OCT, pts = [];
    const H = [0, 1, Math.log2(3), 2, Math.log2(5)].map(x => Math.round(x * BPO));
    for (let f = sel.f0; f <= sel.f1; f++) {
      let best = -1, bs = 0;
      for (let b = sel.b0; b <= Math.min(sel.b1, B - 1 - H[4]); b++) {
        let s = 0;
        for (const o of H) s += Math.max(ctx.get('L', f, b + o), ctx.get('R', f, b + o));
        if (s > bs) { bs = s; best = b; }
      }
      pts.push(bs / 5 >= p.th ? { frame: f, bin: best } : null);
    }
    ctx.overlay({ type: 'polyline', points: pts, color: '#1F2826' });
  },
};

export const hits = {
  id: 'hits', name: 'Show the hits', kind: 'analyser', menu: 'Look', icon: icon('slice'),
  hint: 'Marks every drum hit or note start.',
  sourceCard: { title: 'Onset detection', origin: 'ReCycle; Bello et al., "A tutorial on onset detection" (2005)', text: 'Half-wave-rectified spectral flux, normalised, with a moving-median adaptive threshold and peak picking (min gap 46 ms).' },
  params: [{ id: 'sensitivity', label: 'Find more hits', type: 'range', min: 0, max: 1, step: 0.01, default: 0.5 }],
  apply(ctx, p) {
    const on = ctx.dsp.onsets(ctx.raw, ctx.F, ctx.sel.f0, ctx.sel.f1, p.sensitivity, ctx.sel.b0, ctx.sel.b1);
    ctx.overlay({ type: 'marks', frames: on, b0: ctx.sel.b0, b1: ctx.sel.b1, color: '#FF4F8B' });
  },
};

export const rain = {
  id: 'rain', name: 'Rain', kind: 'generator', menu: 'Make', icon: icon('rain'),
  hint: 'Fills the selection with little raindrop notes.',
  sourceCard: { title: 'Stochastic rain', origin: 'Xenakis stochastic clouds; granular synthesis', text: 'A Poisson process of short decaying tones, uniformly spread over the selected time and log-pitch range (or snapped to the current scale when Snap is on). Seeded, so the same dice roll gives the same rain.' },
  params: [{ id: 'amount', label: 'How many drops', type: 'range', min: 1, max: 60, step: 1, default: 14, big: 'Drizzle|Storm' },
    { id: 'seed', label: 'Dice roll', type: 'range', min: 1, max: 999, step: 1, default: 3, lab: true }],
  apply(ctx, p) {
    const { sel } = ctx, rnd = ctx.dsp.rand(p.seed | 0);
    const secs = (sel.f1 - sel.f0 + 1) / ctx.dsp.FPS, n = Math.round(p.amount * secs);
    for (let i = 0; i < n; i++) {
      const f = sel.f0 + rnd() * (sel.f1 - sel.f0);
      let b = sel.b0 + rnd() * (sel.b1 - sel.b0);
      if (ctx.tuning.snap) b = ctx.snap(b);
      const len = 4 + rnd() * 18, pan = rnd() * 2 - 1, s = 0.55 + rnd() * 0.4;
      for (let k = 0; k < len; k++) ctx.stamp(f + k, b, 0.6, 0.7, { strength: s - (k / len) * 0.5, pan, soft: 0, limit: true });
    }
  },
};

export const formulaFill = {
  id: 'formula-fill', name: 'Formula fill', kind: 'generator', menu: 'Make', icon: icon('formula'), lab: true,
  hint: 'Fills the selection with a maths expression.',
  sourceCard: { title: 'Formula fill', origin: 'SuperCollider / PlayerPro code synths', text: 'amp = f(t, f, n, b, x, y), with x, y ∈ [0,1] across the selection. Written where the result is louder than what is there.' },
  params: [{ id: 'code', label: 'amp(t, f, n, b, x, y) =', type: 'code', default: '0.8 * exp(-3*x) * ([0, 4, 7].includes(round(n) % 12) && abs(n - round(n)) < 0.06 ? 1 : 0)' }],
  apply(ctx, p) {
    const fn = compileFormula(p.code), { sel } = ctx;
    for (let f = sel.f0; f <= sel.f1; f++) for (let b = sel.b0; b <= sel.b1; b++) {
      if (!ctx.has(f, b)) continue;
      const hz = ctx.dsp.binFreq(b);
      const v = fn(f / ctx.dsp.FPS, hz, ctx.dsp.freqToMidi(hz), b, (f - sel.f0) / Math.max(1, sel.f1 - sel.f0), (b - sel.b0) / Math.max(1, sel.b1 - sel.b0));
      if (v > ctx.get('L', f, b)) ctx.set('L', f, b, v);
      if (v > ctx.get('R', f, b)) ctx.set('R', f, b, v);
    }
  },
};

export default [pitchLine, hits, rain, formulaFill];
