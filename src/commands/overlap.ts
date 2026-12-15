// `overlap`: lay detail sheets on the general sheet they repeat, such as
// buildings drawn at 1:50 on the site plan drawn at 1:100, and say for each
// system how much of the details' pipe the general sheet draws too. A takeoff
// of several sheets counts the general sheet whole and adds from each detail
// sheet only the pipe that no sheet before it draws.

import type { CommandInput } from '../cli/table.ts';
import { colorHex, type Sheet, type Stroke } from '../drawing/model.ts';
import {
  apply,
  generalLines,
  type Registration,
  register,
  scaleOfTransform,
  turnOf,
} from '../drawing/register.ts';
import { segmentsOf } from '../drawing/runs.ts';
import {
  nominalPtPerM,
  type Scale,
  sheetScale,
  viewsApart,
} from '../drawing/scale.ts';
import type { GroupedRun } from '../drawing/sizes.ts';
import { AxiError, usage } from '../errors.ts';
import { bounded, render } from '../output/toon.ts';
import { compact, plural, type Row, tableRow } from '../output/views.ts';
import {
  alongsideShare,
  type Box,
  bandsOf,
  clipStrokes,
  deadlineOf,
  inBox,
  type LayerPick,
  list,
  NO_LAYER,
  openSheet,
  paperMm,
  parseBox,
  percent,
  positiveInt,
  positiveNumber,
  readJson,
  round,
  save,
  scaleOf,
  seal,
  sealedOk,
  str,
  swatchesOf,
  wholeSheet,
} from './common.ts';
import { scaleLine } from './info.ts';
import {
  asideSettings,
  frameLegend,
  readItems,
  readNoteFrames,
} from './item-geometry.ts';
import {
  bandGroups,
  type Group,
  groupsOf,
  type NamedRun,
  runsOf,
  type Settings,
  settingsOf,
} from './measure.ts';

/** A placement is trusted when this share of the detail's lines lies close on the general sheet's. */
export const PLACED = 0.2;

/** At most this many systems of every layer and colour. */
const MAX_SYSTEMS = 60;

/** At most this many detail sheets in one command. */
const MAX_DETAILS = 12;

/** A found scale this far from the stated scales is worth a word. */
const SCALE_SLACK = 0.02;

/** A fit's scale may differ from the stated one by this share and place. */
const FIT_SCALE_SLACK = 0.1;

/** A placed box covers at least this share of the detail sheet, laid on the general one. */
const MIN_PLACED_SHARE = 0.01;

/**
 * Whether a fit places the detail: enough of its lines lie close, and the
 * fit has not collapsed. A transform that maps the sheet to a point or a
 * line fits every line it keeps, so its scale must be within 10% of the
 * stated one and its box at least 1% of the detail sheet laid on the
 * general sheet.
 */
function collapsed(
  reg: Registration,
  prior: number,
  detail: { width: number; height: number },
): boolean {
  const r = scaleOfTransform(reg.transform);
  if (!(r > 0) || Math.abs(r / prior - 1) > FIT_SCALE_SLACK) return true;
  const box = reg.box;
  const area = box ? (box.x1 - box.x0) * (box.y1 - box.y0) : 0;
  return area < MIN_PLACED_SHARE * detail.width * detail.height * prior * prior;
}

/** The ratios a general sheet is tried at when it states none. */
const STANDARD_RATIOS = [20, 25, 50, 100, 200, 250, 500];

/** A fit gives the general sheet's scale when its lines lie this close, in mm on paper. */
const FIT_RMS_MM = 0.5;

/** Fits of two details that give scales this far apart disagree. */
const FIT_AGREE = 0.02;

const mmOf = (pt: number) => round(pt * (25.4 / 72), 2);

/** A ratio read from a fit, snapped to a standard one within 2%. */
function snapRatio(ratio: number): number {
  const near = STANDARD_RATIOS.find(
    (n) => Math.abs(ratio / n - 1) <= FIT_AGREE,
  );
  return near ?? Math.round(ratio);
}

type Which = 'bands' | 'layers' | 'groups';

/** One system per layer and colour, the most ink first. */
function layerColourGroups(sheet: Sheet, strokes: readonly Stroke[]): Group[] {
  const ink = new Map<string, { layer: number; color: number; ink: number }>();
  for (const s of strokes) {
    const key = `${s.layer}|${s.color}`;
    let length = 0;
    for (let i = 0; i + 3 < s.pts.length; i += 2)
      length += Math.hypot(
        (s.pts[i + 2] as number) - (s.pts[i] as number),
        (s.pts[i + 3] as number) - (s.pts[i + 1] as number),
      );
    const had = ink.get(key);
    if (had) had.ink += length;
    else ink.set(key, { layer: s.layer, color: s.color, ink: length });
  }
  return [...ink.values()]
    .sort((a, b) => b.ink - a.ink)
    .slice(0, MAX_SYSTEMS)
    .map((e) => {
      const name =
        e.layer < 0 ? NO_LAYER : (sheet.layers[e.layer]?.name ?? NO_LAYER);
      return {
        name: `${name}@${colorHex(e.color)}`,
        picks: [
          { layer: e.layer, name, color: e.color, width: null, dash: null },
        ],
      };
    });
}

/**
 * The same system on the other sheet: the layer of the same name, the same
 * colour and dash, at any width, since a pipe drawn at 1:50 is twice as wide
 * on paper as at 1:100. Null when that sheet has no such layer.
 */
function counterpart(sheet: Sheet, pick: LayerPick): LayerPick | null {
  if (pick.layer < 0) return { ...pick, layer: -1, width: null };
  let index = sheet.layers.findIndex((l) => l.name === pick.name);
  if (index < 0) {
    const lower = pick.name.toLowerCase();
    const found = sheet.layers
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => l.name.toLowerCase() === lower);
    if (found.length === 1) index = (found[0] as { i: number }).i;
  }
  if (index < 0) return null;
  return {
    ...pick,
    layer: index,
    name: (sheet.layers[index] as { name: string }).name,
    width: null,
  };
}

/** A detail run laid on the general sheet. */
function laid(run: NamedRun, reg: Registration): GroupedRun {
  const [x0, y0] = apply(reg.transform, run.x0, run.y0);
  const [x1, y1] = apply(reg.transform, run.x1, run.y1);
  return {
    x0,
    y0,
    x1,
    y1,
    length: Math.hypot(x1 - x0, y1 - y0),
    parts: run.parts,
    drawn: [],
    group: run.group,
    edge: 0,
  };
}

/** The runs whose box comes within `reach` of a run's box. */
function around(
  runs: readonly GroupedRun[],
  run: GroupedRun,
  reach: number,
): GroupedRun[] {
  const x0 = Math.min(run.x0, run.x1) - reach;
  const x1 = Math.max(run.x0, run.x1) + reach;
  const y0 = Math.min(run.y0, run.y1) - reach;
  const y1 = Math.max(run.y0, run.y1) + reach;
  return runs.filter(
    (r) =>
      Math.max(r.x0, r.x1) >= x0 &&
      Math.min(r.x0, r.x1) <= x1 &&
      Math.max(r.y0, r.y1) >= y0 &&
      Math.min(r.y0, r.y1) <= y1,
  );
}

/** Centre lines only: two pipes lie on each other when their lines do. */
const centred = (runs: readonly NamedRun[]): GroupedRun[] =>
  runs.map((r) => ({ ...r, edge: 0 }));

function byName(
  runs: readonly GroupedRun[],
  groups: readonly Group[],
): Map<string, GroupedRun[]> {
  const out = new Map<string, GroupedRun[]>();
  for (const r of runs) {
    const name = (groups[r.group] as Group).name;
    const l = out.get(name);
    if (l) l.push(r);
    else out.set(name, [r]);
  }
  return out;
}

function detailScale(input: CommandInput, sheet: Sheet) {
  const given = str(input.values, 'detail-scale');
  try {
    return scaleOf(given === undefined ? {} : { scale: given }, sheet);
  } catch (error) {
    if (error instanceof AxiError && error.code === 'scale_unknown')
      throw new AxiError(
        'scale_unknown',
        'A detail sheet states no scale. Read it from its title block and pass --detail-scale 1:N.',
      );
    throw error;
  }
}

/** The systems of one sheet, as the command picks them. */
function systemsOf(
  which: Which,
  input: CommandInput,
  sheet: Sheet,
  strokes: readonly Stroke[],
  settings: Settings,
): Group[] {
  if (which === 'groups') return groupsOf(input, sheet);
  if (which === 'layers') return layerColourGroups(sheet, strokes);
  const groups: Group[] = [];
  bandGroups(sheet, groups, settings, swatchesOf(sheet));
  return groups;
}

const point = (x: number, y: number): string =>
  `${Math.round(x)},${Math.round(y)}`;

const systemsText: Record<Which, string> = {
  bands:
    'the band pipe colours, named by each sheet’s legend; a detail’s colour is matched to the same colour on the general sheet at any width',
  layers:
    'every layer and colour, matched to the same layer and colour on the general sheet',
  groups:
    'the groups given, matched to the same layers and colours on the general sheet at any width',
};

interface Tally {
  general: number;
  detail: number;
  shared: number;
  any: number;
  onGeneral: boolean;
}

/**
 * The general sheet's scale, read from where its details lie on it, when
 * the sheet states none. Placing a sheet on another needs no scale: each
 * detail is tried at the standard ratios, the most likely first, and a
 * placement whose lines lie within 0.5 mm on paper gives the paper ratio r.
 * The general scale is then the detail's ratio over r, snapped to a
 * standard ratio within 2%. Details whose fits disagree by more than 2% are
 * named, and nothing is read.
 */
function scaleFromFits(
  details: ReadonlyArray<{
    opened: { name: string; sheet: Sheet };
    scale: Scale;
  }>,
  place: (index: number, prior: number) => Registration | null,
): { ratio: number; text: string } {
  const found: Array<{
    name: string;
    stated: number;
    r: number;
    ratio: number;
  }> = [];
  let first: number | null = null;
  for (const [index, d] of details.entries()) {
    const ratios = [...STANDARD_RATIOS].sort((a, b) => {
      if (a === first) return -1;
      if (b === first) return 1;
      const want = d.scale.ratio * 2;
      return Math.abs(Math.log(a / want)) - Math.abs(Math.log(b / want));
    });
    for (const ratio of ratios) {
      const prior = d.scale.ratio / ratio;
      const reg = place(index, prior);
      if (
        !reg ||
        reg.closeShare < PLACED ||
        mmOf(reg.rms) > FIT_RMS_MM ||
        collapsed(reg, prior, d.opened.sheet)
      )
        continue;
      const r = scaleOfTransform(reg.transform);
      if (!(r > 0)) continue;
      const read = snapRatio(d.scale.ratio / r);
      found.push({
        name: d.opened.name,
        stated: d.scale.ratio,
        r,
        ratio: read,
      });
      first ??= read;
      break;
    }
  }
  const [best] = found;
  if (!best)
    throw new AxiError(
      'scale_unknown',
      'The general sheet states no scale, and no detail sheet fits on it closely enough to read one. Read it from the title block and pass --scale 1:N.',
    );
  const other = found.find(
    (f) => Math.abs(f.ratio / best.ratio - 1) > FIT_AGREE,
  );
  if (other)
    throw new AxiError(
      'scale_unknown',
      `The general sheet states no scale, and its details' fits disagree: ${best.name} reads 1:${best.ratio} and ${other.name} reads 1:${other.ratio}. Pass --scale 1:N.`,
    );
  return {
    ratio: best.ratio,
    text: `1:${best.ratio} from the fit of ${best.name} (stated 1:${best.stated}) at ${best.r.toFixed(4)}`,
  };
}

/** Read only explicit general-sheet exclusions. Detail boxes use different coordinates. */
function generalExclusions(
  input: CommandInput,
  name: string,
  page: number,
  sheetKey: string,
): Box[] {
  const file = str(input.values, 'general-summary');
  const given = list(input.values, 'general-exclude');
  if (file === undefined)
    return given.map((b) => parseBox(b, 'general-exclude'));
  if (given.length)
    throw usage('Give --general-summary or --general-exclude, not both.');
  const doc = readJson(input, file, 'The general summary');
  if (
    !Array.isArray(doc.checks) ||
    !sealedOk(doc) ||
    doc.file !== name ||
    (typeof doc.page === 'string'
      ? Number(/^(\d+) of \d+$/.exec(doc.page)?.[1])
      : doc.page) !== page ||
    doc.sheet_key !== sheetKey
  )
    throw usage(
      '--general-summary needs the unchanged summary of this general sheet and page.',
    );
  if (doc.excluded === undefined) return [];
  const invalid = () =>
    usage('The general summary has invalid excluded boxes. Save it again.');
  if (!Array.isArray(doc.excluded)) throw invalid();
  return doc.excluded.map((b) => {
    if (
      !Array.isArray(b) ||
      b.length !== 4 ||
      !b.every(Number.isFinite) ||
      b[0] >= b[2] ||
      b[1] >= b[3]
    )
      throw invalid();
    return { x0: b[0], y0: b[1], x1: b[2], y1: b[3] };
  });
}

export function overlap(input: CommandInput): string {
  const files = input.positionals.slice(1);
  if (files.length > MAX_DETAILS)
    throw new AxiError(
      'usage',
      `At most ${MAX_DETAILS} detail sheets in one command.`,
    );
  const general = openSheet(input, { at: 0, pageFlag: 'page' });
  const nearMm = positiveNumber(input.values, 'near', 2, 50);
  const near = paperMm(nearMm);
  const settings: Settings = settingsOf(input);
  const excluded = generalExclusions(
    input,
    general.name,
    general.sheet.page,
    general.sheetKey,
  );
  const generalSettings: Settings = {
    ...settings,
    area: { region: null, exclude: excluded },
  };
  const generalStrokes = clipStrokes(
    general.sheet.strokes,
    generalSettings.area,
  );
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const deadline = deadlineOf(input.io);
  const now = () => input.io.now().getTime();

  const details = files.map((_, i) => {
    const opened = openSheet(input, { at: i + 1, pageFlag: 'detail-page' });
    const strokes = clipStrokes(opened.sheet.strokes, settings.area);
    return { opened, strokes, scale: detailScale(input, opened.sheet) };
  });
  const lines = generalLines(segmentsOf(generalStrokes), near);
  // Each placement tried, by detail and by the scale it started from, so a
  // fit made to read the general sheet's scale is not made twice.
  const tries = new Map<string, Registration | null>();
  const placeOn = (index: number, prior: number): Registration | null => {
    const key = `${index}|${prior}`;
    if (!tries.has(key)) {
      const d = details[index] as (typeof details)[number];
      tries.set(
        key,
        register(segmentsOf(d.strokes), lines, {
          scale: prior,
          ...(deadline === undefined ? {} : { deadline }),
          now,
        }),
      );
    }
    return tries.get(key) ?? null;
  };
  let gScale: Scale;
  /** How the general sheet's scale was read from a detail's fit, if it was. */
  let fromFit: string | null = null;
  try {
    gScale = scaleOf(input.values, general.sheet);
  } catch (error) {
    if (!(error instanceof AxiError) || error.code !== 'scale_unknown')
      throw error;
    const read = scaleFromFits(details, placeOn);
    gScale = sheetScale(general.sheet, { ratio: read.ratio });
    fromFit = read.text;
  }

  // Which systems: those named, else the band pipes, else every layer.
  const which: Which =
    list(input.values, 'group').length || list(input.values, 'layer').length
      ? 'groups'
      : details.some((d) => bandsOf(d.strokes).length) ||
          bandsOf(generalStrokes).length
        ? 'bands'
        : 'layers';

  // Keep all linework for registration. The length passes on both sides
  // must omit capped pieces just as summary does, before joining runs.
  const { notelines } = asideSettings(input.values);
  function plan(
    sheet: Sheet,
    scale: Scale,
    systems: Group[],
    excluded: Box[] = [],
  ) {
    const original = {
      sheet,
      metres: (run: GroupedRun) => run.length / scale.ptPerM,
      total: (runs: GroupedRun[]) =>
        runs.reduce((sum, r) => sum + r.length, 0) / scale.ptPerM,
    };
    const apart = viewsApart(sheet, scale.ratio).filter(
      (v) =>
        !excluded.some((b) =>
          inBox(b, (v.box.x0 + v.box.x1) / 2, (v.box.y0 + v.box.y1) / 2),
        ),
    );
    const legend = frameLegend(input, sheet, excluded);
    const notes = readNoteFrames(
      input,
      sheet,
      scale,
      apart,
      [...excluded, ...legend.boxes],
      notelines,
      which === 'layers' ? [] : systems,
      legend.rows,
      which === 'layers',
    );
    const outlines = [...notes.removed];
    if (input.values['no-items'])
      return { ...original, sheet: notes.pipes, outlines };
    const { pipes } = readItems(
      input,
      notes.pipes,
      scale,
      excluded,
      apart,
      legend.boxes,
      notes.keep,
    );
    if (!apart.length) return { ...original, sheet: pipes, outlines };
    const metres = (run: GroupedRun) => {
      const view = apart.find((v) =>
        inBox(v.box, (run.x0 + run.x1) / 2, (run.y0 + run.y1) / 2),
      );
      return run.length / (view ? nominalPtPerM(view.ratio) : scale.ptPerM);
    };
    // A detail repeats its plan. Its frames have no plan scale and its
    // strokes must not become shared pipe at the main ratio.
    const detail = apart.filter((v) => v.detail).map((v) => v.box);
    const filtered = detail.length
      ? {
          ...pipes,
          strokes: clipStrokes(pipes.strokes, {
            region: null,
            exclude: detail,
          }),
        }
      : pipes;
    return {
      sheet: filtered,
      outlines,
      metres,
      total: (runs: GroupedRun[]) =>
        runs.reduce((sum, r) => sum + metres(r), 0),
    };
  }
  const selected = details.map((d) => {
    const groups = systemsOf(which, input, d.opened.sheet, d.strokes, settings);
    const mapped: Group[] = groups.map((g) => ({
      name: g.name,
      picks: g.picks
        .map((p) => counterpart(general.sheet, p))
        .filter((p): p is LayerPick => p !== null),
    }));
    return { d, groups, mapped };
  });
  // The general sheet's own systems, for its length and for pipe of another system.
  const gSystems =
    which === 'groups'
      ? []
      : systemsOf(which, input, general.sheet, generalStrokes, generalSettings);
  const generalPlan = plan(
    general.sheet,
    gScale,
    which === 'groups' ? selected.flatMap((s) => s.mapped) : gSystems,
    excluded,
  );
  const gAll = centred(runsOf(generalPlan.sheet, gSystems, generalSettings));
  const gByName = byName(gAll, gSystems);

  const tallies = new Map<string, Tally>();
  const tallyOf = (name: string): Tally => {
    let t = tallies.get(name);
    if (!t) {
      t = { general: 0, detail: 0, shared: 0, any: 0, onGeneral: false };
      tallies.set(name, t);
    }
    return t;
  };
  for (const [name, runs] of gByName)
    tallyOf(name).general = generalPlan.total(runs);

  /** Runs of the details placed so far, laid on the general sheet, by system. */
  const before = new Map<string, GroupedRun[]>();
  const beforeAll: GroupedRun[] = [];
  const sheetRows: Row[] = [];
  const runRows: Row[] = [];
  // Layer mode cannot see --system or --list-layer from a summary.
  // Keep both joined geometries for affected selectors, on either sheet.
  // Rebuilding the full run preserves short extensions joined to a side.
  const noteRuns: Row[] = [];
  const restore = (
    name: string,
    planSheet: ReturnType<typeof plan>,
    groups: Group[],
    options: Settings,
  ) => {
    if (which !== 'layers' || !planSheet.outlines.length) return;
    const selectors = new Set(
      planSheet.outlines.map(
        (s) =>
          `${planSheet.sheet.layers[s.layer]?.name ?? NO_LAYER}@${colorHex(s.color)}`,
      ),
    );
    const affected = groups.filter((g) => selectors.has(g.name));
    if (!affected.length) return;
    const withNotes = {
      ...planSheet.sheet,
      strokes: [...planSheet.sheet.strokes, ...planSheet.outlines],
    };
    for (const r of runsOf(withNotes, affected, options)) {
      noteRuns.push({
        sheet: name,
        page: planSheet.sheet.page,
        system: (affected[r.group] as Group).name,
        length_m: round(planSheet.metres(r), 3),
        from: [round(r.x0, 1), round(r.y0, 1)],
        to: [round(r.x1, 1), round(r.y1, 1)],
      });
    }
  };
  restore(general.name, generalPlan, gSystems, generalSettings);
  const savedSheets: Row[] = [];
  let generalNamed = which !== 'groups';
  for (const { d, groups, mapped } of selected) {
    const sheet = d.opened.sheet;
    // In groups mode, the general sheet's systems are the first detail's, mapped.
    const sameRuns = centred(
      runsOf(generalPlan.sheet, mapped, generalSettings),
    );
    const sameByGroup = new Map<number, GroupedRun[]>();
    for (const r of sameRuns) {
      const l = sameByGroup.get(r.group);
      if (l) l.push(r);
      else sameByGroup.set(r.group, [r]);
    }
    if (!generalNamed) {
      generalNamed = true;
      for (const [index, runs] of sameByGroup)
        tallyOf((mapped[index] as Group).name).general =
          generalPlan.total(runs);
    }
    const prior = gScale.ptPerM / d.scale.ptPerM;
    const reg = placeOn(details.indexOf(d), prior);
    const fitted = reg !== null && reg.closeShare >= PLACED;
    const fell = fitted && collapsed(reg, prior, sheet);
    const placed = fitted && !fell;
    const detailPlan = plan(sheet, d.scale, groups, settings.area.exclude);
    if (placed) restore(d.opened.name, detailPlan, groups, settings);
    const dRuns = runsOf(detailPlan.sheet, groups, settings);
    let sheetDetail = 0;
    let sheetShared = 0;
    const laidHere: Array<[string, GroupedRun]> = [];
    for (const run of dRuns) {
      const name = (groups[run.group] as Group).name;
      const metres = detailPlan.metres(run);
      sheetDetail += metres;
      let same = 0;
      let at: GroupedRun | null = null;
      if (placed && reg) {
        const t = tallyOf(name);
        if ((mapped[run.group] as Group).picks.length) t.onGeneral = true;
        at = laid(run, reg);
        const cover = [
          ...(sameByGroup.get(run.group) ?? []),
          ...(before.get(name) ?? []),
        ];
        same = alongsideShare([at], around(cover, at, near), near);
        const any = Math.max(
          same,
          alongsideShare(
            [at],
            around([...cover, ...gAll, ...beforeAll], at, near),
            near,
          ),
        );
        t.detail += metres;
        t.shared += metres * same;
        t.any += metres * any;
        sheetShared += metres * same;
        laidHere.push([name, at]);
      }
      runRows.push({
        sheet: d.opened.name,
        system: name,
        length_m: round(metres, 3),
        shared_m: placed ? round(metres * same, 3) : null,
        from: [round(run.x0, 1), round(run.y0, 1)],
        to: [round(run.x1, 1), round(run.y1, 1)],
        at_from: at ? [round(at.x0, 1), round(at.y0, 1)] : null,
        at_to: at ? [round(at.x1, 1), round(at.y1, 1)] : null,
      });
    }
    // A later sheet nets against this one too, once this one is counted.
    for (const [name, at] of laidHere) {
      const l = before.get(name);
      if (l) l.push(at);
      else before.set(name, [at]);
      beforeAll.push(at);
    }
    const found = reg ? scaleOfTransform(reg.transform) : null;
    const off = found === null ? 0 : Math.abs(found / prior - 1);
    const mm = (pt: number) => round(pt * (25.4 / 72), 2);
    const fitText = reg
      ? `scale ${(found as number).toFixed(4)} (stated ${prior.toFixed(4)}), turned ${round(turnOf(reg.transform), 2)}° anticlockwise, shifted ${round(reg.transform.tx, 1)},${round(reg.transform.ty, 1)} pt; ${percent(reg.closeShare)} of its lines within ${nearMm / 4} mm of a general line, ${percent(reg.share)} within ${nearMm} mm; RMS ${mm(reg.rms)} mm${fell ? "; not placed: the fit collapsed: check the sheet's direction and scale" : off > SCALE_SLACK ? `; the lines fit a scale ${percent(off)} off the stated scales: check both with \`drawing-axi scale\`` : ''}`
      : 'too few lines to place: it may be a picture, or the region holds little';
    const place =
      placed && reg?.box
        ? `${point(reg.box.x0, reg.box.y0)},${point(reg.box.x1, reg.box.y1)}`
        : null;
    sheetRows.push({
      sheet: d.opened.name,
      scale: `1:${d.scale.ratio}`,
      placed: placed ? 'yes' : 'no',
      turn: reg ? round(turnOf(reg.transform), 2) : null,
      close: reg ? percent(reg.closeShare) : null,
      detail_m: round(sheetDetail, 1),
      shared_m: placed ? round(sheetShared, 1) : null,
      only_m: placed ? round(sheetDetail - sheetShared, 1) : null,
      place,
      fit: fitText,
    });
    savedSheets.push({
      file: d.opened.name,
      page: sheet.page,
      scale: {
        ratio: d.scale.ratio,
        pt_per_m: d.scale.ptPerM,
        basis: d.scale.basis,
      },
      placed,
      fit: {
        text: fitText,
        scale: found,
        stated_scale: prior,
        turn_deg: reg ? turnOf(reg.transform) : null,
        transform: reg ? { ...reg.transform } : null,
        close_share: reg ? reg.closeShare : null,
        share: reg ? reg.share : null,
        rms_mm: reg ? mm(reg.rms) : null,
        place: placed && reg?.box ? { ...reg.box } : null,
      },
      detail_m: round(sheetDetail, 3),
      shared_m: placed ? round(sheetShared, 3) : null,
    });
  }

  const rows = [...tallies]
    .map(([system, t]) => ({
      system,
      general_m: round(t.general, 1),
      detail_m: round(t.detail, 1),
      shared_m: round(t.shared, 1),
      only_m: round(t.detail - t.shared, 1),
      net_m: round(t.general + t.detail - t.shared, 1),
      other_m: round(Math.max(0, t.any - t.shared), 1),
      _sort: t.general + t.detail - t.shared,
      _t: t,
    }))
    .filter((r) => r._sort > 0)
    .sort((a, b) => b._sort - a._sort);
  const sum = (f: (t: Tally) => number) =>
    [...tallies.values()].reduce((s, t) => s + f(t), 0);
  const gTotal = sum((t) => t.general);
  const only = sum((t) => t.detail - t.shared);
  const shared = sum((t) => t.shared);
  const dTotal = sum((t) => t.detail);
  const notPlaced = sheetRows.filter((r) => r.placed === 'no');
  const missing = rows
    .filter((r) => r._t.detail > 0 && !r._t.onGeneral)
    .map((r) => r.system);

  if (noteRuns.length) {
    const affected = new Set(noteRuns.map((r) => r.system));
    for (const r of gAll) {
      const system = (gSystems[r.group] as Group).name;
      if (affected.has(system))
        noteRuns.push({
          sheet: general.name,
          page: general.sheet.page,
          system,
          filtered: true,
          length_m: round(generalPlan.metres(r), 3),
          from: [round(r.x0, 1), round(r.y0, 1)],
          to: [round(r.x1, 1), round(r.y1, 1)],
        });
    }
  }
  const settingsText = `runs within ${nearMm} mm of each other on the general sheet's paper (${round((nearMm * gScale.ratio) / 1000, 2)} m) and within 6° count as drawn on both; each detail sheet nets against the general sheet and the detail sheets before it; systems: ${systemsText[which]}; on each sheet pieces up to ${settings.gapMm} mm apart on paper are joined and runs under ${settings.minMm} mm are left out, as measure does; ${wholeSheet(settings.area) ? 'every detail sheet whole' : 'the detail sheets inside --region and outside --exclude'}`;
  const saved = save(
    input.io,
    str(input.values, 'save'),
    seal({
      general: {
        file: general.name,
        sheet_key: general.sheetKey,
        ...(excluded.length
          ? {
              excluded: excluded.map((b) => [b.x0, b.y0, b.x1, b.y1]),
            }
          : {}),
        page: general.sheet.page,
        scale: {
          ratio: gScale.ratio,
          pt_per_m: gScale.ptPerM,
          basis: fromFit ? 'fit' : gScale.basis,
          ...(fromFit ? { text: fromFit } : {}),
        },
      },
      details: savedSheets,
      settings: {
        near_mm: nearMm,
        gap_mm: settings.gapMm,
        min_mm: settings.minMm,
        systems: which,
        region: settings.area.region,
        exclude: settings.area.exclude,
      },
      totals: {
        general_m: round(gTotal, 3),
        detail_m: round(dTotal, 3),
        shared_m: round(shared, 3),
        only_m: round(only, 3),
        net_m: round(gTotal + only, 3),
      },
      systems: rows.map(({ _sort, _t, ...r }) => ({
        ...r,
        on_general: _t.onGeneral || _t.general > 0,
      })),
      runs: runRows,
      ...(noteRuns.length ? { note_runs: noteRuns } : {}),
    }),
  );

  const placedNames = sheetRows.filter((r) => r.placed === 'yes').length;
  const summary = `${plural(placedNames, 'detail sheet')} of ${files.length} placed on ${general.name}: ${round(shared, 1)} of ${round(dTotal, 1)} m of their runs are drawn on an earlier sheet too (${percent(dTotal ? shared / dTotal : 0)}); net ${round(gTotal + only, 1)} m = general ${round(gTotal, 1)} m + ${round(only, 1)} m on the details only${notPlaced.length ? `. Not placed, and left out of net: ${notPlaced.map((r) => r.sheet).join(', ')}` : ''}`;
  const firstPlace = sheetRows.find((r) => r.place)?.place;
  const help: string[] = [
    ...(placedNames
      ? [
          'Run `drawing-axi overlap <general.pdf> <detail.pdf>... --save <file.json>` for every run with its shared length and its place on both sheets',
          ...(firstPlace
            ? [
                `Run \`drawing-axi render <general.pdf> --region ${firstPlace} --out <file.png>\` to see where the first detail lies on the general sheet`,
              ]
            : []),
        ]
      : []),
    ...(notPlaced.length
      ? [
          'Run `drawing-axi scale <file.pdf>` on a sheet not placed: a wrong stated scale stops the fit; pass --scale or --detail-scale',
          'Run `drawing-axi render <file.pdf> --out <file.png>` on a sheet not placed, to check it shows the same floor',
        ]
      : []),
  ];
  const columns = [
    'system',
    'general_m',
    'detail_m',
    'shared_m',
    'only_m',
    'net_m',
    'other_m',
  ];
  const sheetColumns = [
    'sheet',
    'scale',
    'placed',
    'turn',
    'close',
    'detail_m',
    'shared_m',
    'only_m',
    'place',
  ];
  return bounded(
    {
      total: full ? rows.length : Math.min(rows.length, limit),
      narrower:
        'drawing-axi overlap <general.pdf> <detail.pdf> --group <name>=<layer>, or --save <file.json>',
      build: (shown, fieldLimit) => {
        const cap = full ? rows.length : Math.min(rows.length, limit);
        const dropped = rows.length - Math.min(shown, cap);
        const doc: Row = {
          summary: `${summary}. ${plural(rows.length, 'system')}, the longest net first${dropped ? `; the last ${dropped} left out to fit, use --limit or --save` : ''}`,
          ...(compact(
            {
              general: fromFit
                ? `${general.name}, ${fromFit}`
                : `${general.name}, ${scaleLine(gScale)}`,
              general_excluded: excluded.length
                ? excluded
                    .map((b) => [b.x0, b.y0, b.x1, b.y1].join(','))
                    .join('; ')
                : null,
              net:
                placedNames && rows.length
                  ? (excluded.length
                      ? 'count the general sheet outside general_excluded'
                      : 'count the general sheet whole') +
                    " and add from each detail sheet only only_m: net_m per system. close is the share of a sheet's lines within a quarter of --near of the general sheet's; a sheet is placed at 20% or more. place is the box it covers on the general sheet, in its points. other_m is detail-only pipe that lies on pipe of another system of the general sheet: check its colour"
                  : null,
              not_on_general: missing.length
                ? `${missing.join(', ')}: the general sheet has no layer of that name`
                : null,
              settings: settingsText,
              saved,
            },
            fieldLimit,
          ) as Row),
          sheets: sheetRows.map((r) => tableRow(r, sheetColumns, fieldLimit)),
          fits: compact(
            sheetRows.map((r) => `${r.sheet}: ${r.fit}`),
            fieldLimit,
          ),
          systems: rows
            .slice(0, Math.min(shown, cap))
            .map((r) => tableRow(r, columns, fieldLimit)),
        };
        return render(doc, help);
      },
    },
    full,
  );
}
