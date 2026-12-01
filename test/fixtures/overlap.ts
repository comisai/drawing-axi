// A made-up site drawn twice, as an office draws it: a general plan at 1:100
// with every building, and one building again at 1:50 on its own sheet,
// turned to suit the paper. The walls come from a seeded generator, so the
// two sheets share geometry without either being a real drawing. Pipes are
// filled bands, as some programs export them, or lines on named layers.

import { buildPdf, Content } from './pdf.ts';
import { band } from './sample.ts';

type P = [number, number];

/** Points per metre at 1:100 on paper. */
const AT_100 = (72 / 25.4) * 10;

/** The building's pipes, in metres on the ground, x right and y down. */
const SEWER: Array<[P, P]> = [
  [
    [2, 5],
    [22, 5],
  ],
  [
    [22, 5],
    [22, 17],
  ],
  [
    [5, 15],
    [13, 15],
  ],
];
/** Drawn on the building sheet only: a branch the general plan leaves out. */
const SEWER_DETAIL: Array<[P, P]> = [
  [
    [13, 14],
    [13, 8],
  ],
];
/** Drawn on the general plan only: the sewer out to the street. */
const SEWER_GENERAL: Array<[P, P]> = [
  [
    [40, 5],
    [70, 5],
  ],
];
const WATER: Array<[P, P]> = [
  [
    [3, 10],
    [23, 10],
  ],
];
const WATER_DETAIL: Array<[P, P]> = [
  [
    [26, 2],
    [26, 6],
  ],
];

/** Pipes of a building the general plan does not show. */
const ELSEWHERE: Array<[P, P]> = [
  [
    [3, 4],
    [17, 4],
  ],
  [
    [17, 4],
    [17, 13],
  ],
];

/** What the sheets hold, in metres, for tests to assert against. */
export const OVERLAP = {
  sewer: {
    color: '#ff7f00',
    general: 70,
    detail: 46,
    shared: 40,
    only: 6,
    net: 76,
  },
  water: {
    color: '#0066ff',
    general: 20,
    detail: 24,
    shared: 20,
    only: 4,
    net: 24,
  },
  /** The building sheet is drawn turned this far clockwise, in degrees. */
  turn: 30,
  /** The scale that lays the building sheet on the general plan. */
  scale: 0.5,
};

/** A seeded generator, so every run draws the same walls. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A building's walls in metres: its outline, inner walls and columns. */
function walls(seed: number, w: number, h: number): Array<[P, P]> {
  const rand = seeded(seed);
  const tenth = (v: number) => Math.round(v * 10) / 10;
  const out: Array<[P, P]> = [
    [
      [0, 0],
      [w, 0],
    ],
    [
      [w, 0],
      [w, h],
    ],
    [
      [w, h],
      [0, h],
    ],
    [
      [0, h],
      [0, 0],
    ],
  ];
  for (let k = 0; k < 18; k++) {
    const len = tenth(3 + rand() * 9);
    if (k % 2) {
      const x = tenth(1 + rand() * (w - 2));
      const y = tenth(rand() * (h - len));
      out.push([
        [x, y],
        [x, y + len],
      ]);
    } else {
      const y = tenth(1 + rand() * (h - 2));
      const x = tenth(rand() * (w - len));
      out.push([
        [x, y],
        [x + len, y],
      ]);
    }
  }
  // Columns, 0.4 m square, on a grid that is not quite regular.
  for (let k = 0; k < 10; k++) {
    const x = tenth(2 + rand() * (w - 4));
    const y = tenth(2 + rand() * (h - 4));
    out.push(
      [
        [x, y],
        [x + 0.4, y],
      ],
      [
        [x + 0.4, y],
        [x + 0.4, y + 0.4],
      ],
      [
        [x + 0.4, y + 0.4],
        [x, y + 0.4],
      ],
      [
        [x, y + 0.4],
        [x, y],
      ],
    );
  }
  return out;
}

interface Drawn {
  /** Points per metre on paper. */
  metre: number;
  /** Where the building's corner lies on the sheet, in points. */
  origin: P;
  /** The turn, clockwise as seen, in degrees. */
  turn: number;
}

function place(d: Drawn, [x, y]: P): P {
  const a = (d.turn * Math.PI) / 180;
  return [
    d.origin[0] + d.metre * (x * Math.cos(a) - y * Math.sin(a)),
    d.origin[1] + d.metre * (x * Math.sin(a) + y * Math.cos(a)),
  ];
}

function drawWalls(c: Content, d: Drawn, list: Array<[P, P]>): void {
  c.grey(0.5, 0.35);
  for (const [a, b] of list) {
    const [x0, y0] = place(d, a);
    const [x1, y1] = place(d, b);
    c.line(x0, y0, x1, y1);
  }
}

/** Pipes as bands at 160 mm or 110 mm, or as lines on a layer. */
function drawPipes(
  c: Content,
  d: Drawn,
  list: Array<[P, P]>,
  color: number,
  od: number,
  layer: string | null,
): void {
  if (layer) c.layer(layer);
  c.pen(color, layer ? 0.7 : 0.1);
  for (const [a, b] of list) {
    const [x0, y0] = place(d, a);
    const [x1, y1] = place(d, b);
    if (layer) c.line(x0, y0, x1, y1);
    else band(c, x0, y0, x1, y1, od * d.metre);
  }
  if (layer) c.end();
}

function titleBlock(c: Content, scale: string): void {
  c.grey(0, 0.7);
  c.polyline(
    [
      [2900, 2100],
      [3300, 2100],
      [3300, 2340],
      [2900, 2340],
    ],
    's',
  );
  c.line(2900, 2200, 3300, 2200);
  c.text(`SCALE ${scale}`, 2920, 2290, 14);
}

export interface OverlapOptions {
  /** Pipes as lines on the layers SEWER and WATER, not as bands. */
  lines?: boolean;
}

/** The general plan at 1:100: the building, a second one, and the street sewer. */
export function generalPlan(options: OverlapOptions = {}): Buffer {
  const c = new Content();
  const site: Drawn = { metre: AT_100, origin: [600, 500], turn: 0 };
  drawWalls(c, site, walls(7, 30, 20));
  drawWalls(
    c,
    { ...site, origin: [600 + 45 * AT_100, 500] },
    walls(11, 25, 18),
  );
  const layer = (name: string) => (options.lines ? name : null);
  drawPipes(
    c,
    site,
    [...SEWER, ...SEWER_GENERAL],
    0xff7f00,
    0.16,
    layer('SEWER'),
  );
  drawPipes(c, site, WATER, 0x0066ff, 0.11, layer('WATER'));
  titleBlock(c, '1:100');
  return buildPdf([{ width: 3370, height: 2384, content: c }], {
    compress: true,
  });
}

/** The building again at 1:50, turned 30° clockwise on its sheet. */
export function buildingSheet(options: OverlapOptions = {}): Buffer {
  const c = new Content();
  const d: Drawn = {
    metre: AT_100 * 2,
    origin: [900, 300],
    turn: OVERLAP.turn,
  };
  drawWalls(c, d, walls(7, 30, 20));
  const layer = (name: string) => (options.lines ? name : null);
  drawPipes(c, d, [...SEWER, ...SEWER_DETAIL], 0xff7f00, 0.16, layer('SEWER'));
  drawPipes(c, d, [...WATER, ...WATER_DETAIL], 0x0066ff, 0.11, layer('WATER'));
  titleBlock(c, '1:50');
  return buildPdf([{ width: 3370, height: 2384, content: c }], {
    compress: true,
  });
}

/** Another building at 1:50, which the general plan does not show. */
export function otherBuilding(): Buffer {
  const c = new Content();
  const d: Drawn = { metre: AT_100 * 2, origin: [500, 400], turn: 0 };
  drawWalls(c, d, walls(23, 26, 17));
  drawPipes(c, d, ELSEWHERE, 0xff7f00, 0.16, null);
  titleBlock(c, '1:50');
  return buildPdf([{ width: 3370, height: 2384, content: c }], {
    compress: true,
  });
}

/**
 * The two sheets' wall and pipe segments as x0, y0, x1, y1 in points, for
 * unit tests: the building sheet turned by `turn` degrees at 1:50, or one of
 * a building the plan does not show, and the general plan at 1:100.
 */
export function overlapSegments(
  turn: number,
  elsewhere = false,
): { general: Float64Array; detail: Float64Array } {
  const segs = (d: Drawn, list: Array<[P, P]>) =>
    Float64Array.from(
      list.flatMap(([a, b]) => [...place(d, a), ...place(d, b)]),
    );
  const site: Drawn = { metre: AT_100, origin: [600, 500], turn: 0 };
  const other: Drawn = { ...site, origin: [600 + 45 * AT_100, 500] };
  const general = new Float64Array([
    ...segs(site, [...walls(7, 30, 20), ...SEWER, ...SEWER_GENERAL, ...WATER]),
    ...segs(other, walls(11, 25, 18)),
  ]);
  const d: Drawn = { metre: AT_100 * 2, origin: [1500, 900], turn };
  const detail = segs(
    d,
    elsewhere
      ? [...walls(23, 26, 17), ...ELSEWHERE]
      : [
          ...walls(7, 30, 20),
          ...SEWER,
          ...SEWER_DETAIL,
          ...WATER,
          ...WATER_DETAIL,
        ],
  );
  return { general, detail };
}

/** Where a point of the building, in metres, lies on the general plan. */
export const onGeneral = (p: P): P =>
  place({ metre: AT_100, origin: [600, 500], turn: 0 }, p);

/** Where a point of the building, in metres, lies on the building sheet of `overlapSegments`. */
export const onDetail = (p: P, turn: number): P =>
  place({ metre: AT_100 * 2, origin: [1500, 900], turn }, p);
