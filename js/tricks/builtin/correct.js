// Correction tricks: move hits onto the beat grid, and pull pitch onto the scale.
import { icon } from '../../ui/icons.js';

/** Harmonic-sum pitch estimate for one frame: returns { bin, score } (score 0..1). */
export function framePitch(ctx, f, b0, b1) {
  const BPO = ctx.dsp.BINS_PER_OCT, H = [0, BPO, Math.log2(3) * BPO, 2 * BPO, Math.log2(5) * BPO].map(Math.round);
  const W = [1, 0.8, 0.6, 0.5, 0.4];
  let best = -1, bs = 0;
  for (let b = b0; b <= Math.min(b1, ctx.B - 1 - H[4]); b++) {
    const base = Math.max(ctx.get('L', f, b), ctx.get('R', f, b));
    if (base < 0.15) continue; // the fundamental must be present
    let s = 0;
    for (let k = 0; k < 5; k++) s += W[k] * Math.max(ctx.get('L', f, b + H[k]), ctx.get('R', f, b + H[k]));
    if (s > bs) { bs = s; best = b; }
  }
  return { bin: best, score: bs / 3.3 };
}

export const fixTiming = {
  id: 'fix-timing', name: 'Fix the timing', kind: 'filter', menu: 'Time', icon: icon('beat'),
  hint: 'Finds each hit (a clap, a drum, a note) and moves it onto the nearest beat.',
  how: 'Select the part to fix, or leave nothing selected to fix the whole layer. The beat grid comes from the last rhythm you put in.',
  sourceCard: { title: 'Rhythmic quantisation of audio', origin: 'ReCycle-style slicing + MPC/DAW quantise', text: 'Onsets are found by spectral flux; each slice (from one onset to the next) is shifted so its onset lands on the nearest grid step, scaled by Amount (100% = hard quantise, 50% = halfway, which keeps some feel). Later slices overwrite the tails of earlier ones, like a choke group, so nothing doubles up.' },
  params: [
    { id: 'amount', label: 'How much', type: 'range', min: 0, max: 1, step: 0.01, default: 1, big: 'Loose|Tight' },
    { id: 'sensitivity', label: 'Find more hits', type: 'range', min: 0, max: 1, step: 0.01, default: 0.5, lab: true },
  ],
  apply(ctx, p) {
    const g = ctx.grid, sel = ctx.sel, B = ctx.B;
    if (!g) return;
    const on = ctx.dsp.onsets(ctx.raw, ctx.F, sel.f0, sel.f1, p.sensitivity, sel.b0, sel.b1);
    if (!on.length) return;
    const reg = ctx.region(), h = reg.h;
    for (let f = on[0]; f <= sel.f1; f++) for (const A of [ctx.raw.L, ctx.raw.R]) A.fill(0, f * B + sel.b0, f * B + sel.b1 + 1);
    let lo = on[0], hi = sel.f1;
    on.forEach((o, i) => {
      const end = i + 1 < on.length ? on[i + 1] : sel.f1 + 1;
      const shift = Math.round((ctx.snapTime(o) - o) * p.amount);
      for (let f = o; f < end; f++) {
        const t = f + shift; if (t < 0 || t >= ctx.F) continue;
        lo = Math.min(lo, t); hi = Math.max(hi, t);
        const ri = (f - sel.f0) * h;
        for (const ch of ['L', 'R']) ctx.raw[ch].set(reg[ch].subarray(ri, ri + h), t * B + sel.b0);
      }
    });
    ctx.touch(lo, hi);
  },
};

export const fixPitch = {
  id: 'fix-pitch', name: 'Fix the pitch', kind: 'filter', menu: 'Pitch', icon: icon('magnet'),
  hint: 'Pulls a voice or a melody onto the notes of your key and scale. Turn it all the way up for the robot sound.',
  how: 'Choose the key with the key slider and the scale next to the magnet first. Works best on one voice or one instrument at a time.',
  sourceCard: { title: 'Pitch correction (spectral auto-tune)', origin: 'Antares Auto-Tune (Hildebrand, 1997); harmonic-sum pitch tracking (Hermes, 1988)', text: 'Each frame\'s fundamental is estimated by a weighted harmonic sum over the log grid. The whole frame is then shifted on the log axis by the distance to the nearest scale degree, so every partial moves by the same ratio and the timbre is kept. Retune speed smooths that correction over time: 0 snaps instantly (the robotic "hard tune"), higher values let slides and vibrato through.' },
  params: [
    { id: 'amount', label: 'How much', type: 'range', min: 0, max: 1, step: 0.01, default: 0.9, big: 'Natural|Robot' },
    { id: 'speed', label: 'Retune speed (frames)', type: 'range', min: 0, max: 30, step: 1, default: 4, lab: true },
    { id: 'th', label: 'Voicing threshold', type: 'range', min: 0.05, max: 1, step: 0.01, default: 0.35, lab: true },
  ],
  apply(ctx, p) {
    const bins = ctx.tuning.bins, sel = ctx.sel, B = ctx.B;
    if (!bins.length) return;
    const robot = p.amount >= 0.97 ? 0 : p.speed;
    const alpha = 1 / (1 + robot);
    let d = 0;
    const col = new Float32Array(B);
    for (let f = sel.f0; f <= sel.f1; f++) {
      const { bin, score } = framePitch(ctx, f, sel.b0, sel.b1);
      if (bin >= 0 && score >= p.th) d += ((ctx.snap(bin) - bin) - d) * alpha;
      else d *= 0.8;
      const shift = Math.round(d * Math.min(1, p.amount / 0.97));
      if (!shift) continue;
      for (const A of [ctx.raw.L, ctx.raw.R]) {
        const o = f * B;
        col.set(A.subarray(o, o + B));
        for (let b = sel.b0; b <= sel.b1; b++) A[o + b] = 0;
        for (let b = sel.b0; b <= sel.b1; b++) { const nb = b + shift; if (nb >= 0 && nb < B && col[b] > A[o + nb]) A[o + nb] = col[b]; }
      }
      ctx.touch(f, f);
    }
  },
};

export default [fixTiming, fixPitch];
