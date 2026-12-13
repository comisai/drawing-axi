import type { Values } from '../cli/table.ts';
import { usage } from '../errors.ts';
import type { Table } from '../output/xlsx.ts';

export function line(value: unknown, field: string, max: number) {
  if (
    typeof value !== 'string' ||
    /[\r\n\u0085\u2028\u2029]/u.test(value) ||
    [...value].length > max
  )
    throw usage(`Give ${field} as one line of at most ${max} characters.`);
  return value;
}

export function bands(values: Values): Pick<Table, 'title' | 'note'> {
  if (
    (values.title !== undefined || values.note !== undefined) &&
    values.xlsx === undefined
  )
    throw usage('Give --xlsx with --title or --note.');
  return {
    ...(values.title !== undefined
      ? { title: line(values.title, '--title', 120) }
      : {}),
    ...(values.note !== undefined
      ? { note: line(values.note, '--note', 400) }
      : {}),
  };
}
