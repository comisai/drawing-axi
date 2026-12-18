// `summary`: the first look at a sheet in one call. It runs the reading
// commands on one read of the page (scale, legend, layers, measure, symbols
// and area), sets their main figures side by side, and checks them the way a
// takeoff does. A check that does not pass names the command that settles it.

import { existsSync, writeFileSync } from 'node:fs';
import { decode } from '@toon-format/toon';
import type { CommandInput, Values } from '../cli/table.ts';
import { type AsideRow, annotations } from '../drawing/annotations.ts';
import { SheetCache } from '../drawing/cache.ts';
import { ductSystem } from '../drawing/ducts.ts';
import { isFill } from '../drawing/hatch.ts';
import {
  captionBeside,
  cutBoxes,
  edgeCuts,
  GAP_LINES,
  gapCrossings,
  type KeyItem,
  keyColumns,
  likeSample,
  placedLines,
  sampleOf,
  standsAlone,
  styleFamily,
  symbolLike,
} from '../drawing/key.ts';
import { LEGEND_CONFIDENCE, type LegendEntry } from '../drawing/legend.ts';
import { mainView, outsideParts } from '../drawing/mainview.ts';
import {
  BAND,
  colorHex,
  isGrey,
  isPale,
  type Label,
  MM_PER_PT,
  type Sheet,
  type Stroke,
  styleText,
} from '../drawing/model.ts';
import { notesOf } from '../drawing/notes.ts';
import { numberedPoints, sequence } from '../drawing/numbered.ts';
import {
  NEAR_LABEL_PT,
  type OverlayMark,
  type Overlays,
  overlaysOf,
  overlayText,
  PointGrid,
} from '../drawing/overlays.ts';
import { type RepeatRun, repeatedViews } from '../drawing/repeated-views.ts';
import { HATCH_FIELD } from '../drawing/runs.ts';
import {
  asIndicated,
  NO_TEXT,
  nominalPtPerM,
  noWrittenLength,
  readableText,
  type Scale,
  type ViewApart,
  viewsApart,
} from '../drawing/scale.ts';
import { ambiguousLabel, bareSize } from '../drawing/sizes.ts';
import {
  type SheetFloors,
  type StoreyGroup,
  sheetFloorsOf,
  splitListed,
  storeyRanges,
  storeysOf,
  storeysOfKey,
  storeyUses,
  storeyWords,
  titleWords,
} from '../drawing/storeys.ts';
import { findRisers, tagFrames, tagIds, tagSeriesOf } from '../drawing/tags.ts';
import { AxiError, usage } from '../errors.ts';
import { OUTPUT_LIMIT } from '../output/toon.ts';
import { feetDoc, feetTables, unitsOf } from '../output/units.ts';
import {
  allowanceOf,
  plural,
  type Row,
  recordOutput,
} from '../output/views.ts';
import type { Cell, Table } from '../output/xlsx.ts';
import { reachFlags, replayOf } from './again.ts';
import { UNITS_EN } from './answer.ts';
import { area, wallBandRows } from './area.ts';
import { LABEL_RUNS, labelFilings, rowKey } from './bill.ts';
import {
  type Box,
  bandsOf,
  captionName,
  clipStrokes,
  deadlineOf,
  inArea,
  inBox,
  knockoutRows,
  knockoutsOf,
  list,
  NO_LAYER,
  NO_RESEMBLANCE,
  NOT_IN_LEGEND,
  openSheet,
  PICTURE_NOTE,
  PICTURED,
  paperMm,
  parseBox,
  percent,
  pickLayers,
  positiveInt,
  positiveNumber,
  type Resemblance,
  resemblance,
  resemblanceText,
  resembleWithin,
  resolvePath,
  round,
  save,
  scaleOf,
  seal,
  sheetSize,
  str,
  takes,
} from './common.ts';
import {
  type Emptied,
  emptiesOf,
  LEGEND_STYLE_M,
  type LineStyle,
  type MeasuredRun,
  runsInStyle,
  sampleStyle,
  styleWords,
} from './empties.ts';
import { lengthWarning, scaleLine } from './info.ts';
import {
  asideSettings,
  framesListed,
  readItems,
  readNoteFrames,
} from './item-geometry.ts';
import {
  countText,
  legend,
  legendEntries,
  legendRowsLeftOut,
  riserWords,
} from './labels.ts';
import { layers } from './layers.ts';
import { bandGroupName, MAX_GROUPS, measure, reachOptions } from './measure.ts';
import { stampedWorkbook } from './stamp.ts';
import { renderCommand, symbolParts } from './symbols.ts';
import {
  captionCode,
  type LegendSheet,
  legendFromError,
  legendFromFlag,
  matchLegendSheet,
  type NamedSystem,
  picksOverlap,
  readLegendSheet,
  systemFlags,
  type Unmatched,
} from './systems.ts';
import { bands } from './workbook-bands.ts';

type Json = Record<string, unknown>;
type Result = 'pass' | 'fail' | 'look' | 'unchecked';

interface Check {
  check: string;
  result: Result;
  detail: string;
  next?: string;
}

/** A plan sheet covers more than this, in metres; less means a wrong scale. */
const MIN_COVER_M = 5;
/** A colour carrying less than this many metres of runs is not a system. */
const MIN_SYSTEM_M = 1;
/** The legend's captions sit this close to its box, in points. */
const LEGEND_MARGIN = 60;
/** At most this many samples are named on the placed line; --save keeps them all. */
const PLACED_SHOWN = 12;
/**
 * The main view holds the plan: when more than this share of the measured
 * pipe lies outside the view read from the frame's lines, those lines are not
 * the frame, and nothing is said to lie outside.
 */
const OUTSIDE_SHARE = 0.5;
/** At most this many symbol kinds are shown; --save keeps them all. */
const SYMBOL_ROWS = 10;
/** How many of the cut legend rows drawn in one line are named. */
const CUT_NAMES = 2;
/** The check that names them. */
const CUT_CHECK = 'legend rows left out';
/** At most this many colours left out of measure are named one by one. */
const LEFT_ROWS = 12;
/** Unassigned colours shown unless --full. */
const UNASSIGNED_ROWS = 3;
/** Labels named beside an unassigned colour; --full has no more. */
const LABELS_SHOWN = 3;
/** At most this many rooms are shown; --save keeps them all. */
const ROOM_ROWS = 30;
/** The workbook's rooms get a count column for at most this many kinds. */
const KIND_COLUMNS = 12;

const rows = (doc: Json | null, key: string): Json[] =>
  Array.isArray(doc?.[key]) ? (doc[key] as Json[]) : [];
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);

/**
 * A grey or black layer is a pipe the legend leaves out when at least this
 * share of its runs is drawn in a pipe width.
 */
const PIPE_WIDTH_SHARE = 0.5;

/**
 * The grey and black layers of the sheet's own that no legend line names
 * and that are drawn as its pipes are: mostly in a pipe width. A pipe width
 * is the width a legend system is mostly drawn in, where the legend's
 * systems hold more of its ink than the grey and black layers in no system,
 * so a sheet that draws walls and pipes alike lists none. Each layer --list-layer
 * names is listed whatever its width; `missing` holds the places of those
 * with no such runs.
 */
async function pipeLayers(
  grey: readonly Json[],
  systems: ReadonlyMap<string, { inLegend: boolean }>,
  named: readonly string[],
  styles: () => Promise<Json | null>,
): Promise<{
  listed: Array<{ selector: string; layer: string; run_m: number }>;
  missing: number[];
}> {
  const missing = named.flatMap((n, i) =>
    grey.some((r) => text(r.layer) === n) ? [] : [i + 1],
  );
  const forced = new Set(named);
  let widths = new Set<string>();
  const ofSelector = new Map<string, Map<string, number>>();
  if (grey.some((r) => !forced.has(text(r.layer)))) {
    for (const r of rows(await styles(), 'layers')) {
      const m = /^(.*@#[0-9a-f]{6}) (w[\d.]+) /i.exec(text(r.layer));
      if (!m) continue;
      const selector = m[1] as string;
      const byWidth = ofSelector.get(selector) ?? new Map<string, number>();
      ofSelector.set(selector, byWidth);
      byWidth.set(
        m[2] as string,
        (byWidth.get(m[2] as string) ?? 0) + num(r.run_m),
      );
    }
    const legendInk = new Map<string, number>();
    const otherInk = new Map<string, number>();
    const main = new Set<string>();
    const greySelectors = new Set(
      grey.map((r) => `${text(r.layer)}@${text(r.color)}`),
    );
    for (const [selector, byWidth] of ofSelector) {
      const inLegend = systems.get(selector)?.inLegend === true;
      // Ink set against the legend's: the grey and black layers in no system.
      if (inLegend || greySelectors.has(selector))
        for (const [w, m] of byWidth) {
          const ink = inLegend ? legendInk : otherInk;
          ink.set(w, (ink.get(w) ?? 0) + m);
        }
      const total = [...byWidth.values()].reduce((a, m) => a + m, 0);
      const top = [...byWidth].sort((a, b) => b[1] - a[1])[0];
      if (inLegend && top && total >= MIN_SYSTEM_M) main.add(top[0]);
    }
    widths = new Set(
      [...main].filter((w) => (legendInk.get(w) ?? 0) > (otherInk.get(w) ?? 0)),
    );
  }
  const listed = grey.flatMap((r) => {
    const layer = text(r.layer);
    const selector = `${layer}@${text(r.color)}`;
    const byWidth = ofSelector.get(selector);
    const total = byWidth
      ? [...byWidth.values()].reduce((a, m) => a + m, 0)
      : 0;
    const inPipe = byWidth
      ? [...byWidth].reduce((a, [w, m]) => a + (widths.has(w) ? m : 0), 0)
      : 0;
    return forced.has(layer) ||
      (total > 0 && inPipe >= PIPE_WIDTH_SHARE * total)
      ? [{ selector, layer, run_m: num(r.run_m) }]
      : [];
  });
  return { listed, missing };
}

/** "2 colours" or "2 colours and 1 layer": rows with `layer` set are layers. */
/**
 * Font text summary could not read, said in not_read: labels in a font no
 * map reads are left out, never guessed, and labels from a font whose map
 * contradicts its encoding are marked unreliable and name nothing.
 */
function unreadText(sheet: Sheet): string[] {
  const out: string[] = [];
  const lost = sheet.unreadableText;
  if (lost)
    out.push(
      `font text: ${plural(lost, 'label')} on this page ${lost === 1 ? 'is' : 'are'} in a font whose codes no character map, encoding or glyph name reads, left out rather than guessed; a legend caption, size or tag among them is not read. Ask for a PDF re-exported with selectable text`,
    );
  const doubtful = sheet.labels.filter(
    (l) => l.unreliable && l.source === 'text',
  ).length;
  if (doubtful)
    out.push(
      `font text: ${plural(doubtful, 'label')} on this page ${doubtful === 1 ? 'is' : 'are'} from a font whose character map contradicts its encoding, marked unreliable; no system or symbol is named from ${doubtful === 1 ? 'it' : 'them'}. Ask for a PDF re-exported with selectable text`,
    );
  return out;
}

function unlistedText(list: readonly Row[]): string {
  const layers = list.filter(
    (u) => u.layer === true || (typeof u.layer === 'string' && u.layer !== '-'),
  ).length;
  const colours = list.length - layers;
  if (!layers) return plural(colours, 'colour');
  return colours
    ? `${plural(colours, 'colour')} and ${plural(layers, 'layer')}`
    : plural(layers, 'layer');
}

/** "0.5 x 0.35 m" as the larger side, in metres. */
function sizeMetres(size: string): number {
  const m = /^([\d.]+)\s*x\s*([\d.]+)\s*m$/.exec(size.trim());
  return m ? Math.max(Number(m[1]), Number(m[2])) : 0;
}

/** A box "x0,y0,x1,y1" as numbers, or null. */
function boxOf(value: unknown): [number, number, number, number] | null {
  const parts = text(value).split(',').map(Number);
  return parts.length === 4 && parts.every(Number.isFinite)
    ? (parts as [number, number, number, number])
    : null;
}

/** Labels of one name this close on paper, in points (1 mm), are one place. */
const SAME_NAME_PLACE = 72 / 25.4;
/**
 * A box left out that is at least this many mm on paper across both ways,
 * within the main view, is a part of the plan split off on purpose (the
 * flats, a public core): it may leave out a system drawn only there.
 * `summary --part-mm` sets it [default].
 */
const PART_MM = 50;

/**
 * Boxes left out inside the main view, other than a part of the plan, may
 * take less than this share of the plan's drawn length, in percent,
 * when they cut a system with labels of its own: a labelled run or band
 * is that system's pipe whatever its drawn width. `summary --cut-share`
 * sets it [default].
 */
const CUT_SHARE = 50;

/** Own labels a refusal names, the first ones. */
const OWN_LABELS_SHOWN = 3;

/**
 * How long a label's text starts with a name, as a word, followed by a
 * number or size: SW-12, SW 24 and SWØ100 UP start with SW; SWL does not,
 * and nor does SW alone, a mark beside a symbol or a key rather than a
 * run's tag or size. A diameter sign may follow the name directly. Case
 * aside. 0 for no.
 */
const startsWithName = (text: string, name: string): number => {
  const t = text.trim().toLowerCase();
  const n = name.trim().toLowerCase();
  if (!n || !t.startsWith(n)) return 0;
  const rest = t.slice(n.length);
  const next = rest.slice(0, 1);
  return next &&
    (!/\p{L}/u.test(next) || /[øØ⌀∅]/u.test(next)) &&
    /\p{Nd}/u.test(rest)
    ? n.length
    : 0;
};

/**
 * The share of a straight run from `a` to `b` that lies in any of the
 * boxes, from 0 to 1: each box's stretch of it (clipped as Liang-Barsky
 * does), overlaps counted once.
 */
const shareInBoxes = (a: number[], b: number[], boxes: Box[]): number => {
  const x0 = a[0] ?? 0;
  const y0 = a[1] ?? 0;
  const dx = (b[0] ?? 0) - x0;
  const dy = (b[1] ?? 0) - y0;
  const spans: Array<[number, number]> = [];
  for (const box of boxes) {
    let t0 = 0;
    let t1 = 1;
    let ok = true;
    for (const [p, q] of [
      [-dx, x0 - box.x0],
      [dx, box.x1 - x0],
      [-dy, y0 - box.y0],
      [dy, box.y1 - y0],
    ] as Array<[number, number]>) {
      if (p === 0) {
        if (q < 0) ok = false;
      } else {
        const r = q / p;
        if (p < 0) t0 = Math.max(t0, r);
        else t1 = Math.min(t1, r);
      }
    }
    if (ok && t1 > t0) spans.push([t0, t1]);
  }
  spans.sort((s, t) => s[0] - t[0]);
  let share = 0;
  let end = 0;
  for (const [s, t] of spans) {
    if (t <= end) continue;
    share += t - Math.max(s, end);
    end = t;
  }
  return share;
};

/**
 * Every place the sheet writes the name of a room `area` closed: walls that
 * do not meet round one copy of a room leave it named all the same. Labels
 * in a box left out, the legend or a detail view are not places; one name
 * written twice within 1 mm is one. `bill --rooms` counts these.
 */
function roomLabels(
  sheet: Sheet,
  spaces: Json[],
  leftOut: Box[],
  symbols?: PointGrid<{ x: number; y: number }>,
): Array<{
  room: string;
  places: Array<[number, number]>;
  near_symbol?: true;
}> {
  const names = new Set(
    spaces.map((s) => countText(text(s.room))).filter(Boolean),
  );
  const out = new Map<string, Array<[number, number]>>();
  const near = new Set<string>();
  for (const l of sheet.labels) {
    const room = countText(l.text);
    if (!names.has(room)) continue;
    const x = (l.x0 + l.x1) / 2;
    const y = (l.y0 + l.y1) / 2;
    if (leftOut.some((b) => inBox(b, x, y))) continue;
    if (symbols && !near.has(room)) {
      const d = NEAR_LABEL_PT;
      for (const p of symbols.inBox(l.x0 - d, l.y0 - d, l.x1 + d, l.y1 + d)) {
        if (
          Math.hypot(
            Math.max(l.x0 - p.x, 0, p.x - l.x1),
            Math.max(l.y0 - p.y, 0, p.y - l.y1),
          ) <= d
        ) {
          near.add(room);
          break;
        }
      }
    }
    const here = out.get(room) ?? [];
    out.set(room, here);
    if (here.some(([px, py]) => Math.hypot(px - x, py - y) <= SAME_NAME_PLACE))
      continue;
    here.push([x, y]);
  }
  return [...out].map(([room, places]) => ({
    room,
    places: places.map(([x, y]) => [round(x, 1), round(y, 1)]),
    ...(near.has(room) ? { near_symbol: true as const } : {}),
  }));
}

/** Whether a point lies inside a ring of [x, y] corners. */
function insideRing(x: number, y: number, ring: unknown): boolean {
  if (!Array.isArray(ring)) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

/**
 * A group name measure takes: up to 60 characters, without = or +, and
 * without the control and invisible format characters a caption may hold.
 */
function groupName(caption: string, taken: Set<string>): string {
  let name = [...captionName(caption.replace(/[=+]/g, ' '))]
    .slice(0, 56)
    .join('')
    .trim();
  if (!name) name = 'system';
  let unique = name;
  for (let k = 2; taken.has(unique); k++) unique = `${name} ${k}`;
  taken.add(unique);
  return unique;
}

/** A table of rows, each column a key of the rows, as a sheet. */
function tableOf(name: string, columns: string[], list: Row[]): Table {
  return {
    name,
    columns,
    kinds: columns.map((key, i) => {
      if (key.endsWith('_m')) return 'length';
      if (key.endsWith('_m2') || key.endsWith('_pct')) return 'fine';
      if (
        (name === 'Rooms' && i >= 3) ||
        ['count', 'runs', 'systems', 'symbols'].includes(key)
      )
        return 'count';
      if (
        [
          'scale_warning',
          'detail',
          'next',
          'labels',
          'caption',
          'overlays',
          'value',
        ].includes(key)
      )
        return 'note';
      if (key === 'result') return 'status';
      return 'text';
    }),
    ...(name === 'Checks'
      ? { status: { pass: 'good', fail: 'warn' } as const }
      : {}),
    rows: list.map((r) =>
      columns.map((c): Cell => {
        const v = r[c];
        if (typeof v === 'number') return v;
        return typeof v === 'string' && v !== '-' ? v : null;
      }),
    ),
  };
}

/** Write the workbook, and say which sheets it holds and how many rows. */
/** What summary shows, in the units --units asks for; saved files stay in metres. */
const inUnits = (input: CommandInput, record: Row): Row =>
  unitsOf(input.values.units) === 'ft' ? feetDoc(record) : record;

function writeWorkbook(
  input: CommandInput,
  file: string,
  tables: Table[],
): Row {
  const path = resolvePath(input.io, file);
  const { title, note } = bands(input.values);
  for (const [i, table] of tables.entries()) {
    if (title) table.title = title;
    if (note && i === 0) table.note = note;
  }
  const shown =
    unitsOf(input.values.units) === 'ft'
      ? feetTables(tables, '', '', '')
      : tables;
  try {
    writeFileSync(
      path,
      stampedWorkbook(shown, 'summary', undefined, title ? { title } : {}),
    );
  } catch (error) {
    throw new AxiError(
      'not_found',
      `The file given to --xlsx cannot be written (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).`,
    );
  }
  return {
    workbook: path,
    workbook_sheets: tables.map((t) => `${t.name} ${t.rows.length}`).join(', '),
  };
}

const CHECK_COLUMNS = ['check', 'result', 'detail', 'next'];
const VIEW_COLUMNS = [
  'view',
  'length_m',
  'systems',
  'symbols',
  'area_m2',
  'box',
  'caption',
];

/** A box as the x0,y0,x1,y1 that --region and --exclude take, outward. */
const boxFlag = (b: ViewApart['box']): string =>
  [Math.floor(b.x0), Math.floor(b.y0), Math.ceil(b.x1), Math.ceil(b.y1)].join(
    ',',
  );

/**
 * --open '<name>=<x0,y0,x1,y1>': pipe whose building or floor is open, such
 * as a link drawn on two buildings' sheets. Its box is left out as an
 * --exclude box is, and its pipe is measured apart, by system, under the
 * name; bill counts each name once, in no total, and asks whose it is.
 */
export const openOf = (values: Values): Array<{ name: string; box: Box }> =>
  list(values, 'open').map((o) => {
    const m = /^(.{1,60}?)=([^=]+)$/.exec(o.trim());
    const name = (m?.[1] ?? '').trim();
    if (!m || !name || /^-?[\d.]+(,|$)/.test(name))
      throw usage(
        "--open takes a name for the open pipe and its box: --open 'link=x0,y0,x1,y1'. Give the same name on each sheet that draws it, and bill counts it once.",
      );
    return { name, box: parseBox(m[2] as string, 'open') };
  });

/** The boxes --exclude and --open leave out, as given, each as x0,y0,x1,y1. */
const excludedOf = (values: Values): Box[] => [
  ...list(values, 'exclude').map((e) => parseBox(e, 'exclude')),
  ...openOf(values).map((o) => o.box),
];

const boxText = (b: Box): string => [b.x0, b.y0, b.x1, b.y1].join(',');

/** The answer's line for the boxes left out, or null for none. */
const excludedLine = (boxes: Box[]): string | null =>
  boxes.length
    ? `${plural(boxes.length, 'box', 'boxes')} left out of every length, symbol and area: ${boxes.map(boxText).join('; ')}`
    : null;

/** The line for the pipe in --open boxes. */
const openLine = (
  opened: ReadonlyArray<{
    name: string;
    box: number[];
    length_m: number | null;
    systems: ReadonlyArray<{ system: string; length_m: number }>;
  }>,
): string =>
  `${opened
    .map(
      (o) =>
        `${o.name}: ${
          o.length_m === null
            ? 'not measured, no scale'
            : `${round(o.length_m, 1)} m${o.systems.length ? ` (${o.systems.map((y) => `${y.system} ${round(y.length_m, 1)} m`).join('; ')})` : ''}`
        } in --open ${o.box.join(',')}`,
    )
    .join(
      '; ',
    )}: pipe whose building or floor is open, left out of every total here. Hand this summary to bill: it counts each name once, in no total, and asks the owner whose it is; once the owner says, run summary again without --open on the sheet of that floor.`;

/** Whether boxes left out all of a sheet's measured pipe. */
const allOut = (m: { out: number; whole: number }): boolean =>
  m.whole >= MIN_SYSTEM_M && m.whole - m.out < MIN_SYSTEM_M;

/** The answer's line for the measured pipe the boxes left out. */
const excludedPipe = (m: { out: number; whole: number }): string =>
  `${round(m.out, 1)} m of the sheet's ${round(m.whole, 1)} m of measured pipe (${m.whole > 0 ? Math.round((m.out / m.whole) * 100) : 0}%)${
    allOut(m)
      ? '. The boxes leave out the whole drawing: bill takes counts for its floor, but no metres from --rows. Exclude only a legend, key plan or title area to bill its pipe'
      : ''
  }`;

/** Pipe measured outside the main view, in one part of the sheet. */
interface Outside {
  side: string;
  box: string;
  m: number;
  groups: Array<{ group: string; m: number }>;
}

/**
 * The answer's line for pipe outside the main view. `kept` is the view
 * widened to take in every part listed: given as --main-view, it confirms
 * them as drawing.
 */
const outsideLine = (parts: Outside[], view: string, kept: string): string =>
  `${round(
    parts.reduce((t, p) => t + p.m, 0),
    1,
  )} m of measured pipe lies outside the main view (${view}): ${parts
    .map(
      (p) =>
        `${p.m} m in the ${p.side} part, box ${p.box} (${p.groups
          .slice(0, 3)
          .map((g) => `${g.group} ${g.m} m`)
          .join(
            '; ',
          )}${p.groups.length > 3 ? `; ${p.groups.length - 3} more` : ''})`,
    )
    .join('; ')}. A key plan or title area? Exclude it with --exclude ${parts
    .map((p) => p.box)
    .join(' --exclude ')}, or confirm it is drawing with --main-view ${kept}`;

/** "detail at 1:20" or "second plan at 1:50". */
const viewName = (view: ViewApart): string =>
  `${view.detail ? 'detail' : 'second plan'} at 1:${view.ratio}`;

/** What a view at its own scale does to the totals. */
const viewRole = (view: ViewApart): string =>
  view.detail
    ? 'not in the total (enlargement of part of the plan)'
    : 'in the total';

/**
 * Whether the sheet holds anything a stated scale could be checked against,
 * besides a scale bar: a label that reads as a written length or area
 * (`noWrittenLength`). Text that could not be read, or a picture over a
 * twentieth of the sheet, may hold one.
 */
const dimensionWritten = (sheet: Sheet): boolean =>
  !noWrittenLength(sheet, PICTURE_NOTE);

/**
 * How the scale stands up, and what to do when it does not. `apart` holds
 * the views at another ratio when they account for every other ratio the
 * sheet states. `written` says whether the sheet holds a dimension to check
 * a stated ratio against; `measured` names what rests on the scale.
 */
function scaleChecks(
  scale: Scale,
  coverM: number,
  apart: ViewApart[] | null,
  written: boolean,
  measured = 'lengths',
): Check[] {
  const out: Check[] = [];
  const bar = scale.bar;
  if (scale.basis === 'bar' && bar)
    out.push({
      check: 'scale',
      result: 'pass',
      detail: `the scale bar's ${bar.shown} agrees with 1:${scale.ratio} within ${Math.abs(bar.differencePct)}%${bar.dimensionLabel ? `, and the dimension ${bar.dimensionLabel} confirms it` : ''}`,
    });
  else if (bar)
    out.push({
      check: 'scale',
      result: 'fail',
      detail: `the scale bar reads ${bar.shown}, ${bar.differencePct}% off 1:${scale.ratio}, and no dimension confirms either`,
      next: 'Run `drawing-axi scale <file.pdf>`, then confirm one written dimension and pass --scale 1:N',
    });
  else if (scale.basis === 'flag')
    out.push({
      check: 'scale',
      result: 'pass',
      detail: `1:${scale.ratio} as given; the sheet has no scale bar to check it against`,
    });
  else if (!written)
    out.push({
      check: 'scale',
      result: 'pass',
      detail: `1:${scale.ratio} as the sheet states it, taken as true: the sheet has no scale bar and no written dimension to check it against, so the ${measured} rest on the stated ratio. Give them on that basis; nothing more on this sheet can check it`,
    });
  else
    out.push({
      check: 'scale',
      result: 'unchecked',
      detail: `1:${scale.ratio} as the sheet states it; no scale bar found to check it against. A count does not need it; for a length, check one written dimension`,
      next: 'Run `drawing-axi labels <file.pdf> --each` for a written dimension, and measure its span with `drawing-axi runs`',
    });
  if (scale.conflict && apart) {
    const said = (list: ViewApart[], done: string) =>
      list.length
        ? `the ${[...new Set(list.map(viewName))].join(', ')} ${list.length === 1 ? 'is' : 'are'} measured at ${list.length === 1 ? 'its' : 'their'} own scale and ${done}`
        : null;
    out.push({
      check: 'one scale',
      result: 'pass',
      detail: `${scale.conflict}: ${[
        said(
          apart.filter((v) => v.detail),
          'left out of the lengths, symbol counts and areas',
        ),
        said(
          apart.filter((v) => !v.detail),
          'added to the total',
        ),
      ]
        .filter(Boolean)
        .join('; ')}`,
    });
  } else if (scale.conflict)
    out.push({
      check: 'one scale',
      result: 'fail',
      detail: scale.conflict,
      next: 'Run `drawing-axi measure <file.pdf> --layer <layer> --region <view box> --scale 1:N` for one view, or use --exclude to leave out the detail',
    });
  if (coverM < MIN_COVER_M)
    out.push({
      check: 'sheet size',
      result: 'fail',
      detail: `at 1:${scale.ratio} the sheet covers only ${round(coverM, 1)} m across: the scale is likely wrong`,
      next: 'Pass the title block’s --scale 1:N',
    });
  return out;
}

/** Whether the written room areas match the rooms `area` measured. */
function roomAreasCheck(areaDoc: Json | null): Check[] {
  const stated = rows(areaDoc, 'rooms');
  if (!stated.length) return [];
  const matched = num(areaDoc?.rooms_matched);
  return [
    matched >= Math.min(3, stated.length)
      ? {
          check: 'room areas',
          result: 'pass',
          detail: `${matched} of ${stated.length} written room areas match the measured rooms`,
        }
      : {
          check: 'room areas',
          result: 'fail',
          detail: `only ${matched} of ${stated.length} written room areas match the measured rooms; this bears on floor areas, not on lengths or counts`,
          next: 'Run `drawing-axi area <file.pdf> --out area.png` and check the outline and the scale',
        },
  ];
}

/** A sheet with no stroked line, and what its filled shapes hold. */
interface Filled {
  scale: Scale | null;
  knockouts: ReturnType<typeof knockoutRows>;
  bands: ReturnType<typeof wallBandRows>;
}

/**
 * The walls of a sheet drawn only with filled shapes, or null when the sheet
 * strokes a line, is mostly picture, or fills nothing but pale tints. Walls
 * are told only at a scale. A sheet with a small picture and no wall is left
 * to read as a picture page.
 */
function filledSheet(
  readScale: () => Scale,
  sheet: Sheet,
  excluded: Box[],
): Filled | null {
  if (sheet.strokes.length || sheet.pictureShare >= PICTURED) return null;
  if (!sheet.fills.some((f) => !isPale(f.color))) return null;
  let scale: Scale | null = null;
  try {
    scale = readScale();
  } catch (error) {
    if (!(error instanceof AxiError) || error.code !== 'scale_unknown')
      throw error;
  }
  if (!scale) return { scale, knockouts: [], bands: [] };
  const knockouts = knockoutRows(
    sheet,
    knockoutsOf(sheet, scale.ptPerM, { region: null, exclude: excluded }),
    scale.ptPerM,
  );
  const bands = wallBandRows(sheet, scale.ptPerM);
  if (sheet.images && !knockouts.length && !bands.length) return null;
  return { scale, knockouts, bands };
}

const NO_SCALE_CHECK: Check = {
  check: 'scale',
  result: 'fail',
  detail: 'the sheet states no scale, so nothing is measured',
  next: 'Ask for the scale, then run `drawing-axi summary <file.pdf> --scale 1:N`',
};

/**
 * The check for a sheet with no scale. A title block that gives the scale
 * as indicated leaves it to the views: a detail of the same floor that
 * states one gives it through `overlap`.
 */
const noScaleCheck = (sheet: Sheet): Check =>
  !readableText(sheet)
    ? {
        ...NO_SCALE_CHECK,
        detail: `no readable scale text: ${NO_TEXT}, so nothing is measured`,
        next: 'Read the scale from the title block on `drawing-axi render <file.pdf>`, then run `drawing-axi summary <file.pdf> --scale 1:N`',
      }
    : asIndicated(sheet)
      ? {
          ...NO_SCALE_CHECK,
          detail:
            'the sheet states no scale, and its title block gives it as indicated, so nothing is measured',
          next: 'Run `drawing-axi overlap <file.pdf> <detail.pdf>` with a detail of the same floor to read the scale from where the detail fits, then run `drawing-axi summary <file.pdf> --scale 1:N`',
        }
      : NO_SCALE_CHECK;

/** The scale checks, with next steps that need no stroked line. */
function filledScaleChecks(
  scale: Scale,
  coverM: number,
  written: boolean,
): Check[] {
  return scaleChecks(scale, coverM, null, written, 'floor areas').map((c) => {
    if (c.check === 'one scale')
      return {
        ...c,
        next: 'Run `drawing-axi area <file.pdf> --region <view box> --scale 1:N` for each view',
      };
    if (c.check === 'scale' && c.result === 'unchecked')
      return {
        ...c,
        detail: `1:${scale.ratio} as the sheet states it; no scale bar found to check it against. For a floor area, check one written dimension`,
        next: 'Run `drawing-axi render <file.pdf> --out <file.png>` and check one written dimension against the drawing',
      };
    return c;
  });
}

/**
 * The summary of a sheet drawn only with filled shapes: the walls read from
 * them and the floor `area` closes with those. It keeps the fields of a page
 * with no lines and adds to them.
 */
async function filledSummary(
  input: CommandInput,
  sheet: Sheet,
  name: string,
  sheetKey: string,
  { scale, knockouts, bands }: Filled,
  readArea: () => Promise<Json | null>,
  gaps: string[],
  picture: () => Promise<Json | null>,
): Promise<string> {
  const full = input.values.full === true;
  const excluded = excludedOf(input.values);
  const walls = [
    [knockouts.reduce((n, k) => n + k.walls, 0), 'knock-out wall'] as const,
    [bands.reduce((n, b) => n + b.bands, 0), 'filled wall band'] as const,
  ]
    .filter(([n]) => n > 0)
    .map(([n, what]) => plural(n, what))
    .join(' and ');
  const read = walls ? await readArea() : null;
  const areaDoc = typeof read?.gross_m2 === 'number' ? read : null;
  const spaces = rows(areaDoc, 'spaces');
  const others = rows(areaDoc, 'others');
  const style = (knockouts[0] ?? bands[0])?.style;
  const lines: Check = !scale
    ? {
        check: 'lines',
        result: 'fail',
        detail:
          'no stroked lines: the sheet is drawn with filled shapes, and without a scale no wall can be told among them',
      }
    : !walls
      ? {
          check: 'lines',
          result: 'fail',
          detail:
            'no stroked lines, and no filled shape reads as a wall: no length or floor area is measured',
          next: 'Run `drawing-axi render <file.pdf> --out <file.png>` to see the sheet, and read sizes and values off it as stated',
        }
      : areaDoc
        ? {
            check: 'lines',
            result: 'look',
            detail: `no stroked lines: the sheet is drawn with filled shapes. \`area\` reads ${walls} for the floor; no pipe length is measured`,
            next: 'Run `drawing-axi area <file.pdf> --out area.png` to see the outline over the walls',
          }
        : {
            check: 'lines',
            result: 'fail',
            detail: `no stroked lines: ${walls} read, but \`area\` ${gaps.length ? 'could not measure them (see not_read)' : 'closes no floor outline from them'}; no length or floor area is measured`,
            next: `Run \`drawing-axi area <file.pdf> --layer '${style}'\` with a wider --opening or a --region round one building`,
          };
  const checks: Check[] = [
    lines,
    ...(scale
      ? filledScaleChecks(
          scale,
          sheet.width / scale.ptPerM,
          dimensionWritten(sheet),
        )
      : [noScaleCheck(sheet)]),
    ...roomAreasCheck(areaDoc),
  ];
  const shown = await picture();
  const passed = checks.filter((c) => c.result === 'pass').length;
  const found = !scale
    ? 'drawn with filled shapes: no wall can be told without a scale'
    : !walls
      ? 'drawn with filled shapes: none reads as a wall'
      : `walls drawn as filled shapes: ${walls}; ${
          areaDoc
            ? `area measures gross ${round(num(areaDoc.gross_m2), 1)} m²${spaces.length ? `, ${plural(spaces.length, 'room')}` : ''}`
            : gaps.length
              ? 'area could not measure them'
              : 'area closes no floor outline from them'
        }`;
  const head = `${scale ? `1:${scale.ratio}` : 'no scale'}; no stroked lines, ${found}; checks: ${passed} pass, ${checks.length - passed} open`;
  const roomRows: Row[] = spaces.map((s) => ({
    room: text(s.room),
    area_m2: num(s.area_m2),
    centre_m2: s.centre_m2 ?? '-',
  }));
  const areaText = areaDoc
    ? `gross ${num(areaDoc.gross_m2)} m², net ${num(areaDoc.net_m2)} m²; walls ${text(areaDoc.walls)}${
        others.length
          ? `; the largest outline only: ${plural(others.length, 'other closed shape')} of these lines, ${round(
              others.reduce((t, o) => t + num(o.area_m2), 0),
              1,
            )} m² in all, not in it`
          : ''
      }`
    : null;
  const page = `${sheet.page} of ${sheet.pages}`;
  const xlsxFlag = str(input.values, 'xlsx');
  const written =
    xlsxFlag === undefined
      ? {}
      : writeWorkbook(input, xlsxFlag, [
          ...(roomRows.length
            ? [tableOf('Rooms', ['room', 'area_m2', 'centre_m2'], roomRows)]
            : []),
          tableOf('Checks', CHECK_COLUMNS, checks as unknown as Row[]),
          tableOf(
            'Drawing',
            ['item', 'value'],
            [
              { item: 'file', value: name },
              { item: 'page', value: page },
              { item: 'scale', value: scale ? scaleLine(scale) : 'not stated' },
              { item: 'sheet', value: sheetSize(sheet) },
              ...(walls ? [{ item: 'walls read', value: walls }] : []),
              ...(areaDoc
                ? [
                    { item: 'gross m²', value: num(areaDoc.gross_m2) },
                    { item: 'net m²', value: num(areaDoc.net_m2) },
                  ]
                : []),
            ],
          ),
        ]);
  const tail = {
    tiles: shown?.tiles ?? null,
    picture:
      str(input.values, 'out') === undefined
        ? null
        : resolvePath(input.io, str(input.values, 'out') as string),
    ...written,
  };
  const notRead = [...gaps, ...unreadText(sheet)];
  const saved = save(
    input.io,
    str(input.values, 'save'),
    seal({
      ...remembered(input),
      sheet_key: sheetKey,
      summary: head,
      file: name,
      page,
      sheet: sheetSize(sheet),
      scale: scale
        ? {
            ratio: scale.ratio,
            pt_per_m: round(scale.ptPerM, 3),
            basis: scale.basis,
            text: scaleLine(scale),
          }
        : null,
      ...(excluded.length
        ? { excluded: excluded.map((b) => [b.x0, b.y0, b.x1, b.y1]) }
        : {}),
      knockout_walls: knockouts,
      wall_bands: bands,
      rooms: spaces,
      room_names: roomLabels(sheet, spaces, excluded),
      area: areaDoc
        ? {
            gross_m2: areaDoc.gross_m2,
            net_m2: areaDoc.net_m2,
            walls: areaDoc.walls ?? null,
            voids: areaDoc.voids,
            recesses: areaDoc.recesses,
            others: areaDoc.others,
            rooms: areaDoc.rooms,
            rooms_matched: areaDoc.rooms_matched,
            warnings: areaDoc.warnings,
          }
        : null,
      checks,
      not_read: notRead,
      ...tail,
    }),
  );
  const help = [
    ...new Set([
      ...checks.flatMap((c) => (c.next ? [c.next] : [])),
      ...(others.length
        ? [
            'Run `drawing-axi area <file.pdf> --region <x0,y0,x1,y1>` round each other closed shape to measure it',
          ]
        : []),
    ]),
  ].slice(0, 4);
  const output = (shownRooms: number, whole: boolean) => {
    const record: Row = {
      summary: head,
      file: name,
      page,
      sheet: sheetSize(sheet),
      scale: scale ? scaleLine(scale) : 'not stated',
      excluded: excludedLine(excluded),
      knockout_walls: knockouts.length ? knockouts : null,
      wall_bands: bands.length ? bands : null,
      rooms: roomRows.length ? roomRows.slice(0, shownRooms) : null,
      rooms_more:
        roomRows.length > shownRooms
          ? `${roomRows.length - shownRooms} more rooms, use --save or --full`
          : null,
      area: areaText,
      area_warnings: rows(areaDoc, 'warnings').length
        ? areaDoc?.warnings
        : null,
      checks: checks.map(({ next: _n, ...c }) => c),
      not_read: notRead.length ? notRead : null,
      ...tail,
    };
    if (saved) record.saved = saved;
    return recordOutput(
      inUnits(input, record),
      whole,
      'drawing-axi summary <file.pdf> --save <file.json>',
      help,
    );
  };
  if (full) return output(roomRows.length, true);
  let shownRooms = Math.min(roomRows.length, ROOM_ROWS);
  while (shownRooms > 0 && output(shownRooms, true).length > OUTPUT_LIMIT)
    shownRooms--;
  return output(shownRooms, false);
}

/** How a line names a tag series with no letters of its own. */
const SERIES_NAMES: Record<string, string> = {
  '#': 'numbers',
  '#-#': 'numbers with a sub-number',
  letter: 'single letters',
};
/** The lines summary prints whole on top of its bound. */
const READ_OVER = [
  'storeys',
  'legend_placed',
  'tags_not_in_legend',
  'tags_unchecked',
];
/** The most tag series a line names; --save holds them all. */
const SERIES_SHOWN = 6;

/**
 * The storeys line: the storeys the sheet names, as ranges, where and how
 * they were read, the use words printed beside the level list's entries,
 * and the listed storeys this sheet covers (by its title or --sheet-floors)
 * beside those it leaves to other sheets; or, when --storey-box named a
 * box, that none is there. A sheet that names none says nothing.
 */
function storeysText(
  groups: StoreyGroup[],
  boxGiven: boolean,
  own: SheetFloors | null = null,
): string | null {
  if (!groups.length)
    return boxGiven
      ? 'no storeys in the --storey-box box: no column of at least 3 storey labels (a number, with an optional prefix such as B or L and a suffix letter) and no storey label with an elevation beside it stands there. Give a box round the storey labels'
      : null;
  const all = groups.flatMap((g) => g.storeys);
  const elevations = all
    .map((l) => l.elevation)
    .filter((e): e is number => e !== null);
  const how = (g: StoreyGroup) =>
    g.how === 'box given'
      ? 'in the --storey-box box'
      : g.how === 'elevations'
        ? 'each with an elevation beside it'
        : 'a level list, by its storey words';
  const where =
    groups
      .slice(0, 3)
      .map((g) => `${g.box.join(',')} (${how(g)})`)
      .join('; ') +
    (groups.length > 3 ? `; ${groups.length - 3} more places, in --save` : '');
  const uses = storeyUses(groups);
  return `${storeyRanges(all).join(', ')}: ${plural(all.length, 'storey')} at ${where}; ${elevations.length ? `${plural(elevations.length, 'elevation')}, ${Math.min(...elevations)} to ${Math.max(...elevations)} m` : 'no elevation written beside them'}${uses ? `; beside the entries: ${uses}` : ''}; ${ownFloorsText(groups, own)}`;
}

/**
 * The listed storeys this sheet covers and those it leaves to other sheets:
 * "this sheet: 03-07 (its title: ...); listed elsewhere: 00-02, 08-20".
 */
function ownFloorsText(groups: StoreyGroup[], own: SheetFloors | null): string {
  if (!own)
    return 'this sheet: no title names its floors, so the listed floors on other sheets are not told apart. Give them with --sheet-floors <floors>, such as 03-07';
  const { here, elsewhere } = splitListed(groups, own.ids);
  const from =
    own.how === 'given'
      ? 'given with --sheet-floors'
      : `its title: ${own.text}`;
  if (!here.length)
    return `this sheet: ${own.text} (${from}), none of them on the list; listed elsewhere: all of them. ${UNITS_EN}`;
  return `this sheet: ${here.join(', ')} (${from}); listed elsewhere: ${elsewhere.length ? `${elsewhere.join(', ')}. ${UNITS_EN}` : 'none'}`;
}

function remembered(input: CommandInput) {
  return input.values.remember ? replayOf('summary', input.values) : {};
}

export async function summary(input: CommandInput): Promise<string> {
  if (input.values.remember && !input.values.save)
    throw usage('--remember needs --save.');
  bands(input.values);
  const asideOptions = asideSettings(input.values);
  const full = input.values.full === true;
  const outFlag = str(input.values, 'out');
  if (outFlag !== undefined && !/\.(png|svg)$/i.test(outFlag))
    throw usage('--out must end in .png or .svg.');
  const xlsxFlag = str(input.values, 'xlsx');
  if (xlsxFlag !== undefined && !/\.xlsx$/i.test(xlsxFlag))
    throw usage('--xlsx must end in .xlsx.');
  const force = input.values.force === true;
  unitsOf(input.values.units);
  for (const [flag, path] of [
    ['--out', outFlag],
    ['--xlsx', xlsxFlag],
  ] as const)
    if (path !== undefined && !force && existsSync(resolvePath(input.io, path)))
      throw new AxiError(
        'exists',
        `A file is already at the ${flag} path. Choose another name, or add --force to replace it.`,
      );
  // Boxes left out, such as a key plan or a title block: every length,
  // symbol and area is read outside them, as measure --exclude reads it. The
  // legend is still read wherever it lies.
  const excluded = excludedOf(input.values);
  const excludeFlags = excluded.map(boxText);
  // The box round the legend, when the caller points at it: its rows are
  // read as drawn, as `legend --region` reads them, and need no score.
  const legendFlag = str(input.values, 'legend');
  const legendGiven =
    legendFlag === undefined ? null : boxText(parseBox(legendFlag, 'legend'));
  const repeatReach = positiveNumber(input.values, 'repeat-reach', 5, 100);
  const repeatTolerance = positiveNumber(
    input.values,
    'repeat-tolerance',
    0.5,
    100,
  );
  // The main view as the caller gives it: the override for reading it from
  // the frame, and the way to confirm a part outside it is drawing.
  const viewFlag = str(input.values, 'main-view');
  const viewGiven =
    viewFlag === undefined ? null : parseBox(viewFlag, 'main-view');
  // The symbol key's box, for a key the column rule does not find.
  const emptiesGiven = list(input.values, 'empties').map((e) => e.trim());
  const partFlag = str(input.values, 'part-mm');
  const partMm = partFlag === undefined ? PART_MM : Number(partFlag);
  if (!Number.isFinite(partMm) || partMm <= 0)
    throw usage(
      `--part-mm takes a size in mm on paper, above 0: a box at least that wide both ways is a part of the plan, default ${PART_MM}`,
    );
  const styleFlag = str(input.values, 'legend-style-m');
  const legendStyleM =
    styleFlag === undefined ? LEGEND_STYLE_M : Number(styleFlag);
  if (
    !Number.isFinite(legendStyleM) ||
    legendStyleM <= 0 ||
    legendStyleM > LEGEND_STYLE_M
  )
    throw usage(
      `--legend-style-m takes metres above 0 and at most ${LEGEND_STYLE_M}, the default: runs in a system's own legend style at or above this length are protected`,
    );
  const cutFlag = str(input.values, 'cut-share');
  const cutShare = cutFlag === undefined ? CUT_SHARE : Number(cutFlag);
  if (!Number.isFinite(cutShare) || cutShare < 1 || cutShare > 100)
    throw usage(
      `--cut-share takes a percent from 1 to 100: boxes inside the main view may leave out less than that share of the drawn length when cutting a labelled system, default ${CUT_SHARE}`,
    );
  const keyFlag = str(input.values, 'key');
  const keyGiven = keyFlag === undefined ? null : parseBox(keyFlag, 'key');
  // A box to read storeys in, such as a level list the defaults miss.
  const storeyFlag = str(input.values, 'storey-box');
  const storeyBox =
    storeyFlag === undefined ? null : parseBox(storeyFlag, 'storey-box');
  // The floors this sheet covers, for a sheet whose title names none.
  const sheetFloorsFlag = str(input.values, 'sheet-floors');
  let sheetFloorsGiven: SheetFloors | null = null;
  if (sheetFloorsFlag !== undefined) {
    const ids = [...storeysOfKey(sheetFloorsFlag)];
    if (!ids.length || sheetFloorsFlag.length > 200)
      throw usage(
        '--sheet-floors takes the floors this sheet covers, as numbers or ranges such as 03-07 or B1-B2, B3: the storeys line then splits the level list into them and the floors listed elsewhere.',
      );
    sheetFloorsGiven = { ids, text: sheetFloorsFlag.trim(), how: 'given' };
  }
  // A legend on another sheet is read first, so the plan read after it stays
  // the sheet in memory for every command below.
  const legendFrom = legendFromFlag(input);
  let legendSheet: LegendSheet | null = null;
  if (legendFrom)
    try {
      legendSheet = readLegendSheet(input, legendFrom);
    } catch (error) {
      legendFromError(error, legendFrom.file);
    }
  const sourcePage = openSheet(input);
  let pipePage = sourcePage;
  const { sheet, name, sheetKey } = sourcePage;
  // Systems the caller names: by --system, and the rows of the legend on
  // another sheet that match a plan layer. A --system wins where both take
  // one line.
  const flagged = systemFlags(input, sheet);
  const fromSheet = legendSheet ? matchLegendSheet(legendSheet, sheet) : null;
  const overlapsFlag = (picks: NamedSystem['picks']) =>
    picks.some((a) =>
      flagged.some((f) => f.picks.some((b) => picksOverlap(a, b))),
    );
  const fromSheetKept = (fromSheet?.systems ?? []).filter(
    (s) => !overlapsFlag(s.picks),
  );
  const fromSheetTaken = (fromSheet?.systems ?? []).filter((s) =>
    overlapsFlag(s.picks),
  );
  const namedSystems: NamedSystem[] = [...flagged, ...fromSheetKept];
  const anyNamed = namedSystems.length > 0 || legendSheet !== null;
  // A layer and colour the caller's systems take, as a pick.
  const colourPick = (layer: string, color: string) => ({
    layer:
      layer === NO_LAYER ? -1 : sheet.layers.findIndex((l) => l.name === layer),
    name: layer,
    color: Number.parseInt(color.slice(1), 16),
    width: null,
    dash: null,
  });
  const takenByNamed = (layer: string, color: string): boolean =>
    namedSystems.some((n) =>
      n.picks.some((b) => picksOverlap(colourPick(layer, color), b)),
    );
  const file = input.positionals[0] as string;
  const kept = new Map<string, unknown>();
  const io = { ...input.io, kept };
  const shared: Values = {};
  for (const key of ['page', 'scale', 'pt-per-m'])
    if (input.values[key] !== undefined) shared[key] = input.values[key];
  // A size written alone sizes a run when it lies on that run and on no
  // other (basis plain). measure leaves it out unless --plain is given.
  const sizing: Values = { 'plain-one': true };
  reachOptions(input.values, true);
  for (const key of [
    'size-same',
    'size-margin',
    'bend-angle',
    'chamber-width',
    ...reachFlags,
  ])
    if (input.values[key] !== undefined) sizing[key] = input.values[key];
  const cache = SheetCache.open(io.env);
  const deadline = deadlineOf(io);
  const readScale = () =>
    scaleOf(shared, sheet, cache?.step<Scale>(sheetKey, 'scale', shared));
  // Each reading command runs on the page already read, and its --save
  // record is kept in memory. A command that cannot answer leaves a gap.
  const gaps: string[] = [];
  const countedLayers = new Set<number>();
  const contested = new Set<Label>();
  const geometry: RepeatRun[] = [];
  const run = async (
    command: (i: CommandInput) => string | Promise<string>,
    values: Values,
    key: string,
    countLayers = false,
  ): Promise<Json | null> => {
    const args = { ...shared, ...values };
    // Area saves include the file name. Only the nested command's inputs
    // count here, so a new system or key does not invalidate its floor.
    const step =
      command === area
        ? cache?.step<Json>(sheetKey, 'area', { ...args, file: name })
        : undefined;
    const inTime = () =>
      deadline === undefined || io.now().getTime() <= deadline;
    const cached = step && inTime() ? step.get() : null;
    if (cached) return cached;
    try {
      const nested = {
        values: { ...args, save: key },
        positionals: [file],
        tokens: [],
        io,
      };
      // Use the exact page whose bytes supplied the step key, even if
      // another process replaces the PDF while this summary is running.
      if (command === area && inTime()) area(nested, sourcePage);
      else if (command === measure)
        measure(nested, pipePage, sheet, {
          ...(countLayers && skipped.length ? { countedLayers } : {}),
          ...(countLayers ? { contested } : {}),
          ...(key === 'measure' ? { geometry } : {}),
        });
      else if (command === layers) layers(nested, pipePage, sheet, contested);
      else await command(nested);
    } catch (error) {
      if (
        !(error instanceof AxiError) ||
        error.code === 'timed_out' ||
        (command === measure && error.code === 'too_large') ||
        (error.code === 'usage' &&
          command === measure &&
          /^--(?:size-|bend-angle|chamber-width)/.test(error.message))
      )
        throw error;
      gaps.push(`${key}: ${error.message}`);
      return null;
    }
    const record = (kept.get(key) as Json | undefined) ?? null;
    // A deadline can interrupt the search for wall candidates.
    if (step && record && inTime()) step.put(record);
    return record;
  };
  const picture = async (values: Values): Promise<Json | null> => {
    if (outFlag === undefined) return null;
    const shown = await renderCommand({
      values: { page: shared.page, out: outFlag, force: true, ...values },
      positionals: [file],
      tokens: [],
      io,
    });
    return decode(shown) as Json;
  };

  const filled = filledSheet(readScale, sheet, excluded);
  if (filled)
    return filledSummary(
      input,
      sheet,
      name,
      sheetKey,
      filled,
      () => run(area, { exclude: excludeFlags }, 'area'),
      gaps,
      () => picture({}),
    );

  const checks: Check[] = [];
  const pictured =
    sheet.pictureShare >= PICTURED || (!sheet.strokes.length && sheet.images);
  if (pictured || !sheet.strokes.length) {
    const shown = await picture({});
    checks.push({
      check: 'lines',
      result: 'fail',
      detail: pictured
        ? `pictures cover ${percent(sheet.pictureShare)} of the page: it is a picture, and nothing drawn in it is measured`
        : 'the page holds no lines',
      next: 'Run `drawing-axi render <file.pdf> --region <tile> --zoom <n> --out tile.png` for each tile, and read sizes and values off the pictures as stated',
    });
    const record: Row = {
      summary: pictured
        ? 'a picture, not lines: read it off renders'
        : 'no lines on this page',
      file: name,
      page: `${sheet.page} of ${sheet.pages}`,
      sheet: sheetSize(sheet),
      checks: checks.map(({ next: _n, ...c }) => c),
      tiles: shown?.tiles ?? null,
      picture: outFlag === undefined ? null : resolvePath(input.io, outFlag),
    };
    if (xlsxFlag !== undefined)
      Object.assign(
        record,
        writeWorkbook(input, xlsxFlag, [
          tableOf('Checks', CHECK_COLUMNS, checks as unknown as Row[]),
          tableOf(
            'Drawing',
            ['item', 'value'],
            [
              { item: 'file', value: name },
              { item: 'page', value: `${sheet.page} of ${sheet.pages}` },
              { item: 'sheet', value: sheetSize(sheet) },
            ],
          ),
        ]),
      );
    const saved = save(
      input.io,
      str(input.values, 'save'),
      seal({ ...remembered(input), sheet_key: sheetKey, ...record }),
    );
    if (saved) record.saved = saved;
    return recordOutput(
      inUnits(input, record),
      full,
      'drawing-axi render <file.pdf>',
      [...new Set(checks.flatMap((c) => (c.next ? [c.next] : [])))],
    );
  }

  let scale: Scale | null = null;
  try {
    scale = readScale();
  } catch (error) {
    if (!(error instanceof AxiError) || error.code !== 'scale_unknown')
      throw error;
    checks.push(noScaleCheck(sheet));
  }
  const coverM = scale ? sheet.width / scale.ptPerM : 0;
  // A view captioned at its own ratio is measured at that ratio. A detail
  // repeats part of the plan, so nothing in it counts towards the sheet's
  // totals; a second plan is added to them. When those views account for
  // every other ratio the sheet states, no length needs a warning.
  // A scale the caller gives is the plan's: the views at their own ratios
  // are still told apart, so a detail is not folded back into the plan.
  const views = scale ? viewsApart(sheet, scale.ratio) : [];
  const told =
    views.length > 0 &&
    !!scale?.stated.every(
      (n) => n === scale.ratio || views.some((v) => v.ratio === n),
    );
  // A view whose middle lies in a box left out, such as a key plan, is not
  // read: its ratio is still accounted for.
  const apart = views.filter(
    (v) =>
      !excluded.some((b) =>
        inBox(b, (v.box.x0 + v.box.x1) / 2, (v.box.y0 + v.box.y1) / 2),
      ),
  );
  const viewBoxes = apart.map((v) => boxFlag(v.box));
  if (scale)
    checks.push(
      ...scaleChecks(
        scale,
        coverM,
        told ? apart : null,
        dimensionWritten(sheet),
      ),
    );

  // The legend, and every colour that carries runs. A legend found over the
  // whole sheet that its score does not confirm makes no system: its lines
  // are listed as candidates, and their colours are measured as unassigned.
  const legendDoc = await run(
    legend,
    legendGiven ? { region: legendGiven } : {},
    'legend',
  );
  const doubtful = legendDoc?.confirmed === false;
  const foundRows = rows(legendDoc, 'legend');
  const legendRows = doubtful ? [] : foundRows;
  const candidateRows = doubtful ? foundRows : [];
  const legendBox = doubtful ? null : boxOf(legendDoc?.box);
  // Rows of the sheet's legend the --legend box leaves out: their pipe is
  // still pipe. It is listed under unassigned, a black or short one too, and
  // a check names the row. Their samples are no pipe, as the legend's are not.
  const cutRows: LegendEntry[] = legendGiven
    ? legendRowsLeftOut(
        { values: shared, positionals: [file], tokens: [], io },
        sheet,
        legendGiven,
      )
    : [];
  const entrySelector = (e: LegendEntry): string =>
    `${sheet.layers[e.layer]?.name ?? NO_LAYER}@${colorHex(e.color)}`;
  // A named system can take a cut row's colour even if it is measured on
  // another layer. Keep those captions for a bill assessing an exclusion.
  const namedCutRows = cutRows
    .filter((e) =>
      flagged.some((f) =>
        f.picks.some(
          (p) =>
            p.color === e.color || (p.color === null && p.layer === e.layer),
        ),
      ),
    )
    .map((e) => ({
      text: e.text,
      selector: entrySelector(e),
      ...(e.scopeCaption ? { scope_caption: e.scopeCaption } : {}),
    }));
  // Every box a legend row stands in, left out of each measure. A cut row
  // in a box of the caller's is out already.
  const cutRowBoxes = cutRows
    .filter(
      (e) =>
        !excluded.some((b) => inBox(b, e.x0, e.y0) && inBox(b, e.x1, e.y1)),
    )
    .map(boxFlag);
  const legendBoxes = [
    ...(legendBox ? [legendBox.join(',')] : []),
    ...cutRowBoxes,
  ];
  // Preserve the source page (and its cache) for scale, legend, tags,
  // area and symbols. Every length pass reads the same filtered strokes.
  const legendAreas = legendBoxes.map((box) => parseBox(box, 'legend'));
  const noteFrames = scale
    ? readNoteFrames(
        input,
        sheet,
        scale,
        apart,
        [...excluded, ...legendAreas],
        asideOptions.notelines,
        namedSystems,
        [
          ...(legendSheet?.rows ?? []).map((r) => ({
            color: colorHex(r.color),
            text: r.caption,
          })),
          ...legendRows.map((r) => ({
            color: text(r.color),
            text: text(r.text),
          })),
          ...cutRows.map((r) => ({ color: colorHex(r.color), text: r.text })),
        ],
      )
    : null;
  if (noteFrames?.removed.size)
    pipePage = { ...sourcePage, sheet: noteFrames.pipes };
  const itemFields: Json = {};
  let unnamedInk = new Set<Stroke>();
  const listed = framesListed(input.values);
  let skipped: ReturnType<typeof readItems>['skipped'] = [];
  if (scale && !input.values['no-items']) {
    const result = readItems(
      input,
      pipePage.sheet,
      scale,
      excluded,
      apart,
      legendAreas,
      noteFrames?.keep,
    );
    const { items, unnamed, pipes, nested } = result;
    skipped = result.skipped;
    unnamedInk = result.unnamedInk;
    if (items.length) itemFields.items = items;
    if (unnamed.length) itemFields.framed_unnamed = unnamed;
    if (
      items.some((r) => r.inner_length_m !== undefined) ||
      unnamed.some((r) => r.inner_length_m !== undefined) ||
      skipped.some((k) => 'inner_length_m' in k.row) ||
      input.values['item-nested']
    )
      itemFields.item_nested = nested;
    if (items.length || unnamed.length || skipped.length) {
      const pieces = skipped.reduce((n, k) => n + k.row.count, 0);
      checks.push({
        check: 'framed items',
        result: unnamed.length || skipped.length ? 'look' : 'pass',
        detail:
          `${items.length} named kinds, ${unnamed.length} unnamed. Counted apart from pipe lengths.` +
          (skipped.length
            ? ` Skipped ${plural(skipped.length, 'kind')} (${plural(pieces, 'piece')}).`
            : ''),
        ...(skipped.length
          ? {
              next: "Run `drawing-axi render <file.pdf> --region <box round first_at> --out frame.png` for each framed_skipped kind, then rerun `drawing-axi summary <file.pdf> --item '<selector>=<caption>'` for confirmed pieces",
            }
          : {}),
      });
    }
    if (pipes !== sheet) pipePage = { ...sourcePage, sheet: pipes };
  }
  const setAside: AsideRow[] = [...(noteFrames?.apart ?? [])];
  if (scale && !input.values['keep-drawn-text']) {
    const protectedSelectors = new Set([
      ...legendRows.map((r) => `${text(r.layer)}@${text(r.color)}`),
      ...cutRows.map(entrySelector),
    ]);
    const area = {
      region: null,
      exclude: [...excluded, ...legendBoxes.map((b) => parseBox(b, 'legend'))],
    };
    const key = (s: Stroke) =>
      `${sheet.layers[s.layer]?.name ?? NO_LAYER}@${colorHex(s.color)}`;
    const sourceScale = scale.ptPerM;
    const result = annotations(
      pipePage.sheet,
      asideOptions,
      (x, y) => {
        const view = apart.find((v) => inBox(v.box, x, y));
        return view ? nominalPtPerM(view.ratio) : sourceScale;
      },
      (s) => {
        if (
          noteFrames?.keep.has(s) ||
          sheet.layers[s.layer]?.name.includes('|')
        )
          return null;
        const p = s.pts;
        return inArea(
          area,
          ((p[0] as number) + (p[2] as number)) / 2,
          ((p[1] as number) + (p[3] as number)) / 2,
        )
          ? key(s)
          : null;
      },
      (s) =>
        protectedSelectors.has(key(s)) ||
        namedSystems.some((n) => n.picks.some((p) => takes(p, s))),
    );
    if (result.removed.size) {
      pipePage = {
        ...sourcePage,
        sheet: {
          ...sheet,
          strokes: pipePage.sheet.strokes.filter((s) => !result.removed.has(s)),
        },
      };
      setAside.push(...result.apart);
    }
    for (const r of result.kept)
      checks.push({
        check: 'annotation in system',
        result: 'look',
        detail: `${r.selector} has ${r.length_m} m of ${r.kind} strokes. They stay in the system.`,
      });
  }
  const annotationFields = setAside.length ? { set_aside: setAside } : {};
  // Layers of referenced files, whose names hold a bar, are the background
  // drawn by others: walls, furniture and their marks.
  const layerDoc = await run(
    layers,
    { split: true, own: true, exclude: excludeFlags },
    'layers',
  );
  const hasBands =
    bandsOf(clipStrokes(sheet.strokes, { region: null, exclude: excluded }))
      .length > 0;
  const fill = () => run(layers, { by: 'fill', exclude: excludeFlags }, 'fill');
  let fillDoc = hasBands ? await fill() : null;

  // The systems: each legend line in its colour, then each other colour.
  const taken = new Set<string>();
  const runM = new Map<string, number>();
  for (const r of rows(layerDoc, 'layers'))
    runM.set(`${text(r.layer)}@${text(r.color)}`, num(r.run_m));
  const bySelector = new Map<
    string,
    {
      names: string[];
      inLegend: boolean;
      styleRemainder?: true;
      basis?: NamedSystem['basis'];
      layer?: string;
    }
  >();
  for (const n of namedSystems) {
    const had = bySelector.get(n.spec);
    if (had) had.names.push(n.name);
    else
      bySelector.set(n.spec, {
        names: [n.name],
        inLegend: true,
        basis: n.basis,
      });
  }
  // A legend line of this sheet whose line a named system takes is left to
  // that system.
  const legendTaken: string[] = [];
  for (const r of legendRows) {
    const selector = `${text(r.layer)}@${text(r.color)}`;
    if (anyNamed && takenByNamed(text(r.layer), text(r.color))) {
      legendTaken.push(`${captionName(text(r.text))} (${selector})`);
      continue;
    }
    const had = bySelector.get(selector);
    if (had) had.names.push(text(r.text));
    else bySelector.set(selector, { names: [text(r.text)], inLegend: true });
  }
  const unlisted: Row[] = [];
  const greyLayers: Json[] = [];
  // A candidate's colour is measured even in grey or black, and is listed
  // as unassigned: whoever reads the summary sees what the doubtful legend
  // would have made a system.
  for (const r of candidateRows) {
    const selector = `${text(r.layer)}@${text(r.color)}`;
    if (anyNamed && takenByNamed(text(r.layer), text(r.color))) continue;
    if (!bySelector.has(selector))
      bySelector.set(selector, { names: [text(r.color)], inLegend: false });
  }
  // A band pipe in a colour a swatch legend names is that system, on
  // whatever layer it lies, as `measure --bands` and `layers --by fill` read it.
  const swatchName = (selector: string): string | null => {
    if (doubtful) return null;
    const bands = rows(fillDoc, 'layers').filter(
      (r) =>
        text(r.layer).startsWith(`${selector} `) &&
        text(r.legend) &&
        text(r.legend) !== NOT_IN_LEGEND,
    );
    const metres = bands.reduce((t, r) => t + num(r.run_m), 0);
    return bands.length && metres * 2 >= (runM.get(selector) ?? 0)
      ? text(bands[0]?.legend)
      : null;
  };
  // Longest runs first, so the colours one measure has no room for are the
  // shortest.
  const byRun = [...rows(layerDoc, 'layers')].sort(
    (a, b) => num(b.run_m) - num(a.run_m),
  );
  for (const r of byRun) {
    const color = text(r.color);
    const selector = `${text(r.layer)}@${color}`;
    if (bySelector.has(selector) || num(r.run_m) < MIN_SYSTEM_M) continue;
    if (anyNamed && takenByNamed(text(r.layer), color)) continue;
    const value = Number.parseInt(color.slice(1), 16);
    const r8 = (value >> 16) & 255;
    const g8 = (value >> 8) & 255;
    const b8 = value & 255;
    // Greys and black are walls, grids and text; pale tints are background.
    // A grey or black layer of the sheet's own may still be a pipe the
    // legend leaves out: it is weighed below.
    if (Math.max(r8, g8, b8) - Math.min(r8, g8, b8) <= 6) {
      if (text(r.layer) !== NO_LAYER && Math.min(r8, g8, b8) < 0xd8)
        greyLayers.push(r);
      continue;
    }
    if (Math.min(r8, g8, b8) >= 0xd8) continue;
    const swatch = swatchName(selector);
    if (swatch) {
      // On a named layer the system says which, as `measure --bands` names it.
      const layer = text(r.layer);
      bySelector.set(selector, {
        names: [layer === NO_LAYER ? swatch : `${layer}@${swatch}`],
        inLegend: true,
      });
      continue;
    }
    bySelector.set(selector, { names: [color], inLegend: false });
    unlisted.push({ colour: selector, run_m: num(r.run_m) });
  }
  // Grey and black layers no legend line names, listed under unassigned by
  // their layer: each drawn mostly in a pipe width, and each --list-layer
  // names.
  const layerRows = await pipeLayers(
    greyLayers,
    bySelector,
    list(input.values, 'list-layer'),
    () =>
      run(
        layers,
        { split: true, own: true, by: 'style', exclude: excludeFlags },
        'styles',
      ),
  );
  for (const { selector, layer, run_m } of layerRows.listed) {
    bySelector.set(selector, { names: [layer], inLegend: false, layer });
    unlisted.push({ colour: selector, run_m, layer: true });
  }
  if (layerRows.missing.length)
    checks.push({
      check: 'listed layers',
      result: 'look',
      detail: `--list-layer ${layerRows.missing.join(', ')} ${layerRows.missing.length === 1 ? 'names a layer' : 'name layers'} with no grey or black runs of ${MIN_SYSTEM_M} m or more outside a legend system on this sheet`,
      next: 'Run `drawing-axi layers <file.pdf> --own --split` for the layers this sheet draws',
    });
  // The pipe of a legend row the --legend box leaves out, where no system
  // takes its line: measured however short, in black or grey too. On a layer
  // of its own in black or grey it is filed by that layer, as above.
  const cutOpen = cutRows.filter((e) => {
    const selector = entrySelector(e);
    return (
      !bySelector.get(selector)?.inLegend &&
      !takenByNamed(
        selector.slice(0, selector.lastIndexOf('@')),
        colorHex(e.color),
      )
    );
  });
  const cutSelectors = new Set(cutOpen.map(entrySelector));
  // A line not listed above is listed only where the plan draws it: one drawn
  // in the legend or in the caller's boxes alone is no pipe of this summary.
  const cutArea = [...legendBoxes, ...excludeFlags, ...viewBoxes];
  const cutNew = [...cutSelectors].filter((c) => !bySelector.has(c));
  const cutDrawn = new Set<string>();
  for (let i = 0; scale && i < cutNew.length; i += MAX_GROUPS) {
    const part = cutNew.slice(i, i + MAX_GROUPS);
    const doc = await run(
      measure,
      { group: part.map((c, k) => `c${k}=${c}`), exclude: cutArea },
      'cut legend rows',
    );
    for (const g of rows(doc, 'groups'))
      if (num(g.length_m) > 0)
        cutDrawn.add(part[Number(text(g.group).slice(1))] as string);
  }
  // Band pipe whose colour the sheet's legend names is that system already,
  // box or none, where `measure --bands` makes a group of it: the groups it
  // makes beside the ones above say so. It has no room past MAX_GROUPS.
  if (
    hasBands &&
    !doubtful &&
    cutDrawn.size &&
    bySelector.size + cutDrawn.size <= MAX_GROUPS
  ) {
    const doc = await run(
      measure,
      {
        group: [...bySelector.keys()].map((c, k) => `c${k}=${c}`),
        bands: true,
        exclude: cutArea,
      },
      'cut legend bands',
    );
    const made = new Set(
      rows(doc, 'groups')
        .filter((g) => num(g.length_m) > 0)
        .map((g) => text(g.group)),
    );
    for (const r of rows(fillDoc, 'layers')) {
      const c = [...cutDrawn].find((d) => text(r.layer).startsWith(`${d} `));
      if (!c || !text(r.legend) || text(r.legend) === NOT_IN_LEGEND) continue;
      const at = c.lastIndexOf('@');
      const layer = c.slice(0, at);
      const name = bandGroupName(
        layer === NO_LAYER ? null : layer,
        text(r.legend),
      );
      if (made.has(name) || made.has(`${name} ${c.slice(at + 1)}`))
        cutDrawn.delete(c);
    }
  }
  for (const e of cutOpen) {
    const selector = entrySelector(e);
    if (bySelector.has(selector) || !cutDrawn.has(selector)) continue;
    const layer = sheet.layers[e.layer]?.name;
    const byLayer = layer !== undefined && isGrey(e.color);
    bySelector.set(selector, {
      names: [byLayer ? layer : colorHex(e.color)],
      inLegend: false,
      ...(byLayer ? { layer } : {}),
    });
    const run_m = runM.get(selector) ?? 0;
    if (run_m > 0)
      unlisted.push({
        colour: selector,
        run_m,
        ...(byLayer ? { layer: true } : {}),
      });
  }
  // A narrow named selector suppresses the whole legend colour. Measure
  // each style the named picks leave behind, without the legend samples.
  const namedPicks = namedSystems.flatMap((n) => n.picks);
  const narrow = namedPicks.filter((p) => p.width !== null || p.dash !== null);
  if (narrow.length && scale) {
    const narrowed = new Set<string>();
    const legendColours = new Set<number>();
    for (const row of legendRows) {
      const pick = colourPick(text(row.layer), text(row.color));
      legendColours.add(pick.color);
      if (narrow.some((p) => picksOverlap(p, pick)))
        narrowed.add(`${pick.layer}|${pick.color}`);
    }
    for (const e of cutRows) {
      legendColours.add(e.color);
      if (
        narrow.some(
          (p) =>
            p.layer === e.layer && (p.color === null || p.color === e.color),
        )
      )
        narrowed.add(`${e.layer}|${e.color}`);
    }
    for (const p of narrow)
      if (p.color !== null && legendColours.has(p.color))
        narrowed.add(`${p.layer}|${p.color}`);
    for (const { picks } of fromSheetKept)
      for (const p of picks)
        if (p.width !== null || p.dash !== null)
          narrowed.add(`${p.layer}|${p.color ?? '*'}`);
    if (narrowed.size) {
      const ink = clipStrokes(sheet.strokes, {
        region: null,
        exclude: [...legendBoxes, ...excludeFlags].map((box) =>
          parseBox(box, 'exclude'),
        ),
      });
      for (const stroke of ink) {
        if (
          !narrowed.has(`${stroke.layer}|${stroke.color}`) &&
          !narrowed.has(`${stroke.layer}|*`)
        )
          continue;
        if (namedPicks.some((p) => takes(p, stroke))) continue;
        const color = colorHex(stroke.color);
        const layer = sheet.layers[stroke.layer]?.name ?? NO_LAYER;
        const selector = `${layer}@${color} ${styleText(stroke)}`;
        if (!bySelector.has(selector))
          bySelector.set(selector, {
            names: [color],
            inLegend: false,
            styleRemainder: true,
          });
      }
    }
  }
  // One measure takes so many groups: every legend line first, then the
  // other colours with the longest runs. The rest are named, not dropped.
  const rank = ([selector, g]: [
    string,
    { inLegend: boolean; styleRemainder?: true },
  ]): number =>
    g.inLegend ? 2 : cutSelectors.has(selector) || g.styleRemainder ? 1 : 0;
  const ranked = [...bySelector].sort((a, b) => rank(b) - rank(a));
  const left = ranked.slice(MAX_GROUPS);
  let coloursCheck: Check | null = null;
  if (left.length) {
    const legendKept = ranked
      .slice(0, MAX_GROUPS)
      .filter(([, g]) => g.inLegend).length;
    const otherKept = MAX_GROUPS - legendKept;
    const shown = left.slice(0, LEFT_ROWS);
    const restM = left
      .slice(LEFT_ROWS)
      .reduce((t, [selector]) => t + (runM.get(selector) ?? 0), 0);
    const parts = shown.map(([selector, { names, inLegend }]) => {
      const caption = inLegend ? ` (${captionName(names.join(' / '))})` : '';
      return `${selector}${caption} ${round(runM.get(selector) ?? 0, 1)} m`;
    });
    const kept = [
      legendKept ? `the ${plural(legendKept, 'legend line')}` : '',
      otherKept
        ? `the ${plural(otherKept, legendKept ? 'other colour' : 'colour')} with the longest runs`
        : '',
    ]
      .filter(Boolean)
      .join(' and ');
    if (left.length > shown.length)
      parts.push(
        `and ${left.length - shown.length} more, ${round(restM, 1)} m`,
      );
    coloursCheck = {
      check: 'colours measured',
      result: 'look',
      detail: `${MAX_GROUPS} of ${ranked.length} colours with runs measured, as many as one measure takes: ${kept}. Not measured: ${parts.join(', ')}. Their runs are in no system and no total`,
      next: 'Run `drawing-axi measure <file.pdf> --group <name>=<layer>@#rrggbb` for the colours not measured, at most 60 groups at a time',
    };
    checks.push(coloursCheck);
  }
  const groups: string[] = [];
  const named = new Map<
    string,
    {
      selector: string;
      inLegend: string;
      styleRemainder?: true;
      basis?: NamedSystem['basis'];
      layer?: string;
    }
  >();
  for (const [
    selector,
    { names, inLegend, basis, layer, styleRemainder },
  ] of ranked.slice(0, MAX_GROUPS)) {
    // A --system keeps the caller's own name.
    const own = names[0] as string;
    const keepOwn = basis === 'flag' && names.length === 1 && !taken.has(own);
    if (keepOwn) taken.add(own);
    const system = keepOwn ? own : groupName(names.join(' / '), taken);
    groups.push(`${system}=${selector}`);
    named.set(system, {
      selector,
      inLegend: inLegend ? 'yes' : 'no',
      ...(styleRemainder ? { styleRemainder } : {}),
      ...(basis ? { basis } : {}),
      ...(layer ? { layer } : {}),
    });
    if (names.length > 1)
      checks.push({
        check: 'one colour, one system',
        result: 'fail',
        detail: `${names.join(' and ')} share the colour ${selector}: their combined length is known, not each one's`,
        next: 'Run `drawing-axi layers <file.pdf> --split --by style` to tell them apart by width or dash',
      });
  }
  // A colour the legend does not name is no evidence of a system: walls,
  // furniture and notes are drawn in colour too. Only the legend's groups
  // are systems and are added up; every other is listed apart. A group not
  // named here is one `measure --bands` made, which says when it is not in
  // the legend.
  const isAssigned = (group: string): boolean => {
    const own = named.get(group);
    return own
      ? own.inLegend === 'yes'
      : !doubtful && !group.endsWith(NOT_IN_LEGEND);
  };
  const assigned = (list: Json[]): Json[] =>
    list.filter((g) => isAssigned(text(g.group)));
  const lengthOf = (list: Json[]): number =>
    round(
      list.reduce((t, g) => t + num(g.length_m), 0),
      2,
    );
  const exclude = [...legendBoxes, ...excludeFlags];
  const measureDoc =
    scale && (groups.length || hasBands)
      ? await run(
          measure,
          {
            group: groups,
            bands: hasBands,
            exclude: [...exclude, ...viewBoxes],
            ...sizing,
          },
          'measure',
          true,
        )
      : null;
  // What the boxes left out: the same groups measured without them, saved
  // for bill. Boxes that leave none of the sheet's measured pipe are said:
  // bill then takes no metres for its floor from --rows, so a summary that
  // measures nothing cannot stand for a sheet whose pipe was boxed out.
  const groupsM = (doc: Json | null): number =>
    rows(doc, 'groups').reduce((t, g) => t + num(g.length_m), 0);
  let excludedM: { out: number; whole: number } | null = null;
  let wholeDoc: Json | null = null;
  const wholeBands = excluded.length > 0 && bandsOf(sheet.strokes).length > 0;
  if (excluded.length && scale) {
    const whole =
      groups.length || wholeBands
        ? await run(
            measure,
            {
              group: groups,
              bands: wholeBands,
              ...sizing,
              exclude: [...legendBoxes, ...viewBoxes],
            },
            'whole measure',
          )
        : null;
    wholeDoc = whole;
    const wholeM = groupsM(whole);
    const keptM = groupsM(measureDoc);
    if (whole)
      excludedM = {
        out: round(Math.max(0, wholeM - keptM), 2),
        whole: round(wholeM, 2),
      };
  }
  // A colour wholly inside the boxes may be absent from the groups chosen
  // on the remaining plan. Retain its audited geometry for --cut-share.
  const auditRuns = new Map<string, Json[]>();
  const excludedRuns: Array<{
    selector: string;
    length_m: number;
    labels: string;
  }> = [];
  if (excluded.length && scale) {
    const auditExclude = [
      ...legendBoxes,
      ...viewBoxes,
      ...cutRows.map(boxFlag),
    ];
    const ignored = auditExclude.map((box) => parseBox(box, 'exclude'));
    const assignedPicks = [...named]
      .filter(([group]) => isAssigned(group))
      .flatMap(([, system]) => pickLayers(sheet, system.selector));
    const listedApart = [...named]
      .filter(([group, system]) => !isAssigned(group) && system.layer)
      .flatMap(([, system]) => pickLayers(sheet, system.selector));
    const candidates = new Map<string, boolean>();
    for (const stroke of sheet.strokes) {
      if (sheet.layers[stroke.layer]?.hidden) continue;
      const colour = `${sheet.layers[stroke.layer]?.name ?? NO_LAYER}@${colorHex(stroke.color)}`;
      // Split a partly assigned colour by style, or a wider audit would
      // count the assigned runs again alongside the missing style.
      const byStyle = narrow.some(
        (p) =>
          p.layer === stroke.layer &&
          (p.color === null || p.color === stroke.color),
      );
      const selector = byStyle ? `${colour} ${styleText(stroke)}` : colour;
      if (candidates.get(selector)) continue;
      const pts = stroke.pts;
      for (let i = 0; i + 3 < pts.length; i += 2) {
        const x = ((pts[i] ?? 0) + (pts[i + 2] ?? 0)) / 2;
        const y = ((pts[i + 1] ?? 0) + (pts[i + 3] ?? 0)) / 2;
        if (
          !excluded.some((b) => inBox(b, x, y)) ||
          ignored.some((b) => inBox(b, x, y))
        )
          continue;
        const unassigned =
          ((!isGrey(stroke.color) && !isPale(stroke.color)) ||
            listedApart.some((pick) => takes(pick, stroke))) &&
          !assignedPicks.some((pick) => takes(pick, stroke));
        candidates.set(selector, unassigned);
        break;
      }
    }
    const selectors = [...candidates.keys()];
    for (let i = 0; i < selectors.length; i += MAX_GROUPS) {
      const batch = selectors.slice(i, i + MAX_GROUPS);
      const group = batch.map((selector, j) => `cut${j}=${selector}`);
      const before = await run(
        measure,
        {
          group,
          ...sizing,
          'audit-labels': true,
          exclude: auditExclude,
        },
        'exclusion audit before',
      );
      const after = await run(
        measure,
        {
          group,
          ...sizing,
          exclude: [...exclude, ...viewBoxes],
        },
        'exclusion audit after',
      );
      if (!before || !after) continue;
      const kept = new Map(
        rows(after, 'groups').map((r) => [text(r.group), num(r.length_m)]),
      );
      const keptRuns = new Set(
        rows(after, 'runs').map((r) => JSON.stringify([r.group, r.from, r.to])),
      );
      const sizedRuns = new Map<string, Json[]>();
      for (const r of rows(before, 'runs')) {
        const g = text(r.group);
        const selector = batch[Number(g.slice(3))];
        if (selector && candidates.get(selector)) {
          const list = auditRuns.get(selector) ?? [];
          list.push(r);
          auditRuns.set(selector, list);
        }
        if (
          !Array.isArray(r.size_labels) ||
          keptRuns.has(JSON.stringify([g, r.from, r.to]))
        )
          continue;
        const found = sizedRuns.get(g) ?? [];
        found.push(r);
        sizedRuns.set(g, found);
      }
      for (const row of rows(before, 'groups')) {
        const g = text(row.group);
        const selector = batch[Number(g.slice(3))];
        const removed = round(num(row.length_m) - (kept.get(g) ?? 0), 3);
        if (removed <= 0 || !selector) continue;
        let labelled = 0;
        const labels = new Set<string>();
        for (const r of sizedRuns.get(g) ?? []) {
          const from = r.from as number[];
          const to = r.to as number[];
          const share = shareInBoxes(from, to, excluded);
          if (!share) continue;
          // A box over the middle of an unsplit segment removes the segment.
          const middle = excluded.some((b) =>
            inBox(
              b,
              ((from[0] ?? 0) + (to[0] ?? 0)) / 2,
              ((from[1] ?? 0) + (to[1] ?? 0)) / 2,
            ),
          );
          labelled += num(r.length_m) * (middle ? 1 : share);
          for (const label of r.size_labels as string[]) labels.add(label);
        }
        const metres = candidates.get(selector)
          ? removed
          : round(Math.min(removed, labelled), 3);
        if (metres > 0)
          excludedRuns.push({
            selector,
            length_m: metres,
            labels: [...labels].join('; '),
          });
      }
    }
  }
  // Pipe in each --open box: measured on its own, by system, with the
  // legend, the views apart and the --exclude boxes left out, and in no
  // total. bill counts each name once and asks whose it is.
  const openDocs: Array<{ name: string; box: Box; doc: Json | null }> = [];
  for (const o of openOf(input.values))
    openDocs.push({
      ...o,
      doc:
        scale && (groups.length || hasBands)
          ? await run(
              measure,
              {
                group: groups,
                bands: hasBands,
                region: boxText(o.box),
                exclude: [
                  ...legendBoxes,
                  ...list(input.values, 'exclude'),
                  ...viewBoxes,
                ],
                ...sizing,
              },
              'open measure',
            )
          : null,
    });
  // Pipe outside the main view: measured runs whose middle lies in the
  // title strip or the margin, such as a key plan's colours. They stay in
  // every total; the caller excludes their box or confirms it is drawing.
  const measuredRuns = rows(measureDoc, 'runs').flatMap((r) => {
    const from = r.from as number[] | undefined;
    const to = r.to as number[] | undefined;
    return from && to
      ? [
          [from[0] ?? 0, from[1] ?? 0, to[0] ?? 0, to[1] ?? 0] as [
            number,
            number,
            number,
            number,
          ],
        ]
      : [];
  });
  const view = viewGiven
    ? { box: viewGiven, basis: 'given' as const }
    : mainView(sheet, measuredRuns);
  const viewText = view
    ? `${boxFlag(view.box)}, ${view.basis === 'given' ? 'given with --main-view' : view.basis === 'frame' ? "inside the drawing's frame" : "inside the drawing's frame, clear of its title strip"}`
    : '';
  let outside: Outside[] = [];
  if (view) {
    const parts = outsideParts(sheet, view.box).map((p) => ({
      ...p,
      m: 0,
      groups: new Map<string, number>(),
    }));
    let allM = 0;
    for (const r of rows(measureDoc, 'runs')) {
      const from = r.from as number[] | undefined;
      const to = r.to as number[] | undefined;
      const m = num(r.length_m);
      allM += m;
      if (!from || !to) continue;
      const x = ((from[0] ?? 0) + (to[0] ?? 0)) / 2;
      const y = ((from[1] ?? 0) + (to[1] ?? 0)) / 2;
      if (inBox(view.box, x, y)) continue;
      const part = parts.find((p) => inBox(p.box, x, y));
      if (!part) continue;
      part.m += m;
      const g = text(r.group);
      part.groups.set(g, (part.groups.get(g) ?? 0) + m);
    }
    const outM = parts.reduce((t, p) => t + p.m, 0);
    if (outM <= allM * OUTSIDE_SHARE)
      outside = parts
        .filter((p) => p.m >= MIN_SYSTEM_M)
        .map((p) => ({
          side: p.side,
          box: boxFlag(p.box),
          m: round(p.m, 1),
          groups: [...p.groups]
            .sort((a, b) => b[1] - a[1])
            .map(([group, gm]) => ({ group, m: round(gm, 1) })),
        }));
  }
  const keptBox = (): string => {
    const boxes = [
      view?.box,
      ...outside.map((p) => {
        const [x0, y0, x1, y1] = p.box.split(',').map(Number) as [
          number,
          number,
          number,
          number,
        ];
        return { x0, y0, x1, y1 };
      }),
    ].filter((b): b is Box => !!b);
    return boxFlag({
      x0: Math.min(...boxes.map((b) => b.x0)),
      y0: Math.min(...boxes.map((b) => b.y0)),
      x1: Math.max(...boxes.map((b) => b.x1)),
      y1: Math.max(...boxes.map((b) => b.y1)),
    });
  };
  const outsideText = outside.length
    ? outsideLine(outside, viewText, keptBox())
    : null;
  if (outsideText)
    checks.push({
      check: 'main view',
      result: 'look',
      detail: outsideText,
    });
  // Each view at its own scale: its lengths, symbols and floor. A second
  // plan's figures are added to the sheet's; a detail's are not.
  const secondPlanNote = () =>
    ` (includes a second plan at ${[
      ...new Set(apart.filter((v) => !v.detail).map((v) => `1:${v.ratio}`)),
    ].join(', ')})`;
  const viewRows: Row[] = [];
  const planGroups: Json[] = [];
  const conflicts = [...rows(measureDoc, 'size_conflicts')];
  const proposals = [...rows(measureDoc, 'size_proposals')];
  const missedSizes = [...rows(measureDoc, 'unplaced')].filter((l) => l.reason);
  const sizeOptions = Object.fromEntries(
    reachFlags
      .filter((key) => input.values[key] !== undefined)
      .map((key) => [key, input.values[key]]),
  );
  const sizingSettings = measureDoc?.settings as Json | undefined;
  const sizedBy = [...rows(measureDoc, 'labels')];
  const planSizes: Json[] = [];
  const planLabels: Json[] = [];
  const planLabelSets: Json[] = [];
  const planRuns: Json[] = [];
  const planPlaces: Json[] = [];
  const planAreas: Json[] = [];
  if (measureDoc)
    for (const [i, view] of apart.entries()) {
      const own = {
        region: boxFlag(view.box),
        scale: `1:${view.ratio}`,
        exclude: excludeFlags,
      };
      // A view with no closed floor is not a gap in the summary.
      const gapsBefore = gaps.length;
      const areaOwn = await run(area, own, `view ${i + 1} area`);
      gaps.length = gapsBefore;
      const floor =
        rows(areaOwn, 'spaces').length || rows(areaOwn, 'rooms').length
          ? areaOwn
          : null;
      const doc = await run(
        measure,
        { group: groups, bands: hasBands, ...own, exclude, ...sizing },
        `view ${i + 1}`,
        !view.detail,
      );
      const symbolsDoc = await run(
        symbolParts,
        { by: 'style', ...own },
        `view ${i + 1} symbols`,
      );
      const measured = rows(doc, 'groups').filter((g) => num(g.length_m) > 0);
      const counted = assigned(measured);
      if (!view.detail) {
        planGroups.push(...measured);
        conflicts.push(...rows(doc, 'size_conflicts'));
        proposals.push(...rows(doc, 'size_proposals'));
        missedSizes.push(...rows(doc, 'unplaced').filter((l) => l.reason));
        sizedBy.push(...rows(doc, 'labels'));
        planSizes.push(...rows(doc, 'sizes'));
        planLabels.push(...rows(doc, 'run_labels'));
        planLabelSets.push(...rows(doc, 'run_label_sets'));
        // A run from a second plan says which scale measured it.
        for (const run of rows(doc, 'runs'))
          planRuns.push({
            ...run,
            scale: `1:${view.ratio}`,
            note: `${viewName(view)}, ${viewRole(view)}`,
          });
        for (const place of rows(symbolsDoc, 'raw_parts'))
          planPlaces.push({ ...place, pt_per_m: nominalPtPerM(view.ratio) });
        if (floor) planAreas.push(floor);
      }
      const marks = rows(symbolsDoc, 'symbols');
      viewRows.push({
        view: `${viewName(view)}, ${viewRole(view)}`,
        ...((doc?.settings as Json | undefined)?.reach_labels
          ? { settings: doc?.settings }
          : {}),
        length_m: lengthOf(counted),
        unassigned_m: lengthOf(
          measured.filter((g) => !isAssigned(text(g.group))),
        ),
        systems:
          counted
            .map((g) => `${text(g.group)} ${round(num(g.length_m), 2)} m`)
            .join('; ') || '-',
        symbols:
          marks
            .map((k) => `${num(k.count)} ${text(k.shape)} ${text(k.size)}`)
            .join('; ') || '-',
        area_m2: floor ? num(floor.gross_m2) : '-',
        box: boxFlag(view.box),
        caption: view.caption,
      });
    }
  // The views say what they leave unassigned only when one of them does.
  if (viewRows.every((r) => !num(r.unassigned_m)))
    for (const r of viewRows) delete r.unassigned_m;
  const warning = told ? {} : lengthWarning(scale);
  // measure flags its rows on any sheet with two scales; here a row carries
  // the warning only when the summary's own totals do.
  const qualified = ({ scale_warning: _w, ...row }: Json): Json => ({
    ...row,
    ...warning,
  });
  // A second plan's runs join the system of the same name.
  const merged = (list: Json[], key: (r: Json) => string): Json[] => {
    const out = new Map<string, Json>();
    for (const r of list) {
      const had = out.get(key(r));
      if (!had) out.set(key(r), { ...r });
      else {
        had.runs = num(had.runs) + num(r.runs);
        for (const k of ['length_m', 'labelled_m', 'width_m', 'along_m'])
          if (typeof r[k] === 'number') had[k] = round(num(had[k]) + r[k], 3);
        if (typeof r.od_mm === 'number') had.od_mm ??= r.od_mm;
      }
    }
    return [...out.values()];
  };
  const allGroups = merged(
    [...rows(measureDoc, 'groups'), ...planGroups],
    (g) => text(g.group),
  );
  // A band group `measure --bands` made has no selector but its own name.
  const selectorOf = (group: string): string => {
    const own = named.get(group)?.selector;
    if (own) return own;
    if (!group.endsWith(NOT_IN_LEGEND)) return group;
    const style = group.slice(0, -NOT_IN_LEGEND.length).trim();
    return style.includes('@') ? style : `${NO_LAYER}@${style}`;
  };
  // With systems the caller named, each row says what names it: the
  // sheet's legend, a --system flag or the legend on another sheet.
  const basisOf = (group: string): string =>
    named.get(group)?.basis ?? 'legend';
  const systems: Row[] = assigned(allGroups).map((g) => ({
    system: text(g.group),
    length_m: round(num(g.length_m), 2),
    runs: num(g.runs),
    in_legend: basisOf(text(g.group)) === 'legend' ? 'yes' : 'no',
    ...(anyNamed ? { basis: basisOf(text(g.group)) } : {}),
    selector: selectorOf(text(g.group)),
    ...warning,
  }));
  const apartGroups = allGroups.filter(
    (g) => !isAssigned(text(g.group)) && num(g.length_m) > 0,
  );
  // Each --open box's pipe by system: a legend system by its name, any other
  // colour by its selector.
  const opened = openDocs.map(({ name, box, doc }) => {
    const bySystem = rows(doc, 'groups')
      .filter((g) => num(g.length_m) > 0)
      .map((g) => ({
        system: isAssigned(text(g.group))
          ? text(g.group)
          : selectorOf(text(g.group)),
        length_m: round(num(g.length_m), 2),
        in_legend: isAssigned(text(g.group)),
      }))
      .sort((a, b) => b.length_m - a.length_m);
    return {
      name,
      box: [box.x0, box.y0, box.x1, box.y1],
      length_m: doc ? lengthOf(bySystem) : null,
      systems: bySystem,
    };
  });
  const measuredM = lengthOf(assigned(allGroups)) + lengthOf(apartGroups);
  const shareOf = (m: number): number =>
    measuredM ? Math.round((m / measuredM) * 100) : 0;
  // Do not let the separate colour lookup put a refused size back in
  // the bill. Exclude just those occurrences from the colour evidence.
  if (hasBands && contested.size) fillDoc = await fill();
  // What is written on a colour, anywhere on the sheet: every size label
  // `measure` placed along its runs, on the plan and on a second plan at its
  // own scale (the reach that gives labelled_m), most written first, and the
  // labels `layers --by fill` found along its bands. Each with how many
  // places write it.
  const alongOf = (group: string, selector: string): Json[] => {
    const n = new Map<string, number>();
    for (const l of [...rows(measureDoc, 'run_labels'), ...planLabels])
      if (text(l.group) === group && text(l.label))
        n.set(text(l.label), (n.get(text(l.label)) ?? 0) + num(l.labels));
    for (const b of rows(fillDoc, 'not_in_legend'))
      if (`${text(b.layer) || NO_LAYER}@${text(b.color)}` === selector)
        for (const l of rows(b, 'labels'))
          if (text(l.text) && !n.has(text(l.text))) n.set(text(l.text), 1);
    return [...n]
      .sort((a, b) => b[1] - a[1])
      .map(([label, labels]) => ({ label, labels }));
  };
  // The labels shown beside a colour: the sizes `measure` paired with its
  // runs, and the labels `layers --by fill` found along its bands, the first
  // three. `bill` files a colour by its code when these all give one.
  const labelsOf = (group: string, selector: string): string => {
    const found = [
      ...new Set([
        ...rows(measureDoc, 'labels')
          .filter((l) => text(l.group) === group)
          .map((l) => text(l.label)),
        ...rows(fillDoc, 'not_in_legend')
          .filter(
            (b) => `${text(b.layer) || NO_LAYER}@${text(b.color)}` === selector,
          )
          .flatMap((b) => rows(b, 'labels').map((l) => text(l.text))),
      ]),
    ].filter(Boolean);
    const more = found.length - LABELS_SHOWN;
    return found.length
      ? `${found.slice(0, LABELS_SHOWN).join('; ')}${more > 0 ? ` and ${more} more` : ''}`
      : '-';
  };
  // The length of a colour's runs a size label lies along, on the plan and
  // a second plan: the share of it its labels speak for.
  const labelledOf = (group: string): number =>
    round(
      [...rows(measureDoc, 'groups'), ...planGroups]
        .filter((z) => text(z.group) === group)
        .reduce((t, z) => t + num(z.along_m), 0),
      2,
    );
  // Each labelled run of a colour, on the plan and a second plan, as the
  // places in its run_labels of the labels it carries: bill counts the runs
  // a colour's labels lie on (--min-label-runs).
  const labelRunsOf = (group: string, along: Json[]): number[][] => {
    const at = new Map(along.map((l, i) => [text(l.label), i] as const));
    return [...rows(measureDoc, 'run_label_sets'), ...planLabelSets]
      .filter((r) => text(r.group) === group)
      .map((r) =>
        (Array.isArray(r.labels) ? r.labels : [])
          .map((l) => at.get(text(l)))
          .filter((i): i is number => i !== undefined)
          .sort((a, b) => a - b),
      )
      .filter((set) => set.length);
  };
  // Kept for the saved copy: bill files a colour by them.
  const evidence = new Map<Row, Json>();
  // Filing a selector later must not turn a directly measured size into
  // a guess about its other runs. A missing or different size vetoes it.
  const directSizes = new Map<string, string | null>();
  for (const run of [...rows(measureDoc, 'runs'), ...planRuns]) {
    const group = text(run.group);
    if (isAssigned(group)) continue;
    const size = run.basis === 'label' && run.label ? text(run.size) : null;
    const prior = directSizes.get(group);
    directSizes.set(group, prior === undefined || prior === size ? size : null);
  }
  // The system a band colour's own labels name, as `layers --by fill` gives
  // it in `named`: evidence for whoever files the colour, not an assignment.
  const labelsNameOf = (selector: string): string =>
    rows(fillDoc, 'not_in_legend')
      .filter(
        (b) => `${text(b.layer) || NO_LAYER}@${text(b.color)}` === selector,
      )
      .map((b) => text(b.named))
      .find(Boolean) ?? '-';
  // A legend colour on another layer than its sample's is still not that
  // system, but whoever reads the row is told whose colour it is.
  const colourOf = (selector: string): string =>
    selector.slice(selector.lastIndexOf('@') + 1).split(' ')[0] as string;
  const legendColour = (selector: string): string =>
    [
      ...new Set(
        legendRows
          .filter((r) => text(r.color) === colourOf(selector))
          .map((r) => captionName(text(r.text))),
      ),
    ].join(' / ');
  const sharesColour = apartGroups.some(
    (g) =>
      !named.get(text(g.group))?.layer &&
      legendColour(selectorOf(text(g.group))),
  );
  // A layer listed for its own runs says so, and bill files it by layer.
  const layerOfGroup = (group: string): string | undefined =>
    named.get(group)?.layer;
  const byLayer = apartGroups.some((g) => layerOfGroup(text(g.group)));
  // The legend systems by colour, as this summary names them: a colour
  // outside the legend resembles the one whose swatch lies near it.
  const legendByColour = new Map<number, string>();
  for (const sys of systems)
    if (sys.in_legend === 'yes')
      for (const m of text(sys.selector).matchAll(/#([0-9a-f]{6})\b/gi))
        legendByColour.set(
          Number.parseInt(m[1] as string, 16),
          text(sys.system),
        );
  for (const r of legendRows) {
    const hex = /^#([0-9a-f]{6})$/i.exec(text(r.color))?.[1];
    const colour = hex ? Number.parseInt(hex, 16) : null;
    if (colour !== null && !legendByColour.has(colour) && text(r.text))
      legendByColour.set(colour, text(r.text));
  }
  const resembleD = resembleWithin(input.values);
  const resembleOn = resembleD > 0 && legendByColour.size > 0;
  const resembleShown = str(input.values, 'resemble-within') !== undefined;
  const resembled: Array<{ color: string; resemblance: Resemblance }> = [];
  /** The rows a swatch lies near, for the save's own resembles list. */
  const likeOf = new Map<Row, Resemblance>();
  const unassigned: Row[] = apartGroups
    .map((g) => {
      const selector = selectorOf(text(g.group));
      const along = alongOf(text(g.group), selector);
      // A layer row is filed by its layer, not its colour.
      const hex = layerOfGroup(text(g.group))
        ? null
        : /@#([0-9a-f]{6})\b/i.exec(selector)?.[1];
      const like: Resemblance =
        resembleOn && hex
          ? resemblance(Number.parseInt(hex, 16), legendByColour, resembleD)
          : { system: null, near: [] };
      if (resembleOn && hex)
        resembled.push({ color: `#${hex.toLowerCase()}`, resemblance: like });
      const row: Row = {
        selector,
        length_m: round(num(g.length_m), 2),
        runs: num(g.runs),
        share_pct: shareOf(num(g.length_m)),
        labels: labelsOf(text(g.group), selector),
        labels_name: labelsNameOf(selector),
        // Printed only when --resemble-within is given, so that the output
        // read without it is as it was; --save always keeps it.
        ...(resembleOn && resembleShown
          ? { resembles: like.system ?? '-' }
          : {}),
        // A layer row's grey is no legend colour of note.
        ...(sharesColour
          ? {
              legend_colour_of:
                (!layerOfGroup(text(g.group)) && legendColour(selector)) || '-',
            }
          : {}),
        ...(byLayer ? { layer: layerOfGroup(text(g.group)) ?? '-' } : {}),
        legend: false,
        ...warning,
      };
      const direct = directSizes.get(text(g.group));
      evidence.set(row, {
        ...(direct ? { direct_size: direct } : {}),
        ...(named.get(text(g.group))?.styleRemainder
          ? { style_remainder: true }
          : {}),
        labelled_m: labelledOf(text(g.group)),
        run_labels: along,
        label_runs: labelRunsOf(text(g.group), along),
      });
      if (resembleOn && like.near.length) likeOf.set(row, like);
      return row;
    })
    .sort((a, b) => num(b.length_m) - num(a.length_m));
  const resembleLine = resembleOn
    ? resemblanceText(resembled, resembleD)
    : resembleD > 0 && resembleShown && apartGroups.length
      ? NO_RESEMBLANCE
      : null;
  const savedUnassigned = unassigned.map(({ resembles: _, ...u }, i) => ({
    ...u,
    ...evidence.get(unassigned[i] as Row),
  }));
  // Another sheet may carry a question in any of this sheet's colours.
  // Keep even open runs too short for their own unassigned row.
  const outlineProof =
    noteFrames?.proof(new Set([...pipePage.sheet.strokes, ...unnamedInk])) ??
    [];
  // If one selector has both a note and a protected loop, neither the
  // raw nor the fully filtered overlap geometry describes it. Preserve
  // its actual joined runs, including an unassigned layer filed later.
  const protectedInk = new Set<string>();
  if (noteFrames?.apart.length)
    for (const stroke of noteFrames.keep)
      protectedInk.add(
        `${sheet.layers[stroke.layer]?.name ?? NO_LAYER}@${colorHex(stroke.color)}`,
      );
  const mixed = new Set(
    noteFrames?.apart.map((r) => r.selector).filter((s) => protectedInk.has(s)),
  );
  const outlineRuns = mixed.size
    ? [...rows(measureDoc, 'runs'), ...planRuns].flatMap((r) => {
        const selector = selectorOf(text(r.group));
        return mixed.has(selector)
          ? [{ selector, from: r.from, to: r.to, length_m: r.length_m }]
          : [];
      })
    : [];
  // Saved apart from the rows, at the end of the file, and only for the rows
  // a swatch lies within the distance of, so that the rows read as they did.
  const savedResembles = unassigned.flatMap((u) => {
    const like = likeOf.get(u);
    return like
      ? [
          {
            selector: u.selector,
            resembles: like.system ?? '-',
            within: resembleD,
            near: like.near.map((n) => ({ ...n })),
          },
        ]
      : [];
  });
  // Each total is the sum of the rows listed under it, to the centimetre.
  const totals =
    measureDoc ||
    setAside.length ||
    itemFields.items ||
    itemFields.framed_unnamed
      ? {
          assigned: lengthOf(systems),
          ...(setAside.length
            ? {
                set_aside: round(
                  setAside.reduce((sum, r) => sum + r.length_m, 0),
                  2,
                ),
              }
            : {}),
          unassigned: lengthOf(unassigned),
          unassigned_share_pct: shareOf(lengthOf(unassigned)),
          ...warning,
        }
      : null;
  const unassignedM = round(totals?.unassigned ?? 0, 1);
  const unassignedShare = `${totals?.unassigned_share_pct ?? 0}% of the measured length`;
  let unassignedNote: string | null = null;
  if (unassigned.length) {
    const unread = left.filter(([, g]) => !g.inLegend);
    const unreadM = round(
      unread.reduce((t, [selector]) => t + (runM.get(selector) ?? 0), 0),
      1,
    );
    const colours = `${unlistedText(unassigned)} ${anyNamed ? 'no legend line or named system takes' : 'the legend does not name'}`;
    // What bill files by the colour's own pipe labels, by bill's own rule;
    // the rest is in no system.
    const filings = labelFilings(
      [{ unassigned: savedUnassigned, systems } as Json],
      new Map(),
    );
    const filed = new Set(filings.map((f) => f.key));
    const restM = round(
      unassigned
        .filter((u) => !filed.has(rowKey(u as Json)))
        .reduce((t, u) => t + num(u.length_m), 0),
      1,
    );
    const filedText = filings
      .map(
        (f) =>
          `bill files ${f.key} as ${f.code} by ${f.of} of ${plural(f.total, 'label')}${f.by === 'words' ? ' naming its legend row' : ''}`,
      )
      .join('; ');
    const none =
      'is in a system, size or total: it may be walls, furniture or other background lines, or a pipe the legend leaves out';
    unassignedNote = `Not legend evidence: ${unassignedM} m (${unassignedShare}) in ${colours}, listed under unassigned${unread.length ? `, and ${plural(unread.length, 'more colour')} not measured` : ''}. ${
      filings.length
        ? `${filedText}, unless --assign files ${filings.length === 1 ? 'it' : 'one'} otherwise.${restM > 0 ? ` None of the other ${restM} m ${none}` : ''}`
        : `None of it ${none}`
    }`;
    if (coloursCheck)
      coloursCheck.detail = `Unassigned, not legend evidence and in no total: ${unassignedM} m measured in ${colours}${unread.length ? `; ${plural(unread.length, 'colour')} not measured hold${unread.length === 1 ? 's' : ''} ${unreadM} m of runs` : ''}. ${coloursCheck.detail}`;
  }
  const sizeRows = merged(
    assigned([...rows(measureDoc, 'sizes'), ...planSizes]),
    (r) => `${text(r.group)}\u0000${text(r.size)}`,
  ).map(qualified);
  const sized = sizeRows.some(
    (s) => text(s.size) && text(s.size) !== 'unsized',
  );
  const sizes: Row[] = sized
    ? sizeRows.map((s) => ({
        system: text(s.group),
        size: text(s.size) || 'unsized',
        length_m: num(s.length_m),
        labelled_m: s.labelled_m ?? null,
        ...(s.along_m ? { along_m: s.along_m } : {}),
        ...warning,
      }))
    : [];

  // What the caller's systems rest on, and what they leave out.
  function namedChecks(): Check[] {
    const out: Check[] = [];
    const flags = systems.filter((r) => r.basis === 'flag');
    const fromRows = systems.filter((r) => r.basis === 'legend-from');
    const short = systems.filter(
      (r) => r.basis !== 'legend' && num(r.length_m) < MIN_SYSTEM_M,
    );
    const parts = [
      flags.length ? `${plural(flags.length, 'system')} named by --system` : '',
      legendSheet
        ? `${plural(fromRows.length, 'system')} from ${plural(legendSheet.rows.length, 'legend row')} of ${legendSheet.file} page ${legendSheet.page}, matched to plan layers by name or style`
        : '',
    ].filter(Boolean);
    const unmatched: Unmatched[] = fromSheet?.unmatched ?? [];
    const open = [
      legendSheet?.unread
        ? `${legendSheet.file} page ${legendSheet.page}: ${legendSheet.unread}`
        : '',
      legendSheet && !legendSheet.rows.length && !legendSheet.unread
        ? `no legend row found on ${legendSheet.file} page ${legendSheet.page}: no caption there has a sample line beside it`
        : '',
      unmatched.length
        ? `${plural(unmatched.length, 'legend row')} of the other sheet ${unmatched.length === 1 ? 'matches no plan line and makes' : 'match no plan line and make'} no system: ${unmatched
            .slice(0, 3)
            .map((u) => `${u.caption} (${u.why})`)
            .join(
              '; ',
            )}${unmatched.length > 3 ? `; and ${unmatched.length - 3} more, listed in --save` : ''}`
        : '',
      legendSheet?.aside
        ? `${plural(legendSheet.aside, 'caption')} on the other side of ${legendSheet.aside === 1 ? 'its sample' : 'their samples'} from the legend's other rows, such as a note beside it, set aside`
        : '',
      fromSheetTaken.length
        ? `${plural(fromSheetTaken.length, 'legend-sheet row')} left to a --system that takes the same line: ${fromSheetTaken.map((s) => s.name).join(', ')}`
        : '',
      legendTaken.length
        ? `${plural(legendTaken.length, 'legend line')} of this sheet left to a named system that takes the same line: ${legendTaken.slice(0, 3).join(', ')}${legendTaken.length > 3 ? ` and ${legendTaken.length - 3} more` : ''}`
        : '',
    ].filter(Boolean);
    // A legend sheet that names nothing on the plan, with no --system
    // beside it, leaves the sheet with no system at all.
    const nothing = legendSheet && !fromRows.length && !flags.length;
    out.push({
      check: 'named systems',
      result: nothing ? 'fail' : open.length ? 'look' : 'pass',
      detail: `${parts.join('; ') || 'no system named'}${open.length ? `. ${open.join('. ')}` : ''}`,
      ...(open.length
        ? {
            next: 'Run `drawing-axi layers <file.pdf> --split --by style` to find the plan line of each row left out, then `summary --system <name>=<selector>` for it',
          }
        : {}),
    });
    if (short.length)
      out.push({
        check: 'named systems measured',
        result: 'fail',
        detail: `${plural(short.length, 'named system')} measure under ${MIN_SYSTEM_M} m: ${short
          .slice(0, 3)
          .map((r) => `${text(r.system)} (${text(r.selector)})`)
          .join(
            ', ',
          )}${short.length > 3 ? ` and ${short.length - 3} more` : ''}. The selector may name the wrong layer, colour or style`,
        next: 'Run `drawing-axi layers <file.pdf> --split --by style` and `drawing-axi render <file.pdf> --layer <layer> --out <file.png>` to see what each layer draws',
      });
    return out;
  }
  const empty = systems.filter(
    (sys) => sys.in_legend === 'yes' && num(sys.length_m) < MIN_SYSTEM_M,
  );
  if (anyNamed) checks.push(...namedChecks());
  if (empty.length)
    checks.push({
      check: 'legend systems measured',
      result: 'fail',
      detail: `${plural(empty.length, 'legend line')} measure under ${MIN_SYSTEM_M} m in the layer and colour of ${empty.length === 1 ? 'its' : 'their'} sample: ${empty
        .slice(0, 3)
        .map((e) => text(e.system))
        .join(
          ', ',
        )}${empty.length > 3 ? ` and ${empty.length - 3} more` : ''}. The pipes may be on other layers or drawn as filled bands`,
      next: 'Run `drawing-axi layers <file.pdf> --own --limit 40`, `layers --split --match <layer>` and `layers --by fill` to find where each system is drawn',
    });
  // The legend rows the --legend box leaves out whose line is drawn on the
  // plan, with its metres under unassigned; rows that share a line are one.
  const cutByLine = new Map<string, string[]>();
  for (const e of cutOpen)
    cutByLine.set(entrySelector(e), [
      ...(cutByLine.get(entrySelector(e)) ?? []),
      captionName(e.text),
    ]);
  const rowsLeftOut = [...cutByLine].flatMap(([selector, captions]) => {
    const m = num(unassigned.find((u) => u.selector === selector)?.length_m);
    const names =
      captions.length > CUT_NAMES
        ? [...captions.slice(0, CUT_NAMES), '…']
        : captions;
    return m > 0 ? [{ text: names.join(' / '), selector, length_m: m }] : [];
  });
  let cutCheck: Check | null = null;
  if (rowsLeftOut.length) {
    const n = rowsLeftOut.reduce(
      (t, r) => t + (cutByLine.get(r.selector)?.length ?? 0),
      0,
    );
    const more = rowsLeftOut.length - LEFT_ROWS;
    cutCheck = {
      check: CUT_CHECK,
      result: 'fail',
      detail: `the --legend box leaves out ${plural(n, 'row')} of the sheet's legend: ${rowsLeftOut
        .slice(0, LEFT_ROWS)
        .map((r) => `${r.text} (${r.selector}) ${r.length_m} m`)
        .join(
          ', ',
        )}${more > 0 ? ` and ${more} more` : ''}. ${n === 1 ? 'Its' : 'Their'} pipe is in no system and no total, and is listed under unassigned`,
      next: `Run \`drawing-axi summary <file.pdf> --legend ${boxFlag({
        x0: Math.min(
          ...cutRows.map((e) => e.x0 - 10),
          legendBox?.[0] ?? Infinity,
        ),
        y0: Math.min(
          ...cutRows.map((e) => e.y0 - 10),
          legendBox?.[1] ?? Infinity,
        ),
        x1: Math.max(...cutRows.map((e) => e.x1 + 10), legendBox?.[2] ?? 0),
        y1: Math.max(...cutRows.map((e) => e.y1 + 10), legendBox?.[3] ?? 0),
      })}\`, a box round every row of the legend`,
    };
  }
  const lostLetters = sheet.labels.some(
    (l) => l.unreliable && l.source === 'shx',
  );
  const doubts = (
    Array.isArray(legendDoc?.doubts) ? legendDoc.doubts : []
  ) as string[];
  if (doubtful)
    checks.push({
      check: 'legend',
      result: 'fail',
      detail: `legend not confirmed: ${plural(candidateRows.length, 'line')} beside short lines score ${num(legendDoc?.confidence)}, under ${LEGEND_CONFIDENCE}${doubts.length ? ` (${doubts.join('; ')})` : ''}. They may be notes, tags, furniture or plan lines. They are listed under legend_candidates, their colours under unassigned, and no colour is taken for a system`,
      next: 'Run `drawing-axi render <file.pdf> --region <legend_candidates box> --out legend.png`; if the picture shows the legend, run `drawing-axi summary <file.pdf> --legend <x0,y0,x1,y1>` with the box round it',
    });
  else if (!legendRows.length)
    checks.push({
      check: 'legend',
      result: 'unchecked',
      // A filled-swatch legend can name colours with no legend line found.
      detail: anyNamed
        ? `no legend line found on this sheet: the systems are the ${plural(systems.filter((r) => r.basis !== 'legend').length, 'system')} named by --system or --legend-from`
        : `${
            systems.length
              ? 'no legend line found: only the colours a filled-swatch legend names are systems'
              : 'no legend line found: no colour is taken for a system'
          }${lostLetters ? '. Stroke-font text lost letters on this sheet, and a caption marked unreliable names no system' : ''}`,
      // The routes for a legend on another sheet are named only once a
      // caller uses them: a longer line here would cut rows from answers
      // that fit before.
      next: anyNamed
        ? 'Run `drawing-axi labels <file.pdf> --match <legend word> --each`, then `drawing-axi legend <file.pdf> --region <box>`, or `summary --legend-from <legend.pdf>:<page>` for a legend on another sheet'
        : lostLetters
          ? 'Run `drawing-axi legend <file.pdf>`: its unread line gives the layer of each row whose caption is unreliable; read the name on `drawing-axi render`, then `drawing-axi measure <file.pdf> --group <name>=<layer>`'
          : 'Run `drawing-axi labels <file.pdf> --match <legend word> --each`, then `drawing-axi legend <file.pdf> --region <box>`',
    });
  else if (unlisted.length)
    checks.push({
      check: 'legend',
      result: 'fail',
      detail: `${unlistedText(unlisted)} ${unlisted.length === 1 && unlisted[0]?.layer ? 'carries' : 'carry'} runs the legend does not name: ${unlisted.map((u) => `${u.colour} ${u.run_m} m`).join(', ')}`,
      next: 'Run `drawing-axi layers <file.pdf> --by fill` or `drawing-axi labels <file.pdf> --each` to name each colour from its labels',
    });
  else
    checks.push({
      check: 'legend',
      result: 'pass',
      detail: `every colour with runs is one of the ${plural(legendRows.length, 'legend line')}`,
    });
  // Rows named by the line under an unreliable caption say so.
  const byLine = legendDoc?.named_by_line;
  const legendCheck = checks.find((c) => c.check === 'legend');
  if (typeof byLine === 'string' && legendCheck && legendRows.length)
    legendCheck.detail += `. ${byLine}`;
  const notInLegend = rows(fillDoc, 'not_in_legend');
  if (notInLegend.length)
    checks.push({
      check: 'band colours',
      result: 'fail',
      detail: `${plural(notInLegend.length, 'band colour')} not in the legend: ${notInLegend.map((b) => `${text(b.color)} ${num(b.run_m)} m${b.named ? ` (labels say ${text(b.named)})` : ''}`).join(', ')}`,
      next: 'Run `drawing-axi layers <file.pdf> --by fill` and file each colour under the system its labels name',
    });
  // A pipe drawn as its two edges is measured once, on its centre line. That
  // passes for a system whose legend sample is drawn as two edges too, and
  // for a pair whose edges carry one size label between them, or none; a
  // pair whose edges each carry their own may be two pipes side by side.
  const pairsOf = (doc: Json | null) =>
    new Map(rows(doc, 'groups').map((g) => [text(g.group), num(g.edge_pairs)]));
  // Of an unassigned colour no pipe is claimed, so none is questioned.
  const paired = [...pairsOf(measureDoc)].filter(
    ([g, n]) => n > 0 && isAssigned(g),
  );
  if (paired.length) {
    const sampled = legendBox
      ? pairsOf(
          await run(
            measure,
            { group: groups, bands: hasBands, region: legendBox.join(',') },
            'legend measure',
          ),
        )
      : new Map<string, number>();
    const asSampled = paired.filter(([g]) => (sampled.get(g) ?? 0) > 0);
    const unsampled = paired.filter(([g]) => !(sampled.get(g) ?? 0));
    const runsOf = (list: Array<[string, number]>) =>
      plural(
        list.reduce((t, [, n]) => t + n, 0),
        'run',
      );
    const namesOf = (list: Array<[string, number]>) =>
      `${list
        .slice(0, 3)
        .map(([g]) => g)
        .join(', ')}${list.length > 3 ? ` and ${list.length - 3} more` : ''}`;
    if (asSampled.length)
      checks.push({
        check: 'two edges, one pipe',
        result: 'pass',
        detail: `${runsOf(asSampled)} of ${namesOf(asSampled)} drawn as two parallel edges, as the legend sample is, measured once: on the centre line between the edges, carried on to the centre line of each run they meet`,
      });
    // Of a system whose sample is not drawn so, the size labels tell: a
    // pair with one label on or between its edges, several along it, or
    // none is one pipe; a pair whose edges each carry their own size label
    // may be two pipes side by side.
    const tallies = new Map(
      rows(measureDoc, 'groups').map((g) => {
        const t = (g.edge_pair_labels ?? {}) as Json;
        return [
          text(g.group),
          {
            none: num(t.none),
            one: num(t.one),
            several: num(t.several),
            each: num(t.each_edge),
            outlined: num(t.outlined),
          },
        ];
      }),
    );
    const sum = (
      list: Array<[string, number]>,
      k: 'none' | 'one' | 'several' | 'each' | 'outlined',
    ) => list.reduce((t, [g]) => t + (tallies.get(g)?.[k] ?? 0), 0);
    const twoSized = unsampled
      .map(([g]): [string, number] => [g, tallies.get(g)?.each ?? 0])
      .filter(([, n]) => n > 0);
    const onePipe = unsampled
      .map(([g, n]): [string, number] => [g, n - (tallies.get(g)?.each ?? 0)])
      .filter(([, n]) => n > 0);
    if (onePipe.length) {
      const parts = [
        [sum(unsampled, 'one'), 'with one size label on or between the edges'],
        [sum(unsampled, 'several'), 'with several along one pipe'],
        [sum(unsampled, 'none'), 'with none'],
        [sum(unsampled, 'outlined'), 'plotted as the outline of one wide line'],
      ]
        .filter(([n]) => (n as number) > 0)
        .map(([n, t]) => `${n} ${t}`);
      checks.push({
        check: 'two edges, one pipe',
        result: 'pass',
        detail: `one pipe: one label between the edges. ${runsOf(onePipe)} of ${namesOf(onePipe)} drawn as two parallel edges, measured once on the centre line between them: ${parts.join(', ')}; no edge carries a size label of its own`,
      });
    }
    if (twoSized.length)
      checks.push({
        check: 'two edges, one pipe',
        result: 'look',
        detail: `${runsOf(twoSized)} of ${namesOf(twoSized)} drawn as two parallel edges, each edge with a size label of its own, measured once on the centre line between them; the legend sample is not drawn so: they may be two pipes side by side`,
        next: 'Run `drawing-axi runs <file.pdf> --group <system>=<selector>` and render the longest run to see one pipe or two',
      });
  }
  // Short parallel lines in a system's colour, such as the hatch of a tank,
  // are left out of its length; whoever reads the total is told where.
  if (conflicts.length)
    checks.push({
      check: 'own size',
      result: 'look',
      detail: `Check ${conflicts.length} runs against their written sizes in size_conflicts.`,
    });
  const hatched = rows(measureDoc, 'hatch_fields').filter((h) =>
    isAssigned(text(h.group)),
  );
  if (hatched.length)
    checks.push({
      check: 'hatch',
      result: 'look',
      detail: `${hatched
        .map(
          (h) =>
            `${plural(num(h.fields), 'field')} of parallel short lines in ${text(h.colour) === '-' ? text(h.layer) : text(h.colour)} (${text(h.group)}), ${round(num(h.length_m), 1)} m, left out as hatch; first at ${text(h.at)}`,
        )
        .join(
          '. ',
        )}. A field is ${HATCH_FIELD} or more parallel runs side by side, under 5.3 mm apart on paper`,
      next: 'Run `drawing-axi render <file.pdf> --region <x0,y0,x1,y1> --out hatch.png` round the first field to see it is hatch, not pipe',
    });
  const bandsLeft = measureDoc?.bands_left_out;
  if (bandsLeft && (!Array.isArray(bandsLeft) || bandsLeft.length))
    checks.push({
      check: 'bands left out',
      result: 'fail',
      detail: `measure left band colours out: ${JSON.stringify(bandsLeft)}`,
      next: 'Run `drawing-axi measure <file.pdf> --bands` with a group for each colour',
    });

  // Symbols: kinds on the plan, with the legend sample each one matches.
  const symbolDoc = await run(
    symbolParts,
    { by: 'style', exclude: [...viewBoxes, ...excludeFlags] },
    'symbols',
  );
  // A caption from an unreliable label is a wrong or partial word: no kind
  // is named from it.
  const labels = sheet.labels.filter(
    (l) => l.source !== 'note' && !l.unreliable,
  );
  const ptPerM = scale?.ptPerM ?? null;
  const nearLegend = (x: number, y: number): boolean => {
    if (!legendBox) return false;
    const [x0, y0, x1, y1] = legendBox;
    return (
      x >= x0 - LEGEND_MARGIN &&
      x <= x1 + LEGEND_MARGIN &&
      y >= y0 - LEGEND_MARGIN &&
      y <= y1 + LEGEND_MARGIN
    );
  };
  // The caption is the label just right of the sample, on its line.
  const captionOf = (x: number, y: number, sizePt: number): Label | null => {
    if (legendBox && !nearLegend(x, y)) return null;
    return captionBeside(labels, x, y, sizePt)?.label ?? null;
  };
  interface Kind {
    shape: string;
    size: string;
    style: string;
    count: number;
    first: string;
    places: Array<{ x: number; y: number }>;
    overlays?: Overlays;
  }
  // The bar runs across or down from its corner; its cells lie within a
  // band beside that line.
  const bar = scale?.bar;
  const inBar = (x: number, y: number): boolean => {
    if (!bar) return false;
    const along = (a: number, from: number) =>
      a >= from - 15 && a <= from + bar.lengthPt + 15;
    const across = (a: number, from: number) =>
      a >= from - 15 && a <= from + 25;
    return (
      (along(x, bar.x) && across(y, bar.y)) ||
      (across(x, bar.x) && along(y, bar.y))
    );
  };
  const kinds = new Map<string, Kind>();
  /** A sample, where it stands, and the caption label beside it. */
  interface Sample {
    caption: string;
    shape: string;
    size: string;
    style: string;
    x: number;
    y: number;
    sizePt: number;
    label: Label;
    /** In the legend's box, or in a symbol key. */
    keyed: boolean;
  }
  const sampled: Sample[] = [];
  // With --exclude boxes, every mark is read from the sheet read as without
  // them (the plain summary's own symbol read), and a mark whose middle lies
  // in a box is left out of the counts, as measure --exclude leaves out a run
  // by its middle. Such a mark is key_only: a legend's or key's sample there
  // is still read as a sample, and nothing in a box is counted. So each mark
  // is classed and grouped as the plain summary classes it, and every kind
  // the plain summary names is named the same: a box read on its own, or the
  // sheet read with the boxes cut out, would class some otherwise (a fill
  // joins its colour's one line style where the area read holds one, and a
  // box's edge leaves pieces of the marks it runs through).
  const leftOut = (p: Json) =>
    excluded.some((b) => inBox(b, num(p.x), num(p.y)));
  const sheetRead: Json[] = excluded.length
    ? rows(
        await run(
          symbolParts,
          { by: 'style', exclude: viewBoxes },
          'key symbols',
        ),
        'raw_parts',
      ).map((p): Json => (leftOut(p) ? { ...p, key_only: true } : p))
    : rows(symbolDoc, 'raw_parts');
  // A sample's size on the sheet: from metres at the place's scale, or as
  // drawn on paper on a sheet with no scale, for a sample in the legend's
  // box or a key. With no scale and no legend box, a symbol beside a word
  // is not taken for a sample.
  const sizePtOf = (p: Json, paperOk = true): number => {
    const size = text(p.size);
    const paper = /^([\d.]+)\s*x\s*([\d.]+)\s*mm on paper$/.exec(size.trim());
    if (paper)
      return paperOk
        ? Math.max(Number(paper[1]), Number(paper[2])) / MM_PER_PT
        : 0;
    const placePtPerM = num(p.pt_per_m) || ptPerM;
    return placePtPerM ? sizeMetres(size) * placePtPerM : 0;
  };
  // A second plan's symbols are sized at its own scale, so a drain there
  // is the same kind as one on the plan.
  const places = [...sheetRead, ...planPlaces];
  // The symbol key: the box --key gives, where each captioned symbol is a
  // sample and every other is the key's; or each column of captioned
  // samples apart from the legend (keyColumns), captions on either side.
  const keyed = new Map<Json, Label | null>();
  const keyBoxes: Array<{ box: Box; how: 'given' | 'column' }> = [];
  /** The key samples an --exclude edge cuts, read whole. */
  const cutSamples = new Set<string>();
  if (keyGiven) {
    keyBoxes.push({ box: keyGiven, how: 'given' });
    for (const p of places) {
      if (!inBox(keyGiven, num(p.x), num(p.y))) continue;
      const sizePt = sizePtOf(p);
      keyed.set(
        p,
        sizePt
          ? (captionBeside(labels, num(p.x), num(p.y), sizePt, true)?.label ??
              null)
          : null,
      );
    }
  } else {
    // The parts of one sample at one place, beside one caption, are one
    // row of a column.
    type KeyRow = { ps: Json[]; caption: Label; item: KeyItem };
    // The key columns the places of a sheet make, each as its rows.
    const columnsOf = (sheetPlaces: Json[]): KeyRow[][] => {
      const found: KeyRow[] = [];
      // Each place's middle, by its row of the sheet, to find what stands on
      // a sample's line.
      const ROW = 20;
      const byRow = new Map<number, Array<{ x: number; y: number }>>();
      for (const p of sheetPlaces) {
        const pt = { x: num(p.x), y: num(p.y) };
        const r = Math.floor(pt.y / ROW);
        const list = byRow.get(r);
        if (list) list.push(pt);
        else byRow.set(r, [pt]);
      }
      const onLine = (y: number, sizePt: number) => {
        const out: Array<{ x: number; y: number }> = [];
        const r0 = Math.floor((y - sizePt) / ROW);
        const r1 = Math.floor((y + sizePt) / ROW);
        for (let r = r0; r <= r1; r++) out.push(...(byRow.get(r) ?? []));
        return out;
      };
      for (const p of sheetPlaces) {
        const x = num(p.x);
        const y = num(p.y);
        if (text(p.shape) === 'line' || nearLegend(x, y) || inBar(x, y))
          continue;
        const sizePt = sizePtOf(p);
        if (!sizePt || !symbolLike(text(p.size))) continue;
        const caption = captionBeside(labels, x, y, sizePt, true);
        if (!caption) continue;
        if (!standsAlone(onLine(y, sizePt), x, y, sizePt)) continue;
        const same = found.find(
          (f) =>
            f.caption === caption.label &&
            Math.hypot(f.item.x - x, f.item.y - y) <=
              Math.max(f.item.sizePt, sizePt),
        );
        if (same) {
          same.ps.push(p);
          same.item.kind += `+${text(p.shape)}|${text(p.size)}`;
          same.item.sizePt = Math.max(same.item.sizePt, sizePt);
        } else
          found.push({
            ps: [p],
            caption: caption.label,
            item: {
              x,
              y,
              sizePt,
              kind: `${text(p.shape)}|${text(p.size)}`,
              caption: {
                x0: caption.label.x0,
                x1: caption.label.x1,
                text: caption.label.text,
                height: caption.label.y1 - caption.label.y0,
              },
            },
          });
      }
      // A caption reads beside its sample across a clear gap (GAP_LINES).
      const crossings = gapCrossings(
        sheet.strokes,
        found.map((f) => {
          const half = f.item.sizePt / 2;
          const right = f.caption.x0 >= f.item.x;
          return right
            ? { x0: f.item.x + half + 1, x1: f.caption.x0 - 1, y: f.item.y }
            : { x0: f.caption.x1 + 1, x1: f.item.x - half - 1, y: f.item.y };
        }),
      );
      const clear = found.filter((_, i) => (crossings[i] ?? 0) <= GAP_LINES);
      found.splice(0, found.length, ...clear);
      return keyColumns(found.map((f) => f.item)).map((column) =>
        column.map((i) => found[i] as KeyRow),
      );
    };
    const markOf = (p: Json) => ({
      x: num(p.x),
      y: num(p.y),
      sizePt: sizePtOf(p),
    });
    const columns = columnsOf(sheetRead);
    for (const members of columns) {
      for (const m of members)
        for (const p of m.ps) {
          keyed.set(p, m.caption);
        }
      keyBoxes.push({
        box: {
          x0: Math.floor(
            Math.min(
              ...members.flatMap((m) => [
                m.item.x - m.item.sizePt / 2,
                m.caption.x0,
              ]),
            ),
          ),
          y0: Math.floor(
            Math.min(
              ...members.flatMap((m) => [
                m.item.y - m.item.sizePt / 2,
                m.caption.y0,
              ]),
            ),
          ),
          x1: Math.ceil(
            Math.max(
              ...members.flatMap((m) => [
                m.item.x + m.item.sizePt / 2,
                m.caption.x1,
              ]),
            ),
          ),
          y1: Math.ceil(
            Math.max(
              ...members.flatMap((m) => [
                m.item.y + m.item.sizePt / 2,
                m.caption.y1,
              ]),
            ),
          ),
        },
        how: 'column',
      });
    }
    // A key column whose samples an --exclude edge runs through (cutBoxes)
    // is read whole, as every mark is with boxes; the check names each
    // sample the edge cuts, with its box.
    if (excluded.length)
      for (const members of columns) {
        const boxes = cutBoxes(
          members.map((m) => m.item),
          excluded,
          sheetRead.map(markOf),
        );
        for (const m of members)
          for (const p of m.ps) {
            const box = boxes.find((b) => edgeCuts(b, markOf(p)));
            if (box)
              cutSamples.add(
                `${m.caption.text.trim()} at ${Math.round(num(p.x))},${Math.round(num(p.y))} (--exclude ${boxText(box)})`,
              );
          }
      }
  }
  const inLegendBox = (x: number, y: number) =>
    legendBox &&
    x >= legendBox[0] &&
    x <= legendBox[2] &&
    y >= legendBox[1] &&
    y <= legendBox[3];
  const captions = new Map<Json, Label>();
  const samplesForOverlay: OverlayMark[] = [];
  const marks = new Map<Json, OverlayMark & { place: Json }>();
  for (const p of places) {
    const x = num(p.x);
    const y = num(p.y);
    const sizePt = sizePtOf(p, !!legendBox);
    const caption = keyed.has(p)
      ? keyed.get(p)
      : sizePt
        ? captionOf(x, y, sizePt)
        : null;
    if (caption) captions.set(p, caption);
    const mark = {
      place: p,
      x: num(p.centre_x ?? p.x),
      y: num(p.centre_y ?? p.y),
      sizePt: num(p.sizePt),
      size: num(p.sizePt),
      layer: num(p.drawing_layer),
      shape: text(p.shape),
      style: text(p.layer),
    };
    if (keyed.has(p) || (caption && legendBox)) {
      if (caption) samplesForOverlay.push(mark);
    } else if (!p.key_only && !inLegendBox(x, y) && !inBar(x, y))
      marks.set(p, mark);
  }
  const overlaid = overlaysOf([...marks.values()], () => samplesForOverlay);
  const absorbed = new Set([...overlaid.values()].flat().map((m) => m.place));
  for (const p of places) {
    const x = num(p.x);
    const y = num(p.y);
    const shape = text(p.shape);
    const size = text(p.size);
    const style = text(p.layer);
    const sizePt = sizePtOf(p, !!legendBox);
    if (keyed.has(p)) {
      const label = keyed.get(p);
      if (label)
        sampled.push({
          caption: label.text.trim(),
          shape,
          size,
          style,
          x,
          y,
          sizePt,
          label,
          keyed: true,
        });
      continue;
    }
    if (absorbed.has(p)) continue;
    const mark = marks.get(p);
    const overlay = mark && overlaid.get(mark);
    const caption = captions.get(p);
    if (caption && !overlay) {
      sampled.push({
        caption: caption.text.trim(),
        shape,
        size,
        style,
        x,
        y,
        sizePt,
        label: caption,
        keyed: !!legendBox,
      });
      continue;
    }
    if (p.key_only) continue;
    if (inLegendBox(x, y)) continue;
    // The scale bar's cells are not symbols of the plan.
    if (inBar(x, y)) continue;
    const key = `${style}|${shape}|${size}`;
    let kind = kinds.get(key);
    if (!kind) {
      kind = {
        shape,
        size,
        style,
        count: 0,
        first: `${Math.round(x)},${Math.round(y)}`,
        places: [],
      };
      kinds.set(key, kind);
    }
    kind.count++;
    kind.places.push({ x, y });
    if (overlay) {
      const own = kind.overlays ?? { count: 0, layers: [] };
      own.count += overlay.length;
      own.layers = [
        ...new Set([
          ...own.layers,
          ...overlay.map((m) => sheet.layers[m.layer]?.name ?? NO_LAYER),
        ]),
      ].sort();
      kind.overlays = own;
    }
  }
  const samples = sampled.map(({ caption, shape, size, style }) => ({
    caption,
    shape,
    size,
    style,
  }));
  // Short strokes are pieces of text, hatching or dimension ticks, not
  // symbols; the background's marks are not the owner's either.
  const kindList = [...kinds.values()]
    .filter((k) => k.shape !== 'line' && !k.style.split('@')[0]?.includes('|'))
    .sort((a, b) => b.count - a.count);
  // One sample of a symbol may be drawn in parts at one place, such as a
  // disc filled and outlined: the parts beside one caption at one place are
  // one sample. A line is a pipe's sample, not a symbol's.
  interface Spot {
    caption: string;
    keyed: boolean;
    x: number;
    y: number;
    parts: Sample[];
  }
  const spots: Spot[] = [];
  for (const s of sampled) {
    if (s.shape === 'line') continue;
    const spot = spots.find(
      (o) =>
        o.parts[0]?.label === s.label &&
        Math.hypot(o.x - s.x, o.y - s.y) <=
          Math.max(s.sizePt, ...o.parts.map((q) => q.sizePt)),
    );
    if (spot) spot.parts.push(s);
    else
      spots.push({
        caption: s.caption,
        keyed: s.keyed,
        x: s.x,
        y: s.y,
        parts: [s],
      });
  }
  spots.sort((a, b) => a.y - b.y || a.x - b.x);
  const sizeOf = (size: string): number => {
    const m = /^([\d.]+)\s*x\s*([\d.]+)\s*(?:m|mm on paper)$/.exec(size.trim());
    return m ? Math.max(Number(m[1]), Number(m[2])) : 0;
  };
  // Every sample, in the order read, a legend line's too, as a kind's
  // sample. A legend or key sample in fewer parts wins a tie of size; only a
  // legend or key sample is matched by layer and colour alone.
  const spotOf = new Map<Sample, Spot>();
  for (const spot of spots)
    for (const part of spot.parts) spotOf.set(part, spot);
  const parts = sampled.map((part) => {
    const spot = spotOf.get(part) ?? null;
    return {
      shape: part.shape,
      style: part.style,
      size: sizeOf(part.size),
      rank: spot?.keyed ? spot.parts.length : 1,
      part,
      spot,
    };
  });
  const keyedParts = parts.filter((p) => p.spot?.keyed);
  const unlike: string[] = [];
  const legendShape = new Map<(typeof kindList)[number], string>();
  const matched = new Map<(typeof kindList)[number], (typeof parts)[number]>();
  const symbolRows: Row[] = kindList.map((k) => {
    // The legend sample of this style and size, of the same shape if there
    // is one; else the nearest in size, whose shape differs; else one of its
    // layer and colour, shape and size, as a key drawn with another pen. A
    // symbol on the plan with a note beside it is read as a sample too: it
    // never takes a kind from a legend or key sample of the kind's shape.
    const kind = { shape: k.shape, style: k.style, size: sizeOf(k.size) };
    const first = sampleOf(kind, parts, true, (p) => !!p.spot?.keyed);
    const sample =
      first && !first.spot?.keyed
        ? (sampleOf(kind, keyedParts, false) ?? first)
        : first;
    if (sample) {
      matched.set(k, sample);
      legendShape.set(k, sample.shape);
    }
    if (sample && sample.shape !== k.shape)
      unlike.push(
        `the legend's ${sample.part.caption} is a ${sample.shape}; the ${k.count} on the plan in its style and size are ${k.shape}, first at ${k.first}`,
      );
    return {
      shape: k.shape,
      size: k.size,
      count: k.count,
      legend: sample?.part.caption ?? '-',
      style: k.style,
      first_at: k.first,
      ...(k.overlays ? { overlays: overlayText(k.overlays) } : {}),
    };
  });
  // How many of each legend or key sample the drawing places: the kinds it
  // names, counted under the part of the sample they match. None placed is
  // said as searched, with any of its shape and size in another colour that
  // no legend or key sample takes (one a plan note captions still counts).
  const placedAll = spots
    .filter((spot) => spot.keyed)
    .map((spot) => {
      const own = parts.filter((p) => p.spot === spot);
      const byPart = own.map((p) => ({
        p,
        n: kindList
          .filter((k) => matched.get(k) === p)
          .reduce((t, k) => t + k.count, 0),
      }));
      const main = byPart.reduce((a, b) => (b.n > a.n ? b : a));
      const others =
        main.n > 0
          ? []
          : kindList.filter(
              (k) =>
                !matched.get(k)?.spot?.keyed &&
                own.some(
                  (p) =>
                    likeSample(
                      { shape: k.shape, style: k.style, size: sizeOf(k.size) },
                      p,
                    ) && styleFamily(k.style) !== styleFamily(p.style),
                ),
            );
      return {
        caption: spot.caption,
        shape: main.p.shape,
        size: main.p.part.size,
        style: main.p.style,
        at: `${Math.round(spot.x)},${Math.round(spot.y)}`,
        placed: main.n,
        others: others.reduce((t, k) => t + k.count, 0),
        others_at: others[0]?.first ?? null,
      };
    })
    .filter((r) => symbolLike(r.size));
  // A sample written twice, in the legend and a key, is one row.
  const placedRows = placedAll.filter(
    (r, i) =>
      placedAll.findIndex(
        (o) =>
          o.caption === r.caption && o.shape === r.shape && o.size === r.size,
      ) === i,
  );
  const keySpots = spots.some(
    (s) => keyGiven && s.keyed && inBox(keyGiven, s.x, s.y),
  );
  const placedLine =
    [
      ...(keyGiven && !keySpots
        ? [
            "no captioned symbol in the --key box: give the box round the key's samples and their captions",
          ]
        : []),
      ...placedLines(
        placedRows.map((r) => ({
          name: `${r.caption} (${r.shape} ${r.size})`,
          placed: r.placed,
          others: r.others,
          othersAt: r.others_at,
        })),
        PLACED_SHOWN,
      ),
    ].join('; ') || null;
  // One check for every kind whose shape differs from its legend sample,
  // so a sheet of many kinds still shows each other check.
  if (unlike.length)
    checks.push({
      check: 'symbol shape',
      result: 'look',
      detail: `${unlike.length === 1 ? '' : `${unlike.length} kinds differ from the legend sample of their style and size. `}${unlike[0]}${unlike.length > 1 ? '; --save gives each kind its legend_shape' : ''}: look at one of each in the picture before counting it as the legend's`,
      next: `Run \`drawing-axi render <file.pdf> --region <box round first_at> --out kind.png\` to see one`,
    });
  const candidates = rows(symbolDoc, 'candidates').filter(
    (c) => text(c.counted) === 'no',
  );
  if (candidates.length)
    checks.push({
      check: 'symbol sizes',
      result: 'look',
      detail: `${plural(candidates.length, 'group')} of a kind's shape at another size were not counted: ${candidates.map((c) => `${num(c.count)} ${text(c.shape)} ${text(c.size)} at ${text(c.first_at)}`).join('; ')}`,
      next: 'Run `drawing-axi render <file.pdf> --region <box round first_at> --out kind.png` for each, and add those the crop shows to be the same symbol',
    });

  if (cutSamples.size)
    checks.push({
      check: 'key cut by --exclude',
      result: 'pass',
      detail: `an --exclude edge cuts the key's ${cutSamples.size === 1 ? 'sample' : 'samples'} ${[...cutSamples].join('; ')}: each is read whole, as without the box, and its pieces are the sample's, not placed symbols`,
    });

  // Rooms: the spaces named on the sheet, and the symbols in each.
  // A sheet with no room named or measured on it is not a floor plan, and
  // its outline says nothing the owner asked.
  const areaRead = scale
    ? await run(area, { exclude: [...exclude, ...viewBoxes] }, 'area')
    : null;
  const mainFloor =
    rows(areaRead, 'spaces').length || rows(areaRead, 'rooms').length
      ? areaRead
      : null;
  // A second plan's floor and rooms are added to the plan's.
  const floors = [...(mainFloor ? [mainFloor] : []), ...planAreas];
  const sumOf = (key: string) =>
    round(
      floors.reduce((t, f) => t + num(f[key]), 0),
      2,
    );
  const listOf = (key: string) => floors.flatMap((f) => rows(f, key));
  const areaDoc: Json | null = !floors.length
    ? null
    : floors.length === 1
      ? (floors[0] as Json)
      : {
          ...(floors[0] as Json),
          gross_m2: sumOf('gross_m2'),
          net_m2: sumOf('net_m2'),
          rooms_matched: sumOf('rooms_matched'),
          spaces: listOf('spaces'),
          rooms: listOf('rooms'),
          voids: listOf('voids'),
          recesses: listOf('recesses'),
          warnings: floors.flatMap((f) =>
            Array.isArray(f.warnings) ? (f.warnings as unknown[]) : [],
          ),
        };
  const floorNote = planAreas.length ? secondPlanNote() : '';
  const spaces = rows(areaDoc, 'spaces');
  const roomSymbols = new PointGrid<{ x: number; y: number }>();
  if (spaces.length) {
    for (const kind of kindList)
      for (const place of kind.places) roomSymbols.add(place);
    for (const spot of spots) if (spot.keyed) roomSymbols.add(spot);
  }
  // How many of each kind lie in each room, in the order of kindList.
  const inRoom = spaces.map((s) =>
    kindList.map(
      (k) => k.places.filter((p) => insideRing(p.x, p.y, s.polygon)).length,
    ),
  );
  const roomRows: Row[] = spaces.map((s, i) => {
    const counts = kindList
      .map((k, j) => ({ k, n: inRoom[i]?.[j] ?? 0 }))
      .filter((c) => c.n > 0)
      .map((c) => `${c.n} ${c.k.shape}`);
    return {
      room: text(s.room),
      area_m2: num(s.area_m2),
      centre_m2: s.centre_m2 ?? '-',
      symbols: counts.join('; ') || '-',
    };
  });
  checks.push(...roomAreasCheck(areaDoc));

  // The storeys the sheet names, read wherever they stand: a level list
  // often stands in the title column a box leaves out.
  const storeyGroups = storeysOf(
    labels,
    storeyWords(list(input.values, 'storey-word')),
    storeyBox ? [storeyBox.x0, storeyBox.y0, storeyBox.x1, storeyBox.y1] : null,
  );
  const storeyRows = storeyGroups.flatMap((g) => g.storeys);
  // The floors this sheet covers: the ones --sheet-floors gives, else those
  // its title names, read first in the title block outside the main view,
  // and never from a legend entry.
  const sheetFloors: SheetFloors | null =
    sheetFloorsGiven ??
    sheetFloorsOf(
      labels,
      storeyGroups,
      titleWords(list(input.values, 'storey-word')),
      {
        view: view?.box ?? null,
        legend: legendBox
          ? {
              x0: legendBox[0],
              y0: legendBox[1],
              x1: legendBox[2],
              y1: legendBox[3],
            }
          : null,
      },
    );
  const storeysLine = storeysText(
    storeyGroups,
    storeyBox !== null,
    sheetFloors,
  );
  // The tag series on the plan, outside the legend and the boxes left
  // out, each with whether a legend label writes it.
  const inLegend = (l: Label, margin: number) => {
    if (!legendBox) return false;
    const x = (l.x0 + l.x1) / 2;
    const y = (l.y0 + l.y1) / 2;
    return (
      x >= legendBox[0] - margin &&
      x <= legendBox[2] + margin &&
      y >= legendBox[1] - margin &&
      y <= legendBox[3] + margin
    );
  };
  const points = numberedPoints(
    sheet,
    labels.filter(
      (l) =>
        !inLegend(l, 0) &&
        !excluded.some((b) => inBox(b, (l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2)),
    ),
    // As `tags` reads them: an id pairs with a size in a tag frame, a
    // referenced plan's frames among them, and a letter alone or a number
    // with a sub-number is a tag where it shares a frame with its size.
    tagFrames(sheet, { xrefs: true }),
    {
      min: positiveInt(input.values, 'id-series-min', 3, 1000),
      reach: paperMm(positiveNumber(input.values, 'reach', 5, 100)),
    },
  );
  const series = tagSeriesOf(
    points.tags,
    legendBox ? labels.filter((l) => inLegend(l, LEGEND_MARGIN)) : null,
  ).map((s) => {
    if (!points.active.has(s.series)) return s;
    const table = points.extra.ids?.filter((r) => r.series === s.series) ?? [];
    const { numbers, missing } = sequence(table.map((r) => r.number));
    const shared = points.tags
      .filter((t) => t.series === s.series && tagIds(t.id).length > 1)
      .map((t) => ({
        x: Math.round(t.x),
        y: Math.round(t.y),
        ids: tagIds(t.id),
      }));
    if (missing.length)
      checks.push({
        check: 'missing_ids',
        result: 'look',
        detail: `${s.series} skips ${missing.join(', ')}. Check the drawing before counting.`,
      });
    return {
      ...s,
      ids: table.map((r) => r.id),
      ...(numbers.length ? { numbers } : {}),
      ...(missing.length ? { missing } : {}),
      ...(shared.length ? { shared_points: shared } : {}),
    };
  });
  for (const t of points.extra.ambiguous_ids ?? [])
    checks.push({
      check: 'ambiguous_ids',
      result: 'look',
      detail: `${t.id} at ${t.x},${t.y} may be a range. Left out.`,
    });
  const seriesLine = (list: typeof series) =>
    list
      .slice(0, SERIES_SHOWN)
      .map(
        (t) =>
          `${SERIES_NAMES[t.series] ?? t.series}: ${plural(t.count, 'tag')} (${t.ids.slice(0, 4).join(', ')}${t.ids.length > 4 ? '…' : ''}) ${t.sizes.slice(0, 4).join(', ')}`,
      )
      .join('; ') +
    (list.length > SERIES_SHOWN
      ? `; ${list.length - SERIES_SHOWN} more series, --save holds them all`
      : '');
  const unwritten = series.filter((t) => t.legend === false);
  // Risers written as one label (a series, a size and a direction word, as
  // `tags` reads them), outside the legend and the boxes left out: bill
  // names those no --counts save counts.
  const risers = findRisers(
    labels.filter(
      (l) =>
        !inLegend(l, 0) &&
        !excluded.some((b) => inBox(b, (l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2)),
    ),
    riserWords(input),
  );

  // Rank after counting labels, tags and legend marks. A skipped outline
  // alone must never create a measured total or a question in the bill.
  if (skipped.length) {
    const priority = new Set(
      samplesForOverlay.filter((s) => s.shape !== 'line').map((s) => s.layer),
    );
    const tagged = new Set(
      [...points.tags, ...risers].map((t) => `${t.x},${t.y}`),
    );
    const frames = new Set(points.tags.map((t) => t.frame?.layer));
    for (const [i, layer] of sheet.layers.entries())
      if (frames.has(layer.name)) priority.add(i);
    for (const layer of countedLayers) priority.add(layer);
    const rooms = new Set(
      spaces.map((s) => countText(text(s.room))).filter(Boolean),
    );
    for (const l of labels) {
      const x = (l.x0 + l.x1) / 2,
        y = (l.y0 + l.y1) / 2;
      if (inLegend(l, 0) || excluded.some((b) => inBox(b, x, y))) continue;
      if (tagged.has(`${x},${y}`) || rooms.has(countText(l.text)))
        priority.add(l.layer);
    }
    priority.delete(-1);
    skipped.sort(
      (a, b) =>
        Number(priority.has(b.layer)) - Number(priority.has(a.layer)) ||
        b.longest - a.longest,
    );
  }
  const skippedRows = (n: number) =>
    skipped.length
      ? {
          frames_listed: listed,
          framed_skipped: skipped.slice(0, n).map((k) => k.row),
          ...(skipped.length > n
            ? { framed_skipped_more: skipped.length - n }
            : {}),
        }
      : input.values['frames-listed']
        ? { frames_listed: listed }
        : {};

  // Where this summary reads the plan: inside the main view, and in no
  // legend or symbol key.
  const notPlan: Box[] = [
    ...(legendBox
      ? [
          {
            x0: legendBox[0] - LEGEND_MARGIN,
            y0: legendBox[1] - LEGEND_MARGIN,
            x1: legendBox[2] + LEGEND_MARGIN,
            y1: legendBox[3] + LEGEND_MARGIN,
          },
        ]
      : []),
    ...cutRows,
    ...keyBoxes.map((k) => k.box),
  ];
  const inPlan = (x: number, y: number): boolean =>
    (!view || inBox(view.box, x, y)) && !notPlan.some((a) => inBox(a, x, y));
  // The labels in the plan that start with a system's name, or with the
  // code its legend caption starts with, followed by a number or size
  // (SW-12, SWØ100 UP): its own tags. Each goes to the system with the
  // longest such name.
  const nameLabelsOf = (
    names: readonly string[],
  ): Map<string, Array<{ text: string; x: number; y: number }>> => {
    const out = new Map<
      string,
      Array<{ text: string; x: number; y: number }>
    >();
    for (const l of labels) {
      if (
        ambiguousLabel(l.text) ||
        !inPlan((l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2)
      )
        continue;
      let best = '';
      let reach = 0;
      for (const g of names) {
        const code = captionCode(g);
        const n = Math.max(
          startsWithName(l.text, g),
          code ? startsWithName(l.text, code) : 0,
        );
        if (n > reach) {
          best = g;
          reach = n;
        }
      }
      if (best)
        out.set(best, [
          ...(out.get(best) ?? []),
          { text: l.text.trim(), x: (l.x0 + l.x1) / 2, y: (l.y0 + l.y1) / 2 },
        ]);
    }
    return out;
  };
  // A colour the legend does not list that --system names, whose labels
  // lie on fewer of its runs than bill files a colour by (LABEL_RUNS, as
  // `bill --min-label-runs` sets it), is asked, as bill asks about such a
  // colour no one named: a continuation of another floor's pipe, or a pipe
  // crossing a labelled one, reads so. Its evidence is kept for bill, which
  // asks the owner with it. A colour with no label along it, a layer, and a
  // system whose own tags (SW-1, SW-12) lie by LABEL_RUNS or more of its
  // runs (the sheet names it) are the caller's to name, as before.
  const askedEvidence = new Map<Row, Json>();
  const tagged = nameLabelsOf(systems.map((r) => text(r.system)));
  // A tag is the system's own where the measured run nearest it, of any
  // colour, is the system's: a label on another colour's pipe that starts
  // with the name does not name this one. Its tags name it when they lie
  // by LABEL_RUNS or more of its runs, as its labels must for bill.
  const allRuns = [...rows(measureDoc, 'runs'), ...planRuns].flatMap((r) => {
    const from = r.from as number[] | undefined;
    const to = r.to as number[] | undefined;
    return from && to ? [{ group: text(r.group), from, to }] : [];
  });
  const nearestRun = (x: number, y: number): number => {
    let best = -1;
    let far = Number.POSITIVE_INFINITY;
    for (const [i, r] of allRuns.entries()) {
      const ax = r.from[0] ?? 0;
      const ay = r.from[1] ?? 0;
      const dx = (r.to[0] ?? 0) - ax;
      const dy = (r.to[1] ?? 0) - ay;
      const len = dx * dx + dy * dy;
      const t = len
        ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len))
        : 0;
      const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
      if (d < far) {
        far = d;
        best = i;
      }
    }
    return best;
  };
  for (const s of systems) {
    const group = text(s.system);
    const selector = text(s.selector);
    if (
      basisOf(group) !== 'flag' ||
      !selector.includes('@#') ||
      legendColour(selector)
    )
      continue;
    const along = alongOf(group, selector);
    // A duct's size stands alone on each length of it. It names no system,
    // so a run with nothing else on it raises no doubt about whose it is.
    const runs = labelRunsOf(group, along).filter(
      (set) =>
        !ductSystem(group, [selector]) ||
        set.some((i) => !bareSize(text(along[i]?.label))),
    );
    if (!runs.length || runs.length >= LABEL_RUNS) continue;
    const tagRuns = new Set(
      (tagged.get(group) ?? [])
        .map((l) => nearestRun(l.x, l.y))
        .filter((i) => allRuns[i]?.group === group),
    );
    if (tagRuns.size >= LABEL_RUNS) continue;
    s.asked = `labels on ${runs.length} of its runs, under ${LABEL_RUNS}, on a colour the legend does not list: bill asks the owner and keeps it out of the totals until --confirm '${group}'`;
    // Measure resolves the combined group, even for repeated --system flags.
    // A literal layer can span several of those flag values.
    const parts: string[] = [];
    const picks = selector.includes('+')
      ? pickLayers(sheet, selector, parts)
      : [];
    askedEvidence.set(s, {
      ...(parts.length
        ? {
            selector_parts: parts.map((part, i) => ({
              selector: part,
              layer: picks[i]?.name,
            })),
          }
        : {}),
      labels: labelsOf(group, selector),
      labels_name: labelsNameOf(selector),
      labelled_m: labelledOf(group),
      run_labels: along,
      label_runs: runs,
    });
  }
  if (askedEvidence.size) {
    for (const s of systems) s.asked ??= '-';
    checks.push({
      check: 'asked systems',
      result: 'look',
      detail: [...askedEvidence.keys()]
        .map((s) => `${text(s.system)} ${num(s.length_m)} m: ${text(s.asked)}`)
        .join('; '),
    });
  }
  // Boxes that leave out all of a system's measured length on the sheet
  // are refused, short run or long, unless all of that length lies where
  // this summary read no plan: in the legend, in a symbol key, or outside
  // the main view (the title strip, a key plan there, the margin).
  // --main-view, --legend and --key move those areas where they are misread.
  // Boxes that leave out the whole drawing are taken, as excluded_pipe says:
  // bill then takes no metres for the floor.
  const emptied: Array<{
    system: string;
    length_m: number;
    why: string;
    reason?: string;
  }> = [];
  // A --system that takes a legend row's colour leaves that row to it: the
  // legend system is measured only as the --system's selector takes it. A
  // selector that measures under --legend-style-m metres, where the legend
  // system's runs in the plan are drawn in its own sample's style, at least
  // that many metres of them, drops the legend system's pipe from every
  // system and total (a `band` or style selector over a line drawn thinner,
  // say). Refused as --empties is for such runs, whatever its reason: that
  // pipe is the legend system's.
  const styleRule = `--empties takes no reason for such a run inside the main view${view ? ` (${boxFlag(view.box)})` : ". No main view was read on this sheet: give the plan's field with --main-view, and a box outside it is taken"}. --legend-style-m <m> sets the least length refused, default ${LEGEND_STYLE_M}.`;
  if (scale && legendRows.length) {
    const measuredOf = (g: string): number =>
      num(
        rows(wholeDoc ?? measureDoc, 'groups').find((x) => text(x.group) === g)
          ?.length_m,
      );
    const flaggedGroups = [...named].filter(([, n]) => n.basis === 'flag');
    let flagEntries: LegendEntry[] | null = null;
    const ownStyle: string[] = [];
    for (const [g, n] of flaggedGroups) {
      const m = measuredOf(g);
      if (m >= legendStyleM) continue;
      const picks = namedSystems.find((f) => f.spec === n.selector)?.picks;
      if (!picks) continue;
      for (const r of legendRows) {
        const pick = colourPick(text(r.layer), text(r.color));
        if (!picks.some((b) => picksOverlap(pick, b))) continue;
        const selector = `${text(r.layer)}@${text(r.color)}`;
        const system = captionName(text(r.text));
        flagEntries ??= legendEntries(
          {
            values: {
              ...shared,
              ...(legendGiven ? { region: legendGiven } : {}),
            },
            positionals: [file],
            tokens: [],
            io,
          },
          sheet,
        );
        const styles = flagEntries
          .filter(
            (e) =>
              `${sheet.layers[e.layer]?.name ?? NO_LAYER}@${colorHex(e.color)}` ===
              selector,
          )
          .flatMap((e) => sampleStyle(sheet.strokes, e));
        if (!styles.length) continue;
        let strokes: Stroke[] = [];
        try {
          const own = pickLayers(sheet, selector);
          strokes = sheet.strokes.filter((s) => own.some((p) => takes(p, s)));
        } catch {
          continue;
        }
        const doc = await run(
          measure,
          {
            group: [`legend=${selector}`],
            exclude: [...legendBoxes, ...viewBoxes],
          },
          `legend style ${ownStyle.length + 1}`,
        );
        const plan: MeasuredRun[] = rows(doc, 'runs').flatMap((x) => {
          const from = x.from as number[] | undefined;
          const to = x.to as number[] | undefined;
          if (!from || !to || num(x.length_m) <= 0) return [];
          const mx = ((from[0] ?? 0) + (to[0] ?? 0)) / 2;
          const my = ((from[1] ?? 0) + (to[1] ?? 0)) / 2;
          return inPlan(mx, my)
            ? [
                {
                  from,
                  to,
                  length_m: num(x.length_m),
                  ...(num(x.edges) ? { edges: num(x.edges) } : {}),
                },
              ]
            : [];
        });
        const inStyle = runsInStyle(strokes, plan, styles);
        const styleM = inStyle.reduce((t, x) => t + x.length_m, 0);
        if (styleM < legendStyleM) continue;
        const longest = [...inStyle].sort((a, b) => b.length_m - a.length_m)[0];
        const at = (q: number[]) =>
          `${Math.round(q[0] ?? 0)},${Math.round(q[1] ?? 0)}`;
        const words = [...new Set(styles.map(styleWords))].join(' or ');
        ownStyle.push(
          `${system} is drawn in its legend style here (${round(styleM, 2)} m in ${plural(inStyle.length, 'run')}, ${words}${longest ? `, the longest from ${at(longest.from)} to ${at(longest.to)}` : ''}), and --system ${g} measures ${round(m, 2)} m of its colour`,
        );
      }
    }
    if (ownStyle.length)
      throw usage(
        `${ownStyle.join('; ')}: a run in a legend system's own style is that system's pipe. Keep it (drop or widen the --system), and ask in the answer if it puzzles you; ${styleRule}`,
      );
  }
  const legendGroup = (g: string): boolean => {
    if (!isAssigned(g)) return false;
    const system = named.get(g);
    if (system?.basis !== 'flag') return true;
    const picks =
      namedSystems.find((f) => f.spec === system.selector)?.picks ?? [];
    return [
      ...legendRows.map((r) => colourPick(text(r.layer), text(r.color))),
      ...cutRows.map((r) =>
        colourPick(sheet.layers[r.layer]?.name ?? NO_LAYER, colorHex(r.color)),
      ),
      ...(fromSheet?.systems ?? []).flatMap((r) => r.picks),
    ].some((pick) => picks.some((p) => picksOverlap(pick, p)));
  };
  const refuseEmptyLegend = (g: string, m: number): never => {
    throw usage(
      `--empties would leave out all of legend system ${g} (${round(m, 2)} m) on this sheet. Keep its measured length, or use bill --outside-legend if the drawing identifies another scope.`,
    );
  };
  if (wholeDoc && excludedM && allOut(excludedM) && emptiesGiven.length) {
    const measured = rows(wholeDoc, 'groups').filter(
      (g) => num(g.length_m) > 0 && legendGroup(text(g.group)),
    );
    const given = emptiesOf(
      emptiesGiven,
      measured.map((g) => text(g.group)),
    );
    const first = measured.find((g) =>
      given.named.some((e) => e.system === text(g.group)),
    );
    if (first) refuseEmptyLegend(text(first.group), num(first.length_m));
  }
  if (wholeDoc && !(excludedM && allOut(excludedM))) {
    const byGroup = (doc: Json | null) =>
      new Map(rows(doc, 'groups').map((g) => [text(g.group), num(g.length_m)]));
    const keptBy = byGroup(measureDoc);
    const gone = [...byGroup(wholeDoc)].filter(
      ([g, m]) => isAssigned(g) && m > 0 && round(keptBy.get(g) ?? 0, 2) === 0,
    );
    // What of each emptied system lies in the plan: its runs, measured
    // without the boxes, whose middle is inside the main view and in no
    // legend or key. None there, and the boxes took only a key plan, title
    // strip, margin, legend or key, however far they reach.
    // Keep audit groups distinct even if a system is named for a selector.
    const planBy = new Map<string | symbol, MeasuredRun[]>();
    const measuredSelectors = new Set(
      rows(wholeDoc, 'groups').map((r) => selectorOf(text(r.group))),
    );
    const addRun = (g: string | symbol, r: Json) => {
      const from = r.from as number[] | undefined;
      const to = r.to as number[] | undefined;
      if (!from || !to) return;
      const x = ((from[0] ?? 0) + (to[0] ?? 0)) / 2;
      const y = ((from[1] ?? 0) + (to[1] ?? 0)) / 2;
      if (!inPlan(x, y) || num(r.length_m) <= 0) return;
      const plan = planBy.get(g) ?? [];
      plan.push({
        from,
        to,
        length_m: num(r.length_m),
        ...(num(r.edges) ? { edges: num(r.edges) } : {}),
      });
      planBy.set(g, plan);
    };
    for (const r of rows(wholeDoc, 'runs')) addRun(text(r.group), r);
    for (const [selector, runs] of auditRuns) {
      if (measuredSelectors.has(selector)) continue;
      const audit = Symbol(selector);
      for (const r of runs) addRun(audit, r);
    }
    // A box at least --part-mm wide both ways on paper, within the main
    // view, splits off a part of the plan, such as the flats or a public
    // core billed apart: a system drawn only in the other part is emptied
    // on purpose. A box over a run drawn by eye is a few mm across.
    const mid = (r: { from: number[]; to: number[] }): [number, number] => [
      ((r.from[0] ?? 0) + (r.to[0] ?? 0)) / 2,
      ((r.from[1] ?? 0) + (r.to[1] ?? 0)) / 2,
    ];
    const part = partMm / MM_PER_PT;
    const partBoxes = excluded
      .map((b) =>
        view
          ? {
              x0: Math.max(b.x0, view.box.x0),
              y0: Math.max(b.y0, view.box.y0),
              x1: Math.min(b.x1, view.box.x1),
              y1: Math.min(b.y1, view.box.y1),
            }
          : b,
      )
      .filter((b) => b.x1 - b.x0 >= part && b.y1 - b.y0 >= part);
    const empties = emptiesOf(emptiesGiven, [...byGroup(wholeDoc).keys()]);
    const { unknown } = empties;
    if (unknown.length)
      throw usage(
        `--empties ${unknown.join(', ')} ${unknown.length === 1 ? 'names no system' : 'name no systems'} of this sheet: give a system as the systems line writes it`,
      );
    if (empties.blank.length)
      throw usage(
        `--empties ${empties.blank.join(', ')}= gives no reason after the =: write the reason a render shows, as --empties '<system>=<reason>'`,
      );
    const emptiedOf = (g: string): Emptied | undefined =>
      empties.named.find((e) => e.system === g);
    const namedEmpty = (g: string) => emptiedOf(g) !== undefined;
    // A system's own labels on the sheet: its own tags in the plan
    // (nameLabelsOf), and the size labels `measure` places along its runs, without the boxes
    // (the reach that gives labelled_m). Either says the runs are its pipe.
    const systemNames = [...byGroup(wholeDoc).keys()].filter(isAssigned);
    const byName = nameLabelsOf(systemNames);
    const ownLabels = (g: string): { count: number; text: string } => {
      const ofName = (byName.get(g) ?? []).map((l) => l.text);
      const along = rows(wholeDoc, 'run_labels').filter(
        (l) => text(l.group) === g && !ofName.includes(text(l.label).trim()),
      );
      const count =
        ofName.length + along.reduce((t, l) => t + num(l.labels), 0);
      const texts = [
        ...new Set([...ofName, ...along.map((l) => text(l.label).trim())]),
      ];
      const more = texts.length - OWN_LABELS_SHOWN;
      return {
        count,
        text: `${texts.slice(0, OWN_LABELS_SHOWN).join(', ')}${more > 0 ? ` and ${more} more` : ''}`,
      };
    };
    // A legend system's runs in its own sample's style, of those the
    // boxes leave out: their metres and where the longest lies. Null for a
    // system the caller named with --system, which has no sample; 'unread'
    // for one whose sample is on no row of this sheet's legend.
    let entries: LegendEntry[] | null = null;
    const legendStyleOf = (
      g: string,
      plan: MeasuredRun[],
    ): { m: number; text: string } | 'unread' | null => {
      const own = named.get(g);
      if (own?.basis === 'flag') return null;
      // A band group measure made from a swatch legend is the swatch's
      // colour drawn as a band: its sample's style.
      let taken = plan;
      let styles: LineStyle[] = [{ width: null, dash: BAND }];
      if (own) {
        if (own.basis === 'legend-from') return 'unread';
        entries ??= legendEntries(
          {
            values: {
              ...shared,
              ...(legendGiven ? { region: legendGiven } : {}),
            },
            positionals: [file],
            tokens: [],
            io,
          },
          sheet,
        );
        const found = entries
          .filter(
            (e) =>
              `${sheet.layers[e.layer]?.name ?? NO_LAYER}@${colorHex(e.color)}` ===
              own.selector,
          )
          .flatMap((e) => sampleStyle(sheet.strokes, e));
        if (!found.length) return 'unread';
        styles = found;
        let strokes: Stroke[] = [];
        try {
          const picks = pickLayers(sheet, own.selector);
          strokes = sheet.strokes.filter((s) => picks.some((p) => takes(p, s)));
        } catch {
          return 'unread';
        }
        taken = runsInStyle(strokes, plan, styles);
      }
      const m = taken.reduce((t, r) => t + r.length_m, 0);
      const longest = [...taken].sort((a, b) => b.length_m - a.length_m)[0];
      const at = (p: number[]) =>
        `${Math.round(p[0] ?? 0)},${Math.round(p[1] ?? 0)}`;
      const words = [...new Set(styles.map(styleWords))].join(' or ');
      return {
        m,
        text: `${g} is drawn in its legend style here (${round(m, 2)} m in ${plural(taken.length, 'run')}, ${words}${longest ? `, the longest from ${at(longest.from)} to ${at(longest.to)}` : ''})`,
      };
    };
    const ownCount = (n: number): string =>
      `${n} of its own label${n === 1 ? '' : 's'}`;
    const labelled = `a labelled run or band is that system's pipe whatever its drawn width`;
    for (const g of systemNames.filter(namedEmpty)) {
      const own = ownLabels(g);
      if (own.count)
        throw usage(
          `${g} carries ${ownCount(own.count)} on this sheet (${own.text}); ${labelled}. File doubts as a question; --empties takes only a system with no labels of its own.`,
        );
    }
    if (gone.length) {
      const ownStyle: string[] = [];
      const lost = gone.filter(([g, m]) => {
        const plan = planBy.get(g) ?? [];
        const given = emptiedOf(g);
        if (!plan.length) {
          if (given && legendGroup(g)) refuseEmptyLegend(g, m);
          return false;
        }
        if (given) {
          // Runs in a legend system's own sample style, in the plan, are its
          // pipe whatever reason is given. A fill in its colour, or a part
          // of the plan split off, is not such a run.
          const style =
            isFill(plan) ||
            plan.every((r) => partBoxes.some((b) => inBox(b, ...mid(r))))
              ? null
              : legendStyleOf(g, plan);
          const styleM = style && style !== 'unread' ? style.m : 0;
          if (style && style !== 'unread' && styleM >= legendStyleM) {
            ownStyle.push(style.text);
            return false;
          }
          if (legendGroup(g)) refuseEmptyLegend(g, m);
          if (given.reason) {
            emptied.push({
              system: g,
              length_m: round(m, 2),
              why: `named by --empties: ${given.reason}`,
              reason: given.reason,
            });
            return false;
          }
          emptied.push({
            system: g,
            length_m: round(m, 2),
            why: `named by --empties${style === 'unread' ? "; its legend sample is on no row of this sheet's legend, so its runs were not checked against the sample's style" : ''}`,
          });
          return false;
        }
        if (isFill(plan)) {
          emptied.push({
            system: g,
            length_m: round(m, 2),
            why: 'a fill or symbol in its colour, not pipe',
          });
          return false;
        }
        if (plan.every((r) => partBoxes.some((b) => inBox(b, ...mid(r))))) {
          emptied.push({
            system: g,
            length_m: round(m, 2),
            why: `in a part of the plan the boxes split off, a box at least ${partMm} mm across`,
          });
          return false;
        }
        return true;
      });
      if (ownStyle.length)
        throw usage(
          `${ownStyle.join('; ')}: a run in a legend system's own style is that system's pipe. Keep it, and ask in the answer if it puzzles you; ${styleRule}`,
        );
      if (lost.length)
        throw usage(
          `The boxes leave out all of ${lost
            .map(([g, m]) => `${g} (${round(m, 2)} m)`)
            .join(
              ', ',
            )} on this sheet. Exclude only a legend, key plan or title area; file a false run with --assign.${view ? '' : " No main view was read on this sheet: give the plan's field with --main-view, and a box outside it is taken."} If the sheet draws none of it as pipe, only as a symbol or fill in its colour, name it with --empties '<system>'.`,
        );
    }
    // Boxes inside the main view, other than a part of the plan, that leave
    // out --cut-share or more of the drawn length across the plan:
    // each run's stretch inside them, a fill or symbol in its colour aside.
    const cutBoxes = excluded
      .map((b) =>
        view
          ? {
              x0: Math.max(b.x0, view.box.x0),
              y0: Math.max(b.y0, view.box.y0),
              x1: Math.min(b.x1, view.box.x1),
              y1: Math.min(b.y1, view.box.y1),
            }
          : b,
      )
      .filter(
        (b) =>
          b.x1 > b.x0 &&
          b.y1 > b.y0 &&
          !(b.x1 - b.x0 >= part && b.y1 - b.y0 >= part),
      );
    if (cutBoxes.length) {
      // measure saves thousandths of a metre. Add whole millimetres so
      // equal shares stay equal at the refusal boundary.
      let drawnMm = 0;
      let outMm = 0;
      const affected = new Set<string>();
      for (const [group, plan] of planBy) {
        const cut = plan.map((r) => ({
          ...r,
          share: shareInBoxes(r.from, r.to, cutBoxes),
        }));
        const fill = isFill(cut.filter((r) => r.share >= 0.5));
        for (const r of cut) {
          if (fill && r.share >= 0.5) continue;
          const mm = Math.round(r.length_m * 1000);
          drawnMm += mm;
          outMm += mm * r.share;
          if (r.share > 0 && typeof group === 'string') affected.add(group);
        }
      }
      // Intersecting a run can subtract two fractions (e.g. 0.7 - 0.2).
      // Allow a few units of floating-point error at the cut boundary.
      const share = drawnMm ? outMm / drawnMm : 0;
      if (share + 8 * Number.EPSILON >= cutShare / 100) {
        const out = outMm / 1000;
        const drawn = drawnMm / 1000;
        for (const g of systemNames) {
          if (!affected.has(g)) continue;
          const own = ownLabels(g);
          if (!own.count) continue;
          throw usage(
            `The boxes leave out ${Math.round((out / drawn) * 100)}% of the drawn length (${round(out, 2)} of ${round(drawn, 2)} m) in the plan, including ${g}, which carries ${ownCount(own.count)} on this sheet (${own.text}). Exclude only a legend, key plan or title area, or a part of the plan at least ${partMm} mm across both ways. Check any suspected repeat before excluding it.${view ? '' : " No main view was read on this sheet: give the plan's field with --main-view, and a box outside it is taken."} --cut-share <percent> sets the share, default ${CUT_SHARE}.`,
          );
        }
      }
    }
  }

  // Only the runs measured together at the main scale. Other scales and
  // detail views have already been set apart by viewsApart.
  const repeatArea = {
    region: null,
    exclude: [
      ...excluded,
      ...legendAreas,
      ...keyBoxes.map((k) => k.box),
      ...apart.map((v) => v.box),
    ],
  };
  const repeated = repeatedViews(
    warning.scale_warning ? [] : geometry.filter((r) => isAssigned(r.group)),
    labels.filter((l) =>
      inArea(repeatArea, (l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2),
    ),
    paperMm(repeatReach),
    paperMm(repeatTolerance),
  );
  const repeats = (repeated ?? []).map((r) => ({
    system: r.system,
    id: r.id,
    ends: r.ends,
    drawings: r.places.length,
    places: r.places,
  }));
  if (repeats.length || !repeated)
    checks.push({
      check: 'repeated views',
      result: repeated ? 'look' : 'unchecked',
      detail: repeated
        ? `${plural(repeats.length, 'run')} drawn more than once by ID and both ends (reach ${repeatReach} mm, span within ${repeatTolerance} mm on paper). All copies measured. Check repeated_views and exclude confirmed repeats before billing.`
        : 'Too many nearby labels to check for repeated views.',
      next: 'Run `drawing-axi render <file.pdf> --labels --grid --out <file.png>` to compare the runs',
    });
  const shown = await picture({ labels: true, grid: true });
  // Last of the checks, so every other keeps its place.
  if (cutCheck) checks.push(cutCheck);
  const passed = checks.filter((c) => c.result === 'pass').length;
  const open = checks.filter((c) => c.result !== 'pass').length;
  const total = systems.reduce((t, s) => t + num(s.length_m), 0);
  const secondPlans = planGroups.length ? secondPlanNote() : '';
  const written =
    xlsxFlag === undefined
      ? null
      : writeWorkbook(
          input,
          xlsxFlag,
          workbookTables({
            systems,
            sizes,
            unassigned,
            setAside,
            excludedRuns,
            unassignedM,
            unassignedShare: totals?.unassigned_share_pct ?? 0,
            spaces,
            roomRows,
            inRoom,
            kindList,
            symbolRows,
            checks,
            viewRows,
            about: [
              { item: 'file', value: name },
              { item: 'page', value: `${sheet.page} of ${sheet.pages}` },
              { item: 'scale', value: scale ? scaleLine(scale) : 'not stated' },
              {
                item: 'sheet',
                value: `${sheetSize(sheet)}${scale ? `, covering ${round(sheet.width / scale.ptPerM, 1)} x ${round(sheet.height / scale.ptPerM, 1)} m` : ''}`,
              },
              ...(excluded.length
                ? [
                    {
                      item: 'left out',
                      value: excluded.map(boxText).join('; '),
                    },
                  ]
                : []),
              ...(systems.length
                ? [{ item: 'systems total m', value: round(total, 2) }]
                : []),
              ...(warning.scale_warning
                ? [{ item: 'scale_warning', value: warning.scale_warning }]
                : []),
              ...(kindList.length
                ? [
                    {
                      item: 'symbols counted',
                      value: kindList.reduce((t, k) => t + k.count, 0),
                    },
                  ]
                : []),
              ...(spaces.length
                ? [
                    {
                      item: 'rooms total area_m2',
                      value: round(
                        roomRows.reduce((t, r) => t + num(r.area_m2), 0),
                        2,
                      ),
                    },
                    {
                      item: 'rooms total centre_m2',
                      value: roomRows.every(
                        (r) => typeof r.centre_m2 === 'number',
                      )
                        ? round(
                            roomRows.reduce((t, r) => t + num(r.centre_m2), 0),
                            2,
                          )
                        : null,
                    },
                  ]
                : []),
              ...(areaDoc
                ? [
                    { item: 'gross m²', value: num(areaDoc.gross_m2) },
                    { item: 'net m²', value: num(areaDoc.net_m2) },
                  ]
                : []),
              { item: 'checks', value: `${passed} pass, ${open} open` },
            ],
          }),
        );
  const notRead = [...gaps, ...unreadText(sheet)];
  // The rows shown, fewest symbol kinds and systems first given up, so no
  // field is cut; --save and --full hold every row.
  // Even the shortest inspection row uses more than 80 characters. Avoid
  // rendering a whole large save while fitting the short answer.
  let framesShown = full
    ? listed
    : Math.min(skipped.length, listed, Math.ceil(OUTPUT_LIMIT / 80));
  const recordOf = (
    symbolsShown: number,
    systemsShown: number,
    roomsShown: number,
    sizesShown = sizes.length,
    // Without the lines for pipe outside the main view and for legend rows
    // the --legend box leaves out, to fit the rest as it fits without them.
    bare = false,
  ): Row => ({
    summary: [
      scale ? `1:${scale.ratio}` : 'no scale',
      doubtful && !(anyNamed && systems.length)
        ? `legend not confirmed (${plural(candidateRows.length, 'candidate line')}): no system measured`
        : systems.length && (total > 0 || !unassigned.length)
          ? `${plural(systems.length, anyNamed ? 'system' : unassigned.length ? 'legend system' : 'system')} ${round(total, 1)} m${anyNamed ? ` (${systems.filter((r) => r.basis !== 'legend').length} named by --system or --legend-from)` : ''}${warning.scale_warning ? ' (provisional)' : ''}${secondPlans}`
          : unassigned.length
            ? anyNamed
              ? 'no named or legend system measured'
              : 'no legend system measured'
            : 'no systems measured',
      unassigned.length
        ? `${unlistedText(unassigned)} ${anyNamed ? 'in no system' : 'not in the legend'}, ${unassignedM} m unassigned (${unassignedShare}), in no total`
        : null,
      ...viewRows
        .filter((_, i) => apart[i]?.detail)
        .map((r) => `${text(r.view).split(',')[0]} ${num(r.length_m)} m apart`),
      outside.length && !bare
        ? `${round(
            outside.reduce((t, p) => t + p.m, 0),
            1,
          )} m outside the main view (a key plan or title area?)`
        : null,
      plural(kindList.length, 'symbol kind'),
      spaces.length ? plural(spaces.length, 'room') : null,
      `checks: ${passed} pass, ${bare ? open - (outside.length ? 1 : 0) - (cutCheck ? 1 : 0) : open} open`,
    ]
      .filter(Boolean)
      .join('; '),
    unassigned_note: unassignedNote,
    outside_view: bare ? null : outsideText,
    resemblance: resembleShown ? resembleLine : null,
    file: name,
    page: `${sheet.page} of ${sheet.pages}`,
    scale: scale ? scaleLine(scale) : 'not stated',
    sheet: `${sheetSize(sheet)}${scale ? `, covering ${round(sheet.width / scale.ptPerM, 1)} x ${round(sheet.height / scale.ptPerM, 1)} m` : ''}`,
    legend_box: legendBox ? legendBox.join(',') : null,
    legend_from: legendSheet
      ? `${legendSheet.file} page ${legendSheet.page}: ${plural(legendSheet.rows.length, 'legend row')}, ${fromSheet?.systems.length ?? 0} matched to the plan`
      : null,
    ...(legendGiven ? { legend_given: legendGiven } : {}),
    ...(doubtful
      ? {
          legend_candidates: candidateRows,
          legend_candidates_box: text(legendDoc?.box) || null,
        }
      : {}),
    excluded: excludedLine(excluded),
    excluded_pipe: excludedM ? excludedPipe(excludedM) : null,
    ...(styleFlag === undefined ? {} : { legend_style_m: legendStyleM }),
    ...(excludedRuns.length ? { excluded_runs: excludedRuns } : {}),
    open_pipe: opened.length ? openLine(opened) : null,
    emptied: emptied.length
      ? `${emptied.map((e) => `${e.system} ${e.length_m} m (${e.why})`).join('; ')}: the boxes leave out all of ${emptied.length === 1 ? 'it' : 'them'} on this sheet`
      : null,
    totals,
    ...(conflicts.length
      ? { size_conflicts: full ? conflicts : conflicts.slice(0, 8) }
      : {}),
    ...(sizingSettings?.reach_labels
      ? {
          settings: {
            reach_mm: sizingSettings.reach_mm,
            reach_labels: sizingSettings.reach_labels,
          },
        }
      : {}),
    ...(proposals.length
      ? { size_proposals: full ? proposals : proposals.slice(0, bare ? 1 : 4) }
      : {}),
    ...(missedSizes.some((l) => l.runs)
      ? {
          unplaced: missedSizes
            .filter((l) => l.runs)
            .slice(0, full ? undefined : bare ? 1 : 4),
        }
      : {}),
    ...(full
      ? itemFields
      : Object.fromEntries(
          Object.entries(itemFields).map(([key, value]) => [
            key,
            Array.isArray(value)
              ? value
                  .slice(0, bare ? 1 : 4)
                  .map((r) =>
                    r.places ? { ...r, places: r.places.slice(0, 1) } : r,
                  )
              : value,
          ]),
        )),
    ...skippedRows(framesShown),
    ...(setAside.length
      ? { set_aside: full ? setAside : setAside.slice(0, UNASSIGNED_ROWS) }
      : {}),
    systems: systems.length ? systems.slice(0, systemsShown) : null,
    systems_more:
      systems.length > systemsShown
        ? `${systems.length - systemsShown} more, use --save or --full`
        : null,
    sizes:
      sizesShown > 0 && systemsShown >= systems.length
        ? sizes.slice(0, sizesShown)
        : null,
    sizes_more:
      sizes.length > sizesShown && systemsShown >= systems.length
        ? sizesShown > 0
          ? `${sizes.length - sizesShown} more, use --save or --full`
          : `${plural(sizes.length, 'size row')}, use --save or --full`
        : null,
    unassigned: unassigned.length
      ? unassigned.slice(0, full ? unassigned.length : UNASSIGNED_ROWS)
      : null,
    unassigned_more:
      !full && unassigned.length > UNASSIGNED_ROWS
        ? `${unassigned.length - UNASSIGNED_ROWS} more, use --save or --full`
        : null,
    views: viewRows.length ? viewRows : null,
    repeated_views: repeats.length
      ? (full ? repeats : repeats.slice(0, 3)).map(({ places, ...r }) => ({
          ...r,
          at: (full ? places : places.slice(0, 3))
            .map((p) => p.from.join(','))
            .join(' / '),
        }))
      : null,
    symbols: symbolRows.length ? symbolRows.slice(0, symbolsShown) : null,
    symbols_more:
      symbolRows.length > symbolsShown
        ? `${symbolRows.length - symbolsShown} more kinds, use --save or --full`
        : null,
    legend_samples: samples.length
      ? `${plural(samples.length, 'symbol')} beside legend captions, left out of the counts`
      : null,
    rooms: roomRows.length ? roomRows.slice(0, roomsShown) : null,
    rooms_more:
      roomRows.length > roomsShown
        ? `${roomRows.length - roomsShown} more rooms, use --save or --full`
        : null,
    storeys: storeysLine,
    tags_not_in_legend: unwritten.length
      ? `${seriesLine(unwritten)}: no legend label writes ${unwritten.length === 1 ? 'this series' : 'these series'}; bill asks the owner what each marks`
      : null,
    tags_unchecked:
      !legendBox && series.length
        ? `${seriesLine(series)}: no legend was read, so no series is checked against one`
        : null,
    area: areaDoc
      ? `gross ${num(areaDoc.gross_m2)} m², net ${num(areaDoc.net_m2)} m²${floorNote}${areaDoc.walls ? `; walls ${text(areaDoc.walls)}` : ''}`
      : null,
    area_warnings:
      areaDoc && rows({ w: areaDoc.warnings }, 'w').length
        ? areaDoc.warnings
        : null,
    // The main view check points at outside_view, which is printed whole, so
    // the room it takes is known and no other field gives way to it.
    checks: checks
      .filter((c) => !bare || (c.check !== 'main view' && c !== cutCheck))
      .map(({ next: _n, ...c }) =>
        c.check === 'main view'
          ? {
              ...c,
              detail: `${round(
                outside.reduce((t, p) => t + p.m, 0),
                1,
              )} m: see outside_view`,
            }
          : c,
      ),
    not_read: notRead.length ? notRead : null,
    // Last, so every line an answer shows before it keeps its place when a
    // reader cuts the answer short.
    legend_placed: placedLine,
    picture: shown
      ? text(shown.wrote) || resolvePath(input.io, outFlag as string)
      : null,
    ...(written ?? {}),
  });
  // The boxes it counts are the legend's and the caller's, not one a cut row.
  const measuredText = text(measureDoc?.settings_text).replace(
    / outside (\d+) excluded box(?:es)?$/,
    (_, n) => {
      const own = Number(n) - cutRowBoxes.length;
      return own
        ? ` outside ${plural(own, 'excluded box', 'excluded boxes')}`
        : '';
    },
  );
  const saved = save(
    input.io,
    str(input.values, 'save'),
    seal({
      ...remembered(input),
      file: name,
      page: sheet.page,
      scale: scale
        ? {
            ratio: scale.ratio,
            pt_per_m: round(scale.ptPerM, 3),
            basis: scale.basis,
            text: scaleLine(scale),
          }
        : null,
      legend_box: legendBox,
      ...(legendGiven ? { legend_given: legendGiven } : {}),
      ...(doubtful
        ? {
            legend_confirmed: false,
            legend_candidates: candidateRows,
            legend_candidates_box: boxOf(legendDoc?.box),
          }
        : {}),
      ...(excluded.length
        ? {
            excluded: excluded.map((b) => [b.x0, b.y0, b.x1, b.y1]),
          }
        : {}),
      sheet_key: sheetKey,
      ...(excludedM ? { excluded_m: excludedM.out } : {}),
      ...(styleFlag === undefined ? {} : { legend_style_m: legendStyleM }),
      ...(excludedRuns.length ? { excluded_runs: excludedRuns } : {}),
      ...(opened.length ? { open: opened, open_pipe: openLine(opened) } : {}),
      ...(emptied.length ? { emptied } : {}),
      main_view: view
        ? {
            box: [view.box.x0, view.box.y0, view.box.x1, view.box.y1].map((v) =>
              round(v, 1),
            ),
            basis: view.basis,
          }
        : null,
      ...(outside.length
        ? {
            outside_view: outside.map((p) => ({
              side: p.side,
              box: p.box.split(',').map(Number),
              length_m: p.m,
              groups: p.groups.map((g) => ({ group: g.group, length_m: g.m })),
            })),
            outside_note: outsideText,
          }
        : {}),
      legend: legendRows,
      ...(anyNamed
        ? {
            named_systems: {
              flags: flagged.map((f) => ({ system: f.name, selector: f.spec })),
              legend_from: legendSheet
                ? {
                    file: legendSheet.file,
                    page: legendSheet.page,
                    rows: legendSheet.rows,
                    matched: (fromSheet?.systems ?? []).map((m) => ({
                      system: m.name,
                      selector: m.spec,
                      left_to_flag: fromSheetTaken.includes(m),
                    })),
                    unmatched: fromSheet?.unmatched ?? [],
                    set_aside: legendSheet.aside,
                    unread: legendSheet.unread,
                  }
                : null,
              legend_lines_left_to_named: legendTaken,
              ...(namedCutRows.length
                ? { legend_rows_outside_box: namedCutRows }
                : {}),
            },
          }
        : {}),
      totals,
      ...itemFields,
      ...skippedRows(listed),
      ...annotationFields,
      ...(conflicts.length ? { size_conflicts: conflicts } : {}),
      ...(proposals.length ? { size_proposals: proposals } : {}),
      ...(missedSizes.length ? { unplaced: missedSizes } : {}),
      ...(Object.keys(sizeOptions).length ? { size_options: sizeOptions } : {}),
      ...(sizingSettings?.reach_labels ||
      viewRows.some((v) => v.settings) ||
      Object.keys(sizeOptions).length
        ? { settings: sizingSettings, sized_by: sizedBy }
        : {}),
      systems: systems.map((row) => {
        const { asked, ...r } = row;
        return {
          ...r,
          legend: (r.basis ?? 'legend') === 'legend',
          ...(asked && asked !== '-' ? { asked } : {}),
          ...askedEvidence.get(row),
        };
      }),
      sizes: sizeRows,
      ...(unassignedNote ? { unassigned_note: unassignedNote } : {}),
      unassigned: savedUnassigned,
      ...(noteFrames ? { outline_proof: outlineProof } : {}),
      ...(outlineRuns.length ? { outline_runs: outlineRuns } : {}),
      views: viewRows,
      ...(repeats.length ? { repeated_views: repeats } : {}),
      runs: assigned([...rows(measureDoc, 'runs'), ...planRuns]).map(qualified),
      symbols: kindList.map((k) => {
        const row = symbolRows.find(
          (r) =>
            r.shape === k.shape && r.size === k.size && r.style === k.style,
        );
        return {
          ...row,
          legend_shape: legendShape.get(k) ?? null,
          places: k.places,
          ...(k.overlays ? { overlays: k.overlays } : {}),
        };
      }),
      legend_samples: samples,
      ...(placedRows.length ? { legend_placed: placedRows } : {}),
      ...(keyBoxes.length
        ? {
            symbol_key: keyBoxes.map((k) => ({
              box: [k.box.x0, k.box.y0, k.box.x1, k.box.y1],
              how: k.how,
            })),
          }
        : {}),
      storeys: storeyRows.map((l) => ({
        storey: l.label,
        id: l.id,
        elevation: l.elevation,
        at: `${l.x},${l.y}`,
        ...(l.use ? { use: l.use } : {}),
      })),
      storey_groups: storeyGroups.map((g) => ({
        box: g.box,
        how: g.how,
        storeys: g.storeys.length,
      })),
      // The sheet's notes, for bill to compare between the sheets of a set.
      notes: notesOf(labels, [
        ...(legendBox ? [legendBox] : []),
        ...keyBoxes.map(
          (k) => [k.box.x0, k.box.y0, k.box.x1, k.box.y1] as const,
        ),
      ]),
      sheet_floors: sheetFloors
        ? {
            ids: sheetFloors.ids,
            text: sheetFloors.text,
            how: sheetFloors.how,
            ...(storeyGroups.length
              ? {
                  listed_elsewhere: splitListed(storeyGroups, sheetFloors.ids)
                    .elsewhere,
                }
              : {}),
          }
        : null,
      tag_series: series,
      risers: risers.map((r) => ({
        series: r.series,
        size: r.size,
        direction: r.direction,
        text: r.text,
        at: [round(r.x, 1), round(r.y, 1)],
      })),
      rooms: spaces.map((s, i) => ({ ...s, symbols: roomRows[i]?.symbols })),
      room_names: roomLabels(
        sheet,
        spaces,
        [
          ...excluded,
          ...(legendBox
            ? [
                {
                  x0: legendBox[0],
                  y0: legendBox[1],
                  x1: legendBox[2],
                  y1: legendBox[3],
                },
              ]
            : []),
          ...apart.filter((v) => v.detail).map((v) => v.box),
        ],
        roomSymbols,
      ),
      area: areaDoc
        ? {
            gross_m2: areaDoc.gross_m2,
            net_m2: areaDoc.net_m2,
            walls: areaDoc.walls ?? null,
            voids: areaDoc.voids,
            recesses: areaDoc.recesses,
            rooms: areaDoc.rooms,
            rooms_matched: areaDoc.rooms_matched,
            warnings: areaDoc.warnings,
          }
        : null,
      measured: measuredText || null,
      size_labels: text(measureDoc?.size_labels) || null,
      checks,
      not_read: notRead,
      ...(savedResembles.length ? { resembles: savedResembles } : {}),
      ...(resembleLine ? { resemblance: resembleLine } : {}),
      ...(rowsLeftOut.length ? { legend_left_out: rowsLeftOut } : {}),
    }),
  );
  const help = [
    ...new Set(
      checks.flatMap((c) => (c.next && c !== cutCheck ? [c.next] : [])),
    ),
  ].slice(0, 4);
  if (!help.length)
    help.push(
      'Run `drawing-axi measure <file.pdf> --group <name>=<layer> --save <file.json>` to measure again with other groups',
    );
  const cutHelp = cutCheck?.next ? [cutCheck.next] : [];
  const narrower = 'drawing-axi summary <file.pdf> --save <file.json>';
  const output = (
    symbolsShown: number,
    systemsShown: number,
    roomsShown: number,
    whole = full,
    sizesShown = sizes.length,
    bare = false,
    extra = 0,
  ) => {
    const record = recordOf(
      symbolsShown,
      systemsShown,
      roomsShown,
      sizesShown,
      bare,
    );
    if (saved) record.saved = saved;
    // The headline, the unassigned and the excluded pipe lines are read
    // whole or not trusted; so are the storeys and tag series bill asks the
    // owner about, printed on top of the bound so that no row shown before
    // gives way to them.
    return recordOutput(
      inUnits(input, record),
      whole,
      narrower,
      bare ? help : [...help, ...cutHelp],
      [
        ...(unassigned.length || outside.length ? ['summary'] : []),
        ...(unassigned.length ? ['unassigned_note'] : []),
        ...(resembleLine ? ['resemblance'] : []),
        ...(excludedM ? ['excluded_pipe'] : []),
        ...(opened.length ? ['open_pipe'] : []),
        ...(outside.length && !bare ? ['outside_view'] : []),
      ],
      READ_OVER,
      extra,
    );
  };
  if (full) return output(symbolRows.length, systems.length, roomRows.length);
  // Give up rows of the longer of symbol kinds and rooms, then size rows
  // past the first three, then systems past the first three, then the size
  // rows left, until the whole record fits and no field is cut. A sheet
  // whose sizes are read has more size rows; they go before any system
  // does, and before a check's detail is cut.
  let symbolsShown = Math.min(symbolRows.length, SYMBOL_ROWS);
  let roomsShown = Math.min(roomRows.length, ROOM_ROWS);
  let systemsShown = systems.length;
  let sizesShown = sizes.length;
  const over = allowanceOf(
    Object.fromEntries(
      READ_OVER.map((k) => [k, recordOf(0, 0, 0)[k]] as [string, unknown]),
    ) as Row,
  );
  // The rows are those that fit without the lines for pipe outside the main
  // view and for cut legend rows; those lines are printed on top of the bound, as READ_OVER is, so no
  // row shown before gives way to them.
  const fits = () =>
    output(symbolsShown, systemsShown, roomsShown, true, sizesShown, true)
      .length <=
    OUTPUT_LIMIT + over;
  while (!fits()) {
    if (framesShown > 5) framesShown--;
    else if (symbolsShown > 0 && symbolsShown >= roomsShown) symbolsShown--;
    else if (roomsShown > 0) roomsShown--;
    else if (sizesShown > 3) sizesShown--;
    else if (systemsShown > 3) systemsShown--;
    else if (sizesShown > 0) sizesShown = 0;
    else if (framesShown > 0) framesShown--;
    else break;
  }
  const extra =
    outside.length || cutCheck
      ? output(symbolsShown, systemsShown, roomsShown, true, sizesShown)
          .length -
        output(symbolsShown, systemsShown, roomsShown, true, sizesShown, true)
          .length
      : 0;
  const shownText = output(
    symbolsShown,
    systemsShown,
    roomsShown,
    full,
    sizesShown,
    false,
    extra,
  );
  return shownText;
}

interface Counted {
  shape: string;
  size: string;
  style: string;
}

/**
 * The workbook's sheets: each table the answer shows, with every row, then
 * the drawing's figures. A room gets a count column for each of the first
 * kinds found in rooms; the rest are summed in one column.
 */
function workbookTables(t: {
  systems: Row[];
  sizes: Row[];
  unassigned: Row[];
  setAside: AsideRow[];
  excludedRuns?: Row[];
  unassignedM: number;
  unassignedShare: number;
  spaces: Json[];
  roomRows: Row[];
  inRoom: number[][];
  kindList: Counted[];
  symbolRows: Row[];
  checks: Check[];
  viewRows: Row[];
  about: Row[];
}): Table[] {
  const tables: Table[] = [];
  const warningColumn = (t.systems[0] ?? t.unassigned[0])?.scale_warning
    ? ['scale_warning']
    : [];
  if (t.systems.length)
    tables.push(
      tableOf(
        'Systems',
        [
          'system',
          'length_m',
          'runs',
          'in_legend',
          ...('basis' in (t.systems[0] as Row) ? ['basis'] : []),
          'selector',
          ...warningColumn,
        ],
        t.systems,
      ),
    );
  if (t.sizes.length)
    tables.push(
      tableOf(
        'Sizes',
        ['system', 'size', 'length_m', 'labelled_m', ...warningColumn],
        t.sizes,
      ),
    );
  if (t.viewRows.length)
    tables.push(
      tableOf(
        'Views',
        'unassigned_m' in (t.viewRows[0] as Row)
          ? [...VIEW_COLUMNS, 'unassigned_m']
          : VIEW_COLUMNS,
        t.viewRows,
      ),
    );
  if (t.roomRows.length) {
    const found = t.kindList
      .map((k, j) => ({ k, j }))
      .filter(({ j }) => t.inRoom.some((r) => (r[j] ?? 0) > 0));
    const kept = found.slice(0, KIND_COLUMNS);
    const rest = found.slice(KIND_COLUMNS);
    const heads = kept.map(({ k }) => `${k.shape} ${k.size}`);
    const named = heads.map((h, i) =>
      heads.indexOf(h) === heads.lastIndexOf(h)
        ? h
        : `${h} ${kept[i]?.k.style ?? ''}`.trim(),
    );
    const columns = [
      'room',
      'area_m2',
      'centre_m2',
      ...named,
      ...(rest.length ? ['other kinds'] : []),
    ];
    const rooms: Row[] = t.roomRows.map((r, i) => {
      const counts = t.inRoom[i] ?? [];
      const row: Row = { ...r };
      kept.forEach(({ j }, c) => {
        row[named[c] as string] = counts[j] ?? 0;
      });
      if (rest.length)
        row['other kinds'] = rest.reduce((n, { j }) => n + (counts[j] ?? 0), 0);
      return row;
    });
    tables.push(tableOf('Rooms', columns, rooms));
  }
  if (t.symbolRows.length)
    tables.push(
      tableOf(
        'Symbols',
        [
          'shape',
          'size',
          'count',
          'legend',
          'style',
          'first_at',
          ...(t.symbolRows.some((r) => r.overlays) ? ['overlays'] : []),
        ],
        t.symbolRows,
      ),
    );
  if (t.unassigned.length || t.excludedRuns?.length || t.setAside.length)
    tables.push(
      tableOf(
        'Unassigned',
        [
          'selector',
          'length_m',
          'runs',
          'share_pct',
          'labels',
          'labels_name',
          ...('resembles' in (t.unassigned[0] ?? {}) ? ['resembles'] : []),
          ...('legend_colour_of' in (t.unassigned[0] ?? {})
            ? ['legend_colour_of']
            : []),
          ...('layer' in (t.unassigned[0] ?? {}) ? ['layer'] : []),
          'legend',
          ...warningColumn,
          ...(t.excludedRuns?.length || t.setAside.length ? ['status'] : []),
        ],
        [
          ...t.unassigned.map((u) => ({ ...u, legend: String(u.legend) })),
          ...t.setAside.map((r) => ({ ...r, status: `set aside: ${r.kind}` })),
          ...(t.excludedRuns ?? []).map((u) => ({ ...u, status: '--exclude' })),
        ],
      ),
    );
  tables.push(tableOf('Checks', CHECK_COLUMNS, t.checks as unknown as Row[]));
  const about = t.unassigned.length
    ? [
        ...t.about,
        { item: 'unassigned m, not in any total', value: t.unassignedM },
        { item: 'unassigned share %', value: t.unassignedShare },
      ]
    : t.about;
  tables.push(tableOf('Drawing', ['item', 'value'], about));
  return tables;
}
