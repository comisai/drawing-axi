// `edit --check --keep-out`: how much changed line lies inside each area the
// caller names, and which unchanged runs a new path crosses. It knows lines
// and areas only. What an area is (a wall, a door, a machine) is the caller's
// to decide.

import { MAX_PICTURES } from '../drawing/extract.ts';
import {
  BAND,
  colorHex,
  MM_PER_PT,
  type Sheet,
  type Stroke,
  styleText,
} from '../drawing/model.ts';
import { plural } from '../output/views.ts';
import type { NewPath } from './apply.ts';
import type { Area, AreasFile, Pt, Region } from './ops.ts';
import {
  across,
  along,
  boundsOf,
  crossings,
  inRegion,
  type Line,
  layerName,
  type Piece,
  place,
  pointOn,
  polygonOf,
  segIndex,
  segKey,
  styleKey,
} from './select.ts';

export interface KeepOut extends AreasFile {
  paths: readonly NewPath[];
}

export interface AreaRow {
  name: string;
  /** Line the edit took away from inside the area, in points. */
  before_pt: number;
  /** Line the edit put inside it. */
  after_pt: number;
  /** Line inside it, in the style of a line the edit deletes, that stayed. */
  unchanged_pt: number;
  /** Where new line meets the area's edge. */
  enters: string;
}

export interface PathRow {
  op: number;
  kind: NewPath['kind'];
  runs_crossed: number;
  /** Crossed lines too short to be a run, such as hatch. */
  short_lines: number;
}

export interface CrossRow {
  op: number;
  /** The layer, colour, width and dash, as `--layer` takes it. */
  line: string;
  runs: number;
  /** How many of them a line another operation deletes crossed before. */
  crossed_before: number;
  /** How far the path lies on them. */
  along_pt: number;
  at: string;
}

export interface KeepOutReport {
  summary: string;
  /** Only when a picture lies on an area: what this report cannot see. */
  pictures?: string;
  /** What made an unchanged line one run, and a run. */
  settings: string;
  areas: AreaRow[];
  paths: PathRow[];
  crosses: CrossRow[];
}

export interface ChangedLine {
  vertices: Pt[];
  /** The style key of the stroke it was read from. */
  style: string;
}

/** What the check already knows about the two sheets. */
export interface Changes {
  after: Sheet;
  added: readonly ChangedLine[];
  deleted: readonly ChangedLine[];
  /** Strokes of the sheet after the edit that the sheet before does not have. */
  changed: ReadonlySet<Stroke>;
  /** The parts of those strokes that both sheets draw. */
  kept: ReadonlyArray<{ stroke: Stroke; parts: Stroke[] }>;
}

/** Line this close to an area's edge lies on the edge, not inside. */
const EDGE = 0.1;
/** Within this of a run's end, or of the path's, the two meet and do not cross. */
const JOIN = 1;
/** The two edges of one pipe lie at most this far apart, as `runs` pairs them. */
const PAIR = 8;
/** Two directions within this sine are parallel (1.5 degrees). */
const PARALLEL = Math.sin((1.5 * Math.PI) / 180);
/** A path on a run for less than this only starts or ends there. */
const LIES = 3;
/** A piece shorter than this has no direction. */
const DOT = 0.3;
/** Places and names printed before the rest are only counted. */
const MOST_PLACES = 12;
const MOST_NAMES = 5;
const MOST_STEPS = 500;

const round = (v: number): number => Math.round(v * 100) / 100;
const mm = (pt: number): number => round(pt * MM_PER_PT);
const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mix = (a: Pt, b: Pt, t: number): Pt => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];

function lineThrough(a: Pt, b: Pt): Line {
  const len = dist(a, b);
  return {
    px: a[0],
    py: a[1],
    ux: (b[0] - a[0]) / len,
    uy: (b[1] - a[1]) / len,
  };
}

/** How far a point lies from a segment, and where along it, from 0 to 1. */
function toSegment(p: Pt, a: Pt, b: Pt): { d: number; t: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2 : 0;
  return { d: dist(p, mix(a, b, Math.max(0, Math.min(1, t)))), t };
}

function listed(all: readonly string[], most: number, by: string): string {
  const shown = all.slice(0, most).join(by);
  return all.length > most ? `${shown} and ${all.length - most} more` : shown;
}

// Areas

function toEdge(region: Region, p: Pt): number {
  const poly = polygonOf(region);
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
    best = Math.min(best, toSegment(p, poly[j] as Pt, poly[i] as Pt).d);
  return best;
}

/** Whether a point lies inside an area and not on an edge of it. */
function within(area: Area, p: Pt): boolean {
  return (
    inRegion(area.region, p[0], p[1]) &&
    toEdge(area.region, p) > EDGE &&
    area.holes.every((h) => !inRegion(h, p[0], p[1]) && toEdge(h, p) > EDGE)
  );
}

/** The stretches of a segment inside an area, as fractions of its length. */
function stretches(area: Area, a: Pt, b: Pt): Array<[number, number]> {
  const cuts = [area.region, ...area.holes]
    .flatMap((ring) => crossings(ring, a[0], a[1], b[0], b[1]))
    .concat(0, 1)
    .sort((p, q) => p - q);
  const out: Array<[number, number]> = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const t0 = cuts[i] as number;
    const t1 = cuts[i + 1] as number;
    if (t1 - t0 < 1e-9) continue;
    // No edge is crossed in between, so one point clear of every edge is
    // enough; a stretch along an edge has none.
    if (
      ![0.25, 0.5, 0.75].some((u) =>
        within(area, mix(a, b, t0 + (t1 - t0) * u)),
      )
    )
      continue;
    const last = out.at(-1);
    if (last && t0 - last[1] < 1e-9) last[1] = t1;
    else out.push([t0, t1]);
  }
  return out;
}

/** How much of some lines lies inside an area, and where they meet its edge. */
function insideOf(
  area: Area,
  lines: Iterable<readonly Pt[]>,
): { length: number; places: Pt[] } {
  const [x0, y0, x1, y1] = boundsOf(area.region);
  let length = 0;
  const places: Pt[] = [];
  for (const pts of lines)
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i] as Pt;
      const b = pts[i + 1] as Pt;
      if (
        Math.max(a[0], b[0]) < x0 ||
        Math.min(a[0], b[0]) > x1 ||
        Math.max(a[1], b[1]) < y0 ||
        Math.min(a[1], b[1]) > y1
      )
        continue;
      for (const [t0, t1] of stretches(area, a, b)) {
        length += (t1 - t0) * dist(a, b);
        for (const p of [mix(a, b, t0), mix(a, b, t1)])
          if (
            [area.region, ...area.holes].some((r) => toEdge(r, p) <= EDGE) &&
            !places.some((q) => dist(p, q) < 0.5)
          )
            places.push(p);
      }
    }
  return { length, places };
}

const closedOf = (path: NewPath): Pt[] =>
  path.closed ? [...path.points, path.points[0] as Pt] : path.points;

/** Whether an area no outline touches lies between a new pipe's outlines. */
function swallowed(area: Area, path: NewPath): boolean {
  if (path.gap === null) return false;
  const pts = closedOf(path);
  const corner = polygonOf(area.region)[0] as Pt;
  for (let i = 0; i + 1 < pts.length; i++) {
    const { d, t } = toSegment(corner, pts[i] as Pt, pts[i + 1] as Pt);
    const past =
      !path.closed && ((i === 0 && t < 0) || (i + 2 === pts.length && t > 1));
    if (!past && d < path.gap / 2) return true;
  }
  return false;
}

// Unchanged line

/**
 * Whether a stroke is a line the edit drew: it runs the whole path, on the
 * path or half the gap beside it.
 */
function drawnBy(stroke: Stroke, path: NewPath): boolean {
  const reach = (path.gap ?? 0) / 2 + 0.35;
  const pts = closedOf(path);
  const p = stroke.pts;
  const ends: Array<[Pt, Pt]> = [
    [[p[0] as number, p[1] as number], pts[0] as Pt],
    [[p.at(-2) as number, p.at(-1) as number], pts.at(-1) as Pt],
  ];
  if (ends.some(([a, b]) => dist(a, b) > reach)) return false;
  for (let i = 0; i + 1 < p.length; i += 2) {
    const v: Pt = [p[i] as number, p[i + 1] as number];
    if (
      !pts.some(
        (a, k) =>
          k + 1 < pts.length && toSegment(v, a, pts[k + 1] as Pt).d <= reach,
      )
    )
      return false;
  }
  return true;
}

/** The line both sheets draw, less what the edit itself drew over old line. */
class Unchanged {
  private readonly after: Sheet;
  private readonly changed: ReadonlySet<Stroke>;
  /** Parts of changed strokes, and the middle lines of filled bands. */
  private readonly rest: Sheet;
  private readonly source: Stroke[] = [];
  /** Pieces of one line at most this far apart are one run. */
  readonly gap: number;
  /** A shorter line is not a run. */
  readonly min: number;

  constructor(changes: Changes, own: ReadonlySet<Stroke>, keep: KeepOut) {
    this.gap = keep.gap;
    this.min = keep.min;
    this.after = changes.after;
    this.changed = changes.changed;
    const strokes: Stroke[] = [];
    for (const { stroke, parts } of changes.kept)
      if (!own.has(stroke))
        for (const part of parts) {
          strokes.push(part);
          this.source.push(part);
        }
    for (const stroke of changes.after.strokes)
      if (stroke.dash === BAND && !changes.changed.has(stroke)) {
        // The index leaves bands out, so it is given the middle as a line.
        strokes.push({ ...stroke, dash: '' });
        this.source.push(stroke);
      }
    this.rest = { ...changes.after, strokes };
  }

  near(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    fn: (piece: Piece, stroke: Stroke) => void,
  ): void {
    // Gathered first: a search made while another runs would hide pieces
    // from it, since the index marks what it has seen.
    const found: Array<[Piece, Stroke]> = [];
    segIndex(this.after).near(x0, y0, x1, y1, (piece) => {
      const stroke = this.after.strokes[piece.stroke] as Stroke;
      if (!this.changed.has(stroke)) found.push([piece, stroke]);
    });
    segIndex(this.rest).near(x0, y0, x1, y1, (piece) => {
      found.push([piece, this.source[piece.stroke] as Stroke]);
    });
    for (const [piece, stroke] of found) fn(piece, stroke);
  }

  /** Pieces of one style near a point, long enough to have a direction. */
  styled(at: Pt, by: number, style: string, fn: (a: Pt, b: Pt) => void): void {
    this.near(at[0] - by, at[1] - by, at[0] + by, at[1] + by, (p, stroke) => {
      const a: Pt = [p.x0, p.y0];
      const b: Pt = [p.x1, p.y1];
      if (dist(a, b) >= DOT && styleKey(stroke) === style) fn(a, b);
    });
  }
}

// Runs

/** One unchanged line: a straight run, or a curve of many short pieces. */
interface Unit {
  stroke: Stroke;
  style: string;
  vertices: Pt[];
}

interface Hit {
  at: Pt;
  /** How far along the path it lies. */
  s: number;
  /** The run's direction there. */
  line: Line;
}

/** Where a path passes from one side of a line to the other. */
function passes(
  path: readonly Pt[],
  line: Line,
): Array<{ t: number; s: number; a: Pt; b: Pt }> {
  const out: Array<{ t: number; s: number; a: Pt; b: Pt }> = [];
  let side = 0;
  let first = -1;
  let walked = 0;
  let firstAt = 0;
  for (let i = 0; i < path.length; i++) {
    const p = path[i] as Pt;
    const before = path[i - 1];
    if (before) walked += dist(before, p);
    const off = across(line, p[0], p[1]);
    if (Math.abs(off) < 0.05) {
      // The path stands on the line: which side it leaves by decides.
      if (first < 0) {
        first = i;
        firstAt = walked;
      }
      continue;
    }
    const now = Math.sign(off);
    if (side && now !== side && before) {
      if (first >= 0) {
        const on = path[first] as Pt;
        out.push({
          t: along(line, on[0], on[1]),
          s: firstAt,
          a: path[first - 1] as Pt,
          b: p,
        });
      } else {
        const was = across(line, before[0], before[1]);
        const u = was / (was - off);
        const at = mix(before, p, u);
        out.push({
          t: along(line, at[0], at[1]),
          s: walked - (1 - u) * dist(before, p),
          a: before,
          b: p,
        });
      }
    }
    side = now;
    first = -1;
  }
  return out;
}

const lengthOf = (pts: readonly Pt[]): number =>
  pts.reduce((sum, p, i) => sum + (i ? dist(pts[i - 1] as Pt, p) : 0), 0);

/** Where the path crosses a run, past the places where one only ends on the other. */
function hitsOn(unit: Unit, path: readonly Pt[], ink: Unchanged): Hit[] {
  const total = lengthOf(path);
  const { vertices } = unit;
  const open = path.length < 3 || dist(path[0] as Pt, path.at(-1) as Pt) > JOIN;
  const straight = vertices.length === 2;
  const out: Hit[] = [];
  for (let k = 0; k + 1 < vertices.length; k++) {
    const a = vertices[k] as Pt;
    const b = vertices[k + 1] as Pt;
    const len = dist(a, b);
    // A curve's long neighbours are straight runs of their own.
    if (len < 0.05 || (!straight && len >= ink.min)) continue;
    const line = lineThrough(a, b);
    const found = passes(path, line);
    found.forEach((f, i) => {
      if (f.t < -JOIN || f.t > len + JOIN) return;
      if (!straight && (f.t < -0.05 || f.t > len + 0.05)) return;
      if (open && (f.s < JOIN || total - f.s < JOIN)) return;
      if (
        open &&
        ((i === 0 && f.s < 4 * PAIR && endsBetween(path[0] as Pt, line)) ||
          (i === found.length - 1 &&
            total - f.s < 4 * PAIR &&
            endsBetween(path.at(-1) as Pt, line)))
      )
        return;
      const starts = k === 0 && f.t < JOIN;
      const stops = k + 2 === vertices.length && f.t > len - JOIN;
      if (starts && !goesOn(a, b, f)) return;
      if (stops && !goesOn(b, a, f)) return;
      const at = pointOn(line, f.t);
      if (!out.some((h) => dist(h.at, at) < JOIN))
        out.push({ at, s: f.s, line });
    });
  }
  return out.sort((p, q) => p.s - q.s);

  /** Whether the run turns at its end and goes on to the path's other side. */
  function goesOn(end: Pt, inner: Pt, f: { a: Pt; b: Pt }): boolean {
    const way = lineThrough(f.a, f.b);
    const sideOf = (p: Pt): number => {
      const q = mix(end, p, Math.min(1, 5 / dist(end, p)));
      const off = across(way, q[0], q[1]);
      return Math.abs(off) < 0.05 ? 0 : Math.sign(off);
    };
    const here = sideOf(inner);
    let found = false;
    ink.styled(end, 0.6, unit.style, (p, q) => {
      const other = dist(p, end) <= 0.6 ? q : dist(q, end) <= 0.6 ? p : null;
      if (other && here && sideOf(other) === -here) found = true;
    });
    return found;
  }

  /** Whether the path ends between this edge of a pipe and its other edge. */
  function endsBetween(end: Pt, line: Line): boolean {
    const off = across(line, end[0], end[1]);
    if (Math.abs(off) > PAIR) return false;
    const t = along(line, end[0], end[1]);
    let found = false;
    ink.styled(end, PAIR, unit.style, (p, q) => {
      const other = lineThrough(p, q);
      if (Math.abs(line.ux * other.uy - line.uy * other.ux) > PARALLEL) return;
      const apart = across(line, p[0], p[1]);
      if (Math.abs(apart) < 0.5 || Math.abs(apart) > PAIR) return;
      if (apart * off < 0 || Math.abs(off) > Math.abs(apart) + JOIN) return;
      const ts = [along(line, p[0], p[1]), along(line, q[0], q[1])];
      if (Math.min(...ts) <= t + ink.gap && Math.max(...ts) >= t - ink.gap)
        found = true;
    });
    return found;
  }
}

/** The straight run through a piece: ink of its style on its line, joined. */
function straightRun(ink: Unchanged, style: string, a: Pt, b: Pt): [Pt, Pt] {
  const line = lineThrough(a, b);
  let from = 0;
  let to = dist(a, b);
  const reach = (at: number): [number, number] => {
    let lo = at;
    let hi = at;
    ink.styled(pointOn(line, at), ink.gap, style, (p, q) => {
      if (Math.abs(across(line, p[0], p[1])) > 0.35) return;
      if (Math.abs(across(line, q[0], q[1])) > 0.35) return;
      const t0 = along(line, p[0], p[1]);
      const t1 = along(line, q[0], q[1]);
      if (Math.max(t0, t1) < at - ink.gap || Math.min(t0, t1) > at + ink.gap)
        return;
      lo = Math.min(lo, t0, t1);
      hi = Math.max(hi, t0, t1);
    });
    return [lo, hi];
  };
  for (let grew = true; grew; ) {
    const next = reach(to)[1];
    grew = next > to + 1e-6;
    to = next;
  }
  for (let grew = true; grew; ) {
    const next = reach(from)[0];
    grew = next < from - 1e-6;
    from = next;
  }
  return [pointOn(line, from), pointOn(line, to)];
}

/**
 * The line that goes on from a piece both ways, end to end and over breaks
 * of at most the gap, while no joint turns by more than `most` degrees.
 */
function chain(
  ink: Unchanged,
  style: string,
  a: Pt,
  b: Pt,
  most: number,
  enough = Infinity,
): Pt[] {
  const used = new Set<string>([segKey(...a, ...b)]);
  const turn = (p: Pt, q: Pt): number =>
    Math.acos(
      Math.max(
        -1,
        Math.min(
          1,
          (p[0] * q[0] + p[1] * q[1]) /
            (Math.hypot(...p) * Math.hypot(...q) || 1),
        ),
      ),
    ) *
    (180 / Math.PI);
  let length = dist(a, b);
  const follow = (from: Pt, to: Pt): Pt[] => {
    const out: Pt[] = [];
    let was = from;
    let end = to;
    for (let n = 0; n < MOST_STEPS && length < enough; n++) {
      const way: Pt = [end[0] - was[0], end[1] - was[1]];
      let best: { score: number; near: Pt; far: Pt } | null = null;
      ink.styled(end, ink.gap, style, (p, q) => {
        if (used.has(segKey(...p, ...q))) return;
        for (const [near, far] of [
          [p, q],
          [q, p],
        ] as const) {
          const gap = dist(end, near);
          if (gap > ink.gap) continue;
          const on: Pt = [far[0] - near[0], far[1] - near[1]];
          const bend = turn(way, on);
          if (bend > most) continue;
          if (gap > 0.6) {
            const link: Pt = [near[0] - end[0], near[1] - end[1]];
            if (turn(way, link) > 40 || turn(link, on) > 40) continue;
          }
          const score = gap + bend / 90;
          if (!best || score < best.score) best = { score, near, far };
        }
      });
      const step = best as { near: Pt; far: Pt } | null;
      if (!step) break;
      used.add(segKey(...step.near, ...step.far));
      if (dist(end, step.near) > 0.05) out.push(step.near);
      out.push(step.far);
      length += dist(end, step.near) + dist(step.near, step.far);
      was = step.near;
      end = step.far;
    }
    return out;
  };
  const on = follow(a, b);
  return [...follow(b, a).reverse(), a, b, ...on];
}

interface Crossed extends Unit {
  hits: Hit[];
  /** How far the path lies on it. */
  lies: number;
  /** A line another operation deletes crossed it before. */
  before: boolean;
}

/** How far a path lies on a straight run, or inside it lengthwise, and from where. */
function liesOn(
  path: readonly Pt[],
  half: number,
  [from, to]: readonly [Pt, Pt],
): { length: number; hit: Hit } | null {
  const line = lineThrough(from, to);
  const len = dist(from, to);
  let length = 0;
  let hit: Hit | null = null;
  let walked = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i] as Pt;
    const b = path[i + 1] as Pt;
    const step = dist(a, b);
    const s = walked;
    walked += step;
    const offA = across(line, a[0], a[1]);
    const offB = across(line, b[0], b[1]);
    if (Math.max(Math.abs(offA), Math.abs(offB)) > half + 0.5) continue;
    if (Math.abs(offA - offB) > step * PARALLEL + 0.1) continue;
    const ta = along(line, a[0], a[1]);
    const tb = along(line, b[0], b[1]);
    const lo = Math.max(0, Math.min(ta, tb));
    const hi = Math.min(len, Math.max(ta, tb));
    if (hi - lo < LIES) continue;
    length += hi - lo;
    const t = ta < tb ? lo : hi;
    hit ??= { at: pointOn(line, t), s: s + Math.abs(t - ta), line };
  }
  return hit ? { length, hit } : null;
}

/** The centre of the run a reroute replaced, less what its region kept. */
function oldPaths(path: NewPath): Pt[][] {
  if (!path.replaced) return [];
  const { from, to, region } = path.replaced;
  if (!region) return [[from, to]];
  const cuts = [0, ...crossings(region, ...from, ...to), 1].sort(
    (p, q) => p - q,
  );
  const out: Pt[][] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = mix(from, to, cuts[i] as number);
    const b = mix(from, to, cuts[i + 1] as number);
    const mid = mix(a, b, 0.5);
    if (inRegion(region, mid[0], mid[1])) out.push([a, b]);
  }
  return out;
}

/** The unchanged runs a new path crosses or lies on and the run it replaced did not. */
function crossedBy(
  path: NewPath,
  ink: Unchanged,
  deleted: readonly ChangedLine[],
): { runs: Crossed[]; short: number } {
  const pts = closedOf(path);
  const half = (path.gap ?? 0) / 2;
  const old = oldPaths(path);
  const runs: Crossed[] = [];
  let short = 0;
  /** Pieces already looked at, and pieces of a curve already followed. */
  const seen = new Set<string>();
  const known = (style: string, a: Pt, b: Pt): boolean =>
    runs.some((r) => {
      if (r.style !== style || r.vertices.length !== 2) return false;
      const [from, to] = r.vertices as [Pt, Pt];
      const line = lineThrough(from, to);
      const len = dist(from, to);
      return [a, b].every((p) => {
        const t = along(line, p[0], p[1]);
        return (
          Math.abs(across(line, p[0], p[1])) <= 0.35 &&
          t >= -0.05 &&
          t <= len + 0.05
        );
      });
    });

  const look = (piece: Piece, stroke: Stroke) => {
    const a: Pt = [piece.x0, piece.y0];
    const b: Pt = [piece.x1, piece.y1];
    const len = dist(a, b);
    if (len < DOT) return;
    const style = styleKey(stroke);
    const key = `${style}|${segKey(...a, ...b)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const line = lineThrough(a, b);
    if (
      !passes(pts, line).some((f) => f.t > -ink.gap && f.t < len + ink.gap) &&
      !liesOn(pts, half, [
        pointOn(line, -ink.gap),
        pointOn(line, len + ink.gap),
      ])
    )
      return;
    if (known(style, a, b)) return;
    let unit: Unit = {
      stroke,
      style,
      vertices: straightRun(ink, style, a, b),
    };
    let lies: ReturnType<typeof liesOn> = null;
    let long = true;
    if (lengthOf(unit.vertices) >= ink.min)
      lies = liesOn(pts, half, unit.vertices as [Pt, Pt]);
    else {
      // Too short to be a straight run: part of a curve or of a line with
      // corners, or a mark of its own.
      unit = { stroke, style, vertices: chain(ink, style, a, b, 50) };
      // Its long neighbours are straight runs, still to be looked at.
      unit.vertices.forEach((v, i) => {
        const next = unit.vertices[i + 1];
        if (next && dist(v, next) < ink.min)
          seen.add(`${style}|${segKey(...v, ...next)}`);
      });
      long =
        lengthOf(unit.vertices) >= ink.min ||
        lengthOf(chain(ink, style, a, b, 100, ink.min)) >= ink.min;
    }
    const hits = hitsOn(unit, pts, ink);
    if (!hits.length && !lies) return;
    if (old.some((o) => hitsOn(unit, o, ink).length)) return;
    if (!long) {
      short++;
      return;
    }
    if (lies && !hits.length) hits.push(lies.hit);
    // Two straight runs read from one curve, or a corner's two legs, cross
    // the path at one place: that is one run.
    if (
      runs.some(
        (r) =>
          r.style === style &&
          hits.every((h) => r.hits.some((k) => dist(h.at, k.at) < 1.5)),
      )
    )
      return;
    runs.push({
      ...unit,
      hits,
      lies: lies?.length ?? 0,
      before: deleted.some((d) => hitsOn(unit, d.vertices, ink).length > 0),
    });
  };

  const by = ink.gap + half;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i] as Pt;
    const b = pts[i + 1] as Pt;
    // Short steps keep the box round a slanting path narrow.
    const steps = Math.max(1, Math.ceil(dist(a, b) / 24));
    for (let k = 0; k < steps; k++) {
      const p = mix(a, b, k / steps);
      const q = mix(a, b, (k + 1) / steps);
      ink.near(
        Math.min(p[0], q[0]) - by,
        Math.min(p[1], q[1]) - by,
        Math.max(p[0], q[0]) + by,
        Math.max(p[1], q[1]) + by,
        look,
      );
    }
  }
  return { runs: pairEdges(runs), short };
}

/** Two edges of one pipe, with no third line beside them, are one run. */
function pairEdges(runs: readonly Crossed[]): Crossed[] {
  const mates = runs.map((r, i) =>
    runs.flatMap((o, j) => {
      if (i === j || o.style !== r.style) return [];
      const h = r.hits[0] as Hit;
      const k = o.hits[0] as Hit;
      if (
        Math.abs(h.line.ux * k.line.uy - h.line.uy * k.line.ux) >
        PARALLEL * 3
      )
        return [];
      const apart = Math.abs(across(h.line, k.at[0], k.at[1]));
      return apart >= 0.5 && apart <= PAIR && dist(h.at, k.at) <= 4 * PAIR
        ? [j]
        : [];
    }),
  );
  const out: Crossed[] = [];
  runs.forEach((r, i) => {
    const j = mates[i]?.length === 1 ? (mates[i]?.[0] as number) : -1;
    if (j < 0 || mates[j]?.length !== 1) {
      out.push(r);
      return;
    }
    if (j < i) return;
    const o = runs[j] as Crossed;
    out.push({
      ...r,
      hits: r.hits.map((h, k) => {
        const other = o.hits[k];
        return other && o.hits.length === r.hits.length
          ? { ...h, at: mix(h.at, other.at, 0.5) }
          : h;
      }),
      lies: Math.max(r.lies, o.lies),
      before: r.before || o.before,
    });
  });
  return out;
}

function areaRow(
  area: Area,
  changes: Changes,
  keep: KeepOut,
  ink: Unchanged,
  own: ReadonlySet<Stroke>,
  edited: ReadonlySet<string>,
): AreaRow & { held: boolean } {
  const before = insideOf(
    area,
    changes.deleted.map((d) => d.vertices),
  );
  const after = insideOf(
    area,
    changes.added.map((d) => d.vertices),
  );
  const still = new Map<string, Pt[]>();
  const keepPiece = (a: Pt, b: Pt) => still.set(segKey(...a, ...b), [a, b]);
  if (edited.size)
    ink.near(...boundsOf(area.region), (p, stroke) => {
      if (edited.has(styleKey(stroke))) keepPiece([p.x0, p.y0], [p.x1, p.y1]);
    });
  // New line over old line of its style is no change, but it is there.
  for (const { stroke, parts } of changes.kept)
    if (own.has(stroke))
      for (const { pts } of parts)
        keepPiece(
          [pts[0] as number, pts[1] as number],
          [pts[2] as number, pts[3] as number],
        );
  const unchanged = insideOf(area, still.values());
  const inPipe = after.length
    ? undefined
    : keep.paths.find((path) => swallowed(area, path));
  return {
    name: area.name,
    before_pt: round(before.length),
    after_pt: round(after.length),
    unchanged_pt: round(unchanged.length),
    enters: after.places.length
      ? listed(
          after.places.map((p) => place(...p)),
          MOST_PLACES,
          ' ',
        )
      : after.length
        ? 'wholly inside'
        : inPipe
          ? `between the outlines of operation ${inPipe.op + 1}`
          : 'none',
    held: after.length > 0 || !!inPipe,
  };
}

function summaryOf(
  areas: ReadonlyArray<AreaRow & { held: boolean }>,
  paths: readonly PathRow[],
): string {
  const named = (rows: readonly AreaRow[]) =>
    `(${listed(
      rows.map((r) => r.name),
      MOST_NAMES,
      ', ',
    )})`;
  const held = areas.filter((a) => a.held);
  const still = areas.filter((a) => a.unchanged_pt > 0);
  const crossed = paths.reduce((sum, p) => sum + p.runs_crossed, 0);
  return [
    held.length
      ? `new line inside ${held.length} of ${plural(areas.length, 'area')} ${named(held)}`
      : `no new line inside ${areas.length === 1 ? 'the area' : `the ${areas.length} areas`}`,
    ...(still.length
      ? [
          `unchanged line in the style of a deleted one in ${still.length} ${named(still)}`,
        ]
      : []),
    paths.length
      ? `${paths.length === 1 ? 'the new path crosses' : `the ${paths.length} new paths cross`} ${crossed ? plural(crossed, 'unchanged run') : 'no unchanged run'} ${paths.length === 1 ? 'it' : 'they'} did not cross before`
      : 'no new path drawn',
  ].join('; ');
}

/**
 * The styles of the runs an edit deletes. A run named by its ends alone takes
 * specks of other styles on its line with it: a style counts once a run's
 * length of it is gone, in one piece or as dashes, or when it is the most
 * deleted.
 */
function editedStyles(
  deleted: readonly ChangedLine[],
  min: number,
): Set<string> {
  const gone = new Map<string, number>();
  for (const { style, vertices } of deleted)
    gone.set(style, (gone.get(style) ?? 0) + lengthOf(vertices));
  const most = Math.max(...gone.values());
  return new Set(
    [...gone]
      .filter(([, length]) => length >= min || length === most)
      .map(([style]) => style),
  );
}

/** The report on the areas named and the paths drawn, for a checked edit. */
export function keepOutReport(keep: KeepOut, changes: Changes): KeepOutReport {
  const own = new Set(
    changes.kept
      .map((k) => k.stroke)
      .filter((stroke) => keep.paths.some((path) => drawnBy(stroke, path))),
  );
  const ink = new Unchanged(changes, own, keep);
  const edited = editedStyles(changes.deleted, keep.min);
  const areas = keep.areas.map((area) =>
    areaRow(area, changes, keep, ink, own, edited),
  );
  const paths: PathRow[] = [];
  const crosses: CrossRow[] = [];
  for (const path of keep.paths) {
    const { runs, short } = crossedBy(path, ink, changes.deleted);
    paths.push({
      op: path.op + 1,
      kind: path.kind,
      runs_crossed: runs.length,
      short_lines: short,
    });
    runs.sort((a, b) => (a.hits[0] as Hit).s - (b.hits[0] as Hit).s);
    const groups = new Map<string, Crossed[]>();
    for (const r of runs) {
      const line = `${layerName(changes.after, r.stroke.layer)}@${colorHex(r.stroke.color)} ${styleText(r.stroke)}`;
      const group = groups.get(line);
      if (group) group.push(r);
      else groups.set(line, [r]);
    }
    for (const [line, group] of groups)
      crosses.push({
        op: path.op + 1,
        line,
        runs: group.length,
        crossed_before: group.filter((r) => r.before).length,
        along_pt: round(group.reduce((sum, r) => sum + r.lies, 0)),
        at: listed(
          group
            .flatMap((r) => r.hits)
            .sort((a, b) => a.s - b.s)
            .map((h) => place(...h.at)),
          MOST_PLACES,
          ' ',
        ),
      });
  }
  const { pictures } = changes.after;
  const under = keep.areas.filter((area) => {
    const [x0, y0, x1, y1] = boundsOf(area.region);
    return pictures.some(
      (p) => p.x0 < x1 && p.x1 > x0 && p.y0 < y1 && p.y1 > y0,
    );
  });
  return {
    summary: summaryOf(areas, paths),
    ...(pictures.length >= MAX_PICTURES
      ? {
          pictures: `the sheet draws ${MAX_PICTURES} pictures or more, and not all were read, so one may lie on any area: a pipe drawn in a picture is not a line, so it is not counted here. Render each area to see it`,
        }
      : under.length
        ? {
            pictures: `a picture lies on ${listed(
              under.map((area) => area.name),
              MOST_NAMES,
              ', ',
            )}: a pipe drawn in a picture is not a line, so it is not counted here. Render the area to see it`,
          }
        : {}),
    settings: `unchanged pieces up to ${mm(keep.gap)} mm apart on paper are one run; a line under ${mm(keep.min)} mm is counted in short_lines`,
    areas: areas.map(({ held: _, ...row }) => row),
    paths,
    crosses,
  };
}
