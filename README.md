# CLYPT

A paint program where the picture is the sound. Going along is time, going up is higher notes, brightness is loudness and colour is left/right position. The tools Aphex Twin used (MetaSynth, UPIC, the Composers Desktop Project, ReCycle, trackers, Praat, GRM, Casio FZ-20M, RAM Music Machine) are rebuilt as brushes, shapes, selections, filters and layer blends.

## Run it

```
python tools/serve.py
```

Then open http://localhost:5178. It needs a local server, not `file://`, because it uses module workers and an AudioWorklet.

## What's inside

- `js/dsp/`: FFT, inverse-FFT additive synthesis, Griffin–Lim, sinusoidal analysis, onsets, tunings (Scala `.scl`), WAV.
- `js/audio/`: the synth worker streams PCM patches to an AudioWorklet player with any number of playheads.
- `js/model.js`: layers (two Float32 grids each), blend modifiers, transactions, patch-based undo.
- `js/axes.js`: the single screen ↔ grid mapping. It covers time direction ×4, pitch scale (log, piano keys, linear, mel, Bark), flip, range and zoom.
- `js/tricks/`: the trick registry, the shared `ctx` API, a worker runner, and the built-ins. Write your own with [TRICKS.md](TRICKS.md).
- `js/store/`: IndexedDB autosave and `.clypt` files.
- `tests/dsp.test.html`: DSP checks. Open it through the server.

`python tools/build.py OUT_DIR` makes the publishable copy, with the CSS inlined.

Plan and spec: [PLAN.md](PLAN.md).
