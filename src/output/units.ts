// Units an owner reads a takeoff in. The tool measures and saves in metres;
// `--units ft` writes what bill and summary show in feet and square feet, as
// offices that draw in feet and inches price pipe by the linear foot (LF) and
// floors by the square foot (SF). Saved files stay in metres, so a bill
// reads the same summaries whatever units it is shown in.

import { usage } from '../errors.ts';
import type { Row } from './views.ts';
import { type Cell, isFormula, type Table } from './xlsx.ts';

export type Units = 'm' | 'ft';

/** Feet in a metre, and square feet in a square metre. */
export const FEET_PER_M = 1 / 0.3048;
export const SF_PER_M2 = FEET_PER_M * FEET_PER_M;

/** The unit a bill in feet writes for pipe: the linear foot. */
export const LINEAR_FOOT = 'LF';

/** `--units`: m, the default, or ft. */
export function unitsOf(value: unknown): Units {
  if (value === undefined || value === 'm') return 'm';
  if (value === 'ft') return 'ft';
  throw usage('--units takes m or ft.');
}

const round = (value: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

const NUMBER = String.raw`(\d+(?:\.\d+)?)`;
/** "12 x 3.5 m", "12.5 m²", "12 m", and Hebrew "12 מ'": a length or area in text. */
const BOX = new RegExp(`${NUMBER} x ${NUMBER} m(?![\\p{L}\\d²])`, 'gu');
const AREA = new RegExp(`${NUMBER} ?(?:m²|m2|sq\\.? ?m)(?![\\p{L}\\d])`, 'gu');
const LENGTH = new RegExp(`${NUMBER} m(?![\\p{L}\\d²])`, 'gu');
const HEBREW_AREA = new RegExp(`${NUMBER} מ["״]ר`, 'gu');
const HEBREW_LENGTH = new RegExp(`${NUMBER} מ['׳](?!\\p{L})`, 'gu');

/**
 * Text with each length and area it states in metres restated in feet and
 * square feet: "544 m in 2 systems" reads "1784.8 ft in 2 systems". A word
 * after a number, such as "1:50" or "20 mm on paper", is left as it is.
 */
export function feetText(text: string): string {
  const ft = (n: string) => round(Number(n) * FEET_PER_M, 1);
  const sf = (n: string) => round(Number(n) * SF_PER_M2, 1);
  return text
    .replace(BOX, (_, a: string, b: string) => `${ft(a)} x ${ft(b)} ft`)
    .replace(AREA, (_, a: string) => `${sf(a)} SF`)
    .replace(LENGTH, (_, a: string) => `${ft(a)} ft`)
    .replace(HEBREW_AREA, (_, a: string) => `${sf(a)} SF`)
    .replace(HEBREW_LENGTH, (_, a: string) => `${ft(a)} ft`)
    .replace(/, m$/, ', ft')
    .replace(/\(מ['׳]\)/g, '(ft)');
}

/** A field name in metres renamed for feet: length_m, area_m2, "(מ')". */
function feetKey(key: string): { key: string; factor: number } | null {
  if (/_m2$/.test(key))
    return { key: key.replace(/_m2$/, '_sf'), factor: SF_PER_M2 };
  if (/_m$/.test(key))
    return { key: key.replace(/_m$/, '_ft'), factor: FEET_PER_M };
  if (/\(מ['׳]\)$/.test(key))
    return { key: key.replace(/\(מ['׳]\)$/, '(ft)'), factor: FEET_PER_M };
  return null;
}

/**
 * What a command shows, in feet: each field named in metres renamed and
 * converted, each list of column names renamed, and each text restated.
 */
export function feetDoc<T>(value: T): T {
  if (typeof value === 'string') return feetText(value) as T;
  if (Array.isArray(value))
    return value.map((v) =>
      typeof v === 'string' && feetKey(v) ? (feetKey(v)?.key ?? v) : feetDoc(v),
    ) as T;
  if (!value || typeof value !== 'object') return value;
  const out: Row = {};
  for (const [k, v] of Object.entries(value as Row)) {
    const renamed = feetKey(k);
    if (renamed && typeof v === 'number')
      out[renamed.key] = round(v * renamed.factor, 1);
    else out[renamed?.key ?? k] = feetDoc(v);
  }
  return out as T;
}

/**
 * Workbook sheets in feet. A column named in metres is renamed and its
 * numbers converted. A row whose unit cell reads `metre` is pipe: its unit
 * becomes LF and its quantity is converted, and a formula that sums by that
 * unit sums by LF. Any other text is restated. Numbers keep two decimals so
 * a total's value stays the sum of its rows.
 */
export function feetTables(
  tables: readonly Table[],
  metre: string,
  unitColumn: string,
  quantityColumn: string,
): Table[] {
  const quoted = `"${metre}"`;
  const sumsBy = (formula: string) =>
    metre ? formula.split(quoted).join(`"${LINEAR_FOOT}"`) : formula;
  const convert = (cell: Cell, factor: number): Cell => {
    if (typeof cell === 'number') return round(cell * factor, 2);
    if (isFormula(cell))
      return {
        formula: sumsBy(cell.formula),
        value:
          typeof cell.value === 'number'
            ? round(cell.value * factor, 2)
            : cell.value,
      };
    return cell;
  };
  return tables.map((table) => {
    const factors = table.columns.map((c) => feetKey(c)?.factor ?? null);
    const unit = table.columns.indexOf(unitColumn);
    const quantity = table.columns.indexOf(quantityColumn);
    return {
      ...table,
      ...(table.decimalUnits
        ? {
            decimalUnits: table.decimalUnits.map((u) =>
              u === metre ? LINEAR_FOOT : u,
            ),
          }
        : {}),
      ...(table.status
        ? {
            status: Object.fromEntries(
              Object.entries(table.status).map(([k, v]) => [feetText(k), v]),
            ),
          }
        : {}),
      columns: table.columns.map((c) => feetKey(c)?.key ?? feetText(c)),
      rows: table.rows.map((row) => {
        const pipe = unit >= 0 && metre !== '' && row[unit] === metre;
        return row.map((cell, i) => {
          const factor = factors[i];
          if (factor) return convert(cell, factor);
          if (pipe && i === unit) return LINEAR_FOOT;
          if (pipe && i === quantity) return convert(cell, FEET_PER_M);
          if (isFormula(cell))
            return {
              ...cell,
              formula: sumsBy(cell.formula),
            };
          return typeof cell === 'string' ? feetText(cell) : cell;
        });
      }),
    };
  });
}
