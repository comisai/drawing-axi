// The sheet's scale comes from its title block and can be refined by the
// printed bar. A large discrepancy needs a separate dimension to confirm it.

import type { Label, Sheet } from './model.ts';

interface ScaleBar {
  metres: number;
  /** The bar's length as its captions give it: "4 m", or "16 ft" on a bar in feet. */
  shown: string;
  cells: number;
  x: number;
  y: number;
  lengthPt: number;
  label?: string;
  ptPerM: number;
  differencePct: number;
  dimensionLabel?: string;
}

export interface Scale {
  /** The N of 1:N. */
  ratio: number;
  /** Sheet points per metre in the building. */
  ptPerM: number;
  /**
   * bar: the ratio, refined by the scale bar; label: the ratio the sheet
   * states, taken as true; flag: what the caller gave, taken as true.
   */
  basis: 'flag' | 'bar' | 'label';
  /** Whether the ratio came from the caller instead of the sheet. */
  given: boolean;
  /** Every ratio the sheet states, the one used first. */
  stated: number[];
  /**
   * Set when the sheet states another ratio. The one used is the nearest to
   * the largest view, unless its caption names a detail or section view and
   * another caption names none.
   */
  conflict?: string;
  /** The detected bar and its evidence, even when the nominal ratio is used. */
  bar?: ScaleBar;
}

/**
 * A title block that gives the scale as "as indicated" or "as shown": each
 * view states its own, and a general sheet may state none it can be read at.
 */
const AS_INDICATED =
  /\bas\s+(?:indicated|shown|noted)\b|\u05db\u05de\u05e6\u05d5\u05d9\u05df/i;

export function asIndicated(sheet: Sheet): boolean {
  return sheet.labels.some((l) => AS_INDICATED.test(l.text));
}

export const nominalPtPerM = (ratio: number): number =>
  ((72 / 25.4) * 1000) / ratio;

// A pipe size such as 1/2" or 1 1/2" is not a ratio: no inch mark after it,
// and no digit or slash before it.
const RATIO =
  /(?:^|[^\d./])1\s*[:/]\s*(\d{1,5})(?![\d./]|\s*["'\u201c\u201d\u2033\u05f4])/;
// Paper inches = actual feet and optional inches. Require both unit marks so
// that a fractional pipe size cannot supply a drawing scale on its own.
const IMPERIAL =
  /(?:^|[^\d./-])(?:(\d{1,3})\s+)?(\d{1,4}(?:\.\d{1,4})?)(?:\s*\/\s*(\d{1,4}))?\s*["\u201c\u201d\u2033]\s*=\s*(\d{1,4})\s*['\u2018\u2019\u2032](?:\s*-?\s*(\d{1,2})\s*["\u201c\u201d\u2033])?(?!\s*[-\d./])/;

/**
 * A ratio written after a word for a slope is a fall, not a scale: "FALL:
 * 1:80", "GRADIENT 1 : 40", "SLOPE 1/100", "\u05e9\u05d9\u05e4\u05d5\u05e2 1:50"
 * (Hebrew for slope), "@ 1:60". Drainage plans in many countries write the
 * fall of a pipe this way, beside the very pipe they scale. Each is taken out
 * of the text before a ratio is read from it.
 */
const SLOPE_RATIO =
  /(?:\b(?:falls?|falling|gradients?|grade|slopes?|sloped|sloping|pitch(?:ed)?|incline)\b|\u05e9\u05d9?\u05e4\u05d5\u05e2|@)\s*[:=-]?\s*(?:(?:at|of)\s+)?1\s*[:/]\s*\d{1,5}/giu;

function captionRatio(caption: string): number | null {
  const text = caption.replace(SLOPE_RATIO, ' ');
  const imperial = IMPERIAL.exec(text);
  if (imperial) {
    const [, whole, numerator, denominator, feet, inches] = imperial;
    if (whole && !denominator) return null;
    const paper =
      Number(whole ?? 0) + Number(numerator) / Number(denominator ?? 1);
    const actual = Number(feet) * 12 + Number(inches ?? 0);
    const ratio = actual / paper;
    return ratio >= 1 && ratio <= 50000 ? ratio : null;
  }
  const metric = RATIO.exec(text);
  if (!metric) return null;
  const ratio = Number(metric[1]);
  // A bare 1/2 or 1/8 is a fraction. A ratio that small uses a colon.
  if (metric[0].includes('/') && ratio < 10) return null;
  return ratio >= 1 && ratio <= 50000 ? ratio : null;
}

// A caption written in a right-to-left font often comes out of the PDF in
// pieces: "\u05e7\u05e0", a quote mark and "\u05de". The first piece alone is
// still the caption.
const KEYWORD =
  /scale|sc\.|^\s*\u05e7\u05e0\s*$|\u05e7\u05e0["\u05f4]\u05de|\u05e7\u05e0''\u05de|\u05e7\u05e0\u05d4\s*\u05de\u05d9\u05d3\u05d4|[\u00e9e]chelle|ma(?:ss|\u00df)stab|escala/i;
// "VISUAL SCALE 1:50" or "GRAPHIC SCALE 1:50" names the template's bar, which
// a sheet carries whatever the view's scale. That ratio is never the sheet's.
const BAR_CAPTION = /\b(?:visual|graphic|bar)\b/i;

const scaleCaption = (text: string): boolean =>
  KEYWORD.test(text) && !BAR_CAPTION.test(text);

// "Detail K2 | Scale 1:20" or "SECTION A-A 1:20" captions one view drawn
// larger than the plan. Hebrew: \u05e4\u05e8\u05d8 (detail), \u05d7\u05ea\u05da
// (section, \u05d7\u05ea\u05db before a suffix) and \u05d4\u05d2\u05d3\u05dc\u05d4
// (enlargement).
const DETAIL_CAPTION =
  /\b(?:details?|sections?|enlarged|enlargement|typical)\b|\u05e4\u05e8\u05d8|\u05d7\u05ea[\u05da\u05db]|\u05d4\u05d2\u05d3\u05dc/i;

interface Mention {
  ratio: number;
  x: number;
  y: number;
  points: number;
  /** This ratio belongs to a graphic-bar caption, not to a view. */
  bar: boolean;
  /**
   * The caption is a scale caption, or it sits beside one. A bare ratio in a
   * detail does not decide the sheet when a scale caption is present.
   */
  keyed: boolean;
  /**
   * The caption names a detail or section view: its own text, or the title
   * written directly above it, as "SECTION A" over a separate "1 : 25".
   */
  detail: boolean;
  text: string;
}

const BESIDE_X = 200;
const BESIDE_Y = 60;

function beside(label: Label, other: Label): boolean {
  if (label === other) return false;
  const cx = (label.x0 + label.x1) / 2;
  const cy = (label.y0 + label.y1) / 2;
  return (
    Math.abs((other.x0 + other.x1) / 2 - cx) < BESIDE_X &&
    Math.abs((other.y0 + other.y1) / 2 - cy) < BESIDE_Y
  );
}

/**
 * The title of a view written above its ratio, in the same caption block,
 * that names a detail or section: it overlaps the ratio across, and the gap
 * between them is at most two of the ratio's line heights, so a subtitle
 * line may sit between them.
 */
function detailTitleAbove(
  label: Label,
  labels: readonly Label[],
): Label | null {
  const height = Math.max(label.y1 - label.y0, 1);
  let best: Label | null = null;
  for (const other of labels) {
    if (other === label || other.vertical) continue;
    if (other.x1 < label.x0 || other.x0 > label.x1) continue;
    const gap = label.y0 - other.y1;
    if (gap < -height / 2 || gap > 2 * height) continue;
    if ((other.y0 + other.y1) / 2 >= (label.y0 + label.y1) / 2) continue;
    if (!DETAIL_CAPTION.test(other.text)) continue;
    if (!best || other.y1 > best.y1) best = other;
  }
  return best;
}

function ratioMentions(sheet: Sheet): Mention[] {
  const keywords = sheet.labels.filter((l) => scaleCaption(l.text));
  const bars = sheet.labels.filter((l) => BAR_CAPTION.test(l.text));
  const mentions: Mention[] = [];
  for (const label of sheet.labels) {
    const ratio = captionRatio(label.text);
    if (ratio === null) continue;
    const named = scaleCaption(label.text);
    const keyed = named || keywords.some((caption) => beside(label, caption));
    // A bare "1:50" printed on the bar caption is the bar's ratio too.
    const bar =
      BAR_CAPTION.test(label.text) ||
      (!named &&
        bars.some((caption) => beside(label, caption)) &&
        !keywords.some((caption) => beside(label, caption)));
    let points = 1;
    if (named) points += 10;
    const cx = (label.x0 + label.x1) / 2;
    const cy = (label.y0 + label.y1) / 2;
    if (keywords.some((caption) => beside(label, caption))) points += 10;
    if (/^\s*1\s*[:/]\s*\d+\s*$/.test(label.text)) points += 2;
    const own = DETAIL_CAPTION.test(label.text);
    const title = own || bar ? null : detailTitleAbove(label, sheet.labels);
    const titled = title !== null;
    mentions.push({
      ratio,
      x: cx,
      y: cy,
      points,
      bar,
      keyed,
      detail: own || titled,
      text: titled
        ? `${(title as Label).text.trim()} ${label.text.trim()}`
        : label.text.trim(),
    });
  }
  return mentions;
}

interface ViewBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const VIEW_CELL = 48;

/**
 * The box of the drawing's largest view: the connected ink that is not a
 * line long enough to be the sheet border. Null when the page has no short
 * ink to cluster.
 */
function largestView(sheet: Sheet): ViewBox | null {
  const cols = Math.max(1, Math.ceil(sheet.width / VIEW_CELL));
  const rows = Math.max(1, Math.ceil(sheet.height / VIEW_CELL));
  if (cols * rows > 2_000_000) return null;
  const weight = new Float64Array(cols * rows);
  const limit = Math.min(sheet.width, sheet.height) * 0.55;
  const add = (x: number, y: number, part: number) => {
    if (!(x >= 0 && y >= 0 && x < sheet.width && y < sheet.height)) return;
    const i = Math.floor(y / VIEW_CELL) * cols + Math.floor(x / VIEW_CELL);
    weight[i] = (weight[i] as number) + part;
  };
  for (const stroke of sheet.strokes) {
    const p = stroke.pts;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const x0 = p[i] as number;
      const y0 = p[i + 1] as number;
      const x1 = p[i + 2] as number;
      const y1 = p[i + 3] as number;
      const length = Math.hypot(x1 - x0, y1 - y0);
      if (!(length >= 1) || length > limit) continue;
      const n = Math.max(1, Math.ceil(length / (VIEW_CELL / 2)));
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        add(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, length / n);
      }
    }
  }
  const seen = new Uint8Array(weight.length);
  const stack: number[] = [];
  let best: (ViewBox & { ink: number }) | null = null;
  for (let start = 0; start < weight.length; start++) {
    if (seen[start] || !((weight[start] as number) > 0)) continue;
    seen[start] = 1;
    stack.push(start);
    let ink = 0;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    while (stack.length) {
      const i = stack.pop() as number;
      ink += weight[i] as number;
      const gx = i % cols;
      const gy = Math.floor(i / cols);
      x0 = Math.min(x0, gx * VIEW_CELL);
      y0 = Math.min(y0, gy * VIEW_CELL);
      x1 = Math.max(x1, (gx + 1) * VIEW_CELL);
      y1 = Math.max(y1, (gy + 1) * VIEW_CELL);
      const neighbours = [gx > 0 ? i - 1 : -1, gx < cols - 1 ? i + 1 : -1];
      if (gy > 0) neighbours.push(i - cols);
      if (gy < rows - 1) neighbours.push(i + cols);
      for (const n of neighbours) {
        if (n < 0 || seen[n] || !((weight[n] as number) > 0)) continue;
        seen[n] = 1;
        stack.push(n);
      }
    }
    if (!best || ink > best.ink) best = { ink, x0, y0, x1, y1 };
  }
  return best;
}

function distToBox(x: number, y: number, box: ViewBox): number {
  const dx = x < box.x0 ? box.x0 - x : x > box.x1 ? x - box.x1 : 0;
  const dy = y < box.y0 ? box.y0 - y : y > box.y1 ? y - box.y1 : 0;
  return Math.hypot(dx, dy);
}

/** Captions this close count as equally near the view, and the wording wins. */
const NEAR_VIEW = 48;

interface ChosenRatios {
  ratios: number[];
  bar?: string;
}

function chooseRatios(sheet: Sheet): ChosenRatios {
  const mentions = ratioMentions(sheet);
  const bar = mentions.find((mention) => mention.bar)?.text;
  const real = mentions.filter((mention) => !mention.bar);
  // A scale caption outranks a bare ratio printed on a detail. Distance then
  // chooses among those captions, so the plan view beats the sections.
  const keyed = real.filter((mention) => mention.keyed);
  const pool = keyed.length ? keyed : real;
  if (!pool.length) return { ratios: [], ...(bar ? { bar } : {}) };
  // Mentions of one ratio add up, except a detail's: two sections at 1:25
  // do not outvote one plan at 1:50.
  const groups = new Map<
    number,
    {
      points: number;
      places: Array<{ x: number; y: number }>;
      detail: boolean;
    }
  >();
  for (const mention of pool) {
    const group = groups.get(mention.ratio);
    if (group) {
      group.points = mention.detail
        ? Math.max(group.points, mention.points)
        : group.points + mention.points;
      group.places.push({ x: mention.x, y: mention.y });
      group.detail &&= mention.detail;
    } else
      groups.set(mention.ratio, {
        points: mention.points,
        places: [{ x: mention.x, y: mention.y }],
        detail: mention.detail,
      });
  }
  const ranked = [...groups].sort((a, b) => b[1].points - a[1].points);
  if (ranked.length > 1) {
    const view = largestView(sheet);
    if (view) {
      const distance = (places: Array<{ x: number; y: number }>) =>
        Math.min(...places.map((place) => distToBox(place.x, place.y, view)));
      ranked.sort((a, b) => {
        const gap = distance(a[1].places) - distance(b[1].places);
        if (Math.abs(gap) > NEAR_VIEW) return gap;
        return b[1].points - a[1].points;
      });
    }
    // A detail is drawn larger than the plan, often right beside it, so a
    // caption naming one never chooses the sheet's scale over one that does
    // not, however near the largest view it sits. Its ratio stays stated.
    ranked.sort((a, b) => Number(a[1].detail) - Number(b[1].detail));
  }
  // A bare detail caption cannot choose the main scale, but it still
  // matters to anyone adding lengths from the whole sheet.
  const ratios = [
    ...new Set([
      ...ranked.map(([ratio]) => ratio),
      ...real.map((m) => m.ratio),
    ]),
  ];
  return { ratios, ...(bar ? { bar } : {}) };
}

/**
 * Ratios the sheet states, the one nearest the largest view first, after
 * every caption that names no detail or section view.
 */
export function statedRatios(sheet: Sheet): number[] {
  return chooseRatios(sheet).ratios;
}

/** A view drawn at another scale than the sheet's, found from its caption. */
export interface ViewApart {
  /** The N of the view's 1:N. */
  ratio: number;
  /** The caption names a detail or section view. */
  detail: boolean;
  caption: string;
  /** The view's ink, padded: the box to measure it in and to leave out. */
  box: ViewBox;
}

/** A caption claims a view whose ink lies within this distance of it. */
const CAPTION_REACH = 96;
/** The box round a view's ink, so its own strokes fall inside it. */
const VIEW_PAD = 6;

interface InkView extends ViewBox {
  ink: number;
}

/**
 * The drawn views of a sheet: ink joined across gaps under VIEW_CELL. A long
 * line near the sheet's edge is its frame, which would join every view, and
 * is left out.
 */
function inkViews(sheet: Sheet): InkView[] {
  const cols = Math.max(1, Math.ceil(sheet.width / VIEW_CELL));
  const rows = Math.max(1, Math.ceil(sheet.height / VIEW_CELL));
  if (cols * rows > 2_000_000) return [];
  const cellOf = new Int32Array(cols * rows).fill(-1);
  const segments: number[][] = [];
  const frame = (x0: number, y0: number, x1: number, y1: number) => {
    const edge = (a: number, b: number, side: number) =>
      Math.max(a, b) < side * 0.1 || Math.min(a, b) > side * 0.9;
    if (Math.abs(x1 - x0) > sheet.width * 0.4 && edge(y0, y1, sheet.height))
      return true;
    return Math.abs(y1 - y0) > sheet.height * 0.4 && edge(x0, x1, sheet.width);
  };
  for (const stroke of sheet.strokes) {
    if (sheet.layers[stroke.layer]?.hidden) continue;
    const p = stroke.pts;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const x0 = p[i] as number;
      const y0 = p[i + 1] as number;
      const x1 = p[i + 2] as number;
      const y1 = p[i + 3] as number;
      if (frame(x0, y0, x1, y1)) continue;
      const cells: number[] = [];
      const length = Math.hypot(x1 - x0, y1 - y0);
      const n = Math.max(1, Math.ceil(length / (VIEW_CELL / 2)));
      for (let k = 0; k <= n; k++) {
        const x = x0 + ((x1 - x0) * k) / n;
        const y = y0 + ((y1 - y0) * k) / n;
        if (!(x >= 0 && y >= 0 && x < sheet.width && y < sheet.height))
          continue;
        cells.push(
          Math.floor(y / VIEW_CELL) * cols + Math.floor(x / VIEW_CELL),
        );
      }
      if (!cells.length) continue;
      for (const c of cells) cellOf[c] = 0;
      segments.push([x0, y0, x1, y1, length, ...cells]);
    }
  }
  // Number the joined cells, one number per view.
  let views = 0;
  const stack: number[] = [];
  for (let start = 0; start < cellOf.length; start++) {
    if (cellOf[start] !== 0) continue;
    views++;
    cellOf[start] = views;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop() as number;
      const gx = i % cols;
      const gy = Math.floor(i / cols);
      const near = [gx > 0 ? i - 1 : -1, gx < cols - 1 ? i + 1 : -1];
      if (gy > 0) near.push(i - cols);
      if (gy < rows - 1) near.push(i + cols);
      for (const j of near) {
        if (j < 0 || cellOf[j] !== 0) continue;
        cellOf[j] = views;
        stack.push(j);
      }
    }
  }
  const out: InkView[] = Array.from({ length: views }, () => ({
    ink: 0,
    x0: Infinity,
    y0: Infinity,
    x1: -Infinity,
    y1: -Infinity,
  }));
  for (const [x0, y0, x1, y1, length, cell] of segments) {
    const view = out[(cellOf[cell as number] as number) - 1] as InkView;
    view.ink += length as number;
    view.x0 = Math.min(view.x0, x0 as number, x1 as number);
    view.y0 = Math.min(view.y0, y0 as number, y1 as number);
    view.x1 = Math.max(view.x1, x0 as number, x1 as number);
    view.y1 = Math.max(view.y1, y0 as number, y1 as number);
  }
  return out;
}

/** The share of a's box that b's box covers, from 0 to 1. */
function covered(a: ViewBox, b: ViewBox): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  const area = (a.x1 - a.x0) * (a.y1 - a.y0);
  if (w <= 0 || h <= 0) return 0;
  return area > 0 ? (w * h) / area : 1;
}

/**
 * Two views' boxes cross by no more than a strip: at most a tenth of either.
 * A section drawn beside the plan often reaches a little into the plan's box
 * without any of its ink.
 */
const VIEW_STRIP = 0.1;
const apartFrom = (a: ViewBox, b: ViewBox): boolean =>
  covered(a, b) <= VIEW_STRIP && covered(b, a) <= VIEW_STRIP;

/**
 * The views drawn at a ratio other than the sheet's `ratio`: each one a
 * caption claims that names a detail or section or states another scale.
 * A caption and a view claim each other when each is the other's nearest,
 * and the caption is within CAPTION_REACH of the view's ink. The largest
 * view, from which the sheet's ratio was chosen, and the view nearest each
 * caption of the sheet's ratio are never claimed; nor is a view whose box
 * would take in another view's ink. Nothing is claimed when the claimed
 * views would leave no ink at the sheet's ratio. A view left unclaimed
 * leaves its ratio unexplained, and the caller keeps its warning.
 */
export function viewsApart(sheet: Sheet, ratio: number): ViewApart[] {
  const captions = ratioMentions(sheet).filter(
    (m) => !m.bar && (m.keyed || m.detail),
  );
  if (!captions.some((m) => m.ratio !== ratio)) return [];
  const views = inkViews(sheet);
  if (views.length < 2) return [];
  const nearest = <T>(items: T[], distance: (item: T) => number) => {
    let best: T | undefined;
    let bestDistance = Infinity;
    for (const item of items) {
      const d = distance(item);
      if (d < bestDistance) {
        best = item;
        bestDistance = d;
      }
    }
    return { best, distance: bestDistance };
  };
  const largest = largestView(sheet);
  const kept = new Set<InkView>();
  for (const caption of captions)
    if (caption.ratio === ratio) {
      const { best } = nearest(views, (v) =>
        distToBox(caption.x, caption.y, v),
      );
      if (best) kept.add(best);
    }
  const apart = new Map<InkView, ViewApart>();
  for (const caption of captions) {
    if (caption.ratio === ratio) continue;
    const { best: view, distance } = nearest(views, (v) =>
      distToBox(caption.x, caption.y, v),
    );
    if (!view || distance > CAPTION_REACH || apart.has(view)) continue;
    if (kept.has(view) || (largest && !apartFrom(view, largest))) continue;
    const claim = nearest(captions, (c) => distToBox(c.x, c.y, view)).best;
    if (claim?.ratio !== caption.ratio) continue;
    const box = {
      x0: view.x0 - VIEW_PAD,
      y0: view.y0 - VIEW_PAD,
      x1: view.x1 + VIEW_PAD,
      y1: view.y1 + VIEW_PAD,
    };
    if (views.some((other) => other !== view && !apartFrom(box, other)))
      continue;
    apart.set(view, {
      ratio: caption.ratio,
      detail: caption.detail,
      caption: caption.text,
      box,
    });
  }
  const left = views.filter((v) => !apart.has(v));
  if (!left.length) return [];
  return [...apart.values()];
}

const ROUND_METRES = [
  0.1, 0.2, 0.5, 1, 2, 3, 4, 5, 10, 15, 20, 25, 30, 40, 50, 100, 150, 200, 250,
  500, 1000, 2000, 5000,
];
/**
 * Round lengths a bar in feet is drawn to: 0-4-8-16 ft and its kin, as
 * imperial plans draw their graphic scales.
 */
const ROUND_FEET = [
  1, 2, 4, 5, 8, 10, 16, 20, 25, 30, 32, 40, 50, 60, 64, 80, 100, 150, 200, 250,
  400, 500, 1000,
];
const FOOT = 0.3048;

/** The unit a bar is drawn in. */
interface BarUnit {
  name: 'm' | 'ft';
  /** One unit, in metres. */
  metres: number;
  round: readonly number[];
}
const METRE_BAR: BarUnit = { name: 'm', metres: 1, round: ROUND_METRES };
const FOOT_BAR: BarUnit = { name: 'ft', metres: FOOT, round: ROUND_FEET };

const MAX_BAR_DIFFERENCE_PCT = 2;
const LABEL_REACH_PT = 16;

/** A length in feet: 16', 16 ft, 16 FEET. */
function labelFeet(text: string): number | undefined {
  const match =
    /^(\d{1,5}(?:\.\d{1,3})?)\s*(?:['\u2019\u2032]|ft\.?|feet|foot)$/i.exec(
      text,
    );
  return match ? Number(match[1]) : undefined;
}

/** A length a bar caption gives with its unit, in the bar's unit. */
function labelLength(text: string, unit: BarUnit): number | undefined {
  const metres = labelMetres(text);
  if (metres !== undefined) return metres / unit.metres;
  const feet = labelFeet(text);
  return feet === undefined ? undefined : (feet * FOOT) / unit.metres;
}

/**
 * A number printed at a bar's end, with or without its unit: the caption
 * that makes a ruled band a scale bar. A table's ruling has none.
 */
const BAR_NUMBER =
  /^\d{1,5}(?:[.,]\d{1,3})?\s*(?:mm|cm|m|metres?|meters?|ft\.?|feet|['\u2019\u2032])?$/i;

function labelMetres(text: string): number | undefined {
  const match = /^(\d{1,7}(?:\.\d{1,3})?)\s*(mm|cm|m)$/i.exec(text);
  if (!match) return undefined;
  const unit = match[2]?.toLowerCase();
  return Number(match[1]) / (unit === 'mm' ? 1000 : unit === 'cm' ? 100 : 1);
}

/**
 * Lengths a dimension label can mean, in metres. A unit suffix is that unit.
 * Two decimal places and no unit are metres. A whole number is tried as
 * centimetres and as millimetres.
 */
function dimensionLengths(text: string): number[] {
  const withUnit = labelMetres(text);
  if (withUnit !== undefined && withUnit > 0) return [withUnit];
  if (/^\d{1,4}\.\d{2}$/.test(text)) {
    const metres = Number(text);
    return metres > 0 ? [metres] : [];
  }
  if (/^\d{2,5}$/.test(text)) {
    const n = Number(text);
    return n > 0 ? [n / 100, n / 1000] : [];
  }
  return [];
}

/** A 0, or any number with a unit, printed at a bar's end. */
function isBarEndText(text: string): boolean {
  return (
    /^0+(?:\.0+)?$/.test(text) ||
    labelMetres(text) !== undefined ||
    labelFeet(text) !== undefined
  );
}

interface Edge {
  /** Position across the bar. */
  at: number;
  /** Extent along the bar. */
  from: number;
  to: number;
  horizontal: boolean;
}

/**
 * Find a scale bar: two equal parallel edges whose length is a round number
 * of metres at the stated ratio (within 5%), with alternating dark and light
 * cells between them. Use the printed distance when the terminal label has units.
 * A bundle of pipes or a hatch is not a bar: an end must be labelled 0 or with
 * a unit, or the cells must hold no long line of the plan.
 */
function findScaleBar(
  sheet: Sheet,
  ratio: number,
  unit: BarUnit = METRE_BAR,
): ScaleBar | null {
  // Points per unit of the bar at the stated ratio.
  const nominal = nominalPtPerM(ratio) * unit.metres;
  // Straight sides of short strokes. A bar drawn as one box per cell has
  // no side as long as the bar: the cells' sides are chained end to end.
  const pieces: Edge[] = [];
  for (const stroke of sheet.strokes) {
    const p = stroke.pts;
    if (p.length > 10) continue;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const x0 = p[i] as number;
      const y0 = p[i + 1] as number;
      const x1 = p[i + 2] as number;
      const y1 = p[i + 3] as number;
      const dx = Math.abs(x1 - x0);
      const dy = Math.abs(y1 - y0);
      const length = Math.max(dx, dy);
      if (length < 2 || length > 1500 || Math.min(dx, dy) > 0.05) continue;
      pieces.push(
        dx > dy
          ? {
              at: y0,
              from: Math.min(x0, x1),
              to: Math.max(x0, x1),
              horizontal: true,
            }
          : {
              at: x0,
              from: Math.min(y0, y1),
              to: Math.max(y0, y1),
              horizontal: false,
            },
      );
    }
  }
  const edges: Edge[] = [];
  for (const e of chainEdges(pieces)) {
    const length = e.to - e.from;
    if (length < 40 || length > 1500) continue;
    const units = length / nominal;
    if (!unit.round.some((r) => Math.abs(units / r - 1) <= 0.05)) continue;
    edges.push(e);
  }
  let best: {
    edge: Edge;
    opposite: Edge;
    cells: number;
    beside: number;
  } | null = null;
  // Twin edges start at the same place, so only those are compared.
  const buckets = new Map<string, Edge[]>();
  const bucketKey = (e: Edge, shift: number) =>
    `${e.horizontal ? 'h' : 'v'}${Math.round(e.from) + shift}`;
  for (const e of edges) {
    const list = buckets.get(bucketKey(e, 0));
    if (list) list.push(e);
    else buckets.set(bucketKey(e, 0), [e]);
  }
  const seen = new Set<string>();
  let ink: InkIndex | null = null;
  for (const a of edges) {
    const near = [-1, 0, 1].flatMap((d) => buckets.get(bucketKey(a, d)) ?? []);
    for (const b of near) {
      if (a === b) continue;
      const depth = b.at - a.at;
      if (depth < 1.5 || depth > 40) continue;
      if (Math.abs(a.from - b.from) > 0.5 || Math.abs(a.to - b.to) > 0.5)
        continue;
      const key = `${a.horizontal}:${a.at.toFixed(1)}:${b.at.toFixed(1)}:${a.from.toFixed(1)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      ink ??= inkIndex(sheet);
      const cells = barCells(ink, a, b);
      if (cells < 2) continue;
      // Two or three cells alternate by chance in a plan too; such a bar
      // needs a 0 at one end and a distance with a unit at the other.
      if (cells < 4 && !labelledAtBothEnds(sheet.labels, a, b, cells)) continue;
      // Any bar needs a number at each end, or the ratio it is drawn at
      // written at an end, as offices that caption a bar with its scale do.
      // The ruled rows of a table or a title block, a slab's reinforcement
      // and a dashed grid alternate too, and carry neither.
      if (
        !numberedEnds(sheet.labels, a, b, cells) &&
        !ratioAtEnd(sheet.labels, a, b, cells, ratio)
      )
        continue;
      // A scale bar stands alone. A hatch, such as paving drawn in the plan,
      // is a field: the same ink goes on beyond the band on both sides. Of
      // equal bars, the one with the least ink beside it is taken.
      const beside = besideInk(ink, a, b);
      if (beside === null) continue;
      // Pipes and hatch between two long lines can look like cells. A real
      // bar has a 0 or a unit at an end, or nothing but its own cells inside.
      if (
        !barEndLabel(sheet.labels, a, b, cells) &&
        planInkInside(ink, a, b, cells)
      )
        continue;
      if (
        !best ||
        cells > best.cells ||
        (cells === best.cells && beside < best.beside)
      )
        best = { edge: a, opposite: b, cells, beside };
    }
  }
  if (!best || !ink) return null;
  const { edge, opposite, cells } = best;
  const lengthPt = edge.to - edge.from;
  const inferred = unit.round.find(
    (r) => Math.abs(lengthPt / nominal / r - 1) <= 0.05,
  );
  if (inferred === undefined) return null;
  const printed = terminalLabel(
    sheet.labels,
    edge,
    opposite,
    cells,
    inferred,
    unit,
  );
  const length = printed?.length ?? inferred;
  const metres = length * unit.metres;
  const ptPerM = lengthPt / metres;
  // Round to hundredths of a percentage point before comparing to 2%.
  const differencePct =
    Math.round((ptPerM / nominalPtPerM(ratio) - 1) * 10_000) / 100;
  const dimensionLabel =
    Math.abs(differencePct) > MAX_BAR_DIFFERENCE_PCT
      ? confirmingDimension(sheet.labels, ink, edge, opposite, ptPerM)
      : undefined;
  return {
    metres,
    shown: `${length} ${unit.name}`,
    cells,
    x: edge.horizontal ? edge.from : edge.at,
    y: edge.horizontal ? edge.at : edge.from,
    lengthPt,
    ...(printed && { label: printed.text }),
    ptPerM,
    differencePct,
    ...(dimensionLabel && { dimensionLabel }),
  };
}

/** How far a label sits from the nearer end of a bar, or null when it is not at an end. */
function endDistance(
  label: Label,
  edge: Edge,
  opposite: Edge,
  cells: number,
): number | null {
  const reach = Math.min(LABEL_REACH_PT, (edge.to - edge.from) / cells / 2);
  const [from, to, low, high] = edge.horizontal
    ? [label.x0, label.x1, label.y0, label.y1]
    : [label.y0, label.y1, label.x0, label.x1];
  const end = Math.max(from - edge.to, edge.to - to, 0);
  const start = Math.max(from - edge.from, edge.from - to, 0);
  const along = Math.min(start, end);
  const across = Math.max(low - opposite.at, edge.at - high, 0);
  if (along <= reach && across <= LABEL_REACH_PT)
    return Math.hypot(along, across);
  return null;
}

function terminalLabel(
  labels: readonly Label[],
  edge: Edge,
  opposite: Edge,
  cells: number,
  inferred: number,
  unit: BarUnit,
): { text: string; length: number } | undefined {
  let nearest: { text: string; length: number } | undefined;
  let best = Infinity;
  for (const label of labels) {
    if (label.source === 'note') continue;
    const distance = endDistance(label, edge, opposite, cells);
    if (distance === null || distance >= best) continue;
    const caption = label.text.trim();
    // A bare number can identify the label, but it supplies no units.
    const length =
      labelLength(caption, unit) ??
      (caption === String(inferred) ? inferred : 0);
    if (length <= 0) continue;
    best = distance;
    nearest = { text: caption, length };
  }
  return nearest;
}

/**
 * Sides on one line that meet or overlap, joined into one: the cells of a bar
 * drawn as separate boxes make one long side. Each piece is used once.
 */
function chainEdges(pieces: readonly Edge[]): Edge[] {
  const lines = new Map<string, Edge[]>();
  for (const e of pieces) {
    const key = `${e.horizontal ? 'h' : 'v'}${Math.round(e.at * 4)}`;
    const list = lines.get(key);
    if (list) list.push(e);
    else lines.set(key, [e]);
  }
  const out: Edge[] = [];
  for (const list of lines.values()) {
    list.sort((a, b) => a.from - b.from);
    let run: Edge | null = null;
    for (const e of list) {
      if (run && e.from <= run.to + 0.5) {
        run.to = Math.max(run.to, e.to);
        continue;
      }
      if (run) out.push(run);
      run = { ...e };
    }
    if (run) out.push(run);
  }
  // Long sides drawn whole are kept as they are too, so a bar that also
  // touches a longer line of the plan is still found.
  for (const e of pieces) if (e.to - e.from >= 40) out.push(e);
  return out;
}

/** Which end of a bar a label sits at, or null when it is at neither. */
function endOf(
  label: Label,
  edge: Edge,
  opposite: Edge,
  cells: number,
): 'start' | 'end' | null {
  if (endDistance(label, edge, opposite, cells) === null) return null;
  const [from, to] = edge.horizontal
    ? [label.x0, label.x1]
    : [label.y0, label.y1];
  const end = Math.max(from - edge.to, edge.to - to, 0);
  const start = Math.max(from - edge.from, edge.from - to, 0);
  return start <= end ? 'start' : 'end';
}

/** A number printed at each end of the bar: 0 and 20 m, or 0 and 16'. */
function numberedEnds(
  labels: readonly Label[],
  edge: Edge,
  opposite: Edge,
  cells: number,
): boolean {
  let start = false;
  let end = false;
  for (const label of labels) {
    if (label.source === 'note' || label.unreliable) continue;
    if (!BAR_NUMBER.test(label.text.trim())) continue;
    const at = endOf(label, edge, opposite, cells);
    if (at === 'start') start = true;
    else if (at === 'end') end = true;
    if (start && end) return true;
  }
  return false;
}

/** The ratio the bar is drawn at, such as `1 : 50`, written at one of its ends. */
function ratioAtEnd(
  labels: readonly Label[],
  edge: Edge,
  opposite: Edge,
  cells: number,
  ratio: number,
): boolean {
  return labels.some((label) => {
    if (label.source === 'note' || label.unreliable) return false;
    const stated = captionRatio(label.text);
    return (
      stated !== null &&
      Math.abs(stated / ratio - 1) < 0.005 &&
      endDistance(label, edge, opposite, cells) !== null
    );
  });
}

/** A 0 at one end of the bar and a distance with a unit at the other. */
function labelledAtBothEnds(
  labels: readonly Label[],
  edge: Edge,
  opposite: Edge,
  cells: number,
): boolean {
  let zero = false;
  let unit = false;
  for (const label of labels) {
    if (label.source === 'note') continue;
    if (endDistance(label, edge, opposite, cells) === null) continue;
    const text = label.text.trim();
    if (/^0+(?:[.,]0+)?\s*(?:m|metres?|meters?)?$/i.test(text)) zero = true;
    else if ((labelMetres(text) ?? 0) > 0) unit = true;
  }
  return zero && unit;
}

function barEndLabel(
  labels: readonly Label[],
  edge: Edge,
  opposite: Edge,
  cells: number,
): boolean {
  for (const label of labels) {
    if (label.source === 'note') continue;
    if (endDistance(label, edge, opposite, cells) === null) continue;
    if (isBarEndText(label.text.trim())) return true;
  }
  return false;
}

/**
 * A line of the plan inside the cells: parallel to the bar, or on a slant,
 * and longer than 1.8 cell widths. The bar's own ticks stand across it
 * and are shorter.
 */
function planInkInside(
  ink: InkIndex,
  edge: Edge,
  opposite: Edge,
  cells: number,
): boolean {
  const length = edge.to - edge.from;
  const depth = opposite.at - edge.at;
  if (!(length > 0) || !(depth > 0) || cells < 1) return false;
  const limit = (length / cells) * 1.8;
  const x0 = edge.horizontal ? edge.from : edge.at;
  const x1 = edge.horizontal ? edge.to : opposite.at;
  const y0 = edge.horizontal ? edge.at : edge.from;
  const y1 = edge.horizontal ? opposite.at : edge.to;
  for (
    let gx = Math.floor(x0 / INK_CELL);
    gx <= Math.floor(x1 / INK_CELL);
    gx++
  )
    for (
      let gy = Math.floor(y0 / INK_CELL);
      gy <= Math.floor(y1 / INK_CELL);
      gy++
    )
      for (const mark of ink.get(gx * 100_003 + gy) ?? []) {
        if (mark.size <= limit) continue;
        const along =
          ((edge.horizontal ? mark.x : mark.y) - edge.from) / length;
        const across = ((edge.horizontal ? mark.y : mark.x) - edge.at) / depth;
        if (along <= 0.02 || along >= 0.98) continue;
        if (across <= 0.08 || across >= 0.92) continue;
        const parallel = edge.horizontal
          ? mark.axis === 'horizontal'
          : mark.axis === 'vertical';
        if (parallel || mark.axis === null) return true;
      }
  return false;
}

const INK_CELL = 64;
interface InkMark {
  x: number;
  y: number;
  size: number;
  weight: number;
  axis: 'horizontal' | 'vertical' | null;
  /** Undirected angle of a stroke, 0 horizontal to PI/2 vertical. Null for a fill. */
  angle: number | null;
}
type InkIndex = Map<number, InkMark[]>;

/** A separate dimension needs a printed distance, a line and a mark at each end. */
function confirmingDimension(
  labels: readonly Label[],
  ink: InkIndex,
  edge: Edge,
  opposite: Edge,
  ptPerM: number,
): string | undefined {
  for (const label of labels) {
    if (label.source === 'note') continue;
    const text = label.text.trim();
    const lengths = dimensionLengths(text);
    if (!lengths.length) continue;
    const x = (label.x0 + label.x1) / 2;
    const y = (label.y0 + label.y1) / 2;
    const along = edge.horizontal ? x : y;
    const across = edge.horizontal ? y : x;
    // The scale bar's own numbers and ticks cannot confirm it.
    if (
      along >= edge.from - LABEL_REACH_PT &&
      along <= edge.to + LABEL_REACH_PT &&
      across >= edge.at - LABEL_REACH_PT &&
      across <= opposite.at + LABEL_REACH_PT
    )
      continue;
    const axis = label.vertical ? 'vertical' : 'horizontal';
    for (const metres of lengths) {
      for (const line of nearbyInk(ink, x, y, LABEL_REACH_PT)) {
        if (
          line.axis !== axis ||
          line.size < 20 ||
          Math.abs(line.size / (metres * ptPerM) - 1) > 0.01
        )
          continue;
        const dx = axis === 'horizontal' ? line.size / 2 : 0;
        const dy = axis === 'vertical' ? line.size / 2 : 0;
        if (
          crossesEnd(ink, line.x - dx, line.y - dy, axis) &&
          crossesEnd(ink, line.x + dx, line.y + dy, axis)
        )
          return text;
      }
    }
  }
}

/** The smaller angle between two undirected lines, 0 parallel to PI/2 perpendicular. */
function undirectedDelta(a: number, b: number): number {
  let d = Math.abs(a - b) % Math.PI;
  if (d > Math.PI / 2) d = Math.PI - d;
  return d;
}

/**
 * A tick or an arrowhead at the end of a dimension. A tick may stand square
 * to the line or between 30 and 60 degrees. An arrowhead is a short stroke
 * whose tip is the end and whose wing is 10 to 50 degrees off the line.
 */
function crossesEnd(
  ink: InkIndex,
  x: number,
  y: number,
  axis: InkMark['axis'],
): boolean {
  const crossingAxis = axis === 'horizontal' ? 'vertical' : 'horizontal';
  const dim = axis === 'horizontal' ? 0 : Math.PI / 2;
  for (const mark of nearbyInk(ink, x, y, 21)) {
    if (mark.axis === crossingAxis && mark.size >= 2 && mark.size <= 40) {
      const dx = Math.abs(mark.x - x);
      const dy = Math.abs(mark.y - y);
      const [along, across] = axis === 'horizontal' ? [dx, dy] : [dy, dx];
      if (along <= 0.5 && across <= mark.size / 2 + 0.5) return true;
    }
    if (mark.angle === null || mark.size < 2 || mark.size > 40) continue;
    const delta = undirectedDelta(mark.angle, dim);
    if (
      delta >= (30 * Math.PI) / 180 &&
      delta <= (60 * Math.PI) / 180 &&
      Math.hypot(mark.x - x, mark.y - y) <= 1.25
    )
      return true;
    if (
      mark.size > 24 ||
      delta < (10 * Math.PI) / 180 ||
      delta > (50 * Math.PI) / 180
    )
      continue;
    const ux = Math.cos(mark.angle);
    const uy = Math.sin(mark.angle);
    const along = (x - mark.x) * ux + (y - mark.y) * uy;
    const across = Math.abs((x - mark.x) * uy - (y - mark.y) * ux);
    if (across <= 1.25 && Math.abs(Math.abs(along) - mark.size / 2) <= 1.5)
      return true;
  }
  return false;
}

function* nearbyInk(
  ink: InkIndex,
  x: number,
  y: number,
  reach: number,
): Iterable<InkMark> {
  for (
    let gx = Math.floor((x - reach) / INK_CELL);
    gx <= Math.floor((x + reach) / INK_CELL);
    gx++
  )
    for (
      let gy = Math.floor((y - reach) / INK_CELL);
      gy <= Math.floor((y + reach) / INK_CELL);
      gy++
    )
      for (const mark of ink.get(gx * 100_003 + gy) ?? [])
        if (Math.abs(mark.x - x) <= reach && Math.abs(mark.y - y) <= reach)
          yield mark;
}

/** Where the sheet's ink is, in a coarse grid: each segment and small fill. */
function inkIndex(sheet: Sheet): InkIndex {
  const index: InkIndex = new Map();
  const add = (
    x: number,
    y: number,
    size: number,
    weight: number,
    axis: InkMark['axis'],
    angle: number | null,
  ) => {
    const key = Math.floor(x / INK_CELL) * 100_003 + Math.floor(y / INK_CELL);
    const list = index.get(key);
    const mark = { x, y, size, weight, axis, angle };
    if (list) list.push(mark);
    else index.set(key, [mark]);
  };
  for (const stroke of sheet.strokes) {
    const p = stroke.pts;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const x0 = p[i] as number;
      const y0 = p[i + 1] as number;
      const x1 = p[i + 2] as number;
      const y1 = p[i + 3] as number;
      const dx = Math.abs(x1 - x0);
      const dy = Math.abs(y1 - y0);
      const size = Math.hypot(dx, dy);
      const axis = dy <= 0.05 ? 'horizontal' : dx <= 0.05 ? 'vertical' : null;
      let angle = Math.atan2(y1 - y0, x1 - x0);
      if (angle < 0) angle += Math.PI;
      if (angle >= Math.PI) angle = 0;
      add((x0 + x1) / 2, (y0 + y1) / 2, size, size, axis, angle);
    }
  }
  for (const f of sheet.fills)
    add(
      (f.x0 + f.x1) / 2,
      (f.y0 + f.y1) / 2,
      Math.max(f.x1 - f.x0, f.y1 - f.y0),
      Math.sqrt(f.area) * 4,
      null,
      null,
    );
  return index;
}

/**
 * How many alternating cells lie between two edges, or 0. A bar is one row of
 * dark and light cells, or two rows in a checker pattern.
 */
/** The ink that lies within a band along a bar, at an offset across it. */
function bandInk(ink: InkIndex, a: Edge, from: number, to: number): number {
  const length = a.to - a.from;
  const x0 = a.horizontal ? a.from : from;
  const x1 = a.horizontal ? a.to : to;
  const y0 = a.horizontal ? from : a.from;
  const y1 = a.horizontal ? to : a.to;
  let total = 0;
  for (
    let gx = Math.floor(x0 / INK_CELL);
    gx <= Math.floor(x1 / INK_CELL);
    gx++
  )
    for (
      let gy = Math.floor(y0 / INK_CELL);
      gy <= Math.floor(y1 / INK_CELL);
      gy++
    )
      for (const mark of ink.get(gx * 100_003 + gy) ?? []) {
        if (mark.size > length * 0.35) continue;
        if (mark.x > x0 && mark.x < x1 && mark.y > y0 && mark.y < y1)
          total += mark.weight;
      }
  return total;
}

/**
 * The ink beside a bar's band, as a share of the band's own: the bands of
 * the same depth on each side. Null when the bar sits in a field of the same
 * ink, both sides holding at least half as much as the bar.
 */
function besideInk(ink: InkIndex, a: Edge, b: Edge): number | null {
  const depth = b.at - a.at;
  const own = bandInk(ink, a, a.at, b.at);
  if (own <= 0) return 0;
  const before = bandInk(ink, a, a.at - depth, a.at) / own;
  const after = bandInk(ink, a, b.at, b.at + depth) / own;
  return before >= 0.5 && after >= 0.5 ? null : before + after;
}

function barCells(ink: InkIndex, a: Edge, b: Edge): number {
  const length = a.to - a.from;
  const depth = b.at - a.at;
  // Ink inside the band, as positions along the bar and across it (0 to 1).
  const marks: Array<{ along: number; across: number; weight: number }> = [];
  const x0 = a.horizontal ? a.from : a.at;
  const y0 = a.horizontal ? a.at : a.from;
  const x1 = a.horizontal ? a.to : b.at;
  const y1 = a.horizontal ? b.at : a.to;
  for (
    let gx = Math.floor(x0 / INK_CELL);
    gx <= Math.floor(x1 / INK_CELL);
    gx++
  ) {
    for (
      let gy = Math.floor(y0 / INK_CELL);
      gy <= Math.floor(y1 / INK_CELL);
      gy++
    ) {
      for (const mark of ink.get(gx * 100_003 + gy) ?? []) {
        // A line along the whole bar is a frame or divider, not a cell's ink.
        if (mark.size > length * 0.35) continue;
        const along = ((a.horizontal ? mark.x : mark.y) - a.from) / length;
        const across = ((a.horizontal ? mark.y : mark.x) - a.at) / depth;
        if (along > 0 && along < 1 && across > 0.02 && across < 0.98)
          marks.push({ along, across, weight: mark.weight });
      }
    }
  }
  if (marks.length < 2) return 0;
  for (const cells of [10, 20, 5, 4, 8, 6, 2, 3]) {
    // A bar of four cells or more shows ink in at least four places; a
    // shorter one, a filled cell and a tick, is held to its end labels.
    if (cells >= 4 && marks.length < 4) continue;
    const top = new Array<number>(cells).fill(0);
    const bottom = new Array<number>(cells).fill(0);
    for (const m of marks) {
      const i = Math.min(cells - 1, Math.floor(m.along * cells));
      if (m.across < 0.5) top[i] = (top[i] as number) + m.weight;
      else bottom[i] = (bottom[i] as number) + m.weight;
    }
    const all = top.map((t, i) => t + (bottom[i] as number));
    const mean = all.reduce((s, v) => s + v, 0) / cells;
    if (mean <= 0) continue;
    // One row: dark and light cells alternate along the bar.
    const dark = all.map((v) => v > mean * 1.4);
    const light = all.map((v) => v < mean * 0.6);
    const oneRow =
      all.every((_, i) => (i % 2 === 0 ? dark[i] : light[i])) ||
      all.every((_, i) => (i % 2 === 0 ? light[i] : dark[i]));
    // Two rows: the dark half swaps sides from cell to cell.
    const side = top.map((t, i) => {
      const bt = bottom[i] as number;
      if (t > bt * 3 && t > mean * 0.3) return 1;
      if (bt > t * 3 && bt > mean * 0.3) return -1;
      return 0;
    });
    const checker =
      side.every((s) => s !== 0) &&
      side.every((s, i) => i === 0 || s === -(side[i - 1] as number));
    if (oneRow || checker) return cells;
  }
  return 0;
}

// A written length, in any of the ways a sheet writes one. Feet and inches,
// as 12'-6", 12' 6 1/2" or 12'; feet as 12 ft; a number with a unit of
// length or area, as 3.2 m, 320 cm, 1200 mm, 12.5 m², or in Hebrew 3.20 מ'
// and 320 ס"מ; or a label that is only numbers of two digits or more, or
// with decimals, as 3.20, 3,20 or 3200, which is how most dimension text is
// written. A pipe size in inches alone (4"), a diameter (Ø110, DN100), a
// level with its sign (+3.20) and a grid number of one digit are none.
const FEET_LENGTH =
  /(?<![\d./])\d{1,5}(?:\.\d{1,3})?\s*(?:['’′׳]|ft\b\.?|feet\b|foot\b)/i;
const UNIT_LENGTH =
  /(?<![\d./])\d{1,7}(?:[.,]\d{1,3})?\s*(?:mm|cm|m|metres?|meters?|sq\s*m|sqm|מ["״]מ|ס["״]מ|מ["״]ר|מ['׳])(?![a-z])/i;
const UNIT_BEFORE = /(?:מ['׳]|מ["״]ר)\s*\d/;
const NUMBER = String.raw`(?:\d{2,5}|\d{1,4}[.,]\d{1,3})`;
const NUMBERS_ONLY = new RegExp(`^${NUMBER}(?:\\s+${NUMBER})*$`);

/**
 * Whether a label can be read as a written length, once any ratio, scale or
 * slope it states is taken out: the caption "1/8" = 1'-0"" is no dimension.
 */
export function writesLength(text: string): boolean {
  const rest = text
    .replace(SLOPE_RATIO, ' ')
    .replace(new RegExp(IMPERIAL.source, 'g'), ' ')
    .replace(new RegExp(RATIO.source, 'g'), ' ')
    .trim();
  return (
    FEET_LENGTH.test(rest) ||
    UNIT_LENGTH.test(rest) ||
    UNIT_BEFORE.test(rest) ||
    NUMBERS_ONLY.test(rest)
  );
}

/**
 * Whether the sheet gives nothing a stated scale could be checked against:
 * no label reads as a written length (`writesLength`), and every label was
 * read. Text that could not be read, a label marked unreliable, or a
 * picture over `pictured` of the sheet may hold a dimension, so such a
 * sheet is never said to have none.
 */
export function noWrittenLength(sheet: Sheet, pictured: number): boolean {
  if (sheet.unreadableText > 0 || sheet.pictureShare >= pictured) return false;
  if (sheet.labels.some((l) => l.unreliable)) return false;
  return !sheet.labels.some((l) => writesLength(l.text));
}

/** Whether a caption states this ratio in feet and inches, as 1/4" = 1'-0". */
function statesImperial(sheet: Sheet, ratio: number): boolean {
  return sheet.labels.some((l) => {
    if (!IMPERIAL.test(l.text)) return false;
    const stated = captionRatio(l.text);
    return stated !== null && Math.abs(stated - ratio) < 0.01;
  });
}

/**
 * Whether the sheet holds any text a scale could be read from: a label with
 * a word of three letters or more. A sheet whose words are drawn as lines
 * keeps at most a linetype's letters as text.
 */
export function readableText(sheet: Sheet): boolean {
  return sheet.labels.some((l) => !l.unreliable && /\p{L}{3}/u.test(l.text));
}

/** Why a sheet with no readable text states no scale that can be read. */
export const NO_TEXT =
  'the sheet holds no word as text; its words, the scale among them, are drawn as lines or set in a font that cannot be read';

export class ScaleUnknown extends Error {
  readonly stated: number[];
  /** The graphic-bar caption, when that is all the sheet gives. */
  readonly bar?: string;
  constructor(stated: number[], bar?: string) {
    super('the scale is not known');
    this.name = 'ScaleUnknown';
    this.stated = stated;
    if (bar !== undefined) this.bar = bar;
  }
}

export interface ScaleOptions {
  /** A ratio the caller gives: the N of 1:N. */
  ratio?: number;
  /** Points per metre the caller measured; overrides everything. */
  ptPerM?: number;
}

export function sheetScale(sheet: Sheet, options: ScaleOptions = {}): Scale {
  const chosen = chooseRatios(sheet);
  const stated = chosen.ratios;
  const ratio =
    options.ratio ??
    (options.ptPerM === undefined
      ? stated[0]
      : Math.round(nominalPtPerM(1) / options.ptPerM));
  if (ratio === undefined) throw new ScaleUnknown(stated, chosen.bar);
  const others = stated.filter((n) => n !== ratio).map((n) => `1:${n}`);
  const conflict =
    stated.length > 1
      ? `the sheet also states ${others.join(', ')}`
      : undefined;
  if (options.ptPerM !== undefined) {
    return {
      ratio,
      ptPerM: options.ptPerM,
      basis: 'flag',
      given: true,
      stated,
      ...(conflict ? { conflict } : {}),
    };
  }
  const given = options.ratio !== undefined;
  // A sheet that states its scale in feet and inches draws its bar in feet.
  const bar = statesImperial(sheet, ratio)
    ? (findScaleBar(sheet, ratio, FOOT_BAR) ?? findScaleBar(sheet, ratio))
    : findScaleBar(sheet, ratio);
  const useBar =
    bar !== null &&
    (Math.abs(bar.differencePct) <= MAX_BAR_DIFFERENCE_PCT ||
      bar.dimensionLabel !== undefined);
  return {
    ratio,
    ptPerM: useBar ? bar.ptPerM : nominalPtPerM(ratio),
    basis: useBar ? 'bar' : given ? 'flag' : 'label',
    given,
    stated,
    ...(conflict ? { conflict } : {}),
    ...(bar && { bar }),
  };
}
