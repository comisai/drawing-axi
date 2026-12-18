// What one sheet of a drawing holds once it is read. All positions are in
// sheet coordinates: points from the top-left corner of the page as a viewer
// shows it, x to the right and y down.

export interface Layer {
  name: string;
  /** Switched off in the file's default view. */
  hidden: boolean;
}

export interface Stroke {
  /** Index into `Sheet.layers`, or -1 for content on no layer. */
  layer: number;
  /** 0xRRGGBB. */
  color: number;
  /** Line width in points. */
  width: number;
  /**
   * The dash pattern in points on the sheet, as on and off lengths joined by
   * dashes ("6-3"), empty for a solid line, or `BAND` for the line along the
   * middle of a thin filled band.
   */
  dash: string;
  /** x0, y0, x1, y1, ... along the polyline. */
  pts: number[];
}

export interface Fill {
  layer: number;
  color: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Enclosed area in square points. */
  area: number;
  /** A legend sample drawn as a picture of a pipe, read as a swatch. */
  picture?: true;
  /**
   * The four corners of the smallest box round the fill, as x0, y0, x1, y1,
   * ..., when that box is turned on the sheet and clearly smaller than the
   * box square to it: a pit drawn at an angle keeps its own size. Absent
   * otherwise.
   */
  turned?: number[];
  /**
   * The outline as drawn, x0, y0, x1, y1, ... in sheet points, closed or
   * not. Absent only on a fill made elsewhere than from the page.
   */
  pts?: number[];
  /**
   * Part of one filled path with the fill before it: a hole in it, by the
   * fill rule, or another piece of the same shape.
   */
  joined?: boolean;
  /** The path is filled by the even-odd rule; otherwise by the non-zero rule. */
  evenOdd?: boolean;
}

/**
 * A straight filled band kept for `area`: grey poché, or a band too wide to
 * be a pipe. `pts` is the oriented rectangle, closed, so a room is measured
 * to the band's edges. `width` is the thickness in sheet points.
 */
export interface WallBand {
  layer: number;
  color: number;
  width: number;
  pts: number[];
}

export type LabelSource = 'shx' | 'text' | 'note';

export interface Label {
  /** The text as a person reads it. */
  text: string;
  /** The text as the file stores it. */
  raw: string;
  /**
   * shx: text drawn with a CAD stroke font and kept as a comment;
   * text: text in a real font; note: a comment a person added.
   */
  source: LabelSource;
  layer: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Reads up or down the sheet instead of across it. */
  vertical: boolean;
  /**
   * The font's Unicode map failed the encoding recovery, or a stroke font's
   * PDF writer lost letters of it, so this text is not safe to use as a name
   * or to count. Absent when the text can be trusted.
   */
  unreliable?: boolean;
}

/** A box on the sheet, in points from the top-left corner. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A clip's outline: each ring as x, y, x, y, and how its inside is told. */
export interface ClipShape {
  rings: ReadonlyArray<readonly number[]>;
  evenOdd: boolean;
}

/** Where a picture is drawn, and what draws it. */
export interface Picture extends Box {
  /**
   * The image object's number in the file, and the matrix that takes its
   * unit square to the sheet: enough to draw the picture itself. Absent for
   * a picture written into the page's own content.
   */
  object?: number;
  matrix?: number[];
  /** The box it is cut to, by the sheet's edge or a clip, when one cuts it. */
  clip?: readonly [number, number, number, number];
  /** The clips it is drawn under that are no upright box. */
  shapes?: readonly ClipShape[];
  /**
   * The one colour a picture the size of a legend sample is drawn in, as
   * 0xRRGGBB: some exports draw a legend's samples as pictures of a pipe.
   * Absent for any other picture.
   */
  color?: number;
}

export interface Sheet {
  page: number;
  pages: number;
  width: number;
  height: number;
  layers: Layer[];
  strokes: Stroke[];
  fills: Fill[];
  /**
   * Straight filled bands, as the rectangle of their edges. A thin coloured
   * one is also a stroke with dash `band`. `area` uses those whose thickness
   * is a wall's.
   */
  wallBands: WallBand[];
  labels: Label[];
  /** Font labels left out because a shown glyph could not be decoded. */
  unreadableText: number;
  images: number;
  /** Where pictures are drawn, clipped to the sheet; at most a few thousand. */
  pictures: Picture[];
  /** How much of the sheet pictures cover, from 0 to 1. */
  pictureShare: number;
  /** Content the reader had to skip, in plain words. */
  skipped: string[];
}

export const colorHex = (color: number): string =>
  `#${color.toString(16).padStart(6, '0')}`;

/** #rgb or #rrggbb, with or without the hash; null when it is not a colour. */
export function parseColor(text: string): number | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
  if (!m) return null;
  const hex = m[1] as string;
  return Number.parseInt(
    hex.length === 3
      ? hex
          .split('')
          .map((c) => c + c)
          .join('')
      : hex,
    16,
  );
}

export const MM_PER_PT = 25.4 / 72;

/** A line width to the hundredth of a point, the step line styles are told apart by. */
export const widthKey = (width: number): number => Math.round(width * 100);

/**
 * The dash of a line read from a thin filled band, the way some programs
 * export a pipe: the line runs along the band's middle and is as wide as it.
 */
export const BAND = 'band';

/**
 * The selector word for walls kept from filled bands. The line runs along
 * the band's edges, and `area` reports the thickness. It is not a stroke.
 */
export const WALL = 'wall';

/**
 * The selector word for knock-out walls: a filled shape with a pale one
 * drawn over its inside, so the wall is the ring left between the two.
 * `area` reads the ring's two edges, as it reads a wall band's.
 */
export const KNOCKOUT = 'knock-out';

/** The word for a dash: "solid", "dash6-3" or "band". */
const dashWord = (dash: string): string =>
  dash === BAND ? BAND : dash ? `dash${dash}` : 'solid';

/** "w0.70 solid", "w0.35 dash6-3" or "w2.20 band": a stroke's width in points and its dash. */
export const styleText = (stroke: Stroke): string =>
  `w${(widthKey(stroke.width) / 100).toFixed(2)} ${dashWord(stroke.dash)}`;

/** A colour whose red, green and blue are within this much of each other is a grey. */
const GREY_SPREAD = 6;

export function isGrey(color: number): boolean {
  const r = (color >> 16) & 255;
  const g = (color >> 8) & 255;
  const b = color & 255;
  return Math.max(r, g, b) - Math.min(r, g, b) <= GREY_SPREAD;
}

/**
 * A colour so pale that it barely shows on paper: every channel at or above
 * this. Such fills are background tints, never pipes.
 */
const PALE = 0xd8;

export function isPale(color: number): boolean {
  return (
    ((color >> 16) & 255) >= PALE &&
    ((color >> 8) & 255) >= PALE &&
    (color & 255) >= PALE
  );
}
