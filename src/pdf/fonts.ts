// Just enough of PDF fonts to turn shown strings into text and to estimate
// how far they advance: ToUnicode maps, one- or two-byte codes, and widths.
//
// A code's text comes from, in order: the ToUnicode map; the encoding (its
// Differences glyph names, then its base encoding); the embedded TrueType
// program's own character maps and glyph names. Where the font itself names
// the glyph a code draws (a standard glyph name in Differences, or the
// embedded program's maps) and the ToUnicode map gives a different letter or
// digit of the same script, the map is wrong and the drawn glyph is read.
// A code nothing maps is unreadable, never guessed.

import type { PdfDocument } from './document.ts';
import { glyphNameText } from './glyph-names.ts';
import {
  type Dict,
  Keyword,
  Lexer,
  Name,
  PdfString,
  Stream,
} from './objects.ts';
import { readTrueType, type TrueTypeProgram } from './truetype.ts';

export interface Font {
  /** Bytes per character code. */
  bytes: 1 | 2;
  toUnicode: Map<number, string> | null;
  fallback: (code: number) => string | null;
  /** Advance of a code in thousandths of the font size. */
  width: (code: number) => number;
  /**
   * The file gives no letter widths, so `width` is a guess of half the
   * font size, as for a standard font named without its widths.
   */
  guessed?: boolean;
  /**
   * The Unicode map and the encoding recovery name different Hebrew letters,
   * so text from this font is not safe to use as a name.
   */
  unreliable: boolean;
  /**
   * Codes whose ToUnicode entry named another letter or digit than the glyph
   * the font draws, read as the drawn glyph instead.
   */
  corrected: number;
}

const hex = (s: PdfString): number => {
  let v = 0;
  for (const b of s.bytes) v = v * 256 + b;
  return v;
};

const utf16 = (s: PdfString): string => {
  let out = '';
  for (let i = 0; i + 1 < s.bytes.length; i += 2)
    out += String.fromCharCode(
      ((s.bytes[i] as number) << 8) | (s.bytes[i + 1] as number),
    );
  return out;
};

/** Read the bfchar and bfrange sections of a ToUnicode CMap. */
export function parseToUnicode(data: Uint8Array): Map<number, string> {
  const map = new Map<number, string>();
  const lex = new Lexer(data);
  const pending: Array<PdfString | PdfString[]> = [];
  for (let guard = 0; guard < 2_000_000; guard++) {
    const token = lex.read();
    if (token === undefined) break;
    if (token instanceof PdfString) pending.push(token);
    else if (Array.isArray(token))
      pending.push(token.filter((t): t is PdfString => t instanceof PdfString));
    else if (token instanceof Keyword) {
      if (token.word === 'endbfchar') {
        for (let i = 0; i + 1 < pending.length; i += 2) {
          const src = pending[i];
          const dst = pending[i + 1];
          if (src instanceof PdfString && dst instanceof PdfString)
            map.set(hex(src), utf16(dst));
        }
      } else if (token.word === 'endbfrange') {
        for (let i = 0; i + 2 < pending.length; i += 3) {
          const lo = pending[i];
          const hi = pending[i + 1];
          const dst = pending[i + 2];
          if (!(lo instanceof PdfString) || !(hi instanceof PdfString))
            continue;
          const from = hex(lo);
          const to = Math.min(hex(hi), from + 65535);
          if (Array.isArray(dst)) {
            for (let c = from; c <= to; c++) {
              const d = dst[c - from];
              if (d) map.set(c, utf16(d));
            }
          } else if (dst instanceof PdfString) {
            const base = utf16(dst);
            const head = base.slice(0, -1);
            const last = base.charCodeAt(base.length - 1);
            for (let c = from; c <= to; c++)
              map.set(c, head + String.fromCharCode(last + (c - from)));
          }
        }
      }
      pending.length = 0;
    }
  }
  return map;
}

function byteValues(encoding: string): string[] {
  const decoder = new TextDecoder(encoding);
  return Array.from({ length: 256 }, (_, byte) =>
    decoder.decode(Uint8Array.of(byte)),
  );
}

const WIN_ANSI = byteValues('windows-1252');
const HEBREW = byteValues('windows-1255');
const MAC_ROMAN = byteValues('macintosh');
const UNREADABLE = /[\p{Cc}\p{Cs}\ufffd]/u;

function hebrewLetters(text: string): boolean {
  if (!text) return false;
  for (const c of text) if (c < '\u05d0' || c > '\u05ea') return false;
  return true;
}

/**
 * The encoding recovery is the check for a font whose Unicode map is missing
 * or unusable. When that recovery names a different Hebrew letter from the
 * map, the map failed the check.
 */
function brokenHebrewMap(
  toUnicode: Map<number, string> | null,
  fallback: Font['fallback'],
): boolean {
  if (!toUnicode) return false;
  for (const [code, mapped] of toUnicode) {
    if (!mapped || UNREADABLE.test(mapped) || !hebrewLetters(mapped)) continue;
    const via = fallback(code);
    if (!via || UNREADABLE.test(via) || !hebrewLetters(via)) continue;
    if (via !== mapped) return true;
  }
  return false;
}

/** The characters the font itself gives the glyph a code draws. */
type Drawn = (code: number) => string[];

const NO_DRAWN: Drawn = () => [];

function simpleEncoding(
  doc: PdfDocument,
  dict: Dict,
  hasUnicodeMap: boolean,
  program: Drawn,
): { fallback: Font['fallback']; named: Drawn } {
  const encoding = doc.resolve(dict.get('Encoding') ?? null);
  const encodingDict = doc.dict(encoding);
  const base =
    encoding instanceof Name
      ? encoding
      : doc.resolve(encodingDict?.get('BaseEncoding') ?? null);
  const baseName = base instanceof Name ? base.name : undefined;
  const differences = doc.array(encodingDict?.get('Differences'));
  const glyphs = new Map<number, number | null>();
  const names = new Map<number, string>();
  let code = -1;
  for (const entry of differences) {
    if (typeof entry === 'number') {
      code = Number.isInteger(entry) && entry >= 0 && entry <= 255 ? entry : -1;
    } else if (entry instanceof Name && code >= 0 && code <= 255) {
      const decimal = /^MT(\d{1,3})$/.exec(entry.name);
      const byte = decimal ? Number(decimal[1]) : -1;
      if (decimal) glyphs.set(code, byte >= 0 && byte <= 255 ? byte : null);
      else names.set(code, entry.name);
      code++;
    }
  }
  // Some legacy Type 1 subsets name a glyph MT followed by its original
  // decimal byte. Several distinct high bytes in the Hebrew letter range,
  // with no other high bytes or explicit base, signal Windows-1255.
  const highBytes = new Set(
    [...glyphs.values()].filter((b): b is number => b !== null && b >= 0x80),
  );
  const numberedEncoding =
    baseName === undefined &&
    highBytes.size >= 3 &&
    [...highBytes].every((b) => b >= 0xe0 && b <= 0xfa)
      ? HEBREW
      : WIN_ANSI;
  const decoder =
    baseName === 'WinAnsiEncoding'
      ? WIN_ANSI
      : baseName === 'MacRomanEncoding'
        ? MAC_ROMAN
        : null;
  // A standard glyph name is the font naming what it draws; a name outside
  // the list leaves the embedded program's maps to say.
  const named: Drawn = (code) => {
    const name = names.get(code);
    const text = name === undefined ? null : glyphNameText(name);
    return text ? [text] : [];
  };
  const fallback = (code: number): string | null => {
    if (names.has(code))
      return bestDrawn(named(code)) ?? bestDrawn(program(code));
    const glyph = glyphs.get(code);
    if (glyph === null) return null;
    if (glyph !== undefined) return numberedEncoding[glyph] ?? null;
    if (decoder) return decoder[code] ?? null;
    const own = bestDrawn(program(code));
    if (own) return own;
    // Keep the byte interpretation of ordinary simple fonts with no map.
    // A broken map on an otherwise unknown encoding gives us no such basis.
    if (baseName === undefined && !hasUnicodeMap)
      return String.fromCharCode(code);
    if (baseName === 'StandardEncoding' && code < 0x7f)
      return String.fromCharCode(code);
    return null;
  };
  return { fallback, named };
}

const PRIVATE_USE = /\p{Co}/u;
const MARKS = /\p{M}/gu;
const SCRIPTS = [
  'Latin',
  'Greek',
  'Cyrillic',
  'Armenian',
  'Hebrew',
  'Arabic',
  'Syriac',
  'Thaana',
  'Devanagari',
  'Bengali',
  'Thai',
  'Georgian',
  'Hangul',
  'Hiragana',
  'Katakana',
  'Han',
].map((name) => new RegExp(`^\\p{Script=${name}}$`, 'u'));

/** A character's text with its marks and compatibility forms set aside. */
const plain = (s: string): string =>
  s.normalize('NFKD').replace(MARKS, '').normalize('NFKC');

/** The script a lone letter or digit is written in, or null for any other text. */
function scriptOf(s: string): number | null {
  if ([...s].length !== 1) return null;
  if (/^\p{Nd}$/u.test(s)) return -1;
  if (!/^\p{L}$/u.test(s)) return null;
  const at = SCRIPTS.findIndex((re) => re.test(s));
  return at < 0 ? null : at;
}

/** The plainest of the characters a glyph draws: a base letter before its presentation forms. */
function bestDrawn(list: string[]): string | null {
  let best: string | null = null;
  for (const s of list) {
    if (!s || UNREADABLE.test(s) || PRIVATE_USE.test(s)) continue;
    if (
      best === null ||
      (plain(s) === s) > (plain(best) === best) ||
      ((plain(s) === s) === (plain(best) === best) &&
        (s.codePointAt(0) as number) < (best.codePointAt(0) as number))
    )
      best = s;
  }
  return best;
}

/** Where a font says what it draws, and whether that may overrule its map. */
interface Witness {
  drawn: Drawn;
  /**
   * A standard glyph name, or the program of a font embedded whole: the
   * font's own word. A subset's program may have been renumbered with its old
   * character map left in, so it only shows the map in doubt.
   */
  trusted: boolean;
}

/**
 * The ToUnicode map checked against what the font says it draws. An entry is
 * checked only where both name a lone letter or digit of the same script: a
 * disagreement across scripts (an old character map left in a renumbered
 * subset) leaves the map as it is. A trusted witness's glyph replaces the
 * entry; an untrusted one's disagreement is counted, and marks the font's
 * text unreliable rather than guessing which is right.
 */
function checkedMap(
  toUnicode: Map<number, string> | null,
  witnesses: Witness[],
): {
  map: Map<number, string> | null;
  corrected: number;
  contradicted: number;
} {
  if (!toUnicode) return { map: null, corrected: 0, contradicted: 0 };
  let corrected = 0;
  let contradicted = 0;
  let map = toUnicode;
  for (const [code, mapped] of toUnicode) {
    if (!mapped || UNREADABLE.test(mapped)) continue;
    let own: string[] = [];
    let trusted = false;
    for (const w of witnesses) {
      own = w
        .drawn(code)
        .filter((s) => s && !UNREADABLE.test(s) && !PRIVATE_USE.test(s));
      trusted = w.trusted;
      if (own.length) break;
    }
    if (!own.length || own.some((s) => plain(s) === plain(mapped))) continue;
    const script = scriptOf(plain(mapped));
    if (script === null) continue;
    const pick = bestDrawn(own.filter((s) => scriptOf(plain(s)) === script));
    if (!pick) continue;
    if (!trusted) {
      contradicted++;
      continue;
    }
    if (map === toUnicode) map = new Map(toUnicode);
    map.set(code, plain(pick));
    corrected++;
  }
  return { map, corrected, contradicted };
}

/** A subset's name: six capital letters and a plus sign before the font's own. */
function isSubset(doc: PdfDocument, ...dicts: Array<Dict | null>): boolean {
  return dicts.some((d) => {
    const name = doc.resolve(d?.get('BaseFont') ?? null);
    return name instanceof Name && /^[A-Z]{6}\+/.test(name.name);
  });
}

/** The embedded TrueType program of a font descriptor, if it has one. */
function trueTypeOf(
  doc: PdfDocument,
  font: Dict | null,
): TrueTypeProgram | null {
  const descriptor = doc.dict(font?.get('FontDescriptor'));
  const file = doc.resolve(descriptor?.get('FontFile2') ?? null);
  if (!(file instanceof Stream)) return null;
  try {
    return readTrueType(doc.streamBytes(file));
  } catch {
    return null;
  }
}

/**
 * The characters the glyph of a composite font's code draws: CIDs are the
 * codes (an Identity encoding) and glyphs follow the CIDToGIDMap.
 */
function compositeDrawn(
  doc: PdfDocument,
  dict: Dict,
  descendant: Dict | null,
): Drawn {
  const encoding = doc.resolve(dict.get('Encoding') ?? null);
  const subtype = doc.resolve(descendant?.get('Subtype') ?? null);
  if (
    !(encoding instanceof Name) ||
    !['Identity-H', 'Identity-V'].includes(encoding.name) ||
    !(subtype instanceof Name) ||
    subtype.name !== 'CIDFontType2'
  )
    return NO_DRAWN;
  const program = trueTypeOf(doc, descendant);
  if (!program) return NO_DRAWN;
  const map = doc.resolve(descendant?.get('CIDToGIDMap') ?? null);
  let gidOf: (cid: number) => number | null = (cid) => cid;
  if (map instanceof Stream) {
    let bytes: Uint8Array;
    try {
      bytes = doc.streamBytes(map);
    } catch {
      return NO_DRAWN;
    }
    gidOf = (cid) =>
      2 * cid + 1 < bytes.length
        ? ((bytes[2 * cid] as number) << 8) | (bytes[2 * cid + 1] as number)
        : null;
  } else if (map !== null && !(map instanceof Name && map.name === 'Identity'))
    return NO_DRAWN;
  return (code) => {
    const gid = gidOf(code);
    return gid === null ? [] : program.textOf(gid);
  };
}

export function readFont(doc: PdfDocument, dict: Dict): Font {
  const subtype = dict.get('Subtype');
  const composite = subtype instanceof Name && subtype.name === 'Type0';
  let toUnicode: Map<number, string> | null = null;
  const cmap = doc.resolve(dict.get('ToUnicode') ?? null);
  if (cmap instanceof Stream) {
    try {
      toUnicode = parseToUnicode(doc.streamBytes(cmap));
    } catch {
      toUnicode = null;
    }
  }
  if (composite) {
    const descendant = doc.dict(doc.array(dict.get('DescendantFonts'))[0]);
    const dw = doc.resolve(descendant?.get('DW') ?? null);
    const fallback = typeof dw === 'number' ? dw : 1000;
    const widths = new Map<number, number>();
    const w = doc.array(descendant?.get('W'));
    for (let i = 0; i < w.length; ) {
      const first = doc.resolve(w[i]);
      const second = doc.resolve(w[i + 1]);
      if (typeof first !== 'number') break;
      if (Array.isArray(second)) {
        second.forEach((v, k) => {
          const n = doc.resolve(v);
          if (typeof n === 'number') widths.set(first + k, n);
        });
        i += 2;
      } else {
        const third = doc.resolve(w[i + 2]);
        if (typeof second !== 'number' || typeof third !== 'number') break;
        for (let c = first; c <= Math.min(second, first + 65535); c++)
          widths.set(c, third);
        i += 3;
      }
    }
    const drawn = compositeDrawn(doc, dict, descendant);
    const fallbackEncoding = (code: number) => bestDrawn(drawn(code));
    const checked = checkedMap(toUnicode, [
      { drawn, trusted: !isSubset(doc, dict, descendant) },
    ]);
    return {
      bytes: 2,
      toUnicode: checked.map,
      fallback: fallbackEncoding,
      width: (code) => widths.get(code) ?? fallback,
      unreliable:
        checked.contradicted > 0 ||
        brokenHebrewMap(checked.map, fallbackEncoding),
      corrected: checked.corrected,
    };
  }
  const firstChar = doc.resolve(dict.get('FirstChar') ?? null);
  const widths = doc.numbers(dict.get('Widths'));
  const first = typeof firstChar === 'number' ? firstChar : 0;
  const isTrueType = subtype instanceof Name && subtype.name === 'TrueType';
  const program = isTrueType ? trueTypeOf(doc, dict) : null;
  const programDrawn: Drawn = program
    ? (code) => {
        const gid = program.simpleGlyph(code);
        return gid === null ? [] : program.textOf(gid);
      }
    : NO_DRAWN;
  const { fallback, named } = simpleEncoding(
    doc,
    dict,
    toUnicode !== null,
    programDrawn,
  );
  const checked = checkedMap(toUnicode, [
    { drawn: named, trusted: true },
    { drawn: programDrawn, trusted: !isSubset(doc, dict) },
  ]);
  return {
    bytes: 1,
    toUnicode: checked.map,
    fallback,
    width: (code) => widths[code - first] || 500,
    ...(widths.length ? {} : { guessed: true }),
    unreliable:
      checked.contradicted > 0 || brokenHebrewMap(checked.map, fallback),
    corrected: checked.corrected,
  };
}

/** Decode a shown string, keeping its geometry even if a glyph is unreadable. */
export function fontText(
  font: Font,
  bytes: Uint8Array,
): {
  text: string;
  unreadable: boolean;
  advance: number;
  codes: number;
  spaces: number;
} {
  let text = '';
  let unreadable = bytes.length % font.bytes !== 0;
  let advance = 0;
  let codes = 0;
  let spaces = 0;
  for (let i = 0; i + font.bytes <= bytes.length; i += font.bytes) {
    const code =
      font.bytes === 2
        ? ((bytes[i] as number) << 8) | (bytes[i + 1] as number)
        : (bytes[i] as number);
    const mapped = font.toUnicode?.get(code);
    const decoded =
      mapped && !UNREADABLE.test(mapped) ? mapped : font.fallback(code);
    if (decoded && !UNREADABLE.test(decoded)) text += decoded;
    else unreadable = true;
    if (font.bytes === 1 && code === 32) spaces++;
    advance += font.width(code);
    codes++;
  }
  return { text, unreadable, advance, codes, spaces };
}
