// Blend modes as audio. "Modifier" layers make no sound of their own; they change the
// nearest sounding layer below them (like a clipping mask).
import { icon } from '../../ui/icons.js';

export const add = {
  id: 'add', name: 'Mix', kind: 'blend', icon: icon('plus'), modifier: false,
  hint: 'This layer plays along with the others.',
  sourceCard: { title: 'Mix (add)', origin: 'Mixing desk', text: 'The layer is rendered on its own and summed with the rest; opacity is its volume.' },
  combine: (base) => base,
};
export const multiply = {
  id: 'multiply', name: 'Filter', kind: 'blend', icon: icon('leaf'), modifier: true,
  hint: 'This layer works like a sieve on the layer below: where it is dark, the sound underneath gets quieter.',
  sourceCard: { title: 'Multiply = spectral filter', origin: 'Photoshop Multiply; cross-synthesis / vocoding', text: 'Multiplying amplitudes is adding in dB: v′ = v + opacity·(m − 1). Bright modifier cells pass the layer below, dark ones cut it, so painting the modifier draws a time-varying EQ.' },
  combine: (base, m, o) => { if (base <= 0) return 0; const v = base + o * (m - 1); return v > 0 ? v : 0; },
};
export const mask = {
  id: 'mask', name: 'Gate', kind: 'blend', icon: icon('select'), modifier: true,
  hint: 'Only the parts you paint on this layer let the sound below through.',
  sourceCard: { title: 'Mask = gate', origin: 'Photoshop layer mask; noise gate', text: 'A soft binary gate: any modifier cell at −40 dB or louder passes the layer below; unpainted cells silence it (scaled by opacity).' },
  combine: (base, m, o) => base * (1 - o * (1 - Math.min(1, m * 3))),
};

export default [add, multiply, mask];
