// Axes: the single mapping between screen pixels and the fixed internal grid.
// Time direction, pitch scale, flip, range and zoom are all view choices: switching them
// never changes the sound.
import { freqBin, binFreq, FMIN, FMAX } from './config.js';

export const PITCH_SCALES = {
  log:    { name: 'Musical (log)', fwd: f => Math.log2(f), inv: u => Math.pow(2, u) },
  keys:   { name: 'Piano keys',    fwd: f => Math.log2(f), inv: u => Math.pow(2, u) },
  linear: { name: 'Straight Hz',   fwd: f => f, inv: u => u },
  mel:    { name: 'Mel (hearing)', fwd: f => 2595 * Math.log10(1 + f / 700), inv: m => 700 * (Math.pow(10, m / 2595) - 1) },
  bark:   { name: 'Bark (ear bands)', fwd: f => 26.81 * f / (1960 + f) - 0.53, inv: z => 1960 * (z + 0.53) / (26.28 - z) },
};
export const TIME_DIRS = { ltr: 'Left → right', rtl: 'Right → left', ttb: 'Top → bottom', btt: 'Bottom → top' };

export function defaultAxes(F) {
  return { timeDir: 'ltr', pitchFlip: false, pitchScale: 'log', fLo: 40, fHi: 16000, t0: 0, t1: F };
}

export class Axes {
  constructor(state, W = 1, H = 1) { this.s = state; this.resize(W, H); }
  resize(W, H) { this.W = Math.max(1, W | 0); this.H = Math.max(1, H | 0); this.build(); }
  get horizontal() { return this.s.timeDir === 'ltr' || this.s.timeDir === 'rtl'; }
  get timeLen() { return this.horizontal ? this.W : this.H; }
  get pitchLen() { return this.horizontal ? this.H : this.W; }
  clampRange(F) {
    const s = this.s;
    s.fLo = Math.max(FMIN, Math.min(s.fLo, FMAX / 1.5)); s.fHi = Math.min(FMAX, Math.max(s.fHi, s.fLo * 1.5));
    const span = Math.max(16, Math.min(F, s.t1 - s.t0));
    s.t0 = Math.max(0, Math.min(s.t0, F - span)); s.t1 = s.t0 + span;
  }

  // u-coordinates: uT along time (0 = start), uP along pitch (0 = low)
  pixToU(x, y) {
    const { W, H } = this, d = this.s.timeDir;
    let uT, uP;
    if (d === 'ltr') { uT = x / W; uP = 1 - y / H; }
    else if (d === 'rtl') { uT = 1 - x / W; uP = 1 - y / H; }
    else if (d === 'ttb') { uT = y / H; uP = x / W; }
    else { uT = 1 - y / H; uP = x / W; }
    if (this.s.pitchFlip) uP = 1 - uP;
    return [uT, uP];
  }
  uToPix(uT, uP) {
    const { W, H } = this, d = this.s.timeDir;
    if (this.s.pitchFlip) uP = 1 - uP;
    if (d === 'ltr') return [uT * W, (1 - uP) * H];
    if (d === 'rtl') return [(1 - uT) * W, (1 - uP) * H];
    if (d === 'ttb') return [uP * W, uT * H];
    return [uP * W, (1 - uT) * H];
  }
  uToFrame(uT) { return this.s.t0 + uT * (this.s.t1 - this.s.t0); }
  frameToU(f) { return (f - this.s.t0) / (this.s.t1 - this.s.t0); }
  uToFreq(uP) { const sc = PITCH_SCALES[this.s.pitchScale]; const a = sc.fwd(this.s.fLo), b = sc.fwd(this.s.fHi); return sc.inv(a + uP * (b - a)); }
  freqToU(f) { const sc = PITCH_SCALES[this.s.pitchScale]; const a = sc.fwd(this.s.fLo), b = sc.fwd(this.s.fHi); return (sc.fwd(f) - a) / (b - a); }
  uToBin(uP) { return freqBin(this.uToFreq(uP)); }
  binToU(b) { return this.freqToU(binFreq(b)); }

  /** Screen point -> { frame, bin } (fractional). */
  toGrid(x, y) { const [uT, uP] = this.pixToU(x, y); return { frame: this.uToFrame(uT), bin: this.uToBin(uP), uT, uP }; }
  /** Grid point -> screen [x, y]. */
  toPix(frame, bin) { return this.uToPix(this.frameToU(frame), this.binToU(bin)); }

  /** Local size of one screen pixel in grid units at a point: { df, db }. */
  pixelScale(x, y) {
    const a = this.toGrid(x, y);
    const bx = this.toGrid(x + 1, y), by = this.toGrid(x, y + 1);
    return { df: Math.max(Math.abs(bx.frame - a.frame), Math.abs(by.frame - a.frame)), db: Math.max(Math.abs(bx.bin - a.bin), Math.abs(by.bin - a.bin)) };
  }

  /** Precompute renderer lookups: pixel index = tOff[i] + pOff[j]. */
  build() {
    const T = this.timeLen, P = this.pitchLen, { W, H } = this, d = this.s.timeDir;
    this.frameAt = new Float64Array(T);
    this.tOff = new Int32Array(T);
    for (let i = 0; i < T; i++) {
      this.frameAt[i] = this.uToFrame((i + 0.5) / T);
      if (d === 'ltr') this.tOff[i] = i; else if (d === 'rtl') this.tOff[i] = W - 1 - i;
      else if (d === 'ttb') this.tOff[i] = i * W; else this.tOff[i] = (H - 1 - i) * W;
    }
    this.binLo = new Float64Array(P); this.binHi = new Float64Array(P); this.pOff = new Int32Array(P);
    for (let j = 0; j < P; j++) {
      this.binLo[j] = this.uToBin(j / P); this.binHi[j] = this.uToBin((j + 1) / P);
      const jj = this.s.pitchFlip ? P - 1 - j : j;
      this.pOff[j] = this.horizontal ? (H - 1 - jj) * W : jj;
    }
  }
}
