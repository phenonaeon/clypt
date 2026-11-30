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
  const u = undo.slice(-UNDO_KEEP).filter(e => e.type === 'grid' || e.type === 'prop').map(e => e.type === 'grid'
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
export async function autosave(project, undo, thumb) {
  const { header, blobs } = pack(project, undo);
  const ok = await idb.put('projects', project.id, { header, blobs, thumb, name: project.name, updated: project.updated });
  await idb.put('meta', 'last', project.id);
  return !!ok;
}
export async function loadSaved(id) {
  const rec = await idb.get('projects', id);
  return rec ? unpack(rec) : null;
}
export async function lastProjectId() { return idb.get('meta', 'last'); }
export async function listProjects() {
  const all = await idb.all('projects');
  return all.map(({ key, value }) => ({ id: key, name: value.name, updated: value.updated, thumb: value.thumb, seconds: value.header?.project ? Math.round(value.header.project.F / 86.13) : 0 }))
    .sort((a, b) => b.updated - a.updated);
}
export async function deleteProject(id) { return idb.del('projects', id); }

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
