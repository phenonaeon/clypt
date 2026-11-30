// Synth worker: mirrors each sounding layer's (effective) grid, renders PCM for the
// frames that change, and streams PCM patches straight to the audio worklet over a
// MessagePort (the main thread never touches audio buffers).
import { H } from '../config.js';
import { renderRange, analyse } from './synthcore.js';

const layers = new Map();
let port = null;
let opts = { mode: 'tones', glIters: 8 };
const CHUNK = 96; // frames per render chunk for full renders

function send(msg, transfer) { if (port) port.postMessage(msg, transfer); }

function renderInto(lay, f0, f1, crossfade) {
  const r = renderRange(lay, f0, f1, opts);
  const len = r.L.length, s0 = r.start;
  if (crossfade) {
    const X = Math.min(256, len >> 2);
    for (let i = 0; i < X; i++) {
      const t = i / X, a = s0 + i, z = s0 + len - 1 - i;
      r.L[i] = lay.pcmL[a] * (1 - t) + r.L[i] * t; r.R[i] = lay.pcmR[a] * (1 - t) + r.R[i] * t;
      const j = len - 1 - i;
      r.L[j] = lay.pcmL[z] * (1 - t) + r.L[j] * t; r.R[j] = lay.pcmR[z] * (1 - t) + r.R[j] * t;
    }
  }
  lay.pcmL.set(r.L, s0); lay.pcmR.set(r.R, s0);
  const L = r.L.slice(), R = r.R.slice();
  send({ type: 'pcm', id: lay.id, start: s0, L, R }, [L.buffer, R.buffer]);
}

function fullRender(lay) {
  const token = (lay.token = (lay.token || 0) + 1);
  let f = 0;
  const step = () => {
    if (lay.token !== token || !layers.has(lay.id)) return;
    const f1 = Math.min(lay.F - 1, f + CHUNK - 1);
    renderInto(lay, f, f1, false);
    f = f1 + 1;
    if (f < lay.F) setTimeout(step, 0);
    else postMessage({ type: 'rendered', id: lay.id });
  };
  step();
}

onmessage = (e) => {
  const m = e.data;
  switch (m.type) {
    case 'init':
      port = m.port;
      break;
    case 'opts':
      opts = { ...opts, ...m.opts };
      for (const lay of layers.values()) fullRender(lay);
      break;
    case 'layer': {
      const len = m.F * H;
      const lay = { id: m.id, F: m.F, L: m.L, R: m.R, source: m.source || null, pcmL: new Float32Array(len), pcmR: new Float32Array(len) };
      layers.set(m.id, lay);
      send({ type: 'alloc', id: m.id, length: len });
      fullRender(lay);
      break;
    }
    case 'patch': {
      const lay = layers.get(m.id);
      if (!lay) return;
      const B = m.L.length / (m.f1 - m.f0 + 1);
      lay.L.set(m.L, m.f0 * B); lay.R.set(m.R, m.f0 * B);
      renderInto(lay, m.f0, m.f1, opts.mode === 'spectrogram');
      break;
    }
    case 'remove':
      layers.delete(m.id);
      send({ type: 'remove', id: m.id });
      break;
    case 'mixdown': {
      let len = 0;
      for (const lay of layers.values()) len = Math.max(len, lay.pcmL.length);
      const L = new Float32Array(len), R = new Float32Array(len);
      const anySolo = Object.values(m.params).some(p => p.solo);
      for (const lay of layers.values()) {
        if (m.only && m.only !== lay.id) continue;
        const p = m.params[lay.id] || { gain: 1 };
        if (!m.only && (p.mute || (anySolo && !p.solo))) continue;
        const g = m.only ? 1 : p.gain;
        for (let i = 0; i < lay.pcmL.length; i++) { L[i] += lay.pcmL[i] * g; R[i] += lay.pcmR[i] * g; }
      }
      postMessage({ type: 'mixdown', reqId: m.reqId, L, R }, [L.buffer, R.buffer]);
      break;
    }
    case 'analyse': {
      const L = analyse(m.pcmL, m.F);
      const R = m.pcmR === m.pcmL || !m.pcmR ? L.slice() : analyse(m.pcmR, m.F);
      postMessage({ type: 'analyse', reqId: m.reqId, L, R }, [L.buffer, R.buffer]);
      break;
    }
  }
};
