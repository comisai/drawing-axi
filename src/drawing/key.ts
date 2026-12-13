// A symbol key: a sample of each symbol a sheet places, each with its
// caption beside it, and how many of each the drawing places. The rules are
// how keys are drawn, not one office's:
// - a caption is a word of at least 3 letters on the sample's line, just
//   beside it: on its right, or on its left where a key written in a
//   right-to-left script puts it [universal];
// - a key stands apart from the legend as a column: at least KEY_ROWS
//   captioned samples one under the other, their middles within a sample's
//   size across, each row at most KEY_GAP sample sizes below the one above,
//   of at least KEY_KINDS kinds, each caption a different text, the
//   captions lined up on one edge within CAPTION_LINE text heights
//   [default]. A column of one kind is a series of placed symbols with
//   their tags, not a key; nor is a column whose largest sample is shorter
//   than SAMPLE_TO_TEXT times its captions' height, as leader arrowheads
//   beside notes are [default: a key draws samples as large as its text]; nor are tags written at odd offsets beside plan
//   symbols. A sample stands alone on its line: no other symbol within
//   ALONE sample sizes beside it, as letters of unread stroke text stand in
//   a row. The gap between a sample and its caption is clear: at most
//   GAP_LINES strokes cross it [default: a key table draws one cell line
//   there; a tag written across a wall or shaft from the symbol it names
//   is crossed by the wall's faces and hatch]. A key the rule misses is given as a box (`summary --key`,
//   `symbols --key`);
// - a placed symbol is a sample's when it has the sample's shape and size,
//   within SAMPLE_SIZE_SHARE, in the sample's line style, or else in its
//   layer and colour: a key is often drawn with another pen width than the
//   plan, and its fill alone may carry the colour [universal]. A symbol of
//   the sample's shape and size in another colour is named, never counted;
// - an --exclude box whose edge runs through a key column's samples cuts
//   them in two, and the piece outside the box would read as a symbol of
//   the plan. Where the edge runs through the column's strip of samples and
//   through a mark standing in that strip, within CUT_EDGE of it, the column
//   is read again whole, and a plan mark whose middle lies under one of its
//   samples is that sample's, not a placed symbol [universal: a box cuts
//   whatever it crosses; CUT_EDGE is a default, as a cut piece can end short
//   of the edge].

import type { Box, Label } from './model.ts';

/** A placed symbol and a sample are one kind within this share of size. */
export const SAMPLE_SIZE_SHARE = 0.3;
/** A key column holds at least this many captioned samples. */
export const KEY_ROWS = 3;
/** And at least this many kinds of shape and size. */
export const KEY_KINDS = 2;
/** A column's largest sample is at least this many caption heights long. */
export const SAMPLE_TO_TEXT = 1;
/** Each row of a column is at most this many sample sizes below the last. */
export const KEY_GAP = 6;
/** A key's captions start or end within this many text heights of each other. */
export const CAPTION_LINE = 2;
/** A sample has no other symbol on its line within this many of its sizes. */
export const ALONE = 2;
/** At most this many strokes cross the gap between a sample and its caption. */
export const GAP_LINES = 1;
/** A caption has at least this many letters. */
const CAPTION_LETTERS = 3;
/** A caption starts within this many sample sizes of the sample, or 40 pt. */
const CAPTION_REACH = 6;

/**
 * A mark this close to an --exclude box's edge, in points (1 mm on paper),
 * touches it: a box cuts a line where the middle of one of its pieces falls,
 * so a cut piece can end short of the edge.
 */
export const CUT_EDGE = 72 / 25.4;

/** A mark on the sheet: its middle and its largest side, in points. */
export interface Mark {
  x: number;
  y: number;
  sizePt: number;
}

/** Whether a box's edge runs through `r` grown by CUT_EDGE: part in the box, part out. */
function edgeThrough(box: Box, r: Box): boolean {
  const x0 = r.x0 - CUT_EDGE;
  const y0 = r.y0 - CUT_EDGE;
  const x1 = r.x1 + CUT_EDGE;
  const y1 = r.y1 + CUT_EDGE;
  const meets = x1 >= box.x0 && x0 <= box.x1 && y1 >= box.y0 && y0 <= box.y1;
  const inside = x0 >= box.x0 && x1 <= box.x1 && y0 >= box.y0 && y1 <= box.y1;
  return meets && !inside;
}

/** A mark's square, its largest side across. */
function squareOf(m: Mark): Box {
  const h = m.sizePt / 2;
  return { x0: m.x - h, y0: m.y - h, x1: m.x + h, y1: m.y + h };
}

/** Whether a box's edge runs through a mark's square (grown by CUT_EDGE): part of it in the box, part out. */
export function edgeCuts(box: Box, m: Mark): boolean {
  return edgeThrough(box, squareOf(m));
}

/**
 * The boxes whose edge cuts a key column's samples: the edge runs through
 * the strip the column's samples fill and through a mark whose middle stands
 * in that strip. An edge that passes between rows, through no mark, cuts
 * nothing.
 */
export function cutBoxes(
  samples: readonly Mark[],
  boxes: readonly Box[],
  marks: readonly Mark[],
): Box[] {
  if (!samples.length) return [];
  const squares = samples.map(squareOf);
  const strip: Box = {
    x0: Math.min(...squares.map((s) => s.x0)),
    y0: Math.min(...squares.map((s) => s.y0)),
    x1: Math.max(...squares.map((s) => s.x1)),
    y1: Math.max(...squares.map((s) => s.y1)),
  };
  const inStrip = marks.filter(
    (m) =>
      m.x >= strip.x0 - CUT_EDGE &&
      m.x <= strip.x1 + CUT_EDGE &&
      m.y >= strip.y0 - CUT_EDGE &&
      m.y <= strip.y1 + CUT_EDGE,
  );
  return boxes.filter(
    (b) =>
      edgeThrough(b, strip) && inStrip.some((m) => edgeThrough(b, squareOf(m))),
  );
}

/** Whether x, y lies under a sample: within half its size of its middle, both ways. */
export function underSample(sample: Mark, x: number, y: number): boolean {
  const h = sample.sizePt / 2;
  return Math.abs(x - sample.x) <= h && Math.abs(y - sample.y) <= h;
}

/** The layer and colour of a line style, `LAYER@#rrggbb`, without its width or dash. */
export function styleFamily(style: string): string {
  const m = /^(.*@#[0-9a-f]{6})/i.exec(style);
  return (m ? (m[1] as string) : style).toLowerCase();
}

interface Caption {
  label: Label;
  mid: number;
  order: number;
}

const captions = new WeakMap<
  readonly Label[],
  { sorted: Caption[]; tallest: number }
>();

/** Index the immutable sheet labels once. Keep the original order for ties. */
function captionsNear(
  labels: readonly Label[],
  y: number,
  half: number,
): Caption[] {
  let index = captions.get(labels);
  if (!index) {
    const sorted: Caption[] = [];
    let tallest = 0;
    labels.forEach((label, order) => {
      if ((label.text.match(/\p{L}/gu)?.length ?? 0) < CAPTION_LETTERS) return;
      sorted.push({ label, mid: (label.y0 + label.y1) / 2, order });
      tallest = Math.max(tallest, label.y1 - label.y0);
    });
    sorted.sort((a, b) => a.mid - b.mid);
    index = { sorted, tallest };
    captions.set(labels, index);
  }
  const { sorted, tallest } = index;
  const reach = half + tallest;
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const k = (lo + hi) >>> 1;
    if ((sorted[k] as Caption).mid - y < -reach) lo = k + 1;
    else hi = k;
  }
  let end = lo;
  while (end < sorted.length && (sorted[end] as Caption).mid - y <= reach)
    end++;
  return sorted.slice(lo, end).sort((a, b) => a.order - b.order);
}

/**
 * The caption beside a sample of `sizePt` at x, y: the nearest label of at
 * least CAPTION_LETTERS letters on its line whose near end starts just past
 * the sample. On its right first; on its left too when `left` is set.
 */
export function captionBeside(
  labels: readonly Label[],
  x: number,
  y: number,
  sizePt: number,
  left = false,
): { label: Label; side: 'right' | 'left' } | null {
  const half = sizePt / 2;
  const reach = half + Math.max(CAPTION_REACH * sizePt, 40);
  let best: { label: Label; side: 'right' | 'left'; dy: number } | null = null;
  for (const { label: l, mid } of captionsNear(labels, y, half)) {
    const lh = l.y1 - l.y0;
    const dy = Math.abs(mid - y);
    if (dy > half + lh) continue;
    let side: 'right' | 'left' | null = null;
    if (l.x0 >= x + half && l.x0 <= x + reach) side = 'right';
    else if (left && l.x1 <= x - half && l.x1 >= x - reach) side = 'left';
    if (!side) continue;
    // The right side wins a tie, as most keys are written.
    if (
      best &&
      (best.dy < dy ||
        (best.dy === dy && !(side === 'right' && best.side === 'left')))
    )
      continue;
    best = { label: l, side, dy };
  }
  return best ? { label: best.label, side: best.side } : null;
}

/**
 * Whether a size, `W x H` in any unit, is a symbol's: a mark under a tenth
 * as wide as it is long is a line's sample, as a legend row draws one.
 */
export function symbolLike(size: string): boolean {
  const m = /^([\d.]+)\s*x\s*([\d.]+)/.exec(size.trim());
  if (!m) return true;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return Math.min(a, b) >= 0.1 * Math.max(a, b);
}

export interface KeyItem {
  x: number;
  y: number;
  sizePt: number;
  /** Shape and size: two samples of one kind count once toward KEY_KINDS. */
  kind: string;
  /** The caption: a key's captions line up on one end, and differ. */
  caption?: { x0: number; x1: number; text: string; height: number };
}

/**
 * Whether a sample of `sizePt` at x, y stands alone on its line: no other
 * symbol's middle within ALONE sizes beside it. A part drawn at its own
 * place, as a disc's fill and outline are, is no other symbol.
 */
export function standsAlone(
  others: ReadonlyArray<{ x: number; y: number }>,
  x: number,
  y: number,
  sizePt: number,
): boolean {
  for (const o of others) {
    const dx = Math.abs(o.x - x);
    if (Math.abs(o.y - y) > sizePt / 2 || dx > ALONE * sizePt) continue;
    if (Math.hypot(dx, o.y - y) > sizePt / 4) return false;
  }
  return true;
}

/** The gap on one line, from x0 to x1 at y, between a sample and its caption. */
export interface Gap {
  x0: number;
  x1: number;
  y: number;
}

/**
 * How many strokes cross each gap: polylines with a piece that meets the
 * gap's line strictly between its ends, not along it. A stroke counts once
 * per gap. One pass over the strokes, the gaps sorted by line.
 */
export function gapCrossings(
  strokes: ReadonlyArray<{ pts: readonly number[] }>,
  gaps: readonly Gap[],
): number[] {
  const order = gaps
    .map((_, i) => i)
    .sort((a, b) => (gaps[a] as Gap).y - (gaps[b] as Gap).y);
  const ys = order.map((i) => (gaps[i] as Gap).y);
  const counts = gaps.map(() => 0);
  const lowest = (y: number) => {
    let lo = 0;
    let hi = ys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((ys[mid] as number) < y) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  for (const s of strokes) {
    const hit = new Set<number>();
    const p = s.pts;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const ax = p[k] as number;
      const ay = p[k + 1] as number;
      const bx = p[k + 2] as number;
      const by = p[k + 3] as number;
      if (Math.abs(by - ay) < 0.5) continue;
      const y0 = Math.min(ay, by);
      const y1 = Math.max(ay, by);
      for (let j = lowest(y0); j < ys.length && (ys[j] as number) <= y1; j++) {
        const g = order[j] as number;
        const gap = gaps[g] as Gap;
        const x = ax + ((bx - ax) * (gap.y - ay)) / (by - ay);
        if (x > gap.x0 && x < gap.x1) hit.add(g);
      }
    }
    for (const g of hit) counts[g] = (counts[g] ?? 0) + 1;
  }
  return counts;
}

/**
 * Whether a column's largest sample is at least SAMPLE_TO_TEXT times as
 * long as its captions are high (the median caption): a key draws its
 * samples as large as its lettering, where leader arrowheads beside notes
 * are smaller than the notes' text.
 */
function drawnToScale(col: readonly KeyItem[]): boolean {
  const heights = col
    .map((c) => c.caption?.height ?? 0)
    .filter((h) => h > 0)
    .sort((a, b) => a - b);
  if (!heights.length) return true;
  const median = heights[Math.floor(heights.length / 2)] as number;
  return Math.max(...col.map((c) => c.sizePt)) >= SAMPLE_TO_TEXT * median;
}

/**
 * The columns of captioned samples that make a key, as indexes into
 * `items`: each column at least KEY_ROWS rows of at least KEY_KINDS kinds.
 */
export function keyColumns(items: readonly KeyItem[]): number[][] {
  const order = items
    .map((_, i) => i)
    .sort(
      (a, b) =>
        (items[a] as KeyItem).y - (items[b] as KeyItem).y ||
        (items[a] as KeyItem).x - (items[b] as KeyItem).x,
    );
  const columns: number[][] = [];
  for (const i of order) {
    const it = items[i] as KeyItem;
    const home = columns.find((col) => {
      const last = items[col[col.length - 1] as number] as KeyItem;
      const size = Math.max(it.sizePt, last.sizePt, 1);
      // Captions line up within CAPTION_LINE text heights, as a key's are
      // written: a space read before a caption shifts its start a little.
      const lined = (a: KeyItem['caption'], b: KeyItem['caption']) => {
        if (!a || !b) return true;
        const tol = Math.min(size, CAPTION_LINE * Math.max(a.height, b.height));
        return Math.abs(a.x0 - b.x0) <= tol || Math.abs(a.x1 - b.x1) <= tol;
      };
      return (
        lined(it.caption, last.caption) &&
        Math.abs(it.x - last.x) <= size &&
        it.y > last.y &&
        it.y - last.y <= KEY_GAP * size
      );
    });
    if (home) home.push(i);
    else columns.push([i]);
  }
  // A key names each sample once: a column whose captions repeat is plan
  // symbols with their tags, a schedule's rows or one note beside several.
  return columns.filter(
    (col) =>
      col.length >= KEY_ROWS &&
      new Set(col.map((i) => (items[i] as KeyItem).kind)).size >= KEY_KINDS &&
      drawnToScale(col.map((i) => items[i] as KeyItem)) &&
      new Set(
        col.map((i) => (items[i] as KeyItem).caption?.text.trim() ?? String(i)),
      ).size === col.length,
  );
}

export interface Sampled {
  shape: string;
  /** The line style as `symbols --by style` names it. */
  style: string;
  /** The longer side, in any one unit. */
  size: number;
}

const within = (a: number, b: number): boolean =>
  Math.abs(a / Math.max(b, 1e-9) - 1) <= SAMPLE_SIZE_SHARE;

/**
 * The sample a placed kind is, or null: of its line style and size, of its
 * shape if one is, else the nearest in size whose shape differs when
 * `otherShape` is set; failing that, of its layer and colour, shape and
 * size. The nearest in size wins, then the one of fewer parts (`rank`).
 */
export function sampleOf<S extends Sampled & { rank?: number }>(
  kind: Sampled,
  samples: readonly S[],
  otherShape = true,
  /** The samples a kind may match by layer and colour alone. */
  byFamily: (s: S) => boolean = () => true,
): S | null {
  // A sample drawn in fewer parts wins a tie: a plain ring is the ring's
  // sample before the outline of a filled disc is.
  const bySize = (a: S, b: S) =>
    Math.abs(a.size - kind.size) - Math.abs(b.size - kind.size) ||
    (a.rank ?? 1) - (b.rank ?? 1);
  const near = samples
    .filter((s) => s.style === kind.style && within(s.size, kind.size))
    .sort(bySize);
  const own = near.find((s) => s.shape === kind.shape);
  if (own) return own;
  if (otherShape && near[0]) return near[0];
  const family = styleFamily(kind.style);
  return (
    samples
      .filter(
        (s) =>
          byFamily(s) &&
          s.shape === kind.shape &&
          styleFamily(s.style) === family &&
          within(s.size, kind.size),
      )
      .sort(bySize)[0] ?? null
  );
}

/** Whether a kind has a sample's shape and size, in any style. */
export const likeSample = (kind: Sampled, sample: Sampled): boolean =>
  kind.shape === sample.shape && within(sample.size, kind.size);

export interface PlacedLine {
  /** What names the sample: its caption, or its shape and size. */
  name: string;
  placed: number;
  /** Symbols of its shape and size in other layers or colours, when none is placed. */
  others: number;
  othersAt: string | null;
}

/**
 * The placed line's parts: each sample's, at most `shown` of them, the
 * placed first; the rest are counted, for --save.
 */
export function placedLines(
  lines: readonly PlacedLine[],
  shown: number,
): string[] {
  const order = [
    ...lines.filter((p) => p.placed > 0),
    ...lines.filter((p) => p.placed === 0),
  ];
  const parts = order.slice(0, shown).map(placedText);
  if (order.length > shown)
    parts.push(`${order.length - shown} more samples, in --save`);
  return parts;
}

/** One sample's part of a placed line. */
export function placedText(p: PlacedLine): string {
  if (p.placed > 0) return `${p.name}: placed: ${p.placed}`;
  return `${p.name}: placed: 0, searched in the drawing area${
    p.others
      ? ` (${p.others} like it in another layer or colour${p.othersAt ? `, first at ${p.othersAt}` : ''}: look first)`
      : ''
  }`;
}
