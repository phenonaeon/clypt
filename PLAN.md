# CLYPT — a "draw your sound" canvas, built like a paint program

## Context
The tools report found 24 of the 27 tools in the Aphex Twin video (MetaSynth, UPIC, CDP, Cool Edit, ReCycle, trackers, Praat, GRM, FZ-20M, RAM Music Machine…) can be built for the web. The user wants them combined into one Photoshop-style app: a canvas where **the picture is the sound**, with every other tool turned into a brush, shape, selection, filter or layer feature. Two goals pull against each other on purpose: **PhD-level signal processing underneath, simple enough for a six-year-old on top.** The colours come from the user's reference painting (rainbow eucalyptus).

Checked against what you can buy: Photosounder, MetaSynth, Virtual ANS, SpectraLayers and SonicSketch each cover a slice. None is a browser paint program that brings in the CDP/GRM/ReCycle effects with child-level controls. So we build it.

## How it works (one idea for the whole app)
- **The canvas is a spectrogram.** Left to right is time. Bottom to top is pitch on a log scale (20 Hz–20 kHz, MetaSynth's "exponential tuning", so octaves are evenly spaced). Brightness is loudness. **Colour is stereo position** (MetaSynth's rule): pink = left, yellow = centre, blue = right.
- What gets saved is not RGB pixels. Each layer stores two Float32 grids, **L and R loudness per (frame, bin)**: 1024 log-spaced bins × frames at about 86 frames/s. The palette is only how we display it.
- **Sound out:** a Web Worker rebuilds audio by inverse STFT with overlap-add (Hann window, 4× overlap, so the overlapping windows sum flat). Only the time columns you touched are re-rendered, so drawing responds in well under a second. Phase handling: random phase for painted marks; the original phase kept for imported audio you haven't edited (sounds clean); optional "Make it clearer" runs N rounds of Griffin-Lim to rebuild the missing phase.
- **Sound in:** drop in a WAV/MP3 and it becomes a picture (Audition/MetaSynth analysis). Drop in an image and its brightness becomes loudness (the Windowlicker face trick).
- **You choose the axes (View ▸ Axes, also in the toolbar):**
  - **Which way time runs:** left→right (default), right→left, top→bottom or bottom→top. Pitch takes the other axis and can be flipped.
  - **Pitch scale:** log/exponential (default), linear Hz, mel, Bark, or piano keys.
  - **Tuning:** 12-TET, just intonation, the modes, Bohlen-Pierce, or a Scala `.scl` file.
  - **Range:** frequency range, canvas length and time zoom.
  - **Keeping it simple:** all of these are *view and coordinate mappings* over one fixed internal grid, so changing them never loses or resamples the sound. One `Axes` object turns screen position into `(frame, bin)` and back; every tool and the renderer go through it.
- **Live feel:** while you paint, a small oscillator bank plays the pitches under the brush right away. Space plays, and a playhead sweeps the canvas. Click the time ruler to jump there and hear it.

## Palette (from the painting)
| Role | Colour | Hex |
|---|---|---|
| Canvas ground (silence) | duck-egg aqua | `#A9D4CF` |
| Panels, chrome | bark tan / ochre | `#D9BC8C` / `#C79A5B` |
| Secondary chrome, branches | mauve-brown | `#94585C` |
| Outlines, text | ink | `#1F2826` |
| Accents, leaves | deep leaf green | `#1F5A45` |
| Sound / stereo ramp | hot pink → coral → orange → neon yellow → lime → cobalt → violet | `#FF4F8B #F26A5A #FF8A2A #E8FF3A #8FE03A #2C5AA0 #6A3F8F` |

The look is ink-outlined, slightly organic shapes like the painting's branches: thick dark outlines, rounded "bark" panels, and leaf-shaped tool buttons. Loud sound glows in neon stripes over the pale aqua, the way the trunk does.

## Six-year-old surface, PhD underneath
- **Toolbar of big picture buttons**, one per tool, no words needed. Each makes its sound when pressed.
- **Each tool has one big "how much" slider.** A ⋯ button opens the full parameters.
- **Two modes: Play / Lab** (toggle at the top right). Play hides every number. Lab shows Hz/note/dB readouts, FFT size, overlap, window, phase strategy, tuning system, filter internals, and an "ⓘ Where this comes from" card on each tool (e.g. "CDP BLUR, Trevor Wishart, *Audible Design* 1994").
- Undo/redo always works (Ctrl+Z, plus a big ↶ button). It stores before/after patches of only the changed region, not whole copies.
- Out of the box: a new canvas opens with a short demo drawing. Press ▶ and it makes sound. You can't end up with a blank, silent screen.

## Tools, grouped like a paint program (each traced to its source)
**Paint**
- Brush: a sine line that follows your hand (MetaSynth, UPIC)
- Harmonic brush: paints a note plus its overtones; timbre presets (horn, reed, bell) set the overtone strengths (MetaSynth "French horn" sampler)
- Spray can: noise bands (MetaSynth noise)
- Pen: smooth Bezier glides (UPIC / IanniX paths)
- Shapes: rectangle (tone cluster / noise block), ellipse (swell)
- Text: typed letters drawn into the spectrum (Windowlicker)
- Stamp: place an image
- Vowel brush: paints a, e, i, o, u formant shapes (Praat / Cylob talking 303)
- Eraser
- **Scale snap**: faint guide lines for a chosen scale; brushes snap to notes. Tuning options: 12-TET, just intonation, the scale modes, or import a Scala `.scl` file (CDP quantize reads a text file)

**Select & move** (Cool Edit, ReCycle, FZ-20M)
- Rectangle and lasso select, then move / copy / paste
- **Stretch time without changing pitch** (FZ-20M time-stretch; easy in the spectral domain)
- **Shift pitch** (vertical move on the log axis)
- Flip: reverse, or turn the spectrum upside down
- **Slice tool** (ReCycle): auto-finds the hits (spectral-flux onset detection) and cuts there; drag slices to new spots. A "one at a time" switch is the linear-drum choke group.

**Filters menu** (CDP, GRM, MetaSynth Effects room). Every filter applies to the selection or layer, with live preview before you apply:
- Blur time / Blur pitch (CDP *blur*)
- Freeze: hold one moment across the selection (CDP *spec freeze*)
- Snap to scale: pull partials onto scale notes (CDP *quantize*)
- Reverb: decaying smear to the right (MetaSynth trick)
- Echo
- Shuffle / Grains: rearrange time blocks (CDP *shuffle*, Grain Mill)
- Gate / Contrast (GRM)
- Spectral shift / warp (GRM)
- Lo-fi: fewer bins and loudness steps (RAM Music Machine)
- **Imprint**: take one sound's spectral shape and put it on another (MetaSynth Spectrum Synth: "hi-hat plays the voice")

**Layers** (Photoshop): each layer is a voice.
- Opacity = volume; eye = mute; solo
- Blend modes as audio: **Add** (mix), **Multiply** (one layer filters another, i.e. cross-synthesis), **Mask** (gate)
- **Tile view:** drag any layer out (or press "⊞ Tiles") to split the canvas into a live grid of tiles, one layer per tile.
  - Every tile is a full canvas: you can paint, filter and select in any tile, and they all redraw live.
  - **Play:** each tile has its own ▶, and they can all play at once. Linked mode (default) shares one transport, with every tile playing in sync into the mix. Unlinked mode gives each tile its own playhead, loop region and speed, like separate loopers.
  - Tiles have their own axes settings, so the same layer can be viewed two ways side by side.
  - Under the hood: a tile is just another *view* (Axes + viewport) on a shared layer model. Edits send change events, so every view of that layer repaints. The audio graph has one source per layer per playhead, all going into a master bus.

**Formula brush** (Lab only; SuperCollider / PlayerPro code synths): type `amp(t, f)` as a JavaScript expression and paint it in.

**Tricks pipeline (adding new tools without touching the core):**
- Every brush, shape, filter, analyser and blend mode is a **trick**: an ES module that exports a manifest and hooks. The built-in tools use the same format.
  - Manifest: `{ id, name, kind: 'brush'|'shape'|'filter'|'analyser'|'blend'|'generator', icon (SVG), sourceCard, params: [{ id, label, type, min, max, default, lab: bool }] }`
  - Hooks: `onDown/onMove/onUp` for drawing kinds, or `apply(ctx)` for processing kinds.
- **`ctx` is the same stable API for every trick:**
  - region read/write of the L/R grids
  - Axes conversions (Hz ↔ bin, seconds ↔ frame, note ↔ Hz)
  - DSP helpers: FFT, STFT, onsets, tuning snap, noise, envelopes
  - a scratch-layer request
  - undo-safe commit
- The UI is generated from the manifest:
  - the toolbar button and its single "how much" slider (the first non-lab param)
  - the ⋯ panel and the Lab source card
  - nobody writes UI code for a new trick
- **Loading:**
  - built-ins come from `tricks/index.js`
  - users can add their own by dropping a `.js` file onto the app or via Tricks ▸ Load
  - added tricks are kept in IndexedDB and reload next time
  - a Trick Manager can switch tricks on and off
  - heavy tricks can declare `worker: true` and run off the main thread
- A `tricks/_template.js` and `TRICKS.md` explain how to write one. The Formula brush is just a trick.

**Save and keep working later, with no server:**
- **Autosave** to IndexedDB every few seconds and on page hide. Reopening the app returns to exactly where you were, including undo history up to a set limit and tile layout.
- **Projects list** on the start screen, all stored in the browser.
- **Save to a file:** a `.clypt` file (zip containing a JSON manifest, layer grids as binary Float16, settings, embedded user tricks).
  - Where the browser supports the File System Access API (Chrome/Edge), **Save** writes back to the same file in place.
  - Otherwise Save downloads the file.
  - **Open** loads a `.clypt` file, also by drag-and-drop.
- Nothing leaves the machine. There is no account and no network call.

**Export:** WAV (per layer or the mix), PNG of the picture.

Out of scope for v1, worth noting as later work: a sticker / arrangement strip (Xx, trackers), Web MIDI input, real-time AudioWorklet resynthesis, and the full CDP WASM node patcher.

## Build
Plain JS ES modules with no build step. One HTML page, so it publishes straight to a private Artifact and also runs from a local folder.
- New folder **`C:\Users\ERON\CLAUDEbof\clypt\`** with its own `git init`. It does not belong in balafon-rig.
- Additional files beyond the list below: `js/axes.js` (the single coordinate mapping), `js/views.js` (canvas/tile views), `js/tricks/` (registry, built-in tricks, `_template.js`), `js/store/` (IndexedDB autosave, `.clypt` save/open), `TRICKS.md`.
- Files: `index.html`, `css/app.css`, `js/`:
  - `main.js` (app state, undo)
  - `model.js` (layers, the L/R grids, frequency↔bin mapping)
  - `dsp/fft.js` (own radix-2 FFT)
  - `dsp/stft.js` (analysis)
  - `dsp/synth.worker.js` (inverse STFT, Griffin-Lim, dirty-column rendering)
  - `dsp/onsets.js`
  - `dsp/tuning.js` (scales, `.scl` parser)
  - `tools/*.js`: one module per tool, all sharing `{ id, icon, sourceCard, params, onDown/onMove/onUp }` so they're added the same way
  - `filters/*.js`: shared `{ id, apply(region, params) }`
  - `ui/` (toolbar, layers panel, Play/Lab modes, tooltips)
  - `render.js` (palette display on canvas, kept at 60 fps with `ImageData` + dirty rectangles)
- Write `tasks/todo.md` and `tasks/lessons.md` in the new folder (per CLAUDE.md).

**Order:**
1. model + Axes + FFT + synth worker
2. trick registry and `ctx` API
3. canvas display + brush + play (first sound-making build)
4. the other paint tricks
5. select/transform/slice
6. filters
7. layers/blending
8. tile views + several playheads
9. autosave + `.clypt` save/open + import/export
10. Play/Lab modes and source cards
11. polish to the palette

## Verification
- **DSP unit checks** (`tests/dsp.test.html`, run in the browser pane):
  - FFT round-trip error < 1e-6
  - STFT→iSTFT rebuild of a real file < −60 dB error
  - a sine painted at 440 Hz renders with its FFT peak at 440 ± 1 bin
  - time-stretch ×2 keeps pitch within a few cents
  - pan colour sends the right L/R energy ratio
  - onset detection finds the hits in a synthetic click track
- **In the browser:** run each tool and filter, check it changes the picture and that playback changes as expected (screenshots plus listening checks through rendered-buffer statistics). Undo every action. Import a WAV and an image. Export a WAV and re-import it.
- **Axes:** paint in each of the four time directions and each pitch scale, then switch views. The sound must stay identical (compare rendered buffer hashes).
- **Tiles:** paint in tile A while tile B plays. Both repaint. Check linked and unlinked transports.
- **Tricks:** load `_template.js` from a file and check it shows up with UI, works, survives a reload, and can be undone.
- **Save:** reload mid-edit and the state comes back. Save a `.clypt`, clear site data, reopen it: the project matches exactly, bit-for-bit on the grids. Confirm with network requests that nothing is sent anywhere.
- **Six-year-old test:** in Play mode, with no numbers on screen, get from opening the app to hearing your own drawing in 3 clicks or fewer.
- Speed: drawing feedback < 100 ms; re-render of a 2 s dirty region < 300 ms.
- Then publish as a private Artifact and send the link.
