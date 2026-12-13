import { AxiError, usage } from '../errors.ts';

/** A CSV of extra rows is at most this large, and this many rows. */
export const MAX_CSV_BYTES = 4 * 1024 * 1024;
export const MAX_CSV_ROWS = 20_000;

/** A minimal CSV reader: commas, double quotes, and "" inside quotes. */
export function parseCsv(
  source: string,
  mode: 'bill' | 'table' = 'bill',
): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  // Table references count CSV records, including ones with no values.
  // Bill extras have always skipped empty rows.
  const finish = () => {
    row.push(cell);
    if (mode === 'table' || row.some((c) => c.trim() !== '')) out.push(row);
    if (mode === 'table' && out.length > MAX_CSV_ROWS + 1)
      throw new AxiError(
        'too_large',
        `Keep each sheet within ${MAX_CSV_ROWS} CSV data rows.`,
      );
    row = [];
    cell = '';
  };
  const s = source.replace(/^﻿/, '');
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          const next = s[i + 1];
          if (
            mode === 'table' &&
            next !== undefined &&
            ![',', '\n', '\r'].includes(next)
          )
            throw usage(
              `Follow the closing quote in CSV row ${out.length + 1} with a comma or the end of the record.`,
            );
          quoted = false;
        }
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      finish();
      start = i + 1;
    } else cell += ch;
  }
  if (mode === 'table' && quoted)
    throw usage(
      `Close the quoted field in CSV row ${out.length + 1} with a double quote.`,
    );
  if (start < s.length) finish();
  return out;
}
