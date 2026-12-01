// Palette rendering. Colour = stereo position (pink left … neon yellow centre … violet right),
// brightness = loudness, painted over the duck-egg ground of the reference painting.
import { B, cellPan } from './config.js';

export const PALETTE = {
  ground: '#A9D4CF', bark: '#D9BC8C', ochre: '#C79A5B', mauve: '#94585C', ink: '#1F2826', leaf: '#1F5A45',
  ramp: ['#FF4F8B', '#F26A5A', '#FF8A2A', '#E8FF3A', '#8FE03A', '#2C5AA0', '#6A3F8F'],
};
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const G = hex(PALETTE.ground), LEAF = hex(PALETTE.leaf), INK = hex(PALETTE.ink);
const RAMP = PALETTE.ramp.map(hex);
const PAN_STEPS = 33, V_STEPS = 256;
const pack = (r, g, b) => (255 << 24) | (b << 16) | (g << 8) | r;

export function panColor(pan) {
  const x = (pan + 1) / 2 * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(x)), t = x - i;
  return RAMP[i].map((c, k) => Math.round(c + (RAMP[i + 1][k] - c) * t));
}
export const panCss = (pan) => `rgb(${panColor(pan).join(',')})`;

// LUT[pan][v]
const LUT = new Uint32Array(PAN_STEPS * V_STEPS);
for (let p = 0; p < PAN_STEPS; p++) {
  const c = panColor(p / (PAN_STEPS - 1) * 2 - 1);
  for (let v = 0; v < V_STEPS; v++) {
    const x = v / (V_STEPS - 1);
    const s = Math.min(1, Math.pow(x, 0.55) * 1.25);
    let col = G.map((g, k) => g + (c[k] - g) * s);
    if (x > 0.86) { const d = (x - 0.86) / 0.14 * 0.3; col = col.map((q, k) => q + (INK[k] - q) * d); } // loudest cells get an inked core
    LUT[p * V_STEPS + v] = pack(...col.map(Math.round));
  }
}
// v difference (r - l) -> display pan from the amplitude ratio
const D_STEPS = 513, PANTAB = new Float32Array(D_STEPS);
for (let i = 0; i < D_STEPS; i++) PANTAB[i] = cellPan(0.5, 0.5 + (i / (D_STEPS - 1) * 2 - 1));
const LEAF_LUT = new Uint32Array(V_STEPS);
for (let v = 0; v < V_STEPS; v++) { const s = Math.pow(v / 255, 0.8) * 0.85; LEAF_LUT[v] = pack(...G.map((g, k) => Math.round(g + (LEAF[k] - g) * s))); }

/** Ground with a faint painted-brush texture, for a w×h image. */
export function groundTexture(w, h) {
  const out = new Uint32Array(w * h);
  let s = 12345;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  const rowJ = new Float32Array(h); for (let y = 0; y < h; y++) rowJ[y] = (rnd() - 0.5) * 5;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const n = rowJ[y] + Math.sin(x * 0.013 + y * 0.004) * 2 + (rnd() - 0.5) * 3;
    out[y * w + x] = pack(...G.map(g => Math.max(0, Math.min(255, Math.round(g + n)))));
  }
  return out;
}

/**
 * Paint time pixels [i0, i1] of an ImageData-backed Uint32 buffer.
 * src: { L, R } Float32Array(F*B) to show, mod: optional { L, R } leaf overlay.
 */
export function paint(buf, tex, axes, F, src, mod, i0, i1) {
  const { frameAt, tOff, binLo, binHi, pOff } = axes, P = binLo.length;
  const L = src && src.L, R = src && src.R;
  const qs = L instanceof Uint8Array ? 1 / 255 : 1; // the combined picture is stored as bytes
  const glow = P > 0 && (binHi[P - 1] - binLo[0]) / P > 0.5; // fewer than 2 px per bin
  for (let i = i0; i <= i1; i++) {
    const fr = Math.floor(frameAt[i]), to = tOff[i];
    if (fr < 0 || fr >= F || !src) { for (let j = 0; j < P; j++) { const k = to + pOff[j]; buf[k] = tex[k]; } continue; }
    const o = fr * B;
    for (let j = 0; j < P; j++) {
      const lo = binLo[j], hi = binHi[j], k = to + pOff[j];
      let l = 0, r = 0, m = 0;
      if (hi < 0 || lo > B - 1) { buf[k] = tex[k]; continue; }
      if (hi - lo < 1) { const b = Math.min(B - 1, Math.max(0, Math.round((lo + hi) / 2))); l = L[o + b]; r = R[o + b]; if (mod) m = Math.max(mod.L[o + b], mod.R[o + b]); }
      else if (glow) {
        // thin bins: show each lit bin at least ~2 px tall (neighbours at 70%)
        const a = Math.max(0, Math.ceil(lo) - 1), z = Math.min(B - 1, Math.floor(hi) + 1);
        for (let b = a; b <= z; b++) {
          const wgt = b < lo || b > hi ? 0.7 : 1;
          const x1 = L[o + b] * wgt, x2 = R[o + b] * wgt;
          if (x1 > l) l = x1; if (x2 > r) r = x2;
          if (mod) { const q = Math.max(mod.L[o + b], mod.R[o + b]) * wgt; if (q > m) m = q; }
        }
      } else {
        const a = Math.max(0, Math.ceil(lo)), z = Math.min(B - 1, Math.floor(hi));
        for (let b = a; b <= z; b++) { if (L[o + b] > l) l = L[o + b]; if (R[o + b] > r) r = R[o + b]; if (mod) { const q = Math.max(mod.L[o + b], mod.R[o + b]); if (q > m) m = q; } }
      }
      l *= qs; r *= qs;
      const v = l > r ? l : r;
      if (v < 0.015) { buf[k] = m > 0.015 ? LEAF_LUT[(m * 255) | 0] : tex[k]; continue; }
      const pan = l <= 0 ? 1 : r <= 0 ? -1 : PANTAB[Math.round((r - l + 1) * 0.5 * (D_STEPS - 1))];
      const c = LUT[Math.round((pan + 1) * 0.5 * (PAN_STEPS - 1)) * V_STEPS + ((v * 255) | 0)];
      buf[k] = m > 0.015 && m > v ? LEAF_LUT[(m * 255) | 0] : c;
    }
  }
}
