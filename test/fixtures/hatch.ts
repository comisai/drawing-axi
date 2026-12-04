// A made-up 1:50 sheet whose tanks are hatched in the cold-water colour:
// short parallel strokes side by side, which are no pipe. Every line, label
// and number here is invented.

import { buildPdf, Content } from './pdf.ts';

/** Points per metre at 1:50, and per millimetre on paper. */
const M50 = ((72 / 25.4) * 1000) / 50;
const MM = 72 / 25.4;
const A3 = { width: 1190.55, height: 841.89 };

/** What the hatched sheet holds. */
export const HATCHED = {
  /** A 10 m pipe, and two 8 m pipes side by side in a trench. */
  cold_m: 26,
  hot_m: 5,
  waste_m: 4,
  colour: '#0080ff',
  /** The 60 short strokes and the 12 long ones are two fields. */
  fields: 2,
  /** The legend's box, to leave its sample out of `measure`. */
  legend: '940,60,1120,190',
};

/**
 * A stroke from (x0, y0) to (x1, y1) drawn as three pieces, each a little off
 * the line and a little apart, as a plotted hatch often is.
 */
function zigzag(
  c: Content,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): void {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const ux = (x1 - x0) / length;
  const uy = (y1 - y0) / length;
  const third = length / 3;
  for (let i = 0; i < 3; i++) {
    const off = i === 1 ? 0.3 : -0.3;
    const a = i * third + (i ? 0.3 : 0);
    const b = (i + 1) * third - (i < 2 ? 0.3 : 0);
    c.line(
      x0 + ux * a - uy * off,
      y0 + uy * a + ux * off,
      x0 + ux * b - uy * off,
      y0 + uy * b + ux * off,
    );
  }
}

/**
 * The cold-water plan: a 10 m pipe in two legs labelled Ø63; a 6 m by 3 m
 * tank hatched with 60 strokes at 45 degrees, 3 mm apart along its sides; a
 * second tank with 12 long strokes at 72 degrees, 4 mm apart; and two 8 m
 * pipes 3 mm apart. All are 0.5 pt lines in the legend's cold-water blue.
 */
export function hatchedSheet(): Buffer {
  const c = new Content();
  // The pipe: 6 m along, then 4 m down.
  c.pen(0x0080ff, 0.5);
  c.polyline([
    [60, 100],
    [60 + 6 * M50, 100],
    [60 + 6 * M50, 100 + 4 * M50],
  ]);
  c.text('Ø63', 120, 97, 7);
  // The first tank, its outline in grey.
  const tx = 60;
  const ty = 420;
  const tw = 6 * M50;
  const th = 3 * M50;
  c.grey(0.5, 0.7);
  c.polyline(
    [
      [tx, ty],
      [tx + tw, ty],
      [tx + tw, ty + th],
      [tx, ty + th],
    ],
    's',
  );
  // Lines x + y = k, 3 mm apart along the sides, clipped to the tank.
  c.pen(0x0080ff, 0.5);
  const step = 3 * MM;
  for (let i = 0; i < 60; i++) {
    const k = tx + ty + (i + 0.5) * step;
    const xa = Math.max(tx, k - (ty + th));
    const xb = Math.min(tx + tw, k - ty);
    zigzag(c, xa, k - xa, xb, k - xb);
  }
  // The second tank: 12 strokes 145 mm long at 72 degrees, 4 mm apart.
  const a = (72 * Math.PI) / 180;
  const ux = Math.cos(a);
  const uy = -Math.sin(a);
  const half = (145 * MM) / 2;
  const cx = 560;
  const cy = 560;
  c.grey(0.5, 0.7);
  c.polyline(
    [
      [cx - 140, cy - half * -uy - 10],
      [cx + 140, cy - half * -uy - 10],
      [cx + 140, cy + half * -uy + 10],
      [cx - 140, cy + half * -uy + 10],
    ],
    's',
  );
  c.pen(0x0080ff, 0.5);
  for (let i = 0; i < 12; i++) {
    const d = (i - 5.5) * 4 * MM;
    const mx = cx - uy * d;
    const my = cy + ux * d;
    c.line(mx - ux * half, my - uy * half, mx + ux * half, my + uy * half);
  }
  // A 5 m hot-water pipe.
  c.pen(0xd91a1a, 0.5);
  c.line(800, 400, 800 + 5 * M50, 400);
  // A 4 m waste pipe.
  c.pen(0x008c33, 0.5);
  c.line(800, 300, 800, 300 + 4 * M50);
  c.pen(0x0080ff, 0.5);
  // Two pipes side by side in a trench, 3 mm apart.
  for (const y of [250, 250 + 3 * MM]) c.line(450, y, 450 + 8 * M50, y);
  // The legend.
  c.grey(0, 1);
  c.text('LEGEND', 950, 80, 11);
  c.pen(0x0080ff, 0.5);
  c.line(950, 120, 1000, 120);
  c.grey(0, 1);
  c.text('Cold water', 1010, 123, 9);
  c.pen(0xd91a1a, 0.5);
  c.line(950, 146, 1000, 146);
  c.grey(0, 1);
  c.text('Hot water', 1010, 149, 9);
  c.pen(0x008c33, 0.5);
  c.line(950, 172, 1000, 172);
  c.grey(0, 1);
  c.text('Waste', 1010, 175, 9);
  c.text('WATER PLAN', 900, 760, 11);
  c.text('SCALE 1:50', 900, 780, 9);
  return buildPdf([{ ...A3, content: c }]);
}

/**
 * What the bundle sheet holds: ten pipes, each 3 m down and from 6 m along,
 * each 0.15 m longer than the one before as the bundle turns.
 */
export const BUNDLE = { pipes: 10, cold_m: 96.75 };

/**
 * Ten cold-water pipes 3 mm apart on paper, as risers to flats are drawn
 * in a shaft: each runs about 6 m along, then turns down for 3 m. They are
 * parallel and close like a hatch, but each turns a corner.
 */
export function bundleSheet(): Buffer {
  const c = new Content();
  c.pen(0x0080ff, 0.5);
  for (let i = 0; i < BUNDLE.pipes; i++) {
    const y = 100 + i * 3 * MM;
    const x = 60 + 6 * M50 + i * 3 * MM;
    c.polyline([
      [60, y],
      [x, y],
      [x, y + 3 * M50],
    ]);
  }
  c.grey(0, 1);
  c.text('LEGEND', 950, 80, 11);
  for (const [i, colour, caption] of [
    [0, 0x0080ff, 'Cold water'],
    [1, 0xd91a1a, 'Hot water'],
    [2, 0x008c33, 'Waste'],
  ] as const) {
    c.pen(colour, 0.5);
    c.line(950, 120 + i * 26, 1000, 120 + i * 26);
    c.grey(0, 1);
    c.text(caption, 1010, 123 + i * 26, 9);
  }
  c.text('SCALE 1:50', 900, 780, 9);
  return buildPdf([{ ...A3, content: c }]);
}
