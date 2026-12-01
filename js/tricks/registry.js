// Trick registry: every brush, shape, tool, filter, analyser, blend and generator is a
// "trick" (an ES module exporting a manifest + hooks). Built-ins use the same format.
import { Emitter } from '../model.js';

export const KINDS = ['brush', 'shape', 'tool', 'filter', 'analyser', 'blend', 'generator'];

export class Registry extends Emitter {
  constructor() { super(); this.map = new Map(); this.order = []; }

  validate(t) {
    if (!t || typeof t !== 'object') throw new Error('A trick file must export a trick object (or a list of them) as default.');
    if (!t.id || !/^[a-z0-9][a-z0-9-_.]*$/i.test(t.id)) throw new Error('Each trick needs an id made of letters, numbers and dashes.');
    if (!t.name) throw new Error(`Trick "${t.id}" needs a name.`);
    if (!KINDS.includes(t.kind)) throw new Error(`Trick "${t.id}" has kind "${t.kind}". Use one of: ${KINDS.join(', ')}.`);
    if (['filter', 'analyser', 'generator'].includes(t.kind) && typeof t.apply !== 'function') throw new Error(`Trick "${t.id}" is a ${t.kind}, so it needs an apply(ctx, params) function.`);
    if (t.kind === 'blend' && typeof t.combine !== 'function') throw new Error(`Blend "${t.id}" needs a combine(base, mod, opacity) function.`);
    if (['brush', 'shape', 'tool'].includes(t.kind) && !t.onDown && !t.onMove) throw new Error(`Trick "${t.id}" needs onDown/onMove/onUp to draw.`);
    t.params = (t.params || []).map(p => ({ ...p }));
  }

  register(t, meta = {}) {
    this.validate(t);
    const existed = this.map.has(t.id);
    const entry = Object.assign(t, { builtIn: !!meta.builtIn, userId: meta.userId || null, url: meta.url || null, enabled: meta.enabled ?? true });
    this.map.set(t.id, entry);
    if (!existed) this.order.push(t.id);
    this.emit('change');
    return entry;
  }
  unregister(id) { this.map.delete(id); this.order = this.order.filter(x => x !== id); this.emit('change'); }
  get(id) { return this.map.get(id); }
  list(kind, { includeDisabled = false } = {}) {
    return this.order.map(id => this.map.get(id)).filter(t => t && (!kind || (Array.isArray(kind) ? kind.includes(t.kind) : t.kind === kind)) && (includeDisabled || t.enabled));
  }
  setEnabled(id, on) { const t = this.map.get(id); if (t) { t.enabled = on; this.emit('change'); } }

  /** Load tricks from a module URL. Returns registered tricks. */
  async loadUrl(url, meta = {}) {
    const mod = await import(url);
    const list = [].concat(mod.default).filter(Boolean);
    if (!list.length) throw new Error('That file has no "export default" trick.');
    list.forEach(t => this.validate(t));
    return list.map(t => this.register(t, { ...meta, url }));
  }
  /** Load a user trick from source text (kept as a Blob URL module). */
  async loadSource(src, meta = {}) {
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    try {
      await checkModule(url);
      return await this.loadUrl(url, meta);
    } catch (e) { URL.revokeObjectURL(url); throw e; }
  }

  /** Default values object for a trick's params. */
  defaults(t) { const o = {}; for (const p of t.params) o[p.id] = p.default; return o; }
}

/**
 * Load a module through a <script type="module"> first: unlike import(), a syntax or startup
 * error then reports its line and column. The later import() reuses the same module instance.
 */
function checkModule(url) {
  return new Promise((resolve, reject) => {
    let err = null;
    const onErr = (ev) => { if (ev.filename === url) { err = ev; ev.preventDefault(); } };
    window.addEventListener('error', onErr);
    const s = document.createElement('script');
    s.type = 'module'; s.src = url;
    const done = () => {
      window.removeEventListener('error', onErr); s.remove();
      if (err) reject(new Error(`line ${err.lineno}, column ${err.colno}: ${String(err.message).replace(/^Uncaught\s+/, '')}`));
      else resolve();
    };
    s.onload = done;
    s.onerror = () => { if (!err) err = { lineno: '?', colno: '?', message: 'the file could not be read' }; done(); };
    document.head.append(s);
  });
}

export const registry = new Registry();
