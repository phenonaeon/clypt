// Tunings and scales. A scale is a list of cents (from the root) plus a period in cents.
// Supports Scala .scl files (the same idea as CDP's quantise-to-a-text-file).
import { freqBin, binFreq, midiToFreq, FMIN, FMAX } from '../config.js';

const ratio = (a, b) => 1200 * Math.log2(a / b);
const steps = (arr) => arr.map(x => x * 100);

export const SCALES = {
  chromatic:   { name: 'All notes',        cents: steps([0,1,2,3,4,5,6,7,8,9,10,11]), period: 1200 },
  major:       { name: 'Happy (major)',    cents: steps([0,2,4,5,7,9,11]), period: 1200 },
  minor:       { name: 'Sad (minor)',      cents: steps([0,2,3,5,7,8,10]), period: 1200 },
  pentatonic:  { name: 'Five-note',        cents: steps([0,2,4,7,9]), period: 1200 },
  minpent:     { name: 'Minor five-note',  cents: steps([0,3,5,7,10]), period: 1200 },
  blues:       { name: 'Blues',            cents: steps([0,3,5,6,7,10]), period: 1200 },
  dorian:      { name: 'Dorian',           cents: steps([0,2,3,5,7,9,10]), period: 1200 },
  phrygian:    { name: 'Phrygian',         cents: steps([0,1,3,5,7,8,10]), period: 1200 },
  lydian:      { name: 'Lydian',           cents: steps([0,2,4,6,7,9,11]), period: 1200 },
  mixolydian:  { name: 'Mixolydian',       cents: steps([0,2,4,5,7,9,10]), period: 1200 },
  wholetone:   { name: 'Whole tone',       cents: steps([0,2,4,6,8,10]), period: 1200 },
  justmajor:   { name: 'Just major',       cents: [1, 9/8, 5/4, 4/3, 3/2, 5/3, 15/8].map(r => ratio(r, 1)), period: 1200 },
  // World tunings. Maqam degrees use the quarter-tone (50 ¢) notation; players inflect them.
  rast:        { name: 'Maqam Rast',       cents: [0, 200, 350, 500, 700, 900, 1050], period: 1200 },
  bayati:      { name: 'Maqam Bayati',     cents: [0, 150, 300, 500, 700, 800, 1000], period: 1200 },
  // Gamelan tunings differ from ensemble to ensemble: these are idealised models
  slendro:     { name: 'Sléndro (≈ model)', cents: [0, 240, 480, 720, 960], period: 1200 },
  pelog:       { name: 'Pélog (≈ model)',   cents: [0, 133, 267, 667, 800, 933, 1067], period: 1200 },
  bohlenpierce:{ name: 'Bohlen–Pierce',    cents: Array.from({ length: 13 }, (_, i) => i * ratio(3, 1) / 13), period: ratio(3, 1) },
};

/** Parse a Scala .scl file. Returns { name, cents, period }. */
export function parseScl(text) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => !l.startsWith('!'));
  if (lines.length < 2) throw new Error('This .scl file is too short.');
  const name = lines[0] || 'Custom scale';
  const count = parseInt(lines[1], 10);
  if (!(count > 0)) throw new Error('The .scl file does not say how many notes it has.');
  const vals = [];
  for (let i = 2; i < lines.length && vals.length < count; i++) {
    const tok = lines[i].split(/\s+/)[0];
    if (!tok) continue;
    if (tok.includes('.')) vals.push(parseFloat(tok));
    else if (tok.includes('/')) { const [a, b] = tok.split('/').map(Number); vals.push(ratio(a, b)); }
    else vals.push(ratio(parseInt(tok, 10), 1));
  }
  if (vals.length !== count || vals.some(v => !isFinite(v))) throw new Error('Some notes in the .scl file could not be read.');
  const period = vals[vals.length - 1];
  return { name, cents: [0, ...vals.slice(0, -1)], period };
}

/** All scale frequencies in [FMIN, FMAX] for a root MIDI note. */
export function scaleFreqs(scale, rootMidi = 60) {
  const root = midiToFreq(rootMidi), out = [];
  const pr = scale.period / 1200;
  const kMin = Math.floor(Math.log2(FMIN / root) / pr) - 1, kMax = Math.ceil(Math.log2(FMAX / root) / pr) + 1;
  for (let k = kMin; k <= kMax; k++) {
    for (const c of scale.cents) {
      const f = root * Math.pow(2, (k * scale.period + c) / 1200);
      if (f >= FMIN && f <= FMAX) out.push({ f, root: c === 0 });
    }
  }
  return out.sort((a, b) => a.f - b.f);
}

/** Sorted fractional bins of scale notes, for fast snapping. */
export function scaleBins(scale, rootMidi) { return scaleFreqs(scale, rootMidi).map(x => freqBin(x.f)); }

export function snapBin(bins, b) {
  let lo = 0, hi = bins.length - 1;
  if (hi < 0) return b;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (bins[m] < b) lo = m; else hi = m; }
  return Math.abs(bins[lo] - b) <= Math.abs(bins[hi] - b) ? bins[lo] : bins[hi];
}

export { binFreq };
