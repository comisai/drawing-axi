// Deterministic inline-string workbooks. Only formulas built by the tool are
// executable. A text cell starting with "=" remains text.
import { crc32, deflateRawSync } from 'node:zlib';
import { visibleString } from './text.ts';
import {
  bodyStyle,
  type ColumnKind,
  escapeXml,
  escapeXmlText,
  type Level,
  type Palette,
  type RowKind,
  Styles,
  widths,
} from './xlsx-styles.ts';

export type { ColumnKind, Level, Palette, RowKind } from './xlsx-styles.ts';

export interface Formula {
  formula: string;
  value: number | string;
}
export type Cell = string | number | Formula | null;
export interface Annotation {
  label: string;
  text: string;
}
export interface SummaryBlocks {
  callouts: Annotation[];
  figures?: string;
  findings?: { heading: string; rows: Annotation[] };
  links?: { heading: string; sheets: string[] };
  legend?: string;
}
export interface Table {
  name: string;
  columns: string[];
  rows: Cell[][];
  rtl?: boolean;
  title?: string;
  note?: string;
  back?: { text: string; sheet: string };
  kinds?: ColumnKind[];
  tints?: Array<'a' | 'b' | 'result' | null>;
  rowKinds?: RowKind[];
  unitColumn?: number;
  decimalUnits?: string[];
  /** Caller-defined units with fractions at the precision of the summary. */
  fineUnits?: ReadonlySet<string>;
  status?: Record<string, Level>;
  freeze?: number;
  family?: number;
  zoom?: number;
  /** A difference between two count columns is also an integer. */
  countDifferences?: boolean[];
  /** When present the table is the figures block of an overview. */
  summary?: SummaryBlocks;
}
interface Sections {
  start?: string;
  end?: string;
}
export interface WorkbookOptions {
  title?: string;
  footer?: Sections;
  header?: Sections;
  palette?: Partial<Palette>;
  font?: string;
  paper?: 'a4' | 'a3' | 'letter' | 'tabloid';
  active?: number;
}

export const isFormula = (cell: Cell): cell is Formula =>
  typeof cell === 'object' && cell !== null;
export const shown = (cell: Cell) => (isFormula(cell) ? cell.value : cell);
export const quoteSheet = (name: string) => `'${name.replaceAll("'", "''")}'`;
type Bands = Pick<Table, 'title' | 'note' | 'summary'>;
export function headerRow(table: Bands) {
  const bands = Number(!!table.title) + Number(!!table.note);
  if (!table.summary) return 1 + bands;
  if (!table.summary.figures) return 1;
  const callouts = table.summary.callouts.length;
  return 2 + bands + Number(bands > 0) + callouts + Number(callouts > 0);
}
export const bodyRow = (table: Bands, index: number) =>
  headerRow(table) + 1 + index;

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

export function cellText(value: string) {
  const safe = visibleString(value).replace(/[\ufffe\uffff]/g, '\ufffd');
  return safe.length > 32767 ? [...safe].slice(0, 32767).join('') : safe;
}

export function columnName(index: number) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function cellXml(value: Cell, ref: string, style: number) {
  const c = `<c r="${ref}" s="${style}"`;
  if (isFormula(value)) {
    const f = `<f>${escapeXml(value.formula)}</f>`;
    return typeof value.value === 'number'
      ? `${c}>${f}<v>${Number.isFinite(value.value) ? value.value : 0}</v></c>`
      : `${c} t="str">${f}<v>${escapeXml(cellText(value.value))}</v></c>`;
  }
  if (typeof value === 'number' && Number.isFinite(value))
    return `${c}><v>${value}</v></c>`;
  if (typeof value !== 'string' || value === '') return `${c}/>`;
  return `${c} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cellText(value))}</t></is></c>`;
}

const papers = { a4: 9, a3: 8, letter: 1, tabloid: 3 };
function printSettings(options: WorkbookOptions, rtl = false) {
  const field = (value: string) =>
    cellText(value)
      .replaceAll('&', '&&')
      .replaceAll('{page}', '&P')
      .replaceAll('{pages}', '&N');
  const sections = ({ start = '', end = '' }: Sections) => {
    const [left, right] = rtl ? [end, start] : [start, end];
    return escapeXml(
      (left ? `&L${field(left)}` : '') + (right ? `&R${field(right)}` : ''),
    );
  };
  const header = sections(options.header ?? {});
  const footer = sections({
    start: options.footer?.start ?? options.title ?? '',
    end: options.footer?.end ?? '{page} / {pages}',
  });
  return (
    '<printOptions horizontalCentered="1"/>' +
    '<pageMargins left="0.25" right="0.25" top="0.45" bottom="0.45" header="0.3" footer="0.3"/>' +
    `<pageSetup orientation="landscape" paperSize="${papers[options.paper ?? 'a3']}" fitToWidth="1" fitToHeight="0"/>` +
    (header || footer
      ? `<headerFooter>${header ? `<oddHeader>${header}</oddHeader>` : ''}${footer ? `<oddFooter>${footer}</oddFooter>` : ''}</headerFooter>`
      : '')
  );
}

function view(table: Table) {
  let leading = 0;
  while (
    leading < 2 &&
    ['item', 'location'].includes(table.kinds?.[leading] ?? '')
  )
    leading++;
  const x = table.summary ? 0 : (table.freeze ?? leading);
  const y = table.summary ? 2 : headerRow(table);
  const zoom = table.zoom ?? (table.summary ? 95 : 85);
  return (
    `<sheetViews><sheetView${table.rtl ? ' rightToLeft="1"' : ''} showGridLines="0" zoomScale="${zoom}" workbookViewId="0">` +
    `<pane ${x > 0 ? `xSplit="${x}" ` : ''}ySplit="${y}" topLeftCell="${columnName(x)}${y + 1}" activePane="${x ? 'bottomRight' : 'bottomLeft'}" state="frozen"/></sheetView></sheetViews>`
  );
}

function sheetXml(
  table: Table,
  index: number,
  styles: Styles,
  options: WorkbookOptions,
) {
  const { summary, rtl } = table;
  const sizes = summary
    ? [17.7, 32.7, 15.7, 13.7, 13.7, 13.7, 20.7, 70.7]
    : table.columns.map((name, i) => {
        const [min, max] = widths[table.kinds?.[i] ?? 'text'];
        const length = [...cellText(name)].length;
        // The filter arrow takes space on the only line of a 15 pt header.
        const arrow = !table.title && length > min ? 4 : 0;
        return Math.min(max, Math.max(min, Math.min(min, length) + 2 + arrow));
      });
  // Leave a place beside a one-column title for its link. Keep this extra
  // column outside the filter so readers still see the original table.
  if (table.title && table.back && sizes.length === 1)
    sizes.push(
      Math.min(40, Math.max(10, [...cellText(table.back.text)].length + 2)),
    );
  const last = sizes.length - 1;
  const rows: string[] = [],
    merges: string[] = [],
    links: string[] = [];
  const next = () => rows.length + 1;
  const ref = (i: number) => columnName(i) + next();
  function add(cells: string, height?: number) {
    rows.push(
      `<row r="${next()}"${height ? ` ht="${height}" customHeight="1"` : ''}>${cells}</row>`,
    );
  }
  function span(
    start: number,
    end: number,
    value: string,
    style: Parameters<Styles['index']>[0],
    link?: string,
  ) {
    if (end > start)
      merges.push(`<mergeCell ref="${ref(start)}:${ref(end)}"/>`);
    if (link)
      links.push(
        `<hyperlink ref="${ref(start)}" location="${escapeXml(quoteSheet(link))}!A1" display="${escapeXml(cellText(value))}"/>`,
      );
    const id = styles.index(style, rtl);
    let cells = '';
    for (let i = start; i <= end; i++)
      cells += cellXml(i === start ? value : null, ref(i), id);
    return cells;
  }
  const light = { bold: true, ink: 'paper' } as const;
  if (table.title) {
    const back = last > 0 ? table.back : undefined;
    const title = span(0, back ? last - 1 : last, table.title, {
      ...light,
      size: 18,
      fill: 'ink',
      indent: true,
    });
    add(
      title +
        (back
          ? span(
              last,
              last,
              back.text,
              { ...light, center: true, underline: true, fill: 'inkSoft' },
              back.sheet,
            )
          : ''),
      33.75,
    );
  }
  if (table.note)
    add(
      span(0, last, table.note, { fill: 'note', wrap: true, indent: true }),
      30.75,
    );
  function gap() {
    if (rows.length) add('');
  }
  function section(text: string) {
    gap();
    add(
      span(0, last, text, { ...light, size: 12, fill: 'accent', indent: true }),
      24,
    );
  }
  if (summary?.callouts.length) {
    gap();
    for (const [i, { label, text }] of summary.callouts.entries()) {
      add(
        span(0, 1, label, {
          ...light,
          size: 13,
          center: true,
          wrap: true,
          fill: i % 2 ? 'accent' : 'inkSoft',
        }) +
          span(2, 7, text, {
            size: 11,
            fill: 'callout',
            indent: true,
            wrap: true,
          }),
        53.25,
      );
    }
  }
  if (summary?.figures) section(summary.figures);
  const header = headerRow(table);
  const lastBody = header + table.rows.length;
  const end = columnName(table.columns.length - 1);
  let filter = '';
  if (table.columns.length) {
    const id = styles.index(
      { ...light, fill: 'inkSoft', center: true, wrap: true, border: 'header' },
      rtl,
    );
    add(
      table.columns.map((value, i) => cellXml(value, ref(i), id)).join(''),
      table.title ? 33.75 : 15,
    );
    filter = `<autoFilter ref="A${header}:${end}${lastBody}"/>`;
    let band = 0;
    for (const [r, row] of table.rows.entries()) {
      const kind = table.rowKinds?.[r] ?? 'body';
      if (kind === 'body') band++;
      let note = 0;
      const cells = table.columns.map((_, i) => {
        const cell = row[i] ?? null;
        const value = shown(cell);
        const column = table.kinds?.[i] ?? 'text';
        const length =
          typeof value === 'string'
            ? [...cellText(value)].length
            : String(value ?? '').length;
        if (column === 'note') note = Math.max(note, length);
        if (!summary)
          sizes[i] = Math.min(
            widths[column][1],
            Math.max(sizes[i] ?? 0, length + 2),
          );
        const style = bodyStyle(table, row, i, kind, band % 2 === 0, value);
        return cellXml(cell, ref(i), styles.index(style, rtl));
      });
      add(
        cells.join(''),
        note > 300 ? 63 : note > 180 ? 48.75 : note > 60 ? 42 : undefined,
      );
    }
  }
  if (summary?.findings) {
    section(summary.findings.heading);
    for (const { label, text } of summary.findings.rows)
      add(
        span(0, 1, label, {
          size: 11,
          bold: true,
          wrap: true,
          indent: true,
          fill: 'note',
        }) +
          span(2, 7, text, {
            size: 11,
            wrap: true,
            indent: true,
            fill: 'paper',
          }),
        41.25,
      );
  }
  if (summary?.links) {
    section(summary.links.heading);
    const names = summary.links.sheets;
    for (let i = 0; i < names.length; i += 4)
      add(
        names
          .slice(i, i + 4)
          .map((name, j) =>
            span(
              j * 2,
              j * 2 + 1,
              name,
              { ...light, fill: 'inkSoft', center: true, wrap: true },
              name,
            ),
          )
          .join(''),
        30,
      );
  }
  if (summary?.legend) {
    gap();
    add(
      span(0, last, summary.legend, {
        size: 9,
        italic: true,
        ink: 'muted',
        indent: true,
        wrap: true,
      }),
      24,
    );
  }

  const tabs = styles.colours.tabs;
  const tab = tabs[(table.family ?? (summary ? 0 : index)) % tabs.length];
  const cols = sizes
    .map(
      (width, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`,
    )
    .join('');
  const extent = columnName(Math.max(0, last));
  const bottom = Math.max(1, rows.length);
  const xml =
    `${XML}<worksheet xmlns="${MAIN}"><sheetPr><tabColor rgb="FF${tab}"/><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<dimension ref="A1:${extent}${bottom}"/>${view(table)}<sheetFormatPr defaultRowHeight="15"/>` +
    `<cols>${cols}</cols><sheetData>${rows.join('')}</sheetData>${filter}` +
    (merges.length
      ? `<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>`
      : '') +
    (links.length ? `<hyperlinks>${links.join('')}</hyperlinks>` : '') +
    printSettings(options, rtl) +
    '</worksheet>';
  const defined = (name: string, range: string, hidden = false) =>
    `<definedName name="_xlnm.${name}" localSheetId="${index}"${hidden ? ' hidden="1"' : ''}>${escapeXml(quoteSheet(table.name))}!${range}</definedName>`;
  const names =
    (filter
      ? defined('_FilterDatabase', `$A$${header}:$${end}$${lastBody}`, true)
      : '') +
    defined('Print_Titles', `$1:$${header}`) +
    defined('Print_Area', `$A$1:$${extent}$${bottom}`);
  return { xml, names };
}

function coreXml(title?: string) {
  return (
    XML +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    (title ? `<dc:title>${escapeXml(cellText(title))}</dc:title>` : '') +
    '<dcterms:created xsi:type="dcterms:W3CDTF">1980-01-01T00:00:00Z</dcterms:created></cp:coreProperties>'
  );
}

/** The fmtid every custom document property carries. */
const CUSTOM_FMTID = '{D5CDD505-2E9C-101B-9397-08002B2CF9AE}';

function* customXml(properties: Iterable<[string, string]>) {
  yield `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">`;
  let pid = 2;
  for (const [name, value] of properties)
    yield `<property fmtid="${CUSTOM_FMTID}" pid="${pid++}" name="${escapeXml(name)}"><vt:lpwstr>${escapeXmlText(value)}</vt:lpwstr></property>`;
  yield '</Properties>';
}

/** Count exactly what the reader inflates, without joining oversized XML. */
export function propertiesBytes(
  properties: Iterable<[string, string]>,
): number {
  let bytes = 0;
  for (const piece of customXml(properties)) bytes += Buffer.byteLength(piece);
  return bytes;
}

function parts(
  tables: Table[],
  properties: Array<[string, string]>,
  options: WorkbookOptions,
): Array<[string, string]> {
  const sheets = tables.map((_, i) => i + 1);
  const styles = new Styles(
    options.palette,
    options.font && cellText(options.font),
  );
  const pages = tables.map((table, i) => sheetXml(table, i, styles, options));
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
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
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
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
        (custom
          ? `<Relationship Id="rId2" Type="${REL}/custom-properties" Target="docProps/custom.xml"/>`
          : '') +
        '</Relationships>',
    ],
    [
      'xl/workbook.xml',
      `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><bookViews><workbookView activeTab="${options.active ?? 0}"/></bookViews><sheets>` +
        tables
          .map(
            (t, i) =>
              `<sheet name="${escapeXml(t.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
          )
          .join('') +
        `</sheets><definedNames>${pages.map((p) => p.names).join('')}</definedNames>${calc}</workbook>`,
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
    ['xl/styles.xml', XML + styles.xml()],
    ['docProps/core.xml', coreXml(options.title)],
    ...pages.map(
      ({ xml }, i) =>
        [`xl/worksheets/sheet${i + 1}.xml`, xml] as [string, string],
    ),
    ...(custom
      ? [
          ['docProps/custom.xml', [...customXml(properties)].join('')] as [
            string,
            string,
          ],
        ]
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
  options: WorkbookOptions = {},
): Buffer {
  return zip(parts(tables, properties, options));
}
