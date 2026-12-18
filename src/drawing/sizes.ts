// Pipe sizes are written beside the pipe: "Ø160-1%", "F-Ø3"", "DN100". A run
// takes the size of a label written along it: just above or below the line,
// or in a break left in the line for it. A run with no label of its own takes
// the size of the runs of its group that it touches, when they all agree. The
// rest stays unsized, and is reported as such.
//
// Pipes of different systems run side by side and cross. A line that passes
// straight through a label's text is not that label's pipe, so it is refused.

import { AxiError } from '../errors.ts';
import { BAND, type Label, MM_PER_PT, type Stroke } from './model.ts';
import { distanceToRun, drawnWithin, type Run, runsTouch } from './runs.ts';

export interface SizeLabel {
  /** Normalised: Ø110, 3", DN100. */
  size: string;
  /** The label as written. */
  text: string;
  /** The system code it starts with, letters only: F, CW, HF. Null without one. */
  code: string | null;
  /** The label is a size and nothing else, such as Ø63 or 4". */
  alone: boolean;
  /** Written as a run label: it carries a slope or a system prefix. */
  onRun: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  vertical: boolean;
  /** One character: its direction cannot be told from its box. */
  short: boolean;
  /**
   * Placed at the far end of a leader line drawn from the label to its pipe:
   * its box is that point, and it sizes the run the point lies on.
   */
  leader?: boolean;
  /** The endpoint beside the text, to recognise the leader's own stroke. */
  leaderFrom?: readonly [number, number];
  /**
   * Sizes only a pipe drawn as a filled band: a size written alone or in a
   * caption, which beside a line may be a fixture's or a riser's.
   */
  bandOnly?: boolean;
  /**
   * A size written alone that lies within reach of exactly one run: it
   * sizes that run, which reports its basis as plain.
   */
  plain?: boolean;
  /**
   * A width by a height, which sizes a duct and never a pipe. In doubt, as a
   * room's size or a note on a size is, it sizes nothing, and keeps another
   * size off the duct it is written on.
   */
  rectangular?: 'size' | 'doubt';
  /** How far this label may stand from its run, in points, in place of `reach`. */
  reach?: number;
}

const METRIC = /Ø\s*(\d{1,4}(?:\.\d+)?)(?!\s*["\d./])(?:\s*mm\b)?/i;
const INCH = /(?:Ø\s*)?(\d{1,2}(?:\.\d+)?(?:\s*\d\/\d)?|\d\/\d)\s*"/;
const DN = /\bDN\s*(\d{2,4})\b/i;
/**
 * Right-to-left text is stored as it is seen, so its signs come after their
 * numbers: "Ø160 -1%" reads "%1- 160Ø". Some offices write the sign after
 * the number on purpose, with its unit: "110mmØ".
 */
const METRIC_MIRRORED = /(?<![\d.])(\d{2,4})\s*(?:mm\s*)?Ø/i;
/**
 * Millimetres with no diameter sign, as "110 mm" or "SW-100mm": only at the
 * start of the label, or after a code or status word. A figure in mm inside
 * a sentence is a note's, as "drawn to scale, 200 mm". Two or three digits
 * only: a four-digit figure in mm is a dimension, such as a 1200 mm opening.
 */
const MILLIMETRES =
  /^(\s*(?:[A-Z][A-Za-z0-9.]{0,5}\s*-\s*|[A-Z]{1,6}\s+)?)(\d{2,3})\s*mm\b/;
export const SLOPE = /(\d+(?:\.\d+)?)\s*%|%\s*(\d+(?:\.\d+)?)\s*-/;
export function slopeOf(text: string) {
  const m = SLOPE.exec(sizeText(text));
  return m?.[1] ?? m?.[2];
}
const PREFIX = /^[A-Za-z][A-Za-z0-9.]{0,5}\s*-/;
/**
 * A size and nothing else: Ø63, 4", Ø2", 3/4", Ø1 1/2", Ø1.5", DN100,
 * 110 mm, 110mmØ. Read on the text as `sizeText` writes it.
 */
const ALONE =
  /^(?:Ø\s*\d+(?:[.,]\d+)?(?:\s*mm)?|\d+\s*(?:mm\s*)?Ø|(?:Ø\s*)?\d+(?:\.\d+|\/\d+)?(?:\s*\d\/\d)?\s*"(?:\s*Ø)?|DN\s*\d+|\d{2,3}\s*mm)$/i;

/**
 * Words a label may start with to say what is done to the pipe, not which
 * system it is: existing, new, relocated. In "EX-1" CW" the system is CW.
 * The default list is the abbreviations common on US and Australian sheets;
 * In measure and summary, a group named by one of these words makes it a
 * system's code, for an office that writes it so.
 */
export const STATUS_WORDS: readonly string[] = [
  'EX',
  'EXIST',
  'E',
  'NEW',
  'RELOC',
  'R',
];

/** How the labels of a sheet are read. */
export interface SizeGrammar {
  /** Status words, upper case; see `STATUS_WORDS`. */
  status?: readonly string[];
  /** Read a width by a height, and no pipe size; see `rectangularSize`. */
  rectangular?: boolean;
}

/** Fractions written as one character: 1½" is 1 1/2". */
const VULGAR: Readonly<Record<string, string>> = {
  '½': '1/2',
  '¼': '1/4',
  '¾': '3/4',
  '⅛': '1/8',
  '⅜': '3/8',
  '⅝': '5/8',
  '⅞': '7/8',
};

/**
 * A label's text with its size written one way: every diameter sign
 * (⌀, ∅, ø) as Ø, 1½" as 1 1/2", and 1-1/4" as 1 1/4". A feet-and-inches
 * dimension, such as 24'-0" or 3' 6 1/2", is a length and never a pipe
 * size, so it is blanked out; so is a width by a height in mm, such as
 * 720mm W x 1550mm H, which sizes an opening or a duct.
 */
export function sizeText(text: string): string {
  return (
    text
      .replace(/[⌀∅ø]/g, 'Ø')
      .replace(
        /(\d)?\s*([¼-¾⅛-⅞])/g,
        (_m, whole: string | undefined, f: string) =>
          `${whole === undefined ? '' : `${whole} `}${VULGAR[f] ?? f}`,
      )
      .replace(/\d+\s*['’′]\s*-?\s*\d+(?:[\s-]+\d\/\d+)?\s*"/g, (m) =>
        ' '.repeat(m.length),
      )
      .replace(
        /\d+\s*mm\s*(?:[A-Z]\s*)?[x×]\s*\d+(?:\s*mm)?(?:\s*[A-Z]\b)?/gi,
        (m) => ' '.repeat(m.length),
      )
      // A whole number and a fraction joined by a hyphen are one size. A
      // number right after a letter is part of a code, as in W1-3/4".
      .replace(
        /(?<![A-Za-z0-9./])(\d{1,2})\s?-\s?(\d\/\d{1,2})(?=\s*")/g,
        '$1 $2',
      )
  );
}

/**
 * A system code: the letters before the first digit, dots left out. "C.W.2-"
 * and "CW1" are both CW, and "OD7A" is OD: a letter after the number names
 * one line of the system, not another system.
 */
export function codeOf(text: string): string | null {
  const head = /^[^0-9]*/.exec(text)?.[0] ?? '';
  const letters = head.replace(/[^A-Za-z]/g, '').toUpperCase();
  return letters || null;
}

/** A size found in a label's text: where it starts and ends. */
interface SizeMatch {
  size: string;
  index: number;
  end: number;
}

/** An inch size's value in inches: 1 1/4 is 1.25. */
function inches(size: string): number {
  let total = 0;
  for (const part of size.split(' ')) {
    const [a, b] = part.split('/').map(Number) as [number, number?];
    total += b === undefined ? a : a / b;
  }
  return total;
}

/** The size in text already written as `sizeText` writes it. */
function sizeMatch(t: string): SizeMatch | null {
  const at = (size: string, m: RegExpExecArray): SizeMatch => ({
    size,
    index: m.index,
    end: m.index + m[0].length,
  });
  const dn = DN.exec(t);
  if (dn) return at(`DN${dn[1]}`, dn);
  const inch = INCH.exec(t);
  const metric = METRIC.exec(t);
  // A size of no inches is a dimension's remainder, never a pipe.
  const inchSize = inch ? (inch[1] as string).replace(/\s+/g, ' ') : null;
  // An inch fraction is less than one, as 1/2 or 3/4 are; 4/2" is no size
  // the grammar can read, so the label states none rather than a guess.
  const fraction = inchSize ? /(\d+)\/(\d+)/.exec(inchSize) : null;
  if (fraction && Number(fraction[1]) >= Number(fraction[2])) return null;
  if (
    inch &&
    inchSize &&
    inches(inchSize) > 0 &&
    (!metric || inch.index <= metric.index)
  )
    return at(`${inchSize}"`, inch);
  if (metric) return at(`Ø${metric[1]}`, metric);
  const mirrored = METRIC_MIRRORED.exec(t);
  if (mirrored) return at(`Ø${mirrored[1]}`, mirrored);
  const mm = MILLIMETRES.exec(t);
  // The size starts at its number, after any code before it.
  if (mm)
    return {
      size: `Ø${mm[2]}`,
      index: (mm[1] as string).length,
      end: mm[0].length,
    };
  return null;
}

/** The pipe size a label states, or null. */
export function sizeOf(text: string): string | null {
  return sizeMatch(sizeText(text.trim()))?.size ?? null;
}

/**
 * A rectangular duct's size, its width by its height: 500x250, 500 x 250,
 * 500X250, 500×250, each side with or without mm; or 12"x8" and 12x8". Two
 * whole numbers and no third: 2x500x250 counts ducts and 500x250x1200 is a
 * box. A letter before it makes it part of a code; a letter after it, as in
 * 720 W x 1550 H, names the sides of an opening; a unit other than mm, a
 * decimal or an angle is no duct's size either.
 */
const RECTANGULAR =
  /(?<![\p{L}\d.,/\u00d8\u00d7]|[x\u00d7]\s+)([1-9]\d{0,3})(?:\s*mm)?(\s*["\u201d\u2033])?\s*[x\u00d7]\s*([1-9]\d{0,3})(\s*["\u201d\u2033]|\s*mm\b)?(?![.,]?\d|\s*[x\u00d7/%\u00b0'\u2019\u2032]|\s*(?:[a-z]|cm|in|ft)(?!\p{L}))/giu;
/** The sides of a duct in millimetres, or centimetres, as two to four digits. */
const DUCT_SIDE_LEAST = 10;
const DUCT_SIDE_MOST = 3000;
/** The same limits in inches. */
const DUCT_INCH_LEAST = 3;
const DUCT_INCH_MOST = 120;

/** The one width by height in a label's text, in inches or as written. */
function rectangularMatch(t: string): (SizeMatch & { doubt: boolean }) | null {
  const all = [...t.matchAll(RECTANGULAR)];
  const m = all[0];
  if (!m || all.length > 1) return null;
  const [text, w, first, h, last] = m as unknown as [
    string,
    string,
    string | undefined,
    string,
    string | undefined,
  ];
  const inch = last !== undefined && !/mm/i.test(last);
  if (first !== undefined && !inch) return null;
  const least = inch ? DUCT_INCH_LEAST : DUCT_SIDE_LEAST;
  const most = inch ? DUCT_INCH_MOST : DUCT_SIDE_MOST;
  return {
    size: inch ? `${w}"x${h}"` : `${w}x${h}`,
    index: m.index,
    end: m.index + text.length,
    // One digit may be a cable's cores; a long side, a room's or a panel's.
    doubt: [Number(w), Number(h)].some((side) => side < least || side > most),
  };
}

/** The width by height a label states, such as 500x250, or null. */
export function rectangularSize(text: string): string | null {
  if (ambiguousLabel(text)) return null;
  return rectangularMatch(text.trim())?.size ?? null;
}

/**
 * A system code written after the size, as in 4" CW or Ø150 SD: a word of
 * capitals that ends the label, or is followed by a comma, a semicolon, a
 * bracket or a slope, as in 3" ST (1/8" / 12") or 2" SAN, TYP. A word
 * followed by more words is the start of a note, as in 110mmØ TO
 * PENETRATE or 1" TEST VALVE, and names no system; such a label is read as
 * a size with no code, as before. An X, alone or with a number, is the "by"
 * of 12" X 8" or a count, as in Ø3"X2.
 */
const CODE_AFTER =
  /^[\s-]*([A-Z][A-Za-z.]{0,5}\d*)(?=\s*(?:$|[,;(@]|\d+(?:\.\d+)?\s*%))/;

// Blank a separately written rate so its number cannot be read as part
// of a size. Keep the space between the size and any following code.
const RATE =
  /(^|[\s(=])\d+(?:[.,]\d+)?\s*(?:[cmk]?m[23²³]?|m?l|kg|g)\s*\/\s*(?:s|sec|min|h|hr)\b/giu;

/** A question or an alternative cannot establish a single system.
 * Numeric fractions, slopes and rates such as 2 L/s remain readable. */
export function ambiguousLabel(text: string): boolean {
  if (/[?\u061f\uff1f]|\s+or\s+/iu.test(text)) return true;
  const words = text
    .replace(RATE, ' ')
    .replace(/\b(?:UP\s*\/\s*DN|DN\s*\/\s*UP)\b/giu, ' ')
    .replace(/\d+\/\d+"\s*\/\s*\d+"/gu, ' ');
  return /[\p{L}\p{N}"]\.?\s*[/|\u2044\uff0f]\s*\p{L}|"\s*[/|\u2044\uff0f]\s*\d/u.test(
    words,
  );
}

/** Joined fixture dimensions are an uncoded annotation, not two systems. */
export const fixtureDimensions = (text: string): boolean =>
  /^\p{L}+\d+"\/\d+"$/u.test(text.trim());

/** Whether a label is a size and nothing else, so that it names no system. */
export function bareSize(text: string): boolean {
  const t = text.trim();
  if (ALONE.test(sizeText(t))) return true;
  const sides = rectangularMatch(t);
  return sides !== null && sides.end - sides.index === t.length;
}

/** What may stand beside a duct's size: nothing, or a code of one to three letters. */
const CODE_ONLY = /^[\s-]*(?:[A-Z]{1,3}\d{0,2}[\s-]*)?$/;

export function sizeLabels(
  labels: readonly Label[],
  grammar: SizeGrammar = {},
): SizeLabel[] {
  const status = new Set(
    (grammar.status ?? STATUS_WORDS).map((w) => w.toUpperCase()),
  );
  const out: SizeLabel[] = [];
  for (const label of labels) {
    // Without a dash, slope or separate code, joined fixture dimensions
    // remain visible but cannot size a run.
    if (ambiguousLabel(label.text) && !fixtureDimensions(label.text)) continue;
    const written = label.text.trim().replace(RATE, ' ');
    const t = grammar.rectangular ? written : sizeText(written);
    // One label that lists several sizes is a legend line, not a pipe's size.
    if ((t.match(/Ø/g)?.length ?? 0) > 1) continue;
    const sides = grammar.rectangular ? rectangularMatch(t) : null;
    const found = grammar.rectangular ? sides : sizeMatch(t);
    if (!found) continue;
    const prefix = PREFIX.exec(t);
    let code = prefix ? codeOf(prefix[0]) : null;
    let onRun = SLOPE.test(t) || prefix !== null;
    // Size first, then the system: 4" CW. A status word may come before
    // the size, as in EX-1" CW, and is not the system.
    const before = t
      .slice(0, found.index)
      .replace(/[\s.-]+$/, '')
      .toUpperCase();
    if (before === '' || status.has(before)) {
      const word = CODE_AFTER.exec(t.slice(found.end))?.[1];
      if (word && !/^X\d*$/i.test(word)) {
        code = codeOf(word);
        onRun = true;
      }
    }
    out.push({
      size: found.size,
      text: label.text.trim(),
      code,
      alone: sides
        ? sides.end - sides.index === t.length
        : ALONE.test(t.trim()),
      onRun,
      x0: label.x0,
      y0: label.y0,
      x1: label.x1,
      y1: label.y1,
      vertical: label.vertical,
      short: label.text.trim().length <= 1,
    });
    // Beside a system's short code, a duct's size may carry nothing else: any
    // other word is a note or a part, such as what stays, a hole or a door.
    if (sides)
      (out.at(-1) as SizeLabel).rectangular =
        !sides.doubt &&
        CODE_ONLY.test(t.slice(0, sides.index)) &&
        CODE_ONLY.test(t.slice(sides.end))
          ? 'size'
          : 'doubt';
  }
  return out;
}

export interface GroupedRun extends Run {
  /** Runs share sizes only within one group. */
  group: number;
  gap?: number;
  pen?: number;
  /**
   * How far the pipe's edge is from the run's line, in points: half its
   * width for a pipe drawn as a filled band, none for a line.
   */
  edge?: number;
  /** A band pipe's width on paper, in points: its outside diameter. */
  width?: number;
}

export interface SizedRun extends GroupedRun {
  size: string | null;
  /**
   * label: a label is written along it; plain: a size written alone lies on
   * it and on no other run; width: a band pipe's own width; neighbour: taken
   * from touching runs.
   */
  basis: 'label' | 'plain' | 'width' | 'neighbour' | 'along' | 'none';
  why?: string;
  /** The label that sized it, as written. Null unless the basis is a label. */
  label: string | null;
  /**
   * Every size label that found this run its best fit, as written, whether
   * or not its size won the run: the labels lying along the pipe.
   */
  placed?: string[];
  /** Paper gap in points from the label that won this run. */
  off?: number;
  proposal?: { size: string; labels: string[] };
  conflict?: {
    given: string;
    own: string[];
    labels: string[];
    outcome: 'own' | 'unsized';
  };
}

interface Evidence {
  label: SizeLabel;
  score: number;
  rank: { best: number; next: number };
}

export interface SizeOptions {
  carry?: {
    cos: number;
    stopped: (run: GroupedRun, x: number, y: number) => boolean;
    why: boolean;
    agree?: boolean;
  };
  // A label may be inadmissible as a vote yet contradict a proposed size.
  guard?: {
    extra: SizeLabel[];
    ledCaptions?: ReadonlyMap<SizeLabel, SizeLabel>;
    outside?: ReturnType<typeof outsideGroups>;
    margin: number;
    same: (a: string, b: string) => boolean;
  };
  /** A label beside a run may leave this much clear space to it, in points. */
  reach: number;
  /** Only members of a learned cluster can use its wider reach. */
  learned?: ReadonlySet<SizeLabel>;
  /** Runs within this distance touch, in points. */
  touch?: number;
  /**
   * Whether each group is a duct, by group number. A duct takes the sizes
   * written on it, a width by a height among them, and never a touching
   * run's: a main and its branch differ. No other group takes a width by a
   * height.
   */
  ducts?: readonly boolean[];
  /**
   * Each group's system code, by group number; null for a group with none. A
   * label with a code sizes only runs of the group with that code, and never
   * a run of a group with another code.
   */
  codes?: ReadonlyArray<string | null>;
  /**
   * The size a band pipe of this width on paper, in points, is, or null. A
   * band run no label sizes takes it before any neighbour's.
   */
  bandSize?: (width: number) => string | null;
  /**
   * A band's width on paper, in points, as millimetres at the sheet's scale.
   * With it, a band takes no size, from a label or a neighbour, that its
   * width rules out; see `BAND_WIDER` and `BAND_NARROWER`.
   */
  odMm?: (width: number) => number;
}

/**
 * A band is at most this many times as wide as its pipe's outside diameter.
 * An office may draw a pipe a little wider than it is; a band three times as
 * wide as a 2" pipe is a main or a duct that a branch's label sits beside,
 * or that the branch tees into, not that branch.
 */
const BAND_WIDER = 2;
/**
 * A band is at least this share of its pipe's outside diameter: one half of
 * a pipe drawn in two halves, whose other half was not found, still fits.
 */
const BAND_NARROWER = 0.45;

/** Whether a band `width` points across can be a pipe of `size`. */
function fitsBand(
  size: string,
  width: number | undefined,
  odMm: ((width: number) => number) | undefined,
): boolean {
  if (!width || !odMm) return true;
  const od = outsideDiameter(size);
  if (od === null) return true;
  const share = odMm(width) / od;
  return share <= BAND_WIDER && share >= BAND_NARROWER;
}

function labelGap(l: SizeLabel, r: GroupedRun) {
  const x = (l.x0 + l.x1) / 2 - r.x0,
    y = (l.y0 + l.y1) / 2 - r.y0;
  const d = Math.abs(x * (r.y1 - r.y0) - y * (r.x1 - r.x0)) / r.length;
  const half = l.leader ? 0 : Math.min(l.x1 - l.x0, l.y1 - l.y0) / 2;
  return Math.max(0, d - (r.edge ?? 0) - half);
}

export const DEFAULT_REACH_MM = 1.5;
const DEFAULT_REACH = DEFAULT_REACH_MM / MM_PER_PT;
const MAX_REACH = 50 / MM_PER_PT;
// PDF coordinates can be rounded to a hundredth of a point.
const EPS = 0.01;
type Choice = { run: GroupedRun; off: number };
export type ReachMatch = { best: Choice; rival?: Choice };
export interface Placements {
  count: number;
  missed?: SizeLabel[];
  far?: Map<SizeLabel, ReachMatch>;
  local?: Map<SizeLabel, 'outside' | 'line'>;
}

export const heightOf = (l: SizeLabel) =>
  l.vertical ? l.x1 - l.x0 : l.y1 - l.y0;

/** Find a unique largest interval. The full spread has to fit half
 * the shortest text height in it. A sliding minimum keeps this linear
 * after sorting, even when thousands of labels agree. */
export function learnReach(
  matches: Map<SizeLabel, ReachMatch>,
  min: number,
  max: number,
) {
  const offsets = [...matches]
    .flatMap(([label, { best, rival }]) => {
      const height = heightOf(label);
      return !rival &&
        !label.leader &&
        label.onRun &&
        !label.alone &&
        (label.code || slopeOf(label.text)) &&
        best.off <= height * max + EPS
        ? [{ label, height, off: best.off }]
        : [];
    })
    .sort((a, b) => a.off - b.off);
  const minima: number[] = [];
  const point = (i: number) => offsets[i] as (typeof offsets)[number];
  let head = 0,
    left = 0,
    count = 0,
    start = 0,
    tied = false;
  for (const [i, r] of offsets.entries()) {
    while (
      minima.length > head &&
      point(minima.at(-1) as number).height >= r.height
    )
      minima.pop();
    minima.push(i);
    while (
      r.off - point(left).off >
      point(minima[head] as number).height / 2 + EPS
    ) {
      if (minima[head] === left) head++;
      left++;
    }
    const n = i - left + 1;
    if (n > count) {
      count = n;
      start = left;
      tied = false;
    } else if (n === count) tied = true;
  }
  if (tied || count < min) return undefined;
  const chosen = offsets.slice(start, start + count);
  return {
    labels: new Set(chosen.map((l) => l.label)),
    reach: point(start + count - 1).off,
  };
}

interface Vote {
  off: number;
  count: number;
  score: number;
  /** The best-fitting label of this size, as written. */
  label: string;
  /** Every label of this size is a size written alone; see `SizeLabel.plain`. */
  plain: boolean;
}

function matchBudget() {
  let left = 25_000_000;
  return (n = 1) => {
    left -= n;
    if (left < 0)
      throw new AxiError(
        'too_large',
        'Too many possible run and label matches. Use --region or fewer groups.',
      );
  };
}

function runGrid(
  out: readonly GroupedRun[],
  charge: ReturnType<typeof matchBudget>,
) {
  // Runs in a grid, so each label looks only at those near it. A label names
  // one pipe, so it gives its size to the one run that fits it best.
  const cell = 48;
  let maxEdge = 0;
  const grid = new Map<number, number[]>();
  const keyOf = (gx: number, gy: number) => gx * 1_000_003 + gy;
  out.forEach((run, index) => {
    const steps = Math.max(1, Math.ceil(run.length / (cell / 2)));
    maxEdge = Math.max(maxEdge, run.edge ?? 0);
    charge(steps);
    let last = Number.NaN;
    for (let s = 0; s <= steps; s++) {
      const k = keyOf(
        Math.floor((run.x0 + ((run.x1 - run.x0) * s) / steps) / cell),
        Math.floor((run.y0 + ((run.y1 - run.y0) * s) / steps) / cell),
      );
      if (k === last) continue;
      last = k;
      const list = grid.get(k);
      if (list) list.push(index);
      else grid.set(k, [index]);
    }
  });
  // A sampled run may be half a step from its projection. For very wide
  // searches scan the finite run list instead of an unbounded cell box.
  return function* nearby(cx: number, cy: number, range: number) {
    const d = Math.ceil((range + maxEdge + cell / 2) / cell);
    if (d > 12) {
      charge(out.length);
      yield* out.keys();
      return;
    }
    const gx = Math.floor(cx / cell),
      gy = Math.floor(cy / cell);
    const seen = new Set<number>();
    for (let x = gx - d; x <= gx + d; x++)
      for (let y = gy - d; y <= gy + d; y++) {
        const indices = grid.get(keyOf(x, y));
        if (!indices) continue;
        charge(indices.length);
        for (const index of indices)
          if (!seen.has(index)) {
            seen.add(index);
            yield index;
          }
      }
  };
}

// A stroke reaching the leader tip may be the leader itself. A line
// continuing through the tip, however, may explain the label.
function localFit(label: SizeLabel, run: GroupedRun, cx: number, cy: number) {
  if (label.leader) {
    if (!label.leaderFrom) return true;
    const [x, y] = label.leaderFrom;
    const isLeader = (x0: number, y0: number, x1: number, y1: number) =>
      Math.hypot(cx - x0, cy - y0) <= EPS && Math.hypot(x - x1, y - y1) <= EPS;
    return (
      !isLeader(run.x0, run.y0, run.x1, run.y1) &&
      !isLeader(run.x1, run.y1, run.x0, run.y0)
    );
  }
  // A diagonal can pass through the text centre. Its ink must not rule
  // out a valid wider fit. For horizontal and vertical lines fit() already
  // checks whether the line is broken for the label.
  const ux = (run.x1 - run.x0) / run.length,
    uy = (run.y1 - run.y0) / run.length;
  if (Math.min(Math.abs(ux), Math.abs(uy)) <= 0.2) return true;
  const dx = cx - run.x0,
    dy = cy - run.y0;
  const radius = Math.min(label.x1 - label.x0, label.y1 - label.y0) / 4;
  if (Math.abs(dx * uy - dy * ux) >= radius) return true;
  const along = dx * ux + dy * uy;
  return drawnWithin(run, along - radius, along + radius) === 0;
}

/** A wider reach cannot claim a label already beside an unselected
 * run. Build that index only if a wider match is actually possible. */
export function outsideGroups(
  getRuns: () => GroupedRun[],
  odMm: (width: number) => number,
) {
  let runs: GroupedRun[];
  let nearby: ReturnType<typeof runGrid>;
  return (label: SizeLabel, bound: boolean) => {
    if (!nearby) {
      runs = getRuns();
      nearby = runGrid(runs, matchBudget());
    }
    const cx = (label.x0 + label.x1) / 2;
    const cy = (label.y0 + label.y1) / 2;
    for (const i of nearby(cx, cy, DEFAULT_REACH + heightOf(label) / 2)) {
      const run = runs[i] as GroupedRun;
      const score = fit(label, cx, cy, run, { reach: DEFAULT_REACH + EPS });
      if (
        Number.isFinite(score) &&
        (!bound || score < 1) &&
        localFit(label, run, cx, cy) &&
        fitsBand(label.size, run.width, odMm)
      )
        return true;
    }
    return false;
  };
}

export function sizeRuns(
  runs: readonly GroupedRun[],
  labels: readonly SizeLabel[],
  options: SizeOptions,
  /** Set to how many labels found a run to size. */
  placed?: Placements,
): SizedRun[] {
  const out: SizedRun[] = runs.map((r) => ({
    ...r,
    size: null,
    basis: 'none',
    label: null,
  }));
  const codes = options.codes ?? [];
  const bound = new Set(codes.filter((c): c is string => c !== null));
  const charge = matchBudget();
  const nearby = runGrid(out, charge);
  const votes: Array<Map<string, Vote>> = out.map(() => new Map());
  const evidence = new Map<SizedRun, Evidence[]>();
  const guard = options.guard;
  const candidates = guard ? [...labels, ...guard.extra] : labels;
  const disputed = new Map<SizedRun, SizeLabel[]>();
  const refused = new Set<SizeLabel>();
  const elsewhere = new Set<SizeLabel>();
  const placedOn = new Map<SizeLabel, SizedRun>();
  for (const [at, label] of candidates.entries()) {
    const rank = { best: Infinity, next: Infinity };
    const voting = at < labels.length;
    let mismatch: { run: SizedRun; score: number } | undefined;
    const cx = (label.x0 + label.x1) / 2;
    const cy = (label.y0 + label.y1) / 2;
    const reach =
      label.reach !== undefined && !label.leader
        ? label.reach
        : options.learned && !options.learned.has(label)
          ? DEFAULT_REACH
          : options.reach;
    const half = label.leader ? 0 : heightOf(label) / 2;
    const margin = guard?.margin ?? 0.5;
    let best = -1,
      bestScore = Infinity,
      off = Infinity;
    const eligible = (r: SizedRun, score: number) => {
      if (
        (label.bandOnly && !r.width) ||
        (label.rectangular && !options.ducts?.[r.group]) ||
        !fitsBand(label.size, r.width, options.odMm)
      )
        return false;
      const groupCode = codes[r.group] ?? null;
      if (groupCode !== null && label.code !== groupCode && !label.alone)
        return false;
      // A break in the line takes precedence over a group name.
      return (
        score < 1 ||
        !label.code ||
        !bound.has(label.code) ||
        groupCode === label.code
      );
    };
    // Any sentence inside the learned distance can contradict a vote.
    // Only the agreeing labels can cast one beyond the ordinary reach.
    const inspect =
      guard && !label.onRun && label.reach === undefined
        ? options.reach
        : reach;
    for (const index of nearby(cx, cy, inspect + half)) {
      const candidate = out[index] as SizedRun;
      const score = fit(label, cx, cy, candidate, { reach: inspect + EPS });
      if (!Number.isFinite(score)) continue;
      // A bound code belongs with its own group if it has a fit there.
      // Otherwise it still warns against carrying a different size.
      if (
        label.code &&
        bound.has(label.code) &&
        score >= 1 &&
        codes[candidate.group] !== label.code
      ) {
        if (guard && (!mismatch || score < mismatch.score))
          mismatch = { run: candidate, score };
        continue;
      }
      if (guard) {
        if (score < rank.best) {
          rank.next = rank.best;
          rank.best = score;
        } else if (score < rank.next) rank.next = score;
        const list = evidence.get(candidate) ?? [];
        list.push({ label, score, rank });
        evidence.set(candidate, list);
      }
      if (
        (voting || label.alone) &&
        score < bestScore &&
        (inspect === reach || labelGap(label, candidate) <= reach + EPS) &&
        eligible(candidate, score)
      ) {
        best = index;
        bestScore = score;
        off = labelGap(label, candidate);
      }
    }
    if (!voting && best < 0) continue;
    // Search beyond the requested radius too. Just missing the cutoff
    // does not make a competing parallel run disappear.
    if (
      (best < 0 && placed?.far && !label.leader) ||
      (best >= 0 && off > DEFAULT_REACH + EPS)
    ) {
      const limit = best < 0 ? MAX_REACH : off;
      type Match = Choice & { index: number; score: number };
      let nearest: Match | undefined, next: Match | undefined;
      let besideLine = false;
      for (const index of nearby(cx, cy, limit / margin + half)) {
        const run = out[index] as SizedRun;
        const score = fit(label, cx, cy, run, { reach: Infinity });
        if (!Number.isFinite(score)) continue;
        if (label.bandOnly && !run.width) {
          if (
            labelGap(label, run) <= DEFAULT_REACH + EPS &&
            localFit(label, run, cx, cy)
          )
            besideLine = true;
          continue;
        }
        if (!eligible(run, score)) continue;
        const choice = { run, index, score, off: labelGap(label, run) };
        if (!nearest || choice.off < nearest.off) {
          next = nearest;
          nearest = choice;
        } else if (!next || choice.off < next.off) next = choice;
      }
      // A caption along a line, or a label on an unselected run, still
      // has a local explanation. Widening reach must not claim it.
      if (nearest && nearest.off <= limit + EPS) {
        const wide = nearest.off > DEFAULT_REACH + EPS;
        const outside =
          wide &&
          guard?.outside?.(label, !!label.code && bound.has(label.code));
        const local = outside || (wide && besideLine);
        const rival =
          next &&
          (nearest.off + EPS >= next.off ||
            nearest.off > next.off * margin + EPS)
            ? next
            : undefined;
        if (local) {
          refused.add(label);
          if (outside) elsewhere.add(label);
          if (voting) placed?.local?.set(label, outside ? 'outside' : 'line');
          best = -1;
        } else if (best >= 0) {
          // Vote for the very run that passed the distance comparison.
          best = nearest.index;
          off = nearest.off;
          bestScore = nearest.score;
        }
        if (rival) refused.add(label);
        if (voting && ((!local && best < 0) || rival))
          placed?.far?.set(label, {
            best: nearest,
            ...(rival ? { rival } : {}),
          });
        if (voting && best >= 0 && rival) {
          const candidate = out[best] as SizedRun;
          const lost = disputed.get(candidate) ?? [];
          lost.push(label);
          disputed.set(candidate, lost);
          best = -1;
        }
      }
    }
    if (!voting) continue;
    if (best < 0) {
      if (mismatch && !refused.has(label)) {
        const { run, score } = mismatch;
        const list = evidence.get(run) ?? [];
        list.push({ label, score, rank: { best: score, next: Infinity } });
        evidence.set(run, list);
      }
      placed?.missed?.push(label);
      continue;
    }
    if (placed) placed.count++;
    const run = out[best] as SizedRun;
    placedOn.set(label, run);
    if (run.placed) run.placed.push(label.text);
    else run.placed = [label.text];
    const tally = votes[best] as Map<string, Vote>;
    const entry = tally.get(label.size);
    if (entry) {
      entry.count++;
      entry.plain &&= label.plain === true;
      if (bestScore < entry.score) {
        entry.score = bestScore;
        entry.label = label.text;
        entry.off = off;
      }
    } else
      tally.set(label.size, {
        count: 1,
        score: bestScore,
        off,
        label: label.text,
        plain: label.plain === true,
      });
  }
  if (elsewhere.size)
    for (const [run, entries] of evidence)
      evidence.set(
        run,
        entries.filter((e) => !elsewhere.has(e.label)),
      );
  out.forEach((run, index) => {
    let chosen: string | null = null;
    let top: Vote = {
      count: 0,
      score: Infinity,
      label: '',
      plain: false,
      off: 0,
    };
    const tally = votes[index] as Map<string, Vote>;
    // A size written alone never outvotes a run label on the same run: the
    // run label names its system or slope, the size alone may be a branch's.
    const labelled = [...tally.values()].some((v) => !v.plain);
    for (const [size, entry] of tally) {
      if (labelled && entry.plain) continue;
      if (
        entry.count > top.count ||
        (entry.count === top.count && entry.score < top.score)
      ) {
        chosen = size;
        top = entry;
      }
    }
    if (chosen) {
      run.size = chosen;
      // A size alone on a pipe drawn as a band is that band's label, as it
      // always was; on a line it is basis plain.
      run.basis = top.plain && !run.width ? 'plain' : 'label';
      run.label = top.label;
      run.off = top.off;
    }
  });

  function report(
    run: SizedRun,
    given: string,
    own: Evidence[],
    outcome: 'own' | 'unsized',
  ) {
    run.conflict = {
      given,
      own: [...new Set(own.map((e) => e.label.size))],
      labels: [...new Set(own.map((e) => e.label.text))],
      outcome,
    };
  }
  const belongs = (e: Evidence, run: SizedRun) => {
    // A placed label belongs to its eligible pipe even if an ineligible
    // one (for instance a different system) lies closer to the text.
    const owner = placedOn.get(e.label);
    if (owner ? owner !== run : e.score !== e.rank.best) return false;
    const end = guard?.ledCaptions?.get(e.label);
    return !end || alongFit(end, run, options.reach) < Infinity;
  };
  if (guard)
    for (const [run, own] of evidence) {
      const given = run.size ?? disputed.get(run)?.[0]?.size;
      if (!given) continue;
      const others = own.filter((e) => !guard.same(e.label.size, given));
      if (!others.length) continue;
      // A sentence can veto a proposed size just as a standalone size
      // can. Only its best fit can be blocked, including a tie.
      const block = others.some((e) => {
        if (!belongs(e, run)) return false;
        // A multi-size fitting caption has no one size to oppose a
        // standalone label. Disclose it without choosing a dimension.
        const t = sizeText(e.label.text);
        const first = sizeMatch(t);
        return !first || !sizeMatch(t.slice(first.end));
      });
      if (!run.size && !block) continue;
      report(run, given, others, block ? 'unsized' : 'own');
      if (block) {
        run.size = null;
        run.label = null;
        run.basis = 'none';
      }
    }
  function blocked(run: SizedRun, given: string) {
    const own = evidence.get(run)?.filter((e) => belongs(e, run));
    if (
      !guard ||
      !own?.length ||
      own.every((e) => guard.same(e.label.size, given))
    )
      return false;
    const clear = own.find(
      (e) =>
        e.label.alone &&
        !refused.has(e.label) &&
        (!options.learned || labelGap(e.label, run) <= DEFAULT_REACH + EPS) &&
        e.score === e.rank.best &&
        e.score < e.rank.next &&
        e.score <= e.rank.next * guard.margin,
    );
    if (
      clear &&
      own.every((e) => guard.same(e.label.size, clear.label.size)) &&
      fitsBand(clear.label.size, run.width, options.odMm)
    ) {
      run.size = clear.label.size;
      run.label = clear.label.text;
      run.off = labelGap(clear.label, run);
      run.basis = 'plain';
    }
    report(run, given, own, run.size ? 'own' : 'unsized');
    return true;
  }

  // A band pipe is as wide as the pipe: its width names its size.
  // Not a rectangular duct's: its width is one of two sides.
  const rectangular = new Set(
    [...placedOn].flatMap(([l, run]) => (l.rectangular ? [run.group] : [])),
  );
  if (options.bandSize)
    for (const run of out) {
      if (run.size || run.conflict || !run.width || rectangular.has(run.group))
        continue;
      const size = options.bandSize(run.width);
      if (size) {
        run.size = size;
        run.basis = 'width';
      }
    }

  const touch = options.touch ?? 3;
  const source = new Map<SizedRun, SizedRun>();
  if (options.carry)
    for (const run of out)
      if (run.size && run.basis === 'label' && run.label && slopeOf(run.label))
        source.set(run, run);
  // Coded runs can also meet a chamber at a true connection. Only
  // slope labels can carry across a gap or past a branch.
  const carry = source.size ? options.carry : undefined;
  const chambers = options.carry;
  interface Link {
    run: SizedRun;
    gap: boolean;
    tee: boolean;
    stop: boolean;
  }
  const graph = new Map<SizedRun, Link[]>();
  // Keep the short connection graph intact. Only slope labels can
  // traverse a longer gap, and only along an extension of a leg.
  const boxed = out
    .map((run) => {
      const pad = carry ? Math.max(touch, run.gap ?? 0) : touch;
      graph.set(run, []);
      return {
        run,
        x0: Math.min(run.x0, run.x1) - pad,
        y0: Math.min(run.y0, run.y1) - pad,
        x1: Math.max(run.x0, run.x1) + pad,
        y1: Math.max(run.y0, run.y1) + pad,
      };
    })
    .sort((a, b) => a.x0 - b.x0);
  const ends = (a: SizedRun) =>
    [
      [a.x0, a.y0],
      [a.x1, a.y1],
    ] as const;
  function joins(a: SizedRun, b: SizedRun, limit: number, cos: number) {
    for (const [x, y] of ends(a)) {
      const t = Math.min(
        1,
        Math.max(
          0,
          ((x - b.x0) * (b.x1 - b.x0) + (y - b.y0) * (b.y1 - b.y0)) /
            b.length ** 2,
        ),
      );
      const dx = b.x0 + t * (b.x1 - b.x0) - x,
        dy = b.y0 + t * (b.y1 - b.y0) - y;
      const d = Math.hypot(dx, dy);
      if (d > limit) continue;
      const side = x === a.x0 && y === a.y0 ? -1 : 1;
      if (
        side * ((a.x1 - a.x0) * dx + (a.y1 - a.y0) * dy) >=
        cos * a.length * d
      )
        return true;
    }
    return false;
  }
  const inside = (a: SizedRun, b: SizedRun, d: number) =>
    chambers &&
    ends(a).some(
      ([x, y]) => distanceToRun(x, y, b) <= d && chambers.stopped(a, x, y),
    );
  boxed.forEach((a, at) => {
    for (let k = at + 1; k < boxed.length; k++) {
      const b = boxed[k] as typeof a;
      if (b.x0 > a.x1) break;
      charge();
      const l = a.run,
        r = b.run;
      if (l.group !== r.group || b.y0 > a.y1 || b.y1 < a.y0) continue;
      const gap = !runsTouch(l, r, touch);
      const d = gap ? Math.min(l.gap ?? 0, r.gap ?? 0) : touch;
      if (
        gap &&
        (!carry ||
          !d ||
          (!joins(l, r, d, carry.cos) && !joins(r, l, d, carry.cos)))
      )
        continue;
      const stop = !!(inside(l, r, d) || inside(r, l, d));
      const tee =
        !!carry &&
        !ends(l).some(([x, y]) =>
          ends(r).some(([u, v]) => Math.hypot(x - u, y - v) <= d),
        );
      graph.get(l)?.push({ run: r, gap, tee, stop });
      graph.get(r)?.push({ run: l, gap, tee, stop });
    }
  });
  // Resolve a through run's end connections before falling back to a
  // branch ending on its middle. A tee cannot relabel a continuous main.
  let defer = !!carry;
  for (let round = 0; round < 40; round++) {
    const taken: Array<() => void> = [];
    for (const [run, links] of graph) {
      if (run.size || run.conflict || options.ducts?.[run.group]) continue;
      const sizes = new Set<string>();
      let slope: SizedRun | undefined;
      let direct = false;
      const through = !!carry && links.some((e) => !e.tee);
      for (const edge of links) {
        const other = edge.run;
        if (!other.size || other.basis === 'plain') continue;
        const origin = source.get(other);
        if (edge.gap && !origin) continue;
        if (edge.stop) {
          run.why = 'stopped at a chamber';
          continue;
        }
        if (
          edge.tee &&
          through &&
          (defer || links.some((e) => !e.tee && source.has(e.run)))
        )
          continue;
        const size = other.size;
        if (
          !guard ||
          ![...sizes].every((s) => guard.same(s, size)) ||
          !sizes.size
        )
          sizes.add(size);
        if (!edge.gap && other.basis !== 'along') direct = true;
        slope ??= origin;
      }
      const [size] = sizes;
      if (sizes.size > 1) run.why = 'neighbours disagree';
      if (sizes.size !== 1 || !size || !fitsBand(size, run.width, options.odMm))
        continue;
      taken.push(() => {
        if (blocked(run, size)) return;
        run.size = size;
        run.basis = direct ? 'neighbour' : 'along';
        if (slope) {
          source.set(run, slope);
          if (!direct) run.label = slope.label;
        }
      });
    }
    if (!taken.length) {
      if (!defer) break;
      defer = false;
    }
    for (const take of taken) take();
  }
  // Test both ends against the completed graph. A proposal must not
  // become evidence for another proposal in the same pass.
  if (chambers) {
    for (const [run, links] of graph) {
      if (
        run.size ||
        run.conflict ||
        options.ducts?.[run.group] ||
        !links.some((e) => e.stop)
      )
        continue;
      const [left, right] = ends(run);
      const support = (
        end: typeof left | typeof right,
        other: typeof left | typeof right,
      ) =>
        links.filter((e) => {
          if (
            !e.stop ||
            e.tee ||
            !e.run.size ||
            e.run.basis === 'plain' ||
            (e.gap && !source.has(e.run))
          )
            return false;
          const limit = e.gap ? Math.min(run.gap ?? 0, e.run.gap ?? 0) : touch;
          // A short leg can lie inside one gap radius. The closer end owns
          // that connection. An equal distance proves neither end.
          const distance = ([x, y]: readonly [number, number]) =>
            Math.min(...ends(e.run).map(([u, v]) => Math.hypot(x - u, y - v)));
          const d = distance(end);
          return d <= limit && d + EPS < distance(other);
        });
      const from = support(left, right),
        to = support(right, left);
      // A slope may reach both ends around a loop. Require two written
      // sources, even when their wording is identical. Every other inlet
      // (including those sized by width) must still agree.
      const written = (edges: Link[]) =>
        edges
          .map((e) => source.get(e.run) ?? e.run)
          .filter((r) => r.basis === 'label' && r.label);
      const starts = written(from),
        finishes = written(to);
      const last = finishes.find((r) => r !== starts[0]) ?? finishes[0];
      const first = starts.find((r) => r !== last);
      if (!first?.size || !first.label || !last?.label) continue;
      const size = first.size;
      const sizes = new Set([...from, ...to].map((e) => e.run.size as string));
      // Nominal matches need not be transitive. Check every pair, not
      // just the first leg against each of its neighbours.
      const agrees = (s: string) =>
        [...sizes].every((t) => {
          charge();
          return guard?.same(s, t) ?? s === t;
        });
      if (
        [...sizes].some(
          (s) => !fitsBand(s, run.width, options.odMm) || !agrees(s),
        ) ||
        evidence.get(run)?.some((e) => belongs(e, run) && !agrees(e.label.size))
      )
        continue;
      run.proposal = { size, labels: [first.label, last.label] };
    }
    if (chambers.agree)
      for (const run of out)
        if (run.proposal) {
          run.size = run.proposal.size;
          run.basis = 'along';
          run.label = run.proposal.labels[0] as string;
          delete run.why;
        }
  }
  if (options.carry?.why)
    for (const [run, links] of graph) {
      if (run.size || run.why) continue;
      if (
        options.ducts?.[run.group] &&
        !run.conflict &&
        links.some((e) => e.run.size)
      ) {
        run.why = 'a duct takes no size from a run it touches';
        continue;
      }
      const own = evidence.get(run);
      if (
        own?.some(
          (e) =>
            e.label.code &&
            bound.has(e.label.code) &&
            e.label.code !== codes[run.group],
        )
      )
        run.why = 'label of another group';
      else if (own?.some((e) => Number.isFinite(e.rank.next)))
        run.why = 'label dropped: two runs in reach';
      else if (
        run.conflict ||
        links.some((e) => e.run.size && e.run.basis === 'plain')
      )
        run.why = 'neighbours disagree';
      else {
        let gap = Infinity;
        for (const b of out)
          if (b.group === run.group && b.size)
            gap = Math.min(
              gap,
              ...ends(run).map(([x, y]) => distanceToRun(x, y, b)),
              ...ends(b).map(([x, y]) => distanceToRun(x, y, run)),
            );
        run.why =
          Number.isFinite(gap) && gap >= touch
            ? `gap to a sized run: ${Math.round(gap * MM_PER_PT * 10) / 10} mm`
            : 'no label in reach';
      }
    }
  return out;
}

/**
 * How well a label fits a run: lower is better, Infinity is no fit. A label
 * fits when it sits in a break in the line, or beside the line with at most
 * `reach` of clear space.
 */
function fit(
  label: SizeLabel,
  cx: number,
  cy: number,
  run: GroupedRun,
  options: SizeOptions,
): number {
  const length = run.length;
  if (!length) return Infinity;
  const ux = (run.x1 - run.x0) / length;
  const uy = (run.y1 - run.y0) / length;
  const along = (cx - run.x0) * ux + (cy - run.y0) * uy;
  if (along < -6 || along > length + 6) return Infinity;
  const off = Math.abs((cx - run.x0) * uy - (cy - run.y0) * ux);
  // A label beside a wide pipe sits beside its edge, not its middle.
  const edge = run.edge ?? 0;
  // The end of a leader line: on the pipe, or within reach of its edge.
  if (label.leader)
    return off - edge <= options.reach ? 3 + Math.max(0, off - edge) : Infinity;
  const width = label.x1 - label.x0;
  const height = label.y1 - label.y0;
  if (Math.abs(ux) > 0.2 && Math.abs(uy) > 0.2) {
    // A sloping run: the label's box says little about its text line.
    const half = Math.min(width, height) / 2;
    return off <= half + edge + options.reach ? 2 + off - edge : Infinity;
  }
  const runVertical = Math.abs(uy) > Math.abs(ux);
  // A label is written along its pipe.
  if (!label.short && label.vertical !== runVertical) return Infinity;
  const half = (runVertical ? width : height) / 2;
  const span = (runVertical ? height : width) / 2;
  // A label's box is padded, so its own pipe may graze the box's edge. A line
  // through the middle of the text is another pipe passing under it, unless
  // the line is broken there to make room for the label.
  if (off < half * 0.5) {
    const inked = drawnWithin(run, along - span * 0.8, along + span * 0.8);
    return inked <= span * 0.2 ? off / 100 : Infinity;
  }
  return off - edge - half <= options.reach
    ? 1 + Math.abs(off - edge - half * 0.8)
    : Infinity;
}

/**
 * Whether a label is written along a run as a size label would be: parallel
 * to it, beside its edge within `reach` points, or in a break in its line;
 * never with the line passing through its text.
 */
export function labelAlong(
  label: Label,
  run: GroupedRun,
  reach: number,
): boolean {
  return alongFit(shapeOf(label), run, reach) < Infinity;
}

/** Any label, shaped as a size label for fitting it to runs. */
export function shapeOf(label: Label): SizeLabel {
  const text = label.text.trim();
  return {
    size: '',
    text,
    code: null,
    alone: false,
    onRun: false,
    x0: label.x0,
    y0: label.y0,
    x1: label.x1,
    y1: label.y1,
    vertical: label.vertical,
    short: text.length <= 1,
  };
}

/**
 * How well a label fits a run as a pipe's label: lower is better, Infinity
 * is no fit. A label moved to the end of its leader line fits the run that
 * end lies on.
 */
export function alongFit(
  label: SizeLabel,
  run: GroupedRun,
  reach: number,
): number {
  return fit(label, (label.x0 + label.x1) / 2, (label.y0 + label.y1) / 2, run, {
    reach,
  });
}

/**
 * Whether a size written alone lies within `reach` points of exactly one
 * run. Beside two runs or more it may be either's, or a fixture's: it is
 * left out rather than guessed. Pieces of one pipe broken at a fitting are
 * two runs, so a size alone on either piece is left out there too.
 */
export function onOneRun(
  label: SizeLabel,
  runs: readonly GroupedRun[],
  reach: number,
): boolean {
  const pad = reach + Math.max(label.x1 - label.x0, label.y1 - label.y0) + 6;
  let fits = 0;
  for (const run of runs) {
    const edge = (run.edge ?? 0) + pad;
    if (
      Math.min(run.x0, run.x1) - edge > label.x1 ||
      Math.max(run.x0, run.x1) + edge < label.x0 ||
      Math.min(run.y0, run.y1) - edge > label.y1 ||
      Math.max(run.y0, run.y1) + edge < label.y0
    )
      continue;
    if (alongFit(label, run, reach) < Infinity && ++fits > 1) return false;
  }
  return fits === 1;
}

/**
 * Finds the runs a label lies along within `reach` points, at most two: one
 * run is the label's, and two are too many to choose from.
 */
export function runsBeside<T extends GroupedRun>(
  runs: readonly T[],
): (label: SizeLabel, reach: number) => T[] {
  const nearby = runGrid(runs, matchBudget());
  return (label, reach) => {
    const fits: T[] = [];
    const half = Math.max(label.x1 - label.x0, label.y1 - label.y0) / 2;
    for (const i of nearby(
      (label.x0 + label.x1) / 2,
      (label.y0 + label.y1) / 2,
      reach + half + 6,
    )) {
      const run = runs[i] as T;
      if (alongFit(label, run, reach) === Infinity) continue;
      fits.push(run);
      if (fits.length > 1) break;
    }
    return fits;
  };
}

export interface LeaderOptions {
  /** A leader ends this close to its label's box, in points. */
  near: number;
  /** A leader is at most this long, in points. */
  longest: number;
  /** Its far end lies this close to a run's edge, in points. */
  reach: number;
  /**
   * Its far end may stop this far past a run's end, in points, as a leader
   * to a riser drawn at the end of its pipe does. Default: `near`.
   */
  past?: number;
  /**
   * Its far end lies at least this far from the label's box, in points, so
   * a frame drawn round the label is not a leader. Default: `near`.
   */
  away?: number;
}

/**
 * Size labels written away from their pipe, with a short line drawn from the
 * label to the pipe: for each, the label moved to the far end of the leader
 * that ends nearest a run. Labels with no such leader are left out.
 */
export function followLeaders<T extends SizeLabel>(
  labels: readonly T[],
  strokes: readonly Stroke[],
  runs: readonly GroupedRun[],
  options: LeaderOptions,
): T[] {
  if (!labels.length || !runs.length) return [];
  const cell = 64;
  const near = options.near;
  const past = options.past ?? near;
  const away = options.away ?? near;
  const charge = matchBudget();
  const boxes = new Map<number, number[]>();
  const keyOf = (gx: number, gy: number) => gx * 1_000_003 + gy;
  labels.forEach((l, i) => {
    for (
      let gx = Math.floor((l.x0 - near) / cell);
      gx <= Math.floor((l.x1 + near) / cell);
      gx++
    )
      for (
        let gy = Math.floor((l.y0 - near) / cell);
        gy <= Math.floor((l.y1 + near) / cell);
        gy++
      ) {
        charge();
        const list = boxes.get(keyOf(gx, gy));
        if (list) list.push(i);
        else boxes.set(keyOf(gx, gy), [i]);
      }
  });
  const inside = (l: T, x: number, y: number, pad: number) =>
    x >= l.x0 - pad && x <= l.x1 + pad && y >= l.y0 - pad && y <= l.y1 + pad;
  /** How far a point is from the nearest run's edge, in points. */
  const clearance = (x: number, y: number): number => {
    let best = Infinity;
    charge(runs.length);
    for (const run of runs) {
      if (!run.length) continue;
      const ux = (run.x1 - run.x0) / run.length;
      const uy = (run.y1 - run.y0) / run.length;
      const along = (x - run.x0) * ux + (y - run.y0) * uy;
      if (along < -past || along > run.length + past) continue;
      const off = Math.abs((x - run.x0) * uy - (y - run.y0) * ux);
      const beyond = Math.max(0, -along, along - run.length);
      const d = Math.max(0, Math.hypot(off, beyond) - (run.edge ?? 0));
      if (d < best) best = d;
    }
    return best;
  };
  const found = new Map<
    number,
    { x: number; y: number; d: number; from: [number, number] }
  >();
  for (const stroke of strokes) {
    if (stroke.dash === BAND) continue;
    const p = stroke.pts;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const x0 = p[k] as number;
      const y0 = p[k + 1] as number;
      const x1 = p[k + 2] as number;
      const y1 = p[k + 3] as number;
      const length = Math.hypot(x1 - x0, y1 - y0);
      if (length < near || length > options.longest) continue;
      const ends: Array<[number, number, number, number]> = [
        [x0, y0, x1, y1],
        [x1, y1, x0, y0],
      ];
      for (const [ax, ay, bx, by] of ends as [
        number,
        number,
        number,
        number,
      ][]) {
        for (const i of boxes.get(
          keyOf(Math.floor(ax / cell), Math.floor(ay / cell)),
        ) ?? []) {
          charge();
          const label = labels[i] as T;
          if (!inside(label, ax, ay, near) || inside(label, bx, by, away))
            continue;
          const d = clearance(bx, by);
          if (d > options.reach) continue;
          const had = found.get(i);
          if (!had || d < had.d)
            found.set(i, { x: bx, y: by, d, from: [ax, ay] });
        }
      }
    }
  }
  const out: T[] = [];
  for (const [i, at] of found) {
    const label = labels[i] as T;
    out.push({
      ...label,
      x0: at.x - 0.5,
      y0: at.y - 0.5,
      x1: at.x + 0.5,
      y1: at.y + 0.5,
      short: true,
      leader: true,
      leaderFrom: at.from,
    });
  }
  return out;
}

/** The kinds of size a sheet writes: inch, metric outside diameter, or DN. */
export type SizeFamily = 'inch' | 'metric' | 'dn';

/** Steel pipe by inch size, with its outside diameter in mm. */
const INCH_OD: ReadonlyArray<[string, number]> = [
  ['1/2"', 21.3],
  ['3/4"', 26.9],
  ['1"', 33.7],
  ['1 1/4"', 42.4],
  ['1 1/2"', 48.3],
  ['2"', 60.3],
  ['2 1/2"', 76.1],
  ['3"', 88.9],
  ['4"', 114.3],
  ['5"', 139.7],
  ['6"', 168.3],
  ['8"', 219.1],
  ['10"', 273],
  ['12"', 323.9],
];

/** The DN of each steel pipe, by the same outside diameters. */
const DN_OD: ReadonlyArray<[string, number]> = [
  15, 20, 25, 32, 40, 50, 65, 80, 100, 125, 150, 200, 250, 300,
].map((dn, i) => [`DN${dn}`, (INCH_OD[i] as [string, number])[1]]);

/** Plastic pipe, named by its outside diameter in mm. */
const METRIC_OD: ReadonlyArray<[string, number]> = [
  16, 20, 25, 32, 40, 50, 63, 75, 90, 110, 125, 160, 200, 250, 315, 400,
].map((od) => [`\u00d8${od}`, od]);

// The nominal mating bore is a convention, not a conversion of units.
// See the joint and valve tables linked in drawing-axi-design §7.5.
const plasticDN = [
  10, 15, 20, 25, 32, 40, 50, 65, 80, 100, 100, 150, 200, 250, 300, 400,
];
const nominal = new Map<string, string>();
for (const [i, [inch]] of INCH_OD.entries())
  nominal.set(inch, DN_OD[i]?.[0] as string);
for (const [i, [metric]] of METRIC_OD.entries())
  nominal.set(metric, `DN${plasticDN[i]}`);
export function sameSize(pairs: readonly [string, string][]) {
  return (a: string, b: string) => {
    if (
      a === b ||
      pairs.some(([x, y]) => (a === x && b === y) || (b === x && a === y))
    )
      return true;
    // Two distinct ODs can mate with the same DN. Keep them distinct.
    if (
      a.startsWith('Ø') === b.startsWith('Ø') &&
      a.endsWith('"') === b.endsWith('"')
    )
      return false;
    return (nominal.get(a) ?? a) === (nominal.get(b) ?? b);
  };
}

const TABLES: Record<SizeFamily, ReadonlyArray<[string, number]>> = {
  inch: INCH_OD,
  metric: METRIC_OD,
  dn: DN_OD,
};

/**
 * The outside diameter of a size, in mm: the standard pipe's for an inch or
 * DN size, the size itself for a metric one. Null for a size in no table.
 */
export function outsideDiameter(size: string): number | null {
  for (const table of Object.values(TABLES))
    for (const [name, od] of table) if (name === size) return od;
  if (size.startsWith('\u00d8')) {
    const mm = Number(size.slice(1));
    return mm > 0 ? mm : null;
  }
  return null;
}

/** A metric size below this is a broken label, such as the Ø4 of Ø4". */
const SMALLEST_METRIC = 12;

/**
 * Whether a size can be a pipe's: a metric size under 12 mm, such as the Ø1
 * of a label broken in two, is not.
 */
export const pipeSize = (size: string): boolean =>
  !size.startsWith('\u00d8') || Number(size.slice(1)) >= SMALLEST_METRIC;

/** The kinds of size the labels write, in a fixed order. */
export function sizeFamilies(labels: readonly SizeLabel[]): SizeFamily[] {
  const found = new Set<SizeFamily>();
  for (const l of labels) {
    if (l.size.startsWith('DN')) found.add('dn');
    else if (l.size.endsWith('"')) found.add('inch');
    else if (Number(l.size.slice(1)) >= SMALLEST_METRIC) found.add('metric');
  }
  return (['inch', 'metric', 'dn'] as const).filter((f) => found.has(f));
}

/**
 * A drawn width is off by this share at most: a band is kept to a tenth of a
 * point, and offices draw a pipe's width to its size, not its exact diameter.
 */
const OD_SHARE = 0.08;

/**
 * The standard pipe an outside diameter in mm belongs to, among the kinds of
 * size the sheet writes (all kinds when it writes none), or null when none
 * lies within 8%.
 */
export function nominalSize(
  odMm: number,
  families: readonly SizeFamily[],
): string | null {
  let best: string | null = null;
  let bestShare = OD_SHARE;
  for (const family of families.length
    ? families
    : (['inch', 'metric'] as const))
    for (const [name, od] of TABLES[family]) {
      const share = Math.abs(odMm - od) / od;
      if (share <= bestShare) {
        best = name;
        bestShare = share;
      }
    }
  return best;
}
