// Audio engine: owns the synth worker, the AudioWorklet player and the brush-preview voice.
import { SR, H, B } from '../config.js';

export class AudioEngine {
  constructor(doc, { base = '' } = {}) {
    this.doc = doc;
    this.pending = new Map();      // layerId -> [f0, f1]
    this.synced = new Map();       // sounding layerId -> modifier signature
    this.reqs = new Map(); this.reqId = 0;
    this.pos = {}; this.listeners = new Set();
    this.worker = new Worker(new URL('../dsp/synth.worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => this.fromWorker(e.data);
    this.channel = new MessageChannel();
    this.worker.postMessage({ type: 'init', port: this.channel.port1 }, [this.channel.port1]);
    this.ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: SR, latencyHint: 'interactive' });
    this.ready = this.ctx.audioWorklet.addModule(new URL('./player.worklet.js', import.meta.url)).then(() => {
      this.node = new AudioWorkletNode(this.ctx, 'clypt-player', { numberOfInputs: 0, outputChannelCount: [2] });
      this.master = this.ctx.createGain(); this.master.gain.value = 0.9;
      this.node.connect(this.master).connect(this.ctx.destination);
      this.node.port.onmessage = (e) => this.fromWorklet(e.data);
      this.node.port.postMessage({ type: 'port', port: this.channel.port2 }, [this.channel.port2]);
      this.sendParams();
    });
    doc.on('load', () => this.resyncAll(true));
    doc.on('structure', () => this.resyncAll(false));
    doc.on('change', ({ id, f0, f1 }) => { for (const t of doc.soundingTargets(id)) this.queue(t, f0, f1); });
    doc.on('prop', ({ id, key }) => {
      const lay = doc.layer(id); if (!lay) return;
      if (key === 'blend') return this.resyncAll(false);
      if (doc.isModifier(lay) && (key === 'gain' || key === 'visible')) return this.resyncAll(false);
      this.sendParams();
    });
  }

  /** Play mode keeps the master a little lower (kids, headphones). */
  setSafeVolume(on) { this.safe = on; this.ready.then(() => { this.master.gain.setTargetAtTime(on ? 0.7 : 0.9, this.ctx.currentTime, 0.05); }); }
  async resume() { if (this.ctx.state !== 'running') { try { await this.ctx.resume(); } catch { /* needs a gesture */ } } }

  // ---- worker sync --------------------------------------------------------------------
  signature(id) {
    const i = this.doc.indexOf(id);
    return this.doc.project.F + '|' + this.doc.modifiersOf(i).map(m => `${m.id}:${m.blend}:${m.gain}`).join(',');
  }
  resyncAll(force) {
    const doc = this.doc, live = new Set();
    for (const lay of doc.layers) {
      if (doc.isModifier(lay)) continue;
      live.add(lay.id);
      const sig = this.signature(lay.id);
      if (force || this.synced.get(lay.id) !== sig) this.syncLayer(lay.id, sig);
    }
    for (const id of [...this.synced.keys()]) if (!live.has(id)) { this.synced.delete(id); this.worker.postMessage({ type: 'remove', id }); }
    this.sendParams();
  }
  syncLayer(id, sig = this.signature(id)) {
    const doc = this.doc, lay = doc.layer(id), F = doc.F;
    const e = doc.effectiveRows(id, 0, F - 1), L = toBytes(e.L), R = toBytes(e.R);
    const source = lay.source ? { pcmL: lay.source.pcmL, pcmR: lay.source.pcmR, baseL: toBytes(lay.source.baseL), baseR: toBytes(lay.source.baseR) } : null;
    this.synced.set(id, sig);
    this.pending.delete(id);
    this.worker.postMessage({ type: 'layer', id, F, L, R, source }, [L.buffer, R.buffer]);
  }
  queue(id, f0, f1) {
    if (!this.synced.has(id)) return;
    const p = this.pending.get(id);
    this.pending.set(id, p ? [Math.min(p[0], f0), Math.max(p[1], f1)] : [f0, f1]);
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 40);
  }
  flush() {
    this.timer = null;
    for (const [id, [f0, f1]] of this.pending) {
      if (!this.doc.layer(id)) continue;
      const e = this.doc.effectiveRows(id, f0, f1), L = toBytes(e.L), R = toBytes(e.R);
      this.worker.postMessage({ type: 'patch', id, f0, f1, L, R }, [L.buffer, R.buffer]);
    }
    this.pending.clear();
  }
  setRender(opts) { this.worker.postMessage({ type: 'opts', opts }); }

  sendParams() {
    if (!this.node || !this.doc.project) return;
    const params = {};
    for (const l of this.doc.layers) params[l.id] = { gain: l.gain, mute: !l.visible, solo: l.solo };
    this.node.port.postMessage({ type: 'params', params });
  }

  fromWorker(m) {
    if (m.type === 'rendered') { for (const f of this.listeners) f({ type: 'rendered', id: m.id }); return; }
    const r = this.reqs.get(m.reqId);
    if (r) { this.reqs.delete(m.reqId); r(m); }
  }
  request(msg, transfer = []) {
    return new Promise(res => { const reqId = ++this.reqId; this.reqs.set(reqId, res); this.worker.postMessage({ ...msg, reqId }, transfer); });
  }
  mixdown(only = null) {
    this.flush();
    const params = {};
    for (const l of this.doc.layers) params[l.id] = { gain: l.gain, mute: !l.visible, solo: l.solo };
    return this.request({ type: 'mixdown', params, only });
  }
  analyse(pcmL, pcmR, F) { return this.request({ type: 'analyse', pcmL, pcmR, F }); }
  /** Bytes held by the synth worker (grids, rendered audio, imported recordings). */
  workerBytes() { return this.request({ type: 'stats' }).then(m => m.bytes); }

  // ---- transport ----------------------------------------------------------------------
  head(id, props) {
    this.node?.port.postMessage({ type: 'head', id, ...props });
    const p = { ...(this.pos[id] || { pos: 0, speed: 1 }) };
    for (const k of ['playing', 'pos', 'speed', 'loop']) if (k in props) p[k] = props[k];
    p.stamp = performance.now();
    this.pos[id] = p;
  }
  /** Apply layer params exactly on the next bar line of a playhead (sample-accurate, in the audio thread). */
  scheduleParams(params, { head = 'main', barLen, origin = 0 }) { this.node?.port.postMessage({ type: 'schedule', head, barLen, origin, params }); }
  unschedule() { this.node?.port.postMessage({ type: 'unschedule' }); }
  dropHead(id) { this.node?.port.postMessage({ type: 'dropHead', id }); delete this.pos[id]; }
  async play(id, props = {}) { await this.resume(); await this.ready; this.flush(); this.head(id, { ...props, playing: true }); }
  stop(id) { this.head(id, { playing: false }); }
  isPlaying(id) { return !!this.pos[id]?.playing; }
  /** Playhead position in frames. */
  frameOf(id) {
    const p = this.pos[id]; if (!p) return 0;
    let s = p.pos;
    if (p.playing && p.stamp) s += Math.min(0.1, (performance.now() - p.stamp) / 1000) * SR * (p.speed || 1);
    if (p.loop && s >= p.loop[1]) s = p.loop[0] + (s - p.loop[1]);
    return s / H;
  }
  fromWorklet(m) {
    if (m.type === 'pos') { const now = performance.now(); this.limit = m.limit ?? 1; this.peak = m.peak ?? 0; for (const [id, p] of Object.entries(m.pos)) this.pos[id] = { ...this.pos[id], ...p, stamp: now }; }
    if (m.type === 'applied') for (const f of this.listeners) f({ type: 'applied', params: m.params, at: m.at });
    if (m.type === 'ended') { if (this.pos[m.id]) this.pos[m.id].playing = false; for (const f of this.listeners) f({ type: 'ended', id: m.id }); }
  }
  on(f) { this.listeners.add(f); return () => this.listeners.delete(f); }

  // ---- microphone ----------------------------------------------------------------------
  /**
   * Start recording from the microphone. onLevel(peak, seconds) is called ~20x a second.
   * Returns { stop(): Promise<{ L, R, stereo, mainPos, latency }> }.
   */
  async record({ onLevel } = {}) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This browser has no microphone access here.');
    await this.resume(); await this.ready;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } } });
    const track = stream.getAudioTracks()[0];
    const settings = track.getSettings ? track.getSettings() : {};
    const src = this.ctx.createMediaStreamSource(stream);
    const rec = new AudioWorkletNode(this.ctx, 'clypt-recorder', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit' });
    const sink = this.ctx.createGain(); sink.gain.value = 0;
    src.connect(rec).connect(sink).connect(this.ctx.destination);
    const chunksL = [], chunksR = []; let n = 0, mainPos = null, stereo = false, done;
    const finished = new Promise(r => { done = r; });
    rec.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'start') mainPos = m.mainPos;
      else if (m.type === 'chunk') {
        chunksL.push(m.L); chunksR.push(m.R); n += m.L.length;
        if (!stereo) for (let i = 0; i < m.L.length; i += 64) if (Math.abs(m.L[i] - m.R[i]) > 1e-4) { stereo = true; break; }
        onLevel && onLevel(m.peak, n / SR);
      } else if (m.type === 'done') done();
    };
    // what you hear is late by the output latency; what you play arrives late by the input latency
    const latency = (this.ctx.outputLatency || this.ctx.baseLatency || 0) + (settings.latency || 0.01);
    return {
      seconds: () => n / SR,
      count: () => n,
      mainPos: () => mainPos,
      latency,
      stereo: () => stereo,
      /** Copy recorded samples [a, b) while still recording. */
      peek(a, b) {
        a = Math.max(0, a | 0); b = Math.min(n, b | 0);
        const L = new Float32Array(Math.max(0, b - a)), R = new Float32Array(L.length);
        let o = 0;
        for (let i = 0; i < chunksL.length && o < b; i++) {
          const c = chunksL[i], s = Math.max(a, o), e = Math.min(b, o + c.length);
          if (e > s) { L.set(c.subarray(s - o, e - o), s - a); R.set(chunksR[i].subarray(s - o, e - o), s - a); }
          o += c.length;
        }
        return { L, R: stereo ? R : L };
      },
      stop: async () => {
        rec.port.postMessage('stop');
        await Promise.race([finished, new Promise(r => setTimeout(r, 400))]);
        src.disconnect(); rec.disconnect(); sink.disconnect();
        stream.getTracks().forEach(t => t.stop());
        const L = new Float32Array(n), R = new Float32Array(n);
        let o = 0; chunksL.forEach((c, i) => { L.set(c, o); R.set(chunksR[i], o); o += c.length; });
        return { L, R: stereo ? R : L, stereo, mainPos, latency };
      },
    };
  }

  // ---- brush preview voice -------------------------------------------------------------
  async previewStart(partials) {
    await this.resume(); await this.ready;
    this.previewStop(true);
    const g = this.ctx.createGain(); g.gain.value = 0; g.connect(this.master);
    g.gain.setTargetAtTime(0.18, this.ctx.currentTime, 0.01);
    this.pv = { g, voices: [] };
    this.previewMove(partials);
  }
  previewMove(partials) {
    const pv = this.pv; if (!pv) return;
    const t = this.ctx.currentTime;
    while (pv.voices.length < partials.length) {
      const p = partials[pv.voices.length];
      let src;
      if (p.noise) {
        const buf = this.noiseBuf || (this.noiseBuf = makeNoise(this.ctx));
        src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
        const bp = this.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 4;
        const vg = this.ctx.createGain(); src.connect(bp).connect(vg).connect(pv.g); src.start();
        pv.voices.push({ src, f: bp.frequency, vg, pan: null });
      } else {
        src = this.ctx.createOscillator(); src.type = 'sine';
        const vg = this.ctx.createGain(); const pan = this.ctx.createStereoPanner();
        src.connect(vg).connect(pan).connect(pv.g); src.start();
        pv.voices.push({ src, f: src.frequency, vg, pan });
      }
    }
    pv.voices.forEach((v, i) => {
      const p = partials[i];
      if (!p) { v.vg.gain.setTargetAtTime(0, t, 0.02); return; }
      v.f.setTargetAtTime(Math.max(20, Math.min(18000, p.f)), t, 0.012);
      v.vg.gain.setTargetAtTime(p.a ?? 1, t, 0.02);
      if (v.pan) v.pan.pan.setTargetAtTime(p.pan || 0, t, 0.02);
    });
  }
  previewStop(now = false) {
    const pv = this.pv; if (!pv) return;
    this.pv = null;
    const t = this.ctx.currentTime;
    pv.g.gain.setTargetAtTime(0, t, now ? 0.005 : 0.04);
    setTimeout(() => { for (const v of pv.voices) { try { v.src.stop(); } catch { /* already stopped */ } } pv.g.disconnect(); }, 300);
  }
  /** A short "plip" so toolbar buttons can make their sound. */
  async blip(partials, dur = 0.18) {
    if (this.buttonSounds === false) return;
    await this.resume(); await this.ready;
    const t = this.ctx.currentTime, g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    g.connect(this.master);
    for (const p of partials) {
      const o = this.ctx.createOscillator(); o.frequency.value = p.f; const vg = this.ctx.createGain(); vg.gain.value = p.a ?? 1;
      o.connect(vg).connect(g); o.start(t); o.stop(t + dur + 0.05);
    }
  }
}

function makeNoise(ctx) {
  const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
export { B };

/** Grid values (0..1) as bytes for the synth worker: a 0.24 dB step, a quarter of the size. */
function toBytes(a) {
  const o = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) { const v = a[i]; o[i] = v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0; }
  return o;
}
