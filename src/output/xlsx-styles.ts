// Styles are indexed in first-use order. Intern each XML component separately
// so styles with the same appearance share the same resources across sheets.
import type { Cell, Table } from './xlsx.ts';

export const palette = {
  ink: '12324A',
  inkSoft: '134866',
  muted: '596F7B',
  accent: '116A6C',
  paper: 'FFFFFF',
  band: 'F4F8FA',
  rule: 'D8E2E6',
  note: 'E6F2F2',
  callout: 'EAF2F4',
  sourceA: 'E8F1F7',
  sourceB: 'F0F1FC',
  result: 'E4F3EE',
  diffFill: 'FFF0DC',
  diffInk: '8A3F21',
  good: 'DDF1EC',
  info: 'EBF1F7',
  neutral: 'EEF1F3',
  tabs: ['12324A', '306E8C', '168079', '315B77', 'AD7752', '7B8990', '566672'],
};
export type Palette = typeof palette;
export const widths = {
  text: [10, 40],
  location: [14, 24],
  item: [24, 40],
  unit: [8, 12],
  length: [12, 18],
  count: [10, 16],
  fine: [10, 16],
  quantity: [12, 18],
  money: [12, 18],
  percent: [10, 14],
  difference: [12, 16],
  change: [12, 16],
  status: [16, 26],
  note: [30, 85],
} as const;
export type ColumnKind = keyof typeof widths;
export type RowKind = 'body' | 'subtotal' | 'total' | 'apart';
export type Level = 'good' | 'info' | 'neutral' | 'warn';

const formats = {
  length: '#,##0.0;[Red](#,##0.0);0.0',
  count: '#,##0;[Red](#,##0);0',
  fine: '#,##0.0##;[Red](#,##0.0##);0.0',
  money: '#,##0.00;[Red](#,##0.00);0.00',
  percent: '0.0%',
  difference: '+#,##0.0;-#,##0.0;0.0',
  change: '+0.0%;-0.0%;0.0%',
};
export const numeric = (kind: ColumnKind) =>
  kind === 'quantity' || Object.hasOwn(formats, kind);

export const escapeXmlText = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const escapeXml = (s: string): string =>
  escapeXmlText(s).replace(/"/g, '&quot;');

type Colour = Exclude<keyof Palette, 'tabs'>;
interface Style {
  ink?: Colour;
  fill?: Colour;
  size?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  center?: boolean;
  wrap?: boolean;
  indent?: boolean;
  border?: 'header' | 'body' | 'subtotal' | 'total';
  format?: string;
}

export function bodyStyle(
  table: Table,
  row: Cell[],
  col: number,
  kind: RowKind,
  even: boolean,
  value: string | number | null,
): Style {
  const column = table.kinds?.[col] ?? 'text';
  const number = numeric(column);
  const style: Style = {
    fill: even ? 'band' : 'paper',
    border: 'body',
    center: number || column === 'unit',
    wrap: !number && column !== 'unit',
    indent: ['location', 'item', 'status'].includes(column),
    bold: column === 'item' || column === 'status',
    ink: column === 'location' ? 'inkSoft' : 'ink',
    size: column === 'note' ? 9 : 10,
  };
  if (column === 'quantity') {
    const cell = row[table.unitColumn ?? -1];
    const unit = cell && typeof cell === 'object' ? cell.value : cell;
    style.format = formats.count;
    if (typeof unit === 'string') {
      if (table.decimalUnits?.includes(unit)) style.format = formats.length;
      else if (table.fineUnits?.has(unit)) style.format = formats.fine;
    }
  } else if (number) style.format = formats[column as keyof typeof formats];
  if (column === 'difference' && table.countDifferences?.[col])
    style.format = '+#,##0;-#,##0;0';
  if (kind !== 'body') {
    const total = kind === 'total';
    style.fill = total ? 'inkSoft' : 'note';
    style.ink = total ? 'paper' : 'ink';
    style.bold = true;
    style.italic = kind === 'apart' && !number && column !== 'unit';
    style.border = total ? 'total' : 'subtotal';
  } else if (column === 'status') {
    const key = String(value ?? '');
    const level =
      table.status && Object.hasOwn(table.status, key)
        ? table.status[key]
        : 'neutral';
    style.fill = level === 'warn' ? 'diffFill' : (level ?? 'neutral');
  } else if (column === 'difference' || column === 'change') {
    if (typeof value === 'number') {
      style.ink = value === 0 ? 'muted' : 'diffInk';
      if (value !== 0) {
        style.fill = 'diffFill';
        style.bold = true;
      }
    }
  } else if (number) {
    const tint = table.tints?.[col];
    if (tint)
      style.fill =
        tint === 'a' ? 'sourceA' : tint === 'b' ? 'sourceB' : 'result';
    if (tint === 'result') style.bold = true;
  }
  return style;
}

function intern(map: Map<string, number>, key: string) {
  const index = map.get(key) ?? map.size;
  if (index === map.size) map.set(key, index);
  return index;
}
const collection = (name: string, map: Map<string, number>) =>
  `<${name} count="${map.size}">${[...map.keys()].join('')}</${name}>`;

export class Styles {
  colours: Palette;
  private font: string;
  private formats = new Map<string, number>();
  private fonts = new Map<string, number>();
  private fills = new Map<string, number>();
  private borders = new Map<string, number>();
  private xfs = new Map<string, number>();

  constructor(overrides: Partial<Palette> = {}, font = 'Arial') {
    this.colours = { ...palette, ...overrides };
    this.font = escapeXml(font);
    for (const type of ['none', 'gray125'])
      intern(this.fills, `<fill><patternFill patternType="${type}"/></fill>`);
    this.index({});
  }

  index(s: Style, rtl = false) {
    const colour = (role: Colour) => `<color rgb="FF${this.colours[role]}"/>`;
    const font = intern(
      this.fonts,
      `<font>${s.bold ? '<b/>' : ''}${s.italic ? '<i/>' : ''}${s.underline ? '<u/>' : ''}<sz val="${s.size ?? 10}"/>${colour(s.ink ?? 'ink')}<name val="${this.font}"/></font>`,
    );
    const fill = s.fill
      ? intern(
          this.fills,
          `<fill><patternFill patternType="solid"><fgColor rgb="FF${this.colours[s.fill]}"/><bgColor indexed="64"/></patternFill></fill>`,
        )
      : 0;
    const top =
      s.border === 'total' || s.border === 'subtotal'
        ? `<top style="${s.border === 'total' ? 'medium' : 'thin'}">${colour('accent')}</top>`
        : '<top/>';
    const bottom =
      s.border === 'header'
        ? `<bottom style="medium">${colour('accent')}</bottom>`
        : s.border === 'body'
          ? `<bottom style="thin">${colour('rule')}</bottom>`
          : '<bottom/>';
    const border = intern(
      this.borders,
      `<border><left/><right/>${top}${bottom}<diagonal/></border>`,
    );
    const numFmt = s.format ? 164 + intern(this.formats, s.format) : 0;
    const align = `<alignment horizontal="${s.center ? 'center' : rtl ? 'right' : 'left'}" vertical="center"${s.wrap ? ' wrapText="1"' : ''}${s.indent ? ' indent="1"' : ''}${rtl ? ' readingOrder="2"' : ''}/>`;
    const attributes = `numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"`;
    return intern(
      this.xfs,
      this.xfs.size === 0
        ? `<xf ${attributes}/>`
        : `<xf ${attributes}${numFmt ? ' applyNumberFormat="1"' : ''} applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`,
    );
  }

  xml() {
    const formats = [...this.formats]
      .map(
        ([code, id]) =>
          `<numFmt numFmtId="${164 + id}" formatCode="${escapeXml(code)}"/>`,
      )
      .join('');
    return (
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      (formats
        ? `<numFmts count="${this.formats.size}">${formats}</numFmts>`
        : '') +
      collection('fonts', this.fonts) +
      collection('fills', this.fills) +
      collection('borders', this.borders) +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      collection('cellXfs', this.xfs) +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
    );
  }
}
