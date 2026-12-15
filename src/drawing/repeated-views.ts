// A second drawing of a run is a question for the reader. Its position,
// direction and layer may change. Its system, ID and both end IDs must agree.
import type { Label } from './model.ts';
import { PointGrid } from './overlays.ts';
import { sizeOf } from './sizes.ts';

type Point = [number, number];
interface Place {
  from: Point;
  to: Point;
  length_m: number;
}

export interface RepeatRun extends Place {
  group: string;
}

interface Match {
  system: string;
  id: string;
  ends: string;
  places: Place[];
}

export function repeatedViews(
  runs: readonly RepeatRun[],
  labels: readonly Label[],
  reach: number,
  tolerance: number,
) {
  if (runs.length < 2) return [];
  type Mark = { x: number; y: number; id: string };
  const grid = new PointGrid<Mark>();
  const owners = new Map<Mark, number>();
  const ambiguous = new Set<number>();
  for (const l of labels) {
    const id = l.text.trim();
    if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,39}$/u.test(id) || sizeOf(id))
      continue;
    grid.add({ x: (l.x0 + l.x1) / 2, y: (l.y0 + l.y1) / 2, id });
  }
  // A pile of labels on many coincident runs must never force an unbounded
  // search. Drop the entire check, including partial matches, if exhausted.
  let budget = 2_000_000;
  const charge = (n: number) => {
    budget -= n;
  };
  const groups = new Map<string, Match>();
  const claimed = new Map<Place, number>();
  for (const [i, run] of runs.entries()) {
    const { from, to } = run;
    const [x, y] = from;
    const [u, v] = to;
    const length = Math.hypot(u - x, v - y);
    if (length <= 2 * reach) continue;
    const start = new Set<string>(),
      end = new Set<string>(),
      middle = new Set<string>();
    for (const p of grid.inBox(
      Math.min(x, u) - reach,
      Math.min(y, v) - reach,
      Math.max(x, u) + reach,
      Math.max(y, v) + reach,
      charge,
    )) {
      if (--budget < 0) return null;
      if (Math.hypot(p.x - x, p.y - y) <= reach) start.add(p.id);
      else if (Math.hypot(p.x - u, p.y - v) <= reach) end.add(p.id);
      else {
        const along = ((p.x - x) * (u - x) + (p.y - y) * (v - y)) / length;
        const off =
          Math.abs((p.x - x) * (v - y) - (p.y - y) * (u - x)) / length;
        if (
          along <= reach ||
          along >= length - reach ||
          off > reach ||
          !/\d/.test(p.id)
        )
          continue;
        middle.add(p.id);
      }
      // One mark between two runs cannot identify two separate drawings.
      const other = owners.get(p);
      if (other !== undefined) {
        ambiguous.add(i);
        ambiguous.add(other);
      }
      owners.set(p, i);
    }
    if (budget < 0) return null;
    if (start.size !== 1 || end.size !== 1 || middle.size !== 1) continue;
    const [id] = middle;
    const ends = [...start, ...end].sort();
    if (!id || new Set([...ends, id]).size !== 3) continue;
    const system = run.group;
    const key = JSON.stringify([system, id, ...ends]);
    const match = groups.get(key) ?? {
      system,
      id,
      ends: ends.join(' / '),
      places: [],
    };
    const place = { from, to, length_m: run.length_m };
    claimed.set(place, i);
    match.places.push(place);
    groups.set(key, match);
  }
  const span = (p: Place) =>
    Math.hypot(p.from[0] - p.to[0], p.from[1] - p.to[1]);
  const out: Match[] = [];
  for (const group of groups.values()) {
    // A third drawing with a different span or a disputed label cannot
    // invalidate an independently identified pair.
    const sorted = group.places
      .filter((p) => !ambiguous.has(claimed.get(p) as number))
      .sort((a, b) => span(a) - span(b));
    // Report maximal groups within tolerance. A middle span can agree
    // with both neighbours even when the outer two disagree.
    let right = 0;
    for (const [left, p] of sorted.entries()) {
      const previous = right;
      while (
        right < sorted.length &&
        span(sorted[right] as Place) - span(p) <= tolerance
      )
        right++;
      if (right === previous || right - left < 2) continue;
      budget -= right - left;
      if (budget < 0) return null;
      out.push({ ...group, places: sorted.slice(left, right) });
    }
  }
  return out;
}
