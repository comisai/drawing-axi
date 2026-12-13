// The floor area a set of lines closes. The lines are drawn into a grid of
// small cells, turned so the walls run along its rows. An opening in a
// straight wall (a door, a window, glazing) is closed by drawing each straight
// piece of line on past its ends by half the widest opening, in its own
// direction. A strip between two lines that is open at its end stays open.
// The outside is what reaches from the edge of the grid without crossing a
// line; everything else is floor. A small seal closes the slits left where
// two pieces of one wall do not quite line up.
//
// Rooms are the spaces inside the floor, each bounded by lines and closed
// openings. A room and the floor are both measured to the middle of the
// lines round them.

/** A space drawn against the outside meets it along this share of its edge. */
const TOUCH_SHARE = 0.25;

/** A strip's box is at most this many times its mean thickness: its sides are level. */
const LEVEL_SLACK = 1.25;

/** A notch is open along at most this share of its edge. */
const NOTCH_MOUTH = 0.38;

/** The most cells one grid may hold; a larger area takes larger cells. */
export const MAX_CELLS = 12_000_000;

export interface AreaOptions {
  /** The smallest cell side, in sheet points. */
  cell: number;
  /** Openings up to this wide are closed, in sheet points. */
  opening: number;
  /** Slits up to this wide are sealed, in sheet points. */
  seal: number;
  /** Pieces of line shorter than this are not drawn on, in sheet points. */
  minPiece: number;
  /**
   * A line goes on past a corner only where it turns onto a piece at most
   * this long, as onto a wall's end, in sheet points.
   */
  maxJamb: number;
  /** At most this many cells. */
  maxCells?: number;
}

/** A polyline: x0, y0, x1, y1, ... in sheet points. */
export type Line = ArrayLike<number>;

/** A closed shape the lines make that is not the outline. */
export interface Piece {
  /** Square points. */
  area: number;
  /** Its middle, in sheet points. */
  x: number;
  y: number;
}

export interface Opening {
  /** Width in sheet points. */
  width: number;
  x: number;
  y: number;
}

export interface Face {
  id: number;
  /** Square points, measured to the middle of the lines round it. */
  area: number;
  /** The corners of its outline, in sheet points, x and y in turn. */
  polygon: () => number[];
}

/** A space on the floor that runs across it from one side to the other. */
export interface Strip {
  /** The space's number, as `Face.id`. */
  id: number;
  /** Square points. */
  area: number;
  /** The grid axis it runs along: 'u' along the walls' rows, 'v' across them. */
  axis: 'u' | 'v';
}

export interface Pocket extends Piece {
  /** The corners of the pocket's outline, in sheet points. */
  polygon: number[];
  /** The space's number, for a space on the floor. */
  id?: number;
}

/** What a set of lines closes. Areas are in square points. */
export interface Outline {
  /** The floor the lines close, to the middle of the outer lines. */
  area: number;
  /** The corners of the outline, in sheet points, x and y in turn. */
  polygon: number[];
  /** Its length in sheet points. */
  perimeter: number;
  /** The share of the outline's length that runs along a drawn line. */
  onLine: number;
  /** Gaps in the outer lines that were closed, widest first. */
  openings: Opening[];
  /** Other closed shapes, largest first. */
  others: Piece[];
  /** The cell side, in sheet points. */
  cell: number;
  /** The turn of the grid against the sheet, in degrees. */
  turn: number;
  /** Bounding box of the outline, in sheet points. */
  box: { x0: number; y0: number; x1: number; y1: number };
  /** Whether a sheet point lies on the floor. */
  inside: (x: number, y: number) => boolean;
  /** The room that holds a sheet point, searched within `reach` points. */
  faceAt: (x: number, y: number, reach: number) => Face | null;
  /**
   * Notches between the floor and its convex hull, largest first, with the
   * spaces numbered in `without` taken off the floor first.
   */
  pockets: (minArea: number, without?: readonly number[]) => Pocket[];
  /** The outline's corners with the spaces numbered in `without` taken off. */
  polygonWithout: (without: readonly number[]) => number[];
  /**
   * Spaces on the floor that meet the outside across a single line
   * along at least `minTouch` points and a quarter of their edge, and that a
   * square `minWidth` points wide fits in: stairs, ramps and yards drawn
   * against the building, not rooms behind a wall of two lines. Largest
   * first.
   */
  attached: (minTouch: number, minWidth: number) => Pocket[];
  /**
   * Spaces on the floor that run across it from side to side: along one grid
   * axis each spans at least `minShare` of the floor's own extent over the
   * rows it holds, and is at least `minRatio` times as long as it is thick
   * (its area over its length). Its sides along that axis are level: its box
   * across is at most a quarter more than its mean thickness, so a wedge
   * between a level line and a sloped one, or a ring round the floor, is no
   * strip. A section's storeys, cut by level lines that run the whole width,
   * are such strips; so is a corridor across a plan.
   */
  strips: (minShare: number, minRatio: number) => Strip[];
}

/**
 * The angle, in degrees from -45 to 45, that most of the line length runs
 * at, modulo a right angle: the turn that lays the walls along the grid.
 */
export function mainTurn(lines: readonly Line[]): number {
  const bins = new Float64Array(180);
  for (const p of lines)
    for (let k = 0; k + 3 < p.length; k += 2) {
      const dx = (p[k + 2] as number) - (p[k] as number);
      const dy = (p[k + 3] as number) - (p[k + 1] as number);
      const length = Math.hypot(dx, dy);
      if (!length) continue;
      let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
      deg = ((deg % 90) + 90) % 90;
      bins[Math.min(179, Math.floor(deg * 2))] =
        (bins[Math.min(179, Math.floor(deg * 2))] as number) + length;
    }
  let best = 0;
  let bestWeight = -1;
  for (let b = 0; b < 180; b++) {
    // A wall drawn a hair off true still falls in one bin with its neighbours.
    const weight =
      (bins[(b + 179) % 180] as number) +
      (bins[b] as number) * 2 +
      (bins[(b + 1) % 180] as number);
    if (weight > bestWeight) {
      bestWeight = weight;
      best = b;
    }
  }
  // The weighted middle of the peak and its neighbours.
  const lo = (best + 179) % 180;
  const hi = (best + 1) % 180;
  const wl = bins[lo] as number;
  const wm = bins[best] as number;
  const wh = bins[hi] as number;
  const sum = wl + wm + wh;
  let deg = (best + 0.5) / 2;
  if (sum > 0) deg += ((wh - wl) / sum) * 0.5;
  if (deg >= 45) deg -= 90;
  // Within a twentieth of a degree of square, the grid is not turned.
  return Math.abs(deg) < 0.05 ? 0 : deg;
}

/** Squares the given cells with a square of 2r + 1 cells: separable, by prefix sums. */
function dilate(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const vertical = Math.min(r, h - 1);
  const rows = new Uint8Array(w * h);
  const prefix = new Int32Array(w + 1);
  for (let j = 0; j < h; j++) {
    const base = j * w;
    for (let i = 0; i < w; i++)
      prefix[i + 1] = (prefix[i] as number) + (src[base + i] as number);
    for (let i = 0; i < w; i++) {
      const a = Math.max(0, i - r);
      const b = Math.min(w, i + r + 1);
      if ((prefix[b] as number) - (prefix[a] as number) > 0) rows[base + i] = 1;
    }
  }
  // Slide a window of rows, maintaining a count per column. Each row
  // enters and leaves once, both times in contiguous memory order.
  const out = new Uint8Array(w * h);
  const counts = new Int32Array(w);
  for (let j = -vertical; j < h; j++) {
    const enter = (j + vertical) * w;
    const leave = (j - vertical - 1) * w;
    if (enter < rows.length)
      for (let i = 0; i < w; i++)
        counts[i] = (counts[i] as number) + (rows[enter + i] as number);
    if (leave >= 0)
      for (let i = 0; i < w; i++)
        counts[i] = (counts[i] as number) - (rows[leave + i] as number);
    if (j < 0) continue;
    for (let i = 0; i < w; i++) if (counts[i]) out[j * w + i] = 1;
  }
  return out;
}

/**
 * Grow labelled cells by a square of 2r + 1 cells, along rows then columns:
 * each cell takes the label of the nearest labelled cell within r.
 */
function growLabels(
  src: Int32Array,
  w: number,
  h: number,
  r: number,
): Int32Array {
  // Store the nearest position to the left, then resolve it against
  // the nearest position to the right. The earlier cell wins a tie.
  const mid = new Int32Array(w * h);
  for (let j = 0; j < h; j++) {
    const base = j * w;
    let left = -r - 1;
    for (let i = 0; i < w; i++) {
      if (src[base + i]) left = i;
      mid[base + i] = left;
    }
    let right = w + r;
    for (let i = w - 1; i >= 0; i--) {
      const at = base + i;
      if (src[at]) right = i;
      const before = mid[at] as number;
      const nearest = i - before <= right - i ? before : right;
      mid[at] =
        Math.abs(i - nearest) <= r ? (src[base + nearest] as number) : 0;
    }
  }
  // Keep one position per column so both vertical sweeps also visit
  // entire rows at a time, without transposing either grid.
  const out = new Int32Array(w * h);
  const last = new Int32Array(w).fill(-r - 1);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const at = j * w + i;
      if (mid[at]) last[i] = j;
      out[at] = last[i] as number;
    }
  }
  last.fill(h + r);
  for (let j = h - 1; j >= 0; j--) {
    for (let i = 0; i < w; i++) {
      const at = j * w + i;
      if (mid[at]) last[i] = j;
      const above = out[at] as number;
      const below = last[i] as number;
      const nearest = j - above <= below - j ? above : below;
      out[at] =
        Math.abs(j - nearest) <= r ? (mid[nearest * w + i] as number) : 0;
    }
  }
  return out;
}

/**
 * Label the 4-connected components of the cells with the given mask value, in `into`
 * (0 where not taken), starting at `first`. Returns one past the last label.
 */
function components(
  w: number,
  h: number,
  mask: Uint8Array,
  value: 0 | 1,
  into: Int32Array,
  first: number,
  queue: Int32Array,
  seeds?: Iterable<number>,
): number {
  let next = first;
  const flood = (start: number, label: number) => {
    let head = 0;
    let tail = 0;
    into[start] = label;
    queue[tail++] = start;
    while (head < tail) {
      const at = queue[head++] as number;
      const i = at % w;
      if (i > 0 && !into[at - 1] && mask[at - 1] === value) {
        into[at - 1] = label;
        queue[tail++] = at - 1;
      }
      if (i < w - 1 && !into[at + 1] && mask[at + 1] === value) {
        into[at + 1] = label;
        queue[tail++] = at + 1;
      }
      if (at >= w && !into[at - w] && mask[at - w] === value) {
        into[at - w] = label;
        queue[tail++] = at - w;
      }
      if (at < mask.length - w && !into[at + w] && mask[at + w] === value) {
        into[at + w] = label;
        queue[tail++] = at + w;
      }
    }
  };
  if (seeds) {
    // Every seed joins one component: the first label.
    for (const s of seeds) if (!into[s] && mask[s] === value) flood(s, first);
    return first + 1;
  }
  for (let index = 0; index < w * h; index++)
    if (!into[index] && mask[index] === value) flood(index, next++);
  return next;
}

/** Perpendicular distance of point p from the line through a and b. */
function offLine(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length = Math.hypot(dx, dy);
  if (!length) return Math.hypot(px - ax, py - ay);
  return Math.abs((px - ax) * dy - (py - ay) * dx) / length;
}

/** Douglas-Peucker on a closed ring of x, y pairs. */
export function simplifyRing(ring: number[], tolerance: number): number[] {
  const n = ring.length / 2;
  if (n <= 4) return ring;
  // Split at the point farthest from the first, so the ring has two ends.
  let far = 0;
  let farDist = -1;
  for (let k = 1; k < n; k++) {
    const d = Math.hypot(
      (ring[2 * k] as number) - (ring[0] as number),
      (ring[2 * k + 1] as number) - (ring[1] as number),
    );
    if (d > farDist) {
      farDist = d;
      far = k;
    }
  }
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[far] = 1;
  const stack: Array<[number, number]> = [
    [0, far],
    [far, n],
  ];
  while (stack.length) {
    const [a, b] = stack.pop() as [number, number];
    const ax = ring[2 * a] as number;
    const ay = ring[2 * a + 1] as number;
    const bk = b % n;
    const bx = ring[2 * bk] as number;
    const by = ring[2 * bk + 1] as number;
    let worst = -1;
    let worstDist = tolerance;
    for (let k = a + 1; k < b; k++) {
      const d = offLine(
        ring[2 * k] as number,
        ring[2 * k + 1] as number,
        ax,
        ay,
        bx,
        by,
      );
      if (d > worstDist) {
        worstDist = d;
        worst = k;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  const out: number[] = [];
  for (let k = 0; k < n; k++)
    if (keep[k]) out.push(ring[2 * k] as number, ring[2 * k + 1] as number);
  return out;
}

/** Twice the signed area of a ring of x, y pairs. */
export function ringArea(ring: readonly number[]): number {
  let twice = 0;
  const n = ring.length;
  for (let k = 0; k < n; k += 2) {
    const j = (k + 2) % n;
    twice +=
      (ring[k] as number) * (ring[j + 1] as number) -
      (ring[j] as number) * (ring[k + 1] as number);
  }
  return twice / 2;
}

/** The convex hull of x, y pairs, counter-clockwise in a y-up sense. */
function hull(points: number[]): number[] {
  const pts: Array<[number, number]> = [];
  for (let k = 0; k + 1 < points.length; k += 2)
    pts.push([points[k] as number, points[k + 1] as number]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return points.slice();
  const cross = (
    o: [number, number],
    a: [number, number],
    b: [number, number],
  ) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Array<[number, number]> = [];
  for (const p of pts) {
    while (
      lower.length >= 2 &&
      cross(
        lower[lower.length - 2] as [number, number],
        lower[lower.length - 1] as [number, number],
        p,
      ) <= 0
    )
      lower.pop();
    lower.push(p);
  }
  const upper: Array<[number, number]> = [];
  for (let k = pts.length - 1; k >= 0; k--) {
    const p = pts[k] as [number, number];
    while (
      upper.length >= 2 &&
      cross(
        upper[upper.length - 2] as [number, number],
        upper[upper.length - 1] as [number, number],
        p,
      ) <= 0
    )
      upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper].flat();
}

/** Draw a segment into every cell it passes through, 4-connected. */
function drawSegment(
  grid: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): void {
  let i = Math.floor(x0);
  let j = Math.floor(y0);
  const iEnd = Math.floor(x1);
  const jEnd = Math.floor(y1);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const stepI = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepJ = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  let tMaxX = dx ? (stepI > 0 ? i + 1 - x0 : x0 - i) / Math.abs(dx) : Infinity;
  let tMaxY = dy ? (stepJ > 0 ? j + 1 - y0 : y0 - j) / Math.abs(dy) : Infinity;
  const tDeltaX = dx ? 1 / Math.abs(dx) : Infinity;
  const tDeltaY = dy ? 1 / Math.abs(dy) : Infinity;
  if (i >= 0 && i < w && j >= 0 && j < h) grid[j * w + i] = 1;
  let steps = Math.abs(iEnd - i) + Math.abs(jEnd - j);
  while (steps-- > 0) {
    if (tMaxX < tMaxY) {
      i += stepI;
      tMaxX += tDeltaX;
    } else {
      j += stepJ;
      tMaxY += tDeltaY;
    }
    if (i >= 0 && i < w && j >= 0 && j < h) grid[j * w + i] = 1;
  }
}

/**
 * How far along a ray, in cells, the first drawn cell lies beyond `skip`
 * cells from its start; null when none lies within `reach`.
 */
function firstHit(
  grid: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  dx: number,
  dy: number,
  reach: number,
  skip: number,
): number | null {
  let i = Math.floor(x0);
  let j = Math.floor(y0);
  const stepI = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepJ = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  let tMaxX = dx ? (stepI > 0 ? i + 1 - x0 : x0 - i) / Math.abs(dx) : Infinity;
  let tMaxY = dy ? (stepJ > 0 ? j + 1 - y0 : y0 - j) / Math.abs(dy) : Infinity;
  const tDeltaX = dx ? 1 / Math.abs(dx) : Infinity;
  const tDeltaY = dy ? 1 / Math.abs(dy) : Infinity;
  for (;;) {
    // The distance at which the ray enters the next cell.
    const t = Math.min(tMaxX, tMaxY);
    if (t > reach) return null;
    if (tMaxX < tMaxY) {
      i += stepI;
      tMaxX += tDeltaX;
    } else {
      j += stepJ;
      tMaxY += tDeltaY;
    }
    if (i < 0 || j < 0 || i >= w || j >= h) return null;
    if (t > skip && grid[j * w + i]) return t + 0.5;
  }
}

/**
 * Where rays of length `reach` (x, y, dx, dy in turn) cross each other
 * beyond `skip` from both starts: `draw` gets each ray up to its nearest
 * crossing.
 */
function crossings(
  rays: number[],
  reach: number,
  skip: number,
  draw: (x0: number, y0: number, x1: number, y1: number) => void,
): void {
  const count = rays.length / 4;
  if (count < 2) return;
  const size = Math.max(1, reach);
  const buckets = new Map<string, number[]>();
  for (let r = 0; r < count; r++) {
    const x = rays[4 * r] as number;
    const y = rays[4 * r + 1] as number;
    const ex = x + (rays[4 * r + 2] as number) * reach;
    const ey = y + (rays[4 * r + 3] as number) * reach;
    for (
      let bx = Math.floor(Math.min(x, ex) / size);
      bx <= Math.floor(Math.max(x, ex) / size);
      bx++
    )
      for (
        let by = Math.floor(Math.min(y, ey) / size);
        by <= Math.floor(Math.max(y, ey) / size);
        by++
      ) {
        const key = `${bx},${by}`;
        const list = buckets.get(key);
        if (list) list.push(r);
        else buckets.set(key, [r]);
      }
  }
  const nearest = new Float64Array(count).fill(Infinity);
  const seen = new Set<number>();
  for (const list of buckets.values()) {
    if (list.length > 400) continue;
    for (let a = 0; a < list.length; a++)
      for (let b = a + 1; b < list.length; b++) {
        const p = list[a] as number;
        const q = list[b] as number;
        const pair = p < q ? p * count + q : q * count + p;
        if (seen.has(pair)) continue;
        seen.add(pair);
        const px = rays[4 * p] as number;
        const py = rays[4 * p + 1] as number;
        const pdx = rays[4 * p + 2] as number;
        const pdy = rays[4 * p + 3] as number;
        const qx = rays[4 * q] as number;
        const qy = rays[4 * q + 1] as number;
        const qdx = rays[4 * q + 2] as number;
        const qdy = rays[4 * q + 3] as number;
        const den = pdx * qdy - pdy * qdx;
        // Parallel rays, or nearly, never meet at one place.
        if (Math.abs(den) < 0.2) continue;
        const ex = qx - px;
        const ey = qy - py;
        const t = (ex * qdy - ey * qdx) / den;
        const u = (ex * pdy - ey * pdx) / den;
        if (t <= skip || u <= skip || t > reach || u > reach) continue;
        if (t < (nearest[p] as number)) nearest[p] = t;
        if (u < (nearest[q] as number)) nearest[q] = u;
      }
  }
  for (let r = 0; r < count; r++) {
    const t = nearest[r] as number;
    if (!Number.isFinite(t)) continue;
    const x = rays[4 * r] as number;
    const y = rays[4 * r + 1] as number;
    draw(
      x,
      y,
      x + (rays[4 * r + 2] as number) * (t + 0.5),
      y + (rays[4 * r + 3] as number) * (t + 0.5),
    );
  }
}

/**
 * Close the floor that `lines` draw, with openings up to `options.opening`
 * closed. Null when there are no lines.
 */
export function outlineOf(
  lines: readonly Line[],
  options: AreaOptions,
): Outline | null {
  if (!lines.some((p) => p.length >= 4)) return null;
  const turn = mainTurn(lines);
  const rad = (turn * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // Turned coordinates: the walls run along u and v.
  const toU = (x: number, y: number) => x * cos + y * sin;
  const toV = (x: number, y: number) => -x * sin + y * cos;
  let u0 = Infinity;
  let v0 = Infinity;
  let u1 = -Infinity;
  let v1 = -Infinity;
  for (const p of lines)
    for (let k = 0; k + 1 < p.length; k += 2) {
      const x = p[k] as number;
      const y = p[k + 1] as number;
      const u = toU(x, y);
      const v = toV(x, y);
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
  const maxCells = options.maxCells ?? MAX_CELLS;
  const half = options.opening / 2;
  // The grid reaches past the lines by half an opening and a margin, so its
  // edge is outside.
  let cell = options.cell;
  for (let tries = 0; tries < 60; tries++) {
    const pad = half + 4 * cell + options.seal;
    const cells =
      Math.ceil((u1 - u0 + 2 * pad) / cell + 1) *
      Math.ceil((v1 - v0 + 2 * pad) / cell + 1);
    if (cells <= maxCells) break;
    cell *= Math.sqrt(cells / maxCells) * 1.01;
  }
  const s = Math.max(1, Math.round(options.seal / 2 / cell));
  const pad = half + (s + 4) * cell;
  const gu = u0 - pad;
  const gv = v0 - pad;
  const w = Math.ceil((u1 - u0 + 2 * pad) / cell) + 1;
  const h = Math.ceil((v1 - v0 + 2 * pad) / cell) + 1;
  const n = w * h;
  // `drawn` holds the lines as drawn; `line` adds the closed openings.
  const drawn = new Uint8Array(n);
  const gx = (x: number, y: number) => (toU(x, y) - gu) / cell;
  const gy = (x: number, y: number) => (toV(x, y) - gv) / cell;
  // Every straight piece in grid cells, drawn.
  const pieces4: number[] = [];
  for (const p of lines)
    for (let k = 0; k + 3 < p.length; k += 2) {
      const ax = gx(p[k] as number, p[k + 1] as number);
      const ay = gy(p[k] as number, p[k + 1] as number);
      const bx = gx(p[k + 2] as number, p[k + 3] as number);
      const by = gy(p[k + 2] as number, p[k + 3] as number);
      drawSegment(drawn, w, h, ax, ay, bx, by);
      if (Math.hypot(bx - ax, by - ay) * cell >= options.minPiece)
        pieces4.push(ax, ay, bx, by);
    }
  // A probe goes on from the end of a straight piece, in its direction: a
  // free end, or a corner where the line turns onto a short piece, as a
  // wall's face turns onto its end at a door.
  const jamb = options.maxJamb / cell;
  const isDrawn = (x: number, y: number) => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    return i >= 0 && j >= 0 && i < w && j < h && drawn[j * w + i] === 1;
  };
  // How far a drawn line runs from the end (x, y) of a piece across it, in
  // direction (nx, ny), in cells: tried at the end and a cell back into the
  // piece, as a corner may fall either side of the cell edge.
  const runFrom = (
    x: number,
    y: number,
    nx: number,
    ny: number,
    backX: number,
    backY: number,
  ) => {
    let best = 0;
    for (const back of [0, 1]) {
      const ox = x + backX * back;
      const oy = y + backY * back;
      let k = 1;
      while (k <= jamb + 3 && isDrawn(ox + nx * k, oy + ny * k)) k++;
      if (k - 1 > best) best = k - 1;
    }
    return best;
  };
  // Whether a line crosses the piece within a wall's thickness behind its
  // end, on both sides of it: the end is then on a wall's outer face, having
  // crossed its inner one, and going on would leave the building.
  const crossedBehind = (x: number, y: number, dx: number, dy: number) => {
    const firstOn = (side: number) => {
      const ox = x - dy * 2 * side;
      const oy = y + dx * 2 * side;
      for (let k = 3; k <= jamb; k++)
        if (isDrawn(ox - dx * k, oy - dy * k)) return k;
      return -1;
    };
    const a = firstOn(1);
    const b = firstOn(-1);
    return a > 0 && b > 0 && Math.abs(a - b) <= 3;
  };
  const reachCells = options.opening / cell;
  // x, y, dx, dy and how far it may go, in cells.
  const probes: number[] = [];
  for (let k = 0; k + 3 < pieces4.length; k += 4) {
    const ax = pieces4[k] as number;
    const ay = pieces4[k + 1] as number;
    const bx = pieces4[k + 2] as number;
    const by = pieces4[k + 3] as number;
    const length = Math.hypot(bx - ax, by - ay);
    const ux = (bx - ax) / length;
    const uy = (by - ay) / length;
    for (const [ex, ey, dx, dy] of [
      [ax, ay, -ux, -uy],
      [bx, by, ux, uy],
    ] as Array<[number, number, number, number]>) {
      // Across the end: (-dy, dx) and back.
      const left = runFrom(ex, ey, -dy, dx, -dx, -dy);
      const right = runFrom(ex, ey, dy, -dx, -dx, -dy);
      const joint = left >= 2 && right >= 2;
      // A face that turns one way onto a long line is a corner of the
      // building, and does not go on.
      if (!joint && Math.max(left, right) > jamb) continue;
      // A line that ends on a line running both ways goes on across that
      // wall only, to its other face, as where a wall meets the inside of
      // another that runs on past the building.
      if (joint && crossedBehind(ex, ey, dx, dy)) continue;
      probes.push(ex, ey, dx, dy, joint ? jamb : reachCells);
    }
  }
  const line = drawn.slice();
  // A probe that meets a drawn line within its reach closes the gap up to
  // it. Cells within two of its start are its own corner.
  const skip = 2;
  const missed: number[] = [];
  for (let k = 0; k + 4 < probes.length; k += 5) {
    const x = probes[k] as number;
    const y = probes[k + 1] as number;
    const dx = probes[k + 2] as number;
    const dy = probes[k + 3] as number;
    const reach = probes[k + 4] as number;
    const hit = firstHit(drawn, w, h, x, y, dx, dy, reach, skip);
    if (hit !== null) drawSegment(line, w, h, x, y, x + dx * hit, y + dy * hit);
    else if (reach === reachCells) missed.push(x, y, dx, dy);
  }
  // Two probes that meet nothing still close a gap where they cross, as at
  // a corner with glass on both sides.
  crossings(missed, reachCells, skip, (x0, y0, x1, y1) =>
    drawSegment(line, w, h, x0, y0, x1, y1),
  );
  // The space a small square fits in: cells farther than s from every line.
  const near = dilate(line, w, h, s);
  const queue = new Int32Array(n);
  const spaces = new Int32Array(n);
  const border: number[] = [];
  for (let i = 0; i < w; i++) border.push(i, (h - 1) * w + i);
  for (let j = 0; j < h; j++) border.push(j * w, j * w + w - 1);
  // Label 1 is the outside; rooms are 2 and up.
  components(w, h, near, 0, spaces, 1, queue, border);
  const labels = components(w, h, near, 0, spaces, 2, queue);
  // Grown back by the square: the outside reaches the outer lines, and each
  // room its own walls.
  const grown = growLabels(spaces, w, h, s);
  // The floor is what the outside does not reach, without the lines that
  // stick out of it: a square of five cells fits nowhere in a line.
  const notFloor = new Uint8Array(n);
  for (let index = 0; index < n; index++)
    if (grown[index] === 1) notFloor[index] = 1;
  const shrunk = dilate(notFloor, w, h, 2);
  for (let index = 0; index < n; index++) shrunk[index] = shrunk[index] ? 0 : 1;
  const floor = dilate(shrunk, w, h, 2);
  const isOutside = (index: number) => !floor[index];
  // The floor: every cell the outside does not reach, in pieces.
  const pieces = spaces;
  pieces.fill(0);
  const pieceCount = components(w, h, floor, 1, pieces, 1, queue);
  const sizes = new Float64Array(pieceCount);
  const edges = new Float64Array(pieceCount);
  const sumU = new Float64Array(pieceCount);
  const sumV = new Float64Array(pieceCount);
  for (let index = 0; index < n; index++) {
    const p = pieces[index] as number;
    if (!p) continue;
    const i = index % w;
    const j = (index - i) / w;
    sizes[p] = (sizes[p] as number) + 1;
    sumU[p] = (sumU[p] as number) + i;
    sumV[p] = (sumV[p] as number) + j;
    if (
      (i > 0 && isOutside(index - 1)) ||
      (i < w - 1 && isOutside(index + 1)) ||
      (j > 0 && isOutside(index - w)) ||
      (j < h - 1 && isOutside(index + w))
    )
      edges[p] = (edges[p] as number) + 1;
  }
  let main = 0;
  for (let p = 1; p < pieceCount; p++)
    if (!main || (sizes[p] as number) > (sizes[main] as number)) main = p;
  if (!main) return null;
  const c2 = cell * cell;
  // A line's cell straddles the line: half of each edge cell is outside.
  const areaOf = (p: number) =>
    ((sizes[p] as number) - (edges[p] as number) / 2) * c2;
  const toX = (gx: number, gy: number) => {
    const u = gu + gx * cell;
    const v = gv + gy * cell;
    return u * cos - v * sin;
  };
  const toY = (gx: number, gy: number) => {
    const u = gu + gx * cell;
    const v = gv + gy * cell;
    return u * sin + v * cos;
  };
  const others: Piece[] = [];
  for (let p = 1; p < pieceCount; p++) {
    if (p === main) continue;
    const s = sizes[p] as number;
    const cx = (sumU[p] as number) / s + 0.5;
    const cy = (sumV[p] as number) / s + 0.5;
    others.push({
      area: Math.max(0, areaOf(p)),
      x: toX(cx, cy),
      y: toY(cx, cy),
    });
  }
  others.sort((a, b) => b.area - a.area);
  const inMain = (index: number) => pieces[index] === main;
  const ring = traceRing(w, h, inMain);
  // Openings: stretches of the outline whose inside cell holds no line.
  const openings: Opening[] = [];
  let onLineEdges = 0;
  const total = ring.inside.length;
  let start = -1;
  for (let k = 0; k < total; k++)
    if (drawn[ring.inside[k] as number]) {
      start = k;
      break;
    }
  if (start >= 0) {
    let run = -1;
    for (let step = 1; step <= total; step++) {
      const k = (start + step) % total;
      const lined = drawn[ring.inside[k] as number] === 1;
      if (lined) onLineEdges++;
      if (!lined && run < 0) run = k;
      if (lined && run >= 0) {
        // The gap runs from the corner before `run` to the corner before `k`.
        const ax = ring.corners[2 * run] as number;
        const ay = ring.corners[2 * run + 1] as number;
        const bx = ring.corners[2 * k] as number;
        const by = ring.corners[2 * k + 1] as number;
        const width = Math.hypot(bx - ax, by - ay) * cell;
        if (width >= Math.max(3 * cell, half / 4))
          openings.push({
            width,
            x: toX((ax + bx) / 2, (ay + by) / 2),
            y: toY((ax + bx) / 2, (ay + by) / 2),
          });
        run = -1;
      }
    }
  }
  openings.sort((a, b) => b.width - a.width);
  const gridRing = simplifyRing(ring.corners, 0.75);
  const polygon: number[] = [];
  for (let k = 0; k + 1 < gridRing.length; k += 2)
    polygon.push(
      toX(gridRing[k] as number, gridRing[k + 1] as number),
      toY(gridRing[k] as number, gridRing[k + 1] as number),
    );
  let perimeter = 0;
  for (let k = 0; k < polygon.length; k += 2) {
    const j = (k + 2) % polygon.length;
    perimeter += Math.hypot(
      (polygon[j] as number) - (polygon[k] as number),
      (polygon[j + 1] as number) - (polygon[k + 1] as number),
    );
  }
  let bx0 = Infinity;
  let by0 = Infinity;
  let bx1 = -Infinity;
  let by1 = -Infinity;
  for (let k = 0; k + 1 < polygon.length; k += 2) {
    const x = polygon[k] as number;
    const y = polygon[k + 1] as number;
    if (x < bx0) bx0 = x;
    if (x > bx1) bx1 = x;
    if (y < by0) by0 = y;
    if (y > by1) by1 = y;
  }
  const cellOf = (x: number, y: number): number => {
    const i = Math.floor((toU(x, y) - gu) / cell);
    const j = Math.floor((toV(x, y) - gv) / cell);
    return i < 0 || j < 0 || i >= w || j >= h ? -1 : j * w + i;
  };
  // Room sizes, counted once on first use.
  const roomBoxes = new CellBoxes(labels);
  let roomCells: Float64Array | null = null;
  let roomEdges: Float64Array | null = null;
  const rooms = () => {
    if (!roomCells || !roomEdges) {
      roomCells = new Float64Array(labels);
      roomEdges = new Float64Array(labels);
      for (let index = 0; index < n; index++) {
        const g = grown[index] as number;
        if (g < 2 || !inMain(index)) continue;
        roomCells[g] = (roomCells[g] as number) + 1;
        const i = index % w;
        roomBoxes.add(g, i, (index - i) / w);
        if (
          (i > 0 && line[index - 1]) ||
          (i < w - 1 && line[index + 1]) ||
          (index >= w && line[index - w]) ||
          (index < n - w && line[index + w])
        )
          roomEdges[g] = (roomEdges[g] as number) + 1;
      }
    }
    return { roomCells, roomEdges };
  };
  const faceAt = (x: number, y: number, reach: number): Face | null => {
    const at = cellOf(x, y);
    if (at < 0) return null;
    const ci = at % w;
    const cj = (at - ci) / w;
    const steps = Math.max(0, Math.ceil(reach / cell));
    let found = 0;
    // The nearest room cell, ring by ring.
    for (let d = 0; d <= steps && !found; d++) {
      for (let dj = -d; dj <= d && !found; dj++)
        for (let di = -d; di <= d; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== d) continue;
          const i = ci + di;
          const j = cj + dj;
          if (i < 0 || j < 0 || i >= w || j >= h) continue;
          const index = j * w + i;
          const g = grown[index] as number;
          if (g >= 2 && inMain(index)) {
            found = g;
            break;
          }
        }
    }
    if (!found) return null;
    const id = found;
    const { roomCells: cells, roomEdges: rims } = rooms();
    const area = ((cells[id] as number) + (rims[id] as number) / 2) * c2;
    return {
      id,
      area,
      polygon: () => {
        const traced = traceRing(
          w,
          h,
          (index) => grown[index] === id && inMain(index),
          roomBoxes.get(id),
        );
        const simple = simplifyRing(traced.corners, 0.75);
        const out: number[] = [];
        for (let k = 0; k + 1 < simple.length; k += 2)
          out.push(
            toX(simple[k] as number, simple[k + 1] as number),
            toY(simple[k] as number, simple[k + 1] as number),
          );
        return out;
      },
    };
  };
  // The floor without the spaces numbered in `without`, and without the
  // lines left round them: a square of five cells fits nowhere in a line.
  const floorWithout = (without: readonly number[]) => {
    if (!without.length) return inMain;
    const off = new Set(without);
    const gone = new Uint8Array(n);
    for (let index = 0; index < n; index++)
      if (!inMain(index) || off.has(grown[index] as number)) gone[index] = 1;
    const kept = dilate(gone, w, h, 2);
    for (let index = 0; index < n; index++) kept[index] = kept[index] ? 0 : 1;
    const opened = dilate(kept, w, h, 2);
    return (index: number) => opened[index] === 1 && inMain(index);
  };
  const ringOf = (inside: (index: number) => boolean) => {
    const simple = simplifyRing(traceRing(w, h, inside).corners, 0.75);
    const out: number[] = [];
    for (let k = 0; k + 1 < simple.length; k += 2)
      out.push(
        toX(simple[k] as number, simple[k + 1] as number),
        toY(simple[k] as number, simple[k + 1] as number),
      );
    return out;
  };
  const pockets = (
    minArea: number,
    without: readonly number[] = [],
  ): Pocket[] => {
    const floorCell = floorWithout(without);
    const shell = hull(
      without.length
        ? simplifyRing(traceRing(w, h, floorCell).corners, 0.75)
        : gridRing,
    );
    if (shell.length < 6) return [];
    // Cells whose middle is inside the hull and outside the floor.
    const inHull = new Uint8Array(n);
    for (let j = 0; j < h; j++) {
      const y = j + 0.5;
      let lo = Infinity;
      let hi = -Infinity;
      for (let k = 0; k < shell.length; k += 2) {
        const m = (k + 2) % shell.length;
        const ax = shell[k] as number;
        const ay = shell[k + 1] as number;
        const bx = shell[m] as number;
        const by = shell[m + 1] as number;
        if ((ay <= y && by > y) || (by <= y && ay > y)) {
          const x = ax + ((y - ay) * (bx - ax)) / (by - ay);
          if (x < lo) lo = x;
          if (x > hi) hi = x;
        }
      }
      if (!(hi > lo)) continue;
      const iFrom = Math.max(0, Math.ceil(lo - 0.5));
      const iTo = Math.min(w - 1, Math.floor(hi - 0.5));
      for (let i = iFrom; i <= iTo; i++) {
        const index = j * w + i;
        if (!floorCell(index)) inHull[index] = 1;
      }
    }
    // Slivers between the hull and walls a hair off its line are no notch:
    // a square half an opening wide fits nowhere in them.
    const k = Math.max(1, Math.round(half / 2 / cell));
    const outside = new Uint8Array(n);
    for (let index = 0; index < n; index++)
      if (!inHull[index]) outside[index] = 1;
    const core = dilate(outside, w, h, k);
    for (let index = 0; index < n; index++) core[index] = core[index] ? 0 : 1;
    const opened = dilate(core, w, h, k);
    const marks = new Int32Array(n);
    for (let index = 0; index < n; index++)
      if (!inHull[index]) opened[index] = 0;
    const count = components(w, h, opened, 1, marks, 1, queue);
    const boxes = new CellBoxes(count);
    const cells = new Float64Array(count);
    const rims = new Float64Array(count);
    const walled = new Float64Array(count);
    const open = new Float64Array(count);
    const su = new Float64Array(count);
    const sv = new Float64Array(count);
    for (let index = 0; index < n; index++) {
      const m = marks[index] as number;
      if (!m) continue;
      const i = index % w;
      const j = (index - i) / w;
      boxes.add(m, i, j);
      cells[m] = (cells[m] as number) + 1;
      su[m] = (su[m] as number) + i;
      sv[m] = (sv[m] as number) + j;
      let floorSides = 0;
      let openSides = 0;
      for (const [ok, other] of [
        [i > 0, index - 1],
        [i < w - 1, index + 1],
        [j > 0, index - w],
        [j < h - 1, index + w],
      ] as Array<[boolean, number]>) {
        if (!ok || marks[other] === m) continue;
        if (floorCell(other)) floorSides++;
        else openSides++;
      }
      if (floorSides) rims[m] = (rims[m] as number) + 1;
      walled[m] = (walled[m] as number) + floorSides;
      open[m] = (open[m] as number) + openSides;
    }
    const out: Pocket[] = [];
    for (let m = 1; m < count; m++) {
      const area = ((cells[m] as number) + (rims[m] as number) / 2) * c2;
      if (area < minArea) continue;
      // A notch is closed on three sides: its mouth is a small share of its
      // edge. The triangle the hull cuts off an L's corner is open along
      // its long side, and is no notch.
      const edge = (walled[m] as number) + (open[m] as number);
      if (!edge || (open[m] as number) > edge * NOTCH_MOUTH) continue;
      const s = cells[m] as number;
      const cx = (su[m] as number) / s + 0.5;
      const cy = (sv[m] as number) / s + 0.5;
      const traced = traceRing(
        w,
        h,
        (index) => marks[index] === m,
        boxes.get(m),
      );
      const simple = simplifyRing(traced.corners, 0.75);
      const polygon: number[] = [];
      for (let k = 0; k + 1 < simple.length; k += 2)
        polygon.push(
          toX(simple[k] as number, simple[k + 1] as number),
          toY(simple[k] as number, simple[k + 1] as number),
        );
      out.push({ area, x: toX(cx, cy), y: toY(cx, cy), polygon });
    }
    return out.sort((a, b) => b.area - a.area);
  };
  return {
    area: Math.max(0, areaOf(main)),
    polygon,
    perimeter,
    onLine: total ? onLineEdges / total : 0,
    openings,
    others,
    cell,
    turn,
    box: { x0: bx0, y0: by0, x1: bx1, y1: by1 },
    inside: (x, y) => {
      const at = cellOf(x, y);
      return at >= 0 && inMain(at);
    },
    faceAt,
    pockets,
    polygonWithout: (without) => ringOf(floorWithout(without)),
    strips: (minShare, minRatio) => {
      // The floor's extent along each row and column, and each space's box.
      const rowLo = new Int32Array(h).fill(w);
      const rowHi = new Int32Array(h).fill(-1);
      const colLo = new Int32Array(w).fill(h);
      const colHi = new Int32Array(w).fill(-1);
      for (let index = 0; index < n; index++) {
        if (!inMain(index)) continue;
        const i = index % w;
        const j = (index - i) / w;
        if (i < (rowLo[j] as number)) rowLo[j] = i;
        if (i > (rowHi[j] as number)) rowHi[j] = i;
        if (j < (colLo[i] as number)) colLo[i] = j;
        if (j > (colHi[i] as number)) colHi[i] = j;
      }
      // The floor's extent over a run of rows (or columns): its widest reach.
      const reach = (
        lo: Int32Array,
        hi: Int32Array,
        from: number,
        to: number,
      ) => {
        let a = Infinity;
        let b = -Infinity;
        for (let k = from; k <= to; k++) {
          if ((hi[k] as number) < 0) continue;
          a = Math.min(a, lo[k] as number);
          b = Math.max(b, hi[k] as number);
        }
        return b >= a ? b - a + 1 : 0;
      };
      const { roomCells: cells } = rooms();
      const out: Strip[] = [];
      for (let g = 2; g < labels; g++) {
        const count = cells[g] as number;
        if (!count) continue;
        const [i0, j0, i1, j1] = roomBoxes.get(g);
        const along = i1 - i0 + 1;
        const across = j1 - j0 + 1;
        const floorU = reach(rowLo, rowHi, j0, j1);
        const floorV = reach(colLo, colHi, i0, i1);
        const area = count * c2;
        // Long, thin and level along one axis.
        const strip = (length: number, box: number, floor: number) => {
          const thick = count / length;
          return (
            length >= floor * minShare &&
            length >= thick * minRatio &&
            box <= thick * LEVEL_SLACK + 2
          );
        };
        if (strip(along, across, floorU)) out.push({ id: g, area, axis: 'u' });
        else if (strip(across, along, floorV))
          out.push({ id: g, area, axis: 'v' });
      }
      return out;
    },
    attached: (minTouch, minWidth) => {
      const touch = new Float64Array(labels);
      const wide = new Uint8Array(labels);
      const deep = dilate(
        line,
        w,
        h,
        Math.max(1, Math.round(minWidth / 2 / cell)),
      );
      const steps = [1, -1, w, -w];
      for (let index = 0; index < n; index++) {
        const g = grown[index] as number;
        if (g < 2 || !inMain(index)) continue;
        if (!deep[index]) wide[g] = 1;
        for (const d of steps) {
          const a = index + d;
          const b = a + d;
          const c = b + d;
          if (a < 0 || c < 0 || a >= n || c >= n || !line[a]) continue;
          if (isOutside(b) || (line[b] && isOutside(c))) {
            touch[g] = (touch[g] as number) + 1;
            break;
          }
        }
      }
      const out: Pocket[] = [];
      const { roomCells: cells, roomEdges: rims } = rooms();
      for (let g = 2; g < labels; g++) {
        // Along a quarter of its edge at least: a room with one stretch of
        // single wall is still a room.
        if (
          !wide[g] ||
          (touch[g] as number) * cell < minTouch ||
          (touch[g] as number) < (rims[g] as number) * TOUCH_SHARE
        )
          continue;
        const traced = traceRing(
          w,
          h,
          (index) => grown[index] === g && inMain(index),
          roomBoxes.get(g),
        );
        const simple = simplifyRing(traced.corners, 0.75);
        const polygon: number[] = [];
        let sx = 0;
        let sy = 0;
        for (let k = 0; k + 1 < simple.length; k += 2) {
          const x = toX(simple[k] as number, simple[k + 1] as number);
          const y = toY(simple[k] as number, simple[k + 1] as number);
          polygon.push(x, y);
          sx += x;
          sy += y;
        }
        const count = polygon.length / 2 || 1;
        out.push({
          area: ((cells[g] as number) + (rims[g] as number) / 2) * c2,
          x: sx / count,
          y: sy / count,
          polygon,
          id: g,
        });
      }
      return out.sort((a, b) => b.area - a.area);
    },
  };
}

type CellBox = readonly [number, number, number, number];

/** Inclusive bounds for each component, recorded in row order as we count cells. */
class CellBoxes {
  private readonly bounds: Int32Array;

  constructor(count: number) {
    this.bounds = new Int32Array(4 * count).fill(-1);
  }

  add(label: number, i: number, j: number): void {
    const k = 4 * label;
    const b = this.bounds;
    if (b[k] === -1) {
      b[k] = i;
      b[k + 1] = j;
    } else if (i < (b[k] as number)) b[k] = i;
    if (i > (b[k + 2] as number)) b[k + 2] = i;
    b[k + 3] = j;
  }

  get(label: number): CellBox {
    const k = 4 * label;
    const b = this.bounds;
    return [
      b[k] as number,
      b[k + 1] as number,
      b[k + 2] as number,
      b[k + 3] as number,
    ];
  }
}

/**
 * The outer boundary of the cells `inside` accepts, along cell edges: the
 * longest closed ring, as grid corners, with the inside cell of each edge.
 */
function traceRing(
  w: number,
  h: number,
  inside: (index: number) => boolean,
  [i0, j0, i1, j1]: CellBox = [0, 0, w - 1, h - 1],
): { corners: number[]; inside: number[] } {
  // Each boundary edge runs with its inside cell on the right (y down), and
  // is keyed by its start corner. A corner may start two edges where cells
  // touch at a point only.
  const W = w + 1;
  const next = new Map<number, number[]>();
  const cellOfEdge = new Map<number, number>();
  const add = (from: number, to: number, cell: number) => {
    const list = next.get(from);
    if (list) list.push(to);
    else next.set(from, [to]);
    cellOfEdge.set(from * 4 + direction(from, to, W), cell);
  };
  // Only skip empty margins. Keep whole-grid corner ids and edge order,
  // including where two rings touch or have equal area.
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const index = j * w + i;
      if (!inside(index)) continue;
      if (j === 0 || !inside(index - w)) add(j * W + i, j * W + i + 1, index);
      if (i === w - 1 || !inside(index + 1))
        add(j * W + i + 1, (j + 1) * W + i + 1, index);
      if (j === h - 1 || !inside(index + w))
        add((j + 1) * W + i + 1, (j + 1) * W + i, index);
      if (i === 0 || !inside(index - 1)) add((j + 1) * W + i, j * W + i, index);
    }
  let best: { corners: number[]; inside: number[] } = {
    corners: [],
    inside: [],
  };
  let bestArea = 0;
  const used = new Set<number>();
  for (const [from, list] of next) {
    for (const firstTo of list) {
      const key = from * 4 + direction(from, firstTo, W);
      if (used.has(key)) continue;
      const corners: number[] = [];
      const cells: number[] = [];
      let a = from;
      let b = firstTo;
      for (let guard = 0; guard < 4 * w * h + 4; guard++) {
        const edge = a * 4 + direction(a, b, W);
        used.add(edge);
        corners.push(a % W, Math.floor(a / W));
        cells.push(cellOfEdge.get(edge) as number);
        const outs = next.get(b);
        if (!outs?.length) break;
        let pick = outs[0] as number;
        if (outs.length > 1) {
          // At a pinch, turn right: keep to the cells that touch by an edge.
          const d = direction(a, b, W);
          const right = (d + 1) % 4;
          pick = outs.find((o) => direction(b, o, W) === right) ?? pick;
        }
        a = b;
        b = pick;
        if (a === from && b === firstTo) break;
      }
      const area = Math.abs(ringArea(corners));
      if (area > bestArea) {
        bestArea = area;
        best = { corners, inside: cells };
      }
    }
  }
  return best;
}

/** 0 east, 1 south, 2 west, 3 north, for an edge between two corners. */
function direction(from: number, to: number, W: number): number {
  const d = to - from;
  if (d === 1) return 0;
  if (d === W) return 1;
  if (d === -1) return 2;
  return 3;
}

/** Two lines that cross at their middles, as a cross marks a void or a shaft. */
export interface Cross {
  /** Where the two lines cross, in sheet points. */
  x: number;
  y: number;
  /** The four ends, in turn round the cross, x and y in turn. */
  corners: number[];
  /** The area of the four-sided shape the ends make, in square points. */
  area: number;
}

/**
 * Crosses: pairs of straight lines of about one length that cross at their
 * middles, each between `minLength` and `maxLength` points long.
 */
export function crossesOf(
  lines: readonly Line[],
  minLength: number,
  maxLength: number,
): Cross[] {
  const segs: number[] = [];
  for (const p of lines)
    for (let k = 0; k + 3 < p.length; k += 2) {
      const ax = p[k] as number;
      const ay = p[k + 1] as number;
      const bx = p[k + 2] as number;
      const by = p[k + 3] as number;
      const length = Math.hypot(bx - ax, by - ay);
      if (length >= minLength && length <= maxLength) segs.push(ax, ay, bx, by);
    }
  const count = segs.length / 4;
  const size = Math.max(1, minLength / 4);
  const buckets = new Map<string, number[]>();
  const mid = (s: number, k: 0 | 1) =>
    ((segs[4 * s + k] as number) + (segs[4 * s + 2 + k] as number)) / 2;
  for (let s = 0; s < count; s++) {
    const key = `${Math.floor(mid(s, 0) / size)},${Math.floor(mid(s, 1) / size)}`;
    const list = buckets.get(key);
    if (list) list.push(s);
    else buckets.set(key, [s]);
  }
  const out: Cross[] = [];
  const used = new Uint8Array(count);
  for (let s = 0; s < count; s++) {
    if (used[s]) continue;
    const mx = mid(s, 0);
    const my = mid(s, 1);
    const ax = segs[4 * s] as number;
    const ay = segs[4 * s + 1] as number;
    const dx = (segs[4 * s + 2] as number) - ax;
    const dy = (segs[4 * s + 3] as number) - ay;
    const length = Math.hypot(dx, dy);
    const bi = Math.floor(mx / size);
    const bj = Math.floor(my / size);
    let found = -1;
    for (let di = -1; di <= 1 && found < 0; di++)
      for (let dj = -1; dj <= 1 && found < 0; dj++)
        for (const t of buckets.get(`${bi + di},${bj + dj}`) ?? []) {
          if (t <= s || used[t]) continue;
          const ex = (segs[4 * t + 2] as number) - (segs[4 * t] as number);
          const ey = (segs[4 * t + 3] as number) - (segs[4 * t + 1] as number);
          const other = Math.hypot(ex, ey);
          if (other < length * 0.85 || other > length / 0.85) continue;
          // The middles meet, within a fiftieth of the length.
          if (Math.hypot(mid(t, 0) - mx, mid(t, 1) - my) > length * 0.02 + 0.5)
            continue;
          const sin = Math.abs(dx * ey - dy * ex) / (length * other);
          if (sin < Math.sin((20 * Math.PI) / 180)) continue;
          found = t;
          break;
        }
    if (found < 0) continue;
    used[s] = 1;
    used[found] = 1;
    const ex = (segs[4 * found + 2] as number) - (segs[4 * found] as number);
    const ey =
      (segs[4 * found + 3] as number) - (segs[4 * found + 1] as number);
    out.push({
      x: (mx + mid(found, 0)) / 2,
      y: (my + mid(found, 1)) / 2,
      corners: [
        ax,
        ay,
        segs[4 * found] as number,
        segs[4 * found + 1] as number,
        segs[4 * s + 2] as number,
        segs[4 * s + 3] as number,
        segs[4 * found + 2] as number,
        segs[4 * found + 3] as number,
      ],
      area: Math.abs(dx * ey - dy * ex) / 2,
    });
  }
  return out;
}

/**
 * An area a label states: `12.50 m²`, `12,5 m2`, `12.50 מ"ר`, or in square
 * feet as offices that draw in feet write it: `135 SF`, `135 sq ft`,
 * `135 sq. ft.`, `135 ft²`. SF is read in capitals only, so a word such as
 * "sf" in a note is not an area.
 */
const NUMBER = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d{1,3})?|\d{1,6}(?:[.,]\d{1,3})?)`;
const UNIT = String.raw`(?:m²|m2|m\^2|sq\.?\s?m|sqm|מ\s?["״'׳]{1,2}\s?ר)`;
const FEET_UNIT = String.raw`(?:sq\.?\s?(?:ft|feet)\.?|ft²|ft2|square\s+feet)`;
const AREA_AFTER = new RegExp(`${NUMBER}\\s*${UNIT}(?![\\p{L}\\d])`, 'iu');
const AREA_BEFORE = new RegExp(`(?<![\\p{L}\\d])${UNIT}\\s*${NUMBER}`, 'iu');
const FEET_AFTER = new RegExp(`${NUMBER}\\s*${FEET_UNIT}(?![\\p{L}\\d])`, 'iu');
const SF_AFTER = new RegExp(`${NUMBER}\\s*SF(?![\\p{L}\\d]|-\\d)`, 'u');
/** Square feet in a square metre. */
const SF_PER_M2 = 1 / (0.3048 * 0.3048);

/** The square metres a label states, or null when it states none. */
export function statedArea(text: string): number | null {
  const metric = AREA_AFTER.exec(text) ?? AREA_BEFORE.exec(text);
  const feet = metric ? null : (FEET_AFTER.exec(text) ?? SF_AFTER.exec(text));
  const m = metric ?? feet;
  if (!m) return null;
  let raw = m[1] as string;
  // 1,234.5 has a thousands comma; 12,5 has a decimal comma.
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(raw)) raw = raw.replace(/,/g, '');
  else raw = raw.replace(',', '.');
  const value = feet ? Number(raw) / SF_PER_M2 : Number(raw);
  return value > 0 && value < 1e6 ? value : null;
}

/** What a void's name says it is. */
export type VoidKind = 'void' | 'shaft' | 'courtyard';

const VOID_WORDS: ReadonlyArray<[RegExp, VoidKind]> = [
  [/\b(?:voids?|open to below|double[- ]height|atrium|light ?well)\b/i, 'void'],
  [/\b(?:shafts?)\b/i, 'shaft'],
  [/\b(?:court ?yards?|patio)\b/i, 'courtyard'],
  // Hebrew, with up to two prefix letters and a plural ending allowed.
  [/(?<!\p{L})[הובכלמש]{0,2}(?:חלל|אטריום)(?:ים|ות)?(?!\p{L})/u, 'void'],
  [/(?<!\p{L})[הובכלמש]{0,2}פיר(?:ים|ות)?(?!\p{L})/u, 'shaft'],
  [/(?<!\p{L})[הובכלמש]{0,2}(?:חצר|פטיו)(?:ים|ות)?(?!\p{L})/u, 'courtyard'],
];

/** The kind of void a label names, or null when it names none. */
export function voidKind(text: string): VoidKind | null {
  for (const [re, kind] of VOID_WORDS) if (re.test(text)) return kind;
  return null;
}

/** A label that states a floor's gross area. */
const GROSS =
  /\b(?:gross|brutto|total (?:floor )?area|gfa)\b|ברוטו|סה["״']{1,2}כ\s*שטח|שטח\s*כולל/iu;

export const namesGross = (text: string): boolean => GROSS.test(text);
