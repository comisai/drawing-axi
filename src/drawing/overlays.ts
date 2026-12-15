import { sampleOf } from './key.ts';
import { MM_PER_PT } from './model.ts';

export interface OverlayMark {
  layer: number;
  style: string;
  shape: string;
  size: number;
  x: number;
  y: number;
  sizePt: number;
}

/** 10 mm on paper, measured from a label's box to a symbol's centre. */
export const NEAR_LABEL_MM = 10;
export const NEAR_LABEL_PT = NEAR_LABEL_MM / MM_PER_PT;

const ROUNDING_PT = 0.5;
const CENTRE_SHARE = 0.3;
const CELL = 32;

function sameCentre(a: OverlayMark, b: OverlayMark): boolean {
  const reach = Math.max(
    ROUNDING_PT,
    Math.min(a.sizePt, b.sizePt) * CENTRE_SHARE,
  );
  return Math.hypot(a.x - b.x, a.y - b.y) <= reach;
}

/** Index points by their centres, so each query visits only the adjoining cells it needs. */
export class PointGrid<T extends { x: number; y: number }> {
  private cells = new Map<string, T[]>();

  add(point: T): void {
    const key = `${Math.floor(point.x / CELL)},${Math.floor(point.y / CELL)}`;
    const cell = this.cells.get(key);
    if (cell) cell.push(point);
    else this.cells.set(key, [point]);
  }

  *inBox(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    charge?: (n: number) => void,
  ): IterableIterator<T> {
    const [left, top, right, bottom] = [x0, y0, x1, y1].map((v) =>
      Math.floor(v / CELL),
    ) as [number, number, number, number];
    if (
      (right - left + 1) * (bottom - top + 1) > this.cells.size ||
      ![left, top, right, bottom].every(Number.isSafeInteger)
    ) {
      for (const cell of this.cells.values()) {
        charge?.(cell.length);
        for (const p of cell)
          if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) yield p;
      }
      return;
    }
    for (let x = left; x <= right; x++)
      for (let y = top; y <= bottom; y++)
        yield* this.cells.get(`${x},${y}`) ?? [];
  }
}

interface Placement<M> {
  mark: M;
  sample: OverlayMark | null;
  copies: M[];
  frequency: number;
}

/**
 * Coincident marks on different drawing layers are one placement. Give its
 * row to the part with a key sample, then to the most frequent kind, so an
 * optional overlay does not split that kind. Compare every part with its
 * owner to avoid joining nearby placements in a chain.
 */
export function overlaysOf<M extends OverlayMark>(
  plan: readonly M[],
  samples: () => readonly OverlayMark[],
): Map<M, M[]> {
  const removed = new Map<M, M[]>();
  const marks = plan.filter((m) => m.shape !== 'line');
  if (new Set(marks.map((m) => m.layer)).size < 2) return removed;

  const frequency = new Map<string, number>();
  const keyOf = (m: M) => `${m.layer}|${m.style}|${m.shape}|${m.size}`;
  for (const m of marks) {
    const key = keyOf(m);
    frequency.set(key, (frequency.get(key) ?? 0) + 1);
  }
  const keySamples = samples().filter((m) => m.shape !== 'line');
  const matches = new Map<string, OverlayMark | null>();
  const placements: Placement<M>[] = marks.map((mark) => {
    const key = keyOf(mark);
    if (!matches.has(key)) matches.set(key, sampleOf(mark, keySamples, false));
    return {
      mark,
      sample: matches.get(key) ?? null,
      copies: [],
      frequency: frequency.get(key) ?? 0,
    };
  });
  placements.sort(
    (a, b) =>
      Number(!!b.sample) - Number(!!a.sample) ||
      b.frequency - a.frequency ||
      a.mark.size - b.mark.size,
  );
  const grid = new PointGrid<Placement<M> & { x: number; y: number }>();
  for (const placement of placements) {
    const { mark, sample } = placement;
    const { x, y } = mark;
    const reach = Math.max(ROUNDING_PT, mark.sizePt * CENTRE_SHARE);
    let best: Placement<M> | undefined;
    let distance = Infinity;
    for (const other of grid.inBox(
      x - reach,
      y - reach,
      x + reach,
      y + reach,
    )) {
      if (other.mark.layer === mark.layer || !sameCentre(mark, other.mark))
        continue;
      if (sample && other.sample && !sameCentre(sample, other.sample)) continue;
      const d = Math.hypot(x - other.mark.x, y - other.mark.y);
      if (d < distance) {
        best = other;
        distance = d;
      }
    }
    if (best) {
      best.copies.push(mark);
      removed.set(best.mark, best.copies);
    } else grid.add({ ...placement, x, y });
  }
  return removed;
}

export interface Overlays {
  count: number;
  layers: string[];
}

export const overlayText = ({ count, layers }: Overlays): string =>
  `${count} on ${layers.join(', ')}`;
