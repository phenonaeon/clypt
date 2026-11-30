// Rhythm palette: classic rhythms by region and metre, with a live preview and a
// Euclidean maker. "Put it in" paints the rhythm through the normal (undoable) trick path.
import { h, control, toast, modal } from './controls.js';
import { icon } from './icons.js';
import { RHYTHMS, REGIONS, VOICES, euclidRhythm } from '../rhythms/library.js';
import { levelOf, fold } from '../rhythms/drums.js';
import { midiToFreq, noteName } from '../config.js';

const VCOL = { low: '#2C5AA0', mid: '#FF8A2A', high: '#8FE03A', bell: '#FF4F8B', clap: '#6A3F8F' };
const meterFamily = (m) => /12\/8|6\/8/.test(m) ? '6/8 & 12/8' : /matras|counts|steps/.test(m) ? 'Cycles (tala, compás)' : m;

function diagram(r, w = 220) {
  const vs = Object.keys(r.voices), rowH = 12, hgt = vs.length * rowH + 6;
  const c = h('canvas', { width: w * 2, height: hgt * 2, style: `width:${w}px;height:${hgt}px;max-width:100%`, 'aria-hidden': 'true' });
  const g = c.getContext('2d'); g.scale(2, 2);
  const cw = (w - 8) / r.steps;
  g.strokeStyle = 'rgba(31,40,38,.35)'; g.lineWidth = 1;
  let acc = 0;
  for (const gr of r.groups) { const x = 4 + acc * cw; g.beginPath(); g.moveTo(x, 1); g.lineTo(x, hgt - 1); g.stroke(); acc += gr; }
  vs.forEach((v, row) => {
    const y = 3 + row * rowH + rowH / 2;
    for (let i = 0; i < r.steps; i++) {
      const lv = levelOf(r.voices[v][i]);
      const x = 4 + (i + 0.5) * cw;
      if (!lv) { g.fillStyle = 'rgba(31,40,38,.15)'; g.fillRect(x - 1, y - 1, 2, 2); continue; }
      g.fillStyle = VCOL[v]; g.beginPath(); g.arc(x, y, Math.max(1.6, Math.min(cw * 0.42, 5.2)) * (0.55 + 0.45 * lv), 0, 7); g.fill();
      g.strokeStyle = '#1F2826'; g.lineWidth = 0.8; g.stroke();
    }
  });
  return c;
}

// ---- preview: a tiny Web Audio drum kit ----------------------------------------------
let current = null;
function stopPreview() { if (current) { current.stop(); current = null; } }
async function preview(app, r, bpm, tune, onEnd) {
  stopPreview();
  await app.audio.resume(); await app.audio.ready;
  const ctx = app.audio.ctx, out = ctx.createGain(); out.gain.value = 0.5; out.connect(app.audio.master);
  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const tonic = tune ? app.tuningInfo().tonicHz : 0;
  const nodes = [];
  const env = (t, a, dur) => { const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(a, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); return g; };
  const nz = (t, dur, type, f, q, a, pan) => {
    const s = ctx.createBufferSource(); s.buffer = noise; const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const p = ctx.createStereoPanner(); p.pan.value = pan; const e = env(t, a, dur);
    s.connect(fl).connect(e).connect(p).connect(out); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05); nodes.push(s);
  };
  const tone = (t, f0, f1, dur, a, pan) => {
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.6);
    const p = ctx.createStereoPanner(); p.pan.value = pan; const e = env(t, a, dur);
    o.connect(e).connect(p).connect(out); o.start(t); o.stop(t + dur + 0.05); nodes.push(o);
  };
  const hit = (v, t, lv) => {
    const pan = VOICES[v].pan, a = 0.25 + 0.6 * lv;
    if (v === 'low') { const e = tonic ? fold(tonic, 42, 84) : 50; tone(t, e * 2.4, e, 0.28, a, pan); }
    else if (v === 'mid') { tone(t, tonic ? fold(tonic, 160, 320) : 200, tonic ? fold(tonic, 160, 320) : 200, 0.07, a * 0.6, pan); nz(t, 0.14, 'bandpass', 2200, 0.8, a * 0.7, pan); }
    else if (v === 'high') nz(t, 0.045, 'highpass', 7500, 0.7, a * 0.45, pan);
    else if (v === 'bell') { const f = tonic ? fold(tonic * 1.5, 1300, 2600) : 1900; tone(t, f, f, 0.1, a * 0.45, pan); tone(t, f * 2.76, f * 2.76, 0.04, a * 0.2, pan); }
    else if (v === 'clap') { for (let k = 0; k < 3; k++) nz(t + k * 0.011, 0.02, 'bandpass', 1600, 1.2, a * 0.6, pan); nz(t + 0.033, 0.12, 'bandpass', 1400, 1, a * 0.4, pan); }
  };
  const step = 60 / bpm / r.beat, cycles = Math.max(2, Math.ceil(4 / (step * r.steps)));
  const t0 = ctx.currentTime + 0.06;
  for (let c = 0; c < cycles; c++) for (let i = 0; i < r.steps; i++) for (const [v, pat] of Object.entries(r.voices)) { const lv = levelOf(pat[i]); if (lv) hit(v, t0 + (c * r.steps + i) * step, lv); }
  const total = cycles * r.steps * step;
  const timer = setTimeout(() => { if (current && current.timer === timer) { current = null; onEnd && onEnd(); } }, total * 1000 + 300);
  current = { timer, stop: () => { clearTimeout(timer); out.gain.setTargetAtTime(0, ctx.currentTime, 0.02); setTimeout(() => out.disconnect(), 200); onEnd && onEnd(); } };
}

export function openRhythms(app) {
  const lab = app.isLab();
  let region = 'All', meter = 'All', bpmOverride = null, tune = true, newLayer = true;
  const regions = ['All', ...REGIONS, 'Make your own'];
  const meters = ['All', ...new Set(RHYTHMS.map(r => meterFamily(r.meter)))];
  const body = h('div', { class: 'rpal' });
  const head = h('div', { class: 'rpal-head' }, h('h2', {}, h('span', { class: 'ic', html: icon('drum') }), 'Rhythms from around the world'),
    h('p', { class: 'hint' }, `Press ▶ to hear one, then “Put it in”. Drums are tuned to your key (${noteName(app.tuningInfo().tonicHz).replace(/\d.*/, '')}).`));
  const rchips = h('div', { class: 'seg rchips', role: 'group', 'aria-label': 'Region' });
  const mchips = h('div', { class: 'seg rchips', role: 'group', 'aria-label': 'Time signature' });
  const grid = h('div', { class: 'rgrid' });
  const chip = (box, label, get, set) => { const b = h('button', { class: label === get() ? 'on' : '' }, label); b.onclick = () => { set(label); box.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); renderGrid(); }; box.append(b); };
  regions.forEach(r => chip(rchips, r, () => region, (v) => { region = v; }));
  meters.forEach(m => chip(mchips, m, () => meter, (v) => { meter = v; }));

  const playBtns = new Set();
  const resetPlay = () => playBtns.forEach(b => { b.innerHTML = icon('play'); b.classList.remove('on'); });
  const card = (r, extra) => {
    const bpm = () => bpmOverride || r.bpm;
    const play = h('button', { class: 'iconbtn sm', title: 'Hear it', 'aria-label': `Hear ${r.name}`, html: icon('play') });
    playBtns.add(play);
    play.onclick = () => {
      if (play.classList.contains('on')) { stopPreview(); return; }
      resetPlay(); play.classList.add('on'); play.innerHTML = icon('stop');
      preview(app, typeof r === 'function' ? r() : r, typeof r === 'function' ? r().bpm : bpm(), tune, () => { play.innerHTML = icon('play'); play.classList.remove('on'); });
    };
    const put = h('button', { class: 'btn primary' }, 'Put it in');
    put.onclick = () => insert(typeof r === 'function' ? r() : r);
    const rr = typeof r === 'function' ? r() : r;
    return h('div', { class: 'rcard' },
      h('div', { class: 'rcard-top' }, h('b', {}, rr.name), h('span', { class: 'badge' }, rr.meter)),
      h('div', { class: 'rregion' }, rr.region, lab ? ` · ${rr.groups.join('+')} · ${rr.bpm} BPM` : ''),
      extra || diagram(rr),
      lab ? h('p', { class: 'rabout' }, rr.about) : null,
      h('div', { class: 'rcard-act' }, play, put));
  };

  async function insert(r) {
    stopPreview(); resetPlay();
    const t = app.registry.get('rhythm');
    const bpm = bpmOverride || r.bpm;
    app.doc.beginGroup(`Put in ${r.name}`); // one undo step for layer + drums
    try {
      if (newLayer) app.doc.addLayer({ name: r.name.slice(0, 24) });
      const p = { ...app.tools.params(t), rhythm: r.id.startsWith('euclid') ? 'euclid' : r.id, bpm, tune };
      if (r.id.startsWith('euclid')) { const [, k, n, rot] = r.id.split('-').map(Number); Object.assign(p, { ek: k, en: n, er: rot }); }
      app.filterBegin(t); await app.filterApply(t, p);
    } finally { app.doc.endGroup(); }
    const s = app.selection;
    app.doc.project.settings.grid = { bpm, beat: r.beat, steps: r.steps, groups: r.groups, f0: s ? s.f0 : 0, name: r.name };
    app.emit('grid');
    box.close();
    toast(`${r.name} is in. Press play!`);
  }

  // Euclid maker
  let ek = 5, en = 8, er = 0;
  const euclidCard = () => {
    const holder = h('div');
    const draw = () => holder.replaceChildren(diagram(euclidRhythm(ek, en, er)));
    draw();
    const ctl = h('div', { class: 'euclid-ctl' },
      control({ id: 'ek', label: 'Hits', type: 'range', min: 1, max: 16, step: 1 }, ek, { onChange: (v) => { ek = Math.min(v, en); draw(); } }),
      control({ id: 'en', label: 'Steps', type: 'range', min: 2, max: 24, step: 1 }, en, { onChange: (v) => { en = v; ek = Math.min(ek, en); draw(); } }),
      control({ id: 'er', label: 'Turn it', type: 'range', min: 0, max: 23, step: 1 }, er, { onChange: (v) => { er = v; draw(); } }));
    return card(() => euclidRhythm(ek, en, er), h('div', {}, holder, ctl));
  };

  function renderGrid() {
    playBtns.clear(); stopPreview();
    const list = RHYTHMS.filter(r => (region === 'All' || r.region === region) && (meter === 'All' || meterFamily(r.meter) === meter));
    const cards = list.map(r => card(r));
    if (region === 'All' || region === 'Make your own') cards.push(euclidCard());
    grid.replaceChildren(...(cards.length ? cards : [h('p', { class: 'hint' }, 'No rhythms match both choices. Try another region or time signature.')]));
  }
  renderGrid();

  const speed = control({ id: 'bpm', label: 'Speed', type: 'range', min: 40, max: 420, step: 1, big: 'Each rhythm’s own|Your speed' }, 0, { big: false, onChange: (v) => { bpmOverride = v > 40 ? v : null; speedVal.textContent = bpmOverride ? `${v} BPM` : 'each rhythm’s own speed'; } });
  const speedVal = h('span', { class: 'hint' }, 'each rhythm’s own speed');
  const foot = h('div', { class: 'rpal-foot' },
    h('div', { class: 'rspeed' }, speed, speedVal),
    control({ id: 'nl', label: 'On a new layer', type: 'bool' }, true, { onChange: (v) => { newLayer = v; } }),
    control({ id: 'tune', label: 'Tune drums to the key', type: 'bool' }, true, { onChange: (v) => { tune = v; } }),
    h('span', { class: 'hint' }, app.selection ? 'Fills your selection.' : 'Fills the whole picture.'),
    h('button', { class: 'btn', onclick: () => box.close() }, 'Close'));
  body.append(head, rchips, mchips, grid, foot);
  const box = modal(body, { onClose: () => { stopPreview(); } });
  box.classList.add('modal-wide');
}
