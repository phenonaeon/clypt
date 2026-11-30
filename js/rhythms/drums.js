// Spectral drum voices: each is painted into the grid, so a placed rhythm is ordinary,
// editable paint. Pitched parts follow the tonic when `tonicHz` is given.
import { freqBin, BINS_PER_OCT, FPS } from '../config.js';

const LEVEL = { X: 1, x: 0.82, g: 0.55 };
export const levelOf = (ch) => LEVEL[ch] || 0;

/** Fold a tonic frequency into [lo, hi). */
export function fold(f, lo, hi) { while (f < lo) f *= 2; while (f >= hi) f /= 2; return f; }

export function drawVoice(ctx, voice, f0, level, { pan = 0, tonicHz = 0, rand } = {}) {
  const s = (base) => base * (0.55 + 0.45 * level) + 0.0;
  const rnd = rand || ctx.dsp.rand((f0 * 7919) | 0);
  if (voice === 'low') {
    // falling sine (kick / dum / surdo / bayan): 2.4x -> 1x over ~160 ms
    const end = tonicHz ? fold(tonicHz, 42, 84) : 50;
    for (let i = 0; i < 15; i++) ctx.stamp(f0 + i, freqBin(end * (1 + 1.4 * Math.exp(-i / 2.3))), 0.6, 1.1, { strength: s(0.9) - i * 0.035, soft: 0, pan });
    for (let i = 0; i < 2; i++) ctx.stamp(f0 + i, freqBin(2500), 0.6, BINS_PER_OCT * 1.2, { strength: s(0.45) - i * 0.1, density: 0.25, rand: rnd, soft: 0.3, pan }); // beater click
  } else if (voice === 'mid') {
    // snare / tek: body tone + noise band
    const body = tonicHz ? fold(tonicHz, 160, 320) : 200;
    for (let i = 0; i < 4; i++) ctx.stamp(f0 + i, freqBin(body), 0.6, 0.9, { strength: s(0.78) - i * 0.12, soft: 0, pan });
    for (let i = 0; i < 7; i++) ctx.stamp(f0 + i, freqBin(2200), 0.6, BINS_PER_OCT * 1.4, { strength: s(0.66) - i * 0.07, density: 0.32, rand: rnd, soft: 0.3, pan });
  } else if (voice === 'high') {
    for (let i = 0; i < 3; i++) ctx.stamp(f0 + i, freqBin(9500), 0.6, BINS_PER_OCT * 0.8, { strength: s(0.55) - i * 0.14, density: 0.3, rand: rnd, soft: 0.2, pan });
  } else if (voice === 'bell') {
    // woody bell / clave: fundamental + free-bar overtone 2.76
    const f = tonicHz ? fold(tonicHz * 1.5, 1300, 2600) : 1900;
    for (let i = 0; i < 7; i++) {
      ctx.stamp(f0 + i, freqBin(f), 0.6, 0.7, { strength: s(0.86) - i * 0.07, soft: 0, pan });
      if (i < 3) ctx.stamp(f0 + i, freqBin(f * 2.76), 0.6, 0.7, { strength: s(0.6) - i * 0.12, soft: 0, pan });
    }
  } else if (voice === 'clap') {
    // three quick bursts (~12 ms apart) then a short tail
    for (let i = 0; i < 3; i++) ctx.stamp(f0 + i, freqBin(1600), 0.6, BINS_PER_OCT * 1.1, { strength: s(0.7), density: 0.38, rand: rnd, soft: 0.3, pan });
    for (let i = 3; i < 7; i++) ctx.stamp(f0 + i, freqBin(1400), 0.6, BINS_PER_OCT * 0.9, { strength: s(0.6) - (i - 3) * 0.1, density: 0.3, rand: rnd, soft: 0.3, pan });
  }
}

/** Frames per step for a rhythm at a tempo. */
export function stepFrames(rhythm, bpm) { return (60 / bpm / rhythm.beat) * FPS; }
