// Place one sheet on another: a building sheet drawn at 1:50 on the general
// plan drawn at 1:100, turned or not. The two share geometry (walls, columns,
// pipes), so the scale, turn and shift that lay one on the other are found
// from the lines themselves: the turn from the directions lines run in, the
// shift from lines of the same length and direction, and both refined by
// fitting each line to the nearest line of the other sheet. An enlarged plan
// cuts its grid lines and pipes at its own edge, so none of its lines may have
// a length the general sheet draws; where its lines cross each other still
// lies where the same lines cross on the general sheet, so those crossings
// give the shift when lengths give none that fits.

import { DeadlinePassed } from './extract.ts';

/** A similarity: x' = a x - b y + tx, y' = b x + a y + ty. */
export interface Transform {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

export const apply = (t: Transform, x: number, y: number): [number, number] => [
  t.a * x - t.b * y + t.tx,
  t.b * x + t.a * y + t.ty,
];

/** How much a transform enlarges. */
export const scaleOfTransform = (t: Transform): number => Math.hypot(t.a, t.b);

/**
 * The turn in degrees, anticlockwise as the sheet is seen, from -180 to 180.
 * Sheet y runs down, so a turn the eye sees as anticlockwise has a negative
 * angle in sheet coordinates.
 */
export const turnOf = (t: Transform): number => {
  const deg = (-Math.atan2(t.b, t.a) * 180) / Math.PI;
  return deg <= -180 ? deg + 360 : deg;
};

export interface RegisterOptions {
  /**
   * The scale that takes the detail sheet's points to the general sheet's,
   * from the two stated scales: 0.5 for a 1:50 sheet on a 1:100 plan.
   */
  scale: number;
  /** Stop before this time, epoch ms. */
  deadline?: number;
  now?: () => number;
}

export interface Registration {
  transform: Transform;
  /** Share of the detail's line length within `near` of a parallel general line, 0 to 1. */
  share: number;
  /** The share that lies within a quarter of that distance, 0 to 1. */
  closeShare: number;
  /** Root mean square distance of the lines that lie close, general points. */
  rms: number;
  /** The box the closely matched lines cover on the general sheet. */
  box: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Placements tried. */
  tried: number;
}

/** Lines whose directions differ by at most this many degrees are parallel. */
const PARALLEL_DEG = 3;
/** Histogram bins over a half turn. */
const BINS = 720;
/** Turns tried, each with its half-turn twin. */
const TURNS = 8;
/** Shifts tried for each turn. */
const SHIFTS = 6;
/** Lines used to vote for the shift, the longest first. */
const VOTERS = 2500;
/** Points sampled along the detail's lines to score and fit a placement. */
const SAMPLES = 40_000;
/** Fitting rounds. */
const ROUNDS = 12;
/** The best placements by vote that are fitted and compared. */
const REFINED = 6;
/** Below this share of lines lying close, the crossings are tried too. */
const CROSSING_TRY = 0.2;
/** A detail sheet's longest lines whose crossings vote for a shift. */
const DETAIL_CROSSERS = 30;
/** The general sheet's longest lines whose crossings take the votes. */
const GENERAL_CROSSERS = 120;
/** Lines that meet at less than this many degrees make no crossing. */
const CROSS_DEG = 20;

const at = (a: Float64Array | Int32Array, i: number): number => a[i] as number;

/** Length-weighted directions of a set of segments, over a half turn. */
function directions(segs: Float64Array): Float64Array {
  const h = new Float64Array(BINS);
  for (let i = 0; i < segs.length; i += 4) {
    const dx = at(segs, i + 2) - at(segs, i);
    const dy = at(segs, i + 3) - at(segs, i + 1);
    const len = Math.hypot(dx, dy);
    if (len <= 0) continue;
    let ang = Math.atan2(dy, dx);
    if (ang < 0) ang += Math.PI;
    const bin = Math.floor((ang / Math.PI) * BINS) % BINS;
    h[bin] = (h[bin] as number) + len;
  }
  // Smooth by a degree each way: a turn is found to the bin, then refined.
  const out = new Float64Array(BINS);
  for (let i = 0; i < BINS; i++) {
    let s = 0;
    for (let k = -4; k <= 4; k++) s += at(h, (i + k + BINS) % BINS);
    out[i] = s;
  }
  return out;
}

/** The turns, in sheet radians, that best lay the detail's directions on the general's. */
function turnCandidates(hd: Float64Array, hg: Float64Array): number[] {
  const corr = new Float64Array(BINS);
  for (let k = 0; k < BINS; k++) {
    let s = 0;
    for (let i = 0; i < BINS; i++) s += at(hd, i) * at(hg, (i + k) % BINS);
    corr[k] = s;
  }
  const peaks: Array<[number, number]> = [];
  for (let k = 0; k < BINS; k++) {
    const v = at(corr, k);
    if (
      v > 0 &&
      v >= at(corr, (k + 1) % BINS) &&
      v > at(corr, (k - 1 + BINS) % BINS)
    )
      peaks.push([k, v]);
  }
  peaks.sort((p, q) => q[1] - p[1]);
  const out: number[] = [];
  const kept: number[] = [];
  for (const [k] of peaks) {
    if (kept.some((j) => Math.min(Math.abs(j - k), BINS - Math.abs(j - k)) < 8))
      continue;
    kept.push(k);
    const angle = (k / BINS) * Math.PI;
    out.push(angle, angle + Math.PI);
    if (kept.length >= TURNS) break;
  }
  return out;
}

/** Segments sorted by length, with their lengths and directions. */
interface Indexed {
  segs: Float64Array;
  len: Float64Array;
  /** Direction over a half turn, radians. */
  dir: Float64Array;
  /** Segment indices, shortest first. */
  order: Int32Array;
}

function indexed(segs: Float64Array): Indexed {
  const n = segs.length / 4;
  const len = new Float64Array(n);
  const dir = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const dx = at(segs, i * 4 + 2) - at(segs, i * 4);
    const dy = at(segs, i * 4 + 3) - at(segs, i * 4 + 1);
    len[i] = Math.hypot(dx, dy);
    let ang = Math.atan2(dy, dx);
    if (ang < 0) ang += Math.PI;
    if (ang >= Math.PI) ang -= Math.PI;
    dir[i] = ang;
  }
  const order = Int32Array.from({ length: n }, (_, i) => i).sort(
    (p, q) => at(len, p) - at(len, q),
  );
  return { segs, len, dir, order };
}

/** The first position in `order` whose length is at least `value`. */
function lowerBound(ix: Indexed, value: number): number {
  let lo = 0;
  let hi = ix.order.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at(ix.len, at(ix.order, mid)) < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const halfTurnGap = (p: number, q: number): number => {
  const d = Math.abs(p - q) % Math.PI;
  return Math.min(d, Math.PI - d);
};

/**
 * Shifts for one turn and scale: each detail line votes for the shift that
 * lays its middle on the middle of a general line of the same length and
 * direction. The most voted shifts come first.
 */
function shiftCandidates(
  detail: Indexed,
  general: Indexed,
  angle: number,
  scale: number,
  bin: number,
  minLen: number,
): Array<[number, number]> {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const a = scale * cos;
  const b = scale * sin;
  const tol = (PARALLEL_DEG * Math.PI) / 180;
  const votes = new Map<number, number>();
  const OFF = 1 << 15;
  const voters: number[] = [];
  for (let k = detail.order.length - 1; k >= 0; k--) {
    const i = at(detail.order, k);
    if (at(detail.len, i) * scale < minLen) break;
    voters.push(i);
    if (voters.length >= VOTERS) break;
  }
  let work = 0;
  for (const i of voters) {
    const want = at(detail.len, i) * scale;
    let dirTurned = at(detail.dir, i) + angle;
    dirTurned %= Math.PI;
    if (dirTurned < 0) dirTurned += Math.PI;
    const mx = (at(detail.segs, i * 4) + at(detail.segs, i * 4 + 2)) / 2;
    const my = (at(detail.segs, i * 4 + 1) + at(detail.segs, i * 4 + 3)) / 2;
    const px = a * mx - b * my;
    const py = b * mx + a * my;
    const lo = lowerBound(general, want * 0.98 - 0.5);
    for (let k = lo; k < general.order.length; k++) {
      const j = at(general.order, k);
      if (at(general.len, j) > want * 1.02 + 0.5) break;
      if (++work > 30_000_000) break;
      if (halfTurnGap(at(general.dir, j), dirTurned) > tol) continue;
      const gx = (at(general.segs, j * 4) + at(general.segs, j * 4 + 2)) / 2;
      const gy =
        (at(general.segs, j * 4 + 1) + at(general.segs, j * 4 + 3)) / 2;
      const ix = Math.round((gx - px) / bin) + OFF;
      const iy = Math.round((gy - py) / bin) + OFF;
      if (ix < 0 || iy < 0 || ix >= 2 * OFF || iy >= 2 * OFF) continue;
      const key = ix * 2 * OFF + iy;
      votes.set(key, (votes.get(key) ?? 0) + 1);
    }
  }
  // A shift's votes with its neighbours', so a shift on a bin edge is not split.
  const summed: Array<[number, number, number]> = [];
  for (const [key, v] of votes) {
    if (v < 2) continue;
    const ix = Math.floor(key / (2 * OFF));
    const iy = key % (2 * OFF);
    let s = 0;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        s += votes.get((ix + dx) * 2 * OFF + iy + dy) ?? 0;
    summed.push([s, (ix - OFF) * bin, (iy - OFF) * bin]);
  }
  summed.sort((p, q) => q[0] - p[0]);
  const out: Array<[number, number]> = [];
  for (const [, x, y] of summed) {
    if (out.some(([ox, oy]) => Math.hypot(ox - x, oy - y) < bin * 3)) continue;
    out.push([x, y]);
    if (out.length >= SHIFTS) break;
  }
  return out;
}

/**
 * Where the `count` longest lines cross each other, as x, y pairs. Lines that
 * end on each other, as at a corner, cross there too: `reach` is how far, in
 * the sheet's points, a crossing may lie past a line's end.
 */
function crossings(ix: Indexed, count: number, reach: number): Float64Array {
  const pick: number[] = [];
  for (let k = ix.order.length - 1; k >= 0 && pick.length < count; k--)
    pick.push(at(ix.order, k));
  const sinMin = Math.sin((CROSS_DEG * Math.PI) / 180);
  const out: number[] = [];
  for (let p = 0; p < pick.length; p++) {
    const i = (pick[p] as number) * 4;
    const ax = at(ix.segs, i);
    const ay = at(ix.segs, i + 1);
    const ux = at(ix.segs, i + 2) - ax;
    const uy = at(ix.segs, i + 3) - ay;
    const lu = Math.hypot(ux, uy);
    for (let q = p + 1; q < pick.length; q++) {
      const j = (pick[q] as number) * 4;
      const bx = at(ix.segs, j);
      const by = at(ix.segs, j + 1);
      const vx = at(ix.segs, j + 2) - bx;
      const vy = at(ix.segs, j + 3) - by;
      const lv = Math.hypot(vx, vy);
      const cross = ux * vy - uy * vx;
      if (!(lu > 0 && lv > 0) || Math.abs(cross) < sinMin * lu * lv) continue;
      const t = ((bx - ax) * vy - (by - ay) * vx) / cross;
      const u = ((bx - ax) * uy - (by - ay) * ux) / cross;
      const tu = reach / lu;
      const tv = reach / lv;
      if (t < -tu || t > 1 + tu || u < -tv || u > 1 + tv) continue;
      out.push(ax + t * ux, ay + t * uy);
    }
  }
  return Float64Array.from(out);
}

/**
 * Shifts for one turn and scale from crossings: each crossing of the detail
 * votes for the shift that lays it on a crossing of the general sheet. The
 * shift that lays most crossings on each other comes first, as the mean of
 * the votes for it.
 */
function crossingShifts(
  detail: Float64Array,
  general: Float64Array,
  angle: number,
  scale: number,
  bin: number,
): Array<[number, number]> {
  const a = scale * Math.cos(angle);
  const b = scale * Math.sin(angle);
  // Per bin: the votes, and the sums of the shifts they vote for.
  const votes = new Map<number, [number, number, number]>();
  const OFF = 1 << 15;
  let work = 0;
  for (let i = 0; i < detail.length; i += 2) {
    const px = a * at(detail, i) - b * at(detail, i + 1);
    const py = b * at(detail, i) + a * at(detail, i + 1);
    for (let j = 0; j < general.length; j += 2) {
      if (++work > 4_000_000) break;
      const dx = at(general, j) - px;
      const dy = at(general, j + 1) - py;
      const ix = Math.round(dx / bin) + OFF;
      const iy = Math.round(dy / bin) + OFF;
      if (ix < 0 || iy < 0 || ix >= 2 * OFF || iy >= 2 * OFF) continue;
      const key = ix * 2 * OFF + iy;
      const v = votes.get(key);
      if (v) {
        v[0]++;
        v[1] += dx;
        v[2] += dy;
      } else votes.set(key, [1, dx, dy]);
    }
  }
  const summed: Array<[number, number, number]> = [];
  for (const [key] of votes) {
    const ix = Math.floor(key / (2 * OFF));
    const iy = key % (2 * OFF);
    let n = 0;
    let sx = 0;
    let sy = 0;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const v = votes.get((ix + dx) * 2 * OFF + iy + dy);
        if (!v) continue;
        n += v[0];
        sx += v[1];
        sy += v[2];
      }
    if (n >= 2) summed.push([n, sx / n, sy / n]);
  }
  summed.sort((p, q) => q[0] - p[0]);
  const out: Array<[number, number]> = [];
  for (const [, x, y] of summed) {
    if (out.some(([ox, oy]) => Math.hypot(ox - x, oy - y) < bin * 3)) continue;
    out.push([x, y]);
    if (out.length >= SHIFTS) break;
  }
  return out;
}

/**
 * The similarity that lays the detail's crossings on the general sheet's,
 * from a start `t`: each crossing is paired with the general crossing it
 * lands nearest, within a distance that shrinks each round, so a crossing
 * that lands near another by chance drops out. Crossings are points both
 * sheets share exactly, so no line that falls near another line can draw this
 * fit off; the result is null when no crossing pairs.
 */
function crossingFit(
  detail: Float64Array,
  general: Float64Array,
  t: Transform,
  bin: number,
): Transform | null {
  let out: Transform | null = null;
  // The shift alone first, at the start's scale and turn; then all four.
  for (const [r, free] of [
    [bin, false],
    [bin / 2, false],
    [bin / 4, true],
  ] as const) {
    const p: number[] = [];
    for (let i = 0; i < detail.length; i += 2) {
      const [X, Y] = apply(out ?? t, at(detail, i), at(detail, i + 1));
      let best = r;
      let k = -1;
      for (let j = 0; j < general.length; j += 2) {
        const d = Math.hypot(at(general, j) - X, at(general, j + 1) - Y);
        if (d <= best) {
          best = d;
          k = j;
        }
      }
      if (k >= 0)
        p.push(
          at(detail, i),
          at(detail, i + 1),
          at(general, k),
          at(general, k + 1),
        );
    }
    if (p.length < (free ? 12 : 4)) return out;
    if (!free) {
      const base: Transform = out ?? t;
      let sx = 0;
      let sy = 0;
      for (let k = 0; k < p.length; k += 4) {
        const [X, Y] = apply(base, at_(p, k), at_(p, k + 1));
        sx += at_(p, k + 2) - X;
        sy += at_(p, k + 3) - Y;
      }
      const n = p.length / 4;
      out = { ...base, tx: base.tx + sx / n, ty: base.ty + sy / n };
      continue;
    }
    let sw = 0;
    let spx = 0;
    let spy = 0;
    let sqx = 0;
    let sqy = 0;
    for (let k = 0; k < p.length; k += 4) {
      sw++;
      spx += at_(p, k);
      spy += at_(p, k + 1);
      sqx += at_(p, k + 2);
      sqy += at_(p, k + 3);
    }
    const mpx = spx / sw;
    const mpy = spy / sw;
    const mqx = sqx / sw;
    const mqy = sqy / sw;
    let pp = 0;
    let dot = 0;
    let cross = 0;
    for (let k = 0; k < p.length; k += 4) {
      const px = at_(p, k) - mpx;
      const py = at_(p, k + 1) - mpy;
      const qx = at_(p, k + 2) - mqx;
      const qy = at_(p, k + 3) - mqy;
      pp += px * px + py * py;
      dot += px * qx + py * qy;
      cross += px * qy - py * qx;
    }
    if (!(pp > 0)) return out;
    const a = dot / pp;
    const b = cross / pp;
    out = {
      a,
      b,
      tx: mqx - (a * mpx - b * mpy),
      ty: mqy - (b * mpx + a * mpy),
    };
  }
  return out;
}

/** A grid over the general sheet's segments, to find the nearest one fast. */
class SegmentGrid {
  private readonly cell: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly x0: number;
  private readonly y0: number;
  private readonly start: Int32Array;
  private readonly items: Int32Array;
  private readonly segs: Float64Array;

  constructor(segs: Float64Array, cell: number) {
    this.segs = segs;
    this.cell = cell;
    let x0 = Number.POSITIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let y1 = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < segs.length; i += 2) {
      const x = at(segs, i);
      const y = at(segs, i + 1);
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (!Number.isFinite(x0)) {
      x0 = 0;
      y0 = 0;
      x1 = 0;
      y1 = 0;
    }
    this.x0 = x0;
    this.y0 = y0;
    this.cols = Math.max(1, Math.ceil((x1 - x0) / cell) + 1);
    this.rows = Math.max(1, Math.ceil((y1 - y0) / cell) + 1);
    const cellsOf = (i: number): number[] => {
      const ax = at(segs, i * 4);
      const ay = at(segs, i * 4 + 1);
      const bx = at(segs, i * 4 + 2);
      const by = at(segs, i * 4 + 3);
      const steps = Math.max(
        1,
        Math.ceil(Math.hypot(bx - ax, by - ay) / (cell / 2)),
      );
      const out: number[] = [];
      for (let s = 0; s <= steps; s++) {
        const x = ax + ((bx - ax) * s) / steps;
        const y = ay + ((by - ay) * s) / steps;
        const c =
          Math.floor((y - y0) / cell) * this.cols + Math.floor((x - x0) / cell);
        if (out[out.length - 1] !== c) out.push(c);
      }
      return out;
    };
    const n = segs.length / 4;
    const counts = new Int32Array(this.cols * this.rows + 1);
    const all: number[][] = [];
    for (let i = 0; i < n; i++) {
      const cells = [...new Set(cellsOf(i))];
      all.push(cells);
      for (const c of cells) counts[c + 1] = at(counts, c + 1) + 1;
    }
    for (let c = 1; c < counts.length; c++)
      counts[c] = at(counts, c) + at(counts, c - 1);
    this.start = counts;
    const fill = Int32Array.from(counts);
    this.items = new Int32Array(at(counts, counts.length - 1));
    all.forEach((cells, i) => {
      for (const c of cells) {
        this.items[at(fill, c)] = i;
        fill[c] = at(fill, c) + 1;
      }
    });
  }

  /**
   * The nearest point on a segment parallel to (ux, uy) within `r` of (x, y),
   * with its distance, or null.
   */
  nearest(
    x: number,
    y: number,
    ux: number,
    uy: number,
    r: number,
    sinMax: number,
  ): [number, number, number] | null {
    const c0 = Math.max(0, Math.floor((x - r - this.x0) / this.cell));
    const c1 = Math.min(
      this.cols - 1,
      Math.floor((x + r - this.x0) / this.cell),
    );
    const r0 = Math.max(0, Math.floor((y - r - this.y0) / this.cell));
    const r1 = Math.min(
      this.rows - 1,
      Math.floor((y + r - this.y0) / this.cell),
    );
    let best = r;
    let bx = 0;
    let by = 0;
    let found = false;
    const segs = this.segs;
    for (let row = r0; row <= r1; row++)
      for (let col = c0; col <= c1; col++) {
        const c = row * this.cols + col;
        for (let k = at(this.start, c); k < at(this.start, c + 1); k++) {
          const i = at(this.items, k) * 4;
          const ax = at(segs, i);
          const ay = at(segs, i + 1);
          const vx = at(segs, i + 2) - ax;
          const vy = at(segs, i + 3) - ay;
          const l2 = vx * vx + vy * vy;
          if (!(l2 > 0)) continue;
          const l = Math.sqrt(l2);
          if (Math.abs(ux * vy - uy * vx) / l > sinMax) continue;
          const t = Math.max(
            0,
            Math.min(1, ((x - ax) * vx + (y - ay) * vy) / l2),
          );
          const px = ax + t * vx;
          const py = ay + t * vy;
          const d = Math.hypot(x - px, y - py);
          if (d <= best) {
            best = d;
            bx = px;
            by = py;
            found = true;
          }
        }
      }
    return found ? [bx, by, best] : null;
  }
}

/** Points along the detail's lines: x, y, direction x, direction y, weight. */
function samplesOf(segs: Float64Array, step: number): Float64Array {
  const out: number[] = [];
  for (let i = 0; i < segs.length; i += 4) {
    const ax = at(segs, i);
    const ay = at(segs, i + 1);
    const dx = at(segs, i + 2) - ax;
    const dy = at(segs, i + 3) - ay;
    const len = Math.hypot(dx, dy);
    if (!(len > 0)) continue;
    const n = Math.max(1, Math.round(len / step));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      out.push(ax + dx * t, ay + dy * t, dx / len, dy / len, len / n);
    }
  }
  return Float64Array.from(out);
}

interface Fit {
  matched: number;
  total: number;
  sq: number;
  pairs: number;
  /**
   * Weighted sums for the least-squares similarity: weight, detail x and y,
   * general x and y, then the centred square, dot and cross sums.
   */
  sums: number[];
  box: { x0: number; y0: number; x1: number; y1: number } | null;
}

/** Lay the samples by `t` and find the general line under each, within `r`. */
function fit(
  samples: Float64Array,
  t: Transform,
  grid: SegmentGrid,
  r: number,
): Fit {
  const sinMax = Math.sin((PARALLEL_DEG * Math.PI) / 180);
  const s = Math.hypot(t.a, t.b) || 1;
  const ca = t.a / s;
  const sa = t.b / s;
  let matched = 0;
  let total = 0;
  let sq = 0;
  let pairs = 0;
  // Weighted sums of the pairs, for the least-squares similarity.
  let sw = 0;
  let spx = 0;
  let spy = 0;
  let sqx = 0;
  let sqy = 0;
  const list: number[] = [];
  let bx0 = Number.POSITIVE_INFINITY;
  let by0 = Number.POSITIVE_INFINITY;
  let bx1 = Number.NEGATIVE_INFINITY;
  let by1 = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < samples.length; i += 5) {
    const x = at(samples, i);
    const y = at(samples, i + 1);
    const w = at(samples, i + 4) * s;
    total += w;
    const [X, Y] = apply(t, x, y);
    const ux = ca * at(samples, i + 2) - sa * at(samples, i + 3);
    const uy = sa * at(samples, i + 2) + ca * at(samples, i + 3);
    const hit = grid.nearest(X, Y, ux, uy, r, sinMax);
    if (!hit) continue;
    matched += w;
    sq += hit[2] * hit[2] * w;
    pairs++;
    sw += w;
    spx += w * x;
    spy += w * y;
    sqx += w * hit[0];
    sqy += w * hit[1];
    list.push(x, y, hit[0], hit[1], w);
    if (X < bx0) bx0 = X;
    if (X > bx1) bx1 = X;
    if (Y < by0) by0 = Y;
    if (Y > by1) by1 = Y;
  }
  const sums = [sw, spx, spy, sqx, sqy];
  // The centred sums for the closed-form similarity.
  if (sw > 0) {
    const mpx = spx / sw;
    const mpy = spy / sw;
    const mqx = sqx / sw;
    const mqy = sqy / sw;
    let pp = 0;
    let dot = 0;
    let cross = 0;
    for (let k = 0; k < list.length; k += 5) {
      const px = at_(list, k) - mpx;
      const py = at_(list, k + 1) - mpy;
      const qx = at_(list, k + 2) - mqx;
      const qy = at_(list, k + 3) - mqy;
      const w = at_(list, k + 4);
      pp += w * (px * px + py * py);
      dot += w * (px * qx + py * qy);
      cross += w * (px * qy - py * qx);
    }
    sums.push(pp, dot, cross);
  }
  return {
    matched,
    total,
    sq,
    pairs,
    sums,
    box: pairs ? { x0: bx0, y0: by0, x1: bx1, y1: by1 } : null,
  };
}

const at_ = (a: number[], i: number): number => a[i] as number;

/** The similarity that best lays the fitted points on their partners. */
function solve(f: Fit, keepScale: number | null): Transform | null {
  const [sw, spx, spy, sqx, sqy, pp, dot, cross] = f.sums as [
    number,
    number,
    number,
    number,
    number,
    number?,
    number?,
    number?,
  ];
  if (!(sw > 0) || pp === undefined || !(pp > 0)) return null;
  let a = (dot as number) / pp;
  let b = (cross as number) / pp;
  if (keepScale !== null) {
    const s = Math.hypot(a, b) || 1;
    a = (a / s) * keepScale;
    b = (b / s) * keepScale;
  }
  const mpx = spx / sw;
  const mpy = spy / sw;
  return {
    a,
    b,
    tx: sqx / sw - (a * mpx - b * mpy),
    ty: sqy / sw - (b * mpx + a * mpy),
  };
}

/** Segments no shorter than `min`, as x0, y0, x1, y1. */
function longer(segs: Float64Array, min: number): Float64Array {
  const out: number[] = [];
  for (let i = 0; i < segs.length; i += 4) {
    const dx = at(segs, i + 2) - at(segs, i);
    const dy = at(segs, i + 3) - at(segs, i + 1);
    if (Math.hypot(dx, dy) >= min)
      out.push(at(segs, i), at(segs, i + 1), at(segs, i + 2), at(segs, i + 3));
  }
  return Float64Array.from(out);
}

/** The general sheet's lines, made ready once for placing several sheets on it. */
export interface GeneralLines {
  near: number;
  lines: Indexed;
  directions: Float64Array;
  grid: SegmentGrid;
  count: number;
}

/**
 * Get the general sheet's segments ready: `general` is x0, y0, x1, y1 in its
 * points; `near` is how close, in its points, two lines lie on each other.
 */
export function generalLines(
  general: Float64Array,
  near: number,
): GeneralLines {
  // Short strokes are lettering and hatching; they place nothing.
  const g = longer(general, near * 0.75);
  return {
    near,
    lines: indexed(g),
    directions: directions(g),
    grid: new SegmentGrid(g, Math.max(near * 4, 8)),
    count: g.length / 4,
  };
}

/**
 * Find where the detail sheet lies on the general sheet. `detail` is segments
 * as x0, y0, x1, y1 in the detail's points. Returns the best placement found,
 * with how well it fits; the caller decides whether that is good enough.
 */
export function register(
  detail: Float64Array,
  general: GeneralLines,
  options: RegisterOptions,
): Registration | null {
  const now = options.now ?? Date.now;
  const check = () => {
    if (options.deadline !== undefined && now() > options.deadline)
      throw new DeadlinePassed();
  };
  const near = general.near;
  const scale = options.scale;
  const minLen = near * 1.5;
  const d = longer(detail, minLen / scale);
  if (d.length < 32 || general.count < 8) return null;
  let total = 0;
  for (let i = 0; i < d.length; i += 4)
    total += Math.hypot(at(d, i + 2) - at(d, i), at(d, i + 3) - at(d, i + 1));
  const step = Math.max(near / scale, total / SAMPLES);
  const samples = samplesOf(d, step);
  const coarse = samplesOf(d, Math.max(step, total / (SAMPLES / 8)));
  const grid = general.grid;
  const di = indexed(d);
  const gi = general.lines;
  const turns = turnCandidates(directions(d), general.directions);
  check();
  type Tried = { t: Transform; score: number };
  const placing = (angle: number, tx: number, ty: number): Tried => {
    const t: Transform = {
      a: scale * Math.cos(angle),
      b: scale * Math.sin(angle),
      tx,
      ty,
    };
    return { t, score: fit(coarse, t, grid, near).matched };
  };
  const tried: Tried[] = [];
  const voteLen = Math.max(minLen * 2, near * 4);
  for (const angle of turns) {
    const shifts = shiftCandidates(di, gi, angle, scale, near, voteLen);
    for (const [tx, ty] of shifts) tried.push(placing(angle, tx, ty));
    check();
  }
  // On a busy plan many lines find a parallel line nearby by chance; lines
  // that truly lie on each other stay together at a quarter of the distance.
  const close = near / 4;
  let best: { t: Transform; f: Fit; tight: Fit } | null = null;
  const keep = (t: Transform) => {
    const tight = fit(samples, t, grid, close);
    if (!best || tight.matched > best.tight.matched)
      best = { t, f: fit(samples, t, grid, near), tight };
  };
  const refine = (starts: Tried[]) => {
    starts.sort((p, q) => q.score - p.score);
    for (const start of starts.slice(0, REFINED)) {
      let t = start.t;
      for (let round = 0; round < ROUNDS; round++) {
        const r = near * (round < 4 ? 2 : round < 8 ? 1 : 0.5);
        const next = solve(fit(coarse, t, grid, r), round < 4 ? scale : null);
        if (!next) break;
        t = next;
      }
      keep(t);
      check();
    }
  };
  refine(tried);
  const fits = (b: typeof best): boolean =>
    b !== null &&
    b.tight.total > 0 &&
    b.tight.matched / b.tight.total >= CROSSING_TRY;
  let count = tried.length;
  if (!fits(best)) {
    const dc = crossings(di, DETAIL_CROSSERS, near / scale);
    const gc = crossings(gi, GENERAL_CROSSERS, near);
    // Laid by its crossings alone: few lines leave a line fit too few pairs
    // to hold a line that lies near another by chance.
    for (const angle of turns) {
      for (const [tx, ty] of crossingShifts(dc, gc, angle, scale, near / 2)) {
        count++;
        const start: Transform = {
          a: scale * Math.cos(angle),
          b: scale * Math.sin(angle),
          tx,
          ty,
        };
        const t = crossingFit(dc, gc, start, near);
        if (t) keep(t);
      }
      check();
    }
  }
  const found = best as { t: Transform; f: Fit; tight: Fit } | null;
  if (!found?.f.pairs) return null;
  const { t, f, tight } = found;
  return {
    transform: t,
    share: f.total > 0 ? f.matched / f.total : 0,
    closeShare: tight.total > 0 ? tight.matched / tight.total : 0,
    rms: tight.matched > 0 ? Math.sqrt(tight.sq / tight.matched) : 0,
    box: tight.box,
    tried: count,
  };
}
