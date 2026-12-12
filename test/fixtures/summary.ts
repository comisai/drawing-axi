// Small made-up sheets for `summary`, each with a known answer: a plumbing
// plan, a flat whose rooms carry no written areas, and a sprinkler plan in
// zones. Every line, label and number here is invented.

import { buildPdf, type Comment, Content } from './pdf.ts';
import { swatchKey } from './sample.ts';

/** Points per metre at 1:100 and at 1:50. */
const M100 = ((72 / 25.4) * 1000) / 100;
const M50 = M100 * 2;
const A3 = { width: 1190.55, height: 841.89 };

/** A circle as four curves, stroked. */
function circle(c: Content, cx: number, cy: number, r: number): void {
  const k = 0.5523 * r;
  c.bezier(cx + r, cy, cx + r, cy + k, cx + k, cy + r, cx, cy + r);
  c.bezier(cx, cy + r, cx - k, cy + r, cx - r, cy + k, cx - r, cy);
  c.bezier(cx - r, cy, cx - r, cy - k, cx - k, cy - r, cx, cy - r);
  c.bezier(cx, cy - r, cx + k, cy - r, cx + r, cy - k, cx + r, cy);
}

/** A box outline; filled too when `fill` is set. */
function box(
  c: Content,
  x: number,
  y: number,
  w: number,
  h: number,
  fill = false,
): void {
  c.polyline(
    [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ],
    fill ? 'b' : 's',
  );
}

/**
 * A scale bar of `cells` boxes, each `cellPt` long, every other one filled,
 * drawn as separate boxes the way a title block template draws them.
 */
function cellBar(
  c: Content,
  x: number,
  y: number,
  cells: number,
  cellPt: number,
  metres: number,
): void {
  c.grey(0, 1);
  c.ops.push({ kind: 'raw', text: '0 g' });
  for (let i = 0; i < cells; i++)
    box(c, x + i * cellPt, y, cellPt, 5, i % 2 === 0);
  c.text('0 m', x - 4, y - 6, 8);
  c.text(`${metres} m`, x + cells * cellPt - 6, y - 6, 8);
}

/** What the plumbing sheet holds. */
export const PLUMBING = {
  /** Cold water, laid once though its long run is drawn twice. */
  cold_m: 41,
  hot_m: 28.5,
  /** Drainage drawn as two edges 200 mm apart; measured along its middle. */
  drain_m: 24,
  floor_drains: 7,
  colours: { cold: '#0040d9', hot: '#d91a1a', drain: '#008c33' },
};

/**
 * The key plan `plumbingSheet({ keyPlan: true })` adds beside the legend:
 * a small copy of the building in an orange frame, with a run of cold and
 * of hot water and a floor drain, none of them the plan's.
 */
export const KEY_PLAN = {
  /** The box round it, as --exclude takes it. */
  box: '880,260,1180,580',
  cold_m: 4,
  hot_m: 3,
  drains: 1,
  colour: '#e07000',
  /** The frame: 240 by 200 points, stroked once. */
  frame_m: round2((2 * (240 + 200)) / M100),
};

/**
 * The frame and title strip `plumbingSheet({ titleStrip })` draws: a frame
 * 20 points in from the sheet's edge, and a line across the whole frame that
 * sets a title strip apart, on the right (the legend, title block and key
 * plan inside it) or along the bottom (a key plan inside it).
 */
export const TITLE_STRIP = {
  inset: 20,
  /** The right strip's line, between the plan and the legend. */
  right_x: 880,
  /** The bottom strip's line, under the plan and the title block. */
  bottom_y: 760,
  /** The bottom strip's key plan: a run of cold and of hot water. */
  bottom_cold_m: 4,
  bottom_hot_m: 3,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * A 1:100 plumbing plan: cold and hot water as single lines, drainage as two
 * parallel edges, floor drains as a circle with a cross, a legend whose
 * floor drain sample is a plain circle, and a five-metre scale bar drawn as
 * five separate boxes. With `singleSample`, the legend draws drainage as one
 * line, so its paired edges on the plan may be two pipes. With `keyPlan`, a
 * key plan (KEY_PLAN) sits under the legend, drawn in the pipes' colours.
 * With `lone`, that size is written alone just above the cold run's last
 * metres, and on no other pipe; with `dimension`, that text is written just
 * above the hot run's last metres, as a dimension would be. With
 * `titleStrip`, the sheet has a frame and a title strip (TITLE_STRIP); with
 * `keyPlan` too and a bottom strip, the key plan is drawn in that strip.
 * With `edgeLabels`, the drainage's middle run carries one size label, on
 * its upper edge, or two: each edge one of its own. `title` is the title
 * block's title, GROUND FLOOR PLUMBING PLAN unless given ('' writes none).
 * With `drains: false`, no floor drain is drawn: the legend's sample is
 * placed nowhere.
 */
export function plumbingSheet({
  singleSample = false,
  keyPlan = false,
  lone = '',
  dimension = '',
  titleStrip,
  extra,
  comments = [],
  edgeLabels,
  title = 'GROUND FLOOR PLUMBING PLAN',
  drains: drawDrains = true,
}: {
  drains?: boolean;
  singleSample?: boolean;
  title?: string;
  /**
   * Size labels on the drainage's long middle run: one, on its upper edge,
   * as one pipe carries; or two, each edge its own, one on each side, as two
   * pipes side by side do.
   */
  edgeLabels?: [string] | [string, string];
  keyPlan?: boolean;
  titleStrip?: 'right' | 'bottom';
  lone?: string;
  dimension?: string;
  /** More to draw on the sheet, such as a level list or tags. */
  extra?: (c: Content) => void;
  /** Text as stroke-font comments, as CAD writes Hebrew. */
  comments?: Comment[];
} = {}): Buffer {
  const c = new Content();
  const ox = 60;
  const oy = 110;
  const pt = (x: number, y: number): [number, number] => [
    ox + x * M100,
    oy + y * M100,
  ];
  // Walls.
  c.grey(0, 1.4);
  c.polyline([pt(0, 0), pt(26, 0), pt(26, 18), pt(0, 18)], 's');
  c.polyline([pt(10, 0), pt(10, 8)]);
  c.polyline([pt(10, 12), pt(26, 12)]);
  const cold = [
    [pt(2, 2), pt(2, 16), pt(13, 16)],
    [pt(13, 16), pt(13, 9), pt(22, 9)],
  ];
  const hot = [
    [pt(3, 3), pt(3, 15), pt(11, 15)],
    [pt(11, 15), pt(11, 10.5), pt(15, 10.5)],
  ];
  c.pen(0x0040d9, 1.2);
  // The long cold run is drawn twice, one stroke over the other.
  for (const run of [...cold, cold[0] as Array<[number, number]>])
    c.polyline(run);
  c.pen(0xd91a1a, 1.2);
  for (const run of hot) c.polyline(run);
  c.pen(0x008c33, 0.6);
  // Drainage: 5,1 to 5,9 to 17,9 to 17,5, as two edges 0.2 m apart.
  for (const d of [-0.1, 0.1]) {
    c.polyline([
      pt(5 + d, 1),
      pt(5 + d, 9 - d),
      pt(17 - d, 9 - d),
      pt(17 - d, 5),
    ]);
  }
  const drains: Array<[number, number]> = [
    [5, 3],
    [5, 6],
    [8, 9],
    [11, 9],
    [14, 9],
    [17, 7],
    [17, 5.5],
  ];
  const r = 0.25 * M100;
  for (const [x, y] of drawDrains ? drains : []) {
    const [cx, cy] = pt(x, y);
    circle(c, cx, cy, r);
    c.line(cx - r * 0.7, cy - r * 0.7, cx + r * 0.7, cy + r * 0.7);
    c.line(cx - r * 0.7, cy + r * 0.7, cx + r * 0.7, cy - r * 0.7);
  }
  c.pen(0x0040d9, 1);
  c.text('CW 25', ...pt(2.3, 8), 7);
  c.pen(0xd91a1a, 1);
  c.text('HW 20', ...pt(3.3, 6), 7);
  c.pen(0x008c33, 1);
  c.text('D 110', ...pt(6.5, 8.6), 7);
  const [above, below] = edgeLabels ?? [];
  if (above) c.text(above, ...pt(8.5, 8.8), 7);
  if (below) c.text(below, ...pt(12.5, 9.42), 7);
  if (lone) {
    c.pen(0x0040d9, 1);
    c.text(lone, ...pt(18, 8.95), 7);
  }
  if (dimension) {
    c.pen(0xd91a1a, 1);
    c.text(dimension, ...pt(12.5, 10.45), 7);
  }
  c.grey(0, 1);
  c.text('STORE', ...pt(3, 14), 9);
  c.text('WORKSHOP', ...pt(14, 5), 9);
  // The legend.
  const lx = 900;
  c.text('LEGEND', lx, 100, 11);
  const rows: Array<[number, number, string]> = [
    [0x0040d9, 1.2, 'Cold water'],
    [0xd91a1a, 1.2, 'Hot water'],
  ];
  rows.forEach(([colour, width, text], i) => {
    const y = 140 + i * 26;
    c.pen(colour, width);
    c.line(lx, y, lx + 50, y);
    c.text(text, lx + 60, y + 3, 9);
  });
  c.pen(0x008c33, 0.6);
  if (singleSample) {
    c.line(lx, 192, lx + 50, 192);
    c.text('Drainage', lx + 60, 195, 9);
  } else {
    c.line(lx, 189, lx + 50, 189);
    c.line(lx, 195, lx + 50, 195);
    c.text('Drainage (drawn to scale, 200 mm)', lx + 60, 195, 9);
  }
  circle(c, lx + 25, 218, 7);
  c.text('Floor drain', lx + 60, 221, 9);
  c.grey(0, 1);
  box(c, 890, 640, 280, 110);
  if (title) c.text(title, 900, 670, 11);
  c.text('Scale 1:100 at A3', 900, 690, 9);
  cellBar(c, 900, 600, 5, M100, 5);
  if (titleStrip) {
    const { inset, right_x, bottom_y } = TITLE_STRIP;
    const w = A3.width - inset;
    const h = A3.height - inset;
    c.grey(0, 0.5);
    box(c, inset, inset, w - inset, h - inset);
    if (titleStrip === 'right') {
      // Drawn in two pieces that meet, as a title block template draws it.
      c.line(right_x, inset, right_x, 400);
      c.line(right_x, 400, right_x, h);
    } else c.line(inset, bottom_y, w, bottom_y);
  }
  if (keyPlan && titleStrip === 'bottom') {
    const { bottom_cold_m, bottom_hot_m } = TITLE_STRIP;
    c.pen(0x0040d9, 1.2);
    c.line(100, 790, 100 + bottom_cold_m * M100, 790);
    c.pen(0xd91a1a, 1.2);
    c.line(100, 805, 100 + bottom_hot_m * M100, 805);
    c.grey(0, 1);
    c.text('KEY PLAN', 300, 800, 9);
  } else if (keyPlan) {
    // A frame not in the legend, and the plan's pipes again, small.
    c.pen(0xe07000, 1);
    box(c, 910, 300, 240, 200);
    c.pen(0x0040d9, 1.2);
    c.line(930, 340, 930 + KEY_PLAN.cold_m * M100, 340);
    c.pen(0xd91a1a, 1.2);
    c.line(930, 400, 930 + KEY_PLAN.hot_m * M100, 400);
    c.pen(0x008c33, 0.6);
    const r = 0.25 * M100;
    circle(c, 1100, 460, r);
    c.line(1100 - r * 0.7, 460 - r * 0.7, 1100 + r * 0.7, 460 + r * 0.7);
    c.line(1100 - r * 0.7, 460 + r * 0.7, 1100 + r * 0.7, 460 - r * 0.7);
    c.grey(0, 1);
    c.text('KEY PLAN', 920, 520, 9);
  }
  extra?.(c);
  return buildPdf([{ ...A3, content: c, comments }]);
}

/** What the flat holds: rooms to the wall centre lines, in square metres. */
export const FLAT = {
  rooms: { HALL: 9, LOUNGE: 24, KITCHEN: 12, BED: 15, BATH: 6 },
  total: 66,
  /** Walls are filled bands this thick. */
  wallMm: 200,
};

/**
 * A 1:50 flat whose walls are 200 mm filled bands drawn room by room, so a
 * wall two rooms share is drawn twice. Rooms carry names, not areas. The
 * scale bar is two boxes, 0 m to 2 m.
 */
export function flatSheet(extra?: (c: Content) => void): Buffer {
  const c = new Content();
  const ox = 90;
  const oy = 110;
  const pt = (x: number, y: number): [number, number] => [
    ox + x * M50,
    oy + y * M50,
  ];
  // Centre-line rectangles, x0, y0, x1, y1 in metres.
  const rooms: Record<string, [number, number, number, number]> = {
    HALL: [0, 0, 3, 3],
    LOUNGE: [3, 0, 9, 4],
    KITCHEN: [0, 3, 3, 7],
    BED: [3, 4, 8, 7],
    BATH: [8, 4, 10, 7],
  };
  c.ops.push({ kind: 'raw', text: '0.3 g' });
  const t = 0.1;
  for (const [x0, y0, x1, y1] of Object.values(rooms)) {
    for (const [a, b, w, h] of [
      [x0 - t, y0 - t, x1 - x0 + 2 * t, 2 * t],
      [x0 - t, y1 - t, x1 - x0 + 2 * t, 2 * t],
      [x0 - t, y0 - t, 2 * t, y1 - y0 + 2 * t],
      [x1 - t, y0 - t, 2 * t, y1 - y0 + 2 * t],
    ] as Array<[number, number, number, number]>) {
      const [px, py] = pt(a, b);
      c.polyline(
        [
          [px, py],
          [px + w * M50, py],
          [px + w * M50, py + h * M50],
          [px, py + h * M50],
        ],
        'f',
      );
    }
  }
  c.ops.push({ kind: 'raw', text: '0 g' });
  for (const [name, [x0, y0, x1, y1]] of Object.entries(rooms))
    c.text(name, ...pt((x0 + x1) / 2 - 0.6, (y0 + y1) / 2), 9);
  c.grey(0, 1);
  box(c, 820, 640, 340, 110);
  c.text('FLAT 2 - FLOOR PLAN', 830, 670, 11);
  c.text('Scale 1:50 at A3. Walls 200 mm.', 830, 690, 9);
  cellBar(c, 830, 600, 2, M50, 2);
  extra?.(c);
  return buildPdf([{ ...A3, content: c }]);
}

/** What the sprinkler sheet holds. */
export const ZONES = {
  heads: { 'ZONE A': 12, 'ZONE B': 8, 'ZONE C': 6 },
  total: 26,
  /** Smoke detectors: a circle with a dot, not a head. */
  detectors: 4,
};

/**
 * A 1:100 sprinkler plan in three zones closed by walls, each zone named.
 * Heads are circles with four rays on red branches; smoke detectors are
 * grey circles with a dot. The legend box is empty.
 */
export function zonesSheet(): Buffer {
  return buildPdf([{ ...A3, content: zonesContent() }]);
}

/** Points per metre at 1:20. */
const M20 = M100 * 5;

/**
 * The sprinkler plan again, with a detail of part of ZONE A at 1:20 beside
 * it, between the legend and the title block: its walls, a branch and two
 * heads, drawn five times larger, named ZONE A again and captioned
 * "DETAIL 1 | SCALE 1:20". Nothing in it is more of the plan.
 */
export function zonesDetailSheet(): Buffer {
  const c = zonesContent();
  const ox = 900;
  const oy = 400;
  const pt = (x: number, y: number): [number, number] => [
    ox + x * M20,
    oy + y * M20,
  ];
  c.grey(0, 2);
  c.polyline([pt(0, 0), pt(1.6, 0), pt(1.6, 1), pt(0, 1)], 's');
  c.pen(0xd91a1a, 0.9);
  c.polyline([pt(0.1, 0.25), pt(1.5, 0.25)]);
  const r = 0.13 * M20;
  for (const x of [0.5, 1.1]) {
    c.polyline([pt(x, 0.25), pt(x, 0.65)]);
    const [cx, cy] = pt(x, 0.65);
    circle(c, cx, cy, r);
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2;
      c.line(
        cx + r * Math.cos(a),
        cy + r * Math.sin(a),
        cx + 2 * r * Math.cos(a),
        cy + 2 * r * Math.sin(a),
      );
    }
  }
  c.grey(0, 1);
  c.text('ZONE A', ...pt(0.1, 0.92), 10);
  c.text('DETAIL 1 | SCALE 1:20', ox, oy + M20 + 18, 9);
  return buildPdf([{ ...A3, content: c }]);
}

function zonesContent(): Content {
  const c = new Content();
  const ox = 70;
  const oy = 140;
  const pt = (x: number, y: number): [number, number] => [
    ox + x * M100,
    oy + y * M100,
  ];
  c.grey(0, 2);
  c.polyline(
    [pt(0, 0), pt(24, 0), pt(24, 10), pt(12, 10), pt(12, 20), pt(0, 20)],
    's',
  );
  c.polyline([pt(12, 0), pt(12, 10)]);
  c.polyline([pt(0, 10), pt(12, 10)]);
  const zones: Record<
    string,
    [number, number, number, number, number, number]
  > = {
    'ZONE A': [0, 0, 12, 10, 4, 3],
    'ZONE B': [12, 0, 24, 10, 4, 2],
    'ZONE C': [0, 10, 12, 20, 3, 2],
  };
  const r = 0.13 * M100;
  for (const [name, [x0, y0, x1, y1, nx, ny]] of Object.entries(zones)) {
    c.grey(0, 1);
    c.text(name, ...pt(x0 + 0.5, y1 - 0.8), 10);
    c.pen(0xd91a1a, 0.9);
    const main = y0 + 0.4;
    c.polyline([pt(x0 + 0.3, main), pt(x1 - 0.3, main)]);
    for (let i = 0; i < nx; i++) {
      const x = x0 + ((x1 - x0) * (i + 0.5)) / nx;
      c.polyline([pt(x, main), pt(x, y0 + ((y1 - y0) * (ny - 0.5)) / ny)]);
      for (let j = 0; j < ny; j++) {
        const [cx, cy] = pt(x, y0 + ((y1 - y0) * (j + 0.5)) / ny);
        circle(c, cx, cy, r);
        for (let k = 0; k < 4; k++) {
          const a = Math.PI / 4 + (k * Math.PI) / 2;
          c.line(
            cx + r * Math.cos(a),
            cy + r * Math.sin(a),
            cx + 2 * r * Math.cos(a),
            cy + 2 * r * Math.sin(a),
          );
        }
      }
    }
  }
  c.grey(0.55, 0.6);
  for (const [x, y] of [
    [3, 2.6],
    [16, 5],
    [8, 16.5],
    [20, 8.6],
  ] as Array<[number, number]>) {
    const [cx, cy] = pt(x, y);
    circle(c, cx, cy, 0.18 * M100);
    circle(c, cx, cy, 0.04 * M100);
  }
  c.grey(0, 1);
  box(c, 870, 120, 280, 200);
  c.text('LEGEND', 880, 140, 11);
  box(c, 870, 640, 280, 110);
  c.text('SPRINKLER LAYOUT - LEVEL 1', 880, 670, 11);
  c.text('Scale 1:100 at A3. Pendent heads.', 880, 690, 9);
  return c;
}

/** What the crowded sheet holds. */
export const CROWDED = {
  /** Rooms named by a word; each also carries a size note and an opening. */
  rooms: 48,
  /** One circle in each room, in sizes that grow room by room. */
  circles: 48,
};

/**
 * A 1:100 sheet of 48 small rooms in a grid, closed by black 2 pt walls, so
 * the summary has more rows than fit in one answer. Each room is named, and
 * also holds a pipe size note and an opening note that are not names.
 */
export function crowdedSheet(): Buffer {
  const c = new Content();
  const ox = 60;
  const oy = 80;
  const cols = 8;
  const rows = 6;
  const cell = 4 * M100;
  c.grey(0, 2);
  c.polyline(
    [
      [ox, oy],
      [ox + cols * cell, oy],
      [ox + cols * cell, oy + rows * cell],
      [ox, oy + rows * cell],
    ],
    's',
  );
  for (let i = 1; i < cols; i++)
    c.polyline([
      [ox + i * cell, oy],
      [ox + i * cell, oy + rows * cell],
    ]);
  for (let j = 1; j < rows; j++)
    c.polyline([
      [ox, oy + j * cell],
      [ox + cols * cell, oy + j * cell],
    ]);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const n = j * cols + i;
      const x = ox + i * cell;
      const y = oy + j * cell;
      c.grey(0, 1);
      c.text(
        `STORE ${String.fromCharCode(65 + (n % 26))}${n >= 26 ? 'X' : ''}`,
        x + 6,
        y + 14,
        7,
      );
      c.text('F-Ø3"', x + 6, y + 26, 5);
      c.text('105X15', x + 6, y + 34, 5);
      c.pen(0xd91a1a, 0.5);
      circle(c, x + cell / 2, y + cell * 0.7, 2 + n * 0.25);
    }
  c.grey(0, 1);
  c.text('STORES - LEVEL 2. Scale 1:100 at A3.', 990, 800, 7);
  return buildPdf([{ ...A3, content: c }]);
}

/** What the plant room sheet holds. */
export const PLANT_ROOM = {
  /** The floor, 6 m by 4 m at 1:100: the plant room and a store. */
  area_m2: 24,
  rooms: { 'PLANT ROOM': 12, STORE: 12 },
  /**
   * Seven drainage branches, each 5.6 m, 5 mm apart on paper: fewer than a
   * field of hatch.
   */
  drainage_m: 45.2,
  drains: 3,
  /** The detail's two branches, 1.8 m each at 1:20, and its two drains. */
  detail_m: 3.6,
  detail_drains: 2,
};

/** A floor drain: a circle with a cross through it, `r` in points. */
function drain(c: Content, cx: number, cy: number, r: number): void {
  circle(c, cx, cy, r);
  c.line(cx - r, cy, cx + r, cy);
  c.line(cx, cy - r, cx, cy + r);
}

/**
 * A 6 m by 4 m floor at 1:100, a plant room and a store, with seven drainage
 * branches and three floor drains, captioned "PLANT ROOM PLAN | SCALE 1:100", and beside it a
 * detail of its 2 m by 1.5 m corner at 1:20, named PLANT ROOM again, with
 * two branches and two of the drains. On paper the detail's walls close a
 * larger outline than the plan's.
 */
export function plantRoomSheet(): Buffer {
  const c = new Content();
  const plan = (x: number, y: number): [number, number] => [
    60 + x * M100,
    80 + y * M100,
  ];
  c.grey(0, 2);
  c.polyline([plan(0, 0), plan(6, 0), plan(6, 4), plan(0, 4)], 's');
  c.polyline([plan(3, 0), plan(3, 4)]);
  c.pen(0x008c33, 1);
  for (let k = 0; k < 7; k++)
    c.polyline([plan(0.2, 0.4 + k * 0.5), plan(5.8, 0.4 + k * 0.5)]);
  for (const x of [0.2, 5.8]) c.polyline([plan(x, 0.4), plan(x, 3.4)]);
  c.grey(0, 0.6);
  for (const x of [1, 2.2, 5]) drain(c, ...plan(x, 0.62), 0.15 * M100);
  c.grey(0, 1);
  c.text('PLANT ROOM', ...plan(0.6, 2.05), 7);
  c.text('STORE', ...plan(4, 2.05), 7);
  c.text('PLANT ROOM PLAN | SCALE 1:100', ...plan(0, 4.6), 9);
  // Dimension lines outside the floor, two rows on each side, so the plan
  // holds more ink than the larger detail beside it.
  c.grey(0.4, 0.25);
  for (const d of [0.7, 1.1]) {
    c.line(...plan(0, -d), ...plan(6, -d));
    c.line(...plan(-d, 0), ...plan(-d, 4));
  }
  for (const x of [0, 3, 6]) c.line(...plan(x, -1.2), ...plan(x, -0.4));
  for (const y of [0, 4]) c.line(...plan(-1.2, y), ...plan(-0.4, y));
  const detail = (x: number, y: number): [number, number] => [
    450 + x * M20,
    80 + y * M20,
  ];
  c.grey(0, 2);
  c.polyline([detail(0, 0), detail(2, 0), detail(2, 1.5), detail(0, 1.5)], 's');
  c.pen(0x008c33, 1);
  for (const y of [0.4, 0.85]) c.polyline([detail(0.1, y), detail(1.9, y)]);
  c.grey(0, 0.6);
  for (const x of [1, 1.6]) drain(c, ...detail(x, 0.62), 0.15 * M20);
  c.grey(0, 1);
  c.text('PLANT ROOM', ...detail(0.6, 1.2), 9);
  c.text('DETAIL A | SCALE 1:20', ...detail(0, 1.5 + 18 / M20), 9);
  swatchKey(c, 0x008c33, 780, 500);
  return buildPdf([{ width: 900, height: 600, content: c }]);
}

/** What the two-floor drainage sheet holds. */
export const TWO_FLOORS = {
  /** The ground floor plan at 1:100, as the plant room sheet draws it. */
  ground: { drainage_m: 45.2, drains: 3, area_m2: 24 },
  /** The roof plan at 1:50, 3 m by 2 m: a tank room, a pump room, a stair. */
  roof: { drainage_m: 8.4, drains: 2, area_m2: 6 },
  rooms: { 'PLANT ROOM': 12, STORE: 12, 'TANK ROOM': 2.4, 'PUMP ROOM': 2.4 },
};

/**
 * The plant room floor at 1:100, captioned "GROUND FLOOR PLAN | SCALE 1:100",
 * and beside it a roof plan at 1:50, captioned "ROOF PLAN | SCALE 1:50": a
 * 3 m by 2 m floor of three rooms with three 2.8 m branches and two drains of
 * the same 0.3 m size as the ground floor's.
 */
export function twoFloorsSheet(): Buffer {
  const c = new Content();
  const plan = (x: number, y: number): [number, number] => [
    60 + x * M100,
    80 + y * M100,
  ];
  c.grey(0, 2);
  c.polyline([plan(0, 0), plan(6, 0), plan(6, 4), plan(0, 4)], 's');
  c.polyline([plan(3, 0), plan(3, 4)]);
  c.pen(0x008c33, 1);
  for (let k = 0; k < 7; k++)
    c.polyline([plan(0.2, 0.4 + k * 0.5), plan(5.8, 0.4 + k * 0.5)]);
  for (const x of [0.2, 5.8]) c.polyline([plan(x, 0.4), plan(x, 3.4)]);
  c.grey(0, 0.6);
  for (const x of [1, 2.2, 5]) drain(c, ...plan(x, 0.62), 0.15 * M100);
  c.grey(0, 1);
  c.text('PLANT ROOM', ...plan(0.6, 2.05), 7);
  c.text('STORE', ...plan(4, 2.05), 7);
  c.text('GROUND FLOOR PLAN | SCALE 1:100', ...plan(0, 4.6), 9);
  const roof = (x: number, y: number): [number, number] => [
    450 + x * M50,
    80 + y * M50,
  ];
  c.grey(0, 2);
  c.polyline([roof(0, 0), roof(3, 0), roof(3, 2), roof(0, 2)], 's');
  c.polyline([roof(1.2, 0), roof(1.2, 2)]);
  c.polyline([roof(2.4, 0), roof(2.4, 2)]);
  c.pen(0x008c33, 1);
  for (const y of [0.3, 0.75, 1.7]) c.polyline([roof(0.1, y), roof(2.9, y)]);
  c.grey(0, 0.6);
  for (const x of [0.6, 1.8]) drain(c, ...roof(x, 0.5), 0.15 * M50);
  c.grey(0, 1);
  c.text('TANK ROOM', ...roof(0.15, 1.3), 7);
  c.text('PUMP ROOM', ...roof(1.3, 1.3), 7);
  c.text('ROOF PLAN | SCALE 1:50', ...roof(0, 2 + 18 / M50), 9);
  swatchKey(c, 0x008c33, 780, 500);
  return buildPdf([{ width: 900, height: 600, content: c }]);
}

/**
 * What the captions sheet holds: four systems whose legend captions carry
 * invisible format characters, as some CAD exports write them, and the
 * names `summary` gives them once those characters are taken out.
 */
export const CAPTIONS = {
  systems: [
    { name: 'Rainwater downpipe', colour: '#0040d9', m: 12 },
    { name: 'Soil stack', colour: '#d91a1a', m: 9.5 },
    { name: 'Condensate', colour: '#008c33', m: 6 },
    { name: 'Vent', colour: '#8c00b3', m: 4 },
  ],
};

/**
 * Character map of the captions sheet's font: three ASCII marks the
 * captions use in place of invisible format characters. `~` reads as a
 * right-to-left mark, `|` as a zero-width space and `^` as a byte order mark.
 */
const CAPTION_MAP =
  '3 beginbfchar <7E> <200F> <7C> <200B> <5E> <FEFF> endbfchar';

/**
 * A 1:100 sheet of four single-line systems whose legend captions hold a
 * soft hyphen (U+00AD, written as WinAnsi byte AD), a right-to-left mark, a
 * zero-width space and a byte order mark: format characters, not control
 * characters.
 */
export function captionsSheet(): Buffer {
  const c = new Content();
  const ox = 60;
  const oy = 110;
  c.grey(0, 1.4);
  c.polyline(
    [
      [ox, oy],
      [ox + 26 * M100, oy],
      [ox + 26 * M100, oy + 18 * M100],
      [ox, oy + 18 * M100],
    ],
    's',
  );
  const captions = [
    'Rain\xadwater down\xadpipe',
    '~Soil stack~',
    'Con|den|sate',
    '^Vent',
  ];
  CAPTIONS.systems.forEach(({ colour, m }, i) => {
    const y = oy + (3 + i * 4) * M100;
    c.pen(Number.parseInt(colour.slice(1), 16), 1.2);
    c.polyline([
      [ox + 2 * M100, y],
      [ox + (2 + m) * M100, y],
    ]);
  });
  const lx = 900;
  c.grey(0, 1);
  c.text('LEGEND', lx, 100, 11);
  CAPTIONS.systems.forEach(({ colour }, i) => {
    const y = 140 + i * 26;
    c.pen(Number.parseInt(colour.slice(1), 16), 1.2);
    c.line(lx, y, lx + 50, y);
    c.text(captions[i] as string, lx + 60, y + 3, 9);
  });
  c.grey(0, 1);
  c.text('DRAINAGE PLAN', 900, 670, 11);
  c.text('Scale 1:100', 900, 690, 9);
  return buildPdf([{ ...A3, content: c }], { toUnicode: CAPTION_MAP });
}

/** What the many-colours sheet holds. */
export const MANY_COLOURS = {
  /** Systems the legend names, each 10 m. */
  legend: [
    { name: 'Supply', colour: '#0040d9', m: 10 },
    { name: 'Return', colour: '#d91a1a', m: 10 },
    { name: 'Drain', colour: '#008c33', m: 10 },
  ],
  /** Other colours, none in the legend: the i-th is 2 + i / 10 m long. */
  others: 64,
  /** At most this many groups go to one `measure`. */
  measured: 60,
};

/** The i-th colour the legend does not name: saturated, never grey or pale. */
export function otherColour(i: number): string {
  // Hues round the wheel at two brightnesses, away from the legend's three.
  const hue = (i * 360) / 32 + 3;
  const v = i < 32 ? 0.8 : 0.55;
  const f = (n: number) => {
    const k = (n + hue / 60) % 6;
    return v - v * 0.85 * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return `#${[f(5), f(3), f(1)]
    .map((x) =>
      Math.round(x * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/**
 * A 1:100 sheet with more colours carrying runs than one `measure` takes:
 * three legend systems and 64 other colours, each one straight run.
 */
export function manyColoursSheet({ legend = true, shared = 0 } = {}): Buffer {
  const c = new Content();
  const lines: Array<[string, number]> = [
    ...MANY_COLOURS.legend.map((s): [string, number] => [s.colour, s.m]),
    ...Array.from({ length: MANY_COLOURS.others }, (_, i): [string, number] => [
      otherColour(i),
      2 + i / 10,
    ]),
  ];
  lines.forEach(([colour, m], i) => {
    const x = 40 + Math.floor(i / 17) * 210;
    const y = 80 + (i % 17) * 40;
    c.pen(Number.parseInt(colour.slice(1), 16), 1);
    c.line(x, y, x + m * M100, y);
  });
  // A size written on the first legend line, and one on the longest colour
  // the legend does not name.
  c.grey(0, 1);
  c.text('Ø110-1%', 100, 76, 7);
  c.text('Ø160-1%', 720, 676, 7);
  const lx = 900;
  c.text('LEGEND', lx, 100, 11);
  // `shared` more captions repeat the first legend colours, two to a colour.
  const entries = [
    ...(legend ? MANY_COLOURS.legend : []),
    ...Array.from({ length: shared }, (_, i) => ({
      name: `Branch drain ${i + 1}`,
      colour: otherColour(MANY_COLOURS.others - 1 - Math.floor(i / 2)),
    })),
  ];
  entries.forEach(({ name, colour }, i) => {
    const y = 140 + i * 18;
    c.pen(Number.parseInt(colour.slice(1), 16), 1);
    c.line(lx, y, lx + 50, y);
    c.text(name, lx + 60, y + 3, 9);
  });
  c.grey(0, 1);
  c.text('SERVICES PLAN', 900, 670, 11);
  c.text('Scale 1:100', 900, 690, 9);
  return buildPdf([{ ...A3, content: c }]);
}

/** A ground plan at 1:100 and a second plan at 1:50, in over 60 colours. */
export const CROWDED_PLANS = {
  legend: [
    { name: 'Supply', colour: '#0040d9' },
    { name: 'Return', colour: '#d91a1a' },
    { name: 'Drain', colour: '#008c33' },
  ],
  /** Metres of each legend line on the ground plan. */
  ground: 10,
  /** Metres of Supply on the second plan. */
  roof: 6,
  /** Metres of one colour the legend does not name, on the second plan. */
  roofOther: 4,
};

export function crowdedPlansSheet(): Buffer {
  const c = new Content();
  const pen = (colour: string) =>
    c.pen(Number.parseInt(colour.slice(1), 16), 1.5);
  const supply = CROWDED_PLANS.legend[0]?.colour as string;
  CROWDED_PLANS.legend.forEach(({ colour }, i) => {
    const y = 188 + i * 12;
    pen(colour);
    c.line(80, y, 80 + CROWDED_PLANS.ground * M100, y);
  });
  // 62 colours the legend does not name, each 2 m, inside the ground plan.
  for (let i = 0; i < 62; i++) {
    pen(otherColour(i));
    const x = 80 + (i % 7) * 75;
    const y = 224 + Math.floor(i / 7) * 9;
    c.line(x, y, x + 2 * M100, y);
  }
  c.grey(0, 1);
  c.text('GROUND FLOOR PLAN  SCALE 1:100', 80, 320, 10);
  pen(supply);
  c.line(80, 560, 80 + CROWDED_PLANS.roof * M100 * 2, 560);
  pen(otherColour(62));
  c.line(80, 575, 80 + CROWDED_PLANS.roofOther * M100 * 2, 575);
  c.grey(0, 1);
  c.text('ROOF PLAN  SCALE 1:50', 80, 605, 10);
  c.text('LEGEND', 900, 100, 11);
  CROWDED_PLANS.legend.forEach(({ name, colour }, i) => {
    const y = 140 + i * 26;
    pen(colour);
    c.line(900, y, 950, y);
    c.grey(0, 1);
    c.text(name, 960, y + 3, 9);
  });
  return buildPdf([{ width: 1280, height: 800, content: c }]);
}

/**
 * Four pipes at 1:100, each 2.004 m long, in colours the legend does not
 * name, and a legend of three lines with one 2.004 m pipe each: lengths that
 * do not end at a whole centimetre.
 */
export function oddCentimetresSheet(): Buffer {
  const c = new Content();
  const length = 2.004 * M100;
  const legend: Array<[number, string]> = [
    [0x0040d9, 'Supply'],
    [0xd91a1a, 'Return'],
    [0x008c33, 'Drain'],
  ];
  legend.forEach(([colour, caption], i) => {
    c.pen(colour, 1);
    c.line(100, 100 + i * 30, 100 + length, 100 + i * 30);
    c.line(900, 80 + i * 24, 960, 80 + i * 24);
    c.grey(0, 1);
    c.text(caption, 975, 83 + i * 24, 10);
  });
  [0xff00ff, 0xff8000, 0x8000ff, 0x00bfff].forEach((colour, i) => {
    c.pen(colour, 1);
    c.line(100, 300 + i * 30, 100 + length, 300 + i * 30);
  });
  c.grey(0, 1);
  c.text('SCALE 1:100', 1000, 750, 12);
  return buildPdf([{ ...A3, content: c }]);
}

/** What the layered sheet holds: systems told apart by layer, all in black. */
export const LAYERED = {
  water_m: 20,
  drain_m: 15,
  gas_m: 10,
  /** A pipe on a layer no legend line names, drawn in the water's width. */
  rain_m: 9,
  rainLayer: 'RAIN-2',
  /** With `labelledColour`: 10 + 8 m in #cc00cc, labelled W2. */
  labelled_m: 18,
  /** Walls, in a thinner width: 2 x (26 + 18) + 8 m. */
  walls_m: 96,
};

/**
 * A 1:100 plan whose systems are told apart by layer, every line in black,
 * as many offices plot: water (W1, 1.2 pt) and drainage (D1, 1.6 pt) in the
 * legend, walls on their own layer at 0.5 pt, and a rain pipe on a layer the
 * legend leaves out, at the water's 1.2 pt. With `wallsAtPipeWidth`, the
 * walls are drawn at 1.2 pt too, so that width tells no pipe from a wall.
 */
export function layeredSheet({
  wallsAtPipeWidth = false,
  labelledColour = false,
} = {}): Buffer {
  const c = new Content();
  const ox = 60;
  const oy = 110;
  const pt = (x: number, y: number): [number, number] => [
    ox + x * M100,
    oy + y * M100,
  ];
  c.layer('WALLS').grey(0, wallsAtPipeWidth ? 1.2 : 0.5);
  c.polyline([pt(0, 0), pt(26, 0), pt(26, 18), pt(0, 18)], 's');
  c.polyline([pt(10, 0), pt(10, 8)]);
  c.end();
  c.layer('W1').grey(0, 1.2);
  c.polyline([pt(2, 2), pt(2, 12), pt(12, 12)]);
  c.end();
  c.layer('D1').grey(0, 1.6);
  c.polyline([pt(5, 4), pt(5, 14), pt(10, 14)]);
  c.end();
  c.layer('G1').grey(0, 1.6);
  c.polyline([pt(14, 4), pt(24, 4)]);
  c.end();
  c.layer(LAYERED.rainLayer).grey(0, 1.2);
  c.polyline([pt(20, 2), pt(20, 11)]);
  c.end();
  if (labelledColour) {
    // A pipe in a colour the legend leaves out, labelled with one code.
    c.layer('P').pen(0xcc00cc, 1.2);
    c.polyline([pt(14, 16), pt(24, 16)]);
    c.polyline([pt(14, 7), pt(22, 7)]);
    c.end();
    c.layer('TEXT').pen(0xcc00cc, 1);
    c.text('W2-Ø40', ...pt(16, 15.95), 7);
    c.text('W2-Ø32', ...pt(16, 6.95), 7);
    c.text('W2 UP', ...pt(19.5, 6.95), 7);
    c.end();
  }
  c.layer('TEXT').grey(0, 1);
  c.text('STORE', ...pt(3, 16), 9);
  const lx = 900;
  c.text('LEGEND', lx, 100, 11);
  c.end();
  const rows: Array<[string, number, string]> = [
    ['W1', 1.2, 'Water'],
    ['D1', 1.6, 'Drainage'],
    ['G1', 1.6, 'Gas supply'],
  ];
  rows.forEach(([layer, width, text], i) => {
    const y = 140 + i * 26;
    c.layer(layer)
      .grey(0, width)
      .line(lx, y, lx + 50, y)
      .end();
    c.layer('TEXT')
      .grey(0, 1)
      .text(text, lx + 60, y + 3, 9)
      .end();
  });
  c.layer('TITLE').grey(0, 1);
  box(c, 890, 640, 280, 110);
  c.text('FIRST FLOOR PLUMBING PLAN', 900, 670, 11);
  c.text('Scale 1:100 at A3', 900, 690, 9);
  cellBar(c, 900, 600, 5, M100, 5);
  c.end();
  return buildPdf([{ ...A3, content: c }]);
}

/** What the styled-layer sheet holds: a fire main told apart by its dash. */
export const STYLED = {
  water_m: 20,
  /** The fire run in the plan: 2 m along y = 15 m, from x = 14 m. */
  fire: { x0: 14, x1: 16, y: 15, m: 2 },
  /** Its dash in points, as drawn in its legend sample. */
  dash: [6, 3],
  water: 0x2060c0,
  fireColour: 0xc03000,
  gas: 0x109040,
  /** With `rain`: a black layer of its own, two runs, 7 m and 5 m. */
  rain_m: 12,
};

/**
 * A 1:100 plan whose systems are on layers of their own, each in its
 * layer's colour and line style, the walls in black: water (W1, solid
 * 1.2 pt), a fire main (FS, dashed 6-3 at 0.8 pt) and gas (G1, solid
 * 1.6 pt) in the legend. `fire` is what FS
 * draws in the plan: a 2 m run in its legend sample's style, the same 2 m
 * as a thin solid mark (another style of the layer), or nothing. With
 * `legend: false`, the sheet has no legend at all. With `rain`, a black
 * layer (RW, solid 0.9 pt, a width no other system draws) is the legend's
 * last row and 12 m of the plan; `rain: 'twice'` writes a second row in the
 * same line under it.
 */
export function styledLayerSheet({
  fire = 'sample',
  legend = true,
  rain = false,
}: {
  fire?: 'sample' | 'thin' | 'none';
  legend?: boolean;
  rain?: boolean | 'twice';
} = {}): Buffer {
  const c = new Content();
  const ox = 60;
  const oy = 110;
  const pt = (x: number, y: number): [number, number] => [
    ox + x * M100,
    oy + y * M100,
  ];
  c.layer('WALLS').grey(0, 0.5);
  c.polyline([pt(0, 0), pt(26, 0), pt(26, 18), pt(0, 18)], 's');
  c.polyline([pt(10, 0), pt(10, 8)]);
  c.end();
  c.layer('W1').pen(STYLED.water, 1.2);
  c.polyline([pt(2, 2), pt(2, 12), pt(12, 12)]);
  c.end();
  c.layer('G1').pen(STYLED.gas, 1.6);
  c.polyline([pt(14, 4), pt(24, 4)]);
  c.end();
  const { x0, x1, y } = STYLED.fire;
  if (fire === 'sample') {
    c.layer('FS').pen(STYLED.fireColour, 0.8).dash(STYLED.dash);
    c.polyline([pt(x0, y), pt(x1, y)]);
    c.dash([]).end();
  } else if (fire === 'thin') {
    c.layer('FS').pen(STYLED.fireColour, 0.25);
    c.polyline([pt(x0, y), pt(x1, y)]);
    c.end();
  }
  if (rain) {
    c.layer('RW').grey(0, 0.9);
    c.polyline([pt(14, 8), pt(21, 8)]);
    c.polyline([pt(14, 11), pt(19, 11)]);
    c.end();
  }
  c.layer('TEXT').grey(0, 1);
  c.text('STORE', ...pt(3, 16), 9);
  c.end();
  if (legend) {
    const lx = 900;
    c.layer('TEXT').grey(0, 1).text('LEGEND', lx, 100, 11).end();
    c.layer('W1')
      .pen(STYLED.water, 1.2)
      .line(lx, 140, lx + 50, 140)
      .end();
    c.layer('TEXT')
      .grey(0, 1)
      .text('Water', lx + 60, 143, 9)
      .end();
    c.layer('FS').pen(STYLED.fireColour, 0.8).dash(STYLED.dash);
    c.line(lx, 166, lx + 50, 166);
    c.dash([]).end();
    c.layer('TEXT')
      .grey(0, 1)
      .text('Fire main', lx + 60, 169, 9)
      .end();
    c.layer('G1')
      .pen(STYLED.gas, 1.6)
      .line(lx, 192, lx + 50, 192)
      .end();
    c.layer('TEXT')
      .grey(0, 1)
      .text('Gas supply', lx + 60, 195, 9)
      .end();
    if (rain) {
      c.layer('RW')
        .grey(0, 0.9)
        .line(lx, 218, lx + 50, 218)
        .end();
      c.layer('TEXT')
        .grey(0, 1)
        .text('Rainwater', lx + 60, 221, 9)
        .end();
      if (rain === 'twice') {
        c.layer('RW')
          .grey(0, 0.9)
          .line(lx, 244, lx + 50, 244)
          .end();
        c.layer('TEXT')
          .grey(0, 1)
          .text('Gutter', lx + 60, 247, 9)
          .end();
      }
    }
  }
  c.layer('TITLE').grey(0, 1);
  box(c, 890, 640, 280, 110);
  c.text('FIRST FLOOR FIRE AND WATER PLAN', 900, 670, 11);
  c.text('Scale 1:100 at A3', 900, 690, 9);
  cellBar(c, 900, 600, 5, M100, 5);
  c.end();
  return buildPdf([{ ...A3, content: c }]);
}
