// `layers`: every layer with the length of straight runs drawn on it. The
// layers that carry pipes stand out: long runs, one colour. Split by colour,
// or by colour and line style where one grey holds more than one system, or
// list only the pipes drawn as filled bands, named by the legend's swatches.
// An unnamed band colour says which named system runs beside it.

import type { CommandInput } from '../cli/table.ts';
import type { LegendEntry } from '../drawing/legend.ts';
import {
  colorHex,
  isGrey,
  type Label,
  type Stroke,
  styleText,
  widthKey,
} from '../drawing/model.ts';
import { buildRuns, type Run, segmentsOf } from '../drawing/runs.ts';
import type { GroupedRun } from '../drawing/sizes.ts';
import { AxiError, usage } from '../errors.ts';
import { countLine, listOutput, type Row } from '../output/views.ts';
import {
  alongsideShare,
  areaOf,
  BESIDE_MM,
  bandsOf,
  clipStrokes,
  inkOf,
  inkText,
  knockoutLine,
  knockoutRows,
  knockoutsOf,
  LETTER_GAPS,
  labelsText,
  legendSystems,
  linetypeLetters,
  NO_LAYER,
  NO_RESEMBLANCE,
  NOT_IN_LEGEND,
  namedByLabels,
  nearestSwatch,
  type OpenedSheet,
  openSheet,
  paperMm,
  pipeLabel,
  pipeLabelsOn,
  positiveInt,
  positiveNumber,
  type Resemblance,
  resemblance,
  resemblanceText,
  resembleWithin,
  round,
  runsWithText,
  STYLE_SPLIT,
  save,
  scaleOf,
  str,
  swatchesOf,
  swatchLegend,
  swatchNames,
  systemOfLabels,
  inArea as within,
} from './common.ts';
import { lengthWarning, scaleLine } from './info.ts';

/** Labels this far from a band pipe's edge, in mm on paper, are along it. */
const ALONG_MM = 3;

/** At most this many colours not in the legend are shown; --save writes all. */
const UNLISTED_SHOWN = 12;

/** The labels inside the legend's rows: captions, not labels on a pipe. */
function captionsOf(
  entries: readonly LegendEntry[],
  labels: readonly Label[],
): Set<Label> {
  return new Set(
    labels.filter((l) => {
      const x = (l.x0 + l.x1) / 2;
      const y = (l.y0 + l.y1) / 2;
      return entries.some(
        (e) => x >= e.x0 && x <= e.x1 && y >= e.y0 && y <= e.y1,
      );
    }),
  );
}

export function layers(
  input: CommandInput,
  page?: OpenedSheet,
  scaleSheet?: OpenedSheet['sheet'],
  contested?: ReadonlySet<Label>,
): string {
  const by = str(input.values, 'by')?.toLowerCase();
  if (by !== undefined && !['color', 'colour', 'style', 'fill'].includes(by))
    throw usage(
      '--by takes color, for one row per colour of each layer; style, for one row per colour, line width and dash; or fill, for the pipes drawn as filled bands, one row per colour and width.',
    );
  const byFill = by === 'fill';
  // A band's row is named by its style, as the measuring commands take it.
  const byStyle = by === 'style' || byFill;
  const split = input.values.split === true || by !== undefined;
  const { sheet, name } = page ?? openSheet(input);
  const match = str(input.values, 'match')?.toLowerCase();
  const limit = positiveInt(input.values, 'limit', 20);
  const gap = paperMm(positiveNumber(input.values, 'gap', 8, 100));
  const min = paperMm(positiveNumber(input.values, 'min', 6, 1000));
  const area = areaOf(input.values);
  const own = input.values.own === true;
  const letters = linetypeLetters(sheet);
  let warning: ReturnType<typeof lengthWarning> = {};
  let ptPerM: number | null = null;
  let scaleText = 'not stated; lengths are left out, pass --scale 1:N';
  try {
    const scale = scaleOf(input.values, scaleSheet ?? sheet);
    warning = lengthWarning(scale);
    ptPerM = scale.ptPerM;
    scaleText = scaleLine(scale);
  } catch (error) {
    if (!(error instanceof AxiError) || error.code !== 'scale_unknown')
      throw error;
  }
  // Walls drawn as a filled shape with a pale one over its inside: fills
  // that are not pipes, said so beside the bands.
  const knockouts =
    by === 'fill' || by === 'style'
      ? knockoutRows(sheet, knockoutsOf(sheet, ptPerM, area), ptPerM)
      : [];
  const buckets = new Map<string, { layer: number; strokes: Stroke[] }>();
  const inArea = clipStrokes(sheet.strokes, area);
  for (const stroke of byFill ? bandsOf(inArea) : inArea) {
    const key = byStyle
      ? `${stroke.layer}|${stroke.color}|${widthKey(stroke.width)}|${stroke.dash}`
      : split
        ? `${stroke.layer}|${stroke.color}`
        : `${stroke.layer}`;
    const bucket = buckets.get(key);
    if (bucket) bucket.strokes.push(stroke);
    else buckets.set(key, { layer: stroke.layer, strokes: [stroke] });
  }
  const rows: Row[] = [];
  /** A band row's runs, to find the labels along them. */
  const runsByRow = new Map<Row, GroupedRun[]>();
  for (const bucket of buckets.values()) {
    const layerName = sheet.layers[bucket.layer]?.name ?? NO_LAYER;
    if (match && !layerName.toLowerCase().includes(match)) continue;
    // A layer brought in from a referenced file carries that file's name
    // before a bar: the architect's background, mostly.
    if (own && layerName.includes('|')) continue;
    let runLength = 0;
    const kept: Run[] = [];
    for (const run of buildRuns(segmentsOf(bucket.strokes), {
      gap,
      letters,
      letterGap: gap * LETTER_GAPS,
    }))
      if (run.length >= min) {
        runLength += run.length;
        kept.push(run);
      }
    // The colour most of the layer's ink is drawn in.
    const inkByColor = new Map<number, number>();
    for (const stroke of bucket.strokes) {
      const p = stroke.pts;
      let ink = 0;
      for (let i = 0; i + 3 < p.length; i += 2)
        ink += Math.hypot(
          (p[i + 2] as number) - (p[i] as number),
          (p[i + 3] as number) - (p[i + 1] as number),
        );
      inkByColor.set(stroke.color, (inkByColor.get(stroke.color) ?? 0) + ink);
    }
    const colors = [...inkByColor].sort((a, b) => b[1] - a[1]);
    const top = colors[0] as [number, number];
    // Split by style, a row is named by the selector the measuring commands
    // take: `(no layer)@#666666 w0.70 solid`.
    const named = byStyle
      ? `${layerName}@${colorHex(top[0])} ${styleText(bucket.strokes[0] as Stroke)}`
      : layerName;
    const row: Row = {
      layer:
        input.values['include-off'] === true &&
        sheet.layers[bucket.layer]?.hidden
          ? `${named} (switched off)`
          : named,
      run_m: ptPerM === null ? null : round(runLength / ptPerM, 1),
      strokes: bucket.strokes.length,
      color:
        colors.length > 1
          ? `${colorHex(top[0])} +${colors.length - 1}`
          : colorHex(top[0]),
      ...warning,
      _sort: runLength,
      _layer: bucket.layer,
      _color: top[0],
    };
    rows.push(row);
    if (byFill) {
      const width = (bucket.strokes[0] as Stroke).width;
      runsByRow.set(
        row,
        kept.map((r) => ({ ...r, group: 0, edge: width / 2 })),
      );
    }
  }
  rows.sort(
    (a, b) =>
      (b._sort as number) - (a._sort as number) ||
      String(a.layer).localeCompare(String(b.layer)),
  );
  // What the legend's swatches call each colour; a colour they do not show
  // is still a pipe, listed once with the labels along it.
  const unlisted: Row[] = [];
  /** The same rows as --save writes them: sizes and labels as lists. */
  const unlistedSaved: Row[] = [];
  /** What each unlisted colour resembles, for the line that says why. */
  const resembled: Array<{ color: string; resemblance: Resemblance }> = [];
  /** What --save keeps of it, apart from the rows. */
  const resemblesSaved: Row[] = [];
  let resembleLine: string | null = null;
  // Printed only when --resemble-within is given, so that the output read
  // without it is as it was; --save always keeps it.
  const resembleShown = str(input.values, 'resemble-within') !== undefined;
  if (byFill && rows.length) {
    const entries = swatchLegend(sheet);
    const names = swatchNames(entries);
    const resembleD = resembleWithin(input.values);
    // Resemblance needs a legend's swatches to resemble.
    const resembleOn = resembleD > 0 && names.size > 0;
    const pending = new Map<
      string,
      {
        row: Row;
        color: number;
        resembles: Resemblance;
        length: number;
        runs: GroupedRun[];
        /** Length by the band's diameter in mm; null when unknown. */
        sizes: Map<number | null, number>;
      }
    >();
    for (const row of rows) {
      // A band is as wide as the pipe: its width on the ground is the
      // pipe's outside diameter.
      const width = Number(
        / w(\d+(?:\.\d+)?) band$/.exec(String(row.layer))?.[1],
      );
      row.diameter_mm =
        ptPerM === null || !width ? null : Math.round((width / ptPerM) * 1000);
      const color = row._color as number;
      row.legend = names.size ? (names.get(color) ?? NOT_IN_LEGEND) : null;
      if (row.legend !== NOT_IN_LEGEND || !row._sort) continue;
      const key = `${row._layer}|${color}`;
      const resembles = resemblance(color, names, resembleD);
      const had = pending.get(key) ?? {
        row: {
          ...(row._layer === -1
            ? {}
            : { layer: sheet.layers[row._layer as number]?.name }),
          color: colorHex(color),
          nearest: nearestSwatch(color, names),
        },
        color,
        resembles,
        length: 0,
        runs: [],
        sizes: new Map<number | null, number>(),
      };
      had.length += row._sort as number;
      const diameter = (row.diameter_mm as number | null) ?? null;
      had.sizes.set(
        diameter,
        (had.sizes.get(diameter) ?? 0) + (row._sort as number),
      );
      had.runs.push(...(runsByRow.get(row) ?? []));
      pending.set(key, had);
    }
    // A pipe's own labels: a size, a slope or a system's name, each given to
    // the one colour it is written on, at the end of its leader line if it
    // has one. A room's name along a pipe is not the pipe's label.
    const skip = captionsOf(entries, sheet.labels);
    const systems = legendSystems(entries);
    const labels = sheet.labels.filter(
      (l) =>
        !skip.has(l) &&
        !contested?.has(l) &&
        within(area, (l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2) &&
        pipeLabel(l.text, systems),
    );
    const byColor = new Map<number, GroupedRun[]>();
    for (const [row, runs] of runsByRow) {
      const color = row._color as number;
      const list = byColor.get(color);
      if (list) list.push(...runs);
      else byColor.set(color, [...runs]);
    }
    const placed = pending.size
      ? pipeLabelsOn(byColor, labels, inArea, paperMm(ALONG_MM))
      : new Map<number, Label[]>();
    // A named colour is one the legend shows, or one its own labels name.
    // An unnamed colour can say which of those run beside it. That is a
    // suggestion for the owner, not an assignment.
    const beside = paperMm(BESIDE_MM);
    const runsOfSystem = new Map<string, GroupedRun[]>();
    const addSystem = (system: string, runs: readonly GroupedRun[]) => {
      if (!system || !runs.length) return;
      const list = runsOfSystem.get(system);
      if (list) list.push(...runs);
      else runsOfSystem.set(system, [...runs]);
    };
    for (const [color, runs] of byColor) {
      const legendName = names.get(color);
      if (legendName) {
        addSystem(legendName, runs);
        continue;
      }
      const answer = systemOfLabels(placed.get(color) ?? [], systems);
      if (answer) addSystem(answer, runs);
    }
    for (const { row, color, resembles, length, runs, sizes } of [
      ...pending.values(),
    ].sort((a, b) => b.length - a.length)) {
      const on = placed.get(color) ?? [];
      const named = namedByLabels(on, systems);
      // Its length by pipe size, the longest first, as a workbook row needs.
      const bySize = [...sizes]
        .filter(([, pt]) => pt > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([diameter, pt]) => ({
          ...warning,
          diameter_mm: diameter,
          run_m: ptPerM === null ? null : round(pt / ptPerM, 1),
        }));
      const counts = new Map<string, number>();
      for (const label of on) {
        const text = label.text.trim();
        counts.set(text, (counts.get(text) ?? 0) + 1);
      }
      const shown: Row = {
        ...row,
        ...warning,
        run_m: ptPerM === null ? null : round(length / ptPerM, 1),
        sizes:
          ptPerM === null
            ? null
            : bySize
                .map(
                  (z) =>
                    `${z.diameter_mm === null ? 'unsized' : `Ø${z.diameter_mm}`} ${z.run_m} m`,
                )
                .join('; '),
        labels_on: labelsText(on),
        named,
        runs_with: named
          ? null
          : runsWithText(
              [...runsOfSystem].map(([system, withRuns]) => ({
                name: system,
                share: alongsideShare(runs, withRuns, beside),
              })),
            ),
      };
      // Saved apart from the rows, at the end of the file, and only where a
      // swatch lies within the distance, so that the rows read as they did.
      if (resembleOn && resembles.near.length)
        resemblesSaved.push({
          ...(row.layer === undefined ? {} : { layer: row.layer }),
          color: row.color,
          resembles: resembles.system ?? '-',
          within: resembleD,
          near: resembles.near.map((n) => ({ ...n })),
        });
      unlisted.push({
        ...shown,
        ...(resembleOn && resembleShown
          ? { resembles: resembles.system ?? '-' }
          : {}),
      });
      resembled.push({ color: colorHex(color), resemblance: resembles });
      unlistedSaved.push({
        ...shown,
        sizes: bySize,
        labels: [...counts]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([text, count]) => ({ text, count })),
      });
    }
    if (resembleOn) resembleLine = resemblanceText(resembled, resembleD);
    else if (resembleD > 0 && resembleShown) resembleLine = NO_RESEMBLANCE;
  }
  // Split by colour, on a sheet whose legend is filled swatches: what the
  // legend calls each colour, or that it does not show it; a grey is blank.
  let byLegend = false;
  if (split && !byStyle && rows.length) {
    const names = swatchesOf(sheet);
    if (names.size) {
      byLegend = true;
      for (const row of rows)
        row.legend =
          names.get(row._color as number) ??
          (isGrey(row._color as number) ? null : NOT_IN_LEGEND);
    }
  }
  // On a sheet in greys, colour will not tell systems apart; line style may.
  const ink = inkOf(sheet.strokes);
  const inkNote =
    ink.greyscale && !byStyle
      ? `${inkText(ink)}; colour will not tell systems apart. Run \`${STYLE_SPLIT}\` to split by line width and dash too`
      : null;
  const columns = byFill
    ? ['layer', 'run_m', 'diameter_mm', 'strokes', 'legend']
    : byStyle
      ? ['layer', 'run_m', 'strokes']
      : byLegend
        ? ['layer', 'run_m', 'strokes', 'color', 'legend']
        : ['layer', 'run_m', 'strokes', 'color'];
  columns.push(...Object.keys(warning));
  const unlistedColumns = [
    ...(unlisted.some((r) => r.layer !== undefined) ? ['layer'] : []),
    'color',
    'run_m',
    'sizes',
    'nearest',
    ...(unlisted.some((r) => r.resembles !== undefined) ? ['resembles'] : []),
    'labels_on',
    'named',
    ...(unlisted.some((r) => r.runs_with) ? ['runs_with'] : []),
    ...Object.keys(warning),
  ];
  const unlistedM = unlisted.reduce((s, r) => s + Number(r.run_m ?? 0), 0);
  const besideNote = unlisted.some((r) => r.runs_with)
    ? ' Where named is empty, runs_with says which named system runs beside that colour and for what share of its length. It is a suggestion for the owner, not an assignment.'
    : '';
  // Colours with no label of their own: the set's other sheets, such as the
  // floor sheet under a ceiling sheet, may label the same colour.
  const bare = unlisted.filter((r) => r.labels_on === null);
  const bareM = bare.reduce((s, r) => s + Number(r.run_m ?? 0), 0);
  const bareNote = bare.length
    ? ` ${bare.length} of them${ptPerM === null ? '' : `, ${round(bareM, 1)} m,`} ${bare.length === 1 ? 'has' : 'have'} no label of its own on this sheet: look for the same colour on the set's other sheets before naming ${bare.length === 1 ? 'it' : 'them'} by runs_with or nearest.`
    : '';
  const unlistedLine = unlisted.length
    ? `${unlisted.length} band colour${unlisted.length === 1 ? ' is' : 's are'} not in the legend${ptPerM === null ? '' : `, ${round(unlistedM, 1)} m of runs`}: each is pipe all the same. Measure it under the system its labels name, or as a system of its own; never leave it out.${besideNote}${bareNote}${unlisted.length > UNLISTED_SHOWN ? ` The first ${UNLISTED_SHOWN} are shown; --save writes all.` : ''}`
    : null;
  const saved = save(input.io, str(input.values, 'save'), {
    file: name,
    scale: scaleText,
    ...(inkNote ? { ink: inkNote } : {}),
    layers: rows.map(({ _sort, _layer, _color, ...row }) =>
      byFill
        ? {
            layer: row.layer,
            run_m: row.run_m,
            diameter_mm: row.diameter_mm,
            strokes: row.strokes,
            legend: row.legend,
            ...warning,
          }
        : byStyle
          ? {
              layer: row.layer,
              run_m: row.run_m,
              strokes: row.strokes,
              ...warning,
            }
          : row,
    ),
    ...(unlisted.length ? { not_in_legend: unlistedSaved } : {}),
    ...(knockouts.length ? { knockout_walls: knockouts } : {}),
    ...(resemblesSaved.length ? { resembles: resemblesSaved } : {}),
    ...(resembleLine ? { resemblance: resembleLine } : {}),
  });
  const shown = input.values.full === true ? rows : rows.slice(0, limit);
  const what = byFill
    ? 'band pipe colour and width'
    : byStyle
      ? 'layer and line style'
      : split
        ? 'layer and colour'
        : 'layer';
  const whats = byFill
    ? 'band pipe colours and widths'
    : byStyle
      ? 'layers and line styles'
      : split
        ? 'layers and colours'
        : 'layers';
  return listOutput({
    key: 'layers',
    summary: rows.length
      ? `${countLine(shown.length, rows.length, what, whats)} with ink${match ? ' matching the text' : ''}, longest runs first`
      : match
        ? `0 layers match; the sheet has ${sheet.layers.length}`
        : byFill
          ? '0 pipes drawn as filled bands: every pipe here is a line'
          : '0 layers with ink',
    head: {
      file: name,
      scale: scaleText,
      ink: inkNote,
      unlisted: unlistedLine,
      resemblance: resembleShown ? resembleLine : null,
      walls: knockoutLine(knockouts),
      saved,
    },
    rows: shown,
    columns,
    tables: [
      {
        key: 'not_in_legend',
        rows: unlisted.slice(0, UNLISTED_SHOWN),
        columns: unlistedColumns,
      },
    ],
    full: input.values.full === true,
    narrower: 'drawing-axi layers <file.pdf> --match <text>',
    help: rows.length
      ? byFill
        ? [
            "Run `drawing-axi measure <file.pdf> --group <name>='<layer>@#rrggbb band'` with a row's colour, one group per system; add the width (`w9.10 band`) for one pipe size",
            ...(unlisted.length
              ? [
                  'Run `drawing-axi measure <file.pdf> --bands` to measure every band colour, in the legend or not, each as a system of its own',
                ]
              : []),
            "Run `drawing-axi render <file.pdf> --layer '<layer>@#rrggbb band' --out <file.png>` to see one system's pipes",
          ]
        : byStyle
          ? [
              "Run `drawing-axi measure <file.pdf> --group <name>='<layer>@#rrggbb w0.70 solid'` with a row's layer as printed, one group per system",
              "Run `drawing-axi render <file.pdf> --layer '<layer>@#rrggbb w0.70 solid' --out <file.png>` to see what one line style draws",
            ]
          : [
              ...(inkNote
                ? [
                    `Run \`${STYLE_SPLIT}\` for one row per colour, line width and dash`,
                  ]
                : [
                    'Run `drawing-axi layers <file.pdf> --split --match <layer>` when one layer shows more than one colour',
                  ]),
              'Run `drawing-axi measure <file.pdf> --group <name>=<layer> --group <name>=<layer>` to measure by pipe size, every system in one command',
              'Run `drawing-axi render <file.pdf> --layer <layer> --out <file.png>` to see what a layer draws',
            ]
      : ['Run `drawing-axi layers <file.pdf>` without --match for every layer'],
  });
}
