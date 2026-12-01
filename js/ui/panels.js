// Toolbar, options bar, layers panel and the Lab detail cards.
import { h, control, toast, popover } from './controls.js';
import { icon } from './icons.js';
import { trickTip } from './tips.js';
import { historyCard, drawThumb, wireThumbs, buildMeter } from './extras.js';
import { panCss } from '../render.js';
import { SCALES } from '../dsp/tuning.js';
import { binFreq, noteName, FPS, DB_RANGE, midiToFreq, cellPan } from '../config.js';
const PANS = [-1, -0.66, -0.33, 0, 0.33, 0.66, 1];
const PAN_NAMES = ['far left', 'on the left', 'a little left', 'in the middle', 'a little right', 'on the right', 'far right'];
const TOOL_NOTES = [60, 62, 64, 67, 69, 72, 74, 76, 79, 81, 84, 86, 88, 91];

export function buildToolbar(app) {
  const bar = document.getElementById('toolbar');
  const render = () => {
    bar.innerHTML = '';
    const lab = app.isLab();
    const groups = [['brush'], ['shape'], ['tool']];
    let n = 0;
    for (const kinds of groups) {
      const g = h('div', { class: 'toolgroup' });
      for (const t of app.registry.list(kinds)) {
        if (t.lab && !lab) continue;
        const note = TOOL_NOTES[n++ % TOOL_NOTES.length];
        const b = h('button', { class: 'tool' + (app.tools.current === t ? ' on' : ''), 'data-tip': trickTip(t), 'aria-label': t.name, html: t.icon || icon('dots') });
        if (t.key) b.append(h('span', { class: 'k' }, t.key.toUpperCase()));
        b.onclick = () => { app.tools.select(t.id); app.audio.blip([{ f: midiToFreq(note), a: 1 }, { f: midiToFreq(note + 12), a: 0.3 }]); };
        g.append(b);
      }
      if (g.children.length) bar.append(g);
    }
    const sw = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Where the sound plays: left to right' });
    sw.append(h('div', { class: 'swatch-label' }, lab ? 'Pan' : 'Where'));
    PANS.forEach((p, i) => {
      const where = PAN_NAMES[i], on = Math.abs(app.pan() - p) < 0.01;
      const b = h('button', { class: 'swatch' + (on ? ' on' : ''), style: `background:${panCss(p)}`, 'aria-pressed': String(on), 'aria-label': `Colour: plays ${where}`, 'data-tip': `Plays ${where}\nThe colour you paint with says where the sound comes from: pink on the left, yellow in the middle, blue and violet on the right.${app.isLab() ? `\nⓘ Pan ${p.toFixed(2)} (balance law: the far side drops by ${Math.round(-20 * Math.log10(Math.max(1e-3, 1 - Math.abs(p))))} dB)` : ''}` });
      b.onclick = () => { app.setPan(p); app.audio.blip([{ f: midiToFreq(67 + i * 2), a: 1 }]); };
      sw.append(b);
    });
    sw.append(h('div', { class: 'swatch-label' }, lab ? 'L ← → R' : 'left · right'));
    bar.append(sw);
    const ur = h('div', { class: 'undo-row' });
    const u = h('button', { class: 'iconbtn', id: 'undo', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', html: icon('undo') });
    const r = h('button', { class: 'iconbtn', id: 'redo', title: 'Redo (Ctrl+Shift+Z)', 'aria-label': 'Redo', html: icon('redo') });
    u.onclick = () => app.undo(); r.onclick = () => app.redo();
    u.disabled = !app.doc.undo.length; r.disabled = !app.doc.redo.length;
    ur.append(u, r);
    bar.append(ur);
  };
  app.on('tool', render); app.on('mode', render); app.on('pan', render); app.registry.on('change', render);
  app.doc.on('history', () => { const u = document.getElementById('undo'), r = document.getElementById('redo'); if (u) u.disabled = !app.doc.undo.length; if (r) r.disabled = !app.doc.redo.length; });
  render();
}

export function buildOptions(app) {
  const bar = document.getElementById('options');
  const render = () => {
    const t = app.tools.current;
    bar.innerHTML = '';
    if (!t) return;
    const lab = app.isLab();
    const p = app.tools.params(t);
    bar.append(h('div', { class: 'opt-tool' }, h('span', { class: 'ic', html: t.icon || icon('dots') }), h('div', {}, h('div', { class: 'opt-name' }, t.name), h('div', { class: 'opt-hint' }, t.hint || ''))));
    const main = h('div', { class: 'opt-main' });
    const first = t.params.find(q => !q.lab && q.type !== 'code');
    if (first) main.append(paramControl(app, t, first, p[first.id], true));
    const extra = t.params.filter(q => q !== first && (!q.lab || lab));
    if (extra.length || t.actions || lab) {
      const more = h('button', { class: 'iconbtn', title: 'More settings', 'aria-label': 'More settings', html: icon('dots') });
      more.onclick = () => openMore(app, t, more);
      main.append(more);
    }
    bar.append(main);
    // scale snap
    const tun = app.doc.project.settings.tuning;
    const snap = h('div', { class: 'opt-snap' });
    const mag = h('button', { class: 'iconbtn' + (tun.snap ? ' on' : ''), 'data-tip': 'Snap to notes\nWhen it is on, brushes land exactly on the notes of the scale next to it, so everything is in tune.', 'aria-label': 'Snap to scale', html: icon('magnet') });
    mag.onclick = () => { tun.snap = !tun.snap; app.emit('tuning'); render(); };
    const sel = h('select', { 'aria-label': 'Scale', 'data-tip': 'Scale\nWhich notes the magnet, Snap to scale and Fix the pitch use.' });
    for (const [k, s] of Object.entries(SCALES)) sel.append(h('option', { value: k, ...(tun.scale === k ? { selected: true } : {}) }, s.name));
    if (tun.custom) sel.append(h('option', { value: 'custom', ...(tun.scale === 'custom' ? { selected: true } : {}) }, tun.custom.name));
    sel.onchange = () => { tun.scale = sel.value; app.emit('tuning'); };
    snap.append(mag, sel);
    if (lab) {
      const scl = h('button', { class: 'btn', title: 'Load a Scala .scl tuning file' }, '.scl');
      scl.onclick = () => app.loadScl();
      snap.append(scl);
    }
    const st = app.doc.project.settings;
    const beat = h('div', { class: 'opt-snap' });
    const bm = h('button', { class: 'iconbtn' + (st.snapBeat ? ' on' : ''), 'aria-label': 'Snap to the beat', 'data-tip': `Snap to the beat\nWhen it is on, shapes, selections, moves, glide dots and the start of each stroke land exactly on the beat grid (${app.gridInfo().name || '4/4'}, ${Math.round(app.gridInfo().bpm)} BPM).\nPut in a rhythm to set the grid, or change the speed in Lab mode.\nFor a recording, use Filters ▸ Time ▸ Fix the timing.`, html: icon('beat') });
    bm.onclick = () => { st.snapBeat = !st.snapBeat; app.emit('grid'); render(); };
    beat.append(bm);
    if (lab) {
      const bpm = h('input', { class: 'field', type: 'number', min: 30, max: 480, step: 1, value: Math.round(app.gridInfo().bpm), style: 'width:68px', 'aria-label': 'Beats per minute', 'data-tip': 'Speed of the beat grid (BPM)' });
      bpm.onchange = () => app.setBpm(+bpm.value);
      beat.append(bpm, h('span', { class: 'tonic-fine' }, 'BPM'));
    }
    // on phones these live in a pull-up sheet behind one button
    const keyBox = h('div', { class: 'opt-extra', id: 'opt-extra' }, snap, beat, tonicControl(app, lab));
    const more = h('button', { class: 'btn opt-more', 'aria-expanded': String(bar.classList.contains('expanded')), 'aria-controls': 'opt-extra', 'data-tip': 'Key, scale and beat\nOpens the key slider, the note magnet and the beat magnet.' }, 'Key & snap');
    more.onclick = () => { const on = !bar.classList.contains('expanded'); bar.classList.toggle('expanded', on); more.setAttribute('aria-expanded', String(on)); };
    bar.append(more, keyBox);
  };
  app.on('tool', render); app.on('mode', render); app.on('tuning', render); app.on('load', render);
  app.doc.on('load', render); app.on('grid', render);
  app.on('params', (t) => { if (t === app.tools.current && !bar.contains(document.activeElement)) render(); });
  render();
}

const NOTE = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
let moveToo = false;
/** Tonic (key) slider: note steps; in Lab also ±50 cents and "move my sound too". */
function tonicControl(app, lab) {
  const tun = app.doc.project.settings.tuning;
  const semi = () => ((Math.round(tun.root) - 60) % 12 + 12) % 12;
  const cents = () => Math.round((tun.root - Math.round(tun.root)) * 100);
  const name = h('span', { class: 'tonic-name', 'aria-live': 'polite' }, NOTE[semi()]);
  const fineLbl = h('span', { class: 'tonic-fine lab-only' });
  const showFine = () => { fineLbl.textContent = `${cents() >= 0 ? '+' : ''}${cents()}¢ · ${midiToFreq(tun.root).toFixed(2)} Hz`; };
  showFine();
  const key = h('input', { type: 'range', min: 0, max: 11, step: 1, value: semi(), 'aria-label': 'Key (tonic)', title: 'The key: which note is home' });
  let startRoot = tun.root;
  key.addEventListener('pointerdown', () => { startRoot = tun.root; });
  key.addEventListener('keydown', () => { startRoot = tun.root; });
  key.oninput = () => {
    const r = 60 + +key.value + cents() / 100;
    name.textContent = NOTE[+key.value]; app.setTonic(r); showFine();
    app.audio.blip([{ f: midiToFreq(r), a: 1 }, { f: midiToFreq(r + 7), a: 0.4 }, { f: midiToFreq(r + 12), a: 0.3 }], 0.25);
  };
  key.onchange = () => {
    if (moveToo) { let d = tun.root - startRoot; if (d > 6) d -= 12; if (d < -6) d += 12; app.transposeAll(d); }
    startRoot = tun.root;
  };
  const wrap = h('div', { class: 'tonic', title: 'Key' }, h('span', { class: 'ic', html: icon('key') }), key, name, fineLbl);
  if (lab) {
    const fine = h('input', { type: 'range', min: -50, max: 50, step: 1, value: cents(), 'aria-label': 'Fine tune (cents)', title: 'Fine tune in cents', style: 'width:80px' });
    fine.oninput = () => { app.setTonic(60 + semi() + +fine.value / 100); showFine(); };
    const mv = h('input', { type: 'checkbox', id: 'tonic-move', 'aria-label': 'Move my sound too' }); mv.checked = moveToo;
    mv.onchange = () => { moveToo = mv.checked; };
    wrap.append(fine, h('label', { class: 'toggle', for: 'tonic-move', title: 'Changing the key also moves everything you drew' }, mv, 'move sound'));
  }
  return wrap;
}

function paramControl(app, t, q, value, big) {
  const layers = app.doc.layers.filter(l => l.id !== app.doc.active.id).map(l => ({ id: l.id, name: l.name }));
  return control(q, value, { big, layers, onChange: (v) => app.tools.setParam(t, q.id, v) });
}

function openMore(app, t, anchor) {
  const lab = app.isLab(), p = app.tools.params(t);
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:12px' });
  body.append(h('h3', {}, h('span', { class: 'ic', html: t.icon || '' }), t.name));
  for (const q of t.params) if (!q.lab || lab) body.append(paramControl(app, t, q, p[q.id], false));
  for (const a of t.actions || []) { const b = h('button', { class: 'btn' }, a.label); b.onclick = () => a.run(app.tools.ctxFor(null), t); body.append(b); }
  if (lab && t.sourceCard) body.append(sourceCard(t));
  const reset = h('button', { class: 'btn' }, 'Back to normal');
  reset.onclick = () => { for (const q of t.params) app.tools.setParam(t, q.id, q.default); pop.close(); app.emit('tool', t); };
  body.append(h('div', { class: 'row' }, reset));
  const pop = popover(body, anchor);
}

export function sourceCard(t) {
  const c = t.sourceCard;
  if (!c) return h('div');
  return h('div', { class: 'card source' }, h('h3', {}, 'ⓘ Where this comes from'), h('div', { class: 'origin' }, c.origin), h('p', {}, h('b', {}, c.title + '. '), c.text));
}

export function buildPanel(app) {
  const panel = document.getElementById('panel');
  let infoEl = null, hist = null;
  wireThumbs(app);
  if (!app.meter) { app.meter = buildMeter(app); document.getElementById('clock').before(app.meter.el); }
  const render = () => {
    panel.innerHTML = '';
    const doc = app.doc, lab = app.isLab();
    const add = h('button', { class: 'iconbtn sm', 'data-tip': 'New layer\nAdds an empty layer on top, like a new instrument.', 'aria-label': 'New layer', html: icon('plus') });
    add.onclick = () => app.doc.addLayer();
    panel.append(h('h2', {}, 'Layers', add));
    const list = h('div', { class: 'layers' });
    const blends = app.registry.list('blend');
    for (let i = doc.layers.length - 1; i >= 0; i--) {
      const l = doc.layers[i], mod = doc.isModifier(l);
      const row = h('div', { class: 'layer' + (l.id === doc.active.id ? ' active' : '') + (mod ? ' modifier' : ''), draggable: 'true', title: mod ? 'This layer shapes the one below it' : 'Click to paint on this layer' });
      row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/clypt-layer', l.id); });
      row.onclick = (e) => { if (!e.target.closest('button,input,select')) doc.setActive(l.id); };
      const chip = h('span', { class: 'chip', style: `background:${panCss([-1, -0.5, 0, 0.5, 1][i % 5])}` });
      const nm = h('span', { class: 'nm', title: 'Double-click to rename' }, l.name);
      nm.ondblclick = () => {
        const inp = h('input', { class: 'field', value: l.name, 'aria-label': 'Layer name' });
        nm.replaceChildren(inp); inp.focus(); inp.select();
        const done = () => { if (inp.value.trim()) doc.setProp(l.id, 'name', inp.value.trim()); render(); };
        inp.onblur = done; inp.onkeydown = (e) => { if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = l.name; inp.blur(); } };
      };
      const eye = h('button', { class: 'iconbtn sm', 'data-tip': l.visible ? 'Hide and mute\nHides this layer and silences it. Click again to bring it back.' : 'Show and unmute\nBrings this layer back into the picture and the sound.', 'aria-label': 'Visible', html: icon(l.visible ? 'eye' : 'eyeOff') });
      eye.onclick = () => doc.setProp(l.id, 'visible', !l.visible);
      const solo = h('button', { class: 'iconbtn sm solo' + (l.solo ? ' on' : ''), 'data-tip': 'Solo\nHear only this layer (and any other soloed ones). Great for checking one part.', 'aria-label': 'Solo' }, 'S');
      solo.onclick = () => doc.setProp(l.id, 'solo', !l.solo);
      const tile = h('button', { class: 'iconbtn sm' + (l.tiled ? ' on' : ''), 'data-tip': 'Own tile\nGives this layer its own live canvas next to the main one. You can also drag the layer onto the canvas.', 'aria-label': 'Tile', html: icon('tiles') });
      tile.onclick = () => doc.setProp(l.id, 'tiled', !l.tiled);
      const thumb = h('canvas', { class: 'thumb', width: 200, height: 18, 'data-id': l.id, 'aria-hidden': 'true' });
      drawThumb(thumb, l, doc.F);
      row.append(chip, nm, h('span', { class: 'btns' }, eye, solo, tile), thumb);
      const vol = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: l.gain, 'aria-label': mod ? 'Strength' : 'Volume', 'data-tip': mod ? 'Strength\nHow strongly this layer shapes the one below it.' : 'Volume\nHow loud this layer is in the mix.' });
      let volStart = null;
      vol.oninput = () => { if (volStart === null) volStart = l.gain; doc.setProp(l.id, 'gain', +vol.value, false); };
      vol.onchange = () => { const v = +vol.value; doc.setProp(l.id, 'gain', volStart ?? v, false); doc.setProp(l.id, 'gain', v); volStart = null; };
      const bsel = h('select', { 'aria-label': 'How this layer joins in', 'data-tip': 'How it joins in\nMix: plays along with the others.\nFilter: works like a sieve on the layer below; dark parts make it quieter.\nGate: only the parts you paint let the layer below through.\nⓘ Blend modes are applied in the dB domain to the nearest sounding layer below.' });
      for (const b of blends) bsel.append(h('option', { value: b.id, ...(l.blend === b.id ? { selected: true } : {}) }, b.name));
      bsel.onchange = () => doc.setProp(l.id, 'blend', bsel.value);
      row.append(h('div', { class: 'row2' }, h('span', {}, mod ? 'shape' : 'vol'), vol, bsel));
      list.append(row);
    }
    panel.append(list);
    const acts = h('div', { class: 'layer-actions' });
    const mk = (ic, label, fn, dis) => { const b = h('button', { class: 'iconbtn sm', title: label, 'aria-label': label, html: icon(ic) }); b.onclick = fn; b.disabled = !!dis; return b; };
    const a = doc.active;
    acts.append(mk('up', 'Move layer up', () => doc.moveLayer(a.id, 1), doc.indexOf(a.id) === doc.layers.length - 1),
      mk('down', 'Move layer down', () => doc.moveLayer(a.id, -1), doc.indexOf(a.id) === 0),
      mk('dup', 'Copy layer', () => doc.duplicateLayer(a.id)),
      mk('trash', 'Delete layer', () => { if (!doc.removeLayer(a.id)) toast('You need at least one layer.'); }, doc.layers.length < 2));
    panel.append(acts);
    hist?.dispose(); hist = historyCard(app);
    panel.append(hist);

    // Lab cards
    if (lab) {
      infoEl = h('dl', { class: 'info' });
      panel.append(h('div', { class: 'card' }, h('h2', {}, 'Under the cursor'), infoEl));
      const t = app.tools.current;
      if (t) panel.append(sourceCard(t));
      panel.append(engineCard(app));
    } else infoEl = null;
  };
  app.info = (view, x, y) => {
    if (!infoEl) return;
    if (!view) { infoEl.innerHTML = ''; return; }
    const g = view.axes.toGrid(x, y), lay = view.editLayer();
    const f = Math.floor(g.frame), b = Math.round(g.bin), F = app.doc.F;
    let l = 0, r = 0;
    if (lay && f >= 0 && f < F && b >= 0 && b < 1024) { l = lay.L[f * 1024 + b]; r = lay.R[f * 1024 + b]; }
    const v = Math.max(l, r), hz = binFreq(g.bin);
    const rows = [['time', `${(g.frame / FPS).toFixed(3)} s`], ['frame', `${f}`], ['pitch', `${hz.toFixed(1)} Hz`], ['note', noteName(hz)], ['bin', g.bin.toFixed(1)], ['level', v > 0 ? `${((v - 1) * DB_RANGE).toFixed(1)} dB` : 'silent'], ['pan', v > 0 ? cellPan(l, r).toFixed(2) : '–']];
    infoEl.replaceChildren(...rows.flatMap(([k, val]) => [h('dt', {}, k), h('dd', {}, val)]));
  };
  for (const ev of ['mode', 'tool', 'load']) app.on(ev, render);
  app.doc.on('structure', render); app.doc.on('active', render);
  app.doc.on('prop', ({ key }) => { if (key !== 'gain') render(); });
  render();
}

function engineCard(app) {
  const s = app.doc.project.settings.render;
  const card = h('div', { class: 'card' }, h('h2', {}, 'Sound engine'));
  card.append(control({ id: 'mode', label: 'How pictures become sound', type: 'choice', options: [{ value: 'tones', label: 'Pure tones' }, { value: 'spectrogram', label: 'Spectrogram' }] }, s.mode, {
    onChange: (v) => { s.mode = v; app.audio.setRender({ ...s }); toast(v === 'tones' ? 'Pure tones: every cell is an exact sine (inverse-FFT additive synthesis).' : 'Spectrogram: Griffin–Lim phase reconstruction from loudness alone. Rougher and airier.'); },
  }));
  card.append(control({ id: 'gl', label: 'Griffin–Lim rounds (Spectrogram mode)', type: 'range', min: 0, max: 24, step: 1 }, s.glIters, { onCommit: (v) => { s.glIters = v; if (s.mode === 'spectrogram') app.audio.setRender({ ...s }); } }));
  const secs = Math.round(app.doc.F / FPS);
  const len = control({ id: 'len', label: 'Canvas length (seconds)', type: 'range', min: 2, max: 60, step: 1 }, secs, { onCommit: (v) => app.setLength(v) });
  card.append(len);
  card.append(h('p', { style: 'margin:0;font-size:12px;line-height:1.4' }, 'Grid: 1024 log bins (27.5 Hz–19.9 kHz, 11.1 ¢/bin) × 86.1 frames/s. FFT 2048, hop 512, Hann, 4× overlap. 60 dB loudness range.'));
  return card;
}
