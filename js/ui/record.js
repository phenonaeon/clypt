// Microphone panel: one big button. Hum, sing, clap; it becomes a new layer.
import { h, control, popover, toast } from './controls.js';
import { icon } from './icons.js';
import { H, FPS } from '../config.js';

export function openRecorder(app, anchor) {
  let take = null, timer = null, playAlong = false, stopping = false;
  const btn = h('button', { class: 'recbtn', 'aria-label': 'Record' }, 'Record');
  const meter = h('div', { class: 'meter', role: 'meter', 'aria-label': 'Loudness' }, h('i'));
  const time = h('div', { class: 'rectime' }, '0.0 s');
  const hint = h('p', { class: 'hint' }, 'Hum, sing, whistle or clap. Press again to stop.');
  const along = control({ id: 'along', label: 'Play my picture while I record', type: 'bool' }, false, { onChange: (v) => { playAlong = v; } });
  let tune = false, tight = false;
  const tuneT = control({ id: 'tune', label: 'Fix my pitch (to the key)', type: 'bool' }, false, { onChange: (v) => { tune = v; } });
  const tightT = control({ id: 'tight', label: 'Fix my timing (to the beat)', type: 'bool' }, false, { onChange: (v) => { tight = v; } });
  const body = h('div', { class: 'rec' }, h('h3', {}, h('span', { class: 'ic', html: icon('mic') }), 'Record a sound'), hint, btn, meter, time, along, tuneT, tightT);
  if (app.isLab()) body.append(h('p', { class: 'hint', style: 'font-size:12px' }, 'Raw input (no echo cancelling, noise suppression or auto gain). Over playback, the take is placed at the playhead minus input + output latency. Otherwise it starts at the selection or at 0. Then it is analysed like an imported sound: untouched parts play the original take.'));

  const limit = () => {
    const sel = app.selection, start = app.audio.isPlaying('main') ? app.audio.frameOf('main') : sel ? sel.f0 : 0;
    return Math.max(1, (app.doc.F - start) / FPS);
  };
  const stop = async () => {
    if (!take || stopping) return;
    stopping = true; clearInterval(timer);
    btn.classList.remove('on'); btn.textContent = '…';
    const res = await take.stop(); take = null;
    if (playAlong) app.stopAll();
    btn.textContent = 'Record'; stopping = false;
    meter.firstChild.style.width = '0%';
    app.doc.beginGroup('Record a take'); // take + fixes undo together
    try {
      const lay = await app.addRecording(res);
      if (lay) {
        const sel = app.selection; app.setSelection(null);
        if (tight) await app.applyTrick('fix-timing', { amount: 1 });
        if (tune) await app.applyTrick('fix-pitch', { amount: 0.85 });
        if (sel) app.setSelection(sel);
      }
    } finally { app.doc.endGroup(); }
    pop.close();
  };
  btn.onclick = async () => {
    if (take) { stop(); return; }
    try {
      if (playAlong && !app.audio.isPlaying('main')) await app.toggleTransport('main');
      const max = app.audio.isPlaying('main') ? Infinity : limit();
      take = await app.audio.record({
        onLevel: (pk, secs) => {
          meter.firstChild.style.width = `${Math.min(100, Math.sqrt(pk) * 100)}%`;
          time.textContent = `${secs.toFixed(1)} s`;
          if (secs >= Math.min(max, 60)) stop();
        },
      });
      btn.classList.add('on'); btn.textContent = 'Stop';
      // when playing along, stop automatically when the picture ends
      timer = setInterval(() => { if (playAlong && !app.audio.isPlaying('main')) stop(); }, 200);
    } catch (e) {
      const msg = e && e.name === 'NotAllowedError' ? 'The microphone was not allowed. Allow it in the browser’s address bar, then try again.'
        : e && e.name === 'NotFoundError' ? 'No microphone was found.' : `The microphone could not start: ${e.message || e}`;
      toast(msg, 6000);
      void H;
    }
  };
  const pop = popover(body, anchor, { onClose: () => { if (take) stop(); } });
}
