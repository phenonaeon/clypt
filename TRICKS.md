# Writing CLYPT tricks

Every brush, shape, tool, filter, analyser, blend and generator in CLYPT is a **trick**: an ES module whose `export default` is a trick object, or a list of them. The built-in tools use the same format (`js/tricks/builtin/`). Start from [`js/tricks/_template.js`](js/tricks/_template.js).

Load a trick with **Tricks ▸ Load a trick file**, or drop the `.js` file onto the app. It stays in this browser (IndexedDB) and comes back next time. A saved `.clypt` file carries your tricks with it. Whoever opens that file is asked before they load.

## Manifest

| field | meaning |
|---|---|
| `id` | unique, letters/numbers/dashes |
| `name` | shown on buttons and menus |
| `kind` | `brush` · `shape` · `tool` (toolbar) · `filter` · `generator` · `analyser` (Filters menu) · `blend` (layer menu) |
| `menu` | Filters group (`Blur`, `Time`, `Pitch`, `Space`, `Loudness`, `Colour`, `Transform`, `Separate`, `Make`, `Look`, or your own) |
| `icon` | SVG string, 48×48 viewBox |
| `hint` | one plain sentence for Play mode |
| `sourceCard` | `{ title, origin, text }` shown in Lab mode |
| `params` | list of `{ id, label, type, min, max, step, default, lab, big, options }` |
| `lab` | `true` hides the whole trick in Play mode |
| `key` | keyboard shortcut (toolbar kinds) |
| `snap` | brush follows the scale magnet |
| `edits` | `false` if the trick manages its own undo (`ctx.app.edit` / `begin`/`commit`) |
| `worker` | `true` runs `apply()` in a Web Worker (filters, generators) |
| `modifier` | blends only: `true` = shapes the layer below instead of sounding |

Param `type`: `range`, `choice` (`options: [{value,label}]`), `bool`, `code`, `text`, `layer`. The **first param without `lab: true`** becomes the big slider in the options bar. `big: 'Small|Big'` labels its two ends; with more parts (`'a|e|i|o|u'`) they become tick labels.

## Hooks

- Drawing kinds: `onDown(e, ctx, p)`, `onMove(e, ctx, p)`, `onUp(e, ctx, p)`. Optional: `onHover`, `onKey(key, ctx, p) → handled`, `onActivate`, `onDeactivate`, `onParams`, `onLayerChange`, `drawOverlay(g, view, ctx)`, `previewPartials(e, p) → [{ f, a, pan, noise }]` (live sound while drawing), and `actions: [{ label, run(ctx, trick) }]`.
- Processing kinds: `apply(ctx, p)`, which can be `async`.
- Blends: `combine(base, mod, opacity) → v`. All values are perceptual loudness `v ∈ [0,1]` (a 60 dB scale).

The event `e` has `x, y` (view pixels), `frame, bin` (fractional grid position, snapped if the magnet is on), `rawBin`, `pan`, `shift`, `alt`, `pressure`, `view`, and `radius(px) → { rf, rb }` (screen size → grid radii at that point).

## ctx

| | |
|---|---|
| `F`, `B` | frames, bins (B = 1024 log bins, 27.5 Hz–19.9 kHz) |
| `sel` | `{ f0, f1, b0, b1, mask }`: the selection, or the whole layer |
| `has(f, b)` | inside the selection mask? |
| `get(ch, f, b)` / `set(ch, f, b, v)` | `ch` is `'L'` or `'R'` |
| `region()` / `putRegion(r)` | copy the selection box out / write it back (honours the mask). Index `(f - f0) * h + (b - b0)` |
| `mapRegion(fn)` | `fn(channelArray, w, h, ch)` edits a copy in place, then it is written back |
| `clearSelection()` | |
| `stamp(f, b, rf, rb, opts)` | soft ellipse. `opts: { strength, pan, soft, mode: 'paint'|'erase'|'add', density, rand, value(f,b), limit }` |
| `line(fA, bA, fB, bB, rf, rb, opts, stampFn?)` | gap-free stroke |
| `raw.L`, `raw.R`, `touch(f0, f1)` | direct array access. Call `touch` afterwards |
| `tuning.bins`, `tuning.snap`, `snap(bin)` | current scale |
| `layer(id)` | another layer's `{ L, R }` (read it) |
| `overlay(data)` | analysers: `{ type: 'polyline', points: [{frame, bin}|null] }` or `{ type: 'marks', frames, b0, b1 }` |
| `dsp` | `binFreq`, `freqBin`, `vToAmp`, `ampToV`, `ratioToDv`, `semis(n)`, `midiToFreq`, `freqToMidi`, `fft`, `hann`, `onsets`, `rand(seed)`, `smoothstep`, `FPS`, `SR`, `BINS_PER_OCT`, `DB_RANGE` |
| `newLayer(name, L, R)` | filters and generators: ask for an extra layer (full `Float32Array(F*B)` grids). It is added only when the user presses "Do it", above the active layer, in the same undo step. "Split notes and hits" uses it for the other half. Main thread only |
| `grid` | the beat grid `{ bpm, beat, steps, groups, f0, stepFrames, barFrames }`, and `snapTime(frame)` |
| `app` | main thread only: `toast`, `edit(label, fn)`, `begin/revert/commit/touch`, `getSelection/setSelection`, `requestText`, `pickImage`, `rasterToGrid`, `radiusIn`, `pan`, `blip`, `setTool`, `activeLayer`, `setGrid({ bpm, f0, … })` (analysers get `app` too) |

## The grid, for the curious

- **Bins:** 1024 log-spaced bins, from A0 (27.5 Hz) up 9.5 octaves. That is 107.7 bins per octave, 11.1 cents per bin.
- **Frames:** 86.13 per second (hop 512 at 44.1 kHz).
- **Each cell** is one sinusoid at its bin's exact frequency. The sound comes from inverse-FFT additive synthesis (Hann kernel, 4× overlap) with phase that runs continuously between frames.
- **Loudness:** `v` maps to amplitude as `10^((v−1)·3)`, so `v` is a 60 dB scale. Adding in `v` multiplies amplitude.
- **Stereo:** colour is pan. `L = v·min(1, 1−pan)`, `R = v·min(1, 1+pan)`.
