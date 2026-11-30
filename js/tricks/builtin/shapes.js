// Shape tricks: rectangle (block / cluster) and ellipse (swell).
import { icon } from '../../ui/icons.js';
import { B } from '../../config.js';

function dragShape(def) {
  return {
    kind: 'shape', edits: false, ...def,
    onDown(e) { this.a = { frame: e.frame, bin: e.bin, x: e.x, y: e.y }; this.b = { ...this.a }; this.view = e.view; },
    onMove(e, ctx, p) { if (!this.a) return; this.b = { frame: e.frame, bin: e.bin, x: e.x, y: e.y }; ctx.app.redraw(); },
    onUp(e, ctx, p) {
      if (!this.a) return;
      const f0 = Math.min(this.a.frame, this.b.frame), f1 = Math.max(this.a.frame, this.b.frame);
      const b0 = Math.min(this.a.bin, this.b.bin), b1 = Math.max(this.a.bin, this.b.bin);
      this.a = null; ctx.app.redraw();
      if (f1 - f0 < 0.5 && b1 - b0 < 0.5) return;
      this.fill(ctx, f0, f1, b0, b1, p, e.pan);
    },
    drawOverlay(g, view) {
      if (!this.a || view !== this.view) return;
      g.strokeStyle = '#1F2826'; g.lineWidth = 2; g.setLineDash([5, 4]);
      const x = Math.min(this.a.x, this.b.x), y = Math.min(this.a.y, this.b.y), w = Math.abs(this.a.x - this.b.x), h = Math.abs(this.a.y - this.b.y);
      if (this.id === 'ellipse') { g.beginPath(); g.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, 7); g.stroke(); }
      else g.strokeRect(x, y, w, h);
      g.setLineDash([]);
    },
  };
}

export const rect = dragShape({
  id: 'rect', name: 'Block', icon: icon('rect'), key: 'r',
  hint: 'Drag a box. A full box is a wall of noise; a thin one is a cluster of notes.',
  sourceCard: { title: 'Block / tone cluster', origin: 'MetaSynth rectangle fills; Cowell & Ligeti tone clusters', text: 'Fills a time × pitch rectangle. "How full" thins it to random cells (a sparkle); Comb keeps only every n semitones, giving a chord-like cluster instead of a noise band.' },
  params: [
    { id: 'density', label: 'How full', type: 'range', min: 0.03, max: 1, step: 0.01, default: 1, big: 'Sparkly|Solid' },
    { id: 'strength', label: 'Loudness', type: 'range', min: 0.15, max: 1, step: 0.01, default: 0.62, lab: true },
    { id: 'comb', label: 'Comb (semitones, 0 = off)', type: 'range', min: 0, max: 12, step: 1, default: 0, lab: true },
    { id: 'soft', label: 'Soft edge', type: 'range', min: 0, max: 0.5, step: 0.01, default: 0.08, lab: true },
  ],
  fill(ctx, f0, f1, b0, b1, p, pan) {
    const rnd = ctx.dsp.rand((f0 * 131 + b0 * 7) | 0);
    const step = p.comb > 0 ? ctx.dsp.semis(p.comb) : 0;
    ctx.app.edit('Block', (c) => {
      const [dl, dr] = ctx.dsp.panDv(pan);
      for (let f = Math.ceil(f0); f <= Math.floor(f1); f++) {
        for (let b = Math.ceil(b0); b <= Math.floor(b1); b++) {
          if (step && Math.abs(((b - b0 + step / 2) % step) - step / 2) > 0.6) continue;
          if (p.density < 1 && rnd() > p.density) continue;
          const ef = Math.min(f - f0, f1 - f) / Math.max(1, f1 - f0), eb = Math.min(b - b0, b1 - b) / Math.max(1, b1 - b0);
          const edge = p.soft > 0 ? Math.min(1, Math.min(ef, eb) / p.soft) : 1;
          const a = p.strength * edge * (p.density < 1 ? 0.6 + 0.4 * rnd() : 1);
          const k = f * B + b;
          if (a + dl > c.raw.L[k]) c.raw.L[k] = a + dl;
          if (a + dr > c.raw.R[k]) c.raw.R[k] = a + dr;
        }
      }
      c.touch(Math.ceil(f0), Math.floor(f1));
    });
  },
});

export const ellipse = dragShape({
  id: 'ellipse', name: 'Swell', icon: icon('ellipse'), key: 'u',
  hint: 'Drag an oval. It fades in and out like a wave.',
  sourceCard: { title: 'Swell', origin: 'MetaSynth soft shapes', text: 'A radial fall-off from the centre of the ellipse: loudness rises and dies smoothly in time and spreads smoothly in pitch, a spectral crescendo.' },
  params: [
    { id: 'soft', label: 'Softness', type: 'range', min: 0.05, max: 1, step: 0.01, default: 0.7, big: 'Sharp|Soft' },
    { id: 'strength', label: 'Loudness', type: 'range', min: 0.15, max: 1, step: 0.01, default: 0.7, lab: true },
    { id: 'density', label: 'How full', type: 'range', min: 0.03, max: 1, step: 0.01, default: 1, lab: true },
  ],
  fill(ctx, f0, f1, b0, b1, p, pan) {
    ctx.app.edit('Swell', (c) => c.stamp((f0 + f1) / 2, (b0 + b1) / 2, (f1 - f0) / 2, (b1 - b0) / 2, { strength: p.strength, soft: p.soft, pan, density: p.density, rand: ctx.dsp.rand(7) }));
  },
});

export default [rect, ellipse];
