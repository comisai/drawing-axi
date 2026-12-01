// `symbols`: groups of small strokes and fills on chosen layers, counted by
// shape, size and make-up. `render`: a picture of part of the sheet.

import { existsSync, writeFileSync } from 'node:fs';
import type { CommandInput } from '../cli/table.ts';
import {
  colorHex,
  type Fill,
  MM_PER_PT,
  type Sheet,
  type Stroke,
  styleText,
  widthKey,
} from '../drawing/model.ts';
import { MAX_PNG_SIDE, renderPng } from '../drawing/png.ts';
import { PictureTooLarge, renderSvg } from '../drawing/svg.ts';
import { groupSymbols } from '../drawing/symbols.ts';
import { AxiError, usage } from '../errors.ts';
import {
  countLine,
  listOutput,
  plural,
  type Row,
  recordOutput,
} from '../output/views.ts';
import {
  areaOf,
  clipStrokes,
  deadlineOf,
  fillsOf,
  inArea,
  type LayerPick,
  list,
  NO_LAYER,
  openSheet,
  paperMm,
  parseBox,
  pickLayer,
  positiveInt,
  positiveNumber,
  resolvePath,
  round,
  save,
  scaleOf,
  str,
  strokesOf,
} from './common.ts';

/** The most frequent kind is checked for copies with a fitting beside them from this count. */
const JOINED_MIN = 10;

/** Kinds whose parts differ by at most this share are one kind. */
const PARTS_ALIKE = 0.05;

interface StyleBucket {
  name: string;
  strokes: Stroke[];
  fills: Fill[];
}

/** Every layer, including ink on no layer, for `--by style` with no `--layer`. */
function allPicks(sheet: Sheet): LayerPick[] {
  const picks: LayerPick[] = sheet.layers.map((layer, index) => ({
    layer: index,
    name: layer.name,
    color: null,
    width: null,
    dash: null,
  }));
  if (
    sheet.strokes.some((stroke) => stroke.layer < 0) ||
    sheet.fills.some((fill) => fill.layer < 0)
  )
    picks.push({
      layer: -1,
      name: NO_LAYER,
      color: null,
      width: null,
      dash: null,
    });
  return picks;
}

/**
 * One bucket per line style. Fills of a colour join that colour's only stroke
 * style; with several stroke styles they are counted on their own.
 */
function styleBuckets(
  pick: LayerPick,
  strokes: Stroke[],
  fills: Fill[],
): StyleBucket[] {
  const byKey = new Map<string, StyleBucket>();
  for (const stroke of strokes) {
    const key = `${stroke.color}|${widthKey(stroke.width)}|${stroke.dash}`;
    const bucket = byKey.get(key);
    if (bucket) bucket.strokes.push(stroke);
    else
      byKey.set(key, {
        name: `${pick.name}@${colorHex(stroke.color)} ${styleText(stroke)}`,
        strokes: [stroke],
        fills: [],
      });
  }
  const byColor = new Map<number, StyleBucket[]>();
  for (const bucket of byKey.values()) {
    const color = bucket.strokes[0]?.color;
    if (color === undefined) continue;
    const list = byColor.get(color);
    if (list) list.push(bucket);
    else byColor.set(color, [bucket]);
  }
  for (const fill of fills) {
    const list = byColor.get(fill.color);
    if (list?.length === 1) {
      list[0]?.fills.push(fill);
      continue;
    }
    const key = `fill|${fill.color}`;
    const bucket = byKey.get(key);
    if (bucket) bucket.fills.push(fill);
    else
      byKey.set(key, {
        name: `${pick.name}@${colorHex(fill.color)}`,
        strokes: [],
        fills: [fill],
      });
  }
  return [...byKey.values()];
}

export function symbols(input: CommandInput): string {
  const { sheet, name } = openSheet(input);
  const by = str(input.values, 'by')?.toLowerCase();
  if (by !== undefined && by !== 'style')
    throw usage('--by takes style, to list shape kinds in every line style.');
  const byStyle = by === 'style';
  const specs = list(input.values, 'layer');
  if (!specs.length && !byStyle)
    throw usage(
      'Name the layers to look at with --layer <layer>, or pass --by style to list every line style. Run `drawing-axi layers <file.pdf>` for the names.',
    );
  const picks = specs.length
    ? specs.map((s) => pickLayer(sheet, s))
    : allPicks(sheet);
  const joinMm = positiveNumber(input.values, 'join', 1.5, 50);
  const maxMm = positiveNumber(input.values, 'max-piece', 30, 2000);
  const symbolMm = positiveNumber(input.values, 'max-symbol', 20, 2000);
  // In a split, a straight piece longer than two joins is a line.
  const lineMm = joinMm * 2;
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const area = areaOf(input.values);
  let ptPerM: number | null = null;
  try {
    ptPerM = scaleOf(input.values, sheet).ptPerM;
  } catch (error) {
    if (!(error instanceof AxiError) || error.code !== 'scale_unknown')
      throw error;
  }
  // Each layer is grouped on its own: a symbol is drawn on one layer, and
  // pieces of two layers that touch are two things. `--by style` splits a
  // layer again, so two line styles on it are two kinds.
  const sizeText = (w: number, h: number): string =>
    ptPerM === null
      ? `${w} x ${h} mm on paper`
      : `${round(w / MM_PER_PT / ptPerM, 2)} x ${round(h / MM_PER_PT / ptPerM, 2)} m`;
  const kinds = new Map<
    string,
    {
      layer: string;
      shape: string;
      w: number;
      h: number;
      parts: number;
      count: number;
      x: number;
      y: number;
    }
  >();
  const places: Row[] = [];
  let total = 0;
  for (const pick of picks) {
    const strokes = clipStrokes(strokesOf(sheet, pick), area);
    const fills = fillsOf(sheet, pick).filter((f) =>
      inArea(area, (f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2),
    );
    const buckets = byStyle
      ? styleBuckets(pick, strokes, fills)
      : [{ name: pick.name, strokes, fills }];
    for (const bucket of buckets) {
      const groups = groupSymbols(bucket.strokes, bucket.fills, {
        join: paperMm(joinMm),
        maxPiece: paperMm(maxMm),
        maxSymbol: paperMm(symbolMm),
        line: paperMm(lineMm),
      });
      total += groups.length;
      for (const g of groups) {
        // A turn is the same kind: the sides of the smallest box round the
        // symbol at any turn, the longer named first, and the shape name does
        // not change. The shape keeps a circle, a crossed circle, a hatched
        // circle and a square of one size apart.
        const w = Math.round(g.long * MM_PER_PT * 2) / 2;
        const h = Math.round(g.short * MM_PER_PT * 2) / 2;
        const x = (g.x0 + g.x1) / 2;
        const y = (g.y0 + g.y1) / 2;
        places.push({
          layer: bucket.name,
          shape: g.shape,
          size: sizeText(w, h),
          parts: g.parts,
          x: Math.round(x),
          y: Math.round(y),
        });
        const key = `${bucket.name}|${w}|${h}|${g.parts}|${g.shape}`;
        const k = kinds.get(key);
        if (k) k.count++;
        else
          kinds.set(key, {
            layer: bucket.name,
            shape: g.shape,
            w,
            h,
            parts: g.parts,
            count: 1,
            x,
            y,
          });
      }
    }
  }
  // A symbol of many parts may gain or lose a stray piece where it touches a
  // line: kinds of one shape and size whose parts differ by a few in a
  // hundred are one kind, counted under the most frequent.
  const merged: Array<typeof kinds extends Map<string, infer K> ? K : never> =
    [];
  for (const k of [...kinds.values()].sort(
    (a, b) => b.count - a.count || b.parts - a.parts,
  )) {
    const into = merged.find(
      (m) =>
        m.layer === k.layer &&
        m.shape === k.shape &&
        m.w === k.w &&
        m.h === k.h &&
        Math.abs(m.parts - k.parts) <= m.parts * PARTS_ALIKE,
    );
    if (into) into.count += k.count;
    else merged.push({ ...k });
  }
  const rows: Row[] = merged
    .sort(
      (a, b) =>
        b.count - a.count ||
        b.parts - a.parts ||
        a.shape.localeCompare(b.shape),
    )
    .map((k) => ({
      shape: k.shape,
      size: sizeText(k.w, k.h),
      parts: k.parts,
      count: k.count,
      first_at: `${Math.round(k.x)},${Math.round(k.y)}`,
      layer: k.layer,
    }));
  // The saved copy holds every symbol's place, not only the first of a kind.
  const saved = save(input.io, str(input.values, 'save'), {
    file: name,
    symbols: rows,
    places,
  });
  // A symbol with a fitting or a bend set against it is one group of the
  // same shape, as wide and somewhat longer: said, never counted in.
  const top = merged[0];
  let longer = 0;
  if (top && top.count >= JOINED_MIN)
    for (const k of merged)
      if (
        k !== top &&
        k.layer === top.layer &&
        k.shape === top.shape &&
        Math.abs(k.h - top.h) <= 0.5 &&
        k.w > top.w &&
        k.w <= top.w * 2
      )
        longer += k.count;
  const joinedLine =
    top && longer
      ? `${plural(longer, 'more symbol')} of the most frequent kind's shape (${top.shape}, ${sizeText(top.w, top.h)}) ${longer === 1 ? 'is' : 'are'} as wide and up to twice as long: often that kind with a fitting beside it. Render one before counting ${longer === 1 ? 'it' : 'them'} in`
      : null;
  const shown = full ? rows : rows.slice(0, limit);
  return listOutput({
    key: 'symbols',
    summary: rows.length
      ? `${plural(total, 'symbol')} in ${countLine(shown.length, rows.length, 'kind')}, most frequent first`
      : byStyle
        ? '0 symbols: no small group of strokes in these styles'
        : '0 symbols: the layers hold no small group of strokes',
    head: {
      file: name,
      settings: `pieces within ${joinMm} mm on paper make one symbol; pieces over ${maxMm} mm on paper are lines and are left out; a group over ${symbolMm} mm is symbols joined by a line, split by leaving out its straight pieces over ${lineMm} mm`,
      joined: joinedLine,
      saved,
    },
    rows: shown,
    // With one layer, every row is on it and the column would say nothing.
    // `--by style` names each row's style, so the column stays.
    columns:
      byStyle || picks.length > 1
        ? ['shape', 'size', 'count', 'first_at', 'layer']
        : ['shape', 'size', 'parts', 'count', 'first_at'],
    full,
    narrower: byStyle
      ? 'drawing-axi symbols <file.pdf> --by style --region <x0,y0,x1,y1>'
      : 'drawing-axi symbols <file.pdf> --layer <layer> --region <x0,y0,x1,y1>',
    help: rows.length
      ? byStyle
        ? [
            "Run `drawing-axi render <file.pdf> --layer '<layer>' --region <x0,y0,x1,y1> --out <file.png>` with a row's layer to see that style",
            "Run `drawing-axi symbols <file.pdf> --layer '<layer>' --region <x0,y0,x1,y1>` to count one row's style in a box",
          ]
        : [
            'Run `drawing-axi render <file.pdf> --layer <layer> --region <x0,y0,x1,y1> --out <file.png>` around first_at to see what a kind is',
            'Run `drawing-axi symbols <file.pdf> --by style` to list shape kinds in every line style',
          ]
      : byStyle
        ? [
            'Run `drawing-axi symbols <file.pdf> --by style --region <x0,y0,x1,y1>` on the box where the symbols are drawn',
          ]
        : ['Run `drawing-axi layers <file.pdf>` for the layers with ink'],
  });
}

export function renderCommand(input: CommandInput): string {
  const outFlag = str(input.values, 'out');
  if (outFlag === undefined)
    throw usage('Name the picture to write: --out <file.png|file.svg>.');
  const png = /\.png$/i.test(outFlag);
  if (!png && !/\.svg$/i.test(outFlag))
    throw usage('--out must end in .png or .svg.');
  const out = resolvePath(input.io, outFlag);
  const force = input.values.force === true;
  const alreadyExists = () =>
    new AxiError(
      'exists',
      'A file is already at the --out path. Choose another name, or add --force to replace it.',
    );
  if (!force && existsSync(out)) throw alreadyExists();
  const { sheet, name } = openSheet(input);
  const picks = list(input.values, 'layer').map((s) => pickLayer(sheet, s));
  const regionFlag = str(input.values, 'region');
  const region =
    regionFlag === undefined
      ? { x0: 0, y0: 0, x1: sheet.width, y1: sheet.height }
      : parseBox(regionFlag, 'region');
  if (Object.values(region).some((v) => Math.abs(v) > 1e9))
    throw usage(
      '--region coordinates must be within a billion points of the page origin.',
    );
  const width = positiveInt(input.values, 'width', 1600, 8000);
  const strokes = picks.length
    ? picks.flatMap((p) => strokesOf(sheet, p))
    : sheet.strokes;
  // On a CAD plot the labels are its stroke-font text; font text there is
  // mostly the background plan.
  const hasShx = sheet.labels.some((l) => l.source === 'shx');
  const shownLabels = sheet.labels.filter(
    (l) => l.source !== 'text' || !hasShx,
  );
  let picture: ReturnType<typeof renderSvg>;
  try {
    picture = renderSvg(strokes, shownLabels, {
      ...region,
      pictures: sheet.pictures,
      width,
      ...(png ? { maxSide: MAX_PNG_SIDE } : {}),
      labels: input.values.labels === true,
      grid: input.values.grid === true,
    });
  } catch (error) {
    if (error instanceof PictureTooLarge)
      throw new AxiError(
        'too_large',
        'That is too much to draw in one picture. Name fewer layers with --layer, or a smaller --region.',
      );
    throw error;
  }
  const deadline = deadlineOf(input.io) ?? Infinity;
  const image = png
    ? renderPng(
        picture.svg,
        picture.labels > 0 || input.values.grid === true,
        deadline - input.io.now().getTime(),
      )
    : picture.svg;
  try {
    writeFileSync(out, image, { flag: force ? 'w' : 'wx' });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') throw alreadyExists();
    throw new AxiError(
      'not_found',
      `The --out file cannot be written (${code ?? 'unknown error'}).`,
    );
  }
  const record: Row = {
    wrote: out,
    file: name,
    picture: `${picture.width} x ${picture.height} px, ${Buffer.byteLength(image)} bytes`,
    shows: `${picks.length ? plural(picks.length, 'layer') : 'every layer'}, ${plural(picture.strokes, 'stroke')}, ${plural(picture.labels, 'label')}`,
    region: `${Math.round(region.x0)},${Math.round(region.y0)},${Math.round(region.x1)},${Math.round(region.y1)}`,
  };
  return recordOutput(record, true, 'drawing-axi render', [
    ...(png
      ? []
      : [
          'Run `drawing-axi render <file.pdf> --out <file.png>` for a PNG preview',
        ]),
    'Run `drawing-axi render <file.pdf> --region <x0,y0,x1,y1> --labels --grid --out <file.png>` to zoom in with labels and a coordinate grid',
  ]);
}
