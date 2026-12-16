// bill: one workbook for a set of sheets, built from their saved summaries.
// - Bill: a row per floor, system and size, in the legend's words, then each
//   floor's total and the set's, with empty unit prices and formula totals.
//   Groups outside the approved quantity (outside.ts) stand after the floors
//   with a subtotal of their own, in none of those totals.
//   A floor's sheets that an overlap placed on each other count shared pipe
//   once: its metres leave the rows of the size it was measured at.
// - Coverage: each sheet's own length beside general_m, shared_m and net_m,
//   and whether every sheet of a floor with several is netted.
// - Unassigned: colours no legend names, in no total.
// - Gaps: scales, settings, unsized pipe, checks that did not pass, fits.
// - Summary, with --storeys: each item once for the building, a typical
//   floor counted as many times as the storeys it stands for, by formulas on
//   the Bill's cells.
// Counted labels come from `labels --count --save` (--counts): a row per
//   text and size on each floor, in each, two sheets of a floor netted by
//   position through their overlap, the summary's legend box left out.
// Extra rows (counts, tags, vertical runs) come from a CSV the caller writes,
// and any other sheet the owner asks for from a CSV of its own (--sheet).
// The workbook carries a stamp of its cells (stamp.ts), and
// `bill --check <file.xlsx>` says whether a workbook still holds them.

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CommandInput } from '../cli/table.ts';
import { ASIDE_DEFAULTS } from '../drawing/annotations.ts';
import { frameBudget } from '../drawing/items.ts';
import { apply, type Transform } from '../drawing/register.ts';
import type { GroupedRun } from '../drawing/sizes.ts';
import { ambiguousLabel, fixtureDimensions, sizeOf } from '../drawing/sizes.ts';
import { AxiError, usage } from '../errors.ts';
import { FIELD_LIMIT } from '../output/toon.ts';
import { FEET_PER_M, feetDoc, feetTables, unitsOf } from '../output/units.ts';
import {
  type ListView,
  listOutput,
  plural,
  type Row,
} from '../output/views.ts';
import { replayOf } from './again.ts';
import { conflictText } from './answer.ts';
import { MAX_CSV_BYTES, MAX_CSV_ROWS, parseCsv } from './csv.ts';
import { idsAt, TagIdentity } from './tag-identity.ts';

export { parseCsv } from './csv.ts';

import {
  bodyRow,
  type Cell,
  columnName as col,
  type Formula,
  type RowKind,
  type Table,
} from '../output/xlsx.ts';
import {
  type AnswerInput,
  answerOf,
  askOverOf,
  levelsNotSent,
  UNITS_EN,
  UNITS_HE,
} from './answer.ts';
import {
  filingRules,
  filingText,
  headRangeOf,
  headWordsOf,
  isHeadRow,
  kindKey,
  kindLabelsOf,
  nearRoomKinds,
  readLabels,
  readNotQuantity,
  risersOf,
  unfiledKinds,
} from './checks.ts';
import {
  type Area,
  alongsideShare,
  inArea,
  list,
  NO_LAYER,
  paperMm,
  readJson,
  resolvePath,
  round,
  save,
  seal,
  sealedOk,
  str,
} from './common.ts';
import {
  legendCommonWords,
  legendRowsOf,
  rowsNamed,
  rowsSharing,
  wordsOf,
} from './filing.ts';
import { countText } from './labels.ts';
import { markNotRelevant, notesDiffer } from './notes.ts';
import {
  legendCaptions,
  legendLinesTaken,
  outsideEntry,
  outsideKey,
  readOutside,
  refuseUnsaid,
  rowOutside,
  saysOutside,
} from './outside.ts';
import {
  COLOUR_WITHIN,
  colourWithinOf,
  ownerLabels,
  rowSelectors,
  type SelectorRef,
  selectorFields,
  selectorRefs,
} from './owner-labels.ts';
import {
  ANSWER,
  ANSWER_LIMIT,
  answerLimitOf,
  billCheck,
  billWorkbook,
} from './stamp.ts';
import { bands } from './workbook-bands.ts';

type Json = Record<string, unknown>;

/** At most this many saved files in one bill. */
const MAX_FILES = 500;
/**
 * A --rows basis that names tags (`tags`, `counted tags`, Hebrew `תגים`): the
 * worker counted the floor's riser tags into its own rows.
 */
const TAGS_BASIS =
  /(?<![A-Za-z])tags?(?![A-Za-z])|\u05EA\u05D2(?:\u05D9\u05EA)?\u05D9\u05DD|\u05EA\u05D2\u05D9\u05D5\u05EA/iu;
/**
 * A detail at another scale that shares less than this share of its length
 * shows other pipe.
 */
const APART = 0.1;
/**
 * A detail whose fit scale is within this share of 1 is a view at the general
 * sheet's scale, such as a ceiling over its floor: what it shares is drawn
 * twice, however little that is.
 */
const SAME_SCALE = 0.02;
/** Run ends this close, in points, are the same run on both saves. */
const SAME_END = 0.6;
/** Sizes may add up to their sheet's total within this many metres. */
const SUM_SLACK = 0.1;
/** A Summary formula longer than this is written as its value. */
const MAX_FORMULA = 8_000;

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
/** Text compared without format characters, = and +, or extra spaces. */
const plain = (s: string): string =>
  s
    .replace(/[=+\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

type Lang = 'en' | 'he';

/** Every word the workbook writes itself, in each language. */
const WORDS = {
  en: {
    bill: 'Bill',
    coverage: 'Coverage',
    unassigned: 'Unassigned',
    gaps: 'Gaps',
    summary: 'Summary',
    billColumns: [
      'item',
      'floor',
      'description',
      'size',
      'unit',
      'quantity',
      'labelled_m',
      'counted_once_m',
      'unit_price',
      'total',
      'sheet',
      'basis',
      'remarks',
    ],
    coverageColumns: [
      'floor',
      'sheet',
      'page',
      'role',
      'placed',
      'sheet_m',
      'unassigned_m',
      'general_m',
      'detail_m',
      'shared_m',
      'net_m',
      'check',
    ],
    excludedColumns: ['left_out', 'left_out_m', 'left_out_pct'],
    outsideColumns: ['outside_main_view'],
    labelColumns: ['by_labels_m', 'by_labels'],
    byLabel: (key: string, m: number, system: string, words: boolean) =>
      `${key} ${m} m as ${system} (${words ? 'labels name its legend row' : 'labels give its code'})`,
    unassignedColumns: [
      'floor',
      'sheet',
      'colour',
      'length_m',
      'share_pct',
      'labels',
      'labels_name',
      'legend_colour_of',
      'counted_once_m',
      'filed_under',
    ],
    gapColumns: ['floor', 'sheet', 'item', 'detail', 'next'],
    summaryColumns: [
      'description',
      'size',
      'unit',
      'quantity',
      'floors',
      'unit_price',
      'total',
    ],
    metre: 'm',
    each: 'each',
    unsized: 'unsized',
    allSizes: 'all sizes',
    measured: 'measured',
    filed: 'filed by labels',
    legendBasis: 'filed by legend colour',
    resembledBasis: 'filed by resemblance',
    resembledRemark: (key: string, system: string, d: number, within: number) =>
      `colour ${key}, not in the legend: it resembles ${system}'s swatch (${d}, within ${within}) and no other, and no label names it`,
    legendRemark: (key: string, row: string, several: boolean) =>
      `colour ${key}, the legend's colour for ${row}${several ? ': the row names several systems, so they are one combined row' : ''}`,
    overlapBasis: 'overlap: counted once',
    floorTotal: 'floor total, m',
    setTotal: 'all floors, m',
    buildingTotal: 'the building, m',
    floorApproved: 'floor total, approved quantity, m',
    setApproved: 'all floors, approved quantity, m',
    buildingApproved: 'the building, approved quantity, m',
    outsideTotal: 'outside the approved quantity, in no total, m',
    outsideRemark: (reason: string) =>
      `outside the approved quantity: ${reason}`,
    outsideItem: (name: string) => `${name} (outside the approved quantity)`,
    outsideFloor: (m: number) =>
      `${m} m outside the approved quantity, in no total: see the rows after the floors`,
    unassignedTotal: 'all floors: in no total',
    roles: {
      only: 'only sheet',
      general: 'general',
      detail: 'detail',
      apart: 'detail, kept apart',
      unplaced: 'detail, not placed',
      otherFloor: 'detail, on another floor',
      secondGeneral: 'general, not netted',
      alone: 'not netted',
      picture: 'picture page',
      none: 'not measured',
    },
    yes: 'yes',
    no: 'no',
    pass: 'pass',
    sizedBy: (l: number, w: number, c: number, a: number) =>
      [
        l ? `by label ${l} m` : '',
        a ? `along the run ${a} m` : '',
        w ? `by band width ${w} m` : '',
        c ? `by connection ${c} m` : '',
      ]
        .filter(Boolean)
        .join(', '),
    noSize: 'no size label or band width: see Gaps',
    bothSheets: (s: string) => `${s}: drawn on both sheets, counted once`,
    filedRemark: (key: string) =>
      `${key.startsWith('#') ? 'colour' : 'layer'} ${key}, not in the legend`,
    floorRemark: (m: number) =>
      `${m} m unassigned, in no total: see Unassigned`,
    storeysRemark: (n: number) =>
      `per storey; the Summary counts this floor ${n} times`,
    gap: {
      scale: 'scale',
      measured: 'measured',
      sizeLabels: 'size labels',
      layers: 'system layers',
      unsized: 'unsized',
      unassigned: 'unassigned',
      coverage: 'coverage',
      fit: 'overlap fit',
      notRead: 'not read',
      notMeasured: 'not measured',
      sums: 'sizes add up',
      counts: 'counted labels',
      open: 'open pipe',
    },
    openText: (name: string, m: number, systems: string, sheets: string) =>
      `${name}: ${m} m${systems ? ` (${systems})` : ''}, measured on ${sheets}: pipe whose building or floor is open, counted once and in no floor or building total`,
    openNext:
      "Ask the owner whose it is; then run summary again without --open on that floor's sheet",
    unsizedText: (s: string, m: number) => `${s}: ${m} m with no size`,
    unassignedText: (m: number, n: number) =>
      `${m} m in ${plural(n, 'colour')} the legend does not name, in no total: ask the owner once`,
    coverageText: (n: number) =>
      `no --overlap places this sheet, and its floor has ${n} sheets: pipe drawn on both may be counted twice`,
    apartText: (pct: number) =>
      `shares ${pct}% of its length with the general sheet, under 10%: it shows other pipe, so its rows are kept apart, not netted`,
    unplacedText:
      'overlap could not place it: its pipe is counted whole and its overlap is unknown',
    otherFloorText: (s: string, f: string, g: string, gf: string) =>
      `${s} (${f}) is netted on ${g} (${gf}). Net every sheet of ${f} in one overlap with ${f}'s general sheet.`,
    secondGeneralText: (s: string, f: string, g: string) =>
      `${s} (${f}) is the general sheet of another overlap than ${g}, ${f}'s general sheet: pipe drawn on both may be counted twice. Net every sheet of ${f} in one overlap with ${f}'s general sheet.`,
    pictureText: 'a picture page: nothing measured',
    noTotalsText: 'no lengths in this summary: nothing measured',
    pictureGap: (p: number) => `page ${p} is a picture: nothing measured`,
    noTotalsGap: (p: number) =>
      `page ${p}: no lengths in this summary: nothing measured`,
    unmatchedText: (m: number) =>
      `${m} m drawn on both sheets lies in systems this sheet's summary does not name: not taken off any row`,
    sumText: (s: number, a: number) =>
      `its sizes add up to ${s} m, its assigned total is ${a} m`,
    countedBasis: 'counted labels',
    tagsBasis: 'tags',
    tagText: (series: string, frame: string, legend: string | null) =>
      `${legend ? `${legend}: ` : ''}${series} tags${frame === 'none' ? ', no frame' : `, frame: ${frame}`}`,
    riserText: (series: string) => `${series} riser`,
    countOnceById: (n: number) =>
      `${n} drawn on two sheets, counted once by number`,
    countOnce: (n: number) => `${n} drawn on two sheets, counted once`,
    countLeftOut: (n: number) =>
      `${n} in the legend box or a box left out, not counted`,
    countNone: 'no label reads it: see Gaps',
    countNoneText: (t: string) =>
      `${t}: no label on the floor's sheets reads it exactly; its row is 0`,
    countNoneNext:
      "Run `drawing-axi labels <file.pdf> --match <text>` for how the sheet writes it, then labels --count again with that spelling as a variant: --count '<text>|<variant>'",
    countApartText: (n: number) =>
      `${n} sheets of this floor are counted and no --overlap places them on each other: a label drawn on both is counted on each`,
    countNoSummaryText:
      'no summary of this sheet is given, so no legend box is left out of its counts',
    rooms: 'Rooms',
    roomColumns: [
      'floor',
      'room',
      'count',
      'storeys',
      'building',
      'sheet',
      'remarks',
    ],
    allFloors: 'all floors',
    roomOnce: (n: number) => `${n} named on two sheets, counted once`,
    roomNone: 'no label on the floor names it',
    roomApartText: (n: number) =>
      `${n} sheets of this floor name rooms and no --overlap places them on each other: a room named on both is counted on each`,
    roomGap: 'rooms',
    roomStaleText: (p: number) =>
      `page ${p}: its summary was saved before it recorded where each room is named, so its rooms are not on the Rooms sheet: save it again`,
    notFiledColumns: ['not_filed'],
    headColumns: ['heads', 'per_head_m'],
    filingRow: 'filing rules',
    gapRisers: 'riser labels',
    risersText: (n: number) =>
      `${plural(n, 'riser label')} (tags and one-label risers) counted by no --counts save; run \`tags --save\` and pass it`,
    risersNext:
      'Run `drawing-axi tags <file.pdf> --save <tags.json>` on each sheet, then this command again with --counts <floor>=<tags.json>',
    gapNear: 'near spellings',
    nearText: (near: string, counted: string, n: number) =>
      `'${near}' near '${counted}' not counted (${n})`,
    nearNext: (counted: string, near: string) =>
      `If it names the same item, count it with --count '${counted}|${near}'; if not, leave it`,
    gapPerHead: 'pipe per head',
    perHeadText: (
      m: number,
      heads: number,
      per: number,
      lo: number,
      hi: number,
    ) =>
      `${m} m over ${plural(heads, 'head')}: ${per} m per head, outside ${lo}-${hi} m: check the pipe and the heads; nothing is changed`,
    gapKinds: 'label kinds',
    kindsText: (n: number, shown: string) =>
      `${plural(n, 'label kind')} on the sheet in no row, size, system or room: ${shown}`,
    kindsNext:
      "Count each with labels --count and --counts, add it with --rows, or give --not-quantity '<text>=<reason>'",
    gapNotes: 'notes that differ between sheets',
    notesText: (note: string, versions: string, words: string) =>
      `"${note}": ${versions}; the words that differ: ${words}`,
    notesNext:
      "Ask the owner which holds, as a design question; give --not-relevant '<words>=<reason>' for one that is not",
    notesUnread: (n: number) =>
      `${plural(n, 'summary', 'summaries')} saved before summaries kept the sheet's notes: their notes are not compared. Run summary again to compare them`,
    gapLevels: 'levels no sent sheet covers',
    levelsText: (ranges: string) =>
      `the level list names ${ranges}, and no floor of the bill and no sheet's title covers them`,
    levelsNext: `Ask the owner for their sheets; match the owner's words about where the work is (upper floors, ground floor, basements) to these levels. ${UNITS_EN}`,
  },
  he: {
    bill: 'כתב כמויות',
    coverage: 'כיסוי',
    unassigned: 'לא משויך',
    gaps: 'פערים והנחות',
    summary: 'סיכום לבניין',
    billColumns: [
      'סעיף',
      'קומה',
      'תיאור',
      'קוטר',
      'יחידה',
      'כמות',
      'מתוכה מתויג',
      "חפיפה שקוזזה (מ')",
      'מחיר יחידה',
      'סה"כ',
      'גיליון',
      'בסיס',
      'הערות',
    ],
    coverageColumns: [
      'קומה',
      'גיליון',
      'עמוד',
      'תפקיד',
      'מוקם',
      "אורך בגיליון (מ')",
      "לא משויך (מ')",
      "כללי (מ')",
      "פרט (מ')",
      "משותף (מ')",
      "נטו (מ')",
      'בדיקה',
    ],
    excludedColumns: ['אזורים שהושמטו', "הושמט (מ')", 'הושמט (%)'],
    outsideColumns: ['מחוץ לתצוגה הראשית'],
    labelColumns: ["שויך לפי תוויות (מ')", 'שויך לפי תוויות'],
    byLabel: (key: string, m: number, system: string, words: boolean) =>
      `${key} ${m} מ' כ-${system} (${words ? 'התוויות נוקבות בשורת המקרא שלו' : 'התוויות נותנות את הקוד שלו'})`,
    unassignedColumns: [
      'קומה',
      'גיליון',
      'צבע',
      "אורך (מ')",
      'חלק (%)',
      'תוויות',
      'שם לפי תוויות',
      'צבע מקרא של',
      "חפיפה שקוזזה (מ')",
      'שויך ל',
    ],
    gapColumns: ['קומה', 'גיליון', 'נושא', 'פירוט', 'צעד הבא'],
    summaryColumns: [
      'תיאור',
      'קוטר',
      'יחידה',
      'כמות',
      'קומות',
      'מחיר יחידה',
      'סה"כ',
    ],
    metre: "מ'",
    each: "יח'",
    unsized: 'ללא קוטר',
    allSizes: 'כל הקטרים',
    measured: 'נמדד',
    filed: 'שויך לפי תוויות',
    legendBasis: 'שויך לפי צבע המקרא',
    resembledBasis: 'שויך לפי דמיון',
    resembledRemark: (key: string, system: string, d: number, within: number) =>
      `צבע ${key}, לא במקרא: דומה לדוגמת ${system} (${d}, בתוך ${within}) ולא לאחרת, ואין תווית שמציינת אותו`,
    legendRemark: (key: string, row: string, several: boolean) =>
      `צבע ${key}, צבע המקרא של ${row}${several ? ': השורה מונה כמה מערכות, ולכן הן שורה משולבת אחת' : ''}`,
    overlapBasis: 'חפיפה: נספר פעם אחת',
    floorTotal: 'סה"כ קומה (מ\')',
    setTotal: 'סה"כ כל הקומות (מ\')',
    buildingTotal: 'סה"כ לבניין (מ\')',
    floorApproved: 'סה"כ קומה, כמות מאושרת (מ\')',
    setApproved: 'סה"כ כל הקומות, כמות מאושרת (מ\')',
    buildingApproved: 'סה"כ לבניין, כמות מאושרת (מ\')',
    outsideTotal: "מחוץ לכמות המאושרת ולכל סיכום (מ')",
    outsideRemark: (reason: string) => `מחוץ לכמות המאושרת: ${reason}`,
    outsideItem: (name: string) => `${name} (מחוץ לכמות המאושרת)`,
    outsideFloor: (m: number) =>
      `${m} מ' מחוץ לכמות המאושרת ולכל סיכום: ראו בשורות שאחרי הקומות`,
    unassignedTotal: 'כל הקומות: מחוץ לכל סיכום',
    roles: {
      only: 'גיליון יחיד',
      general: 'כללי',
      detail: 'פרט',
      apart: 'פרט, נשמר בנפרד',
      unplaced: 'פרט, לא מוקם',
      otherFloor: 'פרט, בקומה אחרת',
      secondGeneral: 'כללי, לא קוזז',
      alone: 'לא קוזז',
      picture: 'גיליון תמונה',
      none: 'לא נמדד',
    },
    yes: 'כן',
    no: 'לא',
    pass: 'תקין',
    sizedBy: (l: number, w: number, c: number, a: number) =>
      [
        l ? `לפי תווית ${l} מ'` : '',
        a ? `along the run ${a} m` : '',
        w ? `לפי רוחב פס ${w} מ'` : '',
        c ? `לפי חיבור ${c} מ'` : '',
      ]
        .filter(Boolean)
        .join(', '),
    noSize: 'אין תווית קוטר או רוחב פס: ראו פערים',
    bothSheets: (s: string) => `${s}: מצויר בשני הגיליונות, נספר פעם אחת`,
    filedRemark: (key: string) =>
      `${key.startsWith('#') ? 'צבע' : 'שכבה'} ${key}, לא במקרא`,
    floorRemark: (m: number) => `${m} מ' לא משויכים, מחוץ לסיכום: ראו לא משויך`,
    storeysRemark: (n: number) =>
      `לקומה אחת; בסיכום לבניין הקומה נספרת ${n} פעמים`,
    gap: {
      scale: 'קנה מידה',
      measured: 'הגדרות מדידה',
      sizeLabels: 'תוויות קוטר',
      layers: 'שכבות המערכת',
      unsized: 'ללא קוטר',
      unassigned: 'לא משויך',
      coverage: 'כיסוי',
      fit: 'התאמת חפיפה',
      notRead: 'לא נקרא',
      notMeasured: 'לא נמדד',
      sums: 'סכום הקטרים',
      counts: 'ספירת תוויות',
      open: 'צנרת פתוחה',
    },
    openText: (name: string, m: number, systems: string, sheets: string) =>
      `${name}: ${m} מ'${systems ? ` (${systems})` : ''}, נמדד ב-${sheets}: צנרת שהבניין או הקומה שלה פתוחים, נספרת פעם אחת ומחוץ לכל סיכום קומה או בניין`,
    openNext:
      'לשאול את הבעלים של מי היא; אחר כך להריץ summary שוב בלי --open על הגיליון של הקומה הזו',
    unsizedText: (s: string, m: number) => `${s}: ${m} מ' ללא קוטר`,
    unassignedText: (m: number, n: number) =>
      `${m} מ' ב-${n} צבעים שאינם במקרא, מחוץ לכל סיכום: לשאול את הבעלים פעם אחת`,
    coverageText: (n: number) =>
      `אין --overlap שממקם את הגיליון, ובקומה ${n} גיליונות: צנרת המצוירת בשניהם עלולה להיספר פעמיים`,
    apartText: (pct: number) =>
      `חולק ${pct}% מאורכו עם הגיליון הכללי, פחות מ-10%: הוא מציג צנרת אחרת, ולכן שורותיו נשמרות בנפרד ולא קוזזו`,
    unplacedText:
      'החפיפה לא מיקמה אותו: הצנרת שלו נספרת במלואה והחפיפה אינה ידועה',
    otherFloorText: (s: string, f: string, g: string, gf: string) =>
      `${s} (${f}) קוזז על ${g} (${gf}). יש לקזז כל גיליון של ${f} בחפיפה אחת עם הגיליון הכללי של ${f}.`,
    secondGeneralText: (s: string, f: string, g: string) =>
      `${s} (${f}) הוא הגיליון הכללי של חפיפה אחרת מזו של ${g}, הגיליון הכללי של ${f}: צנרת המצוירת בשניהם עלולה להיספר פעמיים. יש לקזז כל גיליון של ${f} בחפיפה אחת עם הגיליון הכללי של ${f}.`,
    pictureText: 'גיליון תמונה: לא נמדד דבר',
    noTotalsText: 'אין אורכים בסיכום הזה: לא נמדד דבר',
    pictureGap: (p: number) => `עמוד ${p} הוא תמונה: לא נמדד דבר`,
    noTotalsGap: (p: number) => `עמוד ${p}: אין אורכים בסיכום הזה: לא נמדד דבר`,
    unmatchedText: (m: number) =>
      `${m} מ' המצוירים בשני הגיליונות שייכים למערכות שסיכום הגיליון אינו מכיר: לא קוזזו מאף שורה`,
    sumText: (s: number, a: number) =>
      `סכום הקטרים ${s} מ', הסיכום המשויך ${a} מ'`,
    countedBasis: 'ספירת תוויות',
    tagsBasis: 'תגים',
    tagText: (series: string, frame: string, legend: string | null) =>
      `${legend ? `${legend}: ` : ''}תגי ${series}${frame === 'none' ? ', ללא מסגרת' : `, מסגרת ${frameHe(frame)}`}`,
    riserText: (series: string) => `זקף ${series}`,
    countOnceById: (n: number) =>
      `${n} drawn on two sheets, counted once by number`,
    countOnce: (n: number) => `${n} מצוירות בשני גיליונות, נספרו פעם אחת`,
    countLeftOut: (n: number) => `${n} בתיבת המקרא או בתיבה שהושמטה, לא נספרו`,
    countNone: 'אין תווית בנוסח הזה: ראו פערים',
    countNoneText: (t: string) =>
      `${t}: אין בגיליונות הקומה תווית בנוסח הזה בדיוק; השורה היא 0`,
    countNoneNext:
      "הריצו `drawing-axi labels <file.pdf> --match <text>` כדי לראות איך הגיליון כותב אותו, ואז labels --count שוב עם הכתיב הזה כחלופה: --count '<text>|<variant>'",
    countApartText: (n: number) =>
      `נספרו ${n} גיליונות של הקומה ואין --overlap שממקם אותם זה על זה: תווית המצוירת בשניהם נספרת בכל אחד`,
    countNoSummaryText:
      'לא ניתן סיכום של הגיליון, ולכן תיבת המקרא לא הושמטה מהספירה שלו',
    rooms: 'חדרים',
    roomColumns: ['קומה', 'חדר', 'כמות', 'קומות', 'לבניין', 'גיליון', 'הערות'],
    allFloors: 'כל הקומות',
    roomOnce: (n: number) => `${n} מסומנים בשני גיליונות, נספרו פעם אחת`,
    roomNone: 'אין בקומה תווית בשם הזה',
    roomApartText: (n: number) =>
      `${n} גיליונות של הקומה מציינים חדרים ואין --overlap שממקם אותם זה על זה: חדר המסומן בשניהם נספר בכל אחד`,
    roomGap: 'חדרים',
    roomStaleText: (p: number) =>
      `עמוד ${p}: הסיכום שלו נשמר לפני שתיעד היכן כל חדר מסומן, ולכן החדרים שלו אינם בגיליון החדרים: לשמור אותו מחדש`,
    notFiledColumns: ['תוויות שלא שויכו'],
    headColumns: ['ראשים', "צנרת לראש (מ')"],
    filingRow: 'כללי שיוך',
    gapRisers: 'תוויות זקפים',
    risersText: (n: number) =>
      `${n} תוויות זקפים (תגים וזקפים בתווית אחת) שאף שמירת --counts לא ספרה; להריץ \`tags --save\` ולצרף`,
    risersNext:
      'להריץ `drawing-axi tags <file.pdf> --save <tags.json>` לכל גיליון, ואז את הפקודה הזו שוב עם --counts <floor>=<tags.json>',
    gapNear: 'כתיב קרוב',
    nearText: (near: string, counted: string, n: number) =>
      `'${near}' קרוב ל-'${counted}' ולא נספר (${n})`,
    nearNext: (counted: string, near: string) =>
      `אם הוא אותו פריט, לספור אותו עם --count '${counted}|${near}'; אם לא, להשאיר`,
    gapPerHead: 'צנרת לראש',
    perHeadText: (
      m: number,
      heads: number,
      per: number,
      lo: number,
      hi: number,
    ) =>
      `${m} מ' ל-${heads} ראשים: ${per} מ' לראש, מחוץ לטווח ${lo}-${hi} מ': לבדוק את הצנרת ואת הראשים; דבר לא שונה`,
    gapKinds: 'סוגי תוויות',
    kindsText: (n: number, shown: string) =>
      `${n} סוגי תוויות בגיליון שאינם באף שורה, קוטר, מערכת או חדר: ${shown}`,
    kindsNext:
      "לספור כל אחד עם labels --count ו---counts, להוסיף עם --rows, או לתת --not-quantity '<text>=<reason>'",
    gapNotes: 'הערות שונות בין גיליונות',
    notesText: (note: string, versions: string, words: string) =>
      `"${note}": ${versions}; המילים השונות: ${words}`,
    notesNext:
      "לשאול את הבעלים מה נכון, כשאלת תכנון; לתת --not-relevant '<words>=<reason>' להערה שאינה רלוונטית",
    notesUnread: (n: number) =>
      n === 1
        ? 'סיכום אחד נשמר לפני שסיכום שמר את הערות הגיליון: ההערות שלו לא הושוו. להריץ summary שוב כדי להשוות אותן'
        : `${n} סיכומים נשמרו לפני שסיכום שמר את הערות הגיליון: ההערות שלהם לא הושוו. להריץ summary שוב כדי להשוות אותן`,
    gapLevels: 'מפלסים שאף גיליון שנשלח אינו מכסה',
    levelsText: (ranges: string) =>
      `רשימת המפלסים מונה את ${ranges}, ואף קומה בכתב הכמויות ואף כותרת גיליון אינן מכסות אותם`,
    levelsNext: `לבקש מהבעלים את הגיליונות שלהם; להתאים את דברי הבעלים על מיקום העבודה (קומות עליונות, קרקע, מרתפים) למפלסים האלה. ${UNITS_HE}`,
  },
} as const;

/** bill's own sheets, by the key of their title in WORDS. */
const OWN_SHEETS = [
  'bill',
  'summary',
  'rooms',
  'coverage',
  'unassigned',
  'gaps',
] as const;
type OwnSheet = (typeof OWN_SHEETS)[number];
/** Words whose text names one of bill's own sheets. */
type Retitled = 'noSize' | 'countNone' | 'floorRemark' | 'storeysRemark';
type Words = Omit<(typeof WORDS)[Lang], OwnSheet | Retitled> &
  Record<OwnSheet, string> & {
    noSize: string;
    countNone: string;
    floorRemark: (m: number) => string;
    storeysRemark: (n: number) => string;
  };

/**
 * What bill adds to its own sheet's title when the owner's --sheet takes
 * it, in each language: the sheet is the drawing's.
 */
const OWN_SUFFIX: Record<Lang, string> = { en: ' (drawing)', he: ' (שרטוט)' };
/** Excel keeps a sheet title to this many characters. */
const TITLE_MOST = 31;

/**
 * The title bill gives its own sheet when the owner's --sheet takes it: its
 * own title and the suffix of its language, cut to Excel's 31 characters.
 */
export function ownAlternative(title: string, lang: Lang): string {
  return `${title}${OWN_SUFFIX[lang]}`.slice(0, TITLE_MOST).trimEnd();
}

/**
 * The cell texts that name a sheet bill retitled, naming it by its new
 * title. A sheet kept under its own title keeps the texts WORDS writes.
 */
const RETITLED_TEXTS: Record<
  Lang,
  Partial<Record<OwnSheet, (t: string) => Partial<Words>>>
> = {
  en: {
    gaps: (t) => ({
      noSize: `no size label or band width: see ${t}`,
      countNone: `no label reads it: see ${t}`,
    }),
    unassigned: (t) => ({
      floorRemark: (m: number) => `${m} m unassigned, in no total: see ${t}`,
    }),
    summary: (t) => ({
      storeysRemark: (n: number) =>
        `per storey; the ${t} sheet counts this floor ${n} times`,
    }),
  },
  he: {
    gaps: (t) => ({
      noSize: `אין תווית קוטר או רוחב פס: ראו ${t}`,
      countNone: `אין תווית בנוסח הזה: ראו ${t}`,
    }),
    unassigned: (t) => ({
      floorRemark: (m: number) => `${m} מ' לא משויכים, מחוץ לסיכום: ראו ${t}`,
    }),
    summary: (t) => ({
      storeysRemark: (n: number) =>
        `לקומה אחת; בגיליון ${t} הקומה נספרת ${n} פעמים`,
    }),
  },
};

/** A tag frame's geometry in Hebrew: circle, N corners, turned, other. */
const frameHe = (frame: string): string =>
  frame === 'circle'
    ? '\u05e2\u05d9\u05d2\u05d5\u05dc'
    : frame
        .replace(/^(\d+) corners/, '$1 \u05e4\u05d9\u05e0\u05d5\u05ea')
        .replace(', turned', ', \u05de\u05e1\u05d5\u05d1\u05d1')
        .replace(
          'other outline',
          '\u05e7\u05d5 \u05de\u05ea\u05d0\u05e8 \u05d0\u05d7\u05e8',
        );

interface SheetIn {
  /** The argument's place, from 1, for messages. */
  index: number;
  floor: string;
  file: string;
  page: number;
  key: string;
  doc: Json;
  picture: boolean;
  measured: boolean;
  assigned: number;
  unassignedM: number;
}

interface OverlapIn {
  index: number;
  doc: Json;
  general: SheetIn;
  details: Array<{
    sheet: SheetIn;
    doc: Json;
    placed: boolean;
    detailM: number;
    sharedM: number;
    /** Placed and sharing enough to be the same pipe drawn again. */
    netted: boolean;
    /** Netted only as a view at the general sheet's scale. */
    sameScale: boolean;
  }>;
}

// Match both ends of a piece in the general sheet's coordinates. Each
// earlier place can match at most once on each subsequent sheet.
function frameLines(
  sheets: SheetIn[],
  overlaps: OverlapIn[],
  nameOf: (s: SheetIn) => string,
) {
  const fits = new Map<string, { general: string; t: Transform }>();
  for (const o of overlaps)
    for (const d of o.details) {
      if (!d.placed || d.sheet.floor !== o.general.floor) continue;
      const fit = (d.doc.fit as Json | undefined)?.transform as
        | Json
        | undefined;
      if (fit)
        fits.set(d.sheet.key, {
          general: o.general.key,
          t: { a: num(fit.a), b: num(fit.b), tx: num(fit.tx), ty: num(fit.ty) },
        });
    }
  type Point = [number, number];
  type Piece = { start: Point; end: Point };
  const gap = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const separation = (a: Piece, b: Piece) =>
    Math.min(
      Math.max(gap(a.start, b.start), gap(a.end, b.end)),
      Math.max(gap(a.start, b.end), gap(a.end, b.start)),
    );
  const seen = new Map<string, Piece[]>();
  const framed = new Map<
    string,
    {
      caption: string;
      section: string;
      count: number;
      length: number;
      sheets: Set<string>;
    }
  >();
  const ordered = sheets
    .filter((s) => !fits.has(s.key))
    .concat(sheets.filter((s) => fits.has(s.key)));
  for (const s of ordered) {
    // Match all pens of one kind together so an exact repeat in a later
    // row takes precedence over a nearby piece in an earlier row.
    const matching = new Map<string, Json[]>();
    for (const r of rows(s.doc, 'items')) {
      const group = JSON.stringify([
        r.caption,
        r.code,
        r.section,
        r.selector,
        r.inner,
        r.width_m,
        r.inner_width_m,
      ]);
      const batch = matching.get(group) ?? [];
      batch.push(r);
      matching.set(group, batch);
    }
    for (const batch of matching.values()) {
      const r = batch[0] as Json;
      const length =
        s.doc.item_nested === 'inner' && typeof r.inner_length_m === 'number'
          ? 'inner_length_m'
          : 'length_m';
      const key = JSON.stringify([
        r.caption,
        r.code,
        r.section,
        r.selector,
        r.inner,
        r.width_m,
      ]);
      const item = framed.get(key) ?? {
        caption: text(r.caption),
        section: text(r.section),
        count: 0,
        length: 0,
        sheets: new Set<string>(),
      };
      const at = fits.get(s.key);
      const register = (p: Json): Point =>
        at ? apply(at.t, num(p.x), num(p.y)) : [num(p.x), num(p.y)];
      const placeKey = JSON.stringify([
        at?.general ?? s.key,
        key,
        r.inner_width_m,
      ]);
      const earlier = seen.get(placeKey) ?? [];
      const available = new Set(earlier);
      const added: Piece[] = [];
      let shared = 0,
        duplicates = 0;
      const closest = (piece: Piece) => {
        let distance = Infinity;
        let match: Piece | undefined;
        for (const old of available) {
          const d = separation(piece, old);
          if (d <= SAME_LABEL && d < distance) {
            match = old;
            distance = d;
          }
        }
        return { distance, match };
      };
      // Give an exact repeat priority over a nearby parallel neighbour,
      // regardless of PDF order. A used match cannot absorb a second copy.
      const places = batch
        .flatMap((row) => rows(row, 'places'))
        .flatMap((p) => {
          if (!p.start || !p.end) return [];
          const piece = {
            start: register(p.start as Json),
            end: register(p.end as Json),
          };
          return [{ piece, length: num(p[length]), ...closest(piece) }];
        });
      for (const place of places.sort((a, b) => a.distance - b.distance)) {
        const same =
          place.match && available.has(place.match)
            ? place.match
            : place.match && closest(place.piece).match;
        if (same) {
          available.delete(same);
          shared += place.length;
          duplicates++;
        } else added.push(place.piece);
      }
      seen.set(placeKey, earlier.concat(added));
      const fresh =
        batch.reduce((n, row) => n + num(row.count), 0) - duplicates;
      item.count += fresh;
      if (fresh)
        item.length +=
          batch.reduce((n, row) => n + num(row[length]), 0) - shared;
      item.sheets.add(nameOf(s));
      framed.set(key, item);
    }
  }

  return framed;
}

const sheetKey = (file: string, page: number) => `${file}#${page}`;

/**
 * A saved page: a number, or "2 of 3" as `summary` saves a sheet with no
 * stroked lines. None given is page 1.
 */
const pageOf = (v: unknown): number =>
  (typeof v === 'string' ? Number(/^(\d+) of \d+$/.exec(v)?.[1]) : num(v)) || 1;

/**
 * Whether a summary is of a picture page. A sheet of fills and an empty page
 * save a `picture` key too: the path of the image `--out` wrote.
 */
const isPicture = (doc: Json): boolean =>
  'picture' in doc &&
  !('knockout_walls' in doc) &&
  doc.summary !== 'no lines on this page';

/** The boxes a summary's --exclude left out, as x0,y0,x1,y1; ... */
const excludedText = (doc: Json): string =>
  (Array.isArray(doc.excluded) ? doc.excluded : [])
    .filter(
      (b): b is number[] =>
        Array.isArray(b) &&
        b.length === 4 &&
        b.every((n) => typeof n === 'number'),
    )
    .map((b) => b.join(','))
    .join('; ');

/** Sheets named one by one in the `main view` check; Coverage holds all. */
const OUTSIDE_SHOWN = 4;

/**
 * A summary's line for pipe measured outside the sheet's main view, in the
 * title strip or the margin, such as a key plan: empty when none lies there,
 * or once its box is excluded or confirmed as drawing.
 */
const outsideText = (doc: Json): string =>
  typeof doc.outside_note === 'string' ? doc.outside_note : '';

/**
 * The measured pipe a summary's --exclude boxes left out, and its share of
 * the sheet's: the boxes' metres and the summary's own. Null for a sheet
 * that left none out, or a summary saved before it recorded them.
 */
function excludedShare(s: {
  doc: Json;
  assigned: number;
  unassignedM: number;
}): [number | null, number | null] {
  const out = s.doc.excluded_m;
  if (typeof out !== 'number' || !excludedText(s.doc)) return [null, null];
  const whole = out + s.assigned + s.unassignedM;
  return [round(out, 1), whole > 0 ? Math.round((out / whole) * 100) : 0];
}

/** "floor=file.json", or a file whose floor is its sheet's name. */
function splitArg(
  input: CommandInput,
  arg: string,
): { floor: string | null; file: string } {
  const m = /^([^=/\\]{1,60})=(.+)$/.exec(arg);
  if (m && !existsSync(resolvePath(input.io, arg)))
    return { floor: (m[1] as string).trim(), file: m[2] as string };
  return { floor: null, file: arg };
}

/** The route bill supports for changing what a saved summary gives it. */
const SUMMARY_ROUTE =
  "bill takes saved summaries unchanged: file a colour with --assign '#rrggbb=<system>', add counts with --rows, give a typical floor --storeys, add other sheets with --sheet, and run summary again to change what it measures.";

/**
 * A summary or overlap is taken only as the tool saved it: a file without
 * its seal, or with content the seal does not match, is refused, also with
 * --force, so no figure in the workbook comes from an edited copy.
 */
function checkSeal(
  doc: Json,
  what: string,
  file: string,
  command: string,
  route: string,
): void {
  if (sealedOk(doc)) return;
  const why =
    typeof doc.sealed === 'string'
      ? `was changed after \`drawing-axi ${command} --save\` wrote it`
      : `carries no seal, so it was not written by \`drawing-axi ${command} --save\` of this version; save it again`;
  throw new AxiError('unsupported', `${what} (${file}) ${why}. ${route}`);
}

function readSheets(input: CommandInput): SheetIn[] {
  if (input.positionals.length > MAX_FILES)
    throw usage(`Give at most ${MAX_FILES} summaries.`);
  const seen = new Set<string>();
  return input.positionals.map((arg, i) => {
    const what = `Summary ${i + 1}`;
    const { floor, file } = splitArg(input, arg);
    if (floor === '') throw usage(`${what} has an empty floor name before =.`);
    const doc = readJson(input, file, what);
    const name = text(doc.file);
    if (!name || !Array.isArray(doc.checks))
      throw new AxiError(
        'unsupported',
        `${what} is not a saved summary. Save one with \`drawing-axi summary <file.pdf> --save <sheet>.json\`.`,
      );
    checkSeal(doc, what, file, 'summary', SUMMARY_ROUTE);
    if (
      rows(doc, 'legend_left_out').length ||
      rows(doc, 'checks').some(
        (c) => c.check === 'legend rows left out' && c.result === 'fail',
      )
    )
      throw usage(
        `${what} has legend rows left out. Run summary again with a --legend box around the whole legend, or drop --legend to read it automatically.`,
      );
    const emptied = rows(doc, 'emptied').find((r) => {
      if (
        !(r.bySystem === true || text(r.why).startsWith('named by --empties'))
      )
        return false;
      const name = text(r.system);
      const system = rows(doc, 'systems').find(
        (group) => text(group.system) === name,
      );
      return (
        legendCaptions(doc).some(
          (caption) => outsideKey(caption) === outsideKey(name),
        ) ||
        (!!system &&
          (system.legend === true ||
            system.basis === 'legend-from' ||
            legendLinesTaken(doc, text(system.selector), true).length > 0))
      );
    });
    if (emptied)
      throw usage(
        `${what} has a legend system emptied with --empties. Save the summary again with its measured length, or use --outside-legend in bill if the drawing identifies another scope.`,
      );
    const page = pageOf(doc.page);
    const key = sheetKey(name, page);
    if (seen.has(key))
      throw usage(`${what} is the same sheet and page as an earlier one.`);
    seen.add(key);
    const totals = doc.totals as Json | null | undefined;
    return {
      index: i + 1,
      floor: floor ?? name.replace(/\.pdf$/i, ''),
      file: name,
      page,
      key,
      doc,
      picture: isPicture(doc),
      measured: !!totals && typeof totals === 'object',
      assigned: num(totals?.assigned),
      unassignedM: num(totals?.unassigned),
    };
  });
}

/** A system a summary asks about, moved to the sheet's unassigned colours. */
interface AskedSystem {
  system: string;
  key: string;
  labels: string[];
  length: number;
  labelledPct: number | null;
  /** Taken in with --confirm and filed under another system by --assign. */
  filed: boolean;
}

/**
 * The systems the summaries mark `asked` (a colour the legend does not list,
 * named by --system, whose labels lie on fewer of its runs than bill files a
 * colour by) go back among each sheet's unassigned colours, out of every
 * total, unless --confirm names them: the owner is asked first, as about
 * such a colour no one named. The saved summaries stay as sealed; only the
 * copy read here changes.
 *
 * An --assign that files such a system's colour (under it or under another
 * system) is refused unless --confirm names it too: filing the colour would
 * take the run into a total without the owner's word. With --confirm, an
 * --assign under the system itself files what --confirm takes in, and one
 * under another system files the run there, the owner's answer.
 */
function askedApart(
  input: CommandInput,
  sheets: SheetIn[],
  assign: ReadonlyMap<string, string>,
  heldTargets: readonly string[] = [],
): {
  asked: AskedSystem[];
  confirmedKeys: Set<string>;
  refiled: HeldFiling[];
} {
  const confirm = list(input.values, 'confirm').map((c) => c.trim());
  const askedNames = [
    ...new Set(
      sheets.flatMap((s) =>
        rows(s.doc, 'systems')
          .filter((y) => text(y.asked))
          .map((y) => text(y.system)),
      ),
    ),
  ];
  const same = (a: string, b: string) =>
    a.trim().toLowerCase() === b.trim().toLowerCase();
  // A --confirm may also name the system an --assign files a held colour
  // under (heldAssigns): the owner's answer to the bill's own question.
  const unknown = confirm.filter(
    (c) =>
      !askedNames.some((n) => same(n, c)) &&
      !heldTargets.some((n) => same(n, c)),
  );
  if (unknown.length)
    throw usage(
      `--confirm ${unknown.join(', ')} ${unknown.length === 1 ? 'names no asked system' : 'name no asked systems'}: the summaries ask about ${askedNames.length ? askedNames.join(', ') : 'none'}. Give a system as a summary's systems line writes it, after the owner says it is that pipe.`,
    );
  const confirmedOf = (y: Json) => confirm.some((c) => same(c, text(y.system)));
  // The --assign entries that file an asked system's colour: refused
  // without --confirm; with it, one naming another system files the run
  // there, and one naming the system itself is what --confirm takes in.
  const assigns = [...assign];
  const confirmedKeys = new Set<string>();
  const refiled = new Set<Json>();
  const refiledKeys = new Map<string, string>();
  for (const s of sheets)
    for (const y of rows(s.doc, 'systems')) {
      if (!text(y.asked)) continue;
      const system = text(y.system);
      const probe = { selector: text(y.selector) };
      assigns.forEach(([key, target], i) => {
        if (!filedRow(new Map([[key, target]]), probe)) return;
        if (!confirmedOf(y)) {
          const why = text(y.asked).split(': bill asks')[0];
          const runs = Array.isArray(y.label_runs) ? y.label_runs.length : 0;
          const reason = runs
            ? `labels on ${runs} of its runs, a colour the legend does not list`
            : why;
          throw usage(
            `--assign ${i + 1} files ${key} under ${target}, but ${system} is held for the owner (${reason}): its ${num(y.length_m)} m stay out of the totals until the owner answers. Ask in the answer; pass --confirm '${system}' ${same(target, system) ? 'only after the owner says it is that pipe' : `with this --assign only after the owner says it is ${target}`}.`,
          );
        }
        if (same(target, system)) confirmedKeys.add(key);
        else {
          refiled.add(y);
          refiledKeys.set(key, target);
        }
      });
    }
  const out = new Map<string, AskedSystem>();
  for (const s of sheets) {
    const asked = rows(s.doc, 'systems').filter(
      (y) => text(y.asked) && (!confirmedOf(y) || refiled.has(y)),
    );
    if (!asked.length) continue;
    const names = new Set(asked.map((y) => text(y.system)));
    const length = asked.reduce((t, y) => t + num(y.length_m), 0);
    const totals = s.doc.totals as Json | null | undefined;
    const measured = num(totals?.assigned) + num(totals?.unassigned) || length;
    s.doc = {
      ...s.doc,
      systems: rows(s.doc, 'systems').filter((y) => !names.has(text(y.system))),
      sizes: rows(s.doc, 'sizes').filter((z) => !names.has(text(z.group))),
      runs: rows(s.doc, 'runs').filter((r) => !names.has(text(r.group))),
      ...(totals && typeof totals === 'object'
        ? {
            totals: {
              ...totals,
              assigned: round(num(totals.assigned) - length, 2),
              unassigned: round(num(totals.unassigned) + length, 2),
            },
          }
        : {}),
      unassigned: [
        ...rows(s.doc, 'unassigned'),
        ...asked.map((y) => ({
          selector: text(y.selector),
          selector_parts: y.selector_parts,
          length_m: num(y.length_m),
          runs: num(y.runs),
          share_pct: Math.round((num(y.length_m) / measured) * 100),
          labels: text(y.labels) || '-',
          labels_name: text(y.labels_name) || '-',
          legend: false,
          labelled_m: num(y.labelled_m),
          run_labels: Array.isArray(y.run_labels) ? y.run_labels : [],
          label_runs: Array.isArray(y.label_runs) ? y.label_runs : [],
          asked_as: text(y.system),
        })),
      ],
    };
    s.assigned = round(s.assigned - length, 2);
    s.unassignedM = round(s.unassignedM + length, 2);
    for (const y of asked) {
      const key = rowKey(y);
      const e = out.get(key) ?? {
        system: text(y.system),
        key,
        labels: [],
        length: 0,
        labelledPct: null,
        filed: refiled.has(y),
      };
      out.set(key, e);
      e.length += num(y.length_m);
      for (const l of Array.isArray(y.run_labels)
        ? (y.run_labels as Json[])
        : [])
        if (text(l.label) && !e.labels.includes(text(l.label)))
          e.labels.push(text(l.label));
      e.labelledPct =
        e.length > 0 ? round((num(y.labelled_m) / e.length) * 100, 1) : null;
    }
  }
  return {
    asked: [...out.values()],
    confirmedKeys,
    refiled: [...refiledKeys].map(([key, system]) => ({ key, system })),
  };
}

/** A colour or layer the bill holds for the owner, and the system it is filed under. */
interface HeldFiling {
  key: string;
  system: string;
}

/**
 * An --assign that files a colour the bill would itself hold for the owner:
 * without that --assign, the colour's labels would file it, but they lie on
 * fewer of its runs than --min-label-runs (a `run` question, labelEvidence),
 * so the bill keeps it out of every total and asks. Filing it with --assign
 * would take the run into a total without the owner's word, as filing an
 * asked system's colour would (askedApart). Each is refused unless --confirm
 * names the system the --assign files it under, given only after the owner
 * says the run is that pipe. The colours the legend files are filed first,
 * as bill files them; a colour whose labels the bill files, or does not ask
 * about on its runs, is not held. A --min-label-runs under the default holds
 * what the default holds. Returns the held colours --assign files, each with
 * the system --confirm names.
 */
function heldAssigns(
  input: CommandInput,
  sheets: readonly SheetIn[],
  assign: ReadonlyMap<string, string>,
  rules: FilingRules,
): HeldFiling[] {
  if (!assign.size) return [];
  const base = new Map<string, string>();
  for (const [key, f] of legendColourFilings(sheets, base))
    base.set(key, f.system);
  const minRuns = Math.max(rules.labelRuns ?? LABEL_RUNS, LABEL_RUNS);
  const held = labelEvidence(
    sheets.map((s) => s.doc),
    base,
    { ...rules, labelRuns: minRuns },
  ).questions.filter((q) => q.reason === 'run');
  if (!held.length) return [];
  const confirm = list(input.values, 'confirm').map((c) =>
    c.trim().toLowerCase(),
  );
  const targets: HeldFiling[] = [];
  [...assign].forEach(([key, target], i) => {
    const one = new Map([[key, target]]);
    const q = held.find((h) =>
      sheets.some((s) =>
        rows(s.doc, 'unassigned').some(
          (u) => rowKey(u) === h.key && filedRow(one, u),
        ),
      ),
    );
    if (!q) return;
    targets.push({ key, system: target });
    if (confirm.includes(target.trim().toLowerCase())) return;
    throw usage(
      `--assign ${i + 1} files ${key} under ${target}, but bill holds ${q.key} for the owner (its labels${q.rows.length ? ` name ${q.rows.join('; ')} but` : ''} lie on fewer than ${minRuns} of its runs, a colour the legend does not list): its ${round(q.length, 2)} m stay out of the totals until the owner answers. Ask in the answer; pass --confirm '${target}' with this --assign only after the owner says it is ${target}.`,
    );
  });
  return targets;
}

/**
 * The colours a --min-label-runs under the default files by their labels
 * where the default holds them for the owner: filing one so is an --assign
 * of it, and needs --confirm as heldAssigns does. Each with the system
 * --confirm names: the one its labels name, or the asked system whose colour
 * it is (askedApart), with the question the default asks.
 */
function loweredFilings(
  sheets: readonly SheetIn[],
  assign: ReadonlyMap<string, string>,
  rules: FilingRules,
): Array<HeldFiling & { confirm: string; question: LabelQuestion }> {
  if ((rules.labelRuns ?? LABEL_RUNS) >= LABEL_RUNS) return [];
  const base = new Map(assign);
  for (const [key, f] of legendColourFilings(sheets, base))
    base.set(key, f.system);
  const docs = sheets.map((s) => s.doc);
  const held = labelEvidence(docs, base, {
    ...rules,
    labelRuns: LABEL_RUNS,
  }).questions.filter((q) => q.reason === 'run');
  if (!held.length) return [];
  return labelEvidence(docs, base, rules).filings.flatMap((f) => {
    const question = held.find((q) => q.key === f.key);
    if (!question) return [];
    const asked = docs
      .flatMap((d) => rows(d, 'unassigned'))
      .filter((u) => rowKey(u) === f.key)
      .map((u) => text(u.asked_as))
      .find(Boolean);
    return [{ key: f.key, system: f.code, confirm: asked ?? f.code, question }];
  });
}

/** Refuses each of loweredFilings that --confirm does not name. */
function checkLowered(
  input: CommandInput,
  lowered: ReturnType<typeof loweredFilings>,
  rules: FilingRules,
): void {
  const confirm = list(input.values, 'confirm').map((c) =>
    c.trim().toLowerCase(),
  );
  const open = lowered.filter(
    (l) => !confirm.includes(l.confirm.trim().toLowerCase()),
  );
  const [first] = open;
  if (!first) return;
  const { question: q } = first;
  const others = open
    .slice(1)
    .map(
      (l) => `${l.key} under ${l.confirm} (${round(l.question.length, 2)} m)`,
    );
  throw usage(
    `--min-label-runs ${rules.labelRuns} files ${first.key} under ${first.system}, but bill holds ${q.key} for the owner (its labels${q.rows.length ? ` name ${q.rows.join('; ')} but` : ''} lie on fewer than ${LABEL_RUNS} of its runs, a colour the legend does not list): its ${round(q.length, 2)} m stay out of the totals until the owner answers. Ask in the answer; pass --confirm '${first.confirm}' with this --min-label-runs only after the owner says it is ${first.confirm}.${others.length ? ` It files ${others.length} more the same way, each needing its own --confirm: ${others.join('; ')}.` : ''}`,
  );
}

// Summaries know which layers --system protects, including a labelled
// loop or one touched by another system. Replay just the affected layer
// comparisons using the joined geometry that each summary retained.
function outlineMatches(doc: Json, general: SheetIn) {
  const notes = rows(doc, 'note_runs');
  if (!notes.length) return null;
  const charge = frameBudget(
    'Too many overlap candidates around notes. Limit the detail region.',
  );
  const earlier = new Map<string, GroupedRun[]>();
  const near = paperMm(num((doc.settings as Json).near_mm));
  const updated = new Map<string, Json[]>();
  const placedRun = (r: Json, transform?: Transform): GroupedRun => {
    const point = (p: unknown) => {
      const [x, y] = p as [number, number];
      return transform ? apply(transform, x, y) : ([x, y] as const);
    };
    const [x0, y0] = point(r.from),
      [x1, y1] = point(r.to);
    return {
      x0,
      y0,
      x1,
      y1,
      length: Math.hypot(x1 - x0, y1 - y0),
      parts: 1,
      group: 0,
      edge: 0,
      drawn: [],
    };
  };
  const affected = new Set(notes.map((r) => text(r.system)));
  const original = rows(doc, 'runs');
  const choose = (sheet: SheetIn, filtered: Json[]): Json[] => {
    const raw = notes.filter(
      (n) =>
        n.sheet === sheet.file && pageOf(n.page) === sheet.page && !n.filtered,
    );
    const restore = new Set<string>();
    const mixed = rows(sheet.doc, 'outline_runs').filter((r) =>
      affected.has(text(r.selector)),
    );
    const mixedKeys = new Set(mixed.map((r) => text(r.selector)));
    const area = doc.settings as Area;
    function included(r: Json) {
      if (sheet === general) return true;
      const { x0, x1, y0, y1 } = placedRun(r);
      return inArea(area, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    for (const selector of new Set(raw.map((n) => text(n.system)))) {
      if (
        rows(sheet.doc, 'set_aside').some(
          (row) => row.kind === 'note frame' && row.selector === selector,
        )
      )
        continue;
      const listed = rows(sheet.doc, 'unassigned').some(
        (r) => r.selector === selector,
      );
      const named = rows(sheet.doc, 'systems').some(
        (r) =>
          r.selector === selector ||
          r.selector === layerOf(selector) ||
          text(r.selector).startsWith(`${selector} `) ||
          // A literal layer name can itself contain '+'. Identify members
          // of combined systems from the layers the summary measured.
          (text(r.selector).includes('+') &&
            rows(sheet.doc, 'runs').some(
              (run) =>
                run.group === r.system && run.layer === layerOf(selector),
            )),
      );
      if (listed || named) restore.add(selector);
    }
    return [
      ...filtered.filter(
        (r) => !mixedKeys.has(text(r.system)) && !restore.has(text(r.system)),
      ),
      ...raw.filter((r) => restore.has(text(r.system))),
      ...mixed
        .filter(included)
        .map((r) => ({ ...r, system: r.selector, sheet: sheet.file })),
    ];
  };
  function remember(runs: Json[], transform?: Transform) {
    for (const r of runs) {
      const key = text(r.system);
      const list = earlier.get(key) ?? [];
      list.push(placedRun(r, transform));
      earlier.set(key, list);
    }
  }
  remember(
    choose(
      general,
      notes.filter((n) => n.filtered),
    ),
  );
  return {
    runs: () => [
      ...original.filter(
        (r) => !updated.has(text(r.sheet)) || !affected.has(text(r.system)),
      ),
      ...[...updated.values()].flat(),
    ],
    resolve: (sheet: SheetIn, fit: Json) => {
      const before = original.filter(
        (r) => r.sheet === sheet.file && affected.has(text(r.system)),
      );
      let detail = -before.reduce((t, r) => t + num(r.length_m), 0);
      let shared = -before.reduce((t, r) => t + num(r.shared_m), 0);
      const transform = fit.transform as Transform;
      const current = choose(sheet, before);
      const effective = current.map((r) => {
        const cover = earlier.get(text(r.system)) ?? [];
        charge(1 + cover.length);
        const at = placedRun(r, transform);
        const m = num(r.length_m),
          same = m * alongsideShare([at], cover, near);
        detail += m;
        shared += same;
        return { ...r, shared_m: same };
      });
      updated.set(sheet.file, effective);
      remember(current, transform);
      return { detail, shared };
    },
  };
}

function readOverlaps(input: CommandInput, sheets: SheetIn[]): OverlapIn[] {
  const byKey = new Map(sheets.map((s) => [s.key, s] as const));
  const taken = new Map<string, number>();
  return list(input.values, 'overlap').map((file, i) => {
    const what = `Overlap ${i + 1}`;
    const doc = readJson(input, file, what);
    const general = doc.general as Json | undefined;
    if (!general || !text(general.file) || !Array.isArray(doc.details))
      throw new AxiError(
        'unsupported',
        `${what} is not a saved overlap. Save one with \`drawing-axi overlap <general.pdf> <detail.pdf> --save overlap.json\`.`,
      );
    checkSeal(
      doc,
      what,
      file,
      'overlap',
      'bill takes saved overlaps unchanged; run overlap again to change what it nets.',
    );
    const find = (d: Json, role: string): SheetIn => {
      const s = byKey.get(sheetKey(text(d.file), pageOf(d.page)));
      if (!s)
        throw usage(
          `${what} nets a ${role} sheet that no summary given holds. Give a saved summary of each sheet it names.`,
        );
      return s;
    };
    const g = find(general, 'general');
    // Box order has no effect. An older overlap used the whole general
    // sheet and cannot establish the shared length of a clipped summary.
    const exclusions = (sheet: Json) =>
      [
        ...new Set(
          (Array.isArray(sheet.excluded) ? sheet.excluded : []).map((b) =>
            JSON.stringify(b),
          ),
        ),
      ].sort();
    if (
      general.sheet_key !== g.doc.sheet_key ||
      JSON.stringify(exclusions(general)) !== JSON.stringify(exclusions(g.doc))
    )
      throw usage(
        `${what} and its general summary have different sheets or exclusions. Run overlap again with --general-summary <summary.json>.`,
      );
    const outlines = outlineMatches(doc, g);
    const details = rows(doc, 'details').map((d) => {
      const sheet = find(d, 'detail');
      const had = taken.get(sheet.key);
      if (had !== undefined)
        throw usage(
          `${what} nets a detail sheet that overlap ${had} already nets. Net each detail once, with every detail of a floor in one overlap call.`,
        );
      taken.set(sheet.key, i + 1);
      const placed = d.placed === true;
      const extra = placed ? outlines?.resolve(sheet, d.fit as Json) : null;
      const detailM = num(d.detail_m) + (extra?.detail ?? 0);
      const sharedM = num(d.shared_m) + (extra?.shared ?? 0);
      const fitScale = (d.fit as Json | null | undefined)?.scale;
      // Two views of one floor at one scale, such as a floor and its
      // ceiling, share few runs, and each is drawn twice: net it, whatever
      // the share. APART keeps apart only a detail at another scale.
      const atScale =
        typeof fitScale === 'number' && Math.abs(fitScale - 1) <= SAME_SCALE;
      const enough = sharedM >= APART * detailM;
      const netted = placed && detailM > 0 && (enough || atScale);
      return {
        sheet,
        doc: d,
        placed,
        detailM,
        sharedM,
        netted,
        sameScale: netted && !enough,
      };
    });
    const measured = outlines ? { ...doc, runs: outlines.runs() } : doc;
    return { index: i + 1, doc: measured, general: g, details };
  });
}

/** A legend caption's saved place and a label's middle this close, in points, are one label. */
const CAPTION_NEAR = 3;
/** Labels of one text this close on the general sheet's paper, in points (3 mm), are one place drawn on two sheets. */
const SAME_LABEL = (3 * 72) / 25.4;

interface CountsIn {
  index: number;
  /** The command that counted the places, kept distinct when netting. */
  kind: 'counted' | 'tags' | 'symbols';
  floor: string;
  file: string;
  page: number;
  key: string;
  doc: Json;
  /** The summary of the same sheet, when one is given. */
  summary: SheetIn | null;
  /** The save left its own legend box out already, so no summary is needed for that. */
  ownLegend: boolean;
  rows: Array<{
    text: string;
    size: string | null;
    ids?: Map<[number, number], string>;
    /** Places outside the legend box and the boxes the summary left out. */
    places: Array<[number, number]>;
    leftOut: number;
  }>;
  /**
   * The near spellings a `labels --count` save listed and did not count,
   * outside the legend box and the boxes left out: the text counted, the
   * spelling, and its places.
   */
  near: Array<{ text: string; near: string; n: number }>;
}

const inBoxes = (boxes: number[][], x: number, y: number): boolean =>
  boxes.some(
    (b) =>
      x >= (b[0] as number) &&
      x <= (b[2] as number) &&
      y >= (b[1] as number) &&
      y <= (b[3] as number),
  );

/**
 * Whether a place on a summary's sheet lies aside from the drawing: outside
 * its main view (a title strip or margin), in its legend box, or in a box it
 * left out.
 */
function asideOf(doc: Json): (x: number, y: number) => boolean {
  const view = boxArray((doc.main_view as Json | null | undefined)?.box);
  const legend = boxArray(doc.legend_box);
  const out = (
    Array.isArray(doc.excluded) ? doc.excluded.map(boxArray) : []
  ).filter((b): b is number[] => b !== null);
  return (x, y) =>
    (!!view && !inBoxes([view], x, y)) ||
    (!!legend && inBoxes([legend], x, y)) ||
    inBoxes(out, x, y);
}

/**
 * Whether a near spelling can name the item counted: it has two letters (a
 * lone letter or a number is a mark; F.D is an item), and it is no label of
 * another pipe size (CW Ø25 near CW Ø32 sizes two pipes, it does not spell
 * one item).
 */
function spellsItem(near: string, counted: string): boolean {
  if ((near.match(/\p{L}/gu) ?? []).length < 2) return false;
  const a = sizeOf(near);
  const b = sizeOf(counted);
  return !(a && b && a !== b);
}

/** A saved box as [x0, y0, x1, y1], or null. */
const boxArray = (v: unknown): number[] | null =>
  Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number')
    ? (v as number[])
    : null;

/** A saved point [x, y], or null. */
const pointOf = (p: unknown): [number, number] | null =>
  Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number'
    ? [p[0], p[1]]
    : p !== null &&
        typeof p === 'object' &&
        typeof (p as Json).x === 'number' &&
        typeof (p as Json).y === 'number'
      ? [(p as Json).x as number, (p as Json).y as number]
      : null;

/**
 * The rows of a `tags --save`: a row per series, size and frame, its places
 * those of its tags, and a row per series and size of the risers written as
 * one label.
 */
function tagRows(
  doc: Json,
  w: Words,
): Array<{
  text: string;
  size: string | null;
  names: Set<string>;
  ids?: Map<[number, number], string>;
  places: Array<[number, number]>;
}> {
  const out: ReturnType<typeof tagRows> = rows(doc, 'tags').map((r) => {
    const ids = new Map<[number, number], string>();
    const series = text(r.series);
    const size = text(r.size) || null;
    const frame = text(r.frame) || 'none';
    const places = rows(doc, 'places')
      .filter(
        (p) =>
          text(p.series) === series &&
          (text(p.size) || null) === size &&
          (text(p.frame) || 'none') === frame,
      )
      .map((p) => {
        const place = pointOf(p);
        if (place) ids.set(place, text(p.tag));
        return place;
      })
      .filter((p): p is [number, number] => p !== null);
    return {
      text: w.tagText(series, frame, text(r.legend) || null),
      size,
      names: new Set<string>(),
      places,
      ids,
    };
  });
  for (const r of rows(doc, 'risers')) {
    const series = text(r.series);
    const size = text(r.size) || null;
    out.push({
      text: w.riserText(series),
      size,
      names: new Set<string>(),
      places: rows(doc, 'riser_places')
        .filter(
          (p) => text(p.series) === series && (text(p.size) || null) === size,
        )
        .map(pointOf)
        .filter((p): p is [number, number] => p !== null),
    });
  }
  return out;
}

/**
 * --counts '<floor>=<counts.json>': a sheet's `labels --count --save` or
 * `tags --save`. Its places in the legend box of the sheet's summary, or in
 * a box the summary left out, are the legend's samples and the boxes the
 * owner left out: they are not counted.
 */
function readCounts(
  input: CommandInput,
  sheets: SheetIn[],
  w: Words,
): CountsIn[] {
  const specs = list(input.values, 'counts');
  if (specs.length > MAX_FILES)
    throw usage(`Give at most ${MAX_FILES} --counts files.`);
  const byKey = new Map(sheets.map((s) => [s.key, s] as const));
  const seen = new Set<string>();
  return specs.map((arg, i) => {
    const what = `Counts ${i + 1}`;
    const { floor, file } = splitArg(input, arg);
    if (floor === '') throw usage(`${what} has an empty floor name before =.`);
    const doc = readJson(input, file, what);
    const name = text(doc.file);
    const kind = Array.isArray(doc.counts)
      ? 'counted'
      : Array.isArray(doc.tags)
        ? 'tags'
        : Array.isArray(doc.symbols) && Array.isArray(doc.bill_counts)
          ? 'symbols'
          : null;
    if (!kind && Array.isArray(doc.symbols))
      throw new AxiError(
        'unsupported',
        `${what} needs sealed symbol counts. Run symbols with --for-bill --save and give that file to --counts.`,
      );
    if (!name || !kind)
      throw new AxiError(
        'unsupported',
        `${what} is not a saved label count or tag count. Save one with \`drawing-axi labels <file.pdf> --count '<text>' --save <counts.json>\` or \`drawing-axi tags <file.pdf> --save <tags.json>\`.`,
      );
    if (kind === 'tags' && !Array.isArray(doc.places))
      throw new AxiError(
        'unsupported',
        `${what} is a tags --each save, which bill does not price. Save the tags again without --each.`,
      );
    checkSeal(
      doc,
      what,
      file,
      kind === 'symbols'
        ? 'symbols --for-bill'
        : kind === 'tags'
          ? 'tags'
          : 'labels --count',
      kind === 'symbols'
        ? 'Save the symbols again with --for-bill.'
        : kind === 'tags'
          ? 'bill takes saved tags unchanged; run tags again to change what it counts.'
          : 'bill takes saved counts unchanged; run labels --count again to change what it counts.',
    );
    const page = pageOf(doc.page);
    const key = sheetKey(name, page);
    if (seen.has(`${kind}|${key}`))
      throw usage(
        kind === 'symbols'
          ? `${what} repeats a symbols save. Give one per sheet and page.`
          : kind === 'tags'
            ? `${what} is the same sheet and page as an earlier --counts tags file. Give one tags save a sheet.`
            : `${what} is the same sheet and page as an earlier --counts file. Count every text of a sheet in one labels call.`,
      );
    seen.add(`${kind}|${key}`);
    const summary = byKey.get(key) ?? null;
    if (
      summary?.doc.sheet_key &&
      doc.sheet_key &&
      summary.doc.sheet_key !== doc.sheet_key
    )
      throw usage(
        `${what} and its summary come from different PDF revisions. Read the same file again for both.`,
      );
    const here = floor ?? summary?.floor ?? name.replace(/\.pdf$/i, '');
    if (summary && summary.floor !== here)
      throw usage(
        `${what} puts ${name} on floor ${here}, and its summary puts it on floor ${summary.floor}. Give one floor for a sheet.`,
      );
    // labels --count --keep-legend counted the legend box on purpose.
    const keepLegend =
      (doc.settings as Json | null | undefined)?.keep_legend === true;
    const legendBox =
      summary && !keepLegend ? boxArray(summary.doc.legend_box) : null;
    const excluded = summary
      ? (Array.isArray(summary.doc.excluded)
          ? summary.doc.excluded.map(boxArray)
          : []
        ).filter((b): b is number[] => b !== null)
      : [];
    if (kind === 'symbols') {
      if (!summary)
        throw usage(
          `${what} needs its sheet's summary to leave out legend and key samples.`,
        );
      const boxes = [
        ...excluded,
        ...rows(summary.doc, 'symbol_key')
          .map((k) => boxArray(k.box))
          .filter((b): b is number[] => !!b),
      ];
      if (legendBox) boxes.push(legendBox);
      return {
        index: i + 1,
        kind,
        floor: here,
        file: name,
        page,
        key,
        doc,
        summary,
        ownLegend: true,
        near: [],
        rows: rows(doc, 'bill_counts').map((r) => {
          if (!text(r.text) || !Array.isArray(r.places))
            throw new AxiError(
              'unsupported',
              `${what} has an invalid symbol count.`,
            );
          const places: Array<[number, number]> = [];
          for (const p of r.places) {
            if (
              !Array.isArray(p) ||
              !Number.isFinite(p[0]) ||
              !Number.isFinite(p[1])
            )
              throw new AxiError(
                'unsupported',
                `${what} has an invalid symbol position.`,
              );
            if (!inBoxes(boxes, p[0], p[1])) places.push([p[0], p[1]]);
          }
          return {
            text: text(r.text),
            size: text(r.size) || null,
            places,
            leftOut: r.places.length - places.length,
          };
        }),
      };
    }
    // A label the summary read as a legend line's caption is no sample: a
    // callout on the plan beside the legend can be read so.
    const captions = summary
      ? rows(summary.doc, 'legend').flatMap((l) => {
          const m = /^(-?[\d.]+),(-?[\d.]+)$/.exec(text(l.at));
          return m
            ? [
                {
                  text: countText(text(l.text)),
                  x: Number(m[1]),
                  y: Number(m[2]),
                },
              ]
            : [];
        })
      : [];
    const leftOut = (names: Set<string>, x: number, y: number): boolean =>
      inBoxes(excluded, x, y) ||
      (!!legendBox &&
        inBoxes([legendBox], x, y) &&
        !captions.some(
          (c) =>
            names.has(c.text) && Math.hypot(c.x - x, c.y - y) <= CAPTION_NEAR,
        ));
    const keep = (
      names: Set<string>,
      all: Array<[number, number]>,
    ): { places: Array<[number, number]>; leftOut: number } => {
      const kept = all.filter((p) => !leftOut(names, p[0], p[1]));
      return { places: kept, leftOut: all.length - kept.length };
    };
    if (kind === 'tags')
      return {
        index: i + 1,
        kind,
        floor: here,
        file: name,
        page,
        key,
        doc,
        summary,
        // A tag's legend sample is an empty frame, never a tag.
        ownLegend: true,
        near: [],
        rows: tagRows(doc, w).map((r) => ({
          text: r.text,
          size: r.size,
          ...(r.ids ? { ids: r.ids } : {}),
          ...keep(r.names, r.places),
        })),
      };
    return {
      index: i + 1,
      kind,
      floor: here,
      file: name,
      page,
      key,
      doc,
      summary,
      ownLegend: 'legend_box' in doc,
      near: rows(doc, 'near')
        .map((r) => {
          const all = (Array.isArray(r.places) ? r.places : [])
            .map(pointOf)
            .filter((p): p is [number, number] => p !== null);
          const spelt = text(r.near);
          return {
            text: text(r.text),
            near: spelt,
            n: keep(new Set([countText(spelt)]), all).places.length,
          };
        })
        .filter(
          (r) => r.text && r.near && r.n > 0 && spellsItem(r.near, r.text),
        ),
      rows: rows(doc, 'counts')
        .filter((c) => text(c.text))
        .map((c) => {
          const all = (Array.isArray(c.places) ? c.places : []).filter(
            (p): p is [number, number] =>
              Array.isArray(p) &&
              typeof p[0] === 'number' &&
              typeof p[1] === 'number',
          );
          const names = new Set(
            (Array.isArray(c.variants) ? c.variants : [c.text])
              .filter((v): v is string => typeof v === 'string')
              .map(countText),
          );
          const kept = all.filter((p) => !leftOut(names, p[0], p[1]));
          // The legend's samples labels --count left out itself.
          const own =
            typeof c.left_out === 'number' && c.left_out > 0 ? c.left_out : 0;
          return {
            text: text(c.text),
            size: text(c.size) || null,
            places: kept,
            leftOut: all.length - kept.length + own,
          };
        }),
    };
  });
}

/**
 * A room name, by default: a word of three letters or more, and no pipe size.
 * Codes such as a riser tag (R-2), a size (DN 75) or two letters (WC) are
 * left out; --room-names names the rooms to count instead.
 */
export const isRoomName = (name: string): boolean =>
  /\p{L}{3,}/u.test(name) &&
  !/(?:\b(?:DN|NB)\s*\d|[\u00D8\u2300]\s*\d)/iu.test(name);

interface RoomName {
  text: string;
  places: Array<[number, number]>;
}

/** A named closed face counts once. Older saves with only places still work. */
function roomNames(doc: Json): RoomName[] {
  const closed = rows(doc, 'rooms').filter((r) => Array.isArray(r.polygon));
  const byName = new Map<string, Array<[number, number]>>();
  for (const r of closed) {
    if (typeof r.x !== 'number' || typeof r.y !== 'number') continue;
    const name = countText(text(r.room));
    const list = byName.get(name) ?? [];
    if (!byName.has(name)) byName.set(name, list);
    list.push([r.x, r.y]);
  }
  return rows(doc, 'room_names').flatMap((r) => {
    const name = countText(text(r.room));
    if (!name) return [];
    const places = (Array.isArray(r.places) ? r.places : []).filter(
      (p): p is [number, number] =>
        Array.isArray(p) &&
        typeof p[0] === 'number' &&
        typeof p[1] === 'number',
    );
    if (!closed.length) return [{ text: name, places }];
    const at = new Map(
      places.map((p) => [`${Math.round(p[0])},${Math.round(p[1])}`, p]),
    );
    // Retain the label's sub-point coordinates for netting drawings of the same floor.
    const spacePlaces = (byName.get(name) ?? []).map(
      ([x, y]): [number, number] => at.get(`${x},${y}`) ?? [x, y],
    );
    return spacePlaces.length ? [{ text: name, places: spacePlaces }] : [];
  });
}

/** How many named spaces the summaries read before cross-sheet netting. */
const roomLabelsRead = (sheets: readonly SheetIn[]): number =>
  sheets.reduce(
    (t, s) =>
      t +
      roomNames(s.doc).reduce(
        (n, r) => n + (isRoomName(r.text) ? r.places.length : 0),
        0,
      ),
    0,
  );

/** Whether a summary names a room at a place. */
const namesRooms = (doc: Json): boolean =>
  roomNames(doc).some((r) => isRoomName(r.text) && r.places.length > 0);

/**
 * The Rooms sheet: each summary's named closed spaces, so
 * that two sheets of a floor are netted by position as counted labels are.
 * Written whenever a summary names a room (--no-rooms leaves it out), or
 * with --rooms. With --room-names only those names are counted, each with a
 * row on every floor; without, every name `isRoomName` takes. Without
 * --rooms, a summary saved before room_names is named in Gaps (stale), not
 * refused.
 */
function readRooms(
  input: CommandInput,
  sheets: SheetIn[],
): {
  rooms: CountsIn[];
  left: string[];
  asked: string[] | null;
  stale: SheetIn[];
} {
  const namesFlag = str(input.values, 'room-names');
  if (input.values['no-rooms'] === true) {
    if (input.values.rooms === true || namesFlag !== undefined)
      throw usage(
        '--no-rooms leaves the Rooms sheet out; leave out --rooms and --room-names with it.',
      );
    return { rooms: [], left: [], asked: null, stale: [] };
  }
  const asked0 = input.values.rooms === true || namesFlag !== undefined;
  if (!asked0 && !sheets.some((s) => namesRooms(s.doc)))
    return { rooms: [], left: [], asked: null, stale: [] };
  if (namesFlag === '') return { rooms: [], left: [], asked: [], stale: [] };
  const stale: SheetIn[] = [];
  const asked =
    namesFlag === undefined
      ? null
      : [...new Set(namesFlag.split('|').map(countText).filter(Boolean))];
  if (asked && !asked.length)
    throw usage(
      "--room-names takes the rooms to count, after |: --room-names 'WC|Bath'.",
    );
  const left = new Set<string>();
  const rooms = sheets.map((s): CountsIn => {
    if (!Array.isArray(s.doc.room_names) && rows(s.doc, 'rooms').length) {
      if (!asked0) stale.push(s);
      else
        throw new AxiError(
          'unsupported',
          `Summary ${s.index} (${s.file}) does not say where each room is named: it was saved by an earlier version. Run \`drawing-axi summary <file.pdf> --save <sheet>.json\` again.`,
        );
    }
    const found = roomNames(s.doc);
    for (const r of found) if (!asked && !isRoomName(r.text)) left.add(r.text);
    const kept = asked
      ? asked.map((name) => ({
          text: name,
          places: found.find((r) => r.text === name)?.places ?? [],
        }))
      : found.filter((r) => isRoomName(r.text));
    return {
      index: s.index,
      kind: 'counted' as const,
      floor: s.floor,
      file: s.file,
      page: s.page,
      key: s.key,
      doc: s.doc,
      summary: s,
      ownLegend: false,
      near: [],
      rows: kept.map((r) => ({
        text: r.text,
        size: null,
        places: r.places,
        leftOut: 0,
      })),
    };
  });
  return { rooms, left: [...left], asked, stale };
}

interface CountLine {
  byId?: number;
  joined?: Set<string>;
  kind: CountsIn['kind'];
  text: string;
  size: string | null;
  quantity: number;
  once: number;
  leftOut: number;
  /** Each sheet's own count, in order. */
  sheets: Map<string, number>;
}

/**
 * Each floor's counts by text and size. A detail an overlap nets is laid on
 * its general sheet by the overlap's fit, and a place of the same text
 * within 3 mm there of one on the general sheet, or on a detail before it,
 * is the same label drawn twice: it counts once.
 */
function countLines(
  counts: CountsIn[],
  overlaps: OverlapIn[],
  identity?: TagIdentity,
): Map<string, CountLine[]> {
  const out = new Map<string, CountLine[]>();
  const lineOf = (
    floor: string,
    kind: CountsIn['kind'],
    t: string,
    size: string | null,
  ) => {
    let list = out.get(floor);
    if (!list) {
      list = [];
      out.set(floor, list);
    }
    let line = list.find(
      (l) => l.kind === kind && l.text === t && l.size === size,
    );
    if (!line) {
      line = {
        kind,
        text: t,
        size,
        quantity: 0,
        once: 0,
        leftOut: 0,
        sheets: new Map(),
      };
      list.push(line);
    }
    return line;
  };
  // A sheet's label counts and its tags, by sheet.
  const byKey = new Map<string, CountsIn[]>();
  for (const c of counts) byKey.set(c.key, [...(byKey.get(c.key) ?? []), c]);
  // Where each counted sheet lies: on its own, or laid on a general sheet.
  const laid = new Map<
    string,
    {
      general: string;
      transform: { a: number; b: number; tx: number; ty: number } | null;
    }
  >();
  const order: CountsIn[] = [];
  for (const o of overlaps) {
    const gs = byKey.get(o.general.key);
    const g = gs?.[0];
    if (!gs || !g) continue;
    if (!laid.has(g.key)) {
      laid.set(g.key, { general: g.key, transform: null });
      order.push(...gs);
    }
    for (const d of o.details) {
      const cs = byKey.get(d.sheet.key);
      const c = cs?.[0];
      const t = (d.doc.fit as Json | null | undefined)?.transform as
        | Json
        | null
        | undefined;
      if (
        !cs ||
        !c ||
        !d.netted ||
        !t ||
        laid.has(c.key) ||
        c.floor !== g.floor
      )
        continue;
      laid.set(c.key, {
        general: g.key,
        transform: { a: num(t.a), b: num(t.b), tx: num(t.tx), ty: num(t.ty) },
      });
      order.push(...cs);
    }
  }
  for (const c of counts)
    if (!laid.has(c.key)) {
      laid.set(c.key, { general: c.key, transform: null });
      order.push(...(byKey.get(c.key) ?? []));
    }
  if (identity?.byNumber && !identity.numbers)
    for (const c of order)
      for (const row of c.rows)
        if (row.ids)
          for (const p of row.places)
            identity.join(c.floor, row.text, idsAt(row.ids, p));
  // Resolve the size on all representations before the first sheet
  // consumes a point. A conflicting pair leaves its size cell blank.
  if (identity?.byNumber)
    for (const c of order)
      for (const row of c.rows)
        if (row.ids)
          for (const p of row.places)
            identity.recordSize(c.floor, row.text, idsAt(row.ids, p), row.size);
  function bySize(c: CountsIn) {
    if (!identity?.byNumber || c.kind !== 'tags') return c.rows;
    return c.rows.flatMap((row) => {
      if (!row.ids || !row.places.length) return [row];
      const groups = new Map<string | null, typeof row>();
      for (const p of row.places) {
        const size =
          identity?.size(c.floor, row.text, idsAt(row.ids, p), row.size) ??
          null;
        const group = groups.get(size) ?? {
          ...row,
          size,
          places: [],
          leftOut: groups.size ? 0 : row.leftOut,
        };
        group.places.push(p);
        groups.set(size, group);
      }
      return [...groups.values()];
    });
  }
  // The places counted so far on each general sheet, by text.
  const placed = new Map<string, Array<[number, number]>>();
  for (const c of order) {
    const at = laid.get(c.key) as {
      general: string;
      transform: { a: number; b: number; tx: number; ty: number } | null;
    };
    const fresh = new Map<string, Array<[number, number]>>();
    for (const r of bySize(c)) {
      const line = lineOf(c.floor, c.kind, r.text, r.size);
      line.leftOut += r.leftOut;
      // A tag is placed by its series, size and frame: its row's text.
      const k = `${at.general}\u0000${c.kind}\u0000${r.text}\u0000${c.kind !== 'counted' ? (r.size ?? '') : ''}`;
      const before = placed.get(k) ?? [];
      let n = 0;
      for (const place of r.places) {
        const [x, y] = place;
        const t = at.transform;
        const gx = t ? t.a * x - t.b * y + t.tx : x;
        const gy = t ? t.b * x + t.a * y + t.ty : y;
        const ids = r.ids ? idsAt(r.ids, place) : [];
        const weight = identity?.numbers && ids.length ? ids.length : 1;
        if (ids.length > 1) {
          line.joined ??= new Set();
          line.joined.add(
            `${ids.length} numbers at one point: ${ids.join(', ')}`,
          );
        }
        if (identity?.byNumber && ids.length) {
          const added = identity.place(
            c,
            r.text,
            ids,
            place,
            at.general,
            gx,
            gy,
            SAME_LABEL,
          );
          n += added;
          line.once += weight - added;
          line.byId = (line.byId ?? 0) + weight - added;
          continue;
        }
        if (
          t &&
          before.some(([px, py]) => Math.hypot(px - gx, py - gy) <= SAME_LABEL)
        ) {
          line.once += weight;
          continue;
        }
        n += weight;
        const list = fresh.get(k);
        if (list) list.push([gx, gy]);
        else fresh.set(k, [[gx, gy]]);
      }
      line.quantity += n;
      line.sheets.set(c.file, (line.sheets.get(c.file) ?? 0) + n);
    }
    for (const [k, list] of fresh)
      placed.set(k, [...(placed.get(k) ?? []), ...list]);
  }
  // A text with a count elsewhere on its floor needs no row of 0: what its
  // empty row left out is said on that one.
  for (const [floor, list] of out)
    out.set(
      floor,
      list.filter((l) => {
        const other = list.find(
          (o) =>
            o !== l && o.kind === l.kind && o.text === l.text && o.quantity > 0,
        );
        if (l.quantity > 0 || l.size !== null || !other) return true;
        other.leftOut += l.leftOut;
        other.once += l.once;
        return false;
      }),
    );
  return out;
}

const CSV_COLUMNS = [
  'to',
  'floor',
  'description',
  'size',
  'unit',
  'quantity',
  'labelled_m',
  'sheet',
  'basis',
  'remarks',
  'item',
  'outside',
  'detail',
  'next',
] as const;

interface ExtraRow {
  to: 'bill' | 'gaps';
  values: Record<string, string>;
  /** Its line in the CSV, the header being line 1. */
  line: number;
  /** Why it is outside the approved quantity, by its `outside` cell, or null. */
  outside: string | null;
}

function readRows(input: CommandInput): ExtraRow[] {
  const file = str(input.values, 'rows');
  if (file === undefined) return [];
  const path = resolvePath(input.io, file);
  let source: string;
  try {
    if (statSync(path).size > MAX_CSV_BYTES)
      throw new AxiError(
        'too_large',
        `The --rows file is larger than ${MAX_CSV_BYTES / 1024 / 1024} MB.`,
      );
    source = readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof AxiError) throw error;
    throw new AxiError(
      'not_found',
      `The --rows file cannot be read (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).`,
    );
  }
  const [head, ...body] = parseCsv(source);
  if (!head) return [];
  if (body.length > MAX_CSV_ROWS)
    throw new AxiError(
      'too_large',
      `The --rows file holds more than ${MAX_CSV_ROWS} rows.`,
    );
  const names = head.map((h) => h.trim().toLowerCase());
  const known = new Set<string>(CSV_COLUMNS);
  const unknown = names.filter((n) => !known.has(n));
  if (
    unknown.length ||
    (!names.includes('description') && !names.includes('detail'))
  )
    throw usage(
      `The --rows file's first line names its columns, from: ${CSV_COLUMNS.join(', ')}. A bill row needs description, unit and quantity; a gaps row (to = gaps) needs detail.`,
    );
  return body.map((cells, r) => {
    const values: Record<string, string> = {};
    names.forEach((n, c) => {
      values[n] = (cells[c] ?? '').trim();
    });
    const to = (values.to || 'bill').toLowerCase();
    if (to !== 'bill' && to !== 'gaps')
      throw usage(
        `Row ${r + 2} of the --rows file has to = something other than bill or gaps.`,
      );
    if (to === 'bill' && !values.floor)
      throw usage(`Row ${r + 2} of the --rows file names no floor.`);
    const outside = rowOutside(values.outside, r + 2);
    if (outside !== null && to === 'gaps')
      throw usage(
        `Row ${r + 2} of the --rows file is a gaps row, in no total: leave its outside cell empty.`,
      );
    return { to, values, line: r + 2, outside };
  });
}

/**
 * --assign '<key>=<system>': an unassigned colour or layer filed under a
 * system. A key of six hex digits, with or without #, is a colour; any
 * other is a selector as measure --group takes one: a layer, LAYER@#rrggbb,
 * or a line style row (LAYER@#rrggbb w0.70 solid), or a summary's selector.
 */
function readAssign(input: CommandInput): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of list(input.values, 'assign')) {
    const m = /^(.{1,80}?)=(.{1,60})$/.exec(a.trim());
    const key = (m?.[1] ?? '').trim();
    const system = (m?.[2] ?? '').trim();
    if (!key || !system)
      throw usage(
        "--assign takes a colour or a layer, and a system: --assign '#rrggbb=<system>' or --assign '<layer>=<system>'.",
      );
    const hex = /^#?([0-9a-f]{6})$/i.exec(key)?.[1];
    out.set(hex ? `#${hex.toLowerCase()}` : key, system);
  }
  return out;
}

/**
 * --labelled-share <pct> and --label-words <on|off>: the rules bill files a
 * colour by its own labels with.
 */
function filingRulesOf(input: CommandInput): Required<FilingRules> {
  const share = str(input.values, 'labelled-share');
  const words = str(input.values, 'label-words');
  const runs = str(input.values, 'min-label-runs');
  if (runs !== undefined && !/^\d{1,3}$/.test(runs.trim()))
    throw usage(
      `--min-label-runs takes a whole number: a colour is filed by its labels only when they lie on at least that many of its runs, default ${LABEL_RUNS}; 1 files a colour labelled on one run.`,
    );
  if (
    share !== undefined &&
    (!/^\d+(\.\d+)?$/.test(share.trim()) || Number(share) > 100)
  )
    throw usage(
      `--labelled-share takes a percentage from 0 to 100: a colour is filed by its labels only when labels lie along at least that share of its length, default ${LABELLED_SHARE}; 0 files it whatever the share.`,
    );
  if (words !== undefined && !/^(on|off)$/.test(words.trim()))
    throw usage(
      '--label-words takes on or off: whether a colour is filed by labels that name a legend row in its own words, default on.',
    );
  return {
    labelledShare:
      share === undefined ? FILING_DEFAULTS.labelledShare : Number(share),
    words: words === undefined ? FILING_DEFAULTS.words : words.trim() === 'on',
    labelRuns: runs === undefined ? LABEL_RUNS : Math.max(1, Number(runs)),
  };
}

/** The layer of a selector such as LAYER@#rrggbb, or null. */
const layerOf = (selector: string): string | null =>
  /^(.{1,80}?)@#[0-9a-f]{6}\b/i.exec(selector.trim())?.[1] ?? null;

/**
 * What a summary's unassigned row is filed by: its layer, for a row the
 * summary lists as a layer (its runs in a grey or black no legend line
 * names), else its colour.
 */
export const rowKey = (u: Json): string => {
  const layer = text(u.layer);
  if (layer && layer !== '-') return layer;
  const selector = text(u.selector);
  return u.style_remainder === true ? selector : (hexOf(selector) ?? selector);
};

/**
 * The system --assign (or the labels) file a selector under, and the key
 * that files it: the whole selector, then its layer, then its colour. A
 * layer row is filed only by its layer or selector: its colour is the grey
 * or black of the background.
 */
function filedFor(
  assign: ReadonlyMap<string, string>,
  selector: string,
  layerRow = false,
): { system: string; key: string } | null {
  const sel = selector.trim();
  const layer = layerOf(sel);
  const hex = hexOf(sel);
  const base = layer && hex ? `${layer}@${hex}` : null;
  for (const key of [sel, base, layer, layerRow ? null : hex]) {
    const system = key ? assign.get(key) : undefined;
    if (key && system) return { system, key };
  }
  // A line style, as measure --group takes one, files the row of its layer
  // and colour.
  if (base)
    for (const [key, system] of assign)
      if (styleBase(key) === base) return { system, key };
  return null;
}

/** The layer and colour of a line style such as LAYER@#rrggbb w0.70 solid. */
const styleBase = (key: string): string | null =>
  /^(.{1,80}?@#[0-9a-f]{6})\s+w[\d.]+\s/i
    .exec(key)?.[1]
    ?.replace(/#([0-9A-F]{6})/, (m) => m.toLowerCase()) ?? null;

/** filedFor of a summary's unassigned row. */
const filedRow = (assign: ReadonlyMap<string, string>, u: Json) => {
  if (u.style_remainder === true) {
    const key = text(u.selector);
    const system = assign.get(key);
    return system ? { system, key } : null;
  }
  const layer = text(u.layer);
  return layer && layer !== '-'
    ? (filedFor(assign, text(u.selector), true) ??
        (assign.has(layer)
          ? { system: assign.get(layer) as string, key: layer }
          : null))
    : filedFor(assign, text(u.selector));
};

// A selector chooses which question to settle. The evidence must cover
// its whole colour, across layers and sheets, separately on every floor.
function notPipeOf(
  args: string[],
  sheets: SheetIn[],
  assign: ReadonlyMap<string, string>,
) {
  const accepted = new Map<Json, string>();
  const colourOf = (s: string) =>
    /^#[0-9a-f]{6}(?= |$)/i
      .exec(s.slice(s.lastIndexOf('@') + 1))?.[0]
      .toLowerCase();
  for (const arg of args) {
    const at = arg.indexOf('=');
    const key = arg.slice(0, at).trim(),
      reason = arg.slice(at + 1).trim();
    const colour = colourOf(key);
    const refuse = (why: string): never => {
      throw usage(
        `--not-pipe ${key}: ${why}. Leave it unassigned and ask the owner.`,
      );
    };
    if (at <= 0 || !reason || !colour)
      throw usage(
        '--not-pipe takes <selector>=<reason>. Leave a colour without proof unassigned and ask the owner.',
      );
    const floors = new Map<string, { closed: number; drawn: number }>();
    let matched = false;
    for (const { floor, doc } of sheets) {
      if (
        rows(doc, 'legend').some(
          (r) => text(r.color).toLowerCase() === colour,
        ) ||
        [...rows(doc, 'legend_left_out'), ...rows(doc, 'systems')].some(
          (r) => colourOf(text(r.selector)) === colour,
        )
      )
        refuse('the legend or a measured system uses this colour');
      const same = [
        ...rows(doc, 'unassigned'),
        ...rows(doc, 'framed_unnamed'),
      ].filter((u) => colourOf(text(u.selector)) === colour);
      const otherLegend = (doc.named_systems as Json | undefined)?.legend_from;
      if (
        rows(otherLegend, 'rows').some(
          (r) => r.color === Number.parseInt(colour.slice(1), 16),
        )
      )
        refuse('the external legend uses this colour');
      const proof = rows(doc, 'outline_proof').find((r) => r.colour === colour);
      if (
        !proof &&
        !same.length &&
        (Array.isArray(doc.outline_proof) || isPicture(doc))
      )
        continue;
      if (proof?.system === true)
        refuse('the legend or a measured system uses this colour');
      if (
        !proof ||
        num(proof.drawn_m) <= 0 ||
        num(proof.closed_m) < 0 ||
        num(proof.closed_m) > num(proof.drawn_m)
      )
        return refuse(
          `no closed-outline evidence on floor ${floor}, run summary again with a known scale`,
        );
      if (proof.labelled !== false || proof.system !== false)
        refuse(
          'the colour belongs to a system or carries a size or system label',
        );
      const m = floors.get(floor) ?? { closed: 0, drawn: 0 };
      m.closed += num(proof.closed_m);
      m.drawn += num(proof.drawn_m);
      floors.set(floor, m);
      for (const u of same) {
        if (
          filedRow(assign, u) ||
          num(u.labelled_m) > 0 ||
          rows(u, 'run_labels').length ||
          [u.labels, u.labels_name, u.legend_colour_of].some(
            (v) => text(v) && v !== '-',
          )
        )
          refuse('the colour is filed, labelled or named by the legend');
        if (key.toLowerCase() !== colour && key !== u.selector) continue;
        if (accepted.has(u)) refuse('give one reason per selector');
        matched = true;
        accepted.set(u, reason);
      }
    }
    if (!matched) refuse('no matching unassigned selector');
    for (const [floor, m] of floors)
      if (m.closed * 100 + 1e-7 < ASIDE_DEFAULTS.share * m.drawn)
        refuse(
          `less than ${ASIDE_DEFAULTS.share}% of this colour is closed outlines on floor ${floor}`,
        );
  }
  return accepted;
}

/**
 * A pipe label: a system code, then a size, such as W1-Ø40, CW-P2 ⌀32 or
 * CW-DN 50.
 */
const PIPE_LABEL = /^([A-Za-z][A-Za-z0-9-]*?)-?\s*(?:[Ø⌀]|[∅ø]\s*\d|DN\s*\d)/u;
/**
 * A riser tag: a system passing up or down, not the colour's own. DN with
 * a nominal size after it, as DN 50, is a size, not "down"; DN 2" is still
 * down.
 */
const RISER_TAG = /\bUP\b|\bDN\b(?!\s*\d{2,4}(?![\d"'.]|\/\d))/i;
/** The end of a list of labels a summary cut short. */
const CUT_LIST = / and \d+ more$/;

/** A colour or layer its own labels file under one system. */
export interface LabelFiling {
  /** The colour (#rrggbb) or layer the row is filed by. */
  key: string;
  /** The system it is filed under: its labels' code, or a legend row. */
  code: string;
  /** code: its labels give one system code; words: one legend row's words. */
  by: 'code' | 'words';
  /** Labels naming the system, of the labels along the row. */
  of: number;
  total: number;
  shown: string[];
  /** Its length, from every sheet, and the share of it labels sized. */
  length: number;
  labelledPct: number | null;
}

/**
 * A colour or layer with labels along it that its labels do not file: they
 * name no legend row (none), two rows or codes (two), one row with a
 * single label (one), one with too few of its metres labelled (few), or
 * one whose labels lie on fewer runs than --min-label-runs (run); or a
 * summary saved before run_labels cut its list short (cut).
 */
export interface LabelQuestion {
  key: string;
  reason: 'none' | 'two' | 'one' | 'few' | 'cut' | 'run';
  /**
   * The rows or codes named (two, one, few, run), the rows sharing a word with
   * the labels (none), or none (cut).
   */
  rows: string[];
  /** Its labels from every sheet, the most written first. */
  labels: string[];
  length: number;
  labelledPct: number | null;
}

/**
 * A colour filed by its labels has at least this share of its length with a
 * size label along it (labelled_m over length_m, over every sheet given),
 * else it is asked about. A default set from two offices' sheets: a colour
 * filed rightly by its labels carries them along much of its length, while
 * a background or wall colour that crosses a few labelled pipes holds a
 * handful of them over a kilometre or more. On both, every colour filed
 * rightly had over twice this share, and each background colour its labels
 * would have filed had under half of it. `bill --labelled-share` sets it; 0
 * turns it off.
 */
export const LABELLED_SHARE = 10;

/**
 * A colour is filed by its labels only when they lie on at least this many
 * of its runs, over every sheet given; on fewer, the owner is asked whether
 * to include it in the system they name. One run with one label, or two
 * labels on one short run, says little: a continuation of another floor's
 * pipe, or a pipe that crosses a labelled one, reads so. A default; an
 * office that labels every short run can set 1 with `bill --min-label-runs`.
 * A summary saved before it recorded the runs each label lies on counts the
 * places its labels are written instead.
 */
export const LABEL_RUNS = 2;

export interface FilingRules {
  /** --labelled-share, percent. */
  labelledShare: number;
  /** --label-words: file by a legend row's words. */
  words: boolean;
  /** --min-label-runs: the runs a colour's labels must lie on, default 2. */
  labelRuns?: number;
}

export const FILING_DEFAULTS: FilingRules = {
  labelledShare: LABELLED_SHARE,
  words: true,
  labelRuns: LABEL_RUNS,
};

/**
 * Each label along a row, with how many places write it, and the labels of
 * each labelled run (label_runs), or null for a summary saved before it
 * recorded them.
 */
function alongRow(u: Json): {
  labels: Map<string, number>;
  cut: boolean;
  runs: string[][] | null;
} {
  const labels = new Map<string, number>();
  if (Array.isArray(u.run_labels)) {
    const list = u.run_labels as Json[];
    for (const l of list) {
      const t = text(l?.label).trim();
      if (t) labels.set(t, (labels.get(t) ?? 0) + Math.max(1, num(l.labels)));
    }
    const runs = Array.isArray(u.label_runs)
      ? (u.label_runs as unknown[]).map((set) =>
          (Array.isArray(set) ? set : [])
            .map((i) =>
              typeof i === 'number' ? text(list[i]?.label).trim() : '',
            )
            .filter(Boolean),
        )
      : null;
    return { labels, cut: false, runs };
  }
  // A summary saved before run_labels: its first labels, maybe cut short.
  const raw = text(u.labels).trim();
  for (const label of raw.replace(CUT_LIST, '').split(';')) {
    const t = label.trim();
    if (t && t !== '-') labels.set(t, (labels.get(t) ?? 0) + 1);
  }
  return { labels, cut: CUT_LIST.test(raw), runs: null };
}

/** An attached label that gives the filed name, or that name with a size. */
function labelSupports(row: Json, system: string): boolean {
  const key = outsideKey(system);
  if (outsideKey(text(row.labels_name)) === key) return true;
  return [...alongRow(row).labels.keys()].some((label) => {
    if (ambiguousLabel(label)) return false;
    const written = outsideKey(label);
    if (written === key) return true;
    if (!written.startsWith(key)) return false;
    const tail = written.slice(key.length);
    return (
      /^[\s.-]*(?:[ø⌀∅]|dn\s*\d|\s+\d)/iu.test(tail) && sizeOf(tail) !== null
    );
  });
}

/**
 * Colours the legend leaves out, filed by their own labels for the whole
 * set unless --assign files them. A riser tag (UP, DN) does not count.
 * - By the labels shown: when the labels a summary shows beside the row,
 *   pooled over every summary given, are not cut short and two or more of
 *   them are pipe labels (a code and a size, such as W1-Ø40) all giving one
 *   code, the colour is filed under that code, as before.
 * - Else by every label along its runs (run_labels), pooled over every
 *   summary given, so a companion sheet's labels count: by code, when the
 *   pipe labels all give one code, at least two of them; or by words, when
 *   two or more labels name one legend row by its distinguishing words
 *   (filing.ts) and none names another. Either way, a size label lies along
 *   at least --labelled-share of its length.
 * A row the summary lists as a layer is filed by its layer. What its labels
 * leave unfiled is returned as a question with the evidence. `summary`
 * names these filings in its unassigned note, and `bill` makes them.
 */
export function labelEvidence(
  docs: readonly Json[],
  assign: ReadonlyMap<string, string>,
  rules: FilingRules = FILING_DEFAULTS,
): { filings: LabelFiling[]; questions: LabelQuestion[] } {
  const byKey = new Map<
    string,
    {
      labels: Map<string, number>;
      /** Every label, riser tags too. */
      all: Set<string>;
      cut: boolean;
      /** The labels shown: their codes, pipe labels, all, and a cut list. */
      shown: { codes: Set<string>; coded: Set<string>; all: Set<string> };
      shownCut: boolean;
      length: number;
      labelled: number;
      known: boolean;
      /** The labels of each labelled run, or null when a summary saved none. */
      runs: string[][] | null;
      /**
       * The system `layers --by fill` read the colour's labels to name
       * (`labels_name`), and how many labels named it.
       */
      named: { system: string; labels: number } | null;
    }
  >();
  for (const doc of docs)
    for (const u of rows(doc, 'unassigned')) {
      const key = rowKey(u);
      if (!key || u.style_remainder === true || filedRow(assign, u)) continue;
      const e = byKey.get(key) ?? {
        labels: new Map<string, number>(),
        all: new Set<string>(),
        cut: false,
        shown: { codes: new Set(), coded: new Set(), all: new Set() },
        shownCut: false,
        length: 0,
        labelled: 0,
        known: true,
        runs: [],
        named: null,
      };
      byKey.set(key, e);
      const nm = /^(.+), (\d+) of \d+ labels?$/.exec(text(u.labels_name));
      if (nm && !e.named)
        e.named = { system: nm[1] as string, labels: Number(nm[2]) };
      e.length += num(u.length_m);
      if (typeof u.labelled_m === 'number') e.labelled += u.labelled_m;
      else e.known = false;
      const raw = text(u.labels).trim();
      if (CUT_LIST.test(raw)) e.shownCut = true;
      for (const label of raw.replace(CUT_LIST, '').split(';')) {
        const t = label.trim();
        if (!t || t === '-') continue;
        e.shown.all.add(t);
        if (RISER_TAG.test(t)) continue;
        const m = PIPE_LABEL.exec(t);
        if (!m) continue;
        e.shown.codes.add((m[1] as string).toUpperCase());
        e.shown.coded.add(t);
      }
      const along = alongRow(u);
      if (along.cut) e.cut = true;
      e.runs = along.runs && e.runs ? [...e.runs, ...along.runs] : null;
      for (const [t, n] of along.labels) {
        e.all.add(t);
        if (!RISER_TAG.test(t)) e.labels.set(t, (e.labels.get(t) ?? 0) + n);
      }
    }
  const legend = rules.words ? legendRowsOf(docs) : [];
  const filings: LabelFiling[] = [];
  const questions: LabelQuestion[] = [];
  for (const [key, e] of byKey) {
    // The runs these labels lie on: a run carrying two of them is one. A
    // label on no run (one `layers --by fill` read on a band) counts its
    // places, and so does every label of a summary saved before label_runs.
    const runsOf = (shown: readonly string[]): number => {
      const set = new Set(shown);
      if (!e.runs) return shown.reduce((t, l) => t + (e.labels.get(l) ?? 1), 0);
      const onRuns = new Set(e.runs.flat());
      return (
        e.runs.filter((r) => r.some((l) => set.has(l))).length +
        shown
          .filter((l) => !onRuns.has(l))
          .reduce((t, l) => t + (e.labels.get(l) ?? 1), 0)
      );
    };
    const minRuns = rules.labelRuns ?? LABEL_RUNS;
    const fewRuns = (shown: readonly string[]): boolean =>
      minRuns > 1 && runsOf(shown) < minRuns;
    const labelsAll = [...e.labels].sort((a, b) => b[1] - a[1]).map(([t]) => t);
    const pctAll =
      e.known && e.length > 0 ? round((e.labelled / e.length) * 100, 1) : null;
    // Older saves and labels read from fills can still carry a questioned
    // code. Check the complete list before the shortcut for displayed labels.
    const uncertain = [...new Set([...e.shown.all, ...e.all])].filter(
      (label) =>
        !RISER_TAG.test(label) &&
        ambiguousLabel(label) &&
        !fixtureDimensions(label),
    );
    if (uncertain.length) {
      questions.push({
        key,
        reason: 'none',
        rows: [],
        labels: uncertain,
        length: e.length,
        labelledPct: pctAll,
      });
      continue;
    }
    // The labels shown all give one code.
    const [shownCode, otherCode] = [...e.shown.codes];
    if (
      !e.shownCut &&
      shownCode &&
      otherCode === undefined &&
      e.shown.coded.size >= 2
    ) {
      if (fewRuns([...e.shown.coded])) {
        questions.push({
          key,
          reason: 'run',
          rows: [shownCode],
          labels: labelsAll.length ? labelsAll : [...e.shown.coded],
          length: e.length,
          labelledPct: pctAll,
        });
        continue;
      }
      filings.push({
        key,
        code: shownCode,
        by: 'code',
        of: e.shown.coded.size,
        total: e.shown.all.size,
        shown: [...e.shown.coded],
        length: e.length,
        labelledPct:
          e.known && e.length > 0
            ? round((e.labelled / e.length) * 100, 1)
            : null,
      });
      continue;
    }
    // A colour whose labels name a system, as `layers --by fill` read them,
    // on fewer runs than the rule: whoever reads that name is asked to file
    // it, so the owner is asked instead.
    if (
      e.named &&
      minRuns > 1 &&
      (e.runs ? runsOf(labelsAll) : e.named.labels) < minRuns
    ) {
      questions.push({
        key,
        reason: 'run',
        rows: [e.named.system],
        labels: labelsAll.length ? labelsAll : [...e.shown.all],
        length: e.length,
        labelledPct: pctAll,
      });
      continue;
    }
    if (!e.labels.size) continue;
    const labels = labelsAll;
    const labelledPct = pctAll;
    const few =
      labelledPct !== null &&
      rules.labelledShare > 0 &&
      labelledPct < rules.labelledShare;
    const ask = (reason: LabelQuestion['reason'], named: string[]) =>
      questions.push({
        key,
        reason,
        rows: named,
        labels,
        length: e.length,
        labelledPct,
      });
    const file = (code: string, by: LabelFiling['by'], shown: string[]) => {
      if (few) ask('few', [code]);
      else if (fewRuns(shown)) ask('run', [code]);
      else
        filings.push({
          key,
          code,
          by,
          of: shown.length,
          total: e.all.size,
          shown,
          length: e.length,
          labelledPct,
        });
    };
    // By code.
    const codes = new Set<string>();
    const coded: string[] = [];
    for (const t of labels) {
      const m = PIPE_LABEL.exec(t);
      if (!m) continue;
      codes.add((m[1] as string).toUpperCase());
      coded.push(t);
    }
    if (codes.size > 1) {
      ask('two', [...codes]);
      continue;
    }
    if (e.cut) {
      // A summary saved before run_labels lists a few labels: the others
      // may name another system.
      ask('cut', []);
      continue;
    }
    if (codes.size === 1 && coded.length >= 2) {
      file([...codes][0] as string, 'code', coded);
      continue;
    }
    if (!legend.length) continue;
    // By a legend row's words.
    const named = new Map<string, { n: number; shown: string[] }>();
    for (const t of labels) {
      for (const system of rowsNamed(t, legend)) {
        const r = named.get(system) ?? { n: 0, shown: [] };
        named.set(system, r);
        r.n += e.labels.get(t) ?? 1;
        r.shown.push(t);
      }
    }
    const [one, two] = [...named];
    if (two) ask('two', [...named.keys()]);
    else if (one && one[1].n >= 2) file(one[0], 'words', one[1].shown);
    else if (one) ask('one', [one[0]]);
    else ask('none', rowsSharing(labels, legend));
  }
  return { filings, questions };
}

/** The filings of labelEvidence. */
export const labelFilings = (
  docs: readonly Json[],
  assign: ReadonlyMap<string, string>,
  rules: FilingRules = FILING_DEFAULTS,
): LabelFiling[] => labelEvidence(docs, assign, rules).filings;

/**
 * labelEvidence for the whole set: each filed colour or layer is added to
 * `assign`, and its line for the answer returned.
 */
export function assignByLabels(
  docs: readonly Json[],
  assign: Map<string, string>,
  rules: FilingRules = FILING_DEFAULTS,
): { lines: string[]; filings: LabelFiling[]; questions: LabelQuestion[] } {
  const found = labelEvidence(docs, assign, rules);
  const lines = found.filings.map((f) => {
    assign.set(f.key, f.code);
    return `${f.key}=${f.code} (${f.shown.slice(0, 3).join(', ')})`;
  });
  return { lines, ...found };
}

/** Captions joined in a system's name. */
const CAPTION_JOIN = ' / ';

/**
 * The unassigned colours a legend gives a row, by colour: each filed under
 * the row's own text, the name a sheet's legend system of that colour and
 * layer carries, else the legend's captions of it joined. A row naming
 * several systems (captions with codes of their own, or a name joining
 * several) is one combined row. A colour on another layer than the legend's
 * sample, a layer row's grey, a colour --assign files, and a colour two
 * sheets' legends give different rows stay as they are.
 */
function legendColourFilings(
  sheets: readonly SheetIn[],
  assign: ReadonlyMap<string, string>,
): Map<
  string,
  { code: string; system: string; row: string; several: boolean }
> {
  const out = new Map<
    string,
    { code: string; system: string; row: string; several: boolean }
  >();
  const clash = new Set<string>();
  const named = (hex: string, layer: string): string | null => {
    for (const s of sheets)
      for (const y of rows(s.doc, 'systems')) {
        if (!(y.legend === true || text(y.in_legend) === 'yes')) continue;
        const sel = text(y.selector);
        if (hexOf(sel) === hex && (layerOf(sel) ?? '') === layer)
          return text(y.system);
      }
    return null;
  };
  for (const s of sheets)
    for (const u of rows(s.doc, 'unassigned')) {
      const layerRow = text(u.layer);
      if (layerRow && layerRow !== '-') continue;
      if (u.style_remainder === true || filedRow(assign, u)) continue;
      const sel = text(u.selector);
      const hex = hexOf(sel);
      if (!hex) continue;
      const layer = layerOf(sel) ?? '';
      const captions = [
        ...new Set(
          rows(s.doc, 'legend')
            .filter(
              (l) =>
                text(l.color).toLowerCase() === hex &&
                (text(l.layer) || NO_LAYER) === (layer || NO_LAYER),
            )
            .map((l) => text(l.text).replace(/\s+/g, ' ').trim())
            .filter(Boolean),
        ),
      ];
      if (!captions.length) continue;
      const system = named(hex, layer) ?? captions.join(CAPTION_JOIN);
      // Keyed by layer and colour: the same colour on another layer is not
      // the legend's.
      const key = `${layer || NO_LAYER}@${hex}`;
      const seen = out.get(key);
      if (seen && seen.system !== system) clash.add(key);
      if (seen) continue;
      out.set(key, {
        code: hex,
        system,
        row: system,
        several: captions.length > 1 || system.includes(CAPTION_JOIN),
      });
    }
  for (const key of clash) out.delete(key);
  return out;
}

/**
 * The sheet's own words for pipe: --pipe-words '<word>|<word>', none for
 * none, else the words common to the legends (legendCommonWords).
 */
function pipeWordsOf(
  input: CommandInput,
  docs: readonly Json[],
): { words: Set<string>; given: boolean } {
  const raw = str(input.values, 'pipe-words');
  if (raw === undefined)
    return { words: legendCommonWords(docs), given: false };
  if (raw.trim().toLowerCase() === 'none')
    return { words: new Set(), given: true };
  const words = raw.split('|').flatMap(wordsOf);
  if (!words.length || raw.length > 200)
    throw usage(
      "--pipe-words takes the sheet's words for pipe, such as 'pipe|line', or none: a label carrying one names a pipe, and is no --not-quantity. By default they are the words most of the legend's rows share.",
    );
  return { words: new Set(words), given: true };
}

/**
 * --not-symbol '<title|view>=<word>': an office's own title-block word (a
 * legend caption of only such words) or view word (a caption opening with
 * one), whose sample is no symbol for placed_zero (placed-zero.ts).
 */
function notSymbolWordsOf(input: CommandInput): {
  titleWords: string[];
  viewWords: string[];
} {
  const out = { titleWords: [] as string[], viewWords: [] as string[] };
  for (const a of list(input.values, 'not-symbol')) {
    const at = a.indexOf('=');
    const kind = at < 0 ? '' : a.slice(0, at).trim().toLowerCase();
    const word = at < 0 ? '' : a.slice(at + 1).trim();
    if ((kind !== 'title' && kind !== 'view') || !word || /\s/u.test(word))
      throw usage(
        "--not-symbol takes 'title=<word>' (a legend caption written only in title-block words is no symbol) or 'view=<word>' (a caption opening with a view word is no symbol), one word each.",
      );
    (kind === 'title' ? out.titleWords : out.viewWords).push(word);
  }
  return out;
}

/**
 * --storeys '<floor>=<n>': a typical floor whose sheets stand for n storeys.
 * Its bill rows stay per storey; the Summary counts it n times.
 */
function readStoreys(input: CommandInput): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of list(input.values, 'storeys')) {
    const at = a.lastIndexOf('=');
    const floor = at < 0 ? '' : a.slice(0, at).trim();
    const n = at < 0 ? '' : a.slice(at + 1).trim();
    if (!floor || floor.length > 60 || !/^\d{1,4}$/.test(n) || Number(n) < 1)
      throw usage(
        "--storeys takes a floor and the whole number of storeys its sheets stand for: --storeys '<floor>=<n>', such as '6-9=4'.",
      );
    if (out.has(floor)) throw usage(`--storeys names floor ${floor} twice.`);
    out.set(floor, Number(n));
  }
  return out;
}

/** A floor named as a range stands for at most this many storeys. */
const MAX_RANGE_STOREYS = 99;

/**
 * Floors named as a range of storeys, such as 6-9, 05-12 or a word and a
 * range, with a hyphen, en or em dash, and the storeys each stands for:
 * end - start + 1. A floor --storeys names keeps its count. A number with a
 * letter, digit or dash right before it, such as B1-B5, L6-9 or A-101-102,
 * is not a storey range.
 */
export function storeysFromNames(
  floors: readonly string[],
  given: ReadonlyMap<string, number>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const floor of floors) {
    if (given.has(floor)) continue;
    const m =
      /^(?:\D*?[^\p{L}\p{N}\-\u2013\u2014])?(\d{1,3})\s*[-\u2013\u2014]\s*(\d{1,3})\D*$/u.exec(
        floor,
      );
    if (!m) continue;
    const n = Number(m[2]) - Number(m[1]) + 1;
    if (n >= 2 && n <= MAX_RANGE_STOREYS) out.set(floor, n);
  }
  return out;
}

/** At most this many --sheet sheets in one workbook. */
const MAX_EXTRA_SHEETS = 50;

/** Why a sheet title cannot be written, or null when it can. */
const titleProblem = (title: string): string | null =>
  title.length > TITLE_MOST ||
  /[:\\/?*[\]\p{Cc}\p{Cf}]/u.test(title) ||
  /^'|'$/.test(title) ||
  title.toLowerCase() === 'history'
    ? `a sheet title is 1-${TITLE_MOST} characters, without : \\ / ? * [ ], not starting or ending with ', and not History`
    : null;

/** A sheet bill writes under a title other than its own. */
interface OwnRetitled {
  key: OwnSheet;
  own: string;
  title: string;
  /** The owner's --sheet title that took the bill's own, if one did. */
  owner: string | null;
}

/**
 * --own-title '<own>=<new>': the title bill gives one of its own sheets,
 * named by its title in either language. A sheet the owner's --sheet does
 * not take is written under it too.
 */
function readOwnTitles(input: CommandInput, lang: Lang): Map<OwnSheet, string> {
  const out = new Map<OwnSheet, string>();
  const ownNames = OWN_SHEETS.map((k) => WORDS[lang][k]).join(', ');
  for (const spec of list(input.values, 'own-title')) {
    const at = spec.indexOf('=');
    const own = at < 0 ? '' : spec.slice(0, at).trim();
    const title = at < 0 ? '' : spec.slice(at + 1).trim();
    if (!own || !title)
      throw usage(
        "--own-title takes one of the bill's own sheet titles and the title to give it: --own-title '<own>=<new>'.",
      );
    const key = OWN_SHEETS.find((k) =>
      (['en', 'he'] as const).some(
        (l) => WORDS[l][k].toLowerCase() === own.toLowerCase(),
      ),
    );
    if (key === undefined)
      throw usage(
        `--own-title '${own}' is not a title the bill gives its own sheets: ${ownNames}.`,
      );
    if (out.has(key))
      throw usage(
        `--own-title names the bill's ${WORDS[lang][key]} sheet twice. Give it one title.`,
      );
    const problem = titleProblem(title);
    if (problem) throw usage(`--own-title '${own}=${title}': ${problem}.`);
    out.set(key, title);
  }
  return out;
}

/**
 * --sheet '<title>=<sheet.csv>': another sheet the owner asked for, such as
 * risks or a schedule, written as the CSV holds it. Its first line is the
 * headers; a cell that is a plain number is written as a number, any other
 * as text. A title that is one of the bill's own, compared without case as
 * Excel compares them, stays the owner's: the bill's sheet takes its
 * --own-title, or its own title with " (drawing)" (" (שרטוט)" with --lang
 * he). Two sheets under one title are refused.
 */
function readExtraSheets(
  input: CommandInput,
  lang: Lang,
  rtl: boolean,
): {
  tables: Table[];
  titles: Record<OwnSheet, string>;
  retitled: OwnRetitled[];
} {
  const specs = list(input.values, 'sheet');
  if (specs.length > MAX_EXTRA_SHEETS)
    throw usage(`Give at most ${MAX_EXTRA_SHEETS} --sheet sheets.`);
  const given = readOwnTitles(input, lang);
  const parsed = specs.map((spec) => {
    const at = spec.indexOf('=');
    const title = at < 0 ? '' : spec.slice(0, at).trim();
    const file = at < 0 ? '' : spec.slice(at + 1).trim();
    if (!title || !file)
      throw usage(
        "--sheet takes a title and a CSV: --sheet '<title>=<sheet.csv>'.",
      );
    const problem = titleProblem(title);
    if (problem) throw usage(`--sheet '${title}': ${problem}.`);
    return { title, file };
  });
  // Excel compares sheet titles without case.
  const owners = new Map<string, string>();
  for (const { title } of parsed) {
    if (owners.has(title.toLowerCase()))
      throw usage(
        `--sheet '${title}' is given twice. Give each sheet its own title.`,
      );
    owners.set(title.toLowerCase(), title);
  }
  const titles = {} as Record<OwnSheet, string>;
  const retitled: OwnRetitled[] = [];
  const taken = new Map<string, OwnSheet>();
  for (const key of OWN_SHEETS) {
    const own = WORDS[lang][key];
    const owner = owners.get(own.toLowerCase()) ?? null;
    const title =
      given.get(key) ?? (owner !== null ? ownAlternative(own, lang) : own);
    const clash = owners.get(title.toLowerCase());
    if (clash !== undefined)
      throw usage(
        given.has(key)
          ? `--own-title '${own}=${title}' gives the bill's ${own} sheet the title of the owner's --sheet '${clash}'. Give it another title.`
          : `--sheet '${owner}' takes the title of the bill's ${own} sheet, and --sheet '${clash}' the title the bill gives it then. Give the bill's sheet a title with --own-title '${own}=<title>'.`,
      );
    const other = taken.get(title.toLowerCase());
    if (other !== undefined)
      throw usage(
        `The bill's ${WORDS[lang][other]} and ${own} sheets would both be titled '${title}'. Give each its own title with --own-title.`,
      );
    taken.set(title.toLowerCase(), key);
    titles[key] = title;
    if (title !== own) retitled.push({ key, own, title, owner });
  }
  const tables = parsed.map(({ title, file }) => {
    const name = `'${title}'`;
    const path = resolvePath(input.io, file);
    let source: string;
    try {
      if (statSync(path).size > MAX_CSV_BYTES)
        throw new AxiError(
          'too_large',
          `The --sheet ${name} file is larger than ${MAX_CSV_BYTES / 1024 / 1024} MB.`,
        );
      source = readFileSync(path, 'utf8');
    } catch (error) {
      if (error instanceof AxiError) throw error;
      throw new AxiError(
        'not_found',
        `The --sheet ${name} file cannot be read (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).`,
      );
    }
    const [head, ...body] = parseCsv(source);
    if (!head)
      throw usage(
        `The --sheet ${name} file is empty: its first line names its columns.`,
      );
    if (body.length > MAX_CSV_ROWS)
      throw new AxiError(
        'too_large',
        `The --sheet ${name} file holds more than ${MAX_CSV_ROWS} rows.`,
      );
    return {
      name: title,
      columns: head.map((h) => h.trim()),
      rows: body.map((cells, r) => {
        if (cells.slice(head.length).some((c) => c.trim() !== ''))
          throw usage(
            `Row ${r + 2} of the --sheet ${name} file has more cells than its first line names columns.`,
          );
        return head.map((_, c) => {
          const v = (cells[c] ?? '').trim();
          return v === '' ? null : numberOr(v);
        });
      }),
      rtl,
    };
  });
  return { tables, titles, retitled };
}

/**
 * Spellings of metres a --rows unit may carry, in English, Hebrew, Russian
 * and Arabic: m, metre, lm and l.m. (linear metre), rm (running metre);
 * מ', מטר, מ"א; м, п.м., пог. м; م, متر, م.ط. An area or a volume (m², מ"ר)
 * is none of them.
 */
const METRE_UNIT =
  /^(m|metres?|meters?|l\.? ?m\.?|r\.? ?m\.?|מ['׳]?|מטר|מ["״]א|מ\.א\.?|м\.?|п\.? ?м\.?|пог\.? ?м\.?|м\.? ?п\.?|م|متر|م\.? ?ط\.?)$/u;
/** Words a length unit may carry beside its metres: m net, מ' נטו. */
const METRE_WORD =
  /^(net|nett|gross|run|running|linear|lineal|length|total|נטו|ברוטו|אורך|нетто|брутто|صافي)$/u;

/**
 * A --rows unit that is a length in metres, however it is spelt: "m",
 * "m net", "net m", "m (net)", "lm", "מ' נטו", "п.м.", "م". Words such as
 * "net" or "gross" say how it was taken, not what it is.
 */
export function isMetreUnit(unit: string): boolean {
  const words = unit
    .trim()
    .toLowerCase()
    .replace(/[(),;:[\]]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !METRE_WORD.test(t));
  return words.length > 0 && METRE_UNIT.test(words.join(' '));
}

// A restatement may be a total column, a labelled row with a unit, or
// one cell giving the label and length. Counts and floor subtotals are separate.
const TOTAL_LABEL =
  /^(?:(?:the )?building(?: total)?|(?:building|grand|overall|approved|pipe|length) total|total(?: (?:building|pipe|length|approved quantity)){0,3}|all floors|approved quantity|סה["״]כ(?: לבניין| כל הקומות)?)(?:,? (?:approved quantity|כמות מאושרת))?$/iu;
const TOTAL_VALUE = /^(-?\d+(?:[.,]\d+)?)\s*(.*?)$/u;
const ROW_TOTAL = /^(.+?)\s*[:=]\s*(.+)$/u;
const FEET_UNIT = /^(?:lf|ft|feet|foot|linear feet)$/i;
const LENGTH_HEADER = /^(?:quantity|length|כמות|אורך)(?:[ _].+)?$/iu;
const TOTAL_HEADER = /^(?:(?:building|grand|overall|pipe)_)?total_(m|ft)$/i;

function totalLabel(cell: Cell): { unit: string } | null {
  if (typeof cell !== 'string') return null;
  const label = cell.trim();
  if (TOTAL_LABEL.test(label)) return { unit: '' };
  const parts = /^(.*?)(?:\s*[,([]\s*|\s+)([^,()[\]]+)[)\]]?$/u.exec(label);
  if (!parts || !TOTAL_LABEL.test(parts[1]?.trim() ?? '')) return null;
  const unit = parts[2]?.trim() ?? '';
  return isMetreUnit(unit) || FEET_UNIT.test(unit) ? { unit } : null;
}

function differingMetres(
  cell: Cell,
  unit: string,
  buildingM: number,
): number | null {
  const match = TOTAL_VALUE.exec(text(cell));
  const value =
    typeof cell === 'number' ? cell : Number(match?.[1]?.replace(',', '.'));
  const units = match?.[2]?.trim() || unit;
  if (!Number.isFinite(value)) return null;
  if (isMetreUnit(units)) return value === buildingM ? null : value;
  if (!FEET_UNIT.test(units)) return null;
  const feet = buildingM * FEET_PER_M;
  return value === round(feet, 1) || value === round(feet, 2)
    ? null
    : round(value / FEET_PER_M, 3);
}

function extraTotalDifferences(
  tables: readonly Table[],
  buildingM: number,
): AnswerInput['totalDifferences'] {
  const differences: Array<AnswerInput['totalDifferences'][number]> = [];
  for (const { name, columns, rows } of tables) {
    const unitColumn = columns.findIndex((c) =>
      /^(?:unit|units|יחידה)$/iu.test(c),
    );
    const totalColumns = columns.map(
      (c) => TOTAL_HEADER.exec(c)?.[1] ?? totalLabel(c)?.unit,
    );
    for (const [i, row] of rows.entries()) {
      const rowUnit = text(row[unitColumn]);
      const total = row.map(totalLabel).find((c) => c !== null);
      for (const [j, cell] of row.entries()) {
        const inline = ROW_TOTAL.exec(text(cell));
        const label = inline ? totalLabel(inline[1] ?? '') : null;
        const headerUnit = totalColumns[j];
        const header = columns[j] ?? '';
        const lengthUnit =
          isMetreUnit(header) || FEET_UNIT.test(header)
            ? header
            : (/(?:_|\()(m|ft)\)?$/i.exec(header)?.[1]?.toLowerCase() ?? '');
        const rowQuantity =
          total &&
          (lengthUnit || LENGTH_HEADER.test(header) || row.length === 2);
        const metres = label
          ? differingMetres(inline?.[2] ?? '', label.unit || rowUnit, buildingM)
          : headerUnit !== undefined
            ? differingMetres(cell, headerUnit || rowUnit, buildingM)
            : rowQuantity
              ? differingMetres(
                  cell,
                  rowUnit || total.unit || lengthUnit,
                  buildingM,
                )
              : null;
        if (metres !== null)
          differences.push({
            sheet: name,
            cell: `${col(j)}${i + 2}`,
            metres,
          });
      }
    }
  }
  return differences;
}

/** A unit as the bill writes it: metres and each in the bill's language. */
function unitOf(unit: string, w: Words): string {
  const u = unit.trim().toLowerCase();
  if (isMetreUnit(u)) return w.metre;
  if (/^(each|ea|pcs?|no\.?|יח['׳]?|יחידה)$/.test(u)) return w.each;
  return unit.trim();
}

const numberOr = (v: string): number | string =>
  /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v;

interface Line {
  system: string;
  size: string;
  length: number;
  labelled: number | null;
  byLabel: number;
  byWidth: number;
  along: number;
  once: number;
  /** Each sheet's own length, in order. */
  sheets: Map<string, number>;
  filed: string | null;
}

/** The metres a line counts once: all of a row not split by size. */
const onceOf = (l: Line, allSizes: string): number =>
  l.size === allSizes ? l.once : Math.min(l.once, l.length);

/** Floor names compared without spaces, case, or the kind of dash. */
const floorKey = (floor: string): string =>
  floor
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, '')
    .toLowerCase();

/**
 * The bases a --rows row in metres may have on a floor its summaries
 * measure: a riser or stack height (vertical), or a length written on the
 * sheet (stated), in English or Hebrew.
 */
const OWN_METRES = /^\s*(vertical|stated|אנכי|נקוב)(?![\p{L}\p{N}])/iu;

/**
 * Pipe in the summaries' --open boxes, by name: a name given on several
 * sheets, such as a link drawn on two buildings' sheets, is one item,
 * counted once at its longest measure, with each sheet and floor that
 * draws it. It is in no total: the summaries left it out.
 */
export function openPipe(
  sheets: readonly SheetIn[],
  nameOf: (s: SheetIn) => string,
): Array<{
  name: string;
  length: number;
  systems: Array<{ system: string; length: number }>;
  sheet: string;
  sheets: string[];
  floors: string[];
}> {
  const byName = new Map<
    string,
    { name: string; drawn: Array<{ s: SheetIn; o: Json }> }
  >();
  for (const s of sheets)
    for (const o of rows(s.doc, 'open')) {
      const name = text(o.name).trim();
      if (!name) continue;
      const key = name.toLowerCase().replace(/\s+/g, ' ');
      const had = byName.get(key) ?? { name, drawn: [] };
      had.drawn.push({ s, o });
      byName.set(key, had);
    }
  return [...byName.values()].map(({ name, drawn }) => {
    const longest = drawn.reduce((a, b) =>
      num(b.o.length_m) > num(a.o.length_m) ? b : a,
    );
    const systems = Array.isArray(longest.o.systems)
      ? (longest.o.systems as Json[]).map((y) => ({
          system: text(y.system),
          length: num(y.length_m),
        }))
      : [];
    return {
      name,
      length: num(longest.o.length_m),
      systems,
      sheet: nameOf(longest.s),
      sheets: [...new Set(drawn.map((d) => nameOf(d.s)))],
      floors: [...new Set(drawn.map((d) => d.s.floor))],
    };
  });
}

/**
 * Lengths of a floor come from its summaries: a --rows row in metres for a
 * floor a summary measures is refused, unless its basis is vertical or
 * stated. Pipe measured outside the summaries would carry the workbook's
 * stamp without the summaries' checks. A summary whose --exclude boxes left
 * out the sheet's pipe measures its floor too: its pipe is there, boxed out.
 */
function checkMetreRows(extra: ExtraRow[], sheets: SheetIn[], w: Words): void {
  const measured = new Map<string, string>();
  for (const s of sheets) {
    const out = s.doc.excluded_m;
    const boxedOut =
      !!excludedText(s.doc) && (typeof out !== 'number' || out > 0);
    if (s.measured && (s.assigned + s.unassignedM > 0 || boxedOut))
      measured.set(floorKey(s.floor), s.floor);
  }
  const own = extra.filter(
    (e) =>
      e.to === 'bill' &&
      unitOf(e.values.unit ?? '', w) === w.metre &&
      (e.values.quantity ?? '') !== '' &&
      !OWN_METRES.test(e.values.basis ?? '') &&
      measured.has(floorKey(e.values.floor ?? '')),
  );
  const first = own[0];
  if (!first) return;
  const floor = measured.get(floorKey(first.values.floor ?? '')) as string;
  const more =
    own.length > 1
      ? ` Rows ${own
          .slice(1, 6)
          .map((e) => e.line)
          .join(
            ', ',
          )}${own.length > 6 ? ` and ${own.length - 6} more` : ''} do the same.`
      : '';
  throw usage(
    `Row ${first.line} of the --rows file gives metres for floor ${floor}, which its summaries measure. Lengths come from the summaries. bill files a colour by its pipe labels; --assign files another colour or a layer. A riser or stack height takes basis vertical, and a length written on the sheet basis stated.${more}`,
  );
}

/** A --rows length repeats a run when within this many metres of it. */
const REPEAT_M = 0.05;
/** Runs shorter than this, in metres, are too common to call a repeat. */
const REPEAT_MIN_M = 1;

/**
 * A --rows row in metres (a riser height, a length written on the sheet)
 * that repeats a run the floor's summary measured once, on the centre line
 * between its two edges, is refused: a pipe drawn as two edges is one pipe,
 * already in the bill, and its second edge is no second pipe. The length
 * matches when it is a centre-line run's, or all of a system's centre-line
 * runs' together, within REPEAT_M [default], for runs of REPEAT_MIN_M or
 * more. --not-repeat <row> takes a row that is another pipe after all.
 */
function checkRepeatRows(
  extra: ExtraRow[],
  sheets: SheetIn[],
  w: Words,
  input: CommandInput,
): void {
  const allowed = new Set<number>();
  for (const a of list(input.values, 'not-repeat'))
    for (const part of a.split(',')) {
      if (!/^\s*\d{1,6}\s*$/.test(part))
        throw usage(
          '--not-repeat takes the line of a --rows row, as the refusal names it, the header being line 1: --not-repeat 3, or --not-repeat 3,5.',
        );
      allowed.add(Number(part));
    }
  const byFloor = new Map<string, Array<{ system: string; m: number }>>();
  for (const s of sheets) {
    const centre = rows(s.doc, 'runs').filter(
      (r) => r.edges === 2 && typeof r.length_m === 'number',
    );
    if (!centre.length) continue;
    const list = byFloor.get(floorKey(s.floor)) ?? [];
    const sums = new Map<string, number>();
    for (const r of centre) {
      const m = r.length_m as number;
      const system = text(r.group);
      sums.set(system, (sums.get(system) ?? 0) + m);
      if (m >= REPEAT_MIN_M) list.push({ system, m });
    }
    for (const [system, m] of sums)
      if (m >= REPEAT_MIN_M) list.push({ system, m });
    byFloor.set(floorKey(s.floor), list);
  }
  if (!byFloor.size) return;
  for (const e of extra) {
    if (e.to !== 'bill' || allowed.has(e.line)) continue;
    if (unitOf(e.values.unit ?? '', w) !== w.metre) continue;
    const q = Number((e.values.quantity ?? '').replace(',', '.'));
    if (!Number.isFinite(q) || q <= 0) continue;
    const hit = (byFloor.get(floorKey(e.values.floor ?? '')) ?? []).find(
      (r) => Math.abs(r.m - q) <= REPEAT_M,
    );
    if (!hit) continue;
    throw usage(
      `Row ${e.line} of the --rows file gives the length of ${hit.system} that summary measured once, on the centre line between its two edges: a pipe drawn as two edges is one pipe, in the bill already. Leave the row out; the summary's "two edges, one pipe" check says per pair whether each edge carries a size label of its own. If it is another pipe, give --not-repeat ${e.line}.`,
    );
  }
}

/**
 * --storeys may raise the storeys a floor named as a range stands for, but
 * not lower them: a sheet that stands for one storey is named by it.
 */
function checkStoreys(storeys: ReadonlyMap<string, number>): void {
  const named = storeysFromNames([...storeys.keys()], new Map());
  for (const [floor, n] of storeys) {
    const range = named.get(floor);
    if (range !== undefined && n < range)
      throw usage(
        `${floor} names ${range} storeys, and --storeys gives it ${n}. If the sheet stands for one storey, name that storey as the floor.`,
      );
  }
}

/**
 * Each colour or layer --assign names must be one a summary lists under
 * unassigned, or the colour of a system --confirm takes in: an --assign
 * that files nothing is a mistyped key.
 */
function checkAssign(
  assign: ReadonlyMap<string, string>,
  sheets: SheetIn[],
  confirmedKeys: ReadonlySet<string>,
): void {
  const all = sheets.flatMap((s) => rows(s.doc, 'unassigned'));
  [...assign].forEach(([key, system], i) => {
    if (confirmedKeys.has(key)) return;
    if (!all.some((u) => filedRow(new Map([[key, system]]), u)))
      throw usage(
        `--assign ${i + 1} names a ${key.startsWith('#') ? 'colour' : 'layer'} that no summary given lists under unassigned. File a colour or layer a summary lists: its selector, its layer, or its #rrggbb.`,
      );
  });
}

function sameFile(a: string, b: string): boolean {
  if (resolve(a) === resolve(b)) return true;
  try {
    const left = statSync(a);
    const right = statSync(b);
    return left.dev === right.dev && left.ino === right.ino;
  } catch {
    return false;
  }
}

// A layer name is a literal identifier. A related numbered layer is a
// lead for review, never permission to inherit a legend caption or size.
export function layerEvidence(
  sheets: readonly Pick<SheetIn, 'file' | 'page' | 'floor' | 'doc'>[],
  assign: ReadonlyMap<string, string>,
) {
  const occupied = new Set<string>();
  const families = new Map<string, Set<string>>();
  const layers = new Set<string>();
  const legends = new Map<string, Set<string>>();
  const colours = new Set<string>();
  const counts = new Map<string, number>();
  const family = (layer: string) => /^([A-Z]{2,})[0-9]+$/.exec(layer)?.[1];
  const remember = (selector: string, legend: boolean) => {
    const layer = layerOf(selector)?.toUpperCase();
    if (!layer) return;
    layers.add(layer);
    const root = family(layer);
    if (legend) {
      const colour = hexOf(selector);
      if (colour) {
        colours.add(colour);
        const palette = legends.get(layer) ?? new Set<string>();
        palette.add(colour);
        legends.set(layer, palette);
      }
      if (root) {
        const related = families.get(root) ?? new Set<string>();
        related.add(layer);
        families.set(root, related);
      }
    }
  };
  for (const s of sheets) {
    // A system override can hide the original printed colour from systems.
    for (const r of rows(s.doc, 'legend')) {
      const colour = text(r.color);
      if (hexOf(colour)) colours.add(colour.toLowerCase());
      if (text(r.layer)) remember(`${text(r.layer)}@${colour}`, true);
    }
    for (const system of rows(s.doc, 'systems')) {
      occupied.add(text(system.system).toUpperCase());
      for (const r of rowSelectors(system))
        remember(r.selector, system.legend === true);
    }
    for (const u of rows(s.doc, 'unassigned')) {
      for (const r of rowSelectors(u)) {
        const key = r.selector.toUpperCase().split(/\s/)[0] ?? '';
        counts.set(key, (counts.get(key) ?? 0) + 1);
        remember(r.selector, false);
      }
    }
  }
  for (const system of assign.values()) occupied.add(system.toUpperCase());
  const literal = new Map<string, { layer: string; label: string }>();
  const candidates = new Map<Json, Json>();
  const initials = new Map<string, number>();
  for (const layer of layers) {
    const first = layer.charAt(0);
    initials.set(first, (initials.get(first) ?? 0) + 1);
  }
  for (const s of sheets)
    for (const u of rows(s.doc, 'unassigned')) {
      const selector = text(u.selector);
      const layer = layerOf(selector);
      if (!layer || filedRow(assign, u)) continue;
      const upper = layer.toUpperCase();
      const root = family(upper);
      const related = root
        ? [...(families.get(root) ?? [])].filter((other) => other !== upper)
        : [];
      const labels = rows(u, 'run_labels');
      const label = text(labels[0]?.label);
      const size = text(u.direct_size);
      const code = label.slice(0, label.length - size.length - 1).toUpperCase();
      const exact =
        !!size &&
        label.endsWith('-' + size) &&
        (code === upper ||
          (code === upper.charAt(0) && initials.get(code) === 1));
      if (related.length)
        candidates.set(u, {
          file: s.file,
          page: s.page,
          floor: s.floor,
          selector,
          related_layers: related,
          gross_m: num(u.length_m),
          labelled_m: num(u.labelled_m),
          runs: num(u.runs),
          labels,
          conflicting_codes: labels
            .filter((l) => {
              const code = /^([A-Za-z]+[0-9]+)-/.exec(text(l.label))?.[1];
              return code && code.toUpperCase() !== upper;
            })
            .map((l) => l.label),
        });
      if (
        !exact ||
        !/^([A-Za-z]{3,40})@#[0-9a-f]{6}$/i.test(selector) ||
        legends.get(upper)?.size !== 1 ||
        occupied.has(upper) ||
        colours.has(hexOf(selector) ?? '') ||
        counts.get(selector.toUpperCase()) !== 1 ||
        u.runs !== 1 ||
        u.labelled_m !== u.length_m ||
        !(num(u.length_m) > 0) ||
        labels.length !== 1 ||
        labels[0]?.labels !== 1 ||
        !Array.isArray(u.label_runs) ||
        u.label_runs.length !== 1 ||
        !Array.isArray(u.label_runs[0]) ||
        u.label_runs[0].length !== 1 ||
        u.label_runs[0][0] !== 0 ||
        u.labels !== label ||
        u.labels_name !== '-' ||
        u.asked_as ||
        u.style_remainder ||
        (u.legend_colour_of && u.legend_colour_of !== '-') ||
        u.legend !== false
      )
        continue;
      literal.set(selector, { layer, label });
    }
  // Only rows still open after all colour and label filings need review.
  function pending(
    final: ReadonlyMap<string, string>,
    notPipe: ReadonlyMap<Json, string>,
  ) {
    return [...candidates].flatMap(([row, evidence]) =>
      filedRow(final, row) || notPipe.has(row) ? [] : [evidence],
    );
  }
  return { literal, pending };
}

export async function bill(input: CommandInput): Promise<string> {
  const ownerFile = str(input.values, 'owner-labels');
  const owner =
    ownerFile === undefined
      ? undefined
      : ownerLabels(readJson(input, ownerFile, '--owner-labels', 1024 * 1024));
  if (input.values.check !== undefined) return billCheck(input, owner);
  const colourWithin = colourWithinOf(str(input.values, 'colour-within'));
  const answerLimit = answerLimitOf(str(input.values, 'answer-limit'));
  const display = { owner, colourWithin };
  const word = owner?.word ?? ((key: string) => key);
  const prose = owner?.prose ?? ((text: string) => text);
  if (input.values.against !== undefined)
    throw usage('--against goes with --check.');
  const firstBands = bands(input.values);
  const otherBands = firstBands.title ? { title: firstBands.title } : {};
  const xlsxFlag = str(input.values, 'xlsx');
  if (xlsxFlag === undefined)
    throw usage('Name the workbook to write: --xlsx <file.xlsx>.');
  if (!/\.xlsx$/i.test(xlsxFlag)) throw usage('--xlsx must end in .xlsx.');
  const langFlag = (str(input.values, 'lang') ?? 'en').toLowerCase();
  if (langFlag !== 'en' && langFlag !== 'he')
    throw usage('--lang takes en or he.');
  const lang = langFlag as Lang;
  const units = unitsOf(input.values.units);
  const xlsxPath = resolvePath(input.io, xlsxFlag);
  const saveFlag = str(input.values, 'save');
  if (saveFlag && sameFile(resolvePath(input.io, saveFlag), xlsxPath))
    throw usage('--save and --xlsx need different files.');
  if (input.values.force !== true && existsSync(xlsxPath))
    throw new AxiError(
      'exists',
      'A file is already at the --xlsx path. Choose another name, or add --force to replace it.',
    );
  const assign = readAssign(input);
  const extra = readRows(input);
  const storeys = readStoreys(input);
  const rtl = lang === 'he';
  // The owner's --sheet titles: a title of the bill's own that the owner
  // takes, or --own-title, retitles the bill's sheet.
  const owned = readExtraSheets(input, lang, rtl);
  const extraSheets = owned.tables;
  const w: Words = {
    ...WORDS[lang],
    ...owned.titles,
    ...Object.assign(
      {},
      ...owned.retitled.map((r) => RETITLED_TEXTS[lang][r.key]?.(r.title)),
    ),
  };
  // The check details are English: they name a sheet the English bill
  // retitled by its new title.
  const seen: Record<OwnSheet, string> = lang === 'en' ? w : WORDS.en;
  const askOver = askOverOf(input.values);
  const notSymbolWords = notSymbolWordsOf(input);
  const sheets = readSheets(input);
  const evidence = layerEvidence(sheets, assign);
  const literal =
    input.values['literal-layers'] === true
      ? evidence.literal
      : new Map<string, { layer: string; label: string }>();
  for (const [key, v] of literal) assign.set(key, v.layer);
  const rules = filingRulesOf(input);
  const heldTargets = heldAssigns(input, sheets, assign, rules);
  const outsideNames = new Set(
    [...assign.keys(), ...assign.values()].map(outsideKey),
  );
  const requestedOutside = new Set([
    ...(input.replayedOutside ?? []).map((e) => outsideKey(e.name)),
    ...list(input.values, 'outside').map((value) =>
      outsideKey(outsideEntry(value, outsideNames).name),
    ),
  ]);
  const ownerTargets = [...assign].flatMap(([key, system]) =>
    requestedOutside.has(outsideKey(key)) ||
    requestedOutside.has(outsideKey(system))
      ? [system]
      : [],
  );
  const {
    asked: askedSystems,
    confirmedKeys,
    refiled,
  } = askedApart(input, sheets, assign, [
    ...heldTargets.map((h) => h.system),
    ...ownerTargets,
    ...loweredFilings(sheets, assign, rules).map((l) => l.confirm),
  ]);
  const lowered = loweredFilings(sheets, assign, rules);
  checkLowered(input, lowered, rules);
  const confirmed = [
    ...new Set(
      sheets.flatMap((s) =>
        rows(s.doc, 'systems')
          .filter((y) => text(y.asked))
          .map((y) => text(y.system)),
      ),
    ),
  ];
  const overlaps = readOverlaps(input, sheets);
  const counts = readCounts(input, sheets, w);
  const identity = new TagIdentity(input.values);
  const counted = countLines(counts, overlaps, identity);
  identity.finish();
  for (const c of counts)
    for (const t of rows(c.doc, 'ambiguous_ids'))
      identity.checks.push({
        floor: c.floor,
        check: 'ambiguous_ids',
        result: 'look',
        detail: `${text(t.id)} at ${t.x},${t.y} in ${c.file} may be a range. Left out.`,
      });
  checkAssign(assign, sheets, confirmedKeys);
  checkMetreRows(extra, sheets, w);
  checkRepeatRows(extra, sheets, w, input);
  checkStoreys(storeys);
  const roomsIn = readRooms(input, sheets);
  const roomLines = countLines(roomsIn.rooms, overlaps);
  const roomsAsked =
    input.values.rooms === true ||
    str(input.values, 'room-names') !== undefined;
  const rulesUsed = filingRules(
    rules,
    {
      ...FILING_DEFAULTS,
      labelRuns: LABEL_RUNS,
    },
    word,
  );
  const notQuantity = readNotQuantity(input);
  const labelSaves = readLabels(
    input,
    sheets.map((s) => ({ ...s, aside: asideOf(s.doc) })),
    (a) => splitArg(input, a),
    (f, what) => readJson(input, f, what),
  );
  if (notQuantity.length && !labelSaves.length)
    throw usage(
      "--not-quantity marks a label kind a --labels save lists: give each sheet's `labels --save` with --labels.",
    );
  const kindLabels = kindLabelsOf(input);
  const headWords = headWordsOf(input);
  const headRange = headRangeOf(input);
  // Notes that differ between the sheets, and those the owner need not be
  // asked about. A picture page has no text to keep notes of: it is no
  // summary saved before notes were kept.
  const notesDiff = notesDiffer(
    sheets.filter((s) => !s.picture).map((s) => ({ name: s.file, doc: s.doc })),
  );
  markNotRelevant(notesDiff.items, list(input.values, 'not-relevant'));
  // A colour the legend gives a row is that row's, under the row's own
  // text, even where a --system list named other systems: a legend colour
  // is never left unassigned.
  // The caller's own --assign entries, before the legend and labels add to
  // them: one that files a colour under the system it resembles is filed
  // by resemblance.
  const given = new Map(assign);
  const legendFiled = legendColourFilings(sheets, assign);
  for (const [key, f] of legendFiled) assign.set(key, f.system);
  const labelled = assignByLabels(
    sheets.map((s) => s.doc),
    assign,
    rules,
  );
  // An asked system is a question with its metres whatever its labels
  // file, as a colour labelled on too few runs is.
  for (const a of askedSystems)
    if (
      !a.filed &&
      !labelled.questions.some((q) => q.key === a.key && q.reason === 'run') &&
      !labelled.filings.some((f) => f.key === a.key)
    ) {
      labelled.questions = labelled.questions.filter((q) => q.key !== a.key);
      labelled.questions.push({
        key: a.key,
        reason: 'run',
        rows: [a.system],
        labels: a.labels,
        length: a.length,
        labelledPct: a.labelledPct,
      });
    }
  const byLabels = labelled.lines;
  const notPipe = notPipeOf(list(input.values, 'not-pipe'), sheets, assign);

  const review = evidence.pending(assign, notPipe);
  const floors: string[] = [];
  for (const s of sheets) if (!floors.includes(s.floor)) floors.push(s.floor);
  for (const c of counts) if (!floors.includes(c.floor)) floors.push(c.floor);
  for (const e of extra) {
    const f = e.values.floor ?? '';
    if (e.to === 'bill' && f && !floors.includes(f)) floors.push(f);
  }
  for (const floor of storeys.keys())
    if (!floors.includes(floor))
      throw usage(
        `--storeys names floor ${floor}, which no summary${counts.length ? ', --counts file' : ''} or --rows row has. The floors are: ${floors.join(', ')}.`,
      );
  const fromNames = storeysFromNames(floors, storeys);
  for (const [floor, n] of fromNames) storeys.set(floor, n);
  const timesOf = (floor: string) => storeys.get(floor) ?? 1;
  const sheetsOf = (floor: string) => sheets.filter((s) => s.floor === floor);
  // A sheet in a message: with its page when the file name alone is not enough.
  const nameOf = (s: SheetIn): string =>
    s.page > 1 || sheets.some((o) => o !== s && o.file === s.file)
      ? `${s.file} ${word('page')} ${s.page}`
      : s.file;
  const openItems = openPipe(sheets, nameOf);

  // Lengths by floor, system and size, from each sheet's sizes.
  const lines = new Map<string, Map<string, Line>>();
  const lineOf = (
    floor: string,
    system: string,
    size: string,
    filed: string | null = null,
  ): Line => {
    let byFloor = lines.get(floor);
    if (!byFloor) {
      byFloor = new Map();
      lines.set(floor, byFloor);
    }
    const key = `${system}\u0000${size}\u0000${filed ?? ''}`;
    let line = byFloor.get(key);
    if (!line) {
      line = {
        system,
        size,
        length: 0,
        labelled: null,
        byLabel: 0,
        byWidth: 0,
        along: 0,
        once: 0,
        sheets: new Map(),
        filed,
      };
      byFloor.set(key, line);
    }
    return line;
  };
  // An --assign that files a colour under the one legend system its summary
  // says it resembles (resembles), where no label names a system, is filed
  // by resemblance: so says its basis. Every row the key files must say so.
  const resembledKeys = new Map<
    string,
    { system: string; distance: number; within: number } | null
  >();
  const noteResembled = (
    filed: { system: string; key: string },
    u: Json,
    doc: Json,
  ) => {
    // The summary saves what each unassigned colour resembles apart from
    // its rows, under resembles, by selector.
    const like = rows(doc, 'resembles').find(
      (r) => text(r.selector) === text(u.selector),
    );
    const near = like?.near;
    const first = Array.isArray(near)
      ? (near[0] as Json | undefined)
      : undefined;
    const by =
      like &&
      given.get(filed.key) === filed.system &&
      !legendFiled.has(filed.key) &&
      text(like.resembles) === filed.system &&
      (!text(u.labels_name) || text(u.labels_name) === '-')
        ? {
            system: filed.system,
            distance: num(first?.distance),
            within: num(like.within),
          }
        : null;
    if (!resembledKeys.has(filed.key) || !by) resembledKeys.set(filed.key, by);
  };
  const filedSelectors = new Map<string, SelectorRef[]>();
  const sumFails: string[] = [];
  for (const s of sheets) {
    if (!s.measured) continue;
    let sum = 0;
    for (const z of rows(s.doc, 'sizes')) {
      const system = text(z.group) || text(z.system);
      const length = num(z.length_m);
      if (!system || !(length > 0)) continue;
      sum += length;
      const size = text(z.size);
      const line = lineOf(
        s.floor,
        system,
        !size || size === 'unsized' ? w.unsized : size,
      );
      line.length += length;
      line.sheets.set(s.file, (line.sheets.get(s.file) ?? 0) + length);
      if (typeof z.labelled_m === 'number') {
        line.labelled = (line.labelled ?? 0) + z.labelled_m;
        line.byLabel += z.labelled_m;
      }
      line.byWidth += num(z.width_m);
      line.along += num(z.along_m);
    }
    if (Math.abs(sum - s.assigned) > SUM_SLACK)
      sumFails.push(`${nameOf(s)}: ${w.sumText(round(sum, 2), s.assigned)}`);
    // A detail's overlap deductions carry a selector but no size. Keep
    // those filed metres together so the shared part is subtracted once.
    const nettedDetail = overlaps.some((o) =>
      o.details.some((d) => d.netted && d.sheet.key === s.key),
    );
    // Colours the owner's labels name, filed under their system.
    for (const u of rows(s.doc, 'unassigned')) {
      const filed = filedRow(assign, u);
      if (!filed) continue;
      noteResembled(filed, u, s.doc);
      const selectors = filedSelectors.get(filed.key) ?? [];
      for (const part of rowSelectors(u)) selectors.push(part);
      filedSelectors.set(filed.key, selectors);
      const direct = nettedDetail ? '' : text(u.direct_size);
      const line = lineOf(
        s.floor,
        filed.system,
        direct || w.unsized,
        filed.key,
      );
      if (direct) {
        line.labelled = (line.labelled ?? 0) + num(u.length_m);
        line.byLabel += num(u.length_m);
      }
      line.length += num(u.length_m);
      line.sheets.set(s.file, (line.sheets.get(s.file) ?? 0) + num(u.length_m));
    }
  }

  // Pipe drawn on a general sheet and a detail placed on it counts once.
  const onceUnassigned = new Map<string, number>();
  const unmatched = new Map<string, number>();
  // What each detail sheet takes off each line, before a line's own cap.
  const takenBy = new Map<string, Map<Line, number>>();
  const take = (key: string, line: Line, m: number) => {
    line.once += m;
    let byLine = takenBy.get(key);
    if (!byLine) {
      byLine = new Map();
      takenBy.set(key, byLine);
    }
    byLine.set(line, (byLine.get(line) ?? 0) + m);
  };
  for (const o of overlaps) {
    const netted = new Map(
      o.details.filter((d) => d.netted).map((d) => [d.sheet.file, d] as const),
    );
    if (!netted.size) continue;
    const used = new Set<Json>();
    const saved = new Map<string, Json[]>();
    for (const r of rows(o.doc, 'runs')) {
      const d = netted.get(text(r.sheet));
      const shared = num(r.shared_m);
      if (!d || !(shared > 0)) continue;
      const s = d.sheet;
      let pool = saved.get(s.key);
      if (!pool) {
        pool = rows(s.doc, 'runs');
        saved.set(s.key, pool);
      }
      const match = pool.find((m) => !used.has(m) && sameRun(m, r));
      if (match) {
        used.add(match);
        const size = text(match.size);
        const line = lineOf(
          s.floor,
          text(match.group),
          !size || size === 'unsized' ? w.unsized : size,
        );
        take(s.key, line, Math.min(shared, num(match.length_m)));
        continue;
      }
      const system = text(r.system);
      const named = systemNamed(system, [s, o.general]);
      if (named) {
        take(s.key, lineOf(s.floor, named, w.allSizes), shared);
        continue;
      }
      const filed = filedFor(assign, system);
      if (filed) {
        take(
          s.key,
          lineOf(s.floor, filed.system, w.unsized, filed.key),
          shared,
        );
        continue;
      }
      const hex = hexOf(system);
      const layer = layerOf(system);
      const row = rows(s.doc, 'unassigned').find((u) =>
        text(u.layer) && text(u.layer) !== '-'
          ? text(u.layer) === layer
          : hexOf(text(u.selector)) === hex,
      );
      if (row) {
        const k = `${s.key}\u0000${rowKey(row)}`;
        onceUnassigned.set(k, (onceUnassigned.get(k) ?? 0) + shared);
        continue;
      }
      unmatched.set(s.key, (unmatched.get(s.key) ?? 0) + shared);
    }
  }

  // The groups outside the approved quantity: by --outside, or by a --rows
  // row's own outside cell. Every group the bill adds up can be named.
  const allLines = [...lines.values()].flatMap((m) => [...m.values()]);
  const billExtra = extra.filter((e) => e.to === 'bill');
  // The systems the legend names, each by its own name and by the name or
  // key that files a line its legend gives.
  const ofLegend = new Map<string, string>();
  const overrideEvidence = new Map<
    string,
    { captions: Set<string>; quotes: Set<string>; colors: Set<number> }
  >();
  const trackEvidence = list(input.values, 'outside-legend').length > 0;
  const protectAliases =
    trackEvidence ||
    !!input.replayedOutside?.length ||
    list(input.values, 'outside').length > 0;
  const legendFor = (
    name: string,
    doc: Json,
    selector: string,
    byColor: boolean,
  ) => {
    const taken = legendLinesTaken(doc, selector, byColor);
    const captions = [...new Set(taken.map((line) => line.caption))];
    if (trackEvidence && taken.length) {
      const key = outsideKey(name);
      const known = overrideEvidence.get(key) ?? {
        captions: new Set<string>(),
        quotes: new Set<string>(),
        colors: new Set<number>(),
      };
      for (const { caption, color, scopeCaption } of taken) {
        known.captions.add(scopeCaption || caption);
        known.quotes.add(caption);
        if (scopeCaption)
          known.quotes.add(scopeCaption.slice(scopeCaption.indexOf(' ') + 1));
        if (color !== null) known.colors.add(color);
      }
      overrideEvidence.set(key, known);
    }
    return captions.join(' / ');
  };
  const isLegend = (name: string, caption: string) => {
    const key = outsideKey(name);
    if (key && !ofLegend.has(key)) ofLegend.set(key, caption);
  };
  for (const y of sheets.flatMap((s) => rows(s.doc, 'systems')))
    if (
      y.legend === true ||
      text(y.in_legend) === 'yes' ||
      text(y.basis) === 'legend-from'
    )
      isLegend(text(y.system), text(y.system));
  const captions = new Set(
    sheets.flatMap((s) => legendCaptions(s.doc)).map(outsideKey),
  );
  for (const l of allLines)
    if (captions.has(outsideKey(l.system))) isLegend(l.system, l.system);
  for (const s of sheets) {
    for (const y of rows(s.doc, 'systems')) {
      const name = text(y.system);
      const taken = legendFor(
        name,
        s.doc,
        text(y.selector),
        trackEvidence || (protectAliases && text(y.basis) === 'flag'),
      );
      if (taken) isLegend(name, taken);
    }
    for (const u of rows(s.doc, 'unassigned')) {
      const filed = filedRow(assign, u);
      if (!filed) continue;
      const taken = legendFor(
        filed.system,
        s.doc,
        text(u.selector),
        trackEvidence,
      );
      if (!taken) continue;
      isLegend(filed.system, taken);
      isLegend(filed.key, taken);
    }
  }
  const outside = readOutside(input, {
    legend: ofLegend,
    lines: allLines,
    legendEvidence: overrideEvidence,
    summaries: sheets.map((s) => s.doc),
    names: [
      ...allLines.map((l) => l.system),
      ...[...counted.values()].flat().map((l) => l.text),
      ...billExtra.map((e) => e.values.description ?? '').filter(Boolean),
    ],
    keys: allLines.flatMap((l) => (l.filed ? [l.filed] : [])),
    unassigned: (name) => {
      const key = outsideKey(name);
      return sheets.some((s) =>
        rows(s.doc, 'unassigned').some(
          (u) =>
            !filedRow(assign, u) &&
            [
              rowKey(u),
              hexOf(text(u.selector)) ?? '',
              layerOf(text(u.selector)) ?? '',
              text(u.selector),
              text(u.asked_as),
            ].some((k) => k !== '' && outsideKey(k) === key),
        ),
      );
    },
  });
  if (requestedOutside.size && given.size) {
    const ownerAnswers = new Set(list(input.values, 'confirm').map(outsideKey));
    for (const s of sheets)
      for (const u of rows(s.doc, 'unassigned')) {
        const filed = filedRow(given, u);
        if (
          num(u.length_m) <= 0 ||
          !filed ||
          !outside.reasonOf(filed.system, filed.key) ||
          ownerAnswers.has(outsideKey(filed.system)) ||
          labelSupports(u, filed.system)
        )
          continue;
        throw usage(
          `--assign files a colour under ${filed.system}, and --outside would exclude it. A label on the run must name the system, or use --confirm after the owner identifies it. Otherwise leave it unassigned and ask the owner.`,
        );
      }
  }
  // A name the caller gave (--system, --assign, a --rows description) that
  // says the group is outside, where nothing says which it is. A name a
  // legend gives is the sheet's, and --confirm is the owner's word for one.
  const ofSheet = new Set<string>();
  const ofCaller = new Set([...given.values()].map(outsideKey));
  for (const y of sheets.flatMap((s) => rows(s.doc, 'systems')))
    (text(y.basis) === 'flag' ? ofCaller : ofSheet).add(
      outsideKey(text(y.system)),
    );
  for (const c of list(input.values, 'confirm')) ofSheet.add(outsideKey(c));
  const unsaid = new Map<string, number>();
  for (const l of allLines) {
    const key = outsideKey(l.system);
    if (
      ofCaller.has(key) &&
      !ofSheet.has(key) &&
      saysOutside(l.system) &&
      !outside.said(l.system, l.filed)
    )
      unsaid.set(
        l.system,
        (unsaid.get(l.system) ?? 0) + Math.max(0, l.length - l.once),
      );
  }
  refuseUnsaid([
    ...[...unsaid].map(([name, m]) => ({ name, quantity: `${round(m, 1)} m` })),
    ...billExtra
      .filter(
        (e) =>
          e.outside === null &&
          saysOutside(e.values.description ?? '') &&
          !outside.said(e.values.description ?? ''),
      )
      .map((e) => ({
        name: e.values.description ?? '',
        quantity: `row ${e.line} of the --rows file`,
      })),
  ]);
  const legendOverrides = [...outside.legendOverrides.values()];
  const overrideOf = (l: Line) =>
    outside.legendOverrides.get(outsideKey(l.system));
  const lineReasonOf = (l: Line) =>
    overrideOf(l)?.reason ?? outside.reasonOf(l.system, l.filed);
  const extraOutside = (e: ExtraRow): string | null =>
    e.outside ?? outside.reasonOf(e.values.description ?? '');
  const anyOutside =
    allLines.some((l) => lineReasonOf(l) !== null) ||
    [...counted.values()]
      .flat()
      .some((l) => outside.reasonOf(l.text) !== null) ||
    billExtra.some((e) => extraOutside(e) !== null);
  // Their rows, written after every floor's total, and what each group holds.
  const outsideRows: Cell[][] = [];
  const overrideReasons = new Map<Cell[], string>();
  const outsideGroups = new Map<
    string,
    {
      name: string;
      code: string | null;
      reason: string;
      unit: string;
      floors: Map<string, number>;
    }
  >();

  // The bill: each floor's rows, its extra rows, then its total.
  const C = Object.fromEntries(
    WORDS.en.billColumns.map((c, i) => [c, i] as const),
  ) as Record<(typeof WORDS.en.billColumns)[number], number>;
  const billRows: Cell[][] = [];
  // The owner may give counts and measurements the same wording.
  const measuredRows = new Set<Cell[]>();
  let pipeRows = 0;
  const fineUnits = new Set<string>();
  const billTable: Table = {
    name: w.bill,
    columns: [...w.billColumns],
    rows: billRows,
    rtl,
    ...firstBands,
    kinds: [
      'text',
      'location',
      'item',
      'text',
      'unit',
      'quantity',
      'length',
      'length',
      'money',
      'money',
      'text',
      'text',
      'note',
    ],
    unitColumn: C.unit,
    decimalUnits: [w.metre],
    fineUnits,
    tints: [null, null, null, null, null, 'result'],
  };
  const billAt = (index: number) => bodyRow(billTable, index);
  const otherFirst = bodyRow(otherBands, 0);
  const special = new Map<Cell[], RowKind>();
  const kindOf = (row: Cell[]): RowKind => special.get(row) ?? 'body';
  const floorTotals: Array<{ row: number; metres: number }> = [];
  const floorRows: Row[] = [];
  const unsizedGaps: Array<{ floor: string; text: string }> = [];
  const r1 = (n: number) => round(n, 1);
  const unassignedOf = (floor: string, pendingOnly = false) =>
    sheetsOf(floor).reduce(
      (t, s) =>
        t +
        rows(s.doc, 'unassigned')
          .filter(
            (u) => !filedRow(assign, u) && (!pendingOnly || !notPipe.has(u)),
          )
          .reduce((a, u) => a + num(u.length_m), 0),
      0,
    );
  floors.forEach((floor, f) => {
    const first = billAt(billRows.length);
    let n = 0;
    let metres = 0;
    let once = 0;
    let outsideM = 0;
    const apart: Cell[][] = [];
    // A row of the bill: in its floor's block, numbered as it comes, or, with
    // a reason, kept for the rows outside the approved quantity.
    const put = (
      cells: Cell[],
      group: { name: string; code: string | null },
      reason: string | null,
    ) => {
      if (reason === null) {
        n++;
        cells[C.item] ??= `${f + 1}.${String(n).padStart(2, '0')}`;
        cells[C.total] = priceFormula(billAt(billRows.length));
        billRows.push(cells);
        return;
      }
      cells[C.remarks] = [w.outsideRemark(reason), cells[C.remarks]]
        .filter(Boolean)
        .join('; ');
      apart.push(cells);
      const q = cells[C.quantity];
      if (typeof q !== 'number') return;
      const unit = String(cells[C.unit] ?? '');
      if (unit === w.metre) outsideM += q;
      const key = [group.name, group.code ?? '', reason, unit].join('\u0000');
      const g = outsideGroups.get(key) ?? {
        ...group,
        reason,
        unit,
        floors: new Map<string, number>(),
      };
      outsideGroups.set(key, g);
      g.floors.set(floor, round((g.floors.get(floor) ?? 0) + q, 3));
    };
    const own = [...(lines.get(floor)?.values() ?? [])];
    // Systems in the order first read; sizes in that order, unsized last.
    const order = (l: Line) =>
      l.size === w.allSizes ? 2 : l.size === w.unsized ? 1 : 0;
    const systems = [...new Set(own.map((l) => l.system))];
    own.sort(
      (a, b) =>
        systems.indexOf(a.system) - systems.indexOf(b.system) ||
        (a.filed ? 1 : 0) - (b.filed ? 1 : 0) ||
        order(a) - order(b),
    );
    for (const l of own) {
      // Shared pipe no size row holds is taken off in a row of its own.
      const onceM = r1(onceOf(l, w.allSizes));
      const quantity =
        l.size === w.allSizes ? -onceM : r1(Math.max(0, l.length - l.once));
      if (!(l.length > 0) && !(onceM > 0)) continue;
      const cells: Cell[] = new Array(w.billColumns.length).fill(null);
      cells[C.floor] = floor;
      cells[C.description] =
        l.size === w.allSizes ? w.bothSheets(l.system) : l.system;
      cells[C.size] = l.size;
      cells[C.unit] = w.metre;
      cells[C.quantity] = quantity;
      cells[C.labelled_m] = l.labelled === null ? null : r1(l.labelled);
      cells[C.counted_once_m] = onceM || null;
      const own = [...l.sheets];
      cells[C.sheet] =
        own.length > 1
          ? own.map(([s, m]) => `${s} ${r1(m)} m`).join('; ')
          : (own[0]?.[0] ?? null);
      const byLegend = l.filed ? legendFiled.get(l.filed) : undefined;
      const resembled = l.filed ? resembledKeys.get(l.filed) : undefined;
      cells[C.basis] = l.filed
        ? byLegend
          ? w.legendBasis
          : resembled
            ? w.resembledBasis
            : w.filed
        : l.size === w.allSizes
          ? w.overlapBasis
          : w.measured;
      cells[C.remarks] = l.filed
        ? byLegend
          ? w.legendRemark(byLegend.code, byLegend.row, byLegend.several)
          : resembled
            ? w.resembledRemark(
                l.filed,
                resembled.system,
                resembled.distance,
                resembled.within,
              )
            : w.filedRemark(l.filed)
        : l.size === w.unsized
          ? w.noSize
          : l.size === w.allSizes
            ? null
            : w.sizedBy(
                r1(l.byLabel),
                r1(l.byWidth),
                r1(Math.max(0, l.length - l.byLabel - l.byWidth - l.along)),
                r1(l.along),
              ) || null;
      const proof = l.filed ? literal.get(l.filed) : undefined;
      if (proof) cells[C.remarks] = `${cells[C.remarks]} · ${proof.label}`;
      const reason = lineReasonOf(l);
      const override = overrideOf(l);
      if (override) overrideReasons.set(cells, override.reason);
      measuredRows.add(cells);
      if (l.size !== w.allSizes || l.filed) pipeRows++;
      put(cells, { name: l.system, code: l.filed }, reason);
      if (reason === null) {
        metres += quantity;
        once += onceM;
      }
      if (l.size === w.unsized && !l.filed)
        unsizedGaps.push({
          floor,
          text: w.unsizedText(l.system, r1(l.length)),
        });
    }
    // These rows are priced alongside the pipes, but only pipe metres
    // belong in the floor and building length formulas.
    const framed = frameLines(sheetsOf(floor), overlaps, nameOf);
    for (const item of framed.values())
      for (const length of [false, true]) {
        const cells: Cell[] = new Array(w.billColumns.length).fill(null);
        cells[C.floor] = floor;
        cells[C.description] = item.caption;
        cells[C.size] = item.section || null;
        cells[C.unit] = length ? w.metre : w.each;
        cells[C.quantity] = length ? round(item.length, 3) : item.count;
        cells[C.basis] = length ? 'measured items' : 'counted items';
        cells[C.sheet] = [...item.sheets].join('; ');
        put(cells, { name: item.caption, code: null }, null);
      }
    for (const l of counted.get(floor) ?? []) {
      const cells: Cell[] = new Array(w.billColumns.length).fill(null);
      cells[C.floor] = floor;
      cells[C.description] = l.text;
      cells[C.size] = l.size;
      cells[C.unit] = w.each;
      cells[C.quantity] = l.quantity;
      const own = [...l.sheets].filter(([, q]) => q > 0);
      cells[C.sheet] =
        own.length > 1
          ? own.map(([s, q]) => `${s} ${q}`).join('; ')
          : (own[0]?.[0] ?? ([...l.sheets.keys()].join('; ') || null));
      cells[C.basis] =
        l.kind === 'symbols'
          ? word('symbols')
          : l.kind === 'tags'
            ? w.tagsBasis
            : w.countedBasis;
      cells[C.remarks] =
        [
          l.quantity === 0 && !l.leftOut && !l.once
            ? l.kind === 'symbols'
              ? `${word('symbols')}: 0`
              : w.countNone
            : null,
          l.byId
            ? w.countOnceById(l.byId)
            : l.once
              ? w.countOnce(l.once)
              : null,
          ...(l.joined ?? []),
          l.leftOut ? w.countLeftOut(l.leftOut) : null,
        ]
          .filter(Boolean)
          .join('; ') || null;
      put(cells, { name: l.text, code: null }, outside.reasonOf(l.text));
    }
    for (const e of billExtra) {
      if ((e.values.floor ?? '') !== floor) continue;
      const v = e.values;
      const cells: Cell[] = new Array(w.billColumns.length).fill(null);
      cells[C.item] = v.item || null;
      cells[C.floor] = floor;
      cells[C.description] = v.description || null;
      cells[C.size] = v.size || null;
      const unit = unitOf(v.unit ?? '', w);
      cells[C.unit] = unit || null;
      const q = numberOr(v.quantity ?? '');
      if (
        unit &&
        unit !== w.each &&
        unit !== w.metre &&
        typeof q === 'number' &&
        !Number.isInteger(q)
      )
        fineUnits.add(unit);
      cells[C.quantity] = q === '' ? null : q;
      cells[C.labelled_m] = v.labelled_m ? numberOr(v.labelled_m) : null;
      cells[C.sheet] = v.sheet || null;
      cells[C.basis] = v.basis || null;
      cells[C.remarks] = v.remarks || null;
      const reason = extraOutside(e);
      put(cells, { name: v.description ?? '', code: null }, reason);
      if (reason === null && unit === w.metre && typeof q === 'number')
        metres += q;
    }
    // Numbered on from the floor's own rows.
    for (const cells of apart) {
      n++;
      cells[C.item] ??= `${f + 1}.${String(n).padStart(2, '0')}`;
      outsideRows.push(cells);
    }
    const last = billAt(billRows.length) - 1;
    const r = billAt(billRows.length);
    const un = r1(unassignedOf(floor));
    const total: Cell[] = new Array(w.billColumns.length).fill(null);
    total[C.floor] = floor;
    total[C.description] = anyOutside ? w.floorApproved : w.floorTotal;
    total[C.unit] = w.metre;
    const q = col(C.quantity);
    const u = col(C.unit);
    const t = col(C.total);
    total[C.quantity] =
      last >= first
        ? {
            formula: framed.size
              ? `SUMIFS(${q}${first}:${q}${last},${u}${first}:${u}${last},"${w.metre}",${col(C.basis)}${first}:${col(C.basis)}${last},"<>measured items")`
              : `SUMIF(${u}${first}:${u}${last},"${w.metre}",${q}${first}:${q}${last})`,
            value: round(metres, 1),
          }
        : 0;
    total[C.counted_once_m] = once ? r1(once) : null;
    total[C.total] =
      last >= first
        ? { formula: `SUM(${t}${first}:${t}${last})`, value: 0 }
        : null;
    const times = timesOf(floor);
    total[C.remarks] =
      [
        times > 1 ? w.storeysRemark(times) : null,
        un ? w.floorRemark(un) : null,
        r1(outsideM) ? w.outsideFloor(r1(outsideM)) : null,
      ]
        .filter(Boolean)
        .join('; ') || null;
    special.set(total, 'subtotal');
    billRows.push(total);
    floorTotals.push({ row: r, metres: round(metres, 1) });
    floorRows.push({
      floor,
      sheets: sheetsOf(floor).length,
      length_m: round(metres, 1),
      counted_once_m: r1(once),
      unassigned_m: un,
      ...(anyOutside ? { outside_m: r1(outsideM) } : {}),
      ...(storeys.size ? { storeys: times } : {}),
      ...(counts.length
        ? {
            counted: (counted.get(floor) ?? []).reduce(
              (a, l) => a + l.quantity,
              0,
            ),
          }
        : {}),
    });
  });
  // Pipe per head: each floor's bill metres over the heads its counted rows
  // and --rows rows give, on every floor with both. Outside --head-range it
  // adds a gap and fails the check.
  const perHead = floors.flatMap((floor, i) => {
    const metres = floorTotals[i]?.metres ?? 0;
    let heads = 0;
    for (const l of counted.get(floor) ?? [])
      if (isHeadRow(l.text, headWords) && outside.reasonOf(l.text) === null)
        heads += l.quantity;
    for (const e of extra) {
      if (e.to !== 'bill' || (e.values.floor ?? '') !== floor) continue;
      const q = numberOr(e.values.quantity ?? '');
      if (
        typeof q === 'number' &&
        unitOf(e.values.unit ?? '', w) === w.each &&
        extraOutside(e) === null &&
        isHeadRow(e.values.description ?? '', headWords)
      )
        heads += q;
    }
    if (!(heads > 0) || !(metres > 0)) return [];
    const per = round(metres / heads, 2);
    return [
      {
        floor,
        heads,
        m: metres,
        m_per_head: per,
        in_range: per >= headRange[0] && per <= headRange[1],
      },
    ];
  });
  const perHeadOf = new Map(perHead.map((h) => [h.floor, h] as const));
  // What is outside the approved quantity, with a subtotal of its own: after
  // every floor's total, before the set's, which stays the last row.
  const outsideSet = new Set(outsideRows);
  const outsideOf = (times: (floor: string) => number): number =>
    round(
      outsideRows.reduce(
        (t, cells) =>
          cells[C.unit] === w.metre && typeof cells[C.quantity] === 'number'
            ? t + num(cells[C.quantity]) * times(String(cells[C.floor]))
            : t,
        0,
      ),
      1,
    );
  const outsideMetres = outsideOf(() => 1);
  const outsideBuilding = outsideOf(timesOf);
  if (outsideRows.length) {
    const first = billAt(billRows.length);
    for (const cells of outsideRows) {
      cells[C.total] = priceFormula(billAt(billRows.length));
      billRows.push(cells);
    }
    const last = billAt(billRows.length) - 1;
    const range = (c: number) => `${col(c)}${first}:${col(c)}${last}`;
    const sub: Cell[] = new Array(w.billColumns.length).fill(null);
    sub[C.description] = w.outsideTotal;
    sub[C.unit] = w.metre;
    sub[C.quantity] = {
      formula: `SUMIF(${range(C.unit)},"${w.metre}",${range(C.quantity)})`,
      value: outsideMetres,
    };
    sub[C.total] = { formula: `SUM(${range(C.total)})`, value: 0 };
    special.set(sub, 'apart');
    billRows.push(sub);
  }
  const set: Cell[] = new Array(w.billColumns.length).fill(null);
  set[C.description] = anyOutside ? w.setApproved : w.setTotal;
  set[C.unit] = w.metre;
  const setMetres = round(
    floorTotals.reduce((a, t) => a + t.metres, 0),
    1,
  );
  if (floorTotals.length) {
    set[C.quantity] = {
      formula: floorTotals.map((t) => `${col(C.quantity)}${t.row}`).join('+'),
      value: setMetres,
    };
    set[C.total] = {
      formula: floorTotals.map((t) => `${col(C.total)}${t.row}`).join('+'),
      value: 0,
    };
  }
  special.set(set, 'total');
  billRows.push(set);
  billTable.rowKinds = billRows.map(kindOf);

  // The building: each item once, a typical floor as many times as the
  // storeys it stands for, by formulas on the bill's own cells.
  const summaryRows: Cell[][] = [];
  let buildingM = 0;
  if (storeys.size) {
    const ref = `'${w.bill.replace(/'/g, "''")}'!${col(C.quantity)}`;
    const items = new Map<
      string,
      {
        cells: Cell[];
        refs: string[];
        value: number;
        floors: string[];
        outside: boolean;
        frame: boolean;
        overrideReason: string | null;
      }
    >();
    billRows.forEach((cells, i) => {
      const q = cells[C.quantity];
      if (cells[C.item] === null || typeof q !== 'number') return;
      const named = [C.description, C.size, C.unit].map(
        (c) => cells[c] ?? null,
      );
      const isOutside = outsideSet.has(cells);
      const frame = cells[C.basis] === 'measured items';
      if (isOutside) named[0] = w.outsideItem(String(named[0] ?? ''));
      const overrideReason = overrideReasons.get(cells) ?? null;
      const key = [
        isOutside,
        frame,
        ...named.map((v) => v ?? ''),
        overrideReason,
      ].join('\u0000');
      const it = items.get(key) ?? {
        cells: named,
        refs: [],
        value: 0,
        floors: [],
        outside: isOutside,
        frame,
        overrideReason,
      };
      items.set(key, it);
      const floor = String(cells[C.floor]);
      const times = timesOf(floor);
      it.refs.push(`${ref}${billAt(i)}${times > 1 ? `*${times}` : ''}`);
      it.value += q * times;
      const storeyed = times > 1 ? `${floor} ×${times}` : floor;
      if (!it.floors.includes(storeyed)) it.floors.push(storeyed);
    });
    const writeItem = (it: {
      cells: Cell[];
      refs: string[];
      value: number;
      floors: string[];
      overrideReason: string | null;
    }) => {
      const r = summaryRows.length + otherFirst;
      const value = round(it.value, 3);
      const formula = it.refs.join('+');
      summaryRows.push([
        ...it.cells,
        // Excel holds a formula of at most 8,192 characters.
        formula.length <= MAX_FORMULA ? { formula, value } : value,
        it.floors.join('; '),
        null,
        { formula: `IF(F${r}="","",D${r}*F${r})`, value: '' },
        ...(legendOverrides.length ? [it.overrideReason] : []),
      ]);
      return it.cells[2] === w.metre ? value : 0;
    };
    // A total of the rows from `first` to `last`: its metres and its price.
    let itemStart = 0;
    const totalRow = (
      name: string,
      first: number,
      last: number,
      m: number,
    ): Cell[] => [
      name,
      null,
      w.metre,
      last >= first
        ? {
            formula:
              itemStart && first < itemStart && last >= itemStart
                ? `SUMIF(C${first}:C${itemStart - 1},"${w.metre}",D${first}:D${itemStart - 1})`
                : `SUMIF(C${first}:C${last},"${w.metre}",D${first}:D${last})`,
            value: round(m, 1),
          }
        : 0,
      null,
      null,
      last >= first ? { formula: `SUM(G${first}:G${last})`, value: 0 } : null,
    ];
    for (const it of items.values())
      if (!it.outside && !it.frame) buildingM += writeItem(it);
    for (const it of items.values())
      if (it.frame) {
        itemStart ||= summaryRows.length + otherFirst;
        writeItem(it);
      }
    const last = summaryRows.length + otherFirst - 1;
    if (outsideRows.length) {
      for (const it of items.values()) if (it.outside) writeItem(it);
      summaryRows.push(
        totalRow(
          w.outsideTotal,
          last + 1,
          summaryRows.length + otherFirst - 1,
          outsideBuilding,
        ),
      );
    }
    summaryRows.push(
      totalRow(
        anyOutside ? w.buildingApproved : w.buildingTotal,
        otherFirst,
        last,
        buildingM,
      ),
    );
  }

  // Rooms: each name's count per floor, and the building's by storeys. The
  // rooms are in no total: they say what the floors hold.
  const roomRows: Cell[][] = [];
  const roomList: Row[] = [];
  const roomTotals = new Map<string, number>();
  for (const floor of floors)
    for (const l of roomLines.get(floor) ?? []) {
      const r = roomRows.length + otherFirst;
      const times = timesOf(floor);
      const own = [...l.sheets].filter(([, q]) => q > 0);
      roomRows.push([
        floor,
        l.text,
        l.quantity,
        times,
        { formula: `C${r}*D${r}`, value: l.quantity * times },
        own.length > 1
          ? own.map(([sheet, q]) => `${sheet} ${q}`).join('; ')
          : (own[0]?.[0] ?? null),
        [
          l.quantity === 0 && !l.once ? w.roomNone : null,
          l.once ? w.roomOnce(l.once) : null,
        ]
          .filter(Boolean)
          .join('; ') || null,
      ]);
      roomList.push({
        floor,
        room: l.text,
        count: l.quantity,
        storeys: times,
        building: l.quantity * times,
      });
      roomTotals.set(
        l.text,
        (roomTotals.get(l.text) ?? 0) + l.quantity * times,
      );
    }
  const roomLast = roomRows.length + otherFirst - 1;
  for (const [room, n] of roomTotals)
    roomRows.push([
      w.allFloors,
      room,
      null,
      null,
      {
        formula: `SUMIF(B${otherFirst}:B${roomLast},"${room.replace(/[~*?]/g, '~$&').replace(/"/g, '""')}",E${otherFirst}:E${roomLast})`,
        value: n,
      },
      null,
      null,
    ]);

  // Label kinds on the sheets (--labels) that no row files.
  const variants = (r: Json) =>
    (Array.isArray(r.variants) ? r.variants : [r.text])
      .filter((v): v is string => typeof v === 'string')
      .map(kindKey);
  const symbolKeys = (c: CountsIn) =>
    c.rows.filter((r) => r.places.length).map((r) => kindKey(r.text));
  const countKeys = (c: CountsIn) =>
    c.kind === 'counted'
      ? rows(c.doc, 'counts').flatMap(variants)
      : c.kind === 'symbols'
        ? symbolKeys(c)
        : [];
  const actualCountKeys = (c: CountsIn) => {
    if (c.kind === 'symbols') return symbolKeys(c);
    if (c.kind !== 'counted') return [];
    // readCounts keeps each named row in order and removes excluded places.
    return rows(c.doc, 'counts')
      .filter((r) => text(r.text))
      .flatMap((r, i) => (c.rows[i]?.places.length ? variants(r) : []));
  };
  const rowText = (e: ExtraRow) =>
    kindKey(`${e.values.description ?? ''} ${e.values.remarks ?? ''}`);
  const ownRows = extra.filter((e) => e.to === 'bill');
  const kindIn = {
    counted: new Set(counts.flatMap(countKeys)),
    legend: legendRowsOf(sheets.map((s) => s.doc)),
    systems: new Set(
      sheets.flatMap((s) => [
        ...rows(s.doc, 'systems').flatMap((y) =>
          [text(y.system), ...text(y.system).split(' / ')].map(kindKey),
        ),
        ...rows(s.doc, 'legend').map((l) => kindKey(text(l.text))),
      ]),
    ),
    rooms: new Set(roomList.map((r) => kindKey(String(r.room)))),
    rowTexts: ownRows.map(rowText),
    notQuantity: new Set(notQuantity.map((n) => kindKey(n.text))),
    minLabels: kindLabels,
  };
  const sheetsByKey = new Map(sheets.map((s) => [s.key, s.doc]));
  const filedCounts = counts.map((c) => ({
    floor: floorKey(c.floor),
    keys: actualCountKeys(c),
  }));
  const filedRows = ownRows.flatMap((e) => {
    const quantity = numberOr(e.values.quantity ?? '');
    return typeof quantity === 'number' && quantity > 0
      ? [{ floor: floorKey(e.values.floor ?? ''), key: rowText(e) }]
      : [];
  });
  const kindsOf = new Map(
    labelSaves.map((l) => {
      const doc = sheetsByKey.get(l.key) ?? {};
      const keys = new Set(kindIn.rooms);
      for (const r of rows(doc, 'room_names')) {
        const key = kindKey(text(r.room));
        if (key) keys.add(key);
      }
      const suspect = nearRoomKinds(l, doc, keys);
      const floor = floorKey(l.floor);
      const filedHere = {
        counted: new Set(
          filedCounts.filter((c) => c.floor === floor).flatMap((c) => c.keys),
        ),
        rowTexts: filedRows.filter((e) => e.floor === floor).map((e) => e.key),
      };
      const filedElsewhere = new Set(
        filedCounts.filter((c) => c.floor !== floor).flatMap((c) => c.keys),
      );
      const rowsElsewhere = filedRows
        .filter((e) => e.floor !== floor)
        .map((e) => e.key);
      for (const key of keys)
        if (
          filedElsewhere.has(key) ||
          rowsElsewhere.some((t) => t.includes(key))
        )
          suspect.add(key);
      return [l.key, unfiledKinds(l, kindIn, { suspect, filedHere })] as const;
    }),
  );
  if (notQuantity.length) {
    const known = new Set(
      labelSaves.flatMap((l) => [...l.texts.keys()].map(kindKey)),
    );
    const missing = notQuantity.flatMap((n, i) =>
      known.has(kindKey(n.text)) ? [] : [i + 1],
    );
    if (missing.length) {
      const which =
        missing.length === 1
          ? `${missing[0]} names a text`
          : `entries ${missing.join(', ')} name texts`;
      const message = `--not-quantity ${which} no --labels save lists. Name a label kind as the sheet writes it.`;
      if (message.length <= FIELD_LIMIT) throw usage(message);
      // Keep the complete list out of a text field, which the error
      // renderer shortens even in a full view.
      const show = input.values.full === true || missing.length <= 200;
      throw new AxiError(
        'usage',
        `${missing.length} --not-quantity entries name texts no --labels save lists. ${show ? 'See missing_entries.' : 'Use --full for every entry number.'}`,
        show ? { missing_entries: missing } : {},
      );
    }
  }
  // A label naming a pipe system marks a point to price, however unsure
  // the count at it: it is no note.
  const pipeWords = pipeWordsOf(
    input,
    sheets.map((s) => s.doc),
  );
  for (const [i, n] of notQuantity.entries()) {
    const named = rowsNamed(n.text, kindIn.legend);
    const system =
      named[0] ?? (kindIn.systems.has(kindKey(n.text)) ? 'a system' : null);
    const word = system
      ? null
      : wordsOf(n.text).find((w) => pipeWords.words.has(w));
    if (!system && !word) continue;
    throw usage(
      `--not-quantity ${i + 1} names a label that ${system ? `names the legend system ${system}` : `carries the legend's pipe word ${word}`}: a label naming a system marks a point to price. Count it with labels --count and pass it with --counts (or add it with --rows), and put what is unsure in remarks.${system ? '' : ` --pipe-words sets the pipe words (${pipeWords.given ? 'given' : 'read from the legend'}: ${[...pipeWords.words].join(', ')}), and --pipe-words none reads none.`}`,
    );
  }
  const notFiled = labelSaves.flatMap((l) =>
    (kindsOf.get(l.key) ?? []).map((k) => ({
      floor: l.floor,
      sheet: l.file,
      text: k.text,
      labels: k.labels,
    })),
  );
  // Riser labels and tags a summary read that no --counts save of its
  // sheet counts, per floor.
  const risersUncounted = floors.flatMap((floor) => {
    // A --rows row of the floor whose basis names tags is the worker's own
    // tag count: its risers are in the bill.
    if (
      extra.some(
        (e) =>
          e.to === 'bill' &&
          (e.values.floor ?? '') === floor &&
          TAGS_BASIS.test(e.values.basis ?? ''),
      )
    )
      return [];
    let n = 0;
    const where: string[] = [];
    for (const s of sheetsOf(floor)) {
      const own = counts.filter((c) => c.key === s.key);
      if (own.some((c) => c.kind === 'tags')) continue;
      const countedHere = new Set(
        own.flatMap((c) =>
          rows(c.doc, 'counts').flatMap((r) =>
            (Array.isArray(r.variants) ? r.variants : [r.text])
              .filter((v): v is string => typeof v === 'string')
              .map(kindKey),
          ),
        ),
      );
      const r = risersOf(s.doc);
      const left =
        r.tags + r.labels.filter((t) => !countedHere.has(kindKey(t))).length;
      if (left > 0) {
        n += left;
        where.push(nameOf(s));
      }
    }
    return n > 0 ? [{ floor, labels: n, sheets: where }] : [];
  });
  // Near spellings a --counts save listed and no save of its floor counts.
  const nearUncounted: Array<{
    floor: string;
    text: string;
    near: string;
    labels: number;
    sheets: string[];
  }> = [];
  for (const c of counts)
    for (const r of c.near) {
      const countedOnFloor = counts.some(
        (o) =>
          o.floor === c.floor &&
          o.kind === 'counted' &&
          rows(o.doc, 'counts').some((x) =>
            (Array.isArray(x.variants) ? x.variants : [x.text]).some(
              (v) => typeof v === 'string' && kindKey(v) === kindKey(r.near),
            ),
          ),
      );
      if (countedOnFloor) continue;
      const had = nearUncounted.find(
        (u) => u.floor === c.floor && u.text === r.text && u.near === r.near,
      );
      if (had) {
        had.labels += r.n;
        if (!had.sheets.includes(c.file)) had.sheets.push(c.file);
      } else
        nearUncounted.push({
          floor: c.floor,
          text: r.text,
          near: r.near,
          labels: r.n,
          sheets: [c.file],
        });
    }

  // Coverage: every sheet, its own length, and how it was netted. A sheet
  // summarised with --exclude names the boxes it left out.
  const leftOut = sheets.some((s) => excludedText(s.doc));
  // A sheet with pipe outside its main view repeats its summary's line until
  // the box is excluded or confirmed as drawing.
  const outsideShown = sheets.some((s) => outsideText(s.doc));
  // Metres a colour's own labels filed, apart from the legend's, per colour.
  const byLabelOf = new Map(labelled.filings.map((f) => [f.key, f] as const));
  const byLabelsShown = byLabelOf.size > 0;
  const labelCells = (s: SheetIn): Cell[] => {
    const per = new Map<string, number>();
    for (const u of rows(s.doc, 'unassigned')) {
      const filed = filedRow(assign, u);
      if (filed && byLabelOf.has(filed.key))
        per.set(filed.key, (per.get(filed.key) ?? 0) + num(u.length_m));
    }
    if (!per.size) return [null, null];
    return [
      r1([...per.values()].reduce((t, m) => t + m, 0)),
      [...per]
        .map(([key, m]) => {
          const f = byLabelOf.get(key) as LabelFiling;
          return w.byLabel(key, r1(m), f.code, f.by === 'words');
        })
        .join('; '),
    ];
  };
  const coverage: Cell[][] = [];
  const coverageFails: string[] = [];
  // A sheet's role: a detail where an overlap nets it, which readOverlaps
  // allows once, else the general sheet of its first overlap.
  const roleOf = new Map<
    string,
    { o: OverlapIn; d?: OverlapIn['details'][number] }
  >();
  for (const o of overlaps)
    for (const d of o.details) roleOf.set(d.sheet.key, { o, d });
  for (const o of overlaps)
    if (!roleOf.has(o.general.key)) roleOf.set(o.general.key, { o });
  // Each floor's general sheet: the first general sheet of the floor that
  // no overlap of the floor nets as a detail. Every other sheet of the
  // floor is netted, or kept apart, in an overlap of the floor; a sheet
  // netted only on another floor's general sheet, or the general sheet of
  // a second overlap, is never laid on it, and pipe drawn on both counts
  // twice.
  const floorGeneral = new Map<string, SheetIn>();
  for (const o of overlaps) {
    const g = o.general;
    const role = roleOf.get(g.key);
    if (!g.measured || role?.d || floorGeneral.has(g.floor)) continue;
    floorGeneral.set(g.floor, g);
  }
  const gapRows: Cell[][] = [];
  const gap = (
    floor: string | null,
    sheet: string | null,
    item: string,
    detail: string,
    next: string | null = null,
  ) => gapRows.push([floor, sheet, item, detail, next]);
  for (const override of legendOverrides)
    gap(null, null, override.system, w.outsideRemark(override.reason));
  const kindsShown = labelSaves.length > 0;
  const headsShown = perHead.length > 0;
  for (const floor of floors) {
    const here = sheetsOf(floor);
    const measuredHere = here.filter((s) => s.measured);
    for (const [at, s] of here.entries()) {
      const role = roleOf.get(s.key);
      let roleText: string;
      let check: string = w.pass;
      let general: number | null = null;
      let detail: number | null = null;
      let shared: number | null = null;
      let net: number | null = null;
      let placed: string | null = null;
      if (s.picture || !s.measured) {
        roleText = s.picture ? w.roles.picture : w.roles.none;
        check = s.picture ? w.pictureText : w.noTotalsText;
      } else if (role && !role.d) {
        const totals = role.o.doc.totals as Json | undefined;
        general = round(num(totals?.general_m), 1);
        net = general;
        const first = floorGeneral.get(floor);
        if (first && first !== s) {
          roleText = w.roles.secondGeneral;
          check = w.secondGeneralText(nameOf(s), floor, nameOf(first));
          coverageFails.push(check);
        } else roleText = w.roles.general;
      } else if (role?.d) {
        const d = role.d;
        placed = d.placed ? w.yes : w.no;
        detail = round(d.detailM, 1);
        const g = role.o.general;
        if (g.floor !== floor) {
          roleText = w.roles.otherFloor;
          if (d.placed) {
            shared = d.netted ? round(d.sharedM, 1) : null;
            net = d.netted ? round(d.detailM - d.sharedM, 1) : detail;
          }
          check = w.otherFloorText(nameOf(s), floor, nameOf(g), g.floor);
          coverageFails.push(check);
        } else if (!d.placed) {
          roleText = w.roles.unplaced;
          check = w.unplacedText;
          coverageFails.push(`${nameOf(s)}: ${w.unplacedText}`);
        } else if (!d.netted) {
          roleText = w.roles.apart;
          shared = round(d.sharedM, 1);
          net = detail;
          check = w.apartText(
            d.detailM > 0 ? Math.round((d.sharedM / d.detailM) * 100) : 0,
          );
        } else {
          roleText = w.roles.detail;
          shared = round(d.sharedM, 1);
          net = round(d.detailM - d.sharedM, 1);
        }
      } else if (measuredHere.length > 1) {
        roleText = w.roles.alone;
        // The warning itself determines status. Only the flag is a
        // display word. A dictionary cannot turn the whole check into "pass".
        const warning = w.coverageText(measuredHere.length);
        check = warning.replace('--overlap', () => word('--overlap'));
        coverageFails.push(`${nameOf(s)}: ${warning}`);
      } else {
        roleText = w.roles.only;
        net = round(s.assigned, 1);
      }
      for (const r of rows(s.doc, 'size_conflicts'))
        gap(floor, nameOf(s), 'own size', conflictText(r));
      coverage.push([
        floor,
        s.file,
        s.page,
        roleText,
        placed,
        s.measured ? round(s.assigned, 1) : null,
        s.measured ? round(s.unassignedM, 1) : null,
        general,
        detail,
        shared,
        net,
        check,
        ...(byLabelsShown ? labelCells(s) : []),
        ...(leftOut ? [excludedText(s.doc) || null, ...excludedShare(s)] : []),
        ...(outsideShown ? [prose(outsideText(s.doc)) || null] : []),
        ...(kindsShown
          ? [
              labelSaves.some((l) => l.key === s.key)
                ? (kindsOf.get(s.key) ?? [])
                    .map((k) => `${k.text} (${k.labels})`)
                    .join('; ') || w.pass
                : null,
            ]
          : []),
        // Pipe per head, on the floor's first row.
        ...(headsShown
          ? at === 0 && perHeadOf.has(floor)
            ? [
                perHeadOf.get(floor)?.heads ?? null,
                perHeadOf.get(floor)?.m_per_head ?? null,
              ]
            : [null, null]
          : []),
      ]);
    }
  }

  // Unassigned colours: each sheet's, in no total.
  const unassigned: Cell[][] = [];
  const boxedUnassigned: Cell[][] = [];
  const selectorSources = new Map<number, SelectorRef[]>();
  let unassignedAll = 0;
  let unassignedStyles = false;
  const colours = new Set<string>();
  for (const s of sheets)
    for (const u of rows(s.doc, 'unassigned')) {
      const filed = filedRow(assign, u)?.system ?? null;
      const once = onceUnassigned.get(`${s.key}\u0000${rowKey(u)}`);
      if (!filed) {
        unassignedAll += num(u.length_m);
        colours.add(rowKey(u));
        unassignedStyles ||= u.style_remainder === true;
      }
      if (text(u.asked_as) || u.layer === u.selector)
        selectorSources.set(unassigned.length, rowSelectors(u));
      unassigned.push([
        s.floor,
        s.file,
        text(u.selector) || null,
        round(num(u.length_m), u.style_remainder === true ? 2 : 1),
        typeof u.share_pct === 'number' ? u.share_pct : null,
        text(u.labels) && text(u.labels) !== '-' ? text(u.labels) : null,
        text(u.labels_name) && text(u.labels_name) !== '-'
          ? text(u.labels_name)
          : null,
        text(u.legend_colour_of) || null,
        once ? round(once, 1) : null,
        filed,
        ...(notPipe.size ? [notPipe.get(u) ?? null] : []),
      ]);
    }
  if (notPipe.size)
    for (const s of sheets)
      for (const r of rows(s.doc, 'framed_unnamed')) {
        const reason = notPipe.get(r);
        if (reason)
          boxedUnassigned.push([
            s.floor,
            s.file,
            text(r.selector),
            num(r.length_m),
            null,
            null,
            null,
            null,
            null,
            null,
            reason,
          ]);
      }
  for (const s of sheets)
    for (const r of rows(s.doc, 'excluded_runs'))
      boxedUnassigned.push([
        s.floor,
        s.file,
        text(r.selector),
        num(r.length_m),
        null,
        text(r.labels) || null,
        null,
        null,
        null,
        null,
        word('--exclude'),
      ]);
  for (const s of sheets)
    for (const r of rows(s.doc, 'set_aside'))
      boxedUnassigned.push([
        s.floor,
        s.file,
        text(r.selector),
        num(r.length_m),
        null,
        null,
        null,
        null,
        null,
        null,
        `set aside: ${text(r.kind)}`,
      ]);
  if (unassigned.length) {
    const L = col(3);
    const J = col(9);
    unassigned.push([
      null,
      null,
      w.unassignedTotal,
      {
        formula: `SUMIF(${J}${otherFirst}:${J}${unassigned.length + otherFirst - 1},"",${L}${otherFirst}:${L}${unassigned.length + otherFirst - 1})`,
        value: round(unassignedAll, 1),
      },
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  }

  // Gaps: what the figures rest on, and what they leave open.
  for (const s of sheets) {
    const scale = s.doc.scale as Json | null | undefined;
    if (text(scale?.text))
      gap(s.floor, s.file, w.gap.scale, prose(text(scale?.text)));
    if (text(s.doc.measured))
      gap(s.floor, s.file, w.gap.measured, prose(text(s.doc.measured)));
    if (text(s.doc.size_labels))
      gap(s.floor, s.file, w.gap.sizeLabels, prose(text(s.doc.size_labels)));
    for (const y of rows(s.doc, 'systems'))
      gap(
        s.floor,
        s.file,
        w.gap.layers,
        `${text(y.system)}: ${text(y.selector)}`,
      );
    if (s.picture || !s.measured)
      gap(
        s.floor,
        s.file,
        w.gap.notMeasured,
        s.picture ? w.pictureGap(s.page) : w.noTotalsGap(s.page),
      );
    for (const c of rows(s.doc, 'checks'))
      if (text(c.result) && text(c.result) !== 'pass')
        gap(
          s.floor,
          s.file,
          `${prose(text(c.check))}: ${word(text(c.result))}`,
          prose(text(c.detail)),
          prose(text(c.next)) || null,
        );
    for (const t of Array.isArray(s.doc.not_read) ? s.doc.not_read : [])
      if (typeof t === 'string') gap(s.floor, s.file, w.gap.notRead, prose(t));
    const lost = unmatched.get(s.key);
    if (lost) gap(s.floor, s.file, w.gap.coverage, w.unmatchedText(r1(lost)));
  }
  for (const s of sumFails) gap(null, null, w.gap.sums, s);
  for (const u of unsizedGaps) gap(u.floor, null, w.gap.unsized, u.text);
  for (const o of openItems)
    gap(
      o.floors.join('; '),
      o.sheet,
      w.gap.open,
      w.openText(
        o.name,
        r1(o.length),
        o.systems
          .map((y) => `${y.system} ${r1(y.length)} ${w.metre}`)
          .join('; '),
        o.sheets.join(', '),
      ),
      prose(w.openNext),
    );
  for (const floor of floors) {
    const here = sheetsOf(floor);
    const m = unassignedOf(floor, true);
    const n = new Set(
      here.flatMap((s) =>
        rows(s.doc, 'unassigned')
          .filter((u) => !filedRow(assign, u) && !notPipe.has(u))
          .map(rowKey),
      ),
    ).size;
    if (m > 0) gap(floor, null, w.gap.unassigned, w.unassignedText(r1(m), n));
  }
  for (const c of coverage)
    if (c[11] !== w.pass && c[3] !== w.roles.picture && c[3] !== w.roles.none)
      gap(c[0] as string, c[1] as string, w.gap.coverage, String(c[11]));
  // The filing rules used, each with its default, last on Coverage.
  const filingRow: Cell[] = new Array(coverage[0]?.length ?? 12).fill(null);
  filingRow[0] = w.filingRow;
  const legendStyles = sheets.flatMap((s) =>
    typeof s.doc.legend_style_m === 'number'
      ? [{ sheet: nameOf(s), floor: s.floor, metres: s.doc.legend_style_m }]
      : [],
  );
  filingRow[11] = [
    filingText(rulesUsed, word),
    ...(colourWithin !== COLOUR_WITHIN
      ? [
          `${word('--colour-within')} ${colourWithin} (${word('default')} ${COLOUR_WITHIN})`,
        ]
      : []),
    ...legendStyles.map(
      (s) => `${word('--legend-style-m')} ${s.metres} (${s.sheet}, ${s.floor})`,
    ),
  ].join('; ');
  coverage.push(filingRow);
  for (const s of roomsIn.stale)
    gap(s.floor, s.file, w.roomGap, w.roomStaleText(s.page));
  for (const l of labelSaves) {
    const k = kindsOf.get(l.key) ?? [];
    if (k.length)
      gap(
        l.floor,
        l.file,
        w.gapKinds,
        w.kindsText(
          k.length,
          k.map((x) => `${x.text} (${x.labels})`).join('; '),
        ),
        prose(w.kindsNext),
      );
  }
  // Notes one sheet writes one way and another sheet another way.
  const quote = (t: string) => (t.length > 160 ? `${t.slice(0, 157)}...` : t);
  for (const n of notesDiff.items)
    gap(
      null,
      [...new Set(n.versions.flatMap((v) => v.sheets))].join('; '),
      w.gapNotes,
      w.notesText(
        n.note,
        n.versions
          .map((v) => `${v.sheets.join(', ')}: "${quote(v.text)}"`)
          .join('; '),
        n.words.join(', '),
      ),
      n.not_relevant ?? prose(w.notesNext),
    );
  if (notesDiff.unread.length && sheets.length > 1)
    gap(
      null,
      notesDiff.unread.join('; '),
      w.gapNotes,
      prose(w.notesUnread(notesDiff.unread.length)),
    );
  // Levels a level list names that no floor and no sheet's title covers.
  const levels = levelsNotSent(
    sheets.map((s) => ({ floor: s.floor, file: s.file, doc: s.doc })),
    floors.map((floor) => ({ floor })),
  );
  if (levels?.left.length)
    gap(
      null,
      levels.sheets.join('; '),
      w.gapLevels,
      w.levelsText(levels.ranges.join(', ')),
      w.levelsNext,
    );
  for (const r of risersUncounted)
    gap(
      r.floor,
      r.sheets.join('; '),
      w.gapRisers,
      prose(w.risersText(r.labels)),
      prose(w.risersNext),
    );
  for (const n of nearUncounted)
    gap(
      n.floor,
      n.sheets.join('; '),
      w.gapNear,
      w.nearText(n.near, n.text, n.labels),
      w.nearNext(n.text, n.near).replace('--count', () => word('--count')),
    );
  for (const h of perHead)
    if (!h.in_range)
      gap(
        h.floor,
        null,
        w.gapPerHead,
        w.perHeadText(h.m, h.heads, h.m_per_head, headRange[0], headRange[1]),
      );
  for (const o of overlaps)
    for (const d of o.details) {
      const fit = d.doc.fit as Json | undefined;
      if (text(fit?.text))
        gap(
          d.sheet.floor,
          d.sheet.file,
          w.gap.fit,
          `${o.general.file}: ${prose(text(fit?.text))}`,
        );
    }
  const countsSymbols = counts.some((c) => c.kind === 'symbols');
  const countSheets = new Map<string, CountsIn[]>();
  for (const c of counts)
    countSheets.set(c.floor, [...(countSheets.get(c.floor) ?? []), c]);
  for (const c of counts) {
    if (text(c.doc.text_status))
      gap(c.floor, c.file, w.gap.notRead, prose(text(c.doc.text_status)));
    if (!c.summary && !c.ownLegend)
      gap(c.floor, c.file, w.gap.counts, w.countNoSummaryText);
  }
  for (const r of identity.checks) gap(r.floor, null, r.check, r.detail);
  const countsApart: string[] = [];
  for (const [floor, files] of countSheets) {
    // A symbol count and a label count of one sheet need no overlap.
    const here = files.some((c) => c.kind === 'symbols')
      ? [...new Map(files.map((c) => [c.key, c])).values()]
      : files;
    if (here.length < 2) continue;
    if (
      identity.byNumber &&
      files.every(
        (c) =>
          c.kind === 'tags' &&
          c.rows.every((r) => r.places.every((p) => idsAt(r.ids, p).length)),
      )
    )
      continue;
    const placedOn = new Set<string>();
    for (const o of overlaps) {
      if (!here.some((c) => c.key === o.general.key)) continue;
      placedOn.add(o.general.key);
      for (const d of o.details) if (d.netted) placedOn.add(d.sheet.key);
    }
    const generals = here.filter(
      (c) =>
        !placedOn.has(c.key) || overlaps.some((o) => o.general.key === c.key),
    ).length;
    if (generals > 1) {
      gap(floor, null, w.gap.counts, prose(w.countApartText(here.length)));
      countsApart.push(floor);
    }
  }
  const roomsApart: string[] = [];
  for (const floor of floors) {
    const naming = roomsIn.rooms.filter(
      (c) => c.floor === floor && c.rows.some((r) => r.places.length),
    );
    if (naming.length < 2) continue;
    const placedOn = new Set<string>();
    for (const o of overlaps) {
      if (!naming.some((c) => c.key === o.general.key)) continue;
      placedOn.add(o.general.key);
      for (const d of o.details) if (d.netted) placedOn.add(d.sheet.key);
    }
    const generals = naming.filter(
      (c) =>
        !placedOn.has(c.key) || overlaps.some((o) => o.general.key === c.key),
    ).length;
    if (generals > 1) {
      gap(floor, null, w.roomGap, prose(w.roomApartText(naming.length)));
      roomsApart.push(floor);
    }
  }
  const countsNone: string[] = [];
  for (const [floor, list] of counted)
    for (const l of list)
      if (l.quantity === 0 && l.size === null && !l.leftOut && !l.once) {
        gap(
          floor,
          (countSheets.get(floor) ?? []).map((c) => c.file).join('; ') || null,
          w.gap.counts,
          w.countNoneText(l.text),
          prose(w.countNoneNext),
        );
        countsNone.push(`${floor}: ${l.text}`);
      }
  for (const e of extra)
    if (e.to === 'gaps')
      gap(
        e.values.floor || null,
        e.values.sheet || null,
        e.values.item || '',
        e.values.detail || e.values.description || '',
        e.values.next || null,
      );

  const tables: Table[] = [billTable];
  if (storeys.size)
    tables.push({
      name: w.summary,
      columns: [
        ...w.summaryColumns,
        ...(legendOverrides.length ? [w.billColumns[12]] : []),
      ],
      rows: summaryRows,
      rtl,
      zoom: 95,
      kinds: [
        'item',
        'text',
        'unit',
        'quantity',
        'text',
        'money',
        'money',
        ...(legendOverrides.length ? ['note' as const] : []),
      ],
      unitColumn: 2,
      decimalUnits: [w.metre],
      fineUnits,
      tints: [null, null, null, 'result'],
      rowKinds: summaryRows.map((_, i) =>
        i === summaryRows.length - 1
          ? 'total'
          : outsideRows.length && i === summaryRows.length - 2
            ? 'apart'
            : 'body',
      ),
    });
  if (roomRows.length)
    tables.push({
      name: w.rooms,
      columns: [...w.roomColumns],
      rows: roomRows,
      rtl,
      kinds: ['location', 'text', 'count', 'count', 'count', 'text', 'note'],
      rowKinds: roomRows.map((_, i) =>
        i + otherFirst > roomLast ? 'total' : 'body',
      ),
    });
  const status: NonNullable<Table['status']> = { [w.pass]: 'good' };
  for (const row of coverage) {
    const check = row[11];
    if (row !== filingRow && typeof check === 'string' && check !== w.pass)
      status[check] = 'warn';
  }
  tables.push({
    name: w.coverage,
    rtl,
    rows: coverage,
    status,
    columns: [
      ...w.coverageColumns,
      ...(byLabelsShown ? w.labelColumns : []),
      ...(leftOut ? w.excludedColumns : []),
      ...(outsideShown ? w.outsideColumns : []),
      ...(kindsShown ? w.notFiledColumns : []),
      ...(headsShown ? w.headColumns : []),
    ],
    kinds: [
      'location',
      'text',
      'count',
      'text',
      'text',
      'length',
      'length',
      'length',
      'length',
      'length',
      'length',
      'status',
      ...(byLabelsShown ? (['length', 'text'] as const) : []),
      ...(leftOut ? (['text', 'length', 'fine'] as const) : []),
      ...(outsideShown ? (['text'] as const) : []),
      ...(kindsShown ? (['text'] as const) : []),
      ...(headsShown ? (['count', 'length'] as const) : []),
    ],
  });
  const unassignedIndex = tables.length;
  if (unassigned.length || boxedUnassigned.length) {
    const rows = [...unassigned, ...boxedUnassigned];
    tables.push({
      name: w.unassigned,
      columns: [
        ...w.unassignedColumns,
        ...(boxedUnassigned.length || notPipe.size ? [word('status')] : []),
      ],
      rows,
      rtl,
      kinds: [
        'location',
        'text',
        'text',
        'length',
        'fine',
        'note',
        'text',
        'text',
        'length',
        'text',
        ...(boxedUnassigned.length || notPipe.size ? (['text'] as const) : []),
      ],
      rowKinds: rows.map((_, i) =>
        i === unassigned.length - 1 ? 'total' : 'body',
      ),
    });
  }
  tables.push(
    {
      name: w.gaps,
      columns: [...w.gapColumns],
      rows: gapRows,
      rtl,
      kinds: ['location', 'text', 'item', 'note', 'note'],
    },
    ...extraSheets,
  );
  for (const table of tables.slice(1)) Object.assign(table, otherBands);
  // The bill's own sheets it writes under another title.
  const ownWritten = new Set(
    tables.slice(0, tables.length - extraSheets.length).map((t) => t.name),
  );
  const retitled = owned.retitled.filter((r) => ownWritten.has(r.title));
  // What --confirm took in: an asked system's own runs, and each held colour
  // filed under the system the owner said it is.
  const netOf = (floor: string, of: (l: Line) => boolean): number =>
    [...(lines.get(floor)?.values() ?? [])]
      .filter(of)
      .reduce((t, l) => t + Math.max(0, l.length - l.once), 0);
  const takenIn = [
    ...confirmed.map((system) => {
      const asked = sheets.flatMap((s) =>
        rows(s.doc, 'systems')
          .filter((y) => text(y.asked) && text(y.system) === system)
          .map((y) => ({
            floor: s.floor,
            key: rowKey(y),
            selectors: selectorRefs(text(y.selector), {
              system: true,
              parts: y.selector_parts,
            }),
          })),
      );
      const on = new Set(asked.map((a) => a.floor));
      return {
        system,
        code: asked[0]?.key ?? system,
        selectors: asked.flatMap((a) => a.selectors).filter((r) => r.selector),
        floors: floors
          .filter((floor) => on.has(floor))
          .map((floor): [string, number] => [
            floor,
            netOf(floor, (l) => l.system === system && !l.filed),
          ]),
      };
    }),
    ...[...heldTargets, ...refiled, ...lowered].map(({ key, system }) => ({
      system,
      code: hexOf(key) ?? key,
      selectors: filedSelectors.get(key) ?? [{ selector: key }],
      floors: floors.map((floor): [string, number] => [
        floor,
        netOf(floor, (l) => l.filed === key),
      ]),
    })),
  ].map((t) => ({ ...t, floors: t.floors.filter(([, m]) => m > 0) }));
  // The answer: totals and the questions for the owner, kept in the
  // workbook under its stamp.
  const roomsRead = roomsIn.asked?.length === 0 ? 0 : roomLabelsRead(sheets);
  const pricingM = storeys.size ? r1(buildingM) : setMetres;
  const answer = answerOf({
    sharedIds: identity.shared,
    pointCounts: identity.points,
    lang,
    ...display,
    pricingM,
    pricingSheet: storeys.size ? w.summary : w.bill,
    totalDifferences: extraTotalDifferences(extraSheets, pricingM),
    floors: floors.map((floor, i) => ({
      floor,
      metres: floorTotals[i]?.metres ?? 0,
      times: timesOf(floor),
    })),
    sheets: sheets.map((s) => ({ floor: s.floor, file: s.file, doc: s.doc })),
    notPipe,
    filed: (u) => filedRow(assign, u) !== null,
    keyOf: rowKey,
    askOver,
    added: extraSheets.map((t) => t.name),
    ...notSymbolWords,
    pipeWords: pipeWordsOf(
      input,
      sheets.map((s) => s.doc),
    ).words,
    retitled: retitled.map(({ own, title, owner }) => ({ own, title, owner })),
    questions: labelled.questions,
    labelledShare: rules.labelledShare,
    labelRuns: rules.labelRuns,
    ...(kindsShown ? { notFiled } : {}),
    notQuantity,
    notesDiffer: notesDiff.items,
    rooms:
      roomsRead || roomsIn.asked?.length === 0
        ? { read: roomsRead, sheet: roomRows.length > 0 }
        : undefined,
    open: openItems.map((o) => ({
      name: o.name,
      length: o.length,
      systems: o.systems,
      sheets: o.sheets,
      floors: o.floors,
    })),
    confirmed: takenIn.filter((t) => t.floors.length),
    outside: anyOutside
      ? {
          total: outsideMetres,
          building: outsideBuilding,
          metre: w.metre,
          groups: [...outsideGroups.values()].map((g) => ({
            ...g,
            floors: [...g.floors],
          })),
        }
      : undefined,
    legendOverrides,
    resembled: [...resembledKeys].flatMap(([key, r]) =>
      r
        ? [
            {
              code: key,
              selectors: filedSelectors.get(key) ?? [{ selector: key }],
              system: r.system,
              distance: r.distance,
              within: r.within,
              floors: floors
                .map((floor): [string, number] => [
                  floor,
                  [...(lines.get(floor)?.values() ?? [])]
                    .filter((l) => l.filed === key)
                    .reduce((t, l) => t + Math.max(0, l.length - l.once), 0),
                ])
                .filter(([, m]) => m > 0),
            },
          ]
        : [],
    ),
    legendFiled: [...legendFiled].map(([key, f]) => ({
      code: f.code,
      selectors: filedSelectors.get(key) ?? [{ selector: key }],
      row: f.row,
      floors: floors
        .map((floor): [string, number] => [
          floor,
          [...(lines.get(floor)?.values() ?? [])]
            .filter((l) => l.filed === key)
            .reduce((t, l) => t + Math.max(0, l.length - l.once), 0),
        ])
        .filter(([, m]) => m > 0),
    })),
    risers: risersUncounted.map((r) => ({ floor: r.floor, labels: r.labels })),
    near: nearUncounted.map(({ sheets: _s, ...n }) => n),
    perHead,
    headRange,
    filingRules: rulesUsed,
    legendStyles,
  });
  let answerSizes: ReturnType<typeof billWorkbook>['sizes'];
  try {
    // In feet, the tables the bill builds are restated; an owner's own
    // --sheet is written as given. The answer kept in it stays in metres,
    // as saved files do.
    const shown =
      units === 'ft'
        ? [
            ...feetTables(
              tables.slice(0, tables.length - extraSheets.length),
              w.metre,
              w.billColumns[4],
              w.billColumns[5],
            ),
            ...extraSheets,
          ]
        : tables;
    // Append the fields after unit conversion. A layer called "Level 3 m"
    // keeps its name, and the length and SUMIF columns keep their places.
    const sheet = shown[unassignedIndex];
    const source = tables[unassignedIndex];
    if (sheet && source && (unassigned.length || boxedUnassigned.length)) {
      const keys = [
        'layer',
        'hex',
        'colour_key',
        ...(owner ? ['owner_label' as const] : []),
      ] as const;
      const offset = sheet.columns.length;
      sheet.columns.push(...keys.map(word));
      sheet.kinds?.push(...keys.map(() => 'text' as const));
      for (const [i, row] of sheet.rows.entries()) {
        if (sheet.rowKinds?.[i] === 'total') continue;
        const selector = text(source.rows[i]?.[2]);
        const fields = (selectorSources.get(i) ?? [{ selector }]).map((ref) =>
          selectorFields(ref, display),
        );
        if (owner) {
          row[2] = selector;
          if (i >= unassigned.length || notPipe.size)
            row[10] = source.rows[i]?.[10] ?? null;
        }
        for (const [j, key] of keys.entries()) {
          const values = fields.map((f) => f[key]);
          row[offset + j] = values.some(Boolean)
            ? values.map((v) => v ?? '-').join(' / ')
            : null;
        }
      }
    }
    const book = billWorkbook(shown, answer, otherBands, answerLimit);
    answerSizes = book.sizes;
    writeFileSync(xlsxPath, book.data);
  } catch (error) {
    if (error instanceof AxiError) throw error;
    throw new AxiError(
      'not_found',
      `The file given to --xlsx cannot be written (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).`,
    );
  }

  // The checks the figures passed, and what is left open.
  const assignedAll = sheets.reduce((a, s) => a + s.assigned, 0);
  const filedAll = [...lines.values()]
    .flatMap((m) => [...m.values()])
    .filter((l) => l.filed)
    .reduce((a, l) => a + l.length, 0);
  const onceAll = [...lines.values()]
    .flatMap((m) => [...m.values()])
    .reduce((a, l) => a + onceOf(l, w.allSizes), 0);
  const billM = floorRows.reduce((a, r) => a + num(r.length_m), 0);
  const expected = assignedAll + filedAll - onceAll;
  const measuredBill = billRows
    .filter((row) => measuredRows.has(row))
    .reduce((a, r) => a + num(r[C.quantity]), 0);
  const slack = 0.05 * (pipeRows + 1) + SUM_SLACK * sheets.length;
  const notMeasured = sheets.filter((s) => !s.measured);
  const checks: Row[] = [
    {
      check: 'bill total',
      result: Math.abs(measuredBill - expected) <= slack ? 'pass' : 'fail',
      detail: `the measured rows add up to ${round(measuredBill, 1)} m; the summaries' assigned totals are ${round(assignedAll, 1)} m${filedAll ? `, plus ${round(filedAll, 1)} m filed with --assign${byLabels.length ? ' or by their labels' : ''}` : ''}${onceAll ? `, less ${round(onceAll, 1)} m counted once` : ''}${outsideMetres ? `. The totals leave out ${outsideMetres} m outside the approved quantity` : ''}`,
    },
    {
      check: 'sizes add up',
      result: sumFails.length ? 'fail' : 'pass',
      detail: sumFails.length
        ? sumFails.join('; ')
        : `each sheet's sizes add up to its assigned total within ${SUM_SLACK} m`,
    },
    {
      check: 'coverage',
      result: coverageFails.length ? 'fail' : 'pass',
      detail: coverageFails.length
        ? coverageFails.join('; ')
        : overlaps.length
          ? `every sheet of a floor with several is in an overlap: ${plural(overlaps.length, 'overlap')}, shared_m for each placed detail`
          : 'each floor has one measured sheet',
    },
  ];
  for (const c of identity.checks)
    checks.push({
      check: c.check,
      detail: `${c.floor} ${c.detail}`,
      result: c.result,
    });
  const countRows = [...counted.values()].flat();
  const countedAll = countRows.reduce((a, l) => a + l.quantity, 0);
  const countedOnce = countRows.reduce((a, l) => a + l.once, 0);
  const countedOut = countRows.reduce((a, l) => a + l.leftOut, 0);
  if (counts.length)
    checks.push({
      check: countsSymbols ? 'counted items' : 'counted labels',
      result: countsNone.length || countsApart.length ? 'look' : 'pass',
      detail: `${plural(countedAll, countsSymbols ? 'item' : 'label')} in ${plural(countRows.length, 'row')} from ${plural(countsSymbols ? new Set(counts.map((c) => c.key)).size : counts.length, 'sheet')}${countedOnce ? `, ${countedOnce} drawn on two sheets counted once` : ''}${countedOut ? `, ${countedOut} in a legend box or a box left out not counted` : ''}${countsNone.length ? `; no label reads ${countsNone.join(', ')}: see ${seen.gaps}` : ''}${countsApart.length ? `; not netted, no overlap places their sheets: ${countsApart.join(', ')}` : ''}`,
    });
  if (roomsIn.rooms.length) {
    const named = roomList.reduce((a, r) => a + Number(r.count), 0);
    const roomOnce = [...roomLines.values()]
      .flat()
      .reduce((a, l) => a + l.once, 0);
    checks.push({
      check: 'rooms',
      result: !named || roomsApart.length ? 'look' : 'pass',
      detail: named
        ? `${plural(named, 'room')} of ${plural(roomTotals.size, 'name')} on ${plural(new Set(roomList.filter((r) => Number(r.count) > 0).map((r) => r.floor)).size, 'floor')}, on the Rooms sheet and in no total${roomOnce ? `, ${roomOnce} named on two sheets counted once` : ''}${roomsApart.length ? `; not netted, no overlap places their sheets: ${roomsApart.join(', ')}` : ''}`
        : roomsIn.asked
          ? `no label on the sheets names ${roomsIn.asked.join(', ')} in a room the walls close`
          : 'no summary names a room: the sheets show no room that walls close and a label names. Run `drawing-axi area <file.pdf>` to see the rooms it reads',
    });
  }
  const outsideSheets = sheets.filter((s) => outsideText(s.doc));
  if (outsideSheets.length)
    checks.push({
      check: 'main view',
      result: 'look',
      detail: `${plural(outsideSheets.length, 'sheet')} measure pipe outside the main view, in the title strip or the margin, and it is in every total: ${outsideSheets
        .slice(0, OUTSIDE_SHOWN)
        .map((s) => {
          const parts = rows(s.doc, 'outside_view');
          return `${nameOf(s)} ${parts
            .map(
              (p) =>
                `${round(num(p.length_m), 1)} m at ${Array.isArray(p.box) ? p.box.join(',') : ''}`,
            )
            .join(', ')}`;
        })
        .join(
          '; ',
        )}${outsideSheets.length > OUTSIDE_SHOWN ? `; and ${outsideSheets.length - OUTSIDE_SHOWN} more` : ''}. A key plan or title area? Exclude it with --exclude <box> in that sheet's summary, or confirm it is drawing with the --main-view it names; see ${seen.coverage}`,
    });
  let allKinds: string | undefined;
  if (kindsShown) {
    const kinds = new Set(notFiled.map((k) => kindKey(k.text))).size;
    const texts = [...new Set(notFiled.map((k) => k.text))];
    const more = input.values.full !== true && texts.length > 8;
    const shown = more
      ? `${texts.slice(0, 8).join(', ')} and ${texts.length - 8} more (all in ${seen.coverage} or --full)`
      : texts.join(', ');
    const detail = (names: string) =>
      kinds
        ? `${plural(kinds, 'label kind')} on ${plural(new Set(notFiled.map((k) => k.sheet)).size, 'sheet')} in no row, size, system or room: ${names}. Count each with labels --count and pass it with --counts, add it with --rows, or give --not-quantity '<text>=<reason>'; see ${seen.coverage}`
        : `every label kind written ${kindLabels} or more times on the ${plural(labelSaves.length, 'sheet')} given is counted, sized, a system, a room, a row${notQuantity.length ? ' or not a quantity' : ''}`;
    if (more && saveFlag) allKinds = detail(texts.join(', '));
    checks.push({
      check: 'label kinds',
      result: kinds ? 'look' : 'pass',
      detail: detail(shown),
    });
  }
  if (risersUncounted.length)
    checks.push({
      check: 'riser labels',
      result: 'look',
      detail: `riser labels (tags and one-label risers) counted by no --counts save, ${risersUncounted.map((r) => `${r.floor}: ${r.labels}`).join(', ')}; run \`drawing-axi tags <file.pdf> --save <tags.json>\` and pass it with --counts; see ${seen.gaps}`,
    });
  if (nearUncounted.length)
    checks.push({
      check: 'near spellings',
      result: 'look',
      detail: `${nearUncounted
        .slice(0, 6)
        .map((n) => `${n.floor}: '${n.near}' near '${n.text}' (${n.labels})`)
        .join(
          ', ',
        )}${nearUncounted.length > 6 ? ` and ${nearUncounted.length - 6} more` : ''} not counted: if one names the same item, count it as a variant; see ${seen.gaps}`,
    });
  if (perHead.length) {
    const out = perHead.filter((h) => !h.in_range);
    const low = out.filter((h) => h.m_per_head < headRange[0]);
    checks.push({
      check: 'pipe per head',
      result: out.length ? 'fail' : 'pass',
      detail: `${perHead.map((h) => `${h.floor}: ${h.m_per_head} m`).join(', ')} of pipe per head${out.length ? `; outside ${headRange.join('-')} m on ${out.map((h) => h.floor).join(', ')}: check the pipe and the heads, see ${seen.gaps}` : `, within ${headRange.join('-')} m`}${low.length ? `. Look for heads counted twice at one centre on ${low.map((h) => h.floor).join(', ')}` : ''}`,
    });
  }
  const rulesChanged = rulesUsed.filter((r) => r.changed);
  if (rulesChanged.length)
    checks.push({
      check: 'filing rules',
      result: 'look',
      detail: `${rulesChanged.map((r) => r.text).join('; ')}: bill filed colours by rules away from their defaults; the answer says so, and ${seen.coverage} writes every rule. Leave them at their defaults unless a picture shows a run filed wrongly`,
    });
  if (unassignedAll > 0)
    checks.push({
      check: 'unassigned',
      result: 'look',
      detail: `${round(unassignedAll, 1)} m in ${unassignedStyles ? plural(colours.size, 'unassigned selector') : `${plural(colours.size, 'colour')} the legends do not name`}, on the ${seen.unassigned} sheet and in no total: ${notPipe.size ? 'keep the reasons for --not-pipe and ask only about remaining colours' : 'ask the owner once, or file a colour its labels name with --assign'}`,
    });
  if (notMeasured.length)
    checks.push({
      check: 'not measured',
      result: 'look',
      detail: `${plural(notMeasured.length, 'sheet')} with no lengths: ${notMeasured.map(nameOf).join(', ')}`,
    });
  if (input.values.preflight) {
    if (roomsRead && input.values['no-rooms'])
      checks.push({
        check: 'rooms',
        result: 'fail',
        detail: `The summaries name ${plural(roomsRead, 'room')}. Leave out --no-rooms to include the Rooms sheet.`,
      });
    if (answer.placedZero.length)
      checks.push({
        check: 'zero placements',
        result: 'look',
        detail: answer.placedZero
          .map(
            (z) =>
              `${z.floor}: ${z.caption} (${z.shape}, ${z.colour}) placed 0 times`,
          )
          .join('; '),
      });
  }
  const saved = saveFlag
    ? save(
        input.io,
        saveFlag,
        seal({
          ...replayOf(
            'bill',
            {
              ...input.values,
              ...(notQuantity.length
                ? {
                    'not-quantity': notQuantity.map(
                      (n) => `${n.text}=${n.reason}`,
                    ),
                  }
                : {}),
            },
            outside.entries,
          ),
          floors: floorRows,
          checks: allKinds
            ? checks.map((c) =>
                c.check === 'label kinds' ? { ...c, detail: allKinds } : c,
              )
            : checks,
          not_filed: notFiled,
          ...(review.length ? { layer_review: review } : {}),
          ...(literal.size
            ? {
                literal_layers: [...literal].map(([selector, v]) => ({
                  selector,
                  ...v,
                })),
              }
            : {}),
          answer: answer.doc,
        }),
      )
    : null;
  const help: string[] = [];
  if (coverageFails.length)
    help.push(
      'Run `drawing-axi overlap <general.pdf> <detail.pdf> --save overlap.json` with every sheet of the floor, then this command again with --overlap overlap.json',
    );
  if (unassignedAll > 0 && !notPipe.size)
    help.push(
      "Run `drawing-axi layers <file.pdf> --by fill --save fill.json` to name a colour from its labels, then file it with --assign '#rrggbb=<system>'",
    );
  // A legend, key plan or title area is left out where it is measured, so
  // the workbook handed in stays this one.
  help.push(
    'Run `drawing-axi summary <file.pdf> --exclude <x0,y0,x1,y1> --save <sheet>.json` again to leave a legend, key plan or title area out of a sheet, then this command again with --force; hand in this workbook, not rows rebuilt from it',
  );
  if (help.length < 2)
    help.push(
      'Run `drawing-axi summary <file.pdf> --save <sheet>.json` for each sheet to add, then this command again with --force',
    );
  // Views netted under APART only because they are at one scale, by floor,
  // with the metres they take off the rows: a run no row holds, or one an
  // unassigned colour holds, takes none, and a line is capped at its length.
  // Where two views take off one capped line, each takes its share.
  const nettedOf = (key: string): number =>
    [...(takenBy.get(key) ?? [])].reduce(
      (a, [l, m]) =>
        a + (l.once > 0 ? (m * onceOf(l, w.allSizes)) / l.once : 0),
      0,
    );
  const atScale = overlaps.flatMap((o) =>
    o.details
      .filter((d) => d.sameScale)
      .map((d) => ({ d, m: round(nettedOf(d.sheet.key), 1) }))
      .filter(({ m }) => m > 0)
      .map(
        ({ d, m }) =>
          `${d.sheet.floor}: ${m} m, ${nameOf(d.sheet)} on ${nameOf(o.general)} (${Math.round((m / d.detailM) * 100)}% of its length)`,
      ),
  );
  const workbookSheets = tables
    .map((t) => `${t.name} ${t.rows.length}`)
    .join(', ');
  const systemsN = new Set(
    allLines.filter((l) => lineReasonOf(l) === null).map((l) => l.system),
  ).size;
  const view: ListView = {
    key: 'floors',
    summary: `bill of ${plural(floors.length, 'floor')} from ${plural(sheets.length, 'sheet')}: ${round(billM, 1)} m in ${plural(systemsN, 'system')}${onceAll ? `, ${round(onceAll, 1)} m drawn on two sheets counted once` : ''}${anyOutside ? `; ${outsideMetres} m outside the approved quantity, in no total` : ''}${unassignedAll > 0 ? `; ${round(unassignedAll, 1)} m unassigned, in no total` : ''}${counts.length ? `; ${plural(countedAll, countsSymbols ? 'counted item' : 'counted label')} in ${plural(countRows.length, 'row')}` : ''}${storeys.size ? `; the building with its storeys: ${round(buildingM, 1)} m` : ''}`,
    head: {
      workbook: xlsxPath,
      ...answerSizes,
      ...(answerLimit !== ANSWER_LIMIT ? { limit_mib: answerLimit } : {}),
      ...(saved ? { saved } : {}),
      workbook_sheets: workbookSheets,
      ...(colourWithin !== COLOUR_WITHIN
        ? { colour_within: colourWithin }
        : {}),
      set_total_m: setMetres,
      ...(literal.size
        ? {
            literal_layers: `${literal.size} filed under their own layer names. Check the labelled rows before using the total.`,
          }
        : {}),
      ...(storeys.size ? { building_total_m: round(buildingM, 1) } : {}),
      ...(anyOutside
        ? {
            outside_total_m: outsideMetres,
            ...(storeys.size ? { outside_building_m: outsideBuilding } : {}),
          }
        : {}),
      answer_note: `Give every total and a question for each ask in the owner's words, using colour and layer purpose. Keep selectors in the stamped ${ANSWER} fields.`,
      ...(byLabels.length
        ? {
            assigned_by_labels: `${byLabels.join('; ')}: each colour's own run labels name that system. Give --assign '#rrggbb=<system>' to file one otherwise.`,
          }
        : {}),
      ...(openItems.length
        ? {
            open_pipe: `${openItems
              .map(
                (o) => `${o.name} ${r1(o.length)} m on ${o.sheets.join(', ')}`,
              )
              .join(
                '; ',
              )}: pipe in --open boxes, whose building or floor is open: each name counted once, at its longest measure, and in no floor or building total. The answer asks whose it is; Gaps lists it.`,
          }
        : {}),
      ...([...resembledKeys.values()].some(Boolean)
        ? {
            filed_by_resemblance: `${[...resembledKeys]
              .flatMap(([key, r]) =>
                r
                  ? [`${key}=${r.system} (${r.distance}, within ${r.within})`]
                  : [],
              )
              .join(
                '; ',
              )}: each --assign files a colour under the one legend system its summary says it resembles, and no label names it. Say in the answer that it is filed by resemblance.`,
          }
        : {}),
      ...(legendFiled.size
        ? {
            filed_by_legend_colour: `${[...legendFiled]
              .map(([, f]) => `${f.code}=${f.row}`)
              .join(
                '; ',
              )}: the legend gives each this colour; a row naming several systems is one combined row. Give --assign '#rrggbb=<system>' to file one otherwise.`,
          }
        : {}),
      ...(confirmed.length
        ? {
            confirmed: `${confirmed.join(', ')}: taken in with --confirm, a colour the legend does not list labelled on too few of its runs, on the owner's word`,
          }
        : {}),
      ...(atScale.length
        ? {
            same_scale_views: `${atScale.join('; ')}: a view of its floor at the general sheet's scale, such as a ceiling, draws the runs it shares twice, so they count once, however small the share. Each floor's counted_once_m holds them.`,
          }
        : {}),
      ...(roomsAsked && roomsIn.left.length
        ? {
            rooms_left_out: `${roomsIn.left.slice(0, 12).join(', ')}${roomsIn.left.length > 12 ? ` and ${roomsIn.left.length - 12} more` : ''}: read as codes or sizes, not rooms (no word of three letters, or a pipe size). Give --room-names '<name>|<name>' to count exactly the rooms you name`,
          }
        : {}),
      ...(fromNames.size
        ? {
            storeys_from_floor_names: `${[...fromNames].map(([f, n]) => `${f}=${n}`).join(', ')}; the ${seen.summary} sheet counts each floor that often. A sheet that stands for one storey is named by that storey, not by a range.`,
          }
        : {}),
    },
    rows: floorRows,
    columns: [
      'floor',
      'sheets',
      'length_m',
      'counted_once_m',
      'unassigned_m',
      ...(anyOutside ? ['outside_m'] : []),
      ...(storeys.size ? ['storeys'] : []),
      ...(counts.length ? ['counted'] : []),
    ],
    tables: [
      {
        key: 'legend_overrides',
        rows: legendOverrides.map((override) => ({ ...override })),
        columns: [
          'system',
          'bill_scope',
          'scope',
          'colors',
          'captions',
          'evidence',
          'reason',
        ],
      },
      {
        key: 'rooms',
        // Written whenever a summary names a room, the Rooms sheet is listed
        // here only when asked: its rows would push the answer down.
        rows: roomsAsked ? roomList : [],
        columns: ['floor', 'room', 'count', 'storeys', 'building'],
      },
      {
        key: 'retitled',
        // The bill's own sheets under another title, as the workbook has
        // them: listed only when there is one.
        rows: retitled.map((r) => ({ own: r.own, title: r.title })),
        columns: ['own', 'title'],
      },
      {
        key: 'checks',
        rows: checks,
        columns: ['check', 'result', 'detail'],
      },
      {
        key: 'ask_selectors',
        rows: answer.askSelectors,
        columns: null,
      },
      { key: 'answer', rows: answer.rows, columns: ['kind', 'code', 'text'] },
    ],
    uncut: ['legend_overrides', 'retitled', 'ask_selectors', 'answer'],
    help: help.slice(0, 3),
    full: input.values.full === true,
    narrower: 'fewer summaries',
  };
  // Keep the original full bill available when only the extra selector
  // table exceeds the encoded byte limit. The stamp always holds all rows.
  const output = (shown: ListView) => {
    try {
      return listOutput(shown);
    } catch (error) {
      if (
        !(error instanceof AxiError) ||
        error.code !== 'output_too_large' ||
        !answer.askSelectors.length
      )
        throw error;
      return listOutput({
        ...shown,
        head: {
          ...shown.head,
          ask_selectors_in_workbook: answer.askSelectors.length,
        },
        tables: (shown.tables ?? []).filter((t) => t.key !== 'ask_selectors'),
      });
    }
  };
  if (units !== 'ft') return output(view);
  const feet = feetDoc(view);
  // Evidence and selector names are identifiers, even in a bill in feet.
  if (feet.tables)
    feet.tables = feet.tables.map((t, i) => {
      if (t.key === 'legend_overrides' || t.key === 'ask_selectors')
        return view.tables?.[i] ?? t;
      if (t.key !== 'answer') return t;
      const rows = t.rows.map((row, index) => {
        const original = answer.rows[index];
        return original
          ? { ...row, code: original.code, text: original.feet ?? row.text }
          : row;
      });
      return { ...t, rows };
    });
  return output(feet);
}

/** The row's total: its quantity times its unit price, empty until priced. */
function priceFormula(row: number): Formula {
  // F is the quantity column and I the unit price.
  return {
    formula: `IF(I${row}="","",F${row}*I${row})`,
    value: '',
  };
}

/** Whether a saved summary run and an overlap run are the same run. */
function sameRun(m: Json, r: Json): boolean {
  const end = (v: unknown): [number, number] | null =>
    Array.isArray(v) && typeof v[0] === 'number' && typeof v[1] === 'number'
      ? [v[0], v[1]]
      : null;
  const a0 = end(m.from);
  const a1 = end(m.to);
  const b0 = end(r.from);
  const b1 = end(r.to);
  if (!a0 || !a1 || !b0 || !b1) return false;
  const near = (p: [number, number], q: [number, number]) =>
    Math.abs(p[0] - q[0]) <= SAME_END && Math.abs(p[1] - q[1]) <= SAME_END;
  const ends = (near(a0, b0) && near(a1, b1)) || (near(a0, b1) && near(a1, b0));
  const la = num(m.length_m);
  const lb = num(r.length_m);
  return ends && Math.abs(la - lb) <= Math.max(0.05, 0.01 * Math.max(la, lb));
}

/**
 * The legend system of these sheets an overlap system is: the same name,
 * the same caption cut short, or the same colour as its selector.
 */
function systemNamed(name: string, sheets: SheetIn[]): string | null {
  const systems = sheets.flatMap((s) => rows(s.doc, 'systems'));
  const exact = systems.find((y) => text(y.system) === name);
  if (exact) return text(exact.system);
  // A band system is named "LAYER@caption" or "caption #rrggbb".
  const bare = plain(
    name.replace(/^[^@#]{1,30}@(?=[^#])/, '').replace(/\s#[0-9a-f]{6}$/i, ''),
  );
  if (bare && !name.includes('not in the legend')) {
    // A short caption must match whole; a long one may be cut at 30.
    const cut = systems.find((y) =>
      bare.length < 4
        ? plain(text(y.system)) === bare
        : plain(text(y.system)).startsWith(bare),
    );
    if (cut) return text(cut.system);
  }
  const hex = hexOf(name);
  if (!hex || name.includes('not in the legend')) return null;
  const layer = /^([^@]{1,30})@#/.exec(name)?.[1];
  const byColour = systems.find((y) => {
    const sel = text(y.selector);
    return (
      hexOf(sel) === hex && (layer === undefined || sel.startsWith(`${layer}@`))
    );
  });
  return byColour ? text(byColour.system) : null;
}
