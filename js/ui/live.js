// Live mode: a looper. Every layer is a pad; taps take effect on the next bar. Loop
// recording turns each pass of the loop into a new layer, heard on the very next pass.
import { h, toast } from './controls.js';
import { icon } from './icons.js';
import { panCss } from '../render.js';
import { H, SR, FPS } from '../config.js';

let L = null; // live state

export function isLive() { return !!L; }

export function enterLive(app) {
  if (L) return;
  const root = document.getElementById('app');
  L = { bars: 2, quant: true, pending: new Map(), lastBar: null, rec: null, recBusy: false, passes: 0, raf: 0 };
  const g = () => app.gridInfo();
  const sheet = h('section', { class: 'live', 'aria-label': 'Live mode' });
  const play = h('button', { class: 'playbig', 'aria-label': 'Play', 'data-tip': 'Play / stop the loop\n⌨ Space' });
  const barsSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Loop length', 'data-tip': 'Loop length\nHow many bars go round. A bar is one cycle of the rhythm you put in.' });
  const rec = h('button', { class: 'recbtn small', 'aria-label': 'Loop record', 'data-tip': 'Loop record\nSing, clap or play along. Every time the loop comes round, what you just did becomes a new pad, and you hear it on the next pass. Press again to stop.\n⌨ R\nⓘ Takes are cut at loop boundaries in recorded-sample time, corrected for input + output latency.' }, 'Loop rec');
  const quant = h('label', { class: 'toggle', 'data-tip': 'Start on the bar\nPads switch on or off at the start of the next bar, so you always land in time. Turn off to switch straight away.' }, h('input', { type: 'checkbox', checked: true }), 'Start on the bar');
  const info = h('div', { class: 'live-info' });
  const prog = h('div', { class: 'live-prog', 'aria-hidden': 'true' }, h('i'));
  const exit = h('button', { class: 'btn', 'data-tip': 'Leave Live mode\n⌨ Esc' }, 'Done');
  const pads = h('div', { class: 'pads' });
  sheet.append(h('div', { class: 'live-top' }, h('span', { class: 'live-title', html: `${icon('live')}<b>Live</b>` }), play, barsSeg, rec, quant, info, exit), prog, pads);
  root.append(sheet); root.classList.add('live-on');
  L.sheet = sheet;

  [1, 2, 4, 8, 'All'].forEach(b => {
    const btn = h('button', { class: b === L.bars ? 'on' : '' }, b === 'All' ? 'All' : `${b} bar${b > 1 ? 's' : ''}`);
    btn.onclick = () => { L.bars = b; barsSeg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === btn)); setLoop(); };
    barsSeg.append(btn);
  });
  quant.querySelector('input').onchange = (e) => { L.quant = e.target.checked; };

  function loopRange() {
    const gi = g(), F = app.doc.F;
    if (L.bars === 'All') return [0, F];
    const a = Math.max(0, Math.round(gi.f0)), b = Math.min(F, Math.round(a + gi.barFrames * L.bars));
    return [a, Math.max(a + 8, b)];
  }
  function setLoop() {
    app.liveLoop = loopRange();
    app.mainLoop = true; document.getElementById('loop')?.classList.add('on');
    app.updateLoop('main');
    const gi = g();
    info.textContent = `${gi.name || '4/4'} · ${Math.round(gi.bpm)} BPM · ${((app.liveLoop[1] - app.liveLoop[0]) / FPS).toFixed(2)} s loop`;
  }
  setLoop();

  play.onclick = () => app.toggleTransport('main');
  rec.onclick = () => (L.rec ? stopRec() : startRec());
  exit.onclick = () => leaveLive(app);

  // ---- pads ---------------------------------------------------------------------------
  const render = () => {
    if (!L) return;
    pads.replaceChildren();
    app.doc.layers.forEach((l, i) => {
      if (app.doc.isModifier(l)) return;
      const want = L.pending.has(l.id) ? L.pending.get(l.id) : null;
      const pad = h('button', { class: 'pad' + (l.visible ? ' on' : '') + (want !== null ? ' waiting' : '') + (l.solo ? ' solo' : ''), style: `--c:${panCss([-1, -0.5, 0, 0.5, 1][i % 5])}`,
        'data-tip': `${l.name}\nTap to switch on or off${L.quant ? ' at the next bar' : ''}. Shift+tap (or hold) to hear only this.${i < 9 ? `\n⌨ ${i + 1}` : ''}` },
        h('span', { class: 'pad-k' }, i < 9 ? String(i + 1) : ''), h('b', {}, l.name), h('span', { class: 'pad-st' }, want !== null ? (want ? 'starting…' : 'stopping…') : l.visible ? 'playing' : 'off'));
      let held = null;
      pad.onpointerdown = () => { held = setTimeout(() => { held = 'solo'; app.doc.setProp(l.id, 'solo', !l.solo); }, 450); };
      pad.onpointerup = () => { if (held !== 'solo') { clearTimeout(held); held = null; } };
      pad.onclick = (e) => { if (held === 'solo') { held = null; return; } if (e.shiftKey) app.doc.setProp(l.id, 'solo', !l.solo); else toggle(l); };
      const vol = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: l.gain, 'aria-label': `${l.name} volume`, 'data-tip': `${l.name} volume` });
      vol.oninput = () => app.doc.setProp(l.id, 'gain', +vol.value, false);
      pads.append(h('div', { class: 'padwrap' }, pad, vol));
    });
    const addR = h('button', { class: 'pad add', 'data-tip': 'Add a rhythm\nOpens the rhythm palette. The beat you pick becomes a new pad.' }, h('span', { class: 'pad-ic', html: icon('drum') }), h('b', {}, '+ Rhythm'));
    addR.onclick = () => app.openRhythms();
    pads.append(h('div', { class: 'padwrap' }, addR));
  };
  // Taps on the bar are scheduled in the audio thread, so they land on the exact sample of the
  // bar line; the page only updates the pad when the worklet reports the change happened.
  function toggle(l) {
    const next = !(L.pending.has(l.id) ? L.pending.get(l.id) : l.visible);
    if (L.quant && app.audio.isPlaying('main')) {
      if (next === l.visible) L.pending.delete(l.id); else L.pending.set(l.id, next);
      const gi = g();
      app.audio.scheduleParams({ [l.id]: { mute: !next } }, { head: 'main', barLen: gi.barFrames * H, origin: app.liveLoop[0] * H });
      render();
    } else { L.pending.delete(l.id); app.doc.setProp(l.id, 'visible', next); }
  }
  const offApplied = app.audio.on((m) => {
    if (m.type !== 'applied' || !L) return;
    let any = false;
    for (const [id, p] of Object.entries(m.params)) {
      if (!('mute' in p) || !L.pending.has(id)) continue;
      L.pending.delete(id); app.doc.setProp(id, 'visible', !p.mute); any = true;
    }
    if (any) render();
  });
  L.toggleIndex = (i) => { const ls = app.doc.layers.filter(l => !app.doc.isModifier(l)); if (ls[i]) toggle(ls[i]); };
  L.offs = [app.doc.on('structure', render), app.doc.on('prop', ({ key }) => { if (key !== 'gain') render(); }), app.on('grid', setLoop), offApplied];
  render();

  // ---- loop recording -------------------------------------------------------------------
  async function startRec() {
    try {
      if (!app.audio.isPlaying('main')) await app.toggleTransport('main');
      L.rec = await app.audio.record({});
      L.cut = null; L.passes = 0;
      rec.classList.add('on'); rec.textContent = 'Stop rec';
      toast('Recording. Each time the loop comes round, your take becomes a new pad.');
    } catch (e) { toast(e && e.name === 'NotAllowedError' ? 'The microphone was not allowed. Allow it in the browser’s address bar, then try again.' : `The microphone could not start: ${e.message || e}`, 6000); }
  }
  async function stopRec() {
    const r = L.rec; if (!r) return;
    L.rec = null; rec.classList.remove('on'); rec.textContent = 'Loop rec';
    while (L && L.recBusy) await new Promise(res => setTimeout(res, 30));
    if (L) await cutPasses(r, true);
    await r.stop();
  }
  /** Turn finished loop passes into layers. Sample i of the take was heard at playhead (mainPos + i - latency). */
  async function cutPasses(r, final = false) {
    const mp = r.mainPos(); if (mp === null || mp === undefined || L.recBusy) return;
    const [a, b] = app.liveLoop, As = a * H, Ls = (b - a) * H, lat = Math.round(r.latency * SR);
    const heard0 = mp - lat;                                   // playhead position of take sample 0
    const into = (((heard0 - As) % Ls) + Ls) % Ls;             // how far into the loop sample 0 was
    const first = (Ls - into) % Ls;                            // take sample where the loop restarts
    if (!L.cut) L.cut = { next: first === 0 ? 0 : -1 };        // -1 = partial first pass pending
    const n = r.count();
    L.recBusy = true;
    try {
      // partial first pass (started mid-loop): keep it if it covers at least a quarter of the loop
      if (L.cut.next === -1 && (n >= first || final)) {
        const end = Math.min(n, first);
        if (end >= Ls * 0.25) await addPass(r.peek(0, end), As + into);
        L.cut.next = first;
      }
      while (L.cut.next >= 0 && n >= L.cut.next + Ls) { await addPass(r.peek(L.cut.next, L.cut.next + Ls), As); L.cut.next += Ls; }
      if (final && L.cut.next >= 0 && n - L.cut.next >= Ls * 0.25) { await addPass(r.peek(L.cut.next, n), As); L.cut.next = n; }
    } finally { L.recBusy = false; }
  }
  async function addPass(seg, offset) {
    let pk = 0; for (let i = 0; i < seg.L.length; i++) pk = Math.max(pk, Math.abs(seg.L[i]));
    if (pk < 0.01) return; // silence: no pad
    L.passes++;
    const lay = await app.importPcmLayer(seg.L, seg.R, `Loop ${L.passes}`, offset, false);
    if (lay) toast(`${lay.name} is in.`, 1500);
  }

  // ---- per-frame: bar-quantised launches, progress, recording cuts ------------------------
  const tick = () => {
    if (!L) return;
    const [a, b] = app.liveLoop, gi = g();
    const playing = app.audio.isPlaying('main');
    const pos = app.audio.frameOf('main');
    // launches happen in the audio thread; if playback stops first, apply what was waiting now
    if (L.pending.size && !playing) {
      app.audio.unschedule();
      for (const [id, v] of L.pending) app.doc.setProp(id, 'visible', v);
      L.pending.clear(); render();
    }
    void gi;
    prog.firstChild.style.width = `${Math.max(0, Math.min(100, (pos - a) / (b - a) * 100))}%`;
    play.innerHTML = icon(playing ? 'stop' : 'play'); play.classList.toggle('playing', playing);
    if (L.rec) cutPasses(L.rec);
    L.raf = requestAnimationFrame(tick);
  };
  L.raf = requestAnimationFrame(tick);
  L.app = app;
  app.emit('live', true);
}

export function leaveLive(app) {
  if (!L) return;
  if (L.rec) { const r = L.rec; L.rec = null; r.stop(); }
  app.audio.unschedule();
  cancelAnimationFrame(L.raf);
  L.offs.forEach(off => off());
  L.sheet.remove();
  document.getElementById('app').classList.remove('live-on');
  app.liveLoop = null;
  app.updateLoop('main');
  L = null;
  app.emit('live', false);
}

export function liveKey(e) {
  if (!L) return false;
  if (e.key === 'Escape') { leaveLive(L.app); return true; }
  if (/^[1-9]$/.test(e.key)) { L.toggleIndex(+e.key - 1); return true; }
  if (e.key.toLowerCase() === 'r') { L.sheet.querySelector('.recbtn').click(); return true; }
  return false;
}
