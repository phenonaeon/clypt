// Studio view: the canvas fills the screen and the bars float as draggable, collapsible
// panels. Panels are moved into floating wrappers (not rebuilt), so they keep working.
import { h } from './controls.js';
import { icon } from './icons.js';

const KEY = 'clypt.studio.v1';
const PANES = [
  { id: 'topbar', sel: '.topbar', label: 'Play', def: () => ({ x: Math.max(12, innerWidth / 2 - 330), y: 12 }) },
  { id: 'options', sel: '#options', label: 'Tool settings', def: () => ({ x: 110, y: 84 }) },
  { id: 'toolbar', sel: '#toolbar', label: 'Tools', def: () => ({ x: 12, y: 84 }) },
  { id: 'panel', sel: '#panel', label: 'Layers', def: () => ({ x: Math.max(12, innerWidth - 312), y: 160 }) },
];
let state = null;
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const save = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* blocked */ } };

export function isStudio() { return !!state; }

export function enterStudio(app) {
  if (state) return;
  const root = document.getElementById('app'), saved = load();
  const narrow = innerWidth <= 860;
  state = { wraps: [], homes: [], narrow };
  root.classList.add('studio');
  root.classList.toggle('studio-narrow', narrow);
  for (const p of PANES) {
    const el = root.querySelector(p.sel);
    if (!el) continue;
    state.homes.push({ el, next: el.nextSibling, parent: el.parentNode });
    // phones: bars dock to the edges; settings and layers start folded to their handles
    const pos = narrow ? { x: 0, y: 0, collapsed: p.id === 'options' || p.id === 'panel' } : (saved[p.id] || p.def());
    const collapse = h('button', { class: 'iconbtn sm', 'aria-label': `Fold ${p.label}`, 'data-tip': `Fold away\nShrink the ${p.label.toLowerCase()} panel to its handle. Click again to open it.`, html: icon('down') });
    const grip = h('div', { class: 'grip', 'data-tip': `${p.label}\nDrag this handle to move the panel anywhere.` }, h('span', { class: 'gi', html: icon('grip') }), h('span', { class: 'gl' }, p.label), collapse);
    const wrap = h('div', { class: `float float-${p.id}` + (pos.collapsed ? ' collapsed' : ''), 'data-pane': p.id }, grip, el);
    wrap.style.left = `${clampX(pos.x)}px`; wrap.style.top = `${clampY(pos.y)}px`;
    root.append(wrap);
    collapse.onclick = () => { wrap.classList.toggle('collapsed'); if (!state.narrow) { fit(wrap); persist(); } };
    if (!narrow) drag(grip, wrap);
    state.wraps.push(wrap);
  }
  if (!narrow) requestAnimationFrame(() => state && state.wraps.forEach(fit));
  state.onResize = () => { if (state && !state.narrow) state.wraps.forEach(fit); };
  window.addEventListener('resize', state.onResize);
  const exit = h('button', { class: 'iconbtn studio-exit', 'aria-label': 'Leave studio view', 'data-tip': 'Leave studio view\nBack to the normal layout.\n⌨ Esc', html: icon('close') });
  exit.onclick = () => leaveStudio(app);
  root.querySelector('.top-right')?.append(exit);
  state.exit = exit;
  try { document.documentElement.requestFullscreen?.().catch(() => {}); } catch { /* not allowed here */ }
  state.onFs = () => { if (!document.fullscreenElement && state && state.wasFs) leaveStudio(app); if (document.fullscreenElement && state) state.wasFs = true; };
  document.addEventListener('fullscreenchange', state.onFs);
  app.emit('studio', true);
  requestAnimationFrame(() => app.mainView && app.mainView.resize());
}

export function leaveStudio(app) {
  if (!state) return;
  const root = document.getElementById('app');
  persist();
  for (const { el, next, parent } of state.homes) parent.insertBefore(el, next && next.parentNode === parent ? next : null);
  state.wraps.forEach(w => w.remove());
  state.exit.remove();
  document.removeEventListener('fullscreenchange', state.onFs);
  window.removeEventListener('resize', state.onResize);
  root.classList.remove('studio-narrow');
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  state = null;
  root.classList.remove('studio');
  app.emit('studio', false);
}

/** Keep a floating panel entirely on screen (measured, so it works for any panel size). */
function fit(w) {
  const r = w.getBoundingClientRect();
  const x = Math.max(8, Math.min(parseFloat(w.style.left) || 0, innerWidth - r.width - 8));
  const y = Math.max(8, Math.min(parseFloat(w.style.top) || 0, innerHeight - Math.min(r.height, innerHeight - 16) - 8));
  w.style.left = `${x}px`; w.style.top = `${y}px`;
}
function persist() {
  if (!state || state.narrow) return;
  const s = load();
  for (const w of state.wraps) s[w.dataset.pane] = { x: parseFloat(w.style.left), y: parseFloat(w.style.top), collapsed: w.classList.contains('collapsed') };
  save(s);
}
const clampX = (x) => Math.max(0, Math.min(x, innerWidth - 80));
const clampY = (y) => Math.max(0, Math.min(y, innerHeight - 40));

function drag(handle, wrap) {
  handle.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const sx = e.clientX, sy = e.clientY, ox = parseFloat(wrap.style.left), oy = parseFloat(wrap.style.top);
    wrap.classList.add('dragging');
    const move = (ev) => { wrap.style.left = `${clampX(ox + ev.clientX - sx)}px`; wrap.style.top = `${clampY(oy + ev.clientY - sy)}px`; };
    const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); wrap.classList.remove('dragging'); persist(); };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  });
}
