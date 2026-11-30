// Hover cards: any element with data-tip (or title) gets a rich, readable card.
// Format: first line = heading, following lines = body; a line starting with "⌨" is the
// shortcut and one starting with "ⓘ" is the origin (shown only in Lab mode).
import { h, toast } from './controls.js';

let card = null, timer = null, target = null;

function show(el) {
  const text = el.dataset.tip;
  if (!text) return;
  const lab = document.getElementById('app').classList.contains('mode-lab');
  const lines = text.split('\n').filter(l => l.trim() && (lab || !l.startsWith('ⓘ')));
  if (!lines.length) return;
  card = h('div', { class: 'tipcard', role: 'tooltip' },
    h('b', {}, lines[0]),
    ...lines.slice(1).map(l => h('p', { class: l.startsWith('⌨') ? 'tk' : l.startsWith('ⓘ') ? 'to' : '' }, l)));
  document.body.append(card);
  const r = el.getBoundingClientRect(), cw = card.offsetWidth, ch = card.offsetHeight;
  let x = r.right + 10, y = r.top;
  if (x + cw > innerWidth - 12) x = Math.max(12, r.left - cw - 10);
  if (x < 12 || x + cw > innerWidth - 12) { x = Math.min(Math.max(12, r.left), innerWidth - cw - 12); y = r.bottom + 8; }
  if (y + ch > innerHeight - 12) y = Math.max(12, r.top - ch - 8);
  card.style.left = `${x}px`; card.style.top = `${y}px`;
}
function hide() { clearTimeout(timer); timer = null; target = null; if (card) { card.remove(); card = null; } }

export function installTips() {
  // touch: press and hold a control to read its card (the tap that follows is swallowed)
  let lp = null, swallow = false, hintShown = false;
  const cancelLp = () => { if (lp) { clearTimeout(lp.t); lp = null; } };
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    if (!hintShown) {
      hintShown = true;
      try { if (!localStorage.getItem('clypt.touchhint')) { localStorage.setItem('clypt.touchhint', '1'); setTimeout(() => toast('Tip: press and hold any button to see what it does.', 4500), 600); } } catch { /* storage blocked */ }
    }
    const el = e.target.closest('[data-tip],[title]');
    if (!el || el.closest('.pads, .stage')) return;
    if (el.hasAttribute('title')) { if (!el.dataset.tip) el.dataset.tip = el.getAttribute('title'); el.removeAttribute('title'); }
    cancelLp();
    lp = { x: e.clientX, y: e.clientY, t: setTimeout(() => { hide(); show(el); swallow = true; lp = null; timer = setTimeout(hide, 4000); }, 520) };
  }, true);
  document.addEventListener('pointermove', (e) => { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) cancelLp(); }, true);
  document.addEventListener('pointerup', cancelLp, true);
  document.addEventListener('pointercancel', cancelLp, true);
  document.addEventListener('click', (e) => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } }, true);
  document.addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest('[data-tip]')) e.preventDefault(); });

  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const el = e.target.closest('[data-tip],[title]');
    if (!el || el === target) return;
    if (el.hasAttribute('title')) { if (!el.dataset.tip) el.dataset.tip = el.getAttribute('title'); el.removeAttribute('title'); }
    hide(); target = el;
    timer = setTimeout(() => { if (target === el && el.isConnected) show(el); }, 380);
  });
  document.addEventListener('pointerout', (e) => { if (target && !target.contains(e.relatedTarget)) hide(); });
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', hide, true);
}

/** Rich tip for a trick (tool, filter...). */
export function trickTip(t) {
  const how = t.how || { brush: 'Hold the mouse down and drag on the canvas.', shape: 'Drag on the canvas to make the shape.', tool: '', filter: 'Opens a box where you choose how much, and hear it before you say yes.', generator: 'Fills the selection, or the whole layer if nothing is selected.', analyser: 'Draws marks on top of the picture. It never changes the sound.' }[t.kind] || '';
  return [t.name, t.hint || '', how, t.key ? `⌨ Shortcut: ${t.key.toUpperCase()}` : '', t.sourceCard ? `ⓘ From ${t.sourceCard.origin}` : ''].filter(Boolean).join('\n');
}
