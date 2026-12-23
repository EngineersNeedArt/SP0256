// English text -> ARPAbet phonemes (NRL rules) -> SP0256-AL2 allophones.
import { RULES } from './nrl-rules.js';

// ---------------------------------------------------------------------------
// 1. Rule engine
// ---------------------------------------------------------------------------

const VOWELS = new Set('AEIOU');
const VOICED = new Set('BDVGJLMNRWZ');
const FRONT = new Set('EIY');
const isLetter = c => c >= 'A' && c <= 'Z';
const isVowel = c => VOWELS.has(c);
const isConsonant = c => isLetter(c) && !isVowel(c);

const COMPILED = Object.fromEntries(Object.entries(RULES).map(([letter, list]) => [
  letter,
  list.map(src => {
    const m = /^(.*)\[(.+)\](.*)=(.*)$/.exec(src);
    if (!m) throw new Error(`Bad rule: ${src}`);
    return { src, left: m[1], match: m[2], right: m[3], out: m[4].trim() ? m[4].trim().split(/\s+/) : [] };
  }),
]));

// Matches the left context, reading the pattern and the text right-to-left from `pos`.
function matchLeft(pattern, text, pos) {
  for (let p = pattern.length - 1; p >= 0; p--) {
    const sym = pattern[p];
    const c = text[pos];
    switch (sym) {
      case ' ': if (c !== undefined && isLetter(c)) return false; pos--; break;
      case '#': if (!isVowel(c)) return false; while (isVowel(text[pos])) pos--; break;
      case ':': while (isConsonant(text[pos])) pos--; break;
      case '^': if (!isConsonant(c)) return false; pos--; break;
      case '.': if (!VOICED.has(c)) return false; pos--; break;
      case '+': if (!FRONT.has(c)) return false; pos--; break;
      case '@':
        if (c === 'H' && 'TCS'.includes(text[pos - 1])) { pos -= 2; break; }
        if (!'TSRDLZNJ'.includes(c) || c === undefined) return false; pos--; break;
      case '&':
        if (c === 'H' && 'CS'.includes(text[pos - 1])) { pos -= 2; break; }
        if (!'SCGZXJ'.includes(c) || c === undefined) return false; pos--; break;
      default: if (c !== sym) return false; pos--;
    }
  }
  return true;
}

// Matches the right context, reading left-to-right from `pos`.
function matchRight(pattern, text, pos) {
  for (const sym of pattern) {
    const c = text[pos];
    switch (sym) {
      case ' ': if (c !== undefined && isLetter(c)) return false; pos++; break;
      case '#': if (!isVowel(c)) return false; while (isVowel(text[pos])) pos++; break;
      case ':': while (isConsonant(text[pos])) pos++; break;
      case '^': if (!isConsonant(c)) return false; pos++; break;
      case '.': if (!VOICED.has(c)) return false; pos++; break;
      case '+': if (!FRONT.has(c)) return false; pos++; break;
      case '@':
        if ('TCS'.includes(c) && c !== undefined && text[pos + 1] === 'H') { pos += 2; break; }
        if (!'TSRDLZNJ'.includes(c) || c === undefined) return false; pos++; break;
      case '&':
        if ('CS'.includes(c) && c !== undefined && text[pos + 1] === 'H') { pos += 2; break; }
        if (!'SCGZXJ'.includes(c) || c === undefined) return false; pos++; break;
      case '%': // ER, E, ES, ED, ING, ELY
        if (c === 'E') {
          pos++;
          if (text[pos] === 'L' && text[pos + 1] === 'Y') pos += 2;
          else if ('RSD'.includes(text[pos]) && text[pos] !== undefined) pos++;
        } else if (c === 'I' && text[pos + 1] === 'N' && text[pos + 2] === 'G') {
          pos += 3;
        } else return false;
        break;
      default: if (c !== sym) return false; pos++;
    }
  }
  return true;
}

// Converts one word (upper-case letters and apostrophes) to phonemes.
// Returns { phonemes, trace } where trace lists the rule used for each chunk of letters.
export function wordToPhonemes(word) {
  const text = ` ${word} `;
  const phonemes = [];
  const trace = [];
  let i = 1;
  while (i < text.length - 1) {
    const rules = COMPILED[text[i]];
    let hit = null;
    if (rules) {
      for (const r of rules) {
        if (text.startsWith(r.match, i) &&
            matchLeft(r.left, text, i - 1) &&
            matchRight(r.right, text, i + r.match.length)) { hit = r; break; }
      }
    }
    if (hit) {
      phonemes.push(...hit.out);
      trace.push({ letters: hit.match, rule: hit.src, out: hit.out });
      i += hit.match.length;
    } else {
      i++; // apostrophes and anything else without rules are skipped
    }
  }
  // Doubled consonant letters ("butter", "summer") come out as doubled phonemes; collapse them.
  const collapsed = phonemes.filter((p, k) => !(k > 0 && p === phonemes[k - 1] && !VOWEL_PH.has(p)));
  return { phonemes: collapsed, trace };
}

// ---------------------------------------------------------------------------
// 2. Text normalisation (numbers, punctuation) and an exceptions dictionary
// ---------------------------------------------------------------------------

// Like the CTS256A-AL2's optional exception EPROM: words the rules get wrong, in ARPAbet.
export const EXCEPTIONS = {
  SAYS: 'S EH Z',
  WOMAN: 'W UH M AX N',
  WOMEN: 'W IH M IH N',
  MANY: 'M EH N IY',
  BEEN: 'B IH N',
  BUSY: 'B IH Z IY',
  OK: 'OW K EY',
  // Number words matter because digits are spelled out before the rules run.
  ZERO: 'Z IH R OW',
  SEVEN: 'S EH V AX N',
  ELEVEN: 'IH L EH V AX N',
  HUNDRED: 'HH AH N D R AX D',
  THOUSAND: 'TH AW Z AX N D',
  MILLION: 'M IH L Y AX N',
  BILLION: 'B IH L Y AX N',
  HOUSE: 'HH AW S',
  MACHINE: 'M AX SH IY N',
  ERROR: 'EH R ER',
  // Names. NG isn't the literal phoneme here, but on the chip it sounds better than NN1.
  LAINE: 'L EY NG',
};

const ONES = ['ZERO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN',
  'ELEVEN', 'TWELVE', 'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN', 'SEVENTEEN', 'EIGHTEEN', 'NINETEEN'];
const TENS = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY', 'SIXTY', 'SEVENTY', 'EIGHTY', 'NINETY'];
const SCALES = [[1e9, 'BILLION'], [1e6, 'MILLION'], [1e3, 'THOUSAND'], [100, 'HUNDRED']];

function numberWords(n) {
  if (n < 20) return [ONES[n]];
  if (n < 100) return n % 10 ? [TENS[Math.floor(n / 10)], ONES[n % 10]] : [TENS[n / 10]];
  for (const [size, name] of SCALES) {
    if (n >= size) {
      const rest = n % size;
      return [...numberWords(Math.floor(n / size)), name, ...(rest ? numberWords(rest) : [])];
    }
  }
  return [];
}

function digitsToWords(str) {
  const [whole, frac] = str.split('.');
  // Long numbers and ones with a leading zero ("0256", part numbers) are read digit by digit.
  const byDigit = whole.length > 12 || (whole.length > 1 && whole[0] === '0');
  const words = byDigit ? [...whole].map(d => ONES[+d]) : numberWords(parseInt(whole, 10));
  if (frac) words.push('POINT', ...[...frac].map(d => ONES[+d]));
  return words;
}

// Letter names, for spelling out acronyms such as "NRL" or "SP".
const LETTER_NAMES = {
  A: 'EY', B: 'B IY', C: 'S IY', D: 'D IY', E: 'IY', F: 'EH F', G: 'JH IY', H: 'EY CH', I: 'AY',
  J: 'JH EY', K: 'K EY', L: 'EH L', M: 'EH M', N: 'EH N', O: 'OW', P: 'P IY', Q: 'K Y UW', R: 'AA R',
  S: 'EH S', T: 'T IY', U: 'Y UW', V: 'V IY', W: 'D AH B AX L Y UW', X: 'EH K S', Y: 'W AY', Z: 'Z IY',
};

// An all-capitals word with no vowel letters can't be pronounced as a word, so spell it.
const isAcronym = w => w.length >= 2 && w.length <= 6 && /^[A-Z]+$/.test(w) && !/[AEIOU]/.test(w);

// Splits text into a token list: { word }, { word, phonemes } (spelled), or { pause: 'PA4' | 'PA5' }.
export function tokenize(text) {
  const tokens = [];
  const re = /(\d+(?:\.\d+)?)|([A-Za-z]+(?:'[A-Za-z]+)*)|([,;:\-–—()])|([.!?]+)/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[1]) digitsToWords(m[1]).forEach(w => tokens.push({ word: w }));
    else if (m[2] && isAcronym(m[2])) {
      for (const ch of m[2]) tokens.push({ word: ch, phonemes: LETTER_NAMES[ch].split(' ') });
    }
    else if (m[2]) tokens.push({ word: m[2].toUpperCase() });
    else if (m[3]) tokens.push({ pause: 'PA4' });
    else if (m[4]) tokens.push({ pause: 'PA5' });
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// 3. Phonemes -> SP0256 allophones
// ---------------------------------------------------------------------------

const VOWEL_PH = new Set(['IY', 'IH', 'EY', 'EH', 'AE', 'AA', 'AO', 'OW', 'UH', 'UW', 'ER', 'AX', 'AH', 'AY', 'AW', 'OY']);
const FRONT_PH = new Set(['IY', 'IH', 'EY', 'EH', 'AE', 'Y']);
const SIMPLE = {
  IY: 'IY', IH: 'IH', EY: 'EY', EH: 'EH', AE: 'AE', AA: 'AA', AO: 'AO', OW: 'OW', UH: 'UH',
  AX: 'AX', AH: 'AX', AY: 'AY', AW: 'AW', OY: 'OY',
  P: 'PP', F: 'FF', V: 'VV', TH: 'TH', S: 'SS', Z: 'ZZ', SH: 'SH', ZH: 'ZH',
  M: 'MM', NG: 'NG', L: 'LL', W: 'WW', WH: 'WH', CH: 'CH', JH: 'JH',
};
// Vowel + R combinations the chip has a single allophone for.
const R_COLORED = { AA: 'AR', AO: 'OR', EH: 'XR', IY: 'YR', IH: 'YR' };

// Picks context-dependent allophones following the guidance in the SP0256-AL2 datasheet.
export function phonemesToAllophones(ph, { closures = true } = {}) {
  const out = [];
  const nVowels = ph.filter(p => VOWEL_PH.has(p)).length;
  for (let i = 0; i < ph.length; i++) {
    const p = ph[i], prev = ph[i - 1], next = ph[i + 1];
    const initial = i === 0;
    const final = i === ph.length - 1;
    const nextVowel = next !== undefined && VOWEL_PH.has(next);
    const prevConsonant = prev !== undefined && !VOWEL_PH.has(prev);

    // Vowel followed by R (and not then by another vowel) -> one r-coloured allophone.
    if (R_COLORED[p] && next === 'R' && !VOWEL_PH.has(ph[i + 2])) {
      out.push(R_COLORED[p]); i++; continue;
    }
    // Word-final "AX L" -> syllabic EL ("saddle").
    if (p === 'AX' && next === 'L' && i + 1 === ph.length - 1 && prevConsonant) {
      out.push('EL'); i++; continue;
    }

    let a;
    switch (p) {
      case 'B': a = initial && nextVowel ? 'BB2' : 'BB1'; break;
      case 'D': a = initial || next === 'R' || next === 'W' ? 'DD2' : 'DD1'; break;
      case 'G':
        if (final || (!nextVowel && next !== 'L' && next !== 'R')) a = 'GG3';
        else if (FRONT_PH.has(next) || next === 'L' || next === 'R') a = 'GG2';
        else a = 'GG1';
        break;
      case 'K':
        if (prev === 'S' || final || !nextVowel) a = 'KK2';
        else a = FRONT_PH.has(next) ? 'KK1' : 'KK3';
        if (next === 'Y') a = 'KK1';
        break;
      case 'T': a = initial || next === 'R' || next === 'W' ? 'TT2' : 'TT1'; break;
      case 'HH': a = FRONT_PH.has(next) ? 'HH1' : 'HH2'; break;
      case 'DH': a = initial ? 'DH1' : 'DH2'; break;
      case 'N': a = initial ? 'NN2' : 'NN1'; break;
      case 'R': a = prevConsonant ? 'RR2' : 'RR1'; break;
      case 'Y': a = initial ? 'YY2' : 'YY1'; break;
      case 'UW': a = prev === 'Y' ? 'UW1' : 'UW2'; break;
      case 'ER': a = nVowels > 1 ? 'ER1' : 'ER2'; break;
      default: a = SIMPLE[p];
    }
    if (!a) continue;

    // The samples are trimmed, so the silent closure before a stop is missing. The datasheet
    // suggests a short pause before stops; add one inside words (between words there's a gap already).
    if (closures && !initial && out.length) {
      if (['PP', 'TT1', 'TT2', 'KK1', 'KK2', 'KK3', 'CH'].includes(a)) out.push('PA2');
      else if (['BB1', 'BB2', 'DD1', 'DD2', 'GG1', 'GG2', 'GG3', 'JH'].includes(a)) out.push('PA1');
    }
    out.push(a);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 4. Whole pipeline
// ---------------------------------------------------------------------------

// Returns { allophones: string[], words: [{ word, phonemes, allophones, source, trace }] }.
export function textToAllophones(text, { wordGap = 'PA2', closures = true } = {}) {
  const words = [];
  const allophones = [];
  for (const tok of tokenize(text)) {
    if (tok.pause) {
      // A clause pause replaces the ordinary word gap.
      if (allophones.length && allophones.at(-1).startsWith('PA')) allophones.pop();
      if (allophones.length) allophones.push(tok.pause);
      continue;
    }
    let phonemes, trace = [], source;
    const bare = tok.word.replace(/'/g, '');
    if (tok.phonemes) {
      phonemes = tok.phonemes;
      source = 'spelled';
    } else if (EXCEPTIONS[tok.word] || EXCEPTIONS[bare]) {
      phonemes = (EXCEPTIONS[tok.word] || EXCEPTIONS[bare]).split(' ');
      source = 'exception';
    } else {
      ({ phonemes, trace } = wordToPhonemes(tok.word));
      source = 'rules';
    }
    const allo = phonemesToAllophones(phonemes, { closures });
    words.push({ word: tok.word, phonemes, allophones: allo, source, trace });
    if (allophones.length && !allophones.at(-1).startsWith('PA') && wordGap) allophones.push(wordGap);
    allophones.push(...allo);
  }
  if (allophones.length && !allophones.at(-1).startsWith('PA')) allophones.push('PA4');
  return { allophones, words };
}
