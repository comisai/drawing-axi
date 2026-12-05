// A made-up sprinkler plan for `symbols` near_labels: heads drawn in two
// styles at one centre with a type written beside most of them in CAD
// stroke-font text, lone discs, valves, a long note, a label far from any
// symbol and a font-text label the plot's own text outranks. Nothing here
// comes from a real drawing.

import { buildPdf, type Comment, Content } from './pdf.ts';

const WIDTH = 600;
const HEIGHT = 400;

const RING = 6;
const DISC = 2.5;
const RAY = 7;
const SQUARE = 9;

/** Where each thing is drawn, and what is written beside it. */
export const NEAR = {
  /** A blue ring round a red disc; K=8.0 beside the first 4, EC under the first. */
  ringed: [60, 120, 180, 240, 300],
  ringedY: 100,
  /** Green rays round a red disc; K=5.6 beside the first 2. */
  rayed: [60, 120, 180],
  rayedY: 200,
  /** Lone red discs: UP beside the first, a long note beside the second, font text beside the third. */
  discs: [60, 120, 180],
  discsY: 300,
  /** Black squares on another layer, GV beside each. */
  valves: [400, 460],
  valvesY: 100,
  /** A label more than 10 mm on paper from every symbol. */
  far: [520, 330],
};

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

/** Stroke-font text 12 points wide from x, its middle at y. */
const beside = (text: string, x: number, y: number): Comment => ({
  text,
  x0: x,
  y0: y - 3,
  x1: x + 4 * text.length,
  y1: y + 3,
});

export function nearLabelsDrawing(): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  c.layer('HEADS');
  NEAR.ringed.forEach((x, i) => {
    const y = NEAR.ringedY;
    c.pen(0x0000ff, 0.5);
    circle(c, x, y, RING);
    c.pen(0xff0000, 0.1);
    disc(c, x, y, DISC);
    if (i < 4) comments.push(beside('K=8.0', x + 10, y));
    if (i === 0) comments.push(beside('EC', x - 4, y + 12));
  });
  NEAR.rayed.forEach((x, i) => {
    const y = NEAR.rayedY;
    c.pen(0x00aa00, 0.25);
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ] as Array<[number, number]>)
      c.line(
        x + dx * (DISC + 1),
        y + dy * (DISC + 1),
        x + dx * RAY,
        y + dy * RAY,
      );
    c.pen(0xff0000, 0.1);
    disc(c, x, y, DISC);
    if (i < 2) comments.push(beside('K=5.6', x + 10, y));
  });
  NEAR.discs.forEach((x) => {
    c.pen(0xff0000, 0.1);
    disc(c, x, NEAR.discsY, DISC);
  });
  c.end();
  const [up, note, font] = NEAR.discs as [number, number, number];
  comments.push(beside('UP', up + 8, NEAR.discsY));
  comments.push(beside('SEE NOTE 4 FOR EVERY HEAD', note + 8, NEAR.discsY));
  // Font text on a sheet of stroke-font text is the background plan.
  c.text('K=9.9', font + 8, NEAR.discsY + 3, 6);
  c.layer('VALVES');
  c.pen(0x000000, 0.35);
  for (const x of NEAR.valves) {
    c.square(x, NEAR.valvesY, SQUARE);
    comments.push(beside('GV', x + 10, NEAR.valvesY));
  }
  c.end();
  comments.push(beside('T1', NEAR.far[0] as number, NEAR.far[1] as number));
  return buildPdf([{ width: WIDTH, height: HEIGHT, content: c, comments }]);
}
