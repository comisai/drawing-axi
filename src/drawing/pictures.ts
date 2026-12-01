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
type Colours =
  | { kind: 'grey' }
  | { kind: 'rgb' }
  | { kind: 'cmyk' }
  | { kind: 'palette'; base: 'grey' | 'rgb' | 'cmyk'; table: Uint8Array };

/** The colour space a picture names, or null when it is not drawn here. */
function coloursOf(doc: PdfDocument, space: Obj): Colours | null {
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
    return { kind: 'palette', base: base.kind, table };
  }
  return null;
}

/** The filters a stream names, in order. */
function filtersOf(doc: PdfDocument, dict: Dict): string[] {
  const o = doc.resolve(dict.get('Filter') ?? dict.get('F') ?? null);
  return (Array.isArray(o) ? o : [o])
    .map((f) => doc.resolve(f))
    .filter((f): f is Name => f instanceof Name)
    .map((f) => f.name);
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
    if (![1, 2, 4, 8, 16].includes(bits)) return null;
    const inks =
      space.kind === 'palette' || space.kind === 'grey'
        ? 1
        : space.kind === 'rgb'
          ? 3
          : 4;
    const stride = Math.ceil((width * inks * bits) / 8);
    const window = windowOf(m, width, height, region);
    if (!window) return null;
    const { c0, c1, r0, r1 } = window;
    const w = c1 - c0;
    const h = r1 - r0;
    const out: 1 | 2 | 3 = stencil ? 2 : space.kind === 'grey' ? 1 : 3;
    if (w * h * out > MAX_PICTURE_BYTES) return null;
    const data = doc.streamBytes(stream);
    if (data.length < stride * r1) return null;
    const decode = doc.numbers(dict.get('Decode') ?? dict.get('D'));
    const inverted =
      decode.length >= 2 && (decode[0] as number) > (decode[1] as number);
    const top = (1 << bits) - 1;
    /** Sample `k` of row `r`, scaled to 0..255; a palette index as it is. */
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
    const encoded = png(w, h, out, (row, line) => {
      const r = r0 + row;
      for (let x = 0; x < w; x++) {
        const col = c0 + x;
        if (stencil) {
          // A stencil paints where its sample is 0, unless decoded the other way.
          const painted = (sample(r, col) === 0) !== inverted;
          line[x * 2] = 0;
          line[x * 2 + 1] = painted ? 255 : 0;
        } else if (space.kind === 'grey') {
          const v = sample(r, col);
          line[x] = inverted ? 255 - v : v;
        } else if (space.kind === 'rgb') {
          for (let i = 0; i < 3; i++) line[x * 3 + i] = sample(r, col * 3 + i);
        } else if (space.kind === 'cmyk') {
          cmyk(
            sample(r, col * 4),
            sample(r, col * 4 + 1),
            sample(r, col * 4 + 2),
            sample(r, col * 4 + 3),
            line,
            x * 3,
          );
        } else {
          const n = space.base === 'grey' ? 1 : space.base === 'rgb' ? 3 : 4;
          const at = sample(r, col) * n;
          const t = space.table;
          if (space.base === 'grey') line.fill(t[at] ?? 0, x * 3, x * 3 + 3);
          else if (space.base === 'rgb')
            for (let i = 0; i < 3; i++) line[x * 3 + i] = t[at + i] ?? 0;
          else
            cmyk(
              t[at] ?? 0,
              t[at + 1] ?? 0,
              t[at + 2] ?? 0,
              t[at + 3] ?? 0,
              line,
              x * 3,
            );
        }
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
