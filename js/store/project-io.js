// Saving and opening, with no server.
//  - autosave(): the whole project (and recent undo) into IndexedDB
//  - .clypt files: a single gzipped container (JSON header + raw Float32 blobs), so the
//    grids round-trip bit for bit. Uses the File System Access API where present.
import { idb } from './idb.js';

const MAGIC = 'CLYPT1\n';
const UNDO_KEEP = 20;

// ---- serialise --------------------------------------------------------------------------
/** Flatten a project (+ optional undo) into { header, blobs[] } with blob indices. */
export function pack(project, undo = [], extra = {}) {
  const blobs = [];
  const ref = (arr) => { if (!arr) return null; blobs.push(arr); return blobs.length - 1; };
  const layers = project.layers.map(l => ({
    id: l.id, name: l.name, gain: l.gain, visible: l.visible, solo: l.solo, blend: l.blend, tiled: l.tiled,
    L: ref(l.L), R: ref(l.R),
    source: l.source ? { pcmL: ref(l.source.pcmL), pcmR: l.source.pcmR === l.source.pcmL ? 'L' : ref(l.source.pcmR), baseL: ref(l.source.baseL), baseR: ref(l.source.baseR) } : null,
  }));
  // keep only the unbroken run of paint/property steps since the last structural change
  // (resizes, added/removed layers, groups are not stored, and steps before them may no longer fit)
  let start = undo.length;
  while (start > 0 && (undo[start - 1].type === 'grid' || undo[start - 1].type === 'prop')) start--;
  const u = undo.slice(Math.max(start, undo.length - UNDO_KEEP)).map(e => e.type === 'grid'
    ? { type: 'grid', label: e.label, id: e.id, f0: e.f0, f1: e.f1, before: { L: ref(e.before.L), R: ref(e.before.R) }, after: { L: ref(e.after.L), R: ref(e.after.R) } }
    : { ...e });
  const header = { app: 'CLYPT', version: 1, saved: Date.now(), project: { ...project, layers }, undo: u, ...extra };
  return { header, blobs };
}

export function unpack({ header, blobs }) {
  const get = (i) => (i === null || i === undefined ? null : blobs[i]);
  const p = header.project;
  const layers = p.layers.map(l => {
    const src = l.source ? { pcmL: get(l.source.pcmL), baseL: get(l.source.baseL), baseR: get(l.source.baseR) } : null;
    if (src) src.pcmR = l.source.pcmR === 'L' ? src.pcmL : get(l.source.pcmR);
    return { ...l, L: get(l.L), R: get(l.R), source: src };
  });
  const undo = (header.undo || []).map(e => e.type === 'grid' ? { ...e, before: { L: get(e.before.L), R: get(e.before.R) }, after: { L: get(e.after.L), R: get(e.after.R) } } : e);
  return { project: { ...p, layers }, undo, header };
}

// ---- browser autosave -------------------------------------------------------------------
// Layout (v2): 'projects'[pid] = small header (no grids). 'layers'[pid/lid] = { L, R },
// 'layers'[pid/lid/src] = imported audio (written once), 'layers'[pid/undo] = recent undo.
// Only layers that changed are written, so a save costs one layer, not the whole picture.
const lkey = (pid, lid) => `${pid}/${lid}`;
/** Layers are stored in tiles of CHUNK frames (~3 s), so a stroke rewrites one tile, not the layer. */
export const CHUNK = 256;
const MAX_CHUNKS = 64; // 60 s = 21 tiles; generous upper bound for clean-up
const ckey = (pid, lid, c) => `${pid}/${lid}/c${c}`;
const B = 1024;
/** Mark frames f0..f1 of a layer as needing a save. */
export function markDirty(track, lid, f0, f1) {
  let s = track.dirty.get(lid);
  if (s === 'all') return;
  if (f0 === undefined) { track.dirty.set(lid, 'all'); return; }
  if (!s) track.dirty.set(lid, (s = new Set()));
  for (let c = Math.floor(f0 / CHUNK); c <= Math.floor(f1 / CHUNK); c++) s.add(c);
}
function markBack(track, id, marks) {
  if (marks === 'all') { track.dirty.set(id, 'all'); return; }
  for (const c of marks) markDirty(track, id, c * CHUNK, c * CHUNK);
}
export const newTrack = () => ({ dirty: new Map(), saved: new Set(), savedSrc: new Set() });
function headerOf(project) {
  const layers = project.layers.map(l => ({ id: l.id, name: l.name, gain: l.gain, visible: l.visible, solo: l.solo, blend: l.blend, tiled: l.tiled, tileAxes: l.tileAxes || null, hasSource: !!l.source, mono: !!(l.source && l.source.pcmR === l.source.pcmL) }));
  return { app: 'CLYPT', version: 2, saved: Date.now(), project: { ...project, layers } };
}

/**
 * Save what changed. track = { dirty: Set<lid>, saved: Set<lid>, savedSrc: Set<lid> } is kept by
 * the caller across saves; withUndo also stores recent undo (done when leaving the page).
 */
export async function autosave(project, track, { undo = null, thumb = null } = {}) {
  const pid = project.id, F = project.F, nC = Math.ceil(F / CHUNK);
  const live = new Set(project.layers.map(l => l.id));
  // build every write first (no awaits), then commit them in one transaction
  const ops = [], doneLayers = [], doneSrc = [], gone = [];
  for (const l of project.layers) {
    const d = track.dirty.get(l.id);
    const chunks = !track.saved.has(l.id) || d === 'all' ? [...Array(nC).keys()] : d ? [...d].filter(c => c < nC) : [];
    for (const c of chunks) {
      const a = c * CHUNK * B, z = Math.min(F, (c + 1) * CHUNK) * B;
      ops.push({ store: 'layers', key: ckey(pid, l.id, c), val: { L: l.L.slice(a, z), R: l.R.slice(a, z) } });
    }
    // take the dirty marks now; edits made while this save runs start a fresh set
    if (d !== undefined) track.dirty.delete(l.id);
    if (chunks.length || !track.saved.has(l.id)) doneLayers.push({ id: l.id, dirty: d });
    if (l.source && !track.savedSrc.has(l.id)) {
      const s = l.source;
      ops.push({ store: 'layers', key: `${lkey(pid, l.id)}/src`, val: { pcmL: s.pcmL, pcmR: s.pcmR === s.pcmL ? null : s.pcmR, baseL: s.baseL, baseR: s.baseR } });
      doneSrc.push(l.id);
    }
  }
  for (const id of track.saved) if (!live.has(id)) {
    gone.push(id);
    for (let c = 0; c < MAX_CHUNKS; c++) ops.push({ store: 'layers', key: ckey(pid, id, c), del: true });
    ops.push({ store: 'layers', key: `${lkey(pid, id)}/src`, del: true });
  }
  if (undo) {
    const { header, blobs } = pack({ ...project, layers: [] }, undo);
    ops.push({ store: 'layers', key: `${pid}/undo`, val: { undo: header.undo, blobs } });
  }
  ops.push({ store: 'projects', key: pid, val: { header: headerOf(project), name: project.name, updated: project.updated, v: 2 } });
  if (thumb) ops.push({ store: 'meta', key: `thumb:${pid}`, val: thumb });
  ops.push({ store: 'meta', key: 'last', val: pid });
  const ok = await idb.batch(ops);
  if (!ok) { for (const { id, dirty } of doneLayers) if (dirty) markBack(track, id, dirty); return false; }
  for (const { id } of doneLayers) track.saved.add(id);
  for (const id of doneSrc) track.savedSrc.add(id);
  for (const id of gone) { track.saved.delete(id); track.savedSrc.delete(id); }
  return true;
}

/** Load a saved picture. Returns { project, undo, track } (track says what is already stored). */
export async function loadSaved(id) {
  const rec = await idb.get('projects', id);
  if (!rec) return null;
  if (rec.blobs) { const u = unpack(rec); return { ...u, track: newTrack() }; } // v1: rewritten on next save
  const p = rec.header.project, track = newTrack(), F = p.F, nC = Math.ceil(F / CHUNK);
  const layers = [];
  for (const m of p.layers) {
    const g = { L: new Float32Array(F * B), R: new Float32Array(F * B) };
    let found = false;
    for (let c = 0; c < nC; c++) {
      const t = await idb.get('layers', ckey(id, m.id, c));
      if (!t) continue;
      g.L.set(t.L.subarray(0, Math.min(t.L.length, g.L.length - c * CHUNK * B)), c * CHUNK * B);
      g.R.set(t.R.subarray(0, Math.min(t.R.length, g.R.length - c * CHUNK * B)), c * CHUNK * B);
      found = true;
    }
    if (!found) continue;
    let source = null;
    if (m.hasSource) {
      const s = await idb.get('layers', `${lkey(id, m.id)}/src`);
      if (s) { source = { pcmL: s.pcmL, pcmR: s.pcmR || s.pcmL, baseL: s.baseL, baseR: s.baseR }; track.savedSrc.add(m.id); }
    }
    const { hasSource, mono, ...meta } = m; void hasSource; void mono;
    layers.push({ ...meta, L: g.L, R: g.R, source });
    track.saved.add(m.id);
  }
  if (!layers.length) return null;
  let undo = [];
  const u = await idb.get('layers', `${id}/undo`);
  if (u) { try { undo = unpack({ header: { project: { layers: [] }, undo: u.undo }, blobs: u.blobs }).undo; } catch { undo = []; } }
  return { project: { ...p, layers }, undo, track };
}
export async function lastProjectId() { return idb.get('meta', 'last'); }
export async function listProjects() {
  const all = await idb.all('projects');
  const out = [];
  for (const { key, value } of all) {
    const thumb = (await idb.get('meta', `thumb:${key}`)) || value.thumb || null;
    out.push({ id: key, name: value.name, updated: value.updated, thumb, seconds: value.header?.project ? Math.round(value.header.project.F / 86.13) : 0 });
  }
  return out.sort((a, b) => b.updated - a.updated);
}
async function deleteLayerRecords(pid, lid) {
  for (let c = 0; c < MAX_CHUNKS; c++) await idb.del('layers', ckey(pid, lid, c));
  await idb.del('layers', lkey(pid, lid)); await idb.del('layers', `${lkey(pid, lid)}/src`);
}
export async function deleteProject(id) {
  const rec = await idb.get('projects', id);
  for (const m of rec?.header?.project?.layers || []) await deleteLayerRecords(id, m.id);
  await idb.del('layers', `${id}/undo`);
  await idb.del('meta', `thumb:${id}`);
  return idb.del('projects', id);
}

// ---- .clypt files -----------------------------------------------------------------------
export async function toFileBlob(project, undo, extra) {
  const { header, blobs } = pack(project, undo, extra);
  let off = 0;
  header.blobs = blobs.map(b => { const e = { off, len: b.length, type: b instanceof Float32Array ? 'f32' : 'u8' }; off += b.byteLength; return e; });
  const json = new TextEncoder().encode(JSON.stringify(header));
  const lenBuf = new Uint8Array(4); new DataView(lenBuf.buffer).setUint32(0, json.length, true);
  const parts = [new TextEncoder().encode(MAGIC), lenBuf, json, ...blobs.map(b => new Uint8Array(b.buffer, b.byteOffset, b.byteLength))];
  const raw = new Blob(parts);
  if (typeof CompressionStream !== 'undefined') return new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).blob();
  return raw;
}

export async function fromFile(file) {
  let buf = new Uint8Array(await file.arrayBuffer());
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open compressed .clypt files.');
    buf = new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  }
  const magic = new TextDecoder().decode(buf.subarray(0, MAGIC.length));
  if (magic !== MAGIC) throw new Error('That file is not a CLYPT project.');
  const jl = new DataView(buf.buffer, buf.byteOffset + MAGIC.length, 4).getUint32(0, true);
  const start = MAGIC.length + 4;
  const header = JSON.parse(new TextDecoder().decode(buf.subarray(start, start + jl)));
  const base = start + jl;
  const blobs = header.blobs.map(e => {
    const bytes = buf.slice(base + e.off, base + e.off + (e.type === 'f32' ? e.len * 4 : e.len));
    return e.type === 'f32' ? new Float32Array(bytes.buffer) : bytes;
  });
  return unpack({ header, blobs });
}

/** Save a blob to disk. Returns 'saved' | 'downloaded' | 'blocked' | 'cancelled'. */
export async function saveBlob(blob, name, handleRef = null, types = [{ description: 'CLYPT project', accept: { 'application/x-clypt': ['.clypt'] } }]) {
  if (window.showSaveFilePicker) {
    try {
      let h = handleRef && handleRef.handle;
      if (!h) h = await window.showSaveFilePicker({ suggestedName: name, types });
      const w = await h.createWritable(); await w.write(blob); await w.close();
      if (handleRef) handleRef.handle = h;
      return 'saved';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
      // fall through: the picker is refused inside sandboxed frames
    }
  }
  try {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return inSandbox() ? 'blocked' : 'downloaded';
  } catch { return 'blocked'; }
}
export function inSandbox() { try { return window.self !== window.top; } catch { return true; } }
