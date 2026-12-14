// The two shapes every command prints: a list with a summary line, and a
// single record. Both stay inside the size bounds of src/output/toon.ts.

import { bounded, cut, render } from './toon.ts';

export type Row = Record<string, unknown>;

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "20 of 164 layers", or "3 layers" when every row is shown. */
export function countLine(
  shown: number,
  total: number,
  noun: string,
  nouns = `${noun}s`,
): string {
  if (total === shown) return plural(total, noun, nouns);
  return `${shown} of ${total} ${total === 1 ? noun : nouns}`;
}

const isEmpty = (v: unknown) =>
  v === null ||
  v === undefined ||
  v === '' ||
  (Array.isArray(v) && v.length === 0);

/** With null columns, preserve each row's own fields, including optional ones. */
export function tableRow(
  row: Row,
  columns: readonly string[] | null,
  fieldLimit: number,
): Row {
  const out: Row = {};
  for (const name of columns ?? Object.keys(row)) {
    const v = row[name];
    out[name] = isEmpty(v)
      ? null
      : typeof v === 'string' && Number.isFinite(fieldLimit)
        ? cut(v, fieldLimit)
        : v;
  }
  return out;
}

/** Drop empty values and cut long strings, recursively, for a record view. */
export function compact(value: unknown, fieldLimit: number): unknown {
  if (typeof value === 'string')
    return Number.isFinite(fieldLimit) ? cut(value, fieldLimit) : value;
  if (Array.isArray(value)) return value.map((v) => compact(v, fieldLimit));
  if (value && typeof value === 'object') {
    const out: Row = {};
    for (const [k, v] of Object.entries(value)) {
      if (isEmpty(v)) continue;
      out[k] = compact(v, fieldLimit);
    }
    return out;
  }
  return value;
}

export interface ListView {
  /** The key the rows are printed under. */
  key: string;
  /** What the list is, with its counts: "20 of 143 layers". */
  summary: string;
  /** Fields printed before the rows. */
  head?: Row;
  rows: Row[];
  columns: readonly string[];
  help: readonly string[];
  full: boolean;
  /** A narrower command, named when even --full is too large. */
  narrower: string;
  /**
   * Tables printed whole on top of the bound, as an answer read whole: their
   * fields are never cut, and the rest fits as it would without them.
   */
  uncut?: readonly string[];
  /** More tables, each printed whole after the rows. */
  tables?: ReadonlyArray<{
    key: string;
    rows: Row[];
    columns: readonly string[] | null;
  }>;
  /**
   * Content printed only where there is room to spare, as choices, the most
   * wanted first: see bounded. A choice's `head` values, never cut, and its
   * `tables` rows fill the places that `head` and `tables` keep for them with
   * a null value and no rows. Its `columns`, by `key` or a table's key, are
   * printed in place of that list's own: a column the rows already hold.
   */
  spare?: ReadonlyArray<{
    head: Row;
    tables?: Record<string, Row[]>;
    columns?: Record<string, readonly string[]>;
  }>;
}

/** A list bounded to the default output size: long fields are cut, then rows are dropped and counted. */
export function listOutput(view: ListView): string {
  const whole = (view.tables ?? []).filter(
    (t) => view.uncut?.includes(t.key) && t.rows.length,
  );
  return bounded(
    {
      allowance: allowanceOf(
        Object.fromEntries(
          whole.map((t) => [
            t.key,
            t.rows.map((r) => tableRow(r, t.columns, Number.POSITIVE_INFINITY)),
          ]),
        ),
      ),
      total: view.rows.length,
      narrower: view.narrower,
      extras: view.spare?.length ?? 0,
      build: (shown, fieldLimit, extra) => {
        const spare = extra === undefined ? undefined : view.spare?.[extra];
        const dropped = view.rows.length - shown;
        const doc: Row = {
          summary: dropped
            ? `${view.summary}; the last ${dropped} left out to fit, use --limit or --save`
            : view.summary,
        };
        for (const [k, v] of Object.entries(view.head ?? {})) {
          const added = spare?.head[k];
          if (!isEmpty(added)) doc[k] = added;
          else if (!isEmpty(v)) doc[k] = compact(v, fieldLimit);
        }
        const columns = spare?.columns?.[view.key] ?? view.columns;
        doc[view.key] = view.rows
          .slice(0, shown)
          .map((r) => tableRow(r, columns, fieldLimit));
        for (const table of view.tables ?? []) {
          const rows = spare?.tables?.[table.key] ?? table.rows;
          const tableColumns = spare?.columns?.[table.key] ?? table.columns;
          const limit = view.uncut?.includes(table.key)
            ? Number.POSITIVE_INFINITY
            : fieldLimit;
          if (rows.length)
            doc[table.key] = rows.map((r) => tableRow(r, tableColumns, limit));
        }
        return render(doc, view.help);
      },
    },
    view.full,
  );
}

/**
 * The characters a record of these fields takes, printed whole on top of
 * the bound: none for a record with none.
 */
export function allowanceOf(fields: Row): number {
  const kept = Object.fromEntries(
    Object.entries(fields).filter(([, v]) => !isEmpty(v)),
  );
  // Its lines and the newline that ends the last of them.
  return Object.keys(kept).length ? render(kept).trimEnd().length + 1 : 0;
}

/**
 * A single record: empty values dropped, long text cut unless --full. The
 * `uncut` fields are never cut; the `over` fields are never cut either, and
 * are printed on top of the bound, the rest fitting as it would without them.
 * `extra` adds that many characters to the bound, for lines the caller prints
 * on top of it the same way.
 */
export function recordOutput(
  doc: Row,
  full: boolean,
  narrower: string,
  help: readonly string[] = [],
  uncut: readonly string[] = [],
  over: readonly string[] = [],
  extra = 0,
): string {
  uncut = [...uncut, ...over];
  return bounded(
    {
      allowance:
        allowanceOf(Object.fromEntries(over.map((k) => [k, doc[k]]))) + extra,
      total: 1,
      narrower,
      build: (_shown, fieldLimit) => {
        const record = compact(doc, fieldLimit) as Row;
        for (const key of uncut) if (key in record) record[key] = doc[key];
        return render(record, help);
      },
    },
    full,
  );
}
