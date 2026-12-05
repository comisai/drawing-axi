// Two made-up sheets of one floor for `labels --count` and `bill --counts`:
// a floor plan at 1:100 and a part of it again at 1:50, with fixtures marked
// by abbreviations in CAD stroke-font text, riser tags in circles with their
// size under them, a fitting box too large to be a tag frame, and a legend.
// Nothing here comes from a real drawing.

import { buildPdf, type Comment, Content } from './pdf.ts';

const WIDTH = 600;
const HEIGHT = 400;

/**
 * The 1:50 sheet lies on the 1:100 sheet by this fit: a point (x, y) of it
 * is at (A x + TX, A y + TY) there, as an overlap saves it.
 */
export const FIT = { a: 0.5, b: 0, tx: 50, ty: 20 };

/** A detail point laid on the floor sheet. */
const laid = (x: number, y: number): [number, number] => [
  FIT.a * x + FIT.tx,
  FIT.a * y + FIT.ty,
];
/** The detail point that lands on a floor point. */
const onDetail = (x: number, y: number): [number, number] => [
  (x - FIT.tx) / FIT.a,
  (y - FIT.ty) / FIT.a,
];

/** Where things are written, in sheet points from the top left. */
export const LABEL_COUNTS = {
  /** Floor drains on the floor sheet; the first is written twice at one place. */
  drains: [
    [100, 100],
    [200, 100],
    [300, 100],
  ] as Array<[number, number]>,
  /** A floor drain written another way. */
  variant: [400, 100] as [number, number],
  /** A drain in the legend, at its caption. */
  legendDrain: [500, 350] as [number, number],
  /** The legend box a summary of the floor sheet saves. */
  legendBox: [480, 330, 590, 390],
  /** Riser tags in circles: R1 over Ø110 twice, R1 over Ø75 once. */
  risers: [
    [100, 250, 'Ø110'],
    [160, 250, 'Ø110'],
    [220, 250, 'Ø75'],
  ] as Array<[number, number, string]>,
  /** An R1 with no circle round it. */
  bareRiser: [300, 250] as [number, number],
  /** R2 and Ø50 in a box 40 points wide, five times their text height: a fitting, not a tag frame. */
  boxed: [420, 250] as [number, number],
  /** On the 1:50 sheet: two drains the floor sheet shows too, and one it does not. */
  detailDrains: [onDetail(200, 100), onDetail(300, 100), [100, 300]] as Array<
    [number, number]
  >,
};

/** Where the detail's own drain lies on the floor sheet. */
export const DETAIL_ONLY_ON_FLOOR = laid(100, 300);

/** Stroke-font text centred on a point. */
const at = (text: string, x: number, y: number): Comment => ({
  text,
  x0: x - 3 * text.length,
  y0: y - 4,
  x1: x + 3 * text.length,
  y1: y + 4,
});

/** A circle of many sides, closed. */
function circle(c: Content, cx: number, cy: number, r: number): void {
  const points: Array<[number, number]> = [];
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * 2 * Math.PI;
    points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  c.polyline(points, 's');
}

export function floorSheet(): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  c.layer('WALLS').pen(0x000000, 0.5);
  c.polyline(
    [
      [40, 40],
      [560, 40],
      [560, 320],
      [40, 320],
    ],
    's',
  );
  c.end();
  const L = LABEL_COUNTS;
  for (const [x, y] of L.drains) comments.push(at('FD', x, y));
  // Exported twice at one place, as a CAD plot sometimes does.
  comments.push(at('FD', (L.drains[0]?.[0] ?? 0) + 0.5, L.drains[0]?.[1] ?? 0));
  comments.push(at('F.D.', ...L.variant));
  comments.push(at('FD', ...L.legendDrain));
  comments.push(at('FLOOR DRAIN', L.legendDrain[0] + 50, L.legendDrain[1]));
  c.layer('TAGS').pen(0x000000, 0.35);
  for (const [x, y, size] of L.risers) {
    circle(c, x, y + 5, 15);
    comments.push(at('R1', x, y));
    comments.push(at(size, x, y + 11));
  }
  comments.push(at('R1', ...L.bareRiser));
  comments.push(at('Ø110', L.bareRiser[0], L.bareRiser[1] + 11));
  c.square(L.boxed[0], L.boxed[1] + 5, 40);
  comments.push(at('R2', ...L.boxed));
  comments.push(at('Ø50', L.boxed[0], L.boxed[1] + 11));
  c.end();
  return buildPdf([{ width: WIDTH, height: HEIGHT, content: c, comments }]);
}

export function detailSheet(): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  c.layer('WALLS').pen(0x000000, 0.5);
  c.polyline(
    [
      [20, 20],
      [580, 20],
      [580, 380],
      [20, 380],
    ],
    's',
  );
  c.end();
  for (const [x, y] of LABEL_COUNTS.detailDrains) comments.push(at('FD', x, y));
  return buildPdf([{ width: WIDTH, height: HEIGHT, content: c, comments }]);
}
