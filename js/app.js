import { ALLOPHONES, GROUPS, BY_CODE } from './allophones.js';
import { SpeechEngine } from './audio.js';
import { textToAllophones } from './text2allophone.js';

const $ = id => document.getElementById(id);
const engine = new SpeechEngine();

// ---------- sequence state ----------
// items: [{ code, ws }] — ws marks the first allophone of a word (only set by Speak), for spacing.
// Exactly one of these is "active": a selected token (sel), or an insertion point (caret, 0..n).
let items = [];
let sel = null;
let caret = 0;
let justDragged = false; // swallows the click that follows a drag

const hex = a => '0x' + a.addr.toString(16).toUpperCase().padStart(2, '0');

// ---------- status toast ----------
let statusTimer;
function status(msg, { error = false, sticky = false } = {}) {
  const el = $('status');
  el.textContent = msg;
  el.className = 'status' + (error ? ' err' : '');
  clearTimeout(statusTimer);
  if (!sticky) statusTimer = setTimeout(() => el.classList.add('hide'), 2200);
}

const groupColor = code => {
  const a = BY_CODE.get(code);
  return a ? `var(--g-${a.group})` : 'var(--bad)';
};

const audition = code => {
  const a = BY_CODE.get(code);
  if (a && !a.pauseMs) engine.play([code]);
};

// ---------- palette ----------
function buildPalette() {
  const root = $('palette');
  for (const g of GROUPS) {
    const div = document.createElement('div');
    div.className = 'group';
    div.style.setProperty('--gc', `var(--g-${g.id})`);
    div.innerHTML = `<h3>${g.label}</h3><div class="group-items"></div>`;
    for (const a of ALLOPHONES.filter(x => x.group === g.id)) {
      const b = document.createElement('button');
      b.className = 'pal';
      b.title = `${a.code} — address ${hex(a)}`;
      b.innerHTML = `<b>${a.code}</b><small>${a.example}</small>`;
      b.addEventListener('pointerdown', e => startDrag(e, { code: a.code }, b));
      b.addEventListener('click', e => {
        if (justDragged) return;
        audition(a.code);
        if (!e.shiftKey) placeCode(a.code);
        b.classList.add('flash');
        setTimeout(() => b.classList.remove('flash'), 150);
      });
      div.lastElementChild.appendChild(b);
    }
    root.appendChild(div);
  }
}

// Palette click: replace the selected token, or insert at the caret.
function placeCode(code) {
  if (sel !== null) {
    items[sel] = { ...items[sel], code };
  } else {
    items.splice(caret, 0, { code, ws: false });
    caret++;
  }
  changed();
}

// ---------- gibberish ----------
// Random allophones, in the spirit of Q*bert's cursing (which strung random phonemes through a
// Votrax SC-01). "Word-like" mode builds rough syllables so it sounds more like a language.
const pick = list => list[Math.floor(Math.random() * list.length)];
const SOUNDING = ALLOPHONES.filter(a => !a.pauseMs).map(a => a.code);
const NUCLEI = ALLOPHONES.filter(a => ['vowel', 'diphthong', 'rcolored'].includes(a.group)).map(a => a.code);
const ONSETS = ALLOPHONES.filter(a => ['stop', 'fricative', 'affricate', 'nasal', 'resonant'].includes(a.group) && a.code !== 'EL').map(a => a.code);
const CODAS = ['PP', 'TT1', 'KK2', 'BB1', 'DD1', 'GG3', 'FF', 'VV', 'SS', 'ZZ', 'SH', 'TH', 'CH', 'JH', 'MM', 'NN1', 'NG', 'LL', 'EL'];

function gibberish(n, wordLike) {
  if (!wordLike) return Array.from({ length: n }, () => pick(SOUNDING));
  const out = [];
  let sounding = 0;
  while (sounding < n) {
    if (out.length) out.push(pick(['PA2', 'PA2', 'PA3', 'PA4']));
    const syllables = 1 + Math.floor(Math.random() * 3);
    for (let s = 0; s < syllables && sounding < n; s++) {
      const syl = [];
      if (Math.random() < 0.85) syl.push(pick(ONSETS));
      syl.push(pick(NUCLEI));
      if (Math.random() < 0.35) syl.push(pick(CODAS));
      for (const c of syl) if (sounding < n) { out.push(c); sounding++; }
    }
  }
  return out;
}

function randomize() {
  const n = Math.max(1, Math.min(99, parseInt($('rand-n').value, 10) || 14));
  const codes = gibberish(n, $('rand-wordlike').checked);
  if ($('rand-pitch').checked) {
    const clock = +(0.7 + Math.random() * 0.6).toFixed(2);
    $('clock').value = clock;
    $('clock').dispatchEvent(new Event('input'));
  }
  // Insert after the selected token, or at the insert point.
  const at = sel !== null ? sel + 1 : caret;
  items.splice(at, 0, ...codes.map(code => ({ code, ws: false })));
  sel = null;
  caret = at + codes.length;
  changed();
  // Play just the new gibberish, highlighting it in place.
  const idx = codes.map((_, k) => at + k);
  engine.play(codes, i => highlight(i, idx));
}

// ---------- sequence editing ----------
function setItems(list, { keepText = false } = {}) {
  items = list;
  sel = null;
  caret = items.length;
  changed({ keepText });
}

function changed({ keepText = false } = {}) {
  if (sel !== null && sel >= items.length) sel = items.length ? items.length - 1 : null;
  caret = Math.min(caret, items.length);
  if (!keepText) $('seq-text').value = items.map(i => i.code).join(' ');
  renderSeq();
}

function select(i) {
  sel = i;
  renderSeq();
}

function setCaret(i) {
  sel = null;
  caret = i;
  renderSeq();
}

function removeAt(i) {
  items.splice(i, 1);
  changed();
}

function deleteActive() {
  if (sel !== null) {
    removeAt(sel);
    if (!items.length) { sel = null; caret = 0; renderSeq(); }
  } else if (caret > 0) {
    caret--;
    removeAt(caret);
  }
}

function move(from, to) { // `to` is an insertion index in the list before removal
  if (to === from || to === from + 1) { sel = from; renderSeq(); return; }
  const [it] = items.splice(from, 1);
  if (to > from) to--;
  items.splice(to, 0, it);
  sel = to;
  changed();
}

function parseCodes(text) {
  return text.toUpperCase().split(/[\s,]+/).filter(Boolean).map(code => ({ code, ws: false }));
}

// ---------- sequence rendering ----------
// The strip is: gap0, chip0, gap1, chip1, … chipN-1, gapN. Gaps are click targets for the
// insertion point and show the caret / drop position.
function renderSeq() {
  const root = $('sequence');
  root.innerHTML = '';
  const gap = i => {
    const g = document.createElement('span');
    g.className = 'gap' + (sel === null && caret === i ? ' caret' : '') + (items[i]?.ws && i > 0 ? ' word' : '');
    g.dataset.gap = i;
    g.addEventListener('click', e => { e.stopPropagation(); setCaret(i); });
    return g;
  };
  root.appendChild(gap(0));
  items.forEach((it, i) => {
    const a = BY_CODE.get(it.code);
    const chip = document.createElement('span');
    chip.className = 'seq-chip' + (a ? (a.pauseMs ? ' pause' : '') : ' bad') + (sel === i ? ' selected' : '');
    chip.style.setProperty('--gc', groupColor(it.code));
    chip.textContent = it.code;
    chip.dataset.index = i;
    chip.title = a ? `${a.example} · ${hex(a)}` : 'Unknown allophone';

    const x = document.createElement('span');
    x.className = 'x';
    x.textContent = '×';
    x.title = 'Remove';
    x.addEventListener('click', e => { e.stopPropagation(); if (sel === i) sel = null; else if (sel > i) sel--; if (caret > i) caret--; removeAt(i); });
    chip.appendChild(x);

    chip.addEventListener('click', e => {
      e.stopPropagation();
      if (justDragged) return;
      if (sel === i) { setCaret(i + 1); return; } // click again to deselect
      select(i);
      audition(it.code);
      $('sequence').focus({ preventScroll: true });
    });
    chip.addEventListener('pointerdown', e => { if (!e.target.classList.contains('x')) startDrag(e, { from: i, code: it.code }, chip); });
    root.appendChild(chip);
    root.appendChild(gap(i + 1));
  });

  const valid = items.map(i => BY_CODE.get(i.code)).filter(Boolean);
  $('bytes').textContent = valid.map(hex).join(' ');
}

// ---------- drag and drop ----------
// Pointer-event dragging (rather than HTML5 drag-and-drop) so it behaves the same with mouse,
// pen and touch. Works for reordering tokens and for dragging allophones in from the palette.
function dropIndexAt(x, y) {
  const el = document.elementFromPoint(x, y);
  const root = $('sequence');
  if (!el || !root.contains(el)) return null;
  const t = el.closest('.seq-chip, .gap');
  if (!t) return items.length;
  if (t.classList.contains('gap')) return +t.dataset.gap;
  const r = t.getBoundingClientRect();
  const i = +t.dataset.index;
  return x < r.left + r.width / 2 ? i : i + 1;
}

function clearDrop() {
  for (const g of $('sequence').querySelectorAll('.gap.drop')) g.classList.remove('drop');
}

function startDrag(e, payload, source) {
  if (e.button !== 0) return;
  const x0 = e.clientX, y0 = e.clientY;
  let ghost = null;
  const onMove = ev => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return; // still a click
      ghost = document.createElement('div');
      ghost.className = 'drag-ghost';
      ghost.textContent = payload.code;
      ghost.style.setProperty('--gc', groupColor(payload.code));
      document.body.appendChild(ghost);
      document.body.classList.add('is-dragging');
      if (payload.from !== undefined) source.classList.add('dragging');
    }
    ghost.style.transform = `translate(${ev.clientX + 8}px, ${ev.clientY + 8}px)`;
    clearDrop();
    const idx = dropIndexAt(ev.clientX, ev.clientY);
    if (idx !== null) $('sequence').querySelector(`.gap[data-gap="${idx}"]`)?.classList.add('drop');
  };
  const onUp = ev => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (!ghost) return;
    ghost.remove();
    source.classList.remove('dragging');
    document.body.classList.remove('is-dragging');
    clearDrop();
    justDragged = true;
    setTimeout(() => { justDragged = false; }, 0);
    const idx = ev.type === 'pointerup' ? dropIndexAt(ev.clientX, ev.clientY) : null;
    if (idx === null) return;
    if (payload.from !== undefined) {
      move(payload.from, idx);
    } else {
      items.splice(idx, 0, { code: payload.code, ws: false });
      sel = idx;
      changed();
      audition(payload.code);
    }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// ---------- keyboard ----------
function wireKeys() {
  const root = $('sequence');
  root.addEventListener('keydown', e => {
    const n = items.length;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      e.preventDefault();
      if (e.altKey && sel !== null) {
        const to = sel + dir;
        if (to >= 0 && to < n) move(sel, dir > 0 ? to + 1 : to);
        return;
      }
      if (sel !== null) {
        const to = sel + dir;
        if (to >= 0 && to < n) { select(to); audition(items[to].code); }
      } else {
        const to = dir < 0 ? caret - 1 : caret; // step from caret onto the neighbouring token
        if (to >= 0 && to < n) { select(to); audition(items[to].code); }
      }
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      deleteActive();
    } else if (e.key === 'Escape') {
      setCaret(items.length);
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      playSeq();
    }
  });
  // Clicking empty space in the strip puts the caret at the end.
  root.addEventListener('click', e => { if (e.target === root) setCaret(items.length); });
}

// ---------- playback ----------
function highlight(segIndex, validIdx) {
  const root = $('sequence');
  for (const c of root.querySelectorAll('.playing')) c.classList.remove('playing');
  if (segIndex >= 0) root.querySelector(`.seq-chip[data-index="${validIdx[segIndex]}"]`)?.classList.add('playing');
}

function playSeq() {
  // Map rendered segments back to chip positions (unknown codes are skipped by the engine).
  const validIdx = items.map((it, i) => (BY_CODE.has(it.code) ? i : -1)).filter(i => i >= 0);
  const codes = validIdx.map(i => items[i].code);
  if (!codes.length) { status('Nothing to play'); return; }
  engine.play(codes, i => highlight(i, validIdx));
}

// ---------- English ----------
function speakText() {
  const { allophones, words } = textToAllophones($('text-in').value, {
    wordGap: $('word-gap').value,
    closures: $('closures').checked,
  });
  const list = allophones.map(code => ({ code, ws: false }));
  // Mark where each word starts in the flat sequence so the strip can space them.
  let pos = 0;
  for (const w of words) {
    const idx = allophones.indexOf(w.allophones[0], pos);
    if (idx >= 0) { list[idx].ws = true; pos = idx + w.allophones.length; }
  }
  setItems(list);
  renderBreakdown(words);
  playSeq();
}

function renderBreakdown(words) {
  const root = $('breakdown');
  root.innerHTML = '';
  for (const w of words) {
    const d = document.createElement('div');
    d.className = 'word';
    d.title = 'Click to hear this word · details show the NRL rule that fired for each letter group';
    const rules = w.trace.map(t => `${t.letters.padEnd(6)} ${t.rule.padEnd(16)} → ${t.out.join(' ') || '(silent)'}`);
    d.innerHTML = `
      <div class="w">${w.word}<span class="src ${w.source}">${w.source}</span></div>
      <div class="ph">${w.phonemes.join(' ')}</div>
      <div class="al">${w.allophones.join(' ')}</div>
      <div class="rules">${rules.map(r => `<div>${escapeHtml(r)}</div>`).join('')}</div>`;
    d.addEventListener('click', () => {
      engine.play(w.allophones);
      if (w.trace.length) d.classList.toggle('open');
    });
    root.appendChild(d);
  }
}

const escapeHtml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- sliders with a default ----------
// A notch marks the default (in the markup); while dragging, the thumb snaps to it when close,
// like a detent; double-clicking the slider or pressing the ↺ button returns to it.
function withDefault(id) {
  const input = $(id);
  const reset = $(`${id}-reset`);
  const def = +input.dataset.default;
  const zone = (+input.max - +input.min) * 0.03;
  let dragging = false;
  const set = v => { input.value = v; input.dispatchEvent(new Event('input')); };
  input.addEventListener('pointerdown', () => { dragging = true; });
  window.addEventListener('pointerup', () => { dragging = false; });
  input.addEventListener('input', () => {
    // Snap only for pointer drags: arrow keys must still be able to step off the default.
    if (dragging && +input.value !== def && Math.abs(+input.value - def) < zone) input.value = def;
    reset.hidden = +input.value === def;
  });
  input.addEventListener('dblclick', () => set(def));
  reset.addEventListener('click', () => set(def));
}

// ---------- wiring ----------
function wire() {
  $('play').addEventListener('click', playSeq);
  $('stop').addEventListener('click', () => { engine.stop(); highlight(-1, []); });
  $('delete').addEventListener('click', deleteActive);
  $('clear').addEventListener('click', () => setItems([]));
  $('seq-text').addEventListener('input', e => setItems(parseCodes(e.target.value), { keepText: true }));
  $('seq-text').addEventListener('keydown', e => { if (e.key === 'Enter') playSeq(); });
  $('speak').addEventListener('click', speakText);
  $('text-in').addEventListener('keydown', e => { if (e.key === 'Enter') speakText(); });

  // Must be registered before the sliders' own input handlers, so they see the snapped value.
  withDefault('clock');
  withDefault('smooth');
  $('clock').addEventListener('input', e => {
    engine.options.clock = +e.target.value;
    $('clock-out').textContent = (3.12 * engine.options.clock).toFixed(2) + ' MHz';
  });
  $('smooth').addEventListener('input', e => {
    engine.options.transitionMs = +e.target.value;
    $('smooth-out').textContent = e.target.value === '0' ? 'off' : `${e.target.value} ms`;
  });
  $('filter').addEventListener('change', e => { engine.options.filter = e.target.checked; });

  $('download').addEventListener('click', async () => {
    const codes = items.map(i => i.code).filter(c => BY_CODE.has(c));
    if (!codes.length) { status('Nothing to export'); return; }
    const blob = await engine.exportWav(codes);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'sp0256.wav';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('randomize').addEventListener('click', randomize);
  $('copy-bytes').addEventListener('click', async () => {
    const text = $('bytes').textContent;
    if (!text) return;
    await navigator.clipboard.writeText(text);
    status('Copied chip addresses');
  });

  wireKeys();
}

async function main() {
  buildPalette();
  wire();
  setItems(parseCodes('HH1 EH LL AX OW PA4'));
  if (location.protocol === 'file:') {
    status('Open this through a local web server (see README) — browsers block loading the samples from file://', { error: true, sticky: true });
    return;
  }
  try {
    await engine.load();
    status('Samples loaded');
  } catch (e) {
    console.error(e);
    status(e.message, { error: true, sticky: true });
  }
}

main();
