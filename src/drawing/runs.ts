// Pipes are plotted as dashes, and broken where a letter or a symbol sits on
// the line. A run is the straight length such pieces add up to: pieces that
// lie on one line, end near each other, are joined and measured end to end.

import type { Stroke } from './model.ts';

export interface Run {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** End to end, in points. */
  length: number;
  /** How many drawn pieces it joins. */
  parts: number;
  /**
   * Where ink lies along the run: start and end of each drawn stretch, in
   * points from (x0, y0), sorted and merged.
   */
  drawn: number[];
  /**
   * Where one drawn line ends and the next begins with no break between
   * them, in points from (x0, y0). Given on request; see `RunOptions.meets`.
   */
  meets?: number[];
}

export interface RunOptions {
  /** Join pieces whose ends are at most this far apart, in points. */
  gap: number;
  /** A piece may sit this far off the line, in points. */
  offset?: number;
  /** Pieces may differ in direction by this many degrees. */
  angle?: number;
  /**
   * Where linetype letters sit. A line is broken wider for a letter than for
   * a dash, so a break with a letter in it is joined up to `letterGap`.
   */
  letters?: ReadonlyArray<{ x: number; y: number }>;
  /** The widest break a letter may bridge, in points. */
  letterGap?: number;
  /** A letter may sit this far off the line, in points. */
  letterOffset?: number;
  /** Give each run the places where its drawn lines meet. */
  meets?: boolean;
}

/** Pieces at most this long, in points, are dots: they are not joined. */
const MIN_PIECE = 0.3;

/** Two pieces meet when the one starts this close to the other's end, in points. */
const PIECE_MEETS = 0.05;

/** The most line ends and pairs looked at when joining across letters. */
const LETTER_WORK = 20_000_000;

/**
 * Split strokes into single segments, dropping dots and exact repeats. With
 * `bandOutlines`, a wide line plotted as its hairline outline becomes its
 * centre line: see `outlineCentres`.
 */
export function segmentsOf(
  strokes: Iterable<Stroke>,
  options: {
    bandOutlines?: boolean;
    /** Receives the centre line of each outline read, as x0, y0, x1, y1. */
    centres?: number[];
  } = {},
): Float64Array {
  const out: number[] = [];
  const widths: number[] = [];
  const seen = new Set<string>();
  for (const stroke of strokes) {
    const p = stroke.pts;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const x0 = p[i] as number;
      const y0 = p[i + 1] as number;
      const x1 = p[i + 2] as number;
      const y1 = p[i + 3] as number;
      // A piece too short to have a direction would join runs that meet at
      // a corner into one, and lose the shorter run's length.
      if (Math.hypot(x1 - x0, y1 - y0) <= MIN_PIECE) continue;
      const a = `${x0.toFixed(2)},${y0.toFixed(2)}`;
      const b = `${x1.toFixed(2)},${y1.toFixed(2)}`;
      const key = a < b ? `${a};${b}` : `${b};${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(x0, y0, x1, y1);
      widths.push(stroke.width);
    }
  }
  return options.bandOutlines
    ? outlineCentres(out, widths, options.centres)
    : Float64Array.from(out);
}

/**
 * The widest band, in points, whose hairline outline is read as one line:
 * the widest filled band read as a pipe (12 points, 4.2 mm on paper).
 */
export const OUTLINE_BAND_MOST = 12;
/** The narrowest such band, in points: thinner is one line drawn twice. */
const OUTLINE_BAND_LEAST = 0.15;
/**
 * An outline's own line is at most this share of the band's width: a
 * hairline round a wide line, not a thick stroke drawing a small box.
 */
const OUTLINE_HAIRLINE = 0.25;
/** Corners of one outline meet within this, in points. */
const OUTLINE_CORNER = 0.05;
/** The two long sides lie this share of the width apart at each end alike... */
const OUTLINE_SKEW = 0.1;
/**
 * ...or this close, in points: a plotter puts each corner on its own grid
 * (0.12 points at 600 dots an inch), so two ends may differ by two steps.
 */
const OUTLINE_GRID = 0.25;
/** The two long sides are parallel within this sine (about 2°). */
const OUTLINE_PARALLEL = 0.035;
/**
 * An end of an outline is at most this many widths long: square across the
 * band, or mitred where the line bends (a bend of 90° mitres it 1.4 widths
 * long), as a plotter cuts each piece of a polyline.
 */
const OUTLINE_END = 3;
/**
 * A box crossed both ways or holding a mark is a symbol, such as a shaft or
 * a grille, when it is at most this many times as long as it is wide. A
 * line's outline runs on far longer, and a narrower line drawn over it, or
 * one crossing it, is not a mark.
 */
const OUTLINE_SYMBOL = 6;

/**
 * Some programs plot a wide polyline, such as a thick water main, as the
 * hairline outline of the band it covers: a closed four-sided outline, often
 * split by its diagonal into the two triangles that fill it. Its two long
 * sides would be one run each after `collapseEdgePairs`, and the diagonal a
 * run of its own along the pipe, counted twice. Each such outline, at most
 * `OUTLINE_BAND_MOST` wide and at least as long as it is wide, becomes the
 * one segment along its middle; its diagonal goes with it (a box crossed by
 * both diagonals, or holding another piece of its style, is a symbol, and
 * stays as drawn). Its ends are square
 * across the band, or mitred where the polyline bends. Any other piece stays
 * as it was.
 */
function outlineCentres(
  segs: number[],
  widths: number[],
  read: number[] = [],
): Float64Array {
  const n = segs.length / 4;
  const key = (x: number, y: number) =>
    `${Math.round(x / OUTLINE_CORNER)},${Math.round(y / OUTLINE_CORNER)}`;
  const at = new Map<string, number[]>();
  for (let i = 0; i < n; i++)
    for (let e = 0; e < 2; e++) {
      const k = key(
        segs[i * 4 + e * 2] as number,
        segs[i * 4 + e * 2 + 1] as number,
      );
      const list = at.get(k);
      if (list) list.push(i * 2 + e);
      else at.set(k, [i * 2 + e]);
    }
  // Every end and middle, by cell, to find what lies inside an outline.
  const cells = new Map<string, number[]>();
  const cellOf = (x: number, y: number) =>
    `${Math.floor(x / OUTLINE_BAND_MOST)},${Math.floor(y / OUTLINE_BAND_MOST)}`;
  for (let i = 0; i < n; i++) {
    const ax = segs[i * 4] as number;
    const ay = segs[i * 4 + 1] as number;
    const bx = segs[i * 4 + 2] as number;
    const by = segs[i * 4 + 3] as number;
    for (const [px, py] of [
      [ax, ay],
      [bx, by],
      [(ax + bx) / 2, (ay + by) / 2],
    ] as const) {
      const k = cellOf(px, py);
      const list = cells.get(k);
      if (list) list.push(i);
      else cells.set(k, [i]);
    }
  }
  /**
   * Whether a piece other than `own` lies wholly inside the band from
   * (px, py) along (ux, uy) for `length`, `width` across on the side `side`,
   * clear of its edges by a tenth of the width.
   */
  const holds = (
    px: number,
    py: number,
    ux: number,
    uy: number,
    length: number,
    width: number,
    side: number,
    own: ReadonlySet<number>,
  ): boolean => {
    const margin = width * OUTLINE_SKEW;
    const xs = [px, px + ux * length, px - uy * side * width];
    const ys = [py, py + uy * length, py + ux * side * width];
    xs.push((xs[1] as number) - uy * side * width);
    ys.push((ys[1] as number) + ux * side * width);
    const gx0 = Math.floor(Math.min(...xs) / OUTLINE_BAND_MOST);
    const gx1 = Math.floor(Math.max(...xs) / OUTLINE_BAND_MOST);
    const gy0 = Math.floor(Math.min(...ys) / OUTLINE_BAND_MOST);
    const gy1 = Math.floor(Math.max(...ys) / OUTLINE_BAND_MOST);
    if ((gx1 - gx0 + 1) * (gy1 - gy0 + 1) > 400) return false;
    const inside = (x: number, y: number) => {
      const along = (x - px) * ux + (y - py) * uy;
      const across = ((y - py) * ux - (x - px) * uy) * side;
      return (
        along > margin &&
        along < length - margin &&
        across > margin &&
        across < width - margin
      );
    };
    /** Whether a piece with an end at (x, y), other than `i`, ends outside. */
    const leaves = (i: number, x: number, y: number) =>
      (at.get(key(x, y)) ?? []).some((packed) => {
        const j = packed >> 1;
        if (j === i) return false;
        const e = 1 - (packed & 1);
        return !inside(
          segs[j * 4 + e * 2] as number,
          segs[j * 4 + e * 2 + 1] as number,
        );
      });
    // A piece from corner to corner is a side or a diagonal drawn again.
    const slack = Math.max(OUTLINE_GRID, width * OUTLINE_SKEW);
    const corner = (x: number, y: number) =>
      xs.some((cx, j) => Math.hypot(cx - x, (ys[j] as number) - y) <= slack);
    for (let gx = gx0; gx <= gx1; gx++)
      for (let gy = gy0; gy <= gy1; gy++)
        for (const i of cells.get(`${gx},${gy}`) ?? []) {
          if (own.has(i)) continue;
          const ax = segs[i * 4] as number;
          const ay = segs[i * 4 + 1] as number;
          const bx = segs[i * 4 + 2] as number;
          const by = segs[i * 4 + 3] as number;
          if (corner(ax, ay) && corner(bx, by)) continue;
          // Wholly inside, and joined to nothing that leaves: a pipe
          // meeting this one at a tee ends at its edge or just inside it,
          // and its end goes on out.
          if (!inside(ax, ay) || !inside(bx, by)) continue;
          if (leaves(i, ax, ay) || leaves(i, bx, by)) continue;
          return true;
        }
    return false;
  };
  // 1: an end, which the next outline along may share; 2: a long side or a
  // diagonal, of one outline only.
  const used = new Uint8Array(n);
  const x = (i: number, e: number) => segs[i * 4 + e * 2] as number;
  const y = (i: number, e: number) => segs[i * 4 + e * 2 + 1] as number;
  const hairline = (i: number, width: number) =>
    (widths[i] as number) <= width * OUTLINE_HAIRLINE;
  /** Each segment with an end at (ax, ay), as index * 2 + that end. */
  const from = (ax: number, ay: number) => at.get(key(ax, ay)) ?? [];
  /**
   * The segment from end (ax, ay) to an end within `slack` of (bx, by), as
   * index * 2 + the end at (ax, ay), or -1. An end already taken is found
   * only with `shared`.
   */
  const between = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    slack = OUTLINE_CORNER * 2,
    shared = false,
  ): number => {
    for (const packed of from(ax, ay)) {
      const i = packed >> 1;
      const e = packed & 1;
      if (used[i] === 2 || (used[i] === 1 && !shared)) continue;
      if (Math.hypot(x(i, 1 - e) - bx, y(i, 1 - e) - by) <= slack)
        return packed;
    }
    return -1;
  };
  const centres: number[] = [];
  // Each segment is tried as an end PQ: from P a long side PS, from Q a long
  // side QR parallel to it and a band's width off it at both ends, and RS
  // the other end.
  for (let s = 0; s < n; s++) {
    if (used[s] === 2) continue;
    const px = x(s, 0);
    const py = y(s, 0);
    const qx = x(s, 1);
    const qy = y(s, 1);
    const end = Math.hypot(qx - px, qy - py);
    if (end < OUTLINE_BAND_LEAST) continue;
    let found = false;
    for (const pa of from(px, py)) {
      const a = pa >> 1;
      if (a === s || used[a]) continue;
      const sx = x(a, 1 - (pa & 1));
      const sy = y(a, 1 - (pa & 1));
      const length = Math.hypot(sx - px, sy - py);
      if (!(length > 0)) continue;
      const ux = (sx - px) / length;
      const uy = (sy - py) / length;
      // Q's distance off the line PS is the band's width.
      const width = Math.abs(ux * (qy - py) - uy * (qx - px));
      if (width > OUTLINE_BAND_MOST || width < OUTLINE_BAND_LEAST) continue;
      if (length < width || end > width * OUTLINE_END) continue;
      if (!hairline(s, width) || !hairline(a, width)) continue;
      for (const qb of from(qx, qy)) {
        const b = qb >> 1;
        if (b === s || b === a || used[b] || !hairline(b, width)) continue;
        const rx = x(b, 1 - (qb & 1));
        const ry = y(b, 1 - (qb & 1));
        const side = Math.hypot(rx - qx, ry - qy);
        if (side < width) continue;
        // Parallel to PS, on Q's side of it, as far off it at R as at Q.
        if (Math.abs(ux * (ry - qy) - uy * (rx - qx)) > OUTLINE_PARALLEL * side)
          continue;
        const off = ux * (ry - py) - uy * (rx - px);
        const offQ = ux * (qy - py) - uy * (qx - px);
        if (Math.abs(off - offQ) > Math.max(OUTLINE_GRID, width * OUTLINE_SKEW))
          continue;
        // The two sides run the same way, and the far end is short too.
        if (ux * (rx - qx) + uy * (ry - qy) <= 0) continue;
        if (Math.hypot(sx - rx, sy - ry) > width * OUTLINE_END) continue;
        const pc = between(rx, ry, sx, sy, OUTLINE_CORNER * 2, true);
        const c = pc >> 1;
        if (pc < 0 || c === a || c === b || c === s || !hairline(c, width))
          continue;
        // The diagonal that splits it into two triangles. A box crossed by
        // both is a symbol, such as a shaft or a void, not a line's outline.
        const diagonals = (
          [
            [px, py, rx, ry],
            [qx, qy, sx, sy],
          ] as const
        )
          .map(([d0x, d0y, d1x, d1y]) =>
            between(d0x, d0y, d1x, d1y, OUTLINE_CORNER * 2),
          )
          .filter((d) => d >= 0);
        const compact = length <= width * OUTLINE_SYMBOL;
        if (compact && diagonals.length > 1) continue;
        // A line's outline is empty inside: a short box holding another
        // piece of its style, an arrow or a mark, is a symbol.
        if (
          compact &&
          holds(
            px,
            py,
            ux,
            uy,
            length,
            width,
            Math.sign(offQ) || 1,
            new Set([s, a, b, c, ...diagonals.map((d) => d >> 1)]),
          )
        )
          continue;
        used[s] = Math.max(used[s] as number, 1);
        used[c] = Math.max(used[c] as number, 1);
        used[a] = 2;
        used[b] = 2;
        for (const d of diagonals) used[d >> 1] = 2;
        centres.push(
          (px + qx) / 2,
          (py + qy) / 2,
          (sx + rx) / 2,
          (sy + ry) / 2,
        );
        found = true;
        break;
      }
      if (found) break;
    }
  }
  read.push(...centres);
  if (!centres.length) return Float64Array.from(segs);
  const out: number[] = [];
  for (let i = 0; i < n; i++)
    if (!used[i]) out.push(...segs.slice(i * 4, i * 4 + 4));
  out.push(...centres);
  return Float64Array.from(out);
}

/**
 * The widest gap a dash pattern may teach, as a share of the default gap:
 * the break the tool already bridges for a linetype letter (16 mm on paper
 * by default). Linetypes break a line by a few millimetres; repeated breaks
 * wider than this are rows of furniture, fittings or symbols, not a dash.
 */
export const PERIOD_GAP_MOST = 2;
/** Breaks of one pattern agree within this share of their length. */
const PERIOD_AGREE = 0.15;
/** A pattern is learned from at least this many breaks... */
const PERIOD_BREAKS = 8;
/** ...on at least this many lines, each repeating it at least this often... */
const PERIOD_LINES = 2;
const PERIOD_REPEAT = 3;
/**
 * ...and one line at least repeats it this often: a linetype runs all along
 * a line, where a row of doors, desks or fittings repeats a few times.
 */
const PERIOD_RUN = 6;
/** ...and the pattern's break is at least this share of all breaks seen. */
const PERIOD_SHARE = 0.6;
/**
 * The dashes between the pattern's breaks repeat one length too, this share
 * of them at least: a linetype's dash is one length, the spans of a wall
 * between columns on a grid, or of a run between fittings, are not.
 */
const PERIOD_DASHES = 0.5;
/** The gap learned is the pattern's break with this much to spare. */
const PERIOD_SLACK = 1.15;

/** The value most others agree with, within `PERIOD_AGREE`, and how many do. */
function mostAgreed(values: number[]): { value: number; count: number } {
  const sorted = [...values].sort((a, b) => a - b);
  let value = 0;
  let count = 0;
  for (let i = 0, j = 0; i < sorted.length; i++) {
    const v = sorted[i] as number;
    while ((sorted[j] as number) < v * (1 - PERIOD_AGREE)) j++;
    let k = i;
    while (
      k + 1 < sorted.length &&
      (sorted[k + 1] as number) <= v * (1 + PERIOD_AGREE)
    )
      k++;
    if (k - j + 1 > count) {
      count = k - j + 1;
      value = v;
    }
  }
  return { value, count };
}

/**
 * The join gap a style's own dash pattern asks for, in points, or null when
 * its pieces show no repeating pattern wider than `gap`. A linetype plotted
 * as separate dashes repeats one dash and one break (dash, gap, dot, gap:
 * the dot too small to keep or drawn in another style) all along each line,
 * and offices set it as they like, some wider than the default gap. Pieces
 * are joined on one line at up to `PERIOD_GAP_MOST` times `gap`, and the
 * breaks between them read. When most breaks agree within 15%, at least
 * eight of them end in the open (a dash's end meets no other piece of its
 * style), at least two lines repeat such a break three times or more and
 * one of them six times or more, and
 * most dashes between breaks agree in length too, the break is the gap, with
 * 15% to spare. A fitting drawn in each of a row of risers breaks each one
 * once, a riser diagram stops each pipe at every floor where it turns, and
 * columns on a grid break a wall at spans of their own: none is a pattern. A gap
 * is only ever widened: the default also bridges the breaks at fittings and
 * letters, which no pattern shows.
 */
export function dashPeriodGap(segs: Float64Array, gap: number): number | null {
  const probe = buildRuns(segs, { gap: gap * PERIOD_GAP_MOST });
  const touches = pieceIndex(segs);
  const breaks: number[] = [];
  /**
   * Each line's breaks wider than the gap: where each starts and ends, and
   * whether both its ends are free.
   */
  const lines: Array<Array<{ from: number; to: number; free: boolean }>> = [];
  for (const run of probe) {
    const d = run.drawn;
    const ux = (run.x1 - run.x0) / run.length;
    const uy = (run.y1 - run.y0) / run.length;
    // A dash ends in the open. A line that ends where another piece of the
    // style meets it turns there, or stops at a fitting: no dash.
    const free = (t: number) =>
      !touches(run.x0 + ux * t, run.y0 + uy * t, ux, uy);
    const own: Array<{ from: number; to: number; free: boolean }> = [];
    // A break the gap already joins tells nothing.
    for (let i = 2; i < d.length; i += 2) {
      const from = d[i - 1] as number;
      const to = d[i] as number;
      if (to - from > gap) own.push({ from, to, free: free(from) && free(to) });
    }
    if (!own.length) continue;
    lines.push(own);
    for (const b of own) breaks.push(b.to - b.from);
  }
  if (breaks.length < PERIOD_BREAKS) return null;
  // The break most others agree with.
  const { value: best, count: bestCount } = mostAgreed(breaks);
  if (bestCount < PERIOD_BREAKS || bestCount < breaks.length * PERIOD_SHARE)
    return null;
  const agrees = (b: { from: number; to: number }) =>
    Math.abs(b.to - b.from - best) <= best * PERIOD_AGREE;
  // The pattern is seen in breaks with both ends free: a line broken only
  // where it turns or meets a fitting, as each floor of a riser diagram is,
  // shows no dash however regular.
  const freeAgree = (b: { from: number; to: number; free: boolean }) =>
    b.free && agrees(b);
  if (lines.flat().filter(freeAgree).length < PERIOD_BREAKS) return null;
  const repeating = lines.filter(
    (own) => own.filter(freeAgree).length >= PERIOD_REPEAT,
  );
  if (repeating.length < PERIOD_LINES) return null;
  if (!repeating.some((own) => own.filter(freeAgree).length >= PERIOD_RUN))
    return null;
  // The dashes between one break of the pattern and the next.
  const dashes: number[] = [];
  for (const own of repeating) {
    const kept = own.filter(agrees);
    for (let i = 1; i < kept.length; i++)
      dashes.push(
        (kept[i] as { from: number }).from - (kept[i - 1] as { to: number }).to,
      );
  }
  // Eight breaks on two lines leave six dashes between them, at least.
  const agreed = mostAgreed(dashes).count;
  if (
    agreed < dashes.length * PERIOD_DASHES ||
    agreed < PERIOD_BREAKS - PERIOD_LINES
  )
    return null;
  // The widest break of the pattern, so every break of it is joined.
  const widest = Math.max(
    ...breaks.filter((b) => Math.abs(b - best) <= best * PERIOD_AGREE),
  );
  const learned = widest * PERIOD_SLACK;
  if (learned <= gap || widest > gap * PERIOD_GAP_MOST) return null;
  return Math.min(learned, gap * PERIOD_GAP_MOST);
}

/** A piece meets a line's end when it passes this close to it, in points. */
const PERIOD_TOUCH = 1;
/** Pieces this close to a line's own direction, as a sine, lie along it. */
const PERIOD_ALONG = 0.1;

/**
 * Whether a piece across a line, not along it, passes within
 * `PERIOD_TOUCH` of a point on it: the line turns there, branches, or meets
 * a fitting drawn in its style.
 */
function pieceIndex(
  segs: Float64Array,
): (x: number, y: number, ux: number, uy: number) => boolean {
  const cell = 20;
  const grid = new Map<string, number[]>();
  const n = segs.length / 4;
  for (let i = 0; i < n; i++) {
    const ax = segs[i * 4] as number;
    const ay = segs[i * 4 + 1] as number;
    const bx = segs[i * 4 + 2] as number;
    const by = segs[i * 4 + 3] as number;
    for (
      let gx = Math.floor((Math.min(ax, bx) - PERIOD_TOUCH) / cell);
      gx <= Math.floor((Math.max(ax, bx) + PERIOD_TOUCH) / cell);
      gx++
    )
      for (
        let gy = Math.floor((Math.min(ay, by) - PERIOD_TOUCH) / cell);
        gy <= Math.floor((Math.max(ay, by) + PERIOD_TOUCH) / cell);
        gy++
      ) {
        const k = `${gx},${gy}`;
        const list = grid.get(k);
        if (list) list.push(i);
        else grid.set(k, [i]);
      }
  }
  return (x, y, ux, uy) => {
    for (const i of grid.get(
      `${Math.floor(x / cell)},${Math.floor(y / cell)}`,
    ) ?? []) {
      const ax = segs[i * 4] as number;
      const ay = segs[i * 4 + 1] as number;
      const dx = (segs[i * 4 + 2] as number) - ax;
      const dy = (segs[i * 4 + 3] as number) - ay;
      const len = Math.hypot(dx, dy);
      if (len > 0 && Math.abs(ux * dy - uy * dx) <= PERIOD_ALONG * len)
        continue;
      const t =
        len > 0
          ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len ** 2))
          : 0;
      if (Math.hypot(ax + dx * t - x, ay + dy * t - y) <= PERIOD_TOUCH)
        return true;
    }
    return false;
  };
}

export function buildRuns(segs: Float64Array, options: RunOptions): Run[] {
  const n = segs.length / 4;
  const gap = options.gap;
  const offset = options.offset ?? 0.8;
  const sinMax = Math.sin(((options.angle ?? 4) * Math.PI) / 180);
  const lengths = new Float64Array(n);
  for (let i = 0; i < n; i++)
    lengths[i] = Math.hypot(
      (segs[i * 4 + 2] as number) - (segs[i * 4] as number),
      (segs[i * 4 + 3] as number) - (segs[i * 4 + 1] as number),
    );
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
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
  /**
   * Join piece a and piece b when end ea of one lies within the gap of end
   * eb of the other, they run the same way, and both ends of the shorter lie
   * on the longer one's line. The lower index goes first, so a tie in length
   * is settled the same way whichever end found the other.
   */
  const tryJoin = (a: number, ea: number, b: number, eb: number) => {
    const i = Math.min(a, b);
    const j = Math.max(a, b);
    const dx =
      (segs[b * 4 + eb * 2] as number) - (segs[a * 4 + ea * 2] as number);
    const dy =
      (segs[b * 4 + eb * 2 + 1] as number) -
      (segs[a * 4 + ea * 2 + 1] as number);
    if (dx * dx + dy * dy > gap * gap) return;
    const li = lengths[i] as number;
    const ax = segs[i * 4] as number;
    const ay = segs[i * 4 + 1] as number;
    const ux = ((segs[i * 4 + 2] as number) - ax) / li;
    const uy = ((segs[i * 4 + 3] as number) - ay) / li;
    const lj = lengths[j] as number;
    const bx = segs[j * 4] as number;
    const by = segs[j * 4 + 1] as number;
    const vx = ((segs[j * 4 + 2] as number) - bx) / lj;
    const vy = ((segs[j * 4 + 3] as number) - by) / lj;
    if (Math.abs(ux * vy - uy * vx) > sinMax) return;
    // Both ends of the shorter piece must sit on the longer one's line.
    const onLine =
      li >= lj
        ? Math.abs((bx - ax) * uy - (by - ay) * ux) <= offset &&
          Math.abs(
            ((segs[j * 4 + 2] as number) - ax) * uy -
              ((segs[j * 4 + 3] as number) - ay) * ux,
          ) <= offset
        : Math.abs((ax - bx) * vy - (ay - by) * vx) <= offset &&
          Math.abs(
            ((segs[i * 4 + 2] as number) - bx) * vy -
              ((segs[i * 4 + 3] as number) - by) * vx,
          ) <= offset;
    if (!onLine) return;
    const ri = find(i);
    const rj = find(j);
    if (ri !== rj) parent[ri] = rj;
  };
  joinNear(segs, lengths, gap, offset, options.angle ?? 4, tryJoin);
  // A break with a linetype letter in it: join the two pieces that face each
  // other across the letter, on one line, at most `letterGap` apart.
  const letterGap = options.letterGap ?? 0;
  if (options.letters?.length && letterGap > gap) {
    const letterOffset = options.letterOffset ?? 6;
    const keyOf = (gx: number, gy: number) => gx * 1_000_003 + gy;
    // Only the cells next to a letter are looked at, so only their ends are
    // filed.
    const wide = new Map<number, number[]>();
    for (const letter of options.letters) {
      const cx = Math.floor(letter.x / letterGap);
      const cy = Math.floor(letter.y / letterGap);
      for (let gx = cx - 1; gx <= cx + 1; gx++)
        for (let gy = cy - 1; gy <= cy + 1; gy++) wide.set(keyOf(gx, gy), []);
    }
    for (let i = 0; i < n; i++) {
      for (let e = 0; e < 2; e++) {
        const k = keyOf(
          Math.floor((segs[i * 4 + e * 2] as number) / letterGap),
          Math.floor((segs[i * 4 + e * 2 + 1] as number) / letterGap),
        );
        wide.get(k)?.push(i * 2 + e);
      }
    }
    // Bounded work: a hostile file may pile every line end on one letter.
    let budget = LETTER_WORK;
    for (const letter of options.letters) {
      if (budget <= 0) break;
      // The ends that face the letter: the piece stops short of it, and its
      // line passes through it.
      const facing: number[] = [];
      const cx = Math.floor(letter.x / letterGap);
      const cy = Math.floor(letter.y / letterGap);
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        for (let gy = cy - 1; gy <= cy + 1; gy++) {
          for (const packed of wide.get(keyOf(gx, gy)) ?? []) {
            budget--;
            const i = packed >> 1;
            const e = packed & 1;
            const li = lengths[i] as number;
            if (li <= MIN_PIECE) continue;
            const ax = segs[i * 4 + e * 2] as number;
            const ay = segs[i * 4 + e * 2 + 1] as number;
            const ux = (ax - (segs[i * 4 + (1 - e) * 2] as number)) / li;
            const uy = (ay - (segs[i * 4 + (1 - e) * 2 + 1] as number)) / li;
            const t = (letter.x - ax) * ux + (letter.y - ay) * uy;
            if (t <= 0 || t >= letterGap) continue;
            const off = Math.abs((letter.x - ax) * uy - (letter.y - ay) * ux);
            if (off <= letterOffset) facing.push(packed);
          }
        }
      }
      budget -= facing.length * facing.length;
      for (let a = 0; a < facing.length; a++) {
        const i = (facing[a] as number) >> 1;
        const ei = (facing[a] as number) & 1;
        const li = lengths[i] as number;
        const ax = segs[i * 4 + ei * 2] as number;
        const ay = segs[i * 4 + ei * 2 + 1] as number;
        // The first piece's direction, towards the break.
        const ux = (ax - (segs[i * 4 + (1 - ei) * 2] as number)) / li;
        const uy = (ay - (segs[i * 4 + (1 - ei) * 2 + 1] as number)) / li;
        for (let b = a + 1; b < facing.length; b++) {
          const j = (facing[b] as number) >> 1;
          if (i === j || find(i) === find(j)) continue;
          const ej = (facing[b] as number) & 1;
          const lj = lengths[j] as number;
          const bx = segs[j * 4 + ej * 2] as number;
          const by = segs[j * 4 + ej * 2 + 1] as number;
          const farBx = segs[j * 4 + (1 - ej) * 2] as number;
          const farBy = segs[j * 4 + (1 - ej) * 2 + 1] as number;
          // The second piece carries on along the same line, away from the
          // break: the same direction, and both its ends on the first
          // piece's line. Two pipes side by side are not one pipe.
          const vx = (farBx - bx) / lj;
          const vy = (farBy - by) / lj;
          if (ux * vx + uy * vy <= 0) continue;
          if (Math.abs(ux * vy - uy * vx) > sinMax) continue;
          if (
            Math.abs((bx - ax) * uy - (by - ay) * ux) > offset ||
            Math.abs((farBx - ax) * uy - (farBy - ay) * ux) > offset
          )
            continue;
          const span = (bx - ax) * ux + (by - ay) * uy;
          if (span <= 0 || span > letterGap) continue;
          parent[find(i)] = find(j);
        }
      }
    }
  }
  const members = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const list = members.get(r);
    if (list) list.push(i);
    else members.set(r, [i]);
  }
  const runs: Run[] = [];
  for (const list of members.values()) {
    let longest = list[0] as number;
    for (const i of list)
      if ((lengths[i] as number) > (lengths[longest] as number)) longest = i;
    const l = lengths[longest] as number;
    const ux =
      ((segs[longest * 4 + 2] as number) - (segs[longest * 4] as number)) / l;
    const uy =
      ((segs[longest * 4 + 3] as number) - (segs[longest * 4 + 1] as number)) /
      l;
    let lo = Infinity;
    let hi = -Infinity;
    let x0 = 0;
    let y0 = 0;
    let x1 = 0;
    let y1 = 0;
    for (const i of list) {
      for (let e = 0; e < 2; e++) {
        const x = segs[i * 4 + e * 2] as number;
        const y = segs[i * 4 + e * 2 + 1] as number;
        const t = x * ux + y * uy;
        if (t < lo) {
          lo = t;
          x0 = x;
          y0 = y;
        }
        if (t > hi) {
          hi = t;
          x1 = x;
          y1 = y;
        }
      }
    }
    const spans: Array<[number, number]> = [];
    for (const i of list) {
      const t0 =
        (segs[i * 4] as number) * ux + (segs[i * 4 + 1] as number) * uy;
      const t1 =
        (segs[i * 4 + 2] as number) * ux + (segs[i * 4 + 3] as number) * uy;
      spans.push(t0 < t1 ? [t0 - lo, t1 - lo] : [t1 - lo, t0 - lo]);
    }
    spans.sort((a, b) => a[0] - b[0]);
    const drawn: number[] = [];
    const meets: number[] = [];
    for (const [from, to] of spans) {
      const last = drawn.length - 1;
      if (last >= 0 && from <= (drawn[last] as number) + PIECE_MEETS) {
        // A line drawn on past this place has moved the end beyond it.
        if (options.meets && from >= (drawn[last] as number) - PIECE_MEETS)
          meets.push(from);
        drawn[last] = Math.max(drawn[last] as number, to);
      } else drawn.push(from, to);
    }
    runs.push({
      x0,
      y0,
      x1,
      y1,
      length: hi - lo,
      parts: list.length,
      drawn,
      ...(meets.length ? { meets } : {}),
    });
  }
  runs.sort((a, b) => b.length - a.length || a.x0 - b.x0 || a.y0 - b.y0);
  return runs;
}

/** A straight piece of a band pipe, as wide as the pipe, in points. */
export interface WidePiece {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  width: number;
}

/**
 * A run cut where the width of the band pipe along it changes, as at a
 * reducer: each part takes the width drawn along it. The parts keep the run's
 * whole length: a gap between two widths is shared at its middle, and a part
 * shorter than `shortest` (a sliver at a fitting) joins its longer neighbour.
 * A run with no band piece along it is returned as it is.
 */
export function splitAtWidths(
  run: Run,
  pieces: readonly WidePiece[],
  shortest: number,
  /** A piece lies on the run when both its ends are this close to its line. */
  tolerance = 1,
): Array<Run & { width?: number }> {
  const length = run.length;
  if (!length) return [run];
  const ux = (run.x1 - run.x0) / length;
  const uy = (run.y1 - run.y0) / length;
  const along = (x: number, y: number) => (x - run.x0) * ux + (y - run.y0) * uy;
  const off = (x: number, y: number) =>
    Math.abs((x - run.x0) * uy - (y - run.y0) * ux);
  const spans: Array<{ lo: number; hi: number; width: number }> = [];
  const total = new Map<number, number>();
  for (const p of pieces) {
    if (off(p.x0, p.y0) > tolerance || off(p.x1, p.y1) > tolerance) continue;
    const a = along(p.x0, p.y0);
    const b = along(p.x1, p.y1);
    const lo = Math.max(0, Math.min(a, b));
    const hi = Math.min(length, Math.max(a, b));
    if (hi <= lo) continue;
    spans.push({ lo, hi, width: p.width });
    total.set(p.width, (total.get(p.width) ?? 0) + hi - lo);
  }
  if (!spans.length) return [run];
  if (total.size === 1)
    return [{ ...run, width: (spans[0] as { width: number }).width }];
  // Each stretch between two ends takes the width that covers it, the one
  // drawn longest along the run where pieces overlap.
  const cuts = [
    ...new Set([0, length, ...spans.flatMap((s) => [s.lo, s.hi])]),
  ].sort((a, b) => a - b);
  type Stretch = { lo: number; hi: number; width: number | null };
  let parts: Stretch[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const lo = cuts[i] as number;
    const hi = cuts[i + 1] as number;
    if (hi - lo <= 1e-9) continue;
    let width: number | null = null;
    for (const s of spans)
      if (
        s.lo <= lo + 1e-9 &&
        s.hi >= hi - 1e-9 &&
        (width === null ||
          (total.get(s.width) as number) > (total.get(width) as number))
      )
        width = s.width;
    parts.push({ lo, hi, width });
  }
  const merge = (list: Stretch[]): Stretch[] => {
    const out: Stretch[] = [];
    for (const p of list) {
      const last = out[out.length - 1];
      if (last && last.width === p.width) last.hi = p.hi;
      else out.push({ ...p });
    }
    return out;
  };
  parts = merge(parts);
  // A gap goes half to the width before it and half to the one after.
  parts.forEach((p, i) => {
    if (p.width !== null) return;
    const before = parts[i - 1];
    const after = parts[i + 1];
    if (before && after && after.width !== null) {
      const middle = (p.lo + p.hi) / 2;
      before.hi = middle;
      after.lo = middle;
      p.hi = p.lo;
    } else if (before) before.hi = p.hi;
    else if (after) after.lo = p.lo;
  });
  parts = merge(parts.filter((p) => p.width !== null && p.hi > p.lo));
  // A sliver joins the longer of its neighbours.
  for (;;) {
    if (parts.length < 2) break;
    let at = -1;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i] as Stretch;
      if (
        p.hi - p.lo < shortest &&
        (at < 0 ||
          p.hi - p.lo < (parts[at] as Stretch).hi - (parts[at] as Stretch).lo)
      )
        at = i;
    }
    if (at < 0) break;
    const before = parts[at - 1];
    const after = parts[at + 1];
    const into =
      !after || (before && before.hi - before.lo >= after.hi - after.lo)
        ? (before as Stretch)
        : after;
    (parts[at] as Stretch).width = into.width;
    parts = merge(parts);
  }
  return parts.map((p) => {
    const drawn: number[] = [];
    for (let i = 0; i + 1 < run.drawn.length; i += 2) {
      const a = Math.max(p.lo, run.drawn[i] as number);
      const b = Math.min(p.hi, run.drawn[i + 1] as number);
      if (b > a) drawn.push(a - p.lo, b - p.lo);
    }
    return {
      x0: run.x0 + ux * p.lo,
      y0: run.y0 + uy * p.lo,
      x1: run.x0 + ux * p.hi,
      y1: run.y0 + uy * p.hi,
      length: p.hi - p.lo,
      parts: Math.max(
        1,
        spans.filter((s) => s.hi > p.lo && s.lo < p.hi).length,
      ),
      drawn,
      width: p.width as number,
    };
  });
}

/** How much of the stretch from `from` to `to` along a run carries ink. */
export function drawnWithin(run: Run, from: number, to: number): number {
  let covered = 0;
  for (let i = 0; i + 1 < run.drawn.length; i += 2) {
    const a = Math.max(from, run.drawn[i] as number);
    const b = Math.min(to, run.drawn[i + 1] as number);
    if (b > a) covered += b - a;
  }
  return covered;
}

/** The distance from a point to a run, in points. */
export function distanceToRun(x: number, y: number, run: Run): number {
  const vx = run.x1 - run.x0;
  const vy = run.y1 - run.y0;
  const l2 = vx * vx + vy * vy;
  const t = l2
    ? Math.max(0, Math.min(1, ((x - run.x0) * vx + (y - run.y0) * vy) / l2))
    : 0;
  return Math.hypot(x - (run.x0 + t * vx), y - (run.y0 + t * vy));
}

/** Whether two runs touch: an end of one lies on the other. */
export function runsTouch(a: Run, b: Run, tolerance: number): boolean {
  return (
    Math.min(
      distanceToRun(a.x0, a.y0, b),
      distanceToRun(a.x1, a.y1, b),
      distanceToRun(b.x0, b.y0, a),
      distanceToRun(b.x1, b.y1, a),
    ) < tolerance
  );
}

/** How far, in points, a shadow run may lie from the run it follows. */
const SHADOW_OFFSET = 5;

/** The share of a run's length that carries ink, from 0 to 1. */
export function inkShare(run: Run): number {
  if (!run.length) return 0;
  let ink = 0;
  for (let i = 0; i < run.drawn.length; i += 2)
    ink += (run.drawn[i + 1] as number) - (run.drawn[i] as number);
  return Math.min(1, ink / run.length);
}

/**
 * Leaves out runs that ride along a longer run: a row of linetype letters
 * plotted as strokes beside its pipe joins into a sparse line a point or two
 * off the pipe. A run is left out when it lies within a few points of a
 * longer run, along at least 70% of its own length, in the same direction,
 * and carries under half as much ink, which the other beats by a fifth. The
 * side lines of a pipe drawn with three lines are solid and stay.
 */
export function dropShadows(runs: readonly Run[]): {
  kept: Run[];
  dropped: number;
} {
  const sinMax = Math.sin((4 * Math.PI) / 180);
  const ink = runs.map(inkShare);
  const boxes = runs.map((r, i) => ({
    i,
    x0: Math.min(r.x0, r.x1) - SHADOW_OFFSET,
    x1: Math.max(r.x0, r.x1) + SHADOW_OFFSET,
    y0: Math.min(r.y0, r.y1) - SHADOW_OFFSET,
    y1: Math.max(r.y0, r.y1) + SHADOW_OFFSET,
  }));
  boxes.sort((a, b) => a.x0 - b.x0);
  const shadow = new Uint8Array(runs.length);
  for (let a = 0; a < boxes.length; a++) {
    const A = boxes[a] as (typeof boxes)[number];
    for (let b = a + 1; b < boxes.length; b++) {
      const B = boxes[b] as (typeof boxes)[number];
      if (B.x0 > A.x1) break;
      if (B.y0 > A.y1 || B.y1 < A.y0) continue;
      for (const [s, p] of [
        [A.i, B.i],
        [B.i, A.i],
      ] as const) {
        const short = runs[s] as Run;
        const long = runs[p] as Run;
        if (shadow[s] || long.length < short.length) continue;
        if (
          !(
            (ink[s] as number) < 0.5 &&
            (ink[p] as number) >= (ink[s] as number) + 0.2
          )
        )
          continue;
        const ux = (long.x1 - long.x0) / long.length;
        const uy = (long.y1 - long.y0) / long.length;
        const vx = (short.x1 - short.x0) / (short.length || 1);
        const vy = (short.y1 - short.y0) / (short.length || 1);
        if (Math.abs(ux * vy - uy * vx) > sinMax) continue;
        const off = (x: number, y: number) =>
          Math.abs((x - long.x0) * uy - (y - long.y0) * ux);
        if (
          off(short.x0, short.y0) > SHADOW_OFFSET ||
          off(short.x1, short.y1) > SHADOW_OFFSET
        )
          continue;
        const t0 = (short.x0 - long.x0) * ux + (short.y0 - long.y0) * uy;
        const t1 = (short.x1 - long.x0) * ux + (short.y1 - long.y0) * uy;
        const over =
          Math.min(long.length, Math.max(t0, t1)) -
          Math.max(0, Math.min(t0, t1));
        if (over >= short.length * 0.7) shadow[s] = 1;
      }
    }
  }
  const kept = runs.filter((_, i) => !shadow[i]);
  return { kept, dropped: runs.length - kept.length };
}

/** How far apart, in points, the two edges of one pipe may lie. */
export const EDGE_SEPARATION = 8;

/**
 * Two edges of one pipe, and not a third line beside them. A pair of parallel
 * runs at most 8 points apart, overlapping along 80% of the longer one,
 * becomes the centre line between them. A run with two such
 * neighbours is left as it is, so a pipe drawn as a centre line with two side
 * lines is not collapsed, and neither is a hatch. Where such a pipe meets
 * another at a corner or a tee, its inner edge stops at the other pipe's near
 * edge, so its centre line is carried on to the other's centre line.
 */
export function collapseEdgePairs(runs: readonly Run[]): {
  kept: Run[];
  joined: number;
  /** The two edges of each centre line, in the order of `kept`. */
  pairs: Array<[Run, Run]>;
} {
  const n = runs.length;
  if (n < 2) return { kept: [...runs], joined: 0, pairs: [] };
  const sinMax = Math.sin((4 * Math.PI) / 180);
  const sep = EDGE_SEPARATION;
  const boxes = runs.map((r, i) => ({
    i,
    x0: Math.min(r.x0, r.x1) - sep,
    x1: Math.max(r.x0, r.x1) + sep,
    y0: Math.min(r.y0, r.y1) - sep,
    y1: Math.max(r.y0, r.y1) + sep,
  }));
  boxes.sort((a, b) => a.x0 - b.x0);
  const partners: number[][] = Array.from({ length: n }, () => []);
  const pairOf = (a: Run, b: Run): boolean => {
    if (a.length < 1 || b.length < 1) return false;
    const [long, short] = a.length >= b.length ? [a, b] : [b, a];
    const ux = (long.x1 - long.x0) / long.length;
    const uy = (long.y1 - long.y0) / long.length;
    const vx = (short.x1 - short.x0) / short.length;
    const vy = (short.y1 - short.y0) / short.length;
    if (Math.abs(ux * vy - uy * vx) > sinMax) return false;
    const off = (x: number, y: number) =>
      Math.abs((x - long.x0) * uy - (y - long.y0) * ux);
    if (off(short.x0, short.y0) > sep || off(short.x1, short.y1) > sep)
      return false;
    const t0 = (short.x0 - long.x0) * ux + (short.y0 - long.y0) * uy;
    const t1 = (short.x1 - long.x0) * ux + (short.y1 - long.y0) * uy;
    const overlap =
      Math.min(long.length, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
    return overlap >= long.length * 0.8;
  };
  for (let a = 0; a < boxes.length; a++) {
    const A = boxes[a] as (typeof boxes)[number];
    for (let b = a + 1; b < boxes.length; b++) {
      const B = boxes[b] as (typeof boxes)[number];
      if (B.x0 > A.x1) break;
      if (B.y0 > A.y1 || B.y1 < A.y0) continue;
      const i = A.i;
      const j = B.i;
      if (!pairOf(runs[i] as Run, runs[j] as Run)) continue;
      (partners[i] as number[]).push(j);
      (partners[j] as number[]).push(i);
    }
  }
  const used = new Uint8Array(n);
  const centres: Array<{ run: Run; half: number }> = [];
  const pairs: Array<[Run, Run]> = [];
  for (let i = 0; i < n; i++) {
    const mates = partners[i] as number[];
    if (mates.length !== 1 || used[i]) continue;
    const j = mates[0] as number;
    if ((partners[j] as number[]).length !== 1 || used[j]) continue;
    centres.push(centreLine(runs[i] as Run, runs[j] as Run));
    pairs.push([runs[i] as Run, runs[j] as Run]);
    used[i] = 1;
    used[j] = 1;
  }
  const kept = meetCentres(centres);
  for (let i = 0; i < n; i++) if (!used[i]) kept.push(runs[i] as Run);
  return { kept, joined: centres.length, pairs };
}

/** Hatch strokes may differ in direction by this many degrees. */
const HATCH_ANGLE = 3;
/** The farthest apart, in points, two strokes of one hatch lie (5.3 mm). */
const HATCH_SPACING = 15;
/** So many parallel strokes side by side, or more, are a hatch. */
export const HATCH_FIELD = 8;
/** Strokes of one hatch lie at least this far apart across, in points. */
const HATCH_ACROSS = 1;
/** The cell of the grid the neighbour search uses, in points. */
const HATCH_CELL = 20;
/** A run ends at a bend when another run's end lies this close, in points. */
const BEND_REACH = 2;
/** A bend turns by at least this many degrees. */
const BEND_ANGLE = 60;
/** A field is a bundle of pipes when at least this share of its runs bends. */
const BUNDLE_SHARE = 0.1;

/**
 * A field of short parallel lines side by side: the hatch of a tank, a pit
 * or a wall, drawn in a pipe's colour. Two runs are neighbours when their
 * directions differ by at most 3 degrees, their middles lie at least 1 and
 * at most 15 points (5.3 mm on paper) apart across that direction, and at most half
 * their summed lengths apart along it. Neighbours join into fields; a field
 * of 8 or more runs is hatch, and its runs are left out. Two pipes side by
 * side in a trench are 2 runs, not 8. Pipes run in bundles too, but they
 * turn corners together: a field where a tenth or more of the runs end at
 * a bend, another run's end within 2 points at 60 degrees or more, is a
 * bundle of pipes and stays. A hatch stroke ends free. A run `keep` names (one a size label
 * sits on, or a centre line of two edges) is never left out, though it
 * joins its neighbours into a field. A run `skip` names (a band pipe) takes
 * no part at all.
 */
export function dropHatch<R extends Run>(
  runs: readonly R[],
  keep: (run: R) => boolean = () => false,
  skip: (run: R) => boolean = () => false,
): { kept: R[]; fields: R[][] } {
  const n = runs.length;
  if (n < HATCH_FIELD) return { kept: [...runs], fields: [] };
  const sinMax = Math.sin((HATCH_ANGLE * Math.PI) / 180);
  const ux = new Float64Array(n);
  const uy = new Float64Array(n);
  const mx = new Float64Array(n);
  const my = new Float64Array(n);
  const part = new Uint8Array(n);
  const grid = new Map<string, number[]>();
  const cell = (x: number, y: number) =>
    `${Math.floor(x / HATCH_CELL)},${Math.floor(y / HATCH_CELL)}`;
  for (let i = 0; i < n; i++) {
    const r = runs[i] as R;
    if (!(r.length > 0) || skip(r)) continue;
    part[i] = 1;
    ux[i] = (r.x1 - r.x0) / r.length;
    uy[i] = (r.y1 - r.y0) / r.length;
    mx[i] = (r.x0 + r.x1) / 2;
    my[i] = (r.y0 + r.y1) / 2;
    const key = cell(mx[i] as number, my[i] as number);
    const list = grid.get(key);
    if (list) list.push(i);
    else grid.set(key, [i]);
  }
  const parent = Int32Array.from({ length: n }, (_, i) => i);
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
  for (let i = 0; i < n; i++) {
    if (!part[i]) continue;
    const a = runs[i] as R;
    const ax = ux[i] as number;
    const ay = uy[i] as number;
    const cx = mx[i] as number;
    const cy = my[i] as number;
    // A neighbour's middle lies in a strip along this run, as long as the
    // run either way: a longer neighbour finds this run from its own strip.
    const cells = new Set<string>();
    const step = HATCH_CELL / 2;
    for (let t = -a.length; t <= a.length + step; t += step) {
      const along = Math.min(t, a.length);
      const px = cx + ax * along;
      const py = cy + ay * along;
      for (
        let gx = Math.floor((px - HATCH_SPACING) / HATCH_CELL);
        gx <= Math.floor((px + HATCH_SPACING) / HATCH_CELL);
        gx++
      )
        for (
          let gy = Math.floor((py - HATCH_SPACING) / HATCH_CELL);
          gy <= Math.floor((py + HATCH_SPACING) / HATCH_CELL);
          gy++
        )
          cells.add(`${gx},${gy}`);
    }
    for (const key of cells)
      for (const j of grid.get(key) ?? []) {
        if (j === i) continue;
        const b = runs[j] as R;
        if (Math.abs(ax * (uy[j] as number) - ay * (ux[j] as number)) > sinMax)
          continue;
        const vx = (mx[j] as number) - cx;
        const vy = (my[j] as number) - cy;
        const across = Math.abs(vx * ay - vy * ax);
        // Pieces of one line, end to end, are not side by side.
        if (across >= HATCH_SPACING || across < HATCH_ACROSS) continue;
        if (Math.abs(vx * ax + vy * ay) >= (a.length + b.length) / 2) continue;
        const ri = find(i);
        const rj = find(j);
        if (ri !== rj) parent[ri] = rj;
      }
  }
  const members = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    if (!part[i]) continue;
    const root = find(i);
    const list = members.get(root);
    if (list) list.push(i);
    else members.set(root, [i]);
  }
  // Run ends on a grid, to find the bends.
  const ends = new Map<string, number[]>();
  const endCell = (x: number, y: number) =>
    `${Math.floor(x / BEND_REACH)},${Math.floor(y / BEND_REACH)}`;
  for (let i = 0; i < n; i++) {
    const r = runs[i] as R;
    if (!(r.length > 0)) continue;
    for (const key of [endCell(r.x0, r.y0), endCell(r.x1, r.y1)]) {
      const list = ends.get(key);
      if (list) list.push(i);
      else ends.set(key, [i]);
    }
  }
  const sinBend = Math.sin((BEND_ANGLE * Math.PI) / 180);
  const bends = (i: number): boolean => {
    const a = runs[i] as R;
    const ax = (a.x1 - a.x0) / a.length;
    const ay = (a.y1 - a.y0) / a.length;
    for (const [ex, ey] of [
      [a.x0, a.y0],
      [a.x1, a.y1],
    ] as const) {
      const gx = Math.floor(ex / BEND_REACH);
      const gy = Math.floor(ey / BEND_REACH);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const j of ends.get(`${gx + dx},${gy + dy}`) ?? []) {
            if (j === i) continue;
            const b = runs[j] as R;
            const bx = (b.x1 - b.x0) / b.length;
            const by = (b.y1 - b.y0) / b.length;
            if (Math.abs(ax * by - ay * bx) < sinBend) continue;
            if (
              Math.min(
                Math.hypot(b.x0 - ex, b.y0 - ey),
                Math.hypot(b.x1 - ex, b.y1 - ey),
              ) <= BEND_REACH
            )
              return true;
          }
    }
    return false;
  };
  const out = new Uint8Array(n);
  const fields: R[][] = [];
  for (const list of members.values()) {
    if (list.length < HATCH_FIELD) continue;
    let bent = 0;
    for (const i of list) if (bends(i)) bent++;
    if (bent >= BUNDLE_SHARE * list.length) continue;
    const field: R[] = [];
    for (const i of list) {
      const r = runs[i] as R;
      if (keep(r)) continue;
      out[i] = 1;
      field.push(r);
    }
    if (field.length) fields.push(field);
  }
  return { kept: runs.filter((_, i) => !out[i]), fields };
}

/** Slack, in points, past half a pipe's width where its edges meet another. */
const MEET_SLACK = 0.75;

/**
 * Each centre line carried on to the centre line it meets. At a corner or a
 * tee, the edges of one pipe stop at the near edge of the other, half the
 * other's width short of its centre line. An end is carried on when the
 * other centre line crosses its own line at most that far past it, at 30
 * degrees or more, and within the other's length or half this pipe's width
 * past its end. A pipe that stops further short, or runs past the other,
 * stays as drawn. Every end is judged on the centre lines as drawn.
 */
function meetCentres(centres: Array<{ run: Run; half: number }>): Run[] {
  const sinMin = Math.sin(Math.PI / 6);
  const reach = centres.map(() => [0, 0]);
  for (let a = 0; a < centres.length; a++) {
    const { run: A, half: hA } = centres[a] as { run: Run; half: number };
    if (A.length < 1) continue;
    const ux = (A.x1 - A.x0) / A.length;
    const uy = (A.y1 - A.y0) / A.length;
    for (let b = 0; b < centres.length; b++) {
      if (b === a) continue;
      const { run: B, half: hB } = centres[b] as { run: Run; half: number };
      if (B.length < 1) continue;
      const vx = (B.x1 - B.x0) / B.length;
      const vy = (B.y1 - B.y0) / B.length;
      const cross = ux * vy - uy * vx;
      if (Math.abs(cross) < sinMin) continue;
      // Where A's line crosses B's, as a distance along A from its start.
      const t = ((B.x0 - A.x0) * vy - (B.y0 - A.y0) * vx) / cross;
      const past = t < 0 ? -t : t - A.length;
      if (past <= 0 || past > hB + MEET_SLACK) continue;
      // And along B from its start.
      const s = ((B.x0 - A.x0) * uy - (B.y0 - A.y0) * ux) / cross;
      if (s < -hA - MEET_SLACK || s > B.length + hA + MEET_SLACK) continue;
      const end = t < 0 ? 0 : 1;
      const r = reach[a] as number[];
      if (!r[end] || past < (r[end] as number)) r[end] = past;
    }
  }
  return centres.map(({ run }, i) => {
    const [head = 0, tail = 0] = reach[i] as number[];
    if (!head && !tail) return run;
    const ux = (run.x1 - run.x0) / run.length;
    const uy = (run.y1 - run.y0) / run.length;
    const length = run.length + head + tail;
    const drawn = run.drawn.map((d) => d + head);
    if (head) {
      if (drawn.length && (drawn[0] as number) <= head + 0.05) drawn[0] = 0;
      else drawn.unshift(0, head);
    }
    if (tail) {
      const last = drawn.length - 1;
      if (last >= 0 && (drawn[last] as number) >= head + run.length - 0.05)
        drawn[last] = length;
      else drawn.push(head + run.length, length);
    }
    return {
      ...run,
      x0: run.x0 - ux * head,
      y0: run.y0 - uy * head,
      x1: run.x1 + ux * tail,
      y1: run.y1 + uy * tail,
      length,
      drawn,
    };
  });
}

/**
 * The line halfway between two edges, over the length they share, and half
 * the distance between them.
 */
function centreLine(a: Run, b: Run): { run: Run; half: number } {
  const [long, short] = a.length >= b.length ? [a, b] : [b, a];
  const ux = (long.x1 - long.x0) / long.length;
  const uy = (long.y1 - long.y0) / long.length;
  const px = -uy;
  const py = ux;
  const off =
    ((short.x0 - long.x0) * px +
      (short.y0 - long.y0) * py +
      (short.x1 - long.x0) * px +
      (short.y1 - long.y0) * py) /
    2;
  const mid = off / 2;
  const proj = (x: number, y: number) =>
    (x - long.x0) * ux + (y - long.y0) * uy;
  const s0 = proj(short.x0, short.y0);
  const s1 = proj(short.x1, short.y1);
  const lo = Math.max(0, Math.min(s0, s1));
  const hi = Math.min(long.length, Math.max(s0, s1));
  const length = Math.max(0, hi - lo);
  const span = short.length || 1;
  const spans: Array<[number, number]> = [];
  const push = (drawn: number[], toT: (d: number) => number) => {
    for (let i = 0; i + 1 < drawn.length; i += 2)
      spans.push([toT(drawn[i] as number), toT(drawn[i + 1] as number)]);
  };
  push(long.drawn, (d) => d - lo);
  push(short.drawn, (d) => s0 + ((s1 - s0) * d) / span - lo);
  spans.sort((p, q) => p[0] - q[0]);
  const drawn: number[] = [];
  for (const [from, to] of spans) {
    const start = Math.max(0, Math.min(from, to));
    const end = Math.min(length, Math.max(from, to));
    if (end - start <= 0.05) continue;
    const last = drawn.length - 1;
    if (last >= 0 && start <= (drawn[last] as number) + 0.05)
      drawn[last] = Math.max(drawn[last] as number, end);
    else drawn.push(start, end);
  }
  if (!drawn.length) drawn.push(0, length);
  return {
    run: {
      x0: long.x0 + ux * lo + px * mid,
      y0: long.y0 + uy * lo + py * mid,
      x1: long.x0 + ux * hi + px * mid,
      y1: long.y0 + uy * hi + py * mid,
      length,
      parts: long.parts + short.parts,
      drawn,
    },
    half: Math.abs(mid),
  };
}

/**
 * Offer `join` every pair of ends that could join: within the gap of each
 * other, on pieces that run nearly the same way, and with the end of one
 * near the other's line. Pieces are sorted by direction into bins at least
 * as wide as the angle allowed, so a piece meets only those of its own bin
 * and the next. Within a bin, ends are filed by how far they lie across the
 * bin's direction, and sorted by how far along it, so an end looks only at
 * ends near its own line, and not at every end within the gap. Background
 * hatching that fills a sheet then costs little: its lines lie side by side.
 */
function joinNear(
  segs: Float64Array,
  lengths: Float64Array,
  gap: number,
  offset: number,
  angle: number,
  join: (a: number, ea: number, b: number, eb: number) => void,
): void {
  const n = lengths.length;
  // Strictly wider than the angle, so two pieces within it are never two
  // bins apart, and at most a right angle.
  const bins = Math.min(720, Math.max(1, Math.ceil(180 / angle) - 1)) || 1;
  const width = Math.PI / bins;
  const cos = new Float64Array(bins);
  const sin = new Float64Array(bins);
  for (let b = 0; b < bins; b++) {
    cos[b] = Math.cos((b + 0.5) * width);
    sin[b] = Math.sin((b + 0.5) * width);
  }
  const sinOf = (a: number) => Math.sin(Math.min(a, Math.PI / 2));
  // How far across a bin's direction two ends that join may lie: the end of
  // one is within the offset of the other's line, and that line turns from
  // the bin's direction by half a bin within it, by one and a half from the
  // next bin.
  const slack = 1e-6;
  const across = offset + gap * sinOf(width / 2) + slack;
  const acrossNext = offset + gap * sinOf(width * 1.5) + slack;
  const along = gap + slack;
  const row = Math.max(across, 0.01);
  // -1: a piece of no length, which joins only by lying on another's line;
  // -2: a piece with an endless or missing point, which never joins.
  const binOf = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const l = lengths[i] as number;
    if (!Number.isFinite(l)) {
      binOf[i] = -2;
      continue;
    }
    if (l === 0) {
      binOf[i] = Number.isFinite(
        (segs[i * 4] as number) + (segs[i * 4 + 1] as number),
      )
        ? -1
        : -2;
      continue;
    }
    let t = Math.atan2(
      (segs[i * 4 + 3] as number) - (segs[i * 4 + 1] as number),
      (segs[i * 4 + 2] as number) - (segs[i * 4] as number),
    );
    if (t < 0) t += Math.PI;
    binOf[i] = Math.min(bins - 1, Math.max(0, Math.floor(t / width)));
  }
  const perBin = new Int32Array(bins);
  for (let i = 0; i < n; i++) {
    const b = binOf[i] as number;
    if (b >= 0) perBin[b] = (perBin[b] as number) + 1;
  }
  // File every end by bin and row across, in a compressed table.
  const rowKey = (b: number, x: number, y: number) =>
    Math.floor((y * (cos[b] as number) - x * (sin[b] as number)) / row) * bins +
    b;
  const rowOf = new Map<number, number>();
  const endRow = new Int32Array(n * 2).fill(-1);
  let rows = 0;
  for (let i = 0; i < n; i++) {
    const b = binOf[i] as number;
    if (b < 0) continue;
    for (let e = 0; e < 2; e++) {
      const k = rowKey(
        b,
        segs[i * 4 + e * 2] as number,
        segs[i * 4 + e * 2 + 1] as number,
      );
      let r = rowOf.get(k);
      if (r === undefined) {
        r = rows++;
        rowOf.set(k, r);
      }
      endRow[i * 2 + e] = r;
    }
  }
  const start = new Int32Array(rows + 1);
  for (let k = 0; k < n * 2; k++) {
    const r = endRow[k] as number;
    if (r >= 0) start[r + 1] = (start[r + 1] as number) + 1;
  }
  for (let r = 0; r < rows; r++)
    start[r + 1] = (start[r + 1] as number) + (start[r] as number);
  const filled = start.slice(0, rows);
  const ends = new Int32Array(start[rows] as number);
  const at = new Float64Array(start[rows] as number);
  for (let k = 0; k < n * 2; k++) {
    const r = endRow[k] as number;
    if (r < 0) continue;
    const slot = filled[r] as number;
    filled[r] = slot + 1;
    const i = k >> 1;
    const b = binOf[i] as number;
    ends[slot] = k;
    at[slot] =
      (segs[k * 2] as number) * (cos[b] as number) +
      (segs[k * 2 + 1] as number) * (sin[b] as number);
  }
  // Sort each row along the bin's direction.
  for (let r = 0; r < rows; r++) {
    const lo = start[r] as number;
    const hi = start[r + 1] as number;
    if (hi - lo < 2) continue;
    if (hi - lo <= 24) {
      for (let p = lo + 1; p < hi; p++) {
        const v = at[p] as number;
        const k = ends[p] as number;
        let q = p - 1;
        while (q >= lo && (at[q] as number) > v) {
          at[q + 1] = at[q] as number;
          ends[q + 1] = ends[q] as number;
          q--;
        }
        at[q + 1] = v;
        ends[q + 1] = k;
      }
    } else {
      const order = Array.from({ length: hi - lo }, (_, p) => lo + p).sort(
        (p, q) => (at[p] as number) - (at[q] as number),
      );
      const sortedAt = order.map((p) => at[p] as number);
      const sortedEnds = order.map((p) => ends[p] as number);
      at.set(sortedAt, lo);
      ends.set(sortedEnds, lo);
    }
  }
  // Offer `join` the ends of bin b within `reach` across and the gap along
  // of end e of piece i, in bin b's frame; only pieces numbered above
  // `above`, so a pair within one bin is offered once.
  const near = (
    b: number,
    i: number,
    e: number,
    reach: number,
    above: number,
  ) => {
    if (!perBin[b]) return;
    const x = segs[i * 4 + e * 2] as number;
    const y = segs[i * 4 + e * 2 + 1] as number;
    const c = cos[b] as number;
    const s = sin[b] as number;
    const r = y * c - x * s;
    const t = x * c + y * s;
    const from = t - along;
    const to = t + along;
    const last = Math.floor((r + reach) / row);
    for (let cell = Math.floor((r - reach) / row); cell <= last; cell++) {
      const id = rowOf.get(cell * bins + b);
      if (id === undefined) continue;
      let lo = start[id] as number;
      const end = start[id + 1] as number;
      // The first end at or past `from`.
      let hi = end;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((at[mid] as number) < from) lo = mid + 1;
        else hi = mid;
      }
      for (let p = lo; p < end && (at[p] as number) <= to; p++) {
        const k = ends[p] as number;
        if (k >> 1 <= above) continue;
        // A row is wider than the reach, and the gap is a circle: a cheap
        // look first, before the whole test.
        const ox = segs[k * 2] as number;
        const oy = segs[k * 2 + 1] as number;
        if (Math.abs(oy * c - ox * s - r) > reach) continue;
        if ((ox - x) * (ox - x) + (oy - y) * (oy - y) > along * along) continue;
        join(i, e, k >> 1, k & 1);
      }
    }
  };
  for (let i = 0; i < n; i++) {
    const b = binOf[i] as number;
    if (b === -2) continue;
    if (b === -1) {
      // A point joins a piece of any direction whose line it lies on.
      for (let other = 0; other < bins; other++) near(other, i, 0, across, -1);
      continue;
    }
    for (let e = 0; e < 2; e++) {
      near(b, i, e, across, i);
      if (bins > 1) near((b + 1) % bins, i, e, acrossNext, -1);
    }
  }
}
