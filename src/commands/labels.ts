// `labels`: the text on the sheet, grouped or one by one. `tags`: riser tags
// paired with their sizes.

import type { CommandInput } from '../cli/table.ts';
import { namesDuct } from '../drawing/ducts.ts';
import {
  LEGEND_CONFIDENCE,
  type LegendEntry,
  readsAsNote,
} from '../drawing/legend.ts';
import { findLevelTags, isDepthLabel, pairsOf } from '../drawing/levels.ts';
import {
  colorHex,
  type Label,
  type LabelSource,
  type Sheet,
} from '../drawing/model.ts';
import {
  numberedPoints,
  numberRows,
  sequence,
  type PointTag as Tag,
} from '../drawing/numbered.ts';
import { ambiguousLabel, sizeLabels, slopeOf } from '../drawing/sizes.ts';
import {
  findRisers,
  findTags,
  frameRound,
  frameSamples,
  RISER_WORDS,
  samplesOf,
  sizeInFrame,
  tagFrames,
} from '../drawing/tags.ts';
import { usage } from '../errors.ts';
import { countLine, listOutput, plural, type Row } from '../output/views.ts';
import {
  areaOf,
  inArea,
  inBox,
  legendConfidenceOf,
  legendOf,
  legendTests,
  list,
  NO_LAYER,
  openSheet,
  paperMm,
  parseBox,
  positiveInt,
  positiveNumber,
  round,
  save,
  seal,
  sourceDigest,
  str,
  wholeSheet,
} from './common.ts';

const SOURCES: readonly LabelSource[] = ['shx', 'text', 'note'];
const REEXPORT = 'Ask for a PDF re-exported with selectable text.';

/** Stroke-font labels whose PDF writer lost letters: partial words. */
const LOST_LETTERS =
  'Stroke-font text lost letters in this PDF on the selected page: the labels marked unreliable are partial words, and no legend row or count is named from them. Read those words on `drawing-axi render`.';

function fontStatus(sheet: Sheet): { text_status?: string } {
  const base = brokenMapStatus(sheet);
  if (!sheet.labels.some((l) => l.unreliable && l.source === 'shx'))
    return base;
  return {
    text_status: base.text_status
      ? `${base.text_status} ${LOST_LETTERS}`
      : LOST_LETTERS,
  };
}

function brokenMapStatus(sheet: Sheet): { text_status?: string } {
  const unreliable = sheet.labels.some(
    (l) => l.unreliable && l.source !== 'shx',
  );
  const readable = sheet.labels.some((l) => l.source === 'text');
  if (sheet.unreadableText && unreliable)
    return {
      text_status: `Some font text not readable in this PDF on the selected page, and text from a broken character map is unreliable. ${REEXPORT}`,
    };
  if (sheet.unreadableText)
    return {
      text_status: readable
        ? `Some font text not readable in this PDF on the selected page. ${REEXPORT}`
        : `Font text not readable in this PDF on the selected page. ${REEXPORT}`,
    };
  if (unreliable)
    return {
      text_status: `Font text from a broken character map is unreliable on the selected page. ${REEXPORT}`,
    };
  return {};
}

function matcher(
  pattern: string | undefined,
): ((text: string) => boolean) | null {
  if (pattern === undefined) return null;
  if (pattern.length > 200) throw usage('--match is at most 200 characters.');
  let re: RegExp;
  try {
    re = new RegExp(pattern, 'iu');
  } catch {
    throw usage(
      '--match is not a valid regular expression. Escape special characters such as ( ) [ ] . with a backslash.',
    );
  }
  return (text) => re.test(text);
}

/** The sources a plain listing reads: see pickLabels. */
function autoSources(labels: readonly Label[]): LabelSource[] {
  const counts = { shx: 0, text: 0, note: 0 };
  for (const l of labels) counts[l.source]++;
  return counts.shx + counts.note >= 20 ? ['shx', 'note'] : [...SOURCES];
}

/** The labels `legend` reads with no flags. */
function autoLabels(labels: readonly Label[]): Label[] {
  const sources = new Set(autoSources(labels));
  return labels.filter((l) => sources.has(l.source) && l.text !== '');
}

/** A --match pattern folded as `foldText` folds a label's text. */
const foldPattern = (pattern: string): string =>
  pattern
    .normalize('NFKC')
    .replace(FINALS, (c) => FINAL_FORMS[c] ?? c)
    .replace(
      /\\?[\u0027\u0022\u0060\u05F3\u05F4\u2018\u2019\u201C\u201D]/gu,
      '',
    );

/**
 * A --match pattern tested on labels' folded text, or null. Only a plain
 * pattern, or one folding changes, is folded: a wildcard such as . in an
 * expression could match across the space after a word's final letter once
 * it reads as the plain letter, and find what the pattern never meant.
 */
function foldedMatcher(pattern: string): ((text: string) => boolean) | null {
  const folded = foldPattern(pattern);
  if (literalOf(pattern) === null && folded === pattern) return null;
  try {
    const re = new RegExp(folded, 'iu');
    return (text) => re.test(foldText(text));
  } catch {
    return null;
  }
}

/** The text a --match pattern reads, when it uses no expression syntax. */
function literalOf(pattern: string): string | null {
  const plainText = pattern.replace(/\\([^\p{L}\p{N}\s])/gu, '');
  if (/[.*+?^${}()|[\]\\]/.test(plainText)) return null;
  return pattern.replace(/\\([^\p{L}\p{N}\s])/gu, '$1');
}

/** Whether some part of `text` is at most one edit from `part`. */
function nearPart(text: string, part: string): boolean {
  const t = [...text];
  const p = [...part];
  // Sellers' edit distance of `part` to any substring of `text`.
  let prev = new Array(p.length + 1).fill(0).map((_, j) => j);
  if ((prev[p.length] as number) <= 1) return true;
  for (const ch of t) {
    const cur = [0];
    for (let j = 1; j <= p.length; j++)
      cur[j] = Math.min(
        (prev[j] as number) + 1,
        (cur[j - 1] as number) + 1,
        (prev[j - 1] as number) + (p[j - 1] === ch ? 0 : 1),
      );
    if ((cur[p.length] as number) <= 1) return true;
    prev = cur;
  }
  return false;
}

function pickLabels(
  input: CommandInput,
  labels: readonly Label[],
  everySource = false,
  fold = false,
) {
  const sourceFlag = str(input.values, 'source');
  if (
    sourceFlag !== undefined &&
    sourceFlag !== 'all' &&
    !SOURCES.includes(sourceFlag as LabelSource)
  )
    throw usage('--source is one of: shx, text, note, all.');
  const counts = { shx: 0, text: 0, note: 0 };
  for (const l of labels) counts[l.source]++;
  // A CAD plot's own labels are its stroke-font text; font text on such a
  // sheet is mostly the background plan, so a plain listing leaves it out.
  // A search, a size count and the tags look everywhere: a real label may be
  // in either.
  const searching = everySource || str(input.values, 'match') !== undefined;
  const auto =
    !searching && counts.shx + counts.note >= 20
      ? ['shx', 'note']
      : [...SOURCES];
  const sources = new Set<string>(
    sourceFlag === undefined
      ? auto
      : sourceFlag === 'all'
        ? SOURCES
        : [sourceFlag],
  );
  const area = areaOf(input.values);
  const pattern = str(input.values, 'match');
  const test = matcher(pattern);
  // Folded, a label spelt another way matches too; one a letter away from
  // a plain pattern is listed as near, and not matched.
  const folded = fold && pattern !== undefined ? foldedMatcher(pattern) : null;
  const literal = fold && pattern !== undefined ? literalOf(pattern) : null;
  const nearText =
    literal !== null && [...withoutDigits(foldText(literal))].length >= NEAR_MIN
      ? withoutDigits(foldText(literal))
      : null;
  const byFold = new Set<Label>();
  const near: Label[] = [];
  const ambiguous: Label[] = [];
  const code = literal !== null && /^[\p{L}][\p{L}\p{N}_-]*$/u.test(literal);
  const picked = labels.filter((l) => {
    if (
      !sources.has(l.source) ||
      l.text === '' ||
      !inArea(area, (l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2)
    )
      return false;
    if (
      code &&
      ambiguousLabel(l.text) &&
      (test?.(l.text) || folded?.(l.text))
    ) {
      ambiguous.push(l);
      return false;
    }
    if (!test || test(l.text)) return true;
    if (folded?.(l.text)) {
      byFold.add(l);
      return true;
    }
    if (
      nearText !== null &&
      nearPart(withoutDigits(foldText(l.text)), nearText)
    )
      near.push(l);
    return false;
  });
  const left = SOURCES.filter((s) => !sources.has(s) && counts[s] > 0);
  return {
    picked,
    byFold,
    ambiguous,
    near,
    area,
    filtered: test !== null || !wholeSheet(area),
    hiddenNote:
      sourceFlag === undefined && left.length
        ? `${left.map((s) => `${counts[s]} ${s === 'text' ? 'font text' : s} labels`).join(' and ')} not shown; add --source all`
        : null,
  };
}

export function labels(input: CommandInput): string {
  if (list(input.values, 'count').length) return countLabels(input);
  if (input.values['same-item'] === true)
    throw usage(
      "--same-item confirms a --count variant as the same item; give it with --count '<text>|<variant>'.",
    );
  const { sheet, name } = openSheet(input);
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const { picked, byFold, ambiguous, near, filtered, hiddenNote } = pickLabels(
    input,
    sheet.labels,
    input.values.sizes === true,
    input.values.sizes !== true && input.values.exact !== true,
  );
  const fontTextStatus = fontStatus(sheet);
  const head: Row = { file: name, also: hiddenNote, ...fontTextStatus };
  // What folding the spelling added to a --match, and what it left near.
  const byText = (list: Iterable<Label>): Row[] => {
    const groups = new Map<string, { count: number; first: Label }>();
    for (const l of list) {
      const g = groups.get(l.text);
      if (g) g.count++;
      else groups.set(l.text, { count: 1, first: l });
    }
    return [...groups]
      .map(([text, g]) => ({
        text,
        count: g.count,
        at: `${Math.round((g.first.x0 + g.first.x1) / 2)},${Math.round((g.first.y0 + g.first.y1) / 2)}`,
      }))
      .sort(
        (a, b) =>
          b.count - a.count || String(a.text).localeCompare(String(b.text)),
      );
  };
  const uncertain = byText(ambiguous);
  const savedAmbiguous = uncertain.length ? { ambiguous: uncertain } : {};
  const variantRows = byText(byFold);
  const nearRows = byText(near);
  const cap = (rows: Row[]) => (full ? rows : rows.slice(0, NOTE_ROWS));
  const spellingHead: Row = {
    spelling: byFold.size
      ? `${plural(byFold.size, 'label')} ${byFold.size === 1 ? 'matches' : 'match'} only with ${byFold.size === 1 ? 'its' : 'their'} spelling folded (quote marks left out, a final letter form read as its letter): variants lists them. Add --exact to match as written`
      : null,
    variants_more:
      !full && variantRows.length > NOTE_ROWS
        ? `${variantRows.length - NOTE_ROWS} more spellings, use --full`
        : null,
    near_more:
      !full && nearRows.length > NOTE_ROWS
        ? `${nearRows.length - NOTE_ROWS} more near texts, use --full`
        : null,
  };
  const nearLine =
    (ambiguous.length
      ? `; ${plural(ambiguous.length, 'ambiguous label')} listed separately, use --exact to search as written`
      : '') +
    (near.length
      ? `; ${plural(near.length, 'near spelling')} not matched: widen --match to take one if it names the same item`
      : '');
  const spellingTables = [
    {
      key: 'ambiguous',
      rows: cap(uncertain),
      columns: ['text', 'count', 'at'],
    },
    {
      key: 'variants',
      rows: cap(variantRows),
      columns: ['text', 'count', 'at'],
    },
    { key: 'near', rows: cap(nearRows), columns: ['text', 'count', 'at'] },
  ];
  if (input.values.sizes === true) {
    // One row per way a size is written: with a system code, with a slope,
    // or alone. A size written alone belongs to a tag.
    const kinds = new Map<
      string,
      { code: string; size: string; slope: string; labels: number }
    >();
    for (const s of sizeLabels(picked)) {
      const slope = slopeOf(s.text);
      const key = `${s.code ?? ''}|${s.size}|${slope ?? ''}`;
      const e = kinds.get(key) ?? {
        code: s.code ?? '-',
        size: s.size,
        slope: slope ? `${slope}%` : '-',
        labels: 0,
      };
      e.labels++;
      kinds.set(key, e);
    }
    const rows: Row[] = [...kinds.values()].sort(
      (a, b) =>
        b.labels - a.labels ||
        a.size.localeCompare(b.size) ||
        a.code.localeCompare(b.code),
    );
    // A width by a height is a duct's size on a sheet that names a duct, in a
    // layer or a text; on any other it is an opening's, a tile's or a room's.
    const ductSizes = new Map<string, number>();
    if (
      sheet.layers.some((l) => namesDuct(l.name)) ||
      sheet.labels.some((l) => namesDuct(l.text))
    )
      for (const s of sizeLabels(picked, { rectangular: true }))
        if (s.rectangular === 'size')
          ductSizes.set(s.size, (ductSizes.get(s.size) ?? 0) + 1);
    const ductRows = [...ductSizes]
      .map(([size, labels]) => ({ size, labels }))
      .sort((a, b) => b.labels - a.labels || a.size.localeCompare(b.size));
    const ducts = ductRows.length
      ? {
          duct_sizes: `${ductRows
            .slice(0, 12)
            .map((r) => `${r.size} (${plural(r.labels, 'label')})`)
            .join(
              ', ',
            )}${ductRows.length > 12 ? `, and ${ductRows.length - 12} more` : ''}. Each sizes a run only in a group whose name or layer says duct`,
        }
      : {};
    const saved = save(input.io, str(input.values, 'save'), {
      file: name,
      ...fontTextStatus,
      sizes: rows,
      ...(ductRows.length ? { duct_sizes: ductRows } : {}),
    });
    return listOutput({
      key: 'sizes',
      summary: rows.length
        ? `${plural(rows.length, 'way')} a pipe size is written, in ${plural(
            rows.reduce((s, r) => s + (r.labels as number), 0),
            'label',
          )}`
        : '0 labels name a pipe size',
      head: { ...head, ...ducts, saved },
      rows: full ? rows : rows.slice(0, limit),
      columns: ['code', 'size', 'slope', 'labels'],
      full,
      narrower: 'drawing-axi labels <file.pdf> --sizes --region <x0,y0,x1,y1>',
      help: rows.length
        ? [
            'Run `drawing-axi measure <file.pdf> --group <name>=<layer>` to put sizes on runs',
            'Run `drawing-axi tags <file.pdf>` for sizes written inside riser tags',
          ]
        : ['Run `drawing-axi labels <file.pdf>` for every label'],
    });
  }
  if (input.values.each === true) {
    const rows: Row[] = [...picked]
      .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
      .map((l) => ({
        text: l.text,
        x: Math.round((l.x0 + l.x1) / 2),
        y: Math.round((l.y0 + l.y1) / 2),
        source: l.source,
        // The stored text, where decoding changed it. A broken font map is
        // named here instead, so the letters are not taken as what was stored.
        ...(full
          ? {
              stored: l.unreliable
                ? 'unreliable'
                : l.raw.trim() === l.text
                  ? null
                  : l.raw,
            }
          : {}),
      }));
    const saved = save(input.io, str(input.values, 'save'), {
      file: name,
      page: sheet.page,
      ...fontTextStatus,
      ...savedAmbiguous,
      labels: rows,
    });
    const shown = full ? rows : rows.slice(0, limit);
    return listOutput({
      key: 'labels',
      summary: rows.length
        ? `${countLine(shown.length, rows.length, 'label')}${filtered ? ' matching' : ''}, top of the sheet first${nearLine}`
        : `0 labels${filtered ? ' match' : ''}${nearLine}`,
      head: { ...head, ...spellingHead, saved },
      rows: shown,
      columns: full
        ? ['text', 'x', 'y', 'source', 'stored']
        : ['text', 'x', 'y', 'source'],
      tables: spellingTables,
      full,
      narrower: 'drawing-axi labels <file.pdf> --each --region <x0,y0,x1,y1>',
      help: rows.length
        ? [
            'Run `drawing-axi render <file.pdf> --region <x0,y0,x1,y1> --labels --out <file.png>` to see a label in its place',
          ]
        : [
            'Run `drawing-axi labels <file.pdf>` without filters for every label',
          ],
    });
  }
  const groups = new Map<string, { count: number; first: Label }>();
  for (const l of picked) {
    const g = groups.get(l.text);
    if (g) g.count++;
    else groups.set(l.text, { count: 1, first: l });
  }
  const rows: Row[] = [...groups]
    .map(([text, g]) => ({
      text,
      count: g.count,
      at: `${Math.round((g.first.x0 + g.first.x1) / 2)},${Math.round((g.first.y0 + g.first.y1) / 2)}`,
    }))
    .sort(
      (a, b) =>
        b.count - a.count || String(a.text).localeCompare(String(b.text)),
    );
  const saved = save(input.io, str(input.values, 'save'), {
    file: name,
    page: sheet.page,
    ...fontTextStatus,
    ...savedAmbiguous,
    labels: rows,
  });
  const shown = full ? rows : rows.slice(0, limit);
  return listOutput({
    key: 'labels',
    summary: rows.length
      ? `${countLine(shown.length, rows.length, 'different label')} from ${plural(picked.length, 'label')}${filtered ? ' matching' : ''}, most frequent first${nearLine}`
      : `0 labels${filtered ? ' match' : ''}${nearLine}`,
    head: { ...head, ...spellingHead, saved },
    rows: shown,
    columns: ['text', 'count', 'at'],
    tables: spellingTables,
    full,
    narrower: 'drawing-axi labels <file.pdf> --match <text>',
    help: rows.length
      ? [
          'Run `drawing-axi labels <file.pdf> --match <text> --each` for where each one is',
          'Run `drawing-axi labels <file.pdf> --sizes` for the pipe sizes the labels name',
        ]
      : ['Run `drawing-axi labels <file.pdf>` without filters for every label'],
  });
}

/** A legend caption's place and a label's middle this close, in points, are one label. */
const CAPTION_NEAR = 3;

/**
 * The legend `legend` and `summary` find on the whole sheet: the box round
 * its captions and samples, 10 points out, and its captions. Null when the
 * sheet has no legend lines, or a legend its score does not confirm, which
 * `summary` leaves no box out for either.
 */
export function sheetLegend(sheet: Sheet): {
  box: [number, number, number, number];
  captions: Array<{ text: string; x: number; y: number }>;
} | null {
  const entries = legendOf(sheet, autoLabels(sheet.labels), {
    region: null,
    exclude: [],
  });
  if (!entries.length || !legendConfidenceOf(sheet, entries).confirmed)
    return null;
  return {
    box: legendBox(entries),
    captions: entries.map((e) => ({
      text: countText(e.text),
      x: Math.round(e.x),
      y: Math.round(e.y),
    })),
  };
}

/** The box round legend lines and their samples, 10 points out. */
export function legendBox(
  entries: readonly LegendEntry[],
): [number, number, number, number] {
  return [
    Math.floor(Math.min(...entries.map((e) => e.x0)) - 10),
    Math.floor(Math.min(...entries.map((e) => e.y0)) - 10),
    Math.ceil(Math.max(...entries.map((e) => e.x1)) + 10),
    Math.ceil(Math.max(...entries.map((e) => e.y1)) + 10),
  ];
}

/** At most this many spellings and near texts are shown; --save keeps them all. */
const NOTE_ROWS = 20;
/** At most this many texts in one --count call, each at most this long. */
const MAX_COUNT_TEXTS = 50;
const MAX_COUNT_CHARS = 200;
/** Labels of one text this close on paper, in points (1 mm), are one place. */
const SAME_PLACE = 72 / 25.4;

/**
 * A label's text as --count compares it: NFC, without invisible format
 * characters such as a soft hyphen or a direction mark, spaces run together,
 * trimmed. Nothing else changes: case, dots and quotes stay.
 */
export const countText = (s: string): string =>
  s
    .normalize('NFC')
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Quote marks: ' " ` and the Hebrew geresh and gershayim, straight or curly. */
const QUOTES = /[\u0027\u0022\u0060\u05F3\u05F4\u2018\u2019\u201C\u201D]/gu;
/**
 * Final letter forms and the letter each is: Hebrew final kaf, mem, nun, pe
 * and tsadi, and Greek final sigma. NFKC already reads Arabic positional
 * forms as their letter.
 */
const FINAL_FORMS: Readonly<Record<string, string>> = {
  '\u05DA': '\u05DB',
  '\u05DD': '\u05DE',
  '\u05DF': '\u05E0',
  '\u05E3': '\u05E4',
  '\u05E5': '\u05E6',
  '\u03C2': '\u03C3',
};
const FINALS = /[\u05DA\u05DD\u05DF\u05E3\u05E5\u03C2]/gu;

/**
 * A label's text as --count and --match compare it unless --exact is given:
 * folded only in ways that never change a word, in any script. NFKC, lower
 * case, a final or positional letter form read as its letter, quote marks
 * (geresh and gershayim too) left out, spaces run together. A digit or a
 * letter is never folded: R1 and R2 are different items. Case is folded only
 * in a text with two letters in a row: a code of single letters, such as C
 * or c1, keeps its case, as tags of one letter can differ by it and a stray
 * letter is common on a sheet (give --count 'C|c' to count both).
 */
export const foldText = (s: string): string => {
  const t = countText(s).normalize('NFKC');
  return (/\p{L}{2}/u.test(t) ? t.toLowerCase() : t)
    .replace(FINALS, (c) => FINAL_FORMS[c] ?? c)
    .replace(QUOTES, '')
    .replace(/\s+/g, ' ')
    .trim();
};

/** A text without its digits, spaces run together. */
const withoutDigits = (s: string): string =>
  s
    .replace(/\p{N}+/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Whether two texts are at most one insertion, deletion or change apart. */
export function oneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const x = [...a];
  const y = [...b];
  if (Math.abs(x.length - y.length) > 1) return false;
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  if (x.length === y.length)
    return x.slice(i + 1).join('') === y.slice(i + 1).join('');
  return x.length > y.length
    ? x.slice(i + 1).join('') === y.slice(i).join('')
    : y.slice(i + 1).join('') === x.slice(i).join('');
}

/**
 * A text is near another one edit away only from this many characters,
 * digits aside: shorter codes are one edit from many others.
 */
const NEAR_MIN = 4;

/**
 * Which asked text a label counts for: the one whose compared text (folded,
 * or with --exact only trimmed) it equals. `near` gives, for a label that
 * counts for none, the text it equals once digits are dropped and case
 * aside, or is one edit from so: another spelling, listed and not counted.
 */
export function speller(texts: readonly string[][], fold: boolean) {
  const key = fold ? foldText : countText;
  const owner = new Map<string, number>();
  // Which of its text's variants a compared text is: the first it equals.
  const variantAt = new Map<string, number>();
  texts.forEach((variants, i) => {
    variants.forEach((v, j) => {
      const k = key(v);
      if (k && !owner.has(k)) {
        owner.set(k, i);
        variantAt.set(k, j);
      }
    });
  });
  const bare = [...owner]
    .map(([k, i]) => ({ i, k: withoutDigits(k).toLowerCase() }))
    .filter((b) => /\p{L}/u.test(b.k));
  const owns = (text: string): number | undefined => owner.get(key(text));
  const variant = (text: string): number => variantAt.get(key(text)) ?? 0;
  const near = (text: string): number | undefined => {
    const k = withoutDigits(key(text)).toLowerCase();
    if (!k) return undefined;
    for (const b of bare)
      if (k === b.k || ([...b.k].length >= NEAR_MIN && oneEdit(k, b.k)))
        return b.i;
    return undefined;
  };
  return { key, owner, owns, variant, near };
}

/**
 * A text's words, as --count compares a variant with its text: the pieces
 * between spaces and slashes, folded as --count folds a label and in lower
 * case, with everything but letters and digits left out (F.D. is fd). A
 * piece is a word when it holds a letter and two characters or more: a
 * number alone is a size or a place, and a letter alone a code.
 */
export function countWords(text: string): string[] {
  return foldText(text)
    .toLowerCase()
    .split(/[\s/]+/u)
    .map((w) => w.replace(/[^\p{L}\p{N}]+/gu, ''))
    .filter((w) => /\p{L}/u.test(w) && [...w].length >= 2);
}

/** A word's letters, digits left out, and its digits in turn. */
const lettersOf = (w: string): string => w.replace(/\p{N}+/gu, '');
const digitsOf = (w: string): string => w.replace(/[^\p{N}]+/gu, '');

/**
 * Two words are one when equal, or when both have four letters or more,
 * the same digits and one letter between them: a misspelling, never a
 * different number (XB3 and XB4 stay two words).
 */
const sameWord = (a: string, b: string): boolean =>
  a === b ||
  ([...lettersOf(a)].length >= NEAR_MIN &&
    [...lettersOf(b)].length >= NEAR_MIN &&
    digitsOf(a) === digitsOf(b) &&
    oneEdit(a, b));

/**
 * Whether a --count variant reads as another spelling of its text: the two
 * are equal with case, spaces and every mark but letters and digits left
 * out (FD and F.D., R1 and R-1, C and c), or they share a word. An
 * abbreviation or a name in another language shares none, and needs
 * --same-item when it is found on the sheet.
 */
export function sharesWord(text: string, variant: string): boolean {
  const bare = (s: string) =>
    foldText(s)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '');
  if (bare(text) !== '' && bare(text) === bare(variant)) return true;
  const theirs = countWords(variant);
  return countWords(text).some((a) => theirs.some((b) => sameWord(a, b)));
}

/** What a --count row counts, in the answer and the saved JSON. */
const COUNTED_EXACT =
  'labels whose whole text is the text or a variant, after trimming and NFC, invisible characters left out; one a place, two within 1 mm being one drawn twice; size is the pipe size written inside the closed outline round the label (a tag frame), when there is one';
const COUNTED_FOLDED =
  'labels whose whole text is the text or a variant, after trimming, NFKC and lower case (a code of single letters, such as C or c1, keeps its case), invisible characters and quote marks left out, a final letter form read as its letter; one a place, two within 1 mm being one drawn twice; size is the pipe size written inside the closed outline round the label (a tag frame), when there is one';

/**
 * --count '<text>[|<variant>...]': the labels that read a text exactly, one a
 * place, by the size written in their tag frame. The rows go to `bill
 * --counts`, which prices them per floor.
 */
function countLabels(input: CommandInput): string {
  for (const flag of ['each', 'sizes', 'match'] as const)
    if (input.values[flag] !== undefined)
      throw usage(
        `--count counts exact texts; leave out --${flag}, or run it in a call of its own.`,
      );
  const fold = input.values.exact !== true;
  const key = fold ? foldText : countText;
  const specs = list(input.values, 'count');
  if (specs.length > MAX_COUNT_TEXTS)
    throw usage(`Give at most ${MAX_COUNT_TEXTS} --count texts.`);
  const given = new Map<string, { i: number; text: string }>();
  const wanted = specs.map((spec, i) => {
    if (spec.length > MAX_COUNT_CHARS)
      throw usage(`A --count text is at most ${MAX_COUNT_CHARS} characters.`);
    const variants = [
      ...new Set(spec.split('|').map(countText).filter(Boolean)),
    ];
    if (!variants.length)
      throw usage(
        "--count takes a label's text, and any other spellings after |: --count 'FD|F.D.'.",
      );
    for (const v of variants) {
      const had = given.get(key(v));
      if (had && had.i !== i)
        throw usage(
          had.text === v
            ? `--count gives one text twice: ${v}. Give each text and variant once.`
            : `--count gives one text twice once its spelling is folded: ${had.text} and ${v}. Give them as one text with |, or add --exact to count each as written.`,
        );
      if (!had) given.set(key(v), { i, text: v });
    }
    return { text: variants[0] as string, variants };
  });
  const spell = speller(
    wanted.map((w) => w.variants),
    fold,
  );
  const { sheet, name } = openSheet(input);
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const fontTextStatus = fontStatus(sheet);
  const { picked, area } = pickLabels(input, sheet.labels, true);
  const frames = tagFrames(sheet);
  const sizeLabels = sheet.labels.filter((l) => l.text !== '');
  // A partial word or a wrong letter is never counted as a text, nor read
  // as a near spelling of one.
  const unreliable = picked.filter((l) => l.unreliable).length;
  // The legend box `legend` and `summary` find: a label in it is the
  // legend's sample, unless the legend reads it as a caption.
  const keepLegend = input.values['keep-legend'] === true;
  const found = keepLegend ? null : sheetLegend(sheet);
  const inLegend = (l: Label): boolean => {
    if (!found) return false;
    const x = (l.x0 + l.x1) / 2;
    const y = (l.y0 + l.y1) / 2;
    const [x0, y0, x1, y1] = found.box;
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const t = countText(l.text);
    return !found.captions.some(
      (c) => c.text === t && Math.hypot(c.x - x, c.y - y) <= CAPTION_NEAR,
    );
  };
  // Places of each text: labels of it within 1 mm are one drawn twice.
  const placesOf = (from: readonly Label[]) => {
    const places = wanted.map(
      () => [] as Array<{ x: number; y: number; size: string | null }>,
    );
    // Each spelling counted for a text, and the labels one edit from one.
    const spellings = wanted.map(() => new Map<string, number>());
    // The places each variant asked was read at, by the label first there.
    const byVariant = wanted.map((w) =>
      w.variants.map(() => [] as Array<[number, number]>),
    );
    const near = new Map<
      string,
      { i: number; text: string; places: Array<[number, number]> }
    >();
    const legendOut = wanted.map(() => 0);
    let twice = 0;
    for (const l of [...from].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)) {
      if (l.unreliable) continue;
      const x = (l.x0 + l.x1) / 2;
      const y = (l.y0 + l.y1) / 2;
      const i = spell.owns(l.text);
      if (inLegend(l)) {
        if (i !== undefined) legendOut[i] = (legendOut[i] ?? 0) + 1;
        continue;
      }
      if (i === undefined) {
        const j = spell.near(l.text);
        if (j === undefined) continue;
        const t = countText(l.text);
        const k = `${j}\u0000${t}`;
        const had = near.get(k);
        const at: [number, number] = [round(x, 1), round(y, 1)];
        if (had) had.places.push(at);
        else near.set(k, { i: j, text: t, places: [at] });
        continue;
      }
      const frame = frameRound(l, frames);
      const size = frame ? sizeInFrame(l, frame, sizeLabels) : null;
      const here = places[i] as Array<{
        x: number;
        y: number;
        size: string | null;
      }>;
      const same = here.find((p) => Math.hypot(p.x - x, p.y - y) <= SAME_PLACE);
      if (same) {
        twice++;
        same.size ??= size;
        continue;
      }
      here.push({ x, y, size });
      byVariant[i]?.[spell.variant(l.text)]?.push([round(x, 1), round(y, 1)]);
      const spelt = spellings[i] as Map<string, number>;
      const t = countText(l.text);
      spelt.set(t, (spelt.get(t) ?? 0) + 1);
    }
    return { places, spellings, byVariant, near, legendOut, twice };
  };
  const { places, spellings, byVariant, near, legendOut, twice } =
    placesOf(picked);
  // Each variant of a text given with |, with its own count and places. A
  // variant that shares no word with its text and is read at places of its
  // own may be another item: refused unless --same-item says it is not.
  const sameItem = input.values['same-item'] === true;
  const variantRows = wanted.flatMap((w, i) =>
    w.variants.length < 2
      ? []
      : w.variants.map((v, j) => {
          const at = byVariant[i]?.[j] ?? [];
          return {
            text: w.text,
            variant: v,
            count: at.length,
            shares_word: j === 0 || sharesWord(w.text, v),
            places: at,
          };
        }),
  );
  const unlike = variantRows.filter((r) => !r.shares_word && r.count > 0);
  const firstCount = (text: string): number =>
    variantRows.find((r) => r.text === text)?.count ?? 0;
  if (unlike.length && !sameItem)
    throw usage(
      `${unlike
        .map(
          (r) =>
            `'${r.variant}' shares no word with '${r.text}' (${plural(firstCount(r.text), 'place')}) and has its own ${plural(r.count, 'place')}`,
        )
        .join(
          '; ',
        )}: if it is a different item, count it with its own --count; if it is the same item written differently, such as an abbreviation or its name in another language, pass --same-item.`,
    );
  // With --region, the same texts on the rest of the sheet.
  const outside = area.region
    ? placesOf(
        pickLabels(
          { ...input, values: { ...input.values, region: undefined } },
          sheet.labels,
          true,
        ).picked,
      ).places.map((p, i) => p.length - (places[i]?.length ?? 0))
    : null;
  // A text whose labels are spelt otherwise than asked lists every spelling.
  const spellingRows: Row[] = wanted.flatMap((w, i) => {
    const spelt = [...(spellings[i] ?? new Map<string, number>())];
    if (!spelt.some(([t]) => !w.variants.includes(t))) return [];
    return spelt
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([spelling, count]) => ({ text: w.text, spelling, count }));
  });
  const nearRows: Row[] = [...near.values()]
    .sort((a, b) => a.i - b.i || b.places.length - a.places.length)
    .map((n) => ({
      text: wanted[n.i]?.text ?? '',
      near: n.text,
      count: n.places.length,
      at: `${Math.round(n.places[0]?.[0] ?? 0)},${Math.round(n.places[0]?.[1] ?? 0)}`,
      places: n.places,
    }));
  const counts = wanted.flatMap((w, i) => {
    const bySize = new Map<string, Array<{ x: number; y: number }>>();
    for (const p of places[i] ?? []) {
      const k = p.size ?? '';
      const list = bySize.get(k);
      if (list) list.push(p);
      else bySize.set(k, [p]);
    }
    // The texts this row counts: those asked, then any other spelling read.
    const read = [...(spellings[i]?.keys() ?? [])].filter(
      (t) => !w.variants.includes(t),
    );
    const variants = [...w.variants, ...read];
    if (!bySize.size)
      return [
        {
          text: w.text,
          variants,
          size: null,
          places: [],
          index: i,
          first: true,
        },
      ];
    return [...bySize]
      .sort(
        (a, b) =>
          (a[0] === '' ? 1 : 0) - (b[0] === '' ? 1 : 0) ||
          b[1].length - a[1].length ||
          a[0].localeCompare(b[0], undefined, { numeric: true }),
      )
      .map(([size, at], j) => ({
        text: w.text,
        variants,
        size: size || null,
        places: at,
        index: i,
        first: j === 0,
      }));
  });
  const rows: Row[] = counts.map((c) => ({
    text: c.text,
    size: c.size ?? '-',
    count: c.places.length,
    at: c.places[0]
      ? `${Math.round(c.places[0].x)},${Math.round(c.places[0].y)}`
      : '-',
  }));
  const counted = fold ? COUNTED_FOLDED : COUNTED_EXACT;
  const saved = save(
    input.io,
    str(input.values, 'save'),
    seal({
      file: name,
      page: sheet.page,
      ...fontTextStatus,
      counted,
      settings: {
        region: area.region,
        exclude: area.exclude,
        source: str(input.values, 'source') ?? 'all',
        spelling: fold ? 'folded' : 'exact',
        keep_legend: keepLegend,
        same_item: sameItem,
      },
      legend_box: found ? found.box : null,
      counts: counts.map((c) => ({
        text: c.text,
        variants: c.variants,
        size: c.size,
        count: c.places.length,
        places: c.places.map((p) => [
          Math.round(p.x * 10) / 10,
          Math.round(p.y * 10) / 10,
        ]),
        // The legend's samples left out, on the text's first row.
        left_out: c.first ? (legendOut[c.index] ?? 0) : 0,
        ...(outside && c.first
          ? { outside_region: outside[c.index] ?? 0 }
          : {}),
      })),
      ...(spellingRows.length ? { spellings: spellingRows } : {}),
      ...(variantRows.length
        ? {
            by_variant: variantRows.map((r) => ({
              text: r.text,
              variant: r.variant,
              count: r.count,
              shares_word: r.shares_word,
              places: r.places,
            })),
          }
        : {}),
      ...(nearRows.length ? { near: nearRows } : {}),
    }),
  );
  const total = counts.reduce((a, c) => a + c.places.length, 0);
  const none = wanted.filter((_, i) => !(places[i] ?? []).length);
  const sized = counts
    .filter((c) => c.size)
    .reduce((a, c) => a + c.places.length, 0);
  const otherwise = spellingRows
    .filter((r) => {
      const w = wanted.find((x) => x.text === r.text);
      return !w?.variants.includes(String(r.spelling));
    })
    .reduce((a, r) => a + Number(r.count), 0);
  const nearCount = nearRows.reduce((a, r) => a + Number(r.count), 0);
  const shown = full ? rows : rows.slice(0, limit);
  const cap = (list: Row[]) => (full ? list : list.slice(0, NOTE_ROWS));
  const legendN = legendOut.reduce((a, n) => a + n, 0);
  const more = outside
    ? wanted
        .map((w, i) => ({ text: w.text, n: outside[i] ?? 0 }))
        .filter((o) => o.n > 0)
    : [];
  return listOutput({
    key: 'counts',
    summary: `${plural(total, 'place')} of ${plural(wanted.length, 'text')} counted, in ${plural(rows.length, 'row')}${sized ? `, ${sized} sized by their tag frame` : ''}${otherwise ? `, ${otherwise} spelt another way` : ''}${twice ? `; ${plural(twice, 'label')} drawn twice at one place counted once` : ''}${nearCount ? `; ${plural(nearCount, 'near spelling')} not counted: add one with --count '<text>|<variant>' if it names the same item` : ''}`,
    head: {
      file: name,
      ...fontTextStatus,
      counted,
      legend_box:
        found && legendN
          ? `${found.box.join(',')}: ${plural(legendN, 'label')} in it left out as the legend's samples; add --keep-legend to count them`
          : keepLegend
            ? 'kept: --keep-legend counts labels in the legend box'
            : null,
      outside_region: more.length
        ? `${more.map((o) => `${o.text}: ${o.n} more outside the region`).join('; ')}. Run without --region to count the whole sheet, and use --exclude for a box to leave out`
        : null,
      not_found: none.length
        ? `${none.map((w) => w.text).join(', ')}: no label reads it${fold ? ', case, quote marks and final letter forms aside' : ' exactly'}, so its row is 0`
        : null,
      ...(unreliable
        ? {
            not_counted: `${plural(unreliable, 'label')} marked unreliable, not read for any text: see text_status`,
          }
        : {}),
      spelling: otherwise
        ? `${plural(otherwise, 'label')} spelt otherwise than asked, in case, quote marks or a final letter form, ${otherwise === 1 ? 'is' : 'are'} counted: variants lists every spelling with its count. Add --exact to count only the texts as written`
        : null,
      variants_more:
        !full && spellingRows.length > NOTE_ROWS
          ? `${spellingRows.length - NOTE_ROWS} more spellings, use --save or --full`
          : null,
      same_item: unlike.length
        ? `${unlike.map((r) => `'${r.variant}' (${plural(r.count, 'place')}) shares no word with '${r.text}'`).join('; ')}: counted with it, as --same-item confirms`
        : null,
      by_variant_more:
        !full && variantRows.length > NOTE_ROWS
          ? `${variantRows.length - NOTE_ROWS} more variants, use --save or --full`
          : null,
      near_more:
        !full && nearRows.length > NOTE_ROWS
          ? `${nearRows.length - NOTE_ROWS} more near texts, use --save or --full`
          : null,
      saved,
    },
    rows: shown,
    columns: ['text', 'size', 'count', 'at'],
    tables: [
      {
        key: 'variants',
        rows: cap(spellingRows),
        columns: ['text', 'spelling', 'count'],
      },
      {
        key: 'near',
        rows: cap(nearRows),
        columns: ['text', 'near', 'count', 'at'],
      },
      {
        key: 'by_variant',
        rows: cap(
          variantRows.map((r) => ({
            text: r.text,
            variant: r.variant,
            count: r.count,
            shares_word: r.shares_word ? 'yes' : 'no',
            at: r.places[0]
              ? `${Math.round(r.places[0][0])},${Math.round(r.places[0][1])}`
              : '-',
          })),
        ),
        columns: ['text', 'variant', 'count', 'shares_word', 'at'],
      },
    ],
    full,
    narrower:
      "drawing-axi labels <file.pdf> --count '<text>' --region <x0,y0,x1,y1>",
    help: [
      ...(none.length
        ? [
            "Run `drawing-axi labels <file.pdf> --match <text>` for how the sheet writes a text with 0, then add it as a variant: --count '<text>|<variant>'",
          ]
        : []),
      'Run `drawing-axi bill <summary.json>... --counts <floor>=<counts.json> --xlsx <file.xlsx>` to price each row per floor, the legend samples left out',
    ],
  });
}

/** What a tags row counts, in the answer and the saved JSON. */
const TAGGED =
  'tags: an identifier with a pipe size written under or over it, by series, size and the shape of the closed outline (frame) round both; a letter alone or a number with a sub-number counts only inside a frame it shares with its size. risers: one label holding a series, a pipe size and a direction word, by series and size; one drawn twice at a place counted once';

/** The direction words a riser label holds, from --risers, or none. */
export function riserWords(input: CommandInput): string[] {
  const flag = str(input.values, 'risers');
  if (flag === undefined) return [...RISER_WORDS];
  if (flag === 'none') return [];
  if (flag.length > 200) throw usage('--risers is at most 200 characters.');
  const words = [
    ...new Set(
      flag
        .split('|')
        .map((w) => w.trim())
        .filter(Boolean),
    ),
  ];
  if (!words.length)
    throw usage(
      "--risers takes the words that mark a riser, joined by |: --risers 'UP|DN'. Give none to count no risers.",
    );
  return words;
}

/** A frame's shape as written in a row: none for a tag with no frame. */
const frameName = (t: Tag): string => t.frame?.shape ?? 'none';

export function tags(input: CommandInput): string {
  const words = riserWords(input);
  const { sheet, name, doc, sheetKey } = openSheet(input);
  const keyFlag = str(input.values, 'key');
  const keyBox = keyFlag === undefined ? null : parseBox(keyFlag, 'key');
  if (keyFlag)
    input = {
      ...input,
      values: {
        ...input.values,
        exclude: [...list(input.values, 'exclude'), keyFlag],
      },
    };
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const fontTextStatus = fontStatus(sheet);
  const { picked, area } = pickLabels(input, sheet.labels, true);
  // By default an id pairs with a size only in one tag frame, or beside its
  // frame on the sheet's own layer; --loose pairs any id and size stacked.
  // A referenced plan's frames count: its tags come with it.
  const loose = input.values.loose === true;
  const frames = tagFrames(sheet, { xrefs: true });
  // Match the id, while keeping nearby size evidence in the same area
  // and source. The size text need not match the id's expression.
  const selected =
    input.values.match === undefined ? undefined : new Set(picked);
  const context = selected
    ? pickLabels(
        { ...input, values: { ...input.values, match: undefined } },
        sheet.labels,
        true,
      ).picked
    : picked;
  const min = positiveInt(input.values, 'id-series-min', 3, 1000);
  const reach = positiveNumber(input.values, 'reach', 5, 100);
  const {
    tags: found,
    sized,
    active,
    extra,
  } = numberedPoints(sheet, context, frames, {
    selected,
    loose,
    min,
    reach: paperMm(reach),
    match: input.values.match !== undefined,
  });
  const missing = [...active].flatMap((series) => {
    const seq = sequence(
      (extra.ids ?? []).filter((r) => r.series === series).map((r) => r.number),
    );
    return seq.missing.length
      ? [`${series} ${seq.missing.join(', ')} (look)`]
      : [];
  });
  const report = {
    ...(missing.length ? { missing: missing.join('; ') } : {}),
    ...(extra.ambiguous_ids ? { ambiguous_ids: extra.ambiguous_ids } : {}),
  };
  const unframed = loose
    ? 0
    : findTags(context, frames, { loose: true, selected }).length -
      sized.length;
  const unframedNote = unframed
    ? `${plural(unframed, 'id and size pair')} stacked one line apart left out: no tag frame holds both, and the id has no frame of its own on a layer the sheet's office drew (a number in a circle on an architect's or a referenced layer is a room, grid line or stair). Run with --loose to count them as tags`
    : null;
  const unclear: Label[] = [];
  const risers = findRisers(picked, words, unclear);
  const firstUnclear = unclear[0];
  const unclearLine = firstUnclear
    ? `${plural(unclear.length, 'label')} with a direction word and two size pieces, as right-to-left text can split one size, not counted as risers, first at ${Math.round((firstUnclear.x0 + firstUnclear.x1) / 2)},${Math.round((firstUnclear.y0 + firstUnclear.y1) / 2)}: render that place and read the size, never guess it`
    : null;
  // The legend's frame samples are read from the whole sheet: the legend may
  // lie outside the region asked for.
  const samples = frameSamples(
    sheet,
    sheet.labels.filter((l) => l.text !== ''),
    keyBox ? [keyBox.x0, keyBox.y0, keyBox.x1, keyBox.y1] : null,
  );
  // Level tags and depth labels look like tags with a number, and are not:
  // they give heights. Said, so they are never counted as fixtures.
  const levelTags = findLevelTags(picked);
  const pairs = pairsOf(levelTags);
  const depths = picked.filter((l) => isDepthLabel(l.text)).length;
  const heights = {
    level_tags: levelTags.length
      ? `${plural(levelTags.length, 'level tag')} (T.L./I.L.${pairs ? `, ${pairs} of them pairs` : ''}): pipe levels at a point, not fixtures, manholes or drains`
      : null,
    depth_labels: depths
      ? `${plural(depths, 'depth label')} (H=): each names a chamber or a pit. Run \`drawing-axi symbols <file.pdf> --by style\` for the outlines they name`
      : null,
  };
  const places = found.map((t) => ({
    tag: t.id,
    series: t.series,
    size: t.size,
    frame: frameName(t),
    x: Math.round(t.x),
    y: Math.round(t.y),
  }));
  const riserPlaces = risers.map((r) => ({
    text: r.text,
    series: r.series,
    size: r.size,
    direction: r.direction,
    x: Math.round(r.x),
    y: Math.round(r.y),
  }));
  const settings = {
    ...(keyBox ? { key: keyBox } : {}),
    region: area.region,
    exclude: area.exclude,
    source: str(input.values, 'source') ?? 'all',
    risers: words.length ? words.join('|') : 'none',
    loose,
    ...(active.size ? { id_series_min: min, reach_mm: reach } : {}),
  };
  const help =
    found.length || risers.length
      ? [
          'Run `drawing-axi tags <file.pdf> --each` for where each tag is',
          'Run `drawing-axi bill <summary.json>... --counts <floor>=<tags.json> --xlsx <file.xlsx>` to price each series and size per floor, times its storeys',
        ]
      : [
          'Run `drawing-axi labels <file.pdf> --sizes` for the sizes the sheet names in other ways',
        ];
  if (input.values.each === true) {
    const rows: Row[] = [
      ...found
        .map((t) => ({
          tag: t.id,
          size: t.size,
          frame: frameName(t),
          x: Math.round(t.x),
          y: Math.round(t.y),
        }))
        .sort((a, b) =>
          a.tag.localeCompare(b.tag, undefined, { numeric: true }),
        ),
      ...risers.map((r) => ({
        tag: r.text,
        size: r.size,
        frame: 'riser label',
        x: Math.round(r.x),
        y: Math.round(r.y),
      })),
    ];
    const saved = save(input.io, str(input.values, 'save'), {
      file: name,
      ...fontTextStatus,
      source_sha256: sourceDigest(doc.buf),
      page: sheet.page,
      ...extra,
      tags: places,
      risers: riserPlaces,
    });
    const shown = full ? rows : rows.slice(0, limit);
    return listOutput({
      key: 'tags',
      summary: rows.length
        ? `${countLine(shown.length, rows.length, 'tag')}${active.size ? '' : ' with a size'}${risers.length ? `, ${plural(risers.length, 'riser label')} among them` : ''}`
        : '0 tags with a size',
      head: {
        file: name,
        ...fontTextStatus,
        ...heights,
        ...report,
        left_out: unframedNote,
        risers_unclear: unclearLine,
        saved,
      },
      rows: shown,
      columns: ['tag', 'size', 'frame', 'x', 'y'],
      full,
      narrower: 'drawing-axi tags <file.pdf> --each --region <x0,y0,x1,y1>',
      help,
    });
  }
  const groups = new Map<
    string,
    { series: string; size: string | null; frame: string; tags: Tag[] }
  >();
  for (const t of found) {
    const key = `${t.series}|${t.size}|${frameName(t)}`;
    const g = groups.get(key);
    if (g) g.tags.push(t);
    else
      groups.set(key, {
        series: t.series,
        size: t.size,
        frame: frameName(t),
        tags: [t],
      });
  }
  // The legend line of each frame: the sample of the same shape and about
  // the same size, by its caption.
  const conflicts = new Set<string>();
  const unmatched = new Set<string>();
  const legendOfGroup = (g: { frame: string; tags: Tag[] }): string | null => {
    const framed = g.tags.map((t) => t.frame).filter((f) => f !== null);
    const f = framed[Math.floor(framed.length / 2)];
    if (!f) return null;
    const candidates = samplesOf(f, samples);
    const captions = [
      ...new Set(
        samples.filter((s) => s.shape === f.shape).map((s) => s.caption),
      ),
    ];
    if (!candidates.length) captions.length = 0;
    if (captions.length > 1) conflicts.add(g.frame);
    else if (!captions.length) unmatched.add(g.frame);
    return captions.length === 1 ? (captions[0] ?? null) : null;
  };
  const numberText = (points: Tag[]) => {
    const { numbers, missing } = sequence(
      numberRows(points).map((t) => t.number),
    );
    return numbers.length < 2
      ? numbers.join('')
      : `${numbers[0]}-${numbers.at(-1)}${missing.length ? `, no ${missing.join(', ')}` : ''}`;
  };
  const tagRows = [...groups.values()]
    .map((g) => ({
      series: g.series,
      size: g.size,
      frame: g.frame,
      count: g.tags.length,
      ...(active.size ? { numbers: numberText(g.tags) } : {}),
      legend: legendOfGroup(g),
      tags: g.tags
        .map((t) => t.id)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .join(' '),
    }))
    .sort(
      (a, b) =>
        a.series.localeCompare(b.series) ||
        (a.size ?? '').localeCompare(b.size ?? '', undefined, {
          numeric: true,
        }) ||
        a.frame.localeCompare(b.frame),
    );
  const riserGroups = new Map<
    string,
    { series: string; size: string; directions: string[] }
  >();
  for (const r of risers) {
    const key = `${r.series}|${r.size}`;
    const g = riserGroups.get(key);
    if (g) g.directions.push(r.direction);
    else
      riserGroups.set(key, {
        series: r.series,
        size: r.size,
        directions: [r.direction],
      });
  }
  const riserRows = [...riserGroups.values()]
    .map((g) => ({
      series: g.series,
      size: g.size,
      frame: 'riser label',
      count: g.directions.length,
      ...(active.size ? { numbers: '' } : {}),
      legend: null,
      tags: g.directions.join(' '),
    }))
    .sort(
      (a, b) =>
        a.series.localeCompare(b.series) ||
        a.size.localeCompare(b.size, undefined, { numeric: true }),
    );
  const rows: Row[] = [...tagRows, ...riserRows];
  const saved = save(
    input.io,
    str(input.values, 'save'),
    seal({
      file: name,
      page: sheet.page,
      ...fontTextStatus,
      sheet_key: sheetKey,
      counted: active.size
        ? `Numbered points with or without a size. ${TAGGED}`
        : TAGGED,
      settings,
      legend_samples: samples.map((s) => ({
        shape: s.shape,
        caption: s.caption,
        at: `${Math.round(s.x)},${Math.round(s.y)}`,
      })),
      ...extra,
      tags: tagRows,
      places,
      risers: riserRows.map(({ frame: _, legend: __, ...r }) => r),
      riser_places: riserPlaces,
    }),
  );
  const framedN = found.filter((t) => t.frame).length;
  const noLegend = [...unmatched];
  const shown = full ? rows : rows.slice(0, limit);
  return listOutput({
    key: 'tags',
    summary: rows.length
      ? `${plural(found.length, 'tag')}${active.size ? '' : ' with a size'}${framedN ? `, ${framedN} of them in a frame` : ''}${risers.length ? `, and ${plural(risers.length, 'riser label')}` : ''}, in ${countLine(shown.length, rows.length, 'row')} by series, size and frame`
      : '0 tags with a size: the sheet marks no identifier with a size beside it, and no label names a riser with a size and a direction',
    head: {
      file: name,
      ...fontTextStatus,
      ...heights,
      ...report,
      left_out: unframedNote,
      legend_samples: samples.length
        ? samples
            .map((s) => `${s.shape}: ${s.caption}`)
            .filter((v, i, all) => all.indexOf(v) === i)
            .join('; ')
        : null,
      ...(conflicts.size
        ? {
            ambiguous_legend: `Several captions for ${[...conflicts].join(', ')}. The outline alone cannot name these tags.`,
          }
        : {}),
      no_legend: noLegend.length
        ? `no legend sample of a ${noLegend.join(', ')} frame of that size beside a caption: read the legend for what these tags are, never guess`
        : null,
      risers: words.length ? null : 'not counted: --risers none',
      risers_unclear: unclearLine,
      saved,
    },
    rows: shown,
    columns: [
      'series',
      'size',
      'frame',
      'count',
      'legend',
      ...(active.size ? ['numbers'] : []),
      ...(full ? ['tags'] : []),
    ],
    full,
    narrower: 'drawing-axi tags <file.pdf> --region <x0,y0,x1,y1>',
    help,
  });
}

/**
 * The measure hint. When a sample's layer is drawn in more than one colour,
 * the group names that sample's colour, so the other colour is not measured
 * with it.
 */
function measureHint(sheet: Sheet, entries: readonly LegendEntry[]): string {
  const colours = new Map<number, Set<number>>();
  for (const stroke of sheet.strokes) {
    let set = colours.get(stroke.layer);
    if (!set) {
      set = new Set();
      colours.set(stroke.layer, set);
    }
    set.add(stroke.color);
  }
  const qualified: string[] = [];
  for (const entry of entries) {
    if ((colours.get(entry.layer)?.size ?? 0) < 2) continue;
    const name = sheet.layers[entry.layer]?.name ?? NO_LAYER;
    const spec = `${name}@${colorHex(entry.color)}`;
    if (!qualified.includes(spec)) qualified.push(spec);
  }
  if (!qualified.length)
    return 'Run `drawing-axi measure <file.pdf> --group <name>=<layer> --group <name>=<layer> --exclude <box>` with these layers, one group per system and the box left out';
  const listed = qualified.slice(0, 8).join(', ');
  return `Run \`drawing-axi measure <file.pdf> --group <name>=<layer>@#rrggbb --exclude <box>\` and name the sample colour where a layer holds more than one: ${listed}`;
}

/**
 * Rows the legend would have, were its unreliable captions trusted: their
 * sample's layer and the caption's place, never the caption's text, so the
 * name can be read on a render.
 */
export function unreadRows(
  sheet: Sheet,
  picked: Label[],
  area: ReturnType<typeof pickLabels>['area'],
  entries: LegendEntry[],
  levelCaptions: boolean,
): string | null {
  const doubtful = picked.filter((l) => l.unreliable);
  if (!doubtful.length) return null;
  const trusted = picked.map((l) =>
    l.unreliable ? { ...l, unreliable: false } : l,
  );
  const extra = legendOf(sheet, trusted, area, true, levelCaptions).filter(
    (e) =>
      !entries.some((k) => k.x === e.x && k.y === e.y) &&
      doubtful.some(
        (l) =>
          l.text === e.text &&
          e.x >= l.x0 &&
          e.x <= l.x1 &&
          e.y >= l.y0 &&
          e.y <= l.y1,
      ),
  );
  if (!extra.length) return null;
  const places = extra
    .map(
      (e) =>
        `${sheet.layers[e.layer]?.name ?? NO_LAYER} at ${Math.round(e.x)},${Math.round(e.y)}`,
    )
    .join('; ');
  return `${plural(extra.length, 'row')} whose caption is marked unreliable, not named: ${places}. Read each name on \`drawing-axi render <file.pdf> --region <x0,y0,x1,y1>\`, then measure its layer with --group <name>=<layer>`;
}

/**
 * Rows whose caption is marked unreliable, named by the whole line under or
 * over it instead: their layer, the caption's place and where the name was
 * read.
 */
function namedByLine(sheet: Sheet, entries: LegendEntry[]): string | null {
  const named = entries.filter((e) => e.line);
  if (!named.length) return null;
  const places = named
    .map((e) => {
      const [x0, y0, x1, y1] = e.line as [number, number, number, number];
      return `${sheet.layers[e.layer]?.name ?? NO_LAYER} at ${Math.round(e.x)},${Math.round(e.y)} from the line at ${Math.round((x0 + x1) / 2)},${Math.round((y0 + y1) / 2)}`;
    })
    .join('; ');
  return `${plural(named.length, 'row')} whose caption is marked unreliable, named by the whole line the legend writes under or over each: ${places}. \`drawing-axi legend <file.pdf> --level-captions\` leaves them unnamed`;
}

/**
 * The legend `legend` reads with these flags: the rows that pass a legend's
 * tests, or over the whole sheet, when none does, the rows they passed
 * over (`passedOver`).
 */
function legendRead(input: CommandInput, sheet: Sheet) {
  const { picked, area } = pickLabels(input, sheet.labels);
  const levelCaptions = input.values['level-captions'] === true;
  const tested = legendOf(sheet, picked, area, true, levelCaptions);
  // Over the whole sheet, when no row passes the tests of a legend's, the
  // rows they passed over are listed as a legend not confirmed, with the
  // tests they fail: they are no key, and whoever reads the answer sees
  // what is set aside rather than nothing.
  const passedOver =
    !tested.length && wholeSheet(area)
      ? legendOf(sheet, picked, area, false, levelCaptions)
      : [];
  return {
    picked,
    area,
    levelCaptions,
    tested,
    passedOver,
    entries: tested.length ? tested : passedOver,
  };
}

/**
 * The legend rows `legend` lists with these flags, each with its sample's
 * box: summary reads a system's sample style from them.
 */
export const legendEntries = (
  input: CommandInput,
  sheet: Sheet,
): LegendEntry[] => legendRead(input, sheet).entries;

/** Two boxes share some of the sheet. */
const meet = (
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
): boolean => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/**
 * The rows of the sheet's own legend, found over the whole sheet, that a box
 * the caller drew round it (`region`) leaves out: those whose sample, in its
 * layer and colour, is in no row read inside the box. A legend its score does
 * not confirm counts only when the box holds one of its rows: the caller
 * then says that it is the legend.
 */
export function legendRowsLeftOut(
  input: CommandInput,
  sheet: Sheet,
  region: string,
): LegendEntry[] {
  const { region: _, ...values } = input.values;
  const whole = legendRead({ ...input, values }, sheet).tested;
  if (!whole.length) return [];
  const { entries: given, area } = legendRead(
    { ...input, values: { ...values, region } },
    sheet,
  );
  const sampleOf = (e: LegendEntry) =>
    e.sample ?? ([e.x0, e.y0, e.x1, e.y1] as const);
  const left = whole.filter(
    (e) =>
      !given.some(
        (g) =>
          g.layer === e.layer &&
          g.color === e.color &&
          meet(sampleOf(g), sampleOf(e)),
      ),
  );
  if (
    left.length === whole.length &&
    !legendConfidenceOf(sheet, whole).confirmed
  )
    return [];

  const box = area.region;
  if (box) {
    const bounds = [box.x0, box.y0, box.x1, box.y1] as const;
    const clipsRow = whole.some(
      (row) =>
        meet(bounds, [row.x0, row.y0, row.x1, row.y1]) &&
        !(inBox(box, row.x0, row.y0) && inBox(box, row.x1, row.y1)),
    );
    if (
      clipsRow ||
      left.some((row) => given.some((g) => g.color === row.color))
    )
      throw usage(
        'The --legend box clips a legend row or leaves out a row sharing a colour in the box. Give a box around all its samples and captions.',
      );
  }
  return left;
}

export function legend(input: CommandInput): string {
  const { sheet, name } = openSheet(input);
  const limit = positiveInt(input.values, 'limit', 40);
  const full = input.values.full === true;
  const fontTextStatus = fontStatus(sheet);
  const { picked, area, levelCaptions, tested, passedOver, entries } =
    legendRead(input, sheet);
  const unread = unreadRows(sheet, picked, area, tested, levelCaptions);
  const byLine = namedByLine(sheet, entries);
  const rows: Row[] = entries.map((e) => ({
    text: e.text,
    layer: sheet.layers[e.layer]?.name ?? NO_LAYER,
    color: colorHex(e.color),
    at: `${Math.round(e.x)},${Math.round(e.y)}`,
    ...(e.scopeCaption ? { scope_caption: e.scopeCaption } : {}),
  }));
  // The box round the captions and their samples: what a takeoff leaves out.
  const box = entries.length ? legendBox(entries).join(',') : null;
  // A legend found over the whole sheet is scored; one read in a box the
  // caller drew is the caller's. A doubtful legend is listed, not trusted.
  const confidence = passedOver.length
    ? {
        score: 0,
        confirmed: false,
        doubts: [failedTests(sheet, passedOver)],
      }
    : entries.length && wholeSheet(area)
      ? legendConfidenceOf(sheet, entries)
      : null;
  const doubtful = confidence !== null && !confidence.confirmed;
  const verdict = confidence
    ? {
        confirmed: confidence.confirmed,
        confidence: confidence.score,
        ...(doubtful ? { doubts: confidence.doubts } : {}),
      }
    : {};
  const saved = save(input.io, str(input.values, 'save'), {
    file: name,
    ...fontTextStatus,
    box,
    ...verdict,
    ...(unread ? { unread } : {}),
    ...(byLine ? { named_by_line: byLine } : {}),
    legend: rows,
  });
  const shown = full ? rows : rows.slice(0, limit);
  return listOutput({
    key: 'legend',
    summary: doubtful
      ? `legend not confirmed: ${countLine(shown.length, rows.length, 'line')} beside short lines, confidence ${confidence.score} under ${LEGEND_CONFIDENCE}${confidence.doubts.length ? ` (${confidence.doubts.join('; ')})` : ''}. They may be notes, tags or plan lines, not a key to the systems`
      : rows.length
        ? `${countLine(shown.length, rows.length, 'legend line')} paired with the layer its sample is drawn on`
        : unread
          ? '0 legend lines found: every caption beside a sample line is marked unreliable'
          : '0 legend lines found: no caption has a sample line beside it',
    head: {
      file: name,
      ...fontTextStatus,
      box,
      ...(doubtful ? { confirmed: 'no' } : {}),
      ...(unread ? { unread } : {}),
      ...(byLine ? { named_by_line: byLine } : {}),
      saved,
    },
    rows: shown,
    columns: ['text', 'layer', 'color', 'at'],
    full,
    narrower: 'drawing-axi legend <file.pdf> --region <x0,y0,x1,y1>',
    help: doubtful
      ? [
          'Run `drawing-axi render <file.pdf> --region <box> --out legend.png` to see whether the box holds the legend',
          'Run `drawing-axi summary <file.pdf> --legend <x0,y0,x1,y1>` with the box round the real legend, once a picture shows it',
          'Run `drawing-axi layers <file.pdf>` to tell systems apart by layer name and colour',
        ]
      : rows.length
        ? [
            measureHint(sheet, entries),
            'Run `drawing-axi layers <file.pdf>` for layers the legend does not name',
          ]
        : [
            'Run `drawing-axi labels <file.pdf> --match <legend word> --each` to find the legend, then `drawing-axi legend <file.pdf> --region <x0,y0,x1,y1>` round it',
            'Run `drawing-axi layers <file.pdf>` to tell systems apart by layer name and colour',
          ],
  });
}

/**
 * Which tests of a legend row the rows passed over fail, as a doubt: a
 * sample on a layer of a referenced file, a caption that reads as a note,
 * and otherwise a sample joined to other ink of its layer or a caption that
 * is a line of a paragraph.
 */
function failedTests(sheet: Sheet, entries: readonly LegendEntry[]): string {
  const tests = legendTests(sheet);
  let background = 0;
  let notes = 0;
  for (const e of entries)
    if (tests.background?.(e.layer)) background++;
    else if (readsAsNote(e.text, tests.maxWords ?? Infinity)) notes++;
  const joined = entries.length - background - notes;
  const parts = [
    background ? `${background} on layers of referenced files` : null,
    notes ? `${plural(notes, 'caption')} written as a note` : null,
    joined
      ? `${joined} with a sample joined to other ink of its layer, or a caption in a paragraph`
      : null,
  ].filter((p) => p !== null);
  return `no line passes the tests of a legend row: ${parts.join(', ')}`;
}
