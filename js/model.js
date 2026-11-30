// Document model: project, layers (two Float32 grids each), effective grids through
// blend modifiers, transactions and patch-based undo.
import { B, secondsToFrames } from './config.js';

let uid = 0;
export const newId = (p = 'l') => `${p}${Date.now().toString(36)}${(uid++).toString(36)}`;

export class Emitter {
  constructor() { this.h = {}; }
  on(e, f) { (this.h[e] ||= []).push(f); return () => this.off(e, f); }
  off(e, f) { this.h[e] = (this.h[e] || []).filter(x => x !== f); }
  emit(e, d) { for (const f of this.h[e] || []) f(d); }
}

export function makeLayer(F, props = {}) {
  return {
    id: props.id || newId(), name: props.name || 'Layer', L: props.L || new Float32Array(F * B), R: props.R || new Float32Array(F * B),
    gain: props.gain ?? 1, visible: props.visible ?? true, solo: props.solo ?? false, blend: props.blend || 'add',
    tiled: props.tiled ?? false, source: props.source || null,
  };
}

export const LAYER_NAMES = ['Trunk', 'Branch', 'Leaf', 'Bark', 'Root', 'Twig', 'Bud', 'Sap', 'Seed', 'Moss'];

export class Doc extends Emitter {
  constructor() {
    super();
    this.blendLookup = () => null;
    this.undo = []; this.redo = [];
    this.undoBytes = 0;
    this.tx = null;
    this.project = null;
  }

  newProject({ seconds = 12, name = 'My sound picture' } = {}) {
    const F = secondsToFrames(seconds);
    const first = makeLayer(F, { name: 'Trunk' });
    this.load({
      id: newId('p'), name, F, layers: [first], activeId: first.id, created: Date.now(), updated: Date.now(),
      settings: { render: { mode: 'tones', glIters: 4 }, tuning: { snap: false, scale: 'pentatonic', root: 60, custom: null }, linked: true, tilesOn: false, mainAxes: null, mode: 'play' },
    });
  }

  load(project, undo = [], redo = []) {
    this.project = project; this.undo = undo; this.redo = redo; this.undoBytes = undo.reduce((s, u) => s + entryBytes(u), 0);
    this.emit('load', project);
  }

  get F() { return this.project.F; }
  get layers() { return this.project.layers; }
  layer(id) { return this.project.layers.find(l => l.id === id); }
  indexOf(id) { return this.project.layers.findIndex(l => l.id === id); }
  get active() { return this.layer(this.project.activeId) || this.project.layers[0]; }
  setActive(id) { if (this.project.activeId !== id) { this.project.activeId = id; this.emit('active', id); } }

  isModifier(layer) { const b = this.blendLookup(layer.blend); return !!(b && b.modifier); }

  /** Sounding layer indices whose audio depends on layer `id`. */
  soundingTargets(id) {
    const i = this.indexOf(id), L = this.layers;
    if (i < 0) return [];
    if (!this.isModifier(L[i])) return [L[i].id];
    for (let j = i - 1; j >= 0; j--) if (!this.isModifier(L[j])) return [L[j].id];
    return [];
  }

  /** Modifier layers that apply to sounding layer at index i (the run directly above it). */
  modifiersOf(i) {
    const out = [], L = this.layers;
    for (let j = i + 1; j < L.length && this.isModifier(L[j]); j++) if (L[j].visible) out.push(L[j]);
    return out;
  }

  /** Effective rows f0..f1 of a sounding layer after its modifiers (copies). */
  effectiveRows(id, f0, f1) {
    const i = this.indexOf(id), lay = this.layers[i];
    const a = f0 * B, z = (f1 + 1) * B;
    const L = lay.L.slice(a, z), R = lay.R.slice(a, z);
    for (const m of this.modifiersOf(i)) {
      const bl = this.blendLookup(m.blend);
      if (!bl) continue;
      const mL = m.L.subarray(a, z), mR = m.R.subarray(a, z), g = m.gain;
      for (let k = 0; k < L.length; k++) { L[k] = bl.combine(L[k], mL[k], g); R[k] = bl.combine(R[k], mR[k], g); }
    }
    return { L, R };
  }

  // ---- change notification ---------------------------------------------------------
  changed(id, f0, f1, opts = {}) {
    f0 = Math.max(0, Math.floor(f0)); f1 = Math.min(this.F - 1, Math.ceil(f1));
    if (f1 < f0) return;
    this.project.updated = Date.now();
    this.emit('change', { id, f0, f1, ...opts });
  }
  structure(reason) { this.project.updated = Date.now(); this.emit('structure', reason); }

  // ---- transactions (snapshot whole layer, store only touched frame rows) -------------
  begin(id, label = 'Edit') {
    if (this.tx) this.commit();
    const lay = this.layer(id);
    this.tx = { id, label, L: lay.L.slice(), R: lay.R.slice(), f0: Infinity, f1: -Infinity };
    return this.tx;
  }
  touch(f0, f1) { if (!this.tx) return; this.tx.f0 = Math.min(this.tx.f0, Math.floor(f0)); this.tx.f1 = Math.max(this.tx.f1, Math.ceil(f1)); }
  /** Restore the layer to the transaction snapshot (used by live previews). */
  revert() {
    const tx = this.tx; if (!tx) return;
    const lay = this.layer(tx.id);
    if (tx.f1 >= tx.f0) {
      const a = Math.max(0, tx.f0) * B, z = (Math.min(this.F - 1, tx.f1) + 1) * B;
      lay.L.set(tx.L.subarray(a, z), a); lay.R.set(tx.R.subarray(a, z), a);
      this.changed(tx.id, tx.f0, tx.f1);
    }
  }
  commit() {
    const tx = this.tx; this.tx = null;
    if (!tx || tx.f1 < tx.f0) return null;
    const lay = this.layer(tx.id); if (!lay) return null;
    const f0 = Math.max(0, tx.f0), f1 = Math.min(this.F - 1, tx.f1);
    const a = f0 * B, z = (f1 + 1) * B;
    const before = { L: tx.L.slice(a, z), R: tx.R.slice(a, z) };
    if (equalArr(before.L, lay.L, a) && equalArr(before.R, lay.R, a)) return null;
    this.push({ type: 'grid', label: tx.label, id: tx.id, f0, f1, before, after: { L: lay.L.slice(a, z), R: lay.R.slice(a, z) } });
    return true;
  }
  cancel() { if (this.tx) { this.revert(); this.tx = null; } }

  push(entry) {
    if (this.groups && this.groups.length) { this.groups[this.groups.length - 1].entries.push(entry); this.redo = []; return; }
    this._pushRaw(entry);
  }
  _pushRaw(entry) {
    this.undo.push(entry); this.undoBytes += entryBytes(entry); this.redo = [];
    while (this.undo.length > 200 || (this.undoBytes > 300e6 && this.undo.length > 1)) this.undoBytes -= entryBytes(this.undo.shift());
    this.emit('history');
  }

  // ---- structural edits (all undoable) ---------------------------------------------
  addLayer(props = {}, index = this.layers.length) {
    const lay = makeLayer(this.F, { name: props.name || LAYER_NAMES[this.layers.length % LAYER_NAMES.length], ...props });
    this.layers.splice(index, 0, lay);
    this.push({ type: 'add', layer: lay, index });
    this.setActive(lay.id);
    this.structure('add');
    return lay;
  }
  removeLayer(id) {
    if (this.layers.length <= 1) return false;
    const index = this.indexOf(id), lay = this.layers[index];
    this.layers.splice(index, 1);
    this.push({ type: 'remove', layer: lay, index });
    if (this.project.activeId === id) this.setActive(this.layers[Math.max(0, index - 1)].id);
    this.structure('remove');
    return true;
  }
  moveLayer(id, dir) {
    const i = this.indexOf(id), j = i + dir;
    if (j < 0 || j >= this.layers.length) return;
    const L = this.layers; [L[i], L[j]] = [L[j], L[i]];
    this.push({ type: 'move', id, from: i, to: j });
    this.structure('move');
  }
  setProp(id, key, value, record = true) {
    const lay = this.layer(id); if (!lay || lay[key] === value) return;
    const before = lay[key]; lay[key] = value;
    if (record) this.push({ type: 'prop', id, key, before, after: value });
    this.emit('prop', { id, key, value });
  }
  duplicateLayer(id) {
    const src = this.layer(id), i = this.indexOf(id);
    return this.addLayer({ name: src.name + ' copy', L: src.L.slice(), R: src.R.slice(), gain: src.gain, blend: src.blend }, i + 1);
  }
  /** Change canvas length in frames (pads / truncates every layer). */
  resize(F) {
    const old = this.project.F;
    if (F === old) return;
    const snap = this.layers.map(l => ({ id: l.id, L: l.L, R: l.R, source: l.source }));
    for (const l of this.layers) {
      const nl = new Float32Array(F * B), nr = new Float32Array(F * B);
      nl.set(l.L.subarray(0, Math.min(old, F) * B)); nr.set(l.R.subarray(0, Math.min(old, F) * B));
      l.L = nl; l.R = nr;
      if (l.source) l.source = null; // resizing re-synthesises everything
    }
    this.project.F = F;
    this.push({ type: 'resize', before: old, after: F, snap });
    this.structure('resize');
  }

  undoOnce() { return this._step(this.undo, this.redo, true); }
  redoOnce() { return this._step(this.redo, this.undo, false); }
  _step(from, to, isUndo) {
    if (this.tx) this.commit();
    const e = from.pop(); if (!e) return null;
    to.push(e);
    this._apply(e, isUndo);
    this.emit('history');
    return e;
  }
  _apply(e, isUndo) {
    const L = this.layers;
    switch (e.type) {
      case 'group': {
        const list = isUndo ? [...e.entries].reverse() : e.entries;
        for (const x of list) this._apply(x, isUndo);
        break;
      }
      case 'grid': {
        const lay = this.layer(e.id); if (!lay) break;
        const d = isUndo ? e.before : e.after, a = e.f0 * B;
        if (a + d.L.length > lay.L.length) break; // from a different canvas length: skip safely
        lay.L.set(d.L, a); lay.R.set(d.R, a);
        this.changed(e.id, e.f0, e.f1);
        break;
      }
      case 'add': if (isUndo) L.splice(e.index, 1); else L.splice(e.index, 0, e.layer); this.fixActive(); this.structure('undo'); break;
      case 'remove': if (isUndo) L.splice(e.index, 0, e.layer); else L.splice(e.index, 1); this.fixActive(); this.structure('undo'); break;
      case 'move': { const a = isUndo ? e.to : e.from, b = isUndo ? e.from : e.to; [L[a], L[b]] = [L[b], L[a]]; this.structure('undo'); break; }
      case 'prop': { const lay = this.layer(e.id); if (lay) { lay[e.key] = isUndo ? e.before : e.after; this.emit('prop', { id: e.id, key: e.key, value: lay[e.key] }); } break; }
      case 'resize': {
        if (isUndo) { for (const s of e.snap) { const l = this.layer(s.id); if (l) { l.L = s.L; l.R = s.R; l.source = s.source; } } this.project.F = e.before; }
        else { this.project.F = e.after; for (const l of this.layers) { const nl = new Float32Array(e.after * B), nr = new Float32Array(e.after * B); nl.set(l.L.subarray(0, Math.min(e.before, e.after) * B)); nr.set(l.R.subarray(0, Math.min(e.before, e.after) * B)); l.L = nl; l.R = nr; l.source = null; } }
        this.structure('undo');
        break;
      }
    }
  }
  /** Collect every undoable step until endGroup() into one undo step. Groups nest. */
  beginGroup(label) { this.groups = this.groups || []; this.groups.push({ type: 'group', label, entries: [] }); }
  endGroup() {
    const g = this.groups && this.groups.pop();
    if (!g || !g.entries.length) return;
    if (g.entries.length === 1 && !this.groups.length) { const only = g.entries[0]; only.label = g.label; this._pushRaw(only); return; }
    if (this.groups.length) this.groups[this.groups.length - 1].entries.push(g); else this._pushRaw(g);
  }
  fixActive() { if (!this.layer(this.project.activeId)) this.setActive(this.layers[this.layers.length - 1].id); }
}

function equalArr(sub, full, off) {
  for (let i = 0; i < sub.length; i++) if (sub[i] !== full[off + i]) return false;
  return true;
}
function entryBytes(e) {
  if (e.type === 'group') return e.entries.reduce((s, x) => s + entryBytes(x), 0);
  if (e.type === 'grid') return (e.before.L.length + e.after.L.length) * 8;
  if (e.type === 'add' || e.type === 'remove') return e.layer.L.length * 8;
  if (e.type === 'resize') return e.snap.reduce((s, x) => s + x.L.length * 8, 0);
  return 64;
}
