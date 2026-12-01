// Synth worker: mirrors each sounding layer's (effective) grid, renders PCM for the
// frames that change, and streams PCM patches straight to the audio worklet over a
// MessagePort (the main thread never touches audio buffers).
//
// Memory: grids arrive as bytes (v * 255, a 0.24 dB step) and rendered audio is kept as
// 16-bit, about a quarter / a half of the float sizes. Imported recordings stay float so
// untouched parts still play back exactly.
import { H } from '../config.js';
import { renderRange, analyse } from './synthcore.js';

const layers = new Map();
let port = null;
let opts = { mode: 'tones', glIters: 8 };
const CHUNK = 96; // frames per render chunk for full renders
const S16 = 1 / 32767;

function send(msg, transfer) { if (port) port.postMessage(msg, transfer); }
function store16(dst, src, at) {
  for (let i = 0; i < src.length; i++) { const x = src[i]; dst[at + i] = x >= 1 ? 32767 : x <= -1 ? -32767 : Math.round(x * 32767); }
}

function renderInto(lay, f0, f1, crossfade) {
  const r = renderRange(lay, f0, f1, opts);
  const len = r.L.length, s0 = r.start;
  if (crossfade) {
    const X = Math.min(256, len >> 2);
    for (let i = 0; i < X; i++) {
      const t = i / X, a = s0 + i, z = s0 + len - 1 - i, j = len - 1 - i;
      r.L[i] = lay.pcmL[a] * S16 * (1 - t) + r.L[i] * t; r.R[i] = lay.pcmR[a] * S16 * (1 - t) + r.R[i] * t;
      r.L[j] = lay.pcmL[z] * S16 * (1 - t) + r.L[j] * t; r.R[j] = lay.pcmR[z] * S16 * (1 - t) + r.R[j] * t;
    }
  }
  store16(lay.pcmL, r.L, s0); store16(lay.pcmR, r.R, s0);
  send({ type: 'pcm', id: lay.id, start: s0, L: r.L, R: r.R }, [r.L.buffer, r.R.buffer]);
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

const toBytes = (a) => { if (a instanceof Uint8Array) return a; const o = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) { const v = a[i]; o[i] = v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0; } return o; };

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
      const src = m.source ? { pcmL: m.source.pcmL, pcmR: m.source.pcmR, baseL: toBytes(m.source.baseL), baseR: toBytes(m.source.baseR) } : null;
      const lay = { id: m.id, F: m.F, L: toBytes(m.L), R: toBytes(m.R), source: src, pcmL: new Int16Array(len), pcmR: new Int16Array(len) };
      layers.set(m.id, lay);
      send({ type: 'alloc', id: m.id, length: len });
      fullRender(lay);
      break;
    }
    case 'patch': {
      const lay = layers.get(m.id);
      if (!lay) return;
      const B = m.L.length / (m.f1 - m.f0 + 1);
      lay.L.set(toBytes(m.L), m.f0 * B); lay.R.set(toBytes(m.R), m.f0 * B);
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
        const g = (m.only ? 1 : p.gain) * S16;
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
    case 'stats': {
      let bytes = 0;
      for (const l of layers.values()) bytes += l.L.byteLength + l.R.byteLength + l.pcmL.byteLength + l.pcmR.byteLength + (l.source ? l.source.baseL.byteLength * 2 + l.source.pcmL.byteLength * (l.source.pcmR === l.source.pcmL ? 1 : 2) : 0);
      postMessage({ type: 'stats', reqId: m.reqId, bytes });
      break;
    }
  }
};
