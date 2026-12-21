#!/usr/bin/env node
// Speaks English text through the SP0256-AL2 samples, from the command line.
//
//   node tools/speak.mjs "Hello, I am a talking computer."
//   echo "Hello" | node tools/speak.mjs
//   node tools/speak.mjs --codes "HH1 EH LL AX OW PA4"
//   node tools/speak.mjs --out hello.wav "Hello"     (write a file instead of playing)
//
// Options: --clock 0.6–1.4 (crystal speed, default 1), --smooth ms (default 20),
//          --no-filter (skip the 5 kHz low-pass), --show (print the allophones).
//
// Playback uses macOS `afplay`. Only one utterance plays at a time: starting a new one
// stops the previous one.
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALLOPHONES, BY_CODE, sampleUrl } from '../js/allophones.js';
import { SAMPLE_RATE, renderSequence, encodeWavBytes } from '../js/render.js';
import { textToAllophones } from '../js/text2allophone.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PID_FILE = join(tmpdir(), 'sp0256-speak.pid');

// ---------- WAV in ----------
function readWav(path) {
  const buf = readFileSync(path);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`${path} is not a WAV file`);
  }
  let fmt = null;
  for (let off = 12; off + 8 <= buf.length;) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), bits: buf.readUInt16LE(body + 14) };
    } else if (id === 'data') {
      if (!fmt || fmt.format !== 1 || fmt.bits !== 16) throw new Error(`${path}: expected 16-bit PCM`);
      const frames = Math.floor(size / (2 * fmt.channels));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) out[i] = buf.readInt16LE(body + i * 2 * fmt.channels) / 32768;
      return out;
    }
    off = body + size + (size & 1);
  }
  throw new Error(`${path}: no data chunk`);
}

function loadSamples() {
  const samples = new Map();
  for (const a of ALLOPHONES) {
    if (!a.pauseMs) samples.set(a.code, readWav(join(ROOT, sampleUrl(a))));
  }
  return samples;
}

// ---------- processing ----------
// Crystal speed: resample so pitch and tempo shift together, like playbackRate in the browser.
function changeClock(data, rate) {
  if (rate === 1) return data;
  const out = new Float32Array(Math.floor(data.length / rate));
  for (let i = 0; i < out.length; i++) {
    const x = i * rate, j = Math.floor(x), f = x - j;
    out[i] = data[j] * (1 - f) + (data[j + 1] ?? 0) * f;
  }
  return out;
}

// 2-pole Butterworth low-pass (RBJ cookbook biquad), matching the page's BiquadFilterNode.
function lowpass(data, cutoff, rate = SAMPLE_RATE) {
  const w = 2 * Math.PI * cutoff / rate, alpha = Math.sin(w) / (2 * Math.SQRT1_2), cos = Math.cos(w);
  const a0 = 1 + alpha;
  const b0 = (1 - cos) / 2 / a0, b1 = (1 - cos) / a0, b2 = b0, a1 = -2 * cos / a0, a2 = (1 - alpha) / a0;
  const out = new Float32Array(data.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < data.length; i++) {
    const x = data[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y; x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
  return out;
}

export function synthesize(codes, { clock = 1, smooth = 20, filter = true } = {}) {
  let { data } = renderSequence(codes, loadSamples(), { transitionMs: smooth });
  data = changeClock(data, clock);
  if (filter) data = lowpass(data, 5000);
  return encodeWavBytes(data, SAMPLE_RATE);
}

// ---------- playback ----------
function stopPrevious() {
  try {
    const pid = parseInt(readFileSync(PID_FILE, 'utf8'), 10);
    if (pid) process.kill(pid);
  } catch { /* nothing playing */ }
}

export function play(wavBytes) {
  stopPrevious();
  const file = join(tmpdir(), `sp0256-${process.pid}-${Date.now()}.wav`);
  writeFileSync(file, wavBytes);
  const child = spawn('afplay', [file], { stdio: 'ignore' });
  writeFileSync(PID_FILE, String(child.pid));
  const cleanup = () => {
    try { unlinkSync(file); } catch { /* already gone */ }
    try { if (readFileSync(PID_FILE, 'utf8') === String(child.pid)) unlinkSync(PID_FILE); } catch { /* fine */ }
  };
  child.on('exit', cleanup);
  child.on('error', err => { cleanup(); console.error(`speak: could not run afplay (${err.message})`); });
  return child;
}

// ---------- CLI ----------
function parseArgs(argv) {
  const opts = { clock: 1, smooth: 20, filter: true, codes: null, out: null, show: false, text: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--clock') opts.clock = Math.min(1.4, Math.max(0.6, parseFloat(argv[++i]) || 1));
    else if (a === '--smooth') opts.smooth = Math.max(0, parseFloat(argv[++i]) || 0);
    else if (a === '--no-filter') opts.filter = false;
    else if (a === '--codes') opts.codes = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--show') opts.show = true;
    else opts.text.push(a);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let text = opts.text.join(' ');
  if (!text && !opts.codes && !process.stdin.isTTY) text = readFileSync(0, 'utf8');
  const codes = opts.codes
    ? opts.codes.toUpperCase().split(/[\s,]+/).filter(c => BY_CODE.has(c))
    : textToAllophones(text).allophones;
  if (!codes.length) { console.error('speak: nothing to say'); process.exit(1); }
  if (opts.show) console.log(codes.join(' '));
  const wav = synthesize(codes, opts);
  if (opts.out) writeFileSync(opts.out, wav);
  else play(wav);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(err => { console.error(`speak: ${err.message}`); process.exit(1); });
}
