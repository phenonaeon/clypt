# CLYPT — build todo

Full spec: [PLAN.md](../PLAN.md).

- [x] Core: config, FFT, inverse-FFT sinusoid synth, Griffin-Lim, sinusoidal analysis, worker
- [x] Model: layers (L/R grids), effective grids (blends), transactions, undo/redo
- [x] Axes: time direction ×4, pitch scale (log/linear/mel/bark/keys), flip, range, zoom
- [x] Audio: worklet player (multi-playhead, per-layer gain/mute/solo, loop, speed), brush preview
- [x] Tricks: registry, manifest → UI, brush ctx, pure filter ctx, worker runner, user loading
- [x] Built-ins: 9 brushes, 2 shapes, 4 tools, 18 filters/transforms, 2 analysers, 2 generators, 3 blends
- [x] Views: renderer (palette LUT, dirty redraw), overlay (guides, playheads, selection), tiles
- [x] UI: menus, toolbar, options bar, layers panel, Play/Lab, info, source cards, dialogs, toasts
- [x] Persistence: IndexedDB autosave + projects list, .clypt save/open, user tricks persisted
- [x] Import sound / picture; export WAV / PNG
- [x] Demo drawing on first open
- [x] tests/dsp.test.html — 8/8 pass
- [x] Browser verification (local)
- [x] Publish artifact: https://claude.ai/artifact/9TSrgSAsWYQGcsT4ZhDqPK

## Review (2026-11-30)

**Verified locally:**
- **DSP tests:** 8/8 pass.
  - FFT error 3e-16.
  - Untouched audio rebuilds at −151 dB.
  - A painted 440 Hz line comes out at 440.70 Hz, within 0.02 dB of its level.
  - Stretch ×2 is −0.3 ¢ off.
  - Pan −0.5 gives −6.02 dB.
  - Every onset is found.
  - A 2 s re-render takes 32 ms.
- **App checks:**
  - All 20 filters and generators change the selection and undo cleanly.
  - Changing time direction or pitch scale leaves the sound bit-identical.
  - A `.clypt` file round-trips bit for bit.
  - The template trick loads from source, persists in IndexedDB and undoes.
  - Unlinked tiles play on their own while another tile is painted.
  - Imported WAV: analysis peaks at the true pitches, and untouched passthrough is within −80 dB of the original.
  - Picture import works.
  - Every request goes to localhost or a blob URL (plus the Google Fonts typefaces).

**Bugs found and fixed while verifying:**
- Audio-engine ready-promise rejection, so play never started.
- Loudness reference too hot (demo peaked at 4.2×). Now v=1 = −12 dBFS per partial.
- Pan law applied in the dB domain (a −0.5 pan gave −24 dB instead of −6 dB). Now a true amplitude balance law.
- Formula-fill default never matched fractional MIDI notes.
- Glide-pen double-click detection dropped points.
- Text box focus.
- Overlapping pitch labels in rotated views.
- Missing viewport meta, which broke the phone layout.

**Not verified:**
- The published artifact frame. claude.ai needs sign-in in the test browser. Module scripts and the AudioWorklet loading from the artifact's own files under its CSP is the main risk.
- Save-to-file and WAV/PNG export are blocked inside artifact viewers by design. The app says so and keeps the work in browser storage.

**Later:**
- Arrangement strip (Xx, trackers)
- Web MIDI input
- Real-time AudioWorklet resynthesis
- The full CDP WASM node patcher
