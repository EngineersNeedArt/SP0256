// Loads the allophone samples and stitches a sequence of them into one buffer.
import { ALLOPHONES, sampleUrl } from './allophones.js';
import { SAMPLE_RATE, renderSequence, encodeWavBytes } from './render.js';

export class SpeechEngine {
  constructor() {
    this.ctx = null;
    this.samples = new Map(); // code -> Float32Array
    this.current = null;
    this.options = { clock: 1.0, filter: true, cutoff: 5000, transitionMs: 20 };
  }

  async load() {
    // A throwaway context is enough to decode; playback context is created on first gesture.
    const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
    await Promise.all(ALLOPHONES.filter(a => !a.pauseMs).map(async a => {
      const res = await fetch(sampleUrl(a));
      if (!res.ok) throw new Error(`Could not load ${sampleUrl(a)} (${res.status})`);
      const buf = await decoder.decodeAudioData(await res.arrayBuffer());
      this.samples.set(a.code, buf.getChannelData(0).slice());
    }));
  }

  ensureContext() {
    if (!this.ctx) this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  render(codes) {
    return renderSequence(codes, this.samples, { transitionMs: this.options.transitionMs });
  }

  // Build source -> (lowpass) -> destination in the given context.
  _graph(ctx, data) {
    const buf = ctx.createBuffer(1, Math.max(1, data.length), SAMPLE_RATE);
    buf.copyToChannel(data, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    // A real SP0256 runs from a 3.12 MHz crystal; changing it shifts pitch and tempo together,
    // which is exactly what playbackRate does.
    src.playbackRate.value = this.options.clock;
    let node = src;
    if (this.options.filter) {
      // The datasheet's suggested output stage is a 2-pole low-pass around 5 kHz.
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = this.options.cutoff;
      lp.Q.value = Math.SQRT1_2;
      node.connect(lp);
      node = lp;
    }
    node.connect(ctx.destination);
    return src;
  }

  stop() {
    if (this.current) {
      try { this.current.stop(); } catch { /* already stopped */ }
      this.current = null;
    }
  }

  // Plays the codes. onProgress(index) is called as each segment starts; -1 when done.
  play(codes, onProgress) {
    const ctx = this.ensureContext();
    this.stop();
    const { data, segments } = this.render(codes);
    if (!data.length) return;
    const src = this._graph(ctx, data);
    const t0 = ctx.currentTime + 0.03;
    src.start(t0);
    this.current = src;
    if (onProgress) {
      const rate = this.options.clock;
      let last = -2;
      const tick = () => {
        if (this.current !== src) { onProgress(-1); return; }
        const t = (ctx.currentTime - t0) * rate;
        // Segments overlap during crossfades; report the newest one that has started.
        const i = segments.findLastIndex(s => t >= s.start && t < s.end);
        if (i !== last) { last = i; onProgress(i); }
        if (t < segments.at(-1).end) requestAnimationFrame(tick);
        else onProgress(-1);
      };
      requestAnimationFrame(tick);
    }
    src.onended = () => { if (this.current === src) this.current = null; };
  }

  // Renders through the same chain offline and returns a 16-bit mono WAV Blob.
  async exportWav(codes) {
    const { data } = this.render(codes);
    const frames = Math.ceil(data.length / this.options.clock) + 1;
    const off = new OfflineAudioContext(1, frames, SAMPLE_RATE);
    this._graph(off, data).start();
    const out = (await off.startRendering()).getChannelData(0);
    return new Blob([encodeWavBytes(out, SAMPLE_RATE)], { type: 'audio/wav' });
  }
}
