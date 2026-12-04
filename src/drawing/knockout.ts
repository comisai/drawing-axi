// Walls drawn as knock-outs. Some CAD exports fill a room's outer wall face
// grey, then fill the room itself white (or another pale colour) over
// it, so the wall is the grey ring left between the two. A ring drawn
// as one filled path with a hole in it is the same wall.
//
// A knock-out wall is a grey or black shape and the pale shapes drawn
// after it that lie inside it, each side of each pale shape a wall's
// thickness from the outer shape or from another pale shape in it. The outer
// shape's edge is the wall's outside face; each pale shape is a room.
//
// Chambers, tanks, fittings and symbols are drawn the same way, so a wall
// must also be grey or black, as walls are drawn, and hold a room.

import { type Fill, isGrey, isPale } from './model.ts';

export interface KnockoutWall {
  layer: number;
  /** The colour of the wall: the outer shape's fill. */
  color: number;
  /** The outer shape's outline, closed: the wall's outside face. */
  outer: number[];
  /** Each room's outline, closed: the wall's inside faces. */
  rooms: number[][];
  /** The wall's thickness in sheet points, weighed by length. */
  width: number;
  /** The length of the inside faces, in sheet points. */
  length: number;
  /** The fills it is read from: the outer shape, then the rooms. */
  fills: number[];
}

/** A wall is this thick on the ground, in metres: the range `area` takes. */
export const WALL_M = { min: 0.09, max: 0.8 };
/**
 * A wall holds at least one room this wide on the ground, in metres, both
 * ways, and with the floor of a square that size. Smaller ones are
 * chambers, fittings and symbols.
 */
export const ROOM_M = 2;

/** The most corners an outline may have to be read as a knock-out. */
const MAX_CORNERS = 2048;
/** The most room-inside-wall tests one sheet may take. */
const MAX_TESTS = 4_000_000;
/** The grid that finds the shapes round a room: this many cells a side at most. */
const GRID = 256;
/** And at most this many entries in all. */
const MAX_CELLS = 2_000_000;
/** A side may be this share thinner than the thinnest wall, for rounding. */
const SLACK = 0.9;

interface Ring {
  /** Index into the fills. */
  fill: number;
  pts: number[];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Signed area: positive one way round, negative the other. */
  signed: number;
}

/** The outline without a repeated last corner, closed again. */
function ringOf(fill: Fill, index: number): Ring | null {
  const src = fill.pts;
  if (!src || src.length < 6) return null;
  const pts: number[] = [];
  for (let i = 0; i + 1 < src.length; i += 2) {
    const x = src[i] as number;
    const y = src[i + 1] as number;
    const n = pts.length;
    if (
      n &&
      Math.abs(x - (pts[n - 2] as number)) < 1e-6 &&
      Math.abs(y - (pts[n - 1] as number)) < 1e-6
    )
      continue;
    pts.push(x, y);
  }
  if (
    pts.length > 4 &&
    Math.abs((pts[0] as number) - (pts[pts.length - 2] as number)) < 1e-6 &&
    Math.abs((pts[1] as number) - (pts[pts.length - 1] as number)) < 1e-6
  )
    pts.length -= 2;
  if (pts.length < 6 || pts.length > MAX_CORNERS * 2) return null;
  let twice = 0;
  const n = pts.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    twice +=
      (pts[2 * i] as number) * (pts[2 * j + 1] as number) -
      (pts[2 * j] as number) * (pts[2 * i + 1] as number);
  }
  if (!twice) return null;
  pts.push(pts[0] as number, pts[1] as number);
  return {
    fill: index,
    pts,
    x0: fill.x0,
    y0: fill.y0,
    x1: fill.x1,
    y1: fill.y1,
    signed: twice / 2,
  };
}

/** Whether a point lies inside a closed ring, by the even-odd rule. */
function within(ring: readonly number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0; i + 3 < ring.length; i += 2) {
    const ax = ring[i] as number;
    const ay = ring[i + 1] as number;
    const bx = ring[i + 2] as number;
    const by = ring[i + 3] as number;
    if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay))
      inside = !inside;
  }
  return inside;
}

/** Whether a ring is at least `side` points across and holds that square. */
function roomSized(ring: Ring, side: number): boolean {
  return (
    Math.min(ring.x1 - ring.x0, ring.y1 - ring.y0) >= side &&
    Math.abs(ring.signed) >= side * side
  );
}

/** Whether every corner of `inner` lies inside `outer`. */
function holds(outer: Ring, inner: Ring): boolean {
  if (
    inner.x0 <= outer.x0 ||
    inner.y0 <= outer.y0 ||
    inner.x1 >= outer.x1 ||
    inner.y1 >= outer.y1
  )
    return false;
  for (let i = 0; i + 3 < inner.pts.length; i += 2)
    if (!within(outer.pts, inner.pts[i] as number, inner.pts[i + 1] as number))
      return false;
  return true;
}

/** Whether two rings overlap: a corner of either lies inside the other. */
function overlaps(a: Ring, b: Ring): boolean {
  for (let i = 0; i + 3 < a.pts.length; i += 2)
    if (within(b.pts, a.pts[i] as number, a.pts[i + 1] as number)) return true;
  for (let i = 0; i + 3 < b.pts.length; i += 2)
    if (within(a.pts, b.pts[i] as number, b.pts[i + 1] as number)) return true;
  return false;
}

/** Each pair of rings whose boxes overlap, found by a sweep across x. */
function besides(rings: readonly Ring[], visit: (a: Ring, b: Ring) => void) {
  const sorted = [...rings].sort((a, b) => a.x0 - b.x0);
  let pairs = 0;
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i] as Ring;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j] as Ring;
      if (b.x0 > a.x1) break;
      if (++pairs > MAX_TESTS) return;
      if (b.y0 <= a.y1 && b.y1 >= a.y0) visit(a, b);
    }
  }
}

/**
 * How far a ray from (x, y) along (ux, uy) runs before it meets a side of a
 * closed ring: Infinity when it meets none within `reach`.
 */
function hit(
  ring: readonly number[],
  x: number,
  y: number,
  ux: number,
  uy: number,
  reach: number,
): number {
  let best = Infinity;
  for (let i = 0; i + 3 < ring.length; i += 2) {
    const ax = ring[i] as number;
    const ay = ring[i + 1] as number;
    const ex = (ring[i + 2] as number) - ax;
    const ey = (ring[i + 3] as number) - ay;
    const denom = ux * ey - uy * ex;
    if (Math.abs(denom) < 1e-12) continue;
    const px = ax - x;
    const py = ay - y;
    const t = (px * ey - py * ex) / denom;
    const s = (px * uy - py * ux) / denom;
    if (t > 1e-9 && t <= reach && t < best && s >= 0 && s <= 1) best = t;
  }
  return best;
}

/**
 * The wall's thickness along a room's sides, weighed by length, when the
 * wall across every side, outward from the room to the next face, is
 * between `min` and `max` thick: null otherwise. Each side is measured at
 * its middle, and near its ends when it is long.
 */
function sideWidth(
  room: Ring,
  faces: readonly Ring[],
  min: number,
  max: number,
): { width: number; length: number } | null {
  let weight = 0;
  let sum = 0;
  let perimeter = 0;
  const p = room.pts;
  // Out of the room: to the right of each side when the ring runs with a
  // positive area, to the left otherwise.
  const out = Math.sign(room.signed);
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ax = p[i] as number;
    const ay = p[i + 1] as number;
    const bx = p[i + 2] as number;
    const by = p[i + 3] as number;
    const length = Math.hypot(bx - ax, by - ay);
    if (!length) continue;
    perimeter += length;
    const ux = (out * (by - ay)) / length;
    const uy = (out * -(bx - ax)) / length;
    // Away from the corners, where a ray may meet the side across the
    // corner rather than the one across the wall.
    const at = length > 4 * max ? [0.25, 0.5, 0.75] : [0.5];
    for (const t of at) {
      const x = ax + t * (bx - ax);
      const y = ay + t * (by - ay);
      let d = Infinity;
      for (const face of faces)
        if (face !== room) d = Math.min(d, hit(face.pts, x, y, ux, uy, max));
      if (!(d >= min * SLACK && d <= max)) return null;
      sum += (d * length) / at.length;
      weight += length / at.length;
    }
  }
  if (!weight) return null;
  return { width: sum / weight, length: perimeter };
}

/**
 * The knock-out walls among a sheet's fills, in the order the outer shapes
 * were drawn. Walls are between `minWidth` and `maxWidth` thick, in sheet
 * points, and each holds a room at least `minRoom` points across. Fills are
 * in paint order: a pale shape covers only a shape drawn before it.
 */
export function knockoutWalls(
  fills: readonly Fill[],
  minWidth: number,
  maxWidth: number,
  minRoom = 0,
): KnockoutWall[] {
  if (!(minWidth > 0) || !(maxWidth >= minWidth)) return [];
  // A room is at least a wall's thickness across, inside walls round it.
  const smallest = 2 * minWidth;
  const big = (f: Fill) =>
    f.x1 - f.x0 >= smallest + 2 * minWidth &&
    f.y1 - f.y0 >= smallest + 2 * minWidth;
  // The outer shapes: coloured fills large enough to hold a room. A path of
  // several rings keeps its holes with it.
  const outers: Array<{ ring: Ring; holes: Ring[] }> = [];
  const pales: Ring[] = [];
  for (let i = 0; i < fills.length; i++) {
    const f = fills[i] as Fill;
    if (f.joined) continue;
    let end = i + 1;
    while (end < fills.length && (fills[end] as Fill).joined) end++;
    if (isPale(f.color)) {
      for (let k = i; k < end; k++) {
        const g = fills[k] as Fill;
        if (g.x1 - g.x0 < smallest || g.y1 - g.y0 < smallest) continue;
        const ring = ringOf(g, k);
        if (ring) pales.push(ring);
      }
      continue;
    }
    if (!isGrey(f.color)) continue;
    const rings: Ring[] = [];
    for (let k = i; k < end; k++) {
      const g = fills[k] as Fill;
      // Too small to be a wall round a room or a room: hatching, glyphs.
      if (g.x1 - g.x0 < smallest || g.y1 - g.y0 < smallest) continue;
      const ring = ringOf(g, k);
      if (ring) rings.push(ring);
    }
    // A ring inside another of its own path is a hole by the even-odd rule,
    // and by the non-zero rule when wound the other way. A hole is no outer
    // shape.
    const holesOf = new Map<Ring, Ring[]>();
    const holes = new Set<Ring>();
    besides(rings, (a, b) => {
      for (const [o, h] of [
        [a, b],
        [b, a],
      ] as const)
        if (
          (f.evenOdd || Math.sign(o.signed) !== Math.sign(h.signed)) &&
          holds(o, h)
        ) {
          const list = holesOf.get(o);
          if (list) list.push(h);
          else holesOf.set(o, [h]);
          holes.add(h);
        }
    });
    for (const ring of rings)
      if (big(fills[ring.fill] as Fill) && !holes.has(ring))
        outers.push({ ring, holes: holesOf.get(ring) ?? [] });
  }
  if (!outers.length) return [];
  // Each pale shape covers the latest coloured shape drawn before it that
  // holds it. The outer shapes are found through a grid of their boxes.
  let gx0 = Infinity;
  let gy0 = Infinity;
  let gx1 = -Infinity;
  let gy1 = -Infinity;
  for (const { ring } of outers) {
    gx0 = Math.min(gx0, ring.x0);
    gy0 = Math.min(gy0, ring.y0);
    gx1 = Math.max(gx1, ring.x1);
    gy1 = Math.max(gy1, ring.y1);
  }
  let side = GRID;
  const spans = (n: number) => {
    let total = 0;
    for (const { ring } of outers) {
      const [i0, j0, i1, j1] = cellsOf(ring, n);
      total += (i1 - i0 + 1) * (j1 - j0 + 1);
    }
    return total;
  };
  const cellsOf = (r: Ring, n: number): [number, number, number, number] => {
    const cx = (gx1 - gx0) / n || 1;
    const cy = (gy1 - gy0) / n || 1;
    const clamp = (v: number) => Math.max(0, Math.min(n - 1, v));
    return [
      clamp(Math.floor((r.x0 - gx0) / cx)),
      clamp(Math.floor((r.y0 - gy0) / cy)),
      clamp(Math.floor((r.x1 - gx0) / cx)),
      clamp(Math.floor((r.y1 - gy0) / cy)),
    ];
  };
  while (side > 1 && spans(side) > MAX_CELLS) side = Math.floor(side / 2);
  const grid = new Map<number, number[]>();
  outers.forEach(({ ring }, o) => {
    const [i0, j0, i1, j1] = cellsOf(ring, side);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const list = grid.get(j * side + i);
        if (list) list.push(o);
        else grid.set(j * side + i, [o]);
      }
  });
  const claimed = new Map<number, Ring[]>();
  let tests = 0;
  for (const pale of pales) {
    const [i, j] = cellsOf(pale, side);
    let owner = -1;
    for (const o of grid.get(j * side + i) ?? []) {
      const { ring } = outers[o] as { ring: Ring };
      if (ring.fill >= pale.fill) break;
      if (++tests > MAX_TESTS) break;
      if (holds(ring, pale)) owner = o;
    }
    if (owner < 0) continue;
    const list = claimed.get(owner);
    if (list) list.push(pale);
    else claimed.set(owner, [pale]);
  }
  const walls: KnockoutWall[] = [];
  for (let o = 0; o < outers.length; o++) {
    const { ring, holes } = outers[o] as { ring: Ring; holes: Ring[] };
    const candidates = [...holes, ...(claimed.get(o) ?? [])];
    if (!candidates.length) continue;
    // A pale shape inside another pale shape is a mask in the room, such as
    // one behind a label, not a room. Rooms do not overlap: pale shapes that
    // do are masks or tints, not rooms.
    const masks = new Set<Ring>();
    const crossing = new Set<Ring>();
    besides(candidates, (c, d) => {
      if (holds(d, c)) masks.add(c);
      else if (holds(c, d)) masks.add(d);
    });
    const left = candidates.filter((c) => !masks.has(c));
    besides(left, (c, d) => {
      if (overlaps(c, d)) {
        crossing.add(c);
        crossing.add(d);
      }
    });
    const rooms = left.filter((c) => !crossing.has(c));
    const faces = [ring, ...rooms];
    const kept: Ring[] = [];
    let weight = 0;
    let sum = 0;
    for (const room of rooms) {
      const side = sideWidth(room, faces, minWidth, maxWidth);
      if (!side) continue;
      kept.push(room);
      sum += side.width * side.length;
      weight += side.length;
    }
    if (!kept.some((k) => roomSized(k, minRoom))) continue;
    const outer = fills[ring.fill] as Fill;
    walls.push({
      layer: outer.layer,
      color: outer.color,
      outer: ring.pts,
      rooms: kept.map((k) => k.pts),
      width: sum / weight,
      length: weight,
      fills: [ring.fill, ...kept.map((k) => k.fill)],
    });
  }
  return walls;
}
