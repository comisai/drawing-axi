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
import { readFileSync, statSync } from 'node:fs';
import type { CommandInput } from '../cli/table.ts';
import { AxiError, usage } from '../errors.ts';
import { recordOutput } from '../output/views.ts';
import { type Table, workbook } from '../output/xlsx.ts';
import {
  NotWorkbook,
  readWorkbookValues,
  type SheetValues,
} from '../output/xlsx-read.ts';
import { MAX_FILE_BYTES, resolvePath, str } from './common.ts';

export const STAMP = 'drawing-axi-bill';
export const ANSWER = 'drawing-axi-answer';
/** Excel keeps at most this many characters of a property's value. */
const PROPERTY_MOST = 255;

/** A value as properties of at most PROPERTY_MOST code units each. */
function answerProperties(answer: string): Array<[string, string]> {
  if (answer.length <= PROPERTY_MOST) return [[ANSWER, answer]];
  const parts: string[] = [''];
  for (const ch of answer) {
    if ((parts[parts.length - 1] as string).length + ch.length > PROPERTY_MOST)
      parts.push('');
    parts[parts.length - 1] += ch;
  }
  return [
    [ANSWER, `parts ${parts.length}`],
    ...parts.map((p, i) => [`${ANSWER}-${i + 1}`, p] as [string, string]),
  ];
}

/**
 * bill's answer as a workbook holds it, its parts joined; undefined when it
 * has none, or a part is missing.
 */
export function readAnswer(
  properties: ReadonlyMap<string, string>,
): string | undefined {
  const head = properties.get(ANSWER);
  const m = head === undefined ? null : /^parts (\d{1,4})$/.exec(head);
  if (!m) return head;
  let out = '';
  for (let i = 1; i <= Number(m[1]); i++) {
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

/**
 * The workbook of these tables, stamped as the one `by` wrote. The stamp is
 * taken from the cells as the workbook itself holds them, read back, so a
 * check reads them the same way.
 */
export function stampedWorkbook(
  tables: Table[],
  by: Writer,
  answer?: string,
): Buffer {
  const { sheets } = readWorkbookValues(workbook(tables));
  return workbook(tables, [
    [STAMP, stampOf(sheets, answer)],
    ...sheets.map(
      (s, i) =>
        [`${SHEET_STAMP}${i + 1}`, `${sheetStampOf(s)} ${s.name}`] as [
          string,
          string,
        ],
    ),
    [BY, by],
    ...(answer === undefined ? [] : answerProperties(answer)),
  ]);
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

function readBook(input: CommandInput, flag: string) {
  const path = resolvePath(input.io, flag);
  let buf: Buffer;
  try {
    if (statSync(path).size > MAX_FILE_BYTES)
      throw new AxiError(
        'too_large',
        `The --check file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`,
      );
    buf = readFileSync(path);
  } catch (error) {
    if (error instanceof AxiError) throw error;
    throw new AxiError(
      'not_found',
      `The --check file cannot be read (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).`,
    );
  }
  try {
    return { path, book: readWorkbookValues(buf) };
  } catch (error) {
    if (error instanceof NotWorkbook)
      throw new AxiError(
        'unsupported',
        `The --check file is not an .xlsx workbook: ${error.message}.`,
      );
    throw error;
  }
}

/**
 * `bill --check <file.xlsx>`: pass, naming the command that wrote it, or
 * which sheets differ from what it wrote.
 */
export function billCheck(input: CommandInput): string {
  const flag = str(input.values, 'check') as string;
  const others = Object.keys(input.values).filter(
    (k) => k !== 'check' && k !== 'full' && input.values[k] !== undefined,
  );
  if (input.positionals.length || others.length)
    throw usage(
      '--check takes one workbook and no other argument or flag but --full: drawing-axi bill --check <file.xlsx>.',
    );
  const { path, book } = readBook(input, flag);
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
  if (stampOf(sheets, answer) === stored)
    return recordOutput(
      {
        check: 'pass',
        written_by: writer,
        workbook: path,
        sheets: names(sheets.map((s) => s.name)),
        detail: `every cell of its ${sheets.length === 1 ? 'sheet' : `${sheets.length} sheets`}${answer === undefined ? '' : ` and its ${ANSWER} property`} hold${answer === undefined ? 's' : ''} what \`${writer}\` wrote; formatting is not checked`,
        ...answerFields(answer),
      },
      input.values.full === true,
      'drawing-axi bill --check',
      [],
      ['must_ask'],
      ['legend_overrides'],
    );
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

/** What a passing check gives of bill's answer: its building total and the codes it asks about. */
function answerFields(answer: string | undefined): Record<string, unknown> {
  if (answer === undefined) return {};
  try {
    const doc = JSON.parse(answer) as Record<string, unknown>;
    const outside = doc.outside as Record<string, unknown> | undefined;
    const ask = Array.isArray(doc.must_ask)
      ? doc.must_ask.filter((c): c is string => typeof c === 'string')
      : [];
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
      must_ask: ask.length ? ask.join('; ') : 'none',
      ...(retitled.length ? { retitled: retitled.join('; ') } : {}),
    };
  } catch {
    return {};
  }
}
