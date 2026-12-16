// What every command shares: opening a drawing, reading flags, naming layers,
// and turning the reader's failures into the closed set of errors.

import { createHash } from 'node:crypto';
import {
  closeSync,
  fstatSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';
import type { CommandInput, Io, Values } from '../cli/table.ts';
import { SheetCache, type Step, sheetKeyOf } from '../drawing/cache.ts';
import {
  DeadlinePassed,
  DrawingTooLarge,
  readSheet,
} from '../drawing/extract.ts';
import {
  type KnockoutWall,
  knockoutWalls,
  ROOM_M,
  WALL_M,
} from '../drawing/knockout.ts';
import {
  type LegendConfidence,
  type LegendEntry,
  type LegendOptions,
  legendConfidence,
  readLegend,
} from '../drawing/legend.ts';
import {
  BAND,
  colorHex,
  type Fill,
  isGrey,
  KNOCKOUT,
  type Label,
  MM_PER_PT,
  parseColor,
  type Sheet,
  type Stroke,
  WALL,
  widthKey,
} from '../drawing/model.ts';
import {
  asIndicated,
  NO_TEXT,
  readableText,
  type Scale,
  ScaleUnknown,
  sheetScale,
} from '../drawing/scale.ts';
import {
  alongFit,
  ambiguousLabel,
  followLeaders,
  type GroupedRun,
  type SizeLabel,
  shapeOf,
  sizeOf,
} from '../drawing/sizes.ts';
import { AxiError, usage } from '../errors.ts';
import { plural } from '../output/views.ts';
import { EncryptedPdf, NotPdf, PdfDocument } from '../pdf/document.ts';
import { UnsupportedFilter } from '../pdf/filters.ts';
import { PdfSyntaxError } from '../pdf/objects.ts';

/** A drawing file may be at most this large. */
export const MAX_FILE_BYTES = 256 * 1024 * 1024;

export const PAGE_FLAG = {
  type: 'string',
  value: '<n>',
  summary: 'Page to read, default 1',
} as const;
export const LIMIT_FLAG = {
  type: 'string',
  value: '<n>',
  summary: 'Rows to show, default 20',
} as const;
export const FULL_FLAG = {
  type: 'boolean',
  summary: 'All rows and full fields',
} as const;
export const SAVE_FLAG = {
  type: 'string',
  value: '<file.json>',
  summary: 'Save all rows and full fields as JSON',
} as const;
export const SCALE_FLAGS = {
  scale: {
    type: 'string',
    value: '<1:N>',
    summary: 'Set the view scale',
  },
  'pt-per-m': {
    type: 'string',
    value: '<n>',
    summary: 'Measured points per metre, overrides --scale',
  },
} as const;
export const AREA_FLAGS = {
  region: {
    type: 'string',
    value: '<x0,y0,x1,y1>',
    summary: 'Only this box, in points from the top left',
  },
  exclude: {
    type: 'string',
    multiple: true,
    value: '<x0,y0,x1,y1>',
    summary: 'Omit this box, e.g. a legend or detail',
  },
} as const;

export function str(values: Values, name: string): string | undefined {
  const v = values[name];
  return typeof v === 'string' ? v : undefined;
}

export function list(values: Values, name: string): string[] {
  const v = values[name];
  if (Array.isArray(v)) return v;
  return typeof v === 'string' ? [v] : [];
}

export function positiveInt(
  values: Values,
  name: string,
  fallback: number,
  max = 100_000,
): number {
  const raw = str(values, name);
  if (raw === undefined) return fallback;
  if (!/^\d{1,7}$/.test(raw) || Number(raw) < 1 || Number(raw) > max)
    throw usage(`--${name} must be a whole number from 1 to ${max}.`);
  return Number(raw);
}

export function positiveNumber(
  values: Values,
  name: string,
  fallback: number,
  max: number,
): number {
  const raw = str(values, name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!/^\d+(\.\d+)?$/.test(raw) || !(n > 0) || n > max)
    throw usage(`--${name} must be a number above 0, at most ${max}.`);
  return n;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function parseBox(text: string, flag: string): Box {
  const parts = text.split(',').map((p) => p.trim());
  if (parts.length !== 4 || parts.some((p) => !/^-?\d+(\.\d+)?$/.test(p)))
    throw usage(
      `--${flag} takes four numbers, x0,y0,x1,y1, in points from the top-left corner.`,
    );
  const [a, b, c, d] = parts.map(Number) as [number, number, number, number];
  if (a === c || b === d) throw usage(`--${flag} must enclose some area.`);
  return {
    x0: Math.min(a, c),
    y0: Math.min(b, d),
    x1: Math.max(a, c),
    y1: Math.max(b, d),
  };
}

export interface Area {
  region: Box | null;
  exclude: Box[];
}

export function areaOf(values: Values): Area {
  const region = str(values, 'region');
  return {
    region: region === undefined ? null : parseBox(region, 'region'),
    exclude: list(values, 'exclude').map((e) => parseBox(e, 'exclude')),
  };
}

export const inBox = (box: Box, x: number, y: number): boolean =>
  x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;

/** Whether a point counts: inside the region, and in no excluded box. */
export function inArea(area: Area, x: number, y: number): boolean {
  if (area.region && !inBox(area.region, x, y)) return false;
  for (const box of area.exclude) if (inBox(box, x, y)) return false;
  return true;
}

export const wholeSheet = (area: Area): boolean =>
  !area.region && !area.exclude.length;

/** Cut strokes to the area: a segment counts when its middle is inside. */
export function clipStrokes(strokes: Stroke[], area: Area): Stroke[] {
  if (wholeSheet(area)) return strokes;
  const out: Stroke[] = [];
  for (const stroke of strokes) {
    const p = stroke.pts;
    let piece: number[] = [];
    for (let i = 0; i + 3 < p.length; i += 2) {
      const x0 = p[i] as number;
      const y0 = p[i + 1] as number;
      const x1 = p[i + 2] as number;
      const y1 = p[i + 3] as number;
      if (inArea(area, (x0 + x1) / 2, (y0 + y1) / 2)) {
        if (!piece.length) piece.push(x0, y0);
        piece.push(x1, y1);
      } else if (piece.length) {
        out.push({ ...stroke, pts: piece });
        piece = [];
      }
    }
    if (piece.length) out.push({ ...stroke, pts: piece });
  }
  return out;
}

export interface Opened {
  path: string;
  name: string;
  bytes: number;
  doc: PdfDocument;
}

/** A path as the caller wrote it: relative to the working folder, `~` allowed. */
export function resolvePath(io: Io, file: string): string {
  const expanded =
    file === '~' || file.startsWith('~/') ? homedir() + file.slice(1) : file;
  return isAbsolute(expanded) ? expanded : resolve(io.cwd, expanded);
}

export function openPdf(io: Io, file: string): Opened {
  const path = resolvePath(io, file);
  const name = path.split(/[\\/]/).at(-1) ?? file;
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR')
      throw new AxiError(
        'not_found',
        'No file at that path. Check the path; run `drawing-axi` to list the PDF files in this folder.',
      );
    throw new AxiError(
      'not_found',
      `The file cannot be opened (${code ?? 'unknown error'}).`,
    );
  }
  let buf: Buffer;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile())
      throw new AxiError('not_found', 'That path is not a file.');
    if (stat.size > MAX_FILE_BYTES)
      throw new AxiError(
        'too_large',
        `The file is ${stat.size} bytes; the limit is ${MAX_FILE_BYTES}.`,
        { bytes: stat.size, limit: MAX_FILE_BYTES },
      );
    buf = Buffer.allocUnsafe(stat.size);
    let read = 0;
    while (read < stat.size) {
      const n = readSync(fd, buf, read, stat.size - read, read);
      if (!n) break;
      read += n;
    }
    buf = buf.subarray(0, read);
  } finally {
    closeSync(fd);
  }
  try {
    return { path, name, bytes: buf.length, doc: PdfDocument.open(buf) };
  } catch (error) {
    throw readerError(error);
  }
}

/** Turn a failure of the reader into one of the closed errors. */
export function readerError(error: unknown): unknown {
  if (error instanceof AxiError) return error;
  if (error instanceof NotPdf)
    return new AxiError(
      'not_pdf',
      'The file is not a PDF. drawing-axi reads drawings saved or plotted as PDF; ask for a PDF plot of a DWG, DXF or image.',
    );
  if (error instanceof EncryptedPdf)
    return new AxiError(
      'encrypted',
      'The PDF is encrypted. Remove the protection first, for example `qpdf --decrypt in.pdf out.pdf`, then read the copy.',
    );
  if (error instanceof UnsupportedFilter)
    return new AxiError(
      'unsupported',
      `The PDF uses a stream filter this tool does not read (${/^[A-Za-z0-9]{1,30}$/.test(error.filter) ? error.filter : 'unknown'}). Rewrite it first, for example \`qpdf --stream-data=uncompress in.pdf out.pdf\`.`,
    );
  if (error instanceof DrawingTooLarge)
    return new AxiError(
      'too_large',
      'The page holds more geometry than this tool reads at once. Split the drawing or read a simpler plot.',
    );
  // The only deadline is COMIS_DEADLINE, the time of the shell call that ran
  // the command: more time is not the caller's to give, and a command run in
  // the background keeps the time of the call that started it.
  if (error instanceof DeadlinePassed)
    return new AxiError(
      'timed_out',
      "The drawing took longer to read than COMIS_DEADLINE allows. This shell call's time ran out. Run each sheet's command in its own call, in the foreground: a command started in the background keeps the time of the call that started it.",
    );
  if (error instanceof PdfSyntaxError)
    return new AxiError(
      'damaged',
      'The PDF is damaged and could not be read. Repair it first, for example `qpdf in.pdf out.pdf`, then read the copy.',
    );
  return error;
}

/** Epoch milliseconds after which reading must stop, from COMIS_DEADLINE. */
export function deadlineOf(io: Io): number | undefined {
  const raw = io.env.COMIS_DEADLINE;
  if (raw === undefined || raw === '') return undefined;
  if (!/^\d{10,16}$/.test(raw))
    throw usage(
      'COMIS_DEADLINE must be a time in epoch milliseconds, a positive whole number.',
    );
  // Leave time to print the answer.
  return Number(raw) - 500;
}

export interface OpenedSheet extends Opened {
  sheetKey: string;
  sheet: Sheet;
}

/**
 * The last sheet read, by the bytes of its file, so that a command that runs
 * others reads each page once. One entry: a process reads one drawing.
 */
let sheetMemo: { key: string; sheet: Sheet } | null = null;

function remember(key: string, sheet: Sheet): void {
  sheetMemo = { key, sheet };
}

/**
 * Open the sheet a command reads: the first argument at --page, or another
 * argument at another page flag, for a command that reads two sheets.
 */
export function openSheet(
  input: CommandInput,
  which: { at?: number; pageFlag?: string } = {},
): OpenedSheet {
  const file = input.positionals[which.at ?? 0];
  if (!file) throw usage('Missing <file.pdf>.');
  const opened = openPdf(input.io, file);
  const page = positiveInt(input.values, which.pageFlag ?? 'page', 1, 100_000);
  try {
    const pages = opened.doc.pages();
    if (!pages.length)
      throw new AxiError('damaged', 'The PDF has no pages that can be read.');
    if (page > pages.length)
      throw new AxiError(
        'no_page',
        `The PDF has ${pages.length} page${pages.length === 1 ? '' : 's'}; there is no page ${page}.`,
        { pages: pages.length },
      );
    const deadline = deadlineOf(input.io);
    if (deadline !== undefined && input.io.now().getTime() > deadline)
      throw new DeadlinePassed();
    // A sheet read by an earlier command of this process is kept in memory.
    const includeOff = input.values['include-off'] === true;
    const sheetKey = sheetKeyOf(opened.doc.buf, page, includeOff);
    if (sheetMemo?.key === sheetKey)
      return { ...opened, sheetKey, sheet: sheetMemo.sheet };
    const cache = SheetCache.open(input.io.env);
    const kept = cache?.get(sheetKey);
    if (kept) {
      remember(sheetKey, kept);
      return { ...opened, sheetKey, sheet: kept };
    }
    const sheet = readSheet(opened.doc, page - 1, {
      includeOff,
      ...(deadline === undefined ? {} : { deadline }),
      now: () => input.io.now().getTime(),
    });
    cache?.put(sheetKey, sheet);
    remember(sheetKey, sheet);
    return { ...opened, sheetKey, sheet };
  } catch (error) {
    throw readerError(error);
  }
}

// The commands within a summary ask for the same scale repeatedly.
// A view may give a different ratio, so match both overrides.
const scales = new WeakMap<
  Sheet,
  { ratio: number | undefined; ptPerM: number | undefined; scale: Scale }
>();

export function scaleOf(
  values: Values,
  sheet: Sheet,
  step?: Step<Scale>,
): Scale {
  const scaleText = str(values, 'scale');
  let ratio: number | undefined;
  if (scaleText !== undefined) {
    const m = /^\s*(?:1\s*[:/]\s*)?(\d{1,5}(?:\.\d+)?)\s*$/.exec(scaleText);
    if (!m || !(Number(m[1]) > 0))
      throw usage('--scale takes a ratio such as 1:100.');
    ratio = Number(m[1]);
  }
  const ptPerM =
    str(values, 'pt-per-m') === undefined
      ? undefined
      : positiveNumber(values, 'pt-per-m', 1, 1_000_000);
  try {
    const memo = scales.get(sheet);
    if (memo && memo.ratio === ratio && memo.ptPerM === ptPerM)
      return memo.scale;
    const cached = step?.get();
    const scale =
      cached ??
      sheetScale(sheet, {
        ...(ratio === undefined ? {} : { ratio }),
        ...(ptPerM === undefined ? {} : { ptPerM }),
      });
    if (!cached) step?.put(scale);
    scales.set(sheet, { ratio, ptPerM, scale });
    return scale;
  } catch (error) {
    if (error instanceof ScaleUnknown) {
      const caption = error.bar ? [...error.bar].slice(0, 80).join('') : '';
      const bar = caption
        ? ` Its graphic bar is captioned "${caption}", and that caption is not the view's scale.`
        : '';
      const fit = asIndicated(sheet)
        ? ' Its title block gives the scale as indicated: run `drawing-axi overlap <this.pdf> <detail.pdf>` with a detail of the same floor to read the scale from where the detail fits.'
        : '';
      if (!readableText(sheet))
        throw new AxiError(
          'scale_unknown',
          `No readable scale text: ${NO_TEXT}. Read the scale from the title block on \`drawing-axi render <file.pdf>\` and pass --scale 1:N, or measure a known length and pass --pt-per-m.`,
        );
      throw new AxiError(
        'scale_unknown',
        `The sheet states no scale.${bar}${fit} Read it from the title block and pass --scale 1:N, or measure a known length and pass --pt-per-m.`,
      );
    }
    throw error;
  }
}

/** Points on the sheet for a length in millimetres on paper. */
export const paperMm = (mm: number): number => mm / MM_PER_PT;

export const round = (value: number, digits = 1): number => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

/** "1300 x 900 mm". */
export const sheetSize = (sheet: Sheet): string =>
  `${Math.round(sheet.width * MM_PER_PT)} x ${Math.round(sheet.height * MM_PER_PT)} mm`;

/** The name ink on no layer is listed under. */
export const NO_LAYER = '(no layer)';

export interface LayerPick {
  /** Index into sheet.layers. */
  layer: number;
  name: string;
  /** Only strokes of this colour, or null for every colour. */
  color: number | null;
  /** Only strokes of this width, in hundredths of a point, or null for every width. */
  width: number | null;
  /**
   * Only strokes with this dash: '' for solid, 'dashed' for any pattern, a
   * pattern such as '6-3' for that one, `BAND` for lines read from filled
   * pipes, `WALL` for filled wall bands, `KNOCKOUT` for knock-out walls, or
   * null for every line.
   */
  dash: string | null;
}

/** The line style named at the end of a selector: ` w0.70`, ` solid`, ` dashed`, ` dash6-3`, ` band`, ` wall`, ` knock-out`. */
const WIDTH_PART = /\s+w(\d{1,6}(?:\.\d{1,3})?)$/i;
const DASH_PART =
  /\s+(solid|dashed|band|wall|knock-out|dash(\d{1,6}(?:\.\d)?(?:-\d{1,6}(?:\.\d)?){0,7}))$/i;

/** Take a line style off the end of a selector: `NAME@#666666 w0.70 solid`. */
function splitStyle(spec: string): {
  rest: string;
  width: number | null;
  dash: string | null;
} {
  let rest = spec.trim();
  let width: number | null = null;
  let dash: string | null = null;
  for (let i = 0; i < 2; i++) {
    const d: RegExpExecArray | null =
      dash === null ? DASH_PART.exec(rest) : null;
    if (d) {
      const word: string = (d[1] as string).toLowerCase();
      dash =
        word === 'solid'
          ? ''
          : word === 'dashed' ||
              word === BAND ||
              word === WALL ||
              word === KNOCKOUT
            ? word
            : (d[2] ?? '');
      rest = rest.slice(0, d.index);
      continue;
    }
    const w: RegExpExecArray | null =
      width === null ? WIDTH_PART.exec(rest) : null;
    if (w) {
      width = widthKey(Number(w[1]));
      rest = rest.slice(0, w.index);
    }
  }
  return { rest, width, dash };
}

/** A selector read by its own text: its layer, and its colour and line style where it names them. */
export function selectorParts(spec: string): {
  layer: string;
  color: number | null;
  width: number | null;
  dash: string | null;
} {
  const { rest, width, dash } = splitStyle(spec);
  const at = rest.lastIndexOf('@');
  const color = at > 0 ? parseColor(rest.slice(at + 1)) : null;
  const layer = (color === null ? rest : rest.slice(0, at)).trim();
  return { layer, color, width, dash };
}

/** A selector's layer name, without its colour and line style. */
function selectorName(spec: string): string {
  return splitStyle(spec)
    .rest.replace(/@#?[0-9a-fA-F]{3,6}$/, '')
    .trim();
}

/** Layer names that hold the text, for an unknown-layer message. */
function suggest(sheet: Sheet, wanted: string): string {
  const lower = wanted.toLowerCase();
  const close = sheet.layers
    .map((l) => l.name)
    .filter((n) => n.toLowerCase().includes(lower))
    .slice(0, 5);
  return close.length
    ? ` Layers that contain it: ${close.join(', ')}.`
    : ' Run `drawing-axi layers <file.pdf>` for the names.';
}

/**
 * `NAME`, `NAME@#rrggbb`, or either followed by a line style as `layers --by
 * style` prints it: a width such as `w0.70`, a dash such as `solid`, `dashed`
 * or `dash6-3`, or both. The name is matched exactly, then without case. A
 * layer whose whole name looks like a style is still found by that name.
 */
export function pickLayer(sheet: Sheet, spec: string): LayerPick {
  const style = sheet.layers.some((l) => l.name === spec.trim())
    ? { rest: spec, width: null, dash: null }
    : splitStyle(spec);
  const { width, dash } = style;
  const at = style.rest.lastIndexOf('@');
  let name = style.rest;
  let color: number | null = null;
  if (at > 0) {
    const parsed = parseColor(style.rest.slice(at + 1));
    if (parsed !== null) {
      color = parsed;
      name = style.rest.slice(0, at);
    }
  }
  name = name.trim();
  if (!name) throw usage('A layer name is missing.');
  // Ink on no layer is listed under this name, and can be measured by it.
  if (name === NO_LAYER)
    return { layer: -1, name: NO_LAYER, color, width, dash };
  let index = sheet.layers.findIndex((l) => l.name === name);
  if (index < 0) {
    const matches = sheet.layers
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => l.name.toLowerCase() === name.toLowerCase());
    if (matches.length === 1) index = (matches[0] as { i: number }).i;
  }
  if (index < 0) {
    const shown = /^[\p{L}\p{N} _.|$+\-#()]{1,80}$/u.test(name)
      ? `\`${name}\``
      : 'that name';
    throw new AxiError(
      'unknown_layer',
      `The drawing has no layer named ${shown}.${suggest(sheet, name)}`,
    );
  }
  return {
    layer: index,
    name: (sheet.layers[index] as { name: string }).name,
    color,
    width,
    dash,
  };
}

/**
 * `LAYER+LAYER`: layers joined by `+`. A layer's own name may hold a `+`, so
 * the longest run of parts that names a layer is taken first.
 */
export function pickLayers(
  sheet: Sheet,
  spec: string,
  selectors?: string[],
): LayerPick[] {
  const parts = spec.split('+');
  const picks: LayerPick[] = [];
  for (let at = 0; at < parts.length; ) {
    let taken = 0;
    for (let end = parts.length; end > at + 1 && !taken; end--) {
      const joined = parts.slice(at, end).join('+');
      const name = selectorName(joined);
      if (
        sheet.layers.some((l) => l.name === name || l.name === joined.trim())
      ) {
        picks.push(pickLayer(sheet, joined));
        selectors?.push(joined);
        taken = end - at;
      }
    }
    if (!taken) {
      picks.push(pickLayer(sheet, parts[at] as string));
      selectors?.push(parts[at] as string);
      taken = 1;
    }
    at += taken;
  }
  return picks;
}

/**
 * Where linetype letters sit: a label of one to three Latin letters, such as
 * the F of a fire line. A line is broken for each, wider than for a dash.
 */
export function linetypeLetters(sheet: Sheet): Array<{ x: number; y: number }> {
  return sheet.labels
    .filter((l) => /^[A-Za-z]{1,3}$/.test(l.text.trim()))
    .map((l) => ({ x: (l.x0 + l.x1) / 2, y: (l.y0 + l.y1) / 2 }));
}

/** Pictures over this share of a page make it a picture page. */
export const PICTURED = 0.5;
/** Pictures over this share are worth a warning beside measured lengths. */
export const PICTURE_NOTE = 0.05;

/** A share from 0 to 1 as a whole percentage, never 0% for a real share. */
export const percent = (share: number): string =>
  `${share > 0 && share < 0.01 ? '<1' : Math.round(share * 100)}%`;

/** A break with a linetype letter in it is joined up to this many gaps wide. */
export const LETTER_GAPS = 2;

/** Whether a pick takes a stroke. */
export const takes = (pick: LayerPick, s: Stroke): boolean =>
  s.layer === pick.layer &&
  (pick.color === null || s.color === pick.color) &&
  (pick.width === null || widthKey(s.width) === pick.width) &&
  (pick.dash === null ||
    (pick.dash === 'dashed'
      ? s.dash !== '' && s.dash !== BAND
      : s.dash === pick.dash));

export function strokesOf(sheet: Sheet, pick: LayerPick): Stroke[] {
  return sheet.strokes.filter((s) => takes(pick, s));
}

/**
 * The fills a pick takes: those on its layer in its colour. A fill has no
 * line, so a pick that names a line style takes none.
 */
export function fillsOf(sheet: Sheet, pick: LayerPick): Fill[] {
  if (pick.width !== null || pick.dash !== null) return [];
  return sheet.fills.filter(
    (f) =>
      f.layer === pick.layer && (pick.color === null || pick.color === f.color),
  );
}

/** "(no layer)@#999999 knock-out", the name --layer takes for a knock-out wall. */
export function knockoutStyle(
  sheet: Sheet,
  layer: number,
  color: number,
): string {
  const name = layer < 0 ? NO_LAYER : (sheet.layers[layer]?.name ?? NO_LAYER);
  return `${name}@${colorHex(color)} ${KNOCKOUT}`;
}

/**
 * The knock-out walls on a sheet whose outer shape has its middle in the
 * area, with walls and rooms of a building's size on the ground. With no
 * scale there is none: a room cannot be told from a symbol.
 */
export function knockoutsOf(
  sheet: Sheet,
  ptPerM: number | null,
  area: Area,
): KnockoutWall[] {
  if (ptPerM === null) return [];
  const walls = knockoutWalls(
    sheet.fills,
    WALL_M.min * ptPerM,
    WALL_M.max * ptPerM,
    ROOM_M * ptPerM,
  );
  return walls.filter((w) => {
    const outer = sheet.fills[w.fills[0] as number] as Fill;
    return inArea(area, (outer.x0 + outer.x1) / 2, (outer.y0 + outer.y1) / 2);
  });
}

/** The knock-out walls by style: how many walls, and fills, each holds. */
export function knockoutRows(
  sheet: Sheet,
  walls: readonly KnockoutWall[],
  ptPerM: number | null,
): Array<{
  style: string;
  walls: number;
  fills: number;
  thickness_mm: number | null;
}> {
  const by = new Map<
    string,
    { walls: number; fills: number; width: number; length: number }
  >();
  for (const w of walls) {
    const style = knockoutStyle(sheet, w.layer, w.color);
    const had = by.get(style) ?? { walls: 0, fills: 0, width: 0, length: 0 };
    had.walls++;
    had.fills += w.fills.length;
    had.width += w.width * w.length;
    had.length += w.length;
    by.set(style, had);
  }
  return [...by].map(([style, b]) => ({
    style,
    walls: b.walls,
    fills: b.fills,
    thickness_mm:
      ptPerM === null || !b.length
        ? null
        : Math.round((b.width / b.length / ptPerM) * 1000),
  }));
}

/** What the knock-out walls are, in a line, or null when there are none. */
export function knockoutLine(
  rows: ReturnType<typeof knockoutRows>,
): string | null {
  if (!rows.length) return null;
  const walls = rows.reduce((n, r) => n + r.walls, 0);
  const fills = rows.reduce((n, r) => n + r.fills, 0);
  return `${plural(walls, 'knock-out wall')}, read from ${plural(fills, 'fill')}: a filled shape with a pale one drawn over its inside, so the wall is the ring left between them. They are walls, not pipes or symbols. Measure the floor with \`drawing-axi area <file.pdf> --layer '${(rows[0] as { style: string }).style}'\`${rows.length > 1 ? ` (${rows.length} styles: ${rows.map((r) => r.style).join(', ')})` : ''}`;
}

/** Grey ink at or above this share of all ink makes a sheet one in greys. */
export const GREY_SHARE = 0.98;

export interface Ink {
  /** Colours the strokes are drawn in. */
  colors: number;
  /** How many of them are greys. */
  greys: number;
  /** The share of ink, by length, drawn in greys. */
  greyShare: number;
  /** Grey enough that colour will not tell systems apart. */
  greyscale: boolean;
}

/** The colours of a sheet's strokes, weighed by length. */
export function inkOf(strokes: readonly Stroke[]): Ink {
  const byColor = new Map<number, number>();
  for (const stroke of strokes) {
    const p = stroke.pts;
    let length = 0;
    for (let i = 0; i + 3 < p.length; i += 2)
      length += Math.hypot(
        (p[i + 2] as number) - (p[i] as number),
        (p[i + 3] as number) - (p[i + 1] as number),
      );
    byColor.set(stroke.color, (byColor.get(stroke.color) ?? 0) + length);
  }
  let total = 0;
  let grey = 0;
  let greys = 0;
  for (const [color, length] of byColor) {
    total += length;
    if (isGrey(color)) {
      grey += length;
      greys++;
    }
  }
  const greyShare = total > 0 ? grey / total : 0;
  return {
    colors: byColor.size,
    greys,
    greyShare,
    greyscale: byColor.size > 0 && greyShare >= GREY_SHARE,
  };
}

/** The colours in words: "all greys (3 shades)", "12 colours, 4 of them greys". */
export function inkText(ink: Ink): string {
  const shades = plural(ink.greys, 'shade');
  if (ink.greys === ink.colors) return `all greys (${shades})`;
  if (ink.greyscale)
    return `almost all greys (${ink.greyShare < 0.995 ? percent(ink.greyShare) : 'over 99%'} of the ink, in ${shades}; ${plural(ink.colors - ink.greys, 'other colour')})`;
  return `${plural(ink.colors, 'colour')}, ${ink.greys} of them grey${ink.greys === 1 ? '' : 's'}`;
}

/** The command that tells systems apart on a sheet in greys. */
export const STYLE_SPLIT = 'drawing-axi layers <file.pdf> --split --by style';

/** Read a saved JSON file, or say which argument could not be read. */
export function readJson(
  input: CommandInput,
  file: string,
  what: string,
  maxBytes = MAX_FILE_BYTES,
): Record<string, unknown> {
  const path = resolvePath(input.io, file);
  let raw: string;
  try {
    const stat = statSync(path);
    if (!stat.isFile())
      throw new AxiError('unsupported', `${what} needs a regular file.`);
    if (stat.size > maxBytes)
      throw new AxiError(
        'too_large',
        `${what} is larger than ${maxBytes / 1024 / 1024} MB.`,
      );
    raw = readFileSync(path, 'utf8');
  } catch (error) {
    if (error instanceof AxiError) throw error;
    throw new AxiError(
      'not_found',
      `${what} cannot be read (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).`,
    );
  }
  try {
    const doc = JSON.parse(raw) as unknown;
    if (doc && typeof doc === 'object' && !Array.isArray(doc))
      return doc as Record<string, unknown>;
  } catch {
    // Said below.
  }
  throw new AxiError('unsupported', `${what} is not a JSON object.`);
}

/** Write the complete result as JSON for a program to read. */
export function save(
  io: Io,
  file: string | undefined,
  data: unknown,
  exclusive = false,
): string | null {
  if (file === undefined) return null;
  if (io.kept) {
    io.kept.set(file, JSON.parse(JSON.stringify(data)));
    return file;
  }
  const path = resolvePath(io, file);
  try {
    writeFileSync(
      path,
      `${JSON.stringify(data, null, 1)}\n`,
      exclusive ? { flag: 'wx', mode: 0o600 } : undefined,
    );
  } catch (error) {
    throw new AxiError(
      'not_found',
      `The file given to --save cannot be written (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).`,
    );
  }
  return path;
}

export const sourceDigest = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

/** Hex digits of a saved file's seal. */
const SEAL_HEX = 32;

/** The seal of a saved record: the start of the SHA-256 of its JSON. */
const sealOf = (plain: Record<string, unknown>): string =>
  createHash('sha256')
    .update(JSON.stringify(plain))
    .digest('hex')
    .slice(0, SEAL_HEX);

/**
 * A summary or overlap to save, with `sealed` last: the hash of the rest, so
 * bill can tell a file as the tool wrote it from one changed after.
 */
export function seal(data: object): Record<string, unknown> {
  const plain = JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
  delete plain.sealed;
  return { ...plain, sealed: sealOf(plain) };
}

/** True when a saved record still holds the seal of its own content. */
export function sealedOk(doc: Record<string, unknown>): boolean {
  if (typeof doc.sealed !== 'string') return false;
  const { sealed, ...plain } = doc;
  return sealOf(plain) === sealed;
}

/** The path a caller would type: the bin's own name when it is on PATH. */
export function binPath(argv1: string | undefined): string {
  if (!argv1) return 'drawing-axi';
  const home = homedir();
  return argv1.startsWith(`${home}/`) ? `~${argv1.slice(home.length)}` : argv1;
}

/**
 * A legend sample stands free: other ink of its layer within 1 mm of an end
 * makes it a piece of the plan. A plotter joins a line's ends exactly, and a
 * legend leaves a clear gap round its samples, so 1 mm tells the two apart.
 */
export const SAMPLE_FREE_MM = 1;

/**
 * A legend caption names a pipe, what it carries and where to, its material
 * and its size: a dozen words at most. A longer caption is a sentence of a
 * note.
 */
export const CAPTION_WORDS = 12;

/**
 * The tests a legend row found over the whole sheet must pass: its sample is
 * not on a layer of a referenced file (a layer whose name holds a bar), it
 * stands free of the plan, and its caption is no note.
 */
export function legendTests(
  sheet: Sheet,
): Pick<LegendOptions, 'background' | 'freeEnd' | 'maxWords'> {
  return {
    background: (layer) => !!sheet.layers[layer]?.name.includes('|'),
    freeEnd: paperMm(SAMPLE_FREE_MM),
    maxWords: CAPTION_WORDS,
  };
}

/**
 * The legend in the area: each caption paired with the sample line or the
 * filled swatch on its row. Over the whole sheet, only the column of samples
 * that shows the most systems counts, and its rows pass `legendTests`;
 * `tested` false reads it without them, to say what they passed over.
 * `levelCaptions` names a row only from the caption level with its sample.
 */
export function legendOf(
  sheet: Sheet,
  labels: readonly Label[],
  area: Area,
  tested = true,
  levelCaptions = false,
): LegendEntry[] {
  return readLegend(
    clipStrokes(sheet.strokes, area),
    labels,
    {
      gap: paperMm(8),
      minSample: paperMm(4),
      maxSample: paperMm(60),
      reach: paperMm(110),
      // Inside a box the caller drew round the legend, every row counts.
      aligned: wholeSheet(area),
      maxSwatch: paperMm(15),
      ...(tested ? legendTests(sheet) : {}),
      ...(levelCaptions ? { levelCaptions } : {}),
    },
    [...sheet.fills, ...pictureSwatches(sheet)].filter((f) =>
      inArea(area, (f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2),
    ),
  );
}

/**
 * How sure a legend found over the whole sheet is (see `legendConfidence`).
 * A style shows on the plan with at least a sample's least length of ink,
 * 4 mm, outside the legend. A legend read inside a box the caller drew is
 * taken as the caller's: it needs no score.
 */
export function legendConfidenceOf(
  sheet: Sheet,
  entries: readonly LegendEntry[],
): LegendConfidence {
  return legendConfidence(
    entries,
    sheet.strokes,
    [...sheet.fills, ...pictureSwatches(sheet)],
    paperMm(4),
  );
}

/**
 * A picture's colour this close to an ink of the sheet, channel by channel,
 * is that ink: a picture's pixels round the colour it was made from.
 */
const PICTURE_INK = 24;

/**
 * The legend samples drawn as pictures of a pipe, as filled swatches in the
 * sheet's ink nearest their colour, on the layer that holds most of that
 * ink. A colour no ink comes near stays the picture's own.
 */
export function pictureSwatches(sheet: Sheet): Fill[] {
  const pictures = sheet.pictures.filter((p) => p.color !== undefined);
  if (!pictures.length) return [];
  // How much of each ink, by colour and then by layer.
  const inks = new Map<number, Map<number, number>>();
  const add = (color: number, layer: number, amount: number) => {
    if (isGrey(color)) return;
    const layers = inks.get(color) ?? new Map<number, number>();
    layers.set(layer, (layers.get(layer) ?? 0) + amount);
    inks.set(color, layers);
  };
  for (const stroke of sheet.strokes) {
    const p = stroke.pts;
    let length = 0;
    for (let i = 0; i + 3 < p.length; i += 2)
      length += Math.hypot(
        (p[i + 2] as number) - (p[i] as number),
        (p[i + 3] as number) - (p[i + 1] as number),
      );
    add(stroke.color, stroke.layer, length);
  }
  for (const fill of sheet.fills)
    add(fill.color, fill.layer, Math.sqrt(Math.max(fill.area, 0)));
  const nearest = new Map<number, { color: number; layer: number }>();
  const inkOf = (color: number): { color: number; layer: number } => {
    const known = nearest.get(color);
    if (known) return known;
    let best = { color, layer: -1 };
    let gap = PICTURE_INK + 1;
    for (const [ink, layers] of inks) {
      const d = Math.max(
        Math.abs(((ink >> 16) & 255) - ((color >> 16) & 255)),
        Math.abs(((ink >> 8) & 255) - ((color >> 8) & 255)),
        Math.abs((ink & 255) - (color & 255)),
      );
      if (d >= gap) continue;
      gap = d;
      let layer = -1;
      let most = -1;
      for (const [l, amount] of layers)
        if (amount > most) {
          most = amount;
          layer = l;
        }
      best = { color: ink, layer };
    }
    nearest.set(color, best);
    return best;
  };
  return pictures.map((p) => {
    const { color, layer } = inkOf(p.color as number);
    return {
      layer,
      color,
      x0: p.x0,
      y0: p.y0,
      x1: p.x1,
      y1: p.y1,
      area: (p.x1 - p.x0) * (p.y1 - p.y0),
      picture: true as const,
    };
  });
}

/**
 * The legend's rows that pair a filled swatch with a caption, read from the
 * fills alone: quicker than the whole legend, which reads every line too.
 */
export function swatchLegend(sheet: Sheet): LegendEntry[] {
  return readLegend(
    [],
    sheet.labels,
    {
      gap: paperMm(8),
      minSample: paperMm(4),
      maxSample: paperMm(60),
      reach: paperMm(110),
      aligned: true,
      maxSwatch: paperMm(15),
      ...legendTests(sheet),
    },
    [...sheet.fills, ...pictureSwatches(sheet)],
  );
}

/**
 * A legend caption as a name: without the invisible format characters some
 * CAD exports write into text (a soft hyphen, a direction mark, a zero-width
 * space), and with each control character a space. The legend prints the
 * caption as written; a name taken from it, which a command may be given
 * back, holds only what can be seen and typed.
 */
export const captionName = (caption: string): string =>
  caption
    .replace(/\p{Cf}/gu, '')
    .replace(/\p{Cc}/gu, ' ')
    .trim();

/** What the legend's filled swatches call each colour. */
export const swatchesOf = (sheet: Sheet): Map<number, string> =>
  swatchNames(swatchLegend(sheet));

/** A code such as SAN, DR-B or CW: what a legend names a system by. */
export const CODE = /^[A-Z][A-Z0-9]{0,5}(?:-[A-Z0-9]{1,5})?$/;

/** A legend of swatches shows at least this many colours. */
const SWATCH_LEGEND = 3;

/**
 * What the legend's swatches call each colour: the code beside the swatch
 * when there is one, else its caption. None unless the legend shows a few
 * colours by swatch: one or two filled boxes beside text are symbols.
 */
export function swatchNames(
  entries: readonly LegendEntry[],
): Map<number, string> {
  const names = new Map<number, string>();
  const colours = new Set(entries.filter((e) => e.swatch).map((e) => e.color));
  if (colours.size < SWATCH_LEGEND) return names;
  for (const e of entries) {
    if (!e.swatch) continue;
    const text = captionName(e.text);
    if (!text) continue;
    const had = names.get(e.color);
    if (had === undefined || (!CODE.test(had) && CODE.test(text)))
      names.set(e.color, text);
  }
  return names;
}

/** Band lines: pipes drawn as filled bands, read along their middle. */
export const bandsOf = (strokes: readonly Stroke[]): Stroke[] =>
  strokes.filter((s) => s.dash === BAND);

/** What a row says of a pipe colour the legend does not show. */
export const NOT_IN_LEGEND = 'not in the legend';

/** Hue in degrees, saturation and value from 0 to 1. */
function hsv(color: number): [number, number, number] {
  const r = ((color >> 16) & 255) / 255;
  const g = ((color >> 8) & 255) / 255;
  const b = (color & 255) / 255;
  const max = Math.max(r, g, b);
  const spread = max - Math.min(r, g, b);
  let hue = 0;
  if (spread > 0) {
    if (max === r) hue = 60 * (((g - b) / spread + 6) % 6);
    else if (max === g) hue = 60 * ((b - r) / spread + 2);
    else hue = 60 * ((r - g) / spread + 4);
  }
  return [hue, max ? spread / max : 0, max];
}

/** How far apart two colours look, in degrees of hue, with greys apart. */
function colourDistance(a: number, b: number): number {
  const [ha, sa, va] = hsv(a);
  const [hb, sb, vb] = hsv(b);
  const turn = Math.abs(ha - hb) % 360;
  return (
    Math.min(turn, 360 - turn) + 60 * Math.abs(sa - sb) + 15 * Math.abs(va - vb)
  );
}

/**
 * The legend's name for the swatch nearest a colour by hue: "CW", or "CW or
 * CW-D" when two are about as near. A hint for the owner, never a pairing.
 */
export function nearestSwatch(
  color: number,
  names: ReadonlyMap<number, string>,
): string | null {
  const ranked = [...names]
    .map(([swatch, name]) => ({ name, d: colourDistance(color, swatch) }))
    .sort((a, b) => a.d - b.d);
  const first = ranked[0];
  if (!first) return null;
  const second = ranked.find((r) => r.name !== first.name);
  return second && second.d - first.d <= 5
    ? `${first.name} or ${second.name}`
    : first.name;
}

/**
 * How near a colour must lie to a legend swatch to resemble it, by
 * colourDistance: degrees of hue, plus 60 for each unit of saturation and 15
 * for each unit of brightness apart. 30 takes a lighter or darker shade of a
 * hue, or a hue a twelfth of the wheel away (red and a red-orange), and not
 * the next hue a legend uses (red and orange, blue and cyan, 60 apart).
 * `--resemble-within` sets it; 0 turns resemblance off.
 */
export const RESEMBLE_WITHIN = 30;

/** --resemble-within <d>: the distance, default RESEMBLE_WITHIN. */
export function resembleWithin(values: Values): number {
  const given = str(values, 'resemble-within');
  if (given === undefined) return RESEMBLE_WITHIN;
  if (!/^\d{1,3}(\.\d+)?$/.test(given.trim()) || Number(given) > 360)
    throw usage(
      `--resemble-within takes a colour distance from 0 to 360: degrees of hue, plus 60 a unit of saturation and 15 a unit of brightness apart, default ${RESEMBLE_WITHIN}; 0 turns resemblance off.`,
    );
  return Number(given);
}

/** The legend systems a colour lies within the distance of. */
export interface Resemblance {
  /** The one system within the distance; null for none, or two or more. */
  system: string | null;
  /** Each system within the distance, nearest first, with its distance. */
  near: Array<{ system: string; distance: number }>;
}

/**
 * The legend system a colour outside the legend resembles: the one whose
 * swatch lies within `within` of it, by colourDistance. None when no swatch
 * does, when swatches of two or more systems do (which, is the owner's
 * question), or when the colour is a grey or black, which has no hue to
 * resemble. A suggestion with its basis, as nearestSwatch is: whoever files
 * the colour by it says so.
 */
export function resemblance(
  color: number,
  names: ReadonlyMap<number, string>,
  within: number,
): Resemblance {
  if (!(within > 0) || isGrey(color)) return { system: null, near: [] };
  const best = new Map<string, number>();
  for (const [swatch, name] of names) {
    const d = colourDistance(color, swatch);
    if (d <= within && d < (best.get(name) ?? Infinity)) best.set(name, d);
  }
  const near = [...best]
    .map(([system, d]) => ({ system, distance: Math.round(d * 10) / 10 }))
    .sort(
      (a, b) => a.distance - b.distance || a.system.localeCompare(b.system),
    );
  return { system: near.length === 1 ? (near[0]?.system ?? null) : null, near };
}

/**
 * The line that says what `resembles` rests on, for the rows that carry it;
 * null when resemblance is off.
 */
export function resemblanceText(
  rows: ReadonlyArray<{ color: string; resemblance: Resemblance }>,
  within: number,
): string | null {
  if (!(within > 0) || !rows.length) return null;
  const one = rows.filter((r) => r.resemblance.system).length;
  const two = rows.filter((r) => r.resemblance.near.length > 1);
  const shown = two
    .slice(0, 3)
    .map(
      (r) =>
        `${r.color} (${r.resemblance.near
          .slice(0, 3)
          .map((n) => `${n.system} ${n.distance}`)
          .join(', ')})`,
    )
    .join('; ');
  return `resembles: the one legend system whose swatch lies within ${within} of the colour (degrees of hue, plus 60 a unit of saturation and 15 of brightness; --resemble-within), else -: none within, two or more within, or a grey. ${plural(one, 'colour')} resemble${one === 1 ? 's' : ''} one system${two.length ? `; ${two.length} lie${two.length === 1 ? 's' : ''} within ${within} of two or more, so ask the owner: ${shown}${two.length > 3 ? ` and ${two.length - 3} more` : ''}` : ''}. A suggestion, not a label: bill --assign files it as filed by resemblance.`;
}

/**
 * Said when --resemble-within is given on a sheet with no legend colour to
 * resemble: nothing is guessed in its place.
 */
export const NO_RESEMBLANCE =
  'resembles: no legend colour was read on this sheet, so no colour resembles one. Read the legend first (legend --region <box>, or --legend <box>), or name the systems with --system.';

/** A system the legend shows by swatch: a pipe label may name it. */
export interface LegendSystem {
  /** The legend's name for it: its code, or its caption. */
  name: string;
  /** Its code as written beside the swatch, upper case; null without one. */
  code: string | null;
  /** The words of its caption that tell it from the legend's other systems. */
  words: string[];
}

/** Words of a text, lower case: runs of two or more letters. */
const wordsOf = (text: string): string[] =>
  (text.toLowerCase().match(/\p{L}{2,}/gu) ?? []) as string[];

/**
 * The systems the legend's swatches show, each with the words of its
 * caption. A word most captions share, such as "pipe", names none of them.
 */
export function legendSystems(entries: readonly LegendEntry[]): LegendSystem[] {
  const names = swatchNames(entries);
  const words = new Map<number, Set<string>>();
  const codes = new Map<number, string>();
  for (const e of entries) {
    if (!e.swatch || !names.has(e.color)) continue;
    const text = captionName(e.text);
    if (CODE.test(text)) {
      if (!codes.has(e.color)) codes.set(e.color, text.toUpperCase());
      continue;
    }
    const set = words.get(e.color) ?? new Set<string>();
    for (const w of wordsOf(text)) set.add(w);
    words.set(e.color, set);
  }
  // Two swatches the legend gives one name are one system.
  const byName = new Map<
    string,
    { name: string; code: string | null; words: Set<string> }
  >();
  for (const [color, name] of names) {
    const had = byName.get(name) ?? {
      name,
      code: codes.get(color) ?? null,
      words: new Set<string>(),
    };
    for (const w of words.get(color) ?? []) had.words.add(w);
    byName.set(name, had);
  }
  const shared = new Map<string, number>();
  for (const { words: set } of byName.values())
    for (const w of set) shared.set(w, (shared.get(w) ?? 0) + 1);
  return [...byName.values()].map(({ name, code, words: set }) => ({
    name,
    code,
    words: [...set].filter((w) => (shared.get(w) ?? 0) * 2 <= byName.size),
  }));
}

/**
 * One word, or the same word with a letter or two before or after it: a
 * plural, or a prefix such as Hebrew's "to" or "the". A word of three
 * letters or fewer must match exactly.
 */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return (
    short.length >= 4 &&
    long.length - short.length <= 2 &&
    (long.startsWith(short) || long.endsWith(short))
  );
}

/** How many of a caption's words a label's words match, each word once. */
function wordsShared(label: readonly string[], caption: readonly string[]) {
  const free = [...label];
  let n = 0;
  for (const w of caption) {
    const at = free.findIndex((v) => sameWord(v, w));
    if (at < 0) continue;
    free.splice(at, 1);
    n++;
  }
  return n;
}

/**
 * The legend systems a label names: the one whose code it starts with, else
 * those whose caption words it shares most. Empty when it names none.
 */
export function systemsNamed(
  text: string,
  systems: readonly LegendSystem[],
): LegendSystem[] {
  if (ambiguousLabel(text)) return [];
  const upper = text.trim().toUpperCase();
  let best: LegendSystem[] = [];
  let top = 0;
  const words = wordsOf(text);
  for (const system of systems) {
    const code = system.code;
    let score = 0;
    if (
      code &&
      upper.startsWith(code) &&
      !/\p{L}/u.test(upper.charAt(code.length))
    )
      score = 100 + code.length;
    else score = wordsShared(words, system.words);
    if (score > top) {
      top = score;
      best = [system];
    } else if (score === top && score > 0) best.push(system);
  }
  return best;
}

/**
 * Text written as a pipe's label: a size, or the name of a system the legend
 * shows. A room's name, a bare number or a slope alone, such as a ramp's, is
 * none of these.
 */
export function pipeLabel(
  text: string,
  systems: readonly LegendSystem[],
): boolean {
  return sizeOf(text) !== null || systemsNamed(text, systems).length > 0;
}

/**
 * A leader line from a pipe's label to its pipe is at most this long on
 * paper, in mm: a label for a riser in a shaft may stand well away from it.
 */
export const LABEL_LEADER_MM = 80;

/** A leader's far end is at least this far from its label, in mm: a frame round it is not one. */
export const LEADER_AWAY_MM = 3;

/**
 * Each pipe label given to the one band colour it is written on: along a
 * run of that colour, beside its edge within `reach` points, or at the far
 * end of a leader line drawn from it. A label beside two colours goes to
 * the one it fits best.
 */
export function pipeLabelsOn(
  runs: ReadonlyMap<number, readonly GroupedRun[]>,
  labels: readonly Label[],
  strokes: readonly Stroke[],
  reach: number,
): Map<number, Label[]> {
  const all: Array<{ color: number; run: GroupedRun }> = [];
  for (const [color, list] of runs)
    for (const run of list) all.push({ color, run });
  const out = new Map<number, Label[]>();
  const give = (color: number, label: Label) => {
    const list = out.get(color);
    if (list) list.push(label);
    else out.set(color, [label]);
  };
  const bestOf = (shaped: SizeLabel): number | null => {
    const cx = (shaped.x0 + shaped.x1) / 2;
    const cy = (shaped.y0 + shaped.y1) / 2;
    const extent = shaped.x1 - shaped.x0 + shaped.y1 - shaped.y0;
    let best = Infinity;
    let color: number | null = null;
    for (const { color: c, run } of all) {
      // A cheap test first: the label's middle is near the run's box.
      const pad = reach + (run.edge ?? 0) + extent;
      if (
        cx < Math.min(run.x0, run.x1) - pad ||
        cx > Math.max(run.x0, run.x1) + pad ||
        cy < Math.min(run.y0, run.y1) - pad ||
        cy > Math.max(run.y0, run.y1) + pad
      )
        continue;
      const score = alongFit(shaped, run, reach);
      if (score < best) {
        best = score;
        color = c;
      }
    }
    return color;
  };
  // A label with a leader line drawn from it names the pipe the leader ends
  // on, even where it sits beside another pipe: a framed label set in a row
  // of others, with a leader to a riser, often does.
  const led = new Set<Label>();
  for (const moved of followLeaders(
    labels.map((label) => ({ ...shapeOf(label), source: label })),
    strokes,
    all.map((a) => a.run),
    {
      near: 2,
      longest: paperMm(LABEL_LEADER_MM),
      reach,
      past: reach,
      away: paperMm(LEADER_AWAY_MM),
    },
  )) {
    const color = bestOf(moved);
    if (color === null) continue;
    give(color, moved.source);
    led.add(moved.source);
  }
  for (const label of labels) {
    if (led.has(label)) continue;
    const color = bestOf(shapeOf(label));
    if (color !== null) give(color, label);
  }
  return out;
}

/**
 * The labels on one colour's runs as a short line: "SEWER 2 ×3; Ø2"", the
 * most frequent first, at most `most` of them.
 */
export function labelsText(labels: readonly Label[], most = 3): string | null {
  const counts = new Map<string, number>();
  for (const label of labels) {
    const text = label.text.trim();
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  if (!counts.size) return null;
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, most)
    .map(([text, n]) => (n > 1 ? `${text} ×${n}` : text))
    .join('; ');
}

/** A label names at most this many systems alike. */
const NAMED_AT_MOST = 4;

/**
 * The system a colour's own pipe labels agree on, and how many of the labels
 * that name a system say so. Null when no label names a system, or when they
 * disagree: no one answer holds more than half of those labels.
 */
function agreedSystem(
  labels: readonly Label[],
  systems: readonly LegendSystem[],
): { answer: string; held: number } | null {
  const answers = new Map<string, number>();
  let naming = 0;
  for (const label of labels) {
    const named = systemsNamed(label.text, systems);
    // A label that fits most of the legend alike names nothing.
    if (!named.length || named.length > NAMED_AT_MOST) continue;
    naming++;
    const names = named.map((s) => s.name).sort();
    const answer =
      names.length === 1
        ? (names[0] as string)
        : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
    answers.set(answer, (answers.get(answer) ?? 0) + 1);
  }
  const [answer, held] = [...answers].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (answer === undefined || held === undefined || held * 2 <= naming)
    return null;
  return { answer, held };
}

/**
 * The legend system a colour's own pipe labels name, without the count.
 * Null when `namedByLabels` would be null: the two answers cannot disagree.
 */
export function systemOfLabels(
  labels: readonly Label[],
  systems: readonly LegendSystem[],
): string | null {
  return agreedSystem(labels, systems)?.answer ?? null;
}

/**
 * The legend system a colour's own pipe labels name: "CW, 6 of 7 labels".
 * Labels whose words fit a few systems alike, such as "sewer" beside three
 * kinds of sewer, name them all: "SAN, SAN-G or SN-B, …". Null when no label
 * names a system, or when they disagree: no one answer holds more than half
 * of the labels that name a system.
 */
export function namedByLabels(
  labels: readonly Label[],
  systems: readonly LegendSystem[],
): string | null {
  const found = agreedSystem(labels, systems);
  if (!found) return null;
  const n = labels.length;
  return `${found.answer}, ${found.held} of ${n} label${n === 1 ? '' : 's'}`;
}

/** Clear paper, in mm, still counts as one pipe running beside another. */
export const BESIDE_MM = 8;

/** Directions within this many degrees still run as one bundle. */
const BESIDE_DEG = 6;

/** A system is named only when it runs beside at least this share. */
const BESIDE_SHARE = 0.1;

/** How many systems `runs_with` names, the longest share first. */
const BESIDE_SHOWN = 3;

/**
 * The share of `runs` that lies beside `others`: parallel, and at most `gap`
 * points of clear paper past both edges. Companions over the same stretch
 * count once. The share is of `runs`, from 0 to 1, and 0 when `runs` is empty.
 * A pipe is not beside itself.
 */
export function alongsideShare(
  runs: readonly GroupedRun[],
  others: readonly GroupedRun[],
  gap: number,
): number {
  let total = 0;
  let covered = 0;
  const sinMax = Math.sin((BESIDE_DEG * Math.PI) / 180);
  for (const run of runs) {
    if (!(run.length > 0)) continue;
    total += run.length;
    const spans: Array<[number, number]> = [];
    for (const other of others) {
      if (other === run) continue;
      const span = besideSpan(run, other, gap, sinMax);
      if (span) spans.push(span);
    }
    covered += unionLength(spans);
  }
  return total > 0 ? Math.min(1, covered / total) : 0;
}

/** The part of `run`, in points from its start, that `other` runs beside. */
function besideSpan(
  run: GroupedRun,
  other: GroupedRun,
  gap: number,
  sinMax: number,
): [number, number] | null {
  const len = other.length;
  if (!(len > 0)) return null;
  const ux = (run.x1 - run.x0) / run.length;
  const uy = (run.y1 - run.y0) / run.length;
  const vx = (other.x1 - other.x0) / len;
  const vy = (other.y1 - other.y0) / len;
  // A branch that turns away is not in the bundle, even where the two meet.
  if (Math.abs(ux * vy - uy * vx) > sinMax) return null;
  const limit = (run.edge ?? 0) + (other.edge ?? 0) + Math.max(0, gap);
  const minX = Math.min(run.x0, run.x1) - limit;
  const maxX = Math.max(run.x0, run.x1) + limit;
  const minY = Math.min(run.y0, run.y1) - limit;
  const maxY = Math.max(run.y0, run.y1) + limit;
  if (
    Math.max(other.x0, other.x1) < minX ||
    Math.min(other.x0, other.x1) > maxX ||
    Math.max(other.y0, other.y1) < minY ||
    Math.min(other.y0, other.y1) > maxY
  )
    return null;
  const d0 = (other.x0 - run.x0) * uy - (other.y0 - run.y0) * ux;
  const d1 = (other.x1 - run.x0) * uy - (other.y1 - run.y0) * ux;
  const t0 = (other.x0 - run.x0) * ux + (other.y0 - run.y0) * uy;
  const t1 = (other.x1 - run.x0) * ux + (other.y1 - run.y0) * uy;
  const clipped = clipLateral(d0, d1, t0, t1, limit);
  if (!clipped) return null;
  const lo = Math.max(0, clipped[0]);
  const hi = Math.min(run.length, clipped[1]);
  return hi - lo > 1e-6 ? [lo, hi] : null;
}

/**
 * Where a straight companion stays within `limit` of this pipe's line, as a
 * span along this pipe. The companion may run either way.
 */
function clipLateral(
  d0: number,
  d1: number,
  t0: number,
  t1: number,
  limit: number,
): [number, number] | null {
  const dd = d1 - d0;
  const points = [0, 1];
  if (Math.abs(dd) > 1e-12) {
    for (const target of [limit, -limit]) {
      const s = (target - d0) / dd;
      if (s > 0 && s < 1) points.push(s);
    }
  }
  points.sort((a, b) => a - b);
  let slo = 1;
  let shi = 0;
  let any = false;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i] as number;
    const b = points[i + 1] as number;
    if (b - a < 1e-12) continue;
    const d = d0 + dd * ((a + b) / 2);
    if (Math.abs(d) <= limit + 1e-6) {
      any = true;
      if (a < slo) slo = a;
      if (b > shi) shi = b;
    }
  }
  if (!any || shi <= slo) return null;
  const ta = t0 + (t1 - t0) * slo;
  const tb = t0 + (t1 - t0) * shi;
  return ta <= tb ? [ta, tb] : [tb, ta];
}

/** The length of a set of spans, overlaps counted once. */
function unionLength(spans: Array<[number, number]>): number {
  if (!spans.length) return 0;
  spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let total = 0;
  let lo = spans[0]?.[0] as number;
  let hi = spans[0]?.[1] as number;
  for (let i = 1; i < spans.length; i++) {
    const a = spans[i]?.[0] as number;
    const b = spans[i]?.[1] as number;
    if (a <= hi) {
      if (b > hi) hi = b;
    } else {
      total += hi - lo;
      lo = a;
      hi = b;
    }
  }
  return total + (hi - lo);
}

/**
 * What to tell the owner about an unnamed colour: "runs with CW for 82% of
 * its length". A second system follows after a semicolon. Systems beside less
 * than a tenth of the colour are left out, and at most three are named, the
 * longest share first. Null when none qualify. A suggestion, not a pairing.
 */
export function runsWithText(
  shares: readonly { name: string; share: number }[],
): string | null {
  const shown = shares
    .filter((s) => s.name !== '' && s.share >= BESIDE_SHARE)
    .sort((a, b) => b.share - a.share || a.name.localeCompare(b.name))
    .slice(0, BESIDE_SHOWN);
  if (!shown.length) return null;
  return `runs with ${shown
    .map((s) => `${s.name} for ${Math.round(s.share * 100)}% of its length`)
    .join('; ')}`;
}
