// A small reader for the workbooks `summary --xlsx` and `bill` write, so the
// tests check the file itself: the zip's central directory, each part's CRC,
// and the cells of each sheet, numbers as numbers. A formula cell reads as
// the value stored with it; its formula is kept by sheet and reference.

import { crc32, inflateRawSync } from 'node:zlib';

export type Cell = string | number | null;

export interface Workbook {
  /** Each part of the zip by its name, as text. */
  parts: Map<string, string>;
  /** Sheet names in workbook order. */
  names: string[];
  /** Each sheet's rows by name; a missing cell is null. */
  sheets: Map<string, Cell[][]>;
  /** Each sheet's formulas by cell reference, such as F9. */
  formulas: Map<string, Map<string, string>>;
}

/** Every part of a zip by name. Throws on a bad signature or CRC. */
export function unzip(buf: Buffer): Map<string, Buffer> {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('no end of central directory');
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50)
      throw new Error('bad central directory entry');
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const packed = buf.readUInt32LE(at + 20);
    const size = buf.readUInt32LE(at + 24);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    if (buf.readUInt32LE(local) !== 0x04034b50)
      throw new Error(`bad local header for ${name}`);
    const start =
      local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + packed);
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    if (data.length !== size) throw new Error(`bad size for ${name}`);
    if (crc32(data) >>> 0 !== crc) throw new Error(`bad CRC for ${name}`);
    out.set(name, data);
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const unescapeXml = (s: string): string =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/** The column index of a cell reference such as "AB12", from 0. */
function columnOf(ref: string): number {
  let n = 0;
  for (const ch of /^[A-Z]+/.exec(ref)?.[0] ?? '')
    n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

export function readWorkbook(buf: Buffer): Workbook {
  const files = unzip(buf);
  const parts = new Map(
    [...files].map(([k, v]) => [k, v.toString('utf8')] as const),
  );
  const workbook = parts.get('xl/workbook.xml') ?? '';
  const rels = parts.get('xl/_rels/workbook.xml.rels') ?? '';
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship [^>]*?Id="([^"]+)"[^>]*?>/g)) {
    const t = /Target="([^"]+)"/.exec(m[0])?.[1];
    if (t) target.set(m[1] as string, t);
  }
  const names: string[] = [];
  const sheets = new Map<string, Cell[][]>();
  const formulas = new Map<string, Map<string, string>>();
  for (const m of workbook.matchAll(/<sheet [^>]*?\/>/g)) {
    const name = unescapeXml(/name="([^"]*)"/.exec(m[0])?.[1] ?? '');
    const id = /r:id="([^"]+)"/.exec(m[0])?.[1] ?? '';
    const xml = parts.get(`xl/${target.get(id)}`) ?? '';
    const rows: Cell[][] = [];
    const found = new Map<string, string>();
    for (const row of xml.matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: Cell[] = [];
      for (const c of (row[1] as string).matchAll(
        /<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,
      )) {
        const col = columnOf(c[1] as string);
        while (cells.length < col) cells.push(null);
        const inner = c[3] ?? '';
        const f = /<f>([^<]*)<\/f>/.exec(inner)?.[1];
        if (f !== undefined) found.set(c[1] as string, unescapeXml(f));
        if (/t="str"/.test(c[2] as string))
          cells.push(unescapeXml(/<v>([^<]*)<\/v>/.exec(inner)?.[1] ?? ''));
        else if (/t="inlineStr"/.test(c[2] as string))
          cells.push(
            unescapeXml(/<t[^>]*>([\s\S]*?)<\/t>/.exec(inner)?.[1] ?? ''),
          );
        else {
          const v = /<v>([^<]*)<\/v>/.exec(inner)?.[1];
          cells.push(v === undefined ? null : Number(v));
        }
      }
      rows.push(cells);
    }
    names.push(name);
    sheets.set(name, rows);
    formulas.set(name, found);
  }
  return { parts, names, sheets, formulas };
}

/** A sheet's rows as records keyed by its header row. */
export function records(
  book: Workbook,
  name: string,
): Array<Record<string, Cell>> {
  const rows = book.sheets.get(name);
  if (!rows) throw new Error(`no sheet ${name}`);
  const [head, ...rest] = rows;
  return rest.map((r) =>
    Object.fromEntries(
      (head ?? []).map((h, i) => [String(h), r[i] ?? null] as const),
    ),
  );
}
