// A flow arrow on the sheet: a short triangular head, filled or drawn in
// outline, or two strokes that meet at its tip. `add_arrow` copies the
// direction, size and style of one and draws it at a point or along a run.

import {
  BAND,
  type Fill,
  MM_PER_PT,
  type Sheet,
  type Stroke,
} from '../drawing/model.ts';
import type { Pt } from './ops.ts';
import {
  across,
  along,
  findBand,
  LABEL_REACH,
  pointOn,
  segIndex,
} from './select.ts';

/** How far `like` may sit from the head it names, the same reach as a label. */
export const ARROW_REACH = LABEL_REACH;

const MIN_SIDE = 1.5;
const MAX_SIDE = 42;
const MIN_LENGTH = 2;
const MAX_LENGTH = 36;
const MAX_WIDTH = 30;

export interface Arrow {
  tip: Pt;
  left: Pt;
  right: Pt;
  /** 0xRRGGBB. */
  color: number;
  /** Stroke width in points. 0 is a hairline on a head that was only filled. */
  stroke: number;
  filled: boolean;
  /** Dash lengths in points. Empty is a solid line. */
  dash: number[];
  /** A closed triangle. False is an open head of two strokes. */
  closed: boolean;
}

export interface ArrowSize {
  length: number;
  width: number;
  /** The middle of the base. The head points from here to the tip. */
  from: Pt;
}

export interface RunAim {
  /** Where the tip sits on the run. */
  at: Pt;
  /** A unit direction along the run, either way. */
  dir: Pt;
}

interface Seg {
  color: number;
  stroke: number;
  dash: string;
  a: Pt;
  b: Pt;
}

const hypot = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function dashOf(dash: string): number[] {
  if (!dash || dash === BAND) return [];
  const parts = dash.split('-').map(Number);
  if (parts.some((n) => !(n > 0))) return [];
  return parts.slice(0, 8);
}

function corners(stroke: Stroke): { pts: Pt[]; closed: boolean } {
  const pts: Pt[] = [];
  for (let i = 0; i + 1 < stroke.pts.length; i += 2) {
    const p: Pt = [stroke.pts[i] as number, stroke.pts[i + 1] as number];
    const prev = pts.at(-1);
    if (prev && hypot(prev, p) < 0.15) continue;
    pts.push(p);
  }
  const first = pts[0];
  const last = pts.at(-1);
  const closed =
    !!first && !!last && pts.length > 1 && hypot(first, last) < 0.15;
  if (closed) pts.pop();
  return { pts, closed };
}

function side(a: Pt, b: Pt): number {
  return hypot(a, b);
}

/** The vertex opposite the shortest side, when that side is clearly the base. */
function tipOf(
  pts: readonly [Pt, Pt, Pt],
): { tip: Pt; left: Pt; right: Pt } | null {
  const [a, b, c] = pts;
  const sides: Array<{ len: number; tip: Pt; left: Pt; right: Pt }> = [
    { len: side(b, c), tip: a, left: b, right: c },
    { len: side(a, c), tip: b, left: a, right: c },
    { len: side(a, b), tip: c, left: a, right: b },
  ];
  sides.sort((p, q) => p.len - q.len);
  const base = sides[0] as (typeof sides)[number];
  const next = sides[1] as (typeof sides)[number];
  if (!(next.len - base.len >= 0.4)) return null;
  if (base.len < MIN_SIDE || next.len > MAX_SIDE) return null;
  return { tip: base.tip, left: base.left, right: base.right };
}

function areaOf(tip: Pt, left: Pt, right: Pt): number {
  return (
    Math.abs(
      tip[0] * (left[1] - right[1]) +
        left[0] * (right[1] - tip[1]) +
        right[0] * (tip[1] - left[1]),
    ) / 2
  );
}

function accept(tip: Pt, left: Pt, right: Pt): boolean {
  const size = measure(tip, left, right);
  if (size.length < MIN_LENGTH || size.length > MAX_LENGTH) return false;
  if (size.width < MIN_SIDE || size.width > MAX_WIDTH) return false;
  if (size.length < size.width * 0.55) return false;
  if (areaOf(tip, left, right) < 1.2) return false;
  return true;
}

function measure(tip: Pt, left: Pt, right: Pt): ArrowSize {
  const from: Pt = [(left[0] + right[0]) / 2, (left[1] + right[1]) / 2];
  return { length: hypot(tip, from), width: hypot(left, right), from };
}

function fromStroke(
  tip: Pt,
  left: Pt,
  right: Pt,
  stroke: Stroke,
  closed: boolean,
): Arrow | null {
  if (!accept(tip, left, right)) return null;
  return {
    tip,
    left,
    right,
    color: stroke.color,
    stroke: stroke.width,
    filled: false,
    dash: dashOf(stroke.dash),
    closed,
  };
}

function triangleOf(pts: readonly [Pt, Pt, Pt], stroke: Stroke): Arrow | null {
  const picked = tipOf(pts);
  if (!picked) return null;
  return fromStroke(picked.tip, picked.left, picked.right, stroke, true);
}

/** An open head drawn as one polyline: the sharp corner is the tip. */
function chainOf(pts: readonly [Pt, Pt, Pt], stroke: Stroke): Arrow | null {
  let best = -1;
  let bestAngle = Math.PI;
  for (let i = 0; i < 3; i++) {
    const tip = pts[i] as Pt;
    const left = pts[(i + 1) % 3] as Pt;
    const right = pts[(i + 2) % 3] as Pt;
    const angle = wingAngle(tip, left, right);
    if (angle < bestAngle) {
      bestAngle = angle;
      best = i;
    }
  }
  if (
    best < 0 ||
    bestAngle < (12 * Math.PI) / 180 ||
    bestAngle > (80 * Math.PI) / 180
  )
    return null;
  const tip = pts[best] as Pt;
  const left = pts[(best + 1) % 3] as Pt;
  const right = pts[(best + 2) % 3] as Pt;
  if (!wingsMatch(tip, left, right)) return null;
  return fromStroke(tip, left, right, stroke, false);
}

function wingAngle(tip: Pt, left: Pt, right: Pt): number {
  const ab = hypot(tip, left);
  const ac = hypot(tip, right);
  if (ab < MIN_SIDE || ac < MIN_SIDE) return Math.PI;
  const dot =
    ((left[0] - tip[0]) * (right[0] - tip[0]) +
      (left[1] - tip[1]) * (right[1] - tip[1])) /
    (ab * ac);
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

function wingsMatch(tip: Pt, left: Pt, right: Pt): boolean {
  const ab = hypot(tip, left);
  const ac = hypot(tip, right);
  const long = Math.max(ab, ac);
  const short = Math.min(ab, ac);
  if (short < MIN_SIDE || long > MAX_SIDE) return false;
  if (long > short * 1.35) return false;
  return accept(tip, left, right);
}

function sameInk(a: Seg, b: Seg): boolean {
  return (
    a.color === b.color &&
    a.dash === b.dash &&
    Math.abs(a.stroke - b.stroke) < 0.05
  );
}

function share(p: Pt, q: Pt): boolean {
  return hypot(p, q) <= 0.4;
}

/** Two short strokes meeting at a tip. */
function pairOf(a: Seg, b: Seg): Arrow | null {
  if (!sameInk(a, b)) return null;
  let tip: Pt | null = null;
  let left: Pt | null = null;
  let right: Pt | null = null;
  if (share(a.a, b.a)) {
    tip = a.a;
    left = a.b;
    right = b.b;
  } else if (share(a.a, b.b)) {
    tip = a.a;
    left = a.b;
    right = b.a;
  } else if (share(a.b, b.a)) {
    tip = a.b;
    left = a.a;
    right = b.b;
  } else if (share(a.b, b.b)) {
    tip = a.b;
    left = a.a;
    right = b.a;
  }
  if (!tip || !left || !right) return null;
  if (share(left, right)) return null;
  const angle = wingAngle(tip, left, right);
  if (angle < (12 * Math.PI) / 180 || angle > (80 * Math.PI) / 180) return null;
  if (!wingsMatch(tip, left, right)) return null;
  return {
    tip,
    left,
    right,
    color: a.color,
    stroke: a.stroke,
    filled: false,
    dash: dashOf(a.dash),
    closed: false,
  };
}

function closes(seg: Seg, arrow: Arrow): boolean {
  return (
    (share(seg.a, arrow.left) && share(seg.b, arrow.right)) ||
    (share(seg.a, arrow.right) && share(seg.b, arrow.left))
  );
}

function inside(p: Pt, a: Pt, b: Pt, c: Pt): boolean {
  const s = (p: Pt, q: Pt, r: Pt) =>
    (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
  const d1 = s(p, a, b);
  const d2 = s(p, b, c);
  const d3 = s(p, c, a);
  const neg = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const pos = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(neg && pos);
}

function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2
    ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
    : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function arrowDistance(at: Pt, arrow: Arrow): number {
  if (arrow.closed && inside(at, arrow.tip, arrow.left, arrow.right)) return 0;
  return Math.min(
    distToSeg(at, arrow.tip, arrow.left),
    distToSeg(at, arrow.tip, arrow.right),
    arrow.closed
      ? distToSeg(at, arrow.left, arrow.right)
      : Number.POSITIVE_INFINITY,
  );
}

function markFilled(sheet: Sheet, arrow: Arrow): Arrow {
  const size = measure(arrow.tip, arrow.left, arrow.right);
  const area = (size.length * size.width) / 2;
  const xs = [arrow.tip[0], arrow.left[0], arrow.right[0]];
  const ys = [arrow.tip[1], arrow.left[1], arrow.right[1]];
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const hit = sheet.fills.some((f: Fill) => {
    if (f.color !== arrow.color) return false;
    if (Math.abs(f.area - area) > Math.max(2, area * 0.45)) return false;
    const cx = (f.x0 + f.x1) / 2;
    const cy = (f.y0 + f.y1) / 2;
    if (!inside([cx, cy], arrow.tip, arrow.left, arrow.right)) return false;
    return (
      f.x0 >= x0 - 1.5 &&
      f.x1 <= x1 + 1.5 &&
      f.y0 >= y0 - 1.5 &&
      f.y1 <= y1 + 1.5
    );
  });
  return hit ? { ...arrow, filled: true } : arrow;
}

/** Cells are wider than the 0.4 pt of `share`, so ends that meet are in one cell or in neighbours. */
const END_CELL = 0.5;

/**
 * For a stroke, the later ones with an end in the same cell as one of its
 * ends, or in a neighbouring cell, in ascending order.
 */
function laterNear(segs: readonly Seg[]): (i: number) => number[] {
  const cellOf = (v: number) => Math.floor(v / END_CELL);
  // Two cells with one key only add strokes to try; they hide none.
  const keyOf = (cx: number, cy: number) => cx * 0x4000000 + cy;
  // Each cell's ends as a chain, the last stroke first. An end is 2 * i or 2 * i + 1.
  const last = new Map<number, number>();
  const previous = new Int32Array(segs.length * 2);
  segs.forEach((seg, i) => {
    [seg.a, seg.b].forEach((p, side) => {
      const key = keyOf(cellOf(p[0]), cellOf(p[1]));
      previous[i * 2 + side] = last.get(key) ?? -1;
      last.set(key, i * 2 + side);
    });
  });
  return (i) => {
    const found = new Set<number>();
    const seg = segs[i] as Seg;
    for (const p of [seg.a, seg.b]) {
      const cx = cellOf(p[0]);
      const cy = cellOf(p[1]);
      for (let x = cx - 1; x <= cx + 1; x++)
        for (let y = cy - 1; y <= cy + 1; y++) {
          let end = last.get(keyOf(x, y)) ?? -1;
          while (end >> 1 > i) {
            found.add(end >> 1);
            end = previous[end] as number;
          }
        }
    }
    return [...found].sort((a, b) => a - b);
  };
}

/**
 * Every flow arrow readable from strokes on the sheet. `tried` hears each pair
 * of short strokes the search visits, so a test can count them.
 */
export function arrowsOn(sheet: Sheet, tried?: () => void): Arrow[] {
  const triangles: Arrow[] = [];
  const shorts: Seg[] = [];
  for (const stroke of sheet.strokes) {
    if (stroke.dash === BAND) continue;
    const { pts, closed } = corners(stroke);
    if (pts.length === 3 && closed) {
      const arrow = triangleOf(pts as [Pt, Pt, Pt], stroke);
      if (arrow) triangles.push(markFilled(sheet, arrow));
      continue;
    }
    if (pts.length === 3 && !closed) {
      const arrow = chainOf(pts as [Pt, Pt, Pt], stroke);
      if (arrow) triangles.push(arrow);
      continue;
    }
    if (pts.length !== 2) continue;
    const a = pts[0] as Pt;
    const b = pts[1] as Pt;
    const len = hypot(a, b);
    if (len < MIN_SIDE || len > MAX_SIDE) continue;
    shorts.push({
      color: stroke.color,
      stroke: stroke.width,
      dash: stroke.dash,
      a,
      b,
    });
  }
  const later = laterNear(shorts);
  const used = new Array<boolean>(shorts.length).fill(false);
  for (let i = 0; i < shorts.length; i++) {
    if (used[i]) continue;
    for (const j of later(i)) {
      tried?.();
      if (used[j]) continue;
      const open = pairOf(shorts[i] as Seg, shorts[j] as Seg);
      if (!open) continue;
      const k = shorts.findIndex(
        (seg, index) =>
          index !== i &&
          index !== j &&
          !used[index] &&
          sameInk(seg, shorts[i] as Seg) &&
          closes(seg, open),
      );
      if (k < 0) continue;
      const tri = triangleOf([open.tip, open.left, open.right], {
        layer: -1,
        color: open.color,
        width: open.stroke,
        dash: (shorts[i] as Seg).dash,
        pts: [],
      });
      if (!tri) continue;
      triangles.push(markFilled(sheet, tri));
      used[i] = true;
      used[j] = true;
      used[k] = true;
      break;
    }
  }
  const heads: Arrow[] = [];
  for (let i = 0; i < shorts.length; i++) {
    if (used[i]) continue;
    for (const j of later(i)) {
      tried?.();
      if (used[j]) continue;
      const open = pairOf(shorts[i] as Seg, shorts[j] as Seg);
      if (!open) continue;
      heads.push(open);
      used[i] = true;
      used[j] = true;
      break;
    }
  }
  return [...triangles, ...heads];
}

/** The arrow whose ink is nearest `at`, when that ink is within {@link ARROW_REACH}. */
export function arrowNear(sheet: Sheet, at: Pt): Arrow | null {
  let best: { d: number; arrow: Arrow } | null = null;
  for (const arrow of arrowsOn(sheet)) {
    const d = arrowDistance(at, arrow);
    if (d <= ARROW_REACH && (!best || d < best.d)) best = { d, arrow };
  }
  return best?.arrow ?? null;
}

/** A filled triangle read from a path, with no stroke of its own. */
export function arrowFromPolygon(
  pts: readonly Pt[],
  color: number,
): Arrow | null {
  if (pts.length !== 3) return null;
  const picked = tipOf(pts as [Pt, Pt, Pt]);
  if (!picked) return null;
  if (!accept(picked.tip, picked.left, picked.right)) return null;
  return {
    tip: picked.tip,
    left: picked.left,
    right: picked.right,
    color,
    stroke: 0,
    filled: true,
    dash: [],
    closed: true,
  };
}

export function arrowDir(arrow: Arrow): Pt {
  const from = measure(arrow.tip, arrow.left, arrow.right).from;
  const dx = arrow.tip[0] - from[0];
  const dy = arrow.tip[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return [1, 0];
  return [dx / len, dy / len];
}

export function arrowSize(arrow: Arrow): ArrowSize {
  return measure(arrow.tip, arrow.left, arrow.right);
}

/** The run direction nearer to `source`. Both are unit vectors. */
export function matchDir(source: Pt, run: Pt): Pt {
  const dot = source[0] * run[0] + source[1] * run[1];
  return dot < 0 ? [-run[0], -run[1]] : [run[0], run[1]];
}

/**
 * The same head with its tip at `tip`, pointing along `dir` (a unit vector).
 * The shape is turned, not stretched.
 */
export function placeArrow(source: Arrow, tip: Pt, dir: Pt): Arrow {
  const from = arrowDir(source);
  const cos = from[0] * dir[0] + from[1] * dir[1];
  const sin = from[0] * dir[1] - from[1] * dir[0];
  const rot = (p: Pt): Pt => {
    const x = p[0] - source.tip[0];
    const y = p[1] - source.tip[1];
    return [tip[0] + x * cos - y * sin, tip[1] + x * sin + y * cos];
  };
  return { ...source, tip, left: rot(source.left), right: rot(source.right) };
}

/**
 * The run through `at`: the centre of a two-line pipe when the point lies
 * between the outlines, otherwise the nearest line within a label's reach.
 * Null when nothing is drawn there.
 */
export function runThrough(sheet: Sheet, at: Pt): RunAim | null {
  const band = findBand(sheet, at, {}, undefined, 3 / MM_PER_PT);
  if (band) {
    const off = Math.abs(across(band.centre, at[0], at[1]));
    const t = along(band.centre, at[0], at[1]);
    if (
      off <= band.width / 2 + 0.35 &&
      t >= band.from - 0.5 &&
      t <= band.to + 0.5
    ) {
      const clamped = Math.min(band.to, Math.max(band.from, t));
      return {
        at: pointOn(band.centre, clamped),
        dir: [band.centre.ux, band.centre.uy],
      };
    }
  }
  const nearest: { hit: { d: number; at: Pt; dir: Pt } | null } = {
    hit: null,
  };
  segIndex(sheet).near(at[0] - 2, at[1] - 2, at[0] + 2, at[1] + 2, (piece) => {
    const dx = piece.x1 - piece.x0;
    const dy = piece.y1 - piece.y0;
    const len2 = dx * dx + dy * dy;
    if (len2 < 0.25) return;
    const t = Math.max(
      0,
      Math.min(1, ((at[0] - piece.x0) * dx + (at[1] - piece.y0) * dy) / len2),
    );
    const px = piece.x0 + dx * t;
    const py = piece.y0 + dy * t;
    const d = Math.hypot(at[0] - px, at[1] - py);
    const have = nearest.hit;
    if (d <= ARROW_REACH && (!have || d < have.d)) {
      const len = Math.sqrt(len2);
      nearest.hit = { d, at: [px, py], dir: [dx / len, dy / len] };
    }
  });
  const found = nearest.hit;
  return found ? { at: found.at, dir: found.dir } : null;
}

function sameArrow(a: Arrow, b: Arrow): boolean {
  if (a.color !== b.color || a.filled !== b.filled || a.closed !== b.closed)
    return false;
  if (hypot(a.tip, b.tip) > 0.6) return false;
  const as = arrowSize(a);
  const bs = arrowSize(b);
  if (Math.abs(as.length - bs.length) > 0.45) return false;
  if (Math.abs(as.width - bs.width) > 0.45) return false;
  const da = arrowDir(a);
  const db = arrowDir(b);
  return da[0] * db[0] + da[1] * db[1] > 0.95;
}

/** Heads on `after` that were not already on `before`. */
export function addedArrows(before: Sheet, after: Sheet): Arrow[] {
  const was = arrowsOn(before);
  const used = new Set<number>();
  const out: Arrow[] = [];
  for (const arrow of arrowsOn(after)) {
    let hit = -1;
    was.forEach((old, i) => {
      if (hit >= 0 || used.has(i)) return;
      if (sameArrow(old, arrow)) hit = i;
    });
    if (hit >= 0) used.add(hit);
    else out.push(arrow);
  }
  return out;
}

/** Whether `stroke` is one of the sides of an added head, so the check names the head and not its sides. */
export function strokeDrawsArrow(
  stroke: Stroke,
  arrows: readonly Arrow[],
): boolean {
  const { pts } = corners(stroke);
  if (pts.length < 2 || pts.length > 4) return false;
  return arrows.some((arrow) => {
    if (arrow.color !== stroke.color) return false;
    const own = [arrow.tip, arrow.left, arrow.right];
    return pts.every((p) => own.some((q) => hypot(p, q) <= 0.45));
  });
}
