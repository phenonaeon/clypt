// The example drawing a new visitor hears first: a little horn tune over a beat, and the
// word CLYPT hidden in the spectrum at the end (a nod to Windowlicker).
import { createCtx } from './tricks/ctxcore.js';
import { B, FPS, freqBin, midiToFreq, BINS_PER_OCT, ratioToDv } from './config.js';

const HORN = { r: [1, 2, 3, 4, 5, 6], a: [1, .8, .6, .42, .28, .16] };

export function drawDemo(doc) {
  const F = doc.F, beat = Math.round(0.5 * FPS);
  const trunk = doc.layers[0];
  trunk.name = 'Tune';
  const t = createCtx({ L: trunk.L, R: trunk.R, F });
  // C-pentatonic tune, 2 bars x 2
  const tune = [[72, 1], [74, 1], [76, 2], [79, 1], [76, 1], [74, 2], [72, 1], [69, 1], [72, 2], [74, 1], [76, 1], [79, 2], [81, 1], [79, 1], [76, 2], [74, 4]];
  let f = beat;
  for (const [m, len] of tune) {
    const dur = len * beat * 0.5, b0 = freqBin(midiToFreq(m));
    const pan = Math.sin(f / F * Math.PI * 2) * 0.7;
    if (f + dur >= F - 2.6 * FPS) break;
    HORN.r.forEach((r, i) => {
      const b = b0 + Math.log2(r) * BINS_PER_OCT, s0 = 0.82 + ratioToDv(HORN.a[i]);
      for (let k = 0; k < dur - 2; k++) t.stamp(f + k, b, 0.6, 0.7, { strength: s0 - (k / dur) * 0.12, pan, soft: 0 });
    });
    f += dur;
  }
  // a slow rising glide underneath
  for (let k = 0; k < F - 3 * FPS; k++) t.stamp(k, freqBin(110) + (k / F) * BINS_PER_OCT * 1.0, 0.6, 0.7, { strength: 0.55, pan: -0.4, soft: 0 });

  const beatL = doc.addLayer({ name: 'Beat' });
  doc.undo = []; doc.redo = []; doc.undoBytes = 0;
  const d = createCtx({ L: beatL.L, R: beatL.R, F, rand: null });
  const rnd = d.dsp.rand(42);
  for (let k = 0; k * beat < F - 2.6 * FPS; k++) {
    const f0 = k * beat;
    if (k % 2 === 0) { // kick: falling sine 120 -> 48 Hz, decaying
      for (let i = 0; i < 16; i++) d.stamp(f0 + i, freqBin(48 + 72 * Math.exp(-i / 2.5)), 0.6, 1.2, { strength: 0.88 - i * 0.035, soft: 0 });
    } else { // snare-ish: noise burst mid band
      for (let i = 0; i < 6; i++) d.stamp(f0 + i, freqBin(1800), 0.6, BINS_PER_OCT * 1.6, { strength: 0.62 - i * 0.07, density: 0.35, rand: rnd, soft: 0.3, pan: 0.2 });
    }
    // hats on the off-beats
    const fh = f0 + beat / 2;
    for (let i = 0; i < 2; i++) d.stamp(fh + i, freqBin(9000), 0.6, BINS_PER_OCT * 0.9, { strength: 0.5 - i * 0.15, density: 0.3, rand: rnd, soft: 0.2, pan: 0.6 });
  }
  // CLYPT written into the spectrum
  textToGrid(d, 'CLYPT', Math.round(F - 2.4 * FPS), F - 6, freqBin(1400), freqBin(9000), 0.78);
}

/** Rasterise text directly into grid coordinates (frames × log bins). */
export function textToGrid(ctx, str, f0, f1, b0, b1, strength) {
  const w = Math.max(1, Math.round(f1 - f0)), h = Math.max(1, Math.round(b1 - b0));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = 'center';
  let size = h; g.font = `800 ${size}px "Bricolage Grotesque", system-ui, sans-serif`;
  while (g.measureText(str).width > w * 0.94 && size > 6) { size -= 2; g.font = `800 ${size}px "Bricolage Grotesque", system-ui, sans-serif`; }
  g.fillText(str, w / 2, h / 2);
  const data = g.getImageData(0, 0, w, h).data;
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
    const a = data[(y * w + x) * 4 + 3] / 255;
    if (a < 0.2) continue;
    const f = f0 + x, b = Math.round(b1 - y);
    if (f < 0 || f >= ctx.F || b < 0 || b >= B) continue;
    const v = a * strength;
    if (v > ctx.raw.L[f * B + b]) ctx.raw.L[f * B + b] = v;
    if (v > ctx.raw.R[f * B + b]) ctx.raw.R[f * B + b] = v;
  }
}
