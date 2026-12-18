// The sheet's own pictures, ready for an SVG to draw: a JPEG as the file
// stores it, and plain pixels in grey, colour or a palette as a PNG, cut to
// the part a region shows. A print of a drawing through a PDF printer is
// such pictures, so this is how a region of one can be read.
//
// A picture is data from the file: its pixels and bytes are bounded, and one
// that cannot be read is left to the caller to show as an empty box.

import { crc32, deflateSync } from 'node:zlib';
import type { PdfDocument } from '../pdf/document.ts';
import { UnsupportedFilter } from '../pdf/filters.ts';
import {
  type Dict,
  Name,
  type Obj,
  PdfString,
  PdfSyntaxError,
  Ref,
  Stream,
} from '../pdf/objects.ts';
import type { Box, Picture } from './model.ts';

/** A picture with more pixels than this is not drawn. */
const MAX_PIXELS = 100_000_000;

/** A picture that would add more bytes than this to the SVG is not drawn. */
export const MAX_PICTURE_BYTES = 48 * 1024 * 1024;

/** A picture drawn from the file. */
export interface DrawnPicture {
  /** The picture as a data URL. */
  href: string;
  /**
   * Takes the unit square, with the picture's first row at the top, to the
   * sheet: an SVG `matrix(...)`.
   */
  matrix: number[];
  /** The picture's pixels per sheet point, in its finer direction. */
  pxPerPt: number;
}

/** Apply `a`, then `b`. */
function compose(a: readonly number[], b: readonly number[]): number[] {
  const [a0, a1, a2, a3, a4, a5] = a as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const [b0, b1, b2, b3, b4, b5] = b as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return [
    a0 * b0 + a1 * b2,
    a0 * b1 + a1 * b3,
    a2 * b0 + a3 * b2,
    a2 * b1 + a3 * b3,
    a4 * b0 + a5 * b2 + b4,
    a4 * b1 + a5 * b3 + b5,
  ];
}

const int = (o: Obj | undefined): number =>
  typeof o === 'number' && Number.isInteger(o) ? o : 0;

/** How the samples of a picture make a colour. */
export type Colours =
  | { kind: 'grey' }
  | { kind: 'rgb' }
  | { kind: 'cmyk' }
  | {
      kind: 'palette';
      base: 'grey' | 'rgb' | 'cmyk';
      table: Uint8Array;
      /** The last index the picture may use. */
      most: number;
    };

/** The colour space a picture names, or null when it is not drawn here. */
export function coloursOf(doc: PdfDocument, space: Obj): Colours | null {
  const o = doc.resolve(space);
  if (o instanceof Name) {
    if (['DeviceGray', 'G', 'CalGray'].includes(o.name))
      return { kind: 'grey' };
    if (['DeviceRGB', 'RGB', 'CalRGB'].includes(o.name)) return { kind: 'rgb' };
    if (['DeviceCMYK', 'CMYK'].includes(o.name)) return { kind: 'cmyk' };
    return null;
  }
  if (!Array.isArray(o) || !(o[0] instanceof Name)) return null;
  const family = o[0].name;
  if (family === 'CalGray') return { kind: 'grey' };
  if (family === 'CalRGB') return { kind: 'rgb' };
  if (family === 'ICCBased') {
    const profile = doc.resolve(o[1] ?? null);
    const n = profile instanceof Stream ? int(profile.dict.get('N')) : 0;
    return n === 1
      ? { kind: 'grey' }
      : n === 3
        ? { kind: 'rgb' }
        : n === 4
          ? { kind: 'cmyk' }
          : null;
  }
  if (family === 'Indexed' || family === 'I') {
    const base = coloursOf(doc, o[1] ?? null);
    if (!base || base.kind === 'palette') return null;
    const hival = int(doc.resolve(o[2] ?? null));
    const lookup = doc.resolve(o[3] ?? null);
    const table =
      lookup instanceof PdfString
        ? lookup.bytes
        : lookup instanceof Stream
          ? doc.streamBytes(lookup)
          : null;
    if (!table || hival < 0 || hival > 255) return null;
    return { kind: 'palette', base: base.kind, table, most: hival };
  }
  return null;
}

/** The filters a stream names, in order. */
export function filtersOf(doc: PdfDocument, dict: Dict): string[] {
  const o = doc.resolve(dict.get('Filter') ?? dict.get('F') ?? null);
  return (Array.isArray(o) ? o : [o])
    .map((f) => doc.resolve(f))
    .filter((f): f is Name => f instanceof Name)
    .map((f) => f.name);
}

/**
 * Reads a picture's plain samples: `sample` gives sample `k` of row `r`
 * scaled to 0..255, a palette index as it is; `colour` writes the red, green
 * and blue of one pixel. Null when the picture holds fewer than `rows` rows,
 * or samples of a size no picture has.
 */
function samplesOf(
  doc: PdfDocument,
  stream: Stream,
  space: Colours,
  width: number,
  rows: number,
  bits: number,
): {
  sample: (r: number, k: number) => number;
  colour: (r: number, col: number, to: Uint8Array, at: number) => void;
  inverted: boolean;
} | null {
  if (![1, 2, 4, 8, 16].includes(bits)) return null;
  const { dict } = stream;
  const inks =
    space.kind === 'palette' || space.kind === 'grey'
      ? 1
      : space.kind === 'rgb'
        ? 3
        : 4;
  const stride = Math.ceil((width * inks * bits) / 8);
  const data = doc.streamBytes(stream);
  if (data.length < stride * rows) return null;
  const decode = doc.numbers(dict.get('Decode') ?? dict.get('D'));
  const inverted =
    decode.length >= 2 && (decode[0] as number) > (decode[1] as number);
  const top = (1 << bits) - 1;
  const sample = (r: number, k: number): number => {
    const at = r * stride;
    if (bits === 8) return data[at + k] as number;
    if (bits === 16) return data[at + k * 2] as number;
    const bit = k * bits;
    const byte = data[at + (bit >> 3)] as number;
    const v = (byte >> (8 - bits - (bit & 7))) & top;
    return space.kind === 'palette' ? v : Math.round((v * 255) / top);
  };
  const cmyk = (
    c: number,
    mm: number,
    y: number,
    k: number,
    to: Uint8Array,
    at: number,
  ) => {
    to[at] = 255 - Math.min(255, c + k);
    to[at + 1] = 255 - Math.min(255, mm + k);
    to[at + 2] = 255 - Math.min(255, y + k);
  };
  const colour = (r: number, col: number, to: Uint8Array, at: number) => {
    if (space.kind === 'grey') {
      const v = sample(r, col);
      to.fill(inverted ? 255 - v : v, at, at + 3);
    } else if (space.kind === 'rgb') {
      for (let i = 0; i < 3; i++) to[at + i] = sample(r, col * 3 + i);
    } else if (space.kind === 'cmyk') {
      cmyk(
        sample(r, col * 4),
        sample(r, col * 4 + 1),
        sample(r, col * 4 + 2),
        sample(r, col * 4 + 3),
        to,
        at,
      );
    } else {
      const n = space.base === 'grey' ? 1 : space.base === 'rgb' ? 3 : 4;
      const from = sample(r, col) * n;
      const t = space.table;
      if (space.base === 'grey') to.fill(t[from] ?? 0, at, at + 3);
      else if (space.base === 'rgb')
        for (let i = 0; i < 3; i++) to[at + i] = t[from + i] ?? 0;
      else
        cmyk(
          t[from] ?? 0,
          t[from + 1] ?? 0,
          t[from + 2] ?? 0,
          t[from + 3] ?? 0,
          to,
          at,
        );
    }
  };
  return { sample, colour, inverted };
}

/** A whole picture of plain samples as red, green and blue, or null. */
export function readSamples(
  doc: PdfDocument,
  stream: Stream,
  space: Colours,
  width: number,
  height: number,
): Uint8Array | null {
  const { dict } = stream;
  const bits = int(
    doc.resolve(dict.get('BitsPerComponent') ?? dict.get('BPC') ?? null),
  );
  const read = samplesOf(doc, stream, space, width, height, bits);
  if (!read) return null;
  const rgb = new Uint8Array(width * height * 3);
  for (let r = 0, at = 0; r < height; r++)
    for (let col = 0; col < width; col++, at += 3) read.colour(r, col, rgb, at);
  return rgb;
}

/** A PNG of 8-bit samples: grey (1), grey and alpha (2), or RGB (3). */
function png(
  width: number,
  height: number,
  channels: 1 | 2 | 3,
  rows: (row: number, out: Uint8Array) => void,
): Uint8Array {
  const stride = width * channels;
  const raw = new Uint8Array((stride + 1) * height);
  const line = new Uint8Array(stride);
  for (let r = 0; r < height; r++) {
    rows(r, line);
    raw.set(line, r * (stride + 1) + 1);
  }
  const chunk = (type: string, data: Uint8Array): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(data, crc32(Buffer.from(type, 'latin1'))), 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = channels === 1 ? 0 : channels === 2 ? 4 : 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 3 })),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

/** The part of a picture's pixels a region shows, when it is drawn square to the sheet. */
function windowOf(
  m: readonly number[],
  width: number,
  height: number,
  region: Box,
): { c0: number; c1: number; r0: number; r1: number } | null {
  const [a, b, c, d, e, f] = m as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (Math.abs(b) > 1e-9 || Math.abs(c) > 1e-9 || !a || !d)
    return { c0: 0, c1: width, r0: 0, r1: height };
  // x = a u + e, y = d v + f, with v = 1 at the first row.
  const u0 = (region.x0 - e) / a;
  const u1 = (region.x1 - e) / a;
  const v0 = (region.y0 - f) / d;
  const v1 = (region.y1 - f) / d;
  const c0 = Math.max(0, Math.floor(Math.min(u0, u1) * width) - 1);
  const c1 = Math.min(width, Math.ceil(Math.max(u0, u1) * width) + 1);
  const r0 = Math.max(0, Math.floor((1 - Math.max(v0, v1)) * height) - 1);
  const r1 = Math.min(height, Math.ceil((1 - Math.min(v0, v1)) * height) + 1);
  return c1 > c0 && r1 > r0 ? { c0, c1, r0, r1 } : null;
}

/**
 * A picture of the sheet drawn from its image object, cut to `region` where
 * that is cheap, or null when it cannot be drawn: an inline picture, a
 * format this reader does not decode (fax, JBIG2, JPEG 2000, a CMYK JPEG),
 * or one too large.
 */
export function drawPicture(
  doc: PdfDocument,
  picture: Picture,
  region: Box,
): DrawnPicture | null {
  if (picture.object === undefined || picture.matrix?.length !== 6) return null;
  const stream = doc.resolve(new Ref(picture.object, 0));
  if (!(stream instanceof Stream)) return null;
  const dict = stream.dict;
  const width = int(doc.resolve(dict.get('Width') ?? dict.get('W') ?? null));
  const height = int(doc.resolve(dict.get('Height') ?? dict.get('H') ?? null));
  if (width <= 0 || height <= 0 || width * height > MAX_PIXELS) return null;
  const m = picture.matrix;
  const across = Math.hypot(m[0] as number, m[1] as number);
  const down = Math.hypot(m[2] as number, m[3] as number);
  const pxPerPt = Math.max(
    across > 0 ? width / across : 0,
    down > 0 ? height / down : 0,
  );
  // The unit square with its first row at the top, to the picture's own.
  const flip = [1, 0, 0, -1, 0, 1];
  const mask = doc.resolve(dict.get('ImageMask') ?? dict.get('IM') ?? null);
  const stencil = mask === true;
  const space = stencil
    ? ({ kind: 'grey' } as Colours)
    : coloursOf(doc, dict.get('ColorSpace') ?? dict.get('CS') ?? null);
  const filters = filtersOf(doc, dict);
  try {
    if (
      filters.length === 1 &&
      (filters[0] === 'DCTDecode' || filters[0] === 'DCT')
    ) {
      // A JPEG a viewer reads as it is, unless its colours are print inks.
      if (!space || (space.kind !== 'grey' && space.kind !== 'rgb'))
        return null;
      const bytes = doc.rawStream(stream);
      if (bytes.length * 4 > MAX_PICTURE_BYTES * 3) return null;
      return {
        href: `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`,
        matrix: compose(flip, m),
        pxPerPt,
      };
    }
    if (!space) return null;
    const bits = stencil
      ? 1
      : int(
          doc.resolve(dict.get('BitsPerComponent') ?? dict.get('BPC') ?? null),
        );
    const window = windowOf(m, width, height, region);
    if (!window) return null;
    const { c0, c1, r0, r1 } = window;
    const w = c1 - c0;
    const h = r1 - r0;
    const out: 1 | 2 | 3 = stencil ? 2 : space.kind === 'grey' ? 1 : 3;
    if (w * h * out > MAX_PICTURE_BYTES) return null;
    const read = samplesOf(doc, stream, space, width, r1, bits);
    if (!read) return null;
    const encoded = png(w, h, out, (row, line) => {
      const r = r0 + row;
      for (let x = 0; x < w; x++) {
        const col = c0 + x;
        if (stencil) {
          // A stencil paints where its sample is 0, unless decoded the other way.
          const painted = (read.sample(r, col) === 0) !== read.inverted;
          line[x * 2] = 0;
          line[x * 2 + 1] = painted ? 255 : 0;
        } else if (space.kind === 'grey') {
          const v = read.sample(r, col);
          line[x] = read.inverted ? 255 - v : v;
        } else read.colour(r, col, line, x * 3);
      }
    });
    if (encoded.length * 4 > MAX_PICTURE_BYTES * 3) return null;
    // The window's own square, inside the picture's unit square.
    const part = [w / width, 0, 0, -h / height, c0 / width, 1 - r0 / height];
    return {
      href: `data:image/png;base64,${Buffer.from(encoded).toString('base64')}`,
      matrix: compose(part, m),
      pxPerPt,
    };
  } catch (error) {
    // A format this reader does not decode, or damaged data: not drawn.
    if (error instanceof UnsupportedFilter) return null;
    if (error instanceof PdfSyntaxError) return null;
    throw error;
  }
}

/** A swatch picture with more pixels than this is not read for its colour. */
const MAX_SWATCH_PIXELS = 4_000_000;

/** At most this many of a swatch picture's pixels are looked at. */
const SWATCH_SAMPLES = 40_000;

/** A pixel whose channels spread this little is white, black or grey. */
const PIXEL_GREY = 40;

/** The share of a swatch's pixels in colour, and in its one colour. */
const SWATCH_COLOURED = 0.2;
const SWATCH_ONE_HUE = 0.6;

/** Two pixels within this many degrees of hue are shades of one colour. */
const SWATCH_HUE = 20;

/** A JPEG swatch is drawn this many pixels across and down to read it. */
export const JPEG_CELL = { width: 120, height: 20 };

/** At most this many JPEG swatches are drawn to read their colours. */
export const MAX_JPEG_SWATCHES = 400;

function hueOf(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const spread = max - Math.min(r, g, b);
  if (spread === 0) return 0;
  if (max === r) return 60 * (((g - b) / spread + 6) % 6);
  if (max === g) return 60 * ((b - r) / spread + 2);
  return 60 * ((r - g) / spread + 4);
}

/**
 * The one colour of a swatch's pixels, given as RGB triples or with an
 * alpha after each: the commonest pixel in colour, when most of the
 * coloured pixels are shades of it. Null when few pixels have colour, or
 * they have many, as in a logo or a photo.
 */
export function pixelColour(
  pixels: Uint8Array,
  channels: 3 | 4,
): number | null {
  const counts = new Map<number, number>();
  const hues: number[] = [];
  let looked = 0;
  for (let at = 0; at + 2 < pixels.length; at += channels) {
    const r = pixels[at] as number;
    const g = pixels[at + 1] as number;
    const b = pixels[at + 2] as number;
    looked++;
    if (Math.max(r, g, b) - Math.min(r, g, b) <= PIXEL_GREY) continue;
    const c = (r << 16) | (g << 8) | b;
    counts.set(c, (counts.get(c) ?? 0) + 1);
    hues.push(hueOf(r, g, b));
  }
  if (!hues.length || hues.length < looked * SWATCH_COLOURED) return null;
  let colour = 0;
  let most = 0;
  for (const [c, n] of counts)
    if (n > most) {
      most = n;
      colour = c;
    }
  const hue = hueOf((colour >> 16) & 255, (colour >> 8) & 255, colour & 255);
  let near = 0;
  for (const h of hues) {
    const turn = Math.abs(h - hue) % 360;
    if (Math.min(turn, 360 - turn) <= SWATCH_HUE) near++;
  }
  return near >= hues.length * SWATCH_ONE_HUE ? colour : null;
}

/**
 * The pixels of a picture the size of a legend sample, read to find its
 * colour: RGB triples, at most a few tens of thousands, for a picture this
 * reader decodes; the JPEG's bytes, for a JPEG a viewer reads as it is; or
 * null for a picture with no colour of its own (grey, a stencil) or one it
 * does not read.
 */
export function swatchPixels(
  doc: PdfDocument,
  picture: Picture,
): { rgb: Uint8Array } | { jpeg: Uint8Array } | null {
  if (picture.object === undefined) return null;
  try {
    const stream = doc.resolve(new Ref(picture.object, 0));
    if (!(stream instanceof Stream)) return null;
    const dict = stream.dict;
    if (doc.resolve(dict.get('ImageMask') ?? dict.get('IM') ?? null) === true)
      return null;
    const width = int(doc.resolve(dict.get('Width') ?? dict.get('W') ?? null));
    const height = int(
      doc.resolve(dict.get('Height') ?? dict.get('H') ?? null),
    );
    if (width <= 0 || height <= 0 || width * height > MAX_SWATCH_PIXELS)
      return null;
    const space = coloursOf(
      doc,
      dict.get('ColorSpace') ?? dict.get('CS') ?? null,
    );
    if (!space || space.kind === 'grey') return null;
    if (space.kind === 'palette' && space.base === 'grey') return null;
    const filters = filtersOf(doc, dict);
    if (filters.some((f) => f === 'DCTDecode' || f === 'DCT')) {
      // Drawn as it is, as `render` draws it, unless its colours are inks.
      if (filters.length !== 1 || space.kind !== 'rgb') return null;
      return { jpeg: doc.rawStream(stream) };
    }
    const bits = int(
      doc.resolve(dict.get('BitsPerComponent') ?? dict.get('BPC') ?? null),
    );
    if (bits !== 8 && !(space.kind === 'palette' && [1, 2, 4].includes(bits)))
      return null;
    const inks = space.kind === 'palette' ? 1 : space.kind === 'rgb' ? 3 : 4;
    const stride = Math.ceil((width * inks * bits) / 8);
    const data = doc.streamBytes(stream);
    if (data.length < stride * height) return null;
    const top = (1 << bits) - 1;
    const step = Math.max(1, Math.sqrt((width * height) / SWATCH_SAMPLES));
    const out: number[] = [];
    const cmyk = (c: number, m: number, y: number, k: number) =>
      out.push(
        255 - Math.min(255, c + k),
        255 - Math.min(255, m + k),
        255 - Math.min(255, y + k),
      );
    for (let y = 0; y < height; y += step)
      for (let x = 0; x < width; x += step) {
        const at = Math.floor(y) * stride;
        const c = Math.floor(x);
        if (space.kind === 'rgb') {
          for (let i = 0; i < 3; i++) out.push(data[at + c * 3 + i] as number);
          continue;
        }
        if (space.kind === 'cmyk') {
          const p = at + c * 4;
          cmyk(
            data[p] as number,
            data[p + 1] as number,
            data[p + 2] as number,
            data[p + 3] as number,
          );
          continue;
        }
        const bit = c * bits;
        const index =
          bits === 8
            ? (data[at + c] as number)
            : ((data[at + (bit >> 3)] as number) >> (8 - bits - (bit & 7))) &
              top;
        const t = space.table;
        if (space.base === 'rgb')
          for (let i = 0; i < 3; i++) out.push(t[index * 3 + i] ?? 0);
        else
          cmyk(
            t[index * 4] ?? 0,
            t[index * 4 + 1] ?? 0,
            t[index * 4 + 2] ?? 0,
            t[index * 4 + 3] ?? 0,
          );
      }
    return { rgb: Uint8Array.from(out) };
  } catch (error) {
    if (error instanceof UnsupportedFilter) return null;
    if (error instanceof PdfSyntaxError) return null;
    throw error;
  }
}

/**
 * JPEG swatches drawn each in a cell of its own, row by row, as an SVG for
 * the rasterizer to turn into pixels: one drawing reads them all.
 */
export function jpegSwatchSheet(jpegs: readonly Uint8Array[]): {
  svg: string;
  width: number;
  height: number;
  across: number;
} {
  const n = Math.min(jpegs.length, MAX_JPEG_SWATCHES);
  const across = Math.max(1, Math.min(n, 10));
  const down = Math.max(1, Math.ceil(n / across));
  const width = across * JPEG_CELL.width;
  const height = down * JPEG_CELL.height;
  const cells = jpegs.slice(0, n).map((bytes, i) => {
    const x = (i % across) * JPEG_CELL.width;
    const y = Math.floor(i / across) * JPEG_CELL.height;
    return `<image x="${x}" y="${y}" width="${JPEG_CELL.width}" height="${JPEG_CELL.height}" preserveAspectRatio="none" href="data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}"/>`;
  });
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${cells.join('')}</svg>`,
    width,
    height,
    across,
  };
}

/** The RGBA pixels of cell `i` of a JPEG swatch sheet `width` pixels wide. */
export function jpegCell(
  rgba: Uint8Array,
  width: number,
  across: number,
  i: number,
): Uint8Array {
  const x0 = (i % across) * JPEG_CELL.width;
  const y0 = Math.floor(i / across) * JPEG_CELL.height;
  const out = new Uint8Array(JPEG_CELL.width * JPEG_CELL.height * 4);
  for (let y = 0; y < JPEG_CELL.height; y++) {
    const from = ((y0 + y) * width + x0) * 4;
    out.set(
      rgba.subarray(from, from + JPEG_CELL.width * 4),
      y * JPEG_CELL.width * 4,
    );
  }
  return out;
}
