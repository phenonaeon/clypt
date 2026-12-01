// Menus and dialogs: filter dialog with live preview, axes, text entry, projects,
// trick manager, new picture, help.
import { h, control, toast, popover, modal, closePopovers } from './controls.js';
import { icon } from './icons.js';
import { sourceCard } from './panels.js';
import { trickTip } from './tips.js';
import { PITCH_SCALES, TIME_DIRS } from '../axes.js';

const MENU_ORDER = ['Transform', 'Blur', 'Time', 'Pitch', 'Space', 'Loudness', 'Colour', 'Separate', 'Make', 'Look'];

export function buildMenus(app) {
  const bar = document.getElementById('menubar');
  const kb = (s) => h('kbd', {}, s);
  const item = (label, fn, key, disabled) => { const b = h('button', { type: 'button' }, h('span', {}, label), key ? kb(key) : null); b.disabled = !!disabled; b.onclick = () => { closeAll(); fn(); }; return b; };
  const sep = () => h('div', { class: 'sep' });
  const grp = (s) => h('div', { class: 'grp' }, s);
  const menus = {
    File: () => [
      item('New picture…', () => openNew(app), 'Ctrl+Alt+N'),
      item('Your pictures…', () => openProjects(app)),
      item('Open a .clypt file…', () => app.openFile(), 'Ctrl+O'),
      item('Save', () => app.saveFile(false), 'Ctrl+S'),
      item('Save as…', () => app.saveFile(true), 'Ctrl+Shift+S'),
      sep(),
      item('Bring in a sound…', () => app.importSound()),
      item('Bring in a picture…', () => app.importPicture()),
      item('Record from the microphone…', () => app.openRecorder()),
      item('Rhythms from around the world…', () => app.openRhythms()),
      sep(),
      item('Export sound (WAV)', () => app.exportWav(false)),
      item('Export this layer (WAV)', () => app.exportWav(true)),
      item('Export the selected part (WAV)', () => app.exportLoop()),
      item('Export every layer (separate WAVs)', () => app.exportStems()),
      item('Export a video of it playing…', () => app.exportVideo()),
      item('Export picture (PNG)', () => app.exportPng()),
    ],
    Edit: () => [
      item('Undo', () => app.undo(), 'Ctrl+Z', !app.doc.undo.length),
      item('Redo', () => app.redo(), 'Ctrl+Shift+Z', !app.doc.redo.length),
      sep(),
      item('Cut', () => app.cut(), 'Ctrl+X', !app.selection),
      item('Copy', () => app.copy(), 'Ctrl+C'),
      item('Paste', () => app.paste(), 'Ctrl+V', !app.clipboard),
      item('Delete selection', () => app.deleteSelection(), 'Del', !app.selection),
      sep(),
      item('Select everything', () => app.selectAll(), 'Ctrl+A'),
      item('Let go of selection', () => app.setSelection(null), 'Ctrl+D', !app.selection),
    ],
    View: () => [
      item('Axes and scales…', () => openAxes(app, app.mainView, document.querySelector('.view-main .v-axes'))),
      item(app.mainLoop ? 'Stop looping' : 'Loop', () => document.getElementById('loop').click()),
      item('Studio view (full screen)', () => document.getElementById('studio').click(), 'F'),
      item('Live mode', () => document.getElementById('live').click(), 'Shift+L'),
      item(app.doc.project.settings.tilesOn ? 'Back to one canvas' : 'Split into tiles', () => app.toggleTiles()),
      item(app.linked() ? 'Unlink tiles (each plays alone)' : 'Link tiles (play together)', () => app.setLinked(!app.linked())),
      item('Show everything (reset zoom)', () => app.resetZoom(), '0'),
      item(app.audio.buttonSounds === false ? 'Turn button sounds on' : 'Turn button sounds off', () => app.setButtonSounds(app.audio.buttonSounds === false)),
      sep(),
      item(app.isLab() ? 'Play mode (simple)' : 'Lab mode (all the numbers)', () => app.setMode(app.isLab() ? 'play' : 'lab'), 'Tab'),
    ],
    Filters: () => {
      const lab = app.isLab(), out = [];
      const all = app.registry.list(['filter', 'generator', 'analyser']).filter(t => (!t.lab || lab) && !t.palette);
      const groups = [...new Set([...MENU_ORDER, ...all.map(t => t.menu || 'More')])];
      for (const g of groups) {
        const ts = all.filter(t => (t.menu || 'More') === g);
        if (!ts.length) continue;
        out.push(grp(g));
        for (const t of ts) { const b = item(t.name, () => openFilter(app, t)); b.dataset.tip = trickTip(t); out.push(b); }
      }
      if (app.overlays.length) { out.push(sep()); out.push(item('Clear the marks', () => { app.overlays = []; })); }
      return out;
    },
    Tricks: () => [
      item('Load a trick file…', () => app.loadTrickFile()),
      item('Trick manager…', () => openTrickManager(app)),
      item('How to write a trick', () => openTrickHelp(app)),
    ],
    Help: () => [
      item('Show me the 3 steps again', () => app.startGuide()),
      item('How CLYPT works', () => openHelp(app)),
      item('Keyboard shortcuts', () => openKeys()),
    ],
  };
  const closeAll = () => bar.querySelectorAll('.menu.open').forEach(m => m.classList.remove('open'));
  for (const [name, build] of Object.entries(menus)) {
    const m = h('div', { class: 'menu' });
    const btn = h('button', { type: 'button', 'aria-haspopup': 'true' }, name);
    const dd = h('div', { class: 'dropdown', role: 'menu' });
    btn.onclick = () => { const open = m.classList.contains('open'); closeAll(); if (!open) { dd.replaceChildren(...build()); m.classList.add('open'); } };
    btn.onmouseenter = () => { if (bar.querySelector('.menu.open') && !m.classList.contains('open')) btn.click(); };
    m.append(btn, dd);
    bar.append(m);
  }
  document.addEventListener('pointerdown', (e) => { if (!bar.contains(e.target) && !e.target.closest('#menu-toggle')) closeAll(); });

  // keyboard: arrows move between menus and items, Esc closes back to the menu name
  const tops = () => [...bar.querySelectorAll(':scope > .menu > button')];
  const items = (m) => [...m.querySelectorAll('.dropdown button:not(:disabled)')];
  const openAt = (m, focusFirst) => { const b = m.querySelector(':scope > button'); if (!m.classList.contains('open')) b.click(); if (focusFirst) items(m)[0]?.focus(); else b.focus(); };
  bar.addEventListener('keydown', (e) => {
    const m = e.target.closest('.menu'); if (!m) return;
    const top = m.querySelector(':scope > button'), onTop = e.target === top;
    const ts = tops(), ti = ts.indexOf(top);
    const go = (d) => { const next = ts[(ti + d + ts.length) % ts.length].parentElement; const wasOpen = m.classList.contains('open'); closeAll(); if (wasOpen) openAt(next, true); else next.querySelector(':scope > button').focus(); };
    if (e.key === 'ArrowRight') { e.preventDefault(); go(1); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); return; }
    if (onTop && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); openAt(m, true); return; }
    if (!onTop && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const its = items(m), i = its.indexOf(e.target);
      its[(i + (e.key === 'ArrowDown' ? 1 : -1) + its.length) % its.length]?.focus();
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeAll(); top.focus(); return; }
    if (e.key === 'Tab') closeAll();
  });
}

export function openFilter(app, t) {
  closePopovers();
  const params = app.tools.params(t);
  const isAnalyser = t.kind === 'analyser';
  const lab = app.isLab();
  let timer = null, live = true;
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:12px' });
  body.append(h('h3', {}, h('span', { class: 'ic', html: t.icon || '' }), t.name));
  body.append(h('p', { class: 'hint' }, t.hint || ''));
  if (!app.selection && !isAnalyser) body.append(h('p', { class: 'hint', style: 'font-weight:700' }, 'This changes the whole layer. To change only part of it, select that part first with the Select box or Lasso.'));
  const run = () => { if (isAnalyser) app.runAnalyser(t, params); else if (live) app.filterPreview(t, params); };
  const queue = () => { clearTimeout(timer); timer = setTimeout(run, 110); };
  const first = t.params.find(q => !q.lab && q.type !== 'code');
  const layers = app.doc.layers.filter(l => l.id !== app.doc.active.id).map(l => ({ id: l.id, name: l.name }));
  if (t.params.some(q => q.type === 'layer') && !params.source && layers[0]) params.source = layers[0].id;
  for (const q of t.params) {
    if (q.lab && !lab) continue;
    body.append(control(q, params[q.id], { big: q === first, layers, onChange: (v) => { params[q.id] = v; app.tools.setParam(t, q.id, v); queue(); } }));
  }
  if (lab && t.sourceCard) body.append(sourceCard(t));
  const row = h('div', { class: 'row' });
  if (isAnalyser) {
    const clear = h('button', { class: 'btn' }, 'Clear the marks');
    clear.onclick = () => { app.overlays = []; };
    const done = h('button', { class: 'btn primary' }, 'Done');
    done.onclick = () => pop.close();
    row.append(clear, done);
  } else {
    const liveT = control({ id: 'live', label: 'Hear it as I change it', type: 'bool' }, true, { onChange: (v) => { live = v; if (!v) app.filterRevert(); else run(); } });
    const cancel = h('button', { class: 'btn' }, 'Cancel');
    const apply = h('button', { class: 'btn primary' }, 'Do it');
    cancel.onclick = () => { applied = false; pop.close(); };
    apply.onclick = async () => { clearTimeout(timer); applied = true; await app.filterApply(t, params); pop.close(); };
    row.append(liveT, cancel, apply);
  }
  body.append(row);
  let applied = false;
  if (!isAnalyser) app.filterBegin(t);
  const pop = popover(body, document.getElementById('menubar'), { modal: false, onClose: () => { clearTimeout(timer); if (!isAnalyser && !applied) app.filterCancel(); } });
  run();
}

export function openAxes(app, view, anchor) {
  const s = view.axesState, lab = app.isLab();
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:12px' });
  body.append(h('h3', {}, h('span', { class: 'ic', html: icon('axes') }), view.kind === 'main' ? 'How the picture is laid out' : `How “${view.editLayer()?.name}” is laid out`));
  body.append(h('p', { class: 'hint' }, 'These only change how you look at the sound. The sound itself stays exactly the same.'));
  const dirs = h('div', { class: 'dirs', role: 'group', 'aria-label': 'Which way time goes' });
  const arrows = { ltr: '→', rtl: '←', ttb: '↓', btt: '↑' };
  for (const [k, label] of Object.entries(TIME_DIRS)) {
    const b = h('button', { class: s.timeDir === k ? 'on' : '', title: `Time goes ${label}`, 'aria-label': `Time goes ${label}` }, arrows[k]);
    b.onclick = () => { view.setAxes({ timeDir: k }); dirs.querySelectorAll('button').forEach(x => x.classList.remove('on')); b.classList.add('on'); };
    dirs.append(b);
  }
  body.append(h('div', { class: 'ctl' }, h('span', { class: 'lbl' }, 'Which way time goes'), dirs));
  body.append(control({ id: 'scale', label: 'Pitch scale', type: 'choice', options: Object.entries(PITCH_SCALES).map(([value, x]) => ({ value, label: x.name })) }, s.pitchScale, { onChange: (v) => view.setAxes({ pitchScale: v }) }));
  body.append(control({ id: 'flip', label: 'Flip pitch (high notes the other side)', type: 'bool' }, s.pitchFlip, { onChange: (v) => view.setAxes({ pitchFlip: v }) }));
  if (lab) {
    const num = (label, key, min, max) => {
      const inp = h('input', { class: 'field', type: 'number', min, max, step: 1, value: Math.round(s[key]), 'aria-label': label });
      inp.onchange = () => view.setAxes({ [key]: +inp.value });
      return h('label', { class: 'ctl' }, h('span', { class: 'lbl' }, label), inp);
    };
    body.append(h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:10px' }, num('Lowest (Hz)', 'fLo', 28, 19000), num('Highest (Hz)', 'fHi', 40, 19900)));
    body.append(h('p', { class: 'hint' }, 'Ctrl + wheel zooms time. Alt + wheel zooms pitch. Wheel scrolls when zoomed in.'));
  }
  const reset = h('button', { class: 'btn' }, 'Show everything');
  reset.onclick = () => view.setAxes({ t0: 0, t1: app.doc.F, fLo: 40, fHi: 16000 });
  body.append(h('div', { class: 'row' }, reset));
  popover(body, anchor);
}

export function requestText(app, prompt, cb, e) {
  const inp = h('input', { class: 'field', style: 'font-size:18px', placeholder: 'hello', 'aria-label': prompt, maxlength: 60 });
  const ok = h('button', { class: 'btn primary' }, 'Draw it');
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:10px' }, h('h3', {}, prompt), inp, h('div', { class: 'row' }, ok));
  let anchor = null;
  if (e && e.view) { const r = e.view.ov.getBoundingClientRect(), s = e.view.scale || 1; anchor = { getBoundingClientRect: () => ({ left: r.left + e.x / s, top: r.top + e.y / s, bottom: r.top + e.y / s }), contains: () => false }; }
  const pop = popover(body, anchor);
  const go = () => { const v = inp.value.trim(); pop.close(); cb(v); };
  ok.onclick = go;
  inp.onkeydown = (ev) => { if (ev.key === 'Enter') go(); };
  inp.focus();
  setTimeout(() => inp.focus(), 0); // after the pointerup that opened it
}

export function openNew(app) {
  let secs = 12, demo = false;
  const name = h('input', { class: 'field', value: 'My sound picture', 'aria-label': 'Name' });
  const box = modal(h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
    h('h2', {}, 'New picture'),
    h('label', { class: 'ctl' }, h('span', { class: 'lbl' }, 'Name'), name),
    control({ id: 'len', label: 'How long', type: 'choice', options: [{ value: 6, label: '6 seconds' }, { value: 12, label: '12 seconds' }, { value: 24, label: '24 seconds' }, { value: 48, label: '48 seconds' }] }, 12, { onChange: (v) => { secs = v; } }),
    control({ id: 'demo', label: 'Start with the example drawing', type: 'bool' }, false, { onChange: (v) => { demo = v; } }),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => box.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: () => { box.close(); app.newProject({ seconds: secs, name: name.value.trim() || 'My sound picture', demo }); } }, 'Make it')),
  ));
}

export async function openProjects(app) {
  const list = await app.listProjects();
  const grid = h('div', { class: 'projects' });
  const nb = h('button', { class: 'proj' }, h('span', { class: 'newthumb' }, '+'), h('b', {}, 'New picture'), h('small', {}, 'Start fresh'));
  nb.onclick = () => { box.close(); openNew(app); };
  grid.append(nb);
  for (const p of list) {
    const card = h('div', { class: 'proj' });
    const open = h('button', { class: 'btn primary' }, 'Open');
    open.onclick = () => { box.close(); app.openProject(p.id); };
    const del = h('button', { class: 'btn danger' }, 'Delete');
    del.onclick = async () => {
      if (del.dataset.sure) { await app.deleteProject(p.id); card.remove(); }
      else { del.dataset.sure = '1'; del.textContent = 'Really delete?'; }
    };
    card.append(p.thumb ? h('img', { src: p.thumb, alt: '' }) : h('span', { class: 'newthumb' }, '♪'), h('b', {}, p.name), h('small', {}, `${p.seconds}s · ${new Date(p.updated).toLocaleString()}`), h('div', { class: 'row', style: 'justify-content:flex-start' }, open, del));
    if (p.id === app.doc.project.id) open.textContent = 'Open (current)';
    grid.append(card);
  }
  const box = modal(h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
    h('h2', {}, 'Your pictures'),
    h('p', { class: 'hint', style: 'margin:0' }, list.length ? 'Saved in this browser automatically, as you work. Nothing is sent anywhere.' : 'Nothing saved in this browser yet. Your work saves itself here while you draw.'),
    grid,
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => box.close() }, 'Close')),
  ));
}

export function openTrickManager(app) {
  const render = () => {
    const list = h('div', { class: 'tricklist' });
    for (const t of app.registry.list(null, { includeDisabled: true })) {
      const tog = h('input', { type: 'checkbox', 'aria-label': `Use ${t.name}` }); tog.checked = t.enabled;
      tog.onchange = () => app.setTrickEnabled(t, tog.checked);
      const rm = t.builtIn ? h('span') : h('button', { class: 'btn danger', onclick: async () => { await app.removeUserTrick(t); body.replaceChildren(...render()); } }, 'Remove');
      list.append(h('div', { class: 'trickrow' }, h('span', { class: 'ic', html: t.icon || icon('dots') }), h('div', {}, h('b', {}, t.name), h('small', {}, `${t.kind}${t.builtIn ? ' · built in' : ' · yours'}${t.worker ? ' · runs in a worker' : ''}`)), h('label', { class: 'toggle' }, tog), rm));
    }
    return [h('h2', {}, 'Tricks'), h('p', { class: 'hint', style: 'margin:0' }, 'Every brush, filter and blend is a trick. Load your own .js trick files; they are kept in this browser.'), list,
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => openTrickHelp(app) }, 'How to write one'), h('button', { class: 'btn primary', onclick: () => app.loadTrickFile().then(() => body.replaceChildren(...render())) }, 'Load a trick file…'), h('button', { class: 'btn', onclick: () => box.close() }, 'Close'))];
  };
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:14px' });
  body.append(...render());
  const box = modal(body);
}

export function openTrickHelp() {
  const code = `export default {
  id: 'my-tremolo',            // letters, numbers, dashes
  name: 'Wobble',
  kind: 'filter',              // brush | shape | tool | filter | analyser | blend | generator
  menu: 'Loudness',            // which Filters group it appears in
  hint: 'Makes the sound wobble.',
  params: [                    // the first non-lab param becomes the big slider
    { id: 'rate', label: 'Speed', type: 'range', min: 1, max: 20, step: 0.5, default: 6, big: 'Slow|Fast' },
    { id: 'depth', label: 'Depth (dB)', type: 'range', min: 1, max: 30, step: 1, default: 12, lab: true },
  ],
  apply(ctx, p) {              // ctx is the same in every trick
    ctx.mapRegion((A, w, h) => {
      for (let i = 0; i < w; i++) {
        const t = (ctx.sel.f0 + i) / ctx.dsp.FPS;
        const dv = -(p.depth / 60) * (0.5 + 0.5 * Math.sin(2 * Math.PI * p.rate * t));
        for (let j = 0; j < h; j++) if (A[i * h + j] > 0) A[i * h + j] += dv;
      }
    });
  },
};`;
  const pre = h('textarea', { class: 'code', readonly: true, style: 'min-height:320px' }); pre.value = code;
  const copy = h('button', { class: 'btn' }, 'Copy example');
  copy.onclick = async () => { try { await navigator.clipboard.writeText(code); toast('Copied. Save it as a .js file, then Tricks ▸ Load a trick file.'); } catch { pre.select(); toast('Press Ctrl+C to copy.'); } };
  const box = modal(h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
    h('h2', {}, 'Write your own trick'),
    h('p', { class: 'hint', style: 'margin:0;line-height:1.5' }, 'A trick is a JavaScript module whose default export is a trick object (or a list of them). CLYPT builds its buttons and sliders from the params list. ctx gives you: region() / mapRegion() / putRegion(), get() / set(), stamp() / line() for painting, sel, F, B, tuning, snap(), layer(id), overlay(), and ctx.dsp (binFreq, freqBin, vToAmp, ampToV, semis, fft, onsets, rand). Add worker: true to run apply() off the main thread. Full reference: TRICKS.md.'),
    pre, h('div', { class: 'row' }, copy, h('button', { class: 'btn primary', onclick: () => box.close() }, 'Got it'))));
}

export function openHelp(app) {
  const p = (t) => h('p', { style: 'margin:0;line-height:1.5' }, t);
  const box = modal(h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
    h('h2', {}, 'How CLYPT works'),
    p('The picture is the sound. Going along is time; going up is higher notes. The brighter you paint, the louder it is. The colour you pick says where the sound plays: pink on the left, yellow in the middle, blue and violet on the right.'),
    p('Press the big yellow play button (or Space) to hear it. Draw while it plays and you hear your changes on the next pass.'),
    p('Layers are like instruments. Set a layer to Filter or Gate and it shapes the layer under it instead of making sound. Split into tiles to see and play each layer on its own; unlink them to loop each tile separately.'),
    p('Lab mode shows the numbers and where each tool comes from: MetaSynth, UPIC, the Composers Desktop Project, ReCycle, Praat, GRM, the Casio FZ-20M and more, all from the tools Aphex Twin used.'),
    p('Your work saves itself in this browser. Use File ▸ Save to keep a .clypt file you can open anywhere. Nothing is ever sent to a server.'),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => box.close() }, 'Let\'s draw'))));
  void app;
}

function openKeys() {
  const rows = [['Space', 'Play / stop'], ['B H N O P T I R U E', 'Brush, harmonic, spray, vowel, pen, words, picture, block, swell, eraser'], ['M L V S', 'Select, lasso, move, slicer'], ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'], ['Ctrl+C / X / V', 'Copy / cut / paste'], ['Del', 'Delete selection'], ['Ctrl+A / Ctrl+D', 'Select all / let go'], ['Ctrl+S / Ctrl+O', 'Save / open'], ['` (backtick)', 'Play / Lab mode'], ['F', 'Studio view'], ['Shift+L', 'Live mode (1–9 pads, R loop record)'], ['0', 'Reset zoom'], ['Ctrl+wheel / Alt+wheel', 'Zoom time / pitch'], ['Enter / Esc', 'Finish / cancel a glide']];
  const box = modal(h('div', { style: 'display:flex;flex-direction:column;gap:12px' }, h('h2', {}, 'Keyboard shortcuts'),
    h('dl', { class: 'info', style: 'font-size:13px;gap:6px 18px' }, rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => box.close() }, 'OK'))));
}
