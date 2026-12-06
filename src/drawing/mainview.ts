// The main view of a sheet: the field the plan is drawn in, inside the
// drawing's own frame and clear of its title strip. A key plan, a level list
// or a logo sits outside it, in the title block or the margin, and pipe
// measured there is pipe of no floor. The view is read from the frame's own
// lines, so it holds for any office that draws a frame or a title strip.

import type { Box, Sheet } from './model.ts';

/**
 * A line is drawn across the sheet when its pieces, joined, run at least this
 * share of the sheet's width (across) or height (down). A frame's edge or a
 * title strip's divider runs the whole sheet; a wall or a pipe rarely runs
 * this far.
 */
export const FRAME_SPAN = 0.8;

/**
 * A line across the sheet bounds the main view only within this share of
 * the sheet from an edge: a title strip is narrow, and a line farther in is
 * part of the plan.
 */
export const STRIP_SHARE = 0.3;

/**
 * Pieces of one line, on one coordinate within 1 pt, join across gaps of at
 * most this many points (3 mm on paper): a divider broken where a label sits
 * is still one line.
 */
const JOIN_PT = (3 * 72) / 25.4;

/** A line is square to the sheet when it leans by at most this many points. */
const SQUARE_PT = 0.5;

/** A line this close to the sheet's edge is its frame, not a title strip, in points (15 mm). */
const FRAME_MARGIN_PT = (15 * 72) / 25.4;

export interface MainView {
  box: Box;
  /**
   * frame: the inside of the drawing's frame; title strip: the frame less a
   * strip that a line across the sheet sets apart; given: --main-view.
   */
  basis: 'frame' | 'title strip' | 'given';
  /** The sides a title strip lies on, when there is one. */
  strips: Array<'left' | 'right' | 'top' | 'bottom'>;
}

interface Piece {
  at: number;
  from: number;
  to: number;
}

/** Pieces on one coordinate, joined where they touch or nearly so. */
function joined(pieces: Piece[]): Piece[] {
  const out: Piece[] = [];
  const sorted = [...pieces].sort((a, b) => a.at - b.at || a.from - b.from);
  let group: Piece[] = [];
  const flush = () => {
    if (!group.length) return;
    group.sort((a, b) => a.from - b.from);
    const at = group.reduce((t, p) => t + p.at, 0) / group.length;
    let cur = { at, from: group[0]?.from ?? 0, to: group[0]?.to ?? 0 };
    for (const p of group.slice(1)) {
      if (p.from <= cur.to + JOIN_PT) cur.to = Math.max(cur.to, p.to);
      else {
        out.push(cur);
        cur = { at, from: p.from, to: p.to };
      }
    }
    out.push(cur);
    group = [];
  };
  for (const p of sorted) {
    const first = group[0];
    if (first && p.at - first.at > 1) flush();
    group.push(p);
  }
  flush();
  return out;
}

/**
 * The sheet's main view: the inside of its frame, less a title strip that a
 * solid line drawn across the whole sheet sets apart within STRIP_SHARE of
 * an edge. Such a line meets, at both ends, another such line across it or
 * the sheet's edge, and no measured run in `runs` (x0, y0, x1, y1) crosses
 * it. On each side the innermost such line bounds the view. A sheet with
 * no such line on a side keeps its edge there. Null when no line bounds the
 * view on any side, or the view left is less than half the sheet each way:
 * then the sheet's frame was not read, and nothing is said to lie outside.
 */
export function mainView(
  sheet: Sheet,
  runs: ReadonlyArray<readonly [number, number, number, number]> = [],
): MainView | null {
  const across: Piece[] = [];
  const down: Piece[] = [];
  for (const s of sheet.strokes) {
    // A frame is drawn solid; a dashed line is a grid line or a hidden edge,
    // and a band is a pipe.
    if (s.dash) continue;
    const p = s.pts;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const x0 = p[i] as number;
      const y0 = p[i + 1] as number;
      const x1 = p[i + 2] as number;
      const y1 = p[i + 3] as number;
      if (Math.abs(y1 - y0) <= SQUARE_PT && Math.abs(x1 - x0) > JOIN_PT)
        across.push({
          at: (y0 + y1) / 2,
          from: Math.min(x0, x1),
          to: Math.max(x0, x1),
        });
      else if (Math.abs(x1 - x0) <= SQUARE_PT && Math.abs(y1 - y0) > JOIN_PT)
        down.push({
          at: (x0 + x1) / 2,
          from: Math.min(y0, y1),
          to: Math.max(y0, y1),
        });
    }
  }
  const { width: w, height: h } = sheet;
  const long = (list: Piece[], span: number): Piece[] =>
    joined(list).filter((p) => p.to - p.from >= span * FRAME_SPAN);
  const downs = long(down, h);
  const acrosses = long(across, w);
  // An end of a line meets a line across it that passes its place, or the
  // sheet's edge: within JOIN_PT, or past it by at most FRAME_MARGIN_PT, as a
  // divider drawn on into the margin.
  const meets = (
    end: number,
    outward: -1 | 1,
    at: number,
    others: Piece[],
    edge: number,
  ) =>
    Math.abs(end - edge) <= JOIN_PT ||
    others.some((o) => {
      if (at < o.from - JOIN_PT || at > o.to + JOIN_PT) return false;
      const past = (end - o.at) * outward;
      return past >= -JOIN_PT && past <= FRAME_MARGIN_PT;
    });
  // A frame's edge or a strip's divider runs from one line across it to
  // another, or to the sheet's edge, at both ends: a riser or a table's rule
  // that runs nearly as far stops short of the frame.
  const bounded = (list: Piece[], others: Piece[], span: number): number[] =>
    list
      .filter(
        (p) =>
          meets(p.from, -1, p.at, others, 0) &&
          meets(p.to, 1, p.at, others, span),
      )
      .map((p) => p.at);
  // The plan's extent: a line a measured run crosses, more than JOIN_PT on
  // each side, is drawn through the plan, as a grid line is, and bounds no
  // strip.
  // A run along a line across the sheet is that line, as a frame drawn in a
  // pipe's colour is measured, and crosses nothing.
  const crossed = (at: number, from: number, to: number, down: boolean) =>
    runs.some(([x0, y0, x1, y1]) => {
      const [a0, a1, b0, b1] = down ? [x0, x1, y0, y1] : [y0, y1, x0, x1];
      const along = down ? acrosses : downs;
      if (
        along.some((l) => Math.abs(b0 - l.at) <= 1 && Math.abs(b1 - l.at) <= 1)
      )
        return false;
      return (
        Math.min(a0, a1) < at - JOIN_PT &&
        Math.max(a0, a1) > at + JOIN_PT &&
        Math.max(b0, b1) >= from &&
        Math.min(b0, b1) <= to
      );
    });
  const xs = bounded(
    downs.filter((p) => !crossed(p.at, p.from, p.to, true)),
    acrosses,
    h,
  );
  const ys = bounded(
    acrosses.filter((p) => !crossed(p.at, p.from, p.to, false)),
    downs,
    w,
  );
  const inner = (list: number[], lo: number, hi: number, low: boolean) => {
    const near = list.filter((v) => v > lo && v < hi);
    return near.length ? (low ? Math.max(...near) : Math.min(...near)) : null;
  };
  const left = inner(xs, 0, w * STRIP_SHARE, true);
  const right = inner(xs, w * (1 - STRIP_SHARE), w, false);
  const top = inner(ys, 0, h * STRIP_SHARE, true);
  const bottom = inner(ys, h * (1 - STRIP_SHARE), h, false);
  if (left === null && right === null && top === null && bottom === null)
    return null;
  const box = {
    x0: left ?? 0,
    y0: top ?? 0,
    x1: right ?? w,
    y1: bottom ?? h,
  };
  if (box.x1 - box.x0 < w / 2 || box.y1 - box.y0 < h / 2) return null;
  const strips: MainView['strips'] = [];
  if (left !== null && left > FRAME_MARGIN_PT) strips.push('left');
  if (right !== null && w - right > FRAME_MARGIN_PT) strips.push('right');
  if (top !== null && top > FRAME_MARGIN_PT) strips.push('top');
  if (bottom !== null && h - bottom > FRAME_MARGIN_PT) strips.push('bottom');
  return { box, basis: strips.length ? 'title strip' : 'frame', strips };
}

/**
 * The parts of the sheet outside a view, each a box from the sheet's edge to
 * the view: the left and right parts run the sheet's height, the top and
 * bottom parts the view's width. Excluding one leaves out all of it.
 */
export function outsideParts(
  sheet: Sheet,
  view: Box,
): Array<{ side: 'left' | 'right' | 'top' | 'bottom'; box: Box }> {
  const { width: w, height: h } = sheet;
  const parts: Array<{ side: 'left' | 'right' | 'top' | 'bottom'; box: Box }> =
    [];
  if (view.x0 > 0)
    parts.push({ side: 'left', box: { x0: 0, y0: 0, x1: view.x0, y1: h } });
  if (view.x1 < w)
    parts.push({ side: 'right', box: { x0: view.x1, y0: 0, x1: w, y1: h } });
  if (view.y0 > 0)
    parts.push({
      side: 'top',
      box: { x0: view.x0, y0: 0, x1: view.x1, y1: view.y0 },
    });
  if (view.y1 < h)
    parts.push({
      side: 'bottom',
      box: { x0: view.x0, y0: view.y1, x1: view.x1, y1: h },
    });
  return parts;
}
