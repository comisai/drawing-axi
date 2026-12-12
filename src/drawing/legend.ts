// A legend row is a caption with a short sample line beside it, and the
// sample is drawn on the layer it stands for. Pairing each caption with the
// sample on its row says which layer and colour carries which system, in the
// drawing's own words. Where pipes are drawn as filled bands, the sample is
// a filled swatch in the pipe's colour instead. A turned page draws those
// rows down the sheet. The legend is searched both ways, across and down,
// and the boxes are reported in the sheet's own coordinates.

import { type Fill, isGrey, type Label, type Stroke } from './model.ts';
import { buildRuns, EDGE_SEPARATION, segmentsOf } from './runs.ts';

export interface LegendEntry {
  text: string;
  layer: number;
  color: number;
  /** Code and words read from separate labels on this sample’s row. */
  scopeCaption?: string;
  /** The caption's place. */
  x: number;
  y: number;
  /** The box round the caption and its sample. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** The sample is a filled swatch, not a line. */
  swatch: boolean;
  /** The box round the caption alone: x0, y0, x1, y1. */
  caption?: [number, number, number, number];
  /** The box round the sample alone. */
  sample?: [number, number, number, number];
  /**
   * The caption level with the sample is marked unreliable, and the row is
   * named by this whole line under or over it (see `standIns`): its box.
   */
  line?: [number, number, number, number];
}

export interface LegendOptions {
  /** Join the dashes of a sample up to this far apart, in points. */
  gap: number;
  /** A sample is at least and at most this long, in points. */
  minSample: number;
  maxSample: number;
  /** A sample is at most this far from its caption, in points. */
  reach: number;
  /** Find the legend by its column of samples, instead of taking every row. */
  aligned: boolean;
  /** A filled swatch is at most this tall, in points. */
  maxSwatch?: number;
  /**
   * Over the whole sheet only: a layer drawn by others, such as one brought
   * in from a referenced file, holds no sample. Its walls, furniture and
   * notes beside a short line are the background, not a key to the systems.
   */
  background?: (layer: number) => boolean;
  /**
   * Over the whole sheet only: a sample line stands free. Other ink of its
   * layer this close to either end, in points, makes it a piece of the plan
   * (a wall, a ceiling grid, a leader) and not a sample.
   */
  freeEnd?: number;
  /** Over the whole sheet only: a caption of more words than this is a note. */
  maxWords?: number;
  /**
   * Name a row only from the caption level with its sample: a caption marked
   * unreliable leaves its row unnamed, never named by the line under it.
   */
  levelCaptions?: boolean;
}

/** Schematic codes with optional numbered or punctuated parts. */
export const LEGEND_CODE =
  /^(?=[\p{Lu}\p{N}._/-]*\p{Lu})[\p{Lu}\p{N}]{1,5}(?:[._/-][\p{Lu}\p{N}]{1,5})*\.?$/u;

/** Samples whose ends lie this close, in points, and which touch, are one. */
const SAME_SPAN = 2;

/**
 * Inside a legend's box, at most this length of other line work per square
 * point: a legend's own table rules come to a few hundredths, the walls,
 * furniture and pipes of a plan to a tenth or more.
 */
const PLAN_INK = 0.06;

/** Pictures whose middles lie this close across, in points, are centred alike. */
const CENTRED = 2;

interface Sample {
  layer: number;
  color: number;
  x0: number;
  x1: number;
  y: number;
  /** Its top and bottom: a line's are its y; a swatch's are its edges. */
  y0: number;
  y1: number;
  swatch: boolean;
  /** A swatch drawn as a picture of a pipe. */
  picture?: boolean;
}

/**
 * Pieces on a caption's row that together cover a legend column. The colour
 * is the piece through the middle of that span, which is the line between
 * end dashes, or the centre line between two side lines.
 */
function compositeSample(
  label: Label,
  strokes: readonly Stroke[],
  column: { x0: number; length: number },
): Sample | null {
  const cy = (label.y0 + label.y1) / 2;
  const half = Math.max((label.y1 - label.y0) / 2, 4);
  const span0 = column.x0;
  const span1 = column.x0 + column.length;
  interface Piece {
    layer: number;
    color: number;
    x0: number;
    x1: number;
    y: number;
  }
  const pieces: Piece[] = [];
  for (const stroke of strokes) {
    const p = stroke.pts;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i] as number;
      const ay = p[i + 1] as number;
      const bx = p[i + 2] as number;
      const by = p[i + 3] as number;
      if (Math.abs(by - ay) > 1.5) continue;
      const y = (ay + by) / 2;
      if (Math.abs(y - cy) > half + 3) continue;
      const lo = Math.min(ax, bx);
      const hi = Math.max(ax, bx);
      if (hi - lo < 0.5) continue;
      if (lo < span0 - 8 || hi > span1 + 8) continue;
      if (hi < span0 - 6 || lo > span1 + 6) continue;
      pieces.push({
        layer: stroke.layer,
        color: stroke.color,
        x0: lo,
        x1: hi,
        y,
      });
    }
  }
  if (pieces.length < 2) return null;
  const intervals = pieces
    .map(
      (piece) =>
        [Math.max(piece.x0, span0), Math.min(piece.x1, span1)] as [
          number,
          number,
        ],
    )
    .filter(([from, to]) => to - from > 0.2)
    .sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let cursor = span0;
  for (const [from, to] of intervals) {
    const start = Math.max(from, cursor);
    if (to > start) {
      covered += to - start;
      cursor = to;
    }
  }
  if (covered < column.length * 0.8) return null;
  const mid = (span0 + span1) / 2;
  const covering = pieces.filter(
    (piece) => piece.x0 - 1 <= mid && piece.x1 + 1 >= mid,
  );
  const pool = covering.length ? covering : pieces;
  pool.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const chosen = pool[Math.floor(pool.length / 2)] as Piece;
  return {
    layer: chosen.layer,
    color: chosen.color,
    x0: span0,
    x1: span1,
    y: chosen.y,
    y0: chosen.y,
    y1: chosen.y,
    swatch: false,
  };
}

/**
 * Words that name a system, in English and Hebrew, and a system code such
 * as CW, SAN-B or DR (the whole caption, or a coded part of it such as
 * CW-D): a caption with one names a system.
 */
const SYSTEM_WORD =
  /water|sewer|sewage|soil|waste|drain|vent|rain|storm|fire|sprinkler|hydrant|gas|pipe|supply|return|heat|cool|chill|condens|air|steam|oil|fuel|\u05de\u05d9\u05dd|\u05d1\u05d9\u05d5\u05d1|\u05e0\u05d9\u05e7\u05d5\u05d6|\u05d3\u05dc\u05d5\u05d7\u05d9\u05df|\u05e9\u05d5\u05e4\u05db\u05d9\u05df|\u05d0\u05d5\u05d5\u05e8\u05d5\u05e8|\u05d2\u05e9\u05dd|\u05de\u05e8\u05d6\u05d1|\u05db\u05d9\u05d1\u05d5\u05d9|\u05e9\u05e8\u05d9\u05e4\u05d4|\u05e1\u05e4\u05e8\u05d9\u05e0\u05e7\u05dc\u05e8|\u05d2\u05d6|\u05e6\u05e0\u05e8\u05ea|\u05e6\u05d9\u05e0\u05d5\u05e8|\u05de\u05d9\u05d6\u05d5\u05d2|\u05e2\u05d9\u05d1\u05d5\u05d9|\u05d7\u05e9\u05de\u05dc/iu;
const SYSTEM_CODE =
  /^[A-Z]{1,4}(?:[-.][A-Z0-9]{1,3})?$|(?:^|[^\p{L}])[A-Z]{1,4}[-.][A-Z0-9]{1,3}(?:$|[^\p{L}])/u;

/**
 * A caption that is a tag, not a key: it writes what flows through the duct
 * or pipe beside it, a number with a unit of flow (`1300 CFM`, `450 L/S`,
 * `2000 m3/h`, `40 GPM`), or the duct's size, two whole numbers of two to
 * four digits joined by an x (`35X30`, `600x300`, `12"x10"`). A legend
 * names each system once for the whole sheet; a flow or a duct size belongs
 * to one piece of the plan, so it is written on the plan beside that piece.
 * A caption that names a system by word is never a tag, and a pipe's single
 * size (`Ø110`, `2"`) is no tag either, as a legend may key its pipes by
 * size. `summary --legend <box>` reads a legend the caller points at
 * untested and unscored: the override.
 */
const FLOW_TAG = /\d\s*(?:cfm|cmh|gpm|l\/s|m[3\u00b3]\/hr?)(?![\p{L}\d])/iu;
const DUCT_SIZE_TAG =
  /(?:^|[^\p{L}\d.])\d{2,4}\s*["\u201d]?\s*[x\u00d7]\s*\d{2,4}(?![\d.])/iu;

/** Whether a caption is a tag: a flow or a duct size (`FLOW_TAG`). */
export function tagCaption(text: string): boolean {
  if (SYSTEM_WORD.test(text)) return false;
  return FLOW_TAG.test(text) || DUCT_SIZE_TAG.test(text);
}

/** A caption written this many times or more elsewhere is a plan note. */
const PLAN_REPEATS = 10;

/**
 * A plan note, such as a wheel-stop or parking label, beside a short line
 * the legend's length: written many times over the plan, it names no system
 * by word or code, so it is no legend row.
 */
function planNote(
  label: Label,
  labels: readonly Label[],
  kept: ReadonlyArray<{ label: Label }>,
): boolean {
  const text = label.text.trim();
  if (SYSTEM_WORD.test(text) || SYSTEM_CODE.test(text)) return false;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const { label: l } of kept) {
    x0 = Math.min(x0, l.x0);
    y0 = Math.min(y0, l.y0);
    x1 = Math.max(x1, l.x1);
    y1 = Math.max(y1, l.y1);
  }
  let repeats = 0;
  for (const other of labels) {
    if (other.text.trim() !== text) continue;
    const cx = (other.x0 + other.x1) / 2;
    const cy = (other.y0 + other.y1) / 2;
    if (cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1) continue;
    if (++repeats >= PLAN_REPEATS) return true;
  }
  return false;
}

/** Whether another label lies on the row between a caption and its sample. */
function captionBetween(
  label: Label,
  sample: Sample,
  labels: readonly Label[],
): boolean {
  const right = label.x0 >= sample.x1;
  const from = right ? sample.x1 : label.x1;
  const to = right ? label.x0 : sample.x0;
  const half = (label.y1 - label.y0) / 2;
  return labels.some((other) => {
    if (other === label || other.vertical) return false;
    const cy = (other.y0 + other.y1) / 2;
    if (cy < sample.y0 - half || cy > sample.y1 + half) return false;
    return other.x0 >= from - 1 && other.x1 <= to + 1;
  });
}

/**
 * A numbered or lettered note, such as `3. ...`, `B) ...` or `א. ...`: the
 * way general notes are written, and not a legend caption.
 */
const NUMBERED_NOTE = /^\s*(?:\d+|[A-Zא-ת])[.)]\s/u;

/** The words of a caption: runs that hold two letters or more. */
export function captionWords(text: string): number {
  let words = 0;
  for (const token of text.split(/\s+/))
    if ((token.match(/\p{L}/gu)?.length ?? 0) >= 2) words++;
  return words;
}

/** Lines this close, in text heights, between one and the next are a paragraph. */
const LINE_PITCH = 1.8;

/** A paragraph of notes holds at least this many lines. */
const PARAGRAPH_LINES = 3;

/** A line of prose holds more than this many words, on average. */
const PROSE_WORDS = 3;

/**
 * Whether a caption is one line of a paragraph of notes: it sits in a block
 * of three or more lines of its height, one under the next at a line's
 * pitch and lined up on one edge; at most one of them has a sample beside
 * it; and the lines read as prose, more than three words each on average.
 * A legend's captions are short names, and a legend whose rows lie close
 * among rows of symbols is no paragraph; nor is a caption on two lines.
 */
function paragraphLine(
  label: Label,
  linesNear: (label: Label) => Iterable<Label>,
  sampled: ReadonlySet<Label>,
): boolean {
  const h = label.y1 - label.y0;
  if (!(h > 0)) return false;
  const near = (a: Label, b: Label): boolean => {
    if (b.vertical || b === a) return false;
    const hb = b.y1 - b.y0;
    if (Math.abs(hb - h) > h * 0.3) return false;
    if (Math.abs(b.x0 - a.x0) > h && Math.abs(b.x1 - a.x1) > h) return false;
    const gap = b.y0 >= a.y0 ? b.y0 - a.y1 : a.y0 - b.y1;
    return gap >= -h * 0.2 && gap <= h * (LINE_PITCH - 1);
  };
  const block = new Set<Label>([label]);
  const queue = [label];
  while (queue.length && block.size < 64) {
    const at = queue.pop() as Label;
    for (const other of linesNear(at)) {
      if (block.has(other) || !near(at, other)) continue;
      block.add(other);
      queue.push(other);
    }
  }
  if (block.size < PARAGRAPH_LINES) return false;
  let withSample = 0;
  let words = 0;
  for (const line of block) {
    if (sampled.has(line)) withSample++;
    words += captionWords(line.text);
  }
  return withSample <= 1 && words > PROSE_WORDS * block.size;
}

/** Distance from a point to the segment from a to b. */
function toSegment(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const d2 = dx * dx + dy * dy;
  const t =
    d2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / d2)) : 0;
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

/**
 * A test of whether a sample line stands free: no other ink of its layer
 * comes within `reach` of either end. A legend's sample is drawn on its own
 * beside its caption; a wall, a line of a ceiling grid, a furniture outline
 * or a note's leader meets other lines of its layer at its ends. Ink that
 * stays within the sample's own span and an edge pair's width across it,
 * such as the caps of a sample drawn as two edges, is the sample itself.
 * Lettering is no ink here. On a sheet that keeps no layers, a colour is
 * the layer.
 */
function freeStandingTest(
  strokes: readonly Stroke[],
  reach: number,
  layered: boolean,
  lettering: (x: number, y: number) => boolean,
): (sample: Sample) => boolean {
  const cell = 32;
  const byLayer = new Map<string, Map<number, number[]>>();
  const segs = new Map<string, Float64Array>();
  const keyOf = (layer: number, color: number) =>
    layered ? `${layer}` : `${layer}|${color}`;
  const grouped = new Map<string, Stroke[]>();
  for (const stroke of strokes) {
    const key = keyOf(stroke.layer, stroke.color);
    const list = grouped.get(key);
    if (list) list.push(stroke);
    else grouped.set(key, [stroke]);
  }
  const indexOf = (key: string) => {
    const had = byLayer.get(key);
    if (had) return had;
    const s = segmentsOf(grouped.get(key) ?? []);
    const grid = new Map<number, number[]>();
    for (let i = 0; i + 3 < s.length; i += 4) {
      const ax = s[i] as number;
      const ay = s[i + 1] as number;
      const bx = s[i + 2] as number;
      const by = s[i + 3] as number;
      // A long segment is listed in every cell its box covers, up to a bound.
      const gx0 = Math.floor(Math.min(ax, bx) / cell);
      const gx1 = Math.floor(Math.max(ax, bx) / cell);
      const gy0 = Math.floor(Math.min(ay, by) / cell);
      const gy1 = Math.floor(Math.max(ay, by) / cell);
      if ((gx1 - gx0 + 1) * (gy1 - gy0 + 1) > 4096) continue;
      for (let gx = gx0; gx <= gx1; gx++)
        for (let gy = gy0; gy <= gy1; gy++) {
          const k = gx * 100_003 + gy;
          const list = grid.get(k);
          if (list) list.push(i);
          else grid.set(k, [i]);
        }
    }
    byLayer.set(key, grid);
    segs.set(key, s);
    return grid;
  };
  return (sample) => {
    const key = keyOf(sample.layer, sample.color);
    const grid = indexOf(key);
    const s = segs.get(key) as Float64Array;
    const y = sample.y;
    const own = (x: number, yy: number) =>
      x >= sample.x0 - reach &&
      x <= sample.x1 + reach &&
      Math.abs(yy - y) <= EDGE_SEPARATION;
    for (const x of [sample.x0, sample.x1]) {
      const seen = new Set<number>();
      for (
        let gx = Math.floor((x - reach) / cell);
        gx <= Math.floor((x + reach) / cell);
        gx++
      )
        for (
          let gy = Math.floor((y - reach) / cell);
          gy <= Math.floor((y + reach) / cell);
          gy++
        )
          for (const i of grid.get(gx * 100_003 + gy) ?? []) {
            if (seen.has(i)) continue;
            seen.add(i);
            const ax = s[i] as number;
            const ay = s[i + 1] as number;
            const bx = s[i + 2] as number;
            const by = s[i + 3] as number;
            if (own(ax, ay) && own(bx, by)) continue;
            if (toSegment(x, y, ax, ay, bx, by) > reach) continue;
            if (lettering((ax + bx) / 2, (ay + by) / 2)) continue;
            return false;
          }
    }
    return true;
  };
}

/** Whether a caption reads as a note: numbered, or over `maxWords` words. */
export function readsAsNote(text: string, maxWords: number): boolean {
  const trimmed = text.trim();
  return NUMBERED_NOTE.test(trimmed) || captionWords(trimmed) > maxWords;
}

/** Whether a caption is written as a note, when the options test for it. */
function noteCaption(label: Label, options: LegendOptions): boolean {
  return (
    options.maxWords !== undefined && readsAsNote(label.text, options.maxWords)
  );
}

/**
 * The rows found over the whole sheet that read as a legend's: the sample
 * stands free and the caption is no note. A note's leader, a wall or a
 * ceiling grid beside a line of text is no row.
 */
function plainRows(
  pairs: Array<{ label: Label; sample: Sample }>,
  strokes: readonly Stroke[],
  options: LegendOptions,
  layered: boolean,
  lettering: (x: number, y: number) => boolean,
): Array<{ label: Label; sample: Sample }> {
  let rows = pairs;
  if (options.freeEnd !== undefined && rows.length) {
    const free = freeStandingTest(strokes, options.freeEnd, layered, lettering);
    const verdict = new Map<Sample, boolean>();
    rows = rows.filter(({ sample }) => {
      if (sample.swatch) return true;
      let ok = verdict.get(sample);
      if (ok === undefined) {
        ok = free(sample);
        verdict.set(sample, ok);
      }
      return ok;
    });
  }
  if (options.maxWords === undefined || !rows.length) return rows;
  return rows.filter(({ label }) => !noteCaption(label, options));
}

/**
 * The lines of text above and below a label, by bands of the sheet: what
 * `paragraphLine` looks through.
 */
function linesIndex(
  labels: readonly Label[],
): (label: Label) => Iterable<Label> {
  const band = 32;
  const byBand = new Map<number, Label[]>();
  for (const label of labels) {
    if (label.vertical) continue;
    const k = Math.floor((label.y0 + label.y1) / 2 / band);
    const list = byBand.get(k);
    if (list) list.push(label);
    else byBand.set(k, [label]);
  }
  return function* (label: Label): Iterable<Label> {
    const k = Math.floor((label.y0 + label.y1) / 2 / band);
    const reach = Math.ceil(((label.y1 - label.y0) * 3) / band);
    for (let dk = -reach; dk <= reach; dk++) yield* byBand.get(k + dk) ?? [];
  };
}

/** How many letters a caption contributes to the direction of the rows. */
function letterWeight(text: string): number {
  let letters = 0;
  for (const c of text) if (/\p{L}/u.test(c)) letters++;
  return letters;
}

/**
 * The long captions read down the sheet, so the rows do too. A page whose
 * `/Rotate` turns an upright drawing puts its legend that way. Short tags
 * along a pipe do not decide it.
 */
function rowsReadDown(labels: readonly Label[]): boolean {
  let across = 0;
  let down = 0;
  for (const label of labels) {
    const letters = letterWeight(label.text);
    if (letters < 2) continue;
    if (label.vertical) down += letters;
    else across += letters;
  }
  return down > across;
}

function turnStrokes(strokes: readonly Stroke[]): Stroke[] {
  return strokes.map((stroke) => {
    const pts = new Array<number>(stroke.pts.length);
    for (let i = 0; i + 1 < stroke.pts.length; i += 2) {
      pts[i] = stroke.pts[i + 1] as number;
      pts[i + 1] = stroke.pts[i] as number;
    }
    return { ...stroke, pts };
  });
}

function turnFills(fills: readonly Fill[]): Fill[] {
  return fills.map((fill) => ({
    ...fill,
    x0: fill.y0,
    y0: fill.x0,
    x1: fill.y1,
    y1: fill.x1,
  }));
}

function turnLabels(labels: readonly Label[]): Label[] {
  return labels.map((label) => {
    const x0 = label.y0;
    const y0 = label.x0;
    const x1 = label.y1;
    const y1 = label.x1;
    return {
      ...label,
      x0,
      y0,
      x1,
      y1,
      vertical: y1 - y0 > (x1 - x0) * 1.2,
    };
  });
}

function unturn(entries: LegendEntry[]): LegendEntry[] {
  for (const entry of entries) {
    const x = entry.x;
    entry.x = entry.y;
    entry.y = x;
    const x0 = entry.x0;
    entry.x0 = entry.y0;
    entry.y0 = x0;
    const x1 = entry.x1;
    entry.x1 = entry.y1;
    entry.y1 = x1;
    if (entry.caption) {
      const [a, b, c, d] = entry.caption;
      entry.caption = [b, a, d, c];
    }
    if (entry.sample) {
      const [a, b, c, d] = entry.sample;
      entry.sample = [b, a, d, c];
    }
    if (entry.line) {
      const [a, b, c, d] = entry.line;
      entry.line = [b, a, d, c];
    }
  }
  entries.sort((a, b) => a.y - b.y || a.x - b.x);
  return entries;
}

/**
 * The part of the segment from a to b inside the box, or null: a wall that
 * crosses a legend's box counts for the length it runs inside it.
 */
function clip(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): [number, number, number, number] | null {
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;
  const edges: Array<[number, number]> = [
    [-dx, ax - x0],
    [dx, x1 - ax],
    [-dy, ay - y0],
    [dy, y1 - ay],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  if (t1 <= t0) return null;
  return [ax + t0 * dx, ay + t0 * dy, ax + t1 * dx, ay + t1 * dy];
}

export function readLegend(
  strokes: readonly Stroke[],
  labels: readonly Label[],
  options: LegendOptions,
  fills: readonly Fill[] = [],
): LegendEntry[] {
  // A legend is one block, so its own rows can set its direction against
  // the plan's labels: a plan drawn turned on the sheet beside an upright
  // legend reads down. Both directions are searched. The direction most
  // captions read is kept unless the other finds a clearly fuller legend:
  // at least four kinds of sample, and twice as many as the first.
  const across = searchLegend(strokes, labels, options, fills);
  const turned = unturn(
    searchLegend(
      turnStrokes(strokes),
      turnLabels(labels),
      options,
      turnFills(fills),
    ),
  );
  const kinds = (entries: LegendEntry[]) =>
    new Set(entries.map((e) => `${e.layer}|${e.color}`)).size;
  const down = rowsReadDown(labels);
  const [read, other] = down ? [turned, across] : [across, turned];
  const k = kinds(other);
  return k >= FULLER_KINDS && k >= 2 * kinds(read) ? other : read;
}

/** The other direction's legend wins with this many kinds, and twice as many. */
const FULLER_KINDS = 4;

/**
 * The line that names a row in place of its caption lies at most this many
 * text heights from it, centre to centre: the next line of the same row.
 */
const STAND_IN_PITCH = 2;

/** The lines that name the rows lie at one offset from their captions, to this share. */
const SAME_OFFSET = 0.25;

/**
 * Captions marked unreliable, each with the whole line that names its row
 * instead. A legend in two languages writes each row twice, one line under
 * the other; when the line level with the sample is marked unreliable (a
 * stroke font's writer lost letters of it, or its font's character map is
 * broken), the other line may still name the row whole. The line is taken
 * only when the pattern is plain:
 * - it reads whole, is no caption of its own (no sample level with it), has
 *   three letters or more and is no note;
 * - it lies under (or over) the caption within two text heights, centre to
 *   centre, over at least half the narrower of the two, with no other row's
 *   caption between them;
 * - every unreliable caption of the column of samples has its own line on the same
 *   side, at one offset (within a quarter);
 * - more rows of the column show a line at that offset on that side than on
 *   the other, two at least, counting rows whose caption reads whole: in
 *   rows spaced evenly, a line under one row is also over the next, and only
 *   the first or last row tells the sides apart. A tie leaves the rows
 *   unnamed.
 * The nearest line alone does not decide: in a legend whose rows lie close,
 * a row's second line can sit nearer the next row's caption than its own.
 * `levelCaptions` turns this off, leaving such rows unnamed, as `unread`.
 */
function standIns(
  labels: readonly Label[],
  rows: ReadonlyMap<number, Sample[]>,
  cell: number,
  options: LegendOptions,
): Map<Label, Label> {
  const found = new Map<Label, Label>();
  if (!labels.some((l) => l.unreliable)) return found;
  // The sample level with a label, as a caption pairs with it, nearest first.
  const levelSample = (label: Label): Sample | null => {
    const cy = (label.y0 + label.y1) / 2;
    const half = (label.y1 - label.y0) / 2;
    const k = Math.floor(cy / cell);
    let best: Sample | null = null;
    let bestGap = Infinity;
    for (const dk of [-1, 0, 1])
      for (const sample of rows.get(k + dk) ?? []) {
        if (cy < sample.y0 - half * 0.9 || cy > sample.y1 + half * 0.9)
          continue;
        const gap =
          sample.x1 <= label.x0
            ? label.x0 - sample.x1
            : sample.x0 >= label.x1
              ? sample.x0 - label.x1
              : -1;
        if (gap < 0 || gap > options.reach || gap >= bestGap) continue;
        best = sample;
        bestGap = gap;
      }
    return best;
  };
  const captions: Array<{ label: Label; sample: Sample }> = [];
  const lines: Label[] = [];
  for (const label of labels) {
    if (label.vertical) continue;
    const sample = levelSample(label);
    if (sample) captions.push({ label, sample });
    else if (
      !label.unreliable &&
      [...label.text].filter((c) => /\p{L}/u.test(c)).length >= 3 &&
      !noteCaption(label, options)
    )
      lines.push(label);
  }
  const doubts = captions.filter(({ label }) => label.unreliable);
  if (!doubts.length || !lines.length) return found;
  const mid = (l: Label) => (l.y0 + l.y1) / 2;
  const over = (a: Label, b: Label) =>
    Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) >=
    0.5 * Math.min(a.x1 - a.x0, b.x1 - b.x0);
  // The nearest whole line on one side of a caption, unless another row's
  // caption lies between them.
  const lineFor = (label: Label, side: number): Label | null => {
    const h = label.y1 - label.y0;
    let best: Label | null = null;
    let bestDy = Infinity;
    for (const line of lines) {
      const dy = (mid(line) - mid(label)) * side;
      if (dy <= 0 || dy >= bestDy) continue;
      if (dy > STAND_IN_PITCH * Math.max(h, line.y1 - line.y0)) continue;
      if (!over(label, line)) continue;
      best = line;
      bestDy = dy;
    }
    if (!best) return null;
    const between = captions.some(({ label: other }) => {
      if (other === label || !over(other, label)) return false;
      const dy = (mid(other) - mid(label)) * side;
      return dy > 0 && dy < bestDy;
    });
    return between ? null : best;
  };
  const sameColumn = (a: Sample, b: Sample) =>
    Math.abs(a.x0 - b.x0) <= 6 &&
    Math.abs(a.x1 - a.x0 - (b.x1 - b.x0)) <= Math.max(4, (b.x1 - b.x0) * 0.1);
  const groups: Array<typeof doubts> = [];
  for (const doubt of doubts) {
    const group = groups.find((g) =>
      sameColumn((g[0] as (typeof doubts)[number]).sample, doubt.sample),
    );
    if (group) group.push(doubt);
    else groups.push([doubt]);
  }
  const taken = new Set<Label>();
  for (const group of groups) {
    const first = (group[0] as (typeof doubts)[number]).sample;
    const column = captions.filter(({ sample }) => sameColumn(first, sample));
    // On one side: the line of each caption that lost letters, and how many
    // rows of the column, these and those that read whole, show a line at
    // the same offset.
    const side = (way: number) => {
      const picks = new Map<Label, Label>();
      const offsets: number[] = [];
      for (const { label } of group) {
        const line = lineFor(label, way);
        if (!line || taken.has(line) || [...picks.values()].includes(line))
          return { picks: null, showing: 0 };
        picks.set(label, line);
        offsets.push(mid(line) - mid(label));
      }
      const middle = [...offsets].sort((a, b) => a - b)[
        Math.floor(offsets.length / 2)
      ] as number;
      const tolerance = Math.max(2, Math.abs(middle) * SAME_OFFSET);
      if (offsets.some((o) => Math.abs(o - middle) > tolerance))
        return { picks: null, showing: 0 };
      let showing = 0;
      for (const { label } of column) {
        const line = lineFor(label, way);
        if (line && Math.abs(mid(line) - mid(label) - middle) <= tolerance)
          showing++;
      }
      return { picks, showing };
    };
    const under = side(1);
    const above = side(-1);
    const best = under.showing > above.showing ? under : above;
    if (under.showing === above.showing || best.showing < 2) continue;
    for (const [label, line] of best.picks ?? []) {
      found.set(label, line);
      taken.add(line);
    }
  }
  return found;
}

function searchLegend(
  strokes: readonly Stroke[],
  given: readonly Label[],
  options: LegendOptions,
  fills: readonly Fill[],
): LegendEntry[] {
  const buckets = new Map<string, Stroke[]>();
  for (const stroke of strokes) {
    const key = `${stroke.layer}|${stroke.color}`;
    const list = buckets.get(key);
    if (list) list.push(stroke);
    else buckets.set(key, [stroke]);
  }
  const cell = 64;
  // Stroke-font text is drawn as strokes too. A layer and colour whose strokes
  // mostly sit inside label boxes is lettering, and holds no samples.
  const boxes = new Map<number, Label[]>();
  for (const label of given) {
    // Lettering is small. A box that covers many cells is not a text line.
    if (label.x1 - label.x0 > cell * 24 || label.y1 - label.y0 > cell * 24)
      continue;
    for (
      let gx = Math.floor(label.x0 / cell);
      gx <= Math.floor(label.x1 / cell);
      gx++
    ) {
      for (
        let gy = Math.floor(label.y0 / cell);
        gy <= Math.floor(label.y1 / cell);
        gy++
      ) {
        const k = gx * 100_003 + gy;
        const list = boxes.get(k);
        if (list) list.push(label);
        else boxes.set(k, [label]);
      }
    }
  }
  const inLabel = (x: number, y: number): boolean =>
    !!boxes
      .get(Math.floor(x / cell) * 100_003 + Math.floor(y / cell))
      ?.some(
        (l) => x >= l.x0 - 1 && x <= l.x1 + 1 && y >= l.y0 - 1 && y <= l.y1 + 1,
      );
  const isLettering = (list: Stroke[]): boolean => {
    let inside = 0;
    for (const stroke of list) {
      const p = stroke.pts;
      const x = ((p[0] as number) + (p[p.length - 2] as number)) / 2;
      const y = ((p[1] as number) + (p[p.length - 1] as number)) / 2;
      if (inLabel(x, y)) inside++;
    }
    return inside > list.length * 0.25;
  };
  // Over the whole sheet, the background drawn by others holds no sample.
  // Inside a box the caller drew round the legend, every layer counts.
  const background = (layer: number): boolean =>
    options.aligned && !!options.background?.(layer);
  const rows = new Map<number, Sample[]>();
  const add = (sample: Sample) => {
    const k = Math.floor(sample.y / cell);
    const row = rows.get(k);
    if (row) row.push(sample);
    else rows.set(k, [sample]);
  };
  // On a sheet that keeps no layers, walls, furniture, grids and text share
  // the greys and black, so a grey or black line beside a room's name or a
  // tag is no sample: only a colour names a system there.
  const layered = strokes.some((s) => s.layer >= 0);
  for (const list of buckets.values()) {
    const first = list[0] as Stroke;
    if (!layered && isGrey(first.color)) continue;
    if (background(first.layer)) continue;
    if (isLettering(list)) continue;
    for (const run of buildRuns(segmentsOf(list), { gap: options.gap })) {
      if (Math.abs(run.y1 - run.y0) > 1) continue;
      if (run.length < options.minSample || run.length > options.maxSample)
        continue;
      const y = (run.y0 + run.y1) / 2;
      add({
        layer: first.layer,
        color: first.color,
        x0: Math.min(run.x0, run.x1),
        x1: Math.max(run.x0, run.x1),
        y,
        y0: y,
        y1: y,
        swatch: false,
      });
    }
  }
  // A swatch: a small filled box in a colour, as long as a sample line.
  const maxSwatch = options.maxSwatch ?? 0;
  for (const fill of fills) {
    if (isGrey(fill.color)) continue;
    if (background(fill.layer)) continue;
    const length = fill.x1 - fill.x0;
    if (length < options.minSample || length > options.maxSample) continue;
    if (fill.y1 - fill.y0 > maxSwatch) continue;
    add({
      layer: fill.layer,
      color: fill.color,
      x0: fill.x0,
      x1: fill.x1,
      y: (fill.y0 + fill.y1) / 2,
      y0: fill.y0,
      y1: fill.y1,
      swatch: true,
      picture: fill.picture === true,
    });
  }
  // A caption marked unreliable is named by the whole line the legend writes
  // under or over every such row, as a legend in two languages does. The
  // line stands in as the caption, at the caption's place, and is no caption
  // of its own.
  const standIn = options.levelCaptions
    ? new Map<Label, Label>()
    : standIns(given, rows, cell, options);
  const used = new Set(standIn.values());
  const lineOf = new Map<Label, Label>();
  const labels: Label[] = [];
  for (const label of given) {
    if (used.has(label)) continue;
    const line = standIn.get(label);
    if (!line) {
      labels.push(label);
      continue;
    }
    const caption: Label = { ...label, text: line.text, unreliable: false };
    lineOf.set(caption, line);
    labels.push(caption);
  }
  type Pair = { label: Label; sample: Sample };
  let pairs: Pair[] = [];
  const shortCodes: Pair[] = [];
  for (const label of labels) {
    // A broken font map spells the wrong letters. Do not name a row from it.
    if (label.unreliable) continue;
    const text = label.text.trim();
    // A caption is words, not a number or a single mark. Beside a swatch a
    // code of two letters, such as DR or CW, names the system too.
    const letters = [...text].filter((c) => /\p{L}/u.test(c)).length;
    const code =
      letters < 3 &&
      /^(?:\p{Lu}{2}|\p{Lu}[\p{Lu}\d.]*[./_-][\p{Lu}\d]+|\p{Lu}\d+)$/u.test(
        text,
      );
    if (letters < 2 && !code) continue;
    if (label.vertical) continue;
    const cy = (label.y0 + label.y1) / 2;
    const half = (label.y1 - label.y0) / 2;
    const k = Math.floor(cy / cell);
    for (const dk of [-1, 0, 1]) {
      for (const sample of rows.get(k + dk) ?? []) {
        if (letters < 3 && !sample.swatch && !code) continue;
        if (cy < sample.y0 - half * 0.9 || cy > sample.y1 + half * 0.9)
          continue;
        const gap =
          sample.x1 <= label.x0
            ? label.x0 - sample.x1
            : sample.x0 >= label.x1
              ? sample.x0 - label.x1
              : -1;
        if (gap < 0 || gap > options.reach) continue;
        if (letters >= 3 || (sample.swatch && letters >= 2))
          pairs.push({ label, sample });
        else shortCodes.push({ label, sample });
      }
    }
  }
  const atSample = new Map<Sample, Set<Label>>();
  for (const { label, sample } of [...pairs, ...shortCodes]) {
    const line = atSample.get(sample) ?? new Set<Label>();
    line.add(label);
    atSample.set(sample, line);
  }
  if (options.aligned)
    pairs = plainRows(pairs, strokes, options, layered, inLabel);
  let kept = pairs;
  if (options.aligned) {
    // A legend's samples are one length and start in one column, to a point
    // or so as a plotter rounds them. The column whose samples show the most
    // systems is the legend.
    interface Column {
      labels: Set<Label>;
      /** The layers and colours its samples are drawn in. */
      kinds: Set<string>;
      x0: number;
      length: number;
      /**
       * Most of its rows are filled swatches: a short line of the plan that
       * happens to start in the column does not make it a column of lines.
       */
      swatch: boolean;
      swatches: Set<Label>;
      lines: Set<Label>;
    }
    // A legend of pictures may centre samples of two lengths on one line: a
    // picture whose middle is the column's, half to twice its length, is in
    // the column too. A filled path is not: a piece of a band pipe in the
    // plan can be centred on a column by chance.
    const fits = (column: Column, sample: Sample) => {
      const length = sample.x1 - sample.x0;
      if (
        Math.abs(sample.x0 - column.x0) <= 6 &&
        Math.abs(length - column.length) <= Math.max(4, column.length * 0.1)
      )
        return true;
      return (
        sample.picture === true &&
        column.swatch &&
        Math.abs(
          (sample.x0 + sample.x1) / 2 - (column.x0 + column.length / 2),
        ) <= CENTRED &&
        length >= column.length / 2 &&
        length <= column.length * 2
      );
    };
    const columns: Column[] = [];
    for (const { label, sample } of pairs) {
      const kind = `${sample.layer}|${sample.color}`;
      const column = columns.find((c) => fits(c, sample));
      if (column) {
        column.labels.add(label);
        column.kinds.add(kind);
        (sample.swatch ? column.swatches : column.lines).add(label);
        column.swatch = column.swatches.size > column.lines.size;
      } else
        columns.push({
          labels: new Set([label]),
          kinds: new Set([kind]),
          x0: sample.x0,
          length: sample.x1 - sample.x0,
          swatch: sample.swatch,
          swatches: new Set(sample.swatch ? [label] : []),
          lines: new Set(sample.swatch ? [] : [label]),
        });
    }
    // A legend sits apart from the plan: inside the box round its rows,
    // other line work than its samples and its captions' lettering is a few
    // rules of a table at most. Room names, level or pipe tags beside lines
    // of the plan sit among walls, furniture and pipes. A legend drawn over
    // the plan still names its systems: at least half its captions say what
    // a system carries.
    const apart = (rows: Pair[]): boolean => {
      const captions = new Set(rows.map(({ label }) => label));
      let named = 0;
      for (const label of captions) if (SYSTEM_WORD.test(label.text)) named++;
      if (named * 2 >= captions.size) return true;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      const kinds = new Set<string>();
      for (const { label, sample } of rows) {
        x0 = Math.min(x0, label.x0, sample.x0);
        y0 = Math.min(y0, label.y0, sample.y0);
        x1 = Math.max(x1, label.x1, sample.x1);
        y1 = Math.max(y1, label.y1, sample.y1);
        kinds.add(`${sample.layer}|${sample.color}`);
      }
      const area = (x1 - x0) * (y1 - y0);
      if (!(area > 0)) return true;
      let other = 0;
      for (const stroke of strokes) {
        if (kinds.has(`${stroke.layer}|${stroke.color}`)) continue;
        const p = stroke.pts;
        for (let i = 0; i + 3 < p.length; i += 2) {
          const piece = clip(
            p[i] as number,
            p[i + 1] as number,
            p[i + 2] as number,
            p[i + 3] as number,
            x0,
            y0,
            x1,
            y1,
          );
          if (!piece) continue;
          const [ax, ay, bx, by] = piece;
          const x = (ax + bx) / 2;
          const y = (ay + by) / 2;
          // A caption's own lettering is no plan.
          const near = boxes.get(
            Math.floor(x / cell) * 100_003 + Math.floor(y / cell),
          );
          if (
            near?.some(
              (l) =>
                x >= l.x0 - 1 &&
                x <= l.x1 + 1 &&
                y >= l.y0 - 1 &&
                y <= l.y1 + 1,
            )
          )
            continue;
          other += Math.hypot(bx - ax, by - ay);
        }
      }
      return other <= area * PLAN_INK;
    };
    // A legend shows many systems, so its samples differ; a table of notes
    // with ruled lines does not. The column whose samples show the most
    // systems is the legend, unless, on a sheet that keeps no layers, its
    // rows lie in the plan: then the next column is tried.
    const ranked = [...columns].sort(
      (a, b) => b.kinds.size - a.kinds.size || b.labels.size - a.labels.size,
    );
    let linesNear: ((label: Label) => Iterable<Label>) | undefined;
    const rowsOf = (column: Column): Pair[] | null => {
      // Two filled swatches of different colours are a legend. A line sample
      // needs a third row, so two ruled lines of a notes table are not one.
      if (column.kinds.size < 2) return null;
      const minRows = column.swatch ? 2 : 3;
      if (column.labels.size < minRows) return null;
      let kept: Pair[];
      // Its captions line up on one edge: the left for Latin text, the right
      // for Hebrew. A row whose caption lines up there belongs to the legend
      // even when its sample is indented, if the sample is the legend's length.
      const median = (values: number[]) =>
        [...values].sort((a, b) => a - b)[
          Math.floor(values.length / 2)
        ] as number;
      const left = median([...column.labels].map((l) => l.x0));
      const right = median([...column.labels].map((l) => l.x1));
      const aligned = (label: Label) =>
        Math.abs(label.x0 - left) <= 4 || Math.abs(label.x1 - right) <= 4;
      const legendLength = (sample: Sample) =>
        Math.abs(sample.x1 - sample.x0 - column.length) <=
        Math.max(4, column.length * 0.1);
      // A column of filled swatches admits only swatches: a short line of the
      // plan beside a caption has the swatch's length, but is no swatch.
      const belongs = ({ label, sample }: { label: Label; sample: Sample }) =>
        (!column.swatch || sample.swatch) &&
        (fits(column, sample) || (aligned(label) && legendLength(sample)));
      // The legend runs on while its rows follow each other closely: from the
      // column's own rows, a row joins when it is within 60 points of the
      // legend so far. A line of the background plan that happens to cross a
      // caption's row is neither the legend's length nor in its column. A row
      // whose sample is not in the column joins only when the sample starts
      // inside the rows kept so far, widened by one sample's length: a plan
      // label far to the side does not widen the legend.
      const candidates = pairs.filter(belongs);
      let top = Infinity;
      let bottom = -Infinity;
      let west = Infinity;
      let east = -Infinity;
      for (const { label, sample } of pairs) {
        if (!column.labels.has(label) || !fits(column, sample)) continue;
        if (column.swatch && !sample.swatch) continue;
        top = Math.min(top, label.y0);
        bottom = Math.max(bottom, label.y1);
        west = Math.min(west, label.x0, sample.x0);
        east = Math.max(east, label.x1, sample.x1);
      }
      const inFrame = ({ sample }: { sample: Sample }) =>
        fits(column, sample) ||
        (sample.x0 >= west - column.length &&
          sample.x0 <= east + column.length);
      const inside = new Set<(typeof pairs)[number]>();
      for (let grew = true; grew; ) {
        grew = false;
        for (const pair of candidates) {
          if (inside.has(pair) || !inFrame(pair)) continue;
          if (pair.label.y1 >= top - 60 && pair.label.y0 <= bottom + 60) {
            inside.add(pair);
            top = Math.min(top, pair.label.y0);
            bottom = Math.max(bottom, pair.label.y1);
            west = Math.min(west, pair.label.x0, pair.sample.x0);
            east = Math.max(east, pair.label.x1, pair.sample.x1);
            grew = true;
          }
        }
      }
      kept = candidates.filter((pair) => inside.has(pair));
      // One sample per caption: the one that fits the column best, by where
      // it starts and then by its length. A sample drawn over the same span,
      // such as a filled band and its outline, is the same sample, and stays.
      const misfit = (sample: Sample) => [
        Math.abs(sample.x0 - column.x0),
        Math.abs(sample.x1 - sample.x0 - column.length),
      ];
      const bestOf = new Map<Label, (typeof pairs)[number]>();
      for (const pair of kept) {
        const had = bestOf.get(pair.label);
        if (!had) {
          bestOf.set(pair.label, pair);
          continue;
        }
        const [a0, a1] = misfit(pair.sample) as [number, number];
        const [b0, b1] = misfit(had.sample) as [number, number];
        if (a0 < b0 || (a0 === b0 && a1 < b1)) bestOf.set(pair.label, pair);
      }
      const sameSample = (a: Sample, b: Sample) =>
        Math.abs(a.x0 - b.x0) <= SAME_SPAN &&
        Math.abs(a.x1 - b.x1) <= SAME_SPAN &&
        a.y0 <= b.y1 + SAME_SPAN &&
        b.y0 <= a.y1 + SAME_SPAN;
      kept = kept.filter((pair) => {
        const best = bestOf.get(pair.label);
        return (
          best === pair || (!!best && sameSample(pair.sample, best.sample))
        );
      });
      // A caption reads the sample nearest it on its row. With another label
      // between them, such as the code beside a swatch, the far label is a
      // note of the plan, unless it lines up with other rows' captions, as a
      // caption written after its code does.
      const lined = (label: Label) =>
        kept.some(
          (pair) =>
            pair.label !== label &&
            (Math.abs(pair.label.x0 - label.x0) <= 4 ||
              Math.abs(pair.label.x1 - label.x1) <= 4),
        );
      kept = kept.filter(
        ({ label, sample }) =>
          !captionBetween(label, sample, labels) || lined(label),
      );
      // A sample drawn as several pieces, such as a line between two dashes,
      // matches no single length. Keep the caption when the pieces together
      // cover the column, and take the colour through the middle. A column of
      // swatches takes no such line.
      const keptLabels = new Set(kept.map((pair) => pair.label));
      const pieces = strokes.filter(
        (s) => (layered || !isGrey(s.color)) && !background(s.layer),
      );
      for (const label of column.swatch ? [] : labels) {
        if (label.unreliable || keptLabels.has(label) || label.vertical)
          continue;
        if ([...label.text.trim()].filter((c) => /\p{L}/u.test(c)).length < 3)
          continue;
        if (label.y1 < top - 60 || label.y0 > bottom + 60) continue;
        if (!aligned(label)) continue;
        if (noteCaption(label, options)) continue;
        const sample = compositeSample(label, pieces, column);
        if (sample) kept.push({ label, sample });
      }
      kept = kept.filter(({ label }) => !planNote(label, labels, kept));
      // A line of a paragraph of notes is no caption. Every row is known by
      // now, those whose sample is drawn in pieces too.
      if (options.maxWords !== undefined) {
        linesNear ??= linesIndex(labels);
        const near = linesNear;
        const sampled = new Set(kept.map(({ label }) => label));
        kept = kept.filter(({ label }) => !paragraphLine(label, near, sampled));
      }
      // What is left must still be a legend by the same test as the column.
      const keptKinds = new Set(
        kept.map(({ sample }) => `${sample.layer}|${sample.color}`),
      );
      const keptRows = new Set(kept.map(({ label }) => label));
      if (keptKinds.size < 2 || keptRows.size < minRows) return null;
      return kept;
    };
    kept = [];
    for (const column of ranked) {
      const rows = rowsOf(column);
      if (!rows) return [];
      if (layered || apart(rows)) {
        kept = rows;
        break;
      }
    }
    if (!kept.length) return [];
  }
  // A code and its words can be separate text objects. Pair them only
  // where one sample has an unambiguous code and description on its row.
  const paired = new Map<Sample, { code: Label; words: Label }>();
  const mid = (l: Label) => (l.y0 + l.y1) / 2;
  const pairCaption = (sample: Sample) => {
    if (paired.has(sample)) return;
    const line = [...(atSample.get(sample) ?? [])];
    const codes = line.filter((l) => LEGEND_CODE.test(l.text.trim()));
    const words = line.filter(
      (l) => !LEGEND_CODE.test(l.text.trim()) && captionWords(l.text) > 0,
    );
    const [code] = codes;
    const [description] = words;
    if (
      !code ||
      !description ||
      codes.length !== 1 ||
      words.length !== 1 ||
      code.x0 >= sample.x1 !== description.x0 >= sample.x1 ||
      (code.x1 > description.x0 && description.x1 > code.x0) ||
      Math.abs(mid(code) - mid(description)) >
        Math.min(code.y1 - code.y0, description.y1 - description.y0) / 2
    )
      return;
    paired.set(sample, { code, words: description });
  };
  for (const { sample } of kept) pairCaption(sample);

  // Short codes supplement an existing legend column. They cannot make
  // one on their own or let a nearby plan tag name a different colour.
  const ordinary = kept.filter(({ label }) =>
    /\p{L}.*\p{L}.*\p{L}/u.test(label.text),
  );
  const codeLabels = new Set(kept.map(({ label }) => label));
  const columnRows = [
    ...ordinary,
    ...[...paired].map(([sample, p]) => ({ sample, label: p.code })),
  ];
  const sameColumn = (a: Pair, b: Pair) => {
    const aLength = a.sample.x1 - a.sample.x0;
    const bLength = b.sample.x1 - b.sample.x0;
    return (
      a.sample.color === b.sample.color &&
      a.sample.swatch === b.sample.swatch &&
      Math.abs(a.sample.x0 - b.sample.x0) <= 4 &&
      Math.abs(aLength - bLength) <= Math.max(4, bLength * 0.1) &&
      (Math.abs(a.label.x0 - b.label.x0) <= 4 ||
        Math.abs(a.label.x1 - b.label.x1) <= 4)
    );
  };
  for (const pair of shortCodes) {
    if (codeLabels.has(pair.label)) continue;
    if (captionBetween(pair.label, pair.sample, labels)) continue;
    if (
      !columnRows.some(
        (row) =>
          sameColumn(pair, row) &&
          Math.abs(pair.sample.y - row.sample.y) <= 120,
      )
    )
      continue;
    kept.push(pair);
    codeLabels.add(pair.label);
    pairCaption(pair.sample);
  }
  const seen = new Set<string>();
  const entries: LegendEntry[] = [];
  for (const { label, sample } of kept) {
    const key = `${label.x0},${label.y0}|${sample.layer}|${sample.color}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // A row named by the line under its caption takes that line in its box.
    const line = lineOf.get(label);
    const x0 = Math.min(label.x0, line?.x0 ?? label.x0);
    const y0 = Math.min(label.y0, line?.y0 ?? label.y0);
    const x1 = Math.max(label.x1, line?.x1 ?? label.x1);
    const y1 = Math.max(label.y1, line?.y1 ?? label.y1);
    const pair = paired.get(sample);
    const part = pair && (label === pair.code || label === pair.words);
    const other = part ? (label === pair.code ? pair.words : pair.code) : null;
    entries.push({
      text: label.text.trim(),
      ...(part
        ? { scopeCaption: `${pair.code.text.trim()} ${pair.words.text.trim()}` }
        : {}),
      layer: sample.layer,
      color: sample.color,
      x: (label.x0 + label.x1) / 2,
      y: (label.y0 + label.y1) / 2,
      x0: Math.min(x0, sample.x0, other?.x0 ?? x0),
      y0: Math.min(y0, sample.y0, other?.y0 ?? y0),
      x1: Math.max(x1, sample.x1, other?.x1 ?? x1),
      y1: Math.max(y1, sample.y1, other?.y1 ?? y1),
      swatch: sample.swatch,
      caption: [label.x0, label.y0, label.x1, label.y1],
      sample: [sample.x0, sample.y0, sample.x1, sample.y1],
      ...(line ? { line: [line.x0, line.y0, line.x1, line.y1] } : {}),
    });
  }
  entries.sort((a, b) => a.y - b.y || a.x - b.x);
  return entries;
}

/** What a legend row found over the whole sheet holds for it. */
export interface RowEvidence {
  /** Its caption names a system, by a word or a code. */
  named: boolean;
  /** Its sample's style is drawn on the plan too, outside the legend. */
  onPlan: boolean;
  /** No row with another caption has its style. */
  own: boolean;
  /**
   * One of its captions is a tag (`tagCaption`): a flow or a duct size. A
   * tag row names a system only by a word, never by a code, as a tag's code
   * is the piece of equipment it marks, and it earns nothing for its style.
   */
  tag: boolean;
}

export interface LegendConfidence {
  /** From 0 to 1: the mean of the rows' evidence. */
  score: number;
  confirmed: boolean;
  rows: RowEvidence[];
  /** What counts against the legend, in short phrases. */
  doubts: string[];
}

/**
 * A legend found over the whole sheet is confirmed at this score. A row
 * scores 1 when its caption names a system and its style is on the plan;
 * 0.75 when it names a system this sheet does not draw, as a project's
 * legend lists every system and a sheet draws some; 0.5 when it names none
 * but its style is on the plan and is its own (no other caption has it,
 * and it has no other style), and is no tag (`tagCaption`); and 0
 * otherwise. Half means the rows are, on the whole, a key: a legend in any
 * language passes when each row has its own style on the plan, while tags,
 * notes and furniture names beside lines of one style do not. A tag row's
 * code names no system: an airflow tag beside its box's code (`VMAL-100`)
 * and a duct size are no key, however their styles fall.
 */
export const LEGEND_CONFIDENCE = 0.5;

/** What a row that names a system the sheet does not draw scores. */
const NAMED_OFF_PLAN = 0.75;

/**
 * How sure the legend found over the whole sheet is: whether its captions
 * name systems, whether its styles are drawn on the plan outside its box,
 * and whether each caption has a style of its own. `minInk` is how much ink
 * of a style, in points, outside the box shows it on the plan.
 */
export function legendConfidence(
  entries: readonly LegendEntry[],
  strokes: readonly Stroke[],
  fills: readonly Fill[],
  minInk: number,
): LegendConfidence {
  if (!entries.length)
    return { score: 0, confirmed: false, rows: [], doubts: [] };
  const bx0 = Math.min(...entries.map((e) => e.x0));
  const by0 = Math.min(...entries.map((e) => e.y0));
  const bx1 = Math.max(...entries.map((e) => e.x1));
  const by1 = Math.max(...entries.map((e) => e.y1));
  const outside = (x: number, y: number) =>
    x < bx0 || x > bx1 || y < by0 || y > by1;
  // Ink outside the box, by layer and colour, and by colour alone.
  const byStyle = new Map<string, number>();
  const byColour = new Map<number, number>();
  const add = (layer: number, color: number, length: number) => {
    const key = `${layer}|${color}`;
    byStyle.set(key, (byStyle.get(key) ?? 0) + length);
    byColour.set(color, (byColour.get(color) ?? 0) + length);
  };
  for (const stroke of strokes) {
    const p = stroke.pts;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i] as number;
      const ay = p[i + 1] as number;
      const bx = p[i + 2] as number;
      const by = p[i + 3] as number;
      if (!outside((ax + bx) / 2, (ay + by) / 2)) continue;
      add(stroke.layer, stroke.color, Math.hypot(bx - ax, by - ay));
    }
  }
  for (const fill of fills)
    if (outside((fill.x0 + fill.x1) / 2, (fill.y0 + fill.y1) / 2))
      add(
        fill.layer,
        fill.color,
        Math.max(fill.x1 - fill.x0, fill.y1 - fill.y0),
      );
  // One row of the legend may be written as several captions of one style:
  // a caption on two lines, or a material written beside the name on the
  // same line. They are one row, and the row names a system when one of
  // its captions does.
  const groups = rowGroups(entries);
  const styleGroups = new Map<string, Set<number>>();
  entries.forEach((e, i) => {
    const key = `${e.layer}|${e.color}`;
    const set = styleGroups.get(key) ?? new Set<number>();
    set.add(groups[i] as number);
    styleGroups.set(key, set);
  });
  // A caption read beside samples of two styles in two places is no row of
  // its own either: it is a note among lines of the plan. A legend gives
  // each caption one sample; a filled band and its outline over the same
  // span are one sample.
  const spansOfCaption = new Map<string, Array<[number, number]>>();
  for (const e of entries) {
    const at = `${e.text}|${Math.round(e.x)},${Math.round(e.y)}`;
    const spans = spansOfCaption.get(at) ?? [];
    const [sx0, , sx1] = e.sample ?? [e.x0, e.y0, e.x1, e.y1];
    if (
      !spans.some(
        ([a, b]) =>
          Math.abs(a - sx0) <= SAME_SPAN && Math.abs(b - sx1) <= SAME_SPAN,
      )
    )
      spans.push([sx0, sx1]);
    spansOfCaption.set(at, spans);
  }
  const ambiguous = new Set<number>();
  entries.forEach((e, i) => {
    const at = `${e.text}|${Math.round(e.x)},${Math.round(e.y)}`;
    if ((spansOfCaption.get(at)?.length ?? 0) > 1)
      ambiguous.add(groups[i] as number);
  });
  const tagGroup = new Set<number>();
  entries.forEach((e, i) => {
    if (tagCaption(e.text)) tagGroup.add(groups[i] as number);
  });
  const namedGroup = new Set<number>();
  entries.forEach((e, i) => {
    const g = groups[i] as number;
    if (
      SYSTEM_WORD.test(e.text) ||
      (!tagGroup.has(g) && SYSTEM_CODE.test(e.text.trim()))
    )
      namedGroup.add(g);
  });
  const evidence = new Map<number, RowEvidence>();
  entries.forEach((e, i) => {
    const g = groups[i] as number;
    if (evidence.has(g)) return;
    const key = `${e.layer}|${e.color}`;
    const ink = e.swatch
      ? (byColour.get(e.color) ?? 0)
      : (byStyle.get(key) ?? 0);
    evidence.set(g, {
      named: namedGroup.has(g),
      onPlan: ink >= minInk,
      own: (styleGroups.get(key)?.size ?? 0) <= 1 && !ambiguous.has(g),
      tag: tagGroup.has(g),
    });
  });
  const rows: RowEvidence[] = [...evidence.values()];
  const points = rows.map((r): number =>
    r.named
      ? r.onPlan
        ? 1
        : NAMED_OFF_PLAN
      : r.onPlan && r.own && !r.tag
        ? 0.5
        : 0,
  );
  const score =
    Math.round((points.reduce((t, v) => t + v, 0) / rows.length) * 100) / 100;
  const doubts: string[] = [];
  const n = rows.length;
  if (n < entries.length) doubts.push(`${entries.length} lines in ${n} rows`);
  const named = rows.filter((r) => r.named).length;
  const off = rows.filter((r) => !r.onPlan).length;
  const shared = rows.filter((r) => !r.own).length;
  if (named * 2 < n) doubts.push(`${named} of ${n} rows name a system`);
  if (off) doubts.push(`${off} of ${n} styles are not drawn on the plan`);
  if (shared * 2 > n)
    doubts.push(`${shared} of ${n} rows share a style with another`);
  const tags = rows.filter((r) => r.tag && !r.named).length;
  if (tags)
    doubts.push(
      `${tags} of ${n} rows ${tags === 1 ? 'is a tag' : 'are tags'}, a flow or a duct size, not a system`,
    );
  return { score, confirmed: score >= LEGEND_CONFIDENCE, rows, doubts };
}

/**
 * Which row each entry belongs to: entries of one style whose captions lie
 * on one line, or one just under the other and lined up on an edge, are one
 * row. The numbers are the index of each row's first entry.
 */
function rowGroups(entries: readonly LegendEntry[]): number[] {
  const parent = entries.map((_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] as number;
    parent[i] = r;
    return r;
  };
  const boxOf = (e: LegendEntry) =>
    e.caption ?? ([e.x, e.y, e.x, e.y] as [number, number, number, number]);
  for (let i = 0; i < entries.length; i++)
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i] as LegendEntry;
      const b = entries[j] as LegendEntry;
      if (a.layer !== b.layer || a.color !== b.color) continue;
      const [ax0, ay0, ax1, ay1] = boxOf(a);
      const [bx0, by0, bx1, by1] = boxOf(b);
      const h = Math.max(ay1 - ay0, by1 - by0, 1);
      const oneLine = Math.abs((ay0 + ay1) / 2 - (by0 + by1) / 2) <= h / 2;
      const gap = by0 >= ay0 ? by0 - ay1 : ay0 - by1;
      const underneath =
        gap >= -h * 0.2 &&
        gap <= h * (LINE_PITCH - 1) &&
        (Math.abs(ax0 - bx0) <= h || Math.abs(ax1 - bx1) <= h);
      if (oneLine || underneath) parent[find(j)] = find(i);
    }
  return entries.map((_, i) => find(i));
}
