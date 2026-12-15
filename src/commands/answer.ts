// bill's answer: what the worker tells the owner, in the owner's language,
// from the figures bill wrote. It is printed as the `answer` table and kept
// in the workbook as the custom property `drawing-axi-answer` (JSON), which
// the workbook's stamp covers, so a hand-in can check the answer given
// against it. It holds:
// - each floor's total and the building's, a typical floor counted for its
//   storeys;
// - each colour or layer in no system and no total that holds over
//   --ask-over percent (default 5) of a floor's bill metres, with its
//   metres per floor and the labels beside it: a question for the owner;
// - each colour with labels along it that bill did not file by them, with
//   its labels from every sheet, the legend rows they name or share a word
//   with, and why it was not filed; a question over --ask-over, else a note;
// - each tag series a summary found that no legend label of the set
//   writes: a question;
// - the floors a level list names that no floor of the bill covers: a
//   question, asking for their sheets;
// - each system a summary emptied with a reason (summary --empties
//   '<system>=<reason>'), with its metres per floor and the reason: a
//   question, since runs in a legend system's own style are its pipe;
// - each colour --confirm took in on the owner's word, with its system and
//   its metres per floor: the answer says the owner confirmed it, and when;
// - the titles of the sheets --sheet added;
// - each of bill's own sheets it gave another title, because the owner's
//   --sheet took its title or --own-title gave one: a note;
// - each colour whose labels lie on fewer runs than --min-label-runs: always
//   a question, whatever its share ("one labelled run: include in <system>?");
// - the label kinds on the sheets (bill --labels) no row files, and those
//   marked not a quantity, with the reason;
// - the riser labels and tags no --counts save counts, per floor;
// - the filing rules bill used, with a line when one is away from its
//   default;
// - in the property only: near spellings no --counts save counted, the
//   pipe per head on each floor with heads, and the floors where a counted
//   legend symbol is placed nowhere (placed-zero.ts).
// The share is a default, not a rule of drawing: over 5% of a floor's bill,
// a colour left out moves the floor's total by more than a takeoff's usual
// tolerance; smaller colours are summed in one line, still with metres.

import type { Values } from '../cli/table.ts';
import { JoinedIds, sequence } from '../drawing/numbered.ts';
import { type Storey, storeyRanges, storeysOfKey } from '../drawing/storeys.ts';
import { tagIds } from '../drawing/tags.ts';
import { usage } from '../errors.ts';
import { feetText } from '../output/units.ts';
import type { Row } from '../output/views.ts';
import { NO_LAYER, round, str } from './common.ts';
import type { NotesDiffer } from './notes.ts';
import type { LegendOverride } from './outside.ts';
import {
  type AskSelector,
  COLOUR_WITHIN,
  type ColourDisplay,
  colourNames,
  rowSelectors,
  type SelectorRef,
  selectorFields,
} from './owner-labels.ts';
import { captionWords, placedZeroOf } from './placed-zero.ts';

type Json = Record<string, unknown>;
type Lang = 'en' | 'he';

/** The property's schema version; a reader refuses one it does not know. */
export const ANSWER_SCHEMA = 1;
/** The default share of a floor's bill metres over which a colour is asked. */
export const ASK_OVER = 5;
/**
 * What to do when the brief's units are on no sent sheet, after the levels
 * no sent sheet covers: measured with workers of more than one model, in
 * Hebrew (the English is the same sentence).
 */
export const UNITS_EN =
  "When the brief's units are on no sent sheet, match the owner's words for where they are to these floors, say which of them they are most likely on, and ask for their sheets.";
export const UNITS_HE =
  'כשהיחידות שבתדריך אינן באף גיליון שנשלח, התאם את דברי הבעלים על מיקומן לקומות האלה, אמור באילו מהן הן כנראה נמצאות, ובקש את הגיליונות שלהן.';

/** At most this many lines of one kind; the rest are counted in one more. */
const MAX_LINES = 20;
/** Labels named beside a colour. */
const LABELS_NAMED = 3;
/** Labels named of a colour whose labels bill did not file it by. */
const LABELS_EVIDENCE = 6;
/** Identifiers named of a tag series. */
const IDS_NAMED = 5;

const rows = (doc: unknown, key: string): Json[] =>
  doc && typeof doc === 'object' && Array.isArray((doc as Json)[key])
    ? ((doc as Json)[key] as Json[]).filter(
        (r): r is Json => !!r && typeof r === 'object',
      )
    : [];
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : 0;
const hexOf = (s: string): string | null =>
  /#[0-9a-f]{6}\b/i.exec(s)?.[0].toLowerCase() ?? null;
const r1 = (n: number) => round(n, 1);

/** --ask-over <pct>: a number from 0 to 100, default 5. */
export function askOverOf(values: Values): number {
  const raw = str(values, 'ask-over');
  if (raw === undefined) return ASK_OVER;
  const n = Number(raw);
  if (!/^\d+(\.\d+)?$/.test(raw.trim()) || n > 100)
    throw usage(
      '--ask-over takes a percentage from 0 to 100: the answer asks about an unassigned colour or layer over that share of a floor’s bill metres, default 5.',
    );
  return n;
}

/**
 * What the answer names an unassigned row by: its colour when it is on no
 * layer, else its layer and colour, as the summary's selector gives them.
 */
export function codeOf(selector: string): string {
  // A selector is layer@#rrggbb, then the line style after a space; the
  // layer's own name may hold spaces, as (no layer) does.
  const at = selector.lastIndexOf('@#');
  const head =
    at < 0
      ? (selector.split(' ')[0] ?? selector)
      : `${selector.slice(0, at)}@${selector.slice(at + 1).split(' ')[0]}`;
  const hex = hexOf(head);
  return head.startsWith(`${NO_LAYER}@`) && hex ? hex : head;
}

/**
 * A floor named with a word of its own, such as `Ground` or `קומה 1`, is
 * written as it is; a number or range, such as `3-7`, after the word floor.
 */
const worded = (f: string) => /\p{L}{2,}/u.test(f);

const WORDS = {
  en: {
    floor: (f: string, m: number, n: number) =>
      n > 1
        ? `${worded(f) ? f : `Floor ${f}`}: ${m} m per storey, ${n} storeys: ${r1(m * n)} m`
        : `${worded(f) ? f : `Floor ${f}`}: ${m} m`,
    building: (m: number, typical: boolean) =>
      `The building: ${m} m of pipe in the bill${typical ? ', each typical floor counted for its storeys' : ''}`,
    metres: (f: string, m: number) => `${m} m on ${f}`,
    outsideTotal: (m: number) =>
      `, the approved quantity; ${m} m outside it, in no total`,
    outside: (name: string, where: string, reason: string) =>
      `${name} is outside the approved quantity: ${where}, in no total. The reason given: ${reason}. Say so with its quantity, apart from the totals.`,
    units: (f: string, q: number, unit: string) =>
      `${q}${unit ? ` ${unit}` : ''} on ${f}`,
    colour: (code: string, where: string, labels: string[]) =>
      `${code} is in no system and no total: ${where}; ${labels.length ? `labels beside it: ${labels.join(', ')}` : 'no label beside it'}. Ask the owner which system it is, or whether it is not pipe.`,
    leftOut: (rows: string) =>
      `In no system because the summary's --legend box left out their legend rows: ${rows}. Save the summary again with a box round every row, or name each with its metres.`,
    rest: (n: number, where: string, pct: number) =>
      `${n} more ${n === 1 ? 'colour holds' : 'colours hold'} ${where}, each under ${pct}% of its floor's bill: on the Unassigned sheet, in no total.`,
    evidence: (
      code: string,
      where: string,
      labels: string,
      why: string,
      ask: boolean,
    ) =>
      `${code} is in no system and no total: ${where}; labels along it on the sheets: ${labels}. ${why}${ask ? ' Ask the owner which system it is, or whether it is not pipe.' : ''}`,
    why: {
      none: (rows: string[]) =>
        `They name no legend row word for word${rows.length ? `; legend rows sharing a word with them: ${rows.join('; ')}` : ', and share no word with one'}.`,
      two: (rows: string[]) => `They name more than one: ${rows.join('; ')}.`,
      one: (rows: string[]) =>
        `Only one label names a legend row: ${rows.join('; ')}.`,
      few: (rows: string[], pct: number | null, min: number) =>
        `They name ${rows.join('; ')}, but labels lie along only ${pct}% of its length, under the ${min}% bill files a colour by.`,
      cut: () =>
        'A summary saved by an older drawing-axi lists only its first labels: save the summaries again to read them all.',
      run: (rows: string[], runs: number) =>
        `One labelled run: its labels lie on fewer than ${runs} of its runs. Include it in ${rows.join('; ')}?`,
    },
    notFiled: (n: number, list: string) =>
      `Not filed: ${n} label ${n === 1 ? 'kind' : 'kinds'} on the sheets ${n === 1 ? 'is' : 'are'} in no row of the bill, no size, system or room: ${list}. Each is a quantity to add, or not a quantity.`,
    notQuantity: (list: string) => `Not counted as quantities: ${list}.`,
    legendFiled: (code: string, row: string, where: string) =>
      `${code} is the legend's colour for ${row}: filed under that row, ${where}. Name it with its metres.`,
    open: (name: string, m: number, systems: string, sheets: string) =>
      `${name} is pipe whose building or floor is open: ${m} m${systems ? ` (${systems})` : ''}, measured on ${sheets}, counted once and in no total. Ask the owner which building or floor it belongs to.`,
    resembled: (
      code: string,
      system: string,
      d: number,
      within: number,
      where: string,
    ) =>
      `${code} is filed under ${system} by resemblance: no label names it, and its colour lies within ${within} of that system's swatch (${d}) and of no other, ${where}. Say so with its metres.`,
    emptied: (code: string, where: string, reasons: string) =>
      `${code} is left out of the bill: ${where}, emptied with --empties, the reason given: ${reasons}. Name it with its metres, and ask the owner whether it is not ${code} pipe.`,
    confirmed: (system: string, code: string, where: string) =>
      `${system} takes in ${code} on the owner's word, given with --confirm: ${where}. Say in the answer that the owner confirmed it, and when; if the owner has not, bill again without --confirm and ask.`,
    notesDiffer: (note: string, versions: string, words: string) =>
      `Notes differ between sheets: "${note}": ${versions}. The words that differ: ${words}. Ask the owner which holds: a design question.`,
    notRelevant: (note: string, reason: string) =>
      `Notes differ between sheets on "${note}", marked not relevant: ${reason}.`,
    risers: (list: string) =>
      `Riser labels (tags and one-label risers) counted by no tag count, so not in the bill: ${list}.`,
    riserFloor: (floor: string, n: number) =>
      `${worded(floor) ? floor : `floor ${floor}`} ${n}`,
    filing: (changed: string) =>
      `bill filed colours by their labels with rules away from the defaults: ${changed}. Say which run a picture showed filed wrongly, and why.`,
    moreLabels: (n: number) => `and ${n} more`,
    more: (n: number, what: string) =>
      `${n} more ${what}: see the workbook's Unassigned sheet and the summaries.`,
    tags: (series: string, n: number, ids: string, floors: string) =>
      `Tag series ${series} (${n} ${n === 1 ? 'tag' : 'tags'}: ${ids}) on ${floors} is in no legend. Ask the owner what it marks.`,
    kinds: {
      '#': 'of numbers',
      '#-#': 'of numbers with a sub-number',
      letter: 'of single letters',
    } as Record<string, string>,
    unchecked: (list: string) =>
      `Tag series ${list} are on sheets whose legend was not read: not checked against one.`,
    floors: (ranges: string, sheets: string) =>
      `Levels no sent sheet covers: ${ranges}, as the level list on ${sheets} names them; no floor of the bill and no sheet's title covers them. Ask the owner for their sheets, or whether they hold none of this work; where the owner's words place work (upper floors, ground floor, basements), say which of these levels it is most likely on. ${UNITS_EN}`,
    noLevel: (floors: string) =>
      `${floors}: the floor's name holds no level number, so the level list is not matched to it; the floors listed may include it.`,
    noList:
      'No sheet has a level list, so the floors no sheet was given for are not named.',
    colours: 'colours',
    series: 'tag series',
    notesWord: 'notes that differ',
    systemsWord: 'systems emptied with a reason',
    roomsLeft: (n: number) =>
      `The summaries read ${n} room labels, and this workbook has no Rooms sheet (--no-rooms): build one workbook of the set without --no-rooms, so its Rooms sheet carries them, unless the brief puts rooms out of scope.`,
    retitled: (items: string) => `Sheet titles: ${items}.`,
    retitledOwner: (owner: string, own: string, title: string) =>
      `the owner's ${owner} keeps its title, and the drawing's ${own} sheet is ${title}`,
    retitledGiven: (own: string, title: string) =>
      `the drawing's ${own} sheet is ${title}, as --own-title gives it`,
  },
  he: {
    floor: (f: string, m: number, n: number) =>
      n > 1
        ? `${worded(f) ? f : `קומה ${f}`}: ${m} מ' לקומה, ${n} קומות: ${r1(m * n)} מ'`
        : `${worded(f) ? f : `קומה ${f}`}: ${m} מ'`,
    building: (m: number, typical: boolean) =>
      `הבניין: ${m} מ' צנרת בכתב הכמויות${typical ? ', כל קומה טיפוסית נספרת כמספר הקומות שהיא מייצגת' : ''}`,
    metres: (f: string, m: number) =>
      `${m} מ' ${worded(f) ? `ב-${f}` : `בקומה ${f}`}`,
    outsideTotal: (m: number) => `, הכמות המאושרת; ${m} מ' מחוץ לה ולכל סיכום`,
    outside: (name: string, where: string, reason: string) =>
      `${name} מחוץ לכמות המאושרת ולכל סיכום: ${where}. הנימוק שניתן: ${reason}. לציין זאת עם הכמות, בנפרד מהסיכומים.`,
    units: (f: string, q: number, unit: string) =>
      `${q}${unit ? ` ${unit}` : ''} ${worded(f) ? `ב-${f}` : `בקומה ${f}`}`,
    colour: (code: string, where: string, labels: string[]) =>
      `${code} אינו משויך לאף מערכת ואינו בשום סיכום: ${where}; ${labels.length ? `תוויות לידו: ${labels.join(', ')}` : 'אין תווית לידו'}. לשאול את הבעלים לאיזו מערכת הוא שייך, או אם אינו צנרת.`,
    leftOut: (rows: string) =>
      `מחוץ לכל מערכת כי תיבת --legend של הסיכום השאירה בחוץ את שורות המקרא שלהם: ${rows}. לשמור את הסיכום מחדש עם תיבה סביב כל השורות, או לציין כל אחד עם המטרים שלו.`,
    evidence: (
      code: string,
      where: string,
      labels: string,
      why: string,
      ask: boolean,
    ) =>
      `${code} אינו משויך לאף מערכת ואינו בשום סיכום: ${where}; תוויות לאורכו בגיליונות: ${labels}. ${why}${ask ? ' לשאול את הבעלים לאיזו מערכת הוא שייך, או אם אינו צנרת.' : ''}`,
    why: {
      none: (rows: string[]) =>
        `הן אינן נוקבות מילה במילה בשם של אף שורת מקרא${rows.length ? `; שורות מקרא שחולקות איתן מילה: ${rows.join('; ')}` : ', ואינן חולקות מילה עם אף אחת'}.`,
      two: (rows: string[]) =>
        `הן נוקבות ביותר משורת מקרא אחת: ${rows.join('; ')}.`,
      one: (rows: string[]) =>
        `רק תווית אחת נוקבת בשורת מקרא: ${rows.join('; ')}.`,
      few: (rows: string[], pct: number | null, min: number) =>
        `הן נוקבות ב-${rows.join('; ')}, אך תוויות נמצאות לאורך ${pct}% בלבד מאורכו, פחות מ-${min}% שלפיהם כתב הכמויות משייך צבע.`,
      cut: () =>
        'סיכום שנשמר בגרסה ישנה של drawing-axi מונה רק את תוויותיו הראשונות: לשמור את הסיכומים מחדש כדי לקרוא את כולן.',
      run: (rows: string[], runs: number) =>
        `קו מתויג אחד: התוויות שלו נמצאות על פחות מ-${runs} מהקווים שלו. לכלול אותו ב-${rows.join('; ')}?`,
    },
    notFiled: (n: number, list: string) =>
      `לא שויך: ${n} סוגי תוויות בגיליונות אינם באף שורה של כתב הכמויות, ואינם קוטר, מערכת או חדר: ${list}. כל אחד הוא כמות להוסיף, או אינו כמות.`,
    notQuantity: (list: string) => `לא נספרו ככמויות: ${list}.`,
    legendFiled: (code: string, row: string, where: string) =>
      `${code} הוא צבע המקרא של ${row}: שויך לשורה זו, ${where}. לציין אותו עם המטרים שלו.`,
    open: (name: string, m: number, systems: string, sheets: string) =>
      `${name} היא צנרת שהבניין או הקומה שלה פתוחים: ${m} מ'${systems ? ` (${systems})` : ''}, נמדדה ב-${sheets}, נספרת פעם אחת ומחוץ לכל סיכום. לשאול את הבעלים לאיזה בניין או קומה היא שייכת.`,
    resembled: (
      code: string,
      system: string,
      d: number,
      within: number,
      where: string,
    ) =>
      `${code} שויך ל-${system} לפי דמיון: אין תווית שמציינת אותו, וצבעו בתוך ${within} מדוגמת המערכת הזו (${d}) ולא מאחרת, ${where}. לציין זאת עם המטרים שלו.`,
    emptied: (code: string, where: string, reasons: string) =>
      `${code} הוצא מכתב הכמויות: ${where}, הוסר עם --empties, בנימוק: ${reasons}. לציין אותו עם המטרים שלו, ולשאול את הבעלים אם אינו צנרת ${code}.`,
    confirmed: (system: string, code: string, where: string) =>
      `${system} כולל את ${code} לפי דברי הבעלים, שנמסרו עם --confirm: ${where}. לציין בתשובה שהבעלים אישר זאת, ומתי; אם הבעלים לא אישר, להפיק את כתב הכמויות מחדש בלי --confirm ולשאול.`,
    notesDiffer: (note: string, versions: string, words: string) =>
      `הערות שונות בין גיליונות: "${note}": ${versions}. המילים השונות: ${words}. לשאול את הבעלים מה נכון: שאלת תכנון.`,
    notRelevant: (note: string, reason: string) =>
      `הערות שונות בין גיליונות על "${note}", סומנו כלא רלוונטיות: ${reason}.`,
    risers: (list: string) =>
      `תוויות זקפים (תגים וזקפים בתווית אחת) שאף ספירת תגים לא ספרה, ולכן אינן בכתב הכמויות: ${list}.`,
    riserFloor: (floor: string, n: number) =>
      `${worded(floor) ? floor : `קומה ${floor}`} ${n}`,
    filing: (changed: string) =>
      `כתב הכמויות שייך צבעים לפי התוויות שלהם בכללים שונים מברירת המחדל: ${changed}. לציין איזה קו הראתה תמונה שמשויך שלא כראוי, ומדוע.`,
    moreLabels: (n: number) => `ועוד ${n}`,
    rest: (n: number, where: string, pct: number) =>
      `${n === 1 ? 'צבע נוסף' : `עוד ${n} צבעים`}: ${where}, כל אחד פחות מ-${pct}% מכתב הכמויות של קומתו: בגיליון לא משויך, מחוץ לכל סיכום.`,
    more: (n: number, what: string) =>
      `עוד ${n} ${what}: ראו בגיליון לא משויך ובסיכומי הגיליונות.`,
    tags: (series: string, n: number, ids: string, floors: string) =>
      `סדרת התגים ${series} (${n} תגים: ${ids}) בגיליונות של ${floors} אינה בשום מקרא. לשאול את הבעלים מה היא מסמנת.`,
    kinds: {
      '#': 'של מספרים',
      '#-#': 'של מספרים עם תת-מספר',
      letter: 'של אותיות בודדות',
    } as Record<string, string>,
    unchecked: (list: string) =>
      `סדרות התגים ${list} נמצאו בגיליונות שהמקרא שלהם לא נקרא: לא נבדקו מולו.`,
    floors: (ranges: string, sheets: string) =>
      `מפלסים שאף גיליון שנשלח אינו מכסה: ${ranges}, כפי שרשימת המפלסים ב-${sheets} מונה אותם; אף קומה בכתב הכמויות ואף כותרת גיליון אינן מכסות אותם. לבקש מהבעלים את הגיליונות שלהם, או לברר שאין בהם עבודה זו; כשדברי הבעלים ממקמים עבודה (קומות עליונות, קומת קרקע, מרתפים), לומר באילו מהמפלסים האלה היא כנראה נמצאת. ${UNITS_HE}`,
    noLevel: (floors: string) =>
      `${floors}: בשם הקומה אין מספר מפלס, ולכן רשימת המפלסים לא הותאמה לה; ייתכן שהיא בין הקומות שנמנו.`,
    noList:
      'אין בגיליונות רשימת מפלסים, ולכן הקומות שלא ניתן להן גיליון אינן מפורטות.',
    colours: 'צבעים',
    series: 'סדרות תגים',
    notesWord: 'הערות שונות',
    systemsWord: 'מערכות שהוסרו עם נימוק',
    roomsLeft: (n: number) =>
      `הסיכומים קראו ${n} תוויות חדרים, ולחוברת זו אין גיליון חדרים (--no-rooms): לבנות חוברת אחת מהסט בלי --no-rooms, כך שגיליון החדרים שלה יכיל אותן, אלא אם התדריך מוציא את החדרים מהיקף העבודה.`,
    retitled: (items: string) => `שמות הגיליונות: ${items}.`,
    retitledOwner: (owner: string, own: string, title: string) =>
      `הגיליון ${owner} של הבעלים נשאר בשמו, וגיליון ${own} של השרטוט נקרא ${title}`,
    retitledGiven: (own: string, title: string) =>
      `גיליון ${own} של השרטוט נקרא ${title} (--own-title)`,
  },
} as const;

export interface AnswerInput extends ColourDisplay {
  pointCounts?: ReadonlyMap<string, number>;
  sharedIds?: import('./tag-identity.ts').TagIdentity['shared'];
  pricingM: number;
  pricingSheet: string;
  totalDifferences: ReadonlyArray<{
    sheet: string;
    cell: string;
    metres: number;
  }>;
  lang: Lang;
  /** Each floor in bill order: its bill metres per storey and its storeys. */
  floors: ReadonlyArray<{ floor: string; metres: number; times: number }>;
  /** Each summary with the floor bill put it on. */
  sheets: ReadonlyArray<{ floor: string; file: string; doc: Json }>;
  /**
   * Whether bill files a summary's unassigned row under a system, by
   * --assign or by its labels: the bill's own rule.
   */
  filed: (row: Json) => boolean;
  notPipe?: ReadonlyMap<Json, string>;
  /** The key a row is filed by: its layer for a layer row, else its colour. */
  keyOf: (row: Json) => string;
  /**
   * The rows with labels along them that bill did not file by them, by the
   * key a row is filed by, with the evidence.
   */
  questions?: ReadonlyArray<{
    key: string;
    reason: 'none' | 'two' | 'one' | 'few' | 'cut' | 'run';
    rows: string[];
    labels: string[];
    labelledPct: number | null;
  }>;
  /** --labelled-share, percent. */
  labelledShare?: number;
  /** --min-label-runs. */
  labelRuns?: number;
  /** Label kinds on the sheets no row files (bill --labels). */
  notFiled?: ReadonlyArray<{
    floor: string;
    sheet: string;
    text: string;
    labels: number;
  }>;
  /** Label kinds marked not a quantity, with the reason. */
  notQuantity?: ReadonlyArray<{ text: string; reason: string }>;
  /** Riser labels and tags no --counts save counts, per floor. */
  risers?: ReadonlyArray<{ floor: string; labels: number }>;
  /** Near spellings a --counts save did not count, per floor. */
  near?: ReadonlyArray<{
    floor: string;
    text: string;
    near: string;
    labels: number;
  }>;
  /**
   * What the bill keeps outside the approved quantity (--outside), in no
   * total: its metres per storey and for the building, and each group with
   * the reason given and its quantity per floor, in `metre` or its own unit.
   */
  outside?:
    | {
        total: number;
        building: number;
        metre: string;
        groups: ReadonlyArray<{
          name: string;
          code: string | null;
          reason: string;
          unit: string;
          floors: ReadonlyArray<[string, number]>;
        }>;
      }
    | undefined;
  /** Legend systems explicitly excluded from the bill's scope. */
  legendOverrides?: readonly LegendOverride[];
  /** Explicit summary thresholds, as written in Coverage. */
  legendStyles?: ReadonlyArray<{
    sheet: string;
    floor: string;
    metres: number;
  }>;
  /** Pipe metres per head on each floor with heads and pipe. */
  perHead?: ReadonlyArray<{
    floor: string;
    heads: number;
    m: number;
    m_per_head: number;
    in_range: boolean;
  }>;
  headRange?: readonly [number, number];
  /** The filing rules bill used, each with its default. */
  filingRules?: ReadonlyArray<{
    rule: string;
    value: string;
    default: string;
    changed: boolean;
    text: string;
  }>;
  askOver: number;
  /**
   * The room labels the summaries read, and whether this workbook has its
   * Rooms sheet; set whenever a summary names a room.
   */
  rooms?: { read: number; sheet: boolean } | undefined;
  /** Notes that differ between the sheets (bill's notesDiffer). */
  notesDiffer?: readonly NotesDiffer[];
  /**
   * Colours filed under the legend row whose colour they are, with that
   * row's text and their metres per floor.
   */
  legendFiled?: ReadonlyArray<{
    selectors: readonly SelectorRef[];
    code: string;
    row: string;
    floors: Array<[string, number]>;
  }>;
  /**
   * Pipe in the summaries' --open boxes, each name once: its metres by
   * system, the sheets that draw it and their floors.
   */
  open?: ReadonlyArray<{
    name: string;
    length: number;
    systems: ReadonlyArray<{ system: string; length: number }>;
    sheets: readonly string[];
    floors: readonly string[];
  }>;
  /**
   * Colours an --assign filed under the one legend system they resemble,
   * with its distance and the setting, and their metres per floor.
   */
  resembled?: ReadonlyArray<{
    selectors: readonly SelectorRef[];
    code: string;
    system: string;
    distance: number;
    within: number;
    floors: Array<[string, number]>;
  }>;
  /**
   * What --confirm took in: the system, the colour or layer, and its metres
   * per floor.
   */
  confirmed?: ReadonlyArray<{
    system: string;
    code: string;
    selectors: readonly SelectorRef[];
    floors: Array<[string, number]>;
  }>;
  /** The titles of the sheets --sheet added. */
  added: readonly string[];
  /** --not-symbol title= and view= words: the office's own (placed-zero.ts). */
  titleWords?: readonly string[];
  viewWords?: readonly string[];
  /** The legend's words for pipe (--pipe-words, else read from the legends). */
  pipeWords?: ReadonlySet<string>;
  /**
   * bill's own sheets written under another title: its own title, the
   * title written, and the owner's --sheet title that took its own, if one
   * did.
   */
  retitled?: ReadonlyArray<{
    own: string;
    title: string;
    owner: string | null;
  }>;
}

export interface Answer {
  placedZero: ReturnType<typeof placedZeroOf>;
  rows: Row[];
  /** The answer before encoding it into workbook properties. */
  doc: Json;
  largestTables: string;
  buildingM: number;
  mustAsk: string[];
  askSelectors: AskSelector[];
}

/** bill's answer, from the figures it wrote and the summaries it read. */
export function answerOf(a: AnswerInput): Answer {
  const w = WORDS[a.lang];
  const lines: Row[] = [];
  const line = (
    kind: 'total' | 'ask' | 'note',
    code: string | null,
    t: string,
  ) => lines.push({ kind, code, text: t });
  const mustAsk: string[] = [];
  // Several styles or layers may share one question. Keep every distinct
  // selector, even when the answer groups them under a shorter code.
  const askSelectors: AskSelector[] = [];
  const describe = (
    code: string,
    selectors: readonly SelectorRef[],
    from: AskSelector['from'],
    answerRow: number | null = lines.length + 1,
    fallback = code,
  ) => {
    const names = new Set<string>();
    const seen = new Set<string>();
    for (const ref of selectors) {
      if (seen.has(ref.selector)) continue;
      seen.add(ref.selector);
      const fields = selectorFields(ref, a);
      askSelectors.push({
        code,
        ...(from ? { from } : {}),
        answer_row: answerRow,
        ...fields,
      });
      if (fields.owner_label) names.add(fields.owner_label);
    }
    return names.size ? [...names].join(' / ') : fallback;
  };

  // Totals.
  const metresOf = new Map(a.floors.map((f) => [f.floor, f.metres] as const));
  for (const f of a.floors)
    line('total', f.floor, w.floor(f.floor, f.metres, f.times));
  const floorBuildingM = r1(
    a.floors.reduce((t, f) => t + f.metres * f.times, 0),
  );
  const buildingM = a.pricingM;
  const typical = a.floors.some((f) => f.times > 1);
  line(
    'total',
    null,
    `${w.building(buildingM, typical)}${a.outside ? w.outsideTotal(a.outside.building) : ''}`,
  );
  if (floorBuildingM !== buildingM) {
    line(
      'ask',
      a.pricingSheet,
      `The rounded floor totals add up to ${floorBuildingM} m. The ${a.pricingSheet} sheet gives ${buildingM} m. Ask the owner to confirm the quantity to price.`,
    );
    mustAsk.push(a.pricingSheet);
  }
  for (const { sheet, cell, metres } of a.totalDifferences) {
    line(
      'ask',
      sheet,
      `${sheet} cell ${cell} gives ${metres} m. The building total is ${buildingM} m. Ask the owner to confirm the quantity to price.`,
    );
    if (!mustAsk.includes(sheet)) mustAsk.push(sheet);
  }
  // What the bill keeps outside the approved quantity, each with its reason.
  for (const g of a.outside?.groups ?? []) {
    const unitWords = g.unit === a.outside?.metre ? null : g.unit;
    line(
      'note',
      g.code ?? g.name,
      w.outside(
        g.code ? `${g.name} (${g.code})` : g.name,
        g.floors
          .map(([f, q]) =>
            unitWords === null ? w.metres(f, r1(q)) : w.units(f, q, unitWords),
          )
          .join(', '),
        g.reason,
      ),
    );
  }
  const setM = r1(a.floors.reduce((t, f) => t + f.metres, 0));

  // Colours and layers in no system, per floor.
  const fresh = (key: string, reason?: string) => ({
    reason,
    floors: new Map<string, number>(),
    labels: [] as string[],
    key,
    leftOut: [] as string[],
    selectors: [] as SelectorRef[],
  });
  const byCode = new Map<string, ReturnType<typeof fresh>>();
  for (const s of a.sheets)
    for (const u of [
      ...rows(s.doc, 'unassigned'),
      ...rows(s.doc, 'framed_unnamed').filter((r) => a.notPipe?.has(r)),
    ]) {
      const selector = text(u.selector);
      if (!selector || a.filed(u)) continue;
      // A layer row is asked about by its layer, the key --assign takes.
      const layer = text(u.layer);
      const reason = a.notPipe?.get(u);
      const code = reason
        ? selector
        : u.style_remainder === true || (layer && layer !== '-')
          ? a.keyOf(u)
          : codeOf(selector);
      const e = byCode.get(code) ?? fresh(a.keyOf(u), reason);
      if (e.reason !== reason)
        throw usage(
          '--not-pipe must cover the whole question with one reason. Leave it unassigned and ask the owner.',
        );
      byCode.set(code, e);
      for (const part of rowSelectors(u)) e.selectors.push(part);
      e.floors.set(s.floor, (e.floors.get(s.floor) ?? 0) + num(u.length_m));
      // A legend row the summary's --legend box left out draws this line.
      for (const r of rows(s.doc, 'legend_left_out'))
        if (text(r.selector) === selector && !e.leftOut.includes(text(r.text)))
          e.leftOut.push(text(r.text));
      for (const l of text(u.labels)
        .replace(/ and \d+ more$/, '')
        .split(';')) {
        const t = l.trim();
        if (t && t !== '-' && !e.labels.includes(t)) e.labels.push(t);
      }
    }
  const shareOf = (floor: string, m: number) => {
    const bill = metresOf.get(floor) ?? 0;
    return bill > 0 ? (m / bill) * 100 : m > 0 ? Number.POSITIVE_INFINITY : 0;
  };
  const questionOf = new Map((a.questions ?? []).map((q) => [q.key, q]));
  const coloursAll = [...byCode]
    .map(([code, e]) => ({
      code,
      floors: [...e.floors].filter(([, m]) => m > 0),
      labels: e.labels.slice(0, LABELS_NAMED),
      total: [...e.floors.values()].reduce((t, m) => t + m, 0),
      reason: e.reason,
      question: questionOf.get(e.key) ?? null,
      leftOut: e.leftOut,
      selectors: e.selectors,
    }))
    .filter((c) => c.floors.length)
    .sort((x, y) => y.total - x.total);
  // A colour labelled on too few runs is asked about whatever its share:
  // its labels name a system, and only the owner can say it is that one.
  const notPipe = coloursAll.filter((c) => c.reason);
  const pending = coloursAll.filter((c) => !c.reason);
  const asked = pending.filter(
    (c) =>
      c.question?.reason === 'run' ||
      c.floors.some(([f, m]) => shareOf(f, m) > a.askOver),
  );
  const rest = pending.filter((c) => !asked.includes(c));
  const where = (floors: Array<[string, number]>) =>
    floors.map(([f, m]) => w.metres(f, r1(m))).join(', ');
  // In a labelled answer only the measurements change units. Names may
  // themselves contain a length and two distinct names may read alike.
  const colourLine = (
    kind: 'ask' | 'note',
    code: string,
    floors: Array<[string, number]>,
    format: (amounts: string) => string,
  ) => {
    const amounts = where(floors);
    lines.push({
      kind,
      code,
      text: format(amounts),
      ...(a.owner ? { feet: format(feetText(amounts)) } : {}),
    });
  };
  // A colour whose labels bill did not file it by: its labels from every
  // sheet, and why.
  const evidence = (
    c: (typeof coloursAll)[number],
    ask: boolean,
    name: string,
    amounts: string,
  ) => {
    const q = c.question as NonNullable<typeof c.question>;
    const more = q.labels.length - LABELS_EVIDENCE;
    const labels = `${q.labels.slice(0, LABELS_EVIDENCE).join(', ')}${more > 0 ? `, ${w.moreLabels(more)}` : ''}`;
    const why =
      q.reason === 'few'
        ? w.why.few(q.rows, q.labelledPct, a.labelledShare ?? 0)
        : q.reason === 'run'
          ? w.why.run(q.rows, a.labelRuns ?? 2)
          : w.why[q.reason](q.rows);
    return w.evidence(name, amounts, labels, why, ask);
  };
  for (const [index, c] of asked.entries()) {
    const name = describe(
      c.code,
      c.selectors,
      { table: 'unassigned', index },
      index < MAX_LINES ? lines.length + 1 : null,
    );
    if (index >= MAX_LINES) continue;
    colourLine('ask', c.code, c.floors, (amounts) =>
      c.question
        ? evidence(c, true, name, amounts)
        : w.colour(name, amounts, c.labels),
    );
    mustAsk.push(c.code);
  }
  if (asked.length > MAX_LINES)
    line('note', null, w.more(asked.length - MAX_LINES, w.colours));
  for (const [index, c] of notPipe.entries()) {
    const name = describe(
      c.code,
      c.selectors,
      { table: 'not_pipe', index },
      lines.length + 1,
    );
    colourLine('note', c.code, c.floors, (amounts) =>
      a.lang === 'he'
        ? w.outside(name, amounts, c.reason as string)
        : `${name} is not pipe: ${amounts}, in no total. ${c.reason}`,
    );
  }
  // Under the share asked about, a colour with labels along it is still
  // named, with its evidence: a note, not a question.
  const noted = rest.filter((c) => c.question);
  for (const [index, c] of noted.entries()) {
    const name = describe(
      c.code,
      c.selectors,
      { table: 'unassigned_labelled', index },
      index < MAX_LINES ? lines.length + 1 : null,
    );
    if (index >= MAX_LINES) continue;
    colourLine('note', c.code, c.floors, (amounts) =>
      evidence(c, false, name, amounts),
    );
  }
  if (noted.length > MAX_LINES)
    line('note', null, w.more(noted.length - MAX_LINES, w.colours));
  const summed = rest.filter((c) => !c.question);
  if (summed.length) {
    const sum = new Map<string, number>();
    for (const c of summed)
      for (const [f, m] of c.floors) sum.set(f, (sum.get(f) ?? 0) + m);
    line('note', null, w.rest(summed.length, where([...sum]), a.askOver));
  }

  // Tag series no legend of the set writes.
  const written = new Set<string>();
  const series = new Map<
    string,
    {
      code: string;
      count: number;
      ids: string[];
      sizes: string[];
      floors: string[];
      unwritten: boolean;
      numbers: Map<string, Set<number>>;
      joins: Map<string, JoinedIds>;
      pointIds: Map<string, Set<string>>;
      shared: boolean;
      repeats: Map<string, number>;
      numbered: boolean;
    }
  >();
  for (const s of a.sheets)
    for (const t of rows(s.doc, 'tag_series')) {
      const key = text(t.series);
      if (!key) continue;
      if (t.legend === true) {
        written.add(key);
        continue;
      }
      const e = series.get(key) ?? {
        code: text(t.code) || key,
        count: 0,
        ids: [],
        sizes: [],
        floors: [],
        unwritten: false,
        numbers: new Map<string, Set<number>>(),
        joins: new Map<string, JoinedIds>(),
        pointIds: new Map<string, Set<string>>(),
        shared: false,
        repeats: new Map<string, number>(),
        numbered: false,
      };
      series.set(key, e);
      e.count += num(t.count);
      e.numbered ||= Array.isArray(t.numbers);
      const groups = e.joins.get(s.floor) ?? new JoinedIds();
      const points = e.pointIds.get(s.floor) ?? new Set<string>();
      e.pointIds.set(s.floor, points);
      e.joins.set(s.floor, groups);
      const numbers = e.numbers.get(s.floor) ?? new Set<number>();
      for (const id of Array.isArray(t.ids) ? t.ids : [])
        if (typeof id === 'string' && tagIds(id).length === 1) {
          points.add(id);
          numbers.add(Number(id.match(/\d+/)?.[0]));
        }
      e.numbers.set(s.floor, numbers);
      // Each set of joined numbers removes k-1 places, once per floor.
      // A repeat on the same sheet is still a separate point.
      let joined = 0;
      for (const point of rows(t, 'shared_points')) {
        if (!Array.isArray(point.ids) || point.ids.length < 2) continue;
        groups.join(
          point.ids.filter((id): id is string => typeof id === 'string'),
        );
        e.shared = true;
        joined += point.ids.length - 1;
      }
      if (Array.isArray(t.ids)) {
        const extra = num(t.count) + joined - t.ids.length;
        if (extra > 0)
          e.repeats.set(s.floor, Math.max(extra, e.repeats.get(s.floor) ?? 0));
      }
      if (t.legend === false) e.unwritten = true;
      for (const id of Array.isArray(t.ids) ? t.ids : [])
        if (typeof id === 'string' && !e.ids.includes(id)) e.ids.push(id);
      for (const z of Array.isArray(t.sizes) ? t.sizes : [])
        if (typeof z === 'string' && !e.sizes.includes(z)) e.sizes.push(z);
      if (!e.floors.includes(s.floor)) e.floors.push(s.floor);
    }
  function pointCount(
    key: string,
    e: NonNullable<ReturnType<typeof series.get>>,
  ) {
    const counted = a.pointCounts?.get(key);
    if (counted !== undefined) return counted;
    let distinct = 0;
    for (const [floor, ids] of e.pointIds) {
      const groups = e.joins.get(floor);
      distinct += new Set([...ids].map((id) => groups?.key(id))).size;
    }
    if (!distinct) return e.count;
    const repeated = [...e.repeats.values()].reduce((sum, n) => sum + n, 0);
    return distinct + repeated;
  }
  const order = (ids: string[]) =>
    [...ids].sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
  const tagsAsked = [...series]
    .filter(([k, e]) => e.unwritten && !written.has(k))
    .sort((x, y) => y[1].count - x[1].count);
  for (const [k, e] of tagsAsked.slice(0, MAX_LINES)) {
    const ids = order(e.ids);
    line(
      'ask',
      e.code,
      w.tags(
        w.kinds[k] ?? k,
        pointCount(k, e),
        `${ids.slice(0, IDS_NAMED).join(', ')}${ids.length > IDS_NAMED ? '…' : ''}`,
        e.floors.join(', '),
      ),
    );
    mustAsk.push(e.code);
  }
  if (tagsAsked.length > MAX_LINES)
    line('note', null, w.more(tagsAsked.length - MAX_LINES, w.series));
  const unchecked = [...series].filter(
    ([k, e]) => !e.unwritten && !written.has(k),
  );
  if (unchecked.length)
    line(
      'note',
      null,
      w.unchecked(unchecked.map(([, e]) => e.code).join(', ')),
    );

  // Levels a level list names that no floor of the bill and no sheet's
  // title covers.
  const levels = levelsNotSent(a.sheets, a.floors);
  const listed = levels?.listed ?? [];
  const listSheets = levels?.sheets ?? [];
  let unnamed: { ids: string[]; ranges: string[] } | null = null;
  if (levels) {
    const { left, ranges, blind } = levels;
    unnamed = { ids: left.map((l) => l.id), ranges };
    if (left.length) {
      line(
        'ask',
        ranges.join(', '),
        w.floors(ranges.join(', '), listSheets.join(', ')),
      );
      mustAsk.push(...ranges);
    }
    if (blind.length) line('note', null, w.noLevel(blind.join(', ')));
  } else line('note', null, w.noList);

  // Label kinds no row files, and those marked not a quantity.
  const notFiled = a.notFiled ?? [];
  if (notFiled.length) {
    const kinds = [...new Set(notFiled.map((k) => k.text))];
    const shown = kinds
      .slice(0, MAX_LINES)
      .map(
        (t) =>
          `${t} (${notFiled.filter((k) => k.text === t).reduce((n, k) => n + k.labels, 0)})`,
      )
      .join(', ');
    line(
      'note',
      'not filed',
      w.notFiled(
        kinds.length,
        `${shown}${kinds.length > MAX_LINES ? `, ${w.moreLabels(kinds.length - MAX_LINES)}` : ''}`,
      ),
    );
  }
  // Rooms the summaries read that this workbook leaves out.
  if (a.rooms?.read && !a.rooms.sheet)
    line('note', 'rooms', w.roomsLeft(a.rooms.read));
  // Notes that differ between sheets: a design question each, unless
  // marked not relevant.
  const notesDiffer = a.notesDiffer ?? [];
  const short = (t: string) => (t.length > 120 ? `${t.slice(0, 117)}...` : t);
  for (const n of notesDiffer.slice(0, MAX_LINES))
    line(
      n.not_relevant ? 'note' : 'ask',
      n.words.slice(0, 3).join(' ') || null,
      n.not_relevant
        ? w.notRelevant(n.note, n.not_relevant)
        : w.notesDiffer(
            n.note,
            n.versions
              .map((v) => `${v.sheets.join(', ')}: "${short(v.text)}"`)
              .join('; '),
            n.words.join(', '),
          ),
    );
  if (notesDiffer.length > MAX_LINES)
    line('note', null, w.more(notesDiffer.length - MAX_LINES, w.notesWord));
  // Colours filed by the legend's colour: always named, any length.
  const legendFiled = a.legendFiled ?? [];
  for (const [index, f] of legendFiled.entries()) {
    const name = describe(f.code, f.selectors, {
      table: 'legend_filed',
      index,
    });
    colourLine('note', f.code, f.floors, (amounts) =>
      w.legendFiled(name, f.row, amounts),
    );
  }
  // Pipe whose building or floor is open: each name once, always asked.
  const open = a.open ?? [];
  for (const o of open) {
    line(
      'ask',
      o.name,
      w.open(
        o.name,
        r1(o.length),
        o.systems
          .map(
            (y) =>
              `${y.system} ${r1(y.length)} ${a.lang === 'he' ? "מ'" : 'm'}`,
          )
          .join('; '),
        o.sheets.join(', '),
      ),
    );
    mustAsk.push(o.name);
  }
  // Colours filed by resemblance: always named, any length.
  const resembled = a.resembled ?? [];
  for (const [index, f] of resembled.entries()) {
    const name = describe(f.code, f.selectors, { table: 'resembled', index });
    colourLine('note', f.code, f.floors, (amounts) =>
      w.resembled(name, f.system, f.distance, f.within, amounts),
    );
  }
  const boxedByColour = new Map<
    string,
    { floors: Map<string, number>; labels: Set<string>; selectors: Set<string> }
  >();
  for (const s of a.sheets)
    for (const r of rows(s.doc, 'excluded_runs')) {
      const selector = text(r.selector);
      const code =
        /@(#(?:[0-9a-f]{6}))(?: |$)/i.exec(selector)?.[1] ?? codeOf(selector);
      const m = num(r.length_m);
      if (!code || m <= 0) continue;
      const entry = boxedByColour.get(code) ?? {
        floors: new Map<string, number>(),
        labels: new Set<string>(),
        selectors: new Set<string>(),
      };
      entry.selectors.add(selector);
      boxedByColour.set(code, entry);
      entry.floors.set(s.floor, (entry.floors.get(s.floor) ?? 0) + m);
      for (const label of text(r.labels).split('; '))
        if (label) entry.labels.add(label);
    }
  const boxed = [...boxedByColour].map(([code, entry], i) => ({
    code,
    floors: [...entry.floors],
    labels: [...entry.labels].slice(0, LABELS_NAMED),
    name: describe(
      code,
      [...entry.selectors].map((selector) => ({ selector })),
      { table: 'excluded_runs', index: i },
      i < MAX_LINES ? lines.length + i + 1 : null,
    ),
  }));
  const excluded = a.owner?.word('--exclude');
  const excludedText =
    excluded && excluded !== '--exclude'
      ? excluded
      : 'Boxed out with --exclude';
  for (const c of boxed.slice(0, MAX_LINES))
    colourLine(
      'ask',
      c.code,
      c.floors,
      (amounts) => `${excludedText}. ${w.colour(c.name, amounts, c.labels)}`,
    );
  for (const c of boxed) if (!mustAsk.includes(c.code)) mustAsk.push(c.code);
  if (boxed.length > MAX_LINES)
    line('note', null, w.more(boxed.length - MAX_LINES, w.colours));

  const phrase = a.owner?.prose ?? ((s: string) => s);
  for (const s of a.sheets)
    for (const r of rows(s.doc, 'size_conflicts'))
      line('note', null, `${s.floor} ${s.file} ${phrase(conflictText(r))}`);
  const pens = new Map<string, Set<string>>();
  const frames = new Map<
    string,
    {
      kind: string;
      selector: string;
      inner: string;
      style: string;
      width: number;
      inset: number;
      count: number;
      m: number;
    }
  >();
  for (const sheet of a.sheets)
    for (const r of rows(sheet.doc, 'framed_unnamed')) {
      if (a.notPipe?.has(r)) continue;
      const selector = text(r.selector),
        inner = text(r.inner),
        style = text(r.style),
        width = num(r.width_m),
        inset = num(r.inner_width_m),
        kind = JSON.stringify([selector, inner, width, inset]),
        key = JSON.stringify([kind, style]);
      const styles = pens.get(kind) ?? new Set<string>();
      styles.add(style);
      pens.set(kind, styles);
      const frame = frames.get(key) ?? {
        kind,
        selector,
        inner,
        style,
        width,
        inset,
        count: 0,
        m: 0,
      };
      frame.count += num(r.count);
      frame.m += num(r.length_m);
      frames.set(key, frame);
    }
  for (const {
    kind,
    selector,
    inner,
    style,
    width,
    inset,
    count,
    m,
  } of frames.values()) {
    const pen = style && (pens.get(kind)?.size ?? 0) > 1 ? ` ${style}` : '';
    const widths = inset ? `${width} m / ${inset}` : String(width);
    const code = `${selector}${pen} (${inner}, ${widths} m)`;
    const name = describe(
      code,
      [{ selector }],
      undefined,
      lines.length + 1,
      selector,
    );
    const start = `${phrase('What are the')} ${count} ${phrase('framed pieces in')} ${name}${pen} (${phrase(inner)}, `;
    const dimensions = `${widths} ${phrase('m wide')}, ${round(m, 3)} m)?`;
    lines.push({
      kind: 'ask',
      code,
      text: start + dimensions,
      ...(a.owner ? { feet: start + feetText(dimensions) } : {}),
    });
    mustAsk.push(code);
  }
  const aside = a.sheets.flatMap((s) =>
    rows(s.doc, 'set_aside').map((r) => ({
      floor: s.floor,
      selector: text(r.selector),
      kind: text(r.kind),
      length_m: num(r.length_m),
    })),
  );
  const asideM = round(
    aside.reduce((sum, r) => sum + r.length_m, 0),
    2,
  );
  if (aside.length)
    line(
      'note',
      null,
      `${asideM} ${phrase('m of annotation strokes set aside, outside all totals.')}`,
    );
  // Systems a summary emptied with a reason (--empties '<system>=<reason>'):
  // runs the boxes left out that may be its pipe, asked with their metres.
  const emptiedBy = new Map<
    string,
    { floors: Map<string, number>; reasons: string[] }
  >();
  for (const s of a.sheets)
    for (const e of rows(s.doc, 'emptied')) {
      const reason = text(e.reason).trim();
      const code = text(e.system);
      if (!reason || !code) continue;
      const had = emptiedBy.get(code) ?? {
        floors: new Map<string, number>(),
        reasons: [] as string[],
      };
      emptiedBy.set(code, had);
      had.floors.set(s.floor, (had.floors.get(s.floor) ?? 0) + num(e.length_m));
      if (!had.reasons.includes(reason)) had.reasons.push(reason);
    }
  const emptied = [...emptiedBy].map(([code, e]) => ({
    code,
    reasons: e.reasons,
    floors: [...e.floors],
  }));
  for (const e of emptied.slice(0, MAX_LINES)) {
    line(
      'ask',
      e.code,
      w.emptied(
        e.code,
        e.floors.map(([floor, m]) => w.metres(floor, r1(m))).join(', '),
        e.reasons.join('; '),
      ),
    );
    mustAsk.push(e.code);
  }
  if (emptied.length > MAX_LINES)
    line('note', null, w.more(emptied.length - MAX_LINES, w.systemsWord));
  // What --confirm took in: the answer says whose word it rests on.
  const confirmed = a.confirmed ?? [];
  for (const [index, c] of confirmed.entries()) {
    const name = describe(
      c.system,
      c.selectors,
      { table: 'confirmed', index },
      lines.length + 1,
      c.code,
    );
    colourLine('ask', c.system, c.floors, (amounts) =>
      w.confirmed(c.system, name, amounts),
    );
    if (!mustAsk.includes(c.system)) mustAsk.push(c.system);
  }
  const notQuantity = a.notQuantity ?? [];
  if (notQuantity.length)
    line(
      'note',
      'not a quantity',
      w.notQuantity(
        notQuantity.map((k) => `${k.text} (${k.reason})`).join('; '),
      ),
    );
  // One line for every floor, so a tall building's floors do not push the
  // answer down.
  if (a.risers?.length)
    line(
      'note',
      'riser labels',
      w.risers(a.risers.map((r) => w.riserFloor(r.floor, r.labels)).join(', ')),
    );
  const changed = (a.filingRules ?? []).filter((r) => r.changed);
  if (changed.length)
    line(
      'note',
      'filing rules',
      w.filing(changed.map((r) => r.text).join('; ')),
    );
  // bill's own sheets under another title, so the owner finds them.
  const retitled = a.retitled ?? [];
  if (retitled.length)
    line(
      'note',
      'sheet titles',
      w.retitled(
        retitled
          .map((r) =>
            r.owner === null
              ? w.retitledGiven(r.own, r.title)
              : w.retitledOwner(r.owner, r.own, r.title),
          )
          .join('; '),
      ),
    );

  const floorsJson = (floors: Array<[string, number]>) =>
    floors.map(([floor, m]) => ({
      floor,
      m: r1(m),
      share_pct: Number.isFinite(shareOf(floor, m))
        ? r1(shareOf(floor, m))
        : null,
    }));
  // Why bill did not file a colour by its labels, with them all.
  const labelsJson = (c: (typeof coloursAll)[number]) =>
    c.question
      ? {
          labels_along: c.question.labels,
          labels_not_filed: c.question.reason,
          legend_rows: c.question.rows,
          labelled_pct: c.question.labelledPct,
        }
      : {};
  const placedZero = placedZeroOf(
    a.floors,
    a.sheets,
    captionWords(a.titleWords, a.viewWords, a.pipeWords),
  );
  // Last, so every line before it keeps its place and length.
  const cut = coloursAll.filter((c) => c.leftOut.length);
  if (cut.length)
    line(
      'note',
      null,
      w.leftOut(
        `${cut
          .slice(0, MAX_LINES)
          .map((c) => `${c.code} (${c.leftOut.join(' / ')})`)
          .join(
            ', ',
          )}${cut.length > MAX_LINES ? `, +${cut.length - MAX_LINES}` : ''}`,
      ),
    );
  const doc = {
    schema: ANSWER_SCHEMA,
    lang: a.lang,
    floors: a.floors.map((f) => ({
      floor: f.floor,
      total_m: f.metres,
      storeys: f.times,
      building_m: r1(f.metres * f.times),
    })),
    set_total_m: setM,
    building_total_m: buildingM,
    ...(a.outside
      ? {
          outside: {
            total_m: a.outside.total,
            building_m: a.outside.building,
            groups: a.outside.groups.map((g) => ({
              name: g.name,
              ...(g.code ? { code: g.code } : {}),
              reason: g.reason,
              floors: g.floors.map(([floor, q]) =>
                g.unit === a.outside?.metre
                  ? { floor, m: r1(q) }
                  : { floor, quantity: q, unit: g.unit },
              ),
            })),
          },
        }
      : {}),
    ...(a.legendOverrides?.length
      ? { legend_overrides: a.legendOverrides }
      : {}),
    ...(a.legendStyles?.length ? { legend_style_m: a.legendStyles } : {}),
    ...(aside.length ? { set_aside: { total_m: asideM, groups: aside } } : {}),
    ask_over_pct: a.askOver,
    colour_names: colourNames(a.owner),
    ...(a.colourWithin !== COLOUR_WITHIN
      ? { colour_within: a.colourWithin }
      : {}),
    ...(boxed.length
      ? {
          excluded_runs: boxed.map((c) => ({
            code: c.code,
            floors: floorsJson(c.floors),
            labels: c.labels,
          })),
        }
      : {}),
    ...(notPipe.length
      ? {
          not_pipe: notPipe.map((c) => ({
            code: c.code,
            floors: floorsJson(c.floors),
            reason: c.reason,
          })),
        }
      : {}),
    unassigned: asked.map((c) => ({
      code: c.code,
      floors: floorsJson(c.floors),
      labels: c.labels,
      ...labelsJson(c),
      ...(c.leftOut.length ? { legend_rows_left_out: c.leftOut } : {}),
    })),
    ...(noted.length
      ? {
          unassigned_labelled: noted.map((c) => ({
            code: c.code,
            floors: floorsJson(c.floors),
            ...labelsJson(c),
          })),
        }
      : {}),
    unassigned_rest: summed.length
      ? {
          codes: summed.map((c) => c.code),
          m: r1(summed.reduce((t, c) => t + c.total, 0)),
        }
      : null,
    ...(a.sharedIds?.length ? { tag_ids: a.sharedIds } : {}),
    tag_series: tagsAsked.map(([series, e]) => {
      const numbers = [
        ...new Set([...e.numbers.values()].flatMap((n) => [...n])),
      ].sort((a, b) => a - b);
      const missing = [
        ...new Set([...e.numbers.values()].flatMap((n) => sequence(n).missing)),
      ];
      const points = pointCount(series, e);
      return {
        ...(numbers.length && (e.shared || points !== e.count)
          ? { points, numbers }
          : {}),
        ...(numbers.length &&
        missing.length &&
        (e.numbered || points !== e.count)
          ? { missing }
          : {}),
        code: e.code,
        series,
        count: e.count,
        ids: order(e.ids),
        sizes: e.sizes,
        floors: e.floors,
      };
    }),
    tag_series_unchecked: unchecked.map(([, e]) => e.code),
    storeys: listed.length
      ? {
          sheets: listSheets,
          listed: listed.length,
          unnamed: unnamed?.ids ?? [],
          ranges: unnamed?.ranges ?? [],
        }
      : null,
    sheets_added: [...a.added],
    ...(retitled.length
      ? { retitled: retitled.map((r) => ({ own: r.own, title: r.title })) }
      : {}),
    ...(a.filingRules
      ? {
          filing_rules: {
            rules: a.filingRules.map((r) => ({
              rule: r.rule,
              value: r.value,
              default: r.default,
              changed: r.changed,
            })),
            changed: changed.map((r) => r.rule),
          },
        }
      : {}),
    ...(a.notFiled ? { not_filed: notFiled } : {}),
    ...(notQuantity.length ? { not_quantity: notQuantity } : {}),
    ...(notesDiffer.length ? { notes_differ: notesDiffer } : {}),
    ...(a.rooms ? { rooms: a.rooms } : {}),
    ...(open.length
      ? {
          open: open.map((o) => ({
            name: o.name,
            length_m: r1(o.length),
            systems: o.systems.map((y) => ({
              system: y.system,
              length_m: r1(y.length),
            })),
            sheets: [...o.sheets],
            floors: [...o.floors],
          })),
        }
      : {}),
    ...(resembled.length
      ? {
          resembled: resembled.map((f) => ({
            code: f.code,
            system: f.system,
            distance: f.distance,
            within: f.within,
            floors: floorsJson(f.floors),
          })),
        }
      : {}),
    ...(legendFiled.length
      ? {
          legend_filed: legendFiled.map((f) => ({
            code: f.code,
            legend_row: f.row,
            floors: floorsJson(f.floors),
          })),
        }
      : {}),
    ...(emptied.length
      ? {
          emptied: emptied.map((e) => ({
            code: e.code,
            reasons: e.reasons,
            floors: floorsJson(e.floors),
          })),
        }
      : {}),
    ...(confirmed.length
      ? {
          confirmed: confirmed.map((c) => ({
            system: c.system,
            code: c.code,
            floors: floorsJson(c.floors),
          })),
        }
      : {}),
    ...(placedZero.length ? { placed_zero: placedZero } : {}),
    ...(a.risers?.length ? { risers_uncounted: a.risers } : {}),
    ...(a.near?.length ? { near_uncounted: a.near } : {}),
    ...(a.perHead?.length
      ? {
          per_head: {
            range_m: a.headRange ?? null,
            floors: a.perHead,
          },
        }
      : {}),
    must_ask: mustAsk,
    ...(askSelectors.length ? { ask_selectors: askSelectors } : {}),
    lines: lines.map((l) => ({ kind: l.kind, code: l.code, text: l.text })),
  };
  const largestTables = Object.entries({
    ...doc,
    'outside.groups': doc.outside?.groups,
    'set_aside.groups': doc.set_aside?.groups,
    'per_head.floors': doc.per_head?.floors,
    'storeys.sheets': doc.storeys?.sheets,
    'filing_rules.rules': doc.filing_rules?.rules,
  })
    .flatMap(([name, value]) =>
      Array.isArray(value) &&
      value.length &&
      (typeof value[0] === 'object' || name === 'storeys.sheets')
        ? [{ name, rows: value.length }]
        : [],
    )
    .sort((a, b) => b.rows - a.rows)
    .slice(0, 3)
    .map(({ name, rows }) => `${name} ${rows}`)
    .join(', ');
  return {
    rows: lines,
    doc,
    largestTables,
    buildingM,
    mustAsk,
    askSelectors,
    placedZero,
  };
}

/**
 * The levels a level list on the sheets names that no floor of the bill
 * covers by its name and no sheet covers by its title (summary's
 * sheet_floors), written short; null when no sheet has a level list. The
 * floors whose name holds no level and whose sheets name none are blind.
 */
export function levelsNotSent(
  sheets: ReadonlyArray<{ floor: string; file: string; doc: Json }>,
  floors: ReadonlyArray<{ floor: string }>,
): {
  listed: Storey[];
  sheets: string[];
  left: Storey[];
  ranges: string[];
  blind: string[];
} | null {
  const listed: Storey[] = [];
  const listSheets: string[] = [];
  for (const s of sheets) {
    const here = rows(s.doc, 'storeys');
    if (here.length && !listSheets.includes(s.file)) listSheets.push(s.file);
    for (const l of here) {
      const id = text(l.id);
      if (!id || listed.some((o) => o.id === id)) continue;
      listed.push({
        label: text(l.storey) || id,
        id,
        elevation: typeof l.elevation === 'number' ? l.elevation : null,
        x: 0,
        y: 0,
      });
    }
  }
  if (!listed.length) return null;
  const covered = new Set<string>();
  const titled = new Set<string>();
  for (const s of sheets) {
    const own = s.doc?.sheet_floors as Json | null | undefined;
    for (const id of Array.isArray(own?.ids) ? own.ids : [])
      if (typeof id === 'string') {
        covered.add(id);
        titled.add(s.floor);
      }
  }
  const blind: string[] = [];
  for (const f of floors) {
    const ids = storeysOfKey(f.floor);
    if (!ids.size && !titled.has(f.floor)) blind.push(f.floor);
    for (const id of ids) covered.add(id);
  }
  const left = listed.filter((l) => !covered.has(l.id));
  return {
    listed,
    sheets: listSheets,
    left,
    ranges: storeyRanges(left),
    blind,
  };
}

export function conflictText(r: Record<string, unknown>) {
  const at = r.at as { x: number; y: number };
  return `${text(r.group)} at ${at?.x},${at?.y} (${num(r.length_m)} m) got ${text(r.given)} against ${Array.isArray(r.own) ? r.own.join(', ') : ''} on the drawing. Check the design (${text(r.outcome)}).`;
}
