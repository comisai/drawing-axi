// A workbook of plain tables, written without a library: a zip of the few
// XML parts Excel, LibreOffice and openpyxl need. Each table is a sheet with
// a bold header row frozen at the top.
// - A number is a number cell; text is an inline string, never a formula,
//   so text that starts with = stays text. A formula is only ever a cell the
//   tool builds itself, with the value it computed kept beside it.
// - Text from a drawing goes through the text-safety layer, then loses what
//   XML cannot hold.
// - The zip carries a fixed date, so the same tables give the same bytes.
// - Custom document properties, text by name, go in docProps/custom.xml.

import { crc32, deflateRawSync } from 'node:zlib';
import { visibleString } from './text.ts';

/** A formula the tool wrote, with the value it gives now. */
export interface Formula {
  formula: string;
  value: number | string;
}

export type Cell = string | number | Formula | null;

export interface Table {
  /** The sheet's name: up to 31 characters, none of []:*?/\ */
  name: string;
  columns: string[];
  rows: Cell[][];
  /** Shown right to left, as Hebrew is read. */
  rtl?: boolean;
}

export const isFormula = (cell: Cell): cell is Formula =>
  typeof cell === 'object' && cell !== null;

/** What a cell shows: the value of a formula, else the cell. */
const shown = (cell: Cell): string | number | null =>
  isFormula(cell) ? cell.value : cell;

/** Excel holds at most this many characters in a cell. */
const CELL_CHARS = 32_767;
/** Columns are sized to their text, up to this many characters wide. */
const MAX_WIDTH = 60;

const escapeXml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Text a cell can hold: made visible, then within XML and Excel's limits. */
function cellText(value: string): string {
  const safe = visibleString(value).replace(/[￾￿]/g, '�');
  return [...safe].slice(0, CELL_CHARS).join('');
}

/** The column letters of an index from 0: A, B, ... Z, AA. */
function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function cellXml(value: Cell, ref: string, header: boolean): string {
  if (isFormula(value)) {
    const f = `<f>${escapeXml(value.formula)}</f>`;
    return typeof value.value === 'number'
      ? `<c r="${ref}">${f}<v>${Number.isFinite(value.value) ? value.value : 0}</v></c>`
      : `<c r="${ref}" t="str">${f}<v>${escapeXml(cellText(value.value))}</v></c>`;
  }
  if (typeof value === 'number')
    return Number.isFinite(value) ? `<c r="${ref}"><v>${value}</v></c>` : '';
  if (value === null || value === '') return '';
  const style = header ? ' s="1"' : '';
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cellText(value))}</t></is></c>`;
}

function sheetXml(table: Table): string {
  const all: Cell[][] = [table.columns, ...table.rows];
  const widths = table.columns.map((_, i) =>
    Math.min(
      MAX_WIDTH,
      Math.max(
        8,
        ...all.map((r) => {
          const v = shown(r[i] ?? null);
          return (typeof v === 'number' ? String(v) : (v ?? '')).length + 2;
        }),
      ),
    ),
  );
  const cols = widths.length
    ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const rows = all
    .map(
      (row, r) =>
        `<row r="${r + 1}">${row.map((v, c) => cellXml(v, `${columnName(c)}${r + 1}`, r === 0)).join('')}</row>`,
    )
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetViews><sheetView${table.rtl ? ' rightToLeft="1"' : ''} workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `${cols}<sheetData>${rows}</sheetData></worksheet>`
  );
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** The fmtid every custom document property carries. */
const CUSTOM_FMTID = '{D5CDD505-2E9C-101B-9397-08002B2CF9AE}';

function customXml(properties: Array<[string, string]>): string {
  return (
    `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">` +
    properties
      .map(
        ([name, value], i) =>
          `<property fmtid="${CUSTOM_FMTID}" pid="${i + 2}" name="${escapeXml(name)}"><vt:lpwstr>${escapeXml(value)}</vt:lpwstr></property>`,
      )
      .join('') +
    '</Properties>'
  );
}

function parts(
  tables: Table[],
  properties: Array<[string, string]>,
): Array<[string, string]> {
  const sheets = tables.map((_, i) => i + 1);
  const custom = properties.length > 0;
  // Formulas are worked out again when the workbook opens.
  const calc = tables.some((t) => t.rows.some((r) => r.some(isFormula)))
    ? '<calcPr fullCalcOnLoad="1"/>'
    : '';
  return [
    [
      '[Content_Types].xml',
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        (custom
          ? '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/>'
          : '') +
        sheets
          .map(
            (n) =>
              `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
          )
          .join('') +
        '</Types>',
    ],
    [
      '_rels/.rels',
      `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/>` +
        (custom
          ? `<Relationship Id="rId2" Type="${REL}/custom-properties" Target="docProps/custom.xml"/>`
          : '') +
        '</Relationships>',
    ],
    [
      'xl/workbook.xml',
      `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets>` +
        tables
          .map(
            (t, i) =>
              `<sheet name="${escapeXml(t.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
          )
          .join('') +
        `</sheets>${calc}</workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        sheets
          .map(
            (n) =>
              `<Relationship Id="rId${n}" Type="${REL}/worksheet" Target="worksheets/sheet${n}.xml"/>`,
          )
          .join('') +
        `<Relationship Id="rId${tables.length + 1}" Type="${REL}/styles" Target="styles.xml"/>` +
        '</Relationships>',
    ],
    [
      'xl/styles.xml',
      `${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
        '</styleSheet>',
    ],
    ...tables.map(
      (t, i) =>
        [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(t)] as [string, string],
    ),
    ...(custom
      ? [['docProps/custom.xml', customXml(properties)] as [string, string]]
      : []),
  ];
}

/** 1980-01-01 00:00 in the zip's DOS date and time. */
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const DOS_TIME = 0;

/** A zip of the given parts, each deflated. */
function zip(files: Array<[string, string]>): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const data = Buffer.from(text, 'utf8');
    const packed = deflateRawSync(data);
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(DOS_TIME, 12);
    entry.writeUInt16LE(DOS_DATE, 14);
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

/**
 * An .xlsx workbook holding each table as a sheet, in order, with any
 * custom document properties given, as text.
 */
export function workbook(
  tables: Table[],
  properties: Array<[string, string]> = [],
): Buffer {
  return zip(parts(tables, properties));
}
