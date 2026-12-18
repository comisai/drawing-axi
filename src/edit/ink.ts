// Ink in the sheet's own pictures. Some exports draw a whole system, such as
// every water pipe, as pictures: tiles of coloured pixels under or over the
// drawing's lines. `erase_ink` clears one colour inside a region: each of its
// pixels takes the paper beside it. The picture is written again without
// loss, so every other pixel keeps the colour it was read with.

import { DeadlinePassed, MAX_PICTURES } from '../drawing/extract.ts';
import type { Picture, Sheet } from '../drawing/model.ts';
import {
  type Colours,
  coloursOf,
  filtersOf,
  readSamples,
} from '../drawing/pictures.ts';
import { renderPixels } from '../drawing/png.ts';
import type { PdfDocument } from '../pdf/document.ts';
import { UnsupportedFilter } from '../pdf/filters.ts';
import {
  type Dict,
  Name,
  type Obj,
  PdfSyntaxError,
  Ref,
  Stream,
} from '../pdf/objects.ts';
import { NewStream } from '../pdf/write.ts';
import type { Op, Pt, Region } from './ops.ts';
import { boundsOf, inRegion } from './select.ts';

/** The pictures one operation reads may hold this many pixels together. */
export const MAX_INK_PIXELS = 120_000_000;

/** A pixel less opaque than this is not ink of its own, only an edge. */
const SOLID = 64;

/** A pixel this share of the ink's strength is ink of its own. */
const CORE = 0.6;

/** Less than this share is paper, or the noise a JPEG leaves around ink. */
const FAINT = 0.06;

/** A darker shade of the ink, as on a pipe drawn round, keeps this much colour. */
const SHADE = 0.25;

/** A pixel with every channel under this is a dark outline, not paper. */
const DARK = 130;

/** The soft edge of a line is cleared with it, this many pixels out. */
const EDGE = 2;

/** A pixel with every channel this light is paper, not ink. */
const PAPER = 200;

/** The widest ink whose shades are followed and whose crossings are closed, in pixels. */
const MAX_CROSSED = 64;

/** How many pixels are read between two looks at the time left. */
const TICK = 1 << 16;

/** Ink on both sides of a cleared line is one line when this close in colour. */
const SAME = 60;

/** A picture's pixels, one after another from the first row. */
export interface Pixels {
  width: number;
  height: number;
  /** Red, green and blue of each pixel. */
  rgb: Uint8Array;
}

/** How opaque a picture's pixels are: 0 is see-through, 255 is solid. */
export interface Alpha {
  width: number;
  height: number;
  values: Uint8Array;
}

const whole = (doc: PdfDocument, dict: Dict, ...keys: string[]): number => {
  for (const key of keys) {
    const v = doc.resolve(dict.get(key) ?? null);
    if (typeof v === 'number' && Number.isInteger(v)) return v;
  }
  return 0;
};

/** The image object a picture draws, or null when the number names none. */
function imageOf(doc: PdfDocument, object: number): Stream | null {
  const stream = doc.resolve(new Ref(object, 0));
  return stream instanceof Stream ? stream : null;
}

const isJpeg = (filters: readonly string[]): boolean =>
  filters.length === 1 && (filters[0] === 'DCTDecode' || filters[0] === 'DCT');

/**
 * Whether a picture's samples mean what they say: 8 bits or fewer, with no
 * `Decode` of its own and no predictor this reader leaves undone. Only such a
 * picture is written again with every other pixel unchanged.
 */
function plain(doc: PdfDocument, dict: Dict, space: Colours): boolean {
  const bits = whole(doc, dict, 'BitsPerComponent', 'BPC');
  if (![1, 2, 4, 8].includes(bits)) return false;
  const top = space.kind === 'palette' ? 2 ** bits - 1 : 1;
  const decode = doc.numbers(dict.get('Decode') ?? dict.get('D'));
  if (decode.some((v, i) => v !== (i % 2 ? top : 0))) return false;
  const parms = doc.resolve(dict.get('DecodeParms') ?? dict.get('DP') ?? null);
  return (Array.isArray(parms) ? parms : [parms]).every((entry) => {
    const own = doc.dict(entry);
    return !own || whole(doc, own, 'Predictor') !== 2 || bits === 8;
  });
}

/** Whether every sample of a palette picture names a colour of its table. */
function known(
  doc: PdfDocument,
  stream: Stream,
  space: Colours,
  width: number,
  height: number,
): boolean {
  if (space.kind !== 'palette') return true;
  const bits = whole(doc, stream.dict, 'BitsPerComponent', 'BPC');
  const colours = Math.floor(space.table.length / 3);
  if (colours >= 2 ** bits) return true;
  const data = doc.streamBytes(stream);
  const stride = Math.ceil((width * bits) / 8);
  for (let r = 0; r < height; r++)
    for (let c = 0; c < width; c++) {
      const byte = data[r * stride + ((c * bits) >> 3)] as number;
      const index = (byte >> (8 - bits - ((c * bits) & 7))) & (2 ** bits - 1);
      if (index >= colours) return false;
    }
  return true;
}

/** A picture's pixels, or null for a format this reader does not decode. */
export function pixelsOf(
  doc: PdfDocument,
  stream: Stream,
  remainingMs: number,
): Pixels | null {
  const { dict } = stream;
  const width = whole(doc, dict, 'Width', 'W');
  const height = whole(doc, dict, 'Height', 'H');
  if (width <= 0 || height <= 0 || width * height > MAX_INK_PIXELS) return null;
  if (doc.resolve(dict.get('ImageMask') ?? dict.get('IM') ?? null) === true)
    return null;
  const space = coloursOf(
    doc,
    dict.get('ColorSpace') ?? dict.get('CS') ?? null,
  );
  if (!space || !plain(doc, dict, space)) return null;
  try {
    if (isJpeg(filtersOf(doc, dict))) {
      if (space.kind !== 'grey' && space.kind !== 'rgb') return null;
      const href = `data:image/jpeg;base64,${Buffer.from(doc.rawStream(stream)).toString('base64')}`;
      const rgba = renderPixels(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image width="${width}" height="${height}" preserveAspectRatio="none" image-rendering="optimizeSpeed" href="${href}"/></svg>`,
        width,
        height,
        remainingMs,
      );
      if (!rgba) return null;
      const rgb = new Uint8Array(width * height * 3);
      for (let i = 0, o = 0; o < rgb.length; i += 4, o += 3) {
        rgb[o] = rgba[i] as number;
        rgb[o + 1] = rgba[i + 1] as number;
        rgb[o + 2] = rgba[i + 2] as number;
      }
      return { width, height, rgb };
    }
    if (!known(doc, stream, space, width, height)) return null;
    const rgb = readSamples(doc, stream, space, width, height);
    return rgb && { width, height, rgb };
  } catch (error) {
    if (error instanceof UnsupportedFilter) return null;
    if (error instanceof PdfSyntaxError) return null;
    throw error;
  }
}

/**
 * How opaque a picture is drawn: its soft mask, or solid when it has none.
 * Null when another kind of mask cuts it, or when its mask does not give each
 * pixel a value of its own, so that clearing one pixel would change another.
 */
export function alphaOf(
  doc: PdfDocument,
  stream: Stream,
  remainingMs: number,
): Uint8Array | null {
  const { dict } = stream;
  const width = whole(doc, dict, 'Width', 'W');
  const height = whole(doc, dict, 'Height', 'H');
  const soft = doc.resolve(dict.get('SMask') ?? null);
  if (!(soft instanceof Stream)) {
    if (doc.resolve(dict.get('Mask') ?? null) !== null) return null;
    return new Uint8Array(width * height).fill(255);
  }
  // Under a matte the colours are already mixed with another one.
  if (soft.dict.get('Matte') !== undefined) return null;
  if (
    whole(doc, soft.dict, 'Width', 'W') !== width ||
    whole(doc, soft.dict, 'Height', 'H') !== height
  )
    return null;
  const mask = pixelsOf(doc, soft, remainingMs);
  if (!mask) return null;
  const values = new Uint8Array(width * height);
  for (let i = 0; i < values.length; i++) values[i] = mask.rgb[i * 3] as number;
  return values;
}

/** A picture this edit changes, and what it reads as afterwards. */
export interface InkChange {
  object: number;
  stream: Stream;
  pixels: Pixels;
  /** How opaque each pixel is drawn. */
  alpha: Uint8Array;
  /** Whether that is another soft mask than the one it has. */
  masked: boolean;
}

/**
 * What to add when an operation found no line to change at a place a picture
 * covers: the line the caller sees there may be pixels.
 */
export function pictureHint(sheet: Sheet, op: Op | undefined): string {
  if (!op) return '';
  const places: Pt[] = [];
  if (op.op === 'delete_markup') {
    const [x0, y0, x1, y1] = boundsOf(op.region);
    places.push([(x0 + x1) / 2, (y0 + y1) / 2]);
  } else if (
    op.op === 'delete_run' ||
    op.op === 'reroute' ||
    op.op === 'restyle_run'
  )
    for (const at of ['at', 'from', 'to'] as const) {
      const place = (op as Partial<Record<typeof at, Pt>>)[at];
      if (place) places.push(place);
    }
  const pictured = places.some(([x, y]) =>
    sheet.pictures.some(
      (p) => x >= p.x0 && x <= p.x1 && y >= p.y0 && y <= p.y1,
    ),
  );
  return pictured
    ? ' A picture is drawn there, so the line may be pixels: erase_ink clears one colour from the pictures in a region.'
    : '';
}

/** What one `erase_ink` took. */
export interface Erased {
  pictures: number;
  pixels: number;
  /** The pieces of ink, as boxes on the sheet, the largest first. */
  pieces: Array<[number, number, number, number]>;
  /** How wide the ink is drawn, in sheet points. */
  width: number;
  /** Where the ink goes on past the region. */
  cuts: Pt[];
  /** Pictures in the region this reader could not read. */
  unread: number;
  /** The colours the pictures hold there, the commonest first. */
  seen: number[];
}

/** Pictures read once for the whole edit. */
export class PictureInk {
  readonly changes = new Map<number, InkChange>();
  private readonly pixels = new Map<number, Pixels | null>();
  private readonly doc: PdfDocument;
  private readonly sheet: Sheet;
  private readonly remaining: () => number;

  constructor(doc: PdfDocument, sheet: Sheet, remaining: () => number) {
    this.doc = doc;
    this.sheet = sheet;
    this.remaining = remaining;
  }

  /**
   * The pictures an operation on this region reads, and the pixels they hold
   * together.
   */
  inside(region: Region): { pictures: Picture[]; pixels: number } {
    const [x0, y0, x1, y1] = boundsOf(region);
    const pictures = this.sheet.pictures.filter(
      (p) => p.x1 > x0 && p.x0 < x1 && p.y1 > y0 && p.y0 < y1,
    );
    let pixels = 0;
    for (const object of new Set(pictures.map((p) => p.object))) {
      const stream = object === undefined ? null : imageOf(this.doc, object);
      if (stream)
        pixels +=
          whole(this.doc, stream.dict, 'Width', 'W') *
          whole(this.doc, stream.dict, 'Height', 'H');
    }
    return { pictures, pixels };
  }

  /**
   * Clear the ink of one colour inside `region`. `shared` says
   * whether a picture is drawn in another place too.
   */
  erase(
    region: Region,
    color: number,
    within: number,
    shared: (object: number) => boolean,
    refuse: (why: string) => Error,
  ): Erased {
    const out: Erased = {
      pictures: 0,
      pixels: 0,
      pieces: [],
      width: 0,
      cuts: [],
      unread: 0,
      seen: [],
    };
    const tick = () => {
      if (this.remaining() <= 0) throw new DeadlinePassed();
    };
    if (this.sheet.pictures.length >= MAX_PICTURES)
      throw refuse(
        `the sheet draws ${MAX_PICTURES} pictures or more, and not all of them were read.`,
      );
    const tally = new Map<number, number>();
    const runs: number[] = [];
    const taken = new Set<number>();
    for (const picture of this.inside(region).pictures) {
      const { object, matrix } = picture;
      const stream = object === undefined ? null : imageOf(this.doc, object);
      if (object === undefined || !stream || matrix?.length !== 6) {
        out.unread++;
        continue;
      }
      const was = this.changes.get(object);
      let pixels = was?.pixels ?? this.pixels.get(object);
      if (pixels === undefined) {
        pixels = colourful(this.doc, stream)
          ? pixelsOf(this.doc, stream, this.remaining())
          : null;
        this.pixels.set(object, pixels);
      }
      const alpha =
        was?.alpha ?? (pixels && alphaOf(this.doc, stream, this.remaining()));
      if (!pixels || !alpha) {
        out.unread++;
        continue;
      }
      const found = findInk(
        pixels,
        alpha,
        matrix,
        region,
        color,
        within,
        tally,
        tick,
      );
      if (!found.count) continue;
      if (taken.has(object) || shared(object))
        throw refuse(
          'the picture that holds this ink is drawn in more than one place, so clearing it here would clear it everywhere.',
        );
      taken.add(object);
      const next = cleared(pixels, alpha, found.marked, found, tick);
      this.changes.set(object, {
        object,
        stream,
        pixels: next.pixels,
        alpha: next.alpha,
        masked: next.masked || was?.masked === true,
      });
      out.pictures++;
      out.pixels += found.count;
      // Copied one by one: a picture can hold more pieces than a call takes.
      for (const piece of found.pieces) out.pieces.push(piece);
      for (const cut of found.cuts) out.cuts.push(cut);
      for (const run of found.runs) runs.push(run);
    }
    out.pieces = joined(out.pieces);
    out.width = median(runs);
    out.cuts = clustered(out.cuts, Math.max(3, out.width * 2));
    out.seen = [...tally.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([c]) => c);
    return out;
  }
}

const median = (values: number[]): number => {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  return values[values.length >> 1] as number;
};

/**
 * Whether a picture can hold coloured ink and be written again as it is: a
 * grey one has none, and print inks would be written as other colours.
 */
function colourful(doc: PdfDocument, stream: Stream): boolean {
  const { dict } = stream;
  const space = coloursOf(
    doc,
    dict.get('ColorSpace') ?? dict.get('CS') ?? null,
  );
  return (
    space?.kind === 'rgb' || (space?.kind === 'palette' && space.base === 'rgb')
  );
}

/** Whether a pixel has a colour of its own, not a grey. */
function coloured(rgb: Uint8Array, i: number): boolean {
  const r = rgb[i * 3] as number;
  const g = rgb[i * 3 + 1] as number;
  const b = rgb[i * 3 + 2] as number;
  return Math.max(r, g, b) - Math.min(r, g, b) > 60;
}

/**
 * The picture with its marked pixels cleared. Each takes the paper nearest
 * to it, or, where the ink crossed a line of another colour, that line.
 */
function cleared(
  pixels: Pixels,
  alpha: Uint8Array,
  marked: Uint8Array,
  { across, inside, own }: Around,
  tick: () => void,
): { pixels: Pixels; alpha: Uint8Array; masked: boolean } {
  const { width, height } = pixels;
  const rgb = Uint8Array.from(pixels.rgb);
  const opaque = Uint8Array.from(alpha);
  const paper = (i: number): boolean =>
    (alpha[i] as number) < SOLID
      ? (alpha[i] as number) < 8 || !coloured(pixels.rgb, i)
      : Math.min(
          pixels.rgb[i * 3] as number,
          pixels.rgb[i * 3 + 1] as number,
          pixels.rgb[i * 3 + 2] as number,
        ) >= PAPER;
  const copy = (from: number, to: number) => {
    for (let k = 0; k < 3; k++) rgb[to * 3 + k] = rgb[from * 3 + k] as number;
    opaque[to] = opaque[from] as number;
  };
  /** The pixel `by` across and `down` from `i`, or -1 off the picture. */
  const step = (i: number, by: number, down: number): number => {
    const col = (i % width) + by;
    const j = i + by + down * width;
    return col < 0 || col >= width || j < 0 || j >= marked.length ? -1 : j;
  };
  /** Paper beside a line in a JPEG is tinted by it: take the mean of a few pixels. */
  const smooth = (i: number, j: number): void => {
    const total = [0, 0, 0];
    let n = 0;
    for (let k = j; n < 8; k += j - i) {
      const across = Math.abs((k % width) - (i % width));
      if (k < 0 || k >= marked.length || across > 8) break;
      if (marked[k] || !paper(k) || apart(j, k) > SAME / 2) break;
      for (const c of [0, 1, 2])
        total[c] = (total[c] as number) + (pixels.rgb[k * 3 + c] as number);
      n++;
    }
    if (n)
      for (const c of [0, 1, 2])
        rgb[i * 3 + c] = Math.round((total[c] as number) / n);
  };
  const apart = (p: number, q: number): number =>
    Math.max(
      ...[0, 1, 2].map((k) =>
        Math.abs(
          (pixels.rgb[p * 3 + k] as number) - (pixels.rgb[q * 3 + k] as number),
        ),
      ),
    );
  const sides: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];
  // The nearest pixel that stays, from each marked one. Paper comes first:
  // ink beside the line must not run into its place.
  const filled = new Uint8Array(marked.length);
  for (const pass of [true, false]) {
    let front: number[] = [];
    for (let i = 0; i < marked.length; i++) {
      if (i % TICK === 0) tick();
      if (!marked[i] || filled[i]) continue;
      for (const [by, down] of sides.slice(0, 2)) {
        const j = [step(i, by, down), step(i, -by, -down)].find(
          (n) => n >= 0 && !marked[n] && (pass ? paper(n) : !own(n)),
        );
        if (j === undefined) continue;
        copy(j, i);
        if (pass) smooth(i, j);
        filled[i] = 1;
        front.push(i);
        break;
      }
    }
    while (front.length) {
      const next: number[] = [];
      for (const i of front)
        for (const [by, down] of sides.slice(0, 2))
          for (const j of [step(i, by, down), step(i, -by, -down)]) {
            if (j < 0 || !marked[j] || filled[j]) continue;
            copy(i, j);
            filled[j] = 1;
            next.push(j);
          }
      front = next;
    }
  }
  // A line of another colour that the ink crossed is closed again.
  const reach = Math.min(MAX_CROSSED, 2 * across + 2 * EDGE + 6);
  const line = (j: number, far: number): boolean =>
    !paper(j) && !own(j) && (inside(j) || far <= across + 2 * EDGE + 2);
  for (let i = 0; i < marked.length; i++)
    if (marked[i] && !filled[i]) {
      // Nothing but the ink is left beside it to take the paper from.
      rgb.fill(255, i * 3, i * 3 + 3);
    }
  // Each straight run of cleared pixels is walked once in each direction; the
  // shortest one between two ends of one line closes it.
  const least = new Uint8Array(marked.length).fill(reach);
  for (const [by, down] of sides)
    for (let i = 0; i < marked.length; i++) {
      if (i % TICK === 0) tick();
      if (!marked[i]) continue;
      const p = step(i, -by, -down);
      if (p < 0 || marked[p]) continue;
      let n = 0;
      let q = i;
      while (q >= 0 && marked[q]) {
        q = step(q, by, down);
        n++;
      }
      if (n >= reach || q < 0 || !line(p, n) || !line(q, n)) continue;
      if (apart(p, q) > SAME) continue;
      for (let j = i; j !== q; j = step(j, by, down)) {
        if (n >= (least[j] as number)) continue;
        least[j] = n;
        for (let k = 0; k < 3; k++)
          rgb[j * 3 + k] =
            ((pixels.rgb[p * 3 + k] as number) +
              (pixels.rgb[q * 3 + k] as number)) >>
            1;
        opaque[j] = Math.min(alpha[p] as number, alpha[q] as number);
      }
    }
  return {
    pixels: { width, height, rgb },
    alpha: opaque,
    masked: opaque.some((v, i) => v !== alpha[i]),
  };
}

/** What tells a line the ink crossed from the ink itself. */
interface Around {
  /** How many pixels across the ink is. */
  across: number;
  inside: (i: number) => boolean;
  /** Whether a pixel is the ink itself, also past the region. */
  own: (i: number) => boolean;
}

/** The pixels of one colour a picture shows inside a region. */
function findInk(
  pixels: Pixels,
  alpha: Uint8Array,
  m: readonly number[],
  region: Region,
  color: number,
  within: number,
  tally: Map<number, number>,
  tick: () => void,
): {
  count: number;
  marked: Uint8Array;
  pieces: Erased['pieces'];
  cuts: Pt[];
  runs: number[];
} & Around {
  const { width, height, rgb } = pixels;
  const [a, b, c, d, e, f] = m as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const at = (col: number, row: number): Pt => {
    const u = (col + 0.5) / width;
    const v = 1 - (row + 0.5) / height;
    return [a * u + c * v + e, b * u + d * v + f];
  };
  // The colour as what it takes away from white paper: a soft edge is the
  // same colour, less of it.
  const dr = 255 - ((color >> 16) & 255);
  const dg = 255 - ((color >> 8) & 255);
  const db = 255 - (color & 255);
  const size = dr * dr + dg * dg + db * db;
  const sum = dr + dg + db;
  const opaque = (i: number): number => alpha[i] as number;
  // A tight tolerance takes no lighter colour for a thin line of the ink.
  const least = Math.max(CORE, 1 - within / 150);
  /**
   * How much of the ink a pixel shows, and how much black with it; none when
   * it is another colour. Black has the share 0, except under a grey ink,
   * whose darker shade is another grey.
   */
  const shares = (i: number): [number, number] => {
    const r = 255 - (rgb[i * 3] as number);
    const g = 255 - (rgb[i * 3 + 1] as number);
    const bl = 255 - (rgb[i * 3 + 2] as number);
    const dot = r * dr + g * dg + bl * db;
    const all = r + g + bl;
    let ink = dot / size;
    let black = 0;
    const apart = 3 * size - sum * sum;
    if (Math.max(dr, dg, db) - Math.min(dr, dg, db) > 60) {
      const u = (3 * dot - sum * all) / apart;
      const v = (size * all - sum * dot) / apart / 255;
      if (v > 0) {
        ink = u;
        black = v;
      }
    }
    if (ink <= 0 || ink + black > 1 + within / 255) return [0, 0];
    const off = Math.max(
      Math.abs(r - ink * dr - black * 255),
      Math.abs(g - ink * dg - black * 255),
      Math.abs(bl - ink * db - black * 255),
    );
    return off <= within ? [ink, black] : [0, 0];
  };
  /** The share of the ink's strength at a pixel, or 0 when it is another colour. */
  const share = (i: number): number => {
    const r = 255 - (rgb[i * 3] as number);
    const g = 255 - (rgb[i * 3 + 1] as number);
    const bl = 255 - (rgb[i * 3 + 2] as number);
    const t = (r * dr + g * dg + bl * db) / size;
    if (t < FAINT || t > 1 + within / 255) return 0;
    const off = Math.max(
      Math.abs(r - t * dr),
      Math.abs(g - t * dg),
      Math.abs(bl - t * db),
    );
    return off <= within ? t : 0;
  };
  const shaded = (i: number): boolean => {
    if (opaque(i) < SOLID) return false;
    const [ink, black] = shares(i);
    return ink >= SHADE && ink + black >= CORE;
  };
  const core = (i: number): boolean => opaque(i) >= SOLID && share(i) >= least;
  const marked = new Uint8Array(width * height);
  const queue: number[] = [];
  const cuts: Pt[] = [];
  const steps = [-1, 1, -width, width];
  const near = (i: number, step: number): number => {
    const j = i + step;
    if (j < 0 || j >= marked.length) return -1;
    if (Math.abs(step) === 1 && Math.floor(j / width) !== Math.floor(i / width))
      return -1;
    return j;
  };
  const inside = (i: number): boolean =>
    inRegion(region, ...at(i % width, Math.floor(i / width)));
  for (let i = 0; i < marked.length; i++) {
    if (i % TICK === 0) tick();
    if (opaque(i) < SOLID) continue;
    if (!inside(i)) continue;
    const r = rgb[i * 3] as number;
    const g = rgb[i * 3 + 1] as number;
    const bl = rgb[i * 3 + 2] as number;
    if (coloured(rgb, i)) {
      const key =
        ((r & 0xf0) << 16) | ((g & 0xf0) << 8) | (bl & 0xf0) | 0x080808;
      tally.set(key, (tally.get(key) ?? 0) + 1);
    }
    if (share(i) < least) continue;
    marked[i] = 1;
    queue.push(i);
    for (const step of steps) {
      const j = near(i, step);
      if (j >= 0 && !inside(j) && core(j)) {
        cuts.push(at(j % width, Math.floor(j / width)));
        break;
      }
    }
  }
  const own = (i: number): boolean => core(i) || shaded(i);
  /**
   * The thin dark line a pipe's sides are drawn with: dark on both sides of
   * the ink, or on one where the region cuts the other, and paper beyond. A
   * wall that only touches one side of the pipe stays.
   */
  const outlines = (): void => {
    const thin = Math.min(
      4,
      Math.max(2, Math.ceil(median(spans(marked, width, queue)) / 4)),
    );
    const dark = (i: number): boolean =>
      opaque(i) >= SOLID &&
      !marked[i] &&
      Math.max(
        rgb[i * 3] as number,
        rgb[i * 3 + 1] as number,
        rgb[i * 3 + 2] as number,
      ) < DARK;
    const found: number[] = [];
    const side = (from: number, step: number): number[] | 'cut' | null => {
      const line: number[] = [];
      let j = near(from, step);
      if (j < 0) return 'cut';
      if (!inside(j)) return own(j) ? 'cut' : null;
      for (; j >= 0 && dark(j); j = near(j, step)) {
        if (line.length === thin || !inside(j)) return null;
        line.push(j);
      }
      return line.length && (j < 0 || !marked[j]) ? line : null;
    };
    for (const step of [1, width])
      for (const i of queue) {
        const before = near(i, -step);
        if (before >= 0 && marked[before]) continue;
        let last = i;
        for (let j = near(i, step); j >= 0 && marked[j]; j = near(j, step))
          last = j;
        const ends = [side(i, -step), side(last, step)];
        if (ends.includes(null) || ends.every((e) => e === 'cut')) continue;
        for (const e of ends) if (Array.isArray(e)) found.push(...e);
      }
    for (const i of found) {
      if (marked[i]) continue;
      marked[i] = 1;
      queue.push(i);
    }
  };
  const count = queue.length;
  if (!count)
    return {
      count,
      marked,
      pieces: [],
      cuts,
      runs: [],
      across: 0,
      inside,
      own,
    };
  const pxPerPt = Math.max(
    width / (Math.hypot(a, b) || 1),
    height / (Math.hypot(c, d) || 1),
  );
  // A pipe drawn round gets darker toward its sides, so its shades go with it:
  // those that touch the ink, no farther out than the ink is wide.
  const core0 = Math.min(MAX_CROSSED, median(spans(marked, width, queue)));
  let front = queue.slice();
  for (let step = 0; step < core0; step++) {
    const next: number[] = [];
    for (const i of front)
      for (const by of steps) {
        const j = near(i, by);
        if (j < 0 || marked[j] || !shaded(j) || !inside(j)) continue;
        marked[j] = 1;
        next.push(j);
      }
    for (const i of next) queue.push(i);
    front = next;
  }
  outlines();
  const across = spans(marked, width, queue);
  const runs = across.map((n) => n / pxPerPt);
  const pieces = boxes(marked, width, height, queue, at);
  // The soft edge beside the ink goes with it, inside the region only.
  let rim = queue;
  for (let step = 1; step <= EDGE; step++) {
    const next: number[] = [];
    for (const i of rim)
      for (const by of steps) {
        const j = near(i, by);
        if (j < 0 || marked[j] || !opaque(j) || !inside(j)) continue;
        // A nearly clear pixel is the line's edge, unless it has a colour of
        // its own.
        if (!share(j) && (opaque(j) >= SOLID || coloured(rgb, j))) continue;
        marked[j] = 1;
        next.push(j);
      }
    rim = next;
  }
  return {
    count,
    marked,
    pieces,
    cuts,
    runs,
    across: median(across),
    inside,
    own,
  };
}

/** How many pixels across the ink is, at a sample of its pixels. */
function spans(
  marked: Uint8Array,
  width: number,
  queue: readonly number[],
): number[] {
  const out: number[] = [];
  const every = Math.max(1, Math.floor(queue.length / 400));
  for (let k = 0; k < queue.length; k += every) {
    const i = queue[k] as number;
    const row = Math.floor(i / width);
    let across = 1;
    for (let j = i - 1; j >= row * width && marked[j]; j--) across++;
    for (let j = i + 1; j < (row + 1) * width && marked[j]; j++) across++;
    let down = 1;
    for (let j = i - width; j >= 0 && marked[j]; j -= width) down++;
    for (let j = i + width; j < marked.length && marked[j]; j += width) down++;
    out.push(Math.min(across, down));
  }
  return out;
}

/** Each connected piece of ink, as its box on the sheet. */
function boxes(
  marked: Uint8Array,
  width: number,
  height: number,
  queue: readonly number[],
  at: (col: number, row: number) => Pt,
): Erased['pieces'] {
  const seen = new Uint8Array(marked.length);
  const out: Erased['pieces'] = [];
  for (const first of queue) {
    if (seen[first]) continue;
    seen[first] = 1;
    const stack = [first];
    let [c0, r0, c1, r1] = [width, height, 0, 0];
    while (stack.length) {
      const i = stack.pop() as number;
      const col = i % width;
      const row = (i - col) / width;
      c0 = Math.min(c0, col);
      c1 = Math.max(c1, col);
      r0 = Math.min(r0, row);
      r1 = Math.max(r1, row);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const x = col + dx;
          const y = row + dy;
          if (x < 0 || y < 0 || x >= width || y >= height) continue;
          const j = y * width + x;
          if (seen[j] || !marked[j]) continue;
          seen[j] = 1;
          stack.push(j);
        }
    }
    const [ax, ay] = at(c0, r0);
    const [bx, by] = at(c1, r1);
    out.push([
      Math.min(ax, bx),
      Math.min(ay, by),
      Math.max(ax, bx),
      Math.max(ay, by),
    ]);
  }
  return out;
}

/** Pieces that meet, such as one pipe across two pictures, as one; the largest first. */
function joined(pieces: Erased['pieces']): Erased['pieces'] {
  const by = 1.5;
  const out: Erased['pieces'] = [];
  for (const piece of pieces) {
    let [x0, y0, x1, y1] = piece;
    for (let k = 0; k < out.length; ) {
      const o = out[k] as Erased['pieces'][number];
      if (
        o[0] > x1 + by ||
        o[2] < x0 - by ||
        o[1] > y1 + by ||
        o[3] < y0 - by
      ) {
        k++;
        continue;
      }
      x0 = Math.min(x0, o[0]);
      y0 = Math.min(y0, o[1]);
      x1 = Math.max(x1, o[2]);
      y1 = Math.max(y1, o[3]);
      out.splice(k, 1);
      k = 0;
    }
    out.push([x0, y0, x1, y1]);
  }
  const long = (p: Erased['pieces'][number]) =>
    Math.hypot(p[2] - p[0], p[3] - p[1]);
  return out.sort((p, q) => long(q) - long(p));
}

/** One point for each group of points within `by` of one another. */
function clustered(points: readonly Pt[], by: number): Pt[] {
  const groups: Array<{ x: number; y: number; n: number }> = [];
  for (const [x, y] of points) {
    const g = groups.find(
      (o) => Math.hypot(o.x / o.n - x, o.y / o.n - y) <= by,
    );
    if (!g) groups.push({ x, y, n: 1 });
    else {
      g.x += x;
      g.y += y;
      g.n++;
    }
  }
  return groups.map((g) => [g.x / g.n, g.y / g.n]);
}

/** The objects a changed picture is written as: itself, and its new mask. */
export function written(
  doc: PdfDocument,
  change: InkChange,
  mask: number,
): { picture: NewStream; mask: NewStream | null } {
  const { stream, pixels, alpha, masked } = change;
  const dict = new Map(stream.dict);
  for (const k of ['W', 'H', 'CS', 'BPC', 'F', 'DP', 'D', 'Decode'])
    dict.delete(k);
  const space = doc.resolve(
    stream.dict.get('ColorSpace') ?? stream.dict.get('CS') ?? null,
  );
  // A palette's colours are written in the space the palette names.
  if (
    Array.isArray(space) &&
    space[0] instanceof Name &&
    ['Indexed', 'I'].includes(space[0].name)
  )
    dict.set('ColorSpace', space[1] ?? new Name('DeviceRGB'));
  else
    dict.set(
      'ColorSpace',
      stream.dict.get('ColorSpace') ?? stream.dict.get('CS') ?? null,
    );
  dict.set('Width', pixels.width);
  dict.set('Height', pixels.height);
  dict.set('BitsPerComponent', 8);
  if (!masked) return { picture: new NewStream(dict, pixels.rgb), mask: null };
  dict.set('SMask', new Ref(mask, 0));
  return {
    picture: new NewStream(dict, pixels.rgb),
    mask: new NewStream(
      new Map<string, Obj>([
        ['Type', new Name('XObject')],
        ['Subtype', new Name('Image')],
        ['Width', pixels.width],
        ['Height', pixels.height],
        ['ColorSpace', new Name('DeviceGray')],
        ['BitsPerComponent', 8],
      ]),
      alpha,
    ),
  };
}
