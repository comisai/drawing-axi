// A made-up sprinkler plan for `symbols --kinds-out`: heads drawn in two
// styles at one centre (a blue ring round a red disc, and green rays round a
// red disc), black squares with a pipe under them, and a key table at the top whose samples
// and captions name the kinds. Nothing here comes from a real drawing.

import { buildPdf, Content } from './pdf.ts';

const WIDTH = 842;
const HEIGHT = 595;

/** What the plan holds, and where its key is. */
export const KINDS = {
  /** A blue ring round a red disc. */
  ringed: 10,
  /** Green rays round a red disc. */
  rayed: 6,
  /** Black squares on another layer. */
  squares: 8,
  /** A grey pipe runs 8 points under the plan's valves; the key has none. */
  pipeBelow: 8,
  /** The key table, x0,y0,x1,y1 in points. */
  key: '30,30,330,130',
  captions: ['PENDENT HEAD', 'SIDEWALL HEAD', 'VALVE'],
};

const RING = 6;
const DISC = 2.5;
const RAY = 7;
const SQUARE = 9;

/** A circle as four curves, stroked. */
function circle(c: Content, cx: number, cy: number, r: number): void {
  const k = 0.5523 * r;
  c.bezier(cx + r, cy, cx + r, cy + k, cx + k, cy + r, cx, cy + r);
  c.bezier(cx, cy + r, cx - k, cy + r, cx - r, cy + k, cx - r, cy);
  c.bezier(cx - r, cy, cx - r, cy - k, cx - k, cy - r, cx, cy - r);
  c.bezier(cx, cy - r, cx + k, cy - r, cx + r, cy - k, cx + r, cy);
}

/** A filled disc as a polygon of many sides. */
function disc(c: Content, cx: number, cy: number, r: number): void {
  const points: Array<[number, number]> = [];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * 2 * Math.PI;
    points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  c.polyline(points, 'f');
}

function ringed(c: Content, cx: number, cy: number): void {
  c.pen(0x0000ff, 0.5);
  circle(c, cx, cy, RING);
  c.pen(0xff0000, 0.1);
  disc(c, cx, cy, DISC);
}

function rayed(c: Content, cx: number, cy: number): void {
  c.pen(0x00aa00, 0.25);
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ] as Array<[number, number]>)
    c.line(
      cx + dx * (DISC + 1),
      cy + dy * (DISC + 1),
      cx + dx * RAY,
      cy + dy * RAY,
    );
  c.pen(0xff0000, 0.1);
  disc(c, cx, cy, DISC);
}

function square(c: Content, cx: number, cy: number): void {
  c.pen(0x000000, 0.35);
  c.square(cx, cy, SQUARE);
}

/** The sprinkler plan: key table at the top, heads and valves below. */
export function kindsDrawing(): Buffer {
  const c = new Content();
  // The key: a frame, one row per kind, a sample and a caption in each.
  c.layer('KEY');
  c.pen(0x000000, 0.35);
  c.polyline(
    [
      [30, 30],
      [330, 30],
      [330, 130],
      [30, 130],
    ],
    's',
  );
  c.end();
  c.layer('HEADS');
  ringed(c, 60, 55);
  rayed(c, 60, 80);
  c.end();
  c.layer('VALVES');
  square(c, 60, 105);
  c.end();
  KINDS.captions.forEach((caption, i) => {
    c.text(caption, 90, 58 + i * 25, 9);
  });
  // The plan.
  c.layer('HEADS');
  for (let i = 0; i < KINDS.ringed; i++) ringed(c, 120 + i * 60, 250);
  for (let i = 0; i < KINDS.rayed; i++) rayed(c, 120 + i * 60, 350);
  c.end();
  c.layer('VALVES');
  for (let i = 0; i < KINDS.squares; i++) square(c, 120 + i * 60, 450);
  c.end();
  c.layer('PIPES');
  c.pen(0x808080, 1);
  c.line(100, 450 + KINDS.pipeBelow, 600, 450 + KINDS.pipeBelow);
  c.end();
  return buildPdf([{ width: WIDTH, height: HEIGHT, content: c }]);
}

/** The key offers both plain parts as well as the combination. */
export function compositeKinds(split = false): Buffer {
  const c = new Content();
  c.layer('MARKS');
  c.pen(0x0000ff, 0.5);
  circle(c, 60, 55, RING);
  c.pen(0xff0000, 0.1);
  disc(c, 60, 80, DISC);
  ringed(c, 60, 105);
  for (let i = 0; i < (split ? 4 : 3); i++) {
    const x = 120 + 60 * i;
    c.pen(0x0000ff, 0.5);
    circle(c, x, 250, RING);
    c.pen(0xff0000, 0.1);
    disc(c, x, 250, split && i >= 2 ? 4 : DISC);
  }
  c.end();
  ['Ring', 'Disc', 'Combined'].forEach((caption, i) => {
    c.text(caption, 90, 58 + i * 25, 9);
  });
  return buildPdf([{ width: WIDTH, height: HEIGHT, content: c }]);
}

/** Same-size outer marks differ only in shape. Both enclose the same disc. */
export function shapedKinds(): Buffer {
  const c = new Content();
  c.layer('MARKS');
  const framed = (x: number, y: number) => {
    c.pen(0x0000ff, 0.5);
    c.square(x, y, 2 * RING);
    c.pen(0xff0000, 0.1);
    disc(c, x, y, DISC);
  };
  ringed(c, 60, 55);
  framed(60, 80);
  for (let i = 0; i < 2; i++) ringed(c, 120 + 60 * i, 250);
  for (let i = 0; i < 3; i++) framed(120 + 60 * i, 350);
  c.end();
  c.text('Round', 90, 58, 9);
  c.text('Square', 90, 83, 9);
  return buildPdf([{ width: WIDTH, height: HEIGHT, content: c }]);
}
