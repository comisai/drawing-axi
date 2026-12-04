// Made-up sheets whose walls are knock-outs: a room's outer wall face is
// filled grey, and the room inside it is filled white over it, so the wall
// is the grey ring left between the two. Every shape, label and number here
// is invented.

import { buildPdf, Content } from './pdf.ts';

/** Points per metre at 1:200. */
export const M200 = ((72 / 25.4) * 1000) / 200;
/** The sheet's height in points; raw PDF operators count y up from it. */
const H = 842;

/** What the two-room sheet holds, in square metres. */
export const KNOCKOUT = {
  style: '(no layer)@#999999 knock-out',
  /** Room A: 26 x 13 m to the outer face, walls 0.2 m thick. */
  a: {
    region: '10,75,640,480',
    gross: 338,
    inside: 25.6 * 12.6,
    centre: 25.8 * 12.8,
    label: { x: 62, y: 362 },
  },
  /** Room B: 19 x 11 m to the outer face, walls 0.2 m thick. */
  b: {
    region: '640,75,1279,480',
    gross: 209,
    inside: 18.6 * 10.6,
    centre: 18.8 * 10.8,
  },
  /** A point on room A's wall ring, and one inside it, in sheet points. */
  wall: { x: 41.4, y: 320 },
  inside: { x: 200, y: 320 },
};

/**
 * The sheet the issue describes, in its own PDF operators: each room a grey
 * rectangle with a white one 0.2 m inside each side. With `whiteFirst`, the
 * white one is drawn before the grey, which then covers it: no wall shows.
 */
export function knockoutSheet(whiteFirst = false, scale = true): Buffer {
  const c = new Content();
  const room = (outer: string, inner: string, name: string, x: number) => {
    const grey = `0.6 0.6 0.6 rg\n${outer} re f`;
    const white = `1 1 1 rg\n${inner} re f`;
    c.ops.push({
      kind: 'raw',
      text: whiteFirst ? `${white}\n${grey}` : `${grey}\n${white}`,
    });
    c.ops.push({
      kind: 'raw',
      text: `0 0 0 rg\nBT /F1 10 Tf ${x} 475 Td (${name}) Tj ET`,
    });
  };
  room(
    '40 430 368.504 184.252',
    '42.835 432.835 362.835 178.583',
    'Room A',
    58,
  );
  room(
    '680 430 269.291 155.906',
    '682.835 432.835 263.622 150.236',
    'Room B',
    698,
  );
  if (scale) c.text('Scale 1:200', 1100, 800, 10);
  return buildPdf([{ width: 1300, height: H, content: c }]);
}

/** Sheet points from metres, with the drawing's corner at (100, 100). */
const P = (m: number) => 100 + m * M200;

type Pt = [number, number];
const at = (points: Array<[number, number]>): Pt[] =>
  points.map(([x, y]) => [P(x), P(y)]);

/** Fill colour as a grey level from 0 to 1. */
const fillGrey = (c: Content, level: number) =>
  c.ops.push({ kind: 'raw', text: `${level} g` });

/** Raw path operators for a ring of sheet points, in PDF space. */
const pathOps = (points: Pt[]): string =>
  `${points
    .map(
      ([x, y], i) => `${x.toFixed(3)} ${(H - y).toFixed(3)} ${i ? 'l' : 'm'}`,
    )
    .join(' ')} h`;

/** What the other sheets hold, in square metres. */
export const SHAPES = {
  /** An L: 20 x 12 m less an 8 x 6 m corner, walls 0.2 m thick. */
  l: { gross: 240 - 48, inside: 19.6 * 11.6 - 48, box: 240 },
  /** A 10 x 8 m room drawn as one path with a hole. */
  ring: { gross: 80, inside: 9.6 * 7.6 },
  /** One grey 20 x 10 m shape with two white rooms and a 0.2 m wall between. */
  pair: { gross: 200, room: 9.7 * 9.6 },
  /** A 10 x 8 m room in black lines over a pale floor tint. */
  tinted: { gross: 80 },
};

/** An L-shaped room: a grey L, and a white L 0.2 m inside it. */
export function lShapedSheet(): Buffer {
  const c = new Content();
  fillGrey(c, 0.6);
  c.polyline(
    at([
      [0, 0],
      [20, 0],
      [20, 6],
      [12, 6],
      [12, 12],
      [0, 12],
    ]),
    'f',
  );
  fillGrey(c, 1);
  c.polyline(
    at([
      [0.2, 0.2],
      [19.8, 0.2],
      [19.8, 5.8],
      [11.8, 5.8],
      [11.8, 11.8],
      [0.2, 11.8],
    ]),
    'f',
  );
  c.text('HALL', P(3), P(5), 8);
  c.text('Scale 1:200', 900, 800, 10);
  return buildPdf([{ width: 1100, height: H, content: c }]);
}

/**
 * A 10 x 8 m room drawn as one grey path whose inner ring is a hole: by the
 * even-odd rule, or by the non-zero rule with the inner ring wound the
 * other way.
 */
export function ringSheet(rule: 'even-odd' | 'non-zero'): Buffer {
  const c = new Content();
  const outer = at([
    [0, 0],
    [10, 0],
    [10, 8],
    [0, 8],
  ]);
  const inner = at([
    [0.2, 0.2],
    [9.8, 0.2],
    [9.8, 7.8],
    [0.2, 7.8],
  ]);
  // Non-zero needs the hole wound against the outer ring.
  const hole = rule === 'even-odd' ? inner : [...inner].reverse();
  c.ops.push({
    kind: 'raw',
    text: `0.6 g\n${pathOps(outer)} ${pathOps(hole)} ${rule === 'even-odd' ? 'f*' : 'f'}`,
  });
  c.text('STUDIO', P(3), P(4), 8);
  c.text('Scale 1:200', 900, 800, 10);
  return buildPdf([{ width: 1100, height: H, content: c }]);
}

/** One grey shape knocked out by two white rooms, a 0.2 m wall between them. */
export function pairSheet(): Buffer {
  const c = new Content();
  fillGrey(c, 0.6);
  c.polyline(
    at([
      [0, 0],
      [20, 0],
      [20, 10],
      [0, 10],
    ]),
    'f',
  );
  fillGrey(c, 1);
  for (const [x0, x1] of [
    [0.2, 9.9],
    [10.1, 19.8],
  ] as const)
    c.polyline(
      at([
        [x0, 0.2],
        [x1, 0.2],
        [x1, 9.8],
        [x0, 9.8],
      ]),
      'f',
    );
  c.text('WEST', P(4), P(5), 8);
  c.text('EAST', P(14), P(5), 8);
  c.text('Scale 1:200', 900, 800, 10);
  return buildPdf([{ width: 1100, height: H, content: c }]);
}

/**
 * A pale floor tint under a room drawn in black lines, and a pale shape
 * that only overlaps a grey one: neither is a wall.
 */
export function tintedSheet(): Buffer {
  const c = new Content();
  fillGrey(c, 0.93);
  c.polyline(
    at([
      [0, 0],
      [10, 0],
      [10, 8],
      [0, 8],
    ]),
    'f',
  );
  c.grey(0, 0.5);
  c.polyline(
    at([
      [0, 0],
      [10, 0],
      [10, 8],
      [0, 8],
    ]),
    's',
  );
  // A grey block with a white shape over one edge of it: not inside it.
  fillGrey(c, 0.6);
  c.polyline(
    at([
      [14, 0],
      [20, 0],
      [20, 5],
      [14, 5],
    ]),
    'f',
  );
  fillGrey(c, 1);
  c.polyline(
    at([
      [14.2, 0.2],
      [22, 0.2],
      [22, 4.8],
      [14.2, 4.8],
    ]),
    'f',
  );
  c.text('KITCHEN', P(3), P(4), 8);
  c.text('Scale 1:200', 900, 800, 10);
  return buildPdf([{ width: 1100, height: H, content: c }]);
}

/**
 * A 1:100 plan with no knock-out wall, only shapes that look like one: a
 * chamber drawn as a ring in a service's colour, large enough to hold a
 * room, a small grey ring, and a grey square symbol with a white centre.
 */
export function chamberSheet(): Buffer {
  const c = new Content();
  const M100 = M200 * 2;
  const ring = (colour: string, x: number, side: number, rim: number) => {
    const square = (x0: number, y0: number, s: number): Pt[] => [
      [x0, y0],
      [x0 + s, y0],
      [x0 + s, y0 + s],
      [x0, y0 + s],
    ];
    const outer = square(x, 100, side * M100);
    const inner = square(
      x + rim * M100,
      100 + rim * M100,
      (side - 2 * rim) * M100,
    );
    c.ops.push({
      kind: 'raw',
      text: `${colour}\n${pathOps(outer)} ${pathOps(inner)} f*`,
    });
  };
  ring('0.8 0.4 0 rg', 100, 3.4, 0.2);
  ring('0.6 g', 300, 1.8, 0.2);
  ring('0.6 g', 500, 0.8, 0.2);
  c.text('Scale 1:100', 900, 800, 10);
  return buildPdf([{ width: 1100, height: H, content: c }]);
}

/**
 * A 1:100 room of 10 x 8 m drawn only as four grey filled bands, 0.2 m
 * thick, with the area of its inside, 9.6 x 7.6 m, written under its name.
 * With `walls` 2, only two of the bands: they close no floor.
 */
export function bandRoomSheet(walls: 2 | 4 = 4): Buffer {
  const c = new Content();
  const M100 = M200 * 2;
  const Q = (m: number) => 100 + m * M100;
  fillGrey(c, 0.5);
  const bands: Array<[number, number, number, number]> = [
    [0, 0, 10, 0.2],
    [0, 7.8, 10, 8],
    [0, 0.2, 0.2, 7.8],
    [9.8, 0.2, 10, 7.8],
  ];
  for (const [x0, y0, x1, y1] of bands.slice(0, walls))
    c.polyline(
      [
        [Q(x0), Q(y0)],
        [Q(x1), Q(y0)],
        [Q(x1), Q(y1)],
        [Q(x0), Q(y1)],
      ],
      'f',
    );
  c.text('OFFICE', Q(4), Q(4), 8);
  c.text('73 m2', Q(4), Q(4) + 12, 8);
  c.text('Scale 1:100', 700, 800, 10);
  return buildPdf([{ width: 900, height: H, content: c }]);
}

/**
 * The two-band sheet's neighbour: a 10 x 8 m knock-out room at 1:200 with a
 * small picture, such as a logo, by the title block. With `detail`, the
 * sheet also states a detail at 1:20.
 */
export function logoRingSheet(detail = false): Buffer {
  const c = new Content();
  fillGrey(c, 0.6);
  c.polyline(
    at([
      [0, 0],
      [10, 0],
      [10, 8],
      [0, 8],
    ]),
    'f',
  );
  fillGrey(c, 1);
  c.polyline(
    at([
      [0.2, 0.2],
      [9.8, 0.2],
      [9.8, 7.8],
      [0.2, 7.8],
    ]),
    'f',
  );
  c.text('STUDIO', P(3), P(4), 8);
  c.text('Scale 1:200', 900, 800, 10);
  if (detail) c.text('Detail A  Scale 1:20', 700, 600, 10);
  c.ops.push({ kind: 'raw', text: 'q 60 0 0 40 1000 40 cm /Im1 Do Q' });
  return buildPdf([
    {
      width: 1100,
      height: H,
      content: c,
      images: [
        {
          name: 'Im1',
          dict: '/Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8',
          data: Uint8Array.of(0, 128, 128, 255),
        },
      ],
    },
  ]);
}

/** A sheet with nothing but a white background fill and a title. */
export function blankSheet(): Buffer {
  const c = new Content();
  fillGrey(c, 1);
  c.polyline(
    [
      [0, 0],
      [900, 0],
      [900, H],
      [0, H],
    ],
    'f',
  );
  c.text('Scale 1:100', 700, 800, 10);
  return buildPdf([{ width: 900, height: H, content: c }]);
}
