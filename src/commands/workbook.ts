// Build tables from caller data. The layout can select columns and operations,
// but only this module constructs formulas, using validated cell coordinates.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { CommandInput } from '../cli/table.ts';
import { AxiError, usage } from '../errors.ts';
import { render } from '../output/toon.ts';
import {
  bodyRow,
  type Cell,
  type ColumnKind,
  cellText,
  columnName,
  type Level,
  type Palette,
  quoteSheet,
  type SummaryBlocks,
  shown,
  type Table,
  type WorkbookOptions,
  workbook,
} from '../output/xlsx.ts';
import { numeric, palette, widths } from '../output/xlsx-styles.ts';
import { resolvePath, str } from './common.ts';
import { MAX_CSV_BYTES, parseCsv } from './csv.ts';
import { line } from './workbook-bands.ts';

type ObjectValue = Record<string, unknown>;
const levels = ['good', 'info', 'neutral', 'warn'] as const;
const rowKinds = ['body', 'subtotal', 'apart', 'total'] as const;
function object(v: unknown, field: string): ObjectValue {
  if (!v || typeof v !== 'object' || Array.isArray(v))
    throw usage(`Give ${field} as a JSON object.`);
  return v as ObjectValue;
}
function list(v: unknown, field: string): unknown[] {
  if (!Array.isArray(v)) throw usage(`Give ${field} as an array.`);
  return v;
}
function text(v: unknown, field: string) {
  if (typeof v !== 'string' || !v.trim())
    throw usage(`Give non-empty text for ${field}.`);
  return v;
}
function choice<T extends string>(
  v: unknown,
  allowed: readonly T[],
  field: string,
): T {
  if (typeof v !== 'string' || !allowed.includes(v as T))
    throw usage(`For ${field}, choose one of ${allowed.join(', ')}.`);
  return v as T;
}
function integer(v: unknown, field: string, min: number, max: number) {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw usage(`Give ${field} as a whole number from ${min} to ${max}.`);
  return v;
}
function flag(v: unknown, field: string, defaultValue = false) {
  if (v === undefined) return defaultValue;
  if (typeof v !== 'boolean') throw usage(`Use true or false for ${field}.`);
  return v;
}

function options(layout: ObjectValue, count: number) {
  const out: WorkbookOptions = {};
  if (layout.title !== undefined) out.title = line(layout.title, 'title', 120);
  if (layout.font !== undefined)
    out.font = line(text(layout.font, 'font'), 'font', 31);
  if (layout.paper !== undefined)
    out.paper = choice(
      layout.paper,
      ['a3', 'a4', 'letter', 'tabloid'],
      'paper',
    );
  if (layout.active !== undefined)
    out.active = integer(layout.active, 'active', 0, count - 1);
  for (const field of ['header', 'footer'] as const) {
    if (layout[field] === undefined) continue;
    const sections = object(layout[field], field);
    const value: NonNullable<WorkbookOptions['header']> = {};
    for (const side of ['start', 'end'] as const) {
      if (sections[side] !== undefined)
        value[side] = line(sections[side], `${field}.${side}`, 255);
    }
    out[field] = value;
  }
  if (layout.palette !== undefined) {
    const colour = (v: unknown) => {
      if (typeof v !== 'string' || !/^[0-9a-f]{6}$/i.test(v))
        throw usage('Use six hexadecimal digits per palette colour.');
      return v.toUpperCase();
    };
    const overrides: Partial<Palette> = {};
    for (const [role, v] of Object.entries(object(layout.palette, 'palette'))) {
      if (!Object.hasOwn(palette, role))
        throw usage('Choose a role from the workbook palette.');
      if (role === 'tabs') {
        overrides.tabs = list(v, 'palette.tabs').map(colour);
        if (!overrides.tabs.length)
          throw usage('Give palette.tabs at least one colour.');
      } else overrides[role as Exclude<keyof Palette, 'tabs'>] = colour(v);
    }
    out.palette = overrides;
  }
  return out;
}

function tableOf(spec: ObjectValue, rtl: boolean, names: Set<string>): Table {
  const name = text(spec.name, 'sheet name');
  if (
    name.length > 31 ||
    /[[\]:*?/\\\r\n\t]|^'|'$/u.test(name) ||
    cellText(name) !== name
  )
    throw usage(
      'Give each sheet a name of up to 31 visible characters without []:*?/\\ or leading or trailing apostrophes.',
    );
  if (names.has(name.toLowerCase()))
    throw usage('Give each sheet a different name, ignoring case.');
  names.add(name.toLowerCase());
  const table: Table = {
    name,
    rtl: flag(spec.rtl, 'rtl', rtl),
    columns: [],
    rows: [],
  };
  if (spec.title !== undefined)
    table.title = line(spec.title, 'sheet title', 120);
  if (spec.note !== undefined) table.note = line(spec.note, 'sheet note', 400);
  if (spec.zoom !== undefined) table.zoom = integer(spec.zoom, 'zoom', 10, 400);
  if (spec.family !== undefined)
    table.family = integer(spec.family, 'family', 0, Number.MAX_SAFE_INTEGER);
  if (spec.status !== undefined) {
    const mapping = object(spec.status, 'status');
    table.status = Object.fromEntries(
      Object.entries(mapping).map(([label, v]): [string, Level] => [
        label,
        choice(v, levels, 'status level'),
      ]),
    );
  }
  return table;
}

interface Column {
  kind: ColumnKind;
  source: number;
  sum: boolean;
  of?: [number, number];
}
function decimal(raw: string) {
  return (
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw.trim()) &&
    Number.isFinite(Number(raw))
  );
}

function inferKind(body: string[][], index: number): ColumnKind {
  let numbers = true;
  let fractional = false;
  let longest = 0;
  for (const row of body) {
    const value = row[index];
    if (!value) continue;
    longest = Math.max(longest, value.length);
    if (!decimal(value)) numbers = false;
    else if (!Number.isInteger(Number(value))) fractional = true;
  }
  if (numbers) return fractional ? 'length' : 'count';
  return longest > 60 ? 'note' : 'text';
}

function columnsOf(
  table: Table,
  spec: ObjectValue,
  csv?: { headers: Map<string, number>; body: string[][] },
) {
  const headers = csv?.headers;
  const raw =
    headers && spec.columns === undefined
      ? [...headers.keys()]
          .filter((key) => key !== spec.rowKind)
          .map((csv) => ({ csv }))
      : list(spec.columns, 'columns');
  const max = headers ? 16384 : 8;
  if (!raw.length || raw.length > max)
    throw usage(`Give from 1 to ${max} columns.`);
  const columns = raw.map((v) => object(v, 'column'));
  table.columns = columns.map((c) =>
    text(headers && c.header === undefined ? c.csv : c.header, 'column header'),
  );
  const indexes = new Map(table.columns.map((header, i) => [header, i]));
  if (indexes.size !== columns.length)
    throw usage('Use a different header for each column.');
  const sources = columns.map((c, i) => {
    if (!headers || c.of !== undefined) return -1;
    const source = headers.get(text(c.csv, 'csv column'));
    if (source === undefined)
      throw usage(`Column ${i + 1} needs a header present in the CSV file.`);
    return source;
  });
  const inferred = new Map<number, ColumnKind>();
  const kinds = columns.map((c, i): ColumnKind => {
    if (c.kind !== undefined)
      return choice(c.kind, Object.keys(widths) as ColumnKind[], 'column kind');
    const source = sources[i] as number;
    if (!csv || source < 0) return 'text';
    const kind = inferred.get(source) ?? inferKind(csv.body, source);
    inferred.set(source, kind);
    return kind;
  });
  const [first, second] = kinds.flatMap((kind, i) =>
    kind === 'text' ? [i] : [],
  );
  if (csv && first !== undefined && second !== undefined) {
    if (columns[first]?.kind === undefined) kinds[first] = 'location';
    if (columns[second]?.kind === undefined) kinds[second] = 'item';
  }
  table.kinds = kinds;
  table.tints = columns.map((c) =>
    c.tint == null
      ? null
      : choice(c.tint, ['a', 'b', 'result'] as const, 'tint'),
  );
  if (spec.unitColumn !== undefined) {
    table.unitColumn = integer(
      spec.unitColumn,
      'unitColumn',
      0,
      columns.length - 1,
    );
  }
  if (spec.decimalUnits !== undefined)
    table.decimalUnits = list(spec.decimalUnits, 'decimalUnits').map((v) =>
      text(v, 'decimalUnits'),
    );
  const definitions = columns.map((c, i): Column => {
    const kind = kinds[i] as ColumnKind;
    const column: Column = {
      kind,
      source: sources[i] as number,
      sum: flag(c.sum, 'sum'),
    };
    if (column.sum && !numeric(kind))
      throw usage('Use sum only on number columns.');
    if (c.of !== undefined) {
      if (
        (kind !== 'change' && kind !== 'difference') ||
        c.csv !== undefined ||
        column.sum
      )
        throw usage(
          'Use of on a difference or change column without csv or sum.',
        );
      const pair = list(c.of, 'of');
      const indexOf = (key: unknown) => {
        const index = indexes.get(text(key, 'of'));
        if (index === undefined || !numeric(kinds[index] as ColumnKind))
          throw usage('Use headers of number columns in this sheet for of.');
        return index;
      };
      if (pair.length !== 2)
        throw usage('Give of exactly two number column headers.');
      column.of = [indexOf(pair[0]), indexOf(pair[1])];
    }
    return column;
  });
  table.countDifferences = definitions.map(
    (c) => !!c.of && c.of.every((i) => kinds[i] === 'count'),
  );
  return definitions;
}

/** Evaluate computed columns in dependency order, even if a source is to the right. */
function comparisons(columns: Column[]) {
  const pending = new Set(columns.flatMap((c, i) => (c.of ? [i] : [])));
  const order: number[] = [];
  while (pending.size) {
    const size = pending.size;
    for (const i of pending) {
      if (columns[i]?.of?.some((j) => pending.has(j))) continue;
      order.push(i);
      pending.delete(i);
    }
    if (size === pending.size)
      throw usage('Remove the circular references between computed columns.');
  }
  return (row: Cell[], r: number) => {
    for (const i of order) {
      const column = columns[i] as Column;
      if (!column.of) continue;
      const [a, b] = column.of;
      const left = shown(row[a] ?? null),
        right = shown(row[b] ?? null);
      if (typeof left !== 'number' || typeof right !== 'number') continue;
      const x = columnName(a) + r,
        y = columnName(b) + r;
      const change = column.kind === 'change';
      const value = change
        ? left === 0
          ? ''
          : (right - left) / left
        : right - left;
      if (value !== '' && !Number.isFinite(value))
        throw usage('Use smaller comparison values.');
      row[i] = {
        formula: change ? `IF(${x}=0,"",(${y}-${x})/${x})` : `${y}-${x}`,
        value,
      };
    }
  };
}

function csvValue(raw: string, column: Column, position: string) {
  if (raw === '') return null;
  if (!numeric(column.kind)) return raw;
  if (!decimal(raw))
    throw usage(
      `${position} needs a number with a decimal point and no grouping, or an empty cell.`,
    );
  return Number(raw);
}

/** Collapse adjacent inputs to ranges, skipping excluded rows and previous totals. */
function sumOf(table: Table, col: number, indices: number[]): Cell {
  if (!indices.length) return null;
  const ref = (i: number) => columnName(col) + bodyRow(table, i);
  const terms: string[] = [];
  let value = 0;
  for (let at = 0; at < indices.length; at++) {
    const first = indices[at] as number;
    let last = first;
    while (indices[at + 1] === last + 1) {
      last++;
      at++;
    }
    terms.push(`${ref(first)}:${ref(last)}`);
    for (let i = first; i <= last; i++) {
      const v = shown(table.rows[i]?.[col] ?? null);
      if (typeof v === 'number') value += v;
    }
  }
  const sums: string[] = [];
  for (let i = 0; i < terms.length; i += 255)
    sums.push(`SUM(${terms.slice(i, i + 255).join(',')})`);
  const formula = sums.join('+');
  if (formula.length > 8192 || !Number.isFinite(value))
    throw usage(
      'Supply the total directly or split this sheet into smaller groups.',
    );
  return { formula, value };
}

function readFile(path: string, field: string) {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) throw usage(`Give a regular file for ${field}.`);
    if (stat.size > MAX_CSV_BYTES)
      throw new AxiError('too_large', `Keep ${field} within 4 MB.`);
    return readFileSync(path, 'utf8');
  } catch (e) {
    if (e instanceof AxiError) throw e;
    throw new AxiError(
      'not_found',
      `Check the path and read permission for ${field}.`,
    );
  }
}

// Bound expansion too: many columns can repeat the same long CSV field.
class Budget {
  cells = 0;
  chars = 0;
  add(row: Cell[]) {
    this.cells += row.length;
    for (const v of row)
      this.chars +=
        typeof v === 'string'
          ? v.length
          : typeof v === 'object' && v
            ? v.formula.length + String(v.value).length
            : 0;
    if (this.cells > 1000000 || this.chars > 32000000)
      throw new AxiError(
        'too_large',
        'Split the workbook into smaller tables of at most one million cells and 32 million characters combined.',
      );
  }
}

function addCsv(
  table: Table,
  spec: ObjectValue,
  folder: string,
  index: number,
  budget: Budget,
) {
  const path = resolve(folder, text(spec.csv, 'sheet csv'));
  const [head, ...body] = parseCsv(
    readFile(path, `sheet ${index} CSV`),
    'table',
  );
  if (!head) throw usage(`Add the missing CSV header row for sheet ${index}.`);
  const headers = new Map(head.map((v, i) => [v.trim(), i]));
  if (headers.size !== head.length)
    throw usage(`Use unique CSV headers for sheet ${index}.`);
  const columns = columnsOf(table, spec, { headers, body });
  const compare = comparisons(columns);
  if (spec.freeze !== undefined)
    table.freeze = integer(
      spec.freeze,
      'freeze',
      0,
      Math.min(16383, columns.length),
    );
  const marker =
    spec.rowKind === undefined
      ? undefined
      : headers.get(text(spec.rowKind, 'rowKind'));
  if (spec.rowKind !== undefined && marker === undefined)
    throw usage('Name an existing CSV header in rowKind.');
  if (marker !== undefined && columns.some((c) => c.source === marker))
    throw usage('Leave the rowKind field out of the displayed columns.');
  const subtotals: number[] = [],
    group: number[] = [];
  table.rowKinds = [];
  for (const [i, cells] of body.entries()) {
    const position = `Sheet ${index}, row ${i + 2}`;
    if (cells.slice(head.length).some(Boolean))
      throw usage(`${position} has extra cells. Match the CSV header.`);
    const kind =
      marker === undefined
        ? 'body'
        : choice(cells[marker], rowKinds, `${position} rowKind`);
    table.rowKinds.push(kind);
    const row = columns.map((column, j) => {
      if (column.of) return null;
      const value = csvValue(
        cells[column.source] ?? '',
        column,
        `${position}, column ${j + 1}`,
      );
      if (value !== null || !column.sum) return value;
      if (kind === 'subtotal') return sumOf(table, j, group);
      if (kind === 'total')
        return sumOf(table, j, subtotals.length ? subtotals : group);
      return null;
    });
    compare(row, bodyRow(table, i));
    budget.add(row);
    table.rows.push(row);
    if (kind === 'body') group.push(i);
    if (kind === 'subtotal') {
      subtotals.push(i);
      group.length = 0;
    }
    if (kind === 'total') {
      subtotals.length = 0;
      group.length = 0;
    }
  }
}

function annotations(rows: unknown) {
  return list(rows, 'annotations').map((entry) => {
    const row = object(entry, 'annotation');
    return { label: text(row.label, 'label'), text: text(row.text, 'text') };
  });
}

function figureValue(v: unknown, tables: Map<string, Table>): Cell {
  if (
    v === null ||
    typeof v === 'string' ||
    (typeof v === 'number' && Number.isFinite(v))
  )
    return v;
  const ref = object(v, 'figure reference');
  const source = tables.get(text(ref.sheet, 'figure sheet'));
  if (!source) throw usage('Reference a table sheet in each figure.');
  const row = integer(ref.row, 'figure row', 1, source.rows.length) - 1;
  const column = source.columns.indexOf(text(ref.column, 'figure column'));
  if (column < 0)
    throw usage('Reference an existing header in the figure’s source table.');
  const value = shown(source.rows[row]?.[column] ?? null);
  const target = `${quoteSheet(source.name)}!${columnName(column)}${bodyRow(source, row)}`;
  if (value === null)
    return { formula: `IF(ISBLANK(${target}),"",${target})`, value: '' };
  return {
    formula: target,
    value: typeof value === 'string' ? cellText(value) : value,
  };
}

function addSummary(
  table: Table,
  spec: ObjectValue,
  tables: Table[],
  budget: Budget,
) {
  const blocks: SummaryBlocks = {
    callouts: spec.callouts === undefined ? [] : annotations(spec.callouts),
  };
  table.summary = blocks;
  const sources = new Map(tables.map((t) => [t.name, t]));
  if (spec.figures !== undefined) {
    const figures = object(spec.figures, 'figures');
    blocks.figures = text(figures.heading, 'figures heading');
    const columns = columnsOf(table, figures);
    const compare = comparisons(columns);
    for (const [i, entry] of list(figures.rows, 'figures.rows').entries()) {
      const values = list(entry, 'figure row');
      if (values.length !== columns.length)
        throw usage(
          'Give each figure row one value per column, using null for computed cells.',
        );
      const row = columns.map((col, j) =>
        col.of ? null : figureValue(values[j], sources),
      );
      compare(row, bodyRow(table, i));
      budget.add(row);
      table.rows.push(row);
    }
  }
  if (spec.findings !== undefined) {
    const findings = object(spec.findings, 'findings');
    blocks.findings = {
      heading: text(findings.heading, 'findings heading'),
      rows: annotations(findings.rows),
    };
  }
  if (spec.links !== undefined) {
    blocks.links = {
      heading: text(object(spec.links, 'links').heading, 'links heading'),
      sheets: [...sources.keys()],
    };
  }
  if (spec.legend !== undefined) blocks.legend = text(spec.legend, 'legend');
}

export function writeLayout(input: CommandInput) {
  const layoutFlag = str(input.values, 'layout');
  const xlsx = str(input.values, 'xlsx');
  if (!layoutFlag || !xlsx || !/[.]xlsx$/i.test(xlsx))
    throw usage('Give --layout <layout.json> and --xlsx <out.xlsx>.');
  const file = resolvePath(input.io, layoutFlag),
    path = resolvePath(input.io, xlsx);
  const force = input.values.force === true;
  if (!force && existsSync(path))
    throw new AxiError(
      'exists',
      'Choose a new output name or use --force to replace the workbook.',
    );
  const source = readFile(file, '--layout');
  let decoded: unknown;
  try {
    decoded = JSON.parse(source.replace(/^\ufeff/, ''));
  } catch {
    throw usage('Give --layout a valid JSON file.');
  }
  const layout = object(decoded, 'layout');
  const sheets = list(layout.sheets, 'sheets');
  if (!sheets.length || sheets.length > 50)
    throw usage('Give sheets from 1 to 50 tables.');
  const rtl = flag(layout.rtl, 'rtl');
  const names = new Set<string>();
  const summary =
    layout.summary === undefined
      ? undefined
      : object(layout.summary, 'summary');
  const overview = summary && tableOf(summary, rtl, names);
  const opts = options(layout, sheets.length + Number(!!overview));
  const budget = new Budget();
  const tables = sheets.map((entry, i) => {
    const spec = object(entry, 'sheet');
    const table = tableOf(spec, rtl, names);
    addCsv(table, spec, dirname(file), i + 1, budget);
    if (overview && spec.back !== undefined)
      table.back = { text: text(spec.back, 'back'), sheet: overview.name };
    return table;
  });
  if (overview && summary) {
    addSummary(overview, summary, tables, budget);
    tables.unshift(overview);
  }
  const data = workbook(tables, [], opts);
  try {
    writeFileSync(path, data, { flag: force ? 'w' : 'wx' });
  } catch {
    throw new AxiError('not_found', 'Choose a writable path for --xlsx.');
  }
  return render({
    workbook: path,
    sheets: tables.map((t) => ({ sheet: t.name, rows: t.rows.length })),
  });
}
