// UI building blocks generated from trick manifests: one control per param type.
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
}

let ctlId = 0;
const fmt = (p, v) => (p.step >= 1 ? String(Math.round(v)) : (+v).toFixed(p.step >= 0.1 ? 1 : 2));

/**
 * Build a control for a manifest param.
 * opts: { big, lab, layers: [{id,name}], onChange(v), onCommit(v) }
 */
export function control(p, value, opts = {}) {
  const id = `ctl-${p.id}-${++ctlId}`;
  const change = (v) => opts.onChange && opts.onChange(v);
  if (p.type === 'range') {
    const input = h('input', { type: 'range', id, min: p.min, max: p.max, step: p.step || 0.01, value, 'aria-label': p.label });
    const val = h('span', { class: 'val lab-only' }, fmt(p, value));
    input.addEventListener('input', () => { val.textContent = fmt(p, input.value); change(+input.value); });
    input.addEventListener('change', () => opts.onCommit && opts.onCommit(+input.value));
    if (opts.big && p.big) {
      const parts = p.big.split('|');
      if (parts.length === 2) return h('div', { class: 'big-range' }, h('span', { class: 'end' }, parts[0]), input, h('span', { class: 'end' }, parts[1], ' ', val));
      return h('div', { class: 'big-range' }, h('span'), h('div', {}, input, h('div', { class: 'ticks' }, parts.map(x => h('span', {}, x)))), val);
    }
    return h('div', { class: 'ctl small-range' }, h('label', { class: 'lbl', for: id }, p.label, val), input);
  }
  if (p.type === 'choice') {
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': p.label });
    for (const o of p.options) {
      const b = h('button', { type: 'button', class: o.value === value ? 'on' : '' }, o.label);
      b.onclick = () => { seg.querySelectorAll('button').forEach(x => x.classList.remove('on')); b.classList.add('on'); change(o.value); opts.onCommit && opts.onCommit(o.value); };
      seg.append(b);
    }
    return opts.big ? seg : h('div', { class: 'ctl' }, h('span', { class: 'lbl' }, p.label), seg);
  }
  if (p.type === 'bool') {
    const input = h('input', { type: 'checkbox', id });
    input.checked = !!value;
    input.onchange = () => { change(input.checked); opts.onCommit && opts.onCommit(input.checked); };
    return h('label', { class: 'toggle', for: id }, input, p.label);
  }
  if (p.type === 'code' || p.type === 'text') {
    const ta = h(p.type === 'code' ? 'textarea' : 'input', { id, class: p.type === 'code' ? 'code' : 'field', spellcheck: 'false' });
    ta.value = value ?? '';
    ta.addEventListener('change', () => { change(ta.value); opts.onCommit && opts.onCommit(ta.value); });
    return h('div', { class: 'ctl' }, h('label', { class: 'lbl', for: id }, p.label), ta);
  }
  if (p.type === 'layer') {
    const sel = h('select', { id });
    sel.append(h('option', { value: '' }, '— pick a layer —'));
    for (const l of opts.layers || []) { const o = h('option', { value: l.id }, l.name); if (l.id === value) o.selected = true; sel.append(o); }
    sel.onchange = () => { change(sel.value); opts.onCommit && opts.onCommit(sel.value); };
    return h('div', { class: 'ctl' }, h('label', { class: 'lbl', for: id }, p.label), sel);
  }
  return h('span', {}, `(${p.type})`);
}

export function toast(msg, ms = 3200) {
  const box = document.getElementById('toasts');
  const t = h('div', { class: 'toast' }, msg);
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

/** Floating panel near an anchor element; closes on outside click / Escape. */
export function popover(content, anchor, { onClose, modal = false } = {}) {
  closePopovers();
  const pop = h('div', { class: 'pop', role: 'dialog' }, content);
  const scrim = modal ? h('div', { class: 'scrim' }) : null;
  if (scrim) document.body.append(scrim);
  document.body.append(pop);
  const r = anchor ? anchor.getBoundingClientRect() : { left: innerWidth / 2 - 190, bottom: innerHeight / 3, top: innerHeight / 3 };
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let x = Math.min(Math.max(16, r.left), innerWidth - pw - 16), y = r.bottom + 8;
  if (y + ph > innerHeight - 16) y = Math.max(16, r.top - ph - 8);
  pop.style.left = `${x}px`; pop.style.top = `${y}px`;
  const restore = takeFocus(pop);
  const close = () => { pop.remove(); scrim && scrim.remove(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', esc, true); restore(); onClose && onClose(); };
  const outside = (e) => { if (!pop.contains(e.target) && !(anchor && anchor.contains(e.target))) close(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', esc, true); }, 0);
  pop.close = close;
  openPops.add(pop);
  return pop;
}
const openPops = new Set();

// ---- focus handling for dialogs --------------------------------------------------------
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
function focusables(box) { return [...box.querySelectorAll(FOCUSABLE)].filter(e => e.offsetParent !== null || e === document.activeElement); }
/** Move focus into a dialog (first field, else first button) and return a restore function. */
function takeFocus(box, { trap = false } = {}) {
  const prev = document.activeElement;
  box.setAttribute('tabindex', '-1');
  requestAnimationFrame(() => {
    if (!box.isConnected || box.contains(document.activeElement)) return;
    const f = focusables(box), first = f.find(e => e.matches('input:not([type=range]):not([type=checkbox]), textarea, select')) || f[0];
    (first || box).focus({ preventScroll: true });
  });
  const onKey = (e) => {
    if (!trap || e.key !== 'Tab') return;
    const f = focusables(box); if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && (i <= 0)) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && (i === f.length - 1 || i < 0)) { e.preventDefault(); f[0].focus(); }
  };
  box.addEventListener('keydown', onKey);
  return () => { box.removeEventListener('keydown', onKey); if (prev && prev.isConnected && prev.focus) prev.focus({ preventScroll: true }); };
}
export function closePopovers() { for (const p of openPops) if (p.isConnected) p.close(); openPops.clear(); }

export function modal(content, { onClose } = {}) {
  closePopovers();
  const scrim = h('div', { class: 'scrim' });
  const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, content);
  document.body.append(scrim, box);
  const restore = takeFocus(box, { trap: true });
  const close = () => { scrim.remove(); box.remove(); document.removeEventListener('keydown', esc, true); restore(); onClose && onClose(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  scrim.onclick = close;
  document.addEventListener('keydown', esc, true);
  box.close = close;
  return box;
}
