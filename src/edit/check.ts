// What an edit changed, read off the sheet before and the sheet after, so a
// worker can confirm it without rendering. Each named region and each
// revision cloud gets the labels, pipe gaps, lines and arrows that fall
// inside it. Anything else is outside.

import {
  BAND,
  colorHex,
  type Label,
  MM_PER_PT,
  type Sheet,
  type Stroke,
} from '../drawing/model.ts';
import { plural } from '../output/views.ts';
import {
  type Arrow,
  addedArrows,
  arrowSize,
  strokeDrawsArrow,
} from './arrow.ts';
import { type KeepOut, type KeepOutReport, keepOutReport } from './keepout.ts';
import type { Op, Pt, Region } from './ops.ts';
import {
  across,
  crossings,
  findBand,
  inRegion,
  place,
  type SegIndex,
  segIndex,
  styleKey,
  trim,
} from './select.ts';

export interface LabelChange {
  old: string;
  new: string;
  at: string;
}

export interface WidthChange {
  old_gap: number;
  new_gap: number;
  at: string;
}

export interface LineChange {
  color: string;
  dash: string;
  width_pt: number;
  from: string;
  to: string;
  points: number;
}

export interface ArrowChange {
  color: string;
  /** The middle of the base. */
  from: string;
  /** The tip. The head points from `from` to `to`. */
  to: string;
  length_pt: number;
  width_pt: number;
  filled: boolean;
}

export interface CheckBucket {
  summary: string;
  labels: LabelChange[];
  widths: WidthChange[];
  added: LineChange[];
  deleted: LineChange[];
  arrows: ArrowChange[];
}

export interface CheckRegion extends CheckBucket {
  kind: 'region' | 'cloud';
  where: string;
}

export interface EditCheck {
  regions: CheckRegion[];
  outside: CheckBucket;
  /** Only with `--keep-out`. */
  keep_out?: KeepOutReport;
}

interface Scope {
  kind: 'region' | 'cloud';
  region: Region;
  where: string;
  labels: LabelChange[];
  widths: WidthChange[];
  added: Draft[];
  deleted: Draft[];
  arrows: ArrowChange[];
  /** The colours cleared from the pictures inside it. */
  ink: number[];
}

interface Draft {
  color: number;
  width: number;
  dash: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  points: number;
  /** One stroke with many vertices, such as a revision cloud. */
  whole: boolean;
  vertices: Pt[];
  /** The style key of the stroke it was read from. */
  style: string;
}

interface Seg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A point this close to ink of the same style still counts as that ink. */
const COVER = 0.4;
/**
 * A line that only crosses the ink is not that ink. This is the angle
 * `runs` allows between two edges of one pipe.
 */
const SAME_RUN = Math.sin((1.5 * Math.PI) / 180);
/** Shorter than this, a difference is the cut at a region's edge, not a line. */
const MIN_SPAN = 0.75;
/** A new stroke with more vertices than this is reported as one line. */
const MANY = 8;

function whereOf(region: Region): string {
  if (typeof region[0] === 'number') {
    const [a, b, c, d] = region as [number, number, number, number];
    return [a, b, c, d].map(trim).join(',');
  }
  return (region as Pt[]).map(([x, y]) => place(x, y)).join(' ');
}

function scopesOf(ops: readonly Op[]): Scope[] {
  const out: Scope[] = [];
  const seen = new Map<string, Scope>();
  const add = (kind: Scope['kind'], region: Region, ink?: number) => {
    const where = whereOf(region);
    const key = `${kind}|${where}`;
    const known = seen.get(key);
    if (known) {
      if (ink !== undefined) known.ink.push(ink);
      return;
    }
    const scope: Scope = {
      kind,
      region,
      where,
      labels: [],
      widths: [],
      added: [],
      deleted: [],
      arrows: [],
      ink: ink === undefined ? [] : [ink],
    };
    seen.set(key, scope);
    out.push(scope);
  };
  for (const op of ops) {
    if (op.op === 'erase_ink') add('region', op.region, op.color);
    if (op.op === 'add_cloud') add('cloud', op.points);
    if (
      (op.op === 'set_text' ||
        op.op === 'restyle_run' ||
        op.op === 'delete_run' ||
        op.op === 'reroute' ||
        op.op === 'delete_markup' ||
        op.op === 'remove_annotations') &&
      op.region
    )
      add('region', op.region);
  }
  return out;
}

function centre(label: Label): Pt {
  return [(label.x0 + label.x1) / 2, (label.y0 + label.y1) / 2];
}

function labelChanges(
  before: readonly Label[],
  after: readonly Label[],
): Array<{ at: Pt; old: string; new: string }> {
  const used = new Set<number>();
  const out: Array<{ at: Pt; old: string; new: string }> = [];
  for (const was of before) {
    const [x, y] = centre(was);
    let best = -1;
    let bestD = 3;
    after.forEach((now, i) => {
      if (used.has(i) || now.source !== was.source) return;
      const [nx, ny] = centre(now);
      const d = Math.hypot(nx - x, ny - y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best < 0) {
      out.push({ at: [x, y], old: was.text, new: 'none' });
      continue;
    }
    used.add(best);
    const now = after[best] as Label;
    if (now.text !== was.text)
      out.push({ at: centre(now), old: was.text, new: now.text });
  }
  after.forEach((now, i) => {
    if (!used.has(i)) out.push({ at: centre(now), old: 'none', new: now.text });
  });
  return out;
}

/** The outline gap of the pipe at `at`, or null when no pair runs through it. */
function gapAt(sheet: Sheet, at: Pt): number | null {
  const band = findBand(sheet, at, {}, undefined, 3 / MM_PER_PT);
  if (!band) return null;
  if (Math.abs(across(band.centre, at[0], at[1])) > band.width / 2 + 1.5)
    return null;
  return Math.round(band.width * 100) / 100;
}

function strokeId(stroke: Stroke): string {
  return `${stroke.layer}|${stroke.color}|${stroke.width.toFixed(3)}|${stroke.dash}|${stroke.pts.map((v) => v.toFixed(3)).join(',')}`;
}

/** Strokes of `sheet` that `other` does not draw: lines, or with `bands` the middles of filled bands. */
function unmatched(sheet: Sheet, other: Sheet, bands = false): Stroke[] {
  const left = new Map<string, number>();
  for (const stroke of other.strokes) {
    if ((stroke.dash === BAND) !== bands) continue;
    const id = strokeId(stroke);
    left.set(id, (left.get(id) ?? 0) + 1);
  }
  const out: Stroke[] = [];
  for (const stroke of sheet.strokes) {
    if ((stroke.dash === BAND) !== bands) continue;
    const id = strokeId(stroke);
    const n = left.get(id) ?? 0;
    if (n > 0) left.set(id, n - 1);
    else out.push(stroke);
  }
  return out;
}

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

function covers(
  index: SegIndex,
  sheet: Sheet,
  x: number,
  y: number,
  color: number,
  width: number,
  dash: string,
  seg: Seg,
): boolean {
  const sdx = seg.x1 - seg.x0;
  const sdy = seg.y1 - seg.y0;
  const slen = Math.hypot(sdx, sdy);
  if (slen < 0.05) return false;
  // A joint at a region's edge is short. A crossing may still explain it.
  // A real run is long, and only ink along that run explains it.
  const along = slen >= 2;
  let hit = false;
  index.near(x - 1, y - 1, x + 1, y + 1, (piece) => {
    if (hit) return;
    const stroke = sheet.strokes[piece.stroke];
    if (!stroke || stroke.color !== color || stroke.dash !== dash) return;
    if (Math.abs(stroke.width - width) > 0.08) return;
    const pdx = piece.x1 - piece.x0;
    const pdy = piece.y1 - piece.y0;
    const plen = Math.hypot(pdx, pdy);
    if (plen < 0.05) return;
    // A new pipe may cross the run it replaces. That point is not the run.
    if (along && Math.abs(sdx * pdy - sdy * pdx) / (slen * plen) > SAME_RUN)
      return;
    if (distToSeg(x, y, piece.x0, piece.y0, piece.x1, piece.y1) <= COVER)
      hit = true;
  });
  return hit;
}

function segmentsOf(stroke: Stroke): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i + 3 < stroke.pts.length; i += 2) {
    const x0 = stroke.pts[i] as number;
    const y0 = stroke.pts[i + 1] as number;
    const x1 = stroke.pts[i + 2] as number;
    const y1 = stroke.pts[i + 3] as number;
    if (Math.hypot(x1 - x0, y1 - y0) >= 0.05) out.push({ x0, y0, x1, y1 });
  }
  return out;
}

function verticesOf(stroke: Stroke): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i + 1 < stroke.pts.length; i += 2)
    out.push([stroke.pts[i] as number, stroke.pts[i + 1] as number]);
  return out;
}

/** Fractions of `seg` that `basis` does not already draw in the same style. */
function uncoveredSpans(
  seg: Seg,
  basis: Sheet,
  index: SegIndex,
  color: number,
  width: number,
  dash: string,
): Array<[number, number]> {
  const len = Math.hypot(seg.x1 - seg.x0, seg.y1 - seg.y0);
  const n = Math.max(2, Math.ceil(len / 1.5));
  const bad: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = seg.x0 + (seg.x1 - seg.x0) * t;
    const y = seg.y0 + (seg.y1 - seg.y0) * t;
    if (!covers(index, basis, x, y, color, width, dash, seg)) bad.push(t);
  }
  if (!bad.length) return [];
  const spans: Array<[number, number]> = [];
  let start = bad[0] as number;
  let prev = start;
  for (const t of bad.slice(1)) {
    if (t - prev > 1.5 / n) {
      spans.push([start, prev]);
      start = t;
    }
    prev = t;
  }
  spans.push([start, prev]);
  return spans.filter(([a, b]) => (b - a) * len >= MIN_SPAN);
}

function at(seg: Seg, t: number): [number, number] {
  return [seg.x0 + (seg.x1 - seg.x0) * t, seg.y0 + (seg.y1 - seg.y0) * t];
}

/** The parts of `strokes`, which `basis` does not draw as they are, that it draws all the same. */
function sharedParts(
  strokes: readonly Stroke[],
  basis: Sheet,
): Array<{ stroke: Stroke; parts: Stroke[] }> {
  const index = segIndex(basis);
  return strokes.map((stroke) => ({
    stroke,
    parts: segmentsOf(stroke).flatMap((seg) => {
      const len = Math.hypot(seg.x1 - seg.x0, seg.y1 - seg.y0);
      const open = uncoveredSpans(
        seg,
        basis,
        index,
        stroke.color,
        stroke.width,
        stroke.dash,
      );
      const starts = [0, ...open.map((span) => span[1])];
      const ends = [...open.map((span) => span[0]), 1];
      return starts.flatMap((a, i) => {
        const b = ends[i] as number;
        return (b - a) * len < MIN_SPAN
          ? []
          : [{ ...stroke, pts: [...at(seg, a), ...at(seg, b)] }];
      });
    }),
  }));
}

/** Lines of `strokes` that `basis` does not draw. */
function changedLines(
  strokes: readonly Stroke[],
  basis: Sheet,
  skip: (stroke: Stroke) => boolean,
): Draft[] {
  const index = segIndex(basis);
  const out: Draft[] = [];
  for (const stroke of strokes) {
    if (skip(stroke)) continue;
    const segs = segmentsOf(stroke);
    if (!segs.length) continue;
    const spans = segs.map((seg) => ({
      seg,
      open: uncoveredSpans(
        seg,
        basis,
        index,
        stroke.color,
        stroke.width,
        stroke.dash,
      ),
    }));
    const wholly = spans.every(({ seg, open }) => {
      if (!open.length) return false;
      const len = Math.hypot(seg.x1 - seg.x0, seg.y1 - seg.y0);
      const gone = open.reduce((sum, [a, b]) => sum + (b - a) * len, 0);
      return gone >= len * 0.9;
    });
    if (wholly && segs.length > MANY) {
      const vertices = verticesOf(stroke);
      const first = vertices[0] as Pt;
      const last = vertices[vertices.length - 1] as Pt;
      out.push({
        color: stroke.color,
        width: stroke.width,
        dash: stroke.dash,
        x0: first[0],
        y0: first[1],
        x1: last[0],
        y1: last[1],
        points: vertices.length,
        whole: true,
        vertices,
        style: styleKey(stroke),
      });
      continue;
    }
    for (const { seg, open } of spans)
      for (const [a, b] of open) {
        const [x0, y0] = at(seg, a);
        const [x1, y1] = at(seg, b);
        out.push({
          color: stroke.color,
          width: stroke.width,
          dash: stroke.dash,
          x0,
          y0,
          x1,
          y1,
          points: 2,
          whole: false,
          vertices: [
            [x0, y0],
            [x1, y1],
          ],
          style: styleKey(stroke),
        });
      }
  }
  return coalesce(out);
}

function merge(a: Draft, b: Draft): Draft | null {
  const dx = a.x1 - a.x0;
  const dy = a.y1 - a.y0;
  const len = Math.hypot(dx, dy);
  if (len < 0.05) return null;
  const ux = dx / len;
  const uy = dy / len;
  const off = (x: number, y: number) =>
    Math.abs((x - a.x0) * -uy + (y - a.y0) * ux);
  if (off(b.x0, b.y0) > 0.4 || off(b.x1, b.y1) > 0.4) return null;
  const proj = (x: number, y: number) => (x - a.x0) * ux + (y - a.y0) * uy;
  const lo = Math.min(proj(b.x0, b.y0), proj(b.x1, b.y1));
  const hi = Math.max(proj(b.x0, b.y0), proj(b.x1, b.y1));
  if (lo > len + 0.6 || hi < -0.6) return null;
  if (Math.min(hi, len) < Math.max(lo, 0) - 0.6) return null;
  const start = Math.min(0, lo);
  const end = Math.max(len, hi);
  return {
    ...a,
    x0: a.x0 + ux * start,
    y0: a.y0 + uy * start,
    x1: a.x0 + ux * end,
    y1: a.y0 + uy * end,
    points: 2,
    vertices: [
      [a.x0 + ux * start, a.y0 + uy * start],
      [a.x0 + ux * end, a.y0 + uy * end],
    ],
  };
}

function coalesce(drafts: readonly Draft[]): Draft[] {
  const whole = drafts.filter((d) => d.whole);
  const left = drafts.filter((d) => !d.whole);
  const out: Draft[] = [];
  while (left.length) {
    let cur = left.pop() as Draft;
    let grew = true;
    while (grew) {
      grew = false;
      for (let i = 0; i < left.length; i++) {
        const next = left[i] as Draft;
        if (next.color !== cur.color || next.dash !== cur.dash) continue;
        if (Math.abs(next.width - cur.width) > 0.02) continue;
        const joined = merge(cur, next);
        if (!joined) continue;
        cur = joined;
        left.splice(i, 1);
        grew = true;
        break;
      }
    }
    out.push(cur);
  }
  return [...whole, ...out];
}

function cloudOf(draft: Draft, scopes: readonly Scope[]): number {
  if (!draft.whole) return -1;
  return scopes.findIndex((scope) => {
    if (scope.kind !== 'cloud' || typeof scope.region[0] === 'number')
      return false;
    const [x, y] = (scope.region as Pt[])[0] as Pt;
    return draft.vertices.some(([vx, vy]) => Math.hypot(vx - x, vy - y) <= 1.5);
  });
}

function clip(
  draft: Draft,
  scopes: readonly Scope[],
): Array<{ scope: number; draft: Draft }> {
  const cuts = [0, 1];
  for (const scope of scopes)
    for (const t of crossings(
      scope.region,
      draft.x0,
      draft.y0,
      draft.x1,
      draft.y1,
    ))
      if (t > 0 && t < 1) cuts.push(t);
  cuts.sort((a, b) => a - b);
  const unique: number[] = [];
  for (const t of cuts)
    if (!unique.length || t - (unique[unique.length - 1] as number) > 1e-4)
      unique.push(t);
  const out: Array<{ scope: number; draft: Draft }> = [];
  const full = Math.hypot(draft.x1 - draft.x0, draft.y1 - draft.y0);
  for (let i = 0; i + 1 < unique.length; i++) {
    const t0 = unique[i] as number;
    const t1 = unique[i + 1] as number;
    if (full * (t1 - t0) < MIN_SPAN) continue;
    const [x0, y0] = at(
      { x0: draft.x0, y0: draft.y0, x1: draft.x1, y1: draft.y1 },
      t0,
    );
    const [x1, y1] = at(
      { x0: draft.x0, y0: draft.y0, x1: draft.x1, y1: draft.y1 },
      t1,
    );
    const tm = (t0 + t1) / 2;
    const x = draft.x0 + (draft.x1 - draft.x0) * tm;
    const y = draft.y0 + (draft.y1 - draft.y0) * tm;
    const inside = scopes
      .map((scope, index) => (inRegion(scope.region, x, y) ? index : -1))
      .filter((index) => index >= 0);
    const piece: Draft = {
      ...draft,
      x0,
      y0,
      x1,
      y1,
      points: 2,
      whole: false,
      vertices: [
        [x0, y0],
        [x1, y1],
      ],
    };
    if (!inside.length) out.push({ scope: -1, draft: piece });
    else for (const scope of inside) out.push({ scope, draft: piece });
  }
  return out;
}

function assign(
  draft: Draft,
  scopes: readonly Scope[],
): Array<{ scope: number; draft: Draft }> {
  const cloud = cloudOf(draft, scopes);
  if (cloud >= 0) return [{ scope: cloud, draft }];
  if (draft.whole) {
    let best = -1;
    let count = 0;
    scopes.forEach((scope, index) => {
      const n = draft.vertices.filter(([x, y]) =>
        inRegion(scope.region, x, y),
      ).length;
      if (n > count) {
        count = n;
        best = index;
      }
    });
    return [{ scope: count > 0 ? best : -1, draft }];
  }
  return clip(draft, scopes);
}

function lineOf(draft: Draft): LineChange {
  return {
    color: colorHex(draft.color),
    dash: draft.dash || 'solid',
    width_pt: Math.round(draft.width * 100) / 100,
    from: place(draft.x0, draft.y0),
    to: place(draft.x1, draft.y1),
    points: draft.points,
  };
}

function linesOf(drafts: readonly Draft[]): LineChange[] {
  return coalesce(drafts)
    .map(lineOf)
    .sort((a, b) =>
      `${a.color}|${a.from}|${a.to}`.localeCompare(
        `${b.color}|${b.from}|${b.to}`,
      ),
    );
}

function summaryOf(
  labels: readonly unknown[],
  widths: readonly unknown[],
  added: readonly unknown[],
  deleted: readonly unknown[],
  arrows: readonly unknown[],
  ink: readonly number[],
): string {
  const parts: string[] = [];
  if (labels.length) parts.push(plural(labels.length, 'label'));
  if (widths.length) parts.push(plural(widths.length, 'pipe gap'));
  if (added.length) parts.push(`${plural(added.length, 'line')} added`);
  if (deleted.length) parts.push(`${plural(deleted.length, 'line')} deleted`);
  if (arrows.length) parts.push(`${plural(arrows.length, 'arrow')} added`);
  if (ink.length)
    parts.push(`${ink.map(colorHex).join(' and ')} ink cleared from pictures`);
  return parts.join(', ') || 'none';
}

function bucket(
  labels: LabelChange[],
  widths: WidthChange[],
  added: readonly Draft[],
  deleted: readonly Draft[],
  arrows: ArrowChange[],
  ink: readonly number[] = [],
): CheckBucket {
  const addedLines = linesOf(added);
  const deletedLines = linesOf(deleted);
  labels.sort((a, b) => `${a.at}|${a.old}`.localeCompare(`${b.at}|${b.old}`));
  widths.sort((a, b) => a.at.localeCompare(b.at));
  arrows.sort((a, b) => `${a.to}|${a.from}`.localeCompare(`${b.to}|${b.from}`));
  return {
    summary: summaryOf(labels, widths, addedLines, deletedLines, arrows, ink),
    labels,
    widths,
    added: addedLines,
    deleted: deletedLines,
    arrows,
  };
}

function arrowRow(arrow: Arrow): ArrowChange {
  const size = arrowSize(arrow);
  return {
    color: colorHex(arrow.color),
    from: place(...size.from),
    to: place(...arrow.tip),
    length_pt: Math.round(size.length * 100) / 100,
    width_pt: Math.round(size.width * 100) / 100,
    filled: arrow.filled,
  };
}

function put<T>(
  scopes: Scope[],
  outside: T[],
  indexes: number[],
  value: T,
  take: (scope: Scope) => T[],
): void {
  if (!indexes.length) outside.push(value);
  else for (const index of indexes) take(scopes[index] as Scope).push(value);
}

/** Whether a deleted line is markup the edit was told to take off. */
function isMarkup(draft: Draft, ops: readonly Op[]): boolean {
  const [x, y] = draft.vertices[draft.vertices.length >> 1] as Pt;
  const [fx, fy] = draft.vertices[0] as Pt;
  return ops.some(
    (op) =>
      op.op === 'delete_markup' &&
      op.color === draft.color &&
      inRegion(op.region, (x + fx) / 2, (y + fy) / 2),
  );
}

/**
 * The check report for an edit that has already been written and read again.
 * `keepOut` adds what the named areas hold and what the new paths cross.
 */
export function editCheck(
  before: Sheet,
  after: Sheet,
  ops: readonly Op[],
  keepOut?: KeepOut,
): EditCheck {
  const scopes = scopesOf(ops);
  const outsideLabels: LabelChange[] = [];
  const outsideWidths: WidthChange[] = [];
  const outsideAdded: Draft[] = [];
  const outsideDeleted: Draft[] = [];
  const outsideArrows: ArrowChange[] = [];
  const appeared = addedArrows(before, after);
  const skipArrow = (stroke: Stroke) => strokeDrawsArrow(stroke, appeared);
  const holding = (x: number, y: number) =>
    scopes
      .map((scope, index) => (inRegion(scope.region, x, y) ? index : -1))
      .filter((index) => index >= 0);

  for (const change of labelChanges(before.labels, after.labels)) {
    const row: LabelChange = {
      old: change.old,
      new: change.new,
      at: place(...change.at),
    };
    put(
      scopes,
      outsideLabels,
      holding(...change.at),
      row,
      (scope) => scope.labels,
    );
  }
  for (const op of ops) {
    if (op.op !== 'restyle_run') continue;
    const oldGap = gapAt(before, op.at);
    const newGap = gapAt(after, op.at);
    if (oldGap === null || newGap === null || Math.abs(oldGap - newGap) <= 0.05)
      continue;
    const row: WidthChange = {
      old_gap: oldGap,
      new_gap: newGap,
      at: place(...op.at),
    };
    put(scopes, outsideWidths, holding(...op.at), row, (scope) => scope.widths);
  }
  for (const arrow of appeared) {
    put(
      scopes,
      outsideArrows,
      holding(...arrow.tip),
      arrowRow(arrow),
      (scope) => scope.arrows,
    );
  }
  const fresh = unmatched(after, before);
  const added = changedLines(fresh, before, skipArrow);
  const deleted = changedLines(unmatched(before, after), after, () => false);
  for (const draft of added)
    for (const part of assign(draft, scopes))
      if (part.scope < 0) outsideAdded.push(part.draft);
      else (scopes[part.scope] as Scope).added.push(part.draft);
  for (const draft of deleted)
    for (const part of assign(draft, scopes))
      if (part.scope < 0) outsideDeleted.push(part.draft);
      else (scopes[part.scope] as Scope).deleted.push(part.draft);

  return {
    regions: scopes.map((scope) => ({
      kind: scope.kind,
      where: scope.where,
      ...bucket(
        scope.labels,
        scope.widths,
        scope.added,
        scope.deleted,
        scope.arrows,
        scope.ink,
      ),
    })),
    outside: bucket(
      outsideLabels,
      outsideWidths,
      outsideAdded,
      outsideDeleted,
      outsideArrows,
    ),
    ...(keepOut
      ? {
          keep_out: keepOutReport(keepOut, {
            after,
            added: added.filter((draft) => cloudOf(draft, scopes) < 0),
            deleted: deleted.filter((draft) => !isMarkup(draft, ops)),
            changed: new Set([...fresh, ...unmatched(after, before, true)]),
            kept: sharedParts(fresh, before),
          }),
        }
      : {}),
  };
}
