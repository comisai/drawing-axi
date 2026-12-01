// Symbols (valves, drains, hose reels) are small groups of strokes and fills
// that sit close together. Grouping what touches, then counting groups of the
// same shape, size and make-up, gives a count per kind of symbol.

import type { Fill, Stroke } from './model.ts';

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
  /**
   * The outline and any mark inside it, such as "circle", "circle with cross",
   * "hatched circle" or "square". A quarter turn keeps the same name.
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
    if (x1 - x0 > options.maxPiece || y1 - y0 > options.maxPiece) return;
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
    for (const part of joined(kept, options.join * SPLIT_JOIN)) {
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
  const claimed = new Array<boolean>(boxes.length).fill(false);
  boxes.forEach((disc, i) => {
    if (!roundFill(disc)) return;
    claimed[i] = true;
    for (let j = 0; j < boxes.length; j++) {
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
  for (const f of fills)
    corners.push(
      { x: f.x0, y: f.y0 },
      { x: f.x1, y: f.y0 },
      { x: f.x1, y: f.y1 },
      { x: f.x0, y: f.y1 },
    );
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
  const crossed = isCross(marks, box);
  if (drawn < OUTLINE_COVER) {
    if (hatched) return 'hatch';
    if (crossed) return 'cross';
    if (marks.length === 1) return 'line';
    return 'mark';
  }
  const outline = outlineOf(hull);
  if (hatched) return `hatched ${outline}`;
  if (crossed) return `${outline} with cross`;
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

function fillOnly(all: readonly Fill[]): string {
  const fills = distinctFills(all);
  if (!fills.length) return 'mark';
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let area = 0;
  for (const f of fills) {
    if (f.x0 < x0) x0 = f.x0;
    if (f.y0 < y0) y0 = f.y0;
    if (f.x1 > x1) x1 = f.x1;
    if (f.y1 > y1) y1 = f.y1;
    area += f.area;
  }
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w > 0) || !(h > 0)) return 'mark';
  const ratio = area / (w * h);
  const aspect = Math.min(w, h) / Math.max(w, h);
  if (aspect >= 0.85 && ratio >= 0.6 && ratio < 0.92) return 'filled circle';
  if (aspect >= 0.85 && ratio >= 0.92) return 'filled square';
  if (ratio >= 0.8) return 'filled rectangle';
  return 'filled mark';
}

function fillMark(
  fills: readonly Fill[],
  box: { w: number; h: number },
): 'filled' | 'dot' | '' {
  if (!fills.length) return '';
  const area = fills.reduce((sum, f) => sum + f.area, 0);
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
  return 'polygon';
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

function isCross(
  marks: readonly Mark[],
  box: { cx: number; cy: number; span: number },
): boolean {
  const through = marks.filter((m) => throughCenter(m, box));
  for (let i = 0; i < through.length; i++) {
    for (let j = i + 1; j < through.length; j++) {
      const a = through[i] as Mark;
      const b = through[j] as Mark;
      if (angleBetween(a.angle, b.angle) >= 0.45) return true;
    }
  }
  return false;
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
