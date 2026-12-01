// Checks for the tricks added from the user-testing report. Run from dsp.test.js.
import { H, B, FPS, freqBin, binFreq, vToAmp } from '../js/config.js';
import { renderRange, analyse } from '../js/dsp/synthcore.js';
import { createCtx, seededRand } from '../js/tricks/ctxcore.js';
import { splitHits, splitNoise, denoise, voiceSize, onsetEnvelope, trackBeats } from '../js/tricks/builtin/separate.js';
import { glide, ringMod, morph, superStretch, phase as phaseGame, drone } from '../js/tricks/builtin/make.js';
import { ksLevel, chord } from '../js/tricks/builtin/brushes2.js';
import { SCALES, scaleBins } from '../js/dsp/tuning.js';

const rms = (x, a = 0, z = x.length) => { let s = 0; for (let i = a; i < z; i++) s += x[i] * x[i]; return Math.sqrt(s / (z - a)); };
const grid = (F) => [new Float32Array(F * B), new Float32Array(F * B)];
const setBoth = (L, R, k, v) => { L[k] = v; R[k] = v; };

export function runTrickTests(check) {
  // Split notes and hits
  {
    const F = 200, [L, R] = grid(F), tb = Math.round(freqBin(330));
    for (let f = 0; f < F; f++) setBoth(L, R, f * B + tb, 0.8);
    for (const f0 of [30, 80, 130, 180]) for (let b = 200; b < 900; b++) setBoth(L, R, f0 * B + b, 0.7);
    const c = createCtx({ L, R, F });
    splitHits.apply(c, { keep: 'a', other: true, tw: 17, pw: 17, power: 2 });
    const hL = c.newLayers[0].L;
    const toneKept = L[100 * B + tb], toneMoved = hL[100 * B + tb], clickKept = L[80 * B + 500], clickMoved = hL[80 * B + 500];
    const sum = vToAmp(clickKept) ** 2 + vToAmp(clickMoved) ** 2, orig = vToAmp(0.7) ** 2, sdb = 10 * Math.log10(sum / orig);
    check('Split notes/hits: tone → Notes, clicks → Hits, parts add back up',
      toneKept > 0.78 && toneMoved < 0.05 && clickMoved > 0.68 && clickKept < 0.05 && Math.abs(sdb) < 0.5,
      `tone kept ${toneKept.toFixed(2)} / moved ${toneMoved.toFixed(2)}; click kept ${clickKept.toFixed(2)} / moved ${clickMoved.toFixed(2)}; parts sum to ${sdb.toFixed(2)} dB`);
  }

  // Split tone and noise
  {
    const F = 150, [L, R] = grid(F), rnd = seededRand(5), tb = 400;
    for (let f = 0; f < F; f++) { setBoth(L, R, f * B + tb, 0.8); for (let b = 600; b < 800; b++) if (rnd() < 0.15) setBoth(L, R, f * B + b, 0.4); }
    let before = 0; for (let f = 0; f < F; f++) for (let b = 600; b < 800; b++) before += L[f * B + b] > 0;
    splitNoise.apply(createCtx({ L, R, F }), { keep: 'a', other: true, len: 6, lobe: 2 });
    let left = 0; for (let f = 0; f < F; f++) for (let b = 600; b < 800; b++) left += L[f * B + b] > 0.01;
    check('Split tone/noise keeps the held tone and moves the speckle', L[75 * B + tb] > 0.79 && left / before < 0.1,
      `tone ${L[75 * B + tb].toFixed(2)}; ${left} of ${before} noise cells left with the tone`);
  }

  // Clean the hiss
  {
    const F = 200, [L, R] = grid(F), rnd = seededRand(9);
    for (let f = 0; f < F; f++) for (let b = 300; b < 700; b++) setBoth(L, R, f * B + b, 0.3 + 0.04 * (rnd() - 0.5));
    for (let f = 50; f < 120; f++) setBoth(L, R, f * B + 500, 0.85);
    const pow = () => { let s = 0, n = 0; for (let f = 0; f < F; f++) for (let b = 320; b < 480; b++) { s += vToAmp(L[f * B + b]) ** 2; n++; } return s / n; };
    const n0 = pow();
    denoise.apply(createCtx({ L, R, F }), { alpha: 1.5, pct: 0.15, floor: 0.06 });
    const dn = 10 * Math.log10(pow() / n0), dt = 20 * Math.log10(vToAmp(L[80 * B + 500]) / vToAmp(0.85));
    check('Clean the hiss: hiss down > 10 dB, tone within 1 dB', dn < -10 && Math.abs(dt) < 1, `hiss ${dn.toFixed(1)} dB, tone ${dt.toFixed(2)} dB`);
  }

  // Voice size
  {
    const F = 20, [L, R] = grid(F), f0 = 150, fmt = 900, hs = [];
    for (let n = 1; n * f0 < 5000; n++) {
      const b = Math.round(freqBin(n * f0)), v = Math.max(0, 0.85 - 0.25 * Math.abs(Math.log2(n * f0 / fmt)));
      hs.push(b); for (let f = 0; f < F; f++) setBoth(L, R, f * B + b, v);
    }
    const loud = () => hs.reduce((best, b) => (L[10 * B + b] > L[10 * B + best] ? b : best), hs[0]);
    const before = binFreq(loud());
    voiceSize.apply(createCtx({ L, R, F }), { ratio: 1.5 });
    let off = 0; for (let b = 0; b < B; b++) if (L[10 * B + b] > 0 && !hs.includes(b)) off++;
    const after = binFreq(loud());
    check('Voice size moves the formant and keeps the notes', off === 0 && after / before > 1.3, `loudest harmonic ${before.toFixed(0)} → ${after.toFixed(0)} Hz; ${off} cells off the harmonics`);
  }

  // Find the tempo
  {
    const F = 1200, [L, R] = grid(F), per = 60 * FPS / 100;
    for (let k = 0; ; k++) {
      const f = Math.round(20 + k * per); if (f >= F - 3) break;
      for (let i = 0; i < 3; i++) for (let b = 100; b < 800; b++) setBoth(L, R, (f + i) * B + b, 0.7 - i * 0.2);
    }
    const r = trackBeats(onsetEnvelope(createCtx({ L, R, F }), 0, F - 1, 0, B - 1), FPS, { around: 120, tight: 100 });
    const ph = (((r.phase - 20) % per) + per) % per;
    check('Find the tempo: 100 BPM within 1 %, first beat on time', Math.abs(r.bpm - 100) < 1 && Math.min(ph, per - ph) < 1.5,
      `${r.bpm.toFixed(2)} BPM, ${r.beats.length} beats, first beat at frame ${r.phase.toFixed(1)} (true 20)`);
  }

  // Find the tempo on a kick / snare / hat groove (kick and snare alternate): 120, not 60
  {
    const F = 1100, [L, R] = grid(F), beat = 0.5 * FPS, rnd = seededRand(4);
    for (let k = 0; (k + 1) * beat < F - 8; k++) {
      const f0 = Math.round(k * beat);
      if (k % 2 === 0) for (let i = 0; i < 16; i++) { const b = Math.round(freqBin(48 + 72 * Math.exp(-i / 2.5))); for (let d = -1; d <= 1; d++) setBoth(L, R, (f0 + i) * B + b + d, 0.88 - i * 0.035); }
      else for (let i = 0; i < 6; i++) for (let b = 480; b < 650; b++) if (rnd() < 0.35) setBoth(L, R, (f0 + i) * B + b, 0.62 - i * 0.07);
      const fh = Math.round(f0 + beat / 2);
      for (let i = 0; i < 2; i++) for (let b = 820; b < 920; b++) if (rnd() < 0.3) setBoth(L, R, (fh + i) * B + b, 0.5 - i * 0.15);
    }
    const r = trackBeats(onsetEnvelope(createCtx({ L, R, F }), 0, F - 1, 0, B - 1), FPS, { around: 120, tight: 100 });
    check('Find the tempo: kick/snare groove at 120 BPM is not halved', Math.abs(r.bpm - 120) < 1.2, `${r.bpm.toFixed(2)} BPM`);
  }

  // Endless glide
  {
    const F = 172, [L, R] = grid(F);
    glide.apply(createCtx({ L, R, F }), { cycle: 2, dir: 'up', style: 'glide', strength: 0.8, pan: 0 });
    const lit = (f) => { const o = []; for (let b = 0; b < B; b++) if (L[f * B + b] > 0) o.push(b); return o; };
    const a = lit(10), b = lit(30), gaps = a.slice(1).map((x, i) => x - a[i]);
    check('Endless glide: tones an octave apart, rising together', gaps.length >= 3 && gaps.every(g => Math.abs(g - 107.7) <= 1.5) && b[1] > a[1],
      `gaps ${gaps.join(',')} bins; second tone ${a[1]} → ${b[1]}`);
  }

  // Ring modulator
  {
    const F = 120, [L, R] = grid(F), b440 = Math.round(freqBin(440));
    for (let f = 0; f < F; f++) setBoth(L, R, f * B + b440, 0.8);
    ringMod.apply(createCtx({ L, R, F }), { fc: 100, key: false, mix: 1 });
    const lit = []; for (let b = 0; b < B; b++) if (L[60 * B + b] > 0.01) lit.push(binFreq(b));
    const want = [binFreq(Math.round(freqBin(binFreq(b440) - 100))), binFreq(Math.round(freqBin(binFreq(b440) + 100)))];
    check('Ring modulator: 440 Hz with a 100 Hz carrier → 340 + 540 Hz', lit.length === 2 && Math.abs(lit[0] - want[0]) < 0.5 && Math.abs(lit[1] - want[1]) < 0.5,
      `lit at ${lit.map(x => x.toFixed(1)).join(', ')} Hz`);
  }

  // Morph
  {
    const F = 101, [La, Ra] = grid(F), [Lb, Rb] = grid(F);
    for (let f = 0; f < F; f++) { setBoth(La, Ra, f * B + 400, 0.8); setBoth(Lb, Rb, f * B + 420, 0.8); }
    morph.apply(createCtx({ L: La, R: Ra, F, layers: () => ({ L: Lb, R: Rb }) }), { source: 'x', reach: 1, match: 3 });
    const pk = (f) => { let best = 0; for (let b = 0; b < B; b++) if (La[f * B + b] > La[f * B + best]) best = b; return best; };
    check('Morph glides a partial from one pitch to the other', pk(0) === 400 && pk(50) === 410 && pk(100) === 420, `peak bin ${pk(0)} → ${pk(50)} → ${pk(100)}`);
  }

  // Super-stretch
  {
    const F = 400, [L, R] = grid(F);
    for (let f = 10; f < 30; f++) for (let b = 300; b < 310; b++) setBoth(L, R, f * B + b, 0.7);
    superStretch.apply(createCtx({ L, R, F, sel: { f0: 10, f1: 29, b0: 0, b1: B - 1, mask: null } }), { k: 8, win: 0.25, shimmer: 0.3 });
    let last = 0; for (let f = 0; f < F; f++) for (let b = 295; b < 315; b++) if (L[f * B + b] > 0.3) last = f;
    check('Super-stretch ×8: 20 frames become about 160', last - 9 >= 150 && last - 9 <= 170, `${last - 9} frames long`);
  }

  // Phase game
  {
    const F = 600, [L, R] = grid(F);
    for (let f = 0; f < 3; f++) setBoth(L, R, f * B + 500, 0.8);
    phaseGame.apply(createCtx({ L, R, F, sel: { f0: 0, f1: 49, b0: 0, b1: B - 1, mask: null } }), { drift: 4, repeats: 10, width: 0.7 });
    const on = (A, th) => { const o = []; for (let f = 1; f < F; f++) if (A[f * B + 500] > th && !(A[(f - 1) * B + 500] > th)) o.push(f); return o; };
    // left copy is louder on L, right copy louder on R
    const left = on(L, 0.79), right = on(R, 0.79);
    check('Phase game: left copy every 50 frames, right copy every 48', left[0] === 50 && left[1] === 100 && right[0] === 48 && right[1] === 96,
      `left ${left.slice(0, 4).join(',')}…; right ${right.slice(0, 4).join(',')}…`);
  }

  // Pluck (Karplus–Strong decay)
  {
    const f0 = 220, at = (n, s) => ksLevel(f0, n, s, 2, 0.14) - ksLevel(f0, n, 0, 2, 0.14);
    check('Pluck: fundamental falls 60 dB in its ring time, harmonic 20 falls faster', Math.abs(at(1, 2) + 60) < 0.5 && at(20, 1) < at(1, 1) - 3,
      `n=1 after 2 s ${at(1, 2).toFixed(1)} dB; at 1 s n=1 ${at(1, 1).toFixed(1)} dB, n=20 ${at(20, 1).toFixed(1)} dB`);
  }

  // Chord brush: C major key, brush on E → E G B (minor triad from the scale)
  {
    const bins = scaleBins(SCALES.major, 60), ctx = { tuning: { bins, scale: 'major' } };
    const tones = chord.tones(ctx, freqBin(329.63), { chord: 'triad' }).map(b => binFreq(b).toFixed(1));
    check('Chord brush builds chords from the scale (E in C major → E G B)', tones.join(',') === '329.6,392.0,493.9', `${tones.join(', ')} Hz`);
  }

  // Drone follows the key
  {
    const F = 300, [L, R] = grid(F);
    drone.apply(createCtx({ L, R, F, tuning: { bins: [], root: 62 } }), { cycle: 3.2, first: 'pa', octave: 0, buzz: 0.7, strength: 0.75 });
    const d3 = Math.round(freqBin(146.83));
    check('Drone from the key: Sa is on the tonic (D → 146.8 Hz)', L[(Math.round(0.8 * FPS) + 5) * B + d3] > 0.3 || R[(Math.round(0.8 * FPS) + 5) * B + d3] > 0.3,
      `level at D3 during the second pluck: ${Math.max(L[(Math.round(0.8 * FPS) + 5) * B + d3], R[(Math.round(0.8 * FPS) + 5) * B + d3]).toFixed(2)}`);
  }

  // Imported noise keeps its energy when re-synthesised
  {
    const F = 160, pcm = new Float32Array(F * H), rnd = seededRand(3);
    for (let i = 0; i < pcm.length; i++) pcm[i] = 0.1 * (rnd() * 2 - 1);
    const g = analyse(pcm, F), r = renderRange({ L: g, R: g, F }, 0, F - 1);
    const db = 20 * Math.log10(rms(r.L, 8 * H, (F - 8) * H) / rms(pcm, 8 * H, (F - 8) * H));
    check('Edited imported noise keeps most of its loudness (within 4 dB)', Math.abs(db) < 4, `re-synthesised noise ${db.toFixed(1)} dB vs the original`);
  }
}
