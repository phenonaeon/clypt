// Runs a trick's apply() off the main thread (manifest: worker: true).
import { createCtx } from './ctxcore.js';

const mods = new Map();
onmessage = async (e) => {
  const m = e.data;
  try {
    let mod = mods.get(m.url);
    if (!mod) { mod = await import(m.url); mods.set(m.url, mod); }
    const list = [].concat(mod.default);
    const trick = list.find(t => t.id === m.id);
    if (!trick) throw new Error(`Trick ${m.id} not found in its file.`);
    const extra = m.layers || {};
    const ctx = createCtx({ L: m.L, R: m.R, F: m.F, sel: m.sel, params: m.params, tuning: m.tuning, grid: m.grid, layers: (id) => extra[id] || null });
    await trick.apply(ctx, m.params);
    postMessage({ ok: true, L: m.L, R: m.R, touched: ctx.touched, overlays: ctx.overlays }, [m.L.buffer, m.R.buffer]);
  } catch (err) {
    postMessage({ ok: false, error: String(err && err.message || err) });
  }
};
