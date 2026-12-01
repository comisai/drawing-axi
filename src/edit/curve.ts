// Circles and their cubic approximations, shared by path rewriting and by
// the double-line offset. A quarter circle uses the usual four-thirds tangent
// handle; a wider turn is several of those cubics.

import type { Pt } from './ops.ts';

/** One cubic, in the same coordinates as its four points. */
export interface Cubic {
  p0: Pt;
  p1: Pt;
  p2: Pt;
  p3: Pt;
}

/** A circular arc that a cubic was recognised as. `sweep` is signed. */
export interface CircleArc {
  cx: number;
  cy: number;
  r: number;
  a0: number;
  sweep: number;
}

export function pointOnCubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return [
    a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
  ];
}

/** Split one cubic at `t` by de Casteljau. */
export function splitCubic(
  p0: Pt,
  p1: Pt,
  p2: Pt,
  p3: Pt,
  t: number,
): { left: [Pt, Pt, Pt, Pt]; right: [Pt, Pt, Pt, Pt] } {
  const mix = (a: Pt, b: Pt): Pt => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
  ];
  const a = mix(p0, p1);
  const b = mix(p1, p2);
  const c = mix(p2, p3);
  const d = mix(a, b);
  const e = mix(b, c);
  const f = mix(d, e);
  return {
    left: [p0, a, d, f],
    right: [f, e, c, p3],
  };
}

/** The portion of a cubic from parameter `t0` to `t1`. */
export function sliceCubic(
  p0: Pt,
  p1: Pt,
  p2: Pt,
  p3: Pt,
  t0: number,
  t1: number,
): [Pt, Pt, Pt, Pt] {
  const end: [Pt, Pt, Pt, Pt] =
    t1 >= 1 - 1e-8 ? [p0, p1, p2, p3] : splitCubic(p0, p1, p2, p3, t1).left;
  if (t0 <= 1e-8) return end;
  const u = t1 <= 1e-8 ? 0 : t0 / t1;
  return splitCubic(end[0], end[1], end[2], end[3], u).right;
}

/**
 * A cubic that is a circular arc, or null. The handles must match the
 * tangent length of that sweep, so an ordinary curve is left alone.
 */
export function asCircle(p0: Pt, p1: Pt, p2: Pt, p3: Pt): CircleArc | null {
  const t0x = p1[0] - p0[0];
  const t0y = p1[1] - p0[1];
  const t1x = p3[0] - p2[0];
  const t1y = p3[1] - p2[1];
  const arm0 = Math.hypot(t0x, t0y);
  const arm1 = Math.hypot(t1x, t1y);
  if (arm0 < 0.2 || arm1 < 0.2) return null;
  if (Math.abs(arm0 - arm1) > Math.max(0.4, arm0 * 0.2)) return null;
  const n0x = -t0y;
  const n0y = t0x;
  const n1x = -t1y;
  const n1y = t1x;
  const det = n0x * n1y - n0y * n1x;
  if (Math.abs(det) < 1e-8) return null;
  const dx = p3[0] - p0[0];
  const dy = p3[1] - p0[1];
  const s = (dx * n1y - dy * n1x) / det;
  const cx = p0[0] + n0x * s;
  const cy = p0[1] + n0y * s;
  const r0 = Math.hypot(p0[0] - cx, p0[1] - cy);
  const r3 = Math.hypot(p3[0] - cx, p3[1] - cy);
  if (!(r0 > 0.4) || Math.abs(r0 - r3) > Math.max(0.4, r0 * 0.03)) return null;
  const a0 = Math.atan2(p0[1] - cy, p0[0] - cx);
  const a1 = Math.atan2(p3[1] - cy, p3[0] - cx);
  const travel = t0x * -Math.sin(a0) + t0y * Math.cos(a0);
  const sign = travel >= 0 ? 1 : -1;
  let sweep = a1 - a0;
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  while (sweep < -Math.PI) sweep += 2 * Math.PI;
  if (sweep * sign < 0) sweep += sign * 2 * Math.PI;
  if (Math.abs(sweep) < 0.12 || Math.abs(sweep) > Math.PI * 0.7) return null;
  const ideal = Math.abs((4 / 3) * Math.tan(sweep / 4) * r0);
  if (Math.abs(arm0 - ideal) > Math.max(0.45, ideal * 0.18)) return null;
  const mid = pointOnCubic(p0, p1, p2, p3, 0.5);
  if (
    Math.abs(Math.hypot(mid[0] - cx, mid[1] - cy) - r0) >
    Math.max(0.45, r0 * 0.03)
  )
    return null;
  return { cx, cy, r: r0, a0, sweep };
}

/** One circular cubic. `a1 - a0` must stay within about a right angle. */
export function arcCubic(
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
): Cubic {
  const sweep = a1 - a0;
  const k = (4 / 3) * Math.tan(sweep / 4);
  const at = (a: number): Pt => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const p0 = at(a0);
  const p3 = at(a1);
  const t0x = -Math.sin(a0);
  const t0y = Math.cos(a0);
  const t1x = -Math.sin(a1);
  const t1y = Math.cos(a1);
  return {
    p0,
    p1: [p0[0] + t0x * k * r, p0[1] + t0y * k * r],
    p2: [p3[0] - t1x * k * r, p3[1] - t1y * k * r],
    p3,
  };
}

/** A sweep wider than a right angle, as several cubics. */
export function arcCubics(
  cx: number,
  cy: number,
  r: number,
  a0: number,
  sweep: number,
): Cubic[] {
  if (Math.abs(sweep) < 1e-6) return [];
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
  const step = sweep / n;
  const out: Cubic[] = [];
  for (let i = 0; i < n; i++)
    out.push(arcCubic(cx, cy, r, a0 + step * i, a0 + step * (i + 1)));
  return out;
}

/** A point of an offset outline. A curve arrives through `cx1, cy1, cx2, cy2`. */
export type OffsetPoint =
  | { x: number; y: number }
  | {
      x: number;
      y: number;
      cx1: number;
      cy1: number;
      cx2: number;
      cy2: number;
    };

const segDir = (a: Pt, b: Pt): [number, number] | null => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return null;
  return [dx / len, dy / len];
};

const leftOf = (d: [number, number]): [number, number] => [-d[1], d[0]];

const turnOf = (a: [number, number], b: [number, number]): number =>
  Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);

/** Shortest sweep from `a0` to `a1` that turns the same way as `turn`. */
function sweepTo(a0: number, a1: number, turn: number): number {
  let d = a1 - a0;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  if (Math.abs(turn) > 0.02 && d * turn < 0)
    d += d > 0 ? -2 * Math.PI : 2 * Math.PI;
  return d;
}

/**
 * Both outlines of a pipe whose centre is `points`, `gap` points apart.
 * A bend is a circular arc of radius half the gap, centred on the corner,
 * so the outlines stay that far apart around it.
 */
export function offsetTracks(
  points: Pt[],
  gap: number,
  closed: boolean,
): OffsetPoint[][] {
  const d = gap / 2;
  const n = points.length;
  const at = (i: number): Pt => points[((i % n) + n) % n] as Pt;
  const build = (s: number): OffsetPoint[] => {
    const out: OffsetPoint[] = [];
    const push = (p: Pt) => {
      const last = out[out.length - 1];
      if (last && Math.hypot(last.x - p[0], last.y - p[1]) < 1e-4) return;
      out.push({ x: p[0], y: p[1] });
    };
    const arc = (center: Pt, a0: number, sweep: number) => {
      for (const c of arcCubics(center[0], center[1], d, a0, sweep))
        out.push({
          x: c.p3[0],
          y: c.p3[1],
          cx1: c.p1[0],
          cy1: c.p1[1],
          cx2: c.p2[0],
          cy2: c.p2[1],
        });
    };
    const off = (here: Pt, dir: [number, number]): Pt => {
      const nrm = leftOf(dir);
      return [here[0] + nrm[0] * s * d, here[1] + nrm[1] * s * d];
    };
    const corner = (i: number) => {
      const here = at(i);
      const prev = closed || i > 0 ? at(i - 1) : null;
      const next = closed || i + 1 < n ? at(i + 1) : null;
      const inn = prev ? segDir(prev, here) : null;
      const outDir = next ? segDir(here, next) : null;
      return { here, inn, outDir };
    };
    if (!closed) {
      const first = corner(0);
      if (first.outDir) push(off(first.here, first.outDir));
      for (let i = 1; i < n - 1; i++) {
        const c = corner(i);
        if (!c.inn || !c.outDir) continue;
        const arrive = off(c.here, c.inn);
        const leave = off(c.here, c.outDir);
        push(arrive);
        const turn = turnOf(c.inn, c.outDir);
        const a0 = Math.atan2(arrive[1] - c.here[1], arrive[0] - c.here[0]);
        const a1 = Math.atan2(leave[1] - c.here[1], leave[0] - c.here[0]);
        arc(c.here, a0, sweepTo(a0, a1, turn));
      }
      const last = corner(n - 1);
      if (last.inn) push(off(last.here, last.inn));
      return out;
    }
    const start = corner(0);
    if (!start.outDir) return out;
    push(off(start.here, start.outDir));
    for (let i = 1; i <= n; i++) {
      const c = corner(i % n);
      if (!c.inn || !c.outDir) continue;
      const arrive = off(c.here, c.inn);
      const leave = off(c.here, c.outDir);
      push(arrive);
      const turn = turnOf(c.inn, c.outDir);
      const a0 = Math.atan2(arrive[1] - c.here[1], arrive[0] - c.here[0]);
      const a1 = Math.atan2(leave[1] - c.here[1], leave[0] - c.here[0]);
      arc(c.here, a0, sweepTo(a0, a1, turn));
    }
    return out;
  };
  return [build(1), build(-1)];
}
