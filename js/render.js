// Pure sequence rendering shared by the browser page (js/audio.js) and the Node speaker
// (tools/speak.mjs): stitches allophone samples into one Float32Array at 44.1 kHz.
import { BY_CODE } from './allophones.js';

export const SAMPLE_RATE = 44100;
const FADE_MS = 1.5; // tiny fade at each edge so butt-joined samples don't click

// Returns { data: Float32Array, segments: [{code, start, end}] } with times in seconds (at clock 1.0).
//
// Joins: the real chip glides its filter from one allophone to the next; butt-joining trimmed
// samples instead gives audible steps. When options.transitionMs > 0, each sample overlaps the
// previous one and the two are crossfaded. Between two voiced sounds (vowels, resonants,
// nasals, voiced fricatives) the full overlap is used, and the start of the incoming sample is
// shifted by up to one pitch period so its glottal pulses line up with the outgoing one —
// otherwise the crossfade partly cancels itself and sounds hollow. Stops and unvoiced sounds
// only get a few milliseconds so their bursts stay crisp.
export function renderSequence(codes, samples, { transitionMs = 0 } = {}) {
  const fade = Math.round(SAMPLE_RATE * FADE_MS / 1000);
  const items = [];
  let total = 0;
  for (const raw of codes) {
    const a = BY_CODE.get(raw);
    if (!a) continue;
    let part;
    if (a.pauseMs) {
      part = new Float32Array(Math.round(SAMPLE_RATE * a.pauseMs / 1000));
    } else {
      part = samples.get(a.code).slice();
      const n = Math.min(fade, part.length >> 1);
      for (let i = 0; i < n; i++) {
        const g = i / n;
        part[i] *= g;
        part[part.length - 1 - i] *= g;
      }
    }
    items.push({ a, part });
    total += part.length;
  }

  const data = new Float32Array(total);
  const segments = [];
  const smoothMs = transitionMs;
  let len = 0;
  let prev = null;
  for (const { a, part } of items) {
    let overlap = 0, skip = 0;
    if (prev && !a.pauseMs && smoothMs > 0) {
      const smooth = isVoiced(prev.a) && isVoiced(a);
      const ms = smooth ? smoothMs : Math.min(smoothMs, 4);
      overlap = Math.min(Math.round(ms * SAMPLE_RATE / 1000),
        Math.floor(part.length / 3), Math.floor(prev.part.length / 3));
      if (smooth && overlap > 0) skip = bestOffset(data, len - overlap, part, overlap);
    }
    const start = len - overlap;
    for (let i = 0; i < overlap; i++) {
      const g = 0.5 - 0.5 * Math.cos(Math.PI * (i + 0.5) / overlap); // raised cosine, sums to 1
      data[start + i] = data[start + i] * (1 - g) + part[skip + i] * g;
    }
    data.set(part.subarray(skip + overlap), len);
    len = start + part.length - skip;
    segments.push({ code: a.code, start: start / SAMPLE_RATE, end: len / SAMPLE_RATE });
    prev = a.pauseMs ? null : { a, part };
  }
  return { data: data.subarray(0, len), segments };
}

const VOICED_GROUPS = new Set(['vowel', 'diphthong', 'rcolored', 'resonant', 'nasal']);
const VOICED_FRICATIVES = new Set(['VV', 'ZZ', 'ZH', 'DH1', 'DH2']);
const isVoiced = a => VOICED_GROUPS.has(a.group) || VOICED_FRICATIVES.has(a.code);

// How many samples to skip at the start of `next` so that it best matches the tail of `out`
// (starting at `at`), searching up to one long pitch period. Normalised cross-correlation.
function bestOffset(out, at, next, overlap) {
  const maxShift = Math.min(Math.round(0.012 * SAMPLE_RATE), next.length - overlap * 2);
  const win = Math.min(overlap, Math.round(0.008 * SAMPLE_RATE));
  let best = 0, bestScore = -Infinity;
  for (let k = 0; k <= maxShift; k++) {
    let dot = 0, energy = 1e-9;
    for (let i = 0; i < win; i++) {
      const y = next[k + i];
      dot += out[at + i] * y;
      energy += y * y;
    }
    const score = dot / Math.sqrt(energy);
    if (score > bestScore) { bestScore = score; best = k; }
  }
  return best;
}

export function encodeWavBytes(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}
