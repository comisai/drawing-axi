// Annotation strokes are evidence about the drawing, even when they are
// too short to become runs. Classify complete paths before joining dashes.
import { type MainView, mainView } from './mainview.ts';
import {
  BAND,
  type Box,
  isGrey,
  isPale,
  MM_PER_PT,
  type Sheet,
  type Stroke,
} from './model.ts';
import { PointGrid } from './overlays.ts';
import { buildRuns, distanceToRun, type Run, segmentsOf } from './runs.ts';

export const ASIDE_DEFAULTS = {
  pad: 0.5,
  span: 1.5,
  glyphs: 3,
  viewport: 20,
  arcs: 6,
  share: 90,
};
export type AsideOptions = typeof ASIDE_DEFAULTS;
type Kind = 'drawn text' | 'frame' | 'cloud';
interface Piece extends Box {
  stroke: Stroke;
  length: number;
  kind?: Kind;
  label?: Box;
}
export interface AsideRow {
  selector: string;
  kind: Kind;
  length_m: number;
}

function piece(stroke: Stroke): Piece {
  const p = stroke.pts;
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity,
    length = 0;
  for (let i = 0; i < p.length; i += 2) {
    const x = p[i] as number,
      y = p[i + 1] as number;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
    if (i)
      length += Math.hypot(x - (p[i - 2] as number), y - (p[i - 1] as number));
  }
  return { stroke, length, x0, x1, y0, y1 };
}
const inside = (a: Box, b: Box, pad = 0) =>
  a.x0 >= b.x0 - pad &&
  a.x1 <= b.x1 + pad &&
  a.y0 >= b.y0 - pad &&
  a.y1 <= b.y1 + pad;
const end = (p: number[], i: number) =>
  `${Math.round((p[i] as number) * 10)},${Math.round((p[i + 1] as number) * 10)}`;

// A glyph can be a path or several strokes sharing ends. Components
// also let us follow the arcs of a cloud plotted one curve at a time.
function* components(list: Piece[]) {
  const at = new Map<string, Piece[]>();
  const ends = (p: number[]) => [end(p, 0), end(p, p.length - 2)];
  for (const s of list)
    for (const k of ends(s.stroke.pts)) {
      const bucket = at.get(k);
      if (bucket) bucket.push(s);
      else at.set(k, [s]);
    }
  const seen = new Set<Piece>();
  for (const s of list) {
    if (seen.has(s)) continue;
    const group = [s];
    seen.add(s);
    for (const member of group)
      for (const k of ends(member.stroke.pts)) {
        for (const next of at.get(k) ?? [])
          if (!seen.has(next)) {
            seen.add(next);
            group.push(next);
          }
        at.delete(k);
      }
    yield group;
  }
}

// Join only unbranched closed chains, in either drawing direction.
function loop(group: Piece[]): number[] | null {
  const first = group[0] as Piece;
  const points = [...first.stroke.pts];
  const start = end(points, 0);
  const unused = new Map<string, Piece>();
  for (const s of group.slice(1)) {
    const p = s.stroke.pts;
    for (const k of [end(p, 0), end(p, p.length - 2)]) {
      if (unused.has(k)) return null;
      unused.set(k, s);
    }
  }
  let tail = end(points, points.length - 2);
  while (tail !== start) {
    const next = unused.get(tail);
    if (!next) return null;
    const p = next.stroke.pts;
    const forward = end(p, 0) === tail;
    unused.delete(tail);
    for (let i = 2; i < p.length; i += 2) {
      const j = forward ? i : p.length - 2 - i;
      points.push(p[j] as number, p[j + 1] as number);
    }
    tail = end(points, points.length - 2);
  }
  return unused.size ? null : points;
}
function bounds(group: Piece[]): Box {
  const b: Box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const p of group) {
    b.x0 = Math.min(b.x0, p.x0);
    b.x1 = Math.max(b.x1, p.x1);
    b.y0 = Math.min(b.y0, p.y0);
    b.y1 = Math.max(b.y1, p.y1);
  }
  return b;
}
function rectangle(p: number[], box: Box) {
  if (p.length < 10 || box.x0 === box.x1 || box.y0 === box.y1) return false;
  let length = 0;
  for (let i = 2; i < p.length; i += 2) {
    const x = p[i] as number,
      y = p[i + 1] as number;
    const dx = Math.abs(x - (p[i - 2] as number)),
      dy = Math.abs(y - (p[i - 1] as number));
    if (
      !(
        (dx < 0.1 && (x === box.x0 || x === box.x1)) ||
        (dy < 0.1 && (y === box.y0 || y === box.y1))
      )
    )
      return false;
    length += dx + dy;
  }
  return Math.abs(length - 2 * (box.x1 - box.x0 + box.y1 - box.y0)) < 0.5;
}
// A cloud turns inwards at the joins between successive outward
// bulges. A circle or a polygon with only convex corners has no joins.
function cloud(p: number[], min: number) {
  const n = p.length - 2;
  if (n < 4 * min) return false;
  const turns: number[] = [];
  let winding = 0;
  for (let i = 0; i < n; i += 2) {
    const x = p[i] as number,
      y = p[i + 1] as number;
    const dx = x - (p[(i + n - 2) % n] as number),
      dy = y - (p[(i + n - 1) % n] as number);
    const ex = (p[i + 2] as number) - x,
      ey = (p[i + 3] as number) - y;
    const turn = Math.atan2(dx * ey - dy * ex, dx * ex + dy * ey);
    turns.push(turn);
    winding += turn;
  }
  const joins = turns.flatMap((v, i) =>
    v * Math.sign(winding) < -0.15 ? [2 * i] : [],
  );
  if (joins.length < min) return false;
  let low = Infinity,
    high = 0;
  for (const [i, j] of joins.entries()) {
    const stop = joins[i + 1] ?? (joins[0] as number) + n;
    const x = p[j] as number,
      y = p[j + 1] as number;
    const dx = (p[stop % n] as number) - x,
      dy = (p[(stop + 1) % n] as number) - y;
    const chord = Math.hypot(dx, dy);
    let rise = 0;
    for (let k = j + 2; k < stop; k += 2)
      rise = Math.max(
        rise,
        Math.abs(
          dx * ((p[(k + 1) % n] as number) - y) -
            dy * ((p[k % n] as number) - x),
        ) / chord,
      );
    if (!chord || !(rise > chord * 0.08)) return false;
    const radius = (chord * chord) / (8 * rise) + rise / 2;
    low = Math.min(low, radius);
    high = Math.max(high, radius);
  }
  return high <= low * 2;
}

function glyphs(list: Piece[], h: number, opt: AsideOptions) {
  if (!h) return;
  const short = list.filter(
    (p) => !p.kind && !p.stroke.dash && p.length < opt.span * h,
  );
  const marks = [...components(short)].flatMap((group) => {
    const box = bounds(group);
    const w = box.x1 - box.x0,
      d = box.y1 - box.y0;
    // Require strokes in both directions. A row of dashes is a run.
    return w > 0 &&
      d > 0 &&
      Math.max(w, d) <= h * opt.span &&
      (group.length > 1 || (group[0]?.stroke.pts.length ?? 0) > 4)
      ? [{ ...box, group }]
      : [];
  });
  for (const vertical of [false, true]) {
    const across = vertical ? 'y0' : 'x0',
      to = vertical ? 'y1' : 'x1',
      base = vertical ? 'x1' : 'y1',
      top = vertical ? 'x0' : 'y0';
    const sorted = marks
      .filter((b) => b[base] - b[top] >= h * 0.55)
      .sort((a, b) => a[base] - b[base]);
    for (let i = 0; i < sorted.length; ) {
      let j = i + 1;
      while (
        j < sorted.length &&
        (sorted[j] as Box)[base] - (sorted[i] as Box)[base] <= h * 0.2
      )
        j++;
      const line = sorted.slice(i, j).sort((a, b) => a[across] - b[across]);
      for (let k = 0; k < line.length; ) {
        let next = k + 1;
        while (next < line.length) {
          const gap = (line[next] as Box)[across] - (line[next - 1] as Box)[to];
          if (gap < -h * 0.15 || gap > h) break;
          next++;
        }
        if (next - k >= opt.glyphs)
          for (const b of line.slice(k, next))
            for (const s of b.group) s.kind = 'drawn text';
        k = next;
      }
      i = j;
    }
  }
}

function onFrame(p: Piece, view: MainView, sheet: Sheet) {
  if (p.stroke.dash) return false;
  const b = view.box,
    w = p.x1 - p.x0,
    h = p.y1 - p.y0;
  const near = (a: number, c: number) => Math.abs(a - c) < 1;
  const horizontal = h < 0.5,
    vertical = w < 0.5;
  if (!horizontal && !vertical) return false;
  if (horizontal && (near(p.y0, b.y0) || near(p.y0, b.y1))) return true;
  if (vertical && (near(p.x0, b.x0) || near(p.x0, b.x1))) return true;
  // A title cell meets the divider or the outer border. A separate
  // key plan in the strip is still a plan.
  return view.strips.some((side) => {
    switch (side) {
      case 'left':
        return (
          p.x1 <= b.x0 + 1 &&
          (near(p.x1, b.x0) || (vertical && h > 0.8 * sheet.height))
        );
      case 'right':
        return (
          p.x0 >= b.x1 - 1 &&
          (near(p.x0, b.x1) || (vertical && h > 0.8 * sheet.height))
        );
      case 'top':
        return (
          p.y1 <= b.y0 + 1 &&
          (near(p.y1, b.y0) || (horizontal && w > 0.8 * sheet.width))
        );
      case 'bottom':
        return (
          p.y0 >= b.y1 - 1 &&
          (near(p.y0, b.y1) || (horizontal && w > 0.8 * sheet.width))
        );
    }
    return false;
  });
}

export function annotations(
  sheet: Sheet,
  opt: AsideOptions,
  ptPerM: (x: number, y: number) => number,
  selector: (s: Stroke) => string | null,
  protectedStroke: (s: Stroke) => boolean,
) {
  const groups = new Map<string, Piece[]>();
  const grid = new PointGrid<{ x: number; y: number; p: Piece }>();
  for (const s of sheet.strokes) {
    if (s.dash === BAND || isGrey(s.color) || isPale(s.color)) continue;
    const key = selector(s);
    if (!key) continue;
    const p = piece(s);
    if (!p.length) continue;
    const list = groups.get(key);
    if (list) list.push(p);
    else groups.set(key, [p]);
    grid.add({ x: (p.x0 + p.x1) / 2, y: (p.y0 + p.y1) / 2, p });
  }
  const heights: number[] = [];
  let work = 2_000_000;
  for (const l of sheet.labels) {
    if (l.source === 'note') continue;
    const h = Math.min(l.x1 - l.x0, l.y1 - l.y0);
    if (h <= 0) continue;
    heights.push(h);
    const pad = opt.pad * h,
      limit = opt.span * Math.max(l.x1 - l.x0, l.y1 - l.y0);
    if (work <= 0) continue;
    for (const { p } of grid.inBox(
      l.x0 - pad,
      l.y0 - pad,
      l.x1 + pad,
      l.y1 + pad,
    )) {
      if (--work < 0) break;
      if (p.length <= limit && inside(p, l, pad)) {
        p.kind = 'drawn text';
        p.label = {
          x0: l.x0 - pad,
          x1: l.x1 + pad,
          y0: l.y0 - pad,
          y1: l.y1 + pad,
        };
      }
    }
  }
  heights.sort((a, b) => a - b);
  const boxes: { group: Piece[]; box: Box }[] = [];
  const candidates = new Set<Piece>();
  for (const list of groups.values()) {
    // Dashes of a run crossing a label can individually fit in its box.
    // Only loose straight pieces can be dashes, not connected glyphs.
    if (list.some((p) => p.label)) {
      const loose = [...components(list)].flatMap((g) =>
        g.length === 1 && g[0]?.stroke.pts.length === 4 ? g : [],
      );
      if (loose.some((p) => p.label)) {
        const runs = buildRuns(segmentsOf(loose.map((p) => p.stroke)), {
          gap: 8 / MM_PER_PT,
        }).filter((r) => r.parts > 1);
        let budget = 2000000;
        for (const p of loose) {
          if (!p.label) continue;
          const [x, y, u, v] = p.stroke.pts as [number, number, number, number];
          const box = p.label;
          budget -= runs.length;
          if (
            budget < 0 ||
            runs.some(
              (r) =>
                (!inside({ x0: r.x0, y0: r.y0, x1: r.x0, y1: r.y0 }, box) ||
                  !inside({ x0: r.x1, y0: r.y1, x1: r.x1, y1: r.y1 }, box)) &&
                distanceToRun(x, y, r) < 0.5 &&
                distanceToRun(u, v, r) < 0.5,
            )
          )
            delete p.kind;
        }
      }
    }
    glyphs(list, heights[Math.floor(heights.length / 2)] ?? 0, opt);
    for (const group of components(
      list.filter((p) => !p.kind && !p.stroke.dash),
    )) {
      const path = loop(group);
      if (!path) continue;
      const box = bounds(group);
      if (rectangle(path, box)) {
        boxes.push({ group, box });
        for (const p of group) candidates.add(p);
      } else if (cloud(path, opt.arcs)) for (const p of group) p.kind = 'cloud';
    }
  }
  const view = groups.size ? mainView(sheet) : null;
  for (const list of groups.values())
    for (const p of list)
      if (!p.kind && view && onFrame(p, view, sheet)) p.kind = 'frame';
  if (boxes.length) {
    const runs: Run[] = [];
    for (const list of groups.values()) {
      const ink = list
        .filter((p) => !p.kind && !candidates.has(p))
        .map((p) => p.stroke);
      if (ink.length)
        for (const r of buildRuns(segmentsOf(ink), { gap: 8 / MM_PER_PT }))
          if (r.length >= 6 / MM_PER_PT) runs.push(r);
    }
    let budget = 2_000_000;
    for (const { box, group } of boxes) {
      const border = view && inside(view.box, box, 1);
      if (!border) budget -= runs.length;
      if (
        !border &&
        (!runs.length ||
          budget < 0 ||
          runs.filter((r) =>
            inside(
              {
                x0: Math.min(r.x0, r.x1),
                x1: Math.max(r.x0, r.x1),
                y0: Math.min(r.y0, r.y1),
                y1: Math.max(r.y0, r.y1),
              },
              box,
            ),
          ).length *
            100 <
            opt.viewport * runs.length)
      )
        continue;
      for (const p of group) p.kind = 'frame';
    }
  }
  const removed = new Set<Stroke>();
  const apart: AsideRow[] = [],
    kept: AsideRow[] = [];
  for (const [selector, list] of groups) {
    let all = 0,
      matched = 0;
    const byKind = new Map<Kind, number>();
    for (const p of list) {
      all += p.length;
      if (p.kind) {
        matched += p.length;
        byKind.set(p.kind, (byKind.get(p.kind) ?? 0) + p.length);
      }
    }
    const dominant = [...byKind].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!dominant) continue;
    const whole = 100 * matched >= opt.share * all;
    const out = new Map<Kind, number>(),
      protectedM = new Map<Kind, number>();
    for (const p of list) {
      if (!p.kind && !whole) continue;
      const keep = protectedStroke(p.stroke);
      // Only report actual matches in a protected system.
      if (keep && !p.kind) continue;
      const totals = keep ? protectedM : out;
      if (!keep) removed.add(p.stroke);
      const kind = p.kind ?? dominant;
      totals.set(
        kind,
        (totals.get(kind) ?? 0) +
          p.length / ptPerM((p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2),
      );
    }
    for (const [totals, rows] of [
      [out, apart],
      [protectedM, kept],
    ] as const)
      for (const [kind, length] of totals)
        rows.push({
          selector,
          kind,
          length_m: Math.round(100 * length) / 100,
        });
  }
  return { removed, apart, kept };
}
