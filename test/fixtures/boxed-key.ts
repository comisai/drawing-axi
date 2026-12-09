// Made-up 1:100 sheets with a symbol key in the drawing's field, for an
// --exclude box that holds the whole key. The key is a column of three
// captioned samples in a frame, drawn with one pen: a filled disc, a ring,
// and a small disc in a ring a hair larger. The sheet's other black lines
// (walls, frame, the plan's symbols) are drawn with other pens, so the whole
// sheet holds several black line styles and the key's box holds one: a box
// read on its own would take the samples' fills into their outline's style.
// Captions are in English on the right, or in Hebrew on the left as CAD
// writes it (stroke-font text kept as comments). With `inLegend`, the
// samples are rows of the line legend instead, under its hot and cold water
// rows. Every line, label and number here is invented.

import { circle, disc } from './cut-key.ts';
import { buildPdf, type Comment, Content } from './pdf.ts';

/** Points per metre at 1:100. */
const M100 = ((72 / 25.4) * 1000) / 100;
const A3 = { width: 1190.55, height: 841.89 };

/** The captions in each convention. */
export const BOXED_KEY_CAPTIONS = {
  en: ['Type A head', 'Type B head', 'Type D head'],
  he: ['ראש סוג א', 'ראש סוג ב', 'ראש סוג ד'],
} as const;

/** What the sheets hold. */
export const BOXED_KEY = {
  /** An --exclude box that holds the whole key. */
  key: '30,30,330,180',
  /** An --exclude box that holds the key and more of the field round it. */
  keyWide: '25,25,400,240',
  /** An --exclude box that holds the line legend, with `inLegend`. */
  legend: '885,80,1175,250',
  /** The line legend's box, as --legend gives it, with `inLegend`. */
  legendGiven: '890,90,1100,180',
  /**
   * An --exclude box drawn tight round the legend, with `inLegend`: its
   * lower edge runs through the ring sample, below the legend's box, whose
   * middle stays outside.
   */
  tight: '885,85,1105,187',
  /**
   * --exclude boxes whose lower edge runs through the plan's row of rings
   * (their middles at y 486.8): above the middles, and below them.
   */
  ringsOut: '100,420,700,485',
  ringsIn: '100,420,700,489',
  /** An --exclude box round the title block, clear of the key. */
  title: '885,635,1175,755',
  /** Placed on the plan, of each sample's kind. */
  placed: { disc: 4, ring: 3, ringed: 2 },
} as const;

/** A small disc in a ring a hair larger: the fill and the ring touch. */
function ringed(c: Content, cx: number, cy: number, r: number): void {
  disc(c, cx, cy, 0.5 * r);
  circle(c, cx, cy, 0.75 * r);
}

/** Stroke-font text, as CAD writes Hebrew: a comment over its place. */
const shx = (text: string, x: number, y: number, size: number): Comment => ({
  text,
  x0: x,
  y0: y - size,
  x1: x + text.length * size * 0.55,
  y1: y,
});

/**
 * A plan with walls, a cold water run and its legend in a right strip, and,
 * with `key`, the symbol key in the field: captions on the right in English,
 * on the left in Hebrew. With `inLegend`, the samples are rows of the line
 * legend instead, under the cold water row, captions on the right. The plan
 * places BOXED_KEY.placed of each kind.
 */
export function boxedKeySheet({
  lang = 'en',
  key = true,
  inLegend = false,
}: {
  lang?: 'en' | 'he';
  key?: boolean;
  inLegend?: boolean;
} = {}): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  const write = (text: string, x: number, y: number, size: number) => {
    if (lang === 'he') comments.push(shx(text, x, y, size));
    else c.text(text, x, y, size);
  };
  // Frame and title strip, with a fine pen.
  c.grey(0, 0.35);
  c.polyline(
    [
      [20, 20],
      [A3.width - 20, 20],
      [A3.width - 20, A3.height - 20],
      [20, A3.height - 20],
    ],
    's',
  );
  c.line(880, 20, 880, A3.height - 20);
  // Walls.
  const ox = 80;
  const oy = 260;
  const pt = (x: number, y: number): [number, number] => [
    ox + x * M100,
    oy + y * M100,
  ];
  c.grey(0, 1.4);
  c.polyline([pt(0, 0), pt(26, 0), pt(26, 18), pt(0, 18)], 's');
  // Cold water, and its legend row.
  c.pen(0x0040d9, 1.2);
  c.polyline([pt(2, 2), pt(2, 16), pt(8, 16)]);
  c.grey(0, 1);
  c.text('LEGEND', 900, 100, 11);
  c.pen(0x0040d9, 1.2);
  c.line(900, 140, 950, 140);
  c.text('Cold water', 960, 143, 9);
  // Title and scale.
  c.grey(0, 1);
  c.polyline(
    [
      [890, 640],
      [1170, 640],
      [1170, 750],
      [890, 750],
    ],
    's',
  );
  c.text('GROUND FLOOR SPRINKLER PLAN', 900, 670, 11);
  c.text('SCALE 1:100', 900, 690, 9);
  // The plan's symbols, with a light pen.
  const r = 0.2 * M100;
  c.pen(0x000000, 0.25);
  for (let i = 0; i < BOXED_KEY.placed.disc; i++)
    disc(c, ...pt(4 + 4 * i, 4), r);
  for (let i = 0; i < BOXED_KEY.placed.ring; i++)
    circle(c, ...pt(4 + 4 * i, 8), r);
  for (let i = 0; i < BOXED_KEY.placed.ringed; i++)
    ringed(c, ...pt(4 + 4 * i, 12), r);
  if (!key) return buildPdf([{ ...A3, content: c, comments }]);
  if (inLegend) {
    // A hot water run and its legend row, so the legend is read as one.
    c.pen(0xd91a1a, 1.2);
    c.polyline([pt(3, 3), pt(3, 15), pt(11, 15)]);
    c.line(900, 120, 950, 120);
    c.grey(0, 1);
    write(lang === 'he' ? 'מים חמים' : 'Hot water', 960, 123, 9);
    // The samples as legend rows, with one heavier pen.
    c.pen(0x000000, 0.5);
    disc(c, 925, 165, r);
    circle(c, 925, 190, r);
    ringed(c, 925, 215, r);
    c.grey(0, 1);
    BOXED_KEY_CAPTIONS[lang].forEach((t, i) => {
      write(t, 960, 168 + i * 25, 9);
    });
    return buildPdf([{ ...A3, content: c, comments }]);
  }
  // The key: a frame, a title, and a sample of each kind, all with one
  // heavier pen.
  c.pen(0x000000, 0.5);
  c.polyline(
    [
      [40, 40],
      [320, 40],
      [320, 170],
      [40, 170],
    ],
    's',
  );
  c.text('SYMBOLS', 60, 60, 9);
  const sx = lang === 'he' ? 280 : 80;
  c.pen(0x000000, 0.5);
  disc(c, sx, 90, r);
  circle(c, sx, 115, r);
  ringed(c, sx, 140, r);
  c.grey(0, 1);
  const cx = lang === 'he' ? 215 : sx + 16;
  BOXED_KEY_CAPTIONS[lang].forEach((t, i) => {
    write(t, cx, 93 + i * 25, 8);
  });
  return buildPdf([{ ...A3, content: c, comments }]);
}
