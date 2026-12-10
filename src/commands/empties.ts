// `summary --empties`: a system the boxes left out may leave out all of.
// A legend row's sample is drawn in the style of that system's pipe: its
// colour, its width and its dash. A run in that style, in the plan, is that
// system's pipe, whatever labels it carries or lacks; one in another style
// of its colour may be a symbol, a hatch or a mark. So a system whose runs
// the boxes leave out are drawn in its own sample's style inside the main
// view, at least --legend-style-m metres of them, is not emptied, whatever
// reason `--empties '<system>=<reason>'` gives. A reason given for other
// runs goes into the answer, which names the system with its metres.

import type { LegendEntry } from '../drawing/legend.ts';
import { BAND, type Stroke, widthKey } from '../drawing/model.ts';
import { EDGE_SEPARATION } from '../drawing/runs.ts';

/**
 * Runs the boxes leave out in a system's own legend style may total less
 * than this, in metres, before --empties is refused: half a metre is
 * a stub or a symbol's tail, not a run of pipe. `summary --legend-style-m`
 * sets it [default].
 */
export const LEGEND_STYLE_M = 0.5;

/** One --empties: the system it names, and the reason given after `=`. */
export interface Emptied {
  system: string;
  reason: string | null;
}

/**
 * Each --empties as a system of the sheet and its reason: the whole value
 * when it names a system, else the longest part before an `=` that does,
 * with the rest as the reason (a legend caption may hold an `=` of its
 * own). A value that names no system is returned in `unknown`, up to its
 * first `=`; one whose reason is empty in `blank`.
 */
export function emptiesOf(
  given: readonly string[],
  systems: readonly string[],
): { named: Emptied[]; unknown: string[]; blank: string[] } {
  const own = (t: string) =>
    systems.find((s) => s.trim().toLowerCase() === t.trim().toLowerCase());
  const named: Emptied[] = [];
  const unknown: string[] = [];
  const blank: string[] = [];
  for (const raw of given) {
    const whole = own(raw);
    if (whole !== undefined) {
      named.push({ system: whole, reason: null });
      continue;
    }
    let found: Emptied | null = null;
    for (
      let at = raw.lastIndexOf('=');
      at > 0;
      at = raw.lastIndexOf('=', at - 1)
    ) {
      const system = own(raw.slice(0, at));
      if (system === undefined) continue;
      found = { system, reason: raw.slice(at + 1).trim() };
      break;
    }
    if (!found) unknown.push(raw.split('=')[0]?.trim() || raw);
    else if (!found.reason) blank.push(found.system);
    else named.push(found);
  }
  return { named, unknown, blank };
}

/**
 * A line style: its width in hundredths of a point, as `layers --by style`
 * tells widths apart, or null for any width (a filled sample shows none), and its dash
 * as a stroke holds it.
 */
export interface LineStyle {
  width: number | null;
  dash: string;
}

/** "w0.50 solid", "w0.35 dash6-3" or "band", as `layers --by style` writes a style. */
export const styleWords = (s: LineStyle): string => {
  const dash = s.dash === BAND ? BAND : s.dash ? `dash${s.dash}` : 'solid';
  return s.width === null ? dash : `w${(s.width / 100).toFixed(2)} ${dash}`;
};

const same = (a: LineStyle, b: LineStyle): boolean =>
  a.dash === b.dash &&
  (a.width === null || b.width === null || a.width === b.width);

/** A sample's ink may stand this far outside its box, in points. */
const SAMPLE_SLACK = 1.5;

/** A filled sample shows a colour: any solid run of it, a band or a line. */
const FILLED: LineStyle[] = [
  { width: null, dash: BAND },
  { width: null, dash: '' },
];

/**
 * The styles a legend row's sample shows. A filled one, a swatch or a band,
 * shows only a colour, not a line's weight: a solid run of it at any width,
 * a band or a line, is in its style (a dashed one is not). A line sample is
 * the style of most of its own layer and colour's ink in the sample's box.
 * Empty when no ink of it is there.
 */
export function sampleStyle(
  strokes: readonly Stroke[],
  entry: LegendEntry,
): LineStyle[] {
  if (entry.swatch) return FILLED;
  const [x0, y0, x1, y1] = entry.sample ?? [
    entry.x0,
    entry.y0,
    entry.x1,
    entry.y1,
  ];
  const inside = (x: number, y: number) =>
    x >= Math.min(x0, x1) - SAMPLE_SLACK &&
    x <= Math.max(x0, x1) + SAMPLE_SLACK &&
    y >= Math.min(y0, y1) - SAMPLE_SLACK &&
    y <= Math.max(y0, y1) + SAMPLE_SLACK;
  const byStyle = new Map<string, { style: LineStyle; ink: number }>();
  for (const s of strokes) {
    if (s.layer !== entry.layer || s.color !== entry.color) continue;
    let ink = 0;
    let all = true;
    for (let i = 0; i + 1 < s.pts.length / 2; i++) {
      const ax = s.pts[2 * i] ?? 0;
      const ay = s.pts[2 * i + 1] ?? 0;
      const bx = s.pts[2 * i + 2] ?? 0;
      const by = s.pts[2 * i + 3] ?? 0;
      if (!inside(ax, ay) || !inside(bx, by)) {
        all = false;
        break;
      }
      ink += Math.hypot(bx - ax, by - ay);
    }
    if (!all || ink <= 0) continue;
    const style = { width: widthKey(s.width), dash: s.dash };
    const key = styleWords(style);
    const had = byStyle.get(key);
    if (had) had.ink += ink;
    else byStyle.set(key, { style, ink });
  }
  let best: { style: LineStyle; ink: number } | null = null;
  for (const e of byStyle.values()) if (!best || e.ink > best.ink) best = e;
  if (!best) return [];
  return best.style.dash === BAND ? FILLED : [best.style];
}

/** Ink this far off a run's line, in points, lies along it. */
const ALONG = 2;

/** The distance from a point to a straight piece, in points. */
const toPiece = (
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number => {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2
    ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2))
    : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

export interface MeasuredRun {
  from: number[];
  to: number[];
  length_m: number;
  /** Measured once on the centre line between two edges. */
  edges?: number;
}

/**
 * The runs drawn in one of the styles: those where most of the ink along
 * the run, of the strokes given (the system's own layer and colour), is in
 * one of them. Ink lies along a run when both ends of a piece are within
 * 2 points of its line, or half the widest edge pair apart for a run
 * measured between two edges.
 */
export function runsInStyle<R extends MeasuredRun>(
  strokes: readonly Stroke[],
  runs: readonly R[],
  styles: readonly LineStyle[],
): R[] {
  const pieces: Array<{
    ax: number;
    ay: number;
    bx: number;
    by: number;
    ink: number;
    ours: boolean;
  }> = [];
  for (const s of strokes) {
    const ours = styles.some((t) =>
      same(t, { width: widthKey(s.width), dash: s.dash }),
    );
    for (let i = 0; i + 1 < s.pts.length / 2; i++) {
      const ax = s.pts[2 * i] ?? 0;
      const ay = s.pts[2 * i + 1] ?? 0;
      const bx = s.pts[2 * i + 2] ?? 0;
      const by = s.pts[2 * i + 3] ?? 0;
      const ink = Math.hypot(bx - ax, by - ay);
      if (ink > 0) pieces.push({ ax, ay, bx, by, ink, ours });
    }
  }
  return runs.filter((r) => {
    const [fx = 0, fy = 0] = r.from;
    const [tx = 0, ty = 0] = r.to;
    const reach = r.edges ? EDGE_SEPARATION / 2 + ALONG : ALONG;
    const lo = [Math.min(fx, tx) - reach, Math.min(fy, ty) - reach];
    const hi = [Math.max(fx, tx) + reach, Math.max(fy, ty) + reach];
    let ours = 0;
    let all = 0;
    for (const p of pieces) {
      if (
        Math.max(p.ax, p.bx) < (lo[0] as number) ||
        Math.min(p.ax, p.bx) > (hi[0] as number) ||
        Math.max(p.ay, p.by) < (lo[1] as number) ||
        Math.min(p.ay, p.by) > (hi[1] as number)
      )
        continue;
      if (
        toPiece(p.ax, p.ay, fx, fy, tx, ty) > reach ||
        toPiece(p.bx, p.by, fx, fy, tx, ty) > reach
      )
        continue;
      all += p.ink;
      if (p.ours) ours += p.ink;
    }
    return all > 0 && ours * 2 >= all;
  });
}
