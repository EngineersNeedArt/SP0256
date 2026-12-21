#!/usr/bin/env node
// Claude Code Stop hook: speaks the start of Claude's latest reply through the SP0256 voice.
//
// It stays silent unless a file named `.speak-enabled` exists in the project root, so
//   touch .speak-enabled      turns the voice on
//   rm .speak-enabled         turns it off
// The file may hold JSON options, e.g. {"maxChars": 400, "clock": 0.9, "smooth": 12}.
//
// Code blocks, links, file paths and markdown are stripped, and only the first sentences up
// to maxChars (default 280) are spoken. Speech runs in a detached process, so the hook
// returns at once; a new reply interrupts one that is still talking.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const LOG = join(tmpdir(), 'sp0256-speak-hook.log');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function log(msg) {
  try { writeFileSync(LOG, `${new Date().toISOString()} ${msg}\n`); } catch { /* best effort */ }
}

function readOptions(projectDir) {
  const flag = join(projectDir, '.speak-enabled');
  if (!existsSync(flag)) return null;
  const opts = { maxChars: 280, clock: 1, smooth: 20 };
  try {
    const raw = readFileSync(flag, 'utf8').trim();
    if (raw) Object.assign(opts, JSON.parse(raw));
  } catch { /* empty or not JSON: defaults */ }
  return opts;
}

// The text of the final assistant message: the assistant text after the last user entry
// (a prompt or a tool result) in the transcript.
function lastReplyFromTranscript(path) {
  const lines = readFileSync(path, 'utf8').trimEnd().split('\n');
  const parts = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    let entry;
    try { entry = JSON.parse(lines[i]); } catch { continue; }
    if (entry.type === 'user') break;
    if (entry.type !== 'assistant' || entry.isSidechain) continue;
    const content = entry.message?.content;
    if (typeof content === 'string') parts.unshift(content);
    else if (Array.isArray(content)) {
      const text = content.filter(b => b.type === 'text').map(b => b.text).join('\n');
      if (text) parts.unshift(text);
    }
  }
  return parts.join('\n').trim();
}

// Markdown -> something worth saying out loud.
export function speakable(md) {
  return md
    .replace(/```[\s\S]*?```/g, ' ')                       // fenced code
    .replace(/^\s*\|.*\|\s*$/gm, ' ')                       // table rows
    .replace(/<[^>]+>/g, ' ')                               // html tags
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')                  // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')                // links -> their text
    .replace(/https?:\/\/\S+/g, ' ')                         // bare urls
    .replace(/`([^`]*)`/g, (_, c) => (/^[\w\s'-]+$/.test(c) && !/[_]/.test(c) ? c : ' ')) // keep plain words only
    .replace(/\S*[\/\\]\S*/g, ' ')                           // leftover paths
    .replace(/^\s*\*\*[^*\n]+\*\*:?\s*$/gm, ' ')              // bold-only lines act as headings
    .replace(/^\s{0,3}#{1,6}.*$/gm, ' ')                      // headings
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '')                 // list markers
    .replace(/[*_~]+/g, '')                                  // emphasis
    .replace(/\s*\n\s*/g, ' . ')                             // line breaks read as pauses
    .replace(/(\s*\.\s*){2,}/g, '. ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '')
    .trim();
}

// Whole sentences up to maxChars (at least the first sentence, cut hard if it's huge).
export function firstSentences(text, maxChars) {
  const sentences = text.match(/[^.!?]+[.!?]*\s*/g) ?? [];
  let out = '';
  for (const s of sentences) {
    if (out && out.length + s.length > maxChars) break;
    out += s;
  }
  return out.slice(0, Math.max(maxChars, 1)).trim();
}

async function main() {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  if (input.stop_hook_active) return;
  const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || join(HERE, '..');
  const opts = readOptions(projectDir);
  if (!opts) return;

  let reply = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : '';
  // The transcript can lag a moment behind the Stop event; give it a few tries.
  for (let tries = 0; !reply && input.transcript_path && tries < 8; tries++) {
    reply = lastReplyFromTranscript(input.transcript_path);
    if (!reply) await sleep(150);
  }
  const text = firstSentences(speakable(reply), opts.maxChars);
  if (!text) { log('nothing to say'); return; }
  log(`speaking: ${text}`);

  const child = spawn(process.execPath, [
    join(HERE, 'speak.mjs'), '--clock', String(opts.clock), '--smooth', String(opts.smooth), text,
  ], { detached: true, stdio: 'ignore' });
  child.unref();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(err => log(`error: ${err.stack || err.message}`));
}
