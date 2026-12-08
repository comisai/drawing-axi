// The storeys a sheet names: a storey label ("12", "Floor 3", "B2", "9
// Roof") read with the elevation written beside it, wherever it stands:
// a level list beside a key plan, a section, a table or a title. A bill
// can then say which storeys no sheet was given for.
//
// Two routes, each a rule of how drawings are written, not of one office:
// - paired [universal]: a storey label with an elevation label on its line
//   or just above or below it, in any layout. A label that is only a number
//   or with a prefix (B2, L5) is a storey only among at least MIN_PAIRED
//   such pairs of one prefix whose elevations run with the storey number,
//   as storeys do: up, or down for a below-ground prefix; a label with a
//   storey word ("Floor 3", "קומה 3") needs no more.
// - listed [universal]: a level list with no elevations, as a column of at
//   least MIN_LISTED storey labels, its plain numbers running one way
//   without repeats, and a storey word or a below-ground prefix among them
//   (9 Roof, B2). Item numbers of a schedule or a revision table carry
//   neither.
// Defaults [default], each changeable:
// - the storey words, in English and Hebrew (STOREY_WORDS); --storey-word
//   adds more, such as another language's;
// - a storey label: a number of up to 3 digits, an optional prefix of up to
//   2 letters (B2, L05) or a minus sign, an optional suffix letter (12A),
//   and an optional word before or after it;
// - an elevation: a number with 2 or 3 decimals, signed, bracketed or
//   after EL/LEVEL/מפלס, in metres.
// `summary --storeys <box>` reads only that box, and a column there needs
// no storey word and only 3 labels: for a sheet whose list the defaults
// miss.
// Uses [universal]: the words an office prints beside or under a storey of
// the list (LOFTS, OFFICES, PARKING, in any language), read from the sheet
// text with no word list: the nearest word on the storey's line, on either
// side, within USE_REACH text heights of the storey label or of its
// elevation [default], or the word written just under the storey label.
// In a --storey-box any word on the storey's line in the box is its use.
// A storey with no such word has none; nothing is filled in from another.
// The sheet's own floors [universal]: the storeys its title names, such as
// "RESIDENTIAL FLOORS 03-07" over a plan, read from the labels that hold a
// storey word and a storey number or range, outside the level list itself.
// Of several, the one written in the largest text is the title [default]:
// a view or sheet title is written larger than a note that names a floor in
// passing. Only short labels count (TITLE_CHARS) [default], and a number of
// a scale (1:100) or a date is no storey. Where the sheet has a level list,
// only the storeys the list names are taken: nothing is guessed. `summary
// --sheet-floors <floors>` gives them where the title names none, or names
// them otherwise.

import type { Label } from './model.ts';

/** A column list holds at least this many storey labels. */
export const MIN_LISTED = 6;
/** In a box the caller names, at least this many. */
export const MIN_IN_BOX = 3;
/** Plain numbers paired with elevations: at least this many. */
export const MIN_PAIRED = 3;
/** The next label of a column is at most this many text heights lower. */
const LINE_GAP = 3;
/** An elevation is on the label's line within this share of its height. */
const SAME_LINE = 0.6;
/** And within this many text heights across. */
const REACH = 20;
/** Or stacked within this many text heights above or below. */
const STACKED = 2.5;
/** At most this many storeys in a range when a floor key is read. */
const MAX_RANGE = 200;
/** A use word starts within this many text heights of its storey or elevation. */
export const USE_REACH = 6;
/** A use word has at least this many letters. */
const USE_LETTERS = 2;

/** Words that mark a storey label, by language. */
export const STOREY_WORDS: Record<string, readonly string[]> = {
  en: [
    'floor',
    'fl',
    'level',
    'lvl',
    'storey',
    'story',
    'roof',
    'top',
    'tech',
    'technical',
    'mech',
    'plant',
    'ground',
    'gf',
    'basement',
    'base',
    'cellar',
    'parking',
    'mezz',
    'mezzanine',
    'penthouse',
    'ph',
    'lobby',
    // Plurals, as a title over typical floors writes them.
    'floors',
    'levels',
    'storeys',
    'stories',
  ],
  he: [
    'קומה',
    'קומת',
    'מפלס',
    'גג',
    'טכני',
    'טכנית',
    'קרקע',
    'מרתף',
    'חניון',
    'לובי',
    'מסד',
    'גלריה',
    'קומות',
    'מפלסים',
  ],
};

/** A prefix that marks a storey below ground. */
const BELOW_GROUND = /^(?:B|P|S|SB|LB|-|−)$/i;

/** A storey label: [word] [prefix] number [suffix] [word]. */
const STOREY =
  /^(?:(\p{L}{2,12})\.?\s+)?([A-Za-z]{1,2}|[-−])?\s?(\d{1,3})([A-Za-z])?(?:\s+(\p{L}{2,12}))?$/u;
/** An elevation: signed or bracketed, or after a level word, in metres. */
const ELEVATION =
  /^(?:(?:EL|ELEV|LEVEL|LVL|מפלס)\.?\s*[:=]?\s*)?\(?\s*([+\-±−]?)\s?(\d{1,4}[.,]\d{2,3})\s*\)?\s*(?:m|מ'?)?$/iu;

export interface Storey {
  /** The label as the sheet writes it. */
  label: string;
  /** The storey it names: prefix, number without leading zeros, suffix. */
  id: string;
  /** The elevation written beside it, in metres, or null. */
  elevation: number | null;
  x: number;
  y: number;
  /** The use word printed beside or under it, when the sheet prints one. */
  use?: string;
}

export interface StoreyGroup {
  storeys: Storey[];
  /** Round the group, as x0,y0,x1,y1. */
  box: [number, number, number, number];
  /** How it was read: paired with elevations, a listed column, or in the box given. */
  how: 'elevations' | 'storey words' | 'box given';
}

interface Parsed {
  label: Label;
  word: string;
  prefix: string;
  number: string;
  suffix: string;
}

const middle = (l: Label) => ({ x: (l.x0 + l.x1) / 2, y: (l.y0 + l.y1) / 2 });
const height = (l: Label) => Math.max(0.1, l.y1 - l.y0);

/** The storey a label's parts name: L and F prefixes say nothing more and are dropped; a minus is B. */
function idOf(prefix: string, number: string, suffix: string): string {
  const p = prefix.toUpperCase();
  const kept = p === 'L' || p === 'F' ? '' : p === '-' || p === '−' ? 'B' : p;
  return `${kept}${Number(number)}${suffix.toUpperCase()}`;
}

/** The words that mark a storey label: the built-in ones and those given. */
export function storeyWords(extra: readonly string[] = []): Set<string> {
  return new Set(
    [...Object.values(STOREY_WORDS).flat(), ...extra].map((w) =>
      w.trim().toLowerCase(),
    ),
  );
}

function parse(label: Label): Parsed | null {
  if (label.unreliable || label.vertical || label.source === 'note')
    return null;
  const m = STOREY.exec(label.text.trim());
  if (!m) return null;
  const before = m[1] ?? '';
  const after = m[5] ?? '';
  if (before && after) return null;
  return {
    label,
    word: (before || after).toLowerCase(),
    prefix: m[2] ?? '',
    number: m[3] as string,
    suffix: m[4] ?? '',
  };
}

const elevationOf = (t: string): number | null => {
  const m = ELEVATION.exec(t.trim());
  if (!m) return null;
  const sign = m[1] === '-' || m[1] === '−' ? -1 : 1;
  return sign * Number((m[2] as string).replace(',', '.'));
};

/**
 * The elevation label nearest a storey label: on its line, either side,
 * or stacked just above or below it. Each elevation pairs once.
 */
function elevationBeside(
  label: Label,
  elevations: ReadonlyArray<{ label: Label; value: number }>,
  taken: Set<Label>,
): { value: number; label: Label } | null {
  const h = height(label);
  const c = middle(label);
  let best: { value: number; d: number; l: Label } | null = null;
  for (const e of elevations) {
    if (taken.has(e.label)) continue;
    const o = middle(e.label);
    const across =
      e.label.x0 >= label.x1
        ? e.label.x0 - label.x1
        : label.x0 >= e.label.x1
          ? label.x0 - e.label.x1
          : 0;
    const down = Math.abs(o.y - c.y);
    let d: number;
    if (down <= SAME_LINE * h + 0.5 && across <= REACH * h) d = across;
    else if (across <= h && down <= STACKED * h) d = down;
    else continue;
    if (best && best.d <= d) continue;
    best = { value: e.value, d, l: e.label };
  }
  if (!best) return null;
  taken.add(best.l);
  return { value: best.value, label: best.l };
}

/** Labels standing in one column, each chained to the one above it. */
function columns(parsed: Parsed[]): Parsed[][] {
  const sorted = [...parsed].sort(
    (a, b) => middle(a.label).y - middle(b.label).y,
  );
  const out: Parsed[][] = [];
  for (const p of sorted) {
    const l = p.label;
    const h = height(l);
    let home: Parsed[] | null = null;
    for (const col of out) {
      const last = (col[col.length - 1] as Parsed).label;
      const gap = middle(l).y - middle(last).y;
      if (gap <= 0 || gap > LINE_GAP * Math.max(h, height(last))) continue;
      // Labels of a column may stand a text height apart across.
      if (l.x1 + h < last.x0 || l.x0 > last.x1 + h) continue;
      home = col;
      break;
    }
    if (home) home.push(p);
    else out.push([p]);
  }
  return out;
}

const plain = (p: Parsed) => !p.prefix && !p.suffix;
/** Whether a column's plain numbers run one way, without repeats. */
function oneWay(col: Parsed[]): boolean {
  const n = col.filter(plain).map((p) => Number(p.number));
  if (n.length < 2) return true;
  return (
    n.every((v, i) => i === 0 || v > (n[i - 1] as number)) ||
    n.every((v, i) => i === 0 || v < (n[i - 1] as number))
  );
}

const boxOf = (labels: Label[]): [number, number, number, number] => [
  Math.floor(Math.min(...labels.map((l) => l.x0))),
  Math.floor(Math.min(...labels.map((l) => l.y0))),
  Math.ceil(Math.max(...labels.map((l) => l.x1))),
  Math.ceil(Math.max(...labels.map((l) => l.y1))),
];

const storeyOf = (p: Parsed, elevation: number | null): Storey => ({
  label: p.label.text.trim().replace(/\s+/g, ' '),
  id: idOf(p.prefix, p.number, p.suffix),
  elevation,
  x: Math.round(middle(p.label).x),
  y: Math.round(middle(p.label).y),
});

/**
 * The storeys a sheet names, in groups as read. `box`, when given, is the
 * only place read. `words` are the storey words; see storeyWords. A sheet
 * that names none gives [].
 */
export function storeysOf(
  labels: readonly Label[],
  words: ReadonlySet<string> = storeyWords(),
  box: [number, number, number, number] | null = null,
): StoreyGroup[] {
  const inBox = (l: Label) => {
    if (!box) return true;
    const { x, y } = middle(l);
    return x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
  };
  const here = labels.filter(inBox);
  const elevations = here.flatMap((l) => {
    if (l.unreliable || l.source === 'note') return [];
    const value = elevationOf(l.text);
    return value === null ? [] : [{ label: l, value }];
  });
  const parsed = here
    .map(parse)
    .filter((p): p is Parsed => p !== null)
    // A word that is no storey word makes the label something else, such
    // as "Room 3", unless the caller named the box.
    .filter((p) => box || !p.word || words.has(p.word));
  const worded = (p: Parsed) =>
    (!!p.word && words.has(p.word)) || BELOW_GROUND.test(p.prefix);
  const groups: StoreyGroup[] = [];
  const used = new Set<Label>();
  const taken = new Set<Label>();
  // Each storey's own label and the elevation label paired with it; only a
  // level list's storeys are read for a use.
  const sources = new Map<
    Storey,
    { label: Label; elevation: Label | null; listed: boolean }
  >();
  const storeyAt = (
    p: Parsed,
    e: { value: number; label: Label } | null,
    listed: boolean,
  ): Storey => {
    const storey = storeyOf(p, e?.value ?? null);
    sources.set(storey, {
      label: p.label,
      elevation: e?.label ?? null,
      listed,
    });
    return storey;
  };

  // Columns: a level list, with or without elevations.
  for (const col of columns(parsed)) {
    if (col.length < (box ? MIN_IN_BOX : MIN_LISTED)) continue;
    if (!oneWay(col)) continue;
    const ids = col.map((p) => idOf(p.prefix, p.number, p.suffix));
    if (new Set(ids).size !== ids.length) continue;
    const pairedTaken = new Set(taken);
    const elev = col.map((p) =>
      elevationBeside(p.label, elevations, pairedTaken),
    );
    const withElevation = elev.filter((e) => e !== null).length;
    const how: StoreyGroup['how'] | null = box
      ? 'box given'
      : withElevation * 2 >= col.length
        ? 'elevations'
        : col.some(worded)
          ? 'storey words'
          : null;
    if (!how) continue;
    for (const l of pairedTaken) taken.add(l);
    for (const p of col) used.add(p.label);
    groups.push({
      storeys: col.map((p, i) => storeyAt(p, elev[i] ?? null, true)),
      box: boxOf(col.map((p) => p.label)),
      how,
    });
  }

  // Pairs in any layout: a section, a table, a title.
  const pairs = parsed
    .filter((p) => !used.has(p.label))
    .map((p) => ({ p, e: elevationBeside(p.label, elevations, taken) }))
    .filter(
      (x): x is { p: Parsed; e: { value: number; label: Label } } =>
        x.e !== null,
    )
    .map((x) => ({ ...x, elevation: x.e.value }));
  // A label with a storey word is a storey on its own. Others, plain
  // numbers or with a prefix such as B or L, are storeys only as at least
  // MIN_PAIRED of one prefix whose elevations run as storeys do: up with the
  // number, or down for a below-ground prefix (B1 over B2). A lone tag such
  // as T4 beside a spot level on a plan is not.
  const named = (x: { p: Parsed }) => !!x.p.word && words.has(x.p.word);
  const byPrefix = new Map<string, typeof pairs>();
  for (const x of pairs) {
    if (named(x) || x.p.word || x.p.suffix) continue;
    const key = x.p.prefix.toUpperCase();
    byPrefix.set(key, [...(byPrefix.get(key) ?? []), x]);
  }
  const ordered = new Set<(typeof pairs)[number]>();
  for (const [prefix, group] of byPrefix) {
    if (group.length < MIN_PAIRED) continue;
    const down = BELOW_GROUND.test(prefix);
    const byNumber = [...group].sort(
      (a, b) => Number(a.p.number) - Number(b.p.number),
    );
    const runs = byNumber.every((x, i) => {
      const before = byNumber[i - 1];
      if (!before) return true;
      if (Number(x.p.number) <= Number(before.p.number)) return false;
      return down
        ? x.elevation < before.elevation
        : x.elevation > before.elevation;
    });
    if (runs) for (const x of group) ordered.add(x);
  }
  const kept = pairs.filter((x) => named(x) || box || ordered.has(x));
  const seen = new Set(groups.flatMap((g) => g.storeys.map((s) => s.id)));
  const fresh = kept.filter((x) => {
    const id = idOf(x.p.prefix, x.p.number, x.p.suffix);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (fresh.length)
    groups.push({
      storeys: fresh
        .map((x) => storeyAt(x.p, x.e, false))
        .sort((a, b) => (b.elevation ?? 0) - (a.elevation ?? 0)),
      box: boxOf(fresh.map((x) => x.p.label)),
      how: box ? 'box given' : 'elevations',
    });
  usesOf(here, sources, box !== null);
  return groups;
}

const gapAcross = (a: Label, b: Label): number =>
  a.x0 >= b.x1 ? a.x0 - b.x1 : b.x0 >= a.x1 ? b.x0 - a.x1 : 0;

/**
 * Sets each level list storey's use: the nearest word on its line, either side, within
 * USE_REACH text heights of its label or its elevation (anywhere on the line
 * in a box given); else the word just under its label, above the next
 * storey's line. A word is no storey label, elevation or number, and is the
 * use of one storey only.
 */
function usesOf(
  labels: readonly Label[],
  sources: ReadonlyMap<
    Storey,
    { label: Label; elevation: Label | null; listed: boolean }
  >,
  boxGiven: boolean,
): void {
  const own = new Set<Label>();
  for (const { label, elevation } of sources.values()) {
    own.add(label);
    if (elevation) own.add(elevation);
  }
  const words = labels.filter(
    (l) =>
      !own.has(l) &&
      !l.unreliable &&
      !l.vertical &&
      l.source !== 'note' &&
      (l.text.match(/\p{L}/gu)?.length ?? 0) >= USE_LETTERS &&
      !STOREY.test(l.text.trim()) &&
      elevationOf(l.text) === null,
  );
  if (!words.length) return;
  const entries = [...sources].filter(([, o]) => o.listed);
  const onLine = (w: Label, l: Label) =>
    Math.abs(middle(w).y - middle(l).y) <= SAME_LINE * height(l) + 0.5;
  const taken = new Set<Label>();
  for (const [storey, { label, elevation }] of entries) {
    const h = height(label);
    let best: { w: Label; d: number } | null = null;
    for (const w of words) {
      if (taken.has(w) || !onLine(w, label)) continue;
      const d = Math.min(
        gapAcross(w, label),
        elevation ? gapAcross(w, elevation) : Infinity,
      );
      if (!boxGiven && d > USE_REACH * h) continue;
      if (!best || d < best.d) best = { w, d };
    }
    if (!best) {
      // Under the label: overlapping it across, below its line, within
      // STACKED heights, and on no other storey's line.
      for (const w of words) {
        if (taken.has(w)) continue;
        const down = middle(w).y - middle(label).y;
        if (down <= SAME_LINE * h + 0.5 || down > STACKED * h) continue;
        if (w.x1 < label.x0 - h || w.x0 > label.x1 + h) continue;
        if (entries.some(([, o]) => o.label !== label && onLine(w, o.label)))
          continue;
        if (!best || down < best.d) best = { w, d: down };
      }
    }
    if (!best) continue;
    taken.add(best.w);
    storey.use = best.w.text.trim().replace(/\s+/g, ' ');
  }
}

/**
 * The uses the storeys carry, each as its storeys written short and the
 * word: "03-04: LOFTS; 02: SHOPS", in the order read. Null when
 * no storey has one.
 */
export function storeyUses(groups: readonly StoreyGroup[]): string | null {
  const byUse = new Map<string, Storey[]>();
  for (const s of groups.flatMap((g) => g.storeys))
    if (s.use) byUse.set(s.use, [...(byUse.get(s.use) ?? []), s]);
  if (!byUse.size) return null;
  return [...byUse]
    .map(([use, list]) => `${storeyRanges(list).join(', ')}: ${use}`)
    .join('; ');
}

/**
 * The storeys a floor key names: each number in it, a range such as 4-9,
 * L6-L9 or B1-B3 as every storey from its start to its end. A key with no
 * number names none.
 */
export function storeysOfKey(key: string): Set<string> {
  const out = new Set<string>();
  const re =
    /(?<![\p{L}\d])([A-Za-z]{1,2})?(\d{1,3})([A-Za-z](?!\p{L}))?(?:\s*[-–—]\s*([A-Za-z]{1,2})?(\d{1,3})([A-Za-z](?!\p{L}))?)?(?!\d)/gu;
  for (const m of key.matchAll(re)) {
    const [, p1 = '', n1, s1 = '', p2, n2, s2 = ''] = m;
    if (
      n2 !== undefined &&
      !s1 &&
      !s2 &&
      (p2 ?? p1).toUpperCase() === p1.toUpperCase()
    ) {
      const a = Number(n1);
      const b = Number(n2);
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      if (hi - lo <= MAX_RANGE) {
        for (let n = lo; n <= hi; n++) out.add(idOf(p1, String(n), ''));
        continue;
      }
    }
    out.add(idOf(p1, n1 as string, s1));
    if (n2 !== undefined) out.add(idOf(p2 ?? '', n2, s2));
  }
  return out;
}

/**
 * Storeys written short: those of one prefix in a run of numbers as one
 * range, lowest first and kept as the sheet pads them (00-04, B1-B5), then
 * each other storey as the sheet writes it, in the order read.
 */
export function storeyRanges(storeys: readonly Storey[]): string[] {
  const groups = new Map<string, Storey[]>();
  const others: string[] = [];
  for (const s of storeys) {
    const m = /^([A-Z]{0,2})(\d+)$/.exec(s.id);
    if (!m || !/^[A-Za-z]{0,2}[-−]?\d+$/.test(s.label)) {
      others.push(s.label);
      continue;
    }
    const list = groups.get(m[1] as string) ?? [];
    list.push(s);
    groups.set(m[1] as string, list);
  }
  const numberOf = (s: Storey) => Number(/\d+$/.exec(s.id)?.[0]);
  const out: string[] = [];
  for (const prefix of [...groups.keys()].sort(
    (a, b) => a.length - b.length || a.localeCompare(b),
  )) {
    const list = (groups.get(prefix) as Storey[]).sort(
      (a, b) => numberOf(a) - numberOf(b),
    );
    let start = 0;
    for (let i = 1; i <= list.length; i++) {
      const prev = list[i - 1] as Storey;
      const next = list[i];
      if (next && numberOf(next) === numberOf(prev) + 1) continue;
      const first = list[start] as Storey;
      out.push(i - start === 1 ? first.label : `${first.label}-${prev.label}`);
      start = i;
    }
  }
  return [...out, ...others];
}

/** A title that names the sheet's floors has at most this many characters. */
export const TITLE_CHARS = 60;
/** Titles within this share of the largest text height count alike. */
const TITLE_HEIGHTS = 0.9;
/** A storey number or range written alone: 03-07, L03-L07, B1-B2, 7. */
const KEY_ALONE =
  /^[A-Za-z]{0,2}\d{1,3}[A-Za-z]?(?:\s*[-–—]\s*[A-Za-z]{0,2}\d{1,3}[A-Za-z]?)?$/;
/** A scale (1:100), a date (8/6/2026, 05.12.24) or a time: no storey. */
const NOT_STOREYS =
  /\d+\s*:\s*\d+(?::\d+)?|\d{1,4}[/.]\d{1,2}[/.]\d{2,4}|\d{1,2}\/\d{1,2}(?!\d)|[+\-±]?\d{1,3}[.,]\d{2,3}/g;

/**
 * The words a title naming the sheet's floors carries: floor, level and
 * storey, in English and Hebrew, singular and plural, and any --storey-word.
 * A plant room, a roof or a parking area is a storey of the list, but text
 * naming one (TECHNICAL ROOM 9, PARKING 4) is a room, not the sheet's floors.
 */
export const TITLE_WORDS: Record<string, readonly string[]> = {
  en: [
    'floor',
    'floors',
    'fl',
    'level',
    'levels',
    'lvl',
    'storey',
    'storeys',
    'story',
    'stories',
  ],
  he: ['קומה', 'קומת', 'קומות', 'מפלס', 'מפלסים'],
};

/** The title words, and the office's own --storey-word. */
export function titleWords(extra: readonly string[] = []): Set<string> {
  return new Set(
    [...Object.values(TITLE_WORDS).flat(), ...extra].map((w) =>
      w.trim().toLowerCase(),
    ),
  );
}

/** The sheet's own floors, as summary reads them. */
export interface SheetFloors {
  /** The storeys, as ids (see Storey.id). */
  ids: string[];
  /** Where they come from: the title's text, or the floors given. */
  text: string;
  how: 'title' | 'given';
}

/** Whether a text holds a storey word as one of its words. */
function worded(t: string, words: ReadonlySet<string>): boolean {
  return (t.toLowerCase().match(/\p{L}+/gu) ?? []).some((w) => words.has(w));
}

/**
 * The floors a sheet's title names: of the labels holding a storey word and
 * a storey number or range, outside the level lists and sections read, the
 * ones written in the largest text. With a level list, only storeys it
 * names count. Null when no label names one.
 */
export function sheetFloorsOf(
  labels: readonly Label[],
  groups: readonly StoreyGroup[],
  words: ReadonlySet<string> = titleWords(),
): SheetFloors | null {
  const listed = new Set(groups.flatMap((g) => g.storeys.map((s) => s.id)));
  const inGroup = (l: Label) => {
    const { x, y } = middle(l);
    return groups.some(
      (g) => x >= g.box[0] && x <= g.box[2] && y >= g.box[1] && y <= g.box[3],
    );
  };
  const usable = (l: Label) =>
    !l.unreliable && !l.vertical && l.source !== 'note' && !inGroup(l);
  const clean = (l: Label) => l.text.trim().replace(/\s+/g, ' ');
  const idsOf = (t: string) =>
    [...storeysOfKey(t.replace(NOT_STOREYS, ' '))].filter(
      (id) => !listed.size || listed.has(id),
    );
  // Labels that are a storey number or range alone, such as 03-07 under a
  // title block's "RESIDENTIAL FLOORS".
  const bare = labels.filter((l) => usable(l) && KEY_ALONE.test(clean(l)));
  const found: Array<{ text: string; ids: string[]; h: number }> = [];
  for (const l of labels) {
    if (!usable(l)) continue;
    const t = clean(l);
    if (!t || t.length > TITLE_CHARS || !worded(t, words)) continue;
    const ids = idsOf(t);
    if (ids.length) {
      found.push({ text: t, ids, h: height(l) });
      continue;
    }
    // A title written over two labels: the words, and the storeys on the
    // line under them or beside them, in text of a like height.
    const h = height(l);
    let best: { b: Label; d: number } | null = null;
    for (const b of bare) {
      const hb = height(b);
      if (hb < h * 0.6 || hb > h * 1.6) continue;
      const down = middle(b).y - middle(l).y;
      const across = gapAcross(b, l);
      let d: number;
      if (Math.abs(down) <= SAME_LINE * h + 0.5 && across <= REACH * h)
        d = across;
      else if (down > 0 && down <= STACKED * h && across <= h) d = down;
      else continue;
      if (!best || d < best.d) best = { b, d };
    }
    if (!best) continue;
    const joined = idsOf(clean(best.b));
    if (joined.length)
      found.push({
        text: `${t} ${clean(best.b)}`,
        ids: joined,
        h: Math.max(h, height(best.b)),
      });
  }
  if (!found.length) return null;
  const top = Math.max(...found.map((f) => f.h));
  const titles = found.filter((f) => f.h >= top * TITLE_HEIGHTS);
  const ids = [...new Set(titles.flatMap((f) => f.ids))];
  return {
    ids,
    text: [...new Set(titles.map((f) => f.text))].join('; '),
    how: 'title',
  };
}

/**
 * The storeys of a level list a sheet covers and those it leaves to other
 * sheets, each written short as the list writes them.
 */
export function splitListed(
  groups: readonly StoreyGroup[],
  ids: readonly string[],
): { here: string[]; elsewhere: string[] } {
  const own = new Set(ids);
  const seen = new Set<string>();
  const all = groups
    .flatMap((g) => g.storeys)
    .filter((s) => !seen.has(s.id) && seen.add(s.id));
  return {
    here: storeyRanges(all.filter((s) => own.has(s.id))),
    elsewhere: storeyRanges(all.filter((s) => !own.has(s.id))),
  };
}
