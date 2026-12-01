// Separating and cleaning tricks: pull a recording apart, remove hiss, change voice size,
// find the tempo. All work on the loudness grid (v, a 60 dB scale) through ctx.
import { icon } from '../../ui/icons.js';

const range = (id, label, min, max, step, def, extra = {}) => ({ id, label, type: 'range', min, max, step, default: def, ...extra });

/** Louder of the two channels, for the selection box: index (f - f0) * h + (b - b0). */
function monoRegion(reg) {
  const M = new Float32Array(reg.L.length);
  for (let i = 0; i < M.length; i++) M[i] = reg.L[i] > reg.R[i] ? reg.L[i] : reg.R[i];
  return M;
}

/** Median of the values in buf[0..n) (destroys the order). Quickselect. */
function median(buf, n) {
  let lo = 0, hi = n - 1;
  const k = n >> 1;
  while (hi > lo) {
    const piv = buf[(lo + hi) >> 1];
    let i = lo, j = hi;
    while (i <= j) {
      while (buf[i] < piv) i++;
      while (buf[j] > piv) j--;
      if (i <= j) { const t = buf[i]; buf[i] = buf[j]; buf[j] = t; i++; j--; }
    }
    if (k <= j) hi = j; else if (k >= i) lo = i; else break;
  }
  return buf[k];
}

/** Put a region-sized pair of arrays onto a fresh full-size layer. */
function fullLayer(ctx, reg, oL, oR) {
  const nL = new Float32Array(ctx.F * ctx.B), nR = new Float32Array(ctx.F * ctx.B);
  for (let i = 0; i < reg.w; i++) {
    const o = (reg.f0 + i) * ctx.B + reg.b0;
    nL.set(oL.subarray(i * reg.h, (i + 1) * reg.h), o); nR.set(oR.subarray(i * reg.h, (i + 1) * reg.h), o);
  }
  return [nL, nR];
}

/** Split the region with a soft mask m (0..1, amplitude): returns [keepL, keepR, otherL, otherR]. */
function splitByMask(ctx, reg, mask) {
  const n = reg.L.length, kL = new Float32Array(n), kR = new Float32Array(n), oL = new Float32Array(n), oR = new Float32Array(n);
  const dv = (g) => ctx.dsp.ratioToDv(g);
  for (let i = 0; i < n; i++) {
    const m = mask[i];
    if (reg.L[i] > 0) { kL[i] = Math.max(0, reg.L[i] + dv(m)); oL[i] = Math.max(0, reg.L[i] + dv(1 - m)); }
    if (reg.R[i] > 0) { kR[i] = Math.max(0, reg.R[i] + dv(m)); oR[i] = Math.max(0, reg.R[i] + dv(1 - m)); }
  }
  return [kL, kR, oL, oR];
}

function applySplit(ctx, p, reg, maskA, nameA, nameB) {
  const keepA = p.keep === 'a';
  const mask = keepA ? maskA : maskA.map(m => 1 - m);
  const [kL, kR, oL, oR] = splitByMask(ctx, reg, mask);
  ctx.putRegion({ ...reg, L: kL, R: kR });
  const hasSound = (A) => { for (let i = 0; i < A.length; i++) if (A[i] > 0.02) return true; return false; };
  if (p.other && (hasSound(oL) || hasSound(oR))) { const [nL, nR] = fullLayer(ctx, reg, oL, oR); ctx.newLayer(keepA ? nameB : nameA, nL, nR); }
}

export const splitHits = {
  id: 'split-hits', name: 'Split notes and hits', kind: 'filter', menu: 'Separate', icon: icon('split'),
  hint: 'Pulls a recording apart into the tunes (long notes) and the drums (short hits).',
  how: 'Keeps one part on this layer. With "Put the other part on a new layer" on, the other part goes on a new layer just above, so nothing is lost.',
  sourceCard: { title: 'Harmonic / percussive separation', origin: 'FitzGerald, "Harmonic/percussive separation using median filtering", DAFx-10 (2010)', text: 'Notes are smooth along time and hits are smooth across pitch. A median along time (≈ 0.2 s) keeps the notes and removes the hits; a median across pitch keeps the hits and removes the notes. The two medians build soft Wiener masks M = Hᵖ/(Hᵖ + Pᵖ) (p = 2) in amplitude, which split the original cells, so the two parts add back to the whole. Medians are taken on v directly: v is a monotonic function of amplitude, so the median commutes.' },
  params: [
    { id: 'keep', label: 'Keep here', type: 'choice', default: 'a', options: [{ value: 'a', label: 'The notes' }, { value: 'b', label: 'The hits' }] },
    { id: 'other', label: 'Put the other part on a new layer', type: 'bool', default: true },
    range('tw', 'Note length (frames)', 5, 41, 2, 17, { lab: true }),
    range('pw', 'Hit width (bins)', 5, 61, 2, 17, { lab: true }),
    range('power', 'Mask sharpness', 1, 4, 0.5, 2, { lab: true }),
  ],
  apply(ctx, p) {
    const reg = ctx.region(), { w, h } = reg, M = monoRegion(reg);
    const rt = p.tw >> 1, rp = p.pw >> 1, buf = new Float32Array(Math.max(p.tw, p.pw));
    const mask = new Float32Array(w * h);
    for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) {
      const k = i * h + j; if (M[k] <= 0) continue;
      let n = 0;
      for (let d = -rt; d <= rt; d++) { const ii = i + d; buf[n++] = ii >= 0 && ii < w ? M[ii * h + j] : 0; }
      const hv = median(buf, n);
      n = 0;
      for (let d = -rp; d <= rp; d++) { const jj = j + d; buf[n++] = jj >= 0 && jj < h ? M[i * h + jj] : 0; }
      const pv = median(buf, n);
      const ha = Math.pow(ctx.dsp.vToAmp(hv), p.power), pa = Math.pow(ctx.dsp.vToAmp(pv), p.power);
      mask[k] = ha + pa > 0 ? ha / (ha + pa) : 0.5;
    }
    applySplit(ctx, p, reg, mask, 'Notes', 'Hits');
  },
};

export const splitNoise = {
  id: 'split-noise', name: 'Split tone and noise', kind: 'filter', menu: 'Separate', icon: icon('split'),
  hint: 'Separates the steady notes (the singing) from the hiss and breath around them.',
  how: 'Keeps one part on this layer and can put the other part on a new layer just above.',
  sourceCard: { title: 'Deterministic + stochastic split', origin: 'Serra & Smith, "Spectral Modeling Synthesis" (Computer Music Journal, 1990)', text: 'SMS models a sound as sinusoids that last (partial tracks) plus a noise residual. Here a cell is a track peak if it is a local maximum across pitch and the peak continues, within ±1 bin, for at least the minimum track length (forward and backward run lengths). The few bins on each side of a track peak that are not louder than it count as its main lobe. Everything else is the stochastic part. The split is complementary: both parts add back to the original.' },
  params: [
    { id: 'keep', label: 'Keep here', type: 'choice', default: 'a', options: [{ value: 'a', label: 'The tones' }, { value: 'b', label: 'The noise' }] },
    { id: 'other', label: 'Put the other part on a new layer', type: 'bool', default: true },
    range('len', 'Shortest tone (frames)', 2, 40, 1, 6, { lab: true }),
    range('lobe', 'Tone width (bins each side)', 0, 6, 1, 2, { lab: true }),
  ],
  apply(ctx, p) {
    const reg = ctx.region(), { w, h } = reg, M = monoRegion(reg);
    const peak = new Uint8Array(w * h);
    for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) {
      const k = i * h + j, v = M[k]; if (v < 0.02) continue;
      if ((j === 0 || v >= M[k - 1]) && (j === h - 1 || v >= M[k + 1])) peak[k] = 1;
    }
    // run lengths of peak tracks (allowing ±1 bin drift per frame)
    const fwd = new Uint16Array(w * h), bwd = new Uint16Array(w * h);
    for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) {
      const k = i * h + j; if (!peak[k]) continue;
      let m = 0; if (i > 0) for (let d = -1; d <= 1; d++) { const jj = j + d; if (jj >= 0 && jj < h) m = Math.max(m, fwd[(i - 1) * h + jj]); }
      fwd[k] = m + 1;
    }
    for (let i = w - 1; i >= 0; i--) for (let j = 0; j < h; j++) {
      const k = i * h + j; if (!peak[k]) continue;
      let m = 0; if (i < w - 1) for (let d = -1; d <= 1; d++) { const jj = j + d; if (jj >= 0 && jj < h) m = Math.max(m, bwd[(i + 1) * h + jj]); }
      bwd[k] = m + 1;
    }
    const mask = new Float32Array(w * h);
    for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) {
      const k = i * h + j;
      if (!peak[k] || fwd[k] + bwd[k] - 1 < p.len) continue;
      mask[k] = 1;
      for (const s of [-1, 1]) for (let d = 1; d <= p.lobe; d++) {
        const jj = j + s * d; if (jj < 0 || jj >= h) break;
        const kk = i * h + jj; if (M[kk] > M[kk - s] || M[kk] <= 0) break; // stop where it rises again
        mask[kk] = 1;
      }
    }
    applySplit(ctx, p, reg, mask, 'Tones', 'Noise');
  },
};

export const denoise = {
  id: 'denoise', name: 'Clean the hiss', kind: 'filter', menu: 'Separate', icon: icon('clean'),
  hint: 'Learns what the steady hiss sounds like and takes it away.',
  how: 'Works best on a recording with some quiet moments. Select a part to clean only there.',
  sourceCard: { title: 'Spectral subtraction', origin: 'Boll, "Suppression of acoustic noise in speech using spectral subtraction" (IEEE TASSP, 1979); noise floor by minimum statistics (Martin, 2001)', text: 'The noise level of each bin is learned as a low percentile of that bin over time (the quiet moments). That estimate, times the over-subtraction factor α, is subtracted from each cell\'s magnitude, with a spectral floor β·|X| so the result never goes below a fraction of the original (which avoids "musical noise" holes). Bins that are mostly silent (painted sound) learn a zero floor and are untouched.' },
  params: [
    range('alpha', 'How much', 0, 4, 0.05, 1.5, { big: 'A bit|Lots' }),
    range('pct', 'Quiet moments (percentile)', 0.02, 0.5, 0.01, 0.15, { lab: true }),
    range('floor', 'Spectral floor', 0, 0.5, 0.01, 0.06, { lab: true }),
  ],
  apply(ctx, p) {
    const { vToAmp, ampToV } = ctx.dsp;
    ctx.mapRegion((A, w, h) => {
      const col = new Float32Array(w);
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) col[i] = A[i * h + j];
        col.sort();
        const nAmp = vToAmp(col[Math.min(w - 1, Math.floor(p.pct * w))]);
        if (nAmp <= 0) continue;
        for (let i = 0; i < w; i++) {
          const k = i * h + j, a = vToAmp(A[k]);
          if (a <= 0) continue;
          A[k] = ampToV(Math.max(a - p.alpha * nAmp, p.floor * a));
        }
      }
    });
  },
};

/** Spectral envelope of one column: straight lines (in v) between its peaks. */
function envelope(col, b0, b1, out) {
  let lastB = -1, lastV = 0;
  for (let b = b0; b <= b1; b++) {
    const v = col[b];
    if (v < 0.03 || (b > b0 && v < col[b - 1]) || (b < b1 && v < col[b + 1])) continue;
    if (lastB < 0) for (let x = b0; x < b; x++) out[x] = v;
    else for (let x = lastB + 1; x < b; x++) out[x] = lastV + (v - lastV) * (x - lastB) / (b - lastB);
    out[b] = v; lastB = b; lastV = v;
  }
  if (lastB < 0) return false;
  for (let x = lastB + 1; x <= b1; x++) out[x] = lastV;
  return true;
}

export const voiceSize = {
  id: 'voice-size', name: 'Voice size', kind: 'filter', menu: 'Pitch', icon: icon('vowel'),
  hint: 'Makes a voice sound like a giant or a mouse, but singing the same notes.',
  sourceCard: { title: 'Formant shift', origin: 'Praat "Change gender" (Boersma & Weenink); source–filter model (Fant, 1960)', text: 'A voice is a buzz (the harmonics, which set the note) through a filter (the vocal tract, which sets its size). Each frame\'s filter is estimated as the envelope joining the harmonic peaks. Every cell is divided by the envelope at its own pitch and multiplied by the envelope shifted by log₂(ratio)·107.7 bins: the harmonics stay where they are, so the note is kept, while the resonances move. Ratio > 1 is a smaller head (formants up); < 1 is bigger.' },
  params: [range('ratio', 'Size', 0.6, 1.7, 0.01, 1.25, { big: 'Giant|Mouse' })],
  apply(ctx, p) {
    const { sel, B } = ctx, shift = Math.log2(p.ratio) * ctx.dsp.BINS_PER_OCT;
    const col = new Float32Array(B), env = new Float32Array(B), mono = new Float32Array(B);
    for (let f = sel.f0; f <= sel.f1; f++) {
      const o = f * B;
      for (let b = sel.b0; b <= sel.b1; b++) mono[b] = Math.max(ctx.raw.L[o + b], ctx.raw.R[o + b]);
      if (!envelope(mono, sel.b0, sel.b1, env)) continue;
      const at = (x) => { const xi = Math.max(sel.b0, Math.min(sel.b1, x)), i = Math.floor(xi), t = xi - i; return i >= sel.b1 ? env[sel.b1] : env[i] * (1 - t) + env[i + 1] * t; };
      for (const A of [ctx.raw.L, ctx.raw.R]) {
        col.set(A.subarray(o, o + B));
        for (let b = sel.b0; b <= sel.b1; b++) {
          if (col[b] <= 0 || !ctx.has(f, b)) continue;
          const v = col[b] - env[b] + at(b - shift);
          A[o + b] = v < 0 ? 0 : v > 1 ? 1 : v;
        }
      }
      ctx.touch(f, f);
    }
  },
};

/** Onset strength: positive change of loudness per frame, summed over pitch, local mean removed. */
export function onsetEnvelope(ctx, f0, f1, b0, b1) {
  // pool into third-octave bands first (like Ellis's log-mel bands), so a narrow low kick
  // counts as much as a wide snare instead of a handful of cells
  const n = f1 - f0 + 1, O = new Float32Array(n), { L, R } = ctx.raw, B = ctx.B;
  const bw = ctx.dsp.BINS_PER_OCT / 3, nb = Math.max(1, Math.ceil((b1 - b0 + 1) / bw));
  let prev = new Float32Array(nb), cur = new Float32Array(nb);
  for (let i = 0; i < n; i++) {
    const o = (f0 + i) * B; cur.fill(0);
    for (let b = b0; b <= b1; b++) { const v = Math.max(L[o + b], R[o + b]), k = Math.floor((b - b0) / bw); if (v > cur[k]) cur[k] = v; }
    if (i > 0) { let s = 0; for (let k = 0; k < nb; k++) { const d = cur[k] - prev[k]; if (d > 0) s += d; } O[i] = s; }
    [prev, cur] = [cur, prev];
  }
  // remove the slow trend (≈ 0.4 s moving mean) and keep the rises
  const r = Math.round(0.2 * ctx.dsp.FPS), out = new Float32Array(n);
  let acc = 0, cnt = 0;
  for (let i = 0; i < Math.min(n, r); i++) { acc += O[i]; cnt++; }
  for (let i = 0; i < n; i++) {
    if (i + r < n) { acc += O[i + r]; cnt++; }
    if (i - r - 1 >= 0) { acc -= O[i - r - 1]; cnt--; }
    out[i] = Math.max(0, O[i] - acc / cnt);
  }
  // smooth with a ≈20 ms Gaussian (Ellis), so an onset spread over a few frames is one peak
  const sg = 0.02 * ctx.dsp.FPS, kr = Math.ceil(3 * sg), ker = [];
  for (let d = -kr; d <= kr; d++) ker.push(Math.exp(-0.5 * (d / sg) ** 2));
  const sm = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let d = -kr; d <= kr; d++) { const j = i + d; if (j >= 0 && j < n) s += out[j] * ker[d + kr]; } sm[i] = s; }
  out.set(sm);
  let m = 0, s2 = 0; for (const x of out) { m += x; s2 += x * x; }
  m /= n; const sd = Math.sqrt(Math.max(1e-12, s2 / n - m * m));
  for (let i = 0; i < n; i++) out[i] /= sd;
  return out;
}

/** Ellis (2007): global tempo from the weighted autocorrelation, then beats by dynamic programming. */
export function trackBeats(O, fps, { around = 120, tight = 100 } = {}) {
  const n = O.length, lo = Math.floor(60 * fps / 240), hi = Math.min(n - 2, Math.ceil(60 * fps / 40));
  if (hi <= lo + 2) return null;
  // weighted autocorrelation of the zero-mean envelope (TPS), up to twice the longest period
  const top = Math.min(n - 2, 2 * hi + 2), t0 = 60 * fps / around, tps = new Float32Array(top + 1), raw = new Float32Array(top + 1);
  let mean = 0; for (const x of O) mean += x; mean /= n;
  for (let lag = 1; lag <= top; lag++) {
    let s = 0; for (let i = lag; i < n; i++) s += (O[i] - mean) * (O[i - lag] - mean);
    raw[lag] = s / (n - lag);
    tps[lag] = s * Math.exp(-0.5 * (Math.log2(lag / t0) / 1.4) ** 2);
  }
  // TPS2: a beat period is also confirmed by its double (bars of two beats), which settles
  // half-/double-speed confusions such as kick-to-kick instead of kick-to-snare
  const ac = new Float32Array(hi + 2), at = (k) => (k <= top ? tps[k] : 0);
  for (let lag = lo - 1; lag <= hi + 1; lag++) ac[lag] = at(lag) + 0.5 * at(2 * lag) + 0.25 * at(2 * lag - 1) + 0.25 * at(2 * lag + 1);
  let best = lo; for (let lag = lo; lag <= hi; lag++) if (ac[lag] > ac[best]) best = lag;
  // Half and double speed are both "right" (Ellis notes this ambiguity): when the other one is
  // well supported too, take whichever is nearer the speed the user expects
  const peakNear = (x) => { let k = Math.round(x); for (let d = -1; d <= 1; d++) { const j = Math.round(x) + d; if (j >= lo && j <= hi && raw[j] > raw[k]) k = j; } return k; };
  for (const x of [best / 2, best * 2]) {
    if (x < lo || x > hi) continue;
    const k = peakNear(x);
    if (raw[k] >= 0.3 * raw[best] && Math.abs(Math.log2(k / t0)) < Math.abs(Math.log2(best / t0))) best = k;
  }
  const a = ac[best - 1], b = ac[best], c = ac[best + 1], den = a - 2 * b + c;
  const P = best + (den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0);
  // dynamic programme: C(t) = O(t) + max over τ of [C(τ) − tight·log²((t−τ)/P)]
  const C = new Float32Array(n), back = new Int32Array(n).fill(-1);
  for (let t = 0; t < n; t++) {
    let bs = 0, bi = -1;
    for (let tau = Math.max(0, Math.round(t - 2 * P)); tau <= t - Math.round(P / 2); tau++) {
      const sc = C[tau] - tight * Math.log((t - tau) / P) ** 2;
      if (bi < 0 || sc > bs) { bs = sc; bi = tau; }
    }
    C[t] = O[t] + (bi >= 0 ? Math.max(0, bs) : 0);
    back[t] = bi >= 0 && bs > 0 ? bi : -1;
  }
  let t = n - 1; for (let i = Math.max(0, Math.floor(n - P)); i < n; i++) if (C[i] > C[t]) t = i;
  const beats = [];
  while (t >= 0) { beats.push(t); t = back[t]; }
  beats.reverse();
  if (beats.length < 3) return { period: P, beats, bpm: 60 * fps / P, phase: beats[0] || 0 };
  // straight-line fit through the beats: period and phase for the grid
  const m = beats.length; let sx = 0, sy = 0, sxx = 0, sxy = 0;
  beats.forEach((y, x) => { sx += x; sy += y; sxx += x * x; sxy += x * y; });
  const per = (m * sxy - sx * sy) / (m * sxx - sx * sx), ph = (sy - per * sx) / m;
  return { period: per, beats, bpm: 60 * fps / per, phase: ph };
}

export const tempo = {
  id: 'tempo', name: 'Find the tempo', kind: 'analyser', menu: 'Look', icon: icon('tempo'),
  hint: 'Listens for the beat of a song and lines the beat grid up with it.',
  how: 'Import a song first. Afterwards "Snap to the beat" and "Fix the timing" follow the song\'s own beat.',
  sourceCard: { title: 'Beat tracking by dynamic programming', origin: 'Ellis, "Beat tracking by dynamic programming" (J. New Music Research, 2007)', text: 'An onset-strength envelope (positive change in third-octave bands, local mean removed, normalised) is autocorrelated; the peak, weighted by a log-Gaussian tempo preference around the chosen speed (σ = 1.4 octaves) and confirmed by the period twice as long (Ellis\'s TPS2), gives the beat period. Half and double speed are both valid readings of most grooves: when both are well supported, the one nearer your expected speed wins. Beats are then the path that maximises onset strength plus a consistency score −α·log²(Δ/period) between neighbouring beats (α = tightness). A straight-line fit through the beats sets the grid speed and where the first beat falls.' },
  params: [
    range('around', 'Speed it is probably near (BPM)', 60, 200, 1, 120, { big: 'Slow|Fast' }),
    range('tight', 'Tightness', 5, 400, 5, 100, { lab: true }),
  ],
  apply(ctx, p) {
    const { sel } = ctx, fps = ctx.dsp.FPS;
    const O = onsetEnvelope(ctx, sel.f0, sel.f1, sel.b0, sel.b1);
    const r = trackBeats(O, fps, p);
    if (!r || r.beats.length < 3 || !isFinite(r.bpm)) { ctx.app?.toast('No steady beat found here. Try a longer part of a song.'); return; }
    const frames = r.beats.map(b => b + sel.f0);
    ctx.overlay({ type: 'marks', frames, b0: sel.b0, b1: sel.b1, color: '#2C5AA0' });
    let f0 = sel.f0 + r.phase; while (f0 - r.period >= 0) f0 -= r.period;
    ctx.app?.setGrid({ bpm: Math.round(r.bpm * 10) / 10, f0 });
    ctx.app?.toast(`Found ${r.bpm.toFixed(1)} beats a minute. The beat grid now follows it.`);
    ctx.result = r;
  },
};

export default [splitHits, splitNoise, denoise, voiceSize, tempo];
