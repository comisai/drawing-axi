// Reading back the cell values of an .xlsx workbook, whoever saved it last:
// this tool, Excel, LibreOffice or openpyxl. Only what a cell holds is read:
// its place, its kind and its value, or its formula. Formatting (widths,
// fonts, fills) and a formula's stored result are not, so a workbook styled
// afterwards, or saved by a tool that drops results, reads the same.
// - The zip is read from its central directory, one part at a time, each
//   within a size limit and checked against its CRC.
// - Strings are read whether inline or shared, rich text joined.
// - Custom document properties are read as text, by name.

import { crc32, type InflateRaw, inflateRawSync } from 'node:zlib';

/** One cell: its reference (B3), its kind and its value as text. */
export interface CellValue {
  ref: string;
  /** n number, s text, b boolean, e error, d date, f formula. */
  kind: 'n' | 's' | 'b' | 'e' | 'd' | 'f';
  value: string;
}

export interface SheetValues {
  headerRow: number;
  name: string;
  /** Every cell that holds something, by row then column. */
  cells: CellValue[];
}

export interface WorkbookValues {
  /** Every sheet in workbook order. */
  sheets: SheetValues[];
  /** Custom document properties by name, as text. */
  properties: Map<string, string>;
  /** Uncompressed bytes of the custom properties part, as stored. */
  propertiesBytes: number;
}

/** Why a file cannot be read as a workbook. */
export class NotWorkbook extends Error {}

export class WorkbookTooLarge extends NotWorkbook {}

/** The ZIP directory can give both sizes without reading the properties. */
export class PropertiesTooLarge extends NotWorkbook {
  readonly size: number;
  readonly packed: number;
  constructor(entry: Entry) {
    super('its custom properties exceed the reading limit');
    this.size = entry.size;
    this.packed = entry.packed;
  }
}

/** At most this many parts in the zip. */
const MAX_PARTS = 10_000;
/** A part holds at most this many bytes once inflated. */
export const MAX_PART_BYTES = 256 * 1024 * 1024;

interface Entry {
  method: number;
  crc: number;
  packed: number;
  size: number;
  local: number;
}

/** A buffer or a file read by range, so inspection need not load the ZIP. */
interface ZipSource {
  length: number;
  subarray(start: number, end: number): Buffer;
}

function entries(buf: ZipSource): Map<string, Entry> {
  // End record and the longest possible ZIP comment.
  const tail = buf.subarray(Math.max(0, buf.length - 22 - 65535), buf.length);
  const sig = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const end = tail.lastIndexOf(sig);
  if (end < 0 || end + 22 > tail.length)
    throw new NotWorkbook('it is not a zip');
  const count = tail.readUInt16LE(end + 10);
  let at = tail.readUInt32LE(end + 16);
  if (count === 0xffff || at === 0xffffffff)
    throw new NotWorkbook('it is a zip64 archive, which is not read');
  if (count > MAX_PARTS)
    throw new NotWorkbook(`it holds more than ${MAX_PARTS} parts`);
  const out = new Map<string, Entry>();
  for (let i = 0; i < count; i++) {
    const header = buf.subarray(at, at + 46);
    if (header.length < 46 || header.readUInt32LE(0) !== 0x02014b50)
      throw new NotWorkbook('its zip directory is damaged');
    const nameLen = header.readUInt16LE(28);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    out.set(name.replace(/\\/g, '/'), {
      method: header.readUInt16LE(10),
      crc: header.readUInt32LE(16),
      packed: header.readUInt32LE(20),
      size: header.readUInt32LE(24),
      local: header.readUInt32LE(42),
    });
    at += 46 + nameLen + header.readUInt16LE(30) + header.readUInt16LE(32);
  }
  return out;
}

function partText(
  buf: ZipSource,
  name: string,
  e: Entry,
  propertiesLimit?: number,
): string {
  const limit = propertiesLimit ?? MAX_PART_BYTES;
  const header = buf.subarray(e.local, e.local + 30);
  if (header.length < 30 || header.readUInt32LE(0) !== 0x04034b50)
    throw new NotWorkbook(`its part ${name} is damaged`);
  if (e.size > MAX_PART_BYTES || e.packed > 2 * MAX_PART_BYTES)
    throw new NotWorkbook(`its part ${name} is too large`);
  const start =
    e.local + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
  if (start + e.packed > buf.length)
    throw new NotWorkbook(`its part ${name} is damaged`);
  const raw = buf.subarray(start, start + e.packed);
  let data: Buffer;
  try {
    if (e.method === 0) data = raw;
    else if (e.method === 8) {
      // The directory's packed size counts toward the properties allowance.
      // Check the bytes actually consumed, including after another tool saves.
      // Node's types omit the return shape for info: true.
      const result = inflateRawSync(raw, {
        maxOutputLength: limit,
        info: true,
      }) as unknown as { buffer: Buffer; engine: InflateRaw };
      if (result.engine.bytesWritten !== e.packed)
        throw new NotWorkbook(`its part ${name} is damaged`);
      data = result.buffer;
    } else
      throw new NotWorkbook(`its part ${name} is packed in an unknown way`);
  } catch (error) {
    if (error instanceof NotWorkbook) throw error;
    if (
      propertiesLimit !== undefined &&
      (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE'
    )
      throw new PropertiesTooLarge(e);
    throw new NotWorkbook(`its part ${name} is damaged`);
  }
  if (data.length !== e.size || crc32(data) >>> 0 !== e.crc)
    throw new NotWorkbook(`its part ${name} is damaged`);
  return data.toString('utf8');
}

const unescapeXml = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (all, e: string) => {
    const k = e.toLowerCase();
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    if (k === 'amp') return '&';
    const code = k.startsWith('#x')
      ? Number.parseInt(k.slice(2), 16)
      : Number.parseInt(k.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

const elementRes = new Map<string, RegExp>();
const attrRes = new Map<string, RegExp>();

/** Each element of a name, with or without a namespace prefix. */
function elements(
  xml: string,
  name: string,
): Array<{ attrs: string; inner: string }> {
  let re = elementRes.get(name);
  if (!re) {
    re = new RegExp(
      `<(?:[\\w.-]+:)?${name}(?=[\\s/>])([^>]*?)(?:/>|>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}\\s*>)`,
      'g',
    );
    elementRes.set(name, re);
  }
  return [...xml.matchAll(re)].map((m) => ({
    attrs: m[1] ?? '',
    inner: m[2] ?? '',
  }));
}

/** An attribute's value; a prefixed name matches any prefix. */
function attr(attrs: string, name: string): string | undefined {
  let re = attrRes.get(name);
  if (!re) {
    const local = name.includes(':') ? name.split(':')[1] : name;
    const prefix = name.includes(':') ? '[\\w.-]+:' : '';
    re = new RegExp(
      `(?:^|\\s)${prefix}${local}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`,
    );
    attrRes.set(name, re);
  }
  const m = re.exec(attrs);
  return m ? unescapeXml(m[1] ?? m[2] ?? '') : undefined;
}

/** The text of every <t> in a string item, phonetic runs left out. */
function itemText(inner: string): string {
  const plain = inner.replace(
    /<(?:[\w.-]+:)?rPh(?=[\s/>])[\s\S]*?<\/(?:[\w.-]+:)?rPh\s*>/g,
    '',
  );
  return elements(plain, 't')
    .map((t) => unescapeXml(t.inner))
    .join('');
}

/** A part's relationships: each Id's target and type. */
function relations(
  xml: string | undefined,
): Array<{ id: string; type: string; target: string }> {
  if (!xml) return [];
  return elements(xml, 'Relationship').map((r) => ({
    id: attr(r.attrs, 'Id') ?? '',
    type: attr(r.attrs, 'Type') ?? '',
    target: attr(r.attrs, 'Target') ?? '',
  }));
}

/** A relationship's target as a part name, from the part's folder. */
function resolveTarget(folder: string, target: string): string {
  const path = target.startsWith('/') ? target.slice(1) : folder + target;
  const out: string[] = [];
  for (const seg of path.split('/')) {
    if (seg === '..') out.pop();
    else if (seg !== '.' && seg !== '') out.push(seg);
  }
  return out.join('/');
}

/** The column index of a reference such as "AB12", from 1. */
function columnOf(ref: string): number {
  let n = 0;
  for (const ch of /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? '')
    n = n * 26 + ch.charCodeAt(0) - 64;
  return n;
}

function columnName(index: number): string {
  let name = '';
  for (let n = index; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** A number as one text, however the writer spelled it (1, 1.0, 1E0). */
const numberText = (v: string): string => {
  const n = Number(v.trim());
  return Number.isFinite(n) ? String(n === 0 ? 0 : n) : v.trim();
};

/** The filter starts on the header. Older sheets have no filter. */
export function headerRowOf(sheetXml: string): number {
  const filter = elements(sheetXml, 'autoFilter')[0];
  const ref = filter && attr(filter.attrs, 'ref');
  return Number(/^\$?[A-Z]+\$?(\d+)/i.exec(ref ?? '')?.[1]) || 1;
}

function sheetCells(xml: string, shared: string[]): CellValue[] {
  const cells: Array<CellValue & { row: number; col: number }> = [];
  let rowAt = 0;
  for (const row of elements(xml, 'row')) {
    const r = Number(attr(row.attrs, 'r'));
    rowAt = Number.isInteger(r) && r > 0 ? r : rowAt + 1;
    let colAt = 0;
    for (const c of elements(row.inner, 'c')) {
      const ref = attr(c.attrs, 'r');
      const col = ref ? columnOf(ref) : 0;
      colAt = col > 0 ? col : colAt + 1;
      const t = attr(c.attrs, 't') ?? 'n';
      const f = elements(c.inner, 'f')[0];
      const v = elements(c.inner, 'v')[0];
      let kind: CellValue['kind'];
      let value: string;
      if (f) {
        kind = 'f';
        value = unescapeXml(f.inner);
      } else if (t === 'inlineStr') {
        kind = 's';
        value = itemText(elements(c.inner, 'is')[0]?.inner ?? '');
      } else if (v === undefined || (t !== 's' && v.inner.trim() === '')) {
        continue;
      } else if (t === 's') {
        kind = 's';
        value = shared[Number(v.inner)] ?? '';
      } else if (t === 'str') {
        kind = 's';
        value = unescapeXml(v.inner);
      } else if (t === 'b' || t === 'e' || t === 'd') {
        kind = t;
        value = unescapeXml(v.inner).trim();
      } else {
        kind = 'n';
        value = numberText(unescapeXml(v.inner));
      }
      if (kind === 's' && value === '') continue;
      cells.push({
        ref: `${columnName(colAt)}${rowAt}`,
        kind,
        value,
        row: rowAt,
        col: colAt,
      });
    }
  }
  cells.sort((a, b) => a.row - b.row || a.col - b.col);
  return cells.map(({ ref, kind, value }) => ({ ref, kind, value }));
}

const OFFICE_DOC = /\/officeDocument$/;
const CUSTOM_PROPS = /\/custom-properties$/;

/** The cell values of every sheet of an .xlsx, and its custom properties. */
export function readWorkbookValues(
  buf: ZipSource,
  maxPropertiesBytes = MAX_PART_BYTES,
  maxOtherBytes = Number.POSITIVE_INFINITY,
): WorkbookValues {
  const index = entries(buf);
  const text = (name: string): string | undefined => {
    const e = index.get(name);
    return e ? partText(buf, name, e) : undefined;
  };
  const root = relations(text('_rels/.rels'));
  const customRel = root.find((r) => CUSTOM_PROPS.test(r.type));
  const customName = customRel
    ? resolveTarget('', customRel.target)
    : 'docProps/custom.xml';
  const entry = index.get(customName);
  const limit = Math.min(MAX_PART_BYTES, maxPropertiesBytes);
  if (
    entry &&
    (entry.size > limit || (entry.method === 0 && entry.packed > limit))
  )
    throw new PropertiesTooLarge(entry);
  // A stored properties part at the reading limit still leaves room for sheets.
  if (buf.length - (entry?.packed ?? 0) > maxOtherBytes)
    throw new WorkbookTooLarge();
  const custom = entry ? partText(buf, customName, entry, limit) : undefined;
  const bookName = resolveTarget(
    '',
    root.find((r) => OFFICE_DOC.test(r.type))?.target ?? 'xl/workbook.xml',
  );
  const book = text(bookName);
  if (book === undefined) throw new NotWorkbook('it holds no workbook part');
  const folder = bookName.includes('/')
    ? bookName.slice(0, bookName.lastIndexOf('/') + 1)
    : '';
  const relsName = `${folder}_rels/${bookName.slice(folder.length)}.rels`;
  const rels = relations(text(relsName));
  const byId = new Map(rels.map((r) => [r.id, r] as const));
  const sharedRel = rels.find((r) => /\/sharedStrings$/.test(r.type));
  const sharedXml = sharedRel
    ? text(resolveTarget(folder, sharedRel.target))
    : undefined;
  const shared = sharedXml
    ? elements(sharedXml, 'si').map((si) => itemText(si.inner))
    : [];
  const sheets: SheetValues[] = [];
  const list = elements(book, 'sheets')[0]?.inner ?? '';
  for (const s of elements(list, 'sheet')) {
    const name = attr(s.attrs, 'name') ?? '';
    const rel = byId.get(attr(s.attrs, 'r:id') ?? '');
    const xml =
      rel && /\/worksheet$/.test(rel.type)
        ? text(resolveTarget(folder, rel.target))
        : undefined;
    sheets.push({
      name,
      headerRow: headerRowOf(xml ?? ''),
      cells: xml ? sheetCells(xml, shared) : [],
    });
  }
  const properties = new Map<string, string>();
  for (const p of custom ? elements(custom, 'property') : []) {
    const name = attr(p.attrs, 'name');
    const value = /<(?:[\w.-]+:)?(\w+)(?=[\s>])[^>]*>([\s\S]*?)<\//.exec(
      p.inner,
    );
    if (name !== undefined && value)
      properties.set(name, unescapeXml(value[2] ?? ''));
  }
  return { sheets, properties, propertiesBytes: entry?.size ?? 0 };
}
