// CLYPT synthesis core: shared by the synth worker and the tests.
//
// Picture -> sound uses inverse-FFT additive synthesis (Rodet & Depalle, "FFT^-1").
// Every lit cell (frame, log-bin) is one sinusoid at that bin's exact frequency. For each
// frame we add the Hann-window spectral kernel of each sinusoid at its fractional FFT
// position, with a phase that advances coherently from frame to frame, then inverse-FFT
// and overlap-add at hop N/4. Pitch is exact at any frequency (no FFT-bin quantisation),
// phases are continuous, and the cost is ~7 complex adds per lit cell plus one FFT per frame.
//
// Imported audio keeps its original samples for frames you have not edited (the "edited"
// test compares the grid with the analysis baseline), so untouched sound stays bit-faithful.

import { SR, N, H, B, BINS_PER_OCT, binFreq, freqBin, vToAmp, ampToV } from '../config.js';
import { fft, hann } from './fft.js';

const HALF = N / 2;
const W = hann(N);

// --- Hann kernel table: Wc(d) = 0.5 sinc(d) + 0.25 sinc(d-1) + 0.25 sinc(d+1) --------
const KRES = 256, KSPAN = 4;
const KT = new Float64Array(2 * KSPAN * KRES + 1);
function sinc(x) { return x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x); }
for (let i = 0; i < KT.length; i++) {
  const d = i / KRES - KSPAN;
  KT[i] = 0.5 * sinc(d) + 0.25 * sinc(d - 1) + 0.25 * sinc(d + 1);
}
function kernel(d) {
  const x = (d + KSPAN) * KRES, i = x | 0, t = x - i;
  return KT[i] + (KT[i + 1] - KT[i]) * t;
}

// --- per-bin constants ----------------------------------------------------------------
const P = new Float64Array(B);      // fractional FFT bin
const OMEGA_H = new Float64Array(B); // phase advance per hop
const PHI0 = new Float64Array(B);   // deterministic start phase
for (let b = 0; b < B; b++) {
  const f = binFreq(b);
  P[b] = f * N / SR;
  OMEGA_H[b] = 2 * Math.PI * f * H / SR;
  let h = (b + 1) * 2654435761 >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
  PHI0[b] = (h / 4294967296) * 2 * Math.PI;
}
function hash01(a, b) {
  let h = Math.imul(a + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h ^= h >>> 16; h = Math.imul(h, 0x45d9f3b); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const re = new Float64Array(N), im = new Float64Array(N);

/**
 * Loudness safety for painted sound: a frame whose partials add up (in power) to more than
 * DENSE_CAP RMS is scaled down to it. One loud partial (v = 1, RMS 0.18) or a chord passes
 * untouched; a solid wall of paint becomes loud but never a full-scale blast.
 */
export const DENSE_CAP = 0.2;

/** Build one frame's time segment (length N, centred at N/2) from a row of v values. */
function toneSegment(row, fr, seg, cap = 0) {
  re.fill(0); im.fill(0);
  const q = row instanceof Uint8Array ? 1 / 255 : 1; // the worker keeps grids as bytes
  let scale = 1;
  if (cap) {
    let p = 0;
    for (let b = 0; b < B; b++) { const v = row[b] * q; if (v > 0.002) { const a = vToAmp(v); p += a * a; } }
    const rms = Math.sqrt(p / 2);
    if (rms > cap) scale = cap / rms;
  }
  let any = false;
  for (let b = 0; b < B; b++) {
    const v = row[b] * q;
    if (v <= 0.002) continue;
    any = true;
    const c = vToAmp(v) * 0.5 * N * scale;
    const ph = PHI0[b] + OMEGA_H[b] * fr;
    const cr = c * Math.cos(ph), ci = c * Math.sin(ph);
    const p = P[b];
    let k0 = Math.ceil(p - 3), k1 = Math.floor(p + 3);
    if (k0 < 1) k0 = 1;
    if (k1 > HALF - 1) k1 = HALF - 1;
    for (let k = k0; k <= k1; k++) { const w = kernel(k - p); re[k] += cr * w; im[k] += ci * w; }
  }
  if (!any) { seg.fill(0); return false; }
  for (let k = 1; k < HALF; k++) { re[N - k] = re[k]; im[N - k] = -im[k]; }
  re[0] = 0; im[0] = 0; re[HALF] = 0; im[HALF] = 0;
  fft(re, im, true);
  for (let n = 0; n < N; n++) seg[n] = re[(n + HALF) % N]; // zero-phase -> centred
  return true;
}

function rowEdited(grid, base, fr) {
  const o = fr * B;
  for (let b = 0; b < B; b++) if (Math.abs(grid[o + b] - base[o + b]) > 1e-7) return true;
  return false;
}

/**
 * Render samples [f0*H, (f1+1)*H) of one layer channel pair.
 * layer: { L, R, F, source?: { pcmL, pcmR, baseL, baseR } }
 * opts: { mode: 'tones' | 'spectrogram', glIters }
 */
export function renderRange(layer, f0, f1, opts = {}) {
  const { F } = layer;
  f0 = Math.max(0, f0); f1 = Math.min(F - 1, f1);
  if (opts.mode === 'spectrogram') return renderGL(layer, f0, f1, opts.glIters ?? 8);
  const s0 = f0 * H, len = (f1 - f0 + 1) * H;
  const outL = new Float32Array(len), outR = new Float32Array(len);
  const segL = new Float64Array(N), segR = new Float64Array(N);
  const src = layer.source;
  const cap = src ? 0 : DENSE_CAP; // imported audio keeps its real level
  for (let fr = f0 - 1; fr <= f1 + 2; fr++) {
    if (fr < 0 || fr >= F) continue;
    const start = fr * H - HALF; // sample index of seg[0]
    let hasL, hasR;
    const editedL = !src || rowEdited(layer.L, src.baseL, fr);
    const editedR = !src || rowEdited(layer.R, src.baseR, fr);
    if (editedL) hasL = toneSegment(layer.L.subarray(fr * B, fr * B + B), fr, segL, cap);
    else hasL = pcmSegment(src.pcmL, start, segL);
    if (!editedR && !editedL && src.pcmR === src.pcmL) { segR.set(segL); hasR = hasL; }
    else if (editedR) {
      if (editedL && sameRow(layer.L, layer.R, fr)) { segR.set(segL); hasR = hasL; }
      else hasR = toneSegment(layer.R.subarray(fr * B, fr * B + B), fr, segR, cap);
    } else hasR = pcmSegment(src.pcmR, start, segR);
    if (!hasL && !hasR) continue;
    const a = Math.max(start, s0), z = Math.min(start + N, s0 + len);
    for (let s = a; s < z; s++) { outL[s - s0] += segL[s - start] * 0.5; outR[s - s0] += segR[s - start] * 0.5; }
  }
  return { start: s0, L: outL, R: outR };
}

function sameRow(L, R, fr) {
  const o = fr * B;
  for (let b = 0; b < B; b++) if (L[o + b] !== R[o + b]) return false;
  return true;
}

function pcmSegment(pcm, start, seg) {
  let any = false;
  for (let n = 0; n < N; n++) {
    const s = start + n;
    const x = s >= 0 && s < pcm.length ? pcm[s] : 0;
    seg[n] = x * W[n];
    if (x !== 0) any = true;
  }
  return any;
}

// --- Spectrogram inversion (Griffin & Lim 1984) ---------------------------------------
// Target magnitude per linear FFT bin is read off the log grid; phase starts random
// (iters = 0 gives the airy "scatter" sound) and is refined by projection.
const KLO = new Float64Array(HALF + 1), KHI = new Float64Array(HALF + 1);
for (let k = 1; k <= HALF; k++) {
  KLO[k] = freqBin((k - 0.5) * SR / N);
  KHI[k] = freqBin((k + 0.5) * SR / N);
}
function targetMag(row, mag) {
  const qs = row instanceof Uint8Array ? 1 / 255 : 1;
  mag.fill(0);
  for (let k = 1; k < HALF; k++) {
    const lo = KLO[k], hi = KHI[k];
    if (hi < 0 || lo > B - 1) continue;
    let a = 0;
    if (hi - lo <= 1) {
      const q = Math.min(B - 1, Math.max(0, (lo + hi) / 2)), i = Math.min(B - 2, q | 0), t = q - i;
      a = vToAmp((row[i] * (1 - t) + row[i + 1] * t) * qs);
    } else {
      for (let b = Math.max(0, Math.ceil(lo)); b <= Math.min(B - 1, Math.floor(hi)); b++) { const x = vToAmp(row[b] * qs); if (x > a) a = x; }
    }
    mag[k] = a * N / 4;
  }
}

function renderGL(layer, f0, f1, iters) {
  const M = 6, F = layer.F;
  const g0 = Math.max(0, f0 - M), g1 = Math.min(F - 1, f1 + M);
  const nf = g1 - g0 + 1;
  const s0 = (g0 - 2) * H, len = (nf + 3) * H;
  const out = { start: f0 * H, L: null, R: null };
  for (const ch of ['L', 'R']) {
    const grid = layer[ch];
    const mags = [], phs = [];
    const row = new Float64Array(HALF + 1);
    for (let i = 0; i < nf; i++) {
      const fr = g0 + i, m = new Float64Array(HALF + 1);
      targetMag(grid.subarray(fr * B, fr * B + B), m);
      mags.push(m);
      const p = new Float64Array(HALF + 1);
      for (let k = 0; k <= HALF; k++) p[k] = hash01(fr, k + (ch === 'R' ? 7919 : 0)) * 2 * Math.PI;
      phs.push(p);
    }
    let x = istft(mags, phs, g0, s0, len);
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < nf; i++) stftPhase(x, s0, g0 + i, phs[i]);
      x = istft(mags, phs, g0, s0, len);
    }
    const o = new Float32Array((f1 - f0 + 1) * H);
    const off = f0 * H - s0;
    for (let s = 0; s < o.length; s++) o[s] = x[off + s];
    out[ch] = o;
    void row;
  }
  return out;
}

function istft(mags, phs, g0, s0, len) {
  const x = new Float64Array(len), wsum = new Float64Array(len);
  for (let i = 0; i < mags.length; i++) {
    const m = mags[i], p = phs[i];
    re.fill(0); im.fill(0);
    for (let k = 1; k < HALF; k++) { re[k] = m[k] * Math.cos(p[k]); im[k] = m[k] * Math.sin(p[k]); re[N - k] = re[k]; im[N - k] = -im[k]; }
    fft(re, im, true);
    const start = (g0 + i) * H - HALF - s0;
    for (let n = 0; n < N; n++) {
      const s = start + n;
      if (s < 0 || s >= len) continue;
      const v = re[(n + HALF) % N];
      x[s] += v * W[n];
      wsum[s] += W[n] * W[n];
    }
  }
  for (let s = 0; s < len; s++) x[s] = wsum[s] > 1e-3 ? x[s] / Math.max(wsum[s], 1.5) : 0;
  return x;
}

function stftPhase(x, s0, fr, phOut) {
  const start = fr * H - HALF - s0;
  for (let n = 0; n < N; n++) {
    const s = start + n;
    re[(n + HALF) % N] = s >= 0 && s < x.length ? x[s] * W[n] : 0;
  }
  im.fill(0);
  fft(re, im, false);
  for (let k = 1; k < HALF; k++) phOut[k] = Math.atan2(im[k], re[k]);
}

// --- Analysis: audio -> log grid via sinusoidal peak picking (McAulay & Quatieri) ------
/** pcm: Float32Array; returns Float32Array(F*B) of v values. */
export function analyse(pcm, F) {
  const grid = new Float32Array(F * B);
  const mag = new Float64Array(HALF + 1);
  for (let fr = 0; fr < F; fr++) {
    const start = fr * H - HALF;
    let energy = 0;
    for (let n = 0; n < N; n++) {
      const s = start + n;
      const v = s >= 0 && s < pcm.length ? pcm[s] * W[n] : 0;
      re[(n + HALF) % N] = v; energy += v * v;
    }
    if (energy < 1e-12) continue;
    im.fill(0);
    fft(re, im, false);
    for (let k = 0; k <= HALF; k++) mag[k] = Math.hypot(re[k], im[k]);
    const o = fr * B;
    for (let k = 2; k < HALF - 1; k++) {
      const m = mag[k];
      if (m <= mag[k - 1] || m < mag[k + 1]) continue;
      const A0 = 4 * m / N;
      if (A0 < 0.0008) continue; // below -62 dB
      const a = Math.log(mag[k - 1] + 1e-12), bb = Math.log(m + 1e-12), c = Math.log(mag[k + 1] + 1e-12);
      const den = a - 2 * bb + c;
      const d = den !== 0 ? 0.5 * (a - c) / den : 0;
      const peak = Math.exp(bb - 0.25 * (a - c) * d);
      const f = (k + d) * SR / N;
      const bin = Math.round(freqBin(f));
      if (bin < 0 || bin >= B) continue;
      const v = ampToV(4 * peak / N);
      if (v > grid[o + bin]) grid[o + bin] = v;
    }
  }
  return grid;
}

export const BINS_PER_OCTAVE = BINS_PER_OCT;
