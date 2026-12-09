// Made-up fonts and legend sheets for reading text in a custom-encoded font:
// a composite font whose embedded TrueType program says which character each
// glyph draws, with a right, a wrong or no ToUnicode map; a simple font named
// only by glyph names; and a font nothing reads. Every font, caption and
// length here is invented.

import { buildPdf, Content } from './pdf.ts';

/** Points per metre at 1:100. */
const M100 = ((72 / 25.4) * 1000) / 100;
const A3 = { width: 1190.55, height: 841.89 };

// ---- a TrueType program ----------------------------------------------------

export interface ProgramSpec {
  /** Glyphs in the font. */
  glyphs: number;
  /** Unicode characters and the glyph each maps to (a 3,1 map). */
  unicode?: Array<[number, number]>;
  /** Write the Unicode map as format 12 rather than format 4. */
  format12?: boolean;
  /** One-byte codes and their glyphs, in a symbol (3,0) map at F000 + code. */
  symbol?: Array<[number, number]>;
  /** Glyph names, by glyph number, in a format 2 post table. */
  names?: Record<number, string>;
}

const u16 = (v: number) => [(v >> 8) & 255, v & 255];
const u32 = (v: number) => [
  (v >>> 24) & 255,
  (v >> 16) & 255,
  (v >> 8) & 255,
  v & 255,
];

function format4(pairs: Array<[number, number]>): number[] {
  const sorted = [...pairs].sort((a, b) => a[0] - b[0]);
  const segs = [...sorted, [0xffff, 1] as [number, number]];
  const n = segs.length;
  const out = [
    ...u16(4),
    ...u16(16 + 8 * n),
    ...u16(0),
    ...u16(2 * n),
    ...u16(0),
    ...u16(0),
    ...u16(0),
  ];
  for (const [c] of segs) out.push(...u16(c));
  out.push(...u16(0));
  for (const [c] of segs) out.push(...u16(c));
  for (const [c, g] of segs) out.push(...u16((g - c) & 0xffff));
  for (const _ of segs) out.push(...u16(0));
  return out;
}

function format12(pairs: Array<[number, number]>): number[] {
  const sorted = [...pairs].sort((a, b) => a[0] - b[0]);
  const out = [
    ...u16(12),
    ...u16(0),
    ...u32(16 + 12 * sorted.length),
    ...u32(0),
    ...u32(sorted.length),
  ];
  for (const [c, g] of sorted) out.push(...u32(c), ...u32(c), ...u32(g));
  return out;
}

/** A TrueType program holding only the tables that say what each glyph is. */
export function trueTypeProgram(spec: ProgramSpec): Uint8Array {
  const subtables: Array<[number, number, number[]]> = [];
  if (spec.unicode)
    subtables.push(
      spec.format12
        ? [3, 10, format12(spec.unicode)]
        : [3, 1, format4(spec.unicode)],
    );
  if (spec.symbol)
    subtables.push([
      3,
      0,
      format4(spec.symbol.map(([code, g]) => [0xf000 + code, g])),
    ]);
  const cmap = [...u16(0), ...u16(subtables.length)];
  let offset = 4 + 8 * subtables.length;
  for (const [p, e, data] of subtables) {
    cmap.push(...u16(p), ...u16(e), ...u32(offset));
    offset += data.length;
  }
  for (const [, , data] of subtables) cmap.push(...data);
  const maxp = [...u32(0x00005000), ...u16(spec.glyphs)];
  const tables: Array<[string, number[]]> = [
    ['cmap', cmap],
    ['maxp', maxp],
  ];
  if (spec.names) {
    const own = Object.entries(spec.names);
    const index = new Array<number>(spec.glyphs).fill(0);
    own.forEach(([gid], i) => {
      index[Number(gid)] = 258 + i;
    });
    const post = [...u32(0x00020000), ...new Array<number>(28).fill(0)];
    post.push(...u16(spec.glyphs));
    for (const i of index) post.push(...u16(i));
    for (const [, name] of own)
      post.push(name.length, ...[...name].map((c) => c.charCodeAt(0)));
    tables.push(['post', post]);
  }
  const head = [...u32(0x00010000), ...u16(tables.length), 0, 0, 0, 0, 0, 0];
  let at = head.length + 16 * tables.length;
  const records: number[] = [];
  const bodies: number[] = [];
  for (const [tag, data] of tables) {
    while (data.length % 4) data.push(0);
    records.push(
      ...[...tag].map((c) => c.charCodeAt(0)),
      ...u32(0),
      ...u32(at),
      ...u32(data.length),
    );
    bodies.push(...data);
    at += data.length;
  }
  return Uint8Array.from([...head, ...records, ...bodies]);
}

// ---- an invented composite font ---------------------------------------------

/** Glyph of a printable ASCII character: 100 on from its code. */
const asciiGlyph = (cp: number) => cp + 100;
/** Glyph of a Hebrew letter, alef to tav: 300 on from alef. */
const hebrewGlyph = (cp: number) => 300 + (cp - 0x05d0);
const GLYPHS = 400;

const ASCII = Array.from({ length: 0x7f - 0x20 }, (_, i) => 0x20 + i);
const HEBREW = Array.from({ length: 27 }, (_, i) => 0x05d0 + i);

/** The glyph a character draws in the invented font. */
function glyphOf(ch: string): number {
  const cp = ch.codePointAt(0) as number;
  if (cp >= 0x20 && cp < 0x7f) return asciiGlyph(cp);
  if (cp >= 0x05d0 && cp <= 0x05ea) return hebrewGlyph(cp);
  throw new Error(`no glyph for ${ch}`);
}

/** The invented font's own map: every ASCII character and Hebrew letter. */
export const PROGRAM_MAP: Array<[number, number]> = [
  ...ASCII.map((cp): [number, number] => [cp, asciiGlyph(cp)]),
  ...HEBREW.map((cp): [number, number] => [cp, hebrewGlyph(cp)]),
];

/** Right-to-left text as a CAD program writes it: in the order it sits on the sheet. */
export function visual(text: string): string {
  return /[א-ת]/.test(text) ? [...text].reverse().join('') : text;
}

/** A caption's two-byte codes, as the shown string holds them. */
export function codes(text: string): string {
  return [...visual(text)]
    .map((ch) => {
      const g = glyphOf(ch);
      return String.fromCharCode(g >> 8, g & 255);
    })
    .join('');
}

const hex4 = (v: number) => v.toString(16).toUpperCase().padStart(4, '0');

/** A ToUnicode map, glyph to character, in one bfchar section. */
export function toUnicodeMap(map: Array<[number, number]>): string {
  return [
    `${map.length} beginbfchar`,
    ...map.map(([g, cp]) => `<${hex4(g)}> <${hex4(cp)}>`),
    'endbfchar',
  ].join(' ');
}

/** The right ToUnicode map: each glyph to the character it draws. */
export const RIGHT_MAP = toUnicodeMap(PROGRAM_MAP.map(([cp, g]) => [g, cp]));

/**
 * A wrong ToUnicode map, as a faulty PDF writer makes it: each Hebrew glyph
 * named as the next letter of the alphabet (tav as alef), and each Latin
 * capital and small letter as the next one (Z as A). Digits, spaces and marks
 * are right.
 */
export const SHIFTED_MAP = toUnicodeMap(
  PROGRAM_MAP.map(([cp, g]): [number, number] => {
    if (cp >= 0x05d0 && cp <= 0x05ea)
      return [g, 0x05d0 + ((cp - 0x05d0 + 1) % 27)];
    if (cp >= 0x41 && cp <= 0x5a) return [g, 0x41 + ((cp - 0x41 + 1) % 26)];
    if (cp >= 0x61 && cp <= 0x7a) return [g, 0x61 + ((cp - 0x61 + 1) % 26)];
    return [g, cp];
  }),
);

/**
 * A program whose own map points elsewhere than the glyphs drawn, as an old
 * map left in a renumbered subset does: each Hebrew glyph maps from a
 * Cyrillic letter, so the map and the program disagree across scripts.
 */
export const STALE_PROGRAM: Array<[number, number]> = [
  ...ASCII.map((cp): [number, number] => [cp, asciiGlyph(cp)]),
  ...HEBREW.map((cp, i): [number, number] => [0x0410 + i, hebrewGlyph(cp)]),
];

/**
 * The composite font's dictionary, its program as the `program` stream. A
 * subset's name carries a six-letter tag.
 */
export function compositeFont(
  options: { program?: boolean; subset?: boolean } = {},
): string {
  const name = `${options.subset ? 'QWERTY+' : ''}InventedSans`;
  return [
    `/Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H`,
    `/DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name}`,
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >>',
    '/FontDescriptor << /Type /FontDescriptor /FontName /InventedSans /Flags 32',
    '/FontBBox [0 -200 1000 800] /ItalicAngle 0 /Ascent 800 /Descent -200',
    `/CapHeight 700 /StemV 80${options.program === false ? '' : ' /FontFile2 @program'} >>`,
    '/DW 600 /CIDToGIDMap /Identity >>]',
  ].join(' ');
}

// ---- legend sheets ----------------------------------------------------------

export interface LegendSystem {
  caption: string;
  colour: string;
  m: number;
}

/** Invented Hebrew captions: gas piping, power cable, optical fibre. */
export const HEBREW_SYSTEMS: LegendSystem[] = [
  { caption: 'צנרת גז', colour: '#0040d9', m: 12 },
  { caption: 'כבל חשמל', colour: '#d91a1a', m: 9.5 },
  { caption: 'סיב אופטי', colour: '#008c33', m: 6 },
];

/** Invented English captions. */
export const ENGLISH_SYSTEMS: LegendSystem[] = [
  { caption: 'Gas line', colour: '#0040d9', m: 12 },
  { caption: 'Power cable', colour: '#d91a1a', m: 9.5 },
  { caption: 'Optical fibre', colour: '#008c33', m: 6 },
];

/**
 * A 1:100 sheet of single-line systems with a legend at the right whose
 * captions, title and scale are written with `encode`: one code string per
 * text. The plan draws each system's length in its legend colour.
 */
export function legendSheet(
  systems: LegendSystem[],
  encode: (text: string) => string,
): Content {
  const c = new Content();
  const ox = 60;
  const oy = 110;
  c.grey(0, 1.4);
  c.polyline(
    [
      [ox, oy],
      [ox + 26 * M100, oy],
      [ox + 26 * M100, oy + 18 * M100],
      [ox, oy + 18 * M100],
    ],
    's',
  );
  systems.forEach(({ colour, m }, i) => {
    const y = oy + (3 + i * 4) * M100;
    c.pen(Number.parseInt(colour.slice(1), 16), 1.2);
    c.polyline([
      [ox + 2 * M100, y],
      [ox + (2 + m) * M100, y],
    ]);
  });
  const lx = 900;
  c.grey(0, 1);
  c.text(encode('LEGEND'), lx, 100, 11);
  systems.forEach(({ colour, caption }, i) => {
    const y = 140 + i * 26;
    c.pen(Number.parseInt(colour.slice(1), 16), 1.2);
    c.line(lx, y, lx + 50, y);
    c.text(encode(caption), lx + 60, y + 3, 9);
  });
  c.grey(0, 1);
  c.text(encode('SITE PLAN'), 900, 670, 11);
  c.text(encode('Scale 1:100'), 900, 690, 9);
  return c;
}

/** The legend sheet in the composite font, with the ToUnicode map and program given. */
export function compositeLegend(
  systems: LegendSystem[],
  options: {
    map?: string;
    program?: Array<[number, number]> | null;
    subset?: boolean;
  },
): Buffer {
  const program =
    options.program === null
      ? null
      : trueTypeProgram({
          glyphs: GLYPHS,
          unicode: options.program ?? PROGRAM_MAP,
        });
  return buildPdf([{ ...A3, content: legendSheet(systems, codes) }], {
    font: compositeFont({
      program: program !== null,
      subset: options.subset === true,
    }),
    ...(options.map === undefined ? {} : { toUnicode: options.map }),
    ...(program ? { fontStreams: { program } } : {}),
  });
}

/**
 * A simple font named only by its encoding's glyph names: each character a
 * caption uses gets a code from 1 up, and `name` gives the glyph name for
 * each. No ToUnicode map and no embedded program.
 */
export function namedLegend(
  systems: LegendSystem[],
  name: (ch: string) => string,
): Buffer {
  const texts = [
    'LEGEND',
    'SITE PLAN',
    'Scale 1:100',
    ...systems.map((s) => s.caption),
  ];
  const chars = [...new Set(texts.flatMap((t) => [...t]))];
  // Codes from 1, skipping the line ends a literal string would change.
  const codeOf = new Map<string, number>();
  let next = 1;
  for (const ch of chars) {
    while (next === 10 || next === 13) next++;
    codeOf.set(ch, next++);
  }
  const differences = [...codeOf]
    .map(([ch, code]) => `${code} /${name(ch)}`)
    .join(' ');
  const encode = (text: string) =>
    [...visual(text)]
      .map((ch) => String.fromCharCode(codeOf.get(ch) as number))
      .join('');
  return buildPdf([{ ...A3, content: legendSheet(systems, encode) }], {
    font: `/Subtype /Type1 /BaseFont /InventedSerif /Encoding << /Differences [${differences}] >>`,
  });
}
