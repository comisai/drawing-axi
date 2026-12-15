import type { CommandInput, Values } from '../cli/table.ts';
import { ASIDE_DEFAULTS } from '../drawing/annotations.ts';
import { framedItems } from '../drawing/items.ts';
import { FRAME_SPAN, mainView } from '../drawing/mainview.ts';
import {
  colorHex,
  isGrey,
  isPale,
  type Sheet,
  type Stroke,
  styleText,
} from '../drawing/model.ts';
import { noteFrames } from '../drawing/note-frames.ts';
import { nominalPtPerM, type Scale, type ViewApart } from '../drawing/scale.ts';
import { DEFAULT_REACH_MM, sizeOf } from '../drawing/sizes.ts';
import { usage } from '../errors.ts';
import {
  type Box,
  inBox,
  type LayerPick,
  list,
  NO_LAYER,
  paperMm,
  parseBox,
  positiveNumber,
  str,
  takes,
} from './common.ts';
import {
  legendBox,
  legendEntries,
  legendRowsLeftOut,
  sheetLegend,
} from './labels.ts';
import { captionCode } from './systems.ts';

// Both passes must remove the same frames before measuring shared pipe.
function itemGeometry(values: Values) {
  const range = (str(values, 'item-width') ?? '0.05-1.0')
    .split('-')
    .map(Number);
  const [lo, hi] = range;
  if (
    !lo ||
    !hi ||
    !Number.isFinite(hi) ||
    lo <= 0 ||
    lo >= hi ||
    range.length !== 2
  )
    throw usage('--item-width takes a range in metres, such as 0.05-1.0.');
  return {
    min: lo,
    max: hi,
    aspect: positiveNumber(values, 'item-aspect', 4, 1000),
    gap: paperMm(positiveNumber(values, 'item-gap', 0.5, 10)),
    tolerance: positiveNumber(values, 'item-tolerance', 15, 100) / 100,
  };
}

export function framesListed(values: Values) {
  const n = str(values, 'frames-listed') ?? '5';
  if (!/^\d{1,7}$/.test(n) || Number(n) > 100_000)
    throw usage('--frames-listed takes a whole number from 0 to 100000.');
  return Number(n);
}

// summary already has the confirmed legend and any rows cut by --legend.
// overlap reads the same boxes on each original page before filtering it.
export function frameLegend(
  input: CommandInput,
  sheet: Sheet,
  excluded: Box[],
) {
  const region = str(input.values, 'legend');
  const page = { ...input, values: region === undefined ? {} : { region } };
  const confirmed = region !== undefined || !!sheetLegend(sheet);
  const entries = confirmed ? legendEntries(page, sheet) : [];
  const cut =
    region === undefined ? [] : legendRowsLeftOut(page, sheet, region);
  return {
    boxes: [
      ...(entries.length
        ? [parseBox(legendBox(entries).join(','), 'legend')]
        : []),
      ...cut.filter(
        (e) =>
          !excluded.some((b) => inBox(b, e.x0, e.y0) && inBox(b, e.x1, e.y1)),
      ),
    ],
    rows: [...entries, ...cut].map((e) => ({
      text: e.text,
      color: colorHex(e.color),
    })),
  };
}

export function asideSettings(values: Values) {
  const opt = { ...ASIDE_DEFAULTS };
  for (const arg of list(values, 'aside')) {
    const [key, value, ...rest] = arg.split('=');
    const n = Number(value);
    if (
      !key ||
      !Object.hasOwn(opt, key) ||
      rest.length ||
      !(n > 0 && n <= 100) ||
      (key === 'notelines' && !Number.isInteger(n)) ||
      ((key === 'arcs' || key === 'glyphs') && (!Number.isInteger(n) || n < 2))
    )
      throw usage(
        '--aside takes pad, span, glyphs, viewport, arcs, share or notelines followed by = and a number above 0 up to 100. Counts are whole numbers, at least 2 for arcs and glyphs.',
      );
    opt[key as keyof typeof opt] = n;
  }
  return opt;
}

export function readNoteFrames(
  input: CommandInput,
  sheet: Sheet,
  scale: Scale,
  apart: ViewApart[],
  excluded: Box[],
  lines: number,
  systems: readonly { name: string; picks: LayerPick[] }[],
  legend: readonly { color: string; text: string }[],
  allLayers = false,
) {
  // Caller-supplied sample boxes protect an item from note detection.
  // They do not clip measured pipe or its outline evidence.
  const sampleBoxes = ['key', 'legend'].flatMap((flag) => {
    const box = str(input.values, flag);
    return box === undefined ? [] : [parseBox(box, flag)];
  });
  const colours = new Set(legend.map((r) => r.color.toLowerCase()));
  const names = [
    ...new Set(
      [...systems.map((s) => s.name), ...legend.map((r) => r.text)]
        .flatMap((s) => [s, captionCode(s) ?? ''])
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
  const key = (s: Stroke) =>
    `${sheet.layers[s.layer]?.name ?? NO_LAYER}@${colorHex(s.color)}`;
  const given = new Set(
    list(input.values, 'item').map((s) => s.split('=')[0]?.trim()),
  );
  const system = (s: Stroke) =>
    colours.has(colorHex(s.color)) ||
    systems.some((n) => n.picks.some((p) => takes(p, s)));
  // A grey layer can become unassigned only when explicitly listed or
  // drawn in a measured width. Leave other background ink to framed items.
  const listed = new Set(list(input.values, 'list-layer'));
  const widths = new Set(sheet.strokes.filter(system).map((s) => s.width));
  let view: ReturnType<typeof mainView> | undefined;
  const notes = noteFrames(sheet, {
    spansView: (b) => {
      if (view === undefined) view = mainView(sheet);
      const width = view ? view.box.x1 - view.box.x0 : sheet.width;
      const height = view ? view.box.y1 - view.box.y0 : sheet.height;
      return (
        b.x1 - b.x0 >= FRAME_SPAN * width || b.y1 - b.y0 >= FRAME_SPAN * height
      );
    },
    lines,
    gap: paperMm(positiveNumber(input.values, 'gap', 8, 100)),
    enabled: !input.values['keep-drawn-text'],
    reach: paperMm(
      positiveNumber(input.values, 'reach', DEFAULT_REACH_MM, 100),
    ),
    at: (x, y) => {
      if (excluded.some((b) => inBox(b, x, y))) return null;
      const own = apart.find((v) => inBox(v.box, x, y));
      return own
        ? own.detail
          ? null
          : nominalPtPerM(own.ratio)
        : scale.ptPerM;
    },
    sample: (x, y) => sampleBoxes.some((b) => inBox(b, x, y)),
    selector: (s) =>
      sheet.layers[s.layer]?.name.includes('|') && !system(s) ? null : key(s),
    given: (s) =>
      isPale(s.color) ||
      (isGrey(s.color) &&
        (!sheet.layers[s.layer] ||
          (!allLayers &&
            !listed.has(sheet.layers[s.layer]?.name ?? '') &&
            !widths.has(s.width)))) ||
      given.has(key(s)) ||
      given.has(`${key(s)} ${styleText(s)}`),
    system,
    pipeText: (l) => {
      if (sizeOf(l.text)) return true;
      return [l.text, ...l.raw.split(/[\n\r]+/u)].some((line) => {
        const t = line.trim().toUpperCase();
        return (
          sizeOf(line) ||
          names.some(
            (n) => t.startsWith(n) && !/^\p{L}/u.test(t.slice(n.length)),
          )
        );
      });
    },
  });
  const pipes = notes.removed.size
    ? { ...sheet, strokes: sheet.strokes.filter((s) => !notes.removed.has(s)) }
    : sheet;
  return { ...notes, pipes };
}

export function readItems(
  input: CommandInput,
  sheet: Sheet,
  scale: Scale,
  excluded: Box[],
  apart: ViewApart[],
  legend: Box[],
  keep?: ReadonlySet<Stroke>,
) {
  const { values } = input;
  const nested = str(values, 'item-nested') ?? 'outer';
  if (nested !== 'outer' && nested !== 'inner' && nested !== 'separate')
    throw usage('--item-nested takes outer, inner or separate.');
  const given = new Map<string, string>();
  for (const row of list(values, 'item')) {
    const i = row.indexOf('=');
    if (i <= 0 || !row.slice(i + 1).trim())
      throw usage('--item takes <selector>=<caption>.');
    given.set(row.slice(0, i).trim(), row.slice(i + 1).trim());
  }
  const samples = [...legend];
  for (const flag of ['legend', 'key']) {
    const box = str(values, flag);
    if (box !== undefined) samples.push(parseBox(box, flag));
  }
  const result = framedItems(
    keep?.size ? sheet.strokes.filter((s) => !keep.has(s)) : sheet.strokes,
    sheet.labels,
    {
      ...itemGeometry(values),
      nested,
      given,
      bar: scale.bar,
      reach: paperMm(positiveNumber(values, 'reach', 5, 100)),
      scale: ({ x, y }) => {
        const own = apart.find((v) => inBox(v.box, x, y));
        return own
          ? own.detail
            ? null
            : nominalPtPerM(own.ratio)
          : scale.ptPerM;
      },
      selector: (stroke) => {
        const layer = sheet.layers[stroke.layer]?.name ?? NO_LAYER;
        return layer.includes('|')
          ? null
          : `${layer}@${colorHex(stroke.color)}`;
      },
      sample: ({ x, y }) => samples.some((b) => inBox(b, x, y)),
      exclude: ({ x, y }) => excluded.some((b) => inBox(b, x, y)),
    },
  );
  const { removed } = result;
  const pipes = removed.size
    ? { ...sheet, strokes: sheet.strokes.filter((s) => !removed.has(s)) }
    : sheet;
  return { ...result, pipes, nested };
}
