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
  /**
   * The title block gives the scale as indicated, and the only ratio on the
   * sheet is the caption of a graphic bar drawn for another view.
   */
  asIndicated?: boolean;
  /** The building sheet is drawn at 1:25, though its title block says 1:50. */
  misCaptioned?: boolean;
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
  if (options.asIndicated) {
    titleBlock(c, 'As indicated');
    c.text('VISUAL SCALE 1:50', 2920, 2060, 10);
  } else titleBlock(c, '1:100');
  return buildPdf([{ width: 3370, height: 2384, content: c }], {
    compress: true,
  });
}

/** The building again at 1:50, turned 30° clockwise on its sheet. */
export function buildingSheet(options: OverlapOptions = {}): Buffer {
  const c = new Content();
  const d: Drawn = {
    metre: AT_100 * (options.misCaptioned ? 4 : 2),
    origin: options.misCaptioned ? [1200, 100] : [900, 300],
    turn: options.misCaptioned ? 0 : OVERLAP.turn,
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

/**
 * A made-up hall on a 6 m grid, A to D across and 1 to 3 down, with drainage
 * drawn as single lines, and an enlarged plan of grid bay B-C/1-3 at 1:50.
 * The enlarged plan cuts every grid line and the main run at the bay's edge,
 * so none of its lines has the length of a line on the general plan; it also
 * draws a pit the general plan leaves out.
 */
export const ENLARGED = {
  drain: { color: '#008c33', general: 30, detail: 13, shared: 13, net: 30 },
  scale: 0.5,
};

/** Grid lines in metres on the ground: x of A-D, then y of 1-3. */
const GRID_X = [0, 6, 12, 18];
const GRID_Y = [0, 6, 12];
/**
 * The drainage of the general plan: the main run and two branches a bay
 * apart, so the enlarged bay laid one bay to the left fits nearly as well.
 */
const DRAIN: Array<[P, P]> = [
  [
    [1, 9],
    [17, 9],
  ],
  [
    [8, 9],
    [8, 2],
  ],
  [
    [2, 9],
    [2, 2],
  ],
];
/** The same drainage as the enlarged plan draws it, cut at the bay's edge. */
const DRAIN_BAY: Array<[P, P]> = [
  [
    [6, 9],
    [12, 9],
  ],
  [
    [8, 9],
    [8, 2],
  ],
];
/** A pit drawn on the enlarged plan only. */
const PIT: Array<[P, P]> = [
  [
    [9.5, 3],
    [11, 3],
  ],
  [
    [11, 3],
    [11, 5],
  ],
  [
    [11, 5],
    [9.5, 5],
  ],
  [
    [9.5, 5],
    [9.5, 3],
  ],
];

/**
 * A notes box on the enlarged plan's paper. Laid on the general plan, its
 * right and top edges fall 0.1 m from grid lines D and 1, near enough to
 * draw a loose fit off its place.
 */
const NOTES: Array<[P, P]> = [
  [
    [15, 0.1],
    [17.9, 0.1],
  ],
  [
    [17.9, 0.1],
    [17.9, 2],
  ],
  [
    [17.9, 2],
    [15, 2],
  ],
  [
    [15, 2],
    [15, 0.1],
  ],
];

/** Grid lines from `x0` to `x1` and from `y0` to `y1`, in metres. */
function gridLines(
  xs: readonly number[],
  ys: readonly number[],
  [x0, x1]: [number, number],
  [y0, y1]: [number, number],
): Array<[P, P]> {
  return [
    ...xs.map((x): [P, P] => [
      [x, y0],
      [x, y1],
    ]),
    ...ys.map((y): [P, P] => [
      [x0, y],
      [x1, y],
    ]),
  ];
}

const HALL: Drawn = { metre: AT_100, origin: [300, 200], turn: 0 };
const BAY: Drawn = { metre: AT_100 * 2, origin: [-100, 150], turn: 0 };
const HALL_GRID = gridLines(GRID_X, GRID_Y, [-1.5, 19.5], [-1.5, 13.5]);
const BAY_GRID = gridLines([6, 12], GRID_Y, [5, 13], [-1, 13]);

function drawLines(c: Content, d: Drawn, list: Array<[P, P]>): void {
  for (const [a, b] of list) {
    const [x0, y0] = place(d, a);
    const [x1, y1] = place(d, b);
    c.line(x0, y0, x1, y1);
  }
}

function hallSheet(
  d: Drawn,
  grid: Array<[P, P]>,
  drain: Array<[P, P]>,
  pit: boolean,
  scale: string,
): Buffer {
  const c = new Content();
  c.grey(0.55, 0.4).dash([8, 3, 2, 3]);
  drawLines(c, d, grid);
  c.dash();
  c.pen(0x008c33, 1.2);
  drawLines(c, d, drain);
  if (pit) {
    c.grey(0.55, 0.8).dash([5, 3]);
    drawLines(c, d, PIT);
    c.dash();
    c.grey(0, 1);
    drawLines(c, d, NOTES);
  }
  titleBlock(c, scale);
  return buildPdf([{ width: 3370, height: 2384, content: c }], {
    compress: true,
  });
}

/** The hall's general plan at 1:100. */
export const hallPlan = (): Buffer =>
  hallSheet(HALL, HALL_GRID, DRAIN, false, '1:100');

/** Grid bay B-C/1-3 of the hall enlarged at 1:50. */
export const enlargedBay = (): Buffer =>
  hallSheet(BAY, BAY_GRID, DRAIN_BAY, true, '1:50');

/** The two sheets' segments in points, for unit tests. */
export function enlargedSegments(): {
  general: Float64Array;
  detail: Float64Array;
} {
  const segs = (d: Drawn, list: Array<[P, P]>) =>
    Float64Array.from(
      list.flatMap(([a, b]) => [...place(d, a), ...place(d, b)]),
    );
  return {
    general: segs(HALL, [...HALL_GRID, ...DRAIN]),
    detail: segs(BAY, [...BAY_GRID, ...DRAIN_BAY, ...PIT, ...NOTES]),
  };
}

/** Where a point of the hall, in metres, lies on the general plan and on the enlarged plan. */
export const onHall = (p: P): P => place(HALL, p);
export const onBay = (p: P): P => place(BAY, p);

/**
 * Forty pieces of one straight dashed line, of uneven lengths, 0.15 m apart:
 * an edge drawn the same on two sheets and nothing else.
 */
const DASHES = Array.from({ length: 40 }, (_, i) => 0.6 + ((i * 7) % 5) * 0.15);

function dashedLine(c: Content, x0: number, y: number, metre: number): void {
  c.grey(0.5, 0.35);
  let x = x0;
  for (const len of DASHES) {
    c.line(x, y, x + len * metre, y);
    x += (len + 0.15) * metre;
  }
}

/**
 * A 1:100 plan with walls and the dashed line, and a 1:50 sheet holding only
 * the same dashed line. Every line of the detail lies on one general line,
 * so the fit is exact but places a box with no height: nothing says where
 * across that line the detail sheet belongs.
 */
export function oneLinePlan(): Buffer {
  const c = new Content();
  c.grey(0.5, 0.35);
  for (let k = 0; k < 12; k++)
    c.line(400 + k * 150, 300, 400 + k * 150, 300 + (3 + (k % 4)) * AT_100);
  for (let k = 0; k < 8; k++)
    c.line(400, 1500 + k * 60, 400 + (5 + k) * AT_100, 1500 + k * 60);
  dashedLine(c, 600, 1300, AT_100);
  titleBlock(c, '1:100');
  return buildPdf([{ width: 3370, height: 2384, content: c }], {
    compress: true,
  });
}

export function oneLineDetail(): Buffer {
  const c = new Content();
  dashedLine(c, 300, 900, AT_100 * 2);
  titleBlock(c, '1:50');
  return buildPdf([{ width: 3370, height: 2384, content: c }], {
    compress: true,
  });
}
