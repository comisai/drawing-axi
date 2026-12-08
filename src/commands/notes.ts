// The notes that differ between the sheets of a set: bill compares the notes
// each summary kept (src/drawing/notes.ts) and lists each note whose text
// one sheet writes one way and another sheet another way, such as a note
// giving one material for a range of floors on some sheets and another on
// others. That is a design question for the owner; no note
// text is assumed.
//
// Two notes are of one topic [default] when they share at least TOPIC_WORDS
// words and at least TOPIC_SHARE of the shorter one's words, and write at
// least TOPIC_RUN words of them one after another in both: the same note
// edited, not two notes that share only common words (to, the, existing). Of a topic, each sheet's version is the one it
// writes in the most places. Dates and times are left out of the comparison:
// a title block's plot time differs on every sheet. A topic differs between
// sheets when one sheet writes one version and not another, and a second
// sheet the other and not the first. Two versions alike but for up to
// EDGE_WORDS words at either end are one [default]: a room tag or a floor's
// number written beside a note is caught in its paragraph, and makes no other
// note. Words are compared after the
// word-preserving folds (foldText): case, final letter forms, quote marks.

import { usage } from '../errors.ts';
import { wordsOf } from './filing.ts';

type Json = Record<string, unknown>;

/** Notes of one topic share at least this many words. */
export const TOPIC_WORDS = 4;
/** And at least this share of the shorter note's words. */
export const TOPIC_SHARE = 0.5;
/** And write at least this many words one after another in both. */
export const TOPIC_RUN = 5;
/** Words at a note's start or end that may be a label caught beside it. */
export const EDGE_WORDS = 3;
/** At most this many differing words of each version are named. */
const WORDS_NAMED = 10;
/** At most this many shared words name the topic. */
const TOPIC_NAMED = 12;
/** At most this many topics are listed. */
const MAX_TOPICS = 50;
/** A date or a time: 8/6/2026, 05.12.24, 12:23:59. */
const DATES =
  /\d{1,4}[/.]\d{1,2}[/.]\d{2,4}|\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?|\b[AP]M\b/gi;

const rows = (doc: unknown, key: string): Json[] =>
  doc && typeof doc === 'object' && Array.isArray((doc as Json)[key])
    ? ((doc as Json)[key] as Json[]).filter(
        (r): r is Json => !!r && typeof r === 'object',
      )
    : [];
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A note's words as written, each with its folded form, dates left out. */
const written = (t: string): Array<{ word: string; key: string }> =>
  (t.replace(DATES, ' ').match(/[\p{L}\p{N}]+(?:[-.][\p{L}\p{N}]+)*/gu) ?? [])
    .map((word) => ({ word, key: wordsOf(word).join(' ') }))
    .filter((w) => w.key.length > 1);
/** A note's words as compared: folded, dates and one-letter words out. */
const compared = (t: string): string[] => written(t).map((w) => w.key);

/** The most words that two notes write one after another in both. */
function longestRun(a: readonly string[], b: readonly string[]): number {
  let best = 0;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (const x of a) {
    const cur = new Array<number>(b.length + 1).fill(0);
    b.forEach((y, j) => {
      if (x !== y) return;
      const n = (prev[j] as number) + 1;
      cur[j + 1] = n;
      if (n > best) best = n;
    });
    prev = cur;
  }
  return best;
}

export interface NotesDiffer {
  /** The words the versions share, naming the topic. */
  note: string;
  versions: Array<{ sheets: string[]; text: string }>;
  /** The words one version writes and another does not. */
  words: string[];
  /** Set by --not-relevant: why the owner need not be asked. */
  not_relevant?: string;
}

interface Version {
  text: string;
  words: string[];
  key: string;
  sheets: Set<string>;
}

/**
 * The notes that differ between the sheets given, each with the sheets
 * writing each version and the words that differ. A sheet whose summary
 * kept no notes (saved before notes were kept) is left out; `unread` names
 * them.
 */
export function notesDiffer(
  sheets: ReadonlyArray<{ name: string; doc: Json }>,
): { items: NotesDiffer[]; unread: string[] } {
  const unread: string[] = [];
  const topics: Array<{ first: string[]; versions: Map<string, Version> }> = [];
  const sameTopic = (a: string[], b: string[]) => {
    const B = new Set(b);
    const shared = new Set(a.filter((w) => B.has(w))).size;
    return (
      shared >= TOPIC_WORDS &&
      shared >= TOPIC_SHARE * Math.min(new Set(a).size, B.size) &&
      longestRun(a, b) >= TOPIC_RUN
    );
  };
  for (const s of sheets) {
    if (!Array.isArray(s.doc.notes)) {
      unread.push(s.name);
      continue;
    }
    // Each topic's version on this sheet: the one written in most places.
    const mine = new Map<number, { v: Omit<Version, 'sheets'>; n: number }>();
    for (const r of rows(s.doc, 'notes')) {
      const t = text(r.text).replace(/\s+/g, ' ').trim();
      const words = compared(t);
      if (words.length < TOPIC_WORDS) continue;
      const places = typeof r.places === 'number' ? r.places : 1;
      let i = topics.findIndex((p) => sameTopic(p.first, words));
      if (i < 0) {
        topics.push({ first: words, versions: new Map() });
        i = topics.length - 1;
      }
      const seen = mine.get(i);
      if (
        !seen ||
        places > seen.n ||
        (places === seen.n && t.length > seen.v.text.length)
      )
        mine.set(i, { v: { text: t, words, key: words.join(' ') }, n: places });
    }
    for (const [i, { v }] of mine) {
      const versions = (topics[i] as (typeof topics)[number]).versions;
      const kept = versions.get(v.key) ?? { ...v, sheets: new Set<string>() };
      kept.sheets.add(s.name);
      versions.set(v.key, kept);
    }
  }
  const items: NotesDiffer[] = [];
  for (const t of topics) {
    const raw = [...t.versions.values()];
    if (raw.length < 2) continue;
    // A short label caught at a note's start or end (a room tag beside it,
    // a floor's number after a title) makes no other note: two versions
    // are one when, up to EDGE_WORDS words left off each end of each, their
    // words are the same. Of such versions, the one of fewest words stands.
    const trims = (words: string[]) => {
      const out = new Set<string>();
      for (let x = 0; x <= EDGE_WORDS; x++)
        for (let y = 0; y <= EDGE_WORDS; y++)
          if (words.length - x - y >= TOPIC_WORDS)
            out.add(words.slice(x, words.length - y).join(' '));
      return out;
    };
    const cut = raw.map((v) => trims(v.words));
    const home = raw.map((_, i) => i);
    const root = (i: number): number =>
      home[i] === i ? i : root(home[i] as number);
    for (let i = 0; i < raw.length; i++)
      for (let j = i + 1; j < raw.length; j++)
        if ([...(cut[i] as Set<string>)].some((k) => cut[j]?.has(k)))
          home[root(j)] = root(i);
    const merged = new Map<number, Version>();
    raw.forEach((v, i) => {
      const r = root(i);
      const seen = merged.get(r);
      if (!seen) merged.set(r, { ...v, sheets: new Set(v.sheets) });
      else {
        for (const x of v.sheets) seen.sheets.add(x);
        if (v.words.length < seen.words.length)
          Object.assign(seen, { text: v.text, words: v.words, key: v.key });
      }
    });
    const list = [...merged.values()];
    if (list.length < 2) continue;
    // Versions apart: one sheet writes a and not b, another b and not a.
    const apart = (a: Version, b: Version) =>
      [...a.sheets].some((x) => !b.sheets.has(x)) &&
      [...b.sheets].some((x) => !a.sheets.has(x));
    if (!list.some((a, i) => list.slice(i + 1).some((b) => apart(a, b))))
      continue;
    list.sort((a, b) => b.sheets.size - a.sheets.size);
    const all = list.map((v) => new Set(v.words));
    // Named as the sheets write them.
    const asWritten = new Map<string, string>();
    for (const v of list)
      for (const w of written(v.text))
        if (!asWritten.has(w.key)) asWritten.set(w.key, w.word);
    const shown = (k: string) => asWritten.get(k) ?? k;
    const shared = (list[0] as Version).words
      .filter((w, i, own) => own.indexOf(w) === i && all.every((s) => s.has(w)))
      .map(shown);
    const differing: string[] = [];
    for (const v of list)
      for (const w of v.words)
        if (!all.every((s) => s.has(w)) && !differing.includes(shown(w)))
          differing.push(shown(w));
    items.push({
      note: shared.slice(0, TOPIC_NAMED).join(' '),
      versions: list.map((v) => ({ sheets: [...v.sheets], text: v.text })),
      words: differing.slice(0, WORDS_NAMED * list.length),
    });
    if (items.length >= MAX_TOPICS) break;
  }
  return { items, unread };
}

/**
 * --not-relevant '<text>=<reason>': a note that differs between sheets that
 * the owner need not be asked about, with why. The text names an item by a
 * word or words of its note or versions; each must name one.
 */
export function markNotRelevant(
  items: NotesDiffer[],
  given: readonly string[],
): void {
  given.forEach((a, i) => {
    const at = a.indexOf('=');
    const t = at < 0 ? '' : a.slice(0, at).trim();
    const reason = at < 0 ? '' : a.slice(at + 1).trim();
    if (!t || !reason || t.length > 200 || reason.length > 200)
      throw usage(
        "--not-relevant takes words of a note that differs between sheets and why the owner need not be asked: --not-relevant '<words>=<reason>'.",
      );
    const key = wordsOf(t).join(' ');
    const hit = items.filter((it) =>
      [it.note, ...it.versions.map((v) => v.text)].some((x) =>
        wordsOf(x).join(' ').includes(key),
      ),
    );
    if (!hit.length)
      throw usage(
        `--not-relevant ${i + 1} names no note that differs between the sheets given. Name it by words of the note as the sheets write it.`,
      );
    for (const it of hit) it.not_relevant = reason;
  });
}
