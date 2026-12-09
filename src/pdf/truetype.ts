// Just enough of an embedded TrueType program to say which character a glyph
// draws: the font's own character maps (cmap) and its glyph names (post).
// A font whose tables are missing or damaged gives no answer, never a guess.

import { glyphNameText } from './glyph-names.ts';

export interface TrueTypeProgram {
  /** Glyphs in the font; a glyph number past the end draws nothing. */
  glyphs: number;
  /** The characters the font's own maps and names give a glyph. */
  textOf(gid: number): string[];
  /** The glyph a simple font's one-byte code draws, by its symbol or Macintosh map. */
  simpleGlyph(code: number): number | null;
}

/** At most this many characters are read from one map. */
const MAX_MAPPED = 200_000;

type CodeMap = Map<number, number>;

function readCmap(dv: DataView, at: number, into: CodeMap): void {
  const add = (code: number, gid: number) => {
    if (gid > 0 && into.size < MAX_MAPPED && !into.has(code))
      into.set(code, gid);
  };
  const format = dv.getUint16(at);
  if (format === 0) {
    for (let c = 0; c < 256; c++) add(c, dv.getUint8(at + 6 + c));
  } else if (format === 6) {
    const first = dv.getUint16(at + 6);
    const count = dv.getUint16(at + 8);
    for (let i = 0; i < count; i++)
      add(first + i, dv.getUint16(at + 10 + 2 * i));
  } else if (format === 4) {
    const segs = dv.getUint16(at + 6) / 2;
    const ends = at + 14;
    const starts = ends + segs * 2 + 2;
    const deltas = starts + segs * 2;
    const offsets = deltas + segs * 2;
    for (let s = 0; s < segs; s++) {
      const end = dv.getUint16(ends + 2 * s);
      const start = dv.getUint16(starts + 2 * s);
      const delta = dv.getInt16(deltas + 2 * s);
      const offset = dv.getUint16(offsets + 2 * s);
      for (let c = start; c <= end && c !== 0xffff; c++) {
        if (into.size >= MAX_MAPPED) return;
        if (offset === 0) add(c, (c + delta) & 0xffff);
        else {
          const g = dv.getUint16(offsets + 2 * s + offset + 2 * (c - start));
          if (g) add(c, (g + delta) & 0xffff);
        }
      }
    }
  } else if (format === 12) {
    const groups = dv.getUint32(at + 12);
    for (let i = 0; i < groups; i++) {
      const g = at + 16 + 12 * i;
      const start = dv.getUint32(g);
      const end = Math.min(dv.getUint32(g + 4), 0x10ffff);
      const gid = dv.getUint32(g + 8);
      for (let c = start; c <= end; c++) {
        if (into.size >= MAX_MAPPED) return;
        add(c, gid + (c - start));
      }
    }
  }
}

/** Glyph names a post table of format 2 gives beyond the 258 standard ones. */
function readPostNames(dv: DataView, at: number, end: number): string[] {
  const names: string[] = [];
  if (dv.getUint32(at) !== 0x00020000) return names;
  const count = dv.getUint16(at + 32);
  const indexes: number[] = [];
  for (let i = 0; i < count; i++) indexes.push(dv.getUint16(at + 34 + 2 * i));
  const own: string[] = [];
  for (let p = at + 34 + 2 * count; p < end; ) {
    const length = dv.getUint8(p);
    if (p + 1 + length > end) break;
    let name = '';
    for (let k = 0; k < length; k++)
      name += String.fromCharCode(dv.getUint8(p + 1 + k));
    own.push(name);
    p += 1 + length;
  }
  for (let gid = 0; gid < count; gid++) {
    const index = indexes[gid] as number;
    names[gid] = index >= 258 ? (own[index - 258] ?? '') : '';
  }
  return names;
}

/** Read an embedded TrueType program, or null when it is not one. */
export function readTrueType(data: Uint8Array): TrueTypeProgram | null {
  try {
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const version = dv.getUint32(0);
    if (version !== 0x00010000 && version !== 0x74727565) return null;
    const tables = new Map<string, [number, number]>();
    const count = dv.getUint16(4);
    for (let i = 0; i < count; i++) {
      const o = 12 + 16 * i;
      const tag = String.fromCharCode(
        dv.getUint8(o),
        dv.getUint8(o + 1),
        dv.getUint8(o + 2),
        dv.getUint8(o + 3),
      );
      const at = dv.getUint32(o + 8);
      const length = dv.getUint32(o + 12);
      if (at + length <= data.byteLength) tables.set(tag, [at, length]);
    }
    const maxp = tables.get('maxp');
    const glyphs = maxp ? dv.getUint16(maxp[0] + 4) : 0;
    const unicode: CodeMap = new Map();
    const symbol: CodeMap = new Map();
    const mac: CodeMap = new Map();
    const cmap = tables.get('cmap');
    if (cmap) {
      const base = cmap[0];
      const subtables = dv.getUint16(base + 2);
      for (let i = 0; i < subtables; i++) {
        const platform = dv.getUint16(base + 4 + 8 * i);
        const encoding = dv.getUint16(base + 6 + 8 * i);
        const at = base + dv.getUint32(base + 8 + 8 * i);
        try {
          if (platform === 0 || (platform === 3 && [1, 10].includes(encoding)))
            readCmap(dv, at, unicode);
          else if (platform === 3 && encoding === 0) readCmap(dv, at, symbol);
          else if (platform === 1 && encoding === 0) readCmap(dv, at, mac);
        } catch {
          // A damaged map gives no characters.
        }
      }
    }
    const byGlyph = new Map<number, string[]>();
    for (const [cp, gid] of unicode) {
      if (gid >= glyphs) continue;
      const ch = cp <= 0x10ffff ? String.fromCodePoint(cp) : null;
      if (!ch) continue;
      const list = byGlyph.get(gid);
      if (list) list.push(ch);
      else byGlyph.set(gid, [ch]);
    }
    let names: string[] = [];
    const post = tables.get('post');
    if (post) {
      try {
        names = readPostNames(dv, post[0], post[0] + post[1]);
      } catch {
        names = [];
      }
    }
    return {
      glyphs,
      textOf(gid) {
        if (gid <= 0 || gid >= glyphs) return [];
        const out = [...(byGlyph.get(gid) ?? [])];
        const named = names[gid] ? glyphNameText(names[gid] as string) : null;
        if (named && !out.includes(named)) out.push(named);
        return out;
      },
      simpleGlyph(code) {
        const gid =
          symbol.get(0xf000 + code) ??
          symbol.get(code) ??
          mac.get(code) ??
          null;
        return gid !== null && gid < glyphs ? gid : null;
      },
    };
  } catch {
    return null;
  }
}
