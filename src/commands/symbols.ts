// `symbols`: groups of small strokes and fills on chosen layers, counted by
// shape, size and make-up. `render`: a picture of part of the sheet.

import { existsSync, writeFileSync } from 'node:fs';
import type { CommandInput } from '../cli/table.ts';
import {
  captionBeside,
  likeSample,
  placedLines,
  sampleOf,
  styleFamily,
} from '../drawing/key.ts';
import type { KnockoutWall } from '../drawing/knockout.ts';
import {
  aroundLevelTag,
  findLevelTags,
  isDepthLabel,
  type LevelTag,
  lineOf,
  pairsOf,
} from '../drawing/levels.ts';
import {
  BAND,
  type Box,
  colorHex,
  type Fill,
  isPale,
  KNOCKOUT,
  type Label,
  MM_PER_PT,
  type Sheet,
  type Stroke,
  styleText,
  widthKey,
} from '../drawing/model.ts';
import {
  NEAR_LABEL_MM,
  type OverlayMark,
  type Overlays,
  overlaysOf,
  overlayText,
} from '../drawing/overlays.ts';
import {
  type DrawnPicture,
  drawPicture,
  MAX_PICTURE_BYTES,
} from '../drawing/pictures.ts';
import { MAX_PNG_SIDE, renderPng } from '../drawing/png.ts';
import { PictureTooLarge, renderSvg } from '../drawing/svg.ts';
import { groupSymbols, type SymbolGroup } from '../drawing/symbols.ts';
import { AxiError, usage } from '../errors.ts';
import {
  countLine,
  type ListView,
  listOutput,
  plural,
  type Row,
  recordOutput,
} from '../output/views.ts';
import {
  areaOf,
  clipStrokes,
  deadlineOf,
  fillsOf,
  inArea,
  inBox,
  knockoutLine,
  knockoutRows,
  knockoutsOf,
  type LayerPick,
  legendConfidenceOf,
  list,
  NO_LAYER,
  openSheet,
  paperMm,
  parseBox,
  pickLayer,
  positiveInt,
  positiveNumber,
  resolvePath,
  round,
  save,
  scaleOf,
  seal,
  str,
  strokesOf,
} from './common.ts';
import {
  COMBINED_TILES,
  KIND_TILES,
  type KindTile,
  SMALLEST_KIND_MM,
  writeKindsSheet,
} from './kinds.ts';
import { legendBox, legendEntries } from './labels.ts';

/** A kind takes in odd sizes of its shape from this count. */
const BASE_MIN = 5;

/**
 * Another size of a kind's shape is an odd one of that kind, not a kind of
 * its own, while it has at most this share of the kind's count.
 */
const ODD_SHARE = 0.2;

/** A smaller odd one is at least this share of the kind on each side. */
const SMALLER_LEAST = 0.7;

/** A longer or larger odd one is at most this many times the kind's length. */
const LARGER_MOST = 3;

/** A wider odd one is at most this many times the kind's width. */
const WIDER_MOST = 1.5;

/** Sizes are rounded to half a millimetre on paper: sides this close are one. */
const SIZE_STEP = 0.5;

/** Shapes too plain to tell one symbol from another by: never a kind's base. */
const PLAIN = new Set([
  'line',
  'mark',
  'hatch',
  'polygon',
  'filled mark',
  'filled polygon',
]);

/** At most this many candidates are shown; --save writes all. */
const CANDIDATES_SHOWN = 12;

/** At most this many of the sheet's own pictures are drawn in one render. */
const MAX_DRAWN_PICTURES = 200;

/** Pictures holding this many times the detail drawn ask for a closer look. */
const COARSER = 1.25;

/** At most this many regions are listed as tiles. */
const MAX_TILES = 40;

/** The chamber kinds the head names, most named first. */
const CHAMBER_KINDS = 4;

/** Kinds whose parts differ by at most this share are one kind. */
const PARTS_ALIKE = 0.05;

interface StyleBucket {
  name: string;
  strokes: Stroke[];
  fills: Fill[];
}

/** A band's fill may sit this far outside the line read from it, in points. */
const BAND_ROUNDING = 0.5;
const BAND_CELL = 64;
/** A piece of a band is at least this many band widths long. */
const BAND_LONG = 3;
/** A piece of a band is no thicker than the band, give or take a tenth. */
const BAND_THICK = 1.1;

/**
 * A pipe drawn as a filled band is read as a line along its middle as well as
 * kept as fills. Both are pipe, not symbol: the band lines are left out, and
 * so are the fills of their colour that lie along one.
 */
function withoutBands(
  strokes: readonly Stroke[],
  fills: readonly Fill[],
): { strokes: Stroke[]; fills: Fill[] } {
  const bands = strokes.filter((s) => s.dash === BAND);
  if (!bands.length) return { strokes: [...strokes], fills: [...fills] };
  const grid = new Map<string, Array<{ band: Stroke; i: number }>>();
  for (const band of bands) {
    const p = band.pts;
    const r = band.width / 2 + BAND_ROUNDING;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const x0 = Math.min(p[i] as number, p[i + 2] as number) - r;
      const x1 = Math.max(p[i] as number, p[i + 2] as number) + r;
      const y0 = Math.min(p[i + 1] as number, p[i + 3] as number) - r;
      const y1 = Math.max(p[i + 1] as number, p[i + 3] as number) + r;
      for (
        let gx = Math.floor(x0 / BAND_CELL);
        gx <= Math.floor(x1 / BAND_CELL);
        gx++
      )
        for (
          let gy = Math.floor(y0 / BAND_CELL);
          gy <= Math.floor(y1 / BAND_CELL);
          gy++
        ) {
          const k = `${gx},${gy}`;
          const list = grid.get(k);
          if (list) list.push({ band, i });
          else grid.set(k, [{ band, i }]);
        }
    }
  }
  // A piece of the band lies along it: its middle on the line, its box
  // within the line's, and it is long and no thicker than the band.
  const along = (f: Fill): boolean => {
    const cx = (f.x0 + f.x1) / 2;
    const cy = (f.y0 + f.y1) / 2;
    const diagonal = Math.hypot(f.x1 - f.x0, f.y1 - f.y0);
    const list =
      grid.get(`${Math.floor(cx / BAND_CELL)},${Math.floor(cy / BAND_CELL)}`) ??
      [];
    return list.some(({ band, i }) => {
      if (band.color !== f.color || band.layer !== f.layer) return false;
      if (diagonal < BAND_LONG * band.width) return false;
      if (f.area > BAND_THICK * diagonal * band.width) return false;
      const ax = band.pts[i] as number;
      const ay = band.pts[i + 1] as number;
      const bx = band.pts[i + 2] as number;
      const by = band.pts[i + 3] as number;
      const r = band.width / 2 + BAND_ROUNDING;
      return (
        f.x0 >= Math.min(ax, bx) - r &&
        f.x1 <= Math.max(ax, bx) + r &&
        f.y0 >= Math.min(ay, by) - r &&
        f.y1 <= Math.max(ay, by) + r &&
        distToSegment(cx, cy, ax, ay, bx, by) <= r
      );
    });
  };
  return {
    strokes: strokes.filter((s) => s.dash !== BAND),
    fills: fills.filter((f) => !along(f)),
  };
}

function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Shapes that are no outline, so never a chamber a depth label names. */
const NOT_OUTLINE = new Set(['line', 'mark', 'hatch', 'cross', 'star']);

/**
 * The groups that are the box or mask round a level tag's text, found
 * through a grid of the tags.
 */
function levelMarks(
  groups: ReadonlyArray<{ g: SymbolGroup }>,
  tags: readonly LevelTag[],
): Set<SymbolGroup> {
  const out = new Set<SymbolGroup>();
  if (!tags.length) return out;
  const cell = 64;
  const grid = new Map<string, LevelTag[]>();
  for (const t of tags) {
    const k = `${Math.floor((t.box.x0 + t.box.x1) / 2 / cell)},${Math.floor((t.box.y0 + t.box.y1) / 2 / cell)}`;
    const list = grid.get(k);
    if (list) list.push(t);
    else grid.set(k, [t]);
  }
  for (const { g } of groups) {
    const gx = Math.floor((g.x0 + g.x1) / 2 / cell);
    const gy = Math.floor((g.y0 + g.y1) / 2 / cell);
    search: for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const t of grid.get(`${gx + dx},${gy + dy}`) ?? [])
          if (aroundLevelTag(g, t)) {
            out.add(g);
            break search;
          }
  }
  return out;
}

/** A leader from a depth label to its chamber is at most this long on paper, in mm. */
const DEPTH_LEADER_MM = 40;
/** A leader starts this close to its label's box, in lines of its text. */
const LEADER_NEAR = 0.6;
/** A leader ends at least this far from its label on paper, in mm: a frame is not one. */
const LEADER_AWAY_MM = 3;
/**
 * A leader's end lies this close to the outline it points at, on paper, in
 * mm, or within a line of its label's text when that is more: a leader may
 * stop short.
 */
const LEADER_ON_MM = 1;

/**
 * Each depth label (H=) names a chamber or a pit: the outline at the far end
 * of a leader line drawn from it, or else the nearest outline at least as
 * tall as its text within `reach` points. A mask behind text and a shape
 * that is no outline are never named. Where a filled outline and a ring lie
 * on one place, the filled one is named. Two labels on one outline give it
 * the nearer.
 */
export function depthsOf(
  groups: ReadonlyArray<{ g: SymbolGroup }>,
  labels: readonly Label[],
  strokes: readonly Stroke[],
  reach: number,
): Map<SymbolGroup, { text: string; gap: number }> {
  const out = new Map<SymbolGroup, { text: string; gap: number }>();
  if (!labels.length) return out;
  const longest = paperMm(DEPTH_LEADER_MM);
  const cell = Math.max(64, reach * 2);
  const grid = new Map<string, SymbolGroup[]>();
  for (const { g } of groups) {
    if (g.mask || NOT_OUTLINE.has(g.shape)) continue;
    for (let gx = Math.floor(g.x0 / cell); gx <= Math.floor(g.x1 / cell); gx++)
      for (
        let gy = Math.floor(g.y0 / cell);
        gy <= Math.floor(g.y1 / cell);
        gy++
      ) {
        const k = `${gx},${gy}`;
        const list = grid.get(k);
        if (list) list.push(g);
        else grid.set(k, [g]);
      }
  }
  const near = (x: number, y: number, pad: number): SymbolGroup[] => {
    const seen = new Set<SymbolGroup>();
    const span = Math.ceil(pad / cell);
    const gx = Math.floor(x / cell);
    const gy = Math.floor(y / cell);
    for (let dx = -span - 1; dx <= span + 1; dx++)
      for (let dy = -span - 1; dy <= span + 1; dy++)
        for (const g of grid.get(`${gx + dx},${gy + dy}`) ?? []) seen.add(g);
    return [...seen];
  };
  const gapTo = (g: SymbolGroup, b: Box) =>
    Math.max(g.x0 - b.x1, b.x0 - g.x1, g.y0 - b.y1, b.y0 - g.y1, 0);
  /**
   * The best of the outlines within `limit` of a box: nearest, filled first
   * on a tie. An outline that crosses the label is a wall or a frame, not its
   * chamber; one that holds the whole label, as a pit does, may be.
   */
  const pick = (b: Box, line: number, limit: number, label: Label) => {
    let best: SymbolGroup | null = null;
    let bestGap = Infinity;
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    for (const g of near(cx, cy, limit + (b.x1 - b.x0))) {
      if (g.short < line || g.long > line * CHAMBER_LINES) continue;
      if (gapTo(g, label) <= 0 && !holds(g, label, b !== label)) continue;
      const gap = gapTo(g, b);
      if (gap > limit) continue;
      const same = Math.max(ROUNDING_PT, line * SAME_PLACE);
      const tie = Math.abs(gap - bestGap) <= same;
      if (
        gap < bestGap - same ||
        (tie && best !== null && filledFirst(g, best) < 0)
      ) {
        best = g;
        bestGap = gap;
      }
    }
    return best ? { g: best, gap: bestGap } : null;
  };
  // Straight strokes as long as a leader, by the cells their ends are in.
  const ends = new Map<string, Array<[number, number, number, number]>>();
  const away = paperMm(LEADER_AWAY_MM);
  for (const stroke of strokes) {
    if (stroke.dash === BAND) continue;
    const p = stroke.pts;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const x0 = p[k] as number;
      const y0 = p[k + 1] as number;
      const x1 = p[k + 2] as number;
      const y1 = p[k + 3] as number;
      const length = Math.hypot(x1 - x0, y1 - y0);
      if (length < away || length > longest) continue;
      for (const [ax, ay, bx, by] of [
        [x0, y0, x1, y1],
        [x1, y1, x0, y0],
      ] as Array<[number, number, number, number]>) {
        const key = `${Math.floor(ax / cell)},${Math.floor(ay / cell)}`;
        const list = ends.get(key);
        if (list) list.push([ax, ay, bx, by]);
        else ends.set(key, [[ax, ay, bx, by]]);
      }
    }
  }
  const on = paperMm(LEADER_ON_MM);
  for (const label of labels) {
    const line = lineOf(label);
    const start = Math.max(2, line * LEADER_NEAR);
    // A label written inside a pit names that pit: the smallest outline that
    // holds it whole.
    let found: { g: SymbolGroup; gap: number } | null = null;
    for (const g of near(
      (label.x0 + label.x1) / 2,
      (label.y0 + label.y1) / 2,
      label.x1 - label.x0,
    )) {
      if (g.short < line || g.long > line * CHAMBER_LINES) continue;
      if (!holds(g, label, false)) continue;
      if (!found || g.long * g.short < found.g.long * found.g.short)
        found = { g, gap: 0 };
    }
    const gx0 = Math.floor((label.x0 - start) / cell);
    const gx1 = Math.floor((label.x1 + start) / cell);
    const gy0 = Math.floor((label.y0 - start) / cell);
    const gy1 = Math.floor((label.y1 + start) / cell);
    for (let gx = gx0; gx <= gx1 && !found; gx++)
      for (let gy = gy0; gy <= gy1; gy++)
        for (const [ax, ay, bx, by] of ends.get(`${gx},${gy}`) ?? []) {
          if (
            ax < label.x0 - start ||
            ax > label.x1 + start ||
            ay < label.y0 - start ||
            ay > label.y1 + start
          )
            continue;
          if (
            bx >= label.x0 - away &&
            bx <= label.x1 + away &&
            by >= label.y0 - away &&
            by <= label.y1 + away
          )
            continue;
          const hit = pick(
            { x0: bx, y0: by, x1: bx, y1: by },
            line,
            Math.max(on, line),
            label,
          );
          if (hit && (!found || hit.gap < found.gap)) found = hit;
        }
    found ??= pick(label, line, reach, label);
    if (!found) continue;
    const had = out.get(found.g);
    if (!had || had.gap > found.gap)
      out.set(found.g, { text: label.text.trim(), gap: found.gap });
  }
  return out;
}

/**
 * A chamber or a pit is at most this many lines of its depth label's text
 * across: a larger outline round the label is a room.
 */
const CHAMBER_LINES = 12;

/** An outline holds a whole label; a leader never points into its own label's outline. */
const holds = (g: Box, label: Box, leader: boolean): boolean =>
  !leader &&
  g.x0 <= label.x0 &&
  g.y0 <= label.y0 &&
  g.x1 >= label.x1 &&
  g.y1 >= label.y1;

/**
 * Outlines this share of a line of text nearer than each other are as near:
 * a ring drawn round a filled disc is a stroke's width further out.
 */
const SAME_PLACE = 0.2;

/** Points within this of each other are one place, as a plot rounds them. */
const ROUNDING_PT = 0.5;

/** A filled outline before a ring drawn on it, then the larger. */
const filledFirst = (a: SymbolGroup, b: SymbolGroup): number =>
  Number(b.shape.startsWith('filled')) - Number(a.shape.startsWith('filled')) ||
  b.long * b.short - a.long * a.short;

/**
 * A part whose centre lies within this share of a larger part's half-width,
 * in another style of the same layer, is drawn in it.
 */
const COMBINE_INSIDE = 0.6;

/**
 * A combined kind is listed when drawn at least this many times. A symbol
 * drawn once in several styles is no count to make, and its parts are in
 * the style rows; on a plan, most such one-offs are a part of one style
 * that happens to lie in a larger thing of another.
 */
const COMBINED_LEAST = 2;

/** At most this many combined kinds are shown unless --full; --save writes all. */
const COMBINED_SHOWN = 8;

/**
 * What `combined` and `near_labels` may add to the answer, the most wanted
 * first. They take only the room the style rows leave, so those are as they
 * would be without them, and the labels never take a combined row's room:
 * for each number of combined rows, from as many as may be shown (every one
 * under --full) down to none, first with the labels beside every kind, then
 * on combined alone, then with a line saying how to get them, then without.
 * Combined with no row ends with a line saying how to get it.
 */
function spareChoices(o: {
  combined: readonly Combined[];
  /** The combined table's head line, with `n` of its rows printed. */
  line: (shown: number) => string;
  /** The near_labels head line, or null when no kind has a label beside it. */
  near: string | null;
  rowsNear: boolean;
  combinedNear: boolean;
  /** The columns of the rows and of combined, without near_labels. */
  columns: { rows: readonly string[]; combined: readonly string[] };
  full: boolean;
}): NonNullable<ListView['spare']> {
  const leftOut = (what: string) =>
    o.full
      ? `${what} left out: past the --full limit; --save writes it`
      : `${what} left out to fit; --save writes it`;
  const withNear = (columns: readonly string[]) => {
    const at = columns.indexOf('first_at');
    return [...columns.slice(0, at), 'near_labels', ...columns.slice(at)];
  };
  /** Which lists print near_labels, and the head line it has. */
  interface Near {
    rows: boolean;
    combined: boolean;
    note: string | null;
  }
  /** The ways to print near_labels with `shown` combined rows. */
  const nearWays = (shown: number): Near[] =>
    o.near
      ? [
          ...(o.rowsNear || (shown && o.combinedNear)
            ? [
                {
                  rows: o.rowsNear,
                  combined: shown > 0 && o.combinedNear,
                  note: o.near,
                },
              ]
            : []),
          ...(o.rowsNear && shown && o.combinedNear
            ? [{ rows: false, combined: true, note: o.near }]
            : []),
          { rows: false, combined: false, note: leftOut('near_labels') },
          { rows: false, combined: false, note: null },
        ]
      : [{ rows: false, combined: false, note: null }];
  const printed: Row[] = o.combined.map(({ places: _, ...row }) =>
    printedOverlays(row),
  );
  const most = o.full
    ? o.combined.length
    : Math.min(o.combined.length, COMBINED_SHOWN);
  const counts = o.full
    ? [most, 0]
    : Array.from({ length: most + 1 }, (_, i) => most - i);
  const choice = (n: Near, shown: number) => ({
    head: {
      ...(o.combined.length
        ? { combined_note: shown ? o.line(shown) : leftOut('combined') }
        : {}),
      ...(n.note ? { near_labels: n.note } : {}),
    },
    ...(shown ? { tables: { combined: printed.slice(0, shown) } } : {}),
    columns: {
      symbols: n.rows ? withNear(o.columns.rows) : o.columns.rows,
      combined: n.combined ? withNear(o.columns.combined) : o.columns.combined,
    },
  });
  if (!o.combined.length)
    return o.near
      ? nearWays(0)
          .slice(0, -1)
          .map((n) => choice(n, 0))
      : [];
  return counts.flatMap((shown) =>
    nearWays(shown).map((n) => choice(n, shown)),
  );
}

/** Parts of combined symbols are looked up through a grid of this cell, in points. */
const COMBINE_CELL = 64;

/** A symbol of one style, with the layer it was picked from. */
interface Found {
  /** The style's name, as `--layer` takes it. */
  layer: string;
  /** The drawing layer containing the style. */
  of: number;
  g: SymbolGroup;
}

interface Combined {
  shape: string;
  size: string;
  parts: string;
  count: number;
  first_at: string;
  layer: string;
  /** The labels beside its symbols, when any: see nearLabels. */
  near_labels?: string;
  overlays?: Overlays;
  places: Array<{ x: number; y: number }>;
}

const printedOverlays = (row: Row): Row =>
  row.overlays
    ? { ...row, overlays: overlayText(row.overlays as Overlays) }
    : row;

/**
 * One symbol drawn in several line styles of one layer, such as a disc in a
 * ring or a disc with rays, is a part in each style's row. A part whose
 * centre lies inside a larger part of another style of the same layer is
 * drawn in it: the parts are one symbol, listed once by what it is made of.
 * Each style gives a symbol one part at most, and a symbol needs two
 * different shapes: one shape drawn twice in two near styles is linework.
 */
function combinedOf(
  counted: readonly Found[],
  sizeText: (w: number, h: number) => string,
  /** Each kind's largest part's longer side on paper, in mm, for its tile. */
  sides: Map<Combined, number>,
  /**
   * Each kind's symbols, each as its parts' places in `counted`, the
   * outermost first: the labels beside a symbol go to it, not its parts.
   */
  members: Map<Combined, number[][]>,
): Combined[] {
  interface Part {
    at: number;
    layer: string;
    of: number;
    shape: string;
    w: number;
    h: number;
    x: number;
    y: number;
    r: number;
  }
  const parts: Part[] = counted.map(({ layer, of, g }, at) => ({
    at,
    layer,
    of,
    shape: g.shape,
    w: Math.round(g.long * MM_PER_PT * 2) / 2,
    h: Math.round(g.short * MM_PER_PT * 2) / 2,
    x: (g.x0 + g.x1) / 2,
    y: (g.y0 + g.y1) / 2,
    r: Math.max(g.x1 - g.x0, g.y1 - g.y0) / 2,
  }));
  // The largest first, so a part is only ever drawn in a larger one; among
  // the symbols it lies in, it joins the one found first.
  const bySize = [...parts].sort((a, b) => b.r - a.r || a.at - b.at);
  const symbols: Part[][] = [];
  const grid = new Map<string, number[]>();
  const cellOf = (v: number) => Math.floor(v / COMBINE_CELL);
  for (const part of bySize) {
    const near = grid.get(`${cellOf(part.x)},${cellOf(part.y)}`) ?? [];
    const into = near
      .map((i) => symbols[i] as Part[])
      .find((symbol) => {
        const outer = symbol[0] as Part;
        return (
          outer.of === part.of &&
          Math.hypot(part.x - outer.x, part.y - outer.y) <=
            outer.r * COMBINE_INSIDE &&
          !symbol.some((p) => p.layer === part.layer)
        );
      });
    if (into) {
      into.push(part);
      continue;
    }
    const index = symbols.length;
    symbols.push([part]);
    const reach = part.r * COMBINE_INSIDE;
    for (let gx = cellOf(part.x - reach); gx <= cellOf(part.x + reach); gx++)
      for (
        let gy = cellOf(part.y - reach);
        gy <= cellOf(part.y + reach);
        gy++
      ) {
        const key = `${gx},${gy}`;
        const list = grid.get(key);
        if (list) list.push(index);
        else grid.set(key, [index]);
      }
  }
  const kinds = new Map<string, Combined>();
  // In drawing order, so first_at is the first one drawn, as in the style rows.
  const made = symbols
    .filter((s) => s.length > 1 && new Set(s.map((p) => p.shape)).size > 1)
    .sort((a, b) => (a[0] as Part).at - (b[0] as Part).at);
  for (const symbol of made) {
    const outer = symbol[0] as Part;
    const sorted = [...symbol].sort(
      (a, b) =>
        b.w - a.w ||
        b.h - a.h ||
        a.shape.localeCompare(b.shape) ||
        a.layer.localeCompare(b.layer),
    );
    const key = sorted
      .map((p) => `${p.shape}|${p.w}|${p.h}|${p.layer}`)
      .join(' + ');
    const place = { x: Math.round(outer.x), y: Math.round(outer.y) };
    const at = symbol.map((p) => p.at);
    const kind = kinds.get(key);
    if (kind) {
      kind.count++;
      kind.places.push(place);
      members.get(kind)?.push(at);
      continue;
    }
    const largest = sorted[0] as Part;
    const row: Combined = {
      shape: sorted.map((p) => p.shape).join(' + '),
      size: sizeText(largest.w, largest.h),
      parts: sorted.map((p) => `${p.shape} ${sizeText(p.w, p.h)}`).join(' + '),
      count: 1,
      first_at: `${place.x},${place.y}`,
      layer: sorted.map((p) => p.layer).join(' + '),
      places: [place],
    };
    kinds.set(key, row);
    sides.set(row, largest.w);
    members.set(row, [at]);
  }
  return [...kinds.values()]
    .filter((k) => k.count >= COMBINED_LEAST)
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.shape.localeCompare(b.shape) ||
        a.size.localeCompare(b.size),
    );
}

/** Length limit for the short remarks reported beside symbols. */
const NEAR_LABEL_CHARS = 24;

/** At most this many of a kind's label texts are named, the most frequent first. */
const NEAR_LABEL_TEXTS = 3;

/** A symbol a label may sit beside, and the row it counts in. */
interface Spot {
  row: number;
  x: number;
  y: number;
}

/**
 * The labels beside each row's symbols, as "K=8.0 ×5; K=5.6 ×2 (on 7 of
 * 9)": each short label goes to the one symbol nearest it within
 * NEAR_LABEL_MM, so the remarks can be read without a picture. `counts` are the rows' counts; a row with no label is "".
 */
function nearLabels(
  labels: readonly Label[],
  spots: readonly Spot[],
  counts: readonly number[],
): string[] {
  const reach = paperMm(NEAR_LABEL_MM);
  const cellOf = (v: number) => Math.floor(v / reach);
  const grid = new Map<string, number[]>();
  spots.forEach((spot, i) => {
    const key = `${cellOf(spot.x)},${cellOf(spot.y)}`;
    const list = grid.get(key);
    if (list) list.push(i);
    else grid.set(key, [i]);
  });
  const texts = counts.map(() => new Map<string, number>());
  const named = counts.map(() => new Set<number>());
  for (const label of labels) {
    const text = label.text.trim().replace(/\s+/g, ' ');
    if (!text || text.length > NEAR_LABEL_CHARS) continue;
    // From the label's box: a label written beside a symbol has its centre
    // a half-label off.
    const gap = (s: Spot) =>
      Math.hypot(
        Math.max(label.x0 - s.x, 0, s.x - label.x1),
        Math.max(label.y0 - s.y, 0, s.y - label.y1),
      );
    let best = -1;
    let bestGap = Infinity;
    for (
      let gx = cellOf(label.x0 - reach);
      gx <= cellOf(label.x1 + reach);
      gx++
    )
      for (
        let gy = cellOf(label.y0 - reach);
        gy <= cellOf(label.y1 + reach);
        gy++
      )
        for (const i of grid.get(`${gx},${gy}`) ?? []) {
          const d = gap(spots[i] as Spot);
          // Symbols as near as a plot rounds are as near: the first listed.
          if (
            d < bestGap - ROUNDING_PT ||
            (d <= bestGap + ROUNDING_PT && i < best)
          ) {
            best = i;
            bestGap = Math.min(d, bestGap);
          }
        }
    if (best < 0 || bestGap > reach) continue;
    const row = (spots[best] as Spot).row;
    const tally = texts[row] as Map<string, number>;
    tally.set(text, (tally.get(text) ?? 0) + 1);
    named[row]?.add(best);
  }
  return texts.map((tally, row) => {
    if (!tally.size) return '';
    const top = [...tally.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, NEAR_LABEL_TEXTS);
    const more = tally.size - top.length;
    return `${top.map(([text, n]) => `${text} ×${n}`).join('; ')}${more ? `; ${more} more` : ''} (on ${named[row]?.size ?? 0} of ${counts[row]})`;
  });
}

/** Every layer, including ink on no layer, for `--by style` with no `--layer`. */
function allPicks(sheet: Sheet): LayerPick[] {
  const picks: LayerPick[] = sheet.layers.map((layer, index) => ({
    layer: index,
    name: layer.name,
    color: null,
    width: null,
    dash: null,
  }));
  if (
    sheet.strokes.some((stroke) => stroke.layer < 0) ||
    sheet.fills.some((fill) => fill.layer < 0)
  )
    picks.push({
      layer: -1,
      name: NO_LAYER,
      color: null,
      width: null,
      dash: null,
    });
  return picks;
}

/**
 * One bucket per line style. Fills of a colour join that colour's only stroke
 * style; with several stroke styles they are counted on their own.
 */
function styleBuckets(
  pick: LayerPick,
  strokes: Stroke[],
  fills: Fill[],
): StyleBucket[] {
  const byKey = new Map<string, StyleBucket>();
  for (const stroke of strokes) {
    const key = `${stroke.color}|${widthKey(stroke.width)}|${stroke.dash}`;
    const bucket = byKey.get(key);
    if (bucket) bucket.strokes.push(stroke);
    else
      byKey.set(key, {
        name: `${pick.name}@${colorHex(stroke.color)} ${styleText(stroke)}`,
        strokes: [stroke],
        fills: [],
      });
  }
  const byColor = new Map<number, StyleBucket[]>();
  for (const bucket of byKey.values()) {
    const color = bucket.strokes[0]?.color;
    if (color === undefined) continue;
    const list = byColor.get(color);
    if (list) list.push(bucket);
    else byColor.set(color, [bucket]);
  }
  for (const fill of fills) {
    const list = byColor.get(fill.color);
    if (list?.length === 1) {
      list[0]?.fills.push(fill);
      continue;
    }
    const key = `fill|${fill.color}`;
    const bucket = byKey.get(key);
    if (bucket) bucket.fills.push(fill);
    else
      byKey.set(key, {
        name: `${pick.name}@${colorHex(fill.color)}`,
        strokes: [],
        fills: [fill],
      });
  }
  return [...byKey.values()];
}

/** Summary reads the original parts so it can apply its own legend and view boxes. */
export const symbolParts = (input: CommandInput): string =>
  symbols(input, true);

export function symbols(input: CommandInput, keepParts = false): string {
  // The kinds sheet is checked before the sheet is read.
  const forBill = input.values['for-bill'] === true;
  if (forBill && !input.values.save) throw usage('--for-bill needs --save.');
  const kindsFlag = str(input.values, 'kinds-out');
  const keyFlag = str(input.values, 'key');
  if (kindsFlag !== undefined && !/\.png$/i.test(kindsFlag))
    throw usage('--kinds-out must end in .png.');
  const key = keyFlag === undefined ? null : parseBox(keyFlag, 'key');
  if (key && Object.values(key).some((v) => Math.abs(v) > 1e9))
    throw usage(
      '--key coordinates must be within a billion points of the page origin.',
    );
  const kindsPath =
    kindsFlag === undefined ? null : resolvePath(input.io, kindsFlag);
  const opened = openSheet(input);
  const { sheet, name } = opened;
  const by = str(input.values, 'by')?.toLowerCase();
  if (by !== undefined && by !== 'style')
    throw usage('--by takes style, to list shape kinds in every line style.');
  const byStyle = by === 'style';
  const specs = list(input.values, 'layer');
  if (!specs.length && !byStyle)
    throw usage(
      'Name the layers to look at with --layer <layer>, or pass --by style to list every line style. Run `drawing-axi layers <file.pdf>` for the names.',
    );
  const picks = specs.length
    ? specs.map((s) => pickLayer(sheet, s))
    : allPicks(sheet);
  const joinMm = positiveNumber(input.values, 'join', 1.5, 50);
  const maxMm = positiveNumber(input.values, 'max-piece', 30, 2000);
  const symbolMm = positiveNumber(input.values, 'max-symbol', 20, 2000);
  // In a split, a straight piece longer than two joins is a line.
  const lineMm = joinMm * 2;
  const reachMm = positiveNumber(input.values, 'depth-reach', 5, 100);
  const attachedTimes = positiveNumber(input.values, 'attached', 2, 10);
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const area = areaOf(input.values);
  let ptPerM: number | null = null;
  try {
    ptPerM = scaleOf(input.values, sheet).ptPerM;
  } catch (error) {
    if (!(error instanceof AxiError) || error.code !== 'scale_unknown')
      throw error;
  }
  // Group each layer first, then compare the centres across layers.
  const sizeText = (w: number, h: number): string =>
    ptPerM === null
      ? `${w} x ${h} mm on paper`
      : `${round(w / MM_PER_PT / ptPerM, 2)} x ${round(h / MM_PER_PT / ptPerM, 2)} m`;
  const kinds = new Map<
    string,
    {
      layer: string;
      shape: string;
      w: number;
      h: number;
      parts: number;
      count: number;
      depth: number;
      attached: number;
      x: number;
      y: number;
      /** The first place outside the key, for the kinds sheet. */
      plan: { x: number; y: number } | null;
      /** Its symbols' places in `counted`. */
      at: number[];
    }
  >();
  const inKey = (x: number, y: number): boolean =>
    key !== null && x >= key.x0 && x <= key.x1 && y >= key.y0 && y <= key.y1;
  const places: Row[] = [];
  const found: Found[] = [];
  // Knock-out walls (a filled shape with a pale one over its inside) are
  // walls, not symbols: their fills are left out, and said so.
  const knockouts = knockoutsOf(sheet, ptPerM, area);
  const wallFills = new Set<Fill>();
  for (const w of knockouts)
    for (const i of w.fills) wallFills.add(sheet.fills[i] as Fill);
  const leftWalls = new Set<KnockoutWall>();
  for (const pick of picks) {
    const picked = fillsOf(sheet, pick).filter((f) =>
      inArea(area, (f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2),
    );
    if (knockouts.length) {
      const taken = new Set(picked);
      for (const w of knockouts)
        if (taken.has(sheet.fills[w.fills[0] as number] as Fill))
          leftWalls.add(w);
    }
    const { strokes, fills } = withoutBands(
      clipStrokes(strokesOf(sheet, pick), area),
      picked.filter((f) => !wallFills.has(f)),
    );
    const buckets = byStyle
      ? styleBuckets(pick, strokes, fills)
      : [{ name: pick.name, strokes, fills }];
    for (const bucket of buckets) {
      const groups = groupSymbols(bucket.strokes, bucket.fills, {
        join: paperMm(joinMm),
        maxPiece: paperMm(maxMm),
        maxSymbol: paperMm(symbolMm),
        line: paperMm(lineMm),
      });
      for (const g of groups)
        found.push({ layer: bucket.name, of: pick.layer, g });
    }
  }
  // Labels in the area: level tags (T.L. over I.L.) give pipe levels, and the
  // box or mask round one is no symbol. A depth label (H=) names its chamber.
  const labelsIn = sheet.labels.filter((l) =>
    inArea(area, (l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2),
  );
  const levelTags = findLevelTags(labelsIn);
  const levels = levelMarks(found, levelTags);
  const parts = found.filter(({ g }) => !levels.has(g));
  const marks = parts.map((part): OverlayMark & { part: Found } => ({
    part,
    layer: part.of,
    style: part.layer,
    shape: part.g.shape,
    size: Math.round(part.g.long * MM_PER_PT * 2) / 2,
    x: (part.g.x0 + part.g.x1) / 2,
    y: (part.g.y0 + part.g.y1) / 2,
    sizePt: part.g.long,
  }));
  const keyMarks = (box: Box) => marks.filter((m) => inBox(box, m.x, m.y));
  let overlay = overlaysOf(marks, () => (key ? keyMarks(key) : []));
  if (overlay.size && !key && !keepParts) {
    const entries = legendEntries({ ...input, values: {} }, sheet);
    if (entries.length && legendConfidenceOf(sheet, entries).confirmed) {
      const [x0, y0, x1, y1] = legendBox(entries);
      overlay = overlaysOf(marks, () => keyMarks({ x0, y0, x1, y1 }));
    }
  }
  const overlaid = new Set([...overlay.values()].flat().map((m) => m.part));
  const overlays = new Map(
    [...overlay].map(([owner, copies]) => [
      owner.part,
      {
        count: copies.length,
        layers: [
          ...new Set(
            copies.map((m) => sheet.layers[m.layer]?.name ?? NO_LAYER),
          ),
        ].sort(),
      },
    ]),
  );
  const counted = parts.filter((m) => !overlaid.has(m));
  const overlaysAt = (locations: Iterable<number>): Overlays | undefined => {
    let count = 0;
    const layers = new Set<string>();
    for (const at of locations) {
      const mark = counted[at];
      const own = mark && overlays.get(mark);
      if (!own) continue;
      count += own.count;
      for (const layer of own.layers) layers.add(layer);
    }
    return count ? { count, layers: [...layers].sort() } : undefined;
  };
  const totalOverlays = overlaid.size;
  const depthLabels = labelsIn.filter((l) => isDepthLabel(l.text));
  const depths = depthsOf(
    counted,
    depthLabels,
    clipStrokes(sheet.strokes, area),
    paperMm(reachMm),
  );
  const total = counted.length;
  const combinedSides = new Map<Combined, number>();
  const combinedMembers = new Map<Combined, number[][]>();
  const combinedRows = byStyle
    ? combinedOf(counted, sizeText, combinedSides, combinedMembers)
    : [];
  const combinedCount = combinedRows.reduce((n, c) => n + c.count, 0);
  for (const [at, part] of counted.entries()) {
    const { layer, g } = part;
    const depth = depths.get(g)?.text;
    // A turn is the same kind: the sides of the smallest box round the
    // symbol at any turn, the longer named first, and the shape name does
    // not change. The shape keeps a circle, a crossed circle, a hatched
    // circle and a square of one size apart.
    const w = Math.round(g.long * MM_PER_PT * 2) / 2;
    const h = Math.round(g.short * MM_PER_PT * 2) / 2;
    const x = (g.x0 + g.x1) / 2;
    const y = (g.y0 + g.y1) / 2;
    places.push({
      layer,
      shape: g.shape,
      size: sizeText(w, h),
      parts: g.parts,
      x: Math.round(x),
      y: Math.round(y),
      ...(depth === undefined ? {} : { depth }),
      ...(overlays.has(part) ? { overlays: overlays.get(part) } : {}),
    });
    const kindKey = `${layer}|${w}|${h}|${g.parts}|${g.shape}`;
    const plan = inKey(x, y) ? null : { x, y };
    const k = kinds.get(kindKey);
    if (k) {
      k.count++;
      if (depth !== undefined) k.depth++;
      k.plan ??= plan;
      k.at.push(at);
    } else
      kinds.set(kindKey, {
        layer,
        shape: g.shape,
        w,
        h,
        parts: g.parts,
        count: 1,
        depth: depth === undefined ? 0 : 1,
        attached: 0,
        x,
        y,
        plan,
        at: [at],
      });
  }
  // A symbol of many parts may gain or lose a stray piece where it touches a
  // line: kinds of one shape and size whose parts differ by a few in a
  // hundred are one kind, counted under the most frequent.
  const merged: Array<typeof kinds extends Map<string, infer K> ? K : never> =
    [];
  for (const k of [...kinds.values()].sort(
    (a, b) => b.count - a.count || b.parts - a.parts,
  )) {
    const into = merged.find(
      (m) =>
        m.layer === k.layer &&
        m.shape === k.shape &&
        m.w === k.w &&
        m.h === k.h &&
        Math.abs(m.parts - k.parts) <= m.parts * PARTS_ALIKE,
    );
    if (into) {
      into.count += k.count;
      into.depth += k.depth;
      into.plan ??= k.plan;
      into.at.push(...k.at);
    } else merged.push({ ...k, at: [...k.at] });
  }
  // A symbol with a tag, a leader or a fitting set against it is a group of
  // its kind's shape, as wide and somewhat longer: counted in that kind. A
  // few of the shape in the same size are that kind drawn with stray pieces,
  // and are counted in too. A few smaller ones, partly hidden, or larger
  // ones are candidates to look at, never counted in.
  type Kind = (typeof merged)[number];
  /** How a kind relates to a base of its shape, or null when it does not. */
  const oddOf = (k: Kind, base: Kind): string | null => {
    if (
      base.layer !== k.layer ||
      base.shape !== k.shape ||
      k.count > base.count * ODD_SHARE
    )
      return null;
    if (k.w === base.w && k.h === base.h) return 'same';
    const asWide = Math.abs(k.h - base.h) <= SIZE_STEP;
    if (asWide && k.w > base.w && k.w <= base.w * LARGER_MOST)
      return k.w <= base.w * attachedTimes + 1e-9
        ? 'yes, attached'
        : 'no, longer';
    if (
      k.w <= base.w &&
      k.h <= base.h &&
      k.w >= base.w * SMALLER_LEAST &&
      k.h >= base.h * SMALLER_LEAST
    )
      return 'no, smaller';
    if (
      k.h > base.h &&
      k.h <= base.h * WIDER_MOST &&
      k.w >= base.w &&
      k.w <= base.w * LARGER_MOST
    )
      return 'no, larger';
    return null;
  };
  // The most frequent first: a kind an earlier base takes in is no base.
  const bases: Kind[] = [];
  const odd = new Map<Kind, { base: Kind; counted: string }>();
  for (const k of [...merged].sort((a, b) => b.count - a.count)) {
    let found: { base: Kind; counted: string } | null = null;
    for (const base of bases) {
      const counted = oddOf(k, base);
      if (counted) {
        found = { base, counted };
        break;
      }
    }
    if (found) odd.set(k, found);
    else if (k.count >= BASE_MIN && !PLAIN.has(k.shape)) bases.push(k);
  }
  const absorbed = new Set<Kind>();
  /** Candidates of one base, shape, size and verdict, as one row. */
  const grouped = new Map<
    string,
    { k: Kind; base: Kind; counted: string; count: number }
  >();
  for (const [k, { base, counted }] of odd) {
    if (counted === 'same' || counted === 'yes, attached') {
      base.count += k.count;
      base.depth += k.depth;
      if (counted !== 'same') base.attached += k.count;
      base.at.push(...k.at);
      absorbed.add(k);
    }
    if (counted === 'same') continue;
    const key = `${bases.indexOf(base)}|${k.w}|${k.h}|${counted}`;
    const had = grouped.get(key);
    if (had) had.count += k.count;
    else grouped.set(key, { k, base, counted, count: k.count });
  }
  const candidates = [...grouped.values()];
  const attachedCount = bases.reduce((n, b) => n + b.attached, 0);
  const kept = merged.filter((k) => !absorbed.has(k));
  const rows: Row[] = kept
    .sort(
      (a, b) =>
        b.count - a.count ||
        b.parts - a.parts ||
        a.shape.localeCompare(b.shape),
    )
    .map((k) => ({
      shape: k.shape,
      size: sizeText(k.w, k.h),
      parts: k.parts,
      count: k.count,
      ...(attachedCount ? { attached: k.attached } : {}),
      ...(depths.size ? { with_depth: k.depth } : {}),
      first_at: `${Math.round(k.x)},${Math.round(k.y)}`,
      layer: k.layer,
    }));
  rows.forEach((row, i) => {
    const own = overlaysAt(kept[i]?.at ?? []);
    if (own) row.overlays = own;
  });
  for (const row of combinedRows) {
    const own = overlaysAt((combinedMembers.get(row) ?? []).flat());
    if (own) row.overlays = own;
  }
  // The remarks beside each kind. A symbol drawn in several
  // styles takes the labels beside it, not its parts. A line or a speck,
  // such as a head's ray, is part of a symbol and takes none. Level tags and
  // depth labels have their own lines.
  const centreOf = (at: number) => {
    const { g } = counted[at] as Found;
    return { x: (g.x0 + g.x1) / 2, y: (g.y0 + g.y1) / 2 };
  };
  const spots: Spot[] = [];
  const inCombined = new Set<number>();
  combinedRows.forEach((c, row) => {
    for (const symbol of combinedMembers.get(c) ?? []) {
      for (const at of symbol) inCombined.add(at);
      spots.push({ row, ...centreOf(symbol[0] as number) });
    }
  });
  kept.forEach((k, i) => {
    if (k.shape === 'line' || k.w < SMALLEST_KIND_MM) return;
    for (const at of k.at)
      if (!inCombined.has(at))
        spots.push({ row: combinedRows.length + i, ...centreOf(at) });
  });
  // On a CAD plot the labels are its stroke-font text, as render draws them.
  const shx = sheet.labels.some((l) => l.source === 'shx');
  const tagged = new Set<Label>(levelTags.flatMap((t) => t.labels));
  const near = nearLabels(
    labelsIn.filter(
      (l) =>
        (l.source !== 'text' || !shx) &&
        !l.unreliable &&
        !tagged.has(l) &&
        !isDepthLabel(l.text),
    ),
    spots,
    [...combinedRows.map((c) => c.count), ...kept.map((k) => k.count)],
  );
  combinedRows.forEach((c, i) => {
    if (near[i]) c.near_labels = near[i];
  });
  rows.forEach((r, i) => {
    const text = near[combinedRows.length + i];
    if (text) r.near_labels = text;
  });
  const rowsNear = rows.some((r) => r.near_labels !== undefined);
  const combinedNear = combinedRows.some((c) => c.near_labels !== undefined);
  // One place of each combined kind and each larger kind, by its row, for
  // the kinds sheet. A key's sample may be drawn unlike the plan's: a tile
  // shows the plan.
  const tiles: KindTile[] = [];
  combinedRows.slice(0, COMBINED_TILES).forEach((c, i) => {
    const place = c.places.find((p) => !inKey(p.x, p.y)) ?? c.places[0];
    if (!place) return;
    tiles.push({
      tag: `C${i + 1}`,
      x: place.x,
      y: place.y,
      side: combinedSides.get(c) ?? SMALLEST_KIND_MM,
      count: c.count,
      shape: c.shape,
      size: c.size,
      layer: c.layer,
    });
  });
  kept.forEach((k, i) => {
    if (
      tiles.length >= KIND_TILES ||
      k.shape === 'line' ||
      k.w < SMALLEST_KIND_MM
    )
      return;
    tiles.push({
      tag: `S${i + 1}`,
      x: k.plan?.x ?? k.x,
      y: k.plan?.y ?? k.y,
      side: k.w,
      count: k.count,
      shape: k.shape,
      size: sizeText(k.w, k.h),
      layer: k.layer,
    });
  });
  const kindsLine =
    kindsPath === null
      ? null
      : tiles.length || key
        ? writeKindsSheet({
            io: input.io,
            doc: opened.doc,
            sheet,
            out: kindsPath,
            key,
            tiles,
          })
        : `nothing written: no kind is large enough for a tile, and no --key was given`;
  const order = new Map<Kind, number>(
    kept.map((k, i): [Kind, number] => [k, i]),
  );
  const candidateRows: Row[] = candidates
    .sort(
      (a, b) =>
        (order.get(a.base) ?? 0) - (order.get(b.base) ?? 0) ||
        Number(b.counted.startsWith('yes')) -
          Number(a.counted.startsWith('yes')) ||
        b.count - a.count,
    )
    .map(({ k, base, counted, count }) => ({
      shape: k.shape,
      size: sizeText(k.w, k.h),
      count,
      of: sizeText(base.w, base.h),
      counted,
      first_at: `${Math.round(k.x)},${Math.round(k.y)}`,
      layer: k.layer,
    }));
  // Keep positions for bill's exclusions and overlap fits. Without a
  // specified key, use the same combined symbols and standalone kinds
  // as the nearby-label pass, never both a mark and its component parts.
  const billCounts: Array<{ text: string; size: string; places: number[][] }> =
    [];
  if (forBill && !key) {
    // The display threshold for repeated shapes does not apply to a bill.
    const singles = [...combinedMembers.keys()].filter(
      (c) => c.count < COMBINED_LEAST,
    );
    for (const c of [...combinedRows, ...singles]) {
      const members = combinedMembers.get(c) ?? [];
      billCounts.push({
        text: `${c.shape} (${c.layer})`,
        size: c.parts,
        places: members.map((indices) => {
          for (const i of indices) inCombined.add(i);
          const { x, y } = centreOf(indices[0] as number);
          return [x, y];
        }),
      });
    }
    for (const k of kept) {
      if (k.shape === 'line' || k.w < SMALLEST_KIND_MM) continue;
      const positions = k.at
        .filter((i) => !inCombined.has(i))
        .map((i) => {
          const { x, y } = centreOf(i);
          return [x, y];
        });
      if (positions.length)
        billCounts.push({
          text: `${k.shape}, ${plural(k.parts, 'part')} (${k.layer})`,
          size: sizeText(k.w, k.h),
          places: positions,
        });
    }
  }
  // The key's samples: each symbol in the --key box with the caption beside
  // it (right or left), the parts of one at one place as one, and how many
  // the area outside the key places of each, as `summary` counts a legend
  // sample's. The counts above still take the key's samples in.
  let keyLine: string | null = null;
  let keyRows: Row[] = [];
  if (key) {
    const captions = labelsIn.filter(
      (l) => l.source !== 'note' && !l.unreliable,
    );
    interface Part {
      shape: string;
      style: string;
      size: number;
      sizeText: string;
    }
    interface KeySpot {
      label: Label | null;
      x: number;
      y: number;
      sizePt: number;
      parts: Part[];
    }
    const spots: KeySpot[] = [];
    const kindsAt = new Map<number, string>();
    const outside = new Map<
      string,
      {
        shape: string;
        style: string;
        size: number;
        count: number;
        first: string;
      }
    >();
    for (const [at, { layer, g }] of counted.entries()) {
      if (g.shape === 'line') continue;
      const x = (g.x0 + g.x1) / 2;
      const y = (g.y0 + g.y1) / 2;
      const w = Math.round(g.long * MM_PER_PT * 2) / 2;
      const h = Math.round(g.short * MM_PER_PT * 2) / 2;
      if (!inKey(x, y)) {
        const k = `${layer}|${g.shape}|${w}|${h}`;
        if (forBill) kindsAt.set(at, k);
        const had = outside.get(k);
        if (had) had.count++;
        else
          outside.set(k, {
            shape: g.shape,
            style: layer,
            size: w,
            count: 1,
            first: `${Math.round(x)},${Math.round(y)}`,
          });
        continue;
      }
      const sizePt = Math.max(g.long, 1);
      const label = captionBeside(captions, x, y, sizePt, true)?.label ?? null;
      const part = {
        shape: g.shape,
        style: layer,
        size: w,
        sizeText: sizeText(w, h),
      };
      const spot = spots.find(
        (s) =>
          s.label === label &&
          Math.hypot(s.x - x, s.y - y) <= Math.max(s.sizePt, sizePt),
      );
      if (spot) {
        spot.parts.push(part);
        spot.sizePt = Math.max(spot.sizePt, sizePt);
      } else spots.push({ label, x, y, sizePt, parts: [part] });
    }
    spots.sort((a, b) => a.y - b.y || a.x - b.x);
    const parts = spots.flatMap((spot) =>
      spot.parts.map((p) => ({ ...p, rank: spot.parts.length, spot, p })),
    );
    const matched = new Map<string, (typeof parts)[number]>();
    for (const [k, o] of outside) {
      const m = sampleOf(o, parts);
      if (m) matched.set(k, m);
    }
    const positions = new Map<string, number[][]>();
    const grouped = new Map<KeySpot, number[][]>();
    if (forBill) {
      // A key may show both parts individually as well as the combined
      // mark. Match each whole kind once, taking each sample part at most
      // once. Fall back to the outermost matched part for a partial key.
      const matchGroup = (keys: string[]) => {
        const first = keys.map((k) => matched.get(k)).find((p) => p);
        if (!first) return null;
        let winner = first.spot;
        let best = 1;
        let shapes = 0;
        let difference = Infinity;
        for (const spot of spots) {
          if (spot.parts.length < Math.max(2, best)) continue;
          const available = [...spot.parts];
          let delta = 0;
          let exact = 0;
          for (const k of keys) {
            const item = outside.get(k);
            if (!item) continue;
            const part =
              sampleOf(item, available, false) ?? sampleOf(item, available);
            if (!part) continue;
            if (part.shape === item.shape) exact++;
            available.splice(available.indexOf(part), 1);
            delta += Math.abs(part.size - item.size);
          }
          const score = spot.parts.length - available.length;
          if (
            score > best ||
            (score > 1 &&
              score === best &&
              (exact > shapes || (exact === shapes && delta < difference)))
          ) {
            best = score;
            shapes = exact;
            difference = delta;
            winner = spot;
          }
        }
        return winner;
      };
      for (const members of combinedMembers.values()) {
        const winners = new Map<string, KeySpot | null>();
        for (const indices of members) {
          const keys = indices.flatMap((i) => kindsAt.get(i) ?? []);
          if (keys.length < 2) continue;
          const key = JSON.stringify(keys);
          if (!winners.has(key)) winners.set(key, matchGroup(keys));
          const spot = winners.get(key);
          if (!spot) continue;
          const { x, y } = centreOf(indices[0] as number);
          const points = grouped.get(spot) ?? [];
          points.push([x, y]);
          grouped.set(spot, points);
          for (const at of indices) {
            const kind = kindsAt.get(at);
            const item = kind && outside.get(kind);
            if (item) item.count--;
            kindsAt.delete(at);
          }
        }
      }
      for (const [at, kind] of kindsAt) {
        const { x, y } = centreOf(at);
        const list = positions.get(kind) ?? [];
        list.push([x, y]);
        positions.set(kind, list);
      }
    }
    keyRows = spots.map((spot) => {
      const own = parts.filter((p) => p.spot === spot);
      const byPart = own.map((p) => ({
        p,
        n: [...outside]
          .filter(([k]) => matched.get(k) === p)
          .reduce((t, [, o]) => t + o.count, 0),
      }));
      const main = byPart.reduce((a, b) => (b.n > a.n ? b : a));
      if (forBill) {
        const points = [...matched]
          .flatMap(([k, p]) => (p === main.p ? (positions.get(k) ?? []) : []))
          .concat(grouped.get(spot) ?? []);
        main.n = points.length;
        billCounts.push({
          text: spot.label?.text.trim() || `${main.p.shape} (${main.p.style})`,
          size: main.p.sizeText,
          places: points,
        });
      }
      const others =
        main.n > 0
          ? []
          : [...outside]
              .filter(
                ([k, o]) =>
                  !matched.has(k) &&
                  own.some(
                    (p) =>
                      likeSample(o, p) &&
                      styleFamily(o.style) !== styleFamily(p.style),
                  ),
              )
              .map(([, o]) => o);
      return {
        caption: spot.label ? spot.label.text.trim() : null,
        shape: main.p.shape,
        size: main.p.sizeText,
        layer: main.p.style,
        at: `${Math.round(spot.x)},${Math.round(spot.y)}`,
        placed: main.n,
        others: others.reduce((t, o) => t + o.count, 0),
        others_at: others[0]?.first ?? null,
      };
    });
    keyLine = keyRows.length
      ? placedLines(
          keyRows.map((r) => ({
            name: `${r.caption ?? 'no caption'} (${r.shape} ${r.size})`,
            placed: r.placed as number,
            others: r.others as number,
            othersAt: r.others_at as string | null,
          })),
          keyRows.length,
        ).join('; ')
      : "no symbol in the --key box: give the box round the key's samples";
  }
  const levelPlaces = levelTags.map((t) => ({
    levels: t.labels.map((l) => l.text.trim()).join(' / '),
    x: Math.round((t.box.x0 + t.box.x1) / 2),
    y: Math.round((t.box.y0 + t.box.y1) / 2),
  }));
  // The saved copy holds every symbol's place, not only the first of a kind.
  const record = {
    file: name,
    symbols: rows,
    ...(candidateRows.length ? { candidates: candidateRows } : {}),
    ...(combinedRows.length ? { combined: combinedRows } : {}),
    places,
    ...(keepParts
      ? {
          raw_parts: marks.map(({ part: { g }, ...mark }) => ({
            ...mark,
            layer: mark.style,
            drawing_layer: mark.layer,
            x: Math.round(mark.x),
            y: Math.round(mark.y),
            centre_x: mark.x,
            centre_y: mark.y,
            size: sizeText(mark.size, Math.round(g.short * MM_PER_PT * 2) / 2),
          })),
        }
      : {}),
    ...(levelTags.length ? { level_tags: levelPlaces } : {}),
    ...(key ? { key: keyRows } : {}),
  };
  const saved = save(
    input.io,
    str(input.values, 'save'),
    forBill
      ? seal({ ...record, page: sheet.page, bill_counts: billCounts })
      : record,
  );
  const pairs = pairsOf(levelTags);
  const levelLine = levelTags.length
    ? `${plural(levelTags.length, 'level tag')} (T.L./I.L.${pairs ? `, ${pairs} of them pairs` : ''}): pipe levels, not manholes, drains or fixtures. ${levels.size ? `${plural(levels.size, 'group')} drawn round them ${levels.size === 1 ? 'is' : 'are'} left out of the counts` : 'No group is drawn round them'}`
    : null;
  const named = depths.size;
  const unnamed = depthLabels.length - named;
  const depthLine = depthLabels.length
    ? `${named} of ${plural(depthLabels.length, 'depth label')} (H=) name a chamber or a pit: the outline a leader from the label ends on, the one it is written in, or the nearest within ${reachMm} mm on paper. with_depth counts them by kind${unnamed ? `; ${unnamed} ${unnamed === 1 ? 'names' : 'name'} no outline` : ''}`
    : null;
  // The kinds the depth labels name, most named first: the chambers and pits.
  const chamberKinds = merged
    .filter((k) => k.depth > 0)
    .sort((a, b) => b.depth - a.depth)
    .slice(0, CHAMBER_KINDS);
  const chamberLine = chamberKinds.length
    ? chamberKinds
        .map(
          (k) =>
            `${k.shape} ${sizeText(k.w, k.h)}${byStyle || picks.length > 1 ? ` on ${k.layer}` : ''}: ${k.depth} of ${k.count} with a depth`,
        )
        .join('; ')
    : null;
  const notCounted = candidates.filter((c) => !c.counted.startsWith('yes'));
  const oddNote = notCounted.length
    ? `candidates lists ${notCounted.reduce((n, c) => n + c.count, 0)} more of a kind's shape in another size, not counted in`
    : null;
  const attachedLine = candidates.length
    ? `${
        attachedCount
          ? `${plural(attachedCount, 'symbol')} of a kind's shape, as wide and up to ${attachedTimes} times as long, ${attachedCount === 1 ? 'is' : 'are'} counted in that kind: the kind with a tag, leader or fitting attached. candidates lists ${attachedCount === 1 ? 'it' : 'them'}`
          : `0 symbols counted in as attached (as wide and up to ${attachedTimes} times as long)`
      }${oddNote ? `; ${oddNote}` : ''}. Render one at its first_at before delivering; --attached 1 keeps attached ones apart${!full && candidateRows.length > CANDIDATES_SHOWN ? `. The first ${CANDIDATES_SHOWN} of ${candidateRows.length} are shown; --save writes all` : ''}`
    : null;
  /** The combined table's head line, with `n` of its rows printed. */
  const overlayLine = totalOverlays
    ? `${plural(totalOverlays, 'overlay')} across layers ${totalOverlays === 1 ? 'was' : 'were'} counted with the symbols at their centres. The overlays column gives the count and layers for each row`
    : '';
  const combinedLine = (n: number) =>
    `${plural(combinedCount, 'symbol')} are drawn in two or more styles of one layer at one centre, such as a disc in a ring: combined counts each once, by its parts, for a kind drawn at least ${COMBINED_LEAST} times. The style rows still count each part, and ${overlayLine || 'parts on two layers stay two things'}${n < combinedRows.length ? `. The first ${n} of ${combinedRows.length} are shown; --save writes all` : ''}`;
  const shown = full ? rows : rows.slice(0, limit);
  // With one layer, every row is on it and the column would say nothing.
  // `--by style` names each row's style, so the column stays.
  const rowColumns = [
    ...(byStyle || picks.length > 1
      ? ['shape', 'size', 'count']
      : ['shape', 'size', 'parts', 'count']),
    ...(attachedCount ? ['attached'] : []),
    ...(depths.size ? ['with_depth'] : []),
    ...(totalOverlays ? ['overlays'] : []),
    ...(byStyle || picks.length > 1 ? ['first_at', 'layer'] : ['first_at']),
  ];
  const combinedColumns = [
    'shape',
    'size',
    'count',
    ...(combinedRows.some((row) => row.overlays) ? ['overlays'] : []),
    'first_at',
    'layer',
  ];
  return listOutput({
    key: 'symbols',
    summary: rows.length
      ? `${plural(total, 'symbol')} in ${countLine(shown.length, rows.length, 'kind')}, most frequent first`
      : byStyle
        ? '0 symbols: no small group of strokes in these styles'
        : '0 symbols: the layers hold no small group of strokes',
    head: {
      file: name,
      settings: `pieces within ${joinMm} mm on paper make one symbol; pieces over ${maxMm} mm on paper are lines and are left out; a group over ${symbolMm} mm is symbols joined by a line, split by leaving out its straight pieces over ${lineMm} mm`,
      attached: attachedLine,
      combined_note: combinedRows.length ? null : overlayLine || null,
      near_labels: null,
      level_tags: levelLine,
      depth_labels: depthLine,
      chambers: chamberLine,
      walls: knockoutLine(knockoutRows(sheet, [...leftWalls], ptPerM)),
      kinds_sheet: kindsLine,
      key_placed: keyLine,
      saved,
    },
    rows: shown.map(printedOverlays),
    tables: [
      {
        key: 'combined',
        rows: [],
        columns: combinedColumns,
      },
      {
        key: 'candidates',
        rows: full ? candidateRows : candidateRows.slice(0, CANDIDATES_SHOWN),
        columns: [
          'shape',
          'size',
          'count',
          'of',
          'counted',
          'first_at',
          ...(byStyle || picks.length > 1 ? ['layer'] : []),
        ],
      },
    ],
    columns: rowColumns,
    full,
    spare: spareChoices({
      combined: combinedRows,
      line: combinedLine,
      near:
        rowsNear || combinedNear
          ? `the labels within ${NEAR_LABEL_MM} mm on paper of a kind's symbols, as text ×times (on how many of its count): each goes to the symbol nearest it${combinedRows.length ? ', a combined one before its parts' : ''}. The key's symbol and type name the kind. Treat nearby labels as remarks. Split a kind only when the key or notes give the label as a type of its own`
          : null,
      rowsNear,
      combinedNear,
      columns: { rows: rowColumns, combined: combinedColumns },
      full,
    }),
    narrower: byStyle
      ? 'drawing-axi symbols <file.pdf> --by style --region <x0,y0,x1,y1>'
      : 'drawing-axi symbols <file.pdf> --layer <layer> --region <x0,y0,x1,y1>',
    help: rows.length
      ? byStyle
        ? [
            "Run `drawing-axi render <file.pdf> --layer '<layer>' --region <x0,y0,x1,y1> --out <file.png>` with a row's layer to see that style",
            "Run `drawing-axi symbols <file.pdf> --layer '<layer>' --region <x0,y0,x1,y1>` to count one row's style in a box",
          ]
        : [
            'Run `drawing-axi render <file.pdf> --layer <layer> --region <x0,y0,x1,y1> --out <file.png>` around first_at to see what a kind is',
            'Run `drawing-axi symbols <file.pdf> --by style` to list shape kinds in every line style',
          ]
      : byStyle
        ? [
            'Run `drawing-axi symbols <file.pdf> --by style --region <x0,y0,x1,y1>` on the box where the symbols are drawn',
          ]
        : ['Run `drawing-axi layers <file.pdf>` for the layers with ink'],
  });
}

/**
 * The fills `render` draws: every fill, or those of the chosen layers with
 * the pale shapes drawn over them, which cover them on the sheet. A path of
 * several rings is taken whole.
 */
function fillsToDraw(sheet: Sheet, picks: readonly LayerPick[]): Fill[] {
  if (!picks.length) return sheet.fills;
  const out: Fill[] = [];
  let bx0 = Infinity;
  let by0 = Infinity;
  let bx1 = -Infinity;
  let by1 = -Infinity;
  const fills = sheet.fills;
  for (let i = 0; i < fills.length; ) {
    let end = i + 1;
    while (end < fills.length && (fills[end] as Fill).joined) end++;
    const group = fills.slice(i, end);
    i = end;
    const head = group[0] as Fill;
    const picked = picks.some(
      (p) =>
        p.width === null &&
        (p.dash === null || p.dash === KNOCKOUT) &&
        p.layer === head.layer &&
        (p.color === null || p.color === head.color),
    );
    if (picked) {
      out.push(...group);
      for (const f of group) {
        bx0 = Math.min(bx0, f.x0);
        by0 = Math.min(by0, f.y0);
        bx1 = Math.max(bx1, f.x1);
        by1 = Math.max(by1, f.y1);
      }
    } else if (
      isPale(head.color) &&
      group.some((f) => f.x1 > bx0 && f.x0 < bx1 && f.y1 > by0 && f.y0 < by1)
    )
      out.push(...group);
  }
  return out;
}

export function renderCommand(input: CommandInput): string {
  const outFlag = str(input.values, 'out');
  if (outFlag === undefined)
    throw usage('Name the picture to write: --out <file.png|file.svg>.');
  const png = /\.png$/i.test(outFlag);
  if (!png && !/\.svg$/i.test(outFlag))
    throw usage('--out must end in .png or .svg.');
  const out = resolvePath(input.io, outFlag);
  const force = input.values.force === true;
  const alreadyExists = () =>
    new AxiError(
      'exists',
      'A file is already at the --out path. Choose another name, or add --force to replace it.',
    );
  if (!force && existsSync(out)) throw alreadyExists();
  const opened = openSheet(input);
  const { sheet, name } = opened;
  const picks = list(input.values, 'layer').map((s) => pickLayer(sheet, s));
  const regionFlag = str(input.values, 'region');
  const region =
    regionFlag === undefined
      ? { x0: 0, y0: 0, x1: sheet.width, y1: sheet.height }
      : parseBox(regionFlag, 'region');
  if (Object.values(region).some((v) => Math.abs(v) > 1e9))
    throw usage(
      '--region coordinates must be within a billion points of the page origin.',
    );
  const zoomed = str(input.values, 'zoom') !== undefined;
  if (zoomed && str(input.values, 'width') !== undefined)
    throw usage('Give --width or --zoom, not both.');
  const zoom = positiveNumber(input.values, 'zoom', 1, 32);
  const across = region.x1 - region.x0;
  const tall = region.y1 - region.y0;
  if (zoomed && png && Math.max(across, tall) * zoom > MAX_PNG_SIDE + 0.5)
    throw usage(
      `A PNG is at most ${MAX_PNG_SIDE} pixels a side, so at that zoom --region can be at most ${Math.floor(MAX_PNG_SIDE / zoom)} points on a side. Choose a smaller --region, or a lower --zoom.`,
    );
  const width = zoomed
    ? Math.max(1, Math.min(8000, Math.round(across * zoom)))
    : positiveInt(input.values, 'width', 1600, 8000);
  // The sheet's own pictures in the region, drawn where they can be read.
  const inRegion = sheet.pictures.filter(
    (b) =>
      b.x1 >= region.x0 &&
      b.x0 <= region.x1 &&
      b.y1 >= region.y0 &&
      b.y0 <= region.y1,
  );
  const drawn: DrawnPicture[] = [];
  const notDrawn: typeof inRegion = [];
  let pictureBytes = 0;
  // The detail of the picture that covers most of the region is the detail
  // to read it at: a small logo drawn finely says nothing of the plan.
  let holds = 0;
  let widest = 0;
  for (const p of inRegion) {
    const one =
      drawn.length < MAX_DRAWN_PICTURES
        ? drawPicture(opened.doc, p, region)
        : null;
    if (one && pictureBytes + one.href.length <= MAX_PICTURE_BYTES) {
      drawn.push(one);
      pictureBytes += one.href.length;
      const covers =
        Math.max(0, Math.min(p.x1, region.x1) - Math.max(p.x0, region.x0)) *
        Math.max(0, Math.min(p.y1, region.y1) - Math.max(p.y0, region.y0));
      if (covers > widest) {
        widest = covers;
        holds = one.pxPerPt;
      }
    } else notDrawn.push(p);
  }
  const strokes = picks.length
    ? picks.flatMap((p) => strokesOf(sheet, p))
    : sheet.strokes;
  // On a CAD plot the labels are its stroke-font text; font text there is
  // mostly the background plan.
  const hasShx = sheet.labels.some((l) => l.source === 'shx');
  const shownLabels = sheet.labels.filter(
    (l) => l.source !== 'text' || !hasShx,
  );
  let picture: ReturnType<typeof renderSvg>;
  try {
    picture = renderSvg(strokes, shownLabels, {
      ...region,
      pictures: notDrawn,
      images: drawn,
      fills: fillsToDraw(sheet, picks),
      width,
      ...(png ? { maxSide: MAX_PNG_SIDE } : {}),
      labels: input.values.labels === true,
      grid: input.values.grid === true,
    });
  } catch (error) {
    if (error instanceof PictureTooLarge)
      throw new AxiError(
        'too_large',
        'That is too much to draw in one picture. Name fewer layers with --layer, or a smaller --region.',
      );
    throw error;
  }
  const deadline = deadlineOf(input.io) ?? Infinity;
  const image = png
    ? renderPng(
        picture.svg,
        picture.labels > 0 || input.values.grid === true,
        deadline - input.io.now().getTime(),
      )
    : picture.svg;
  try {
    writeFileSync(out, image, { flag: force ? 'w' : 'wx' });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') throw alreadyExists();
    throw new AxiError(
      'not_found',
      `The --out file cannot be written (${code ?? 'unknown error'}).`,
    );
  }
  // How finely the pictures are drawn against the detail they hold. When
  // they hold more, the regions that read them at their own detail.
  const draws = picture.width / across;
  const picturesLine = inRegion.length
    ? `${drawn.length} drawn${notDrawn.length ? `, ${notDrawn.length} not (an inline picture, or a format this reader does not decode), shown as crossed boxes` : ''}${drawn.length ? `; ${drawn.length === 1 ? 'it holds' : 'the largest holds'} ${round(holds, 2)} px per point, and this picture draws ${round(draws, 2)}` : ''}`
    : null;
  const coarse = png && drawn.length > 0 && holds > draws * COARSER;
  const side = holds > 0 ? Math.floor(MAX_PNG_SIDE / holds) : 0;
  const nx = coarse ? Math.ceil(across / side) : 0;
  const ny = coarse ? Math.ceil(tall / side) : 0;
  const tiles: Row[] = [];
  if (coarse && nx * ny <= MAX_TILES)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        tiles.push({
          region: [
            region.x0 + (across * i) / nx,
            region.y0 + (tall * j) / ny,
            region.x0 + (across * (i + 1)) / nx,
            region.y0 + (tall * (j + 1)) / ny,
          ]
            .map((v) => Math.round(v))
            .join(','),
        });
  const zoomText = round(Math.min(holds, 32), 2);
  const record: Row = {
    wrote: out,
    file: name,
    picture: `${picture.width} x ${picture.height} px, ${Buffer.byteLength(image)} bytes`,
    shows: `${picks.length ? plural(picks.length, 'layer') : 'every layer'}, ${plural(picture.strokes, 'stroke')}, ${plural(picture.labels, 'label')}`,
    fills:
      picture.fills || picture.fillsLeft
        ? `${picture.fills} drawn under the lines in their own colours${picture.fillsLeft ? `; ${picture.fillsLeft} more left out because the picture is full: name fewer layers with --layer, or a smaller --region` : ''}`
        : null,
    region: `${Math.round(region.x0)},${Math.round(region.y0)},${Math.round(region.x1)},${Math.round(region.y1)}`,
    pictures: picturesLine,
    ...(coarse
      ? {
          detail: tiles.length
            ? `The pictures hold more detail than this picture draws. Each region in tiles reads them at their own detail with --zoom ${zoomText}`
            : `The pictures hold more detail than this picture draws. A region at most ${side} points on a side reads them at their own detail with --zoom ${zoomText}`,
          tiles,
        }
      : {}),
  };
  return recordOutput(record, true, 'drawing-axi render', [
    ...(coarse
      ? [
          `Run \`drawing-axi render <file.pdf> --region <x0,y0,x1,y1> --zoom ${zoomText} --out <file.png>\` ${tiles.length ? 'with a region from tiles' : `on a region at most ${side} points on a side`} to read the pictures`,
        ]
      : []),
    ...(png
      ? []
      : [
          'Run `drawing-axi render <file.pdf> --out <file.png>` for a PNG preview',
        ]),
    'Run `drawing-axi render <file.pdf> --region <x0,y0,x1,y1> --labels --grid --out <file.png>` to zoom in with labels and a coordinate grid',
  ]);
}
