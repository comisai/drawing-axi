// Ducts are sized by a width and a height, written beside them: 500x250. On a
// plan the same two numbers also size an opening, a ceiling tile, a room or a
// cable, so they count only on a system that is a duct by its name. A duct
// changes size along a straight line, which a pipe's label never tells apart
// from a second pipe; it is cut only where the drawing shows the place.

import type { GroupedRun } from './sizes.ts';

/**
 * Words for a duct, in a system's name or its layer's: duct, ducts, ducting
 * and ductwork, and the air systems ducts carry. Never ductile, a pipe's
 * iron, nor a word that only holds the letters.
 */
const DUCT =
  /(?<!\p{L})(?:duct(?:s|ing|works?)?|(?:supply|return|exhaust|extract|fresh|outside|outdoor|relief|transfer)[\s._-]+air)(?!\p{L})/iu;
/**
 * Words that make the name a pipe's or a cable's: a pipe in a service duct,
 * a cable duct, a duct's drain; or a part's on a duct, whose size is its
 * own: a diffuser, a grille, a damper.
 */
const NO_DUCT =
  /(?<!\p{L})(?:pip(?:e|es|ing)|tub(?:e|es|ing)|cables?|conduits?|drain(?:s|age)?|water|gas|sewers?|sewage|soil|stacks?|diffusers?|grill(?:e|es|s)|registers?|louv(?:er|re)s?|dampers?|terminals?)(?!\p{L})/iu;

/** Whether a system's name, or a layer's, says that it is a duct. */
export function namesDuct(name: string): boolean {
  return DUCT.test(name) && !NO_DUCT.test(name);
}

/**
 * Whether a system is a duct: its name says so, or every layer it is drawn
 * on does while its name says nothing against it.
 */
export function ductSystem(name: string, layers: readonly string[]): boolean {
  return (
    namesDuct(name) ||
    (layers.length > 0 && !NO_DUCT.test(name) && layers.every(namesDuct))
  );
}

/** A size written on a duct: its middle and half its length along the run. */
export interface SizeMark {
  at: number;
  half: number;
  size: string;
}

/**
 * A straight duct cut between two different sizes written on it. The change
 * lies where one drawn line ends and the next begins, so a run with one such
 * place between the two labels is cut there, in the middle of a break. With
 * several, the stretch from the first to the last becomes a part of its own,
 * which no label lies on: it may be either size. With none, the run stays
 * whole, and its two sizes stand against each other.
 */
export function cutAtSizes<T extends GroupedRun>(
  run: T,
  marks: readonly SizeMark[],
): T[] {
  if (marks.length < 2 || !run.length) return [run];
  const places = [...(run.meets ?? [])];
  for (let i = 1; i + 2 < run.drawn.length; i += 2)
    places.push(((run.drawn[i] as number) + (run.drawn[i + 1] as number)) / 2);
  if (!places.length) return [run];
  places.sort((a, b) => a - b);
  /** The index of the first place past `x`, or at it. */
  const from = (x: number): number => {
    let lo = 0;
    let hi = places.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((places[mid] as number) < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const sorted = [...marks].sort((a, b) => a.at - b.at);
  const cuts = new Set<number>();
  for (let i = 0; i + 1 < sorted.length; i++) {
    const a = sorted[i] as SizeMark;
    const b = sorted[i + 1] as SizeMark;
    if (a.size === b.size) continue;
    const first = from(a.at + a.half);
    const last = from(b.at - b.half) - 1;
    if (first > last) continue;
    cuts.add(places[first] as number);
    cuts.add(places[last] as number);
  }
  if (!cuts.size) return [run];
  const ux = (run.x1 - run.x0) / run.length;
  const uy = (run.y1 - run.y0) / run.length;
  const meets = run.meets ?? [];
  const out: T[] = [];
  let lo = 0;
  let ink = 0;
  let met = 0;
  for (const hi of [...cuts, run.length].sort((a, b) => a - b)) {
    if (hi <= lo) continue;
    const drawn: number[] = [];
    for (; ink + 1 < run.drawn.length; ink += 2) {
      const a = Math.max(lo, run.drawn[ink] as number);
      const b = Math.min(hi, run.drawn[ink + 1] as number);
      if (b > a) drawn.push(a - lo, b - lo);
      // This stretch goes on past the cut: the next part has the rest.
      if ((run.drawn[ink + 1] as number) > hi) break;
    }
    const own: number[] = [];
    for (; met < meets.length && (meets[met] as number) <= hi; met++)
      if ((meets[met] as number) > lo && (meets[met] as number) < hi)
        own.push((meets[met] as number) - lo);
    const part: T = {
      ...run,
      x0: run.x0 + ux * lo,
      y0: run.y0 + uy * lo,
      x1: run.x0 + ux * hi,
      y1: run.y0 + uy * hi,
      length: hi - lo,
      parts: from(hi) - from(lo + 1e-9) + 1,
      drawn,
    };
    if (own.length) part.meets = own;
    else delete part.meets;
    out.push(part);
    lo = hi;
  }
  return out;
}
