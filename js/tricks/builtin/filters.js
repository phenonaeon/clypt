// Filters and transforms. Each works on the selection (or the whole layer) through ctx.
import { icon } from '../../ui/icons.js';

const range = (id, label, min, max, step, def, extra = {}) => ({ id, label, type: 'range', min, max, step, default: def, ...extra });

// separable 3-pass box blur (≈ Gaussian) along one axis of a w×h region array
function blurAxis(A, w, h, r, alongTime) {
  if (r < 1) return;
  const n = alongTime ? w : h, m = alongTime ? h : w;
  const tmp = new Float32Array(n);
  for (let pass = 0; pass < 3; pass++) {
    for (let j = 0; j < m; j++) {
      const at = (i) => alongTime ? i * h + j : j * h + i;
      let acc = 0, cnt = 0;
      for (let i = -r; i <= r; i++) if (i >= 0 && i < n) { acc += A[at(i)]; cnt++; }
      for (let i = 0; i < n; i++) {
        tmp[i] = acc / cnt;
        const out = i - r, inn = i + r + 1;
        if (out >= 0) { acc -= A[at(out)]; cnt--; }
        if (inn < n) { acc += A[at(inn)]; cnt++; }
      }
      for (let i = 0; i < n; i++) A[at(i)] = tmp[i];
    }
  }
}

export const blurTime = {
  id: 'blur-time', name: 'Smear in time', kind: 'filter', menu: 'Blur', icon: icon('blur'),
  hint: 'Smears sounds so they melt into each other.',
  sourceCard: { title: 'Time blur', origin: 'CDP BLUR AVRG (Wishart, Audible Design, 1994)', text: 'Each bin\'s loudness track is low-passed with a 3-pass box filter (≈ Gaussian, σ ≈ r). Attacks soften and notes overlap: the spectrum is averaged over time.' },
  params: [range('r', 'How much', 1, 60, 1, 8, { big: 'A bit|Lots' })],
  apply(ctx, p) { ctx.mapRegion((A, w, h) => blurAxis(A, w, h, p.r | 0, true)); },
};
export const blurPitch = {
  id: 'blur-pitch', name: 'Smear in pitch', kind: 'filter', menu: 'Blur', icon: icon('blur'),
  hint: 'Smears notes up and down until they turn into a wash.',
  sourceCard: { title: 'Frequency blur', origin: 'CDP BLUR (spectral averaging across channels)', text: 'Averages loudness across neighbouring bins (radius r, about 11 cents per bin), turning clean partials into bands: a pitched sound becomes breath-like.' },
  params: [range('r', 'How much', 1, 60, 1, 6, { big: 'A bit|Lots' })],
  apply(ctx, p) { ctx.mapRegion((A, w, h) => blurAxis(A, w, h, p.r | 0, false)); },
};

export const freeze = {
  id: 'freeze', name: 'Freeze', kind: 'filter', menu: 'Time', icon: icon('blur'),
  hint: 'Grabs one moment and holds it, like pausing a sound.',
  sourceCard: { title: 'Spectral freeze', origin: 'CDP SPEC FREEZE; GRM Freeze', text: 'Copies the spectrum at the chosen point across the rest of the selection, so that instant sustains indefinitely. Mix crossfades in the dB domain with what was there.' },
  params: [range('where', 'Which moment', 0, 1, 0.01, 0.15, { big: 'Start|End' }), range('mix', 'Mix', 0, 1, 0.01, 1, { lab: true })],
  apply(ctx, p) {
    ctx.mapRegion((A, w, h) => {
      const k = Math.min(w - 1, Math.round(p.where * (w - 1)));
      for (let i = k + 1; i < w; i++) for (let j = 0; j < h; j++) A[i * h + j] = A[i * h + j] * (1 - p.mix) + A[k * h + j] * p.mix;
    });
  },
};

export const quantize = {
  id: 'quantize', name: 'Snap to scale', kind: 'filter', menu: 'Pitch', icon: icon('magnet'),
  hint: 'Pulls every sound onto the notes of the chosen scale, so it sounds in tune.',
  sourceCard: { title: 'Pitch quantise', origin: 'CDP QUANTISE (reads a text file of pitches); Scala .scl tunings', text: 'Every partial is moved to the nearest scale degree of the current tuning (any .scl file works). Loudness at a target bin is the maximum of what lands there. Strength crossfades with the original.' },
  params: [range('amount', 'How much', 0, 1, 0.01, 1, { big: 'A bit|Fully' })],
  apply(ctx, p) {
    const bins = ctx.tuning.bins;
    if (!bins.length) return;
    ctx.mapRegion((A, w, h, ch) => {
      const col = new Float32Array(h);
      for (let i = 0; i < w; i++) {
        col.fill(0);
        for (let j = 0; j < h; j++) {
          const v = A[i * h + j]; if (v <= 0) continue;
          const t = Math.round(ctx.snap(ctx.sel.b0 + j)) - ctx.sel.b0;
          if (t >= 0 && t < h && v > col[t]) col[t] = v;
        }
        for (let j = 0; j < h; j++) A[i * h + j] = A[i * h + j] * (1 - p.amount) + col[j] * p.amount;
      }
    });
  },
};

export const reverb = {
  id: 'reverb', name: 'Echo room', kind: 'filter', menu: 'Space', icon: icon('blur'),
  hint: 'Makes it sound like a big hall.',
  sourceCard: { title: 'Spectral reverb', origin: 'MetaSynth "blur one edge" trick; CDP REVERB (mix, decay, absorption, low-pass)', text: 'Exponential decay is linear in dB, and v is a dB scale, so each bin\'s tail falls by 1/(T₆₀·86 fps) per frame. Absorption makes high bins die sooner (T₆₀ scaled down towards the top, like air and soft walls). The tail runs past the selection.' },
  params: [range('t60', 'Room size (seconds)', 0.2, 10, 0.1, 2.5, { big: 'Small|Huge' }), range('damp', 'Absorption', 0, 0.95, 0.01, 0.5, { lab: true }), range('wet', 'Wet level', 0.05, 1, 0.01, 0.6, { lab: true })],
  apply(ctx, p) {
    const { sel, F, B } = ctx, wetDv = ctx.dsp.ratioToDv(p.wet), fps = ctx.dsp.FPS;
    for (const ch of ['L', 'R']) {
      const A = ctx.raw[ch];
      for (let b = sel.b0; b <= sel.b1; b++) {
        const t = p.t60 * (1 - p.damp * (b / B));
        const dec = 1 / (Math.max(0.05, t) * fps);
        let tail = 0, last = sel.f0;
        for (let f = sel.f0; f < F; f++) {
          const inside = f <= sel.f1 && ctx.has(f, b);
          if (inside) tail = Math.max(tail - dec, A[f * B + b]); else tail -= dec;
          if (tail <= 0) { if (f > sel.f1) break; continue; }
          const v = tail + wetDv;
          if (v > A[f * B + b]) A[f * B + b] = Math.min(1, v);
          last = f;
        }
        ctx.touch(sel.f0, last);
      }
    }
  },
};

export const echo = {
  id: 'echo', name: 'Echoes', kind: 'filter', menu: 'Space', icon: icon('blur'),
  hint: 'Repeats the sound, quieter each time.',
  sourceCard: { title: 'Spectral delay', origin: 'Tape echo; CDP MODIFY ECHO', text: 'Copies the selection n·delay later, each copy feedbackⁿ quieter (added in dB, then max-combined). With pitch drift each echo is also transposed, a spectral "shimmer".' },
  params: [range('delay', 'Gap (seconds)', 0.04, 1.5, 0.01, 0.3, { big: 'Short|Long' }), range('fb', 'Feedback', 0.1, 0.92, 0.01, 0.55, { lab: true }), range('drift', 'Pitch drift (semitones)', -12, 12, 0.5, 0, { lab: true })],
  apply(ctx, p) {
    const reg = ctx.region(), { sel, F, B } = ctx;
    const d = Math.max(1, Math.round(p.delay * ctx.dsp.FPS)), step = ctx.dsp.ratioToDv(p.fb), h = reg.h;
    for (let n = 1; n < 64; n++) {
      const dv = n * step; if (1 + dv <= 0.02) break;
      const off = n * d, bs = Math.round(n * ctx.dsp.semis(p.drift));
      if (sel.f0 + off >= F) break;
      for (let i = 0; i < reg.w; i++) {
        const f = sel.f0 + i + off; if (f >= F) break;
        for (let j = 0; j < h; j++) {
          if (!ctx.has(sel.f0 + i, sel.b0 + j)) continue;
          const b = sel.b0 + j + bs; if (b < 0 || b >= B) continue;
          for (const ch of ['L', 'R']) {
            const v = reg[ch][i * h + j] + dv, A = ctx.raw[ch], k = f * B + b;
            if (v > A[k]) A[k] = v;
          }
        }
      }
      ctx.touch(sel.f0 + off, Math.min(F - 1, sel.f1 + off));
    }
  },
};

export const shuffle = {
  id: 'shuffle', name: 'Shuffle grains', kind: 'filter', menu: 'Time', icon: icon('slice'), worker: true,
  hint: 'Chops the sound into tiny bits and mixes them up.',
  sourceCard: { title: 'Grain shuffle', origin: 'CDP SHUFFLE / Grain Mill; Bucephalus Bouncing Ball (Aphex Twin, 1997)', text: 'Cuts the selection into grains of g frames (11.6 ms each) and swaps a "chaos" fraction of them using a seeded random permutation, so the result is repeatable. Runs in a worker as an example of a heavy trick.' },
  params: [range('chaos', 'How mixed up', 0, 1, 0.01, 0.6, { big: 'Tidy|Chaos' }), range('grain', 'Grain size (frames)', 1, 40, 1, 5, { lab: true }), range('seed', 'Dice roll', 1, 999, 1, 7, { lab: true })],
  apply(ctx, p) {
    const rnd = ctx.dsp.rand(p.seed | 0);
    ctx.mapRegion((A, w, h, ch) => {
      const g = Math.max(1, p.grain | 0), n = Math.floor(w / g);
      const order = Array.from({ length: n }, (_, i) => i);
      const r2 = ctx.dsp.rand((p.seed | 0) + 1);
      for (let i = n - 1; i > 0; i--) { if (r2() > p.chaos) continue; const j = Math.floor(r2() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      const src = A.slice();
      for (let i = 0; i < n; i++) A.set(src.subarray(order[i] * g * h, (order[i] + 1) * g * h), i * g * h);
      void rnd; void ch;
    });
  },
};

export const contrast = {
  id: 'contrast', name: 'Clean up', kind: 'filter', menu: 'Loudness', icon: icon('blur'),
  hint: 'Removes the quiet fuzz and keeps the strong sounds.',
  sourceCard: { title: 'Spectral gate / contrast', origin: 'GRM Tools Contrast; spectral noise gates', text: 'Cells below the threshold are attenuated (gate); cells above are expanded around it by the contrast factor. Because v is in dB, this is a per-bin downward/upward expander.' },
  params: [range('th', 'How much to remove', 0, 0.9, 0.01, 0.35, { big: 'A bit|Lots' }), range('c', 'Contrast', 0.5, 3, 0.05, 1.4, { lab: true }), range('gate', 'Gate depth', 0, 1, 0.01, 1, { lab: true })],
  apply(ctx, p) { ctx.mapRegion((A) => { for (let k = 0; k < A.length; k++) { const v = A[k]; A[k] = v < p.th ? v * (1 - p.gate) : p.th + (v - p.th) * p.c; } }); },
};

export const freqShift = {
  id: 'freq-shift', name: 'Bend overtones', kind: 'filter', menu: 'Pitch', icon: icon('harmonic'),
  hint: 'Slides every partial by the same number of Hz, which makes things sound metallic.',
  sourceCard: { title: 'Frequency shift', origin: 'GRM Tools Shift; Bode frequency shifter', text: 'Adds a constant Δ Hz to every partial (f → f + Δ). Unlike transposition (f → k·f), the harmonic ratios break, so instruments turn bell-like or robotic. Not the same as pitch shift.' },
  params: [range('hz', 'Shift (Hz)', -1500, 1500, 5, 180, { big: 'Down|Up' })],
  apply(ctx, p) {
    const { sel, B } = ctx, reg = ctx.region(), h = reg.h;
    ctx.clearSelection();
    for (let i = 0; i < reg.w; i++) for (let j = 0; j < h; j++) {
      const b = sel.b0 + j; if (!ctx.has(sel.f0 + i, b)) continue;
      const f2 = ctx.dsp.binFreq(b) + p.hz; if (f2 < 28) continue;
      const nb = Math.round(ctx.dsp.freqBin(f2)); if (nb < 0 || nb >= B) continue;
      for (const ch of ['L', 'R']) { const v = reg[ch][i * h + j], A = ctx.raw[ch], k = (sel.f0 + i) * B + nb; if (v > A[k]) A[k] = v; }
    }
    ctx.touch(sel.f0, sel.f1);
  },
};

export const warp = {
  id: 'warp', name: 'Warp', kind: 'filter', menu: 'Pitch', icon: icon('harmonic'),
  hint: 'Squeezes the low notes and stretches the high ones (or the other way round).',
  sourceCard: { title: 'Spectral warp', origin: 'GRM Tools Warp; frequency-axis remapping', text: 'Remaps position u ∈ [0,1] across the selected pitch range by u → u^γ. γ < 1 spreads the lows upward; γ > 1 crowds everything down. Harmonic spacing changes non-uniformly.' },
  params: [range('gamma', 'Warp', 0.4, 2.5, 0.01, 0.7, { big: 'Spread|Squash' })],
  apply(ctx, p) {
    ctx.mapRegion((A, w, h) => {
      const col = new Float32Array(h);
      for (let i = 0; i < w; i++) {
        col.fill(0);
        for (let j = 0; j < h; j++) { const v = A[i * h + j]; if (!v) continue; const t = Math.round(Math.pow(j / Math.max(1, h - 1), p.gamma) * (h - 1)); if (v > col[t]) col[t] = v; }
        A.set(col, i * h);
      }
    });
  },
};

export const lofi = {
  id: 'lofi', name: 'Old computer', kind: 'filter', menu: 'Colour', icon: icon('rect'),
  hint: 'Makes it crunchy, like a 1980s home computer.',
  sourceCard: { title: 'Spectral lo-fi', origin: 'RAM Music Machine (ZX Spectrum, 1985); Casio FZ-20M; low-bit sampling', text: 'Three reductions: pitch resolution (bins held in groups), loudness resolution (quantised to n steps in dB) and time resolution (frames held), the spectral analogues of sample-rate and bit-depth reduction.' },
  params: [range('amount', 'How crunchy', 0, 1, 0.01, 0.5, { big: 'A bit|Very' }), range('steps', 'Loudness steps', 2, 32, 1, 0, { lab: true })],
  apply(ctx, p) {
    const gb = Math.max(1, Math.round(1 + p.amount * 24)), steps = p.steps || Math.round(16 - p.amount * 13), gt = Math.max(1, Math.round(1 + p.amount * 5));
    ctx.mapRegion((A, w, h) => {
      for (let i = 0; i < w; i += gt) {
        for (let j = 0; j < h; j += gb) {
          let m = 0;
          for (let x = i; x < Math.min(w, i + gt); x++) for (let y = j; y < Math.min(h, j + gb); y++) m = Math.max(m, A[x * h + y]);
          m = Math.round(m * steps) / steps;
          for (let x = i; x < Math.min(w, i + gt); x++) for (let y = j; y < Math.min(h, j + gb); y++) A[x * h + y] = y === j ? m : 0;
        }
      }
    });
  },
};

export const imprint = {
  id: 'imprint', name: 'Imprint', kind: 'filter', menu: 'Colour', icon: icon('leaf'),
  hint: 'Gives this sound the shape of another layer, like making a drum loop speak.',
  sourceCard: { title: 'Spectral imprint (cross-synthesis)', origin: 'MetaSynth Spectrum Synth (hi-hat loop "plays" the voice); vocoder', text: 'For each frame, the source layer\'s spectral envelope is smoothed across bins, normalised to its peak, and applied to this layer as a dB-domain multiply: v′ = v + depth·(e − 1). The target keeps its fine detail and takes on the source\'s shape and rhythm.' },
  params: [
    { id: 'source', label: 'Shape from layer', type: 'layer', default: '' },
    range('depth', 'How much', 0, 1, 0.01, 0.8, { big: 'A bit|Fully' }),
    range('smooth', 'Envelope smoothing (bins)', 1, 60, 1, 14, { lab: true }),
  ],
  apply(ctx, p) {
    const src = ctx.layer(p.source);
    if (!src) return;
    const { sel, B } = ctx;
    ctx.mapRegion((A, w, h) => {
      const env = new Float32Array(B);
      for (let i = 0; i < w; i++) {
        const f = sel.f0 + i, o = f * B;
        for (let b = 0; b < B; b++) env[b] = Math.max(src.L[o + b], src.R[o + b]);
        blurAxis(env, 1, B, p.smooth | 0, false);
        let m = 0; for (let b = 0; b < B; b++) m = Math.max(m, env[b]);
        for (let j = 0; j < h; j++) {
          const e = m > 0 ? env[sel.b0 + j] / m : 0;
          A[i * h + j] = A[i * h + j] + p.depth * (e - 1);
        }
      }
    });
  },
};

export const gain = {
  id: 'gain', name: 'Louder / quieter', kind: 'filter', menu: 'Loudness', icon: icon('blur'),
  hint: 'Turns the selected sound up or down.',
  sourceCard: { title: 'Gain', origin: 'Every editor', text: 'Adds dB/60 to v (v is a 60 dB scale), so +6 dB doubles amplitude. Cells pushed below 0 become silent.' },
  params: [range('db', 'Change (dB)', -30, 12, 0.5, -6, { big: 'Quieter|Louder' })],
  apply(ctx, p) { const dv = p.db / 60; ctx.mapRegion((A) => { for (let k = 0; k < A.length; k++) if (A[k] > 0) A[k] = A[k] + dv; }); },
};

export const fade = {
  id: 'fade', name: 'Fade', kind: 'filter', menu: 'Loudness', icon: icon('blur'),
  hint: 'Makes the sound come in or go away slowly.',
  sourceCard: { title: 'Fade', origin: 'Every editor', text: 'Applies a linear amplitude ramp across the selection (converted to dB per frame): fade-in, fade-out, or both.' },
  params: [{ id: 'shape', label: 'Which way', type: 'choice', default: 'out', options: [{ value: 'in', label: 'Fade in' }, { value: 'out', label: 'Fade out' }, { value: 'both', label: 'In and out' }] }],
  apply(ctx, p) {
    ctx.mapRegion((A, w, h) => {
      for (let i = 0; i < w; i++) {
        const t = w > 1 ? i / (w - 1) : 1;
        const g = p.shape === 'in' ? t : p.shape === 'out' ? 1 - t : 1 - Math.abs(2 * t - 1);
        const dv = ctx.dsp.ratioToDv(g);
        for (let j = 0; j < h; j++) if (A[i * h + j] > 0) A[i * h + j] += dv;
      }
    });
  },
};

// ---- transforms -------------------------------------------------------------------------
export const stretch = {
  id: 'stretch', name: 'Stretch time', kind: 'filter', menu: 'Transform', icon: icon('move'),
  hint: 'Makes the sound slower or faster without changing how high it is.',
  sourceCard: { title: 'Time stretch', origin: 'Casio FZ-20M time-stretch; phase-vocoder stretching (Dolson, 1986)', text: 'In the spectral domain stretching is resampling along the time axis only (linear interpolation between frames); every partial keeps its frequency, so pitch is untouched. Output starts at the selection start and may run past it.' },
  params: [range('k', 'Stretch', 0.25, 4, 0.01, 2, { big: 'Faster|Slower' })],
  apply(ctx, p) {
    const reg = ctx.region(), { sel, F, B } = ctx, h = reg.h;
    ctx.clearSelection();
    const nw = Math.max(1, Math.round(reg.w * p.k));
    for (let i = 0; i < nw; i++) {
      const f = sel.f0 + i; if (f >= F) break;
      const x = Math.min(reg.w - 1, i / p.k), i0 = Math.floor(x), i1 = Math.min(reg.w - 1, i0 + 1), t = x - i0;
      for (let j = 0; j < h; j++) {
        for (const ch of ['L', 'R']) {
          const v = reg[ch][i0 * h + j] * (1 - t) + reg[ch][i1 * h + j] * t, A = ctx.raw[ch], k = f * B + sel.b0 + j;
          if (v > A[k]) A[k] = v;
        }
      }
    }
    ctx.touch(sel.f0, Math.min(F - 1, sel.f0 + Math.max(reg.w, nw)));
  },
};

export const transpose = {
  id: 'transpose', name: 'Shift pitch', kind: 'filter', menu: 'Transform', icon: icon('up'),
  hint: 'Moves the sound higher or lower.',
  sourceCard: { title: 'Transpose', origin: 'Cool Edit / CDP REPITCH', text: 'A vertical shift on the log axis: n semitones = n × 8.98 bins. Ratios between partials are kept, so timbre survives (unlike Bend overtones). Each partial lands on the nearest bin, within ±5.6 cents.' },
  params: [range('semis', 'Semitones', -24, 24, 0.1, 7, { big: 'Lower|Higher' })],
  apply(ctx, p) {
    const reg = ctx.region(), { sel, B } = ctx, h = reg.h, d = ctx.dsp.semis(p.semis);
    ctx.clearSelection();
    for (let i = 0; i < reg.w; i++) {
      const f = sel.f0 + i;
      for (let j = 0; j < h; j++) {
        if (!ctx.has(f, sel.b0 + j)) continue;
        // each cell is one sinusoid, so a transposed cell lands on the nearest bin (±5.6 cents)
        const nb = Math.round(sel.b0 + j + d);
        if (nb < 0 || nb >= B) continue;
        for (const ch of ['L', 'R']) {
          const v = reg[ch][i * h + j]; if (!v) continue;
          const A = ctx.raw[ch], k = f * B + nb;
          if (v > A[k]) A[k] = v;
        }
      }
    }
    ctx.touch(sel.f0, sel.f1);
  },
};

export const flipTime = {
  id: 'flip-time', name: 'Play backwards', kind: 'filter', menu: 'Transform', icon: icon('loop'),
  hint: 'Turns the sound around so it plays in reverse.',
  sourceCard: { title: 'Reverse', origin: 'Tape reversal; Cool Edit', text: 'Mirrors the selection along time. Partials keep their pitch; attacks become swells.' },
  params: [],
  apply(ctx) { ctx.mapRegion((A, w, h) => { const s = A.slice(); for (let i = 0; i < w; i++) A.set(s.subarray((w - 1 - i) * h, (w - i) * h), i * h); }); },
};
export const flipPitch = {
  id: 'flip-pitch', name: 'Upside down', kind: 'filter', menu: 'Transform', icon: icon('down'),
  hint: 'Turns the sound upside down: high becomes low.',
  sourceCard: { title: 'Spectral inversion', origin: 'Ring-mod inversion; MetaSynth image flip', text: 'Mirrors the selection on the log-pitch axis, so intervals invert: a rising major third becomes a falling one. Harmonic stacks become "undertone" series.' },
  params: [],
  apply(ctx) { ctx.mapRegion((A, w, h) => { for (let i = 0; i < w; i++) { const o = i * h; for (let j = 0; j < h >> 1; j++) { const t = A[o + j]; A[o + j] = A[o + h - 1 - j]; A[o + h - 1 - j] = t; } } }); },
};

export default [blurTime, blurPitch, freeze, shuffle, quantize, freqShift, warp, reverb, echo, contrast, gain, fade, lofi, imprint, stretch, transpose, flipTime, flipPitch];
