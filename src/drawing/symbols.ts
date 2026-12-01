// Symbols (valves, drains, hose reels) are small groups of strokes and fills
// that sit close together. Grouping what touches, then counting groups of the
// same shape, size and make-up, gives a count per kind of symbol.

import { type Fill, isPale, type Stroke } from './model.ts';

export interface SymbolGroup {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /**
   * The sides of the smallest rectangle round the group at any turn, longer
   * first, in points: a symbol turned a few degrees keeps its size.
   */
  long: number;
  short: number;
  /** Strokes and fills in the group. */
  parts: number;
  /** Only pale fills, such as a mask behind a label: never a chamber. */
  mask: boolean;
  /**
   * The outline and any mark inside it or round it, such as "circle",
   * "circle with cross", "hatched circle", "octagon", "star" or "circle with
   * rays". A turn keeps the same name.
   */
  shape: string;
}

export interface SymbolOptions {
  /** Pieces this close belong to one symbol, in points. */
  join: number;
  /** A piece larger than this is a line, not part of a symbol, in points. */
  maxPiece: number;
  /**
   * A group larger than this is symbols joined by the lines between them,
   * such as sprinkler heads on their pipe's outline, in points. It is split:
   * its straight pieces longer than `line` are left out, and the rest is
   * grouped again. Default: no split.
   */
  maxSymbol?: number;
  /** A straight piece longer than this is a line in a split, in points. */
  line?: number;
}

interface Piece {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  stroke: Stroke | null;
  fill: Fill | null;
}

export function groupSymbols(
  strokes: readonly Stroke[],
  fills: readonly Fill[],
  options: SymbolOptions,
): SymbolGroup[] {
  const boxes: Piece[] = [];
  const add = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    stroke: Stroke | null,
    fill: Fill | null,
  ) => {
    // A turned fill is as large as its own box, not the box square to it.
    const turned = fill?.turned;
    const side = turned
      ? Math.max(
          Math.hypot(
            (turned[2] as number) - (turned[0] as number),
            (turned[3] as number) - (turned[1] as number),
          ),
          Math.hypot(
            (turned[4] as number) - (turned[2] as number),
            (turned[5] as number) - (turned[3] as number),
          ),
        )
      : Math.max(x1 - x0, y1 - y0);
    if (side > options.maxPiece) return;
    boxes.push({ x0, y0, x1, y1, stroke, fill });
  };
  for (const stroke of strokes) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const p = stroke.pts;
    for (let i = 0; i < p.length; i += 2) {
      const x = p[i] as number;
      const y = p[i + 1] as number;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    add(x0, y0, x1, y1, stroke, null);
  }
  for (const f of fills) add(f.x0, f.y0, f.x1, f.y1, null, f);
  const out: SymbolGroup[] = [];
  const maxSymbol = options.maxSymbol ?? Infinity;
  const line = options.line ?? Infinity;
  for (const group of joined(boxes, options.join)) {
    const big =
      group.x1 - group.x0 > maxSymbol || group.y1 - group.y0 > maxSymbol;
    if (!big) {
      out.push(named(group));
      continue;
    }
    // Symbols on a line drawn in their own style touch it, and through it
    // each other: leave out the straight pieces that make up long lines and
    // group again.
    const lines = linePieces(group.pieces, line, options.join);
    if (!lines.size) {
      out.push(named(group));
      continue;
    }
    const kept = group.pieces.filter((p) => !lines.has(p));
    // What is left of the line itself, bits of straight stroke or of its
    // hatching, is no symbol: a symbol there is longer than the join, and is
    // wide too, or has a bend, a fill, or chords that turn.
    for (const part of withDetachedRays(
      joined(kept, options.join * SPLIT_JOIN),
      options.join,
    )) {
      const long = Math.max(part.x1 - part.x0, part.y1 - part.y0);
      const short = Math.min(part.x1 - part.x0, part.y1 - part.y0);
      if (
        long > options.join &&
        (short >= options.join / 2 || symbolLike(part.pieces))
      )
        out.push(named(part));
    }
  }
  return out;
}

/**
 * In a split, pieces join at this share of the join: symbols set close along
 * a line, such as a head beside a coupling, stay apart.
 */
const SPLIT_JOIN = 1 / 10;

/** A detached ray is at most this share of its ring's width. */
const RAY_PART = 0.5;
/** A detached ray lies within this many ring radii of the ring's middle. */
const RAY_RANGE = 2;

/**
 * A head drawn as a ring with its rays apart from it, such as small triangles
 * round a disc, falls into pieces when it is split from its pipe. Small parts
 * within the join of a larger one and round it in three directions or more
 * are its rays, and join it again. One small part beside it, such as a
 * coupling, stays apart.
 */
function withDetachedRays(parts: Joined[], join: number): Joined[] {
  if (parts.length < 4) return parts;
  const span = (p: Joined) => Math.max(p.x1 - p.x0, p.y1 - p.y0);
  const order = [...parts].sort((a, b) => span(b) - span(a));
  const cell = Math.max(join * 4, 1);
  const grid = new Map<string, Joined[]>();
  for (const p of parts) {
    const k = `${Math.floor((p.x0 + p.x1) / 2 / cell)},${Math.floor((p.y0 + p.y1) / 2 / cell)}`;
    const list = grid.get(k);
    if (list) list.push(p);
    else grid.set(k, [p]);
  }
  const taken = new Set<Joined>();
  for (const ring of order) {
    if (taken.has(ring)) continue;
    const s = span(ring);
    const r = s / 2;
    if (!(r > 0)) continue;
    const cx = (ring.x0 + ring.x1) / 2;
    const cy = (ring.y0 + ring.y1) / 2;
    const near: Joined[] = [];
    const reach = Math.ceil((r * RAY_RANGE + join) / cell);
    const gx = Math.floor(cx / cell);
    const gy = Math.floor(cy / cell);
    for (let dx = -reach; dx <= reach; dx++)
      for (let dy = -reach; dy <= reach; dy++)
        for (const q of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
          if (q === ring || taken.has(q) || span(q) > s * RAY_PART) continue;
          const qx = (q.x0 + q.x1) / 2;
          const qy = (q.y0 + q.y1) / 2;
          if (Math.hypot(qx - cx, qy - cy) > r * RAY_RANGE) continue;
          const gap = Math.max(
            q.x0 - ring.x1,
            ring.x0 - q.x1,
            q.y0 - ring.y1,
            ring.y0 - q.y1,
            0,
          );
          if (gap <= join) near.push(q);
        }
    if (near.length < 3) continue;
    const angles = near
      .map((q) => Math.atan2((q.y0 + q.y1) / 2 - cy, (q.x0 + q.x1) / 2 - cx))
      .sort((a, b) => a - b);
    let directions = 0;
    for (let i = 0; i < angles.length; i++) {
      const a = angles[i] as number;
      const b =
        i + 1 < angles.length
          ? (angles[i + 1] as number)
          : (angles[0] as number) + 2 * Math.PI;
      if (b - a > RAY_GAP) directions++;
    }
    if (directions < 3) continue;
    for (const q of near) {
      taken.add(q);
      ring.x0 = Math.min(ring.x0, q.x0);
      ring.y0 = Math.min(ring.y0, q.y0);
      ring.x1 = Math.max(ring.x1, q.x1);
      ring.y1 = Math.max(ring.y1, q.y1);
      ring.pieces.push(...q.pieces);
    }
  }
  return parts.filter((p) => !taken.has(p));
}

interface Joined {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  pieces: Piece[];
}

/** Pieces grouped with every piece within `join` of them, box to box. */
function joined(pieces: readonly Piece[], join: number): Joined[] {
  const boxes = [...pieces].sort((a, b) => a.x0 - b.x0);
  const parent = boxes.map((_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] as number;
    while (parent[i] !== r) {
      const next = parent[i] as number;
      parent[i] = r;
      i = next;
    }
    return r;
  };
  // A filled disc is a symbol of its own, such as a riser at a pipe's end:
  // it takes what lies on it, and nothing beside it, such as the bend's fill.
  // A disc in the middle of a ring is that symbol's dot, and joins as any
  // piece does.
  const claimed = new Array<boolean>(boxes.length).fill(false);
  let widest = 0;
  for (const b of boxes) widest = Math.max(widest, b.x1 - b.x0);
  boxes.forEach((disc, i) => {
    if (!roundFill(disc) || inRing(disc, boxes, widest)) return;
    claimed[i] = true;
    // What lies on the disc starts at or right of its left side.
    for (let j = firstFrom(boxes, disc.x0 - ROUNDING); j < boxes.length; j++) {
      const b = boxes[j] as Piece;
      if (b.x0 > disc.x1 + ROUNDING) break;
      if (j === i || !within(b, disc)) continue;
      claimed[j] = true;
      const ra = find(i);
      const rb = find(j);
      if (ra !== rb) parent[rb] = ra;
    }
  });
  for (let i = 0; i < boxes.length; i++) {
    if (claimed[i]) continue;
    const a = boxes[i] as Piece;
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j] as Piece;
      if (b.x0 > a.x1 + join) break;
      if (claimed[j]) continue;
      if (b.y0 > a.y1 + join || b.y1 < a.y0 - join) continue;
      const ra = find(i);
      const rb = find(j);
      if (ra !== rb) parent[ra] = rb;
    }
  }
  const groups = new Map<number, Joined>();
  boxes.forEach((box, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (!g)
      groups.set(r, {
        x0: box.x0,
        y0: box.y0,
        x1: box.x1,
        y1: box.y1,
        pieces: [box],
      });
    else {
      g.x0 = Math.min(g.x0, box.x0);
      g.y0 = Math.min(g.y0, box.y0);
      g.x1 = Math.max(g.x1, box.x1);
      g.y1 = Math.max(g.y1, box.y1);
      g.pieces.push(box);
    }
  });
  return [...groups.values()];
}

/** The first of the boxes, sorted by their left side, that starts at or right of `x`. */
function firstFrom(boxes: readonly Piece[], x: number): number {
  let lo = 0;
  let hi = boxes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((boxes[mid] as Piece).x0 < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Directions round the middle a ring is checked in. */
const RING_BINS = 12;

/** A ring round a disc lies within this many of its radii from its middle. */
const RING_REACH = 2;
/** Strokes round a disc on at least this share of the way round are a ring. */
const RING_ROUND = 0.75;

/**
 * A disc with strokes round it on every side, a little out from its edge, as
 * a head's disc inside its outline is: part of that symbol, not one apart.
 */
function inRing(disc: Piece, boxes: readonly Piece[], widest: number): boolean {
  const cx = (disc.x0 + disc.x1) / 2;
  const cy = (disc.y0 + disc.y1) / 2;
  const r = Math.max(disc.x1 - disc.x0, disc.y1 - disc.y0) / 2;
  const reach = r * RING_REACH;
  const bins = new Set<number>();
  const BINS = RING_BINS;
  // Boxes are sorted by their left side: start where one can reach the disc.
  for (let j = firstFrom(boxes, cx - reach - widest); j < boxes.length; j++) {
    const b = boxes[j] as Piece;
    if (b.x0 > cx + reach) break;
    if (!b.stroke || b.x1 < cx - reach) continue;
    if (b.y0 > cy + reach || b.y1 < cy - reach) continue;
    for (const p of samplesAlong(b.stroke.pts, Math.max(r / 4, 0.05))) {
      const d = Math.hypot(p.x - cx, p.y - cy);
      if (d <= r + ROUNDING || d > reach) continue;
      const a = Math.atan2(p.y - cy, p.x - cx) + Math.PI;
      bins.add(Math.min(BINS - 1, Math.floor((a / (2 * Math.PI)) * BINS)));
    }
    if (bins.size >= RING_ROUND * BINS) return true;
  }
  return false;
}

/** A filled disc: as tall as wide, filling about a circle's share of its box. */
function roundFill(p: Piece): boolean {
  const f = p.fill;
  if (!f) return false;
  const w = f.x1 - f.x0;
  const h = f.y1 - f.y0;
  if (!(w > 0) || !(h > 0)) return false;
  const share = f.area / (w * h);
  return (
    Math.min(w, h) / Math.max(w, h) >= 0.85 && share >= 0.6 && share < 0.92
  );
}

/** Piece `a` lies on piece `b`: inside its box, give or take a rounding. */
const within = (a: Piece, b: Piece): boolean =>
  a.x0 >= b.x0 - ROUNDING &&
  a.y0 >= b.y0 - ROUNDING &&
  a.x1 <= b.x1 + ROUNDING &&
  a.y1 <= b.y1 + ROUNDING;

/** Coordinates within this many points are the same, as a plot rounds them. */
const ROUNDING = 0.5;

function named(g: Joined): SymbolGroup {
  const strokes: Stroke[] = [];
  const fills: Fill[] = [];
  for (const p of g.pieces) {
    if (p.stroke) strokes.push(p.stroke);
    if (p.fill) fills.push(p.fill);
  }
  const corners: Pt[] = pointsOf(strokes);
  for (const f of fills) corners.push(...fillCorners(f));
  const [long, short] = smallestBox(hullOf(corners), g);
  return {
    x0: g.x0,
    y0: g.y0,
    x1: g.x1,
    y1: g.y1,
    long,
    short,
    // A fill drawn twice in one place is one part.
    parts: strokes.length + distinctFills(fills).length,
    shape: symbolShape(strokes, fills),
    mask: !strokes.length && fills.every((f) => isPale(f.color)),
  };
}

/**
 * The sides of the smallest rectangle round a hull, longer first: one of its
 * sides lies along an edge of the hull. The box's own sides when that is as
 * small, so a symbol drawn square to the sheet keeps its box.
 */
function smallestBox(
  hull: readonly Pt[],
  box: { x0: number; y0: number; x1: number; y1: number },
): [number, number] {
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  let best: [number, number] = [Math.max(w, h), Math.min(w, h)];
  let area = w * h;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i] as Pt;
    const b = hull[(i + 1) % hull.length] as Pt;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(len > 0)) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    let lo = Infinity;
    let hi = -Infinity;
    let across = 0;
    for (const p of hull) {
      const along = (p.x - a.x) * ux + (p.y - a.y) * uy;
      const off = Math.abs((p.x - a.x) * uy - (p.y - a.y) * ux);
      if (along < lo) lo = along;
      if (along > hi) hi = along;
      if (off > across) across = off;
    }
    const sides: [number, number] = [hi - lo, across];
    // Smaller by more than rounding: a box square to the sheet wins a tie.
    if (sides[0] * sides[1] < area * 0.97) {
      area = sides[0] * sides[1];
      best = [Math.max(...sides), Math.min(...sides)];
    }
  }
  return best;
}

/** Straight pieces in at least this many directions draw a curve. */
const TURNS = 3;

/** Pieces with a bend, a fill, or straight pieces that turn round. */
function symbolLike(pieces: readonly Piece[]): boolean {
  const directions = new Set<number>();
  for (const p of pieces) {
    if (p.fill) return true;
    if (!p.stroke) continue;
    const seg = straightOf(p.stroke);
    if (!seg) return true;
    directions.add(Math.round(undirected(seg.a, seg.b) / (Math.PI / 12)) % 12);
    if (directions.size >= TURNS) return true;
  }
  return false;
}

/** Lines within this angle, in radians, and this far apart, in points, are one. */
const SAME_ANGLE = 0.02;
const SAME_OFFSET = 0.3;

/**
 * The straight pieces that lie on one line with others, end to end within
 * `join`, for more than `length` in all: a line drawn in pieces, such as a
 * pipe's outline, and not part of a symbol.
 */
function linePieces(
  pieces: readonly Piece[],
  length: number,
  join: number,
): Set<Piece> {
  const straight: Array<{
    piece: Piece;
    angle: number;
    offset: number;
    from: number;
    to: number;
  }> = [];
  for (const piece of pieces) {
    const seg = piece.stroke ? straightOf(piece.stroke) : null;
    if (!seg) continue;
    const angle = undirected(seg.a, seg.b);
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const a = seg.a.x * ux + seg.a.y * uy;
    const b = seg.b.x * ux + seg.b.y * uy;
    straight.push({
      piece,
      angle,
      offset: seg.a.y * ux - seg.a.x * uy,
      from: Math.min(a, b),
      to: Math.max(a, b),
    });
  }
  // Pieces of one line: sorted by direction and place across it, a line's
  // pieces sit side by side in the list.
  straight.sort((p, q) => p.angle - q.angle || p.offset - q.offset);
  const out = new Set<Piece>();
  const taken = new Array<boolean>(straight.length).fill(false);
  for (let i = 0; i < straight.length; i++) {
    if (taken[i]) continue;
    const head = straight[i] as (typeof straight)[number];
    const same: number[] = [i];
    for (let j = i + 1; j < straight.length; j++) {
      const q = straight[j] as (typeof straight)[number];
      if (q.angle - head.angle > SAME_ANGLE) break;
      if (!taken[j] && Math.abs(q.offset - head.offset) <= SAME_OFFSET)
        same.push(j);
    }
    for (const k of same) taken[k] = true;
    // Along the line, pieces within `join` end to end are one stretch.
    const sorted = same
      .map((k) => straight[k] as (typeof straight)[number])
      .sort((p, q) => p.from - q.from);
    let start = 0;
    let end = -Infinity;
    let stretch: Piece[] = [];
    const close = () => {
      if (end - start > length) for (const p of stretch) out.add(p);
    };
    for (const p of sorted) {
      if (p.from > end + join) {
        close();
        start = p.from;
        end = p.to;
        stretch = [p.piece];
      } else {
        end = Math.max(end, p.to);
        stretch.push(p.piece);
      }
    }
    close();
  }
  return out;
}

/** A stroke's ends when it runs straight from end to end, else null. */
function straightOf(stroke: Stroke): Seg | null {
  const p = stroke.pts;
  const n = p.length;
  if (n < 4) return null;
  const a = { x: p[0] as number, y: p[1] as number };
  const b = { x: p[n - 2] as number, y: p[n - 1] as number };
  const span = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(span > 0)) return null;
  for (let i = 2; i < n - 2; i += 2) {
    const off =
      Math.abs(
        ((p[i] as number) - a.x) * (b.y - a.y) -
          ((p[i + 1] as number) - a.y) * (b.x - a.x),
      ) / span;
    if (off > Math.max(0.2, span * 0.01)) return null;
  }
  return { a, b };
}

interface Pt {
  x: number;
  y: number;
}

interface Seg {
  a: Pt;
  b: Pt;
}

/**
 * Roundness of a ring, from 0 to 1. A circle flattened into chords stays above
 * this. A square is near 0.79 and a regular octagon near 0.95, below it.
 */
const CIRCLE_ROUNDNESS = 0.96;
/** How far a corner may sit from a right angle and still be one. */
const RIGHT_ANGLE = 0.35;
/** Sides within this factor of each other belong to a square, not a rectangle. */
const EQUAL_SIDES = 1.18;
/** This much of the outer rim has to be ink before that rim is the outline. */
const OUTLINE_COVER = 0.72;
/** Parallel lines, at least this many and spread across the symbol, are hatching. */
const HATCH_LINES = 3;

/** The outline, and the mark drawn inside it. Rotation does not change the name. */
function symbolShape(
  strokes: readonly Stroke[],
  fills: readonly Fill[],
): string {
  if (!strokes.length) return fillOnly(fills);
  const points = pointsOf(strokes);
  const hull = hullOf(points);
  if (hull.length < 2) return 'mark';
  const box = bounds(points);
  const span = Math.max(box.w, box.h);
  if (!(span > 0)) return 'mark';
  const segs = segmentsOf(strokes);
  const tol = Math.max(1.2, span * 0.08);
  const drawn = hullCovered(hull, segs, tol);
  const interior = strokes.filter((s) => !onRim(s, hull, tol));
  const marks = longMarks(interior, box);
  const hatched = isHatch(marks, span);
  const through = directionsThrough(marks, box);
  // Arms out from a ring or a disc, as a sprinkler head is drawn. Arms close
  // round the ring can cover its hull, so this comes before the outline.
  const rayed = withRays(strokes, fills, span);
  if (rayed) return rayed;
  if (drawn < OUTLINE_COVER) {
    if (starOutline(strokes)) return 'star';
    if (hatched) return 'hatch';
    if (through >= 3) return 'star';
    if (through === 2) return 'cross';
    if (marks.length === 1) return 'line';
    return 'mark';
  }
  const outline = outlineOf(hull);
  if (hatched) return `hatched ${outline}`;
  if (through >= 3) return `${outline} with star`;
  if (through === 2) return `${outline} with cross`;
  const filled = fillMark(fills, box);
  if (filled === 'filled') return `filled ${outline}`;
  if (filled === 'dot' || smallRing(interior, span))
    return `${outline} with dot`;
  if (marks.length === 1 && throughCenter(marks[0] as Seg, box))
    return `${outline} with line`;
  return outline;
}

/** A fill with no stroke: a circle's area is about 0.79 of its box, a square's is 1. */
/** Fills less any drawn twice in one place, as some plots do. */
function distinctFills(all: readonly Fill[]): Fill[] {
  return all.filter(
    (f, i) =>
      !all
        .slice(0, i)
        .some(
          (g) =>
            Math.abs(g.x0 - f.x0) <= ROUNDING &&
            Math.abs(g.y0 - f.y0) <= ROUNDING &&
            Math.abs(g.x1 - f.x1) <= ROUNDING &&
            Math.abs(g.y1 - f.y1) <= ROUNDING &&
            Math.abs(g.area - f.area) <= 0.05 * f.area,
        ),
  );
}

/**
 * Fills less those that lie on a larger one, such as the inner disc of a
 * ring drawn as a disc over a disc: the ink they cover is counted once.
 */
function outerFills(all: readonly Fill[]): Fill[] {
  const fills = distinctFills(all);
  return fills.filter(
    (f) =>
      !fills.some(
        (g) => g !== f && g.area >= f.area && within(pieceOf(f), pieceOf(g)),
      ),
  );
}

const pieceOf = (f: Fill): Piece => ({
  x0: f.x0,
  y0: f.y0,
  x1: f.x1,
  y1: f.y1,
  stroke: null,
  fill: f,
});

function fillOnly(all: readonly Fill[]): string {
  const fills = outerFills(all);
  if (!fills.length) return 'mark';
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let area = 0;
  const corners: Pt[] = [];
  for (const f of fills) {
    if (f.x0 < x0) x0 = f.x0;
    if (f.y0 < y0) y0 = f.y0;
    if (f.x1 > x1) x1 = f.x1;
    if (f.y1 > y1) y1 = f.y1;
    area += f.area;
    corners.push(...fillCorners(f));
  }
  if (!(x1 > x0) || !(y1 > y0)) return 'mark';
  // The smallest box at any turn, so a turned pit is still a rectangle.
  const [long, short] = smallestBox(hullOf(corners), { x0, y0, x1, y1 });
  if (!(long > 0) || !(short > 0)) return 'mark';
  const ratio = area / (long * short);
  const aspect = short / long;
  if (aspect >= 0.85 && ratio >= 0.6 && ratio < 0.92) return 'filled circle';
  if (aspect >= 0.85 && ratio >= 0.92) return 'filled square';
  if (ratio >= 0.8) return 'filled rectangle';
  return 'filled mark';
}

/** A fill's corners: those of its turned box when it has one, else its box's. */
function fillCorners(f: Fill): Pt[] {
  if (f.turned?.length === 8) return vertices(f.turned);
  return [
    { x: f.x0, y: f.y0 },
    { x: f.x1, y: f.y0 },
    { x: f.x1, y: f.y1 },
    { x: f.x0, y: f.y1 },
  ];
}

/** A turned box is kept when it is at most this share of the square box's area. */
const TURNED_SMALLER = 0.97;

/** A fill outline with more points than this keeps only its square box. */
const TURNED_MOST_POINTS = 4000;

/**
 * The corners of the smallest box round an outline (x0, y0, x1, y1, ...),
 * when that box is turned and clearly smaller than the box square to the
 * sheet; else null. A shape drawn square to the sheet, or round, gets null.
 */
export function turnedCorners(pts: readonly number[]): number[] | null {
  if (pts.length < 8 || pts.length > TURNED_MOST_POINTS) return null;
  const hull = hullOf(vertices(pts));
  if (hull.length < 3) return null;
  const box = bounds(hull);
  const square = box.w * box.h;
  if (!(square > 0)) return null;
  let best: number[] | null = null;
  let area = square * TURNED_SMALLER;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i] as Pt;
    const b = hull[(i + 1) % hull.length] as Pt;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(len > 0)) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    let lo = Infinity;
    let hi = -Infinity;
    let across = 0;
    for (const p of hull) {
      const along = (p.x - a.x) * ux + (p.y - a.y) * uy;
      // The hull lies on one side of each of its edges.
      const off = (p.x - a.x) * -uy + (p.y - a.y) * ux;
      if (along < lo) lo = along;
      if (along > hi) hi = along;
      if (Math.abs(off) > Math.abs(across)) across = off;
    }
    if ((hi - lo) * Math.abs(across) >= area) continue;
    area = (hi - lo) * Math.abs(across);
    const nx = -uy * across;
    const ny = ux * across;
    const p0 = { x: a.x + ux * lo, y: a.y + uy * lo };
    const p1 = { x: a.x + ux * hi, y: a.y + uy * hi };
    best = [p0.x, p0.y, p1.x, p1.y, p1.x + nx, p1.y + ny, p0.x + nx, p0.y + ny];
  }
  return best;
}

function fillMark(
  fills: readonly Fill[],
  box: { w: number; h: number },
): 'filled' | 'dot' | '' {
  if (!fills.length) return '';
  const area = outerFills(fills).reduce((sum, f) => sum + f.area, 0);
  const boxArea = box.w * box.h;
  if (boxArea > 0 && area >= 0.5 * boxArea) return 'filled';
  const span = Math.max(box.w, box.h);
  const small = fills.every(
    (f) => Math.max(f.x1 - f.x0, f.y1 - f.y0) <= 0.35 * span,
  );
  return small ? 'dot' : '';
}

function smallRing(strokes: readonly Stroke[], span: number): boolean {
  return strokes.some((s) => {
    const b = strokeBounds(s);
    const side = Math.max(b.w, b.h);
    if (!(side > 0) || side > 0.35 * span) return false;
    const p = s.pts;
    if (p.length < 6) return false;
    const gap = Math.hypot(
      (p[0] as number) - (p[p.length - 2] as number),
      (p[1] as number) - (p[p.length - 1] as number),
    );
    return gap <= Math.max(1, side * 0.15);
  });
}

function outlineOf(poly: Pt[]): string {
  if (poly.length < 3) return 'line';
  const box = bounds(poly);
  const aspect =
    box.w > 0 && box.h > 0
      ? Math.min(box.w, box.h) / Math.max(box.w, box.h)
      : 0;
  if (aspect < 0.35) return 'line';
  if (circularity(poly) >= CIRCLE_ROUNDNESS && aspect >= 0.82) return 'circle';
  if (poly.length === 3) return 'triangle';
  if (poly.length === 4 && rightAngles(poly))
    return equalSides(poly) ? 'square' : 'rectangle';
  const regular = REGULAR[poly.length];
  if (regular && equalSides(poly) && equalCorners(poly)) return regular;
  return 'polygon';
}

/** The names of regular outlines by their number of sides. */
const REGULAR: Readonly<Record<number, string>> = {
  5: 'pentagon',
  6: 'hexagon',
  8: 'octagon',
};

/** How far a regular outline's corner may turn from the others, in radians. */
const EQUAL_TURN = 0.2;

function equalCorners(poly: Pt[]): boolean {
  const turn = (2 * Math.PI) / poly.length;
  for (let i = 0; i < poly.length; i++) {
    const prev = poly[(i + poly.length - 1) % poly.length] as Pt;
    const next = poly[(i + 1) % poly.length] as Pt;
    if (Math.abs(corner(prev, poly[i] as Pt, next) - turn) > EQUAL_TURN)
      return false;
  }
  return true;
}

/**
 * The outline a ray starts from: a closed ring of strokes or a round fill,
 * centred on the symbol and at most this share of its width.
 */
const CORE_MAX = 0.8;
/** A core is at least this share of the symbol's width. */
const CORE_MIN = 0.25;
/** A ring smaller than this radius, in points, is a dot, not a core. */
const CORE_RADIUS = 1;
/** Ink beyond this many core radii is outside the core. */
const BEYOND = 1.15;
/** A ray reaches at least this many core radii from the middle. */
const RAY_REACH = 1.3;
/** Ink this far apart round the middle, in radians, is two rays. */
const RAY_GAP = Math.PI / 9;
/** Rays leave at least this share of the way round free. */
const RAY_FREE = 0.4;

interface Core {
  x: number;
  y: number;
  r: number;
  name: string;
  /** The pieces that draw it, left out of the rays. */
  strokes: Set<Stroke>;
  fills: Set<Fill>;
}

/**
 * "circle with rays", "filled circle with rays" or "octagon with rays": a
 * ring or a disc with three or more arms out from it, such as a sprinkler
 * head. Null when the symbol is no such shape. A line through the middle is
 * a cross, not two rays.
 */
function withRays(
  strokes: readonly Stroke[],
  fills: readonly Fill[],
  span: number,
): string | null {
  const cores = coresOf(strokes, fills, span);
  for (const core of cores) {
    const angles: number[] = [];
    let reach = 0;
    const take = (x: number, y: number) => {
      const d = Math.hypot(x - core.x, y - core.y);
      if (d <= core.r * BEYOND) return;
      angles.push(Math.atan2(y - core.y, x - core.x));
      if (d > reach) reach = d;
    };
    const centre = { x: core.x, y: core.y };
    for (const s of strokes) {
      if (core.strokes.has(s)) continue;
      const v = vertices(s.pts);
      let crosses = false;
      for (let i = 1; i < v.length && !crosses; i++)
        crosses =
          distToSeg(centre, v[i - 1] as Pt, v[i] as Pt) <= core.r * 0.15;
      if (crosses) continue;
      const samples = samplesAlong(s.pts, Math.max(core.r / 6, 0.05));
      if (concentric(samples, centre)) continue;
      for (const p of samples) take(p.x, p.y);
    }
    for (const f of fills)
      if (!core.fills.has(f)) take((f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2);
    if (angles.length < 3 || reach < core.r * RAY_REACH) continue;
    angles.sort((a, b) => a - b);
    let arms = 0;
    let free = 0;
    for (let i = 0; i < angles.length; i++) {
      const a = angles[i] as number;
      const b =
        i + 1 < angles.length
          ? (angles[i + 1] as number)
          : (angles[0] as number) + 2 * Math.PI;
      if (b - a > RAY_GAP) {
        arms++;
        free += b - a;
      }
    }
    if (arms >= 3 && free >= RAY_FREE * 2 * Math.PI)
      return `${core.name} with rays`;
  }
  return null;
}

/**
 * An arc round the middle at one distance, such as a second ring drawn in two
 * halves round the first: a ring, not a ray. It turns through at least a
 * quarter of the way round.
 */
function concentric(samples: readonly Pt[], centre: Pt): boolean {
  if (samples.length < 3) return false;
  let lo = Infinity;
  let hi = 0;
  for (const p of samples) {
    const d = Math.hypot(p.x - centre.x, p.y - centre.y);
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  if (!(hi > 0) || lo < hi * 0.85) return false;
  const first = samples[0] as Pt;
  const last = samples[samples.length - 1] as Pt;
  let turn = Math.abs(
    Math.atan2(last.y - centre.y, last.x - centre.x) -
      Math.atan2(first.y - centre.y, first.x - centre.x),
  );
  if (turn > Math.PI) turn = 2 * Math.PI - turn;
  return (
    turn >= Math.PI / 2 ||
    Math.hypot(last.x - first.x, last.y - first.y) < hi * 0.1
  );
}

/** Closed rings and round fills that could be a symbol's core, largest first. */
function coresOf(
  strokes: readonly Stroke[],
  fills: readonly Fill[],
  span: number,
): Core[] {
  const ink = pointsOf(strokes);
  for (const f of fills) ink.push({ x: f.x0, y: f.y0 }, { x: f.x1, y: f.y1 });
  const box = bounds(ink);
  const cx = box.cx;
  const cy = box.cy;
  const cores: Core[] = [];
  const fits = (x: number, y: number, r: number) =>
    r >= CORE_RADIUS &&
    2 * r >= span * CORE_MIN &&
    2 * r <= span * CORE_MAX &&
    Math.hypot(x - cx, y - cy) <= span * 0.25;
  for (const s of strokes) {
    const v = vertices(s.pts);
    if (v.length < 5) continue;
    const first = v[0] as Pt;
    const last = v[v.length - 1] as Pt;
    const b = bounds(v);
    if (
      Math.hypot(first.x - last.x, first.y - last.y) >
      Math.max(0.3, b.span * 0.08)
    )
      continue;
    const r = b.span / 2;
    if (!fits(b.cx, b.cy, r)) continue;
    const hull = hullOf(v);
    const name = outlineOf(hull);
    if (name === 'line' || name === 'polygon') continue;
    const onIt = fills.filter((f) => {
      const fx = (f.x0 + f.x1) / 2;
      const fy = (f.y0 + f.y1) / 2;
      return Math.hypot(fx - b.cx, fy - b.cy) <= r * BEYOND;
    });
    // Filled when the fills cover it, or a disc fills most of its middle.
    const filled =
      fillMark(onIt, b) === 'filled' ||
      onIt.some((f) => {
        const w = f.x1 - f.x0;
        const h = f.y1 - f.y0;
        return (
          Math.max(w, h) >= r &&
          Math.min(w, h) / Math.max(w, h) >= 0.85 &&
          f.area >= 0.6 * w * h
        );
      });
    cores.push({
      x: b.cx,
      y: b.cy,
      r,
      name: filled ? `filled ${name}` : name,
      strokes: new Set([s]),
      fills: new Set(onIt),
    });
  }
  for (const f of fills) {
    const w = f.x1 - f.x0;
    const h = f.y1 - f.y0;
    if (!(w > 0) || !(h > 0)) continue;
    const share = f.area / (w * h);
    if (Math.min(w, h) / Math.max(w, h) < 0.85 || share < 0.6 || share >= 0.92)
      continue;
    const x = (f.x0 + f.x1) / 2;
    const y = (f.y0 + f.y1) / 2;
    const r = Math.max(w, h) / 2;
    if (!fits(x, y, r)) continue;
    const onIt = new Set(fills.filter((g) => within(pieceOf(g), pieceOf(f))));
    // The ring drawn round a disc is part of the same core.
    const rims = new Set(
      strokes.filter((s) => {
        const b = bounds(vertices(s.pts));
        return (
          Math.hypot(b.cx - x, b.cy - y) <= r * 0.3 && b.span <= 2 * r * BEYOND
        );
      }),
    );
    cores.push({ x, y, r, name: 'filled circle', strokes: rims, fills: onIt });
  }
  // A ring drawn in arcs or chords round the middle, as one broken where a
  // pipe runs through it.
  const rings = new Map<
    number,
    { strokes: Set<Stroke>; bins: Set<number>; r: number; points: Pt[] }
  >();
  const centre = { x: cx, y: cy };
  const step = Math.max(span / 40, 0.05);
  for (const s of strokes) {
    const samples = samplesAlong(s.pts, step);
    if (samples.length < 2) continue;
    let lo = Infinity;
    let hi = 0;
    for (const p of samples) {
      const d = Math.hypot(p.x - cx, p.y - cy);
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    if (!(hi > 0) || lo < hi * 0.85) continue;
    const r = (lo + hi) / 2;
    if (!fits(cx, cy, r)) continue;
    const key = Math.round(Math.log(r) / Math.log(1.15));
    let ring = rings.get(key);
    if (!ring) {
      ring = { strokes: new Set(), bins: new Set(), r: 0, points: [] };
      rings.set(key, ring);
    }
    ring.strokes.add(s);
    ring.r = Math.max(ring.r, r);
    for (const p of samples) {
      ring.points.push(p);
      const a = Math.atan2(p.y - cy, p.x - cx) + Math.PI;
      ring.bins.add(
        Math.min(RING_BINS - 1, Math.floor((a / (2 * Math.PI)) * RING_BINS)),
      );
    }
  }
  for (const ring of rings.values()) {
    if (ring.bins.size < RING_ROUND * RING_BINS) continue;
    if (
      cores.some(
        (c) =>
          Math.abs(c.r - ring.r) <= ring.r * 0.15 &&
          Math.hypot(c.x - cx, c.y - cy) <= ring.r * 0.15,
      )
    )
      continue;
    const name = outlineOf(hullOf(ring.points));
    if (name === 'line') continue;
    const onIt = fills.filter(
      (f) =>
        Math.hypot(
          (f.x0 + f.x1) / 2 - centre.x,
          (f.y0 + f.y1) / 2 - centre.y,
        ) <=
        ring.r * BEYOND,
    );
    const disc = onIt.some((f) => {
      const w = f.x1 - f.x0;
      const h = f.y1 - f.y0;
      return (
        Math.max(w, h) >= ring.r &&
        Math.min(w, h) / Math.max(w, h) >= 0.85 &&
        f.area >= 0.6 * w * h
      );
    });
    cores.push({
      x: cx,
      y: cy,
      r: ring.r,
      name: disc
        ? `filled ${name === 'polygon' ? 'circle' : name}`
        : name === 'polygon'
          ? 'circle'
          : name,
      strokes: ring.strokes,
      fills: new Set(onIt),
    });
  }
  return cores.sort((a, b) => b.r - a.r);
}

/** Points this many times as far out as the points between them make a star. */
const STAR_DEPTH = 0.7;

/**
 * A closed outline whose corners go out and in by turns, at least four times:
 * a star drawn as one line.
 */
function starOutline(strokes: readonly Stroke[]): boolean {
  return strokes.some((s) => {
    const v = vertices(s.pts);
    if (v.length < 9) return false;
    const first = v[0] as Pt;
    const last = v[v.length - 1] as Pt;
    const b = bounds(v);
    if (
      Math.hypot(first.x - last.x, first.y - last.y) >
      Math.max(0.3, b.span * 0.08)
    )
      return false;
    const ring = v.slice(0, -1);
    let cx = 0;
    let cy = 0;
    for (const p of ring) {
      cx += p.x;
      cy += p.y;
    }
    cx /= ring.length;
    cy /= ring.length;
    const d = ring.map((p) => Math.hypot(p.x - cx, p.y - cy));
    const far = Math.max(...d);
    if (!(far > 0)) return false;
    let points = 0;
    for (let i = 0; i < ring.length; i++) {
      const here = d[i] as number;
      const before = d[(i + ring.length - 1) % ring.length] as number;
      const after = d[(i + 1) % ring.length] as number;
      if (here < far * 0.9) continue;
      if (before <= here * STAR_DEPTH && after <= here * STAR_DEPTH) points++;
    }
    return points >= 4;
  });
}

interface Mark extends Seg {
  angle: number;
  length: number;
}

/** Straight interior pieces long enough to be a cross, a bar or a hatch line. */
function longMarks(
  strokes: readonly Stroke[],
  box: { w: number; h: number },
): Mark[] {
  const min = Math.max(1, 0.45 * Math.min(box.w, box.h));
  const marks: Mark[] = [];
  for (const stroke of strokes) {
    for (const seg of straightPieces(stroke)) {
      const length = Math.hypot(seg.b.x - seg.a.x, seg.b.y - seg.a.y);
      if (length < min) continue;
      marks.push({ ...seg, length, angle: undirected(seg.a, seg.b) });
    }
  }
  return marks;
}

function isHatch(marks: readonly Mark[], span: number): boolean {
  const clusters: { angle: number; marks: Mark[] }[] = [];
  for (const mark of marks) {
    const found = clusters.find(
      (c) => angleBetween(c.angle, mark.angle) <= 0.22,
    );
    if (found) found.marks.push(mark);
    else clusters.push({ angle: mark.angle, marks: [mark] });
  }
  return clusters.some(
    (c) =>
      c.marks.length >= HATCH_LINES && spread(c.marks, c.angle) >= 0.2 * span,
  );
}

/**
 * How many directions the marks through the middle run in, counting two
 * within a quarter of a right angle as one: 2 is a cross, 3 or more a star.
 */
function directionsThrough(
  marks: readonly Mark[],
  box: { cx: number; cy: number; span: number },
): number {
  const directions: number[] = [];
  for (const m of marks) {
    if (!throughCenter(m, box)) continue;
    if (directions.every((a) => angleBetween(a, m.angle) >= 0.45))
      directions.push(m.angle);
  }
  return directions.length;
}

function throughCenter(
  seg: Seg,
  box: { cx: number; cy: number; span: number },
): boolean {
  const dx = seg.b.x - seg.a.x;
  const dy = seg.b.y - seg.a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return false;
  const t = ((box.cx - seg.a.x) * dx + (box.cy - seg.a.y) * dy) / len2;
  if (t < -0.05 || t > 1.05) return false;
  const px = seg.a.x + t * dx;
  const py = seg.a.y + t * dy;
  return Math.hypot(px - box.cx, py - box.cy) <= Math.max(1.5, box.span * 0.15);
}

/** How far the midpoints sit across the direction they share. */
function spread(marks: readonly Mark[], angle: number): number {
  const nx = -Math.sin(angle);
  const ny = Math.cos(angle);
  let lo = Infinity;
  let hi = -Infinity;
  for (const m of marks) {
    const p = ((m.a.x + m.b.x) / 2) * nx + ((m.a.y + m.b.y) / 2) * ny;
    if (p < lo) lo = p;
    if (p > hi) hi = p;
  }
  return hi - lo;
}

function straightPieces(stroke: Stroke): Seg[] {
  const v = vertices(stroke.pts);
  if (v.length < 2) return [];
  const cuts = [0];
  for (let i = 1; i < v.length - 1; i++) {
    const turn = corner(v[i - 1] as Pt, v[i] as Pt, v[i + 1] as Pt);
    if (turn > 0.6) cuts.push(i);
  }
  cuts.push(v.length - 1);
  const segs: Seg[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = v[cuts[i] as number] as Pt;
    const b = v[cuts[i + 1] as number] as Pt;
    if (Math.hypot(b.x - a.x, b.y - a.y) > 0.5) segs.push({ a, b });
  }
  return segs;
}

function onRim(stroke: Stroke, hull: Pt[], tol: number): boolean {
  const samples = samplesAlong(stroke.pts, Math.max(tol, 1));
  if (!samples.length) return false;
  let near = 0;
  for (const p of samples) if (distToPoly(p, hull) <= tol) near++;
  return near / samples.length >= 0.7;
}

function hullCovered(hull: Pt[], segs: Seg[], tol: number): number {
  let hit = 0;
  let total = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i] as Pt;
    const b = hull[(i + 1) % hull.length] as Pt;
    const n = Math.max(
      1,
      Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(tol, 1)),
    );
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      total++;
      if (nearSeg(p, segs, tol)) hit++;
    }
  }
  return total ? hit / total : 0;
}

function circularity(poly: Pt[]): number {
  let twice = 0;
  let perim = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Pt;
    const b = poly[(i + 1) % poly.length] as Pt;
    twice += a.x * b.y - b.x * a.y;
    perim += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return perim > 0 ? (2 * Math.PI * Math.abs(twice)) / (perim * perim) : 0;
}

function rightAngles(poly: Pt[]): boolean {
  for (let i = 0; i < poly.length; i++) {
    const prev = poly[(i + poly.length - 1) % poly.length] as Pt;
    const cur = poly[i] as Pt;
    const next = poly[(i + 1) % poly.length] as Pt;
    if (Math.abs(corner(prev, cur, next) - Math.PI / 2) > RIGHT_ANGLE)
      return false;
  }
  return true;
}

function equalSides(poly: Pt[]): boolean {
  let lo = Infinity;
  let hi = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Pt;
    const b = poly[(i + 1) % poly.length] as Pt;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < lo) lo = len;
    if (len > hi) hi = len;
  }
  return lo > 0 && hi / lo <= EQUAL_SIDES;
}

function corner(prev: Pt, cur: Pt, next: Pt): number {
  const a1 = Math.atan2(cur.y - prev.y, cur.x - prev.x);
  const a2 = Math.atan2(next.y - cur.y, next.x - cur.x);
  let d = a2 - a1;
  while (d <= -Math.PI) d += 2 * Math.PI;
  while (d > Math.PI) d -= 2 * Math.PI;
  return Math.abs(d);
}

function undirected(a: Pt, b: Pt): number {
  let angle = Math.atan2(b.y - a.y, b.x - a.x);
  if (angle < 0) angle += Math.PI;
  if (angle >= Math.PI - 1e-9) angle = 0;
  return angle;
}

function angleBetween(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, Math.PI - d);
}

/** How far off a hull's side a point may sit and still be on it, in points. */
const ON_LINE = 0.02;

function hullOf(points: Pt[]): Pt[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const uniq: Pt[] = [];
  for (const p of sorted) {
    const last = uniq[uniq.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) uniq.push(p);
  }
  if (uniq.length <= 2) return uniq;
  const cross = (o: Pt, a: Pt, b: Pt) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const build = (list: Pt[]): Pt[] => {
    const h: Pt[] = [];
    for (const p of list) {
      while (h.length >= 2) {
        const o = h[h.length - 2] as Pt;
        // A corner less than ON_LINE off the line on is no corner: a turned
        // side keeps the points the file rounded on it.
        if (
          cross(o, h[h.length - 1] as Pt, p) >
          ON_LINE * Math.hypot(p.x - o.x, p.y - o.y)
        )
          break;
        h.pop();
      }
      h.push(p);
    }
    return h;
  };
  const lower = build(uniq);
  const upper = build([...uniq].reverse());
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function bounds(points: readonly Pt[]): {
  w: number;
  h: number;
  cx: number;
  cy: number;
  span: number;
} {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  const w = x1 - x0;
  const h = y1 - y0;
  return { w, h, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, span: Math.max(w, h) };
}

function strokeBounds(stroke: Stroke): { w: number; h: number } {
  return bounds(vertices(stroke.pts));
}

function pointsOf(strokes: readonly Stroke[]): Pt[] {
  const out: Pt[] = [];
  for (const s of strokes) out.push(...vertices(s.pts));
  return out;
}

function vertices(pts: readonly number[]): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i + 1 < pts.length; i += 2)
    out.push({ x: pts[i] as number, y: pts[i + 1] as number });
  return out;
}

function segmentsOf(strokes: readonly Stroke[]): Seg[] {
  const out: Seg[] = [];
  for (const s of strokes) {
    const v = vertices(s.pts);
    for (let i = 1; i < v.length; i++) {
      const a = v[i - 1] as Pt;
      const b = v[i] as Pt;
      if (a.x !== b.x || a.y !== b.y) out.push({ a, b });
    }
  }
  return out;
}

function samplesAlong(pts: readonly number[], step: number): Pt[] {
  const v = vertices(pts);
  const out: Pt[] = [];
  for (let i = 1; i < v.length; i++) {
    const a = v[i - 1] as Pt;
    const b = v[i] as Pt;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  const last = v[v.length - 1];
  if (last) out.push(last);
  return out;
}

function distToPoly(p: Pt, poly: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const d = distToSeg(p, poly[i] as Pt, poly[(i + 1) % poly.length] as Pt);
    if (d < best) best = d;
  }
  return best;
}

function nearSeg(p: Pt, segs: Seg[], tol: number): boolean {
  for (const s of segs) if (distToSeg(p, s.a, s.b) <= tol) return true;
  return false;
}

function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
