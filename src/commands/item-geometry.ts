import type { CommandInput, Values } from '../cli/table.ts';
import { framedItems } from '../drawing/items.ts';
import { colorHex, type Sheet } from '../drawing/model.ts';
import { nominalPtPerM, type Scale, type ViewApart } from '../drawing/scale.ts';
import { usage } from '../errors.ts';
import {
  type Box,
  inBox,
  list,
  NO_LAYER,
  paperMm,
  parseBox,
  positiveNumber,
  str,
} from './common.ts';
import {
  legendBox,
  legendEntries,
  legendRowsLeftOut,
  sheetLegend,
} from './labels.ts';

// Both passes must remove the same frames before measuring shared pipe.
function itemGeometry(values: Values) {
  const range = (str(values, 'item-width') ?? '0.05-1.0')
    .split('-')
    .map(Number);
  const [lo, hi] = range;
  if (
    !lo ||
    !hi ||
    !Number.isFinite(hi) ||
    lo <= 0 ||
    lo >= hi ||
    range.length !== 2
  )
    throw usage('--item-width takes a range in metres, such as 0.05-1.0.');
  return {
    min: lo,
    max: hi,
    aspect: positiveNumber(values, 'item-aspect', 4, 1000),
    gap: paperMm(positiveNumber(values, 'item-gap', 0.5, 10)),
    tolerance: positiveNumber(values, 'item-tolerance', 15, 100) / 100,
  };
}

export function framesListed(values: Values) {
  const n = str(values, 'frames-listed') ?? '5';
  if (!/^\d{1,7}$/.test(n) || Number(n) > 100_000)
    throw usage('--frames-listed takes a whole number from 0 to 100000.');
  return Number(n);
}

// summary already has the confirmed legend and any rows cut by --legend.
// overlap reads the same boxes on each original page before filtering it.
function legendBoxes(input: CommandInput, sheet: Sheet, excluded: Box[]) {
  const region = str(input.values, 'legend');
  if (region === undefined) {
    const box = sheetLegend(sheet)?.box;
    return box ? [parseBox(box.join(','), 'legend')] : [];
  }
  const page = { ...input, values: { region } };
  const entries = legendEntries(page, sheet);
  return [
    ...(entries.length
      ? [parseBox(legendBox(entries).join(','), 'legend')]
      : []),
    ...legendRowsLeftOut(page, sheet, region).filter(
      (e) =>
        !excluded.some((b) => inBox(b, e.x0, e.y0) && inBox(b, e.x1, e.y1)),
    ),
  ];
}

export function readItems(
  input: CommandInput,
  sheet: Sheet,
  scale: Scale,
  excluded: Box[],
  apart: ViewApart[],
  legend = legendBoxes(input, sheet, excluded),
) {
  const { values } = input;
  const nested = str(values, 'item-nested') ?? 'outer';
  if (nested !== 'outer' && nested !== 'inner' && nested !== 'separate')
    throw usage('--item-nested takes outer, inner or separate.');
  const given = new Map<string, string>();
  for (const row of list(values, 'item')) {
    const i = row.indexOf('=');
    if (i <= 0 || !row.slice(i + 1).trim())
      throw usage('--item takes <selector>=<caption>.');
    given.set(row.slice(0, i).trim(), row.slice(i + 1).trim());
  }
  const samples = [...legend];
  for (const flag of ['legend', 'key']) {
    const box = str(values, flag);
    if (box !== undefined) samples.push(parseBox(box, flag));
  }
  const result = framedItems(sheet.strokes, sheet.labels, {
    ...itemGeometry(values),
    nested,
    given,
    bar: scale.bar,
    reach: paperMm(positiveNumber(values, 'reach', 5, 100)),
    scale: ({ x, y }) => {
      const own = apart.find((v) => inBox(v.box, x, y));
      return own
        ? own.detail
          ? null
          : nominalPtPerM(own.ratio)
        : scale.ptPerM;
    },
    selector: (stroke) => {
      const layer = sheet.layers[stroke.layer]?.name ?? NO_LAYER;
      return layer.includes('|') ? null : `${layer}@${colorHex(stroke.color)}`;
    },
    sample: ({ x, y }) => samples.some((b) => inBox(b, x, y)),
    exclude: ({ x, y }) => excluded.some((b) => inBox(b, x, y)),
  });
  const { removed } = result;
  const pipes = removed.size
    ? { ...sheet, strokes: sheet.strokes.filter((s) => !removed.has(s)) }
    : sheet;
  return { ...result, pipes, nested };
}
