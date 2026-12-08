// Filing a colour the legend leaves out by the legend's own words.
//
// A legend names each system in a caption, in whatever words and script the
// office writes. A label written along a colour's runs often names the
// system in the same words, with a size: "cold water 3/4"", "ניקוז מרתפים
// 160Ø". A label names a legend row when it holds that row's distinguishing
// words in order: the caption's words less those most of the legend's
// captions share, such as "pipe". Words are compared after Fix 33's
// word-preserving folds only (`foldText`: case, final letter forms, quote
// marks), never stemmed or translated, so no vocabulary is built in: the
// words come from the sheet's own legend.

import { foldText } from './labels.ts';

type Json = Record<string, unknown>;

/**
 * A word shared by more than this share of a legend's rows is common to the
 * legend, such as "pipe", and names no row. A default: a word most rows
 * carry tells no row from another. `bill --label-words off` files no colour
 * by words at all.
 */
export const COMMON_SHARE = 0.5;
/** Legend rows that share a word with a colour's labels, named at most. */
const SHARED_NAMED = 4;

const rows = (doc: unknown, key: string): Json[] =>
  doc && typeof doc === 'object' && Array.isArray((doc as Json)[key])
    ? ((doc as Json)[key] as Json[]).filter(
        (r): r is Json => !!r && typeof r === 'object',
      )
    : [];
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * A text's words after the word-preserving folds: runs of letters and
 * digits, joined by a hyphen or a dot inside a code such as SAN-B or C.W,
 * any script.
 */
export const wordsOf = (s: string): string[] =>
  foldText(s).match(/[\p{L}\p{N}]+(?:[-.][\p{L}\p{N}]+)*/gu) ?? [];

/** A legend row: the system's name in the bill, and its captions' words. */
export interface LegendRow {
  system: string;
  /** Each caption's distinguishing words, in order. */
  keys: string[][];
  /** Every distinguishing word of the row. */
  words: Set<string>;
}

/**
 * The legend rows of a set of summaries: each system a legend names, with
 * the distinguishing words of each of its captions (a system's name is its
 * captions joined by " / "). Words common to most of a sheet's legend rows
 * are left out on that sheet. A row with no distinguishing word is named by
 * no label.
 */
export function legendRowsOf(docs: readonly Json[]): LegendRow[] {
  const out = new Map<string, LegendRow>();
  for (const doc of docs) {
    const systems = rows(doc, 'systems').filter(
      (s) => s.legend === true || text(s.in_legend) === 'yes',
    );
    const captions = systems.map((s) => ({
      system: text(s.system),
      captions: text(s.system)
        .split(' / ')
        .map(wordsOf)
        .filter((w) => w.length),
    }));
    // How many of the sheet's rows carry each word.
    const seen = new Map<string, number>();
    for (const c of captions)
      for (const w of new Set(c.captions.flat()))
        seen.set(w, (seen.get(w) ?? 0) + 1);
    const common = (w: string) =>
      captions.length >= 2 &&
      (seen.get(w) ?? 0) > captions.length * COMMON_SHARE;
    for (const c of captions) {
      if (!c.system) continue;
      const row = out.get(c.system) ?? {
        system: c.system,
        keys: [],
        words: new Set<string>(),
      };
      out.set(c.system, row);
      for (const caption of c.captions) {
        const key = caption.filter((w) => !common(w));
        if (!key.length) continue;
        if (!row.keys.some((k) => k.join(' ') === key.join(' ')))
          row.keys.push(key);
        for (const w of key) row.words.add(w);
      }
    }
  }
  return [...out.values()].filter((r) => r.keys.length);
}

/**
 * The words common to a sheet's legend, over every sheet: those more than
 * COMMON_SHARE of a legend's rows carry, such as "pipe". They are the
 * sheet's own word for pipe: a label carrying one names a pipe.
 */
export function legendCommonWords(docs: readonly Json[]): Set<string> {
  const out = new Set<string>();
  for (const doc of docs) {
    const captions = rows(doc, 'systems')
      .filter((s) => s.legend === true || text(s.in_legend) === 'yes')
      .map((s) => new Set(text(s.system).split(' / ').flatMap(wordsOf)));
    if (captions.length < 2) continue;
    const seen = new Map<string, number>();
    for (const c of captions)
      for (const w of c) seen.set(w, (seen.get(w) ?? 0) + 1);
    for (const [w, n] of seen)
      if (n > captions.length * COMMON_SHARE && /\p{L}{2,}/u.test(w))
        out.add(w);
  }
  return out;
}

/** Whether `key` is in `words` in order, other words between allowed. */
function inOrder(key: readonly string[], words: readonly string[]): boolean {
  let i = 0;
  for (const w of words) if (w === key[i] && ++i === key.length) return true;
  return false;
}

/** Whether every word of `a` is in `b` in order, and `b` holds more. */
const narrower = (a: readonly string[], b: readonly string[]): boolean =>
  b.length > a.length && inOrder(a, b);

/**
 * The legend rows a label names: each row one of whose captions'
 * distinguishing words the label holds in order. When a label names a row
 * by a caption that another named row's caption holds and adds to, such as
 * "water" beside "hot water", only the fuller one is named.
 */
export function rowsNamed(
  label: string,
  legend: readonly LegendRow[],
): string[] {
  const words = wordsOf(label);
  const hits = legend
    .map((r) => ({
      system: r.system,
      keys: r.keys.filter((k) => inOrder(k, words)),
    }))
    .filter((h) => h.keys.length);
  return hits
    .filter(
      (h) =>
        !h.keys.every((k) =>
          hits.some((o) => o !== h && o.keys.some((ok) => narrower(k, ok))),
        ),
    )
    .map((h) => h.system);
}

/**
 * Legend rows that share a word with the labels, though no label names
 * them: candidates for whoever files the colour, at most four, the most
 * shared first.
 */
export function rowsSharing(
  labels: readonly string[],
  legend: readonly LegendRow[],
): string[] {
  const words = new Set(labels.flatMap(wordsOf));
  return legend
    .map((r) => ({
      system: r.system,
      n: [...r.words].filter((w) => words.has(w)).length,
    }))
    .filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, SHARED_NAMED)
    .map((r) => r.system);
}
