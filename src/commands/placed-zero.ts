// The floors where the summaries place none of a counted legend symbol, for
// bill's answer (`placed_zero`), so the answer states such a floor as 0
// placed and not as unknown. Read only from each saved summary's own
// legend_placed, legend, legend_samples and sheet_floors; nothing of any one
// office is built in. The rules:
// - a legend symbol is placed where the plan draws its sample's shape and
//   size in the sample's colour. A floor places none of it when every sheet
//   of the floor that writes its caption places 0 of every sample beside the
//   caption. The same shape and size drawn in another colour (summary's
//   `others`) is not the sample's: the zero is listed, with those marks
//   counted and the first of them named, as a question for the owner
//   [universal: a legend's colour is part of what it means]. The same shape
//   and size in the sample's own colour on another layer, as a key drawn on
//   a layer of its own, leaves the zero in doubt: it is not listed, unless
//   summary keys those marks to another caption's sample;
// - a caption that is no symbol's is not listed [default, each from the
//   sheet's own reading]:
//   - a pipe row's: the caption is the text of a row of the sheet's line
//     legend, whose sample is a run of pipe, as a legend writes a system's
//     name or code in a box beside its line; or it opens with the legend's
//     word for pipe (bill's --pipe-words, by default the words most of the
//     legend's rows share), as a row whose line pattern was read as shapes;
//   - a title's: the caption is the sheet's title as summary read it, or is
//     written only in title-block words (TITLE_BLOCK_WORDS, English and
//     Hebrew; `bill --not-symbol title=<word>` adds an office's own), as a title block's
//     discipline cell beside the legend is; or it carries a firm's legal
//     form (FIRM_WORDS: Ltd, Inc, LLC, GmbH, בע"מ), as the designer's name
//     in the title block does [universal: no symbol is a company];
//   - a view's: the caption opens with a view word (VIEW_WORDS, English and
//     Hebrew; `bill --not-symbol view=<word>` adds an office's own), as a section or
//     detail mark's caption does;
//   - a tint's: every sample under the caption is drawn in a colour too pale
//     to show on paper (a zone's shading or a mask under a tag);
//   - the background's: the sample is on a layer of a referenced file (its
//     name holds a bar), which summary never counts on the plan, so its 0 is
//     no count.
// A floor whose sheets draw no such sample has nothing to say.

import { SAMPLE_SIZE_SHARE } from '../drawing/key.ts';
import { isPale } from '../drawing/model.ts';
import { wordsOf as pipeWordsOf } from './filing.ts';

type Json = Record<string, unknown>;

/**
 * Words a title block writes in its cells, in English and Hebrew [default]:
 * a legend sample whose caption is written only in these is the title
 * block's (PLUMBING, DRAWING TITLE, SHEET), not a symbol's. None names a
 * fitting. `bill --not-symbol title=<word>` adds an office's own.
 */
export const TITLE_BLOCK_WORDS: Record<string, readonly string[]> = {
  en: [
    'plumbing',
    'sanitary',
    'drawing',
    'drawings',
    'sheet',
    'title',
    'discipline',
    'project',
    'client',
    'owner',
    'scale',
    'date',
    'revision',
    'rev',
    'drawn',
    'checked',
    'approved',
    'designed',
    'legend',
    'notes',
    'plan',
    'plans',
    'layout',
    'architecture',
    'architectural',
    'structural',
    'electrical',
    'mechanical',
    'general',
  ],
  he: [
    'אינסטלציה',
    'סניטרית',
    'שרטוט',
    'גיליון',
    'גליון',
    'תכנית',
    'תוכנית',
    'פרויקט',
    'מזמין',
    'קנה',
    'מידה',
    'קנ"מ',
    'תאריך',
    'מהדורה',
    'עדכון',
    'שרטט',
    'תכנן',
    'בדק',
    'אישר',
    'מקרא',
    'הערות',
    'אדריכלות',
    'קונסטרוקציה',
    'חשמל',
    'כללי',
  ],
};

/**
 * A firm's legal form, in English, German and Hebrew [universal]: a caption
 * carrying one names the designer or the client in the title block, never a
 * symbol.
 */
export const FIRM_WORDS: readonly string[] = [
  'ltd',
  'inc',
  'llc',
  'gmbh',
  'plc',
  'בע"מ',
  'בעמ',
];

/**
 * Words a view's caption opens with, in English and Hebrew [default]: a
 * legend sample whose caption starts with one (SECTION A-A, DETAIL 3) is a
 * section or detail mark, not a symbol. `bill --not-symbol view=<word>` adds an
 * office's own.
 */
export const VIEW_WORDS: Record<string, readonly string[]> = {
  en: ['section', 'detail', 'elevation', 'view'],
  he: ['חתך', 'פרט', 'מבט', 'חזית'],
};

const wordSet = (
  words: Record<string, readonly string[]>,
  extra: readonly string[],
): Set<string> =>
  new Set(
    [...Object.values(words).flat(), ...extra].map((w) =>
      w.trim().toLowerCase(),
    ),
  );

/** The words that make a caption no symbol's, the defaults and the office's own. */
export interface CaptionWords {
  title: ReadonlySet<string>;
  view: ReadonlySet<string>;
  /** The legend's words for pipe (bill's --pipe-words), as filing.ts writes words. */
  pipe: ReadonlySet<string>;
}

/** The defaults, with the office's own (--not-symbol) and the legend's pipe words. */
export function captionWords(
  title: readonly string[] = [],
  view: readonly string[] = [],
  pipe: ReadonlySet<string> = new Set(),
): CaptionWords {
  return {
    title: wordSet(TITLE_BLOCK_WORDS, title),
    view: wordSet(VIEW_WORDS, view),
    pipe,
  };
}

/** Text compared as written: spaces run together, case set aside. */
const norm = (text: string): string =>
  text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

/** The words of a caption: letters, with a Hebrew abbreviation's quote mark. */
const wordsOf = (text: string): string[] =>
  (norm(text).match(/\p{L}[\p{L}\p{M}"'׳״]*/gu) ?? []).map((w) =>
    w.replace(/['׳]+$/u, ''),
  );

/** A style's colour as `#rrggbb`, or '' when it names none. */
const colourOf = (style: string): string =>
  /@(#[0-9a-f]{6})/i.exec(style)?.[1]?.toLowerCase() ?? '';

/** A style's layer: its text before the colour. */
const layerOf = (style: string): string => style.split('@')[0] ?? '';

const list = (v: unknown): Json[] =>
  Array.isArray(v)
    ? (v as unknown[]).filter(
        (x): x is Json => typeof x === 'object' && x !== null,
      )
    : [];

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Why a sheet's legend_placed row is no symbol's, or null when it is one. */
export type NotSymbol = 'pipe row' | 'title' | 'view' | 'tint' | 'background';

/**
 * Why a legend_placed row's caption names no symbol, read from its sheet's
 * saved summary (see the header), or null.
 */
export function notSymbol(
  row: Json,
  doc: Json,
  words: CaptionWords = captionWords(),
): NotSymbol | null {
  const caption = norm(text(row.caption));
  const style = text(row.style);
  if (layerOf(style).includes('|')) return 'background';
  if (list(doc.legend).some((l) => norm(text(l.text)) === caption))
    return 'pipe row';
  const first = pipeWordsOf(caption)[0];
  if (first && words.pipe.has(first)) return 'pipe row';
  const title = (doc.sheet_floors as Json | null | undefined)?.text;
  if (typeof title === 'string' && norm(title) === caption) return 'title';
  const said = wordsOf(caption);
  if (said.length && said.every((w) => words.title.has(w))) return 'title';
  if (said.some((w) => FIRM_WORDS.includes(w))) return 'title';
  if (said[0] && words.view.has(said[0])) return 'view';
  // Every sample under the caption, or the row's own when none is listed.
  const styles = list(doc.legend_samples)
    .filter((s) => norm(text(s.caption)) === caption)
    .map((s) => text(s.style));
  const colours = (styles.length ? styles : [style]).map(colourOf);
  if (colours.every((c) => c && isPale(Number.parseInt(c.slice(1), 16))))
    return 'tint';
  return null;
}

/** One floor where a counted legend symbol is placed nowhere. */
export interface PlacedZero {
  floor: string;
  caption: string;
  shape: string;
  /** The sample's colour, `#rrggbb`. */
  colour: string;
  /** Of its shape and size in another colour, on the floor's sheets: not its own. */
  others: number;
  /** The first of those: its sheet and place. */
  others_at?: { sheet: string; at: string };
}

/** A size as summary writes it, `W x H m` or `W x H mm on paper`: its longer side and unit. */
function sizeOf(size: string): { long: number; unit: string } | null {
  const m = /^([\d.]+)\s*x\s*([\d.]+)\s*(.*)$/.exec(size.trim());
  if (!m) return null;
  return {
    long: Math.max(Number(m[1]), Number(m[2])),
    unit: (m[3] as string).trim(),
  };
}

/**
 * Whether the sheet places the sample's shape and size in the sample's own
 * colour on another layer, as an office that draws its key on a layer of
 * its own does: then its 0 is in doubt, not none in its colour.
 */
function placedInColour(row: Json, doc: Json): boolean {
  const own = sizeOf(text(row.size));
  const colour = colourOf(text(row.style));
  if (!own || !colour) return false;
  const caption = norm(text(row.caption));
  return list(doc.symbols).some((k) => {
    const size = sizeOf(text(k.size));
    // A kind summary keys to another caption is that symbol's.
    const keyed = norm(text(k.legend));
    return (
      Number(k.count) > 0 &&
      (keyed === '' || keyed === '-' || keyed === caption) &&
      text(k.shape) === text(row.shape) &&
      colourOf(text(k.style)) === colour &&
      layerOf(text(k.style)) !== layerOf(text(row.style)) &&
      !!size &&
      size.unit === own.unit &&
      Math.abs(size.long / Math.max(own.long, 1e-9) - 1) <= SAMPLE_SIZE_SHARE
    );
  });
}

/**
 * Each floor where the summaries place none of a counted legend symbol (see
 * the header): in the floors' order, then the order the sheets list the
 * captions. A caption written beside several samples is one symbol, placed
 * when any of them is.
 */
export function placedZeroOf(
  floors: ReadonlyArray<{ floor: string }>,
  sheets: ReadonlyArray<{ floor: string; file?: string; doc: Json }>,
  words: CaptionWords = captionWords(),
): PlacedZero[] {
  const out: PlacedZero[] = [];
  for (const { floor } of floors) {
    const byCaption = new Map<string, PlacedZero & { none: boolean }>();
    for (const s of sheets) {
      if (s.floor !== floor) continue;
      for (const r of list(s.doc.legend_placed)) {
        const caption = text(r.caption).trim();
        if (!caption || notSymbol(r, s.doc, words)) continue;
        const key = norm(caption);
        const others = Math.max(Number(r.others) || 0, 0);
        const had = byCaption.get(key);
        const entry = had ?? {
          floor,
          caption,
          shape: text(r.shape),
          colour: colourOf(text(r.style)),
          others: 0,
          none: true,
        };
        entry.none &&= Number(r.placed) === 0 && !placedInColour(r, s.doc);
        entry.others += others;
        if (others && !entry.others_at && text(r.others_at))
          entry.others_at = { sheet: s.file ?? '', at: text(r.others_at) };
        if (!had) byCaption.set(key, entry);
      }
    }
    for (const { none, ...e } of byCaption.values()) if (none) out.push(e);
  }
  return out;
}
