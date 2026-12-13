// `area`: the floor area a wall style or layer closes, with its voids taken
// off for a net figure, checked against the room areas the sheet states.

import { existsSync, writeFileSync } from 'node:fs';
import type { CommandInput } from '../cli/table.ts';
import {
  type Cross,
  crossesOf,
  type Face,
  type Line,
  namesGross,
  outlineOf,
  statedArea,
  type VoidKind,
  voidKind,
} from '../drawing/area.ts';
import {
  type KnockoutWall,
  knockoutWalls,
  ROOM_M,
  WALL_M,
} from '../drawing/knockout.ts';
import {
  BAND,
  colorHex,
  type Fill,
  KNOCKOUT,
  type Label,
  type Sheet,
  type Stroke,
  styleText,
  WALL,
  type WallBand,
} from '../drawing/model.ts';
import { MAX_PNG_SIDE, renderPng } from '../drawing/png.ts';
import { PictureTooLarge, renderSvg } from '../drawing/svg.ts';
import { AxiError, usage } from '../errors.ts';
import { plural, type Row, recordOutput } from '../output/views.ts';
import {
  type Area,
  areaOf,
  clipStrokes,
  deadlineOf,
  inArea,
  knockoutStyle,
  list,
  NO_LAYER,
  openSheet,
  paperMm,
  pickLayers,
  positiveInt,
  positiveNumber,
  resolvePath,
  round,
  save,
  scaleOf,
  str,
  takes,
  wholeSheet,
} from './common.ts';
import { scaleLine } from './info.ts';

/** The smallest cell, in sheet points. */
const CELL = 0.5;
/** Openings up to this many metres wide are closed by default. */
const OPENING_M = 3;
/** A wall's end is at most this many metres: a line goes on past a corner onto no longer piece. */
const JAMB_M = 1;
/** Slits up to this many metres wide are sealed. */
const SEAL_M = 0.2;
/** A void smaller than this many square metres is left in, by default. */
const MIN_VOID_M2 = 1;
/** A room's measured area matches its label within this share, or this many square metres. */
const MATCH_SHARE = 0.03;
const MATCH_M2 = 0.2;
/** A notch counts when it is at least this share of the gross area. */
const POCKET_SHARE = 0.01;
/** A space larger than this share of the floor is not a void or a room. */
const ROOM_SHARE = 0.5;
/** An outline this wide and tall on the sheet is its frame. */
const FRAME_SHARE = 0.9;
/** A space meets the outside across one line along this many metres, and is this wide. */
const ATTACHED_M = 1;
/** Attached spaces are taken off only while they are at most this share of the outline. */
const ATTACHED_SHARE = 0.25;
/**
 * A storey band: a space that runs across the whole outline, at least this
 * share of the floor's own reach over its rows [default].
 */
const STRIP_SPAN = 0.9;
/** And at least this many times as long as it is thick [default]. */
const STRIP_RATIO = 4;
/**
 * At least this many such strips along one axis, one over another, make the
 * outline a section or a riser diagram [default]: a plan has a corridor or
 * two across it, not a stack.
 */
const MIN_STACK = 3;
/** What --view takes: auto reads the sheet's own strips. */
const VIEWS = ['auto', 'plan', 'section'] as const;
/** A void's stated area is used when the lines round it close a space this far from it. */
const STATED_SHARE = 0.1;
/** A floor chosen without --layer covers at least this share of the sheet. */
const SHEET_SHARE = 0.01;
/** Line styles tried when no --layer is given. */
const CANDIDATES = 6;
/** Cells for a trial outline. */
const TRIAL_CELLS = 1_500_000;
/**
 * A filled band this thick, in metres on the ground, is a wall. Thinner
 * bands are pipes; a painted floor is thicker.
 */
const WALL_MIN_M = WALL_M.min;
const WALL_MAX_M = WALL_M.max;
/** Filled wall styles tried on their own, besides the solid line styles. */
const WALL_CANDIDATES = 3;
/** Knock-out wall styles tried on their own, besides the others. */
const KNOCKOUT_CANDIDATES = 3;

interface Marker {
  kind: VoidKind | 'cross' | 'named';
  x: number;
  y: number;
  label: string | null;
  stated: number | null;
  cross?: Cross;
}

interface VoidRow {
  kind: string;
  area_m2: number | null;
  basis: string;
  label: string | null;
  x: number;
  y: number;
  stated_m2: number | null;
  polygon: number[] | null;
}

interface RoomRow {
  room: string | null;
  label: string;
  stated_m2: number;
  measured_m2: number | null;
  x: number;
  y: number;
}

interface SpaceRow {
  room: string;
  area_m2: number;
  centre_m2: number | null;
  x: number;
  y: number;
  polygon: number[];
}

/**
 * A label that can name a room: two letters or more, and short. A size, a
 * level, an opening or a capacity, such as Ø3", +13.98, 105x15 or 36 m"q,
 * is a note, not a name; a room number, such as ROOM 101, is part of one.
 */
function isRoomName(text: string): boolean {
  const t = text.trim();
  return (
    [...t].length <= 40 &&
    (t.match(/\p{L}/gu)?.length ?? 0) >= 2 &&
    !/[Ø⌀="%]|\d[.,]\d|\d\s*[xX×]\s*\d/.test(t) &&
    voidKind(t) === null &&
    !namesGross(t)
  );
}

/** The bands' thickness, weighted by length, in sheet points. */
function uniformThickness(bands: readonly BandSample[]): number {
  let weight = 0;
  let sum = 0;
  for (const b of bands) {
    const w = Math.max(b.length, 1);
    weight += w;
    sum += b.width * w;
  }
  const mean = sum / weight;
  // Bands of different thickness have no one centre line to measure to.
  return bands.every((b) => Math.abs(b.width - mean) <= mean * 0.08) ? mean : 0;
}

/**
 * The area of a ring moved out by `d` with mitred corners: the area, plus
 * the perimeter times d, plus d squared times the sum of tan(turn / 2) over
 * the corners, a convex corner's turn counting positive. `area`, when given,
 * is the ring's area counted more finely than its traced corners give it.
 */
export function offsetArea(
  ring: readonly number[],
  d: number,
  area?: number,
): number {
  const n = Math.floor(ring.length / 2);
  if (n < 3) return 0;
  let twice = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    twice +=
      (ring[2 * i] as number) * (ring[2 * j + 1] as number) -
      (ring[2 * j] as number) * (ring[2 * i + 1] as number);
  }
  const sign = Math.sign(twice) || 1;
  let perimeter = 0;
  let corners = 0;
  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n;
    const b = (i + 1) % n;
    const ux = (ring[2 * i] as number) - (ring[2 * a] as number);
    const uy = (ring[2 * i + 1] as number) - (ring[2 * a + 1] as number);
    const vx = (ring[2 * b] as number) - (ring[2 * i] as number);
    const vy = (ring[2 * b + 1] as number) - (ring[2 * i + 1] as number);
    perimeter += Math.hypot(vx, vy);
    if (!Math.hypot(ux, uy) || !Math.hypot(vx, vy)) continue;
    const turn = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy) * sign;
    corners += Math.tan(turn / 2);
  }
  return (area ?? Math.abs(twice) / 2) + perimeter * d + d * d * corners;
}

/** A label's middle. */
const middle = (l: Label) => ({ x: (l.x0 + l.x1) / 2, y: (l.y0 + l.y1) / 2 });

/** The strokes' polylines. */
function linesOf(strokes: readonly Stroke[]): Line[] {
  return strokes.map((s) => s.pts);
}

interface BandSample {
  /** Thickness in sheet points. */
  width: number;
  /** Length of the band in sheet points, for weighing the thickness. */
  length: number;
}

interface LineSource {
  key: string;
  strokes: Stroke[];
  bands: BandSample[];
  /**
   * Wall: the lines are band edges. Knock-out: they are the edges of a
   * filled shape and the pale shapes over it. Solid: they are stroked lines.
   */
  kind: 'solid' | 'wall' | 'knockout';
  /** For a knock-out, the fills it is read from. */
  fills?: number[];
}

/** Whether a band's width is a wall at this scale. */
function isWallThickness(widthPt: number, ptPerM: number): boolean {
  const metres = widthPt / ptPerM;
  return metres >= WALL_MIN_M && metres <= WALL_MAX_M;
}

const layerLabel = (sheet: Sheet, layer: number): string =>
  layer < 0 ? NO_LAYER : (sheet.layers[layer]?.name ?? NO_LAYER);

/** "(no layer)@#808080 wall", the name --layer takes for a filled wall. */
function wallStyleName(sheet: Sheet, layer: number, color: number): string {
  return `${layerLabel(sheet, layer)}@${colorHex(color)} ${WALL}`;
}

/** The filled bands of a wall's thickness, by style, as `area` reads them. */
export function wallBandRows(
  sheet: Sheet,
  ptPerM: number,
): Array<{ style: string; bands: number; thickness_mm: number }> {
  const by = new Map<string, BandSample[]>();
  for (const b of sheet.wallBands) {
    if (!isWallThickness(b.width, ptPerM)) continue;
    const style = wallStyleName(sheet, b.layer, b.color);
    const sample = { width: b.width, length: longEdge(b.pts) };
    const had = by.get(style);
    if (had) had.push(sample);
    else by.set(style, [sample]);
  }
  return [...by].map(([style, samples]) => {
    let weight = 0;
    let sum = 0;
    for (const s of samples) {
      weight += Math.max(s.length, 1);
      sum += s.width * Math.max(s.length, 1);
    }
    return {
      style,
      bands: samples.length,
      thickness_mm: Math.round((sum / weight / ptPerM) * 1000),
    };
  });
}

function edgeStroke(band: WallBand): Stroke {
  return {
    layer: band.layer,
    color: band.color,
    width: 0,
    dash: '',
    pts: band.pts,
  };
}

/** The first side of a band's rectangle: one face, as long as the band. */
function longEdge(pts: readonly number[]): number {
  if (pts.length < 4) return 0;
  return Math.hypot(
    (pts[2] as number) - (pts[0] as number),
    (pts[3] as number) - (pts[1] as number),
  );
}

/**
 * A wall-thick band also has a centre line when it was read as a pipe. The
 * room follows the band's edges, so that centre line is left out here.
 */
function omitWallCentres(
  strokes: readonly Stroke[],
  ptPerM: number,
): { strokes: Stroke[]; stroked: boolean } {
  const out: Stroke[] = [];
  let stroked = false;
  for (const s of strokes) {
    if (s.dash === BAND && isWallThickness(s.width, ptPerM)) continue;
    out.push(s);
    stroked = true;
  }
  return { strokes: out, stroked };
}

/** Filled wall bands in the area, as closed edge rectangles. */
function wallBandLines(
  sheet: Sheet,
  area: Area,
  ptPerM: number,
  pick: { layer: number; color: number | null } | null,
): { strokes: Stroke[]; bands: BandSample[] } {
  const strokes: Stroke[] = [];
  const bands: BandSample[] = [];
  for (const b of sheet.wallBands) {
    if (pick && b.layer !== pick.layer) continue;
    if (pick && pick.color !== null && b.color !== pick.color) continue;
    if (!isWallThickness(b.width, ptPerM)) continue;
    const clipped = clipStrokes([edgeStroke(b)], area);
    for (const piece of clipped) {
      strokes.push(piece);
      bands.push({ width: b.width, length: longEdge(b.pts) });
    }
  }
  return { strokes, bands };
}

/**
 * Knock-out walls in the area, as their closed faces: the outer shape's
 * edge and each room's. One sample per wall gives its thickness.
 */
function knockoutLines(
  walls: readonly KnockoutWall[],
  area: Area,
  pick: { layer: number; color: number | null } | null,
): { strokes: Stroke[]; bands: BandSample[]; fills: number[] } {
  const strokes: Stroke[] = [];
  const bands: BandSample[] = [];
  const fills: number[] = [];
  for (const wall of walls) {
    if (pick && wall.layer !== pick.layer) continue;
    if (pick && pick.color !== null && wall.color !== pick.color) continue;
    const faces = [wall.outer, ...wall.rooms].map((pts) => ({
      layer: wall.layer,
      color: wall.color,
      width: 0,
      dash: '',
      pts,
    }));
    const clipped = clipStrokes(faces, area);
    if (!clipped.length) continue;
    strokes.push(...clipped);
    bands.push({ width: wall.width, length: wall.length });
    fills.push(...wall.fills);
  }
  return { strokes, bands, fills };
}

/** "a", "a and b", "a, b and c". */
const joinAnd = (parts: readonly string[]): string =>
  parts.length > 1
    ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
    : (parts[0] ?? '');

/**
 * Stroked walls and filled bands of one layer and colour are read together.
 * The edges are not added twice: a wall source gains stroked lines, and a
 * stroked source gains filled bands.
 */
function accompany(
  sheet: Sheet,
  area: Area,
  ptPerM: number,
  source: LineSource,
): LineSource {
  const first = source.strokes[0];
  if (!first) return source;
  const { layer, color } = first;
  if (!source.strokes.every((s) => s.layer === layer && s.color === color))
    return source;
  if (source.kind !== 'solid') {
    const extra = clipStrokes(
      sheet.strokes.filter(
        (s) => s.dash === '' && s.layer === layer && s.color === color,
      ),
      area,
    );
    if (!extra.length) return source;
    return { ...source, strokes: [...source.strokes, ...extra] };
  }
  const walls = wallBandLines(sheet, area, ptPerM, { layer, color });
  if (!walls.strokes.length) return source;
  return {
    ...source,
    strokes: [...source.strokes, ...walls.strokes],
    bands: [...source.bands, ...walls.bands],
  };
}

/** "200 mm", or "100–200 mm" when the bands are not one thickness. */
function thicknessText(bands: readonly BandSample[], ptPerM: number): string {
  let weight = 0;
  let sum = 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of bands) {
    const mm = (b.width / ptPerM) * 1000;
    const w = Math.max(b.length, 1);
    weight += w;
    sum += mm * w;
    if (mm < lo) lo = mm;
    if (mm > hi) hi = mm;
  }
  const mean = sum / weight;
  if (hi - lo <= Math.max(10, mean * 0.08)) return `${Math.round(mean)} mm`;
  return `${Math.round(lo)}–${Math.round(hi)} mm`;
}

/** The style a stroke is listed under by `layers --by style`. */
function styleName(sheet: Sheet, s: Stroke): string {
  const layer =
    s.layer < 0 ? NO_LAYER : (sheet.layers[s.layer]?.name ?? NO_LAYER);
  return `${layer}@${colorHex(s.color)} ${styleText(s)}`;
}

/** The total length of strokes, in points. */
function lengthOf(strokes: readonly Stroke[]): number {
  let total = 0;
  for (const s of strokes)
    for (let i = 0; i + 3 < s.pts.length; i += 2)
      total += Math.hypot(
        (s.pts[i + 2] as number) - (s.pts[i] as number),
        (s.pts[i + 3] as number) - (s.pts[i + 1] as number),
      );
  return total;
}

/** A box of points as text: "x0,y0,x1,y1". */
const boxText = (b: { x0: number; y0: number; x1: number; y1: number }) =>
  `${Math.round(b.x0)},${Math.round(b.y0)},${Math.round(b.x1)},${Math.round(b.y1)}`;

const at = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;

export function area(input: CommandInput, opened = openSheet(input)): string {
  const { sheet, name } = opened;
  const scale = scaleOf(input.values, sheet);
  const scaleText = scaleLine(scale);
  const ptPerM = scale.ptPerM;
  const m2 = (pt2: number) => pt2 / (ptPerM * ptPerM);
  const openingM = positiveNumber(input.values, 'opening', OPENING_M, 100);
  const minVoid = positiveNumber(input.values, 'min-void', MIN_VOID_M2, 1e6);
  const limit = positiveInt(input.values, 'limit', 10);
  const full = input.values.full === true;
  const viewFlag = str(input.values, 'view') ?? 'auto';
  if (!(VIEWS as readonly string[]).includes(viewFlag))
    throw usage(
      '--view takes auto, plan or section: plan takes every marked void off, section takes none off in a strip across the outline.',
    );
  const view = viewFlag as (typeof VIEWS)[number];
  const area = areaOf(input.values);
  const voidPoints = list(input.values, 'void').map((text) => {
    const parts = text.split(',').map((p) => p.trim());
    if (parts.length !== 2 || parts.some((p) => !/^-?\d+(\.\d+)?$/.test(p)))
      throw usage(
        '--void takes a point, x,y, in points from the top-left corner.',
      );
    return { x: Number(parts[0]), y: Number(parts[1]) };
  });
  const outFlag = str(input.values, 'out');
  const png = outFlag !== undefined && /\.png$/i.test(outFlag);
  if (outFlag !== undefined && !png && !/\.svg$/i.test(outFlag))
    throw usage('--out must end in .png or .svg.');
  const out = outFlag === undefined ? null : resolvePath(input.io, outFlag);
  const force = input.values.force === true;
  const alreadyExists = () =>
    new AxiError(
      'exists',
      'A file is already at the --out path. Choose another name, or add --force to replace it.',
    );
  if (out && !force && existsSync(out)) throw alreadyExists();
  const options = {
    cell: CELL,
    opening: openingM * ptPerM,
    seal: SEAL_M * ptPerM,
    minPiece: paperMm(1),
    maxJamb: JAMB_M * ptPerM,
  };
  const deadline = deadlineOf(input.io);
  const late = () =>
    deadline !== undefined && input.io.now().getTime() > deadline;

  // The lines: the styles named, or the style that closes the largest
  // outline that is not the sheet's frame. A filled wall band is read by
  // its edges, with stroked walls of the same layer and colour.
  const specs = list(input.values, 'layer');
  let chosen: string[];
  let strokes: Stroke[];
  let bandSamples: BandSample[] = [];
  let knockSamples: BandSample[] = [];
  let knockFills: number[] = [];
  let withStrokes = false;
  let chosenKind: LineSource['kind'] = 'solid';
  let candidates: Row[] = [];
  let auto = false;
  // Walls drawn as a filled shape with a pale one over its inside.
  const knockouts = knockoutWalls(
    sheet.fills,
    WALL_MIN_M * ptPerM,
    WALL_MAX_M * ptPerM,
    ROOM_M * ptPerM,
  );
  if (specs.length) {
    const picks = specs.flatMap((s) => pickLayers(sheet, s));
    const taken = omitWallCentres(
      sheet.strokes.filter((s) => picks.some((p) => takes(p, s))),
      ptPerM,
    );
    strokes = taken.strokes;
    withStrokes = taken.stroked;
    for (const pick of picks) {
      // A layer and a knock-out selector take the knock-out walls of that
      // colour.
      if (
        pick.width === null &&
        (pick.dash === null || pick.dash === KNOCKOUT)
      ) {
        const k = knockoutLines(knockouts, area, {
          layer: pick.layer,
          color: pick.color,
        });
        strokes.push(...k.strokes);
        knockSamples.push(...k.bands);
        knockFills.push(...k.fills);
      }
      // A solid or dashed style is stroked ink. A layer, a wall selector
      // and a band selector take the filled bands of that colour.
      if (pick.dash !== null && pick.dash !== WALL && pick.dash !== BAND)
        continue;
      if (pick.width !== null && pick.dash !== BAND) continue;
      const walls = wallBandLines(sheet, area, ptPerM, {
        layer: pick.layer,
        color: pick.color,
      });
      strokes.push(...walls.strokes);
      bandSamples.push(...walls.bands);
    }
    chosenKind = bandSamples.length
      ? 'wall'
      : knockSamples.length
        ? 'knockout'
        : 'solid';
    chosen = picks.map((p) => p.name);
    if (picks.some((p) => p.color !== null || p.width !== null || p.dash))
      chosen = specs;
  } else {
    auto = true;
    const sources: LineSource[] = [];
    const byStyle = new Map<string, Stroke[]>();
    for (const s of clipStrokes(sheet.strokes, area)) {
      if (s.dash !== '') continue;
      const key = styleName(sheet, s);
      const bucket = byStyle.get(key);
      if (bucket) bucket.push(s);
      else byStyle.set(key, [s]);
    }
    // A style of four straight pieces or more can close a floor, even in
    // one closed polyline.
    for (const [key, list] of byStyle)
      if (list.reduce((n, s) => n + Math.max(0, s.pts.length / 2 - 1), 0) >= 4)
        sources.push({ key, strokes: list, bands: [], kind: 'solid' });
    const walls = wallBandLines(sheet, area, ptPerM, null);
    const byWall = new Map<string, LineSource>();
    for (let i = 0; i < walls.strokes.length; i++) {
      const part = walls.strokes[i] as Stroke;
      const sample = walls.bands[i] as BandSample;
      const key = wallStyleName(sheet, part.layer, part.color);
      const had = byWall.get(key);
      if (had) {
        had.strokes.push(part);
        had.bands.push(sample);
      } else
        byWall.set(key, {
          key,
          strokes: [part],
          bands: [sample],
          kind: 'wall',
        });
    }
    for (const source of byWall.values())
      if (source.strokes.length >= 4) sources.push(source);
    const byKnockout = new Map<string, LineSource>();
    for (const wall of knockouts) {
      const k = knockoutLines([wall], area, null);
      if (!k.strokes.length) continue;
      const key = knockoutStyle(sheet, wall.layer, wall.color);
      const had = byKnockout.get(key);
      if (had) {
        had.strokes.push(...k.strokes);
        had.bands.push(...k.bands);
        had.fills?.push(...k.fills);
      } else
        byKnockout.set(key, {
          key,
          strokes: k.strokes,
          bands: k.bands,
          kind: 'knockout',
          fills: k.fills,
        });
    }
    for (const source of byKnockout.values()) sources.push(source);
    const solidRanked = sources
      .filter((s) => s.kind === 'solid')
      .map((s) => ({ source: s, length: lengthOf(s.strokes) }))
      .sort((a, b) => b.length - a.length)
      .slice(0, CANDIDATES);
    const wallRanked = sources
      .filter((s) => s.kind === 'wall')
      .map((s) => ({ source: s, length: lengthOf(s.strokes) }))
      .sort((a, b) => b.length - a.length)
      .slice(0, WALL_CANDIDATES);
    const knockoutRanked = sources
      .filter((s) => s.kind === 'knockout')
      .map((s) => ({ source: s, length: lengthOf(s.strokes) }))
      .sort((a, b) => b.length - a.length)
      .slice(0, KNOCKOUT_CANDIDATES);
    const ranked = [...solidRanked, ...wallRanked, ...knockoutRanked];
    const tried: Array<{
      source: LineSource;
      area: number;
      onLine: number;
    }> = [];
    for (const c of ranked) {
      if (late()) break;
      const o = outlineOf(linesOf(c.source.strokes), {
        ...options,
        maxCells: TRIAL_CELLS,
      });
      if (!o) continue;
      const frame =
        o.box.x1 - o.box.x0 >= sheet.width * FRAME_SHARE &&
        o.box.y1 - o.box.y0 >= sheet.height * FRAME_SHARE;
      tried.push({
        source: c.source,
        area: frame ? 0 : o.area,
        onLine: o.onLine,
      });
    }
    // Walls are drawn round the floor: an outline closed mostly by openings
    // is hatching or furniture, however large.
    const score = (t: { area: number; onLine: number }) =>
      t.area * t.onLine ** 4;
    tried.sort((a, b) => score(b) - score(a));
    // A floor fills some of its sheet: a cell of the title block is no floor.
    const best = tried.find(
      (t) =>
        t.onLine >= 0.6 && t.area >= sheet.width * sheet.height * SHEET_SHARE,
    );
    candidates = tried.map((t) => ({
      layer: t.source.key,
      gross_m2: t.area > 0 ? round(m2(t.area), 1) : 'frame',
      on_line: `${Math.round(t.onLine * 100)}%`,
    }));
    if (!best) {
      return recordOutput(
        {
          summary:
            'no line style or filled wall band closes a floor outline here: name the walls with --layer',
          file: name,
          scale: scaleText,
          candidates,
        },
        full,
        'drawing-axi area <file.pdf> --layer <layer> --region <x0,y0,x1,y1>',
        [
          'Run `drawing-axi layers <file.pdf> --split --by style` for the line styles, then pass the walls with --layer',
          'Run `drawing-axi render <file.pdf> --out <file.png>` to see the sheet',
        ],
      );
    }
    const joined = accompany(sheet, area, ptPerM, best.source);
    chosen = [joined.key];
    strokes = joined.strokes;
    chosenKind = joined.kind;
    if (joined.kind === 'knockout') {
      knockSamples = joined.bands;
      knockFills = joined.fills ?? [];
    } else bandSamples = joined.bands;
    withStrokes =
      joined.kind === 'solid' || joined.strokes.some((s) => s.width > 0);
  }
  const clipped = clipStrokes(strokes, area);
  const outline = outlineOf(linesOf(clipped), options);
  const what = chosen.join(' + ');
  if (!outline) {
    const drawn = clipped.some((s) => s.pts.length >= 4);
    return recordOutput(
      {
        summary: drawn
          ? `0 m²: the lines of ${what} close no floor${wholeSheet(area) ? '' : ' in this area'}`
          : `0 m²: ${what} draws no lines${wholeSheet(area) ? '' : ' in this area'}`,
        file: name,
        scale: scaleText,
      },
      full,
      'drawing-axi area <file.pdf> --layer <layer>',
      [
        'Run `drawing-axi layers <file.pdf> --split --by style` for the line styles with ink',
      ],
    );
  }
  // Spaces drawn against the building with single lines (stairs, ramps,
  // yards) are not floor, unless they are much of it: then the walls are
  // drawn as single lines, and every room would look like one.
  const attachedAll = outline.attached(
    ATTACHED_M * ptPerM,
    ATTACHED_M * ptPerM,
  );
  const attachedSum = attachedAll.reduce((sum, a) => sum + a.area, 0);
  const takeAttached = attachedSum <= outline.area * ATTACHED_SHARE;
  const attached = takeAttached ? attachedAll : [];
  const withAttached = m2(outline.area);
  const gross = m2(outline.area - (takeAttached ? attachedSum : 0));
  const floorPolygon = attached.length
    ? outline.polygonWithout(attached.map((a) => a.id as number))
    : outline.polygon;
  const frame =
    outline.box.x1 - outline.box.x0 >= sheet.width * FRAME_SHARE &&
    outline.box.y1 - outline.box.y0 >= sheet.height * FRAME_SHARE;

  // Labels in the area: stated areas, the names beside them, void words.
  const labels = sheet.labels.filter(
    (l) =>
      l.source !== 'note' &&
      !l.unreliable &&
      inArea(area, middle(l).x, middle(l).y),
  );
  const nameOf = (l: Label): Label | null => {
    const h = Math.max(1, l.y1 - l.y0);
    let best: Label | null = null;
    let bestDist = Infinity;
    for (const o of labels) {
      if (o === l || statedArea(o.text) !== null) continue;
      if (!/\p{L}/u.test(o.text) || [...o.text].length > 40) continue;
      // A name sits just above or below its area, overlapping it across.
      if (o.x1 < l.x0 - h || o.x0 > l.x1 + h) continue;
      const gap = o.y0 >= l.y1 ? o.y0 - l.y1 : l.y0 - o.y1;
      if (gap > h * 1.5 || gap < -h) continue;
      const d = Math.abs(middle(o).y - middle(l).y);
      if (d < bestDist) {
        bestDist = d;
        best = o;
      }
    }
    return best;
  };
  const markers: Marker[] = [];
  const rooms: RoomRow[] = [];
  const grossLabels: Array<{ text: string; stated: number }> = [];
  const pairedNames = new Set<Label>();
  let areaLabelsOutside = 0;
  for (const l of labels) {
    const stated = statedArea(l.text);
    if (stated === null) continue;
    const { x, y } = middle(l);
    const named = nameOf(l);
    const nameText = named?.text.trim() ?? null;
    if (namesGross(l.text) || (nameText && namesGross(nameText))) {
      grossLabels.push({ text: l.text.trim(), stated });
      continue;
    }
    if (!outline.inside(x, y)) {
      areaLabelsOutside++;
      continue;
    }
    const kind = voidKind(l.text) ?? (nameText ? voidKind(nameText) : null);
    if (kind) {
      if (named) pairedNames.add(named);
      const place = named ? middle(named) : { x, y };
      markers.push({
        kind,
        x: place.x,
        y: place.y,
        label: nameText ?? l.text.trim(),
        stated,
      });
      continue;
    }
    rooms.push({
      room: nameText,
      label: l.text.trim(),
      stated_m2: stated,
      measured_m2: null,
      x,
      y,
    });
  }
  for (const l of labels) {
    if (pairedNames.has(l) || statedArea(l.text) !== null) continue;
    const kind = voidKind(l.text);
    if (!kind) continue;
    const { x, y } = middle(l);
    if (!outline.inside(x, y)) continue;
    markers.push({ kind, x, y, label: l.text.trim(), stated: null });
  }
  // Crosses drawn in any line style, from half a metre to sixty across.
  const crosses = crossesOf(
    clipStrokes(sheet.strokes, area).map((s) => s.pts),
    0.5 * ptPerM,
    60 * ptPerM,
  );
  for (const c of crosses)
    if (outline.inside(c.x, c.y))
      markers.push({
        kind: 'cross',
        x: c.x,
        y: c.y,
        label: null,
        stated: null,
        cross: c,
      });
  for (const p of voidPoints)
    markers.push({ kind: 'named', x: p.x, y: p.y, label: null, stated: null });

  // Storey bands: spaces that run across the whole outline. A stack of them
  // along one axis is a section's or a riser diagram's storeys, cut by level
  // lines that run the whole width: no void marked in one is taken off. A
  // lone strip, such as a corridor across a plan, is not told from a void,
  // so a word in it takes nothing off either; its own cross still does.
  // --view plan reads none; --view section takes any strip for a storey.
  const strips =
    view === 'plan'
      ? []
      : outline
          .strips(STRIP_SPAN, view === 'section' ? 1 : STRIP_RATIO)
          .filter((st) => st.area <= outline.area * ROOM_SHARE);
  const along = { u: 0, v: 0 };
  for (const st of strips) along[st.axis]++;
  const stackAxis: 'u' | 'v' = along.v > along.u ? 'v' : 'u';
  const stack = along[stackAxis];
  const section = view === 'section' ? stack > 0 : stack >= MIN_STACK;
  const stripOf = new Map(strips.map((st) => [st.id, st]));
  const bandBasis = `not taken off: a storey band, a strip across the whole outline, one of ${stack} one over another as the storeys of a section are`;
  const stripBasis =
    'not taken off: the space round it is a strip across the whole outline, as a corridor or a storey of a section is, and these lines do not tell it from a void. Name it with --void to take it off';

  // Each void is the space round its mark; one space is one void.
  const reach = 0.6 * ptPerM;
  const voids: VoidRow[] = [];
  const faces = new Map<number, VoidRow>();
  const bands = new Map<number, VoidRow>();
  let smallVoids = 0;
  let namedOutside = 0;
  for (const mk of markers) {
    if (!outline.inside(mk.x, mk.y)) {
      if (mk.kind === 'named') namedOutside++;
      continue;
    }
    const face = outline.faceAt(mk.x, mk.y, mk.kind === 'cross' ? 0 : reach);
    // A space named with --void is the caller's.
    const strip =
      mk.kind !== 'named' && face !== null ? stripOf.get(face.id) : undefined;
    if (strip && section && strip.axis === stackAxis) {
      // One band, one row, as one closed space is one void.
      const had = bands.get(strip.id);
      if (had) {
        if (!had.label && mk.label) had.label = mk.label;
        if (had.stated_m2 === null && mk.stated !== null)
          had.stated_m2 = mk.stated;
        if (had.kind === 'cross' && mk.kind !== 'cross') had.kind = mk.kind;
        continue;
      }
      const row: VoidRow = {
        kind: mk.kind,
        area_m2: null,
        basis: bandBasis,
        label: mk.label,
        x: Math.round(mk.x),
        y: Math.round(mk.y),
        stated_m2: mk.stated,
        polygon: null,
      };
      bands.set(strip.id, row);
      voids.push(row);
      continue;
    }
    // A space that also holds a room's stated area is that room's: the lines
    // round the void's mark do not close the void itself.
    const roomsSpace =
      mk.kind !== 'named' &&
      face !== null &&
      rooms.some((r) => outline.faceAt(r.x, r.y, reach)?.id === face.id);
    // A lone strip is not told from a void by a word in it; a cross whose
    // corners fit it marks it.
    const lone = strip !== undefined && mk.kind !== 'cross' && !roomsSpace;
    const enclosed =
      face !== null &&
      face.area <= outline.area * ROOM_SHARE &&
      !roomsSpace &&
      !lone
        ? face
        : null;
    let areaM2: number | null = null;
    let basis = roomsSpace
      ? "not closed by these lines: the space round it holds a room's stated area"
      : lone
        ? stripBasis
        : 'not closed by these lines';
    let polygon: number[] | null = null;
    if (enclosed) {
      const measured = m2(enclosed.area);
      // A cross whose space is far larger than its own corners marks less.
      if (
        mk.cross &&
        (measured > m2(mk.cross.area) * 1.5 ||
          measured < m2(mk.cross.area) * 0.5)
      ) {
        areaM2 = m2(mk.cross.area);
        basis = 'corners of the cross';
        polygon = mk.cross.corners;
      } else {
        const had = faces.get(enclosed.id);
        if (had) {
          if (!had.label && mk.label) had.label = mk.label;
          if (had.stated_m2 === null && mk.stated !== null)
            had.stated_m2 = mk.stated;
          if (had.kind === 'cross' && mk.kind !== 'cross') had.kind = mk.kind;
          continue;
        }
        areaM2 = measured;
        basis = 'closed by the lines';
        polygon = enclosed.polygon();
        // A space far from the area its label states is part of the void,
        // or more than it: the label is the better figure.
        if (
          mk.stated !== null &&
          Math.abs(measured - mk.stated) > mk.stated * STATED_SHARE
        ) {
          areaM2 = mk.stated;
          basis = `stated on the sheet; the lines close ${round(measured, 2)} m² round it`;
        }
      }
    } else if (mk.cross) {
      areaM2 = m2(mk.cross.area);
      basis = 'corners of the cross';
      polygon = mk.cross.corners;
    } else if (mk.stated !== null) {
      areaM2 = mk.stated;
      basis = 'stated on the sheet';
    }
    if (areaM2 !== null && areaM2 < minVoid) {
      smallVoids++;
      continue;
    }
    const row: VoidRow = {
      kind: mk.kind,
      area_m2: areaM2 === null ? null : round(areaM2, 2),
      basis,
      label: mk.label,
      x: Math.round(mk.x),
      y: Math.round(mk.y),
      stated_m2: mk.stated,
      polygon,
    };
    if (enclosed && basis === 'closed by the lines')
      faces.set(enclosed.id, row);
    voids.push(row);
  }
  voids.sort((a, b) => (b.area_m2 ?? -1) - (a.area_m2 ?? -1));
  const voidTotal = voids.reduce((sum, v) => sum + (v.area_m2 ?? 0), 0);
  const net = gross - voidTotal;

  // Walls read by both their faces close each room apart from the floor's
  // outer face, so one room may be most of the floor: only a space as large
  // as the floor less half its walls is the floor itself. Single lines close
  // no such ring, and a space over half the floor is the floor.
  const wallSamples = [...bandSamples, ...knockSamples];
  const edgesOnly = wallSamples.length > 0 && !withStrokes;
  const roomLimit = edgesOnly
    ? outline.area -
      (outline.perimeter *
        wallSamples.reduce((min, b) => Math.min(min, b.width), Infinity)) /
        2
    : outline.area * ROOM_SHARE;
  // Rooms: each stated area beside the space it sits in.
  let matched = 0;
  const ratios: number[] = [];
  for (const r of rooms) {
    const face = outline.faceAt(r.x, r.y, reach);
    if (!face || face.area > roomLimit) continue;
    const measured = m2(face.area);
    r.measured_m2 = round(measured, 2);
    ratios.push(measured / r.stated_m2);
    if (
      Math.abs(measured - r.stated_m2) <=
      Math.max(MATCH_M2, r.stated_m2 * MATCH_SHARE)
    )
      matched++;
  }
  // Spaces: every room a name sits in, measured whether or not the sheet
  // writes its area. Walls drawn as filled bands of one thickness also give
  // each room to the wall centre lines: its outline moved out by half a wall.
  const halfWall = edgesOnly ? uniformThickness(wallSamples) / 2 : null;
  const spaceOf = new Map<number, { face: Face; names: Label[] }>();
  for (const l of labels) {
    if (statedArea(l.text) !== null || !isRoomName(l.text)) continue;
    const { x, y } = middle(l);
    if (!outline.inside(x, y)) continue;
    const face = outline.faceAt(x, y, 0);
    if (!face || face.area > roomLimit || faces.has(face.id)) continue;
    const had = spaceOf.get(face.id);
    if (had) had.names.push(l);
    else spaceOf.set(face.id, { face, names: [l] });
  }
  const spaces: SpaceRow[] = [...spaceOf.values()].map(({ face, names }) => {
    const ring = face.polygon();
    // The room's name is its largest label; smaller ones are pipe or
    // fitting notes written inside it.
    const name = names.reduce((a, b) =>
      b.y1 - b.y0 > a.y1 - a.y0 + 0.5 ? b : a,
    );
    const centre =
      halfWall !== null && halfWall > 0
        ? offsetArea(ring, halfWall, face.area)
        : null;
    return {
      room: name.text.trim(),
      area_m2: round(m2(face.area), 2),
      centre_m2: centre === null ? null : round(m2(centre), 2),
      x: Math.round(middle(name).x),
      y: Math.round(middle(name).y),
      polygon: ring,
    };
  });
  spaces.sort((a, b) => a.y - b.y || a.x - b.x);
  const statedSum = rooms.reduce((sum, r) => sum + r.stated_m2, 0);
  // When most rooms read one factor off their labels, the scale is off by
  // its square root.
  let implied: string | null = null;
  if (ratios.length >= 3 && matched < ratios.length / 2) {
    const sorted = [...ratios].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] as number;
    const near = sorted.filter(
      (r) => Math.abs(r - median) <= median * MATCH_SHARE,
    ).length;
    if (near >= 3 && near >= ratios.length / 2 && Math.abs(median - 1) > 0.05)
      implied = `${near} rooms measure ${round(median, 2)} times the area their labels state: the scale may be 1:${Math.round(scale.ratio / Math.sqrt(median))}, not 1:${round(scale.ratio, 2)}. Check it with \`drawing-axi scale <file.pdf>\`, or pass --scale`;
  }
  const roomsText = rooms.length
    ? `${plural(rooms.length, 'area label')} inside the outline state ${round(statedSum, 1)} m², ${Math.round((statedSum / gross) * 100)}% of the gross area; ${
        ratios.length
          ? `${matched} of ${plural(ratios.length, 'room')} found closed by the lines match their label within ${MATCH_SHARE * 100}%${matched >= 3 ? ', which confirms the scale' : ''}`
          : 'none sits in a room closed by these lines, so none checks the scale'
      }`
    : null;
  const grossText = grossLabels.length
    ? grossLabels
        .slice(0, 3)
        .map(
          (g) =>
            `"${g.text}" states ${g.stated} m²; the measured gross is ${round(((gross - g.stated) / g.stated) * 100, 1)}% ${gross >= g.stated ? 'more' : 'less'}`,
        )
        .join('; ')
    : null;

  // Notches: what closing the outline across its mouths would add.
  const pockets = outline.pockets(
    Math.max(minVoid, gross * POCKET_SHARE) * ptPerM * ptPerM,
    attached.map((a) => a.id as number),
  );
  const recesses = pockets.slice(0, 5).map((p) => ({
    area_m2: round(m2(p.area), 1),
    with_m2: round(gross + m2(p.area), 1),
    at: at(p.x, p.y),
  }));

  // What was left out.
  let outsideLength = 0;
  for (const s of clipped)
    for (let i = 0; i + 3 < s.pts.length; i += 2) {
      const ax = s.pts[i] as number;
      const ay = s.pts[i + 1] as number;
      const bx = s.pts[i + 2] as number;
      const by = s.pts[i + 3] as number;
      if (!outline.inside((ax + bx) / 2, (ay + by) / 2))
        outsideLength += Math.hypot(bx - ax, by - ay);
    }
  const others = outline.others.filter((o) => m2(o.area) >= 0.05);
  const left: string[] = [];
  if (attached.length)
    left.push(
      `${plural(attached.length, 'space')} drawn against the outside with single lines, such as stairs, ramps or yards, ${round(m2(attachedSum), 1)} m²: with ${attached.length === 1 ? 'it' : 'them'} the outline closes ${round(withAttached, 1)} m²`,
    );
  if (others.length) {
    const big = others[0] as { area: number; x: number; y: number };
    left.push(
      `${plural(others.length, 'other closed shape')} of these lines, ${round(m2(others.reduce((s, o) => s + o.area, 0)), 1)} m² in all, the largest ${round(m2(big.area), 1)} m² at ${at(big.x, big.y)}`,
    );
  }
  if (outsideLength / ptPerM >= 1)
    left.push(
      `${round(outsideLength / ptPerM, 1)} m of these lines outside the outline`,
    );
  if (pockets.length)
    left.push(
      `${plural(pockets.length, 'notch', 'notches')} open to the outside (recesses)`,
    );
  if (smallVoids)
    left.push(
      `${plural(smallVoids, 'marked void')} under ${minVoid} m², left in the net area`,
    );
  if (areaLabelsOutside)
    left.push(`${plural(areaLabelsOutside, 'area label')} outside the outline`);
  if (namedOutside)
    left.push(`${plural(namedOutside, '--void point')} outside the outline`);
  if (!wholeSheet(area))
    left.push(
      `ink outside ${area.region ? `the region ${boxText(area.region)}` : 'the sheet'}${area.exclude.length ? ` and in ${plural(area.exclude.length, 'excluded box', 'excluded boxes')}` : ''}`,
    );

  const widest = outline.openings[0];
  const wallKinds: string[] = [];
  const wallEdges: string[] = [];
  if (withStrokes) {
    wallKinds.push('stroked lines');
    wallEdges.push('the stroked lines');
  }
  if (bandSamples.length) {
    wallKinds.push('filled bands');
    wallEdges.push('the band edges');
  }
  if (knockSamples.length) {
    wallKinds.push(
      'knock-out walls (a filled shape with a pale one drawn over its inside)',
    );
    wallEdges.push('the edges of the knock-out fills');
  }
  const walls = wallSamples.length
    ? `${joinAnd(wallKinds)} ${thicknessText(wallSamples, ptPerM)} thick; room outlines follow ${joinAnd(wallEdges)}`
    : null;
  const measured = walls
    ? `measured to ${joinAnd(wallEdges)}`
    : 'measured to the middle of its outer lines';
  const chosenAs =
    chosenKind === 'wall'
      ? 'chosen as the filled wall band'
      : chosenKind === 'knockout'
        ? 'chosen as the knock-out wall, a filled shape with a pale one drawn over its inside,'
        : 'chosen as the solid line style';
  const how = `${auto ? `${chosenAs} that closes the largest outline along drawn lines: ` : ''}the largest shape closed by ${what}, ${measured}; ${outline.openings.length ? `${plural(outline.openings.length, 'opening')} up to ${openingM} m closed${widest ? `, the widest ${round(widest.width / ptPerM, 2)} m at ${at(widest.x, widest.y)}` : ''}` : 'no opening closed'}; ${Math.round(outline.onLine * 100)}% of its ${round(outline.perimeter / ptPerM, 1)} m runs on a drawn line`;
  const precision = round(
    ((outline.perimeter / ptPerM) * outline.cell) / ptPerM / 2,
    1,
  );
  const warnings: string[] = [];
  if (frame)
    warnings.push(
      'The outline is as large as the sheet: it is the frame or the title block, not a floor. Pass --region round the building',
    );
  if (!takeAttached)
    warnings.push(
      `${plural(attachedAll.length, 'space')} of ${round(m2(attachedSum), 1)} m² meet the outside across a single line. That is too much of the floor to be stairs or yards, so the walls may be drawn as single lines; they are left in the gross area`,
    );
  if (outline.onLine < 0.6)
    warnings.push(
      `Only ${Math.round(outline.onLine * 100)}% of the outline runs on a drawn line: openings close most of it. Check the picture with --out, or name the walls with --layer`,
    );
  if (implied) warnings.push(implied);
  if (section && view === 'auto')
    warnings.push(
      `The outline is cut into ${stack} strips that each run across the whole outline, one over another, as the storeys of a section or a riser diagram do: a section has no floor area, so no void marked in them is taken off. If this is a floor plan, pass --view plan`,
    );

  // The picture: the lines in grey, the outline in red, voids in blue and
  // notches in orange.
  let wrote: string | null = null;
  if (out) {
    const ring = (pts: number[], color: number, width: number): Stroke => ({
      layer: -1,
      color,
      width,
      dash: '',
      pts: [...pts, pts[0] as number, pts[1] as number],
    });
    const pad = Math.max(20, openingM * ptPerM);
    const box = {
      x0: Math.max(0, outline.box.x0 - pad),
      y0: Math.max(0, outline.box.y0 - pad),
      x1: Math.min(sheet.width, outline.box.x1 + pad),
      y1: Math.min(sheet.height, outline.box.y1 + pad),
    };
    const bold = Math.max(1.5, (box.x1 - box.x0) / 600);
    const overlay: Stroke[] = [
      ...clipped.map((s) => ({ ...s, color: 0x9a9a9a })),
      ...pockets.map((p) => ring(p.polygon, 0xff8c00, bold * 0.7)),
      ...attached.map((p) => ring(p.polygon, 0x9a00c8, bold * 0.7)),
      ...voids
        .filter((v) => v.polygon && v.polygon.length >= 6)
        .map((v) => ring(v.polygon as number[], 0x1f5fff, bold * 0.8)),
      ring(floorPolygon, 0xe00000, bold),
    ];
    // Knock-out walls show as drawn, under the lines and the outline.
    const shownFills = [...new Set(knockFills)]
      .sort((a, b) => a - b)
      .map((i) => sheet.fills[i] as Fill);
    let picture: ReturnType<typeof renderSvg>;
    try {
      picture = renderSvg(overlay, [], {
        ...box,
        fills: shownFills,
        width: 1600,
        ...(png ? { maxSide: MAX_PNG_SIDE } : {}),
        labels: false,
        grid: true,
      });
    } catch (error) {
      if (error instanceof PictureTooLarge)
        throw new AxiError(
          'too_large',
          'The outline is too much to draw in one picture. Pass a smaller --region.',
        );
      throw error;
    }
    const image = png
      ? renderPng(
          picture.svg,
          true,
          (deadline ?? Infinity) - input.io.now().getTime(),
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
    wrote = out;
  }

  const sheetPolygon = (pts: number[]) => {
    const out: Array<[number, number]> = [];
    for (let k = 0; k + 1 < pts.length; k += 2)
      out.push([round(pts[k] as number, 1), round(pts[k + 1] as number, 1)]);
    return out;
  };
  const saved = save(input.io, str(input.values, 'save'), {
    file: name,
    page: sheet.page,
    scale: {
      ratio: scale.ratio,
      pt_per_m: round(ptPerM, 3),
      basis: scale.basis,
      text: scaleText,
    },
    settings: {
      opening_m: openingM,
      min_void_m2: minVoid,
      view,
      cell_pt: round(outline.cell, 3),
      turn_deg: round(outline.turn, 2),
      region: area.region,
      exclude: area.exclude,
    },
    lines: chosen,
    outline: {
      how,
      polygon: sheetPolygon(floorPolygon),
      perimeter_m: round(outline.perimeter / ptPerM, 2),
      on_line: round(outline.onLine, 3),
      openings: outline.openings.map((o) => ({
        width_m: round(o.width / ptPerM, 2),
        x: round(o.x, 1),
        y: round(o.y, 1),
      })),
    },
    gross_m2: round(gross, 2),
    net_m2: round(net, 2),
    ...(walls ? { walls } : {}),
    outline_m2: round(withAttached, 2),
    attached: attached.map((p) => ({
      area_m2: round(m2(p.area), 2),
      x: round(p.x, 1),
      y: round(p.y, 1),
      polygon: sheetPolygon(p.polygon),
    })),
    precision_m2: precision,
    voids: voids.map((v) => ({
      ...v,
      polygon: v.polygon ? sheetPolygon(v.polygon) : null,
    })),
    rooms: rooms,
    spaces: spaces.map((r) => ({ ...r, polygon: sheetPolygon(r.polygon) })),
    rooms_stated_m2: round(statedSum, 2),
    rooms_matched: matched,
    stated_gross: grossLabels,
    recesses: pockets.map((p) => ({
      area_m2: round(m2(p.area), 2),
      with_m2: round(gross + m2(p.area), 2),
      x: round(p.x, 1),
      y: round(p.y, 1),
      polygon: sheetPolygon(p.polygon),
    })),
    others: others.map((o) => ({
      area_m2: round(m2(o.area), 2),
      x: round(o.x, 1),
      y: round(o.y, 1),
    })),
    left_out: left,
    warnings,
    ...(auto ? { candidates } : {}),
  });

  const voidRows = voids.slice(0, full ? voids.length : limit).map((v) => ({
    kind: v.kind,
    area_m2: v.area_m2 ?? 'unknown',
    basis: v.basis,
    at: at(v.x, v.y),
    label: v.label ?? '-',
  }));
  const roomRows = rooms
    .slice()
    .sort((a, b) => b.stated_m2 - a.stated_m2)
    .slice(0, full ? rooms.length : limit)
    .map((r) => ({
      room: r.room ?? '-',
      stated_m2: r.stated_m2,
      measured_m2: r.measured_m2 ?? 'open',
      at: at(r.x, r.y),
    }));
  const spaceRows = spaces.slice(0, full ? spaces.length : limit).map((r) => ({
    room: r.room,
    area_m2: r.area_m2,
    centre_m2: r.centre_m2 ?? '-',
    at: at(r.x, r.y),
  }));
  // Voids with no area are listed, not taken off: the summary says so.
  const taken = voids.filter((v) => v.area_m2 !== null).length;
  const notTaken = voids.length - taken;
  const summary = `gross ${round(gross, 1)} m²${voids.length ? `, net ${round(net, 1)} m²${taken ? ` after ${plural(taken, 'void')}` : ''}` : ', no voids marked'}${notTaken ? `; ${plural(notTaken, 'marked void')} not taken off, basis says why` : ''}${recesses.length ? `; ${plural(recesses.length, 'recess', 'recesses')} left out` : ''}`;
  const doc: Row = {
    summary,
    file: name,
    scale: scaleText,
    outline: how,
    gross_m2: round(gross, 1),
    net_m2: round(net, 1),
    walls,
    precision: `about ±${precision} m², from cells of ${round(outline.cell, 2)} pt`,
    warnings: warnings.length ? warnings : null,
    stated_gross: grossText,
    rooms: roomsText,
    voids: voidRows.length ? voidRows : null,
    voids_more:
      voids.length > voidRows.length
        ? `${voids.length - voidRows.length} more, use --limit or --save`
        : null,
    recesses: recesses.length ? recesses : null,
    room_labels: roomRows.length ? roomRows : null,
    spaces: spaceRows.length ? spaceRows : null,
    spaces_total: spaces.length
      ? `${plural(spaces.length, 'named room')}: ${round(
          spaces.reduce((t, r) => t + r.area_m2, 0),
          1,
        )} m² inside the walls${
          spaces.every((r) => r.centre_m2 !== null)
            ? `, ${round(
                spaces.reduce((t, r) => t + (r.centre_m2 ?? 0), 0),
                1,
              )} m² to the wall centre lines`
            : ''
        }`
      : null,
    left_out: left.length ? left : null,
    candidates: auto ? candidates : null,
    picture: wrote,
    saved,
  };
  const help: string[] = [];
  if (!out)
    help.push(
      `Run \`drawing-axi area <file.pdf> ${auto ? `--layer '${what}' ` : '--layer <layer> '}--out <file.png>\` to see the outline over the lines`,
    );
  if (recesses.length)
    help.push(
      'Run `drawing-axi area <file.pdf> --layer <layer> --void <x,y>` to take off a space the sheet does not mark as a void',
    );
  else
    help.push(
      'Run `drawing-axi area <file.pdf> --layer <layer> --region <x0,y0,x1,y1>` to measure one building of several',
    );
  if (outline.onLine < 0.8 || outline.openings.length > 20)
    help.push(
      'Run `drawing-axi area <file.pdf> --layer <layer> --opening <m>` with a smaller width if the outline crosses a gap it should not',
    );
  return recordOutput(
    doc,
    full,
    'drawing-axi area <file.pdf> --layer <layer> --region <x0,y0,x1,y1> --save <file.json>',
    help,
  );
}
