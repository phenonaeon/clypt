// Making and reshaping tricks: endless glide, drone, phase game, ring modulator, morph,
// super-stretch. Each works on the selection (or the whole layer) through ctx.
import { icon } from '../../ui/icons.js';

const range = (id, label, min, max, step, def, extra = {}) => ({ id, label, type: 'range', min, max, step, default: def, ...extra });

/** Write v into a cell where it is louder (max-combine), with a pan. */
function put(ctx, f, b, v, pan = 0) {
  if (v <= 0) return;
  const bi = Math.round(b); if (f < 0 || f >= ctx.F || bi < 0 || bi >= ctx.B) return;
  const [dl, dr] = ctx.dsp.panDv(pan), k = f * ctx.B + bi;
  const l = Math.min(1, v + dl), r = Math.min(1, v + dr);
  if (l > ctx.raw.L[k]) ctx.raw.L[k] = l;
  if (r > ctx.raw.R[k]) ctx.raw.R[k] = r;
}

export const glide = {
  id: 'endless-glide', name: 'Endless glide', kind: 'generator', menu: 'Make', icon: icon('glide'),
  hint: 'A sound that seems to rise (or fall) forever and never arrives.',
  how: 'Select a stretch of time (and, if you like, a pitch range). Without a selection it fills the whole picture.',
  sourceCard: { title: 'Shepard tones and the Risset glissando', origin: 'Shepard, "Circularity in judgments of relative pitch" (JASA, 1964); Risset\'s continuous glissando (1968)', text: 'Tones an octave apart all move together on the log axis; a fixed bell-shaped loudness curve (raised cosine across the pitch range) fades each one in at the bottom and out at the top. Pitch class keeps moving while the overall spectrum never changes, so the ear hears endless motion. "Steps" moves a semitone at a time (Shepard\'s scale); "Glide" moves continuously (Risset).' },
  params: [
    range('cycle', 'Seconds per octave', 1, 30, 0.5, 6, { big: 'Fast|Slow' }),
    { id: 'dir', label: 'Direction', type: 'choice', default: 'up', options: [{ value: 'up', label: 'Up' }, { value: 'down', label: 'Down' }] },
    { id: 'style', label: 'Style', type: 'choice', default: 'glide', options: [{ value: 'glide', label: 'Glide' }, { value: 'steps', label: 'Steps' }] },
    range('strength', 'Loudness', 0.3, 1, 0.01, 0.8, { lab: true }),
    range('pan', 'Pan', -1, 1, 0.05, 0, { lab: true }),
  ],
  apply(ctx, p) {
    const { sel, dsp } = ctx, BPO = dsp.BINS_PER_OCT;
    const lo = ctx.hasSelection ? sel.b0 : Math.round(dsp.freqBin(40)), hi = ctx.hasSelection ? sel.b1 : Math.round(dsp.freqBin(10000));
    const nOct = Math.max(2, Math.floor((hi - lo) / BPO)), span = nOct * BPO;
    const sign = p.dir === 'down' ? -1 : 1, stepLen = p.cycle / 12;
    for (let f = sel.f0; f <= sel.f1; f++) {
      let t = (f - sel.f0) / dsp.FPS;
      if (p.style === 'steps') t = Math.floor(t / stepLen) * stepLen;
      const phase = (((sign * t / p.cycle) % 1) + 1) % 1;
      for (let k = 0; k < nOct; k++) {
        const pos = (phase + k) / nOct, b = lo + pos * span;
        const env = 0.5 - 0.5 * Math.cos(2 * Math.PI * pos);
        if (env < 0.01) continue;
        put(ctx, f, b, p.strength + dsp.ratioToDv(env), p.pan);
      }
    }
    ctx.touch(sel.f0, sel.f1);
  },
};

export const drone = {
  id: 'drone', name: 'Drone from the key', kind: 'generator', menu: 'Make', icon: icon('drone'),
  hint: 'A buzzing tanpura drone on your key note, plucked over and over.',
  how: 'Set the key with the key slider first. It fills the selected time, or the whole picture.',
  sourceCard: { title: 'Tanpura drone', origin: 'Raman, "On some Indian stringed instruments" (Proc. IACS, 1921): the curved jawari bridge', text: 'Four strings are plucked in turn, Pa (or Ma, or Ni) · Sa · Sa · low Sa, with the Sa on your tonic. Each pluck is a harmonic string tone with a slow decay. Raman showed that the flat curved bridge makes the string graze it, which pushes energy into high harmonics: here a resonance moves up through the harmonics after each pluck and settles back, which is the tanpura\'s shimmering "jivari" buzz.' },
  params: [
    range('cycle', 'Seconds per round', 1.5, 8, 0.1, 3.2, { big: 'Quick|Slow' }),
    { id: 'first', label: 'First string', type: 'choice', default: 'pa', options: [{ value: 'pa', label: 'Pa (fifth)' }, { value: 'ma', label: 'Ma (fourth)' }, { value: 'ni', label: 'Ni (seventh)' }] },
    range('octave', 'Octave', -2, 1, 1, 0, { lab: true }),
    range('buzz', 'Buzz', 0, 1, 0.01, 0.7, { lab: true }),
    range('strength', 'Loudness', 0.3, 1, 0.01, 0.75, { lab: true }),
  ],
  apply(ctx, p) {
    const { sel, dsp } = ctx, fps = dsp.FPS;
    let sa = (ctx.tuning.root ?? 60) % 12 + 48 + 12 * p.octave;   // Sa around C3–B3
    const first = { pa: -5, ma: -7, ni: -1 }[p.first] ?? -5;
    const strings = [sa + first, sa, sa, sa - 12];
    const gap = p.cycle / 4, ring = p.cycle * 1.6, decay = 60 / (ring * 1.2); // dB per second
    let n = 0;
    for (let t = 0; ; t += gap, n++) {
      const fStart = sel.f0 + Math.round(t * fps);
      if (fStart > sel.f1) break;
      const f0 = dsp.midiToFreq(strings[n % 4]), pan = [-0.25, 0.1, 0.25, -0.1][n % 4];
      for (let h = 1; h * f0 < 9000 && h <= 40; h++) {
        const bin = dsp.freqBin(h * f0), lh = Math.log2(h);
        for (let k = 0; ; k++) {
          const f = fStart + k; if (f > sel.f1 || f >= ctx.F) break;
          const s = k / fps;
          const centre = 1 + 3.2 * Math.min(1, s / 1.2) * Math.exp(-s / (ring * 0.7)); // octaves above f0
          const buzz = p.buzz * 14 * Math.exp(-0.5 * ((lh - centre) / 0.55) ** 2);
          const db = -4 * lh - decay * s * (1 + 0.15 * lh) + buzz - 10;
          const v = p.strength + db / dsp.DB_RANGE;
          if (v < 0.02) break;
          put(ctx, f, bin, v, pan);
        }
      }
    }
    ctx.touch(sel.f0, sel.f1);
  },
};

export const phase = {
  id: 'phase-game', name: 'Phase game', kind: 'filter', menu: 'Time', icon: icon('phase'),
  hint: 'Plays your pattern twice at once. One copy goes a tiny bit faster, so they slowly drift apart and back together.',
  how: 'Select a short pattern (a bar or so). The copies play from there to the end of the picture, one on the left and one on the right.',
  sourceCard: { title: 'Phasing', origin: 'Steve Reich, "It\'s Gonna Rain" (1965) and "Piano Phase" (1967)', text: 'The selection is repeated, panned left, at its own length. A second copy, panned right, repeats with its period shortened by the drift percentage, so the two patterns slide against each other through every offset and come back into unison after 1/drift repeats. Pitch is untouched: only the spacing in time changes.' },
  params: [
    range('drift', 'Drift (%)', 0.25, 8, 0.25, 2, { big: 'Slow|Fast' }),
    range('repeats', 'How many repeats', 2, 64, 1, 24, { lab: true }),
    range('width', 'Stereo spread', 0, 1, 0.05, 0.7, { lab: true }),
  ],
  apply(ctx, p) {
    const reg = ctx.region(), { sel, F, B } = ctx, { w, h } = reg;
    if (w < 4) return;
    ctx.clearSelection();
    const [al, ar] = ctx.dsp.panDv(-p.width), [bl, br] = ctx.dsp.panDv(p.width);
    const pb = w * (1 - p.drift / 100), end = Math.min(F - 1, sel.f0 + Math.round(p.repeats * w) - 1);
    const write = (f, i, dl, dr) => {
      const o = f * B + sel.b0, ri = i * h;
      for (let j = 0; j < h; j++) {
        const l = reg.L[ri + j] + dl, r = reg.R[ri + j] + dr;
        if (l > ctx.raw.L[o + j]) ctx.raw.L[o + j] = Math.min(1, l);
        if (r > ctx.raw.R[o + j]) ctx.raw.R[o + j] = Math.min(1, r);
      }
    };
    for (let f = sel.f0; f <= end; f++) {
      const x = f - sel.f0;
      write(f, x % w, al, ar);
      const k = Math.floor(x / pb), within = x - k * pb;          // copy B: same frames, shorter period
      if (k < p.repeats / (1 - p.drift / 100)) write(f, Math.min(w - 1, Math.floor(within / (1 - p.drift / 100))), bl, br);
    }
    ctx.touch(sel.f0, end);
  },
};

export const ringMod = {
  id: 'ring-mod', name: 'Ring modulator', kind: 'filter', menu: 'Pitch', icon: icon('ring'),
  hint: 'Turns notes into clangy bells and robot voices.',
  sourceCard: { title: 'Ring modulation', origin: 'Sum and difference tones (cos a·cos b = ½cos(a−b) + ½cos(a+b)); Stockhausen, "Mixtur" (1964)', text: 'Multiplying a sound by a sine carrier at fc replaces every partial at f with two partials at f + fc and |f − fc|, each at half the amplitude (−6 dB). Harmonic spectra become inharmonic, hence the bell and Dalek sounds. Sidebands that land in the same bin add in power. "Follow the key" sets fc to the tonic.' },
  params: [
    range('fc', 'Carrier (Hz)', 20, 2000, 1, 220, { big: 'Low|High' }),
    { id: 'key', label: 'Follow the key', type: 'bool', default: false },
    range('mix', 'Mix', 0, 1, 0.01, 1, { lab: true }),
  ],
  apply(ctx, p) {
    const { sel, B, dsp } = ctx, fc = p.key && ctx.tuning.tonicHz ? ctx.tuning.tonicHz : p.fc;
    const sum = new Int16Array(B), dif = new Int16Array(B);
    for (let b = 0; b < B; b++) {
      const f = dsp.binFreq(b), s = Math.round(dsp.freqBin(f + fc)), d = Math.abs(f - fc);
      sum[b] = s < B ? s : -1;
      dif[b] = d >= 27.5 ? Math.round(dsp.freqBin(d)) : -1;
    }
    const pw = new Float64Array(B);
    for (let f = sel.f0; f <= sel.f1; f++) {
      const o = f * B;
      for (const A of [ctx.raw.L, ctx.raw.R]) {
        pw.fill(0);
        for (let b = sel.b0; b <= sel.b1; b++) {
          if (!ctx.has(f, b)) continue;
          const a = dsp.vToAmp(A[o + b]); if (a <= 0) continue;
          const e = 0.25 * a * a;                         // each sideband: (a/2)²
          if (sum[b] >= 0) pw[sum[b]] += e;
          if (dif[b] >= 0) pw[dif[b]] += e;
        }
        const dry = 1 - p.mix;
        for (let b = 0; b < B; b++) {
          const inSel = b >= sel.b0 && b <= sel.b1 && ctx.has(f, b);
          const a = inSel ? dsp.vToAmp(A[o + b]) * dry : dsp.vToAmp(A[o + b]);
          const tot = a * a + pw[b] * p.mix * p.mix;
          if (tot > 0 || inSel) A[o + b] = dsp.ampToV(Math.sqrt(tot));
        }
      }
      ctx.touch(f, f);
    }
  },
};

/** Local maxima of a column above a floor: sorted bins. */
function peaks(col, b0, b1, floor = 0.08) {
  const out = [];
  for (let b = b0 + 1; b < b1; b++) if (col[b] >= floor && col[b] >= col[b - 1] && col[b] > col[b + 1]) out.push(b);
  return out;
}
/** Piecewise-linear warp of a column: anchors [[src, dst]] sorted on both. */
function warp(col, anchors, out, B) {
  let k = 0;
  for (let d = 0; d < B; d++) {
    while (k < anchors.length - 2 && anchors[k + 1][1] < d) k++;
    const [s0, d0] = anchors[k], [s1, d1] = anchors[k + 1];
    const s = d1 === d0 ? s0 : s0 + (s1 - s0) * (d - d0) / (d1 - d0);
    const i = Math.floor(s), t = s - i;
    out[d] = i < 0 || i >= B - 1 ? (i === B - 1 ? col[i] : 0) : col[i] * (1 - t) + col[i + 1] * t;
  }
}

export const morph = {
  id: 'morph', name: 'Morph', kind: 'filter', menu: 'Colour', icon: icon('morph'),
  hint: 'Melts this layer into another one over time, like one sound turning into the other.',
  how: 'Choose the layer to melt into. The change happens across the selection (or the whole picture), from this layer at the start to the other at the end.',
  sourceCard: { title: 'Spectral morph', origin: 'CDP MORPH (Wishart); Slaney, Covell & Lassiter, "Automatic audio morphing" (ICASSP, 1996); Serra (1994) hybridisation', text: 'In each frame the peaks of both sounds are found and paired with their nearest partner (within a minor third, kept in order). Both spectra are warped along pitch so paired peaks meet at the in-between position, then their amplitudes are crossfaded. Paired partials therefore glide from one pitch to the other instead of one fading under the other; unpaired ones fade in or out.' },
  params: [
    { id: 'source', label: 'Melt into', type: 'layer' },
    range('reach', 'How far', 0, 1, 0.01, 1, { big: 'A little|All the way' }),
    range('match', 'Pairing distance (semitones)', 0.5, 6, 0.5, 3, { lab: true }),
  ],
  apply(ctx, p) {
    const other = ctx.layer(p.source); if (!other) { ctx.app?.toast('Choose another layer to melt into.'); return; }
    const { sel, B, dsp } = ctx, w = sel.f1 - sel.f0, maxD = dsp.semis(p.match);
    const ma = new Float32Array(B), mb = new Float32Array(B), wa = new Float32Array(B), wb = new Float32Array(B), ca = new Float32Array(B), cb = new Float32Array(B);
    for (let f = sel.f0; f <= sel.f1; f++) {
      const t = (w > 0 ? (f - sel.f0) / w : 1) * p.reach, o = f * B;
      for (let b = 0; b < B; b++) { ma[b] = Math.max(ctx.raw.L[o + b], ctx.raw.R[o + b]); mb[b] = Math.max(other.L[o + b], other.R[o + b]); }
      const pa = peaks(ma, sel.b0, sel.b1), pb = peaks(mb, sel.b0, sel.b1);
      const pairs = [];
      for (const a of pa) for (const b of pb) { const d = Math.abs(a - b); if (d <= maxD) pairs.push([d, a, b]); }
      pairs.sort((x, y) => x[0] - y[0]);
      const usedA = new Set(), usedB = new Set(), matched = [];
      for (const [, a, b] of pairs) if (!usedA.has(a) && !usedB.has(b)) { usedA.add(a); usedB.add(b); matched.push([a, b]); }
      matched.sort((x, y) => x[0] - y[0]);
      const mono = []; let lastB = -1;
      for (const m of matched) if (m[1] > lastB) { mono.push(m); lastB = m[1]; }  // keep order on both sides
      const ancA = [[0, 0]], ancB = [[0, 0]];
      for (const [a, b] of mono) { const mid = a + (b - a) * t; ancA.push([a, mid]); ancB.push([b, mid]); }
      ancA.push([B - 1, B - 1]); ancB.push([B - 1, B - 1]);
      for (const ch of ['L', 'R']) {
        const A = ctx.raw[ch], Bb = other[ch];
        ca.set(A.subarray(o, o + B)); cb.set(Bb.subarray(o, o + B));
        warp(ca, ancA, wa, B); warp(cb, ancB, wb, B);
        for (let b = sel.b0; b <= sel.b1; b++) {
          if (!ctx.has(f, b)) continue;
          const amp = (1 - t) * dsp.vToAmp(wa[b]) + t * dsp.vToAmp(wb[b]);
          A[o + b] = dsp.ampToV(amp);
        }
      }
      ctx.touch(f, f);
    }
  },
};

export const superStretch = {
  id: 'super-stretch', name: 'Super-stretch', kind: 'filter', menu: 'Time', icon: icon('cloud'),
  hint: 'Stretches a sound enormously into a slow, dreamy cloud. A clap becomes a long wash.',
  how: 'Select a short sound. The stretched cloud starts where the selection starts and runs on to the right (it stops at the end of the picture).',
  sourceCard: { title: 'Extreme time stretch', origin: 'Paulstretch (Nasca Octavian Paul, 2006)', text: 'Paulstretch reads overlapping windows very slowly and resynthesises each with random phases, so only the smooth spectral shape survives. Here each output frame takes a Hann-weighted average (in power) of the source frames under a window (0.25 s by default, as in Paulstretch) around source position i/k, and spreads each partial by a little noise in level and ±1 bin: the transient detail is averaged away and every partial is decorrelated, like random phase.' },
  params: [
    range('k', 'How many times longer', 2, 50, 1, 8, { big: 'Long|Enormous' }),
    range('win', 'Window (seconds)', 0.05, 1, 0.01, 0.25, { lab: true }),
    range('shimmer', 'Shimmer', 0, 1, 0.01, 0.35, { lab: true }),
  ],
  apply(ctx, p) {
    const reg = ctx.region(), { sel, F, B, dsp } = ctx, { w, h } = reg;
    ctx.clearSelection();
    const nw = Math.min(F - sel.f0, Math.round(w * p.k)), half = Math.max(1, p.win * dsp.FPS / 2);
    const rnd = dsp.rand(77), pw = new Float64Array(h);
    const pow = { L: reg.L.map(v => { const a = dsp.vToAmp(v); return a * a; }), R: reg.R.map(v => { const a = dsp.vToAmp(v); return a * a; }) };
    for (let i = 0; i < nw; i++) {
      const x = i / p.k, f = sel.f0 + i, o = f * B + sel.b0;
      for (const ch of ['L', 'R']) {
        pw.fill(0); let wsum = 0;
        const s0 = Math.max(0, Math.ceil(x - half)), s1 = Math.min(w - 1, Math.floor(x + half));
        for (let s = s0; s <= s1; s++) {
          const g = 0.5 + 0.5 * Math.cos(Math.PI * (s - x) / (half + 1)); wsum += g;
          const src = pow[ch], ri = s * h;
          for (let j = 0; j < h; j++) pw[j] += g * src[ri + j];
        }
        if (!wsum) continue;
        const A = ctx.raw[ch];
        for (let j = 0; j < h; j++) {
          if (pw[j] <= 0) continue;
          let v = dsp.ampToV(Math.sqrt(pw[j] / wsum)) + (rnd() - 0.5) * 0.08 * p.shimmer;
          const jj = Math.max(0, Math.min(h - 1, j + (rnd() < p.shimmer * 0.5 ? (rnd() < 0.5 ? -1 : 1) : 0)));
          if (v > A[o + jj]) A[o + jj] = Math.min(1, v);
        }
      }
    }
    ctx.touch(sel.f0, sel.f0 + Math.max(w, nw) - 1);
  },
};

export default [glide, drone, phase, ringMod, morph, superStretch];
