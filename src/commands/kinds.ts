// The kinds sheet of `symbols --kinds-out`: one picture of the sheet's symbol
// key and of one place of each kind, so that every kind is named from one
// look instead of a crop each.

import { writeFileSync } from 'node:fs';
import type { Io } from '../cli/table.ts';
import { type Box, MM_PER_PT, type Sheet } from '../drawing/model.ts';
import {
  type DrawnPicture,
  drawPicture,
  MAX_PICTURE_BYTES,
} from '../drawing/pictures.ts';
import { MAX_PNG_SIDE, renderPng } from '../drawing/png.ts';
import { escapeXml, PictureTooLarge, renderSvg } from '../drawing/svg.ts';
import { AxiError } from '../errors.ts';
import { plural } from '../output/views.ts';
import type { PdfDocument } from '../pdf/document.ts';
import { deadlineOf, NO_LAYER } from './common.ts';

/** One place of a kind, drawn as a tile with its caption. */
export interface KindTile {
  /** C1, C2… for a combined row; S1, S2… for a symbols row, by its place in the list. */
  tag: string;
  /** The middle of the kind's first place, in points. */
  x: number;
  y: number;
  /** The kind's longer side on paper, in mm. */
  side: number;
  count: number;
  shape: string;
  size: string;
  layer: string;
}

/** The most tiles on one kinds sheet, and the most of them for combined rows. */
export const KIND_TILES = 12;
export const COMBINED_TILES = 6;
/** A kind smaller than this on paper, in mm, is a dot or a tick: no tile. */
export const SMALLEST_KIND_MM = 1.5;

/** A tile's side and the room under it for its caption, in pixels. */
const TILE = 240;
const CAPTION = 48;
const COLUMNS = 4;
const WIDTH = TILE * COLUMNS;
/** The key is drawn at most this tall, in pixels. */
const KEY_MOST = 480;
/** Room between the key and the tiles, in pixels. */
const KEY_GAP = 8;
/** A tile shows this many times the kind's side, and at least this many points. */
const TILE_SIDES = 3;
const TILE_LEAST_PT = 28;
/** The most of the sheet's own pictures drawn in the key. */
const KEY_PICTURES = 200;
/** The most SVG text one kinds sheet holds; tiles past it are not drawn. */
const MAX_SVG_CHARS = 64 * 1024 * 1024;
/** Caption lengths, in characters. */
const TITLE_CHARS = 34;
const DETAIL_CHARS = 44;

// The whole picture fits within a PNG's largest side.
const ROWS = Math.ceil(KIND_TILES / COLUMNS);
if (KEY_MOST + KEY_GAP + ROWS * (TILE + CAPTION) > MAX_PNG_SIDE)
  throw new Error('the kinds sheet does not fit in one PNG');

const clip = (text: string, most: number): string => {
  const chars = [...text];
  return chars.length <= most ? text : `${chars.slice(0, most - 1).join('')}…`;
};

/**
 * A row's style for a caption: no `(no layer)@`, and a combined row's later
 * parts without the layer name they share with the first.
 */
export function shortStyle(layer: string): string {
  const parts = layer.split(' + ');
  const first = parts[0] ?? '';
  const at = first.search(/@#[0-9a-f]{6}/);
  const prefix = at < 0 ? null : first.slice(0, at + 1);
  return parts
    .map((p, i) =>
      i > 0 && prefix !== null && p.startsWith(prefix)
        ? p.slice(prefix.length)
        : p,
    )
    .join(' + ')
    .replaceAll(`${NO_LAYER}@`, '');
}

/** A picture drawn by renderSvg, placed at x, y in the kinds sheet. */
const placed = (svg: string, x: number, y: number): string => {
  const head = '<svg xmlns="http://www.w3.org/2000/svg"';
  if (!svg.startsWith(head)) throw new Error('unexpected SVG head');
  return `<svg x="${x}" y="${y}"${svg.slice(head.length)}`;
};

/** Four orange corners round the kind in the middle of its tile. */
function corners(x: number, y: number, side: number): string {
  const r = side / 2;
  const arm = Math.max(4, side / 4);
  const d = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]
    .map(([sx, sy]) => {
      const cx = x + (sx as number) * r;
      const cy = y + (sy as number) * r;
      return `M${cx - (sx as number) * arm} ${cy}L${cx} ${cy}L${cx} ${cy - (sy as number) * arm}`;
    })
    .join('');
  return `<path fill="none" stroke="#ff8c00" stroke-width="2" d="${d}"/>`;
}

export interface KindsSheetInput {
  io: Io;
  doc: PdfDocument;
  sheet: Sheet;
  /** The path to write, already checked to end in .png. */
  out: string;
  key: Box | null;
  tiles: readonly KindTile[];
}

/**
 * Write the kinds sheet and return its head line: the key with its captions
 * at the top, then a tile of each kind, captioned with its tag, count, shape,
 * size and style. Each tile is the kind's first place, three times its side.
 */
export function writeKindsSheet(input: KindsSheetInput): string {
  const { sheet, key, tiles } = input;
  const parts: string[] = [];
  let chars = 0;
  let y = 0;
  if (key) {
    const kw = key.x1 - key.x0;
    const kh = key.y1 - key.y0;
    const scale = Math.min(WIDTH / kw, KEY_MOST / kh);
    const width = Math.max(1, Math.min(WIDTH, Math.round(kw * scale)));
    // The key may be drawn as pictures: draw them, as `render` does.
    const inKey = sheet.pictures.filter(
      (b) =>
        b.x1 >= key.x0 && b.x0 <= key.x1 && b.y1 >= key.y0 && b.y0 <= key.y1,
    );
    const images: DrawnPicture[] = [];
    const notDrawn: Box[] = [];
    let bytes = 0;
    for (const p of inKey) {
      const one =
        images.length < KEY_PICTURES ? drawPicture(input.doc, p, key) : null;
      if (one && bytes + one.href.length <= MAX_PICTURE_BYTES) {
        images.push(one);
        bytes += one.href.length;
      } else notDrawn.push(p);
    }
    let picture: ReturnType<typeof renderSvg>;
    try {
      picture = renderSvg(sheet.strokes, sheet.labels, {
        ...key,
        pictures: notDrawn,
        images,
        fills: sheet.fills,
        width,
        labels: true,
        grid: false,
      });
    } catch (error) {
      if (error instanceof PictureTooLarge)
        throw new AxiError(
          'too_large',
          'The --key box is too much to draw in one picture. Choose a smaller --key, around the key alone.',
        );
      throw error;
    }
    parts.push(placed(picture.svg, 0, 0));
    chars += picture.svg.length;
    y = picture.height + KEY_GAP;
  }
  // On a CAD plot the labels are its stroke-font text; font text there is
  // mostly the background plan. A tile shows no labels, so a kind is seen
  // as it is drawn.
  let left = 0;
  tiles.forEach((t, i) => {
    const x = (i % COLUMNS) * TILE;
    const top = y + Math.floor(i / COLUMNS) * (TILE + CAPTION);
    const sidePt = t.side / MM_PER_PT;
    const half = Math.max((TILE_SIDES * sidePt) / 2, TILE_LEAST_PT / 2);
    const inner = TILE - 8;
    let drawn = false;
    if (chars <= MAX_SVG_CHARS)
      try {
        const picture = renderSvg(sheet.strokes, [], {
          x0: t.x - half,
          y0: t.y - half,
          x1: t.x + half,
          y1: t.y + half,
          fills: sheet.fills,
          width: inner,
          labels: false,
          grid: false,
        });
        parts.push(placed(picture.svg, x + 4, top));
        chars += picture.svg.length;
        const scale = inner / (2 * half);
        parts.push(
          corners(
            x + 4 + inner / 2,
            top + inner / 2,
            Math.max(8, sidePt * scale * 1.3),
          ),
        );
        drawn = true;
      } catch (error) {
        if (!(error instanceof PictureTooLarge)) throw error;
      }
    if (!drawn) {
      left++;
      parts.push(
        `<rect x="${x + 4}" y="${top}" width="${inner}" height="${inner}" fill="#f2f2f2"/>`,
        `<text x="${x + 12}" y="${top + inner / 2}" font-family="sans-serif" font-size="13" fill="#606060">too much to draw here</text>`,
      );
    }
    const style = shortStyle(t.layer);
    // The caption is clipped to its tile, so a long one never runs into the next.
    parts.push(
      `<svg x="${x}" y="${top + TILE - 8}" width="${TILE}" height="${CAPTION + 8}">`,
      `<text x="6" y="14" font-family="sans-serif" font-size="13" fill="#000000">${escapeXml(clip(`${t.tag} ×${t.count} ${t.shape}`, TITLE_CHARS))}</text>`,
      `<text x="6" y="30" font-family="sans-serif" font-size="11" fill="#444444">${escapeXml(clip(t.size, DETAIL_CHARS))}</text>`,
      `<text x="6" y="44" font-family="sans-serif" font-size="11" fill="#444444">${escapeXml(clip(style, DETAIL_CHARS))}</text>`,
      '</svg>',
    );
  });
  const height = Math.max(
    1,
    y +
      Math.ceil(tiles.length / COLUMNS) * (TILE + CAPTION) -
      (key && !tiles.length ? KEY_GAP : 0),
  );
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}">`,
    `<rect x="0" y="0" width="${WIDTH}" height="${height}" fill="#ffffff"/>`,
    ...parts,
    '</svg>',
  ].join('\n');
  const deadline = deadlineOf(input.io) ?? Infinity;
  const png = renderPng(svg, true, deadline - input.io.now().getTime());
  try {
    // Replaced each time, as --save is: the picture goes with the answer.
    writeFileSync(input.out, png);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new AxiError(
      'not_found',
      `The --kinds-out file cannot be written (${code ?? 'unknown error'}).`,
    );
  }
  if (!tiles.length)
    return `${input.out}: the key with its captions; no kind is large enough for a tile`;
  const combined = tiles.some((t) => t.tag.startsWith('C'));
  return `${input.out}: ${key ? 'the key with its captions, then ' : ''}one place of each of ${plural(tiles.length, 'kind')}, each tile ${combined ? 'a C (combined) or an S (symbols) row' : 'an S (symbols) row'} by its place in the list, with its count; orange corners mark the kind${left ? `. ${left} ${left === 1 ? 'tile holds' : 'tiles hold'} too much to draw` : ''}. Name each kind from ${key ? 'the key in this one picture' : "the sheet's key and this one picture"}; crop only a kind it leaves unclear`;
}
