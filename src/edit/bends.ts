// Arc bends that continue a straight pipe band. Restyling the band moves
// each outline out from the middle; a circular fillet on that outline has to
// change radius by the same amount, and the straight run it joins has to
// move with it, or the bend breaks.

import type { Sheet, Stroke } from '../drawing/model.ts';
import type { Pt, Region } from './ops.ts';
import {
  across,
  along,
  type Band,
  inRegion,
  type Line,
  type Piece,
  segIndex,
  segKey,
  styleKey,
} from './select.ts';

export interface BendArc {
  cx: number;
  cy: number;
  radius: number;
  a0: number;
  /** Signed sweep. The arc runs from `a0` to `a0 + sweep`. */
  sweep: number;
  /** How much the radius grows. Negative moves the outline toward the centre. */
  grow: number;
}

export interface BendLine {
  line: Line;
  from: number;
  to: number;
  shift: readonly [number, number];
}

const JOIN = 4;

function circle3(
  a: Pt,
  b: Pt,
  c: Pt,
): { cx: number; cy: number; r: number } | null {
  const d =
    2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-6) return null;
  const a2 = a[0] * a[0] + a[1] * a[1];
  const b2 = b[0] * b[0] + b[1] * b[1];
  const c2 = c[0] * c[0] + c[1] * c[1];
  const cx = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const cy = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  const r = Math.hypot(a[0] - cx, a[1] - cy);
  if (!(r > 0.5 && r < 5000)) return null;
  return { cx, cy, r };
}

function otherEnd(piece: Piece, x: number, y: number): Pt | null {
  if (Math.hypot(piece.x0 - x, piece.y0 - y) <= 0.6)
    return [piece.x1, piece.y1];
  if (Math.hypot(piece.x1 - x, piece.y1 - y) <= 0.6)
    return [piece.x0, piece.y0];
  return null;
}

/**
 * Fillets tangent to `band`, and the straight runs those fillets join.
 * A fillet that lies wholly outside `region` is left out, so a restyle
 * inside a cloud does not drag the bend beyond it.
 */
export function bendsOf(
  sheet: Sheet,
  band: Band,
  shiftA: readonly [number, number],
  shiftB: readonly [number, number],
  region: Region | undefined,
): { arcs: BendArc[]; lines: BendLine[] } {
  const arcs: BendArc[] = [];
  const lines: BendLine[] = [];
  const used = new Set<string>();
  for (const piece of [...band.a.pieces, ...band.b.pieces])
    used.add(segKey(piece.x0, piece.y0, piece.x1, piece.y1));
  const style = band.style;

  const same = (piece: Piece) =>
    styleKey(sheet.strokes[piece.stroke] as Stroke) === style;

  const absorb = (
    start: Pt,
    dir: [number, number],
  ): { line: Line; from: number; to: number } | null => {
    const line: Line = { px: start[0], py: start[1], ux: dir[0], uy: dir[1] };
    let from = 0;
    let to = 0;
    const taken: Piece[] = [];
    let grew = true;
    let guard = 0;
    while (grew && guard++ < 40) {
      grew = false;
      segIndex(sheet).alongLine(line, 0.6, (piece) => {
        if (
          !same(piece) ||
          used.has(segKey(piece.x0, piece.y0, piece.x1, piece.y1))
        )
          return;
        if (Math.abs(across(line, piece.x0, piece.y0)) > 0.5) return;
        if (Math.abs(across(line, piece.x1, piece.y1)) > 0.5) return;
        const lo = Math.min(
          along(line, piece.x0, piece.y0),
          along(line, piece.x1, piece.y1),
        );
        const hi = Math.max(
          along(line, piece.x0, piece.y0),
          along(line, piece.x1, piece.y1),
        );
        if (hi < from - JOIN || lo > to + JOIN) return;
        if (lo < from - 1e-6) {
          from = lo;
          grew = true;
        }
        if (hi > to + 1e-6) {
          to = hi;
          grew = true;
        }
        if (!taken.includes(piece)) taken.push(piece);
      });
    }
    if (!(to - from > 0.5)) return null;
    for (const piece of taken)
      used.add(segKey(piece.x0, piece.y0, piece.x1, piece.y1));
    return { line, from, to };
  };

  const take = (
    x: number,
    y: number,
    outward: [number, number],
    shift: readonly [number, number],
  ): void => {
    const points: Pt[] = [[x, y]];
    const chain: Piece[] = [];
    let cx = x;
    let cy = y;
    let prev: [number, number] = outward;
    let turned = 0;
    let walked = 0;
    let nextDir: [number, number] | null = null;
    for (let n = 0; n < 24; n++) {
      const near: Array<{
        piece: Piece;
        end: Pt;
        dir: [number, number];
        turn: number;
        len: number;
      }> = [];
      segIndex(sheet).near(cx - 1, cy - 1, cx + 1, cy + 1, (piece) => {
        if (!same(piece)) return;
        const key = segKey(piece.x0, piece.y0, piece.x1, piece.y1);
        if (
          used.has(key) ||
          chain.some((p) => segKey(p.x0, p.y0, p.x1, p.y1) === key)
        )
          return;
        const end = otherEnd(piece, cx, cy);
        if (!end) return;
        const len = Math.hypot(end[0] - cx, end[1] - cy);
        if (len < 0.05) return;
        const dir: [number, number] = [
          (end[0] - cx) / len,
          (end[1] - cy) / len,
        ];
        if (prev[0] * dir[0] + prev[1] * dir[1] < -0.3) return;
        const turn = Math.atan2(
          prev[0] * dir[1] - prev[1] * dir[0],
          prev[0] * dir[0] + prev[1] * dir[1],
        );
        near.push({ piece, end, dir, turn, len });
      });
      near.sort((a, b) => Math.abs(a.turn) - Math.abs(b.turn));
      const step = near[0];
      if (!step) break;
      const avg = chain.length ? walked / chain.length : step.len;
      if (
        chain.length >= 3 &&
        step.len > Math.max(6, avg * 2.2) &&
        Math.abs(step.turn) < 0.25
      ) {
        nextDir = step.dir;
        break;
      }
      if (chain.length === 0 && step.len > 16 && Math.abs(step.turn) > 0.4)
        break;
      chain.push(step.piece);
      points.push(step.end);
      turned += step.turn;
      walked += step.len;
      prev = step.dir;
      cx = step.end[0];
      cy = step.end[1];
    }
    if (chain.length < 3 || Math.abs(turned) < 0.25) return;
    const mid = points[points.length >> 1] as Pt;
    const circle = circle3(
      points[0] as Pt,
      mid,
      points[points.length - 1] as Pt,
    );
    if (!circle) return;
    for (const p of points) {
      const err = Math.abs(
        Math.hypot(p[0] - circle.cx, p[1] - circle.cy) - circle.r,
      );
      if (err > Math.max(0.6, circle.r * 0.04)) return;
    }
    const radial: [number, number] = [
      ((points[0] as Pt)[0] - circle.cx) / circle.r,
      ((points[0] as Pt)[1] - circle.cy) / circle.r,
    ];
    if (Math.abs(radial[0] * outward[0] + radial[1] * outward[1]) > 0.35)
      return;
    const end = points[points.length - 1] as Pt;
    const endRadial: [number, number] = [
      (end[0] - circle.cx) / circle.r,
      (end[1] - circle.cy) / circle.r,
    ];
    if (
      nextDir &&
      Math.abs(endRadial[0] * nextDir[0] + endRadial[1] * nextDir[1]) > 0.35
    )
      return;
    const grow = shift[0] * radial[0] + shift[1] * radial[1];
    if (Math.abs(grow) < 0.02) return;
    const a0 = Math.atan2(
      (points[0] as Pt)[1] - circle.cy,
      (points[0] as Pt)[0] - circle.cx,
    );
    let sweep = Math.atan2(end[1] - circle.cy, end[0] - circle.cx) - a0;
    while (sweep > Math.PI) sweep -= 2 * Math.PI;
    while (sweep < -Math.PI) sweep += 2 * Math.PI;
    if (sweep * turned < 0) sweep += turned > 0 ? 2 * Math.PI : -2 * Math.PI;
    const midA = a0 + sweep / 2;
    const mx = circle.cx + circle.r * Math.cos(midA);
    const my = circle.cy + circle.r * Math.sin(midA);
    const startIn = !region || inRegion(region, x, y);
    const endIn = !region || inRegion(region, end[0], end[1]);
    const midIn = !region || inRegion(region, mx, my);
    if (!startIn && !endIn && !midIn) return;
    for (const piece of chain)
      used.add(segKey(piece.x0, piece.y0, piece.x1, piece.y1));
    arcs.push({
      cx: circle.cx,
      cy: circle.cy,
      radius: circle.r,
      a0,
      sweep,
      grow,
    });
    if (!nextDir) return;
    const straight = absorb(end, nextDir);
    if (!straight) return;
    lines.push({
      ...straight,
      shift: [endRadial[0] * grow, endRadial[1] * grow],
    });
  };

  const follow = (
    line: Line,
    from: number,
    to: number,
    shift: readonly [number, number],
    depth: number,
  ) => {
    if (depth > 4) return;
    const ends: Array<[number, [number, number]]> = [
      [from, [-line.ux, -line.uy]],
      [to, [line.ux, line.uy]],
    ];
    for (const [t, outward] of ends) {
      const before = lines.length;
      take(line.px + line.ux * t, line.py + line.uy * t, outward, shift);
      const added = lines[lines.length - 1];
      if (lines.length > before && added)
        follow(added.line, added.from, added.to, added.shift, depth + 1);
    }
  };

  follow(band.a.line, band.a.from, band.a.to, shiftA, 0);
  follow(band.b.line, band.b.from, band.b.to, shiftB, 0);
  return { arcs, lines };
}

/** Whether `a` lies on the sweep from `a0` through `sweep`, with a little slack. */
export function angleOnArc(a: number, a0: number, sweep: number): boolean {
  let d = a - a0;
  if (sweep >= 0) {
    while (d < -0.05) d += Math.PI * 2;
    while (d > Math.PI * 2) d -= Math.PI * 2;
    return d <= sweep + 0.08;
  }
  while (d > 0.05) d -= Math.PI * 2;
  while (d < -Math.PI * 2) d += Math.PI * 2;
  return d >= sweep - 0.08;
}

export function onBendArc(arc: BendArc, x: number, y: number): boolean {
  const dx = x - arc.cx;
  const dy = y - arc.cy;
  const dist = Math.hypot(dx, dy);
  if (Math.abs(dist - arc.radius) > Math.max(0.6, arc.radius * 0.03))
    return false;
  return angleOnArc(Math.atan2(dy, dx), arc.a0, arc.sweep);
}

export function onBendLine(seg: BendLine, x: number, y: number): boolean {
  if (Math.abs(across(seg.line, x, y)) > 0.45) return false;
  const t = along(seg.line, x, y);
  return t >= seg.from - 0.5 && t <= seg.to + 0.5;
}
