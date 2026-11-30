// CLYPT player: holds each layer's rendered PCM and mixes any number of playheads.
// PCM arrives from the synth worker on a dedicated port, so edits are heard while playing.
class ClyptPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.layers = new Map();
    this.heads = new Map();
    this.tick = 0;
    this.port.onmessage = (e) => this.control(e.data);
  }
  pcm(m) {
    if (m.type === 'alloc') {
      const old = this.layers.get(m.id);
      const lay = old && old.L.length === m.length ? old : { L: new Float32Array(m.length), R: new Float32Array(m.length), gain: old?.gain ?? 1, mute: old?.mute ?? false, solo: old?.solo ?? false };
      this.layers.set(m.id, lay);
    } else if (m.type === 'pcm') {
      const lay = this.layers.get(m.id); if (!lay) return;
      const n = Math.min(m.L.length, lay.L.length - m.start);
      if (n <= 0) return;
      lay.L.set(n === m.L.length ? m.L : m.L.subarray(0, n), m.start);
      lay.R.set(n === m.R.length ? m.R : m.R.subarray(0, n), m.start);
    } else if (m.type === 'remove') this.layers.delete(m.id);
  }
  control(m) {
    switch (m.type) {
      case 'port': m.port.onmessage = (e) => this.pcm(e.data); break;
      case 'params': for (const [id, p] of Object.entries(m.params)) { const l = this.layers.get(id); if (l) Object.assign(l, p); } break;
      case 'head': {
        const h = this.heads.get(m.id) || { pos: 0, playing: false, speed: 1, loop: null, only: null, exclude: null };
        if ('pos' in m) h.pos = m.pos;
        if ('playing' in m) h.playing = m.playing;
        if ('speed' in m) h.speed = m.speed;
        if ('loop' in m) h.loop = m.loop;
        if ('only' in m) h.only = m.only ? new Set(m.only) : null;
        if ('exclude' in m) h.exclude = m.exclude ? new Set(m.exclude) : null;
        this.heads.set(m.id, h);
        break;
      }
      case 'dropHead': this.heads.delete(m.id); break;
    }
  }
  process(_in, outputs) {
    const out = outputs[0], oL = out[0], oR = out[1] || out[0], n = oL.length;
    oL.fill(0); if (oR !== oL) oR.fill(0);
    let anySolo = false, maxLen = 0;
    for (const l of this.layers.values()) { if (l.solo) anySolo = true; if (l.L.length > maxLen) maxLen = l.L.length; }
    for (const [hid, h] of this.heads) {
      if (!h.playing) continue;
      const list = [];
      for (const [id, l] of this.layers) {
        if (h.only && !h.only.has(id)) continue;
        if (h.exclude && h.exclude.has(id)) continue;
        if (l.mute || (anySolo && !l.solo)) continue;
        list.push(l);
      }
      const end = h.loop ? h.loop[1] : maxLen;
      for (let s = 0; s < n; s++) {
        const i = h.pos | 0, t = h.pos - i;
        let a = 0, b = 0;
        for (const l of list) {
          if (i + 1 >= l.L.length) continue;
          a += (l.L[i] + (l.L[i + 1] - l.L[i]) * t) * l.gain;
          b += (l.R[i] + (l.R[i + 1] - l.R[i]) * t) * l.gain;
        }
        oL[s] += a; oR[s] += b;
        h.pos += h.speed;
        if (h.pos >= end) {
          if (h.loop) h.pos = h.loop[0] + (h.pos - end);
          else { h.playing = false; h.pos = 0; this.port.postMessage({ type: 'ended', id: hid }); break; }
        }
      }
    }
    for (let s = 0; s < n; s++) {
      oL[s] = soft(oL[s]); if (oR !== oL) oR[s] = soft(oR[s]);
    }
    const mh = this.heads.get('main');
    globalThis.__clyptMain = mh ? { pos: mh.pos, playing: mh.playing, frame: currentFrame } : null;
    if ((this.tick += n) >= 1024) {
      this.tick = 0;
      const pos = {};
      for (const [id, h] of this.heads) pos[id] = { pos: h.pos, playing: h.playing };
      this.port.postMessage({ type: 'pos', pos });
    }
    return true;
  }
}
function soft(x) {
  if (x > 3) return 1; if (x < -3) return -1;
  const x2 = x * x; return x * (27 + x2) / (27 + 9 * x2);
}
registerProcessor('clypt-player', ClyptPlayer);

// Microphone recorder: streams input in chunks with a peak level, and notes where the main
// playhead was on its first block so overdubs line up sample-accurately.
class ClyptRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = true; this.started = false; this.size = 2048; this.fill = 0;
    this.bufL = new Float32Array(this.size); this.bufR = new Float32Array(this.size); this.peak = 0;
    this.port.onmessage = (e) => { if (e.data === 'stop') { this.flush(); this.port.postMessage({ type: 'done' }); this.on = false; } };
  }
  flush() {
    if (!this.fill) return;
    const L = this.bufL.slice(0, this.fill), R = this.bufR.slice(0, this.fill);
    this.port.postMessage({ type: 'chunk', L, R, peak: this.peak }, [L.buffer, R.buffer]);
    this.fill = 0; this.peak = 0;
  }
  process(inputs) {
    if (!this.on) return false;
    const inp = inputs[0];
    if (!inp || !inp.length) return true;
    if (!this.started) {
      this.started = true;
      const m = globalThis.__clyptMain;
      this.port.postMessage({ type: 'start', mainPos: m && m.playing ? m.pos : null, frame: currentFrame });
    }
    const a = inp[0], b = inp[1] || inp[0];
    for (let i = 0; i < a.length; i++) {
      this.bufL[this.fill] = a[i]; this.bufR[this.fill] = b[i];
      const p = Math.abs(a[i]); if (p > this.peak) this.peak = p;
      if (++this.fill === this.size) this.flush();
    }
    return true;
  }
}
registerProcessor('clypt-recorder', ClyptRecorder);
