// `runs`: the straight runs on chosen layers. `measure`: their length by
// group and pipe size, the table a bill of quantities is built from.

import type { CommandInput } from '../cli/table.ts';
import { cutAtSizes, ductSystem, type SizeMark } from '../drawing/ducts.ts';
import { isDepthLabel } from '../drawing/levels.ts';
import {
  BAND,
  colorHex,
  type Label,
  MM_PER_PT,
  type Sheet,
  type Stroke,
} from '../drawing/model.ts';
import { PointGrid } from '../drawing/overlays.ts';
import type { RepeatRun } from '../drawing/repeated-views.ts';
import {
  buildRuns,
  collapseEdgePairs,
  dashPeriodGap,
  distanceToRun,
  dropHatch,
  dropShadows,
  HATCH_FIELD,
  type Run,
  segmentsOf,
  splitAtWidths,
  type WidePiece,
} from '../drawing/runs.ts';
import {
  alongFit,
  codeOf,
  DEFAULT_REACH_MM,
  followLeaders,
  type GroupedRun,
  heightOf,
  learnReach,
  nominalSize,
  onOneRun,
  outsideGroups,
  pipeSize,
  type ReachMatch,
  runsBeside,
  type SizedRun,
  type SizeGrammar,
  type SizeLabel,
  STATUS_WORDS,
  sameSize,
  sizeFamilies,
  sizeLabels,
  sizeOf,
  sizeRuns,
} from '../drawing/sizes.ts';
import { groupSymbols } from '../drawing/symbols.ts';
import { type Frame, findTags, tagFrames } from '../drawing/tags.ts';
import { usage } from '../errors.ts';
import { bounded, render } from '../output/toon.ts';
import {
  countLine,
  listOutput,
  plural,
  type Row,
  tableRow,
} from '../output/views.ts';
import {
  type Area,
  areaOf,
  bandsOf,
  clipStrokes,
  inArea,
  LABEL_LEADER_MM,
  type LayerPick,
  LEADER_AWAY_MM,
  LETTER_GAPS,
  legendOf,
  linetypeLetters,
  list,
  NO_LAYER,
  NOT_IN_LEGEND,
  nearestSwatch,
  type OpenedSheet,
  openSheet,
  PICTURE_NOTE,
  paperMm,
  percent,
  pickLayer,
  pickLayers,
  positiveInt,
  positiveNumber,
  round,
  save,
  scaleOf,
  str,
  strokesOf,
  swatchesOf,
  takes,
  wholeSheet,
} from './common.ts';
import { lengthWarning, scaleLine } from './info.ts';
import { depthsOf } from './symbols.ts';

/**
 * How measure reads its size labels: the status words that may come before
 * a size to say what is done to the pipe (EX, NEW), not which system it is.
 * A word that is also the code of one of `codes`, such as a group named EX,
 * is that system's code instead: that is how an office whose EX is a system
 * says so.
 */
export function grammarOf(codes: ReadonlyArray<string | null>): SizeGrammar {
  const named = new Set(codes);
  return { status: STATUS_WORDS.filter((w) => !named.has(w)) };
}

export interface Group {
  name: string;
  picks: LayerPick[];
}

/** Whether a group is a duct, by its name or its layers'. */
const isDuct = (group: Group): boolean =>
  ductSystem(
    group.name,
    group.picks.map((p) => p.name),
  );

/** A group's name is the caller's own words: anything printable, up to 60 characters. */
const GROUP_NAME = /^[^=\p{Cc}\p{Cf}]{1,60}$/u;

/** `--group name=LAYER[@colour][+LAYER...]` and `--layer LAYER[@colour]`. */
export function groupsOf(input: CommandInput, sheet: Sheet): Group[] {
  const groups: Group[] = [];
  const add = (name: string, picks: LayerPick[]) => {
    const existing = groups.find((g) => g.name === name);
    if (existing) existing.picks.push(...picks);
    else groups.push({ name, picks });
  };
  for (const spec of list(input.values, 'group')) {
    const eq = spec.indexOf('=');
    const name = eq > 0 ? spec.slice(0, eq).trim() : '';
    if (eq <= 0 || eq === spec.length - 1)
      throw usage(
        '--group takes <name>=<layer>, with more layers joined by +, such as --group sewer=SEWER+VENT. A layer may name one colour: LAYER@#ff00ff.',
      );
    if (!GROUP_NAME.test(name))
      throw usage(
        'A group name is 1 to 60 characters, without =, control characters or invisible format characters such as a soft hyphen. Use a short name such as sewer.',
      );
    add(name, pickLayers(sheet, spec.slice(eq + 1)));
  }
  for (const spec of list(input.values, 'layer')) {
    const pick = pickLayer(sheet, spec);
    add(spec.trim(), [pick]);
  }
  if (!groups.length && input.values.bands !== true)
    throw usage(
      'Name what to measure: --layer <layer>, --group <name>=<layer>+<layer>, or --bands for every pipe drawn as a filled band. Run `drawing-axi layers <file.pdf>` for the layer names.',
    );
  if (groups.length > MAX_GROUPS)
    throw usage(`At most ${MAX_GROUPS} groups in one command.`);
  return groups;
}

/** At most this many groups in one command. */
export const MAX_GROUPS = 60;

/** Band pipes of one layer and colour that no group takes. */
interface Leftover {
  layer: number;
  color: number;
  /** Run length, in points. */
  pt: number;
}

function unselected(
  strokes: readonly Stroke[],
  groups: readonly Group[],
  splitBands = false,
) {
  const picks = groups.flatMap((g) => g.picks);
  const left = new Map<string, Stroke[]>();
  for (const stroke of strokes) {
    if (picks.some((p) => takes(p, stroke))) continue;
    const key = `${stroke.layer}|${stroke.color}|${splitBands && stroke.dash === BAND ? stroke.width : ''}`;
    const list = left.get(key);
    if (list) list.push(stroke);
    else left.set(key, [stroke]);
  }
  return left.values();
}

/** Runs outside the caller's selection can explain a nearby label,
 * but contribute no measurements. Keep their layers and colours apart. */
function otherRuns(
  strokes: Stroke[],
  groups: Group[],
  settings: Settings,
  bandSize: (width: number) => string | null,
) {
  const runs: GroupedRun[] = [];
  const gap = paperMm(settings.gapMm);
  const min = paperMm(settings.minMm);
  for (const subset of unselected(strokes, groups, true)) {
    const first = subset[0] as Stroke;
    const band =
      first.dash === BAND ? { width: first.width, edge: first.width / 2 } : {};
    const segments = segmentsOf(subset);
    const period = settings.gapGiven ? null : dashPeriodGap(segments, gap);
    for (const run of buildRuns(segments, { gap: period ?? gap })) {
      if (
        run.length >= min ||
        (band.width &&
          run.length >= STUB_WIDTHS * band.width &&
          bandSize(band.width))
      )
        runs.push({ ...run, ...band, group: -1 });
    }
  }
  return runs;
}

/**
 * The band pipes no group takes, by layer and colour, with their run length
 * as measure would find it; longest first.
 */
function leftoverBands(
  sheet: Sheet,
  groups: readonly Group[],
  settings: Settings,
): Leftover[] {
  const left = unselected(
    bandsOf(clipStrokes(sheet.strokes, settings.area)),
    groups,
  );
  const min = paperMm(settings.minMm);
  const letters = linetypeLetters(sheet);
  const out: Leftover[] = [];
  for (const strokes of left) {
    let pt = 0;
    for (const run of buildRuns(segmentsOf(strokes), {
      gap: paperMm(settings.gapMm),
      letters,
      letterGap: paperMm(settings.gapMm * LETTER_GAPS),
    }))
      if (run.length >= min) pt += run.length;
    const first = strokes[0] as Stroke;
    if (pt > 0) out.push({ layer: first.layer, color: first.color, pt });
  }
  return out.sort((a, b) => b.pt - a.pt);
}

/** The name `--bands` gives the group of a colour the legend names. */
export function bandGroupName(layer: string | null, legend: string): string {
  return `${layer === null ? '' : `${layer.slice(0, 30)}@`}${[...legend].slice(0, 30).join('')}`;
}

/**
 * `--bands`: a group for each band pipe colour no group takes. Colours the
 * legend names join under its name; a colour it does not show is a group of
 * its own, named as not in the legend.
 */
export function bandGroups(
  sheet: Sheet,
  groups: Group[],
  settings: Settings,
  names: Map<number, string>,
): void {
  const named = new Map<string, Group & { pt: number }>();
  const unnamed: Array<Group & { pt: number }> = [];
  for (const left of leftoverBands(sheet, groups, settings)) {
    const pick = {
      layer: left.layer,
      name:
        left.layer < 0
          ? NO_LAYER
          : (sheet.layers[left.layer]?.name ?? NO_LAYER),
      color: left.color,
      width: null,
      dash: BAND,
    };
    const where = left.layer < 0 ? '' : `${pick.name.slice(0, 30)}@`;
    const legend = names.get(left.color);
    if (legend === undefined) {
      unnamed.push({
        name: `${where}${colorHex(left.color)} ${NOT_IN_LEGEND}`,
        picks: [pick],
        pt: left.pt,
      });
      continue;
    }
    let name = bandGroupName(left.layer < 0 ? null : pick.name, legend);
    if (groups.some((g) => g.name === name))
      name = `${name} ${colorHex(left.color)}`;
    const had = named.get(name);
    if (had) {
      had.picks.push(pick);
      had.pt += left.pt;
    } else named.set(name, { name, picks: [pick], pt: left.pt });
  }
  const byLength = (a: { pt: number }, b: { pt: number }) => b.pt - a.pt;
  for (const g of [
    ...[...named.values()].sort(byLength),
    ...unnamed.sort(byLength),
  ]) {
    if (groups.length >= MAX_GROUPS) break;
    groups.push({ name: g.name, picks: g.picks });
  }
}

/** Band pipes left out of every group, in words, or null when none is. */
function leftoverText(
  left: readonly Leftover[],
  names: Map<number, string>,
  m: (pt: number) => number,
): string | null {
  if (!left.length) return null;
  const shown = left.filter((l) => m(l.pt) >= 1).slice(0, 12);
  const rest = left.length - shown.length;
  const restM = left
    .filter((l) => !shown.includes(l))
    .reduce((s, l) => s + m(l.pt), 0);
  const parts = shown.map((l) => {
    const legend = names.get(l.color);
    const why = legend
      ? `${legend} in the legend`
      : `${NOT_IN_LEGEND}${names.size ? `; nearest swatch ${nearestSwatch(l.color, names)}` : ''}`;
    return `${colorHex(l.color)} ${round(m(l.pt), 1)} m (${why})`;
  });
  if (rest) parts.push(`${rest} more, ${round(restM, 1)} m`);
  return `band pipes in no group: ${parts.join(', ')}. Each is pipe: add it to the group its labels name, or pass --bands to measure every band colour as its own group`;
}

export interface Settings {
  gapMm: number;
  /** --gap was given: no style learns a gap of its own. */
  gapGiven: boolean;
  minMm: number;
  area: Area;
  /** A gap for one group by name, from --group-gap. */
  groupGaps: Map<string, number>;
}

export function settingsOf(input: CommandInput): Settings {
  return {
    gapMm: positiveNumber(input.values, 'gap', 8, 100),
    gapGiven: input.values.gap !== undefined,
    minMm: positiveNumber(input.values, 'min', 6, 1000),
    area: areaOf(input.values),
    groupGaps: groupGapsOf(input),
  };
}

/** `--group-gap NAME=MM`: a gap for one group. */
function groupGapsOf(input: CommandInput): Map<string, number> {
  const out = new Map<string, number>();
  for (const spec of list(input.values, 'group-gap')) {
    const eq = spec.lastIndexOf('=');
    const mm = Number(spec.slice(eq + 1));
    if (eq < 1 || !Number.isFinite(mm) || mm <= 0 || mm > 100)
      throw usage(
        '--group-gap takes <name>=<mm>, a gap above 0 and at most 100 mm.',
      );
    out.set(spec.slice(0, eq), mm);
  }
  return out;
}

/** How far from a run, in mm on paper, a size label keeps it from hatch. */
const HATCH_LABEL_MM = 1.5;

/** What building runs left out or would have found at a wider gap. */
interface ColourNote {
  group: number;
  layer: string;
  parts: Array<{ color: number; pt: number }>;
  /** Colours the legend gives this layer, when it names the layer. */
  legend: number[];
}

interface RunNotes {
  shadows: number;
  shadowPt: number;
  /**
   * Pairs of pipe edges collapsed to one centre line, and per group, with
   * the runs of wide lines plotted as outlines: two edges of one pipe too.
   */
  joined: number;
  pairs: number[];
  /** Per group, its pairs by the size labels on or between their edges. */
  pairLabels: PairLabels[];
  /** Runs read along the middle of outlines, of all groups. */
  outlined: number;
  /** Band pipe stubs kept below the shortest run, and their length. */
  stubs: number;
  stubPt: number;
  /** Styles that joined at the wider gap their own dash pattern repeats. */
  learned: Array<{ group: string; gapMm: number }>;
  /** Groups whose runs grow by much at 1.5 times the gap. */
  wider: Array<{ group: number; gapMm: number; pt: number; widerPt: number }>;
  /** A group measured on a layer of more than one colour. */
  colours: ColourNote[];
  /** Fields of short parallel lines left out as hatch, by group and colour. */
  hatch: HatchNote[];
}

/**
 * A group's edge pairs by the size labels on or between their edges: none,
 * one, several (along one pipe), or each edge its own (two pipes side by
 * side); and the wide lines plotted as outlines, one pipe each.
 */
interface PairLabels {
  none: number;
  one: number;
  several: number;
  each_edge: number;
  outlined: number;
}
const emptyPairLabels = (): PairLabels => ({
  none: 0,
  one: 0,
  several: 0,
  each_edge: 0,
  outlined: 0,
});

interface HatchNote {
  group: number;
  layer: string;
  color: number | null;
  fields: number;
  pt: number;
  /** The middle of a run of the first field, top to bottom. */
  x: number;
  y: number;
}

const emptyNotes = (): RunNotes => ({
  shadows: 0,
  shadowPt: 0,
  joined: 0,
  pairs: [],
  pairLabels: [],
  outlined: 0,
  stubs: 0,
  stubPt: 0,
  learned: [],
  wider: [],
  colours: [],
  hatch: [],
});

export type NamedRun = GroupedRun & {
  layer: string;
  /** The centre line of a pipe drawn as two edges. */
  centre?: boolean;
};

/** The colour each legend row gives its layer. */
function legendColours(sheet: Sheet): Map<number, number[]> {
  const map = new Map<number, number[]>();
  for (const entry of legendOf(sheet, sheet.labels, {
    region: null,
    exclude: [],
  })) {
    const list = map.get(entry.layer) ?? [];
    if (!list.includes(entry.color)) list.push(entry.color);
    map.set(entry.layer, list);
  }
  return map;
}

/** "PRESS: #ff00ff 60 m, #000000 40 m; the legend names #ff00ff". */
function coloursText(
  notes: RunNotes,
  groups: Group[],
  m: (pt: number) => number,
): string {
  const byGroup = new Map<number, ColourNote[]>();
  for (const note of notes.colours) {
    const list = byGroup.get(note.group) ?? [];
    list.push(note);
    byGroup.set(note.group, list);
  }
  const clauses: string[] = [];
  for (const [index, found] of byGroup) {
    const name = (groups[index] as Group).name;
    for (const note of found) {
      const who = found.length > 1 ? `${name} ${note.layer}` : name;
      const parts = [...note.parts]
        .sort((a, b) => b.pt - a.pt)
        .map((part) => `${colorHex(part.color)} ${round(m(part.pt), 1)} m`)
        .join(', ');
      const legend = note.legend.length
        ? `; the legend names ${note.legend.map((color) => colorHex(color)).join(', ')}`
        : '';
      clauses.push(`${who}: ${parts}${legend}`);
    }
  }
  return clauses.join('. ');
}

/**
 * A band pipe stub under the shortest run is kept when it is at least this
 * many times as long as it is wide: shorter, it is a piece of a fitting.
 */
const STUB_WIDTHS = 3;

/**
 * The runs of each group. With `pipeWidth`, a run shorter than `--min` that
 * is drawn as a band is kept as a stub of pipe, such as the short length
 * from a wall to a riser, when its band's width is a pipe's (`pipeWidth`
 * says whether a width in points is a standard pipe size) and it is at least
 * `STUB_WIDTHS` times as long as it is wide. Thin arms and short pieces of a
 * fitting drawn in the pipe's colour stay out.
 */
export function runsOf(
  sheet: Sheet,
  groups: Group[],
  settings: Settings,
  notes?: RunNotes,
  pipeWidth?: (width: number) => boolean,
): NamedRun[] {
  for (const name of settings.groupGaps.keys())
    if (!groups.some((g) => g.name === name))
      throw usage(
        `--group-gap names no group called ${JSON.stringify(name)}; the groups are ${groups.map((g) => g.name).join(', ')}.`,
      );
  const out: NamedRun[] = [];
  const min = paperMm(settings.minMm);
  const letters = linetypeLetters(sheet);
  // Runs of one layer at a gap, with the runs that ride along others left out.
  const build = (
    segs: Float64Array,
    gapMm: number,
    letterGapMm = gapMm * LETTER_GAPS,
    meets = false,
  ) => {
    const found = buildRuns(segs, {
      gap: paperMm(gapMm),
      letters,
      letterGap: paperMm(letterGapMm),
      meets,
    });
    const all = found.filter((r) => r.length >= min);
    const shadows = dropShadows(all);
    return {
      all,
      shadows,
      edges: collapseEdgePairs(shadows.kept),
      short: found.filter((r) => r.length < min),
    };
  };
  // A run a size label sits on is pipe, never hatch.
  let sized: SizeLabel[] | null = null;
  const reach = paperMm(HATCH_LABEL_MM);
  const sizedRun = (run: Run): boolean => {
    sized ??= sizeLabels(labelsIn(sheet, settings.area));
    return sized.some((l) => {
      const half = Math.min(l.x1 - l.x0, l.y1 - l.y0) / 2;
      return (
        distanceToRun((l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2, run) <= half + reach
      );
    });
  };
  // The size labels on or between a pair's two edges: one pipe has one
  // label, or labels along it, or none; two pipes side by side each carry
  // their own, on the outer side of each edge. A label is the pair's when
  // its middle lies between the edges, or it is written along either edge
  // as a size label is (alongFit, within the hatch reach); it is an edge's
  // own when it lies on the far side of that edge from the other.
  const pairLabels = (a: Run, b: Run): keyof PairLabels => {
    sized ??= sizeLabels(labelsIn(sheet, settings.area));
    const apart = Math.max(
      distanceToRun((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, a),
      0.1,
    );
    let count = 0;
    let onA = false;
    let onB = false;
    for (const l of sized) {
      const x = (l.x0 + l.x1) / 2;
      const y = (l.y0 + l.y1) / 2;
      const dA = distanceToRun(x, y, a);
      const dB = distanceToRun(x, y, b);
      const between = dA <= apart && dB <= apart;
      if (
        !between &&
        alongFit(l, { ...a, group: 0 }, reach) === Infinity &&
        alongFit(l, { ...b, group: 0 }, reach) === Infinity
      )
        continue;
      count++;
      if (between) continue;
      if (dA < dB) onA = true;
      else onB = true;
    }
    return onA && onB
      ? 'each_edge'
      : count === 0
        ? 'none'
        : count === 1
          ? 'one'
          : 'several';
  };
  // A field of short parallel lines is hatch, left out. The first runs
  // collapseEdgePairs returns are centre lines of two edges: a pipe, never
  // hatch; and a band pipe takes no part.
  const unhatched = (
    edges: { kept: Run[]; joined: number },
    pieces: WidePiece[],
  ) => {
    const centres = new Set(edges.kept.slice(0, edges.joined));
    const whole: Array<Run & { width?: number; centre?: boolean }> = [];
    for (const one of edges.kept)
      for (const run of pieces.length
        ? splitAtWidths(one, near(pieces, one), min)
        : [one as Run & { width?: number }])
        whole.push(centres.has(one) ? { ...run, centre: true } : run);
    return dropHatch(
      whole,
      (run) => !!run.centre || sizedRun(run),
      (run) => !!run.width,
    );
  };
  let legend: Map<number, number[]> | null = null;
  const namedByLegend = (layer: number): number[] => {
    if (!legend) legend = legendColours(sheet);
    return legend.get(layer) ?? [];
  };
  groups.forEach((group, index) => {
    const gapMm = settings.groupGaps.get(group.name) ?? settings.gapMm;
    let pt = 0;
    let widerPt = 0;
    for (const pick of group.picks) {
      const strokes = clipStrokes(strokesOf(sheet, pick), settings.area);
      const byColour = new Map<number, Stroke[]>();
      for (const stroke of strokes) {
        const list = byColour.get(stroke.color);
        if (list) list.push(stroke);
        else byColour.set(stroke.color, [stroke]);
      }
      // Edge pairs are the same colour. A layer of several colours is measured
      // one colour at a time, so a magenta pipe is not paired with a black one.
      const split = pick.color === null && byColour.size > 1;
      const subsets: Array<[number | null, Stroke[]]> = split
        ? [...byColour]
        : [[null, strokes]];
      const tracked = new Map<number, number>();
      for (const [color, subset] of subsets) {
        const centres: number[] = [];
        const segs = segmentsOf(subset, { bandOutlines: true, centres });
        // A style whose own dash pattern breaks wider than the gap joins at
        // that break, unless --gap or --group-gap sets one.
        // The pattern is the style's, so it is read on the whole sheet: a
        // region shows too few breaks.
        const period =
          settings.gapGiven || settings.groupGaps.has(group.name)
            ? null
            : dashPeriodGap(
                wholeSheet(settings.area)
                  ? segs
                  : segmentsOf(
                      color === null
                        ? strokesOf(sheet, pick)
                        : strokesOf(sheet, pick).filter(
                            (s) => s.color === color,
                          ),
                      { bandOutlines: true },
                    ),
                paperMm(gapMm),
              );
        const ownGapMm = period === null ? gapMm : period / paperMm(1);
        if (notes && period !== null)
          notes.learned.push({ group: group.name, gapMm: ownGapMm });
        const letterGapMm = Math.max(gapMm * LETTER_GAPS, ownGapMm);
        const built = build(segs, ownGapMm, letterGapMm, isDuct(group));
        // A pipe drawn as a filled band is as wide as the pipe: a run is cut
        // where its width changes, and its labels sit beside its edge.
        const pieces = widePieces(subset);
        let subsetPt = 0;
        const hatch = unhatched(built.edges, pieces);
        if (notes && hatch.fields.length) {
          const first = hatch.fields
            .map((f) => f[0] as Run)
            .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)[0] as Run;
          notes.hatch.push({
            group: index,
            layer: pick.name,
            color:
              color ??
              pick.color ??
              (byColour.size === 1
                ? ([...byColour.keys()][0] as number)
                : null),
            fields: hatch.fields.length,
            pt: hatch.fields.flat().reduce((s, r) => s + r.length, 0),
            x: (first.x0 + first.x1) / 2,
            y: (first.y0 + first.y1) / 2,
          });
        }
        const dimensions = {
          gap: paperMm(Math.min(gapMm, ownGapMm)),
          pen: subset[0]?.width ?? 1,
        };
        for (const { centre, ...run } of hatch.kept) {
          out.push({
            ...run,
            ...dimensions,
            ...(centre ? { centre } : {}),
            group: index,
            layer: pick.name,
            edge: (run.width ?? 0) / 2,
          });
          pt += run.length;
          subsetPt += run.length;
        }
        if (pipeWidth && pieces.length)
          for (const short of built.short)
            for (const run of splitAtWidths(short, near(pieces, short), min)) {
              if (
                !run.width ||
                run.length < STUB_WIDTHS * run.width ||
                !pipeWidth(run.width)
              )
                continue;
              out.push({
                ...run,
                ...dimensions,
                group: index,
                layer: pick.name,
                edge: run.width / 2,
              });
              pt += run.length;
              subsetPt += run.length;
              if (notes) {
                notes.stubs++;
                notes.stubPt += run.length;
              }
            }
        if (color !== null) tracked.set(color, subsetPt);
        if (notes && built.shadows.dropped) {
          notes.shadows += built.shadows.dropped;
          notes.shadowPt +=
            built.all.reduce((s, r) => s + r.length, 0) -
            built.shadows.kept.reduce((s, r) => s + r.length, 0);
        }
        if (notes) {
          // A wide line plotted as outlines is drawn as two edges too: its
          // runs count as edge pairs, as the legend sample's do.
          const outlined = centres.length
            ? buildRuns(Float64Array.from(centres), {
                gap: paperMm(ownGapMm),
              }).filter((r) => r.length >= min).length
            : 0;
          notes.joined += built.edges.joined;
          notes.outlined += outlined;
          const tally = notes.pairLabels[index] ?? emptyPairLabels();
          notes.pairLabels[index] = tally;
          for (const [a, b] of built.edges.pairs) tally[pairLabels(a, b)]++;
          tally.outlined += outlined;
          notes.pairs[index] =
            (notes.pairs[index] ?? 0) + built.edges.joined + outlined;
        }
        if (notes && !settings.groupGaps.has(group.name))
          widerPt += unhatched(
            build(segs, ownGapMm * WIDER, letterGapMm).edges,
            pieces,
          ).kept.reduce((s, r) => s + r.length, 0);
      }
      const parts = [...tracked].filter(([, length]) => length > 0);
      if (notes && parts.length > 1)
        notes.colours.push({
          group: index,
          layer: pick.name,
          parts: parts.map(([color, length]) => ({ color, pt: length })),
          legend: namedByLegend(pick.layer),
        });
    }
    // Dashes farther apart than the gap: the group's runs grow by a fifth
    // or more, and by a metre on paper's scale, at a gap half as wide again.
    if (
      notes &&
      !settings.groupGaps.has(group.name) &&
      widerPt >= pt * 1.2 &&
      widerPt - pt >= paperMm(10)
    )
      notes.wider.push({ group: index, gapMm: gapMm * WIDER, pt, widerPt });
  });
  return out;
}

/** The hatch left out, by group and colour, for `measure --save`. */
function hatchRows(
  notes: RunNotes,
  groups: Group[],
  m: (pt: number) => number,
): Row[] {
  return notes.hatch.map((h) => ({
    group: (groups[h.group] as Group).name,
    layer: h.layer,
    colour: h.color === null ? '-' : colorHex(h.color),
    fields: h.fields,
    length_m: round(m(h.pt), 3),
    at: point(h.x, h.y),
  }));
}

/** "CW #0080ff: 2 fields of parallel short lines, 18.4 m, first at 120,340". */
function hatchText(rows: Row[]): string {
  return `${rows
    .map(
      (r) =>
        `${r.group}${r.colour === '-' ? '' : ` ${r.colour}`}: ${plural(Number(r.fields), 'field')} of parallel short lines, ${round(Number(r.length_m), 1)} m, first at ${r.at}`,
    )
    .join(
      '; ',
    )}. Left out as hatch: ${HATCH_FIELD} or more parallel runs side by side, under 5.3 mm apart on paper; a run a size label sits on, or one of two edges, is kept. Render the place to check`;
}

/** The straight pieces of the bands among strokes, each with its width. */
function widePieces(strokes: readonly Stroke[]): WidePiece[] {
  const out: WidePiece[] = [];
  for (const s of strokes) {
    if (s.dash !== BAND) continue;
    const p = s.pts;
    for (let i = 0; i + 3 < p.length; i += 2)
      out.push({
        x0: p[i] as number,
        y0: p[i + 1] as number,
        x1: p[i + 2] as number,
        y1: p[i + 3] as number,
        width: s.width,
      });
  }
  return out;
}

/** The pieces whose box meets a run's, a point round. */
function near(pieces: readonly WidePiece[], run: Run): WidePiece[] {
  const x0 = Math.min(run.x0, run.x1) - 1;
  const x1 = Math.max(run.x0, run.x1) + 1;
  const y0 = Math.min(run.y0, run.y1) - 1;
  const y1 = Math.max(run.y0, run.y1) + 1;
  return pieces.filter(
    (p) =>
      Math.max(p.x0, p.x1) >= x0 &&
      Math.min(p.x0, p.x1) <= x1 &&
      Math.max(p.y0, p.y1) >= y0 &&
      Math.min(p.y0, p.y1) <= y1,
  );
}

/** The wider gap tried for the hint, as a share of the gap. */
const WIDER = 1.5;

/** Which part of the sheet was read, in words. */
function areaText(area: Area): string {
  if (wholeSheet(area)) return 'whole sheet';
  const boxes = `${area.exclude.length} excluded box${area.exclude.length === 1 ? '' : 'es'}`;
  if (!area.region) return `whole sheet outside ${boxes}`;
  return area.exclude.length
    ? `inside the region, outside ${boxes}`
    : 'inside the region only';
}

/**
 * "; group W joins pieces up to 12.6 mm apart, the break its dash pattern
 * repeats": the gaps styles learned, widest for each group.
 */
function learnedText(notes?: RunNotes): string {
  if (!notes?.learned.length) return '';
  const widest = new Map<string, number>();
  for (const { group, gapMm } of notes.learned)
    widest.set(group, Math.max(widest.get(group) ?? 0, gapMm));
  return [...widest]
    .map(
      ([group, mm]) =>
        `; group ${group} joins pieces up to ${round(mm, 1)} mm apart, the break its own dash pattern repeats (--gap or --group-gap sets one)`,
    )
    .join('');
}

const settingsLine = (
  s: Settings,
  extra = '',
  notes?: RunNotes,
  m?: (pt: number) => number,
): string =>
  `pieces up to ${s.gapMm} mm apart on paper are joined, and up to ${s.gapMm * LETTER_GAPS} mm where a linetype letter sits in the break${[
    ...s.groupGaps,
  ]
    .map(([name, mm]) => `; group ${name} joins pieces up to ${mm} mm apart`)
    .join(
      '',
    )}${learnedText(notes)}; runs under ${s.minMm} mm on paper are left out${notes?.stubs && m ? `, except ${plural(notes.stubs, 'band pipe stub')}, ${round(m(notes.stubPt), 1)} m, each a standard size and at least ${STUB_WIDTHS} times as long as it is wide` : ''}${notes?.shadows && m ? `; ${notes.shadows} run${notes.shadows === 1 ? '' : 's'} that ride${notes.shadows === 1 ? 's' : ''} along another, ${round(m(notes.shadowPt), 1)} m, left out as linetype lettering` : ''}${
    notes?.hatch.length && m
      ? `; ${plural(
          notes.hatch.reduce((t, h) => t + h.fields, 0),
          'field',
        )} of parallel short lines, ${round(m(notes.hatch.reduce((t, h) => t + h.pt, 0)), 1)} m, left out as hatch`
      : ''
  }${notes?.joined ? `; edge pairs: ${notes.joined} joined` : ''}${notes?.outlined ? `; ${plural(notes.outlined, 'run')} of wide lines plotted as outlines, read along their middle` : ''}${extra}; ${areaText(s.area)}`;

/** The labels whose middle lies in the area. */
const labelsIn = (sheet: Sheet, area: Area): Label[] =>
  sheet.labels.filter((l) =>
    inArea(area, (l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2),
  );

/**
 * Whether a band's width in points is a standard pipe at the sheet's scale,
 * among the kinds of size the labels write.
 */
function pipeWidthOf(
  labels: readonly Label[],
  ptPerM: number,
): (width: number) => boolean {
  const families = sizeFamilies(sizeLabels(labels));
  return (width) => nominalSize((width / ptPerM) * 1000, families) !== null;
}

const point = (x: number, y: number): string =>
  `${Math.round(x)},${Math.round(y)}`;

export function runs(input: CommandInput): string {
  const { sheet, name } = openSheet(input);
  const groups = groupsOf(input, sheet);
  const settings = settingsOf(input);
  const scale = scaleOf(input.values, sheet);
  const warning = lengthWarning(scale);
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const notes = emptyNotes();
  const found = runsOf(
    sheet,
    groups,
    settings,
    notes,
    pipeWidthOf(labelsIn(sheet, settings.area), scale.ptPerM),
  ).sort((a, b) => b.length - a.length);
  const row = (r: NamedRun, at: typeof point): Row => ({
    group: (groups[r.group] as Group).name,
    length_m: round(r.length / scale.ptPerM, 2),
    from: at(r.x0, r.y0),
    to: at(r.x1, r.y1),
    pieces: r.parts,
    ...warning,
  });
  const total = found.reduce((s, r) => s + r.length, 0) / scale.ptPerM;
  const file = str(input.values, 'save');
  const coordinates = (x: number, y: number) => `${x},${y}`;
  const saved =
    file === undefined
      ? null
      : save(input.io, file, {
          file: name,
          scale: {
            ratio: scale.ratio,
            pt_per_m: scale.ptPerM,
            basis: scale.basis,
          },
          runs: found.map((r) => row(r, coordinates)),
        });
  const shown = (full ? found : found.slice(0, limit)).map((r) =>
    row(r, point),
  );
  return listOutput({
    key: 'runs',
    summary: found.length
      ? `${countLine(shown.length, found.length, 'run')}, ${round(total, 1)} m in all, longest first`
      : '0 runs: the layers hold no straight line long enough',
    head: {
      file: name,
      scale: scaleLine(scale),
      settings: settingsLine(settings, '', notes, (pt) => pt / scale.ptPerM),
      saved,
    },
    rows: shown,
    columns: [
      'group',
      'length_m',
      'from',
      'to',
      'pieces',
      ...Object.keys(warning),
    ],
    full,
    narrower:
      'drawing-axi runs <file.pdf> --layer <layer> --region <x0,y0,x1,y1>',
    help: found.length
      ? [
          'Run `drawing-axi measure <file.pdf> --group <name>=<layer> --group <name>=<layer>` for runs by pipe size, every system in one command',
          'Run `drawing-axi render <file.pdf> --layer <layer> --region <x0,y0,x1,y1> --out <file.png>` to see a run',
        ]
      : [
          'Run `drawing-axi layers <file.pdf>` for the layers that hold long runs',
        ],
  });
}

/** A leader line from a size label to its pipe is at most this long on paper, in mm. */
const LEADER_MM = 20;

export function reachOptions(values: CommandInput['values'], summary = false) {
  const learn = str(values, 'reach-learn') ?? 'on';
  if (learn !== 'on' && learn !== 'off')
    throw usage('--reach-learn takes on or off.');
  const mode = str(values, 'carry-chambers') ?? 'off';
  if (mode !== 'agree' && mode !== 'off')
    throw usage('--carry-chambers takes off or agree.');
  return {
    // Summary shares this flag with numbered tags and their frames.
    reachMm: positiveNumber(
      values,
      'reach',
      DEFAULT_REACH_MM,
      summary ? 100 : 50,
    ),
    learn: learn === 'on' && values.reach === undefined,
    minimum: positiveInt(values, 'reach-labels', 3),
    max: positiveNumber(values, 'reach-max', 3, 100),
    agree: mode === 'agree',
  };
}
export function measure(
  input: CommandInput,
  page?: OpenedSheet,
  scaleSheet?: OpenedSheet['sheet'],
  summary?: {
    countedLayers?: Set<number>;
    contested?: Set<Label>;
    geometry?: RepeatRun[];
  },
): string {
  const { countedLayers, contested } = summary ?? {};
  const { sheet, name } = page ?? openSheet(input);
  const groups = groupsOf(input, sheet);
  const settings = settingsOf(input);
  let names: Map<number, string> | null = null;
  const swatches = () => {
    names ??= swatchesOf(sheet);
    return names;
  };
  const named = groups.length;
  if (input.values.bands === true)
    bandGroups(sheet, groups, settings, swatches());
  const noBands =
    input.values.bands === true && groups.length === named
      ? bandsOf(clipStrokes(sheet.strokes, settings.area)).length
        ? 'every band pipe colour is in a group already, so --bands adds none'
        : 'no pipe in the area is drawn as a filled band, so --bands adds no group: name the layers with --group or --layer'
      : null;
  const policy = reachOptions(input.values, !!summary);
  const { reachMm } = policy;
  const plain = input.values.plain === true;
  // A size written alone that lies on exactly one run sizes it: the label
  // can be no other run's. Beside two runs or more it is left out.
  const plainOne = !plain && input.values['plain-one'] === true;
  const grammar = grammarOf(groups.map((g) => codeOf(g.name)));
  const scale = scaleOf(input.values, scaleSheet ?? sheet);
  const warning = lengthWarning(scale);
  const limit = positiveInt(input.values, 'limit', 40);
  const full = input.values.full === true;
  const notes = emptyNotes();
  const inside = labelsIn(sheet, settings.area);
  // A band run no label sizes takes the standard pipe its width is, among
  // the kinds of size the sheet writes.
  const families = sizeFamilies(sizeLabels(inside));
  const odMm = (width: number) => (width / scale.ptPerM) * 1000;
  const bandSize = (width: number) => nominalSize(odMm(width), families);
  let found = runsOf(
    sheet,
    groups,
    settings,
    notes,
    (width) => bandSize(width) !== null,
  );
  // With --plain, a size written alone counts too, unless a riser tag
  // claims it: that size is the riser's, not the pipe's beside it. Beside a
  // pipe drawn as a filled band, one no tag claims always counts, alone or
  // in a caption: a band is pipe, not a fixture.
  const anyBand = found.some((r) => r.width);
  const claimed = new Set(findTags(inside).map((t) => t.sizeLabel));
  // A rotated pair stacks across the page. Only a shared frame can
  // establish the relation in that direction.
  if (inside.some((l) => l.vertical))
    for (const tag of findTags(inside, tagFrames(sheet, { xrefs: true })))
      claimed.add(tag.sizeLabel);
  const extra: SizeLabel[] = [];
  const pairs = list(input.values, 'size-same').map(
    (pair): [string, string] => {
      const sizes = pair.split('=').map((s) => sizeOf(s.trim()));
      if (sizes.length !== 2 || !sizes[0] || !sizes[1])
        throw usage('--size-same takes two sizes joined by =.');
      return [sizes[0], sizes[1]];
    },
  );
  const ledCaptions = new Map<SizeLabel, SizeLabel>();
  const strokes = clipStrokes(sheet.strokes, settings.area);
  const guard = {
    extra,
    ledCaptions,
    outside: outsideGroups(
      () => otherRuns(strokes, groups, settings, bandSize),
      odMm,
    ),
    margin: positiveNumber(input.values, 'size-margin', 0.5, 1),
    same: sameSize(pairs),
  };
  const labels: SizeLabel[] = [];
  let plainCount = 0;
  // A duct's size is a width by a height, or a round one, written on it and
  // on no other run. A duct is drawn wide or thick, so its size stands off by
  // up to its own text height, unless --reach says how far.
  const ducts = groups.map(isDuct);
  const anyDuct = ducts.includes(true);
  const marks = new Map<GroupedRun, SizeMark[]>();
  const unnamed = new Map<number, string[]>();
  const onDuct = new Set<Label>();
  let index: ReturnType<typeof runsBeside<(typeof found)[number]>> | undefined;
  const besideRuns = (label: SizeLabel, reach: number) => {
    index ??= runsBeside(found);
    return index(label, reach);
  };
  const written = inside.flatMap((label) => {
    if (claimed.has(label)) return [];
    const [sides] = sizeLabels([label], { ...grammar, rectangular: true });
    const size = sides ?? (anyDuct ? sizeLabels([label], grammar)[0] : null);
    if (!size || !(sides || (size.alone && pipeSize(size.size)))) return [];
    const reach =
      input.values.reach === undefined
        ? Math.max(paperMm(reachMm), heightOf(size))
        : paperMm(reachMm);
    const beside = besideRuns(size, reach);
    return [{ label, size, sides, reach, beside, mark: size }];
  });
  // With no run beside it, a leader line may lead from the size to its duct.
  if (anyDuct)
    for (const { of, ...end } of followLeaders(
      written
        .filter((w) => !w.beside.length)
        .map((w) => ({ ...w.size, of: w })),
      strokes,
      found,
      {
        near: 2,
        longest: paperMm(LEADER_MM),
        reach: paperMm(reachMm),
      },
    )) {
      of.mark = end;
      of.beside = besideRuns(end, paperMm(reachMm));
    }
  for (const { label, size, sides, reach, beside, mark } of written) {
    const [run] = beside;
    if (!run) continue;
    if (!beside.some((b) => ducts[b.group])) {
      if (sides?.rectangular !== 'size' || beside.length > 1) continue;
      const texts = unnamed.get(run.group);
      if (texts) texts.push(size.text);
      else unnamed.set(run.group, [size.text]);
      continue;
    }
    if (beside.length > 1 || sides?.rectangular === 'doubt') {
      if (!sides) continue;
      extra.push(size);
      onDuct.add(label);
      continue;
    }
    onDuct.add(label);
    labels.push({ ...size, reach, ...(size.alone ? { plain: true } : {}) });
    if (size.alone) plainCount++;
    const ux = (run.x1 - run.x0) / run.length;
    const uy = (run.y1 - run.y0) / run.length;
    const mine = marks.get(run) ?? [];
    mine.push({
      at:
        ((mark.x0 + mark.x1) / 2 - run.x0) * ux +
        ((mark.y0 + mark.y1) / 2 - run.y0) * uy,
      half:
        ((mark.x1 - mark.x0) * Math.abs(ux) +
          (mark.y1 - mark.y0) * Math.abs(uy)) /
        2,
      size: size.size,
    });
    marks.set(run, mine);
  }
  for (const label of inside) {
    if (claimed.has(label) || onDuct.has(label)) continue;
    const [size] = sizeLabels([label], grammar);
    if (!size) continue;
    // A metric size under 12 mm written alone is a piece of a broken label.
    if (size.onRun || (plain && size.alone && pipeSize(size.size)))
      labels.push(size);
    else if (
      plainOne &&
      size.alone &&
      !claimed.has(label) &&
      pipeSize(size.size) &&
      onOneRun(size, found, paperMm(reachMm))
    ) {
      labels.push({ ...size, plain: true });
      plainCount++;
    } else if (anyBand && !claimed.has(label) && pipeSize(size.size))
      labels.push({ ...size, bandOnly: true });
    else if (pipeSize(size.size)) extra.push(size);
  }
  // Two sizes on one straight duct: it is cut where the drawing shows that
  // it changes, before any run takes a size.
  if (marks.size)
    found = found.flatMap((run) => cutAtSizes(run, marks.get(run) ?? []));
  // The same long leader used to file a band colour also tells us a
  // worded caption beside a different band cannot veto that band's size.
  if (anyBand)
    for (const end of followLeaders(
      labels
        .filter((l) => l.bandOnly && !l.alone)
        .map((l) => ({ ...l, original: l })),
      strokes,
      found,
      {
        near: 2,
        longest: paperMm(LABEL_LEADER_MM),
        reach: paperMm(reachMm),
        past: paperMm(reachMm),
        away: paperMm(LEADER_AWAY_MM),
      },
    ))
      ledCaptions.set(end.original, end);
  // A group named by the code its labels carry (F, CW, HF) takes only those
  // labels, and gives them to no other group.
  const labelCodes = new Set(labels.map((l) => l.code));
  const codes = groups.map((g) => {
    const code = codeOf(g.name);
    return code !== null && labelCodes.has(code) ? code : null;
  });
  const boundCodes = codes.filter((c): c is string => c !== null);
  const placements = () => ({
    count: 0,
    missed: [] as SizeLabel[],
    far: new Map<SizeLabel, ReachMatch>(),
    local: new Map<SizeLabel, 'outside' | 'line'>(),
  });
  let placed = placements();
  const why = input.values['why-unsized'] === true;
  const factor = positiveNumber(input.values, 'chamber-width', 4, 100);
  let frames:
    | PointGrid<
        Pick<Frame, 'x0' | 'x1' | 'y0' | 'y1' | 'shape'> & {
          x: number;
          y: number;
          depth?: boolean;
        }
      >
    | undefined;
  const carry = {
    why,
    agree: policy.agree,
    cos: Math.cos(
      (positiveNumber(input.values, 'bend-angle', 30, 90) * Math.PI) / 180,
    ),
    stopped: (r: GroupedRun, x: number, y: number) => {
      if (!frames) {
        frames = new PointGrid();
        const depth = inside.filter((l) => isDepthLabel(l.text));
        if (depth.length) {
          const groups = groupSymbols(sheet.strokes, sheet.fills, {
            join: paperMm(1.5),
            line: paperMm(3),
            maxPiece: paperMm(30),
            maxSymbol: paperMm(20),
          });
          const named = depthsOf(
            groups.map((g) => ({ g })),
            depth,
            sheet.strokes,
            paperMm(5),
          );
          const kind = (f: (typeof groups)[number]) =>
            [f.shape, Math.round(f.x1 - f.x0), Math.round(f.y1 - f.y0)].join(
              '|',
            );
          const kinds = new Set([...named.keys()].map(kind));
          for (const f of groups)
            if (!f.mask && kinds.has(kind(f)))
              frames.add({
                ...f,
                x: (f.x0 + f.x1) / 2,
                y: (f.y0 + f.y1) / 2,
                depth: true,
              });
        }
        for (const group of tagFrames(sheet, { xrefs: true }).values())
          for (const f of group)
            frames.add({ ...f, x: (f.x0 + f.x1) / 2, y: (f.y0 + f.y1) / 2 });
      }
      const radius = paperMm(15);
      const min = (r.width || r.pen || 1) * factor;
      for (const f of frames.inBox(
        x - radius,
        y - radius,
        x + radius,
        y + radius,
      )) {
        const w = f.x1 - f.x0,
          h = f.y1 - f.y0;
        if (
          (!f.depth && (w < min || h < min)) ||
          x < f.x0 ||
          x > f.x1 ||
          y < f.y0 ||
          y > f.y1
        )
          continue;
        if (
          f.shape !== 'circle' ||
          ((x - f.x) / w) ** 2 + ((y - f.y) / h) ** 2 <= 0.25
        )
          return true;
      }
      return false;
    },
  };
  let sized = sizeRuns(
    found,
    labels,
    { reach: paperMm(reachMm), codes, bandSize, odMm, guard, carry, ducts },
    placed,
  );
  // Leaders take precedence. A leader endpoint is not a sample of the
  // distance an author leaves between a label and its pipe.
  const led = followLeaders(
    placed.missed.map((l) => ({ ...l, original: l })),
    strokes,
    found,
    { near: 2, longest: paperMm(LEADER_MM), reach: paperMm(reachMm) },
  );
  const moved = new Map(led.map((l) => [l.original, l]));
  for (const l of moved.keys()) placed.far.delete(l);
  const learned = policy.learn
    ? learnReach(placed.far, policy.minimum, policy.max)
    : undefined;
  const used = learned ? round(learned.reach * MM_PER_PT, 3) : reachMm;
  let byLeader = 0;
  if (led.length || learned) {
    placed = placements();
    sized = sizeRuns(
      found,
      labels.map((l) => moved.get(l) ?? l),
      {
        reach: learned?.reach ?? paperMm(reachMm),
        codes,
        bandSize,
        odMm,
        guard,
        carry,
        ducts,
        ...(learned ? { learned: learned.labels } : {}),
      },
      placed,
    );
    const missed = new Set(placed.missed);
    byLeader = led.filter((l) => !missed.has(l)).length;
  }
  // Show an actionable distance only for labels with a clear match.
  let more = 0,
    nearest = Infinity,
    wideReach = 0;
  for (const { best, rival } of placed.far.values())
    if (!rival) {
      const gap = round(best.off * MM_PER_PT, 3);
      more++;
      nearest = Math.min(nearest, gap);
      wideReach = Math.max(wideReach, gap);
    }
  const distances =
    nearest === wideReach ? String(wideReach) : `${nearest} to ${wideReach}`;
  const picturesLine =
    sheet.pictureShare >= PICTURE_NOTE
      ? `pictures cover ${percent(sheet.pictureShare)} of the page; pipes drawn in them are not measured`
      : '';
  const labelsLine = `${placed.count} of ${labels.length} size labels in the area sit on a measured run${byLeader > 0 ? ` (${byLeader} at the end of a leader line)` : ''}${plainCount > 0 ? ` (${plainCount} written alone, each within reach of exactly one run: basis plain${anyBand ? ', or label on a band' : ''})` : ''}${labels.length > placed.count ? '; the others belong to pipe that is not in these groups, or fit no run' : ''}${more > 0 ? `; ${more} more sit${more === 1 ? 's' : ''} ${distances} mm from a run. Try --reach ${Math.max(used, wideReach)} and check sized_by` : ''}`;
  const settingsText = settingsLine(
    settings,
    `; a size label counts within ${used} mm of its run${learned ? `, learned from ${learned.labels.size} labels` : ''}${marks.size && input.values.reach === undefined ? ", or within its own text height of a duct's" : ''}${plain ? ', plain sizes no tag claims included' : plainCount > 0 ? ', a plain size no tag claims included when it lies on exactly one run' : ''}${boundCodes.length ? `; labels coded ${boundCodes.join(', ')} go only to the groups of those names` : ''}`,
    notes,
    (pt) => pt / scale.ptPerM,
  );
  // A width by a height sizes no system that is not a duct. One beside a pipe
  // is an opening or a tile; several may mean that the system is a duct.
  const ductLine = [...unnamed]
    .filter(([, texts]) => texts.length > 1)
    .map(([group, texts]) => {
      const name = (groups[group] as Group).name;
      return `${texts.length} labels along ${name} write a width by a height, such as ${texts[0]}: that sizes only a duct. If ${name} is a duct, say so in its name, as in --group '${name} duct=...'; otherwise they are openings or fittings`;
    })
    .join('. ');
  const m = (pt: number) => pt / scale.ptPerM;
  const reasons = why
    ? sized.flatMap((r) =>
        !r.size
          ? [
              {
                group: (groups[r.group] as Group).name,
                at: { x: round(r.x0, 1), y: round(r.y0, 1) },
                length_m: round(m(r.length), 3),
                reason: r.why,
              },
            ]
          : [],
      )
    : [];
  const proposals = sized.flatMap((r) =>
    r.proposal
      ? [
          {
            group: (groups[r.group] as Group).name,
            at: {
              x: round((r.x0 + r.x1) / 2, 1),
              y: round((r.y0 + r.y1) / 2, 1),
            },
            length_m: round(m(r.length), 3),
            ...r.proposal,
            applied: policy.agree,
          },
        ]
      : [],
  );
  // A leader moves a vote to its tip. Reports and colour evidence
  // still refer to the text where it was written.
  const origins = new Map<SizeLabel, SizeLabel>(
    led.map((l) => [l, l.original]),
  );
  const original = (l: SizeLabel) => origins.get(l) ?? l;
  const unplacedRows = placed.missed.map((miss) => {
    const match = placed.far.get(miss);
    const l = original(miss);
    return {
      label: l.text,
      size: l.size,
      code: l.code,
      x: Math.round((l.x0 + l.x1) / 2),
      y: Math.round((l.y0 + l.y1) / 2),
      ...(match?.rival
        ? {
            reason: 'two runs compete',
            runs: [match.best, match.rival].map(({ run, off }) => ({
              group: (groups[run.group] as Group).name,
              off_mm: round(off * MM_PER_PT, 3),
              from: [round(run.x0, 1), round(run.y0, 1)],
              to: [round(run.x1, 1), round(run.y1, 1)],
            })),
          }
        : match
          ? {
              reason: 'outside reach',
              off_mm: round(match.best.off * MM_PER_PT, 3),
            }
          : placed.local.get(miss) === 'outside'
            ? { reason: 'beside a run outside these groups' }
            : {}),
    };
  });
  const competing = unplacedRows.filter((l) => 'runs' in l);
  const conflicts = sized.flatMap((r) =>
    r.conflict
      ? [
          {
            group: (groups[r.group] as Group).name,
            at: {
              x: round((r.x0 + r.x1) / 2, 1),
              y: round((r.y0 + r.y1) / 2, 1),
            },
            length_m: round(m(r.length), 3),
            ...r.conflict,
          },
        ]
      : [],
  );
  const coloursLine = coloursText(notes, groups, m);
  const hatched = hatchRows(notes, groups, m);
  const hatchLine = hatched.length ? hatchText(hatched) : null;
  const gapsLine = notes.wider
    .map(({ group, gapMm, pt, widerPt }) => {
      const name = (groups[group] as Group).name;
      return `group ${name}: at ${gapMm} mm its pieces join into ${round(m(widerPt), 1)} m, not ${round(m(pt), 1)} m; its dashes may be farther apart than --gap. Check with \`drawing-axi runs\`, then pass --group-gap ${name}=${gapMm}`;
    })
    .join('. ');

  const groupRows: Row[] = groups.map((group, index) => {
    const mine = sized.filter((r) => r.group === index);
    const length = mine.reduce((s, r) => s + r.length, 0);
    const unsized = mine
      .filter((r) => !r.size)
      .reduce((s, r) => s + r.length, 0);
    return {
      group: group.name,
      length_m: round(m(length), 3),
      runs: mine.length,
      sized_m: round(m(length - unsized), 3),
      unsized_m: round(m(unsized), 3),
      ...warning,
    };
  });
  const bySize = new Map<
    string,
    {
      group: number;
      size: string | null;
      length: number;
      labelled: number;
      byWidth: number;
      along: number;
      runs: number;
      /** Band length by outside diameter in mm. */
      ods: Map<number, number>;
    }
  >();
  for (const run of sized) {
    const key = `${run.group}|${run.size ?? ''}`;
    const e = bySize.get(key) ?? {
      group: run.group,
      size: run.size,
      length: 0,
      labelled: 0,
      byWidth: 0,
      along: 0,
      runs: 0,
      ods: new Map<number, number>(),
    };
    e.length += run.length;
    if (run.basis === 'label' || run.basis === 'plain')
      e.labelled += run.length;
    if (run.basis === 'along') e.along += run.length;
    if (run.basis === 'width') e.byWidth += run.length;
    if (run.width) {
      const od = Math.round(odMm(run.width));
      e.ods.set(od, (e.ods.get(od) ?? 0) + run.length);
    }
    e.runs++;
    bySize.set(key, e);
  }
  /** The outside diameter most of a row's band length is drawn at. */
  const odOf = (ods: Map<number, number>): number | null =>
    [...ods].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const sizeRows: Row[] = [...bySize.values()]
    .sort(
      (a, b) =>
        a.group - b.group ||
        Number(a.size === null) - Number(b.size === null) ||
        b.length - a.length,
    )
    .map((e) => ({
      group: (groups[e.group] as Group).name,
      size: e.size ?? 'unsized',
      length_m: round(m(e.length), 3),
      ...(e.along ? { along_m: round(m(e.along), 3) } : {}),
      labelled_m: e.size === null ? null : round(m(e.labelled), 3),
      ...(anyBand
        ? {
            width_m: e.size === null ? null : round(m(e.byWidth), 3),
            od_mm: odOf(e.ods),
          }
        : {}),
      runs: e.runs,
      ...warning,
    }));
  // How the band runs a label sizes agree with their own width.
  const bandRuns = sized.filter((r) => r.width);
  const disagree = new Map<string, { length: number; runs: number }>();
  let agreePt = 0;
  for (const run of bandRuns) {
    if ((run.basis !== 'label' && run.basis !== 'plain') || !run.size) continue;
    const width = bandSize(run.width as number);
    if (width === null || width === run.size) {
      if (width !== null) agreePt += run.length;
      continue;
    }
    const key = `label ${run.size} on a ${Math.round(odMm(run.width as number))} mm band`;
    const e = disagree.get(key) ?? { length: 0, runs: 0 };
    e.length += run.length;
    e.runs++;
    disagree.set(key, e);
  }
  const disagreePt = [...disagree.values()].reduce((s, e) => s + e.length, 0);
  const widthPt = bandRuns
    .filter((r) => r.basis === 'width')
    .reduce((s, r) => s + r.length, 0);
  // Band runs left unsized: no standard pipe is that wide, and no label or
  // touching run names a size that fits the width.
  const odsLeft = new Map<number, number>();
  for (const run of bandRuns) {
    if (run.size) continue;
    const od = Math.round(odMm(run.width as number));
    odsLeft.set(od, (odsLeft.get(od) ?? 0) + run.length);
  }
  const leftPt = [...odsLeft.values()].reduce((s, v) => s + v, 0);
  const leftText = leftPt
    ? `; ${round(m(leftPt), 1)} m of band runs are left unsized: no standard pipe is ${[
        ...odsLeft,
      ]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([od]) => `${od} mm`)
        .join(
          ', ',
        )} across, and no label or touching run names a size that fits. A band much wider than the sheet's sizes may be a main, a duct or a sleeve: look at it with \`drawing-axi render\` before counting it as pipe`
    : '';
  const bandsLine = bandRuns.length
    ? `a band pipe's width at the sheet's scale is its outside diameter (od_mm); ${round(m(widthPt), 1)} m of band runs no label sizes are sized by it, as the nearest standard pipe within 8% of the kinds of size the sheet writes (${(families.length ? families : ['inch', 'metric']).join(', ')})${
        agreePt || disagreePt
          ? `; on runs a label sizes, label and width agree on ${round(m(agreePt), 1)} m${
              disagreePt
                ? ` and disagree on ${round(m(disagreePt), 1)} m: ${[
                    ...disagree,
                  ]
                    .sort((a, b) => b[1].length - a[1].length)
                    .slice(0, 4)
                    .map(([k, e]) => `${k}, ${round(m(e.length), 1)} m`)
                    .join('; ')}`
                : ''
            }`
          : ''
      }${leftText}`
    : null;
  const left = leftoverBands(sheet, groups, settings);
  const leftLine = left.length ? leftoverText(left, swatches(), m) : null;
  // Which label sized what, so a wrong pairing can be seen.
  const byLabel = new Map<
    string,
    {
      group: number;
      size: string;
      label: string;
      length: number;
      runs: number;
      off_mm: number;
    }
  >();
  for (const run of sized) {
    if ((run.basis !== 'label' && run.basis !== 'plain') || !run.size) continue;
    if (!run.label) continue;
    const off_mm = round((run.off ?? 0) * MM_PER_PT, 3);
    const key = `${run.group}|${run.size}|${run.label}|${off_mm}`;
    const e = byLabel.get(key) ?? {
      group: run.group,
      size: run.size,
      label: run.label,
      off_mm,
      length: 0,
      runs: 0,
    };
    e.length += run.length;
    e.runs++;
    byLabel.set(key, e);
  }
  const labelRows: Row[] = [...byLabel.values()]
    .sort((a, b) => a.group - b.group || b.length - a.length)
    .map((e) => ({
      group: (groups[e.group] as Group).name,
      size: e.size,
      label: e.label,
      off_mm: e.off_mm,
      labelled_m: round(m(e.length), 3),
      runs: e.runs,
      ...warning,
    }));
  // Labels with a group's code that sit on no run: the sheet names a size
  // for the system there, and does not say which pipe.
  const apart = new Map<
    string,
    { group: number; size: string; label: string; labels: number }
  >();
  for (const label of placed.missed) {
    const group = label.code === null ? -1 : codes.indexOf(label.code);
    if (group < 0) continue;
    // One row for each way the label is written: CW1 and C.W.2 are two rows.
    const key = `${group}|${label.size}|${label.text}`;
    const e = apart.get(key);
    if (e) e.labels++;
    else
      apart.set(key, { group, size: label.size, label: label.text, labels: 1 });
  }
  const apartRows: Row[] = [...apart.values()]
    .sort((a, b) => a.group - b.group || b.labels - a.labels)
    .map((e) => ({
      group: (groups[e.group] as Group).name,
      size: e.size,
      label: e.label,
      labels: e.labels,
    }));
  // Every size label lying along a group's runs, as written, with how many
  // places write it, and the length of the group's runs a label lies along:
  // each label sizing placed on a run, at the end of its leader too, and any
  // other size label, worded ones too ("cold water Ø32"), on the run it fits
  // best within the reach, as sizing places labels. A riser tag's size is
  // the riser's. This is evidence of what the colour is: `summary` lists it
  // beside a colour the legend leaves out, and `bill` files a colour by it.
  // It sizes nothing.
  const at = (l: { text: string; x0: number; y0: number }) =>
    `${l.text.trim()}|${l.x0}|${l.y0}`;
  const sizing = new Set(labels.map(at));
  const unplaced = new Set(placed.missed.map((l) => at(original(l))));
  // A contested position cannot identify a colour for automatic filing.
  const refused = new Set(
    placed.missed
      .filter(
        (l) => placed.far.get(l)?.rival || placed.local.get(l) === 'outside',
      )
      .map((l) => at(original(l))),
  );
  if (contested && anyBand && (refused.size || placed.local.size)) {
    // Keep ordinary line captions as evidence on that line alone.
    const local = new Set([...placed.local.keys()].map((l) => at(original(l))));
    for (const l of inside)
      if (refused.has(at(l)) || local.has(at(l))) contested.add(l);
  }
  const tagged = claimed;
  const otherLabels = sizeLabels(inside.filter((l) => !tagged.has(l))).filter(
    (l) => !refused.has(at(l)) && (!sizing.has(at(l)) || unplaced.has(at(l))),
  );
  const other = countedLayers
    ? { count: 0, missed: [] as SizeLabel[] }
    : undefined;
  const evidence = sizeRuns(
    found,
    otherLabels,
    {
      reach: paperMm(reachMm),
      codes,
      odMm,
      guard: { ...guard, extra: [] },
      ducts,
    },
    other,
  );
  // A repeated spelling on another layer is not evidence for that layer.
  // Pass the placed label locations back to summary without changing saves.
  if (countedLayers && other) {
    const missed = new Set(other.missed);
    const counted = new Set(labels.map(at).filter((key) => !unplaced.has(key)));
    for (const l of otherLabels) if (!missed.has(l)) counted.add(at(l));
    for (const l of inside) if (counted.has(at(l))) countedLayers.add(l.layer);
  }
  const along = new Map<string, { group: number; label: string; n: number }>();
  const alongPt = new Map<number, number>();
  // The labels on each labelled run, once each: how many runs carry a
  // label, which bill files a colour by (--min-label-runs).
  const labelledRuns: Array<{ group: number; labels: string[] }> = [];
  const auditLabels =
    input.values['audit-labels'] === true ? new Map<number, string[]>() : null;
  for (const [i, run] of evidence.entries()) {
    const all = [...(sized[i]?.placed ?? []), ...(run.placed ?? [])];
    if (!all.length) continue;
    alongPt.set(run.group, (alongPt.get(run.group) ?? 0) + run.length);
    const written = [...new Set(all)];
    labelledRuns.push({ group: run.group, labels: written });
    auditLabels?.set(i, written);
    for (const label of all) {
      const key = `${run.group}|${label}`;
      const e = along.get(key);
      if (e) e.n++;
      else along.set(key, { group: run.group, label, n: 1 });
    }
  }
  const alongRows: Row[] = [...along.values()]
    .sort((a, b) => a.group - b.group || b.n - a.n)
    .map((e) => ({
      group: (groups[e.group] as Group).name,
      label: e.label,
      labels: e.n,
    }));
  // Use measured positions for comparisons before rounding saved rows.
  if (summary?.geometry)
    for (const r of sized)
      summary.geometry.push({
        group: (groups[r.group] as Group).name,
        from: [r.x0, r.y0],
        to: [r.x1, r.y1],
        length_m: round(m(r.length), 3),
      });
  const total = sized.reduce((s, r) => s + r.length, 0);
  // The saved copy keeps a thousandth of a metre; the screen rounds to a tenth.
  const screen = (rows: Row[]): Row[] =>
    rows.map((r) =>
      Object.fromEntries(
        Object.entries(r).map(([k, v]) => [
          k,
          typeof v === 'number' && k.endsWith('_m') ? round(v, 1) : v,
        ]),
      ),
    );
  const saved = save(input.io, str(input.values, 'save'), {
    file: name,
    page: sheet.page,
    scale: {
      ratio: scale.ratio,
      pt_per_m: scale.ptPerM,
      basis: scale.basis,
      text: scaleLine(scale),
    },
    size_labels: labelsLine,
    ...(ductLine ? { duct_sizes: ductLine } : {}),
    ...(picturesLine ? { pictures: picturesLine } : {}),
    ...(gapsLine ? { gaps: gapsLine } : {}),
    ...(coloursLine ? { colours: coloursLine } : {}),
    ...(hatchLine ? { hatch: hatchLine, hatch_fields: hatched } : {}),
    ...(bandsLine ? { band_widths: bandsLine } : {}),
    ...(leftLine ? { bands_left_out: leftLine } : {}),
    ...(noBands ? { bands_note: noBands } : {}),
    settings_text: settingsText,
    settings: {
      gap_mm: settings.gapMm,
      min_mm: settings.minMm,
      reach_mm: used,
      ...(learned ? { reach_labels: learned.labels.size } : {}),
      ...(policy.agree ? { carry_chambers: 'agree' } : {}),
      plain_size_labels: plain,
      ...(plainOne ? { plain_one: true } : {}),
      bands: input.values.bands === true,
      region: settings.area.region,
      exclude: settings.area.exclude,
    },
    groups: groupRows.map((row, index) => ({
      ...row,
      layers: (groups[index] as Group).picks.map((p) => p.name),
      edge_pairs: notes.pairs[index] ?? 0,
      ...(notes.pairs[index]
        ? { edge_pair_labels: notes.pairLabels[index] ?? emptyPairLabels() }
        : {}),
      along_m: round(m(alongPt.get(index) ?? 0), 3),
    })),
    // Every size label that found no run, with its place, to look at.
    unplaced: unplacedRows,
    ...(proposals.length ? { size_proposals: proposals } : {}),
    ...(conflicts.length ? { size_conflicts: conflicts } : {}),
    ...(reasons.length ? { unsized_why: reasons } : {}),
    sizes: sizeRows,
    labels: labelRows,
    labels_apart: apartRows,
    run_labels: alongRows,
    run_label_sets: labelledRuns.map((r) => ({
      group: (groups[r.group] as Group).name,
      labels: r.labels,
    })),
    runs: sized.map(
      (r: SizedRun & { layer?: string; centre?: boolean }, i) => ({
        group: (groups[r.group] as Group).name,
        layer: r.layer,
        size: r.size,
        basis: r.basis,
        label: r.label,
        ...(auditLabels?.has(i) ? { size_labels: auditLabels.get(i) } : {}),
        ...(r.width ? { od_mm: Math.round(odMm(r.width)) } : {}),
        // Measured once, on the centre line between two edges.
        ...(r.centre ? { edges: 2 } : {}),
        length_m: round(m(r.length), 3),
        from: [round(r.x0, 1), round(r.y0, 1)],
        to: [round(r.x1, 1), round(r.y1, 1)],
        ...warning,
      }),
    ),
  });
  const anyUnsized = sized.some((r) => !r.size);
  const help = sized.length
    ? [
        ...(anyUnsized
          ? [
              'Run `drawing-axi tags <file.pdf>` and read the legend to size the unsized runs; never guess a size',
            ]
          : []),
        'Run `drawing-axi runs <file.pdf> --group <name>=<layer>` for each run and where it is',
        'Run `drawing-axi legend <file.pdf>` for the box to pass as --exclude, so legend samples are not measured',
      ]
    : [
        'Run `drawing-axi layers <file.pdf>` for the layers that hold long runs',
      ];
  const columns = anyBand
    ? ['group', 'size', 'length_m', 'labelled_m', 'width_m', 'od_mm', 'runs']
    : ['group', 'size', 'length_m', 'labelled_m', 'runs'];
  if (sizeRows.some((r) => r.along_m)) columns.splice(4, 0, 'along_m');
  columns.push(...Object.keys(warning));
  return bounded(
    {
      total: full ? sizeRows.length : Math.min(sizeRows.length, limit),
      narrower:
        'drawing-axi measure <file.pdf> with fewer groups, or --save <file.json>',
      build: (shown, fieldLimit) => {
        const cap = full ? sizeRows.length : Math.min(sizeRows.length, limit);
        const dropped = sizeRows.length - Math.min(shown, cap);
        const doc: Row = {
          summary: `${plural(groups.length, 'group')}, ${round(m(total), 1)} m in ${plural(sized.length, 'run')}${dropped ? `; the last ${dropped} size rows left out to fit, use --limit or --save` : ''}`,
          file: name,
          scale: scaleLine(scale),
          settings: settingsText,
          size_labels: labelsLine,
          ...(ductLine ? { duct_sizes: ductLine } : {}),
          ...(picturesLine ? { pictures: picturesLine } : {}),
          ...(gapsLine ? { gaps: gapsLine } : {}),
          ...(coloursLine ? { colours: coloursLine } : {}),
          ...(hatchLine ? { hatch: hatchLine } : {}),
          ...(bandsLine ? { band_widths: bandsLine } : {}),
          ...(leftLine ? { bands_left_out: leftLine } : {}),
          ...(noBands ? { bands_note: noBands } : {}),
          ...(saved ? { saved } : {}),
          groups: screen(groupRows).map((r) =>
            tableRow(
              r,
              [
                'group',
                'length_m',
                'runs',
                'sized_m',
                'unsized_m',
                ...Object.keys(warning),
              ],
              fieldLimit,
            ),
          ),
          ...(competing.length
            ? { unplaced: full ? competing : competing.slice(0, 4) }
            : {}),
          ...(proposals.length
            ? { size_proposals: full ? proposals : proposals.slice(0, 4) }
            : {}),
          ...(conflicts.length
            ? { size_conflicts: full ? conflicts : conflicts.slice(0, 12) }
            : {}),
          ...(reasons.length
            ? { unsized_why: full ? reasons : reasons.slice(0, 12) }
            : {}),
          sizes: screen(sizeRows)
            .slice(0, Math.min(shown, cap))
            .map((r) => tableRow(r, columns, fieldLimit)),
          // Which label sized what: a label of another system here is a
          // wrong pairing to check.
          ...(labelRows.length > 12
            ? {
                sized_by_shown: `the first 12 of ${labelRows.length}; --save writes all`,
              }
            : {}),
          ...(labelRows.length
            ? {
                sized_by: screen(labelRows)
                  .slice(0, 12)
                  .map((r) =>
                    tableRow(
                      r,
                      [
                        'group',
                        'size',
                        'label',
                        'off_mm',
                        'labelled_m',
                        'runs',
                        ...Object.keys(warning),
                      ],
                      fieldLimit,
                    ),
                  ),
              }
            : {}),
          // A size the sheet names for a system, away from any pipe: it is
          // for the owner to confirm, not a measured size.
          ...(apartRows.length > 12
            ? {
                labels_apart_shown: `the first 12 of ${apartRows.length}; --save writes all`,
              }
            : {}),
          ...(apartRows.length
            ? {
                labels_apart: apartRows
                  .slice(0, 12)
                  .map((r) =>
                    tableRow(
                      r,
                      ['group', 'size', 'label', 'labels'],
                      fieldLimit,
                    ),
                  ),
              }
            : {}),
        };
        return render(doc, help);
      },
    },
    full,
  );
}
