// Smaller UI pieces from the user-testing report: the first-run guide, the safe-volume meter,
// undo history, layer thumbnails, the zoom overview strip, and the extra exports.
import { h, toast, modal } from './controls.js';
import { icon } from './icons.js';
import { panColor, PALETTE } from '../render.js';
import { B, H, SR, FPS } from '../config.js';
import { encodeWav } from '../dsp/wav.js';
import * as io from '../store/project-io.js';

const LSget = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } };
const LSset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const safeName = (s) => (s || 'clypt').replace(/[^\w\- ]+/g, '').trim() || 'clypt';

// ---- first-run guide (Play mode): play, draw, pick a colour ------------------------------
const STEPS = [
  { target: '#play', text: 'Press play to hear the example.', done: 'transport' },
  { target: '.view-main .stage', text: 'Now draw a line on the picture. Up is higher, along is later.', done: 'draw' },
  { target: '.swatches', text: 'Pick a colour. It says where your sound plays: pink left, yellow middle, blue right.', done: 'pan' },
];
export function startGuide(app, force = false) {
  if (!force && (LSget('clypt.guided', false) || app.isLab())) return;
  stopGuide(app);
  let i = 0;
  const box = h('div', { class: 'guide', role: 'status', 'aria-live': 'polite' });
  const arrow = h('div', { class: 'guide-arrow' });
  document.body.append(box, arrow);
  const offs = [];
  const finish = (skipped) => { stopGuide(app); LSset('clypt.guided', true); if (!skipped) toast('That is all you need. Have fun!'); };
  const place = () => {
    const st = STEPS[i], el = document.querySelector(st.target);
    if (!el) return;
    const r = el.getBoundingClientRect(), bw = Math.min(320, innerWidth - 24);
    box.style.width = bw + 'px';
    const below = r.bottom + 150 < innerHeight || st.target === '#play';
    let x = Math.max(12, Math.min(innerWidth - bw - 12, r.left + r.width / 2 - bw / 2));
    let y = st.target.includes('stage') ? r.top + r.height / 2 - 40 : below ? r.bottom + 16 : r.top - box.offsetHeight - 16;
    box.style.left = x + 'px'; box.style.top = Math.max(8, y) + 'px';
    arrow.hidden = st.target.includes('stage');
    arrow.style.left = (r.left + r.width / 2 - 9) + 'px';
    arrow.style.top = (below ? r.bottom + 4 : r.top - 16) + 'px';
    arrow.classList.toggle('up', below);
  };
  const show = () => {
    const st = STEPS[i];
    box.replaceChildren(
      h('div', { class: 'guide-n' }, `${i + 1} of ${STEPS.length}`),
      h('p', {}, st.text),
      h('div', { class: 'row' }, (() => { const s = h('button', { class: 'btn' }, 'Skip'); s.onclick = () => finish(true); return s; })(),
        (() => { const n = h('button', { class: 'btn primary' }, i === STEPS.length - 1 ? 'Done' : 'Next'); n.onclick = next; return n; })()));
    requestAnimationFrame(place);
  };
  const next = () => { if (++i >= STEPS.length) finish(false); else show(); };
  const on = (src, ev, f) => { src.on(ev, f); offs.push(() => src.off && src.off(ev, f)); };
  on(app, 'transport', () => { if (STEPS[i]?.done === 'transport' && app.audio.isPlaying('main')) next(); });
  on(app.doc, 'history', () => { if (STEPS[i]?.done === 'draw') next(); });
  on(app, 'pan', () => { if (STEPS[i]?.done === 'pan') next(); });
  const re = () => place(); addEventListener('resize', re); offs.push(() => removeEventListener('resize', re));
  app._guide = { box, arrow, offs };
  show();
}
export function stopGuide(app) {
  const g = app._guide; if (!g) return;
  g.box.remove(); g.arrow.remove(); for (const f of g.offs) f(); app._guide = null;
}

// ---- safe-volume meter -----------------------------------------------------------------
export function buildMeter(app) {
  const fill = h('span', { class: 'meter-fill' });
  const el = h('div', { class: 'meter', id: 'meter', role: 'meter', 'aria-label': 'How loud', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0',
    'data-tip': 'How loud\nGreen is comfortable. Yellow means CLYPT is turning the sound down by itself so it never gets painfully loud.\nⓘ Peak level after the safety limiter (ceiling −1 dBFS).' }, fill);
  let shown = 0, state = '';
  return {
    el,
    update() {
      const a = app.audio, playing = a && (a.isPlaying('main') || Object.values(a.pos || {}).some(p => p.playing));
      const pk = playing ? (a.peak || 0) * (a.limit ?? 1) : 0;
      const db = pk > 0 ? 20 * Math.log10(pk) : -60, lvl = Math.max(0, Math.min(1, (db + 48) / 48));
      shown = lvl > shown ? lvl : shown * 0.92 + lvl * 0.08;
      fill.style.width = (shown * 100).toFixed(1) + '%';
      const s = playing && (a.limit ?? 1) < 0.94 ? 'limit' : 'ok';
      if (s !== state) { state = s; el.classList.toggle('limiting', s === 'limit'); }
      el.setAttribute('aria-valuenow', String(Math.round(shown * 100)));
    },
  };
}

// ---- undo history ------------------------------------------------------------------------
const KIND = { add: 'New layer', remove: 'Delete layer', move: 'Move layer', resize: 'Canvas length', group: 'Edit' };
const labelOf = (e) => e.label || (e.type === 'prop' ? `Layer ${e.key}` : KIND[e.type] || 'Edit');
export function historyCard(app) {
  const doc = app.doc, list = h('ol', { class: 'history' });
  const card = h('details', { class: 'card hist', ...(LSget('clypt.histOpen', false) ? { open: true } : {}) }, h('summary', {}, 'History'), list);
  card.addEventListener('toggle', () => { LSset('clypt.histOpen', card.open); if (card.open) render(); });
  const go = (n) => { if (n < 0) for (let k = 0; k < -n; k++) doc.undoOnce(); else for (let k = 0; k < n; k++) doc.redoOnce(); toast(n < 0 ? `Went back ${-n} step${n === -1 ? '' : 's'}.` : `Went forward ${n} step${n === 1 ? '' : 's'}.`, 1400); };
  const render = () => {
    if (!card.open) return;
    const U = doc.undo, R = doc.redo, items = [];
    const first = h('li', { class: U.length ? '' : 'now' }, h('button', { type: 'button' }, 'Start'));
    first.firstChild.onclick = () => go(-U.length);
    const from = Math.max(0, U.length - 30);
    for (let i = from; i < U.length; i++) {
      const li = h('li', { class: i === U.length - 1 ? 'now' : '' }, h('button', { type: 'button', 'aria-current': i === U.length - 1 ? 'step' : null }, labelOf(U[i])));
      li.firstChild.onclick = () => go(i - (U.length - 1));
      items.push(li);
    }
    for (let j = R.length - 1, n = 1; j >= Math.max(0, R.length - 10); j--, n++) {
      const k = n, li = h('li', { class: 'undone' }, h('button', { type: 'button', title: 'Undone: click to bring it back' }, labelOf(R[j])));
      li.firstChild.onclick = () => go(k);
      items.push(li);
    }
    list.replaceChildren(...(from === 0 ? [first] : []), ...items);
    const cur = list.querySelector('.now'); if (cur) cur.scrollIntoView({ block: 'nearest' });
  };
  doc.on('history', render);
  card.dispose = () => doc.off && doc.off('history', render);
  render();
  return card;
}

// ---- layer thumbnails --------------------------------------------------------------------
const hex = (c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
const GROUND = hex(PALETTE.ground), PAN_LUT = Array.from({ length: 17 }, (_, i) => panColor(i / 8 - 1));
/** q scales stored values to 0..1 (1/255 for the byte-stored combined picture). */
export function drawThumb(cv, lay, F, q = lay.L instanceof Uint8Array ? 1 / 255 : 1) {
  const W = cv.width, Ht = cv.height, g = cv.getContext('2d'), img = g.createImageData(W, Ht), d = img.data;
  const fs = F / W, bs = B / Ht, sf = Math.max(1, Math.floor(fs / 3)), sb = Math.max(1, Math.floor(bs / 4));
  for (let x = 0; x < W; x++) {
    const fa = Math.floor(x * fs), fz = Math.min(F - 1, Math.floor((x + 1) * fs));
    for (let y = 0; y < Ht; y++) {
      const ba = Math.floor((Ht - 1 - y) * bs), bz = Math.min(B - 1, Math.floor((Ht - y) * bs));
      let l = 0, r = 0;
      for (let f = fa; f <= fz; f += sf) for (let b = ba; b <= bz; b += sb) { const k = f * B + b; if (lay.L[k] > l) l = lay.L[k]; if (lay.R[k] > r) r = lay.R[k]; }
      l *= q; r *= q;
      const v = Math.max(l, r), s = Math.min(1, Math.pow(v, 0.55) * 1.25), c = PAN_LUT[Math.round(((v > 0 ? (r - l) / Math.max(l, r) : 0) + 1) * 8)];
      const o = (y * W + x) * 4;
      d[o] = GROUND[0] + (c[0] - GROUND[0]) * s; d[o + 1] = GROUND[1] + (c[1] - GROUND[1]) * s; d[o + 2] = GROUND[2] + (c[2] - GROUND[2]) * s; d[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
}
/** Keep every layer thumbnail current: redraw a layer at most twice a second after it changes. */
export function wireThumbs(app) {
  const due = new Map();
  app.doc.on('change', ({ id }) => { if (!due.has(id)) due.set(id, setTimeout(() => { due.delete(id); refresh(id); }, 500)); });
  const refresh = (id) => {
    const lay = app.doc.layer(id), cv = document.querySelector(`canvas.thumb[data-id="${id}"]`);
    if (lay && cv) drawThumb(cv, lay, app.doc.F);
  };
}

// ---- overview strip (only while zoomed in) -----------------------------------------------
export function buildOverview(app, view) {
  const cv = h('canvas', { class: 'overview', width: 600, height: 36, role: 'scrollbar', 'aria-label': 'Whole picture: drag the window to move around', 'aria-orientation': 'horizontal',
    'data-tip': 'The whole picture\nYou are zoomed in. The box shows the part you can see: drag it, or click anywhere to jump there. Press 0 to see everything again.' });
  view.stage.append(cv);
  let stamp = -1, img = null, drag = null, last = 0;
  const g = cv.getContext('2d');
  const zoomed = () => view.axesState.t1 - view.axesState.t0 < app.doc.F - 1;
  const draw = () => {
    const show = zoomed();
    cv.hidden = !show; if (!show) return;
    const W = Math.max(120, Math.round(cv.clientWidth * (devicePixelRatio || 1))), Hh = Math.round(36 * (devicePixelRatio || 1));
    if (cv.width !== W || cv.height !== Hh) { cv.width = W; cv.height = Hh; stamp = -1; }
    const now = performance.now();
    if (stamp !== app.doc.project.updated && (!img || now - last > 300)) {
      stamp = app.doc.project.updated; last = now;
      const off = document.createElement('canvas'); off.width = W; off.height = Hh;
      drawThumb(off, app.composite || app.doc.active, app.doc.F);
      img = off;
    }
    g.drawImage(img, 0, 0);
    const s = view.axesState, F = app.doc.F, x0 = s.t0 / F * W, x1 = s.t1 / F * W;
    g.fillStyle = 'rgba(31,40,38,0.35)'; g.fillRect(0, 0, x0, Hh); g.fillRect(x1, 0, W - x1, Hh);
    g.strokeStyle = PALETTE.ink; g.lineWidth = 2 * (devicePixelRatio || 1); g.strokeRect(x0 + 1, 1, Math.max(4, x1 - x0 - 2), Hh - 2);
    const p = app.audio?.frameOf('main'); if (p != null) { g.fillStyle = '#FF4F8B'; g.fillRect(p / F * W - 1, 0, 2, Hh); }
  };
  const frameAt = (ev) => { const r = cv.getBoundingClientRect(); return (ev.clientX - r.left) / r.width * app.doc.F; };
  cv.addEventListener('pointerdown', (ev) => {
    ev.stopPropagation(); try { cv.setPointerCapture(ev.pointerId); } catch { /* pointer already gone */ }
    const s = view.axesState, f = frameAt(ev), span = s.t1 - s.t0;
    drag = f >= s.t0 && f <= s.t1 ? { off: f - s.t0, span } : { off: span / 2, span };
    move(ev);
  });
  const move = (ev) => { if (!drag) return; let t0 = frameAt(ev) - drag.off; t0 = Math.max(0, Math.min(app.doc.F - drag.span, t0)); view.setAxes({ t0, t1: t0 + drag.span }); };
  cv.addEventListener('pointermove', move);
  cv.addEventListener('pointerup', () => { drag = null; });
  return { draw };
}

// ---- exports -----------------------------------------------------------------------------
/** The same safety limiter as playback (ceiling −1 dBFS, ~150 ms release), applied offline. */
export function limitPcm(L, R) {
  const ceil = 0.89, rel = 1 - Math.exp(-1 / (0.15 * SR));
  let g = 1;
  for (let i = 0; i < L.length; i++) {
    const pk = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    const want = pk * g > ceil ? ceil / pk : 1;
    g = want < g ? want : g + (1 - g) * rel;
    if (pk * g > ceil) g = ceil / pk;
    L[i] *= g; R[i] *= g;
  }
}
export async function exportLoop(app) {
  const s = app.selection, ll = app.liveLoop;
  const range = ll ? [ll[0], ll[1] - 1] : s ? [s.f0, s.f1] : null;
  if (!range) { toast('Select the part you want with the Select box first (that is also what the loop plays), then export it.', 5000); return; }
  const r = await app.audio.mixdown(null);
  const a = range[0] * H, z = Math.min(r.L.length, (range[1] + 1) * H);
  const L = r.L.slice(a, z), R = r.R.slice(a, z);
  limitPcm(L, R);
  const name = `${safeName(app.doc.project.name)} loop.wav`;
  app.reportSave(await io.saveBlob(encodeWav(L, R, SR), name, null, [{ description: 'WAV sound', accept: { 'audio/wav': ['.wav'] } }]), name);
}
export async function exportStems(app) {
  const doc = app.doc, lays = doc.layers.filter(l => !doc.isModifier(l));
  const files = [];
  for (const l of lays) {
    const r = await app.audio.mixdown(l.id);
    limitPcm(r.L, r.R);
    files.push({ name: `${safeName(doc.project.name)} - ${safeName(l.name)}.wav`, blob: encodeWav(r.L, r.R, SR) });
  }
  if (window.showDirectoryPicker && !io.inSandbox()) {
    try {
      const dir = await window.showDirectoryPicker({ mode: 'readwrite' });
      for (const f of files) { const fh = await dir.getFileHandle(f.name, { create: true }); const w = await fh.createWritable(); await w.write(f.blob); await w.close(); }
      toast(`Saved ${files.length} layer${files.length === 1 ? '' : 's'} as separate WAV files.`, 4000);
      return;
    } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  if (io.inSandbox()) { app.reportSave('blocked'); return; }
  for (const f of files) {
    const url = URL.createObjectURL(f.blob), a = h('a', { href: url, download: f.name });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 8000);
    await new Promise(r => setTimeout(r, 400));
  }
  toast(`Downloaded ${files.length} WAV file${files.length === 1 ? '' : 's'}, one per layer. If your browser asks, allow several downloads.`, 5000);
}
/** Record the picture playing (what you see and hear) to a video file, in real time. */
export async function exportVideo(app) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { toast('This browser cannot record video. Try Chrome, Edge, Firefox or Safari 14.1+.', 5000); return; }
  const types = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const type = types.find(t => MediaRecorder.isTypeSupported(t));
  if (!type) { toast('This browser cannot record video.', 4000); return; }
  await app.audio.resume(); await app.audio.ready;
  const v = app.mainView, out = document.createElement('canvas'); out.width = 1280; out.height = 720;
  const g = out.getContext('2d');
  const actx = app.audio.ctx, dest = actx.createMediaStreamDestination();
  app.audio.master.connect(dest);
  const stream = new MediaStream([...out.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 5e6 });
  const chunks = []; rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const secs = app.doc.F / FPS, title = app.doc.project.name || 'CLYPT';
  const bar = h('div', { class: 'progress' }, h('span', {}));
  let cancelled = false;
  const stopBtn = h('button', { class: 'btn' }, 'Stop');
  const box = modal(h('div', { style: 'display:flex;flex-direction:column;gap:12px' }, h('h2', {}, 'Making a video'), h('p', { class: 'hint' }, `The picture plays once from the start while it is recorded (${secs.toFixed(1)} s). Keep this tab open.`), bar, h('div', { class: 'row' }, stopBtn)), { onClose: () => { cancelled = true; end(); } });
  stopBtn.onclick = () => box.close();
  let raf = 0, t0 = 0, ended = false;
  const draw = () => {
    g.fillStyle = PALETTE.bark; g.fillRect(0, 0, 1280, 720);
    const sw = v.spec.width, sh = v.spec.height, k = Math.min(1200 / sw, 620 / sh), w = sw * k, hh = sh * k, x = (1280 - w) / 2, y = 30 + (640 - hh) / 2;
    g.drawImage(v.spec, x, y, w, hh); g.drawImage(v.ov, x, y, w, hh);
    g.strokeStyle = PALETTE.ink; g.lineWidth = 4; g.strokeRect(x, y, w, hh);
    g.fillStyle = PALETTE.ink; g.font = '700 22px "Bricolage Grotesque", system-ui, sans-serif'; g.fillText(title, x, 24);
    g.font = '600 16px "IBM Plex Mono", monospace'; g.textAlign = 'right'; g.fillText('made with CLYPT', x + w, 24); g.textAlign = 'left';
    bar.firstChild.style.width = Math.min(100, (performance.now() - t0) / 10 / secs) + '%';
    raf = requestAnimationFrame(draw);
  };
  const end = () => {
    if (ended) return; ended = true;
    cancelAnimationFrame(raf); off();
    if (app.audio.isPlaying('main')) { app.audio.stop('main'); app.emit('transport'); }
    if (rec.state !== 'inactive') rec.stop();
    try { app.audio.master.disconnect(dest); } catch { /* already gone */ }
  };
  rec.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    if (cancelled && !chunks.length) return;
    const ext = type.startsWith('video/mp4') ? 'mp4' : 'webm', name = `${safeName(title)}.${ext}`;
    app.reportSave(await io.saveBlob(new Blob(chunks, { type: type.split(';')[0] }), name, null, [{ description: 'Video', accept: { [type.split(';')[0]]: ['.' + ext] } }]), name);
  };
  const off = app.audio.on((m) => { if (m.type === 'ended' && m.id === 'main') setTimeout(() => box.close(), 250); });
  if (app.audio.isPlaying('main')) app.audio.stop('main');
  app.mainLoop = false; document.getElementById('loop')?.classList.remove('on'); app.updateLoop('main');
  app.syncHeads();
  draw(); rec.start(250); t0 = performance.now();
  await app.audio.play('main', { pos: 0 }); app.emit('transport');
}

export { icon };
