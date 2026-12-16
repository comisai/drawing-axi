// Made-up sheets for `tags` frames, legend samples and risers, in two
// drawing conventions, and for `labels --count` leaving the legend out.
// - frames-a: tags in circles, squares and squares turned 45 degrees, a
//   legend column of those frames with captions to their right, risers
//   written as one label with UP or DN, and a line legend with a fixture's
//   mark beside its sample.
// - frames-b: tags in hexagons and a triangle, a legend column with captions
//   to the left of its samples, no sample of a triangle, and risers marked
//   with other words (RISE, DROP).
// Nothing here comes from a real drawing.

import { buildPdf, type Comment, Content } from './pdf.ts';

const WIDTH = 600;
const HEIGHT = 400;

type Point = [number, number];

/** Stroke-font text centred on a point, 6 points a character, 8 tall. */
export const at = (text: string, x: number, y: number): Comment => ({
  text,
  x0: x - 3 * text.length,
  y0: y - 4,
  x1: x + 3 * text.length,
  y1: y + 4,
});

/** A regular outline of n corners round a centre, the first at the given angle. */
function polygon(
  c: Content,
  cx: number,
  cy: number,
  r: number,
  n: number,
  start = 0,
): void {
  const points: Point[] = [];
  for (let i = 0; i < n; i++) {
    const a = start + (i / n) * 2 * Math.PI;
    points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  c.polyline(points, 's');
}

const circle = (c: Content, cx: number, cy: number, r: number) =>
  polygon(c, cx, cy, r, 32);
/** A square stood on its corner: a diamond, its corners r from the centre. */
const turned = (c: Content, cx: number, cy: number, r: number) =>
  polygon(c, cx, cy, r, 4);

/** A tag: its identifier over its size, both centred on x. */
function tag(
  comments: Comment[],
  id: string,
  size: string,
  x: number,
  y: number,
) {
  comments.push(at(id, x, y - 5), at(size, x, y + 6));
}

/** What frames-a holds, for the tests. */
export const FRAMES_A = {
  /** Soil stacks: numbers over \u00d8125 in circles. */
  circles: [100, 160, 220],
  /** A number with a sub-number over \u00d8110, in a circle. */
  subNumber: [280, 100] as Point,
  /** Balcony drains: letters over \u00d8110 in squares. */
  squares: [100, 160],
  /** A roof drain: a letter over \u00d8160 in a square turned 45 degrees. */
  diamond: [220, 180] as Point,
  /** A letter over a size with no frame: not a tag. */
  bareLetter: [300, 180] as Point,
  /** A number over a size with no frame: a tag only with --loose. */
  bareNumber: [360, 180] as Point,
  /** The line legend's box holds a floor drain mark at its sample. */
  legendDrain: [450, 244] as Point,
  /** Floor drains on the plan. */
  drains: [
    [100, 250],
    [160, 250],
  ] as Point[],
};

export function framesA(trap = false, conflict = false): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  const F = FRAMES_A;
  c.layer('WALLS').pen(0x000000, 0.5);
  c.polyline(
    [
      [40, 40],
      [400, 40],
      [400, 380],
      [40, 380],
    ],
    's',
  );
  c.end();
  c.layer('TAGS').pen(0x000000, 0.35);
  F.circles.forEach((x, i) => {
    circle(c, x, 100, 11);
    tag(comments, String(i + 1), '\u00d8125', x, 100);
  });
  circle(c, F.subNumber[0], F.subNumber[1], 11);
  tag(comments, '4-1', '\u00d8110', F.subNumber[0], F.subNumber[1]);
  F.squares.forEach((x, i) => {
    c.square(x, 180, 22);
    tag(comments, i ? 'B' : 'A', '\u00d8110', x, 180);
  });
  turned(c, F.diamond[0], F.diamond[1], 12);
  tag(comments, 'C', '\u00d8160', F.diamond[0], F.diamond[1]);
  tag(comments, 'D', '\u00d8110', F.bareLetter[0], F.bareLetter[1]);
  tag(comments, '5', '\u00d8110', F.bareNumber[0], F.bareNumber[1]);
  // A lone empty circle beside a word: no legend column, so no sample.
  circle(c, 100, 320, 11);
  comments.push(at('PUMP', 140, 320));
  // The legend: frames in a column, captions to their right.
  turned(c, 480, 60, 12);
  comments.push(at('TERRACE DRAIN', 540, 60));
  c.square(480, 100, 22);
  comments.push(at('WASTE STACK', 549, 100));
  circle(c, 480, 140, 11);
  comments.push(at('RAIN LEADER', 540, 140));
  if (conflict) {
    circle(c, 480, 180, 11);
    comments.push(at('OTHER STACK', 540, 180));
  }
  if (trap) {
    c.line(460, 20, 460, 200);
    for (const y of [60, 100, 140]) comments.push(at('NOTE', 445, y));
    circle(c, 480, 180, 12);
    tag(comments, '7', 'Ø125', 480, 180);
  }
  c.end();
  // Risers written as one label: one drawn twice at one place.
  comments.push(
    at('P-7 \u00d84" UP/DN', 100, 350),
    at('P-7 \u00d84" UP/DN', 100.5, 350),
    at('P-7\u00d84" UP', 250, 350),
    at('K-3 \u00d82" DN', 340, 350),
  );
  // Pipes, and a line legend naming them, with a drain's mark at a sample.
  c.layer('DRAIN').pen(0x00aa00, 1).line(60, 270, 380, 270).end();
  c.layer('WATER').pen(0x0000ff, 1).line(60, 290, 380, 290).end();
  c.layer('DRAIN').pen(0x00aa00, 1).line(430, 250, 470, 250).end();
  c.layer('VENT').pen(0xff0000, 1).line(60, 310, 380, 310).end();
  c.layer('WATER').pen(0x0000ff, 1).line(430, 275, 470, 275).end();
  c.layer('VENT').pen(0xff0000, 1).line(430, 300, 470, 300).end();
  comments.push(
    at('FLOOR DRAIN', 520, 250),
    at('COLD WATER', 520, 275),
    at('VENT PIPE', 520, 300),
  );
  comments.push(at('FD', ...F.legendDrain));
  for (const [x, y] of F.drains) comments.push(at('FD', x, y));
  return buildPdf([{ width: WIDTH, height: HEIGHT, content: c, comments }]);
}

export function framesB(): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  c.layer('WALLS').pen(0x000000, 0.5);
  c.polyline(
    [
      [40, 40],
      [400, 40],
      [400, 380],
      [40, 380],
    ],
    's',
  );
  c.end();
  c.layer('MARKS').pen(0x000000, 0.35);
  for (const [i, x] of [100, 160].entries()) {
    polygon(c, x, 100, 12, 6);
    tag(comments, `W${i + 1}`, '\u00d850', x, 100);
  }
  // A triangle round a tag, which the legend has no sample of.
  c.polyline(
    [
      [206, 192],
      [234, 192],
      [220, 166],
    ],
    's',
  );
  tag(comments, 'T1', '\u00d840', 220, 182);
  // The legend: frames in a column, captions to their left.
  polygon(c, 520, 60, 12, 6);
  comments.push(at('VENT STACK', 450, 60));
  turned(c, 520, 100, 12);
  comments.push(at('RAIN STACK', 450, 100));
  c.end();
  // Risers marked with this office's own words; the size comes first in one.
  comments.push(
    at('\u00d83" W-2 RISE', 100, 300),
    at('W-2 \u00d83" DROP', 220, 300),
  );
  return buildPdf([{ width: WIDTH, height: HEIGHT, content: c, comments }]);
}
