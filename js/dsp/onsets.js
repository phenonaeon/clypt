// Onset detection on the log grid: half-wave-rectified spectral flux with an adaptive
// (moving-median) threshold and peak picking (Bello et al., 2005; Dixon, 2006).
import { B } from '../config.js';

/**
 * grids: { L, R } Float32Array(F*B); range f0..f1, optional bin range.
 * sensitivity 0..1 (higher finds more hits). Returns sorted frame indices.
 */
export function detectOnsets(grids, F, f0 = 0, f1 = F - 1, sensitivity = 0.5, b0 = 0, b1 = B - 1) {
  const n = f1 - f0 + 1;
  const flux = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const a = (f0 + i - 1) * B, z = (f0 + i) * B;
    let s = 0;
    for (let b = b0; b <= b1; b++) {
      const cur = Math.max(grids.L[z + b], grids.R[z + b]);
      const prev = Math.max(grids.L[a + b], grids.R[a + b]);
      const d = cur - prev;
      if (d > 0) s += d;
    }
    flux[i] = s;
  }
  let max = 0;
  for (let i = 0; i < n; i++) if (flux[i] > max) max = flux[i];
  if (max <= 0) return [];
  for (let i = 0; i < n; i++) flux[i] /= max;
  const win = 8, delta = 0.02 + (1 - sensitivity) * 0.3, minGap = 4;
  const out = [];
  let last = -1e9;
  const buf = [];
  for (let i = 1; i < n - 1; i++) {
    buf.length = 0;
    for (let j = Math.max(0, i - win); j <= Math.min(n - 1, i + win); j++) buf.push(flux[j]);
    buf.sort((x, y) => x - y);
    const med = buf[buf.length >> 1];
    if (flux[i] > med + delta && flux[i] >= flux[i - 1] && flux[i] > flux[i + 1] && i - last >= minGap) {
      out.push(f0 + i); last = i;
    }
  }
  return out;
}
