// A made-up floor plan at 1:100 whose areas are known: a U-shaped building
// with a notch in its lower side, a courtyard, two shafts marked with a cross, rooms with their
// areas written in them, a stair drawn against the outside with single lines,
// and a shed apart. Every line, label and number here is invented.

import { buildPdf, Content } from './pdf.ts';

/** Points per metre at 1:100. */
export const M = ((72 / 25.4) * 1000) / 100;
/** Where the building's top-left corner is, in points. */
const OX = 150;
const OY = 150;
const X = (m: number) => OX + m * M;
const Y = (m: number) => OY + m * M;

/** What the plan holds, in square metres, measured to the middle of the lines. */
export const PLAN_AREAS = {
  /** The walls' style, as `layers --by style` names it. */
  walls: '(no layer)@#666666 w0.70 solid',
  /** 30 x 20 m less the 10 x 8 m notch. */
  gross: 520,
  /** The notch, open to the outside along its 10 m mouth. */
  recess: 80,
  /** The stair against the left wall, 2 x 3 m, closed by single lines. */
  stair: 6,
  /** The courtyard inside its walls, 4 x 5 m. */
  courtyard: 20,
  /** The shaft marked with a cross, 1.5 x 1.2 m. */
  shaft: 1.8,
  /** Gross less the courtyard and the shaft; the small shaft stays in. */
  net: 520 - 20 - 1.8,
  /** The shed apart, 5 x 4 m inside walls 0.2 m thick: 5.4 x 4.4 m. */
  shed: 23.76,
  /** Where the shed is, as --region. */
  shedRegion: `${Math.round(X(33))},${Math.round(Y(1))},${Math.round(X(40))},${Math.round(Y(7))}`,
  /** Rooms with their stated areas, all measuring what they state. */
  rooms: { OFFICE: 12, MEETING: 12, STORE: 6 },
  /** A point inside the meeting room, as --void takes it. */
  meeting: `${Math.round(X(4))},${Math.round(Y(9))}`,
};

/** A wall from (x0, y0) to (x1, y1) in metres, as closed boxes between its openings. */
function wall(
  c: Content,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  openings: Array<[number, number]> = [],
  separate = false,
): void {
  const along = x1 - x0 >= y1 - y0;
  const from = along ? x0 : y0;
  const to = along ? x1 : y1;
  const cuts = [...openings].sort((a, b) => a[0] - b[0]);
  const pieces: Array<[number, number]> = [];
  let at = from;
  for (const [a, b] of cuts) {
    pieces.push([at, a]);
    at = b;
  }
  pieces.push([at, to]);
  for (const [a, b] of pieces) {
    const [px0, py0, px1, py1] = along ? [a, y0, b, y1] : [x0, a, x1, b];
    const corners: Array<[number, number]> = [
      [X(px0), Y(py0)],
      [X(px1), Y(py0)],
      [X(px1), Y(py1)],
      [X(px0), Y(py1)],
    ];
    if (separate)
      // Some programs plot each edge as a line of its own.
      for (let k = 0; k < 4; k++) {
        const p = corners[k] as [number, number];
        const q = corners[(k + 1) % 4] as [number, number];
        c.line(p[0], p[1], q[0], q[1]);
      }
    else c.polyline(corners, 's');
  }
}

/** A room drawn with single lines, with a door in its lower side. */
function room(
  c: Content,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  door: [number, number],
): void {
  c.line(X(x0), Y(y0), X(x1), Y(y0));
  c.line(X(x0), Y(y0), X(x0), Y(y1));
  c.line(X(x1), Y(y0), X(x1), Y(y1));
  c.line(X(x0), Y(y1), X(door[0]), Y(y1));
  c.line(X(door[1]), Y(y1), X(x1), Y(y1));
}

/**
 * The plan; with `shaftInRoom`, that shaft word is also written inside the
 * office, a closed space whose own label states its area, as a riser or a
 * lift marked in a room's space is.
 */
export function areaPlan(shaftInRoom?: string): Buffer {
  const c = new Content();
  const t = 0.3;
  // The frame round the sheet, in thin black.
  c.grey(0, 0.28);
  c.polyline(
    [
      [10, 10],
      [1290, 10],
      [1290, 890],
      [10, 890],
    ],
    's',
  );
  // The walls, in grey, 0.7 points wide. The outer face is the outline.
  c.grey(0.4, 0.7);
  wall(c, 0, 0, 30, t, [
    [5, 7],
    [12, 14.8],
  ]);
  wall(c, 30 - t, 0, 30, 20, [[8, 9]]);
  wall(c, 20, 20 - t, 30, 20, [[24, 26]]);
  wall(c, 20, 12, 20 + t, 20);
  wall(c, 10, 12 - t, 20 + t, 12);
  wall(c, 10 - t, 12 - t, 10, 20);
  wall(c, 0, 20 - t, 10, 20, [[3, 4]], true);
  wall(c, 0, 0, t, 20, [[15, 16.2]], true);
  // The courtyard: a 4 x 5 m space inside walls 0.2 m thick.
  wall(c, 12.8, 3.8, 17.2, 4);
  wall(c, 12.8, 9, 17.2, 9.2);
  wall(c, 12.8, 4, 13, 9);
  wall(c, 17, 4, 17.2, 9);
  // Two shafts drawn as boxes, each marked with a cross.
  const box = (x0: number, y0: number, x1: number, y1: number) =>
    c.polyline(
      [
        [X(x0), Y(y0)],
        [X(x1), Y(y0)],
        [X(x1), Y(y1)],
        [X(x0), Y(y1)],
      ],
      's',
    );
  box(24, 3, 25.5, 4.2);
  box(27, 3, 27.6, 3.6);
  // Rooms with single walls and a door each.
  room(c, 2, 2, 6, 5, [3, 3.9]);
  room(c, 2, 7.5, 6, 10.5, [3, 3.9]);
  room(c, 7, 2, 9, 5, [7.5, 8.4]);
  // A stair against the left wall, outside: three single lines.
  c.line(X(-2), Y(8), X(0), Y(8));
  c.line(X(-2), Y(8), X(-2), Y(11));
  c.line(X(-2), Y(11), X(0), Y(11));
  // A shed apart, 5 x 4 m, its walls 0.2 m thick drawn outside its space.
  wall(c, 34 - 0.2, 2 - 0.2, 39 + 0.2, 2);
  wall(c, 34 - 0.2, 6, 39 + 0.2, 6 + 0.2);
  wall(c, 34 - 0.2, 2, 34, 6);
  wall(c, 39, 2, 39 + 0.2, 6);
  // The crosses, in thin black.
  c.grey(0, 0.25);
  c.line(X(24), Y(3), X(25.5), Y(4.2));
  c.line(X(25.5), Y(3), X(24), Y(4.2));
  c.line(X(27), Y(3), X(27.6), Y(3.6));
  c.line(X(27.6), Y(3), X(27), Y(3.6));
  // Grid lines, dashed, across the building.
  c.grey(0.6, 0.25).dash([12, 3, 2, 3]);
  for (const m of [0, 10, 20, 30]) c.line(X(m), Y(-3), X(m), Y(23));
  c.dash();
  // Labels: names above the areas they state.
  const label = (text: string, xm: number, ym: number) =>
    c.text(text, X(xm) - text.length * 2.2, Y(ym), 8);
  label('OFFICE', 4, 3.2);
  label('12.00 m2', 4, 3.7);
  label('MEETING', 4, 8.7);
  label('12.00 m2', 4, 9.2);
  label('STORE', 8, 3.2);
  label('6.00 m²', 8, 3.7);
  label('COURTYARD', 15, 6.5);
  label('SHAFT', 24.75, 3.75);
  // Latin text is font text; Hebrew comes as a CAD stroke-font comment.
  const latin = shaftInRoom !== undefined && /^[\x20-\x7e]+$/.test(shaftInRoom);
  if (shaftInRoom && latin) label(shaftInRoom, 4, 4.4);
  label('GROSS AREA 520.00 m2', 2, 25);
  c.text('SCALE 1:100', 1150, 870, 10);
  const comments =
    shaftInRoom && !latin
      ? [{ text: shaftInRoom, x0: X(3.6), y0: Y(4.1), x1: X(4.4), y1: Y(4.5) }]
      : [];
  return buildPdf([{ width: 1300, height: 900, content: c, comments }]);
}

/**
 * A made-up plan whose walls are 200 mm filled bands, the way some CAD
 * programs export poché, plus one partition drawn as stroked lines of the
 * same colour. Areas are the clear sizes inside the faces.
 */
export const FILLED_AREAS = {
  /** Inside the outer faces: 12.4 x 8.4 m. */
  gross: 12.4 * 8.4,
  /** Clear rooms, in square metres. */
  rooms: { OFFICE: 32, STORE: 23.4, MEETING: 37.44 },
  /** Every filled band is this thick, in millimetres. */
  wallMm: 200,
};

/**
 * The same rooms drawn only as coloured filled bands, so the reader keeps
 * each band as a line along its middle. The clear sizes are unchanged.
 */
export const COLOURED_AREAS = {
  gross: 8.4 * 6.4,
  rooms: { LEFT: 23.4, RIGHT: 23.4 },
  wallMm: 200,
};

/** A filled band from (x0, y0) to (x1, y1) in metres, cut by openings along it. */
function filledBand(
  c: Content,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  openings: Array<[number, number]> = [],
): void {
  const along = x1 - x0 >= y1 - y0;
  const from = along ? x0 : y0;
  const to = along ? x1 : y1;
  const cuts = [...openings].sort((a, b) => a[0] - b[0]);
  const pieces: Array<[number, number]> = [];
  let at = from;
  for (const [a, b] of cuts) {
    pieces.push([at, a]);
    at = b;
  }
  pieces.push([at, to]);
  for (const [a, b] of pieces) {
    const [px0, py0, px1, py1] = along ? [a, y0, b, y1] : [x0, a, x1, b];
    c.polyline(
      [
        [X(px0), Y(py0)],
        [X(px1), Y(py0)],
        [X(px1), Y(py1)],
        [X(px0), Y(py1)],
      ],
      'f',
    );
  }
}

/** Grey poché for the filled walls, and the same grey for stroked lines. */
function wallGrey(c: Content): void {
  c.ops.push({ kind: 'raw', text: '0.5 G 0.5 g 0.7 w' });
}

/**
 * Outer walls and one partition are 200 mm grey filled bands. The other
 * partition is two stroked lines of that colour, so a reading needs both.
 */
export function filledWallPlan(): Buffer {
  const c = new Content();
  const t = 0.2;
  wallGrey(c);
  filledBand(c, -t, -t, 12 + t, 0, [[2, 3.2]]);
  filledBand(c, -t, 8, 12 + t, 8 + t);
  filledBand(c, -t, 0, 0, 8);
  filledBand(c, 12, 0, 12 + t, 8);
  filledBand(c, 4.2, 3, 12, 3.2, [[8, 9]]);
  // The partition between the office and the rooms on the right, stroked.
  const face = (x: number, y0: number, y1: number) =>
    c.line(X(x), Y(y0), X(x), Y(y1));
  face(4, 0, 3.5);
  face(4, 4.5, 8);
  face(4.2, 0, 3.5);
  face(4.2, 4.5, 8);
  const label = (text: string, xm: number, ym: number) =>
    c.text(text, X(xm) - text.length * 2.2, Y(ym), 8);
  label('OFFICE', 2, 3.6);
  label('32.00 m2', 2, 4.1);
  label('STORE', 8, 1.2);
  label('23.40 m2', 8, 1.7);
  label('MEETING', 8, 5.2);
  label('37.44 m2', 8, 5.7);
  c.text('SCALE 1:100', 700, 620, 10);
  return buildPdf([{ width: 1000, height: 720, content: c }]);
}

/** Two rooms whose walls are coloured filled bands 200 mm thick. */
export function colouredWallPlan(): Buffer {
  const c = new Content();
  const t = 0.2;
  c.pen(0x2255aa, 0.4);
  filledBand(c, -t, -t, 8 + t, 0, [[1, 2]]);
  filledBand(c, -t, 6, 8 + t, 6 + t);
  filledBand(c, -t, 0, 0, 6);
  filledBand(c, 8, 0, 8 + t, 6);
  filledBand(c, 3.9, 0, 4.1, 6, [[2.5, 3.5]]);
  const label = (text: string, xm: number, ym: number) =>
    c.text(text, X(xm) - text.length * 2.2, Y(ym), 8);
  label('LEFT', 2, 2.6);
  label('23.40 m2', 2, 3.1);
  label('RIGHT', 6, 2.6);
  label('23.40 m2', 6, 3.1);
  c.text('SCALE 1:100', 700, 560, 10);
  return buildPdf([{ width: 1000, height: 700, content: c }]);
}
