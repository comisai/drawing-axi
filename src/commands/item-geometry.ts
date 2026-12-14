import type { Values } from '../cli/table.ts';
import { usage } from '../errors.ts';
import { paperMm, positiveNumber, str } from './common.ts';

// Both passes must remove the same frames before measuring shared pipe.
export function itemGeometry(values: Values) {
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
