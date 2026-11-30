// Rhythm placer: paints a classic rhythm (or a Euclidean one) across the selection or the
// whole canvas. The palette (Rhythms button) drives it; it is also a normal trick.
import { icon } from '../../ui/icons.js';
import { RHYTHMS, getRhythm, euclidRhythm, VOICES } from '../../rhythms/library.js';
import { drawVoice, levelOf, stepFrames } from '../../rhythms/drums.js';

export function placeRhythm(ctx, rhythm, { bpm, tune = true, f0 = ctx.sel.f0, f1 = ctx.sel.f1 } = {}) {
  const sf = stepFrames(rhythm, bpm || rhythm.bpm);
  const tonicHz = tune ? ctx.tuning.tonicHz || 0 : 0;
  const rand = ctx.dsp.rand(rhythm.steps * 131 + 7);
  let n = 0;
  for (let step = 0; ; step++) {
    const f = f0 + step * sf;
    if (f > f1) break;
    const i = step % rhythm.steps;
    for (const [voice, pat] of Object.entries(rhythm.voices)) {
      const lv = levelOf(pat[i]);
      if (lv) { drawVoice(ctx, voice, Math.round(f), lv, { pan: VOICES[voice]?.pan || 0, tonicHz, rand }); n++; }
    }
  }
  return { hits: n, stepFrames: sf };
}

export const rhythm = {
  id: 'rhythm', name: 'Rhythm', kind: 'generator', menu: 'Make', icon: icon('drum'), palette: true,
  hint: 'Paints a rhythm from the palette across the selection (or everything).',
  sourceCard: { title: 'Rhythm palette', origin: 'Toussaint, "The Euclidean algorithm generates traditional musical rhythms" (2005); regional timelines, durub, aksak, tala thekas, flamenco compás', text: 'Each voice is a step pattern painted as spectral drums (falling-sine low drum, tone+noise snare/tek, noise shaker, two-partial wooden bell, flammed clap). Pitched parts fold the tonic into each drum\'s range, so the kit is in the key you set.' },
  params: [
    { id: 'rhythm', label: 'Rhythm', type: 'choice', default: 'son-clave', options: RHYTHMS.map(r => ({ value: r.id, label: r.name })) },
    { id: 'bpm', label: 'Speed (BPM)', type: 'range', min: 40, max: 420, step: 1, default: 0, lab: true },
    { id: 'tune', label: 'Tune drums to the key', type: 'bool', default: true, lab: true },
    { id: 'ek', label: 'Euclid onsets k', type: 'range', min: 1, max: 16, step: 1, default: 5, lab: true },
    { id: 'en', label: 'Euclid steps n', type: 'range', min: 2, max: 24, step: 1, default: 8, lab: true },
    { id: 'er', label: 'Euclid rotation', type: 'range', min: 0, max: 23, step: 1, default: 0, lab: true },
  ],
  apply(ctx, p) {
    const r = p.rhythm === 'euclid' ? euclidRhythm(p.ek, p.en, p.er) : getRhythm(p.rhythm);
    if (!r) return;
    placeRhythm(ctx, r, { bpm: p.bpm || r.bpm, tune: p.tune });
  },
};

export default [rhythm];
