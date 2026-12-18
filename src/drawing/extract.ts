// Read one page into a Sheet: walk the content stream, keep every stroked and
// filled path with the layer it was drawn on, and collect the labels (text in
// real fonts, and the comments CAD programs keep for stroke-font text).

import type { Page, PdfDocument } from '../pdf/document.ts';
import { type Font, fontText, readFont } from '../pdf/fonts.ts';
import {
  type Dict,
  Keyword,
  Lexer,
  Name,
  type Obj,
  PdfString,
  PdfSyntaxError,
  Ref,
  Stream,
} from '../pdf/objects.ts';
import {
  BAND,
  type Box,
  type ClipShape,
  type Fill,
  isGrey,
  isPale,
  type Label,
  type Layer,
  MM_PER_PT,
  type Picture,
  type Sheet,
  type Stroke,
  type WallBand,
} from './model.ts';
import {
  jpegCell,
  jpegSwatchSheet,
  MAX_JPEG_SWATCHES,
  pixelColour,
  swatchPixels,
} from './pictures.ts';
import { renderPixels } from './png.ts';
import { decodeLabels, strokeFontText, visualToLogical } from './shx.ts';
import { turnedCorners } from './symbols.ts';

export type Matrix = [number, number, number, number, number, number];

/** A sheet may hold at most this many path coordinates. */
const MAX_COORDS = 12_000_000;
const MAX_LABELS = 200_000;
const MAX_FORM_DEPTH = 12;
/** The longest side a sheet may have, in points: 200 inches at a unit of 20. */
const MAX_SHEET = 288_000;
/** The most layers a sheet learns from its pages when the catalog lists none. */
const MAX_LAYERS = 10_000;
/** The most picture boxes a sheet keeps; the count goes on past it. */
export const MAX_PICTURES = 5000;
/**
 * A picture the size of a legend sample, on paper: 4 to 60 mm long, at most
 * 15 mm across, and at least twice as long as it is across.
 */
const SWATCH_PICTURE = {
  min: 4 / MM_PER_PT,
  max: 60 / MM_PER_PT,
  across: 15 / MM_PER_PT,
};
/** Cells along each side when measuring how much pictures cover. */
const SHARE_CELLS = 100;

/**
 * How much of a sheet the boxes cover, from 0 to 1, on a grid of cells: a
 * box covers the cells whose centre it holds. Overlaps count once.
 */
export function pictureShare(
  boxes: readonly Box[],
  width: number,
  height: number,
): number {
  if (!boxes.length || width <= 0 || height <= 0) return 0;
  const n = SHARE_CELLS;
  const cells = new Uint8Array(n * n);
  let covered = 0;
  for (const b of boxes) {
    const c0 = Math.max(0, Math.ceil((b.x0 / width) * n - 0.5));
    const c1 = Math.min(n - 1, Math.floor((b.x1 / width) * n - 0.5));
    const r0 = Math.max(0, Math.ceil((b.y0 / height) * n - 0.5));
    const r1 = Math.min(n - 1, Math.floor((b.y1 / height) * n - 0.5));
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++)
        if (!cells[r * n + c]) {
          cells[r * n + c] = 1;
          covered++;
        }
    if (covered === n * n) break;
  }
  return covered / (n * n);
}
const CURVE_STEPS = 8;

export class DrawingTooLarge extends Error {
  constructor() {
    super('the page holds too much geometry');
    this.name = 'DrawingTooLarge';
  }
}

export class DeadlinePassed extends Error {
  constructor() {
    super('the deadline passed');
    this.name = 'DeadlinePassed';
  }
}

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

/** Default user space to sheet coordinates. */
export function baseMatrix(page: Page): {
  matrix: Matrix;
  width: number;
  height: number;
} {
  const [x0, y0, x1, y1] = page.box;
  const u = page.userUnit;
  const w = (x1 - x0) * u;
  const h = (y1 - y0) * u;
  switch (page.rotate) {
    case 90:
      return { matrix: [0, u, u, 0, -u * y0, -u * x0], width: h, height: w };
    case 180:
      return { matrix: [-u, 0, 0, u, u * x1, -u * y0], width: w, height: h };
    case 270:
      return { matrix: [0, -u, -u, 0, u * y1, u * x1], width: h, height: w };
    default:
      return { matrix: [u, 0, 0, -u, -u * x0, u * y1], width: w, height: h };
  }
}

interface GState {
  ctm: Matrix;
  stroke: number;
  fill: number;
  width: number;
  /** The dash array in user space; empty for a solid line. */
  dash: readonly number[];
  /** The box around what is drawn, in sheet coordinates, or null for all. */
  clip: Clip | null;
  /** The clips on it that are no upright box. */
  shapes: readonly ClipShape[];
}

type Clip = readonly [number, number, number, number];

/** What two clips leave: the box both hold. */
const clipTo = (was: Clip | null, next: Clip): Clip =>
  was
    ? [
        Math.max(was[0], next[0]),
        Math.max(was[1], next[1]),
        Math.min(was[2], next[2]),
        Math.min(was[3], next[3]),
      ]
    : next;

/** The box around some points, or null when there is none. */
function around(paths: ReadonlyArray<readonly number[]>): Clip | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const pts of paths)
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const x = pts[i] as number;
      const y = pts[i + 1] as number;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  return Number.isFinite(x0 + y0 + x1 + y1) ? [x0, y0, x1, y1] : null;
}

/** Whether a clip's outline is one upright box, which the box around it is. */
function upright(rings: ReadonlyArray<readonly number[]>): boolean {
  const [ring] = rings;
  if (rings.length !== 1 || !ring) return false;
  const box = around(rings);
  if (!box) return false;
  let corners = ring.length / 2;
  if (
    corners === 5 &&
    Math.abs((ring[0] as number) - (ring[8] as number)) < 0.01 &&
    Math.abs((ring[1] as number) - (ring[9] as number)) < 0.01
  )
    corners = 4;
  if (corners !== 4) return false;
  const near = (v: number, w: number) => Math.abs(v - w) < 0.01;
  const at = (i: number): string =>
    `${near(ring[i * 2] as number, box[0]) ? 0 : near(ring[i * 2] as number, box[2]) ? 1 : 2}${near(ring[i * 2 + 1] as number, box[1]) ? 0 : near(ring[i * 2 + 1] as number, box[3]) ? 1 : 2}`;
  return ['00011110', '00101101'].some((turn) =>
    (turn + turn).includes([0, 1, 2, 3].map(at).join('')),
  );
}

/** How many steps a clip's outline takes for each step of a drawn curve. */
const FINER = 8;

/** A ring with each of its curves, given by where it starts, drawn finer. */
function smooth(ring: readonly number[], curves: readonly number[]): number[] {
  const out: number[] = [];
  let from = 0;
  // A cubic goes through four of its own points in one way alone.
  const nodes = [0, 2, 5, CURVE_STEPS];
  for (const at of curves) {
    for (let i = from; i < at + 2; i++) out.push(ring[i] as number);
    for (let step = 1; step < CURVE_STEPS * FINER; step++)
      for (const axis of [0, 1]) {
        const t = step / FINER;
        let v = 0;
        for (const p of nodes) {
          let share = ring[at + p * 2 + axis] as number;
          for (const q of nodes) if (q !== p) share *= (t - q) / (p - q);
          v += share;
        }
        out.push(v);
      }
    from = at + CURVE_STEPS * 2;
  }
  for (let i = from; i < ring.length; i++) out.push(ring[i] as number);
  return out;
}

/** The most clips of another outline than a box that are kept on one drawing. */
const MAX_SHAPES = 256;

/** One more clip; past the most that are kept nothing counts as shown. */
function addShape(gs: GState, shape: ClipShape): void {
  if (gs.shapes.length < MAX_SHAPES) gs.shapes = [...gs.shapes, shape];
  else gs.clip = [0, 0, 0, 0];
}

/** The most entries of a dash array that are kept; real linetypes use few. */
const MAX_DASH = 8;
/** The longest dash or gap kept, in points; longer ones are cut to it. */
const MAX_DASH_PT = 100_000;
const SOLID: readonly number[] = [];

/**
 * A dash array as a list of lengths, or empty when it draws a solid line:
 * when it is empty, all zeros, or holds a length that is not a real one.
 */
function dashArray(items: readonly unknown[]): readonly number[] {
  const values = items.slice(0, MAX_DASH).map(num);
  if (
    values.some((v) => !(v >= 0) || !Number.isFinite(v)) ||
    !values.some((v) => v > 0)
  )
    return SOLID;
  return values;
}

/** "6-3": a dash array scaled to the sheet, each length to a tenth of a point. */
function dashText(dash: readonly number[], scale: number): string {
  if (!dash.length) return '';
  return dash
    .map((v) => String(Math.round(Math.min(v * scale, MAX_DASH_PT) * 10) / 10))
    .join('-');
}

/** A filled band this wide, in points, may be a pipe. */
const BAND_WIDTH = { min: 0.15, max: 12 };
/**
 * A filled band this wide, in points, may be a wall. The upper end is a
 * thick wall on a large-scale sheet; a room painted solid is wider.
 */
const WALL_WIDTH = { min: 0.4, max: 90 };
/** A wall band is at least this many times as long as it is thick. */
const WALL_ASPECT = 2;
/** A band is at least this many times as long as it is wide. */
const BAND_LENGTH = 6;
/**
 * A shorter band, at least as long as it is wide, is a piece of pipe only
 * as one half of a pipe drawn in two halves, and only when it is square cut:
 * it fills this share of its box. A ring round a joint has no half beside
 * it, and half a round symbol fills less.
 */
const SHORT_FULL = 0.9;
/** The most corners a band's outline may have. */
const BAND_CORNERS = 64;
/** A band fills at least this share of the box along it: not a bend or a wedge. */
const BAND_FULL = 0.75;

interface BandGeometry {
  width: number;
  /** Length along the middle: the area divided by the thickness. */
  length: number;
  /** How much of the oriented box the shape fills. */
  full: number;
  short: boolean;
  /** The centre line, as long as `length`. A mitred end counts to its middle. */
  pts: number[];
  /** The oriented rectangle, closed. The long sides are the band's faces. */
  ring: number[];
}

/**
 * The oriented box of a straight filled shape whose thickness is between
 * `minWidth` and `maxWidth`, in points. Null for any other shape.
 */
function bandGeometry(
  pts: readonly number[],
  minWidth: number,
  maxWidth: number,
): BandGeometry | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const x = pts[i] as number;
    const y = pts[i + 1] as number;
    const n = xs.length;
    if (
      n &&
      Math.abs(x - (xs[n - 1] as number)) < 1e-6 &&
      Math.abs(y - (ys[n - 1] as number)) < 1e-6
    )
      continue;
    xs.push(x);
    ys.push(y);
  }
  if (
    xs.length > 1 &&
    Math.abs((xs[0] as number) - (xs[xs.length - 1] as number)) < 1e-6 &&
    Math.abs((ys[0] as number) - (ys[ys.length - 1] as number)) < 1e-6
  ) {
    xs.pop();
    ys.pop();
  }
  const n = xs.length;
  if (n < 4 || n > BAND_CORNERS) return null;
  let twice = 0;
  let cx = 0;
  let cy = 0;
  let longest = 0;
  let ex = 0;
  let ey = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x = xs[i] as number;
    const y = ys[i] as number;
    const dx = (xs[j] as number) - x;
    const dy = (ys[j] as number) - y;
    twice += x * (ys[j] as number) - (xs[j] as number) * y;
    const edge = Math.hypot(dx, dy);
    if (edge > longest) {
      longest = edge;
      ex = dx / edge;
      ey = dy / edge;
    }
    cx += x;
    cy += y;
  }
  const area = Math.abs(twice) / 2;
  if (!(area > 0) || !(longest > 0)) return null;
  cx /= n;
  cy /= n;
  // The band runs along its longest side, or along the spread of its corners
  // when that side is cut into pieces: whichever makes it thinner.
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = (xs[i] as number) - cx;
    const dy = (ys[i] as number) - cy;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const spread = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let best: {
    ux: number;
    uy: number;
    lo: number;
    hi: number;
    a: number;
    b: number;
  } | null = null;
  for (const [ux, uy] of [
    [ex, ey],
    [Math.cos(spread), Math.sin(spread)],
  ] as const) {
    let lo = Infinity;
    let hi = -Infinity;
    let a = Infinity;
    let b = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = xs[i] as number;
      const y = ys[i] as number;
      const t = x * ux + y * uy;
      const s = -x * uy + y * ux;
      if (t < lo) lo = t;
      if (t > hi) hi = t;
      if (s < a) a = s;
      if (s > b) b = s;
    }
    if (!best || b - a < best.b - best.a) best = { ux, uy, lo, hi, a, b };
  }
  if (!best) return null;
  const { ux, uy, lo, hi, a, b } = best;
  const width = b - a;
  if (!(width >= minWidth && width <= maxWidth) || !(hi > lo)) return null;
  const full = area / ((hi - lo) * width);
  const length = area / width;
  const at = (t: number, s: number): [number, number] => [
    t * ux - s * uy,
    t * uy + s * ux,
  ];
  const corners = [at(lo, a), at(hi, a), at(hi, b), at(lo, b)];
  const ring: number[] = [];
  for (const [x, y] of corners) ring.push(x, y);
  const [x0, y0] = corners[0] as [number, number];
  ring.push(x0, y0);
  const t = (lo + hi) / 2;
  const s = (a + b) / 2;
  const mx = t * ux - s * uy;
  const my = t * uy + s * ux;
  return {
    width,
    length,
    full,
    short: length < BAND_LENGTH * width,
    pts: [
      mx - (ux * length) / 2,
      my - (uy * length) / 2,
      mx + (ux * length) / 2,
      my + (uy * length) / 2,
    ],
    ring,
  };
}

/**
 * The line along the middle of a thin straight filled shape, the way some
 * programs export a pipe: as long as the band, and as wide as it. Null for
 * any other shape. A mitred end counts to its middle. A short band is a pipe
 * only as one of two halves; see `joinHalfBands`.
 */
export function bandCentre(
  pts: readonly number[],
): { width: number; pts: number[]; short: boolean } | null {
  const band = bandGeometry(pts, BAND_WIDTH.min, BAND_WIDTH.max);
  if (!band || band.full < BAND_FULL) return null;
  if (band.short && (band.length < band.width || band.full < SHORT_FULL))
    return null;
  return { width: band.width, short: band.short, pts: band.pts };
}

/**
 * A filled band `area` can use as a wall. Pale fills are tints. A thin
 * coloured band is also a pipe, kept as a centre line; `area` uses these
 * edges only when the thickness is a wall's. The ring is the band's edges,
 * not its centre, and the width is the thickness as drawn.
 */
function wallBandFrom(
  pts: readonly number[],
  layer: number,
  color: number,
): WallBand | null {
  if (isPale(color)) return null;
  const band = bandGeometry(pts, WALL_WIDTH.min, WALL_WIDTH.max);
  if (!band || band.full < BAND_FULL) return null;
  if (!(band.length >= band.width * WALL_ASPECT)) return null;
  return { layer, color, width: band.width, pts: band.ring };
}

/** Two half bands lie side by side to this share of their summed width. */
const HALF_SLACK = 0.15;
/** Two half bands overlap along at least this share of the shorter. */
const HALF_OVERLAP = 0.8;
const BAND_CELL = 64;

/** A line read from a band; a short one is kept only as half of a pipe. */
export interface BandPiece extends Stroke {
  short?: boolean;
}

/**
 * Bands that are the two halves of one pipe, as some programs export it:
 * the same layer and colour, parallel, touching along their length and
 * overlapping along most of it. Each pair becomes one band along the pipe's
 * middle, as wide as both; a short band with no half beside it is dropped.
 * Widths are then rounded to a tenth of a point, so one pipe size is one
 * line style.
 */
export function joinHalfBands(bands: readonly BandPiece[]): Stroke[] {
  const n = bands.length;
  const ux = new Float64Array(n);
  const uy = new Float64Array(n);
  const len = new Float64Array(n);
  const cells = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const b = bands[i] as Stroke;
    const [x0, y0, x1, y1] = b.pts as [number, number, number, number];
    const l = Math.hypot(x1 - x0, y1 - y0);
    len[i] = l;
    ux[i] = l ? (x1 - x0) / l : 1;
    uy[i] = l ? (y1 - y0) / l : 0;
    const r = b.width;
    for (
      let gx = Math.floor((Math.min(x0, x1) - r) / BAND_CELL);
      gx <= Math.floor((Math.max(x0, x1) + r) / BAND_CELL);
      gx++
    )
      for (
        let gy = Math.floor((Math.min(y0, y1) - r) / BAND_CELL);
        gy <= Math.floor((Math.max(y0, y1) + r) / BAND_CELL);
        gy++
      ) {
        const k = `${b.layer}|${b.color}|${gx}|${gy}`;
        const list = cells.get(k);
        if (list) list.push(i);
        else cells.set(k, [i]);
      }
  }
  const taken = new Uint8Array(n);
  const out: Stroke[] = [];
  const round = (b: BandPiece, width = b.width): Stroke => ({
    layer: b.layer,
    color: b.color,
    width: Math.max(0.1, Math.round(width * 10) / 10),
    dash: b.dash,
    pts: b.pts,
  });
  for (let i = 0; i < n; i++) {
    if (taken[i]) continue;
    const a = bands[i] as BandPiece;
    const aux = ux[i] as number;
    const auy = uy[i] as number;
    const alen = len[i] as number;
    const [ax, ay] = a.pts as [number, number];
    const mx = ((a.pts[0] as number) + (a.pts[2] as number)) / 2;
    const my = ((a.pts[1] as number) + (a.pts[3] as number)) / 2;
    let match = -1;
    const seen = new Set<number>();
    const gx = Math.floor(mx / BAND_CELL);
    const gy = Math.floor(my / BAND_CELL);
    // The partner covers most of this band, so it reaches the cells round
    // the middle of it.
    for (let dx = -1; dx <= 1 && match < 0; dx++)
      for (let dy = -1; dy <= 1 && match < 0; dy++) {
        for (const j of cells.get(
          `${a.layer}|${a.color}|${gx + dx}|${gy + dy}`,
        ) ?? []) {
          if (j <= i || taken[j] || seen.has(j)) continue;
          seen.add(j);
          const b = bands[j] as Stroke;
          if (
            Math.abs(aux * (uy[j] as number) - auy * (ux[j] as number)) > 0.02
          )
            continue;
          const [bx, by, cx, cy] = b.pts as [number, number, number, number];
          // Across: from this band's line to the other's.
          const across =
            -((bx + cx) / 2 - ax) * auy + ((by + cy) / 2 - ay) * aux;
          const half = (a.width + b.width) / 2;
          if (Math.abs(Math.abs(across) - half) > HALF_SLACK * half * 2)
            continue;
          // Along: the overlap of the two on this band's line.
          const t0 = (bx - ax) * aux + (by - ay) * auy;
          const t1 = (cx - ax) * aux + (cy - ay) * auy;
          const overlap =
            Math.min(alen, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
          if (overlap < HALF_OVERLAP * Math.min(alen, len[j] as number))
            continue;
          match = j;
          break;
        }
      }
    if (match < 0) {
      if (!a.short) out.push(round(a));
      continue;
    }
    taken[match] = 1;
    const b = bands[match] as Stroke;
    const [bx, by, cx, cy] = b.pts as [number, number, number, number];
    const t0 = (bx - ax) * aux + (by - ay) * auy;
    const t1 = (cx - ax) * aux + (cy - ay) * auy;
    const lo = Math.min(0, t0, t1);
    const hi = Math.max(alen, t0, t1);
    // The middle of the pipe: halfway between the two halves' lines.
    const across = -((bx + cx) / 2 - ax) * auy + ((by + cy) / 2 - ay) * aux;
    const ox = ax - auy * (across / 2);
    const oy = ay + aux * (across / 2);
    out.push(
      round({
        ...a,
        width: a.width + b.width,
        pts: [ox + aux * lo, oy + auy * lo, ox + aux * hi, oy + auy * hi],
      }),
    );
  }
  return out;
}

/** A band end is carried to a corner at most this many widths away. */
const CORNER_REACH = 1.5;
/** Bands meet at a corner when they turn by at least this sine (about 17°). */
const CORNER_TURN = 0.3;

/**
 * Carry each band's ends through the fitting at a bend or a branch, to
 * where its middle line meets the middle line of the pipe it turns into, as
 * a takeoff measures pipe through its fittings. An end moves only when that
 * point lies just beyond it, within a width and a half of both pipes.
 */
export function meetAtCorners(bands: Stroke[]): void {
  const ends = new Map<string, number[]>();
  const cellOf = (x: number, y: number) =>
    `${Math.floor(x / BAND_CELL)}|${Math.floor(y / BAND_CELL)}`;
  bands.forEach((b, i) => {
    for (const k of [0, 2]) {
      const key = cellOf(b.pts[k] as number, b.pts[k + 1] as number);
      const list = ends.get(key);
      if (list) list.push(i);
      else ends.set(key, [i]);
    }
  });
  const moved: Array<[number, number, number, number]> = [];
  bands.forEach((a, i) => {
    const [ax, ay, bx, by] = a.pts as [number, number, number, number];
    const length = Math.hypot(bx - ax, by - ay);
    if (!length) return;
    const ux = (bx - ax) / length;
    const uy = (by - ay) / length;
    for (const end of [0, 1]) {
      const ex = end ? bx : ax;
      const ey = end ? by : ay;
      let best = Infinity;
      const gx = Math.floor(ex / BAND_CELL);
      const gy = Math.floor(ey / BAND_CELL);
      const seen = new Set<number>();
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const j of ends.get(`${gx + dx}|${gy + dy}`) ?? []) {
            if (j === i || seen.has(j)) continue;
            seen.add(j);
            const o = bands[j] as Stroke;
            if (o.layer !== a.layer || o.color !== a.color) continue;
            const [cx, cy, dx2, dy2] = o.pts as [
              number,
              number,
              number,
              number,
            ];
            const m = Math.hypot(dx2 - cx, dy2 - cy);
            if (!m) continue;
            const vx = (dx2 - cx) / m;
            const vy = (dy2 - cy) / m;
            const cross = ux * vy - uy * vx;
            if (Math.abs(cross) < CORNER_TURN) continue;
            // Where the two middle lines cross, along each from its start.
            const t = ((cx - ax) * vy - (cy - ay) * vx) / cross;
            const u = ((cx - ax) * uy - (cy - ay) * ux) / cross;
            const reach = CORNER_REACH * Math.max(a.width, o.width);
            const beyond = end ? t - length : -t;
            const off = u < 0 ? -u : u > m ? u - m : 0;
            if (beyond >= 0 && beyond <= reach && off <= reach && beyond < best)
              best = beyond;
          }
      if (best < Infinity)
        moved.push([
          i,
          end * 2,
          ex + (end ? ux : -ux) * best,
          ey + (end ? uy : -uy) * best,
        ]);
    }
  });
  // Moved after all are found, so each end is measured from where it was drawn.
  for (const [i, k, x, y] of moved) {
    const b = bands[i] as Stroke;
    b.pts = [...b.pts];
    b.pts[k] = x;
    b.pts[k + 1] = y;
  }
}

interface TextState {
  font: Font | null;
  fontName: string;
  size: number;
  tm: Matrix;
  tlm: Matrix;
  leading: number;
  charSpace: number;
  wordSpace: number;
  scale: number;
}

const num = (o: unknown): number => (typeof o === 'number' ? o : 0);

function toColor(parts: number[]): number | null {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  if (parts.length === 1) {
    const g = clamp(parts[0] as number);
    return (g << 16) | (g << 8) | g;
  }
  if (parts.length === 3)
    return (
      (clamp(parts[0] as number) << 16) |
      (clamp(parts[1] as number) << 8) |
      clamp(parts[2] as number)
    );
  if (parts.length === 4) {
    const k = 1 - (parts[3] as number);
    return (
      (clamp((1 - (parts[0] as number)) * k) << 16) |
      (clamp((1 - (parts[1] as number)) * k) << 8) |
      clamp((1 - (parts[2] as number)) * k)
    );
  }
  return null;
}

/**
 * Give each picture the size of a legend sample its one colour, when it has
 * one: some exports draw a legend's samples as pictures of a pipe. A JPEG
 * is drawn to read it, all of a sheet's in one picture; one that cannot be
 * drawn in time has no colour.
 */
function colourSwatches(
  doc: PdfDocument,
  pictures: Picture[],
  deadline: number | undefined,
  now: () => number,
): void {
  const colourOf = new Map<number, number | null>();
  const jpegs = new Map<number, Uint8Array>();
  const swatches: Picture[] = [];
  for (const p of pictures) {
    if (p.object === undefined) continue;
    const long = Math.max(p.x1 - p.x0, p.y1 - p.y0);
    const across = Math.min(p.x1 - p.x0, p.y1 - p.y0);
    if (long < SWATCH_PICTURE.min || long > SWATCH_PICTURE.max) continue;
    if (across > SWATCH_PICTURE.across || long < across * 2) continue;
    swatches.push(p);
    if (colourOf.has(p.object) || jpegs.has(p.object)) continue;
    const pixels = swatchPixels(doc, p);
    if (pixels && 'jpeg' in pixels) {
      if (jpegs.size < MAX_JPEG_SWATCHES) jpegs.set(p.object, pixels.jpeg);
      else colourOf.set(p.object, null);
    } else colourOf.set(p.object, pixels ? pixelColour(pixels.rgb, 3) : null);
  }
  if (jpegs.size) {
    const objects = [...jpegs.keys()];
    const sheet = jpegSwatchSheet([...jpegs.values()]);
    const left = deadline === undefined ? Infinity : deadline - now();
    const rgba = renderPixels(sheet.svg, sheet.width, sheet.height, left);
    objects.forEach((object, i) => {
      colourOf.set(
        object,
        rgba
          ? pixelColour(jpegCell(rgba, sheet.width, sheet.across, i), 4)
          : null,
      );
    });
  }
  for (const p of swatches) {
    const color = colourOf.get(p.object as number);
    if (color !== null && color !== undefined) p.color = color;
  }
}

export interface ReadOptions {
  /** Read ink on switched-off layers too, for inspection and edit verification. */
  includeOff?: boolean;
  /** Epoch milliseconds after which reading stops with DeadlinePassed. */
  deadline?: number;
  now?: () => number;
  /** Told where in the content each path and string comes from, for editing. */
  trace?: Trace;
}

/** A string shown on the sheet, and the state it was shown in. */
export interface Shown {
  /** The showing operator with its operands: bytes [start, end) of the content. */
  start: number;
  end: number;
  /** The operator: Tj, TJ, ' or ". */
  word: string;
  /** Which string of a TJ array, counting strings only; 0 otherwise. */
  part: number;
  /** 0 for the page's own content, more inside a form. */
  depth: number;
  /** The form placement whose content holds the bytes; null for the page's own. */
  where: FormPlacement | null;
  font: Font;
  /** The font's name in the resources the content was read with. */
  fontName: string;
  /** Text space to the sheet where the string starts, before the font size. */
  matrix: Matrix;
  /** Fill colour, 0xRRGGBB. */
  fill: number;
  size: number;
  /** Horizontal scaling, 1 for 100%. */
  scale: number;
  charSpace: number;
  wordSpace: number;
  /** How far the string moves the text position, in text space. */
  advance: number;
  /** The string as stored, decoded: what it adds to its label's raw text. */
  text: string;
}

/**
 * One drawing of a form XObject: the `Do` operator that drew it, in the
 * content of `parent` (null for the page's own content). A form drawn twice
 * has two placements, so an edit can tell which copy it changes.
 */
export interface FormPlacement {
  parent: FormPlacement | null;
  /** The form's name in `resources`, the dictionary the `Do` was read with. */
  name: string;
  resources: Dict;
  /** The form's object, when the resources name it by reference. */
  ref: Ref | null;
  form: Stream;
  /** The resources the form's own content is read with: its own, or inherited. */
  own: Dict;
  /** The `Do` operator with its operand: bytes [doStart, doEnd) of the parent's content. */
  doStart: number;
  doEnd: number;
  /** 1 for a form the page draws, more for one inside another form. */
  depth: number;
}

export interface Trace {
  /**
   * A path is painted from bytes [start, end) of the content at `depth` (0
   * the page's own); it made strokes [strokeFrom, strokeTo) and fills
   * [fillFrom, fillTo) of the sheet. `where` names the form placement whose
   * content holds the bytes, null for the page's own.
   */
  paint(
    start: number,
    end: number,
    ctm: Matrix,
    depth: number,
    strokeFrom: number,
    strokeTo: number,
    fillFrom: number,
    fillTo: number,
    where: FormPlacement | null,
  ): void;
  /** A string was shown as part of `label`. */
  comment?(label: Label, ref: Ref): void;
  show(label: Label, shown: Shown): void;
  /**
   * A colour was set: `color` as the sheet keeps it (0xRRGGBB), and the
   * operands as read, one for grey, three for RGB, four for CMYK.
   */
  color?(stroking: boolean, color: number, operands: readonly number[]): void;
}

/** The file's layers in catalog order, with those off by default marked. */
export function readLayers(doc: PdfDocument): {
  layers: Layer[];
  byObject: Map<number, number>;
} {
  const layers: Layer[] = [];
  const byObject = new Map<number, number>();
  const props = doc.dict(doc.catalog.get('OCProperties'));
  if (!props) return { layers, byObject };
  const config = doc.dict(props.get('D'));
  const off = new Set<number>();
  const base = config?.get('BaseState');
  const allOff = base instanceof Name && base.name === 'OFF';
  for (const o of doc.array(config?.get('OFF')))
    if (o instanceof Ref) off.add(o.num);
  const on = new Set<number>();
  for (const o of doc.array(config?.get('ON')))
    if (o instanceof Ref) on.add(o.num);
  for (const o of doc.array(props.get('OCGs'))) {
    if (!(o instanceof Ref) || byObject.has(o.num)) continue;
    const group = doc.dict(o);
    if (!group) continue;
    byObject.set(o.num, layers.length);
    layers.push({
      name: doc.text(group.get('Name')) ?? `layer ${layers.length + 1}`,
      hidden: allOff ? !on.has(o.num) : off.has(o.num),
    });
  }
  return { layers, byObject };
}

interface TextRun {
  raw: string;
  unreadable: boolean;
  unreliable: boolean;
  layer: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  dirX: number;
  dirY: number;
  em: number;
  vertical: boolean;
  /** Where the run is written, when the reader is traced. */
  shown?: Shown;
}

/** Runs at most this far apart, in em, are one label. */
const BASELINE_GAP = 0.3;
/** A gap wider than this is a word space inside the joined label. */
const BASELINE_SPACE = 0.25;

interface JoinedRun {
  label: Label;
  unreadable: boolean;
  /** The runs, in the order they sit along the baseline. */
  runs: TextRun[];
}

function angleKey(run: TextRun): number {
  const deg = (Math.atan2(run.dirY, run.dirX) * 180) / Math.PI;
  return Math.round(deg / 10) * 10;
}

function sameBaseline(a: TextRun, b: TextRun): boolean {
  if (a.layer !== b.layer) return false;
  if (Math.abs(a.dirX - b.dirX) + Math.abs(a.dirY - b.dirY) > 0.02)
    return false;
  const em = Math.min(a.em, b.em);
  if (!(em > 0) || Math.max(a.em, b.em) > em * 1.25) return false;
  const off = (b.startX - a.startX) * a.dirY - (b.startY - a.startY) * a.dirX;
  if (Math.abs(off) > BASELINE_GAP * em) return false;
  const gap = (b.startX - a.endX) * a.dirX + (b.startY - a.endY) * a.dirY;
  return gap <= BASELINE_GAP * em && gap >= -BASELINE_GAP * em;
}

function mergeRuns(cluster: TextRun[]): JoinedRun {
  let raw = '';
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let unreadable = false;
  let unreliable = false;
  for (let i = 0; i < cluster.length; i++) {
    const run = cluster[i] as TextRun;
    if (i > 0) {
      const prev = cluster[i - 1] as TextRun;
      const em = Math.min(prev.em, run.em);
      const gap =
        (run.startX - prev.endX) * prev.dirX +
        (run.startY - prev.endY) * prev.dirY;
      if (gap > BASELINE_SPACE * em) raw += ' ';
    }
    raw += run.raw;
    unreadable ||= run.unreadable;
    unreliable ||= run.unreliable;
    if (run.x0 < x0) x0 = run.x0;
    if (run.y0 < y0) y0 = run.y0;
    if (run.x1 > x1) x1 = run.x1;
    if (run.y1 > y1) y1 = run.y1;
  }
  const first = cluster[0] as TextRun;
  return {
    unreadable,
    runs: cluster,
    label: {
      text: '',
      raw,
      source: 'text',
      layer: first.layer,
      x0,
      y0,
      x1,
      y1,
      vertical: first.vertical,
      ...(unreliable ? { unreliable: true } : {}),
    },
  };
}

/**
 * Join runs that share a baseline before right-to-left reordering. A quote
 * mark is often its own run, placed by its origin, so the word is whole only
 * when the pieces are gathered in the order they sit on the sheet.
 */
function joinBaselineRuns(runs: readonly TextRun[]): JoinedRun[] {
  const groups = new Map<number, TextRun[]>();
  for (const run of runs) {
    const key = angleKey(run);
    const list = groups.get(key);
    if (list) list.push(run);
    else groups.set(key, [run]);
  }
  const joined: JoinedRun[] = [];
  for (const [deg, list] of groups) {
    const theta = (deg * Math.PI) / 180;
    const dx = Math.cos(theta);
    const dy = Math.sin(theta);
    const along = (run: TextRun) => run.startX * dx + run.startY * dy;
    const base = (run: TextRun) => run.startX * dy - run.startY * dx;
    const sorted = [...list].sort(
      (a, b) => base(a) - base(b) || along(a) - along(b),
    );
    let row: TextRun[] = [];
    let rowBase = 0;
    const finishRow = () => {
      if (!row.length) return;
      const line = [...row].sort((a, b) => along(a) - along(b));
      let cluster: TextRun[] = [];
      const finishCluster = () => {
        const prev = cluster[cluster.length - 1];
        if (prev) joined.push(mergeRuns(cluster));
        cluster = [];
      };
      for (const run of line) {
        const prev = cluster[cluster.length - 1];
        if (prev && sameBaseline(prev, run)) cluster.push(run);
        else {
          finishCluster();
          cluster = [run];
        }
      }
      finishCluster();
      row = [];
    };
    for (const run of sorted) {
      const at = base(run);
      const em = row[0] ? Math.min(row[0].em, run.em) : run.em;
      if (row.length && Math.abs(at - rowBase) > BASELINE_GAP * em) finishRow();
      if (!row.length) rowBase = at;
      row.push(run);
    }
    finishRow();
  }
  return joined;
}

/** Labels off the page are dropped while less than this share of line ink is off it. */
const OFF_PAGE_INK = 0.1;

/** The share of the strokes' length that lies wholly off the page. */
function inkOffPage(
  strokes: readonly Stroke[],
  width: number,
  height: number,
): number {
  let on = 0;
  let off = 0;
  for (const { pts } of strokes) {
    let length = 0;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const x = pts[i] as number;
      const y = pts[i + 1] as number;
      if (i)
        length += Math.hypot(
          x - (pts[i - 2] as number),
          y - (pts[i - 1] as number),
        );
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    if (x1 >= 0 && y1 >= 0 && x0 <= width && y0 <= height) on += length;
    else off += length;
  }
  return on + off > 0 ? off / (on + off) : 0;
}

export function readSheet(
  doc: PdfDocument,
  pageIndex: number,
  options: ReadOptions = {},
): Sheet {
  const pages = doc.pages();
  const page = pages[pageIndex];
  if (!page) throw new RangeError('no such page');
  const now = options.now ?? Date.now;
  if (options.deadline !== undefined && now() > options.deadline)
    throw new DeadlinePassed();
  const { matrix: base, width, height } = baseMatrix(page);
  // A page is at most 200 inches a side times its unit; far more than that is
  // a damaged box, and would make every later step walk an absurd area.
  if (
    !(width > 0 && height > 0) ||
    !Number.isFinite(width + height) ||
    Math.max(width, height) > MAX_SHEET
  )
    throw new PdfSyntaxError('the page size is not usable');
  // Content far off the sheet is noise from a damaged file. Keep a margin of
  // one sheet on every side, and count what falls outside.
  const reach = Math.max(width, height);
  const within = (x: number, y: number): boolean =>
    x >= -reach && x <= width + reach && y >= -reach && y <= height + reach;
  let outside = 0;
  /**
   * Labels wholly off the page are not on the sheet: a viewer never shows
   * them, and a legend or a plan must not read them. They are set aside, and
   * dropped at the end unless the drawing itself runs off the page.
   */
  let offPage = 0;
  const offTexts: Array<{ label: Label; runs: JoinedRun['runs'] }> = [];
  const offComments: Label[] = [];
  let offUnreadable = 0;
  const onPage = (box: { x0: number; y0: number; x1: number; y1: number }) =>
    box.x1 >= 0 && box.y1 >= 0 && box.x0 <= width && box.y0 <= height;
  /** A label lies on or near the sheet and is no larger than it. */
  const labelFits = (box: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }): boolean =>
    within(box.x0, box.y0) &&
    within(box.x1, box.y1) &&
    box.x1 - box.x0 <= width &&
    box.y1 - box.y0 <= height;
  const { layers, byObject } = readLayers(doc);
  const strokes: Stroke[] = [];
  /** Lines read from thin filled bands, joined in pairs at the end. */
  const bands: BandPiece[] = [];
  const fills: Fill[] = [];
  /** Straight filled bands, kept as their edges for `area`. */
  const wallBands: WallBand[] = [];
  const texts: Label[] = [];
  const textRuns: TextRun[] = [];
  let unreadableText = 0;
  const skipped = new Set<string>();
  let images = 0;
  const pictures: Picture[] = [];
  // A picture fills the unit square of its transform.
  const picture = (
    ctm: Matrix,
    cut: Clip | null,
    shapes: readonly ClipShape[],
    object?: number,
  ) => {
    images++;
    if (pictures.length >= MAX_PICTURES) return;
    const xs = [
      ctm[4],
      ctm[0] + ctm[4],
      ctm[2] + ctm[4],
      ctm[0] + ctm[2] + ctm[4],
    ];
    const ys = [
      ctm[5],
      ctm[1] + ctm[5],
      ctm[3] + ctm[5],
      ctm[1] + ctm[3] + ctm[5],
    ];
    const all: Clip = [
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs),
      Math.max(...ys),
    ];
    const [x0, y0, x1, y1] = clipTo(all, [0, 0, width, height]);
    const clip = clipTo(cut, [0, 0, width, height]);
    if (x1 > x0 && y1 > y0 && Number.isFinite(x0 + x1 + y0 + y1))
      pictures.push({
        x0,
        y0,
        x1,
        y1,
        ...(object === undefined ? {} : { object, matrix: [...ctm] }),
        ...(clip[0] > all[0] ||
        clip[1] > all[1] ||
        clip[2] < all[2] ||
        clip[3] < all[3]
          ? { clip }
          : {}),
        ...(shapes.length ? { shapes } : {}),
      });
  };
  let coords = 0;
  const formCache = new Map<Stream, Uint8Array>();
  const fontCache = new Map<Dict, Font>();

  const groupIndex = (target: Obj | undefined): number => {
    if (target instanceof Ref) {
      const known = byObject.get(target.num);
      if (known !== undefined) return known;
    }
    const dict = doc.dict(target);
    if (!dict) return -1;
    // A layer the catalog does not list: a tool that joins sheets into one
    // file drops the list, and each page still names its own layers.
    const type = dict.get('Type');
    if (
      target instanceof Ref &&
      type instanceof Name &&
      type.name === 'OCG' &&
      layers.length < MAX_LAYERS
    ) {
      byObject.set(target.num, layers.length);
      layers.push({
        name: doc.text(dict.get('Name')) ?? `layer ${layers.length + 1}`,
        hidden: false,
      });
      return layers.length - 1;
    }
    return -1;
  };

  /** Attribute a membership to a visible group if possible. */
  const ocLayer = (target: Obj | undefined): number => {
    const own = groupIndex(target);
    if (own >= 0 || !target) return own;
    const members = doc.dict(target)?.get('OCGs');
    const list = doc.resolve(members ?? null);
    if (!Array.isArray(list)) return groupIndex(members);
    let first = -1;
    for (const member of list) {
      const layer = groupIndex(member);
      if (layer < 0) continue;
      if (options.includeOff || !layers[layer]?.hidden) return layer;
      if (first < 0) first = layer;
    }
    return first;
  };

  // A marked sequence can belong to one group or to several with a
  // visibility policy. Its display state is separate from its layer name.
  const isOff = (target: Obj | undefined): boolean => {
    if (!target || options.includeOff) return false;
    const groupOff = (group: Obj): boolean =>
      group instanceof Ref &&
      layers[byObject.get(group.num) ?? -1]?.hidden === true;
    if (groupOff(target)) return true;
    const dict = doc.dict(target);
    const membership = dict?.get('OCGs');
    let termsRead = 0;
    const visible = (expr: Obj, depth: number): boolean => {
      if (++termsRead > MAX_LAYERS) throw new DrawingTooLarge();
      const value = doc.resolve(expr);
      if (!Array.isArray(value)) return !groupOff(expr);
      if (depth >= MAX_FORM_DEPTH) throw new DrawingTooLarge();
      const [op, ...terms] = value;
      if (!(op instanceof Name)) return true;
      if (op.name === 'Not' && terms.length === 1)
        return !visible(terms[0] as Obj, depth + 1);
      if (op.name === 'And')
        return terms.every((term) => visible(term, depth + 1));
      if (op.name === 'Or')
        return terms.some((term) => visible(term, depth + 1));
      return true;
    };
    const expr = dict?.get('VE');
    if (expr) return !visible(expr, 0);
    if (!membership) return false;
    const resolved = doc.resolve(membership);
    const groups = Array.isArray(resolved) ? resolved : [membership];
    const policy = dict?.get('P');
    switch (policy instanceof Name ? policy.name : 'AnyOn') {
      case 'AllOn':
        return groups.some(groupOff);
      case 'AnyOff':
        return !groups.some(groupOff);
      case 'AllOff':
        return !groups.every(groupOff);
      default:
        return groups.every(groupOff);
    }
  };

  const run = (
    data: Uint8Array,
    resources: Dict,
    start: GState,
    outerLayer: number,
    depth: number,
    where: FormPlacement | null,
  ): void => {
    const lex = new Lexer(data);
    const stack: GState[] = [];
    let gs: GState = { ...start };
    const layerStack: Array<[number, boolean]> = [];
    let hidden = false;
    let layer = outerLayer;
    const operands: Array<Obj | Keyword> = [];
    // The path under construction, already in sheet coordinates.
    let subpaths: number[][] = [];
    // Where each curve of the path starts, for a clip that follows it closely.
    let curves: Array<[number[], number]> = [];
    let current: number[] | null = null;
    let startX = 0;
    let startY = 0;
    let curX = 0;
    let curY = 0;
    // After a close, the next line starts a subpath at the closed one's start.
    let reopen = false;
    const text: TextState = {
      font: null,
      fontName: '',
      size: 0,
      tm: [1, 0, 0, 1, 0, 0],
      tlm: [1, 0, 0, 1, 0, 0],
      leading: 0,
      charSpace: 0,
      wordSpace: 0,
      scale: 1,
    };
    const trace = options.trace;
    // Where the current operator's operands start, and the path's first one.
    let opStart = 0;
    let pathStart = -1;
    let opEnd = 0;
    let showPart = 0;
    let showWord = '';

    const tx = (x: number, y: number): [number, number] => [
      gs.ctm[0] * x + gs.ctm[2] * y + gs.ctm[4],
      gs.ctm[1] * x + gs.ctm[3] * y + gs.ctm[5],
    ];
    const moveTo = (x: number, y: number) => {
      const [X, Y] = tx(x, y);
      current = [X, Y];
      subpaths.push(current);
      startX = X;
      startY = Y;
      curX = x;
      curY = y;
      reopen = false;
    };
    const lineTo = (x: number, y: number) => {
      if (!current) {
        if (!reopen) return moveTo(x, y);
        current = [startX, startY];
        subpaths.push(current);
        reopen = false;
      }
      const [X, Y] = tx(x, y);
      current.push(X, Y);
      curX = x;
      curY = y;
    };
    const curveTo = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      x3: number,
      y3: number,
    ) => {
      if (!current) moveTo(x1, y1);
      const x0 = curX;
      const y0 = curY;
      if (current) curves.push([current, (current as number[]).length - 2]);
      for (let i = 1; i <= CURVE_STEPS; i++) {
        const t = i / CURVE_STEPS;
        const u = 1 - t;
        const a = u * u * u;
        const b = 3 * u * u * t;
        const c = 3 * u * t * t;
        const d = t * t * t;
        const [X, Y] = tx(
          a * x0 + b * x1 + c * x2 + d * x3,
          a * y0 + b * y1 + c * y2 + d * y3,
        );
        (current as number[]).push(X, Y);
      }
      curX = x3;
      curY = y3;
    };
    const closePath = () => {
      if (current && current.length >= 4) {
        current.push(startX, startY);
        current = null;
        reopen = true;
      }
    };
    const paint = (stroke: boolean, fill: boolean, evenOdd = false) => {
      const strokeFrom = strokes.length;
      const fillFrom = fills.length;
      const scale = Math.sqrt(
        Math.abs(gs.ctm[0] * gs.ctm[3] - gs.ctm[1] * gs.ctm[2]),
      );
      const dash = dashText(gs.dash, scale);
      for (const pts of subpaths) {
        if (hidden) break;
        if (pts.length < 4) continue;
        let sane = true;
        for (let i = 0; i < pts.length && sane; i += 2)
          sane = within(pts[i] as number, pts[i + 1] as number);
        if (!sane) {
          outside++;
          continue;
        }
        coords += pts.length;
        if (coords > MAX_COORDS) throw new DrawingTooLarge();
        // A pipe some programs export as a thin filled band, not a line: it
        // is kept as a line along the band's middle too. Grey bands are
        // walls, poché and scale bars, and pale ones background tints.
        const band =
          fill && pts.length >= 8 && !isGrey(gs.fill) && !isPale(gs.fill)
            ? bandCentre(pts)
            : null;
        const wall =
          fill && pts.length >= 8 ? wallBandFrom(pts, layer, gs.fill) : null;
        // A band outlined in its own colour is drawn once, along its middle.
        if (stroke && !(band && !band.short && gs.stroke === gs.fill))
          strokes.push({
            layer,
            color: gs.stroke,
            width: gs.width * scale,
            dash,
            pts,
          });
        if (fill && pts.length >= 6) {
          let x0 = Infinity;
          let y0 = Infinity;
          let x1 = -Infinity;
          let y1 = -Infinity;
          let twice = 0;
          for (let i = 0; i < pts.length; i += 2) {
            const x = pts[i] as number;
            const y = pts[i + 1] as number;
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
            const j = (i + 2) % pts.length;
            twice += x * (pts[j + 1] as number) - (pts[j] as number) * y;
          }
          const turned = turnedCorners(pts);
          fills.push({
            layer,
            color: gs.fill,
            x0,
            y0,
            x1,
            y1,
            area: Math.abs(twice) / 2,
            ...(turned ? { turned } : {}),
            pts,
            // The second ring of one path is part of the same shape: a
            // hole, by the fill rule, or another piece of it.
            ...(fills.length > fillFrom ? { joined: true } : {}),
            ...(evenOdd ? { evenOdd: true } : {}),
          });
        }
        if (band) {
          coords += band.pts.length;
          bands.push({
            layer,
            color: gs.fill,
            width: band.width,
            dash: BAND,
            pts: band.pts,
            short: band.short,
          });
        }
        if (wall) {
          coords += wall.pts.length;
          if (coords > MAX_COORDS) throw new DrawingTooLarge();
          wallBands.push(wall);
        }
      }
      trace?.paint(
        pathStart < 0 ? opStart : pathStart,
        opEnd,
        gs.ctm,
        depth,
        strokeFrom,
        strokes.length,
        fillFrom,
        fills.length,
        where,
      );
      pathStart = -1;
      subpaths = [];
      curves = [];
      current = null;
      reopen = false;
    };

    const showText = (bytes: Uint8Array) => {
      const font = text.font;
      if (!font || !bytes.length) return;
      const shown = fontText(font, bytes);
      const m = mul(text.tm, gs.ctm);
      const stretch = Math.hypot(m[0], m[1]);
      if (!stretch) return;
      const dirX = m[0] / stretch;
      const dirY = m[1] / stretch;
      const em = text.size * Math.hypot(m[2], m[3]);
      const advance =
        ((shown.advance / 1000) * text.size +
          shown.codes * text.charSpace +
          shown.spaces * text.wordSpace) *
        text.scale;
      const length = advance * stretch;
      const x = m[4];
      const y = m[5];
      // Up from the baseline, on the sheet.
      const upX = dirY;
      const upY = -dirX;
      const corners = [
        [x, y],
        [x + dirX * length, y + dirY * length],
        [x + upX * em, y + upY * em],
        [x + dirX * length + upX * em, y + dirY * length + upY * em],
      ] as const;
      const xs = corners.map((c) => c[0]);
      const ys = corners.map((c) => c[1]);
      if (
        !hidden &&
        (shown.text || shown.unreadable) &&
        textRuns.length < MAX_LABELS
      )
        textRuns.push({
          raw: shown.text,
          unreadable: shown.unreadable,
          unreliable: font.unreliable,
          layer,
          x0: Math.min(...xs),
          y0: Math.min(...ys),
          x1: Math.max(...xs),
          y1: Math.max(...ys),
          startX: x,
          startY: y,
          endX: x + dirX * length,
          endY: y + dirY * length,
          dirX,
          dirY,
          em,
          vertical: Math.abs(dirY) > Math.abs(dirX),
          ...(trace
            ? {
                shown: {
                  start: opStart,
                  end: opEnd,
                  word: showWord,
                  part: showPart,
                  depth,
                  where,
                  font,
                  fontName: text.fontName,
                  matrix: m,
                  fill: gs.fill,
                  size: text.size,
                  scale: text.scale,
                  charSpace: text.charSpace,
                  wordSpace: text.wordSpace,
                  advance,
                  text: shown.text,
                },
              }
            : {}),
        });
      else if (!hidden && textRuns.length >= MAX_LABELS)
        skipped.add('too many text runs to read');
      text.tm = mul([1, 0, 0, 1, advance, 0], text.tm);
    };
    const nextLine = (dx: number, dy: number) => {
      text.tlm = mul([1, 0, 0, 1, dx, dy], text.tlm);
      text.tm = text.tlm;
    };

    for (let count = 0; ; count++) {
      if ((count & 0xffff) === 0xffff && options.deadline !== undefined) {
        if (now() > options.deadline) throw new DeadlinePassed();
      }
      const before = lex.pos;
      const token = lex.read();
      if (token === undefined) break;
      if (!(token instanceof Keyword)) {
        if (!operands.length) opStart = before;
        operands.push(token);
        continue;
      }
      if (!operands.length) opStart = before;
      opEnd = lex.pos;
      const a = operands;
      const word = token.word;
      if (
        pathStart < 0 &&
        (word === 'm' ||
          word === 'l' ||
          word === 'c' ||
          word === 'v' ||
          word === 'y' ||
          word === 're')
      )
        pathStart = opStart;
      switch (word) {
        case 'm':
          moveTo(num(a[0]), num(a[1]));
          break;
        case 'l':
          lineTo(num(a[0]), num(a[1]));
          break;
        case 'c':
          curveTo(
            num(a[0]),
            num(a[1]),
            num(a[2]),
            num(a[3]),
            num(a[4]),
            num(a[5]),
          );
          break;
        case 'v':
          curveTo(curX, curY, num(a[0]), num(a[1]), num(a[2]), num(a[3]));
          break;
        case 'y':
          curveTo(
            num(a[0]),
            num(a[1]),
            num(a[2]),
            num(a[3]),
            num(a[2]),
            num(a[3]),
          );
          break;
        case 'h':
          closePath();
          break;
        case 're': {
          const x = num(a[0]);
          const y = num(a[1]);
          const w = num(a[2]);
          const h = num(a[3]);
          moveTo(x, y);
          lineTo(x + w, y);
          lineTo(x + w, y + h);
          lineTo(x, y + h);
          closePath();
          break;
        }
        case 'S':
          paint(true, false);
          break;
        case 's':
          closePath();
          paint(true, false);
          break;
        case 'f':
        case 'F':
          paint(false, true);
          break;
        case 'f*':
          paint(false, true, true);
          break;
        case 'B':
          paint(true, true);
          break;
        case 'B*':
          paint(true, true, true);
          break;
        case 'b':
          closePath();
          paint(true, true);
          break;
        case 'b*':
          closePath();
          paint(true, true, true);
          break;
        case 'n':
          subpaths = [];
          curves = [];
          current = null;
          reopen = false;
          pathStart = -1;
          break;
        case 'W':
        case 'W*': {
          const box = around(subpaths);
          if (box) gs.clip = clipTo(gs.clip, box);
          if (box && !upright(subpaths)) {
            const bent = new Map<readonly number[], number[]>();
            for (const [ring, at] of curves) {
              const own = bent.get(ring);
              if (own) own.push(at);
              else bent.set(ring, [at]);
            }
            addShape(gs, {
              rings: subpaths.map((ring) => smooth(ring, bent.get(ring) ?? [])),
              evenOdd: word === 'W*',
            });
          }
          break;
        }
        case 'q':
          stack.push({ ...gs });
          break;
        case 'Q': {
          const saved = stack.pop();
          if (saved) gs = saved;
          break;
        }
        case 'cm':
          gs.ctm = mul(
            [num(a[0]), num(a[1]), num(a[2]), num(a[3]), num(a[4]), num(a[5])],
            gs.ctm,
          );
          break;
        case 'w':
          gs.width = num(a[0]);
          break;
        case 'd':
          gs.dash = Array.isArray(a[0]) ? dashArray(a[0]) : SOLID;
          break;
        case 'gs': {
          const states = doc.dict(resources.get('ExtGState'));
          const state =
            a[0] instanceof Name ? doc.dict(states?.get(a[0].name)) : null;
          const lw = doc.resolve(state?.get('LW') ?? null);
          if (typeof lw === 'number') gs.width = lw;
          const dash = doc.array(state?.get('D'));
          if (dash.length)
            gs.dash = dashArray(doc.array(dash[0]).map((v) => doc.resolve(v)));
          break;
        }
        case 'G':
        case 'RG':
        case 'K':
        case 'SC':
        case 'SCN': {
          const parts = a.filter((v) => typeof v === 'number');
          const c = toColor(parts);
          if (c !== null) {
            gs.stroke = c;
            trace?.color?.(true, c, parts);
          }
          break;
        }
        case 'g':
        case 'rg':
        case 'k':
        case 'sc':
        case 'scn': {
          const parts = a.filter((v) => typeof v === 'number');
          const c = toColor(parts);
          if (c !== null) {
            gs.fill = c;
            trace?.color?.(false, c, parts);
          }
          break;
        }
        case 'BDC': {
          const tag = a[0];
          const property = a[1];
          const target =
            tag instanceof Name && tag.name === 'OC'
              ? property instanceof Name
                ? doc.dict(resources.get('Properties'))?.get(property.name)
                : property instanceof Map
                  ? property
                  : undefined
              : undefined;
          const found = ocLayer(target);
          layerStack.push([layer, hidden]);
          hidden ||= isOff(target);
          if (found >= 0) layer = found;
          break;
        }
        case 'BMC':
          layerStack.push([layer, hidden]);
          break;
        case 'EMC': {
          const outer = layerStack.pop();
          if (outer) [layer, hidden] = outer;
          break;
        }
        case 'BT':
          text.tm = [1, 0, 0, 1, 0, 0];
          text.tlm = [1, 0, 0, 1, 0, 0];
          break;
        case 'Tf': {
          const fonts = doc.dict(resources.get('Font'));
          const dict =
            a[0] instanceof Name ? doc.dict(fonts?.get(a[0].name)) : null;
          text.size = num(a[1]);
          text.fontName = a[0] instanceof Name ? a[0].name : '';
          if (dict) {
            let font = fontCache.get(dict);
            if (!font) {
              font = readFont(doc, dict);
              fontCache.set(dict, font);
            }
            text.font = font;
          } else text.font = null;
          break;
        }
        case 'Tm':
          text.tlm = [
            num(a[0]),
            num(a[1]),
            num(a[2]),
            num(a[3]),
            num(a[4]),
            num(a[5]),
          ];
          text.tm = text.tlm;
          break;
        case 'Td':
          nextLine(num(a[0]), num(a[1]));
          break;
        case 'TD':
          text.leading = -num(a[1]);
          nextLine(num(a[0]), num(a[1]));
          break;
        case 'T*':
          nextLine(0, -text.leading);
          break;
        case 'TL':
          text.leading = num(a[0]);
          break;
        case 'Tc':
          text.charSpace = num(a[0]);
          break;
        case 'Tw':
          text.wordSpace = num(a[0]);
          break;
        case 'Tz':
          text.scale = num(a[0]) / 100 || 1;
          break;
        case 'Tj':
          showWord = word;
          showPart = 0;
          if (a[0] instanceof PdfString) showText(a[0].bytes);
          break;
        case "'":
          showWord = word;
          showPart = 0;
          nextLine(0, -text.leading);
          if (a[0] instanceof PdfString) showText(a[0].bytes);
          break;
        case '"':
          showWord = word;
          showPart = 0;
          text.wordSpace = num(a[0]);
          text.charSpace = num(a[1]);
          nextLine(0, -text.leading);
          if (a[2] instanceof PdfString) showText(a[2].bytes);
          break;
        case 'TJ':
          showWord = word;
          showPart = 0;
          if (Array.isArray(a[0]))
            for (const part of a[0]) {
              if (part instanceof PdfString) {
                showText(part.bytes);
                showPart++;
              } else if (typeof part === 'number')
                text.tm = mul(
                  [1, 0, 0, 1, (-part / 1000) * text.size * text.scale, 0],
                  text.tm,
                );
            }
          break;
        case 'Do': {
          const xobjects = doc.dict(resources.get('XObject'));
          const named =
            a[0] instanceof Name ? (xobjects?.get(a[0].name) ?? null) : null;
          const target = doc.resolve(named);
          if (
            !(target instanceof Stream) ||
            hidden ||
            isOff(target.dict.get('OC'))
          )
            break;
          const subtype = target.dict.get('Subtype');
          if (subtype instanceof Name && subtype.name === 'Image') {
            picture(
              gs.ctm,
              gs.clip,
              gs.shapes,
              named instanceof Ref ? named.num : undefined,
            );
            break;
          }
          if (!(subtype instanceof Name && subtype.name === 'Form')) break;
          if (depth >= MAX_FORM_DEPTH) {
            skipped.add('content nested too deeply');
            break;
          }
          let content = formCache.get(target);
          if (!content) {
            content = doc.streamBytes(target);
            formCache.set(target, content);
          }
          const m = doc.numbers(target.dict.get('Matrix'));
          const inner: GState = {
            ...gs,
            ctm:
              m.length === 6
                ? mul(m as unknown as Matrix, gs.ctm)
                : ([...gs.ctm] as Matrix),
          };
          const bounds = doc.numbers(target.dict.get('BBox'));
          if (bounds.length === 4) {
            const [x0, y0, x1, y1] = bounds as unknown as Clip;
            const [a, b, c, d, e, f] = inner.ctm;
            const rings = [
              [x0, y0, x1, y0, x1, y1, x0, y1].map((v, i, all) =>
                i % 2
                  ? b * (all[i - 1] as number) + d * v + f
                  : a * v + c * (all[i + 1] as number) + e,
              ),
            ];
            const box = around(rings);
            if (box) inner.clip = clipTo(gs.clip, box);
            if (box && !upright(rings))
              addShape(inner, { rings, evenOdd: false });
          }
          const own = ocLayer(target.dict.get('OC'));
          const formResources =
            doc.dict(target.dict.get('Resources')) ?? resources;
          run(
            content,
            formResources,
            inner,
            own >= 0 ? own : layer,
            depth + 1,
            trace
              ? {
                  parent: where,
                  name: (a[0] as Name).name,
                  resources,
                  ref: named instanceof Ref ? named : null,
                  form: target,
                  own: formResources,
                  doStart: opStart,
                  doEnd: opEnd,
                  depth: depth + 1,
                }
              : null,
          );
          break;
        }
        case 'BI': {
          // An inline image: skip its dictionary and its bytes.
          for (;;) {
            const t = lex.read();
            if (t === undefined || (t instanceof Keyword && t.word === 'ID'))
              break;
          }
          let p = lex.pos + 1;
          const end = data.length;
          while (p + 2 <= end) {
            if (
              data[p] === 69 &&
              data[p + 1] === 73 &&
              (data[p - 1] === 10 ||
                data[p - 1] === 13 ||
                data[p - 1] === 32) &&
              (p + 2 >= end ||
                data[p + 2] === 10 ||
                data[p + 2] === 13 ||
                data[p + 2] === 32)
            )
              break;
            p++;
          }
          lex.pos = Math.min(end, p + 2);
          if (!hidden) picture(gs.ctm, gs.clip, gs.shapes);
          break;
        }
        default:
          break;
      }
      operands.length = 0;
    }
  };

  const start: GState = {
    ctm: base,
    stroke: 0,
    fill: 0,
    width: 1,
    dash: SOLID,
    clip: null,
    shapes: [],
  };
  run(doc.pageContent(page), page.resources, start, -1, 0, null);
  for (const piece of joinBaselineRuns(textRuns)) {
    const { label, unreadable } = piece;
    if (!unreadable && !label.raw.trim()) continue;
    if (!labelFits(label)) outside++;
    else if (!onPage(label)) {
      if (unreadable) offUnreadable++;
      else offTexts.push({ label, runs: piece.runs });
    } else if (unreadable) unreadableText++;
    else if (texts.length < MAX_LABELS) {
      texts.push(label);
      if (options.trace)
        for (const r of piece.runs)
          if (r.shown) options.trace.show(label, r.shown);
    }
  }

  // Comments: stroke-font text kept by CAD programs, and people's notes.
  const comments: Label[] = [];
  for (const entry of doc.array(page.dict.get('Annots'))) {
    if (comments.length >= MAX_LABELS) break;
    const annot = doc.dict(entry);
    if (!annot || isOff(annot.get('OC'))) continue;
    const subtype = annot.get('Subtype');
    if (
      !(subtype instanceof Name) ||
      ['Link', 'Widget', 'Popup'].includes(subtype.name)
    )
      continue;
    const author = doc.text(annot.get('T')) ?? '';
    const shx = /SHX/i.test(author);
    const contents = doc.resolve(annot.get('Contents'));
    // A stroke font's comment keeps its bytes, for the DOS Hebrew decoding.
    const raw =
      shx && contents instanceof PdfString
        ? strokeFontText(contents.bytes)
        : doc.text(annot.get('Contents'));
    const rect = doc.numbers(annot.get('Rect'));
    if (!raw?.trim() || rect.length !== 4) continue;
    const [ax, ay, bx, by] = rect as [number, number, number, number];
    const p = [
      base[0] * ax + base[2] * ay + base[4],
      base[1] * ax + base[3] * ay + base[5],
      base[0] * bx + base[2] * by + base[4],
      base[1] * bx + base[3] * by + base[5],
    ] as const;
    const x0 = Math.min(p[0], p[2]);
    const x1 = Math.max(p[0], p[2]);
    const y0 = Math.min(p[1], p[3]);
    const y1 = Math.max(p[1], p[3]);
    if (!labelFits({ x0, y0, x1, y1 })) {
      outside++;
      continue;
    }
    const comment: Label = {
      text: '',
      raw,
      source: shx ? 'shx' : 'note',
      layer: ocLayer(annot.get('OC')),
      x0,
      y0,
      x1,
      y1,
      vertical: raw.trim().length > 1 && y1 - y0 > (x1 - x0) * 1.2,
    };
    (onPage(comment) ? comments : offComments).push(comment);
    if (entry instanceof Ref) options.trace?.comment?.(comment, entry);
  }
  // A page that frames its drawing has almost all its line work on it. When
  // much of the drawing runs off the page, as when the page box was cut
  // smaller than the drawing, its labels off the page belong to lines that
  // are read, and stay.
  if (offTexts.length || offComments.length || offUnreadable) {
    if (inkOffPage(strokes, width, height) < OFF_PAGE_INK) {
      offPage = offTexts.length + offComments.length + offUnreadable;
    } else {
      unreadableText += offUnreadable;
      for (const { label, runs } of offTexts) {
        if (texts.length >= MAX_LABELS) break;
        texts.push(label);
        if (options.trace)
          for (const r of runs) if (r.shown) options.trace.show(label, r.shown);
      }
      for (const c of offComments)
        if (comments.length < MAX_LABELS) comments.push(c);
    }
  }
  decodeLabels(comments);
  for (const t of texts) t.text = visualToLogical(t.raw);
  const joined = joinHalfBands(bands);
  meetAtCorners(joined);
  for (const band of joined) strokes.push(band);
  colourSwatches(doc, pictures, options.deadline, now);

  return {
    page: pageIndex + 1,
    pages: pages.length,
    width,
    height,
    layers,
    strokes,
    fills,
    wallBands,
    labels: [...comments, ...texts],
    unreadableText,
    images,
    pictures,
    pictureShare: pictureShare(pictures, width, height),
    skipped: [
      ...skipped,
      ...(outside ? [`${outside} items far outside the sheet`] : []),
      ...(offPage
        ? [`${offPage} label${offPage === 1 ? '' : 's'} off the page`]
        : []),
    ],
  };
}
