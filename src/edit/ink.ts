// Ink in the sheet's own pictures. Some exports draw a whole system, such as
// every water pipe, as pictures: tiles of coloured pixels under or over the
// drawing's lines. `erase_ink` clears one colour inside a region: each of its
// pixels takes the paper beside it. The picture is written again without
// loss, so every other pixel keeps the colour it was read with.

import { DeadlinePassed, MAX_PICTURES } from '../drawing/extract.ts';
import type { Box, ClipShape, Picture, Sheet } from '../drawing/model.ts';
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

/** A lighter line beside the ink shows at least this share of its colour. */
const LINE = 0.15;

/** A pixel with every channel under this is a dark outline, not paper. */
const DARK = 130;

/** The soft edge of a line is cleared with it, this many pixels out. */
const EDGE = 2;

/** A pixel with every channel this light is paper, not ink. */
const PAPER = 200;

/** The widest ink whose shades are followed and whose crossings are closed, in pixels. */
const MAX_CROSSED = 1024;

/** A line is followed this many pixels to see which way it runs. */
const FOLLOWED = 64;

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
    if (!own) return true;
    // A JPEG may name how its colours are mixed; they are read one way here.
    if (own.get('ColorTransform') !== undefined) return false;
    if (whole(doc, own, 'Predictor') !== 2) return true;
    return bits === 8 && (whole(doc, own, 'BitsPerComponent') || 8) === 8;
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
  const colours = Math.min(
    space.most + 1,
    Math.floor(space.table.length / (space.base === 'grey' ? 1 : 3)),
  );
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
   * The pictures an operation on this region reads, those that touch it
   * included, and the pixels they hold together.
   */
  inside(region: Region): { pictures: Picture[]; pixels: number } {
    const [x0, y0, x1, y1] = boundsOf(region);
    const pictures = this.sheet.pictures.filter((p) =>
      meet(p, { x0, y0, x1, y1 }, BESIDE),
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
    const tick = () => {
      if (this.remaining() <= 0) throw new DeadlinePassed();
    };
    if (this.sheet.pictures.length >= MAX_PICTURES)
      throw refuse(
        `the sheet draws ${MAX_PICTURES} pictures or more, and not all of them were read.`,
      );
    const [x0, y0, x1, y1] = boundsOf(region);
    let unread = 0;
    const tiles: Tile[] = [];
    for (const picture of this.inside(region).pictures) {
      const tile = this.tile(picture);
      if (tile) tiles.push(tile);
      else if (meet(picture, { x0, y0, x1, y1 }, 0)) unread++;
    }
    for (const [k, one] of tiles.entries()) {
      if (k % 64 === 0) tick();
      for (const other of tiles)
        if (other !== one && meet(one.box, other.box, BESIDE))
          one.beside.push(other);
    }
    const found = findInk(tiles, region, color, within, tick);
    const taken = tiles.filter((t) => t.queue.length);
    if (taken.some((t) => shared(t.object)))
      throw refuse(
        'the picture that holds this ink is drawn in more than one place, so clearing it here would clear it everywhere.',
      );
    clear(taken, tick);
    for (const t of taken)
      this.changes.set(t.object, {
        object: t.object,
        stream: t.stream,
        pixels: { width: t.width, height: t.height, rgb: t.next },
        alpha: t.opaque,
        masked:
          t.opaque.some((v, i) => v !== t.alpha[i]) ||
          this.changes.get(t.object)?.masked === true,
      });
    const width = median(found.runs);
    return {
      pictures: taken.length,
      pixels: found.count,
      pieces: joined(found.pieces, tick),
      width,
      cuts: clustered(found.cuts, Math.max(3, width * 2), tick),
      unread,
      seen: [...found.tally.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([c]) => c),
    };
  }

  /** A picture as this edit leaves it so far, or null when it cannot be read. */
  private tile(picture: Picture): Tile | null {
    const { object, matrix } = picture;
    const stream = object === undefined ? null : imageOf(this.doc, object);
    if (object === undefined || !stream || matrix?.length !== 6) return null;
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
    return pixels && alpha
      ? new Tile(object, stream, pixels, alpha, picture)
      : null;
  }
}

/** Pictures this close, in sheet points, are one beside the other. */
const BESIDE = 1;

const meet = (p: Box, q: Box, by: number): boolean =>
  p.x1 + by > q.x0 && q.x1 + by > p.x0 && p.y1 + by > q.y0 && q.y1 + by > p.y0;

/** Right, down, left and up of a pixel. */
const STEPS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

/** One picture as the sheet draws it: its pixels, and where they lie. */
class Tile {
  readonly object: number;
  readonly stream: Stream;
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;
  readonly alpha: Uint8Array;
  readonly box: Picture;
  /** The pictures beside this one. */
  readonly beside: Tile[] = [];
  /** The pixels that go, first the ink itself in the order it was found. */
  readonly marked: Uint8Array;
  readonly queue: number[] = [];
  /** How many pixels across the ink is here. */
  across = 0;
  /** What the pixels and their opacity become. */
  next: Uint8Array;
  opaque: Uint8Array;
  /** How long the run is that closed a line through each pixel. */
  closed: Uint16Array | null = null;
  /** Whether a pixel is the ink itself, also past the region. */
  own: (i: number) => boolean = () => false;
  /** Whether a pixel lies in the region and is not clipped away. */
  inside: (i: number) => boolean = () => false;
  /** Whether a colour is the ink's own. */
  ink: (rgb: Uint8Array) => boolean = () => false;
  private hidden: Uint8Array | null = null;
  private readonly m: readonly number[];
  private readonly det: number;

  constructor(
    object: number,
    stream: Stream,
    pixels: Pixels,
    alpha: Uint8Array,
    picture: Picture,
  ) {
    this.object = object;
    this.stream = stream;
    this.width = pixels.width;
    this.height = pixels.height;
    this.rgb = pixels.rgb;
    this.alpha = alpha;
    this.box = picture;
    this.marked = new Uint8Array(alpha.length);
    this.next = pixels.rgb;
    this.opaque = alpha;
    const m = picture.matrix as number[];
    this.m = m;
    this.det =
      (m[0] as number) * (m[3] as number) - (m[1] as number) * (m[2] as number);
  }

  /** Where the middle of a pixel lies on the sheet, also past the picture. */
  at(col: number, row: number): Pt {
    const [a, b, c, d, e, f] = this.m as Matrix;
    const u = (col + 0.5) / this.width;
    const v = 1 - (row + 0.5) / this.height;
    return [a * u + c * v + e, b * u + d * v + f];
  }

  /** The pixel drawn at a place on the sheet, or -1 beside the picture. */
  pixel([x, y]: Pt): number {
    const [a, b, c, d, e, f] = this.m as Matrix;
    const u = (d * (x - e) - c * (y - f)) / this.det;
    const v = (a * (y - f) - b * (x - e)) / this.det;
    const col = Math.floor(u * this.width + 1e-6);
    const row = Math.floor((1 - v) * this.height + 1e-6);
    return col >= 0 && row >= 0 && col < this.width && row < this.height
      ? row * this.width + col
      : -1;
  }

  clipped(i: number): boolean {
    const { clip, shapes } = this.box;
    if (shapes) {
      this.hidden ??= this.outside(shapes);
      if (this.hidden[i]) return true;
    }
    if (!clip) return false;
    const [x, y] = this.at(i % this.width, Math.floor(i / this.width));
    return x < clip[0] || y < clip[1] || x > clip[2] || y > clip[3];
  }

  /** The pixels whose middle lies outside one of some outlines. */
  private outside(shapes: readonly ClipShape[]): Uint8Array {
    const { width, height, alpha } = this;
    const [a, b, c, d, e, f] = this.m as Matrix;
    const out = new Uint8Array(alpha.length);
    for (const { rings, evenOdd } of shapes) {
      /** Where each row's middle meets the outline, and which way it goes. */
      const meets: Array<Array<[number, number]>> = [];
      for (const ring of rings) {
        const at = (k: number): Pt => {
          const x = (ring[(k * 2) % ring.length] as number) - e;
          const y = (ring[(k * 2 + 1) % ring.length] as number) - f;
          return [
            ((d * x - c * y) / this.det) * width,
            (1 - (a * y - b * x) / this.det) * height,
          ];
        };
        for (let k = 0; k * 2 < ring.length; k++) {
          const [x0, y0] = at(k);
          const [x1, y1] = at(k + 1);
          if (!Number.isFinite(x0 + y0 + x1 + y1) || y0 === y1) continue;
          const first = Math.max(0, Math.ceil(Math.min(y0, y1) - 0.5));
          const last = Math.min(height, Math.ceil(Math.max(y0, y1) - 0.5));
          for (let row = first; row < last; row++) {
            const x = x0 + ((row + 0.5 - y0) / (y1 - y0)) * (x1 - x0);
            meets[row] ??= [];
            (meets[row] as Array<[number, number]>).push([x, y1 > y0 ? 1 : -1]);
          }
        }
      }
      for (let row = 0; row < height; row++) {
        const on = (meets[row] ?? []).sort((p, q) => p[0] - q[0]);
        let col = 0;
        let wound = 0;
        for (const [k, [x, way]] of [...on, [width, 0] as const].entries()) {
          const shown = evenOdd ? k % 2 === 1 : wound !== 0;
          const to = Math.min(width, Math.max(0, Math.ceil(x - 0.5)));
          if (!shown && to > col)
            out.fill(1, row * width + col, row * width + to);
          col = Math.max(col, to);
          wound += way;
        }
      }
    }
    return out;
  }

  /** How many pixels of this picture make a sheet point. */
  scale(): number {
    const [a, b, c, d] = this.m as Matrix;
    return Math.max(
      this.width / (Math.hypot(a, b) || 1),
      this.height / (Math.hypot(c, d) || 1),
    );
  }
}

type Matrix = [number, number, number, number, number, number];

/**
 * Reads one pixel after another from a picture, and from the one beside it
 * where the first one ends.
 */
class Reader {
  tile!: Tile;
  i = 0;

  /** Whether a pixel is drawn there: `tile` and `i` say which. */
  look(from: Tile, col: number, row: number): boolean {
    if (col >= 0 && row >= 0 && col < from.width && row < from.height) {
      this.tile = from;
      this.i = row * from.width + col;
      return true;
    }
    if (!from.beside.length) return false;
    const place = from.at(col, row);
    for (const other of from.beside) {
      const i = other.pixel(place);
      if (i < 0) continue;
      this.tile = other;
      this.i = i;
      return true;
    }
    return false;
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

/** A pixel with nothing on it but the sheet's paper. */
const paper = (t: Tile, i: number): boolean =>
  (t.alpha[i] as number) < 8 ||
  Math.min(
    t.rgb[i * 3] as number,
    t.rgb[i * 3 + 1] as number,
    t.rgb[i * 3 + 2] as number,
  ) >= PAPER;

/** A pixel of a dark line, not of a ground the ink is drawn on. */
const dark = (t: Tile, i: number): boolean =>
  Math.max(
    t.rgb[i * 3] as number,
    t.rgb[i * 3 + 1] as number,
    t.rgb[i * 3 + 2] as number,
  ) < DARK;

/** How far apart two pixels are in colour. */
function apart(p: Tile, i: number, q: Tile, j: number): number {
  let most = 0;
  for (let k = 0; k < 3; k++)
    most = Math.max(
      most,
      Math.abs((p.rgb[i * 3 + k] as number) - (q.rgb[j * 3 + k] as number)),
    );
  return most;
}

/**
 * Clears the marked pixels. Each takes the paper nearest to it, or, where
 * the ink crossed a line of another colour, that line.
 */
function clear(tiles: readonly Tile[], tick: () => void): void {
  const read = new Reader();
  for (const t of tiles) {
    tick();
    t.next = Uint8Array.from(t.rgb);
    t.opaque = Uint8Array.from(t.alpha);
    fill(t, read, tick);
  }
  for (const t of tiles) close(t, read, tick);
}

/**
 * The nearest pixel that stays, from each marked one. Paper comes first: ink
 * beside the line must not run into its place.
 */
function fill(t: Tile, read: Reader, tick: () => void): void {
  const { marked, width } = t;
  const filled = new Uint8Array(marked.length);
  /** Paper beside a line in a JPEG is tinted by it: take the mean of a few pixels. */
  const smooth = (i: number, by: number, down: number): void => {
    const col = i % width;
    const row = Math.floor(i / width);
    const j = (row + down) * width + col + by;
    const total = [0, 0, 0];
    let n = 0;
    for (; n < 8; n++) {
      const x = col + by * (n + 1);
      const y = row + down * (n + 1);
      if (x < 0 || y < 0 || x >= width || y >= t.height) break;
      const k = y * width + x;
      if (marked[k] || !paper(t, k) || t.own(k)) break;
      if (apart(t, j, t, k) > SAME / 2) break;
      for (let c = 0; c < 3; c++)
        total[c] = (total[c] as number) + (t.rgb[k * 3 + c] as number);
    }
    if (n)
      for (let c = 0; c < 3; c++)
        t.next[i * 3 + c] = Math.round((total[c] as number) / n);
  };
  for (const pass of [true, false]) {
    let front: number[] = [];
    for (let i = 0; i < marked.length; i++) {
      if (i % TICK === 0) tick();
      if (!marked[i] || filled[i]) continue;
      const col = i % width;
      const row = Math.floor(i / width);
      for (const [by, down] of STEPS) {
        if (!read.look(t, col + by, row + down)) continue;
        const { tile, i: j } = read;
        if (tile.marked[j] || tile.own(j)) continue;
        if (!paper(tile, j) && (pass || dark(tile, j))) continue;
        for (let k = 0; k < 3; k++)
          t.next[i * 3 + k] = tile.rgb[j * 3 + k] as number;
        t.opaque[i] = tile.alpha[j] as number;
        if (pass && tile === t) smooth(i, by, down);
        filled[i] = 1;
        front.push(i);
        break;
      }
    }
    while (front.length) {
      tick();
      const next: number[] = [];
      for (const i of front) {
        const col = i % width;
        const row = Math.floor(i / width);
        for (const [by, down] of STEPS) {
          const x = col + by;
          const y = row + down;
          if (x < 0 || y < 0 || x >= width || y >= t.height) continue;
          const j = y * width + x;
          if (!marked[j] || filled[j]) continue;
          for (let k = 0; k < 3; k++)
            t.next[j * 3 + k] = t.next[i * 3 + k] as number;
          t.opaque[j] = t.opaque[i] as number;
          filled[j] = 1;
          next.push(j);
        }
      }
      front = next;
    }
  }
  for (let i = 0; i < marked.length; i++)
    if (marked[i] && !filled[i]) {
      // Nothing but the ink is left beside it to take the paper from.
      t.next.fill(255, i * 3, i * 3 + 3);
    }
}

/**
 * Closes each line of another colour that the ink crossed. A straight run of
 * cleared pixels, also one that goes on in the picture beside it, is walked
 * once in each direction; the shortest one between two ends of one line
 * closes it.
 */
function close(t: Tile, read: Reader, tick: () => void): void {
  const { marked, width } = t;
  const reach = Math.min(MAX_CROSSED, 2 * t.across + 2 * EDGE + 6);
  const line = (tile: Tile, i: number, far: number): boolean =>
    !paper(tile, i) &&
    !tile.own(i) &&
    (tile.inside(i) || far <= t.across + 2 * EDGE + 2);
  /** How far one line goes on from a pixel of it. */
  const follow = (tile: Tile, i: number, by: number, down: number): number => {
    const col = i % tile.width;
    const row = Math.floor(i / tile.width);
    let n = 1;
    while (
      n < FOLLOWED &&
      read.look(tile, col + by * n, row + down * n) &&
      !read.tile.marked[read.i] &&
      !paper(read.tile, read.i) &&
      apart(tile, i, read.tile, read.i) <= SAME
    )
      n++;
    return n;
  };
  const sides = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ] as const;
  /** How thick the line at a pixel is: its shortest way through. */
  const thick = (tile: Tile, i: number): number =>
    Math.min(
      ...sides.map(
        ([by, down]) =>
          follow(tile, i, by, down) + follow(tile, i, -by, -down) - 1,
      ),
    );
  for (const [by, down] of sides)
    for (let i = 0; i < marked.length; i++) {
      if (i % TICK === 0) tick();
      if (!marked[i]) continue;
      const col = i % width;
      const row = Math.floor(i / width);
      if (!read.look(t, col - by, row - down)) continue;
      const { tile: first, i: p } = read;
      if (first.marked[p]) continue;
      let n = 1;
      while (
        n < reach &&
        read.look(t, col + by * n, row + down * n) &&
        read.tile.marked[read.i]
      )
        n++;
      if (n >= reach || !read.look(t, col + by * n, row + down * n)) continue;
      const { tile: last, i: q } = read;
      if (!line(first, p, n) || !line(last, q, n)) continue;
      if (apart(first, p, last, q) > SAME) continue;
      // Two walls the ink runs between are lines along it, not one across it.
      if (
        follow(first, p, -by, -down) + follow(last, q, by, down) <=
        thick(first, p) + thick(last, q)
      )
        continue;
      const between = Uint8Array.from(
        [0, 1, 2],
        (c) =>
          ((first.rgb[p * 3 + c] as number) +
            (last.rgb[q * 3 + c] as number)) >>
          1,
      );
      if (t.ink(between)) continue;
      for (let k = 0; k < n; k++) {
        if (!read.look(t, col + by * k, row + down * k)) break;
        const { tile, i: j } = read;
        tile.closed ??= new Uint16Array(tile.marked.length).fill(0xffff);
        if (n >= (tile.closed[j] as number)) continue;
        tile.closed[j] = n;
        tile.next.set(between, j * 3);
        tile.opaque[j] = Math.min(
          first.alpha[p] as number,
          last.alpha[q] as number,
        );
      }
    }
}

/** Marks the pixels of one colour the pictures show inside a region. */
function findInk(
  tiles: readonly Tile[],
  region: Region,
  color: number,
  within: number,
  tick: () => void,
): {
  count: number;
  pieces: Erased['pieces'];
  cuts: Pt[];
  runs: number[];
  /** How often each colour is seen there. */
  tally: Map<number, number>;
} {
  // The colour as what it takes away from white paper: a soft edge is the
  // same colour, less of it.
  const dr = 255 - ((color >> 16) & 255);
  const dg = 255 - ((color >> 8) & 255);
  const db = 255 - (color & 255);
  const size = dr * dr + dg * dg + db * db;
  const sum = dr + dg + db;
  // A tight tolerance takes no lighter colour for a thin line of the ink.
  const least = Math.max(CORE, 1 - within / 150);
  /**
   * How much of the ink a pixel shows, and how much black with it; none when
   * it is another colour. Black has the share 0, except under a grey ink,
   * whose darker shade is another grey.
   */
  const shares = (rgb: Uint8Array, i: number): [number, number] => {
    const r = 255 - (rgb[i * 3] as number);
    const g = 255 - (rgb[i * 3 + 1] as number);
    const bl = 255 - (rgb[i * 3 + 2] as number);
    const dot = r * dr + g * dg + bl * db;
    const all = r + g + bl;
    let ink = dot / size;
    let black = 0;
    const gap = 3 * size - sum * sum;
    if (Math.max(dr, dg, db) - Math.min(dr, dg, db) > 60) {
      const u = (3 * dot - sum * all) / gap;
      const v = (size * all - sum * dot) / gap / 255;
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
  const share = (rgb: Uint8Array, i: number): number => {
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
  const tint = Math.max(dr, dg, db) - Math.min(dr, dg, db);
  /** How strong the ink's colour shows at a pixel of its edge; 0 for a grey. */
  const faded = (t: Tile, i: number): number => {
    const { rgb, alpha } = t;
    const strong = alpha[i] ? share(rgb, i) : 0;
    if (!strong) return 0;
    const r = rgb[i * 3] as number;
    const g = rgb[i * 3 + 1] as number;
    const bl = rgb[i * 3 + 2] as number;
    if (
      tint > 60 &&
      Math.max(r, g, bl) - Math.min(r, g, bl) < (strong * tint) / 4
    )
      return 0;
    return (strong * (alpha[i] as number)) / 255;
  };
  const shaded = (t: Tile, i: number): boolean => {
    if ((t.alpha[i] as number) < SOLID) return false;
    const [ink, black] = shares(t.rgb, i);
    return ink >= SHADE && ink + black >= least;
  };
  const core = (t: Tile, i: number): boolean =>
    (t.alpha[i] as number) >= SOLID && share(t.rgb, i) >= least;
  const read = new Reader();
  const tally = new Map<number, number>();
  const cuts: Pt[] = [];
  for (const t of tiles) {
    t.own = (i) => core(t, i) || shaded(t, i);
    t.ink = (rgb) => share(rgb, 0) >= least;
    t.inside = (i) =>
      inRegion(region, ...t.at(i % t.width, Math.floor(i / t.width))) &&
      !t.clipped(i);
  }
  for (const t of tiles)
    for (let i = 0; i < t.marked.length; i++) {
      if (i % TICK === 0) tick();
      if ((t.alpha[i] as number) < SOLID || !t.inside(i)) continue;
      if (coloured(t.rgb, i)) {
        const key =
          (((t.rgb[i * 3] as number) & 0xf0) << 16) |
          (((t.rgb[i * 3 + 1] as number) & 0xf0) << 8) |
          ((t.rgb[i * 3 + 2] as number) & 0xf0) |
          0x080808;
        tally.set(key, (tally.get(key) ?? 0) + 1);
      }
      if (share(t.rgb, i) < least) continue;
      t.marked[i] = 1;
      t.queue.push(i);
      const col = i % t.width;
      const row = Math.floor(i / t.width);
      for (const [by, down] of STEPS) {
        if (!read.look(t, col + by, row + down)) continue;
        const { tile, i: j } = read;
        if (tile.inside(j) || tile.clipped(j) || !core(tile, j)) continue;
        cuts.push(tile.at(j % tile.width, Math.floor(j / tile.width)));
      }
    }
  const count = tiles.reduce((n, t) => n + t.queue.length, 0);
  if (!count) return { count, pieces: [], cuts, runs: [], tally };
  /** One pixel out from the ink, in every picture, where `takes` says so. */
  const grow = (
    fronts: Map<Tile, number[]>,
    takes: (t: Tile, i: number, by: number, down: number) => boolean,
  ): Map<Tile, number[]> => {
    tick();
    const out = new Map<Tile, number[]>();
    for (const [t, front] of fronts)
      for (const i of front) {
        const col = i % t.width;
        const row = Math.floor(i / t.width);
        for (const [by, down] of STEPS) {
          if (!read.look(t, col + by, row + down)) continue;
          const { tile, i: j } = read;
          if (tile.marked[j] || !tile.inside(j)) continue;
          if (!takes(tile, j, by, down)) continue;
          tile.marked[j] = 1;
          const own = out.get(tile);
          if (own) own.push(j);
          else out.set(tile, [j]);
        }
      }
    return out;
  };
  const every = (): Map<Tile, number[]> =>
    new Map(tiles.filter((t) => t.queue.length).map((t) => [t, t.queue]));
  // A pipe drawn round gets darker toward its sides, so its shades go with it:
  // those that touch the ink, no farther out than the ink is wide.
  const limits = new Map<Tile, number>();
  for (const t of every().keys())
    limits.set(t, Math.min(MAX_CROSSED, median(spans(t))));
  let fronts = new Map([...every()].map(([t, q]) => [t, q.slice()]));
  for (let step = 0; fronts.size; step++) {
    for (const t of [...fronts.keys()]) {
      const limit =
        limits.get(t) ??
        Math.max(0, ...t.beside.map((o) => limits.get(o) ?? 0));
      if (step >= limit) fronts.delete(t);
    }
    fronts = grow(fronts, shaded);
    for (const [t, front] of fronts) for (const i of front) t.queue.push(i);
  }
  outlines(tiles, read, tick);
  const runs: number[] = [];
  const pieces: Erased['pieces'] = [];
  for (const t of every().keys()) {
    tick();
    const across = spans(t);
    const scale = t.scale();
    for (const n of across) runs.push(n / scale);
    // Copied one by one: a picture can hold more pieces than a call takes.
    for (const piece of boxes(t)) pieces.push(piece);
    t.across = median(across);
  }
  // The soft edge beside the ink goes with it, inside the region only.
  let rim = every();
  for (let step = 1; step <= EDGE; step++)
    rim = grow(rim, (t, i, by, down) => {
      const here = faded(t, i);
      if (!here) return false;
      // An edge fades. What goes on as strong past it is a line of its own.
      const past = EDGE + 1 - step;
      const col = (i % t.width) + by * past;
      const row = Math.floor(i / t.width) + down * past;
      if (!read.look(t, col, row)) return true;
      const there = faded(read.tile, read.i);
      return there < LINE || there < here * CORE || read.tile.own(read.i);
    });
  return { count, pieces, cuts, runs, tally };
}

/**
 * Marks the thin dark line a pipe's sides are drawn with: dark on both sides
 * of the ink, the side past the region included, and paper beyond. A wall
 * that only touches one side of the pipe stays.
 */
function outlines(
  tiles: readonly Tile[],
  read: Reader,
  tick: () => void,
): void {
  const edge = (t: Tile, i: number): boolean =>
    (t.alpha[i] as number) >= SOLID && !t.marked[i] && dark(t, i);
  const found: Array<[Tile, number]> = [];
  for (const t of tiles) {
    if (!t.queue.length) continue;
    const thin = Math.min(4, Math.max(2, Math.ceil(median(spans(t)) / 4)));
    /** The dark line from one pixel out, where the region cuts it, or null. */
    const side = (
      col: number,
      row: number,
      by: number,
      down: number,
    ): Array<[Tile, number]> | 'cut' | null => {
      if (!read.look(t, col, row)) return null;
      // Where the region cuts the pipe its other side lies past the region.
      const cut = !read.tile.inside(read.i);
      if (read.tile.clipped(read.i)) return null;
      let n = 0;
      if (cut)
        while (
          n < MAX_CROSSED &&
          read.look(t, col + by * n, row + down * n) &&
          read.tile.own(read.i) &&
          !read.tile.clipped(read.i)
        )
          n++;
      const line: Array<[Tile, number]> = [];
      for (; ; n++) {
        if (!read.look(t, col + by * n, row + down * n)) break;
        const { tile, i } = read;
        if (!edge(tile, i)) {
          if (tile.marked[i]) return null;
          break;
        }
        if (line.length === thin || tile.inside(i) === cut || tile.clipped(i))
          return null;
        line.push([tile, i]);
      }
      if (!line.length) return null;
      return cut ? 'cut' : line;
    };
    for (const [by, down] of STEPS.slice(0, 2) as Array<[number, number]>) {
      tick();
      for (const i of t.queue) {
        const col = i % t.width;
        const row = Math.floor(i / t.width);
        if (read.look(t, col - by, row - down) && read.tile.marked[read.i])
          continue;
        let n = 1;
        while (
          read.look(t, col + by * n, row + down * n) &&
          read.tile.marked[read.i]
        )
          n++;
        const one = side(col - by, row - down, -by, -down);
        if (!one) continue;
        const two = side(col + by * n, row + down * n, by, down);
        if (!two || (one === 'cut' && two === 'cut')) continue;
        for (const end of [one, two])
          if (end !== 'cut') for (const spot of end) found.push(spot);
      }
    }
  }
  for (const [t, i] of found) {
    if (t.marked[i]) continue;
    t.marked[i] = 1;
    t.queue.push(i);
  }
}

/** How many pixels across the ink is, at a sample of its pixels. */
function spans({ marked, width, queue }: Tile): number[] {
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
function boxes(t: Tile): Erased['pieces'] {
  const { marked, width, height, queue } = t;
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
    const [ax, ay] = t.at(c0, r0);
    const [bx, by] = t.at(c1, r1);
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
function joined(pieces: Erased['pieces'], tick: () => void): Erased['pieces'] {
  const by = 1.5;
  type Piece = Erased['pieces'][number];
  let all = pieces.map((p): Piece => [...p]);
  for (;;) {
    all.sort((p, q) => p[0] - q[0]);
    const out: Piece[] = [];
    // Those a piece farther right can still meet.
    let open: Piece[] = [];
    for (const [k, p] of all.entries()) {
      if (k % 256 === 0) tick();
      open = open.filter((o) => o[2] >= p[0] - by);
      const o = open.find((q) => q[1] <= p[3] + by && q[3] >= p[1] - by);
      if (!o) {
        open.push(p);
        out.push(p);
        continue;
      }
      o[1] = Math.min(o[1], p[1]);
      o[2] = Math.max(o[2], p[2]);
      o[3] = Math.max(o[3], p[3]);
    }
    if (out.length === all.length) break;
    all = out;
  }
  const long = (p: Piece) => Math.hypot(p[2] - p[0], p[3] - p[1]);
  return all.sort((p, q) => long(q) - long(p));
}

/** One point for each group of points within `by` of one another. */
function clustered(points: readonly Pt[], by: number, tick: () => void): Pt[] {
  const groups: Array<{ x: number; y: number; n: number }> = [];
  for (const [k, [x, y]] of points.entries()) {
    if (k % 256 === 0) tick();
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
  const soft = doc.resolve(stream.dict.get('SMask') ?? null);
  const smoothly = soft instanceof Stream && soft.dict.get('Interpolate');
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
        ...(smoothly ? [['Interpolate', smoothly] as [string, Obj]] : []),
      ]),
      alpha,
    ),
  };
}
