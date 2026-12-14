// Systems the caller names for `summary`, when the sheet's own legend does
// not name them: `--system <name>=<selector>`, and `--legend-from` for a
// legend drawn on another sheet. Nothing here infers a system from a layer's
// name on its own: every system is named by the caller or by a legend row.

import { existsSync } from 'node:fs';
import type { CommandInput } from '../cli/table.ts';
import {
  colorHex,
  isGrey,
  type Sheet,
  type Stroke,
  widthKey,
} from '../drawing/model.ts';
import { AxiError, usage } from '../errors.ts';
import { plural } from '../output/views.ts';
import {
  areaOf,
  captionName,
  type LayerPick,
  legendOf,
  list,
  NO_LAYER,
  openSheet,
  paperMm,
  pickLayers,
  resolvePath,
  str,
  takes,
} from './common.ts';
import { unreadRows } from './labels.ts';

/** A system the caller named, by flag or through a legend on another sheet. */
export interface NamedSystem {
  name: string;
  /** The selector as `measure --group` takes it after `<name>=`. */
  spec: string;
  picks: LayerPick[];
  basis: 'flag' | 'legend-from';
}

/** A system's name is the caller's own words, as a `measure` group's is. */
const SYSTEM_NAME = /^[^=\p{Cc}\p{Cf}]{1,60}$/u;

/**
 * `--system <name>=<selector>`, repeatable: the selector in `measure
 * --group`'s grammar, layers joined by `+`, each `LAYER`, `LAYER@#rrggbb` or
 * a `layers --by style` row. A name given twice takes both selectors.
 */
export function systemFlags(input: CommandInput, sheet: Sheet): NamedSystem[] {
  const out: NamedSystem[] = [];
  for (const raw of list(input.values, 'system')) {
    const eq = raw.indexOf('=');
    const name = eq > 0 ? raw.slice(0, eq).trim() : '';
    const spec = eq > 0 ? raw.slice(eq + 1).trim() : '';
    if (!name || !spec)
      throw usage(
        '--system takes <name>=<layer>, with more layers joined by +, such as --system CW=P-CW or --system sewer=SEWER+VENT. A layer may name one colour, LAYER@#ff00ff, or a line style as `layers --by style` prints it.',
      );
    if (!SYSTEM_NAME.test(name))
      throw usage(
        'A system name is 1 to 60 characters, without =, control characters or invisible format characters such as a soft hyphen. Use a short name such as CW.',
      );
    const picks = pickLayers(sheet, spec);
    const had = out.find((s) => s.name === name);
    if (had) {
      had.picks.push(...picks);
      had.spec = `${had.spec}+${spec}`;
    } else out.push({ name, spec, picks, basis: 'flag' });
  }
  return out;
}

/** Whether two picks can take one stroke. */
export function picksOverlap(a: LayerPick, b: LayerPick): boolean {
  if (a.layer !== b.layer) return false;
  if (a.color !== null && b.color !== null && a.color !== b.color) return false;
  if (a.width !== null && b.width !== null && a.width !== b.width) return false;
  if (a.dash === null || b.dash === null || a.dash === b.dash) return true;
  const solid = (d: string) => d === '';
  if (a.dash === 'dashed') return !solid(b.dash) && b.dash !== 'band';
  if (b.dash === 'dashed') return !solid(a.dash) && a.dash !== 'band';
  return false;
}

/** A row of the legend on another sheet: its caption and its sample's style. */
export interface LegendSheetRow {
  caption: string;
  /** The sample's layer name, or `(no layer)`. */
  layer: string;
  color: number;
  /** The sample's width in hundredths of a point and its dash, or null when no line was found under it. */
  width: number | null;
  dash: string | null;
  at: string;
}

export interface LegendSheet {
  file: string;
  page: number;
  rows: LegendSheetRow[];
  /** Rows read with the caption on the other side of its sample from most. */
  aside: number;
  /** Rows whose caption is marked unreliable, as `legend` names them, or null. */
  unread: string | null;
}

/**
 * `--legend-from <pdf[:page]>`: the page is the number after the last
 * colon, unless the whole text names a file.
 */
export function legendFromFlag(
  input: CommandInput,
): { file: string; page: number } | null {
  const raw = str(input.values, 'legend-from');
  if (raw === undefined) return null;
  const m = /^(.+):(\d{1,6})$/.exec(raw);
  if (m && !existsSync(resolvePath(input.io, raw)))
    return { file: m[1] as string, page: Number(m[2]) };
  return { file: raw, page: 1 };
}

/** A sample line's pieces lie this close to its row, in points. */
const ROW_REACH = 4;
/** The shortest sample line `legend` reads, in mm on paper. */
const MIN_SAMPLE_MM = 4;

/**
 * The legend of another sheet, such as a symbols sheet that keys a whole set.
 * It is read as `legend` reads a whole sheet, with every label but comments:
 * a legend sheet's captions are often font text. A legend's captions all lie
 * on one side of their samples, so a row whose caption lies on the other side
 * of most, such as a general note beside the legend, is set aside.
 *
 * Each row's sample is the line drawn level along it, on the sample's side
 * of the caption: the layer, colour, width and dash with the most length
 * there. The layer and colour the legend reader paired are kept while they
 * hold at least half that length; a code lettered on the line in strokes,
 * such as FCW, holds far less. A row with under 4 mm of level line, the
 * shortest sample `legend` reads, has no sample line and is set aside.
 */
export function readLegendSheet(
  input: CommandInput,
  where: { file: string; page: number },
): LegendSheet {
  const { sheet, name } = openSheet({
    values: { page: String(where.page) },
    positionals: [where.file],
    tokens: [],
    io: input.io,
  });
  const labels = sheet.labels.filter((l) => l.source !== 'note' && l.text);
  const entries = legendOf(sheet, labels, areaOf({}));
  // The caption's middle and the box round caption and sample: the sample
  // lies on the side with the more room.
  const leftOf = (e: (typeof entries)[number]) => e.x - e.x0 > e.x1 - e.x;
  const left = entries.filter(leftOf).length;
  const sampleLeft = left * 2 > entries.length;
  const kept =
    left * 2 === entries.length
      ? entries
      : entries.filter((e) => leftOf(e) === sampleLeft);
  const minSample = paperMm(MIN_SAMPLE_MM);
  const rows: LegendSheetRow[] = [];
  let lineless = 0;
  for (const e of kept) {
    const span = leftOf(e) ? { x0: e.x0, x1: e.x } : { x0: e.x, x1: e.x1 };
    const caption = captionName(e.text);
    const at = `${Math.round(e.x)},${Math.round(e.y)}`;
    // A filled swatch is its own sample: its layer and colour, no line style.
    if (e.swatch) {
      rows.push({
        caption,
        layer: sheet.layers[e.layer]?.name ?? NO_LAYER,
        color: e.color,
        width: null,
        dash: null,
        at,
      });
      continue;
    }
    const lengths = new Map<
      string,
      { layer: number; color: number; width: number; dash: string; m: number }
    >();
    for (const s of sheet.strokes) {
      const piece = horizontalIn(s, e.y, span);
      if (!piece) continue;
      const key = `${s.layer}|${s.color}|${widthKey(s.width)}|${s.dash}`;
      const had = lengths.get(key);
      if (had) had.m += piece;
      else
        lengths.set(key, {
          layer: s.layer,
          color: s.color,
          width: widthKey(s.width),
          dash: s.dash,
          m: piece,
        });
    }
    const ranked = [...lengths.values()].sort((a, b) => b.m - a.m);
    const longest = ranked[0];
    const own = ranked.find((l) => l.layer === e.layer && l.color === e.color);
    const line =
      own && longest && own.m >= minSample && own.m * 2 >= longest.m
        ? own
        : longest;
    if (!line || line.m < minSample) {
      lineless++;
      continue;
    }
    rows.push({
      caption,
      layer: sheet.layers[line.layer]?.name ?? NO_LAYER,
      color: line.color,
      width: line.width,
      dash: line.dash,
      at,
    });
  }
  return {
    file: name,
    page: sheet.page,
    rows,
    aside: entries.length - kept.length + lineless,
    // A caption that lost letters names no row: say where those rows are.
    // Bilingual rows are named by their whole line, as `legend` names them.
    unread: unreadRows(sheet, labels, areaOf({}), entries, false),
  };
}

/** How long a stroke runs level along a row and inside a span, in points. */
function horizontalIn(
  s: Stroke,
  y: number,
  span: { x0: number; x1: number },
): number {
  let length = 0;
  const p = s.pts;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ax = p[i] as number;
    const ay = p[i + 1] as number;
    const bx = p[i + 2] as number;
    const by = p[i + 3] as number;
    if (Math.abs(ay - by) > 1) continue;
    if (Math.abs((ay + by) / 2 - y) > ROW_REACH) continue;
    const x0 = Math.max(Math.min(ax, bx), span.x0);
    const x1 = Math.min(Math.max(ax, bx), span.x1);
    if (x1 > x0) length += x1 - x0;
  }
  return length;
}

/** A legend row the plan could not be matched to, and why. */
export interface Unmatched {
  caption: string;
  sample: string;
  why: string;
}

const sampleText = (r: LegendSheetRow): string =>
  `${r.layer}@${colorHex(r.color)}${r.width === null ? '' : ` w${(r.width / 100).toFixed(2)}`}${r.dash === null ? '' : r.dash ? ` dash${r.dash}` : ' solid'}`;

/**
 * Match the rows of a legend on another sheet to the plan.
 *
 * - By layer name: a plan layer of the sample's layer name, exactly or else
 *   the one of that name in any case. When the legend sheet draws several
 *   rows on that layer, each row is told apart by its sample's dash, and
 *   width when the dashes are alike; the plan must draw that style on the
 *   layer. The layer is taken in every colour, since a set's sheets may be
 *   plotted in other colours, unless the legend sheet draws rows on that
 *   layer in other colours: then the sample's colour is kept.
 * - By style, when no plan layer has the sample's layer name: only a
 *   coloured sample, since greys and black also draw walls, grids and text;
 *   the plan must draw that colour and dash on exactly one layer, told apart
 *   by width when it draws it on more.
 *
 * Any other row is listed with the reason, and makes no system.
 */
export function matchLegendSheet(
  legend: LegendSheet,
  plan: Sheet,
): { systems: NamedSystem[]; unmatched: Unmatched[] } {
  const systems: NamedSystem[] = [];
  const unmatched: Unmatched[] = [];
  // The plan layer of a name: its index, NONE when the plan has no such
  // layer, or SEVERAL when only other cases of it match, more than once.
  const NONE = -1;
  const SEVERAL = -2;
  const planLayer = (name: string): number => {
    if (name === NO_LAYER) return NONE;
    const exact = plan.layers.findIndex((l) => l.name === name);
    if (exact >= 0) return exact;
    const loose = plan.layers
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => l.name.toLowerCase() === name.toLowerCase());
    if (loose.length > 1) return SEVERAL;
    return loose.length === 1 ? (loose[0] as { i: number }).i : NONE;
  };
  const drawn = (pick: LayerPick): number =>
    plan.strokes.filter((s) => takes(pick, s)).length;
  const styleSpec = (pick: LayerPick): string =>
    `${pick.name}${pick.color === null ? '' : `@${colorHex(pick.color)}`}${pick.width === null ? '' : ` w${(pick.width / 100).toFixed(2)}`}${pick.dash === null ? '' : pick.dash ? ` dash${pick.dash}` : ' solid'}`;
  for (const row of legend.rows) {
    const sample = sampleText(row);
    const index = planLayer(row.layer);
    if (index >= 0) {
      const name = (plan.layers[index] as { name: string }).name;
      // A set's sheets may be plotted in other colours, or the plan may grey
      // part of a layer, so the layer is taken in every colour, unless the
      // legend tells rows on this layer apart by colour.
      const byColour = legend.rows.some(
        (r) => r !== row && r.layer === row.layer && r.color !== row.color,
      );
      const color = byColour ? row.color : null;
      const sharing = legend.rows.filter(
        (r) =>
          r !== row &&
          r.layer === row.layer &&
          r.color === row.color &&
          (r.width !== row.width || r.dash !== row.dash),
      );
      const byDash =
        sharing.length > 0 && sharing.every((r) => r.dash !== row.dash);
      const pick: LayerPick = {
        layer: index,
        name,
        color,
        width: sharing.length && !byDash ? row.width : null,
        dash: sharing.length ? row.dash : null,
      };
      if (sharing.length && row.dash === null) {
        unmatched.push({
          caption: row.caption,
          sample,
          why: `${plural(sharing.length + 1, 'legend row')} share layer ${row.layer} and no line under this one tells it apart`,
        });
        continue;
      }
      if (!drawn(pick)) {
        unmatched.push({
          caption: row.caption,
          sample,
          why: sharing.length
            ? `the plan draws no line on ${name} in this sample's style (${styleSpec(pick)}), which tells it from the layer's other legend rows`
            : `the plan draws nothing on layer ${name}`,
        });
        continue;
      }
      systems.push({
        name: row.caption,
        spec: styleSpec(pick),
        picks: [pick],
        basis: 'legend-from',
      });
      continue;
    }
    if (index === SEVERAL) {
      unmatched.push({
        caption: row.caption,
        sample,
        why: `the plan has several layers named ${row.layer} in other cases`,
      });
      continue;
    }
    if (isGrey(row.color)) {
      unmatched.push({
        caption: row.caption,
        sample,
        why:
          row.layer === NO_LAYER
            ? 'a grey or black sample on no layer: greys also draw walls, grids and text, so only a layer name or a colour matches a plan line'
            : `the plan has no layer ${row.layer}, and a grey or black sample is no evidence by its style alone`,
      });
      continue;
    }
    // By style: the colour and dash, then the width, on one plan layer.
    const like = new Map<number, Set<number>>();
    for (const s of plan.strokes) {
      if (s.color !== row.color) continue;
      if (row.dash !== null && s.dash !== row.dash) continue;
      const widths = like.get(s.layer) ?? new Set<number>();
      widths.add(widthKey(s.width));
      like.set(s.layer, widths);
    }
    let layersLike = [...like.keys()];
    let width: number | null = null;
    if (layersLike.length > 1 && row.width !== null) {
      const w = row.width;
      layersLike = layersLike.filter((l) => like.get(l)?.has(w));
      width = w;
    }
    if (layersLike.length !== 1) {
      unmatched.push({
        caption: row.caption,
        sample,
        why: layersLike.length
          ? `the plan draws this sample's style on ${layersLike.length} layers: name one with --system`
          : `${row.layer === NO_LAYER ? 'the plan' : `the plan has no layer ${row.layer} and`} draws no line in this sample's colour${row.dash === null ? '' : ' and dash'}`,
      });
      continue;
    }
    const layer = layersLike[0] as number;
    const pick: LayerPick = {
      layer,
      name: plan.layers[layer]?.name ?? NO_LAYER,
      color: row.color,
      width,
      dash: row.dash,
    };
    systems.push({
      name: row.caption,
      spec: styleSpec(pick),
      picks: [pick],
      basis: 'legend-from',
    });
  }
  return { systems, unmatched };
}

/** The legend file could not be read: say which flag named it. */
export function legendFromError(error: unknown, file: string): never {
  if (error instanceof AxiError)
    throw new AxiError(
      error.code,
      `--legend-from ${file}: ${error.message}`,
      error.fields,
    );
  throw error;
}

/**
 * The code a legend caption starts with before a spaced dash, colon or
 * equals sign: SW in "SW - Storm water". A code joined to what follows
 * ("SW-3") is the whole name, not a code.
 */
export const captionCode = (name: string): string | null =>
  /^([\p{L}\p{N}][\p{L}\p{N}.]{0,5})\s*[-–—:=]\s+\S/u.exec(name.trim())?.[1] ??
  null;
