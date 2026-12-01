// CLYPT app: wires the document, tricks, audio, views, UI and storage together.
import { B, H, SR, FPS, BINS_PER_OCT, secondsToFrames, panDv, midiToFreq } from './config.js';
import { Doc, Emitter } from './model.js';
import { registry } from './tricks/registry.js';
import { BUILTIN } from './tricks/index.js';
import { createCtx } from './tricks/ctxcore.js';
import { AudioEngine } from './audio/engine.js';
import { View } from './views.js';
import { defaultAxes } from './axes.js';
import { Tools } from './tools.js';
import { SCALES, scaleBins, parseScl } from './dsp/tuning.js';
import { encodeWav } from './dsp/wav.js';
import { startGuide, buildOverview, exportLoop, exportStems, exportVideo } from './ui/extras.js';
import { idb } from './store/idb.js';
import * as io from './store/project-io.js';
import { h, toast, modal } from './ui/controls.js';
import { icon } from './ui/icons.js';
import { buildToolbar, buildOptions, buildPanel } from './ui/panels.js';
import { buildMenus, openAxes, requestText, openHelp } from './ui/dialogs.js';
import { drawDemo } from './demo.js';
import { openRecorder } from './ui/record.js';
import { openRhythms } from './ui/rhythms.js';
import { installTips } from './ui/tips.js';
import { enterStudio, leaveStudio, isStudio } from './ui/studio.js';
import { enterLive, leaveLive, isLive, liveKey } from './ui/live.js';

const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* blocked */ } } };

class App extends Emitter {
  constructor() {
    super();
    this.doc = new Doc();
    this.registry = registry;
    this.tools = new Tools(this);
    this.selection = null; this.clipboard = null; this.overlays = [];
    this.views = new Map(); this.mainView = null;
    this.mainLoop = false;
    this._pan = LS.get('clypt.pan', 0);
    this.fileHandle = { handle: null };
    this.ui = { info: (...a) => this.info && this.info(...a), openAxes: (v, a) => openAxes(this, v, a), syncLayerAxes: () => {} };
    this.api = this.makeApi();
  }

  // ---- boot --------------------------------------------------------------------------
  async init() {
    this.doc.blendLookup = (id) => { const t = registry.get(id); return t && t.kind === 'blend' ? t : registry.get('add'); };
    const disabled = new Set(LS.get('clypt.disabled', []));
    for (const url of BUILTIN) {
      const ts = await registry.loadUrl(url, { builtIn: true });
      for (const t of ts) if (disabled.has(t.id)) t.enabled = false;
    }
    for (const { key, value } of await idb.all('tricks')) {
      try { await registry.loadSource(value.src, { userId: key, enabled: value.enabled !== false }); }
      catch (e) { console.warn('Could not load saved trick', key, e); }
    }
    this.audio = new AudioEngine(this.doc);
    this.audio.on((m) => { if (m.type === 'ended') this.emit('transport'); });
    this.audio.buttonSounds = LS.get('clypt.buttonSounds', true);
    this.wireDoc();
    // restore the last picture, or start with the example
    let restored = false;
    try {
      const last = await io.lastProjectId();
      if (last) { const s = await io.loadSaved(last); if (s) { this.loadProject(s.project, s.undo, s.track); restored = true; } }
    } catch (e) { console.warn('Could not restore', e); }
    if (!restored) { this.doc.newProject({ seconds: 12 }); drawDemo(this.doc); this.doc.emit('load', this.doc.project); this.firstRun = true; }
    this.setMode(LS.get('clypt.mode', 'play'), true);
    buildMenus(this); buildToolbar(this); buildOptions(this); buildPanel(this);
    this.wireTop(); this.wireKeys(); this.wireDrop(); installTips();
    // Play mode (children) always starts on the Brush; Lab remembers the last tool
    this.tools.select(this.isLab() ? LS.get('clypt.tool', 'brush') : 'brush');
    if (!this.tools.current) this.tools.select('brush');
    this.on('tool', (t) => LS.set('clypt.tool', t.id));
    this.on('tuning', () => { this._tunKey = null; this.scheduleSave(); });
    this.layoutViews();
    if (this.firstRun) { if (this.isLab()) this.showWelcome(); else startGuide(this); }
    // leaving the page: start the save right away, even if another one is still running
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.saveNow(true, true); });
    window.addEventListener('pagehide', () => this.saveNow(true, true));
    const loop = (t) => { this.frame(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    window.clypt = this; // handy for the console and tests
  }

  loadProject(project, undo = [], track = null) {
    for (const l of project.layers) { l.tiled ??= false; if (l.tileAxes === undefined) l.tileAxes = null; }
    project.settings = { render: { mode: 'tones', glIters: 4 }, tuning: { snap: false, scale: 'pentatonic', root: 60, custom: null }, linked: true, ...project.settings };
    this._pendingTrack = track;
    this.doc.load(project, undo, []);
  }

  wireDoc() {
    const doc = this.doc;
    doc.on('load', () => {
      this.selection = null; this.overlays = [];
      // what is already stored in the browser for this picture (nothing, for a new one)
      this.saveTrack = this._pendingTrack || io.newTrack();
      this._pendingTrack = null; this._compQ = null;
      this.composite = { L: new Uint8Array(doc.F * B), R: new Uint8Array(doc.F * B) };
      this.updateComposite(0, doc.F - 1);
      this.audio.setRender({ ...doc.project.settings.render });
      for (const [id, v] of this.views) if (id !== 'main') { v.destroy(); this.views.delete(id); }
      if (this.mainView) { this.mainView.axesState = doc.project.settings.mainAxes || defaultAxes(doc.F); this.mainView.axes.s = this.mainView.axesState; this.mainView.axes.clampRange(doc.F); this.mainView.axes.build(); }
      this.layoutViews(); this.invalidateAll();
      this.emit('load');
    });
    doc.on('change', ({ id, f0, f1 }) => {
      this.updateComposite(f0, f1);
      for (const v of this.views.values()) if (v.kind === 'main' || v.layerId === id) v.invalidate(f0, f1);
      io.markDirty(this.saveTrack, id, f0, f1);
      this.scheduleSave();
    });
    doc.on('structure', (reason) => {
      const resized = !this.composite || this.composite.L.length !== doc.F * B;
      if (resized) this.composite = { L: new Uint8Array(doc.F * B), R: new Uint8Array(doc.F * B) };
      // resizes and structural undos can swap grid arrays: store every layer again
      if (reason === 'resize' || reason === 'undo') for (const l of doc.layers) io.markDirty(this.saveTrack, l.id);
      for (const v of this.views.values()) { v.axes.clampRange(doc.F); v.axes.build(); }
      this.layoutViews();
      if (resized) { this.updateComposite(0, doc.F - 1); this.invalidateAll(); } else this.recomputeComposite();
      this.scheduleSave();
    });
    doc.on('prop', ({ key, id }) => {
      if (key === 'tiled') this.layoutViews();
      if (key === 'name') for (const v of this.views.values()) v.updateName();
      if (key === 'visible' || key === 'blend' || key === 'gain') { const l = doc.layer(id); if (key !== 'gain' || (l && doc.isModifier(l))) this.recomputeComposite(); }
      if (key === 'solo' || key === 'visible') this.audio.sendParams();
      this.scheduleSave();
    });
    doc.on('active', () => {
      this.mainView && this.mainView.invalidate();
      const t = this.tools.current;
      if (t && t.onLayerChange) t.onLayerChange(this.tools.ctxFor(null), this.tools.params(t));
    });
    doc.on('history', () => this.scheduleSave());
  }

  updateComposite(f0, f1) {
    const doc = this.doc, c = this.composite;
    if (!c) return;
    const a = f0 * B, z = (f1 + 1) * B, CL = c.L, CR = c.R;
    CL.fill(0, a, z); CR.fill(0, a, z);
    // straight from the layer arrays (no copies); modifiers are combined per cell only where present
    doc.layers.forEach((l, i) => {
      if (!l.visible || doc.isModifier(l)) return;
      const mods = doc.modifiersOf(i).map(m => ({ m, bl: doc.blendLookup(m.blend) })).filter(x => x.bl);
      const LL = l.L, LR = l.R;
      // the combined picture is display-only, so it is kept as bytes (v * 255)
      if (!mods.length) {
        for (let k = a; k < z; k++) {
          const x = LL[k], y = LR[k];
          if (x > 0) { const q = x >= 1 ? 255 : (x * 255 + 0.5) | 0; if (q > CL[k]) CL[k] = q; }
          if (y > 0) { const q = y >= 1 ? 255 : (y * 255 + 0.5) | 0; if (q > CR[k]) CR[k] = q; }
        }
        return;
      }
      for (let k = a; k < z; k++) {
        let x = LL[k], y = LR[k];
        if (x <= 0 && y <= 0) continue;
        for (const { m, bl } of mods) { x = bl.combine(x, m.L[k], m.gain); y = bl.combine(y, m.R[k], m.gain); }
        if (x > 0) { const q = x >= 1 ? 255 : (x * 255 + 0.5) | 0; if (q > CL[k]) CL[k] = q; }
        if (y > 0) { const q = y >= 1 ? 255 : (y * 255 + 0.5) | 0; if (q > CR[k]) CR[k] = q; }
      }
    });
  }
  /**
   * Rebuild the whole combined picture without freezing the screen: done in slices over the
   * next animation frames, visible part first. Sound is unaffected (the audio thread mutes instantly).
   */
  recomputeComposite() {
    const F = this.doc.F, s = this.mainView ? this.mainView.axesState : null;
    const v0 = s ? Math.max(0, Math.floor(s.t0)) : 0, v1 = s ? Math.min(F - 1, Math.ceil(s.t1)) : F - 1;
    const ranges = [[v0, v1]];
    if (v0 > 0) ranges.push([0, v0 - 1]);
    if (v1 < F - 1) ranges.push([v1 + 1, F - 1]);
    this._compQ = { ranges, at: v0 };
    this.stepComposite(4); // the first slice right away, so a tap shows immediately
  }
  stepComposite(budgetMs = 6) {
    const q = this._compQ; if (!q) return;
    const t0 = performance.now();
    while (q.ranges.length && performance.now() - t0 < budgetMs) {
      const [a, b] = q.ranges[0];
      const e = Math.min(b, q.at + 63);
      this.updateComposite(q.at, e);
      for (const v of this.views.values()) v.invalidate(q.at, e);
      if (e >= b) { q.ranges.shift(); q.at = q.ranges.length ? q.ranges[0][0] : 0; } else q.at = e + 1;
    }
    if (!q.ranges.length) this._compQ = null;
  }
  invalidateAll() { for (const v of this.views.values()) v.invalidate(); }

  // ---- views and tiles ---------------------------------------------------------------
  layoutViews() {
    const box = document.getElementById('views');
    if (!this.mainView) { this.mainView = new View(this, { kind: 'main' }); this.views.set('main', this.mainView); this.overview = buildOverview(this, this.mainView); }
    const want = this.doc.layers.filter(l => l.tiled);
    for (const [id, v] of this.views) if (id !== 'main' && !want.find(l => l.id === id)) { this.audio.dropHead(v.transport); v.destroy(); this.views.delete(id); }
    const order = [this.mainView];
    for (const l of want) {
      let v = this.views.get(l.id);
      if (!v) { l.tileAxes ||= defaultAxes(this.doc.F); v = new View(this, { kind: 'tile', layerId: l.id, axes: l.tileAxes }); this.views.set(l.id, v); }
      order.push(v);
    }
    const n = order.length, cols = n <= 1 ? 1 : n <= 4 ? 2 : 3;
    box.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    order.forEach(v => { v.updateName(); box.append(v.el); });
    this.doc.project.settings.tilesOn = want.length > 0;
    const tb = document.getElementById('tiles'); if (tb) tb.classList.toggle('on', want.length > 0);
    const lb = document.getElementById('link'); if (lb) { lb.hidden = !want.length; lb.innerHTML = icon(this.linked() ? 'link' : 'unlink'); lb.classList.toggle('on', !this.linked()); }
    this.syncHeads();
  }
  toggleTiles() {
    const any = this.doc.layers.some(l => l.tiled);
    for (const l of this.doc.layers) this.doc.setProp(l.id, 'tiled', !any, false);
    this.layoutViews();
  }
  linked() { return this.doc.project.settings.linked !== false; }
  setLinked(on) {
    this.doc.project.settings.linked = on;
    for (const v of this.views.values()) if (v.kind === 'tile') this.audio.stop(v.transport);
    this.layoutViews();
    toast(on ? 'Linked: all tiles play together.' : 'Unlinked: each tile has its own play button, loop and speed.');
  }
  /** Main head plays every layer except unlinked tiles. */
  syncHeads() {
    if (!this.audio) return;
    const unl = this.linked() ? null : this.doc.layers.filter(l => l.tiled).map(l => l.id);
    this.audio.head('main', { exclude: unl });
    for (const v of this.views.values()) if (v.kind === 'tile') this.audio.head(v.transport, { only: [v.layerId] });
  }

  // ---- transport ---------------------------------------------------------------------
  headFor(id) { return id === 'main' || this.linked() ? 'main' : id; }
  async toggleTransport(id = 'main') {
    const hid = this.headFor(id);
    if (this.audio.isPlaying(hid)) this.audio.stop(hid);
    else {
      this.dismissWelcome();
      this.syncHeads(); this.updateLoop(hid);
      const p = this.audio.pos[hid];
      const props = {};
      if (!p || p.pos >= this.doc.F * H - 1) props.pos = 0;
      if (p && p.loop && (p.pos < p.loop[0] || p.pos >= p.loop[1])) props.pos = p.loop[0];
      await this.audio.play(hid, props);
    }
    this.emit('transport');
  }
  seek(id, frame, play) {
    const hid = this.headFor(id);
    this.audio.head(hid, { pos: Math.max(0, Math.min(this.doc.F - 1, frame)) * H });
    if (play && !this.audio.isPlaying(hid)) { this.syncHeads(); this.audio.play(hid, {}); this.emit('transport'); }
  }
  loopOn(hid) { if (hid === 'main') return this.mainLoop; const v = [...this.views.values()].find(x => x.transport === hid); return !!(v && v.loop); }
  updateLoop(id) {
    const hid = this.headFor(id), s = this.selection;
    const on = id === 'main' || this.linked() ? (id === 'main' ? this.mainLoop : this.loopOn(id) || this.mainLoop) : this.loopOn(hid);
    const range = hid === 'main' && this.liveLoop ? [this.liveLoop[0] * H, this.liveLoop[1] * H] : s ? [s.f0 * H, (s.f1 + 1) * H] : [0, this.doc.F * H];
    this.audio.head(hid, { loop: on ? range : null });
    // jump into the loop if the playhead is outside it
    const p = this.audio.pos[hid];
    if (on && p && (p.pos < range[0] || p.pos >= range[1])) this.audio.head(hid, { pos: range[0] });
  }

  // ---- per-frame ---------------------------------------------------------------------
  frame(t) {
    this.stepComposite();
    for (const v of this.views.values()) { v.flush(); v.drawOverlay(t); }
    const playing = this.audio && this.audio.isPlaying('main');
    const pb = document.getElementById('play');
    if (pb && pb.dataset.state !== String(playing)) { pb.dataset.state = String(playing); pb.innerHTML = icon(playing ? 'stop' : 'play'); pb.classList.toggle('playing', playing); pb.setAttribute('aria-label', playing ? 'Stop' : 'Play'); }
    for (const v of this.views.values()) {
      if (v.kind !== 'tile') continue;
      const p = this.audio.isPlaying(this.headFor(v.transport)), b = v.el.querySelector('.v-play');
      if (b.dataset.state !== String(p)) { b.dataset.state = String(p); b.innerHTML = icon(p ? 'stop' : 'play'); }
    }
    this.meter?.update(); this.overview?.draw();
    const clock = document.getElementById('clock');
    if (clock && this.isLab()) clock.textContent = `${(this.audio.frameOf('main') / FPS).toFixed(2)} s`;
  }

  // ---- mode, pan, tuning -------------------------------------------------------------
  isLab() { return this._mode === 'lab'; }
  setMode(m, silent) {
    this._mode = m; LS.set('clypt.mode', m);
    this.audio && this.audio.setSafeVolume(m !== 'lab');
    const app = document.getElementById('app');
    app.classList.toggle('mode-lab', m === 'lab'); app.classList.toggle('mode-play', m !== 'lab');
    document.getElementById('mode-play').classList.toggle('on', m !== 'lab');
    document.getElementById('mode-lab').classList.toggle('on', m === 'lab');
    if (m !== 'lab' && this.tools.current && this.tools.current.lab) this.tools.select('brush');
    for (const v of this.views.values()) v.updateName();
    if (!silent) this.emit('mode', m);
  }
  pan() { return this._pan; }
  setPan(p) { this._pan = p; LS.set('clypt.pan', p); this.emit('pan', p); }
  tuningBins() {
    const t = this.doc.project.settings.tuning;
    const key = `${t.scale}|${t.root}|${t.custom ? t.custom.name : ''}`;
    if (this._tunKey !== key) {
      const sc = t.scale === 'custom' && t.custom ? t.custom : SCALES[t.scale] || SCALES.chromatic;
      this._tun = scaleBins(sc, t.root); this._tunKey = key;
    }
    return this._tun;
  }
  openRecorder() { openRecorder(this, document.getElementById('mic')); }
  openRhythms() { openRhythms(this); }
  /** Move every layer by a number of semitones (one undo step per layer). */
  transposeAll(semis) {
    const d = Math.round(semis * BINS_PER_OCT / 12);
    if (!d) return;
    for (const l of this.doc.layers) {
      this.doc.begin(l.id, 'Change key');
      const F = this.doc.F;
      for (let f = 0; f < F; f++) {
        for (const A of [l.L, l.R]) {
          const row = A.subarray(f * B, f * B + B), c = row.slice();
          row.fill(0);
          for (let b = 0; b < B; b++) { const nb = b + d; if (nb >= 0 && nb < B) row[nb] = c[b]; }
        }
      }
      this.doc.touch(0, F - 1); this.doc.changed(l.id, 0, F - 1);
      this.doc.commit();
    }
  }
  /** The beat grid (from the last rhythm placed, or 120 BPM 4/4 in sixteenths). */
  gridInfo() {
    const g = this.doc.project.settings.grid || { bpm: 120, beat: 4, steps: 16, groups: [4, 4, 4, 4], f0: 0, name: '4/4' };
    return { ...g, stepFrames: 60 / g.bpm / g.beat * FPS, barFrames: 60 / g.bpm / g.beat * FPS * g.steps };
  }
  snapFrame(f) { const g = this.gridInfo(); return g.f0 + Math.round((f - g.f0) / g.stepFrames) * g.stepFrames; }
  setBpm(bpm) {
    const s = this.doc.project.settings;
    s.grid = { ...(s.grid || { beat: 4, steps: 16, groups: [4, 4, 4, 4], f0: 0, name: '4/4' }), bpm: Math.max(30, Math.min(480, bpm)) };
    this.emit('grid'); this.scheduleSave();
  }
  /** Everything a trick needs to know about the key: scale bins, snap, tonic. */
  tuningInfo() {
    const t = this.doc.project.settings.tuning;
    return { bins: this.tuningBins(), snap: t.snap, root: t.root, tonicHz: midiToFreq(t.root), scale: t.scale };
  }
  setTonic(root) {
    const t = this.doc.project.settings.tuning;
    if (Math.abs(t.root - root) < 1e-9) return;
    t.root = root; this._tunKey = null;
    this.emit('tonic', root); this.scheduleSave();
  }
  async loadScl(file) {
    file ||= await pickFile('.scl');
    if (!file) return;
    try {
      const sc = parseScl(await file.text());
      const t = this.doc.project.settings.tuning;
      t.custom = sc; t.scale = 'custom'; t.snap = true;
      this.emit('tuning'); toast(`Tuning loaded: ${sc.name} (${sc.cents.length} notes per ${Math.round(sc.period)}¢).`);
    } catch (e) { toast(e.message); }
  }

  // ---- selection, clipboard ----------------------------------------------------------
  setSelection(s) {
    this.selection = s;
    this.emit('selection', s);
    const t = this.tools.current;
    if (t && t.onLayerChange && t.id === 'slice') t.onLayerChange(this.tools.ctxFor(null), this.tools.params(t));
    if (this.mainLoop) this.updateLoop('main');
  }
  selectAll() { this.setSelection({ f0: 0, f1: this.doc.F - 1, b0: 0, b1: B - 1, mask: null }); }
  activeCtx(sel = this.selection) {
    const doc = this.doc, lay = doc.active;
    const c = createCtx({ L: lay.L, R: lay.R, F: doc.F, sel, layers: (id) => doc.layer(id), tuning: this.tuningInfo(), grid: this.gridInfo(), onTouch: (a, b) => { doc.touch(a, b); doc.changed(lay.id, a, b); } });
    c.app = this.api;
    return c;
  }
  edit(label, fn) { this.doc.begin(this.doc.active.id, label); try { fn(this.activeCtx()); } finally { this.doc.commit(); } }
  copy() {
    const c = this.activeCtx(), r = c.region();
    this.clipboard = { ...r, mask: c.sel.mask ? c.sel.mask.slice() : null, poly: c.sel.poly };
    toast('Copied.');
  }
  cut() { if (!this.selection) { toast('Select some sound first (Select box or Lasso), then cut.'); return; } this.copy(); this.deleteSelection(); }
  /** Deletes only a selection: with nothing selected it never wipes the layer. */
  deleteSelection() {
    if (!this.selection) { toast('Nothing is selected, so nothing was deleted. Use the Select box or Lasso first, or the Eraser.'); return; }
    this.edit('Delete', (c) => c.clearSelection());
  }
  paste() {
    const cb = this.clipboard; if (!cb) return;
    const doc = this.doc;
    this.edit('Paste', (c) => {
      for (let i = 0; i < cb.w; i++) for (let j = 0; j < cb.h; j++) {
        if (cb.mask && !cb.mask[i * cb.h + j]) continue;
        const f = cb.f0 + i, b = cb.b0 + j; if (f < 0 || f >= doc.F || b < 0 || b >= B) continue;
        const k = i * cb.h + j;
        if (cb.L[k] > c.raw.L[f * B + b]) c.raw.L[f * B + b] = cb.L[k];
        if (cb.R[k] > c.raw.R[f * B + b]) c.raw.R[f * B + b] = cb.R[k];
      }
      c.touch(cb.f0, cb.f0 + cb.w - 1);
    });
    this.setSelection({ f0: cb.f0, f1: cb.f0 + cb.w - 1, b0: cb.b0, b1: cb.b0 + cb.h - 1, mask: cb.mask, poly: cb.poly });
    this.tools.select('move');
    toast('Pasted on top. Drag it where you want it.');
  }
  undo() { const e = this.doc.undoOnce(); if (e) toast(`Undid: ${e.label || describe(e)}`, 1400); }
  redo() { const e = this.doc.redoOnce(); if (e) toast(`Redid: ${e.label || describe(e)}`, 1400); }
  resetZoom() { for (const v of this.views.values()) v.setAxes({ t0: 0, t1: this.doc.F }); }
  setLength(secs) {
    const F = secondsToFrames(secs), old = this.doc.F;
    if (F === old) return;
    for (const v of this.views.values()) if (v.axesState.t1 >= old - 1) v.axesState.t1 = F;
    this.doc.resize(F);
    toast(`The canvas is now ${secs} seconds long.`);
  }

  // ---- filters -----------------------------------------------------------------------
  filterBegin(t) { this.doc.begin(this.doc.active.id, t.name); }
  filterRevert() { this.doc.revert(); }
  filterCancel() { this.doc.cancel(); }
  async filterPreview(t, p) {
    const token = (this._ftok = (this._ftok || 0) + 1);
    this.doc.revert();
    await this.runApply(t, p, token);
  }
  async filterApply(t, p) {
    const doc = this.doc;
    doc.revert();
    doc.beginGroup(t.name);
    let ok = false, added = 0;
    try {
      const c = await this.runApply(t, p);
      ok = doc.commit();
      // tricks may ask for extra layers (e.g. the other half of a split): same undo step
      const back = doc.active.id;
      for (const nl of c?.newLayers || []) { doc.addLayer(nl, doc.indexOf(back) + 1 + added); added++; }
      if (added) doc.setActive(back);
    } finally { doc.endGroup(); }
    if (added) toast(added === 1 ? 'Done. The other part is on a new layer, just above.' : `Done. ${added} new layers were added.`);
    else if (!ok) toast('That did not change anything here. Try a bigger setting, or select some sound first.');
  }
  async runApply(t, p, token) {
    const doc = this.doc, lay = doc.active, sel = this.selection;
    if (t.worker && t.url) {
      const w = this._runner || (this._runner = new Worker(new URL('./tricks/runner.worker.js', import.meta.url), { type: 'module' }));
      const layers = {};
      for (const q of t.params) if (q.type === 'layer' && p[q.id]) { const l = doc.layer(p[q.id]); if (l) layers[l.id] = { L: l.L.slice(), R: l.R.slice() }; }
      const res = await new Promise((resolve) => {
        w.onmessage = (e) => resolve(e.data);
        w.postMessage({ url: t.url, id: t.id, L: lay.L.slice(), R: lay.R.slice(), F: doc.F, sel, params: { ...p }, tuning: this.tuningInfo(), grid: this.gridInfo(), layers });
      });
      if (token && token !== this._ftok) return;
      if (!res.ok) { toast(`The trick "${t.name}" failed: ${res.error}`); return; }
      const { f0, f1 } = res.touched;
      if (f1 >= f0) { const a = f0 * B, z = (f1 + 1) * B; lay.L.set(res.L.subarray(a, z), a); lay.R.set(res.R.subarray(a, z), a); doc.touch(f0, f1); doc.changed(lay.id, f0, f1); }
      return;
    }
    const c = createCtx({ L: lay.L, R: lay.R, F: doc.F, sel, params: p, layers: (id) => doc.layer(id), tuning: this.tuningInfo(), grid: this.gridInfo(), onTouch: (a, b) => doc.touch(a, b) });
    c.app = this.api;
    try { await t.apply(c, p); } catch (e) { toast(`The trick "${t.name}" failed: ${e.message}`); console.error(e); }
    if (c.touched.f1 >= c.touched.f0) doc.changed(lay.id, c.touched.f0, c.touched.f1);
    return c;
  }
  runAnalyser(t, p) {
    const lay = this.doc.active;
    const c = createCtx({ L: lay.L, R: lay.R, F: this.doc.F, sel: this.selection, params: p, tuning: this.tuningInfo(), grid: this.gridInfo() });
    c.app = this.api;
    try { t.apply(c, p); } catch (e) { toast(`"${t.name}" failed: ${e.message}`); }
    this.overlays = c.overlays.map(data => ({ layerId: lay.id, data }));
  }

  // ---- geometry helpers for tricks ---------------------------------------------------
  radiusIn(view, pt, px) {
    let x = pt.x, y = pt.y;
    if (x === undefined) [x, y] = view.axes.toPix(pt.frame, pt.bin);
    const ps = view.axes.pixelScale(x, y), s = px * (view.scale || 1);
    return { rf: Math.max(0.5, s * ps.df), rb: Math.max(0.6, s * ps.db) };
  }
  /** Draw into an offscreen canvas in view pixels and sample it back into the grid. */
  rasterToGrid(c, view, x, y, w, hgt, draw, o = {}) {
    w = Math.max(1, Math.round(w)); hgt = Math.max(1, Math.round(hgt));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = hgt;
    const g = cv.getContext('2d', { willReadFrequently: true });
    draw(g);
    const data = g.getImageData(0, 0, w, hgt).data;
    const lum = new Float32Array(w * hgt);
    let sum = 0, cnt = 0;
    for (let i = 0; i < w * hgt; i++) {
      const a = data[i * 4 + 3] / 255;
      if (o.alpha) lum[i] = a;
      else { lum[i] = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255; if (a > 0.5) { sum += lum[i]; cnt++; } lum[i] *= a > 0.5 ? 1 : -1; }
    }
    let inv = !!o.invert;
    if (o.autoInvert && cnt && sum / cnt > 0.55) inv = !inv;
    const corners = [[x, y], [x + w, y], [x, y + hgt], [x + w, y + hgt]].map(([px, py]) => view.axes.toGrid(px, py));
    const f0 = Math.max(0, Math.floor(Math.min(...corners.map(q => q.frame)))), f1 = Math.min(this.doc.F - 1, Math.ceil(Math.max(...corners.map(q => q.frame))));
    const b0 = Math.max(0, Math.floor(Math.min(...corners.map(q => q.bin)))), b1 = Math.min(B - 1, Math.ceil(Math.max(...corners.map(q => q.bin))));
    const [dl, dr] = panDv(o.pan || 0), s = o.strength ?? 0.8;
    for (let f = f0; f <= f1; f++) for (let b = b0; b <= b1; b++) {
      const [px, py] = view.axes.toPix(f + 0.5, b);
      const ix = Math.floor(px - x), iy = Math.floor(py - y);
      if (ix < 0 || iy < 0 || ix >= w || iy >= hgt) continue;
      let v = lum[iy * w + ix];
      if (v < 0) continue; // transparent
      if (inv && !o.alpha) v = 1 - v;
      v *= s;
      if (v < 0.05) continue;
      const k = f * B + b;
      if (v + dl > c.raw.L[k]) c.raw.L[k] = v + dl;
      if (v + dr > c.raw.R[k]) c.raw.R[k] = v + dr;
    }
    if (f1 >= f0) c.touch(f0, f1);
  }

  makeApi() {
    const app = this;
    return {
      toast, redraw: () => {}, blip: (p) => app.audio.blip(p), pan: () => app.pan(),
      radiusIn: (v, pt, px) => app.radiusIn(v, pt, px),
      edit: (label, fn) => app.edit(label, fn),
      rasterToGrid: (...a) => app.rasterToGrid(...a),
      requestText: (prompt, cb, e) => requestText(app, prompt, cb, e),
      pickImage: () => pickImage(),
      getSelection: () => app.selection, setSelection: (s) => app.setSelection(s),
      begin: (label) => app.doc.begin(app.doc.active.id, label), revert: () => app.doc.revert(), commit: () => app.doc.commit(),
      touch: (a, b) => { app.doc.touch(a, b); app.doc.changed(app.doc.active.id, a, b); },
      layerCtx: (sel) => app.activeCtx(sel), activeLayer: () => app.doc.active,
      setTool: (id) => app.tools.select(id),
      /** Change the beat grid: { bpm, f0, beat, steps, groups, name } (any subset). */
      setGrid: (g) => {
        const s = app.doc.project.settings, cur = app.gridInfo();
        s.grid = { bpm: cur.bpm, beat: cur.beat, steps: cur.steps, groups: cur.groups, f0: cur.f0, name: cur.name, ...g };
        app.emit('grid'); app.scheduleSave();
      },
    };
  }

  // ---- saving, opening, importing, exporting -----------------------------------------
  /** Autosave shortly after the last edit (saves are cheap now), when idle, never mid-stroke. */
  scheduleSave(delay = 800) {
    clearTimeout(this._saveT);
    this._saveT = setTimeout(() => {
      if (this.tools.stroke || this._saving) { this.scheduleSave(500); return; }
      const go = () => this.saveNow(false);
      if (window.requestIdleCallback) requestIdleCallback(go, { timeout: 1000 }); else go();
    }, delay);
  }
  /**
   * Store what changed. A quick save writes only edited layers and the small header; a full
   * save (leaving the page, switching pictures) also stores recent undo and a new thumbnail.
   */
  async saveNow(full = true, urgent = false) {
    clearTimeout(this._saveT);
    if (!this.doc.project || !this.saveTrack) return;
    if (this._saving && !urgent) { this._saveAgain = this._saveAgain || (full ? 'full' : 'quick'); return; }
    this._saving = true;
    try {
      const now = Date.now(), thumbDue = full || !this._thumbAt || now - this._thumbAt > 30000;
      const ok = await io.autosave(this.doc.project, this.saveTrack, { undo: full ? this.doc.undo : null, thumb: thumbDue ? this.thumb() : null });
      if (ok && thumbDue) this._thumbAt = now;
      if (!ok) this.scheduleSave(5000);
    } catch (e) { console.warn('Autosave failed', e); }
    finally {
      this._saving = false;
      const again = this._saveAgain; this._saveAgain = null;
      if (again) this.saveNow(again === 'full');
    }
  }
  thumb() {
    try {
      const src = this.mainView.spec, c = document.createElement('canvas'); c.width = 240; c.height = 135;
      c.getContext('2d').drawImage(src, 0, 0, 240, 135);
      return c.toDataURL('image/jpeg', 0.7);
    } catch { return null; }
  }
  async listProjects() { return io.listProjects(); }
  async openProject(id) {
    await this.saveNow();
    const s = await io.loadSaved(id);
    if (!s) { toast('That picture could not be opened.'); return; }
    this.stopAll(); this.fileHandle = { handle: null };
    this.loadProject(s.project, s.undo, s.track);
    toast(`Opened “${s.project.name}”.`);
  }
  async deleteProject(id) { await io.deleteProject(id); if (id === this.doc.project.id) toast('Deleted from this browser. The picture on screen stays until you close it.'); }
  async newProject({ seconds = 12, name, demo = false } = {}) {
    await this.saveNow();
    this.stopAll(); this.fileHandle = { handle: null };
    this.doc.newProject({ seconds, name });
    if (demo) drawDemo(this.doc);
    this.doc.emit('load', this.doc.project);
    this.saveNow();
  }
  stopAll() { for (const id of Object.keys(this.audio.pos)) this.audio.stop(id); this.emit('transport'); }

  async saveFile(asNew) {
    const name = `${(this.doc.project.name || 'clypt').replace(/[^\w\- ]+/g, '').trim() || 'clypt'}.clypt`;
    const userTricks = (await idb.all('tricks')).map(({ value }) => ({ name: value.name, src: value.src }));
    const blob = await io.toFileBlob(this.doc.project, this.doc.undo, { tricks: userTricks });
    if (asNew) this.fileHandle = { handle: null };
    const r = await io.saveBlob(blob, name, this.fileHandle);
    this.reportSave(r, name);
  }
  reportSave(r, name) {
    if (r === 'saved') toast(`Saved ${name}.`);
    else if (r === 'downloaded') toast(`Downloaded ${name}.`);
    else if (r === 'blocked') toast('This preview cannot save files. Your work is still kept in this browser. Open CLYPT from its own folder to save files.', 6000);
  }
  async openFile(file) {
    file ||= await pickFile('.clypt');
    if (!file) return;
    try {
      const { project, undo, header } = await io.fromFile(file);
      await this.saveNow();
      this.stopAll(); this.fileHandle = { handle: null };
      this.loadProject(project, undo);
      toast(`Opened “${project.name}”.`);
      const missing = (header.tricks || []).filter(t => t.src);
      if (missing.length) this.offerTricks(missing);
    } catch (e) { toast(e.message || 'That file could not be opened.'); console.error(e); }
  }
  offerTricks(list) {
    const box = modal(h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
      h('h2', {}, 'This picture came with tricks'),
      h('p', { style: 'margin:0;line-height:1.5' }, `It includes ${list.length} trick file${list.length > 1 ? 's' : ''} (${list.map(t => t.name).join(', ')}). Tricks are code. Only load them if you trust whoever made this file.`),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => box.close() }, 'No thanks'), h('button', { class: 'btn primary', onclick: async () => { box.close(); for (const t of list) await this.addUserTrick(t.src, t.name); } }, 'Load them'))));
  }
  async importSound(file) {
    file ||= await pickFile('audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aiff');
    if (!file) return;
    toast('Listening to your sound…');
    try {
      await this.audio.resume();
      let buf = await this.audio.ctx.decodeAudioData(await file.arrayBuffer());
      if (buf.sampleRate !== SR) {
        const off = new OfflineAudioContext(Math.min(2, buf.numberOfChannels), Math.ceil(buf.duration * SR), SR);
        const s = off.createBufferSource(); s.buffer = buf; s.connect(off.destination); s.start(); buf = await off.startRendering();
      }
      const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
      const lay = await this.importPcmLayer(L, R, file.name.replace(/\.[^.]+$/, '').slice(0, 24) || 'Sound', 0, true);
      const cut = lay && lay.cutSeconds;
      toast(cut
        ? `This sound is ${(L.length / SR).toFixed(1)} s long, but a picture can be at most 60 s, so the first ${(this.doc.F / FPS).toFixed(0)} s came in and the last ${cut.toFixed(1)} s were left out.`
        : 'Here it is. Parts you leave alone play the original recording exactly; parts you paint on are rebuilt from the picture.', cut ? 9000 : 6000);
    } catch (e) { toast('That sound could not be read. Try a WAV or MP3 file.'); console.error(e); }
  }
  /** Turn PCM (at SR) into a new layer starting at sample `offset`. Grows the canvas if allowed. */
  async importPcmLayer(L, R, name, offset = 0, grow = true) {
    offset = Math.max(0, Math.round(offset));
    if (grow) { const need = Math.min(60, Math.ceil((offset + L.length) / SR + 0.25)); if (need * FPS > this.doc.F) this.setLength(need); }
    const F = this.doc.F, len = F * H, n = Math.max(0, Math.min(L.length, len - offset));
    const pcmL = new Float32Array(len); pcmL.set(L.subarray(0, n), offset);
    let pcmR = pcmL;
    if (R && R !== L) { pcmR = new Float32Array(len); pcmR.set(R.subarray(0, n), offset); }
    const res = await this.audio.analyse(pcmL, pcmR, F);
    const lay = this.doc.addLayer({ name, L: res.L, R: res.R, source: { pcmL, pcmR, baseL: res.L.slice(), baseR: res.R.slice() } });
    // tell the caller how much did not fit (not stored with the layer)
    const cut = (L.length - n) / SR;
    Object.defineProperty(lay, 'cutSeconds', { value: cut > 0.05 ? cut : 0, enumerable: false, configurable: true });
    return lay;
  }
  /** Finish a microphone take: line it up with what was playing, or put it at the selection/start. */
  async addRecording(take) {
    const { L, R, mainPos, latency } = take;
    if (!L.length) { toast('Nothing was recorded.'); return; }
    let offset = this.selection ? this.selection.f0 * H : 0, lat = 0;
    if (mainPos !== null && mainPos !== undefined) { lat = Math.round(latency * SR); offset = mainPos - lat; }
    let src = L, srcR = R;
    if (offset < 0) { src = L.subarray(-offset); srcR = R === L ? src : R.subarray(-offset); offset = 0; }
    this._takes = (this._takes || 0) + 1;
    const lay = await this.importPcmLayer(src, srcR, `Take ${this._takes}`, offset, mainPos === null);
    let peak = 0; for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]));
    toast(`${lay.name} is in (${(L.length / SR).toFixed(1)} s${mainPos !== null ? `, lined up with the music, ${Math.round(lat / SR * 1000)} ms latency removed` : ''}).${lay.cutSeconds ? ` The last ${lay.cutSeconds.toFixed(1)} s ran past the end of the picture and were left out.` : ''}${peak < 0.02 ? ' It was very quiet. Move closer to the microphone.' : ''}`, 6000);
    return lay;
  }
  /** Run a trick on the active layer as one undoable step (used by the recorder and Live mode). */
  async applyTrick(id, params = {}) {
    const t = registry.get(id); if (!t) return;
    const p = { ...this.tools.params(t), ...params };
    this.filterBegin(t); await this.filterApply(t, p);
  }
  async importPicture(file) {
    const img = await pickImage(file);
    if (!img) return;
    const lay = this.doc.addLayer({ name: 'Picture' });
    const v = this.mainView, W = v.spec.width, Hh = v.spec.height;
    this.doc.begin(lay.id, 'Picture');
    const c = this.activeCtx(null);
    this.rasterToGrid(c, v, 0, 0, W, Hh, (g) => { const ar = img.width / img.height; let w = W, hh = W / ar; if (hh > Hh) { hh = Hh; w = Hh * ar; } g.drawImage(img, (W - w) / 2, (Hh - hh) / 2, w, hh); }, { strength: 0.85, autoInvert: true, pan: 0 });
    this.doc.commit();
    toast('Your picture is now a sound. Bright parts are loud.');
  }
  async exportWav(onlyLayer) {
    const r = await this.audio.mixdown(onlyLayer ? this.doc.active.id : null);
    const blob = encodeWav(r.L, r.R, SR);
    const name = `${(onlyLayer ? this.doc.active.name : this.doc.project.name || 'clypt').replace(/[^\w\- ]+/g, '').trim() || 'clypt'}.wav`;
    this.reportSave(await io.saveBlob(blob, name, null, [{ description: 'WAV sound', accept: { 'audio/wav': ['.wav'] } }]), name);
  }
  exportLoop() { return exportLoop(this); }
  exportStems() { return exportStems(this); }
  exportVideo() { return exportVideo(this); }
  startGuide() { startGuide(this, true); }
  setButtonSounds(on) { this.audio.buttonSounds = on; LS.set('clypt.buttonSounds', on); toast(on ? 'Buttons make their little sounds again.' : 'Buttons are quiet now. Your drawing still makes sound.'); }
  async exportPng() {
    const blob = await new Promise(res => this.mainView.spec.toBlob(res, 'image/png'));
    const name = `${(this.doc.project.name || 'clypt').replace(/[^\w\- ]+/g, '').trim() || 'clypt'}.png`;
    this.reportSave(await io.saveBlob(blob, name, null, [{ description: 'PNG picture', accept: { 'image/png': ['.png'] } }]), name);
  }

  // ---- user tricks -------------------------------------------------------------------
  async loadTrickFile(file) {
    file ||= await pickFile('.js,.mjs,text/javascript');
    if (!file) return;
    await this.addUserTrick(await file.text(), file.name);
  }
  async addUserTrick(src, name) {
    const userId = `u-${name}-${src.length}`;
    try {
      const ts = await registry.loadSource(src, { userId });
      await idb.put('tricks', userId, { src, name, enabled: true });
      toast(`Loaded ${ts.map(t => `“${t.name}”`).join(', ')}. ${ts.some(t => ['brush', 'shape', 'tool'].includes(t.kind)) ? 'Find it in the toolbar.' : ts.some(t => t.kind === 'blend') ? 'Find it in the layer blend menu.' : 'Find it in the Filters menu.'}`, 5000);
      if (ts.some(t => t.kind === 'blend')) this.doc.emit('structure');
    } catch (e) { toast(`That trick could not be loaded: ${e.message}`, 6000); }
  }
  async removeUserTrick(t) {
    for (const x of registry.list(null, { includeDisabled: true })) if (x.userId === t.userId) registry.unregister(x.id);
    await idb.del('tricks', t.userId);
  }
  async setTrickEnabled(t, on) {
    registry.setEnabled(t.id, on);
    if (t.builtIn) { const d = new Set(LS.get('clypt.disabled', [])); on ? d.delete(t.id) : d.add(t.id); LS.set('clypt.disabled', [...d]); }
    else { const rec = await idb.get('tricks', t.userId); if (rec) await idb.put('tricks', t.userId, { ...rec, enabled: on }); }
    if (!on && this.tools.current === t) this.tools.select('brush');
  }

  // ---- wiring ------------------------------------------------------------------------
  wireTop() {
    const $ = (id) => document.getElementById(id);
    $('play').onclick = () => this.toggleTransport('main');
    $('loop').innerHTML = icon('loop');
    $('loop').onclick = () => { this.mainLoop = !this.mainLoop; $('loop').classList.toggle('on', this.mainLoop); this.updateLoop('main'); };
    $('menu-toggle').innerHTML = icon('menu');
    $('menu-toggle').onclick = () => {
      const open = !$('menubar').classList.contains('sheet-open');
      $('menubar').classList.toggle('sheet-open', open); $('menu-toggle').setAttribute('aria-expanded', String(open));
      if (open) $('menubar').querySelector('.menu > button')?.focus();
    };
    document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#menubar, #menu-toggle')) { $('menubar').classList.remove('sheet-open'); $('menu-toggle').setAttribute('aria-expanded', 'false'); } });
    $('menubar').addEventListener('click', (e) => { if (e.target.closest('.dropdown button')) { $('menubar').classList.remove('sheet-open'); $('menu-toggle').setAttribute('aria-expanded', 'false'); } });
    $('mic').innerHTML = icon('mic'); $('mic').onclick = () => openRecorder(this, $('mic'));
    $('rhythms').innerHTML = icon('drum'); $('rhythms').onclick = () => openRhythms(this);
    $('tiles').innerHTML = icon('tiles'); $('tiles').onclick = () => this.toggleTiles();
    $('studio').innerHTML = icon('full'); $('studio').onclick = () => (isStudio() ? leaveStudio(this) : enterStudio(this));
    $('live').innerHTML = icon('live'); $('live').onclick = () => (isLive() ? leaveLive(this) : enterLive(this));
    this.on('live', (on) => $('live').classList.toggle('on', on));
    this.on('studio', (on) => $('studio').classList.toggle('on', on));
    $('link').onclick = () => this.setLinked(!this.linked());
    $('mode-play').onclick = () => this.setMode('play');
    $('mode-lab').onclick = () => this.setMode('lab');
    $('panel-toggle').innerHTML = icon('leaf');
    $('panel-toggle').onclick = () => $('panel').classList.toggle('open');
  }
  wireKeys() {
    document.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
      if (document.querySelector('.modal')) return;
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      // a focused button keeps its own Space / Enter (keyboard users press buttons that way)
      if ((e.key === ' ' || e.key === 'Enter') && e.target.closest && e.target.closest('button, a, [role="button"]')) return;
      if (!mod && e.key !== ' ' && liveKey(e)) { e.preventDefault(); return; }
      if (e.key === 'Enter' || e.key === 'Escape') {
        if (this.tools.key(e.key)) { e.preventDefault(); return; }
        if (e.key === 'Escape') { if (this.selection) this.setSelection(null); else if (isStudio()) leaveStudio(this); }
        return;
      }
      if (!mod && e.shiftKey && k === 'l') { isLive() ? leaveLive(this) : enterLive(this); return; }
      if (!mod && !e.shiftKey && k === 'f') { isStudio() ? leaveStudio(this) : enterStudio(this); return; }
      if (e.code === 'Space') { e.preventDefault(); this.toggleTransport('main'); return; }
      if (mod) {
        if (k === 'z' && e.shiftKey || k === 'y') { e.preventDefault(); this.redo(); }
        else if (k === 'z') { e.preventDefault(); this.undo(); }
        else if (k === 'c') { e.preventDefault(); this.copy(); }
        else if (k === 'x') { e.preventDefault(); this.cut(); }
        else if (k === 'v') { e.preventDefault(); this.paste(); }
        else if (k === 'a') { e.preventDefault(); this.selectAll(); }
        else if (k === 'd') { e.preventDefault(); this.setSelection(null); }
        else if (k === 's') { e.preventDefault(); this.saveFile(e.shiftKey); }
        else if (k === 'o') { e.preventDefault(); this.openFile(); }
        return;
      }
      if (e.key === 'Backspace') { e.preventDefault(); return; } // too easy to hit by accident
      if (e.key === 'Delete') { e.preventDefault(); this.deleteSelection(); return; }
      if (e.key === '`') { this.setMode(this.isLab() ? 'play' : 'lab'); return; }
      if (e.key === '0') { this.resetZoom(); return; }
      const t = registry.list(['brush', 'shape', 'tool']).find(x => x.key === k && (!x.lab || this.isLab()));
      if (t) this.tools.select(t.id);
    });
  }
  wireDrop() {
    let hint = null;
    const show = (on) => { if (on && !hint) { hint = h('div', { class: 'drop-hint' }, 'Drop a sound, a picture, a .clypt file, a trick or a .scl tuning'); document.body.append(hint); } if (!on && hint) { hint.remove(); hint = null; } };
    window.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); show(true); } else if (e.dataTransfer.types.includes('text/clypt-layer')) e.preventDefault(); });
    window.addEventListener('dragleave', (e) => { if (e.relatedTarget === null) show(false); });
    window.addEventListener('drop', async (e) => {
      show(false);
      const lid = e.dataTransfer.getData('text/clypt-layer');
      if (lid) { e.preventDefault(); if (e.target.closest('#views')) this.doc.setProp(lid, 'tiled', true); return; }
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      e.preventDefault();
      const n = f.name.toLowerCase();
      if (n.endsWith('.clypt')) this.openFile(f);
      else if (n.endsWith('.js') || n.endsWith('.mjs')) this.loadTrickFile(f);
      else if (n.endsWith('.scl')) this.loadScl(f);
      else if (f.type.startsWith('image/')) this.importPicture(f);
      else if (f.type.startsWith('audio/') || /\.(wav|mp3|ogg|flac|m4a|aiff?)$/.test(n)) this.importSound(f);
      else toast('CLYPT does not know that kind of file.');
    });
  }
  showWelcome() {
    const stage = this.mainView.stage;
    this.welcome = h('div', { class: 'welcome', html: `${icon('play')}<span>Press play to hear the example. Then draw!</span>` });
    stage.append(this.welcome);
    this.doc.on('change', () => this.dismissWelcome());
  }
  dismissWelcome() { if (this.welcome) { this.welcome.remove(); this.welcome = null; } }
}

function describe(e) { return { add: 'new layer', remove: 'delete layer', move: 'move layer', prop: `layer ${e.key}`, resize: 'canvas length' }[e.type] || 'edit'; }

function pickFile(accept) {
  return new Promise((res) => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = accept;
    inp.onchange = () => res(inp.files[0] || null);
    inp.addEventListener('cancel', () => res(null));
    inp.click();
  });
}
async function pickImage(file) {
  file ||= await pickFile('image/*');
  if (!file) return null;
  const url = URL.createObjectURL(file);
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; }).catch(() => null);
  if (!img.width) { toast('That picture could not be opened.'); return null; }
  return img;
}

const app = new App();
app.init().catch((e) => { console.error(e); toast(`CLYPT could not start: ${e.message}`, 10000); });
void openHelp;
