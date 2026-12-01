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

## New tricks from the user-testing report (2026-11-30)

- [x] Split notes and hits (FitzGerald 2010 median filtering, soft masks, other half on a new layer)
- [x] Split tone and noise (Serra & Smith 1990: track peaks that last vs. the rest)
- [x] Endless glide (Shepard 1964 / Risset): glide or semitone steps, up or down
- [x] Drone from the key (tanpura, Raman 1921 jawari buzz), follows the tonic slider
- [x] Pluck brush (Karplus–Strong 1983 per-harmonic decay, Jaffe–Smith pluck position)
- [x] Super-stretch (Paulstretch: windowed power average + decorrelation)
- [x] Clean the hiss (Boll 1979 spectral subtraction, percentile noise floor)
- [x] Wobbly machine brush (GENDYN-style mirrored random walks)
- [x] Phase game (Reich 1965/67): left copy steady, right copy shortened by the drift
- [x] Ring modulator (sum and difference sidebands, optional carrier on the tonic)
- [x] Morph (peak pairing + frequency warp + crossfade, Slaney et al. 1996)
- [x] Voice size (formant shift on the harmonic-peak envelope, pitch kept)
- [x] Find the tempo (Ellis 2007: band-pooled onset envelope, TPS2, DP beat tracking; sets the beat grid)
- [x] World tunings: maqam Rast/Bayati (quarter-tone notation) and sléndro/pélog models, also as editable `.scl` files in `tunings/`
- [x] Chord / arpeggio brush (chords stacked from the current scale; arpeggio on the beat grid)
- [x] App hooks: `ctx.newLayer` (added on apply, same undo step), `app.setGrid`, analysers get `app`

**Review:**
- 25/25 DSP checks pass (15 new). Measured: split parts sum to 0.00 dB of the original; hiss −∞ dB with the tone −0.28 dB; 100 BPM clicks → 99.99 BPM, first beat 0.1 frame off; kick/snare groove → 120.01 BPM (and the app demo → 120.4); ring mod 440 Hz ⊗ 100 Hz → 340.7 + 541.6 Hz (nearest bins); morph peak 400 → 410 → 420; super-stretch ×8 → 160 frames; phase copies every 50 and 48 frames; pluck fundamental −60.5 dB after its 2 s ring time.
- In the app: all 15 appear in the toolbar or Filters menu (new Separate group) and in Play mode; brushes tested with real mouse drags; every filter/generator changes the sound in one undo step and undo restores it exactly; Split puts the other half on a new layer and one undo removes both.
- Found while testing: the tempo finder first read the demo at half speed (59.7). Fixed with Ellis's band pooling, 20 ms envelope smoothing and TPS2, plus a half/double rule that follows the "probably near" slider.
- The report said edited imported audio "loses its noise". Measured: white noise re-synthesised from its grid keeps its loudness within 0.5–3 dB, and energy-summing peaks that share a bin changed it by only 0.08 dB, so that change was not kept.

## Smaller UI improvements from the report (2026-11-30)

- [x] Three-step first-run guide in Play mode (play → draw → pick a colour); advances on the real action, Skip/Next, remembered; Help ▸ "Show me the 3 steps again"
- [x] Safe-volume meter next to the transport (peak after the limiter; turns yellow when the limiter is working); a thin line under the top bar on phones
- [x] Undo history card under the layers: click a step to go back or forward to it
- [x] Layer thumbnails (a strip under each layer name, redrawn at most twice a second)
- [x] Overview strip when zoomed in: shows the whole picture, the visible window and the playhead; click or drag to move
- [x] View ▸ "Turn button sounds off/on" (remembered; drawing still makes sound)
- [x] File ▸ Export the selected part (WAV), Export every layer (separate WAVs, into a chosen folder where supported), Export a video of it playing (canvas + audio, MP4 or WebM)
- [x] Exports pass through the same −1 dBFS safety limiter as playback

**Review:** guide steps advanced 1 → 2 → 3 → closed on play, a stroke and a colour change; meter 69 % while playing the demo; history jump back 2 and forward again; overview hidden at full view, shown when zoomed, click jumps, drag moves, no stray paint; loop WAV exactly 1 s (176,172 bytes); stems one file per layer; video 1280×720, 12.21 s with sound peaking at 0.58 (live output 0.55); button sounds make no oscillator when off; phone top bar 375/375 px. 25/25 DSP checks.
- Found while testing: the overview strip first covered the whole canvas (an older `.stage canvas` rule won); pointer capture threw for synthetic pointers and stopped the drag; the meter pushed the phone top bar to 413 px. All fixed.
- Not tested: a real phone's touch on the overview strip; video in Safari/Firefox (Chrome recorded MP4).
