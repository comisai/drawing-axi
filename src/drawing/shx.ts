// Text that CAD programs draw with stroke (SHX) fonts is kept in the PDF as
// the characters the drafter's font was fed, not as what the sheet shows:
// - `%%C`, `%%D` and `%%P` stand for the diameter, degree and plus-minus signs;
// - a Hebrew stroke font takes the Latin keys of the Israeli keyboard, and
//   draws right to left, so digits and Latin letters inside it are stored
//   back to front;
// - older fonts take DOS Hebrew bytes, which reach the PDF as Windows-1252
//   punctuation, in the order they appear on the sheet.
// Each rule is applied only where the result reads as Hebrew; anything else
// is left as stored.

import { decodeText } from '../pdf/document.ts';
import type { Label } from './model.ts';

const KEYS = "qwertyuiopasdfghjkl;'zxcvbnm,./";
const HEBREW =
  "/'\u05e7\u05e8\u05d0\u05d8\u05d5\u05df\u05dd\u05e4\u05e9\u05d3\u05d2\u05db\u05e2\u05d9\u05d7\u05dc\u05da\u05e3,\u05d6\u05e1\u05d1\u05d4\u05e0\u05de\u05e6\u05ea\u05e5.";
const KEY_MAP = new Map<string, string>();
[...KEYS].forEach((k, i) => {
  KEY_MAP.set(k, [...HEBREW][i] as string);
});

const FINALS = new Set('\u05da\u05dd\u05df\u05e3\u05e5');
const isHebrew = (c: string | undefined): boolean =>
  c !== undefined && c >= '\u05d0' && c <= '\u05ea';
const isRtl = (c: string | undefined): boolean =>
  c !== undefined && c >= '\u0590' && c <= '\u08ff';
const isLatin = (c: string | undefined): boolean =>
  c !== undefined && /[A-Za-z0-9]/.test(c);
const JOINERS = new Set('.,/\\:"\'%=+-_xX\u00d8\u00d7\u00b0\u00b1#&*');
const MIRROR: Record<string, string> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '<': '>',
  '>': '<',
  '{': '}',
  '}': '{',
};

/** `%%C`, `%%D`, `%%P`, `%%U`, `%%O`, `%%%` and `%%nnn`. */
export function controlCodes(raw: string): string {
  return raw.replace(/%%(\d{3}|[A-Za-z%])/g, (all, code: string) => {
    switch (code.toLowerCase()) {
      case 'c':
        return '\u00d8';
      case 'd':
        return '\u00b0';
      case 'p':
        return '\u00b1';
      case 'u':
      case 'o':
      case 'k':
        return '';
      case '%':
        return '%';
      default: {
        const n = Number(code);
        return Number.isInteger(n) && n >= 32 ? String.fromCharCode(n) : all;
      }
    }
  });
}

/**
 * Put digits and Latin letters inside right-to-left text back in reading
 * order, and turn brackets the way they face on the sheet.
 */
function orderRuns(chars: string[]): string[] {
  const out = [...chars];
  const inRun = new Array<boolean>(out.length).fill(false);
  let i = 0;
  while (i < out.length) {
    if (!isLatin(out[i])) {
      i++;
      continue;
    }
    let end = i;
    for (let j = i + 1; j < out.length; j++) {
      const c = out[j] as string;
      if (isLatin(c)) end = j;
      else if (!JOINERS.has(c)) break;
    }
    let start = i;
    // An inch or foot mark stored before a number follows it on the sheet.
    if (
      (out[start - 1] === '"' || out[start - 1] === "'") &&
      !isHebrew(out[start - 2])
    )
      start--;
    const run = out.slice(start, end + 1).reverse();
    for (let k = 0; k < run.length; k++) {
      out[start + k] = run[k] as string;
      inRun[start + k] = true;
    }
    i = end + 1;
  }
  return out.map((c, k) => (inRun[k] ? c : (MIRROR[c] ?? c)));
}

/** Text stored in the order it appears, left to right, as most PDFs do. */
export function visualToLogical(text: string): string {
  const chars = [...text];
  if (!chars.some(isRtl)) return text;
  return orderRuns(chars.reverse()).join('');
}

function keyed(text: string): string {
  return [...text].map((c) => KEY_MAP.get(c) ?? c).join('');
}

/** Whether keyboard-mapped text reads as Hebrew. */
function plausibleHebrew(mapped: string): boolean {
  if (/[@~^`|]|:\/\//.test(mapped)) return false;
  const chars = [...mapped];
  let letters = 0;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] as string;
    if (!isHebrew(c)) continue;
    letters++;
    // A final letter ends a word and never stands alone.
    if (FINALS.has(c) && (!isHebrew(chars[i - 1]) || isHebrew(chars[i + 1])))
      return false;
    // One letter between digits is a Latin x or similar, not a word.
    if (/\d/.test(chars[i - 1] ?? '') && /\d/.test(chars[i + 1] ?? ''))
      return false;
  }
  if (letters >= 2) return true;
  return letters === 1 && /[\u05d0-\u05ea]['".]/.test(mapped);
}

// DOS Hebrew (code page 862) puts alef to tav on bytes 0x80 to 0x9A. Such
// text reaches the file as the Windows-1252 characters for those bytes. A
// byte Windows-1252 leaves undefined (0x81, 0x8D, 0x8F, 0x90) arrives as the
// C1 control of the same value, as Windows converts it, and so does every such
// byte of a comment stored as bytes, which the reader keeps as they are
// (`strokeFontText`). Both spellings of a byte map to its letter.
const CP1252_HIGH_POINTS = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0, 0x017d, 0, 0, 0x2018, 0x2019, 0x201c, 0x201d,
  0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161,
];
const DOS_BYTE = new Map<string, number>();
CP1252_HIGH_POINTS.forEach((point, index) => {
  DOS_BYTE.set(String.fromCharCode(0x80 + index), 0x80 + index);
  if (point) DOS_BYTE.set(String.fromCharCode(point), 0x80 + index);
});

// Windows-1252 for the C1 controls 0x9B to 0x9F, past the DOS Hebrew letters.
const CP1252_TAIL = [0x203a, 0x0153, 0, 0x017e, 0x0178];

/**
 * The text of a stroke-font comment. A UTF-16 or UTF-8 string is read as
 * such. A string of bytes holds the font's own byte values, not
 * PDFDocEncoding, so bytes 0x80 to 0x9F stay as the C1 controls of the same
 * value, for the DOS Hebrew decoding to read; other bytes read as
 * PDFDocEncoding, as before.
 */
export function strokeFontText(bytes: Uint8Array): string {
  const bom =
    (bytes[0] === 0xfe && bytes[1] === 0xff) ||
    (bytes[0] === 0xff && bytes[1] === 0xfe) ||
    (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf);
  if (bom) return decodeText(bytes);
  let out = '';
  for (const b of bytes)
    out +=
      b >= 0x80 && b <= 0x9f
        ? String.fromCharCode(b)
        : decodeText(Uint8Array.of(b));
  return out;
}

/** C1 controls left in text that is not DOS Hebrew read as Windows-1252. */
function windows1252(text: string): string {
  return text.replace(/[\u0080-\u009f]/g, (c) => {
    const byte = c.charCodeAt(0);
    const point =
      byte <= 0x9a ? CP1252_HIGH_POINTS[byte - 0x80] : CP1252_TAIL[byte - 0x9b];
    return point ? String.fromCharCode(point) : c;
  });
}

function dosHebrew(text: string): string | null {
  const chars = [...text];
  let mapped = 0;
  let others = 0;
  const out = chars.map((c) => {
    const byte = DOS_BYTE.get(c);
    if (byte !== undefined) {
      mapped++;
      return String.fromCharCode(0x05d0 + byte - 0x80);
    }
    if (/[A-Za-z]/.test(c)) others++;
    return c;
  });
  if (mapped < 3 || others > mapped) return null;
  return orderRuns(out.reverse()).join('');
}

// Some PDF writers convert a DOS Hebrew font's bytes through a code page that
// lacks some of them, and write a space for each byte they cannot convert. A
// word then loses letters with no mark in the label: a writer that cannot
// convert nun stores `קו ניקוז` as `קו  יקוז`. Two signs give the loss away.
//
// On the sheet: the commonest letters of Hebrew text never occur. Each of
// these eight is 5% or more of the letters of ordinary Hebrew, so a real text
// of 40 letters misses three of them about 3 times in 1,000, and one of 60
// under once in 20,000, while a writer that drops a byte drops that letter
// everywhere. This is a
// property of the language, not of an office, so no option changes it; a
// label it marks keeps its text in `labels`, marked, and nothing is guessed.
const COMMON_LETTERS = [...'\u05d9\u05d5\u05d4\u05dc\u05de\u05d0\u05e8\u05ea'];
const MIN_SHEET_LETTERS = 40;
const MAX_MISSING_COMMON = 2;
// Final forms count as their letter.
const BASE_LETTER: Record<string, string> = {
  '\u05da': '\u05db',
  '\u05dd': '\u05de',
  '\u05df': '\u05e0',
  '\u05e3': '\u05e4',
  '\u05e5': '\u05e6',
};

/**
 * In one label: a Hebrew letter standing alone as a word. Hebrew writes no
 * word of one letter; one letter alone is an abbreviation with a mark after
 * it (`ק'`, `א.`) or a whole label, such as a grid line's name.
 */
function loneLetter(text: string): boolean {
  const words = text.trim().split(/\s+/);
  return words.length > 1 && words.some((w) => /^[\u05d0-\u05ea]$/.test(w));
}

/**
 * Whether the sheet's DOS Hebrew labels together lack common letters. A
 * letter the drafter's program wrote as a `%%nnn` code reached the file
 * whatever the writer's code page, so it does not count: one writer codes
 * some letters that way and leaves spaces for the same letters elsewhere.
 */
function sheetLostLetters(stored: string[]): boolean {
  const seen = new Set<string>();
  let letters = 0;
  for (const raw of stored)
    for (const c of raw.replace(/%%\d{3}/g, '')) {
      const byte = DOS_BYTE.get(c);
      if (byte === undefined) continue;
      const letter = String.fromCharCode(0x05d0 + byte - 0x80);
      letters++;
      seen.add(BASE_LETTER[letter] ?? letter);
    }
  if (letters < MIN_SHEET_LETTERS) return false;
  const missing = COMMON_LETTERS.filter((c) => !seen.has(c)).length;
  return missing > MAX_MISSING_COMMON;
}

/** Fill in `text` for stroke-font comments; other labels keep their raw text. */
export function decodeLabels(labels: Label[]): void {
  const cleaned = labels.map((l) =>
    l.source === 'shx' ? controlCodes(l.raw) : l.raw,
  );
  // Does this drawing use a keyboard-mapped Hebrew font at all? Latin words
  // rarely survive the mapping, so the longer labels decide.
  let samples = 0;
  let plausible = 0;
  labels.forEach((l, i) => {
    const s = cleaned[i] as string;
    if (l.source !== 'shx' || (s.match(/[a-z]/g)?.length ?? 0) < 4) return;
    samples++;
    // A Latin code in brackets after the words does not count against them.
    const words = s.trim().replace(/\s*\)[A-Za-z]{1,3}\(\s*$/, '');
    if (plausibleHebrew(keyed(words))) plausible++;
  });
  const hebrewKeys = samples >= 3 && plausible / samples >= 0.6;
  const dosLabels: Label[] = [];
  labels.forEach((l, i) => {
    const stored = cleaned[i] as string;
    if (l.source !== 'shx') {
      l.text = stored.trim();
      return;
    }
    const dos = dosHebrew(stored);
    if (dos !== null) {
      l.text = dos.trim();
      dosLabels.push(l);
      return;
    }
    const s = windows1252(stored);
    if (hebrewKeys && /[a-z]/.test(s)) {
      const hebrew = (text: string) =>
        orderRuns([...keyed(text)])
          .join('')
          .replace(/(?<=[\u05d0-\u05ea])''(?=[\u05d0-\u05ea])/g, '"')
          .trim();
      if (plausibleHebrew(keyed(s))) {
        l.text = hebrew(s);
        return;
      }
      // A system code in brackets after the words, such as (O) or (OD),
      // was typed in Latin letters and is stored back to front.
      const coded = /^(.*\S)\s*\)([A-Za-z]{1,3})\(\s*$/.exec(s.trim());
      if (coded && plausibleHebrew(keyed(coded[1] as string))) {
        const code = [...(coded[2] as string)].reverse().join('').toUpperCase();
        l.text = `${hebrew(coded[1] as string)} (${code})`;
        return;
      }
    }
    // Latin text fed to a right-to-left font: brackets give it away.
    if (/^\)[^()]*\($/.test(s.trim())) {
      l.text = [...s.trim()].reverse().join('');
      return;
    }
    l.text = s.trim();
  });
  // A DOS Hebrew label that lost letters is a partial word: mark it, so no
  // legend row or count is named from it. When the sheet shows the loss, a
  // label lost letters where its stored text holds a space (`heldGap`).
  const lost = sheetLostLetters(dosLabels.map((l) => l.raw));
  for (const l of dosLabels)
    if ((lost && heldGap(l.raw)) || loneLetter(l.text)) l.unreliable = true;
}

/**
 * Whether a DOS Hebrew label's stored text has a place where a letter may
 * have fallen. The writer that loses letters writes a space for each one it
 * cannot convert, at the ends of the label too (the space is what the sheet
 * rule finds the loss by), so a label stored with no space between or round
 * its letters lost none, even on a sheet that shows the loss: a word such as
 * `יחידה` stored whole is whole. A label with a space may have lost a letter
 * there, or the space may part two words: the stored text cannot tell them
 * apart, so it stays marked, and its stored text is kept in `labels`.
 */
function heldGap(raw: string): boolean {
  return /\s/.test(raw);
}
