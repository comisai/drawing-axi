// Find what an operation names on the sheet: a label at a place, the two
// outlines of a pipe band through a point, or the ink along a run.

import type { Label, Sheet, Stroke } from '../drawing/model.ts';
import { BAND, MM_PER_PT, widthKey } from '../drawing/model.ts';
import type { Filter, Pt, Region } from './ops.ts';

/** A label's centre may be this far from `at`: `labels --each` rounds to whole points. */
export const LABEL_REACH = 1.5;

export const NO_LAYER = '(no layer)';

/** A number to the hundredth of a point, as `check` prints it. */
export const trim = (v: number): string => String(Math.round(v * 100) / 100);

export const place = (x: number, y: number): string => `${trim(x)},${trim(y)}`;

export function layerName(sheet: Sheet, index: number): string {
  return index < 0 ? NO_LAYER : (sheet.layers[index]?.name ?? NO_LAYER);
}

export function passes(sheet: Sheet, stroke: Stroke, f: Filter): boolean {
  if (f.color !== undefined && stroke.color !== f.color) return false;
  if (f.layer !== undefined && layerName(sheet, stroke.layer) !== f.layer)
    return false;
  return true;
}

export const styleKey = (s: Stroke): string =>
  `${s.layer}|${s.color}|${widthKey(s.width)}|${s.dash}`;

/** A segment by its two ends, either way round, to a hundredth of a point. */
export function segKey(ax: number, ay: number, bx: number, by: number): string {
  const a = `${ax.toFixed(2)},${ay.toFixed(2)}`;
  const b = `${bx.toFixed(2)},${by.toFixed(2)}`;
  return a < b ? `${a};${b}` : `${b};${a}`;
}

const cross = (
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/** Whether two segments cross or touch. */
function segmentsMeet(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
): boolean {
  const d1 = cross(b[0], b[1], b[2], b[3], a[0], a[1]);
  const d2 = cross(b[0], b[1], b[2], b[3], a[2], a[3]);
  const d3 = cross(a[0], a[1], a[2], a[3], b[0], b[1]);
  const d4 = cross(a[0], a[1], a[2], a[3], b[2], b[3]);
  return d1 * d2 <= 0 && d3 * d4 <= 0;
}

/** Whether any part of a piece lies in a region. */
export function touches(
  region: Region | undefined,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): boolean {
  if (!region) return true;
  if (inRegion(region, x0, y0) || inRegion(region, x1, y1)) return true;
  const poly = polygonOf(region);
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i] as Pt;
    const [xj, yj] = poly[j] as Pt;
    if (segmentsMeet([x0, y0, x1, y1], [xj, yj, xi, yi])) return true;
  }
  return false;
}

/** Where a piece crosses a region's edge, as fractions of its length. */
export function crossings(
  region: Region,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number[] {
  const poly = polygonOf(region);
  const out: number[] = [];
  const dx = x1 - x0;
  const dy = y1 - y0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j] as Pt;
    const [bx, by] = poly[i] as Pt;
    const ex = bx - ax;
    const ey = by - ay;
    const det = dx * ey - dy * ex;
    if (!det) continue;
    const t = ((ax - x0) * ey - (ay - y0) * ex) / det;
    const u = ((ax - x0) * dy - (ay - y0) * dx) / det;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) out.push(t);
  }
  return out;
}

export function polygonOf(region: Region): Pt[] {
  if (typeof region[0] !== 'number') return region as Pt[];
  const [a, b, c, d] = region as [number, number, number, number];
  return [
    [a, b],
    [c, b],
    [c, d],
    [a, d],
  ];
}

/** The box around a region. */
export function boundsOf(region: Region): [number, number, number, number] {
  if (typeof region[0] === 'number')
    return region as [number, number, number, number];
  const pts = region as Pt[];
  return [
    Math.min(...pts.map((p) => p[0])),
    Math.min(...pts.map((p) => p[1])),
    Math.max(...pts.map((p) => p[0])),
    Math.max(...pts.map((p) => p[1])),
  ];
}

/**
 * Whether any of the open segment lies inside the region. A piece that only
 * touches the boundary is left out, so a later split is what removes the
 * inside and the outside of that piece is not treated as a target.
 */
export function segmentMeetsRegion(
  region: Region | undefined,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): boolean {
  if (!region) return true;
  if (inRegion(region, (x0 + x1) / 2, (y0 + y1) / 2)) return true;
  const len = Math.hypot(x1 - x0, y1 - y0) || 1;
  const du = Math.min(0.05 / len, 0.01);
  for (const t of crossings(region, x0, y0, x1, y1)) {
    for (const u of [t - du, t + du]) {
      if (u <= 0 || u >= 1) continue;
      if (inRegion(region, x0 + (x1 - x0) * u, y0 + (y1 - y0) * u)) return true;
    }
  }
  return false;
}

/** Whether a point lies in a region: a box, or a polygon by the even-odd rule. */
export function inRegion(
  region: Region | undefined,
  x: number,
  y: number,
): boolean {
  if (!region) return true;
  if (typeof region[0] === 'number') {
    const b = region as [number, number, number, number];
    return x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
  }
  const poly = region as Pt[];
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i] as Pt;
    const [xj, yj] = poly[j] as Pt;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

export function labelsAt(
  sheet: Sheet,
  at: Pt,
  text: string | undefined,
): { found: Label[]; near: Label | null } {
  let near: Label | null = null;
  let best = Infinity;
  const found: Label[] = [];
  for (const l of sheet.labels) {
    const d = Math.hypot((l.x0 + l.x1) / 2 - at[0], (l.y0 + l.y1) / 2 - at[1]);
    if (d < best) {
      best = d;
      near = l;
    }
    if (d <= LABEL_REACH && (text === undefined || l.text.trim() === text))
      found.push(l);
  }
  return { found, near };
}

/** A straight line on the sheet: a point on it, its direction and its normal. */
export interface Line {
  px: number;
  py: number;
  ux: number;
  uy: number;
}

export const along = (l: Line, x: number, y: number): number =>
  (x - l.px) * l.ux + (y - l.py) * l.uy;
export const across = (l: Line, x: number, y: number): number =>
  (x - l.px) * -l.uy + (y - l.py) * l.ux;

export interface Piece {
  stroke: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Ink along one outline: its pieces and the stretch they cover. */
export interface Outline {
  line: Line;
  pieces: Piece[];
  from: number;
  to: number;
}

export interface Band {
  /** Centre line; `across` is -sign * width/2 at outline a, sign * width/2 at b. */
  centre: Line;
  sign: number;
  a: Outline;
  b: Outline;
  /** The distance between the outlines' centres, in points. */
  width: number;
  /** The stretch along the centre line both outlines cover. */
  from: number;
  to: number;
  style: string;
  color: number;
  layer: number;
}

const PARALLEL = Math.sin((1.5 * Math.PI) / 180);
/** A piece lies on a line when both its ends are this close to it, in points. */
const ON_LINE = 0.35;
const SEARCH = 25;
const MAX_CANDIDATES = 4000;

function distToSeg(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  const t = len2
    ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2))
    : 0;
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

function lineOf(p: Piece): Line {
  const len = Math.hypot(p.x1 - p.x0, p.y1 - p.y0);
  return {
    px: p.x0,
    py: p.y0,
    ux: (p.x1 - p.x0) / len,
    uy: (p.y1 - p.y0) / len,
  };
}

/** Cells of the segment grid are this many points a side. */
const CELL = 24;

/**
 * Every straight piece of every stroke, filed in a grid of square cells, so
 * that a search looks only at the ink near a point or along a line.
 */
export class SegIndex {
  readonly sheet: Sheet;
  private readonly stroke: Int32Array;
  private readonly at: Int32Array;
  private readonly cols: number;
  private readonly rows: number;
  private readonly ox: number;
  private readonly oy: number;
  private readonly start: Int32Array;
  private readonly items: Int32Array;
  private readonly seen: Uint32Array;
  private stamp = 0;

  constructor(sheet: Sheet) {
    this.sheet = sheet;
    // Lines read from filled bands are not ink of their own: edits act on
    // the band's fill and outlines.
    let n = 0;
    for (const s of sheet.strokes)
      if (s.dash !== BAND) n += Math.max(0, s.pts.length / 2 - 1);
    this.stroke = new Int32Array(n);
    this.at = new Int32Array(n);
    // The reader keeps ink up to one sheet beyond each edge.
    const reach = Math.max(sheet.width, sheet.height);
    this.ox = -reach;
    this.oy = -reach;
    this.cols = Math.max(1, Math.ceil((sheet.width + 2 * reach) / CELL) + 1);
    this.rows = Math.max(1, Math.ceil((sheet.height + 2 * reach) / CELL) + 1);
    const counts = new Int32Array(this.cols * this.rows + 1);
    let i = 0;
    const strokes = sheet.strokes;
    for (let s = 0; s < strokes.length; s++) {
      if ((strokes[s] as Stroke).dash === BAND) continue;
      const p = (strokes[s] as Stroke).pts;
      for (let k = 0; k + 3 < p.length; k += 2) {
        this.stroke[i] = s;
        this.at[i] = k;
        this.cellsOf(p, k, (c) => {
          counts[c + 1] = (counts[c + 1] as number) + 1;
        });
        i++;
      }
    }
    for (let c = 1; c < counts.length; c++)
      counts[c] = (counts[c] as number) + (counts[c - 1] as number);
    this.start = counts;
    this.items = new Int32Array(counts[counts.length - 1] as number);
    const fill = counts.slice(0, -1);
    for (let j = 0; j < n; j++) {
      const p = (strokes[this.stroke[j] as number] as Stroke).pts;
      this.cellsOf(p, this.at[j] as number, (c) => {
        this.items[fill[c] as number] = j;
        fill[c] = (fill[c] as number) + 1;
      });
    }
    this.seen = new Uint32Array(n);
  }

  private cellsOf(p: number[], k: number, fn: (cell: number) => void): void {
    const x0 = p[k] as number;
    const y0 = p[k + 1] as number;
    const x1 = p[k + 2] as number;
    const y1 = p[k + 3] as number;
    const c0 = this.col(Math.min(x0, x1));
    const c1 = this.col(Math.max(x0, x1));
    const r0 = this.row(Math.min(y0, y1));
    const r1 = this.row(Math.max(y0, y1));
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) fn(r * this.cols + c);
  }

  private col(x: number): number {
    return Math.max(
      0,
      Math.min(this.cols - 1, Math.floor((x - this.ox) / CELL)),
    );
  }

  private row(y: number): number {
    return Math.max(
      0,
      Math.min(this.rows - 1, Math.floor((y - this.oy) / CELL)),
    );
  }

  private piece(j: number): Piece {
    const s = this.stroke[j] as number;
    const k = this.at[j] as number;
    const p = (this.sheet.strokes[s] as Stroke).pts;
    return {
      stroke: s,
      x0: p[k] as number,
      y0: p[k + 1] as number,
      x1: p[k + 2] as number,
      y1: p[k + 3] as number,
    };
  }

  private visitCells(
    cells: Iterable<number>,
    fn: (piece: Piece) => void,
  ): void {
    this.stamp = (this.stamp + 1) >>> 0;
    if (!this.stamp) {
      this.seen.fill(0);
      this.stamp = 1;
    }
    for (const c of cells) {
      const end = this.start[c + 1] as number;
      for (let i = this.start[c] as number; i < end; i++) {
        const j = this.items[i] as number;
        if (this.seen[j] === this.stamp) continue;
        this.seen[j] = this.stamp;
        fn(this.piece(j));
      }
    }
  }

  /** Each piece that may touch a box, once. */
  near(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    fn: (piece: Piece) => void,
  ): void {
    const cells: number[] = [];
    for (let r = this.row(y0); r <= this.row(y1); r++)
      for (let c = this.col(x0); c <= this.col(x1); c++)
        cells.push(r * this.cols + c);
    this.visitCells(cells, fn);
  }

  /** Each piece that may lie within `width` of a line, across the whole sheet, once. */
  alongLine(line: Line, width: number, fn: (piece: Piece) => void): void {
    const cells = new Set<number>();
    const span = Math.hypot(this.cols, this.rows) * CELL;
    const cx = this.ox + (this.cols * CELL) / 2;
    const cy = this.oy + (this.rows * CELL) / 2;
    // Walk the line across the grid in half-cell steps.
    const t0 = along(line, cx, cy) - span;
    const steps = Math.ceil((2 * span) / (CELL / 2));
    for (let i = 0; i <= steps; i++) {
      const t = t0 + (i * CELL) / 2;
      const x = line.px + line.ux * t;
      const y = line.py + line.uy * t;
      if (
        x < this.ox - CELL ||
        y < this.oy - CELL ||
        x > this.ox + (this.cols + 1) * CELL ||
        y > this.oy + (this.rows + 1) * CELL
      )
        continue;
      for (let r = this.row(y - width); r <= this.row(y + width); r++)
        for (let c = this.col(x - width); c <= this.col(x + width); c++)
          cells.add(r * this.cols + c);
    }
    this.visitCells(cells, fn);
  }
}

const indexes = new WeakMap<Sheet, SegIndex>();

export function segIndex(sheet: Sheet): SegIndex {
  let found = indexes.get(sheet);
  if (!found) {
    found = new SegIndex(sheet);
    indexes.set(sheet, found);
  }
  return found;
}

/**
 * The ink of one style along a line: pieces on it that pass through the
 * region, joined into the stretch that reaches `seed` with breaks of at
 * most `gap`.
 */
export function outlineAlong(
  sheet: Sheet,
  line: Line,
  style: string,
  seed: number,
  gap: number,
  region: Region | undefined,
): Outline {
  const found: Array<{ piece: Piece; t0: number; t1: number }> = [];
  segIndex(sheet).alongLine(line, ON_LINE, (piece) => {
    if (Math.abs(across(line, piece.x0, piece.y0)) > ON_LINE) return;
    if (Math.abs(across(line, piece.x1, piece.y1)) > ON_LINE) return;
    if (Math.hypot(piece.x1 - piece.x0, piece.y1 - piece.y0) < 0.05) return;
    if (styleKey(sheet.strokes[piece.stroke] as Stroke) !== style) return;
    if (!touches(region, piece.x0, piece.y0, piece.x1, piece.y1)) return;
    const a = along(line, piece.x0, piece.y0);
    const b = along(line, piece.x1, piece.y1);
    found.push({ piece, t0: Math.min(a, b), t1: Math.max(a, b) });
  });
  found.sort((p, q) => p.t0 - q.t0);
  // Grow from the seed both ways.
  let from = seed;
  let to = seed;
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of found)
      if (f.t1 >= from - gap && f.t0 <= to + gap) {
        if (f.t0 < from) {
          from = f.t0;
          grew = true;
        }
        if (f.t1 > to) {
          to = f.t1;
          grew = true;
        }
      }
  }
  const pieces = found
    .filter((f) => f.t1 >= from - 1e-6 && f.t0 <= to + 1e-6)
    .map((f) => f.piece);
  return { line, pieces, from, to };
}

/**
 * The pipe band nearest `at`: two parallel outlines of one style with `at`
 * between them, or null.
 */
export function findBand(
  sheet: Sheet,
  at: Pt,
  filter: Filter,
  region: Region | undefined,
  gap: number,
): Band | null {
  const [px, py] = at;
  const near: Piece[] = [];
  segIndex(sheet).near(
    px - SEARCH,
    py - SEARCH,
    px + SEARCH,
    py + SEARCH,
    (piece) => {
      if (near.length >= MAX_CANDIDATES) return;
      if (Math.hypot(piece.x1 - piece.x0, piece.y1 - piece.y0) < 1) return;
      if (distToSeg(px, py, piece.x0, piece.y0, piece.x1, piece.y1) > SEARCH)
        return;
      const s = sheet.strokes[piece.stroke] as Stroke;
      if (!passes(sheet, s, filter)) return;
      near.push(piece);
    },
  );
  let best: { i: Piece; j: Piece; score: number; width: number } | null = null;
  for (let a = 0; a < near.length; a++) {
    const i = near[a] as Piece;
    const li = lineOf(i);
    const si = sheet.strokes[i.stroke] as Stroke;
    const style = styleKey(si);
    for (let b = a + 1; b < near.length; b++) {
      const j = near[b] as Piece;
      if (styleKey(sheet.strokes[j.stroke] as Stroke) !== style) continue;
      const lj = lineOf(j);
      if (Math.abs(li.ux * lj.uy - li.uy * lj.ux) > PARALLEL) continue;
      const d0 = across(li, j.x0, j.y0);
      const d1 = across(li, j.x1, j.y1);
      const width = Math.abs((d0 + d1) / 2);
      if (width < 0.5 || width > 60 || Math.abs(d0 - d1) > 0.3) continue;
      // The two must lie side by side along the line.
      const ti = [along(li, i.x0, i.y0), along(li, i.x1, i.y1)].sort(
        (p, q) => p - q,
      ) as [number, number];
      const tj = [along(li, j.x0, j.y0), along(li, j.x1, j.y1)].sort(
        (p, q) => p - q,
      ) as [number, number];
      if (Math.min(ti[1], tj[1]) - Math.max(ti[0], tj[0]) < 0.5) continue;
      const side = across(li, px, py);
      const mid = (d0 + d1) / 4;
      const off = Math.abs(side - mid);
      if (off > width / 2 + 6) continue;
      const t = along(li, px, py);
      const reach = Math.max(
        0,
        Math.max(ti[0], tj[0]) - t,
        t - Math.min(ti[1], tj[1]),
      );
      const score = off + reach;
      if (
        !best ||
        score < best.score - 1e-9 ||
        (Math.abs(score - best.score) < 1e-9 && width < best.width)
      )
        best = { i, j, score, width };
    }
  }
  if (!best) return null;
  const si = sheet.strokes[best.i.stroke] as Stroke;
  const style = styleKey(si);
  // Outline a runs through piece i; outline b, the same way, through j. On
  // the centre line halfway between, `across` is -d/2 at a and d/2 at b.
  const lineA = lineOf(best.i);
  const d =
    (across(lineA, best.j.x0, best.j.y0) +
      across(lineA, best.j.x1, best.j.y1)) /
    2;
  const lineB: Line = { ...lineA, px: best.j.x0, py: best.j.y0 };
  const centre: Line = {
    ...lineA,
    px: lineA.px - lineA.uy * (d / 2),
    py: lineA.py + lineA.ux * (d / 2),
  };
  const a = outlineAlong(
    sheet,
    lineA,
    style,
    along(lineA, px, py),
    gap,
    region,
  );
  const b = outlineAlong(
    sheet,
    lineB,
    style,
    along(lineB, px, py),
    gap,
    region,
  );
  // The stretch, in centre-line terms, that both outlines cover.
  const shiftA = along(centre, lineA.px, lineA.py);
  const shiftB = along(centre, lineB.px, lineB.py);
  const from = Math.max(a.from + shiftA, b.from + shiftB);
  const to = Math.min(a.to + shiftA, b.to + shiftB);
  if (!(to - from > 0.5)) return null;
  return {
    centre,
    a,
    b,
    width: Math.abs(d),
    sign: Math.sign(d) || 1,
    from,
    to,
    style,
    color: si.color,
    layer: si.layer,
  };
}

/** How a run is drawn: what `add_polyline` copies from a point on it. */
export interface RunLook {
  color: number;
  /** Stroke width in points. */
  width: number;
  /** Dash lengths in points. Empty is a solid line. */
  dash: number[];
  /** Distance between the two outlines, or null when the run is one line. */
  gap: number | null;
}

/** "6-3" back into lengths. A band marker and a solid line are both empty. */
function dashLengths(dash: string): number[] {
  if (!dash || dash === BAND) return [];
  const parts = dash.split('-').map(Number);
  if (parts.some((n) => !(n > 0))) return [];
  return parts.slice(0, 8);
}

/**
 * The run at `at`: a two-line pipe when the point lies on one outline or
 * between them, otherwise the nearest line within a label's reach.
 * Null when nothing is drawn there.
 */
export function runAt(sheet: Sheet, at: Pt): RunLook | null {
  const [x, y] = at;
  const band = findBand(sheet, at, {}, undefined, 3 / MM_PER_PT);
  const found: { d: number; piece: Piece }[] = [];
  segIndex(sheet).near(
    x - LABEL_REACH,
    y - LABEL_REACH,
    x + LABEL_REACH,
    y + LABEL_REACH,
    (piece) => {
      const s = sheet.strokes[piece.stroke];
      if (!s || s.dash === BAND) return;
      const d = distToSeg(x, y, piece.x0, piece.y0, piece.x1, piece.y1);
      const have = found[0];
      if (d <= LABEL_REACH && (!have || d < have.d)) found[0] = { d, piece };
    },
  );
  const nearest = found[0];
  const nearestStroke = nearest
    ? (sheet.strokes[nearest.piece.stroke] as Stroke)
    : undefined;
  const nearestIsBand =
    !!band &&
    !!nearestStroke &&
    nearestStroke.color === band.color &&
    styleKey(nearestStroke) === band.style;
  const between =
    !!band && Math.abs(across(band.centre, x, y)) <= band.width / 2 + 0.35;
  // A foreign line the point sits on wins over a pipe it happens to cross.
  if (nearestStroke && nearest && !nearestIsBand && nearest.d <= 0.5)
    return {
      color: nearestStroke.color,
      width: nearestStroke.width,
      dash: dashLengths(nearestStroke.dash),
      gap: null,
    };
  if (band && (between || nearestIsBand)) {
    const piece = band.a.pieces[0];
    const stroke = piece ? sheet.strokes[piece.stroke] : nearestStroke;
    if (stroke && stroke.dash !== BAND)
      return {
        color: stroke.color,
        width: stroke.width,
        dash: dashLengths(stroke.dash),
        gap: band.width,
      };
  }
  if (!nearestStroke) return null;
  return {
    color: nearestStroke.color,
    width: nearestStroke.width,
    dash: dashLengths(nearestStroke.dash),
    gap: null,
  };
}

/** The point at `t` along `l`. */
export const pointOn = (l: Line, t: number): [number, number] => [
  l.px + l.ux * t,
  l.py + l.uy * t,
];

/** Straight pieces of strokes that lie on the run from `from` to `to`, wholly or in part. */
export function piecesOnRun(
  sheet: Sheet,
  from: Pt,
  to: Pt,
  filter: Filter,
  region: Region | undefined,
): Piece[] {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const line: Line = {
    px: from[0],
    py: from[1],
    ux: (to[0] - from[0]) / len,
    uy: (to[1] - from[1]) / len,
  };
  const out: Piece[] = [];
  segIndex(sheet).near(
    Math.min(from[0], to[0]) - 1,
    Math.min(from[1], to[1]) - 1,
    Math.max(from[0], to[0]) + 1,
    Math.max(from[1], to[1]) + 1,
    (piece) => {
      if (Math.abs(across(line, piece.x0, piece.y0)) > 0.5) return;
      if (Math.abs(across(line, piece.x1, piece.y1)) > 0.5) return;
      const a = along(line, piece.x0, piece.y0);
      const b = along(line, piece.x1, piece.y1);
      // A piece that runs past an end still counts: it is cut there.
      if (Math.max(a, b) < 0.5 || Math.min(a, b) > len - 0.5) return;
      if (Math.hypot(piece.x1 - piece.x0, piece.y1 - piece.y0) < 0.01) return;
      if (!passes(sheet, sheet.strokes[piece.stroke] as Stroke, filter)) return;
      if (!segmentMeetsRegion(region, piece.x0, piece.y0, piece.x1, piece.y1))
        return;
      out.push(piece);
    },
  );
  return out;
}

/**
 * How far apart two edges still count as one pipe, in points. The same reach
 * `runs` uses when it collapses a pair into the centre line it prints.
 */
const EDGE_PAIR = 8;

/**
 * The signed distance of a parallel piece from `line`, when the piece
 * overlaps `[from, to]` and sits between half a point and `EDGE_PAIR` away.
 */
function parallelOffset(
  line: Line,
  piece: Piece,
  from: number,
  to: number,
): number | null {
  const len = Math.hypot(piece.x1 - piece.x0, piece.y1 - piece.y0);
  if (len < 1) return null;
  if (
    Math.abs(
      ((piece.x1 - piece.x0) * line.uy - (piece.y1 - piece.y0) * line.ux) / len,
    ) > PARALLEL
  )
    return null;
  const d0 = across(line, piece.x0, piece.y0);
  const d1 = across(line, piece.x1, piece.y1);
  if (Math.abs(d0 - d1) > 0.3) return null;
  const off = (d0 + d1) / 2;
  if (Math.abs(off) < 0.5 || Math.abs(off) > EDGE_PAIR) return null;
  const lo = Math.min(
    along(line, piece.x0, piece.y0),
    along(line, piece.x1, piece.y1),
  );
  const hi = Math.max(
    along(line, piece.x0, piece.y0),
    along(line, piece.x1, piece.y1),
  );
  if (Math.min(hi, to) - Math.max(lo, from) < 0.5) return null;
  return off;
}

/** One distance, shared by every colinear piece of an outline. */
function clustersOf(
  hits: ReadonlyArray<{ off: number; piece: Piece }>,
): Array<{ off: number; pieces: Piece[] }> {
  const out: Array<{ off: number; pieces: Piece[] }> = [];
  for (const hit of hits) {
    const have = out.find((c) => Math.abs(c.off - hit.off) <= 0.3);
    if (have) have.pieces.push(hit.piece);
    else out.push({ off: hit.off, pieces: [hit.piece] });
  }
  return out;
}

/** How much of `[from, to]` these pieces cover, in points. */
function coverageOf(
  pieces: readonly Piece[],
  line: Line,
  from: number,
  to: number,
): number {
  const spans: Array<[number, number]> = [];
  for (const p of pieces) {
    const a = along(line, p.x0, p.y0);
    const b = along(line, p.x1, p.y1);
    const lo = Math.max(from, Math.min(a, b));
    const hi = Math.min(to, Math.max(a, b));
    if (hi > lo) spans.push([lo, hi]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let end = from;
  for (const [lo, hi] of spans) {
    const start = Math.max(lo, end);
    if (hi > start) total += hi - start;
    if (hi > end) end = hi;
  }
  return total;
}

/**
 * Lines that run with the pipe, not a symbol it passes under. A fixture's
 * edge is short beside the run; a real outline covers at least half of it.
 */
function lastingOf(
  clusters: Array<{ off: number; pieces: Piece[] }>,
  line: Line,
  from: number,
  to: number,
): Array<{ off: number; pieces: Piece[] }> {
  const need = (to - from) * 0.5;
  return clusters.filter((c) => coverageOf(c.pieces, line, from, to) >= need);
}

export interface Mate {
  line: Line;
  /** Halfway between the two outlines; `along` matches `line`. */
  centre: Line;
  width: number;
  pieces: Piece[];
}

/**
 * The other side of a pipe: the one parallel outline of the same style over
 * `[from, to]`, within 8 points. Two or more neighbours that each cover half
 * the stretch mean a bundle, and this returns nothing rather than guess.
 * A short edge of a symbol the pipe passes under does not count. `line`'s
 * parameter is the caller's, so a cut at `from` and `to` lands on both sides.
 */
export function mateOutline(
  sheet: Sheet,
  line: Line,
  from: number,
  to: number,
  style: string,
): Mate | null {
  const hits: { off: number; piece: Piece }[] = [];
  segIndex(sheet).alongLine(line, EDGE_PAIR, (piece) => {
    const stroke = sheet.strokes[piece.stroke] as Stroke;
    if (styleKey(stroke) !== style) return;
    const off = parallelOffset(line, piece, from, to);
    if (off === null) return;
    hits.push({ off, piece });
  });
  const clusters = lastingOf(clustersOf(hits), line, from, to);
  const only = clusters.length === 1 ? clusters[0] : null;
  if (!only) return null;
  const off = only.off;
  const mate: Line = {
    px: line.px - line.uy * off,
    py: line.py + line.ux * off,
    ux: line.ux,
    uy: line.uy,
  };
  const centre: Line = {
    px: line.px - line.uy * (off / 2),
    py: line.py + line.ux * (off / 2),
    ux: line.ux,
    uy: line.uy,
  };
  const pieces: Piece[] = [];
  segIndex(sheet).alongLine(mate, ON_LINE, (piece) => {
    if (styleKey(sheet.strokes[piece.stroke] as Stroke) !== style) return;
    if (Math.abs(across(mate, piece.x0, piece.y0)) > ON_LINE) return;
    if (Math.abs(across(mate, piece.x1, piece.y1)) > ON_LINE) return;
    if (Math.hypot(piece.x1 - piece.x0, piece.y1 - piece.y0) < 0.05) return;
    const lo = Math.min(
      along(line, piece.x0, piece.y0),
      along(line, piece.x1, piece.y1),
    );
    const hi = Math.max(
      along(line, piece.x0, piece.y0),
      along(line, piece.x1, piece.y1),
    );
    if (hi < from - 0.5 || lo > to + 0.5) return;
    pieces.push(piece);
  });
  return { line: mate, centre, width: Math.abs(off), pieces };
}

export interface EdgePair {
  lines: [Line, Line];
  /** Halfway between the edges; `along` matches the caller's line. */
  centre: Line;
  width: number;
  style: string;
  pieces: Piece[];
}

/** A line through `at` on `line`, shifted sideways by `off`. */
function shifted(line: Line, off: number): Line {
  return {
    px: line.px - line.uy * off,
    py: line.py + line.ux * off,
    ux: line.ux,
    uy: line.uy,
  };
}

/**
 * The two edges of the pipe whose centre is `line`. `runs` prints that
 * centre and no ink lies on it. Nothing when a side has two long lines,
 * which is a bundle rather than one pipe. A short symbol edge does not count.
 */
export function centreEdges(
  sheet: Sheet,
  line: Line,
  from: number,
  to: number,
  filter: Filter,
  region: Region | undefined,
): EdgePair | null {
  const byStyle = new Map<string, { off: number; piece: Piece }[]>();
  segIndex(sheet).alongLine(line, EDGE_PAIR, (piece) => {
    const stroke = sheet.strokes[piece.stroke] as Stroke;
    if (!passes(sheet, stroke, filter)) return;
    if (!segmentMeetsRegion(region, piece.x0, piece.y0, piece.x1, piece.y1))
      return;
    const off = parallelOffset(line, piece, from, to);
    if (off === null) return;
    const style = styleKey(stroke);
    const hits = byStyle.get(style);
    if (hits) hits.push({ off, piece });
    else byStyle.set(style, [{ off, piece }]);
  });
  let chosen: { style: string; neg: number; pos: number } | null = null;
  for (const [style, hits] of byStyle) {
    const clusters = lastingOf(clustersOf(hits), line, from, to);
    const neg = clusters.filter((c) => c.off < 0);
    const pos = clusters.filter((c) => c.off > 0);
    if (neg.length !== 1 || pos.length !== 1) continue;
    if (chosen) return null;
    chosen = {
      style,
      neg: (neg[0] as { off: number }).off,
      pos: (pos[0] as { off: number }).off,
    };
  }
  if (!chosen) return null;
  const pair = chosen;
  const lines: [Line, Line] = [
    shifted(line, pair.neg),
    shifted(line, pair.pos),
  ];
  const centre = shifted(line, (pair.neg + pair.pos) / 2);
  const pieces: Piece[] = [];
  for (const edge of lines) {
    segIndex(sheet).alongLine(edge, ON_LINE, (piece) => {
      if (styleKey(sheet.strokes[piece.stroke] as Stroke) !== pair.style)
        return;
      if (Math.abs(across(edge, piece.x0, piece.y0)) > ON_LINE) return;
      if (Math.abs(across(edge, piece.x1, piece.y1)) > ON_LINE) return;
      if (Math.hypot(piece.x1 - piece.x0, piece.y1 - piece.y0) < 0.05) return;
      const lo = Math.min(
        along(line, piece.x0, piece.y0),
        along(line, piece.x1, piece.y1),
      );
      const hi = Math.max(
        along(line, piece.x0, piece.y0),
        along(line, piece.x1, piece.y1),
      );
      if (hi < from - 0.5 || lo > to + 0.5) return;
      pieces.push(piece);
    });
  }
  if (!pieces.length) return null;
  return {
    lines,
    centre,
    width: pair.pos - pair.neg,
    style: pair.style,
    pieces,
  };
}

/**
 * The short segments that close a pipe's two outlines at either end of the
 * stretch. A branch that leaves one outline is not a cap.
 */
export function endCaps(
  sheet: Sheet,
  a: Line,
  b: Line,
  centre: Line,
  width: number,
  from: number,
  to: number,
  style: string,
): Piece[] {
  const out: Piece[] = [];
  const seen = new Set<string>();
  const reach = width + 1;
  const limit = width * 1.5 + 0.5;
  for (const t of [from, to]) {
    const [x, y] = pointOn(centre, t);
    segIndex(sheet).near(
      x - reach,
      y - reach,
      x + reach,
      y + reach,
      (piece) => {
        if (styleKey(sheet.strokes[piece.stroke] as Stroke) !== style) return;
        const len = Math.hypot(piece.x1 - piece.x0, piece.y1 - piece.y0);
        if (len < 0.2 || len > limit) return;
        const span = Math.abs(
          along(centre, piece.x0, piece.y0) - along(centre, piece.x1, piece.y1),
        );
        if (span > width * 0.8) return;
        const nearA = (px: number, py: number) =>
          Math.abs(across(a, px, py)) <= 0.4;
        const nearB = (px: number, py: number) =>
          Math.abs(across(b, px, py)) <= 0.4;
        const joins =
          (nearA(piece.x0, piece.y0) && nearB(piece.x1, piece.y1)) ||
          (nearB(piece.x0, piece.y0) && nearA(piece.x1, piece.y1));
        if (!joins) return;
        const mid = along(
          centre,
          (piece.x0 + piece.x1) / 2,
          (piece.y0 + piece.y1) / 2,
        );
        if (Math.abs(mid - t) > reach) return;
        const key = segKey(piece.x0, piece.y0, piece.x1, piece.y1);
        if (seen.has(key)) return;
        seen.add(key);
        out.push(piece);
      },
    );
  }
  return out;
}

/** Straight pieces of strokes that run through a region, wholly or in part. */
export function piecesInRegion(
  sheet: Sheet,
  region: Region,
  filter: Filter,
): Piece[] {
  const out: Piece[] = [];
  const [x0, y0, x1, y1] = boundsOf(region);
  segIndex(sheet).near(x0, y0, x1, y1, (piece) => {
    if (!segmentMeetsRegion(region, piece.x0, piece.y0, piece.x1, piece.y1))
      return;
    if (Math.hypot(piece.x1 - piece.x0, piece.y1 - piece.y0) < 0.01) return;
    if (!passes(sheet, sheet.strokes[piece.stroke] as Stroke, filter)) return;
    out.push(piece);
  });
  return out;
}
