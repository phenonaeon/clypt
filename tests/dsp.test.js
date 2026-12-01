// CLYPT DSP checks. Open tests/dsp.test.html through tools/serve.py.
import { SR, N, H, B, freqBin, binFreq, vToAmp } from '../js/config.js';
import { fft } from '../js/dsp/fft.js';
import { renderRange, analyse } from '../js/dsp/synthcore.js';
import { detectOnsets } from '../js/dsp/onsets.js';
import { createCtx } from '../js/tricks/ctxcore.js';
import { stretch } from '../js/tricks/builtin/filters.js';
import { runTrickTests } from './tricks.tests.js';

const results = [];
const check = (name, pass, detail) => results.push({ name, pass, detail });

function peakHz(x, from = 0, n = 16384) {
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = (x[from + i] || 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
  fft(re, im);
  let best = 1, bm = 0;
  for (let k = 1; k < n / 2 - 1; k++) { const m = Math.hypot(re[k], im[k]); if (m > bm) { bm = m; best = k; } }
  const m = (k) => Math.log(Math.hypot(re[k], im[k]) + 1e-12);
  const d = 0.5 * (m(best - 1) - m(best + 1)) / (m(best - 1) - 2 * m(best) + m(best + 1));
  return { hz: (best + d) * SR / n, binHz: SR / n };
}
const rms = (x, a = 0, z = x.length) => { let s = 0; for (let i = a; i < z; i++) s += x[i] * x[i]; return Math.sqrt(s / (z - a)); };

// 1. FFT round trip
{
  const n = 4096, re = new Float64Array(n).map(() => Math.random() - 0.5), im = new Float64Array(n), o = re.slice();
  fft(re, im); fft(re, im, true);
  let e = 0; for (let i = 0; i < n; i++) e = Math.max(e, Math.abs(re[i] - o[i]));
  check('FFT round-trip error < 1e-6', e < 1e-6, `max error ${e.toExponential(2)}`);
}

// 2. STFT -> iSTFT reconstruction of a real signal (untouched imported audio path)
{
  const F = 300, pcm = new Float32Array(F * H);
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.4 * Math.sin(2 * Math.PI * 220 * i / SR) + 0.2 * Math.sin(2 * Math.PI * 1234.5 * i / SR) + 0.05 * (Math.random() * 2 - 1);
  const g = analyse(pcm, F);
  const r = renderRange({ L: g.slice(), R: g.slice(), F, source: { pcmL: pcm, pcmR: pcm, baseL: g, baseR: g } }, 0, F - 1);
  let e = 0, s = 0; for (let i = 4 * H; i < (F - 4) * H; i++) { e += (r.L[i] - pcm[i]) ** 2; s += pcm[i] ** 2; }
  const db = 10 * Math.log10(e / s);
  check('STFT→iSTFT rebuild of a real signal < −60 dB error', db < -60, `${db.toFixed(1)} dB`);
}

// 3. Painted 440 Hz line renders at 440 Hz (±1 FFT bin) and the right level
{
  const F = 200, L = new Float32Array(F * B), R = new Float32Array(F * B);
  const c = createCtx({ L, R, F });
  const b = freqBin(440);
  for (let f = 0; f < F; f++) c.stamp(f, b, 0.6, 0.6, { strength: 0.8, soft: 0 });
  const r = renderRange({ L, R, F }, 0, F - 1);
  const p = peakHz(r.L, 20000);
  const lit = []; for (let k = 0; k < B; k++) if (L[100 * B + k] > 0) lit.push(k);
  const expect = binFreq(Math.round(b));
  check('Painted 440 Hz renders at 440 ± 1 FFT bin', Math.abs(p.hz - 440) <= p.binHz && Math.abs(p.hz - expect) < 0.5, `peak ${p.hz.toFixed(2)} Hz (bin centre ${expect.toFixed(2)} Hz, FFT bin ${p.binHz.toFixed(2)} Hz, lit bins ${lit.join(',')})`);
  const amp = rms(r.L, 20000, 60000) * Math.SQRT2;
  check('…at the painted level', Math.abs(20 * Math.log10(amp / vToAmp(0.8))) < 0.5, `${(20 * Math.log10(amp)).toFixed(2)} dBFS vs ${(20 * Math.log10(vToAmp(0.8))).toFixed(2)} expected`);
}

// 4. Time stretch x2 keeps pitch within a few cents
{
  const F = 400, L = new Float32Array(F * B), R = new Float32Array(F * B);
  const c = createCtx({ L, R, F });
  const b = Math.round(freqBin(523.25));
  for (let f = 10; f < 110; f++) { L[f * B + b] = 0.8; R[f * B + b] = 0.8; }
  const before = peakHz(renderRange({ L, R, F }, 0, F - 1).L, 10 * H + 2048, 8192).hz;
  const sel = { f0: 10, f1: 109, b0: 0, b1: B - 1, mask: null };
  const cs = createCtx({ L, R, F, sel });
  stretch.apply(cs, { k: 2 });
  let last = 0; for (let f = 0; f < F; f++) if (L[f * B + b] > 0) last = f;
  const after = peakHz(renderRange({ L, R, F }, 0, F - 1).L, 60 * H, 16384).hz;
  const cents = 1200 * Math.log2(after / before);
  check('Time-stretch ×2 keeps pitch within 5 cents', Math.abs(cents) < 5 && last >= 205 && last <= 212, `${before.toFixed(2)} → ${after.toFixed(2)} Hz (${cents.toFixed(2)} ¢); length 100 → ${last - 9} frames`);
  void c;
}

// 5. Pan colour gives the right L/R amplitude ratio (balance law: pan -0.5 -> R at 0.5x)
{
  const F = 120, L = new Float32Array(F * B), R = new Float32Array(F * B);
  const c = createCtx({ L, R, F });
  for (let f = 0; f < F; f++) c.stamp(f, freqBin(660), 0.6, 0.6, { strength: 0.8, soft: 0, pan: -0.5 });
  const r = renderRange({ L, R, F }, 0, F - 1);
  const db = 20 * Math.log10(rms(r.R, 8000, 40000) / rms(r.L, 8000, 40000));
  check('Pan −0.5 puts the right channel at −6.0 dB', Math.abs(db + 6.02) < 0.3, `R/L = ${db.toFixed(2)} dB`);
}

// 6. Onset detection finds the hits in a click track
{
  const F = 200, L = new Float32Array(F * B), R = new Float32Array(F * B);
  const hits = [20, 55, 90, 131, 170];
  for (const f0 of hits) for (let i = 0; i < 5; i++) for (let b = 100; b < 900; b++) { L[(f0 + i) * B + b] = 0.7 - i * 0.12; R[(f0 + i) * B + b] = 0.7 - i * 0.12; }
  for (let f = 0; f < F; f++) for (let b = 300; b < 320; b++) { L[f * B + b] = Math.max(L[f * B + b], 0.3); R[f * B + b] = Math.max(R[f * B + b], 0.3); } // steady tone underneath
  const on = detectOnsets({ L, R }, F, 0, F - 1, 0.5);
  const ok = on.length === hits.length && hits.every((h, i) => Math.abs(on[i] - h) <= 1);
  check('Onset detection finds every hit (±1 frame)', ok, `expected ${hits.join(',')} got ${on.join(',')}`);
}

// 7. Loudness safety: a solid wall of paint is capped (no full-scale blast)
{
  const F = 120, L = new Float32Array(F * B).fill(0.62), R = new Float32Array(F * B).fill(0.62);
  const r = renderRange({ L, R, F }, 0, F - 1);
  let pk = 0; for (let i = 4 * H; i < (F - 4) * H; i++) pk = Math.max(pk, Math.abs(r.L[i]));
  const db = 20 * Math.log10(rms(r.L, 4 * H, (F - 4) * H));
  check('A solid wall of paint stays below full scale (RMS ≤ −13 dB)', db <= -13 && pk < 1.2, `RMS ${db.toFixed(1)} dBFS, peak ${pk.toFixed(2)}`);
}

// 8. Byte grids (what the synth worker stores) sound the same as float grids
{
  const F = 160, Lf = new Float32Array(F * B), Rf = new Float32Array(F * B);
  for (let f = 0; f < F; f++) for (const [b, v] of [[300, 0.73], [431, 0.61], [520, 0.47]]) { Lf[f * B + b] = v; Rf[f * B + b] = v; }
  const q = (a) => Uint8Array.from(a, v => Math.round(v * 255));
  const a = renderRange({ L: Lf, R: Rf, F }, 0, F - 1), b = renderRange({ L: q(Lf), R: q(Rf), F }, 0, F - 1);
  const db = 20 * Math.log10(rms(b.L, 8 * H, (F - 8) * H) / rms(a.L, 8 * H, (F - 8) * H));
  check('8-bit grids render within 0.15 dB of float grids', Math.abs(db) < 0.15, `level difference ${db.toFixed(3)} dB (a quarter of the memory)`);
}

runTrickTests(check);

// 9. Render speed
{
  const F = 172, L = new Float32Array(F * B), R = new Float32Array(F * B);
  for (let f = 0; f < F; f++) for (let b = 200; b < 400; b += 3) { L[f * B + b] = 0.6; R[f * B + b] = 0.6; }
  const t = performance.now(); renderRange({ L, R, F }, 0, F - 1); const ms = performance.now() - t;
  check('Re-render of a 2 s region < 300 ms', ms < 300, `${ms.toFixed(0)} ms (67 partials per frame)`);
}

const out = document.getElementById('out');
let pass = 0;
for (const r of results) {
  if (r.pass) pass++;
  const li = document.createElement('li');
  li.className = r.pass ? 'pass' : 'fail';
  li.innerHTML = `<b>${r.pass ? 'PASS' : 'FAIL'}</b> ${r.name}<br><small>${r.detail}</small>`;
  out.append(li);
}
document.getElementById('sum').textContent = `${pass} / ${results.length} passed`;
window.testResults = results;
