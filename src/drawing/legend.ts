// A legend row is a caption with a short sample line beside it, and the
// sample is drawn on the layer it stands for. Pairing each caption with the
// sample on its row says which layer and colour carries which system, in the
// drawing's own words. Where pipes are drawn as filled bands, the sample is
// a filled swatch in the pipe's colour instead. A turned page draws those
// rows down the sheet. The legend is searched both ways, across and down,
// and the boxes are reported in the sheet's own coordinates.

import { type Fill, isGrey, type Label, type Stroke } from './model.ts';
import { buildRuns, segmentsOf } from './runs.ts';

export interface LegendEntry {
  text: string;
  layer: number;
  color: number;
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
}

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

function searchLegend(
  strokes: readonly Stroke[],
  labels: readonly Label[],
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
  for (const label of labels) {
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
  const isLettering = (list: Stroke[]): boolean => {
    let inside = 0;
    for (const stroke of list) {
      const p = stroke.pts;
      const x = ((p[0] as number) + (p[p.length - 2] as number)) / 2;
      const y = ((p[1] as number) + (p[p.length - 1] as number)) / 2;
      const near = boxes.get(
        Math.floor(x / cell) * 100_003 + Math.floor(y / cell),
      );
      if (
        near?.some(
          (l) =>
            x >= l.x0 - 1 && x <= l.x1 + 1 && y >= l.y0 - 1 && y <= l.y1 + 1,
        )
      )
        inside++;
    }
    return inside > list.length * 0.25;
  };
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
  const pairs: Array<{ label: Label; sample: Sample }> = [];
  for (const label of labels) {
    // A broken font map spells the wrong letters. Do not name a row from it.
    if (label.unreliable) continue;
    const text = label.text.trim();
    // A caption is words, not a number or a single mark. Beside a swatch a
    // code of two letters, such as DR or CW, names the system too.
    const letters = [...text].filter((c) => /\p{L}/u.test(c)).length;
    if (letters < 2) continue;
    if (label.vertical) continue;
    const cy = (label.y0 + label.y1) / 2;
    const half = (label.y1 - label.y0) / 2;
    const k = Math.floor(cy / cell);
    for (const dk of [-1, 0, 1]) {
      for (const sample of rows.get(k + dk) ?? []) {
        if (letters < 3 && !sample.swatch) continue;
        if (cy < sample.y0 - half * 0.9 || cy > sample.y1 + half * 0.9)
          continue;
        const gap =
          sample.x1 <= label.x0
            ? label.x0 - sample.x1
            : sample.x0 >= label.x1
              ? sample.x0 - label.x1
              : -1;
        if (gap < 0 || gap > options.reach) continue;
        pairs.push({ label, sample });
      }
    }
  }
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
    type Pair = (typeof pairs)[number];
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
      const pieces = layered
        ? strokes
        : strokes.filter((s) => !isGrey(s.color));
      for (const label of column.swatch ? [] : labels) {
        if (label.unreliable || keptLabels.has(label) || label.vertical)
          continue;
        if ([...label.text.trim()].filter((c) => /\p{L}/u.test(c)).length < 3)
          continue;
        if (label.y1 < top - 60 || label.y0 > bottom + 60) continue;
        if (!aligned(label)) continue;
        const sample = compositeSample(label, pieces, column);
        if (sample) kept.push({ label, sample });
      }
      kept = kept.filter(({ label }) => !planNote(label, labels, kept));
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
  const seen = new Set<string>();
  const entries: LegendEntry[] = [];
  for (const { label, sample } of kept) {
    const key = `${label.x0},${label.y0}|${sample.layer}|${sample.color}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({
      text: label.text.trim(),
      layer: sample.layer,
      color: sample.color,
      x: (label.x0 + label.x1) / 2,
      y: (label.y0 + label.y1) / 2,
      x0: Math.min(label.x0, sample.x0),
      y0: Math.min(label.y0, sample.y0),
      x1: Math.max(label.x1, sample.x1),
      y1: Math.max(label.y1, sample.y1),
      swatch: sample.swatch,
    });
  }
  entries.sort((a, b) => a.y - b.y || a.x - b.x);
  return entries;
}
