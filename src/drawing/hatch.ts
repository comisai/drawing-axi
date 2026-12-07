// A fill or symbol drawn in a system's colour: runs that measure as metres
// of the system but draw a thing, not a pipe, such as a tank, a pit or a
// pump hatched or crossed in the system's colour. `measure` already leaves
// out an even field of parallel short lines; this is the rest. The rule, a
// reading of how such marks are drawn rather than of one office:
// - at least FILL_RUNS runs [default];
// - crossing: at least FILL_SIDE runs in each of two directions [universal:
//   a frame, its hatch and its cross run both ways];
// - packed: every run's middle within FILL_MM on paper, both ways [default:
//   a symbol or a small fill; a pipe network that many runs strong spans
//   far more of the sheet].
// A box over pipe of one or two runs is no fill. `summary --empties
// <system>` names a system the boxes may leave out when the rule misses it.

import { MM_PER_PT } from './model.ts';

/** A fill holds at least this many runs. */
export const FILL_RUNS = 8;
/** Each of two directions holds at least this many of them. */
export const FILL_SIDE = 3;
/** Their middles lie within this many mm on paper, across and down. */
export const FILL_MM = 25;

export interface Stroke {
  from: readonly number[];
  to: readonly number[];
}

/** The direction of a run, in whole degrees from 0 to 179. */
function angleOf(r: Stroke): number {
  const dx = (r.to[0] ?? 0) - (r.from[0] ?? 0);
  const dy = (r.to[1] ?? 0) - (r.from[1] ?? 0);
  const a = (Math.atan2(dy, dx) * 180) / Math.PI;
  return Math.round((a + 360) % 180) % 180;
}

/** Whether the runs, all of a system's in the plan, draw a fill or symbol. */
export function isFill(runs: readonly Stroke[]): boolean {
  if (runs.length < FILL_RUNS) return false;
  const side = FILL_MM / MM_PER_PT;
  const mids = runs.map((r) => [
    ((r.from[0] ?? 0) + (r.to[0] ?? 0)) / 2,
    ((r.from[1] ?? 0) + (r.to[1] ?? 0)) / 2,
  ]);
  const xs = mids.map((m) => m[0] as number);
  const ys = mids.map((m) => m[1] as number);
  if (
    Math.max(...xs) - Math.min(...xs) > side ||
    Math.max(...ys) - Math.min(...ys) > side
  )
    return false;
  // Runs within 10 degrees are one direction.
  const angles: number[] = [];
  const counts: number[] = [];
  for (const r of runs) {
    const a = angleOf(r);
    const i = angles.findIndex((b) => {
      const d = Math.abs(a - b);
      return Math.min(d, 180 - d) <= 10;
    });
    if (i >= 0) counts[i] = (counts[i] ?? 0) + 1;
    else {
      angles.push(a);
      counts.push(1);
    }
  }
  return counts.filter((n) => n >= FILL_SIDE).length >= 2;
}
