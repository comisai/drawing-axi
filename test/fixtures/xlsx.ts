// A small reader for the workbooks `summary --xlsx` and `bill` write, so the
// tests check the file itself: the zip's central directory, each part's CRC,
// and the cells of each sheet, numbers as numbers. A formula cell reads as
// the value stored with it; its formula is kept by sheet and reference.
// `resave` writes a workbook again the way another tool would, so a test can
// change it as a script would.

import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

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
      // A styled empty cell is still empty. Keep the sparse row convention.
      while (cells.at(-1) === null) cells.pop();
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
  const xml =
    book.parts.get(`xl/worksheets/sheet${book.names.indexOf(name) + 1}.xml`) ??
    '';
  const header = Number(/<autoFilter ref="[A-Z]+(\d+)/.exec(xml)?.[1] ?? 1);
  const [head, ...rest] = rows.slice(header - 1);
  return rest.map((r) =>
    Object.fromEntries(
      (head ?? []).map((h, i) => [String(h), r[i] ?? null] as const),
    ),
  );
}

/** Store the parts verbatim, optionally inside level-zero DEFLATE blocks. */
export function storedZip(
  files: Array<[string, string]>,
  deflate = false,
): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const data = Buffer.from(text, 'utf8');
    const packed = deflate ? deflateRawSync(data, { level: 0 }) : data;
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    if (deflate) local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    if (deflate) entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    chunks.push(local, nameBytes, packed);
    central.push(entry, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, dir, end]);
}

export interface Resave {
  /** Each kept sheet's XML, changed before it is written. */
  sheet?: (name: string, xml: string) => string;
  /** Sheets added at the end, each a name and rows of cells. */
  add?: Array<{ name: string; rows: Array<Array<string | number>> }>;
  /** Sheets left out, by name. */
  drop?: string[];
  /** Sheets in this order, by name, else as they were. */
  order?: string[];
  /** Leave out the custom document properties. */
  noProperties?: boolean;
  /** The custom document properties' XML, changed before it is written. */
  properties?: (xml: string) => string;
  /** Text in a shared string table, as Excel writes it, else inline. */
  shared?: boolean;
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006';
const escapeXml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * A workbook read and written again as openpyxl or Excel writes one: its
 * parts renamed and laid out anew, a formula's stored value dropped, absolute
 * relationship targets, document properties added, stored unpacked. Its cell
 * values are those it had, unless the options change them.
 */
export function resave(buf: Buffer, o: Resave = {}): Buffer {
  const book = readWorkbook(buf);
  const kept = (o.order ?? book.names).filter((n) => !o.drop?.includes(n));
  const strings: string[] = [];
  const sharedOf = (text: string): number => {
    const at = strings.indexOf(text);
    if (at >= 0) return at;
    strings.push(text);
    return strings.length - 1;
  };
  const sheetsXml: Array<[string, string]> = [];
  const wbXml = book.parts.get('xl/workbook.xml') ?? '';
  const relsXml = book.parts.get('xl/_rels/workbook.xml.rels') ?? '';
  for (const name of kept) {
    const id = new RegExp(
      `<sheet name="${escapeXml(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*?r:id="([^"]+)"`,
    ).exec(wbXml)?.[1];
    const target = new RegExp(`Id="${id}"[^>]*?Target="([^"]+)"`).exec(
      relsXml,
    )?.[1];
    let xml = book.parts.get(`xl/${target}`) ?? '';
    xml = xml
      .replace(/<\/f><v>[^<]*<\/v>/g, '</f><v />')
      .replace(/(<c [^>]*?) t="str"(>\s*<f>)/g, '$1$2');
    if (o.shared)
      xml = xml.replace(
        /<c ([^>]*?)t="inlineStr"><is><t[^>]*>([\s\S]*?)<\/t><\/is><\/c>/g,
        (_m, attrs: string, text: string) =>
          `<c ${attrs}t="s"><v>${sharedOf(unescapeXml(text))}</v></c>`,
      );
    sheetsXml.push([name, o.sheet ? o.sheet(name, xml) : xml]);
  }
  for (const s of o.add ?? []) {
    const rows = s.rows
      .map(
        (r, ri) =>
          `<row r="${ri + 1}">${r
            .map((v, ci) => {
              const ref = `${String.fromCharCode(65 + ci)}${ri + 1}`;
              return typeof v === 'number'
                ? `<c r="${ref}" t="n"><v>${v}</v></c>`
                : `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(v)}</t></is></c>`;
            })
            .join('')}</row>`,
      )
      .join('');
    sheetsXml.push([
      s.name,
      `<worksheet xmlns="${MAIN}"><sheetData>${rows}</sheetData></worksheet>`,
    ]);
  }
  const read = o.noProperties
    ? undefined
    : book.parts.get('docProps/custom.xml');
  const custom = read && o.properties ? o.properties(read) : read;
  const n = sheetsXml.length;
  const files: Array<[string, string]> = [
    [
      'docProps/app.xml',
      `<Properties xmlns="${OFFICE}/extended-properties"><Application>Another tool</Application></Properties>`,
    ],
    [
      'docProps/core.xml',
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>someone</dc:creator></cp:coreProperties>',
    ],
    ...(custom ? [['docProps/custom.xml', custom] as [string, string]] : []),
    ...sheetsXml.map(
      ([, xml], i) =>
        [`xl/worksheets/sheet${i + 1}.xml`, xml] as [string, string],
    ),
    ...(o.shared
      ? [
          [
            'xl/sharedStrings.xml',
            `<sst xmlns="${MAIN}" uniqueCount="${strings.length}">${strings
              .map(
                (t) => `<si><t xml:space="preserve">${escapeXml(t)}</t></si>`,
              )
              .join('')}</sst>`,
          ] as [string, string],
        ]
      : []),
    ['xl/styles.xml', book.parts.get('xl/styles.xml') ?? ''],
    [
      '_rels/.rels',
      `<Relationships xmlns="${RELS}"><Relationship Type="${OFFICE}/relationships/officeDocument" Target="xl/workbook.xml" Id="rId1" /><Relationship Type="${OFFICE}/relationships/extended-properties" Target="docProps/app.xml" Id="rId3" />${custom ? `<Relationship Type="${OFFICE}/relationships/custom-properties" Target="docProps/custom.xml" Id="rId4" />` : ''}</Relationships>`,
    ],
    [
      'xl/workbook.xml',
      `<workbook xmlns:r="${OFFICE}/relationships" xmlns="${MAIN}"><workbookPr /><sheets>${sheetsXml
        .map(
          ([name], i) =>
            `<sheet name="${escapeXml(name).replace(/"/g, '&quot;')}" sheetId="${i + 1}" state="visible" r:id="rId${i + 1}" />`,
        )
        .join(
          '',
        )}</sheets><calcPr calcId="124519" fullCalcOnLoad="1" /></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `<Relationships xmlns="${RELS}">${sheetsXml
        .map(
          (_, i) =>
            `<Relationship Type="${OFFICE}/relationships/worksheet" Target="/xl/worksheets/sheet${i + 1}.xml" Id="rId${i + 1}" />`,
        )
        .join(
          '',
        )}<Relationship Type="${OFFICE}/relationships/styles" Target="styles.xml" Id="rId${n + 1}" />${o.shared ? `<Relationship Type="${OFFICE}/relationships/sharedStrings" Target="sharedStrings.xml" Id="rId${n + 2}" />` : ''}</Relationships>`,
    ],
    [
      '[Content_Types].xml',
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" /><Default Extension="xml" ContentType="application/xml" /><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml" />${sheetsXml
        .map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml" />`,
        )
        .join(
          '',
        )}${custom ? '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml" />' : ''}</Types>`,
    ],
  ];
  return storedZip(files);
}

/** Resolve a cell's style through the workbook's indexed style collections. */
export function styleOf(book: Workbook, sheet: number, ref: string) {
  const xml = book.parts.get('xl/styles.xml') ?? '';
  const page = book.parts.get(`xl/worksheets/sheet${sheet}.xml`) ?? '';
  const index = Number(new RegExp(`<c r="${ref}" s="(\\d+)"`).exec(page)?.[1]);
  const xfs = /<cellXfs[^>]*>(.*?)<\/cellXfs>/.exec(xml)?.[1] ?? '';
  const xf =
    [...xfs.matchAll(/<xf [^>]*?(?:\/>|>.*?<\/xf>)/g)][index]?.[0] ?? '';
  function part(name: string) {
    const id = Number(new RegExp(`${name}Id="(\\d+)"`).exec(xf)?.[1]);
    return (
      [...xml.matchAll(new RegExp(`<${name}>.*?</${name}>`, 'g'))][id]?.[0] ??
      ''
    );
  }
  const id = /numFmtId="(\d+)"/.exec(xf)?.[1];
  const code = new RegExp(`<numFmt numFmtId="${id}" formatCode="([^"]*)"`).exec(
    xml,
  )?.[1];
  return {
    index,
    xf,
    font: part('font'),
    fill: part('fill'),
    border: part('border'),
    code,
  };
}
