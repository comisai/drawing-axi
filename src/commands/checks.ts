// bill's open-item checks: what the sheets show that the bill does not file.
// - Label kinds (--labels): each text written at least --kind-labels times
//   on a sheet, as `labels --save` lists them, inside the summary's main view
//   and outside its legend and the boxes it left out, that is no counted
//   item, size label, system label, room, row or "not a quantity"
//   (--not-quantity).
// - Riser labels: the tags and one-label risers a summary read on a sheet
//   that no --counts save of that sheet counts.
// - Pipe per head: each floor's bill metres over its heads, against a range.
// - Filing rules: the rules bill filed colours by, each with its default.
// Every one of them is a list or a gap, never a change to a figure.

import { readFileSync, statSync } from 'node:fs';
import type { CommandInput } from '../cli/table.ts';
import { NEAR_LABEL_PT, PointGrid } from '../drawing/overlays.ts';
import { sizeOf } from '../drawing/sizes.ts';
import { AxiError, usage } from '../errors.ts';
import { list, resolvePath, str } from './common.ts';
import { type LegendRow, rowsNamed } from './filing.ts';
import { countText, foldText } from './labels.ts';

type Json = Record<string, unknown>;

const rows = (doc: unknown, key: string): Json[] =>
  doc && typeof doc === 'object' && Array.isArray((doc as Json)[key])
    ? ((doc as Json)[key] as Json[]).filter(
        (r): r is Json => !!r && typeof r === 'object',
      )
    : [];
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : 0;

/** A text as kinds are compared: folded as `labels --count` folds it. */
export const kindKey = (s: string): string => foldText(countText(s));

/**
 * A label kind is a text written at least this many times on one sheet: an
 * item drawn more than once, such as a cabinet or a shaft, is labelled at
 * each place, while a note or a title is written once. A default;
 * `bill --kind-labels 1` lists every text.
 */
export const KIND_LABELS = 2;
/** A text of more words, or more characters, than these is a note, not a kind. */
export const KIND_WORDS = 6;
export const KIND_CHARS = 40;
/** A level mark, such as +12.30 or -0.45, is no kind. */
const LEVEL = /[+±-]\s*\d+[.,]\d{2}(?!\d)/;

/**
 * Whether a text can name a kind of item: two letters in a row, a few
 * words, no pipe size (a size label sizes pipe) and no level mark.
 */
export function isKindText(t: string): boolean {
  const s = t.trim();
  return (
    /\p{L}{2,}/u.test(s) &&
    s.length <= KIND_CHARS &&
    s.split(/\s+/).length <= KIND_WORDS &&
    !sizeOf(s) &&
    !LEVEL.test(s)
  );
}

export interface LabelsIn {
  index: number;
  floor: string;
  key: string;
  file: string;
  /** Each text and how many places write it. */
  texts: Map<string, number>;
  places: Map<string, Array<[number, number]>>;
}

/** A sheet as --labels matches a save to it. */
export interface SheetRef {
  floor: string;
  file: string;
  page: number;
  key: string;
  /**
   * Whether a place lies aside from the drawing: outside the summary's main
   * view (a title strip or margin), in its legend box or in a box it left
   * out. A label written there is no kind.
   */
  aside?: (x: number, y: number) => boolean;
}

/** A label's place: `at` "x,y" of a `labels --save`, or x and y of `--each`. */
function placeOf(r: Json): [number, number] | null {
  if (typeof r.x === 'number' && typeof r.y === 'number') return [r.x, r.y];
  const m = /^(-?[\d.]+),(-?[\d.]+)$/.exec(text(r.at));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/**
 * --labels '[<floor>=]<labels.json>': a sheet's `labels --save` (a row per
 * text with its count) or `labels --each --save` (a row per label). It is
 * matched to the summary of its file and page; a save written before it
 * kept its page is matched by its file, or by its file and the floor given.
 */
export function readLabels(
  input: CommandInput,
  sheets: readonly SheetRef[],
  split: (arg: string) => { floor: string | null; file: string },
  readJson: (file: string, what: string) => Json,
): LabelsIn[] {
  const specs = list(input.values, 'labels');
  if (specs.length > 500) throw usage('Give at most 500 --labels files.');
  const seen = new Set<string>();
  return specs.map((arg, i) => {
    const what = `Labels ${i + 1}`;
    const { floor, file } = split(arg);
    if (floor === '') throw usage(`${what} has an empty floor name before =.`);
    const doc = readJson(file, what);
    const name = text(doc.file);
    if (!name || !Array.isArray(doc.labels))
      throw new AxiError(
        'unsupported',
        `${what} is not a saved label list. Save one with \`drawing-axi labels <file.pdf> --save <labels.json>\`.`,
      );
    const page = typeof doc.page === 'number' ? doc.page : null;
    const mine = sheets.filter(
      (s) =>
        s.file === name &&
        (page === null || s.page === page) &&
        (floor === null || s.floor === floor),
    );
    const sheet = mine.length === 1 ? mine[0] : undefined;
    if (!sheet)
      throw usage(
        mine.length
          ? `${what} (${name}) was saved without its page, and ${mine.length} summaries given are of that file. Save it again with \`drawing-axi labels <file.pdf> --page <n> --save <labels.json>\`, or name its floor: --labels '<floor>=<labels.json>'.`
          : `${what} (${name}${page === null ? '' : ` page ${page}`}${floor === null ? '' : ` on floor ${floor}`}) is of a sheet no summary given holds. Give the summary of each sheet whose labels you pass.`,
      );
    if (seen.has(sheet.key))
      throw usage(
        `${what} is of the same sheet as an earlier --labels file. Give one label list a sheet.`,
      );
    seen.add(sheet.key);
    const texts = new Map<string, number>();
    const places = new Map<string, Array<[number, number]>>();
    for (const r of rows(doc, 'labels')) {
      const t = text(r.text).trim();
      if (!t) continue;
      // A text in the title strip, the legend or a box left out is no kind
      // (a labels --save keeps a text's first place; --each every place).
      const at = placeOf(r);
      if (at && sheet.aside?.(at[0], at[1])) continue;
      // labels --save counts a text; labels --each --save lists each place.
      const n = typeof r.count === 'number' ? Math.max(1, r.count) : 1;
      texts.set(t, (texts.get(t) ?? 0) + n);
      if (at) {
        const key = kindKey(t);
        const list = places.get(key);
        if (list) list.push(at);
        else places.set(key, [at]);
      }
    }
    return {
      index: i + 1,
      floor: sheet.floor,
      key: sheet.key,
      file: name,
      texts,
      places,
    };
  });
}

/** File entries follow the command-line entries in diagnostic numbering. */
function quantityLines(input: CommandInput): string[] {
  const file = str(input.values, 'not-quantity-file');
  if (!file) return [];
  const path = resolvePath(input.io, file);
  let bytes: Buffer;
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024)
      throw usage('--not-quantity-file takes a regular file up to 4 MB.');
    bytes = readFileSync(path);
  } catch (error) {
    if (error instanceof AxiError) throw error;
    throw new AxiError('not_found', 'The --not-quantity-file cannot be read.');
  }
  let lines: string[];
  try {
    lines = new TextDecoder('utf-8', { fatal: true })
      .decode(bytes)
      .split(/\r?\n/)
      .filter((line) => line.trim());
  } catch {
    throw usage('--not-quantity-file needs UTF-8 text.');
  }
  if (lines.length > 20000)
    throw usage('Give at most 20000 --not-quantity-file entries.');
  return lines;
}

/**
 * --not-quantity '<text>=<reason>': a label kind that is no quantity, with
 * the reason, such as a note or a room use.
 */
export function readNotQuantity(
  input: CommandInput,
): Array<{ text: string; reason: string }> {
  const out: Array<{ text: string; reason: string }> = [];
  for (const a of [
    ...list(input.values, 'not-quantity'),
    ...quantityLines(input),
  ]) {
    const at = a.indexOf('=');
    const t = at < 0 ? '' : a.slice(0, at).trim();
    const reason = at < 0 ? '' : a.slice(at + 1).trim();
    if (!t || !reason || t.length > 200 || reason.length > 200)
      throw usage(
        "--not-quantity takes a label's text and the reason it is no quantity: --not-quantity '<text>=<reason>'.",
      );
    out.push({ text: t, reason });
  }
  if (input.values.again) {
    // New file entries follow saved choices. Keep the current reason
    // exactly once when the caller revises or resubmits the file.
    return [...new Map(out.map((n) => [kindKey(n.text), n])).values()];
  }
  return out;
}

export interface KindIn {
  /** The texts counted (each save's texts and variants). */
  counted: Set<string>;
  /** Legend rows, for a label that names one. */
  legend: readonly LegendRow[];
  /** Each system's name and each legend caption. */
  systems: Set<string>;
  /** Room names on the Rooms sheet. */
  rooms: Set<string>;
  /** The words of the bill's own --rows rows: description and remarks. */
  rowTexts: readonly string[];
  notQuantity: Set<string>;
  minLabels: number;
}

interface FloorKinds {
  counted: ReadonlySet<string>;
  rowTexts: readonly string[];
}

export interface RoomKindEvidence {
  /** Which room keys also have evidence of an item to count on this sheet. */
  suspect: ReadonlySet<string>;
  filedHere: FloorKinds;
}

/** Read the exact proximity from a new summary, or use places from older saves. */
export function nearRoomKinds(
  l: LabelsIn,
  doc: Json,
  roomKeys: ReadonlySet<string>,
): Set<string> {
  const rooms = rows(doc, 'room_names');
  const near = new Set<string>();
  if (!rooms.length && !roomKeys.size) return near;
  const grid = new PointGrid<{ x: number; y: number }>();
  const add = (x: unknown, y: unknown) => {
    if (
      typeof x === 'number' &&
      Number.isFinite(x) &&
      typeof y === 'number' &&
      Number.isFinite(y)
    )
      grid.add({ x, y });
  };
  for (const symbol of rows(doc, 'symbols'))
    for (const p of rows(symbol, 'places')) add(p.x, p.y);
  for (const sample of rows(doc, 'legend_placed')) {
    const at = placeOf(sample);
    if (at) add(...at);
  }
  const d = NEAR_LABEL_PT;
  const isNear = (p: unknown): boolean => {
    if (
      !Array.isArray(p) ||
      typeof p[0] !== 'number' ||
      typeof p[1] !== 'number' ||
      !Number.isFinite(p[0]) ||
      !Number.isFinite(p[1])
    )
      return false;
    const [x, y] = p as [number, number];
    for (const s of grid.inBox(x - d, y - d, x + d, y + d))
      if (Math.hypot(x - s.x, y - s.y) <= d) return true;
    return false;
  };
  for (const room of rooms) {
    const key = kindKey(text(room.room));
    if (
      room.near_symbol === true ||
      (Array.isArray(room.places) && room.places.some(isNear))
    )
      near.add(key);
  }
  for (const key of roomKeys)
    if (!near.has(key) && l.places.get(key)?.some(isNear)) near.add(key);
  return near;
}

/** The kinds on a sheet that no row files, with the places writing each. */
export function unfiledKinds(
  l: LabelsIn,
  k: KindIn,
  room?: RoomKindEvidence,
): Array<{ text: string; labels: number }> {
  const byKey = new Map<string, { text: string; labels: number }>();
  for (const [t, n] of l.texts) {
    if (!isKindText(t)) continue;
    const key = kindKey(t);
    const e = byKey.get(key) ?? { text: t, labels: 0 };
    e.labels += n;
    byKey.set(key, e);
  }
  return [...byKey]
    .filter(([key, e]) => {
      const suspect = room?.suspect.has(key);
      if (!suspect && e.labels < k.minLabels) return false;
      if (k.notQuantity.has(key) || k.systems.has(key)) return false;
      if (rowsNamed(e.text, k.legend).length) return false;
      if (suspect && room)
        return (
          !room.filedHere.counted.has(key) &&
          !room.filedHere.rowTexts.some((r) => r.includes(key))
        );
      return (
        !k.rooms.has(key) &&
        !k.counted.has(key) &&
        !k.rowTexts.some((r) => r.includes(key))
      );
    })
    .map(([, e]) => e)
    .sort((a, b) => b.labels - a.labels || a.text.localeCompare(b.text));
}

/** --kind-labels <n>: a whole number from 1, default 2. */
export function kindLabelsOf(input: CommandInput): number {
  const raw = str(input.values, 'kind-labels');
  if (raw === undefined) return KIND_LABELS;
  if (!/^\d{1,4}$/.test(raw.trim()) || Number(raw) < 1)
    throw usage(
      `--kind-labels takes a whole number from 1: a text written that many times on a sheet is a label kind the bill must file, default ${KIND_LABELS}.`,
    );
  return Number(raw);
}

/**
 * The riser labels and tags a summary read on its sheet: each tag series'
 * tags, and each riser written as one label, with its text.
 */
export function risersOf(doc: Json): { tags: number; labels: string[] } {
  return {
    tags: rows(doc, 'tag_series').reduce((t, r) => t + num(r.count), 0),
    labels: rows(doc, 'risers')
      .map((r) => text(r.text))
      .filter(Boolean),
  };
}

/**
 * Words naming a sprinkler head in a counted row or a --rows row, each as a
 * whole word: a default for English and Hebrew offices. A word that also
 * names other equipment is left out: "sprinkler" (a sprinkler station or
 * valve), the Hebrew plural for sprinklers (a sprinkler station), and the
 * Hebrew construct for heads, which also reads "main". `bill --heads` gives
 * an office's own words, such as `--heads 'sprinkler'` where a head row reads
 * "Pendent sprinkler".
 */
export const HEAD_WORDS = [
  'head',
  '\u05E8\u05D0\u05E9',
  '\u05E8\u05D0\u05E9\u05D9\u05DD',
  '\u05DE\u05EA\u05D6',
];
/**
 * Pipe metres per head on a floor outside this range, in metres, is named
 * in Gaps to check: a takeoff of a sprinkler floor usually lies within it.
 * A default; `bill --head-range <min>-<max>` sets another.
 */
export const HEAD_RANGE: readonly [number, number] = [2, 5];

/** --heads '<word>|<word>': the words a head row is read by. */
export function headWordsOf(input: CommandInput): string[] {
  const raw = str(input.values, 'heads');
  if (raw === undefined) return [...HEAD_WORDS];
  const words = [
    ...new Set(
      raw
        .split('|')
        .map((w) => w.trim())
        .filter(Boolean),
    ),
  ];
  if (!words.length || raw.length > 200)
    throw usage(
      "--heads takes the words a head's row is written with, joined by |: --heads 'head|sprinkler'.",
    );
  return words;
}

/** --head-range <min>-<max>: metres of pipe per head, default 2-5. */
export function headRangeOf(input: CommandInput): [number, number] {
  const raw = str(input.values, 'head-range');
  if (raw === undefined) return [HEAD_RANGE[0], HEAD_RANGE[1]];
  const m = /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$/.exec(raw);
  const lo = Number(m?.[1]);
  const hi = Number(m?.[2]);
  if (!m || !(hi > lo))
    throw usage(
      `--head-range takes the metres of pipe per head a floor may have, low-high: --head-range 2-5, default ${HEAD_RANGE.join('-')}.`,
    );
  return [lo, hi];
}

/**
 * Whether a row's description names a head by one of the words, as a whole
 * word, any case. A word in Latin letters may take a plural s; a word in
 * another script may follow a one-letter prefix (Hebrew writes "and", "the"
 * or "of" as a letter before the word).
 */
export function isHeadRow(
  description: string,
  words: readonly string[],
): boolean {
  const d = description.normalize('NFKC');
  return words.some((w) => {
    const n = w.normalize('NFKC');
    const e = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const latin = /^[\x20-\x7e]+$/.test(n);
    const re = latin
      ? `(?<![\\p{L}\\p{N}])${e}s?(?![\\p{L}\\p{N}])`
      : `(?<![\\p{L}\\p{N}])\\p{L}?${e}(?![\\p{L}\\p{N}])`;
    return new RegExp(re, 'iu').test(d);
  });
}

/** A filing rule with its value and default, as Coverage writes it. */
export interface FilingRule {
  rule: string;
  value: string;
  default: string;
  changed: boolean;
  text: string;
}

/** The rules bill filed colours by, each with its default. */
export function filingRules(
  got: { words: boolean; labelledShare: number; labelRuns: number },
  defaults: { words: boolean; labelledShare: number; labelRuns: number },
  word: (key: string) => string = (key) => key,
): FilingRule[] {
  const shown = (v: string) => (v === 'on' || v === 'off' ? word(v) : v);
  const rule = (name: string, value: string, d: string): FilingRule => ({
    rule: name,
    value,
    default: d,
    changed: value !== d,
    text: `${word(name)} ${shown(value)} (${word('default')} ${shown(d)})`,
  });
  return [
    rule(
      'label words',
      got.words ? 'on' : 'off',
      defaults.words ? 'on' : 'off',
    ),
    rule(
      'labelled share',
      `${got.labelledShare}%`,
      `${defaults.labelledShare}%`,
    ),
    rule('label runs', String(got.labelRuns), String(defaults.labelRuns)),
  ];
}

/** The filing rules as one line: "filing: label words on (default on); ...". */
export const filingText = (
  rules: readonly FilingRule[],
  word: (key: string) => string = (key) => key,
): string =>
  `${word('filing')}: ${rules.map((r) => `${r.text}${r.changed ? `, ${word('changed')}` : ''}`).join('; ')}`;
