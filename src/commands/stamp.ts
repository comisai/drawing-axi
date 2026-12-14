// The stamp `bill` and `summary --xlsx` leave in the workbook they write, and
// `bill --check`, which says whether a workbook still holds those cells.
// - `drawing-axi-bill`: the first 32 hex digits of the SHA-256 of every cell
//   value of every sheet, in order: each sheet's name, then each cell's
//   place, kind and value; a formula cell by its formula.
// - `drawing-axi-bill-sheet-<n>`: the nth sheet's own 16 hex digits and its
//   name, so a check can say which sheet is missing, added or changed.
// - `drawing-axi-bill-by`: the command that wrote it, bill or summary.
// - `drawing-axi-answer`: bill's answer, as JSON (see answer.ts). When it is
//   there, the stamp covers it too: the hash is of the cells, then it.
//   Excel keeps a property's value to 255 characters, so a longer answer is
//   written as `parts <n>` with `drawing-axi-answer-1` to `-<n>`, each at
//   most 255 UTF-16 code units, joined in order to read it.
// Formatting is not in the stamp: widths, fonts and fills may change.

import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import type { CommandInput } from '../cli/table.ts';
import { storeysOfKey } from '../drawing/storeys.ts';
import { AxiError, usage } from '../errors.ts';
import { FEET_PER_M, LINEAR_FOOT } from '../output/units.ts';
import { recordOutput } from '../output/views.ts';
import {
  propertiesBytes,
  type Table,
  type WorkbookOptions,
  workbook,
} from '../output/xlsx.ts';
import {
  type CellValue,
  MAX_PART_BYTES,
  NotWorkbook,
  PropertiesTooLarge,
  readWorkbookValues,
  type SheetValues,
  WorkbookTooLarge,
  type WorkbookValues,
} from '../output/xlsx-read.ts';
import type { Answer } from './answer.ts';
import { MAX_FILE_BYTES, resolvePath, str } from './common.ts';
import {
  COLOUR_WITHIN,
  type OwnerLabels,
  selectorFields,
  selectorRefs,
} from './owner-labels.ts';

export const STAMP = 'drawing-axi-bill';
export const ANSWER = 'drawing-axi-answer';
/** Excel keeps at most this many characters of a property's value. */
const PROPERTY_MOST = 255;
const MIB = 1024 * 1024;
export const ANSWER_LIMIT = 16;

export function answerLimitOf(raw: string | undefined): number {
  if (raw === undefined) return ANSWER_LIMIT;
  const limit = Number(raw);
  if (
    !/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim()) ||
    !(limit > 0 && limit <= MAX_PART_BYTES / MIB)
  )
    throw usage(
      `--answer-limit takes a positive number of MiB up to ${MAX_PART_BYTES / MIB}, default ${ANSWER_LIMIT}.`,
    );
  return limit;
}

// Serialize tables a row at a time. A refused answer can exceed the
// runtime's string limit even though its individual rows fit easily.
function* answerJson(doc: Record<string, unknown>): Generator<string> {
  yield '{';
  let comma = false;
  for (const [key, value] of Object.entries(doc)) {
    if (value === undefined) continue;
    if (comma) yield ',';
    comma = true;
    yield JSON.stringify(key);
    yield ':';
    if (Array.isArray(value)) {
      yield '[';
      for (const [i, row] of value.entries()) {
        if (i) yield ',';
        yield JSON.stringify(row) ?? 'null';
      }
      yield ']';
    } else if (value && typeof value === 'object') {
      yield* answerJson(value as Record<string, unknown>);
    } else yield JSON.stringify(value);
  }
  yield '}';
}

/** A value as properties of at most PROPERTY_MOST code units each. */
function* propertyValues(pieces: Iterable<string>) {
  let rest = '';
  for (const piece of pieces) {
    const text = rest + piece;
    let start = 0;
    while (text.length - start > PROPERTY_MOST) {
      let end = start + PROPERTY_MOST;
      const last = text.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff) end--;
      yield text.slice(start, end);
      start = end;
    }
    rest = text.slice(start);
  }
  yield rest;
}

function* answerProperties(
  values: Iterable<string>,
  count: number,
): Generator<[string, string]> {
  if (count > 1) yield [ANSWER, `parts ${count}`];
  let i = 0;
  for (const value of values)
    yield [count > 1 ? `${ANSWER}-${++i}` : ANSWER, value];
}

/**
 * bill's answer as a workbook holds it, its parts joined; undefined when it
 * has none, or a part is missing.
 */
export function readAnswer(
  properties: ReadonlyMap<string, string>,
): string | undefined {
  const head = properties.get(ANSWER);
  const m = head === undefined ? null : /^parts (\d+)$/.exec(head);
  if (!m) return head;
  // A workbook needs the header plus one property for each part. Bound
  // the loop by what was read, even for an implausibly large declaration.
  const count = Number(m[1]);
  if (count < 1 || count >= properties.size) return undefined;
  let out = '';
  for (let i = 1; i <= count; i++) {
    const part = properties.get(`${ANSWER}-${i}`);
    if (part === undefined) return undefined;
    out += part;
  }
  return out;
}
const SHEET_STAMP = `${STAMP}-sheet-`;
const BY = `${STAMP}-by`;
const STAMP_HEX = 32;
const SHEET_HEX = 16;

/** The commands that stamp their workbook. */
export type Writer = 'bill' | 'summary';

const values = (s: SheetValues) => [
  s.name,
  s.cells.map((c) => [c.ref, c.kind, c.value]),
];
const sha = (data: unknown): string =>
  createHash('sha256').update(JSON.stringify(data), 'utf8').digest('hex');

/**
 * The stamp of a workbook's sheets, in order, and of its answer when it
 * has one. A workbook without one is stamped as before answers were kept.
 */
export const stampOf = (sheets: SheetValues[], answer?: string): string =>
  sha(
    answer === undefined
      ? sheets.map(values)
      : [sheets.map(values), [ANSWER, answer]],
  ).slice(0, STAMP_HEX);
const sheetStampOf = (s: SheetValues): string =>
  sha(values(s)).slice(0, SHEET_HEX);

// Reserve the fixed-width hex digests. This lets us count every property
// before building or reading back any potentially large worksheet.
function stampProperties(tables: Table[], by: Writer): Array<[string, string]> {
  return [
    [STAMP, '0'.repeat(STAMP_HEX)],
    ...tables.map(
      (s, i) =>
        [`${SHEET_STAMP}${i + 1}`, `${'0'.repeat(SHEET_HEX)} ${s.name}`] as [
          string,
          string,
        ],
    ),
    [BY, by],
  ];
}

// Read the cells back so verification sees exactly the values we stamp.
function writeStamped(
  tables: Table[],
  properties: Array<[string, string]>,
  answer: string | undefined,
  options: WorkbookOptions,
) {
  const { sheets } = readWorkbookValues(workbook(tables, [], options));
  properties[0] = [STAMP, stampOf(sheets, answer)];
  for (const [i, s] of sheets.entries())
    properties[i + 1] = [
      `${SHEET_STAMP}${i + 1}`,
      `${sheetStampOf(s)} ${s.name}`,
    ];
  return workbook(tables, properties, options);
}

export function stampedWorkbook(
  tables: Table[],
  by: Writer,
  answer?: string,
  options: WorkbookOptions = {},
): Buffer {
  const properties = stampProperties(tables, by);
  if (answer !== undefined) {
    const values = [...propertyValues([answer])];
    for (const part of answerProperties(values, values.length))
      properties.push(part);
  }
  return writeStamped(tables, properties, answer, options);
}

// Preserve exact selectors in JSON while keeping the XML property valid.
function* xmlSafeJson(doc: Record<string, unknown>) {
  for (const piece of answerJson(doc))
    yield piece.replace(
      /[\ufffe\uffff]/g,
      (ch) => `\\u${ch.charCodeAt(0).toString(16)}`,
    );
}

/** Check the entire properties part before opening the workbook path. */
export function billWorkbook(
  tables: Table[],
  answer: Pick<Answer, 'doc' | 'largestTables'>,
  options: WorkbookOptions,
  limit: number,
) {
  const parts = () => propertyValues(xmlSafeJson(answer.doc));
  let count = 0;
  let bytes = 0;
  const values: string[] = [];
  for (const value of parts()) {
    count++;
    bytes += Buffer.byteLength(value);
    if (bytes <= limit * MIB) values.push(value);
  }
  // If even the JSON cannot fit, count XML from a fresh pass instead of
  // keeping the oversized answer. Never join it before checking.
  function* fields() {
    yield* stampProperties(tables, 'bill');
    yield* answerProperties(count === values.length ? values : parts(), count);
  }
  const sizes = {
    answer_bytes: bytes,
    properties_bytes: propertiesBytes(fields()),
  };
  if (sizes.properties_bytes > limit * MIB)
    throw new AxiError(
      'too_large',
      `The answer properties would take ${sizes.properties_bytes} bytes, over the ${limit} MiB limit. The largest tables by row count are ${answer.largestTables}. File colours with --assign, omit a legend, key or title area with --exclude in summary, raise --ask-over, or bill buildings or floors apart and compare with --check --against. Raise --answer-limit only if the reader accepts more.`,
      { ...sizes, limit_mib: limit },
    );
  return {
    data: writeStamped(tables, [...fields()], values.join(''), options),
    sizes,
  };
}

/** How to change what each writer's workbook holds. */
const ROUTES: Record<Writer, string> = {
  bill: 'To change what it holds, run bill again with --rows, --sheet, --assign, --storeys or a summary saved with --exclude, and keep the workbook it writes unchanged; widths and fonts may change.',
  summary:
    'To change what it holds, run summary again with --xlsx, and keep the workbook it writes unchanged; widths and fonts may change.',
};
const NO_STAMP_ROUTE =
  'Write it with `drawing-axi bill`, or `drawing-axi summary --xlsx` for one sheet, and keep that workbook unchanged; widths and fonts may change.';

const names = (list: string[]): string => list.join(', ');
const sheetsWord = (list: string[]): string =>
  `${list.length === 1 ? 'sheet' : 'sheets'} ${names(list)}`;

function readBook(
  input: CommandInput,
  flag: string,
  maxPropertiesBytes: number,
) {
  const path = resolvePath(input.io, flag);
  let fd: number | undefined;
  try {
    const file = openSync(path, 'r');
    fd = file;
    const length = fstatSync(file).size;
    const source = {
      length,
      subarray(start: number, end: number) {
        const bytes = Buffer.allocUnsafe(
          Math.max(0, Math.min(end, length) - start),
        );
        let n = 0;
        while (n < bytes.length) {
          const read = readSync(file, bytes, n, bytes.length - n, start + n);
          if (!read) throw new NotWorkbook('the file ended during the read');
          n += read;
        }
        return bytes;
      },
    };
    return {
      path,
      book: readWorkbookValues(source, maxPropertiesBytes, MAX_FILE_BYTES),
    };
  } catch (error) {
    if (error instanceof WorkbookTooLarge)
      throw new AxiError(
        'too_large',
        `The --check file exceeds ${MAX_FILE_BYTES / MIB} MiB outside the properties part.`,
      );
    if (error instanceof PropertiesTooLarge)
      throw new AxiError(
        'too_large',
        `The workbook properties exceed the ${maxPropertiesBytes} byte reading limit. Their ZIP directory sizes are given. The workbook could not be checked.`,
        {
          properties_bytes: error.size,
          properties_compressed_bytes: error.packed,
        },
      );
    if (error instanceof NotWorkbook)
      throw new AxiError(
        'unsupported',
        `The --check file is not an .xlsx workbook: ${error.message}.`,
      );
    if (!(error as NodeJS.ErrnoException).code) throw error;
    throw new AxiError(
      'not_found',
      `The --check file cannot be read (${(error as NodeJS.ErrnoException).code}).`,
    );
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * `bill --check <file.xlsx>`: pass, naming the command that wrote it, or
 * which sheets differ from what it wrote.
 */
export function billCheck(
  input: CommandInput,
  owner?: OwnerLabels,
  maxPropertiesBytes = MAX_PART_BYTES,
): string {
  const flag = str(input.values, 'check') as string;
  const others = Object.keys(input.values).filter(
    (k) =>
      k !== 'check' &&
      k !== 'owner-labels' &&
      k !== 'against' &&
      k !== 'full' &&
      input.values[k] !== undefined,
  );
  if (
    (input.positionals.length || others.length) &&
    input.values.against !== undefined
  )
    throw usage(
      owner
        ? '--against goes with --check and optionally --full and --owner-labels.'
        : '--against goes with --check and optionally --full.',
    );
  if (input.positionals.length || others.length)
    throw usage(
      owner
        ? '--check takes one workbook and optionally --full and --owner-labels.'
        : '--check takes one workbook and no other argument or flag but --full: drawing-axi bill --check <file.xlsx>.',
    );
  const { path, book } = readBook(input, flag, maxPropertiesBytes);
  const checked = verifiedBook(book);
  const against = str(input.values, 'against');
  const peer =
    against === undefined ? null : readBook(input, against, maxPropertiesBytes);
  if (peer) {
    const other = verifiedBook(peer.book);
    if (checked.by !== 'bill' || other.by !== 'bill')
      throw usage('--against compares two workbooks written by bill.');
    checkRepeatedMetres(book, peer.book, checked.answer);
  }
  const { writer, answer } = checked;
  const sheets = book.sheets;
  return recordOutput(
    {
      check: 'pass',
      written_by: writer,
      workbook: path,
      answer_bytes: answer === undefined ? 0 : Buffer.byteLength(answer),
      properties_bytes: book.propertiesBytes,
      ...(book.propertiesBytes > ANSWER_LIMIT * MIB
        ? { answer_over_limit: true }
        : {}),
      sheets: names(sheets.map((s) => s.name)),
      detail: `every cell of its ${sheets.length === 1 ? 'sheet' : `${sheets.length} sheets`}${answer === undefined ? '' : ` and its ${ANSWER} property`} hold${answer === undefined ? 's' : ''} what \`${writer}\` wrote; formatting is not checked`,
      ...answerFields(answer, owner),
      ...(peer ? { against: peer.path } : {}),
      ...(peer && peer.book.propertiesBytes > ANSWER_LIMIT * MIB
        ? {
            against_answer_over_limit: true,
            against_properties_bytes: peer.book.propertiesBytes,
          }
        : {}),
    },
    input.values.full === true,
    'drawing-axi bill --check',
    [],
    ['must_ask'],
    ['legend_overrides', 'legend_style_m', 'ask_selectors'],
  );
}

/** Verify the stamp before using a workbook's cells as evidence. */
function verifiedBook(book: WorkbookValues): {
  by: Writer;
  writer: string;
  answer: string | undefined;
} {
  const stored = book.properties.get(STAMP);
  if (stored === undefined)
    throw new AxiError(
      'not_bill',
      `The --check workbook is not one \`drawing-axi bill\` or \`drawing-axi summary --xlsx\` wrote: it carries no ${STAMP} property. ${NO_STAMP_ROUTE}`,
      { differs: 'no property' },
    );
  const by: Writer = book.properties.get(BY) === 'summary' ? 'summary' : 'bill';
  const writer = `drawing-axi ${by}`;
  const sheets = book.sheets;
  const answer = readAnswer(book.properties);
  if (stampOf(sheets, answer) === stored) return { by, writer, answer };
  // Which sheets differ, from each sheet's own stamp.
  const was: Array<{ name: string; stamp: string }> = [];
  for (let n = 1; book.properties.has(`${SHEET_STAMP}${n}`); n++) {
    const m = /^([0-9a-f]+) (.*)$/s.exec(
      book.properties.get(`${SHEET_STAMP}${n}`) ?? '',
    );
    if (m) was.push({ stamp: m[1] as string, name: m[2] as string });
  }
  const now = new Map(sheets.map((s) => [s.name, sheetStampOf(s)] as const));
  const before = new Map(was.map((s) => [s.name, s.stamp] as const));
  const missing = was.filter((s) => !now.has(s.name)).map((s) => s.name);
  const added = sheets.filter((s) => !before.has(s.name)).map((s) => s.name);
  const changed = was
    .filter((s) => now.has(s.name) && now.get(s.name) !== s.stamp)
    .map((s) => s.name);
  const fields: Record<string, string> = { written_by: writer };
  const parts: string[] = [];
  if (missing.length) {
    fields.missing = names(missing);
    parts.push(`${sheetsWord(missing)} missing`);
  }
  if (added.length) {
    fields.added = names(added);
    parts.push(`${sheetsWord(added)} added`);
  }
  if (changed.length) {
    fields.changed = names(changed);
    parts.push(`${sheetsWord(changed)} changed`);
  }
  if (!parts.length) {
    const order = was.map((s) => s.name);
    if (
      was.length &&
      order.join('\n') !== sheets.map((s) => s.name).join('\n')
    ) {
      fields.reordered = names(sheets.map((s) => s.name));
      parts.push(
        `its sheets are in another order; ${by} wrote ${names(order)}`,
      );
    } else if (was.length && by === 'bill') {
      // Every sheet is bill's, in its order: what differs is its answer,
      // added, changed or removed.
      fields.answer = 'changed';
      parts.push(
        answer === undefined
          ? `its ${ANSWER} property was removed`
          : `its ${ANSWER} property is not the one ${by} wrote`,
      );
    } else {
      parts.push(`its cells do not give its ${STAMP} property`);
    }
  }
  throw new AxiError(
    'not_bill',
    `The --check workbook is not the one \`${writer}\` wrote: ${parts.join('; ')}. ${ROUTES[by]}`,
    { differs: parts.join('; '), ...fields },
  );
}

/** Workbook rows by column, with cells kept in workbook order. */
function cellRows(
  sheet: SheetValues | undefined,
): Map<string, Map<string, CellValue>> {
  const result = new Map<string, Map<string, CellValue>>();
  for (const cell of sheet?.cells ?? []) {
    const at = cell.ref.search(/\d/);
    const row = cell.ref.slice(at);
    const byColumn = result.get(row) ?? new Map<string, CellValue>();
    byColumn.set(cell.ref.slice(0, at), cell);
    result.set(row, byColumn);
  }
  return result;
}

type ApprovedLine = {
  name: string;
  floor: string;
  metres: number;
  partition: string;
};

function approvedLines(book: WorkbookValues): Map<string, ApprovedLine[]> {
  // The first sheet is the bill even if its tab was retitled. Coverage has
  // its own header in both languages and precedes the caller's extra sheets.
  // The filter is formatting, so a resave can remove or move it without
  // affecting the stamp. Verify the header cells before using the row.
  const coverageHeader = (s: SheetValues) =>
    [s.headerRow, 1, 2].find(
      (r) =>
        s.cells.some(
          (c) => c.ref === `C${r}` && ['page', 'עמוד'].includes(c.value),
        ) &&
        s.cells.some(
          (c) => c.ref === `D${r}` && ['role', 'תפקיד'].includes(c.value),
        ),
    );
  const coverage = book.sheets.find((s) => coverageHeader(s) !== undefined);
  const sourceRows = cellRows(coverage);
  const header = coverage ? (coverageHeader(coverage) ?? 1) : 1;
  const headers = sourceRows.get(String(header));
  const cutColumn = [...(headers ?? [])].find(([, c]) =>
    ['left_out', 'אזורים שהושמטו'].includes(c.value),
  )?.[0];
  const sources = new Map<
    string,
    Array<{ file: string; page: string; partition: string }>
  >();
  for (const [index, row] of sourceRows) {
    if (Number(index) <= header) continue;
    const floor = row.get('A')?.value;
    const file = row.get('B')?.value;
    const page = row.get('C')?.value;
    if (!floor || !file || !page) continue;
    const at = sources.get(floor) ?? [];
    at.push({
      file,
      page,
      partition: cutColumn ? (row.get(cutColumn)?.value ?? '') : '',
    });
    sources.set(floor, at);
  }
  const billRows = cellRows(book.sheets[0]);
  // The outside section is priced separately. Its subtotal is the only
  // SUMIF over a contiguous block of rows without a floor on the subtotal.
  let outsideRange: [number, number] | undefined;
  for (const row of billRows.values()) {
    if (row.has('B')) continue;
    const span = /^SUM\(J(\d+):J(\d+)\)$/.exec(row.get('J')?.value ?? '');
    if (
      span &&
      row.get('F')?.value.startsWith(`SUMIF(E${span[1]}:E${span[2]},`)
    )
      outsideRange = [Number(span[1]), Number(span[2])];
  }
  const lines = new Map<string, ApprovedLine[]>();
  for (const [index, row] of billRows) {
    const rowIndex = Number(index);
    if (
      outsideRange &&
      rowIndex >= outsideRange[0] &&
      rowIndex <= outsideRange[1]
    )
      continue;
    if (row.get('J')?.value !== `IF(I${index}="","",F${index}*I${index})`)
      continue;
    const unit = row.get('E')?.value;
    const amount = Number(row.get('F')?.value);
    if (!(amount > 0) || !['m', "מ'", LINEAR_FOOT].includes(unit ?? ''))
      continue;
    const source = row.get('K')?.value ?? '';
    const name = row.get('C')?.value ?? '';
    const writtenSize = row.get('D')?.value ?? '';
    const size = writtenSize === 'ללא קוטר' ? 'unsized' : writtenSize;
    const floor = row.get('B')?.value ?? '';
    for (const { file, page, partition } of sources.get(floor) ?? []) {
      const part =
        source === file
          ? null
          : source
              .split('; ')
              .find(
                (s) =>
                  s.startsWith(`${file} `) &&
                  /^\d+(?:\.\d+)? (?:m|ft)$/.test(s.slice(file.length + 1)),
              );
      if (source !== file && !part) continue;
      const metres = part
        ? Number(part.slice(file.length + 1).split(' ')[0]) /
          (unit === LINEAR_FOOT ? FEET_PER_M : 1)
        : amount / (unit === LINEAR_FOOT ? FEET_PER_M : 1);
      const key = JSON.stringify([
        file.toLowerCase(),
        page,
        name.toLowerCase(),
        size.toLowerCase(),
      ]);
      const group = lines.get(key) ?? [];
      group.push({ name, floor, metres, partition });
      lines.set(key, group);
    }
  }
  return lines;
}

function checkRepeatedMetres(
  book: WorkbookValues,
  other: WorkbookValues,
  answer: string | undefined,
): void {
  const building = (a: string | undefined) => answerFields(a).building_total_m;
  const refuse = (group?: string): never => {
    throw new AxiError(
      'not_bill',
      `Both bills include the same measured lines in their approved totals${group ? ` (${group})` : ''}. Bill the shared metres once and put them outside the approved quantity in the other workbook.`,
      { differs: 'repeated approved metres' },
    );
  };
  if (
    book.properties.get(STAMP) === other.properties.get(STAMP) &&
    typeof building(answer) === 'number' &&
    Number(building(answer)) > 0
  )
    refuse();
  const peer = approvedLines(other);
  for (const [key, group] of approvedLines(book))
    for (const line of group) {
      if (
        (peer.get(key) ?? []).some((candidate) => {
          const a = storeysOfKey(line.floor);
          const b = storeysOfKey(candidate.floor);
          if (a.size && b.size && ![...a].some((floor) => b.has(floor)))
            return false;
          return (
            !line.partition ||
            !candidate.partition ||
            line.partition === candidate.partition ||
            Math.abs(line.metres - candidate.metres) < 0.02
          );
        })
      )
        refuse(line.name);
    }
}

/** What a passing check gives of bill's answer: its building total and the codes it asks about. */
function answerFields(
  answer: string | undefined,
  owner?: OwnerLabels,
): Record<string, unknown> {
  if (answer === undefined) return {};
  try {
    const doc = JSON.parse(answer) as Record<string, unknown>;
    const outside = doc.outside as Record<string, unknown> | undefined;
    const ask = Array.isArray(doc.must_ask)
      ? doc.must_ask.filter((c): c is string => typeof c === 'string')
      : [];
    // Older answers kept only the code. Use the colour lists, never
    // split must_ask on punctuation or treat tag series as layers.
    const asked = new Set(ask);
    const colourWithin =
      typeof doc.colour_within === 'number' ? doc.colour_within : COLOUR_WITHIN;
    const fields = Array.isArray(doc.ask_selectors)
      ? doc.ask_selectors
      : [
          ...[doc.unassigned, doc.excluded_runs].flatMap((list) =>
            Array.isArray(list) ? list.filter((r) => asked.has(r?.code)) : [],
          ),
          ...(Array.isArray(doc.confirmed)
            ? doc.confirmed.flatMap((r) =>
                asked.has(r?.system) && typeof r.code === 'string'
                  ? [{ code: r.system, selector: r.code }]
                  : [],
              )
            : []),
        ];
    const selectors = fields.flatMap((r) => {
      if (typeof r?.code !== 'string') return [];
      const selector = typeof r.selector === 'string' ? r.selector : r.code;
      const { table, index } = r.from ?? {};
      const source = typeof table === 'string' ? doc[table] : undefined;
      const linked =
        Array.isArray(source) &&
        Number.isSafeInteger(index) &&
        source[index]?.[table === 'confirmed' ? 'system' : 'code'] === r.code;
      return selectorRefs(selector, {
        system: !Array.isArray(doc.ask_selectors),
        layer: r.layer,
      })
        .map((ref) => selectorFields(ref, { owner, colourWithin }))
        .map((fields) => ({
          code: r.code,
          ...(linked ? { from: { table, index } } : {}),
          answer_row: Number.isSafeInteger(r.answer_row) ? r.answer_row : null,
          ...fields,
          // Only a new dictionary can replace a stamped name or a deliberate
          // lack of one. The original palette may differ from today's.
          ...(!owner && Array.isArray(doc.ask_selectors)
            ? {
                colour_key:
                  typeof r.colour_key === 'string' || r.colour_key === null
                    ? r.colour_key
                    : fields.colour_key,
                colour_name:
                  typeof r.colour_name === 'string' ? r.colour_name : null,
                purpose: typeof r.purpose === 'string' ? r.purpose : null,
                owner_label:
                  typeof r.owner_label === 'string' ? r.owner_label : null,
              }
            : {}),
        }));
    });
    // bill's own sheets it wrote under another title, own=title.
    const retitled = Array.isArray(doc.retitled)
      ? doc.retitled
          .filter(
            (r): r is { own: string; title: string } =>
              !!r &&
              typeof r === 'object' &&
              typeof r.own === 'string' &&
              typeof r.title === 'string',
          )
          .map((r) => `${r.own}=${r.title}`)
      : [];
    return {
      building_total_m:
        typeof doc.building_total_m === 'number' ? doc.building_total_m : null,
      ...(typeof outside?.building_m === 'number'
        ? { outside_total_m: outside.building_m }
        : {}),
      ...(Array.isArray(doc.legend_overrides) && doc.legend_overrides.length
        ? { legend_overrides: doc.legend_overrides }
        : {}),
      ...(Array.isArray(doc.legend_style_m) && doc.legend_style_m.length
        ? { legend_style_m: doc.legend_style_m }
        : {}),
      must_ask: ask.length ? ask.join('; ') : 'none',
      ...(colourWithin !== COLOUR_WITHIN
        ? { colour_within: colourWithin }
        : {}),
      ...(selectors.length ? { ask_selectors: selectors } : {}),
      ...(retitled.length ? { retitled: retitled.join('; ') } : {}),
    };
  } catch {
    return {};
  }
}
