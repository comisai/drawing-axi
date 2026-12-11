// The arrow reader as it was before it looked up strokes by their ends: each
// short stroke is tried with every later one. Tests compare the faster search
// in src/edit/arrow.ts with it; both must give the same heads in the same order.

import {
  BAND,
  type Fill,
  type Sheet,
  type Stroke,
} from '../../src/drawing/model.ts';
import type { Arrow, ArrowSize } from '../../src/edit/arrow.ts';
import type { Pt } from '../../src/edit/ops.ts';

const MIN_SIDE = 1.5;
const MAX_SIDE = 42;
const MIN_LENGTH = 2;
const MAX_LENGTH = 36;
const MAX_WIDTH = 30;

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

export function referenceArrows(sheet: Sheet): Arrow[] {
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
  const used = new Array<boolean>(shorts.length).fill(false);
  for (let i = 0; i < shorts.length; i++) {
    if (used[i]) continue;
    for (let j = i + 1; j < shorts.length; j++) {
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
    for (let j = i + 1; j < shorts.length; j++) {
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
