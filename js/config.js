// CLYPT core constants and the one true frequency <-> bin mapping.
// The internal grid is fixed; every view (axes) is a mapping on top of it.

export const SR = 44100;          // sample rate
export const N = 2048;            // FFT size
export const H = 512;             // hop (4x overlap, Hann COLA)
export const B = 1024;            // log-spaced bins per frame
export const FMIN = 27.5;         // A0
export const OCTAVES = 9.5;       // 27.5 Hz .. ~19912 Hz
export const FMAX = FMIN * Math.pow(2, OCTAVES);
export const FPS = SR / H;        // frames per second (~86.13)
export const BINS_PER_OCT = (B - 1) / OCTAVES; // ~107.7 (≈ 11.1 cents per bin)
export const DB_RANGE = 60;       // v in [0,1] spans -60 dB .. 0 dB

/** Centre frequency (Hz) of fractional bin b. */
export function binFreq(b) { return FMIN * Math.pow(2, b / BINS_PER_OCT); }
/** Fractional bin of frequency f (Hz). */
export function freqBin(f) { return BINS_PER_OCT * Math.log2(Math.max(f, 1e-9) / FMIN); }
export const REF_AMP = 0.25;     // v = 1 is one partial at -12 dBFS (headroom for dense paint)
/** Perceptual value v (0..1) -> linear amplitude. */
export function vToAmp(v) { return v <= 0 ? 0 : REF_AMP * Math.pow(10, (v - 1) * DB_RANGE / 20); }
/** Linear amplitude -> perceptual value, clamped to [0,1]. */
export function ampToV(a) { if (a <= 0) return 0; const v = 1 + 20 * Math.log10(a / REF_AMP) / DB_RANGE; return v < 0 ? 0 : v > 1 ? 1 : v; }
/** Amplitude ratio -> change in v (dB-domain addition). */
export function ratioToDv(r) { return r <= 0 ? -1 : 20 * Math.log10(r) / DB_RANGE; }
export function secondsToFrames(s) { return Math.round(s * FPS); }
export function framesToSeconds(f) { return f / FPS; }
export function midiToFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }
export function freqToMidi(f) { return 69 + 12 * Math.log2(f / 440); }
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function noteName(f) {
  const m = freqToMidi(f), r = Math.round(m), c = Math.round((m - r) * 100);
  return `${NAMES[((r % 12) + 12) % 12]}${Math.floor(r / 12) - 1}${c ? (c > 0 ? ' +' : ' ') + c + '¢' : ''}`;
}

// Stereo: pan in [-1,1] -> amplitude gains (balance law: centre = both full).
export function panGains(p) { return [Math.min(1, 1 - p), Math.min(1, 1 + p)]; }
/** Pan as additive offsets in v (amplitude gains expressed on the 60 dB scale). */
export function panDv(p) { return panGains(p).map(g => (g <= 0 ? -2 : 20 * Math.log10(g) / DB_RANGE)); }
/** Apply a pan to a loudness value: returns [vL, vR]. */
export function panV(v, p) { const [a, b] = panDv(p); return [Math.max(0, v + a), Math.max(0, v + b)]; }
/** Display pan of a cell from its two v values (amplitude ratio, not v difference). */
export function cellPan(l, r) {
  if (l <= 0 && r <= 0) return 0;
  if (l <= 0) return 1; if (r <= 0) return -1;
  const d = r - l; // in v units; amplitude ratio = 10^(3d)
  return d >= 0 ? 1 - Math.pow(10, -d * DB_RANGE / 20) : Math.pow(10, d * DB_RANGE / 20) - 1;
}
