// Number evidence belongs to a series. A number between two others
// warrants a look at the drawing, never another counted place.
import { mainView } from './mainview.ts';
import { type Label, MM_PER_PT, type Sheet } from './model.ts';
import { PointGrid } from './overlays.ts';
import { groupSymbols } from './symbols.ts';
import {
  type Frame,
  findTags,
  frameRound,
  seriesOf,
  type Tag,
  tagIds,
} from './tags.ts';

export type PointTag = Omit<Tag, 'size' | 'sizeLabel'> & {
  size: string | null;
};
// Within a series, optional punctuation and leading zeroes do not change
// the number. A written suffix, as in V4A and V4B, distinguishes the ids.
export function numberKey(id: string) {
  const suffix = id.match(/(\d+)([A-Za-z]?)$/);
  return suffix ? String(Number(suffix[1])) + (suffix[2] ?? '') : id;
}

// Learn joined sets before visiting places. A second sheet may show the
// same numbers separately or in the opposite order.
export class JoinedIds {
  private parent = new Map<string, string>();
  key(id: string) {
    const start = numberKey(id);
    let key = start;
    while (this.parent.has(key)) key = this.parent.get(key) as string;
    if (key !== start) this.parent.set(start, key);
    return key;
  }
  join(ids: string[]) {
    const first = ids[0];
    if (!first) return;
    const key = this.key(first);
    for (const id of ids.slice(1)) {
      const other = this.key(id);
      if (key !== other) this.parent.set(other, key);
    }
  }
}
export function sequence(numbers: Iterable<number>) {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const missing: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const lo = sorted[i - 1] as number,
      hi = sorted[i] as number;
    for (let n = lo + 1; n < hi; n++) missing.push(n);
  }
  return { numbers: sorted, missing };
}
export function numberRows(tags: readonly PointTag[]) {
  const table = new Map<
    string,
    {
      id: string;
      series: string;
      number: number;
      size: string | null;
      places: { x: number; y: number }[];
      joined_with: string[];
    }
  >();
  for (const t of tags) {
    const ids = tagIds(t.id);
    for (const id of ids) {
      const key = JSON.stringify([id, t.frame?.shape, t.size]);
      const row = table.get(key) ?? {
        id,
        series: t.series,
        number: Number(id.match(/\d+/)?.[0]),
        size: t.size,
        places: [],
        joined_with: [],
      };
      row.places.push({ x: Math.round(t.x), y: Math.round(t.y) });
      for (const other of ids)
        if (other !== id && !row.joined_with.includes(other))
          row.joined_with.push(other);
      table.set(key, row);
    }
  }
  return [...table.values()].sort(
    (a, b) => a.series.localeCompare(b.series) || a.number - b.number,
  );
}
export function numberedPoints(
  sheet: Sheet,
  labels: readonly Label[],
  frames: ReadonlyMap<string, readonly Frame[]>,
  options: {
    loose?: boolean;
    min: number;
    reach: number;
    match?: boolean;
    selected?: ReadonlySet<Label> | undefined;
  },
) {
  const sized = findTags(labels, frames, options);
  const tags: PointTag[] = [...sized];
  const placed = new Set(sized.map((t) => JSON.stringify([t.id, t.x, t.y])));
  const bySeries = new Map<string, Array<PointTag & { label: Label }>>();
  const ambiguous_ids: { id: string; x: number; y: number; result: string }[] =
    [];
  const active = new Set<string>();
  for (const l of labels) {
    if (l.unreliable || (options.selected && !options.selected.has(l)))
      continue;
    const id = l.text.trim(),
      x = (l.x0 + l.x1) / 2,
      y = (l.y0 + l.y1) / 2;
    if (/^[A-Za-z\u05d0-\u05ea]{1,3}[-.]?\d{1,3}-\d{1,3}$/.test(id)) {
      ambiguous_ids.push({
        id,
        x: Math.round(x),
        y: Math.round(y),
        result: 'look',
      });
      continue;
    }
    const ids = tagIds(id);
    if (!ids.length) continue;
    const series = seriesOf(ids[0] as string);
    if (placed.has(JSON.stringify([id, x, y]))) {
      if (ids.length > 1) active.add(series);
      continue;
    }
    const list = bySeries.get(series) ?? [];
    list.push({
      label: l,
      id,
      series,
      size: null,
      x,
      y,
      frame: frameRound(l, frames),
    });
    bySeries.set(series, list);
  }
  const min = options.match ? 1 : options.min;
  let view: ReturnType<typeof mainView> | undefined;
  // A long line at a bubble may be a grid. Short leaders and marks
  // grouped with the same settings as symbols are positive evidence.
  const ends = new PointGrid<{ x: number; y: number; long: boolean }>();
  let marks: PointGrid<{ x: number; y: number }> | undefined;
  const markNear = (l: Label) => {
    if (!marks) {
      marks = new PointGrid();
      for (const g of groupSymbols(sheet.strokes, sheet.fills, {
        join: 1.5 / MM_PER_PT,
        line: 3 / MM_PER_PT,
        maxPiece: 30 / MM_PER_PT,
        maxSymbol: 20 / MM_PER_PT,
      }))
        if (g.shape !== 'line' && !g.mask)
          marks.add({ x: (g.x0 + g.x1) / 2, y: (g.y0 + g.y1) / 2 });
    }
    const r = options.reach;
    for (const p of marks.inBox(l.x0 - r, l.y0 - r, l.x1 + r, l.y1 + r))
      if (
        Math.hypot(
          Math.max(0, l.x0 - p.x, p.x - l.x1),
          Math.max(0, l.y0 - p.y, p.y - l.y1),
        ) <= r
      )
        return true;
    return false;
  };
  for (const [series, list] of bySeries) {
    if (
      list.length < min &&
      !active.has(series) &&
      !list.some((t) => tagIds(t.id).length > 1)
    )
      continue;
    if (view === undefined) {
      view = mainView(sheet);
      for (const { pts: p } of sheet.strokes) {
        const end = p.length - 2;
        const x = p[0] as number,
          y = p[1] as number,
          u = p[end] as number,
          v = p[end + 1] as number;
        const d = Math.hypot(x - u, y - v);
        if (d < 6 / MM_PER_PT) continue;
        const long = d > 30 / MM_PER_PT;
        ends.add({ x, y, long });
        ends.add({ x: u, y: v, long });
      }
    }
    const grid = new Set<PointTag>();
    const accepted = list.filter((t) => {
      const { label: l, frame: f, x, y } = t;
      if (
        view &&
        (x < view.box.x0 ||
          x > view.box.x1 ||
          y < view.box.y0 ||
          y > view.box.y1)
      )
        return false;
      const b = f ?? l,
        r = options.reach;
      let leader = false;
      for (const e of ends.inBox(b.x0 - r, b.y0 - r, b.x1 + r, b.y1 + r)) {
        if (
          e.x < b.x0 - r ||
          e.x > b.x1 + r ||
          e.y < b.y0 - r ||
          e.y > b.y1 + r
        )
          continue;
        if (e.long) grid.add(t);
        else leader = true;
      }
      return f || leader || markNear(l);
    });
    const gridIds = new Set<PointTag>();
    const ordered = [...grid].sort((a, b) => a.x - b.x || a.y - b.y);
    for (let i = 2; i < ordered.length; i++) {
      const a = ordered[i - 2] as PointTag,
        b = ordered[i - 1] as PointTag,
        c = ordered[i] as PointTag;
      if (Math.hypot(a.x + c.x - 2 * b.x, a.y + c.y - 2 * b.y) < 2)
        for (const t of [a, b, c]) gridIds.add(t);
    }
    const points = accepted.filter((t) => !gridIds.has(t));
    const numbers = new Set(
      points.flatMap((t) =>
        tagIds(t.id).map((id) => Number(id.match(/\d+/)?.[0])),
      ),
    );
    if (
      numbers.size < min &&
      !active.has(series) &&
      !points.some((t) => tagIds(t.id).length > 1)
    )
      continue;
    if (points.length) active.add(series);
    for (const p of points) tags.push(p);
  }
  const ids = active.size ? numberRows(tags) : [];
  const extra = {
    ...(ids.length ? { ids } : {}),
    ...(ambiguous_ids.length ? { ambiguous_ids } : {}),
  };
  return { tags, sized, active, extra };
}
