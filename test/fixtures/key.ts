// Made-up 1:100 sheets with a symbol key that stands apart from the line
// legend, inside the drawing's field, in a frame: three captioned samples in
// a column, with the captions on the right (as most keys are written) or on
// the left (as a key in a right-to-left script is). The key is drawn with a
// heavier pen than the plan, and its disc is filled and stroked where the
// plan's are only filled. Every line, label and number here is invented.

import { buildPdf, Content } from './pdf.ts';

/** Points per metre at 1:100. */
const M100 = ((72 / 25.4) * 1000) / 100;
const A3 = { width: 1190.55, height: 841.89 };

/** What the key sheet holds. */
export const KEY = {
  /** The box round the key, as --key takes it. */
  box: '40,40,320,200',
  captions: ['Type A head', 'Type B head', 'Valve box'],
  /** Placed on the plan, of each sample's kind, in the key's colour. */
  placed: { disc: 5, ring: 3, square: 0 },
  /** Squares of the valve box's size, in another colour. */
  redSquares: 2,
  cold_m: 20,
  /** With `notes`: the notes written on the plan beside a ring and a red square. */
  notes: ['Connect to main', 'Existing to remain'],
};

/** A circle of radius r as four curves; filled when `paint` says so. */
function circle(
  c: Content,
  cx: number,
  cy: number,
  r: number,
  paint: 'S' | 'f' | 'b',
): void {
  const k = 0.5523 * r;
  // Raw operators are in the file's own space, y up from the page's foot.
  const y = A3.height - cy;
  c.ops.push({ kind: 'raw', text: `${cx + r} ${y} m` });
  // Curves written as raw operators keep the four of one closed path.
  const curve = (pts: number[]) =>
    c.ops.push({ kind: 'raw', text: `${pts.join(' ')} c` });
  curve([cx + r, y + k, cx + k, y + r, cx, y + r]);
  curve([cx - k, y + r, cx - r, y + k, cx - r, y]);
  curve([cx - r, y - k, cx - k, y - r, cx, y - r]);
  curve([cx + k, y - r, cx + r, y - k, cx + r, y]);
  c.ops.push({ kind: 'raw', text: paint === 'S' ? 's' : paint });
}

/**
 * A plan with walls, a cold water run and the legend for it in a right
 * title strip, and, with `key`, a symbol key in the field: samples at one x
 * with their captions on the `key` side; `table` puts a cell line between
 * samples and captions, as a key table draws; `shaft` puts a hatched wall
 * there, as tags written across a shaft from risers in it. The plan places KEY.placed of each
 * sample's kind and KEY.redSquares red squares. Without `key` the sheet has
 * no samples at all. With `notes`, the strip has no line legend and a note
 * is written beside one placed ring and one red square, as a plan names a
 * connection or an existing fitting.
 */
export function keySheet(
  key?: 'right' | 'left' | 'table' | 'shaft',
  notes = false,
): Buffer {
  const c = new Content();
  // Frame and title strip.
  c.grey(0, 0.5);
  c.polyline(
    [
      [20, 20],
      [A3.width - 20, 20],
      [A3.width - 20, A3.height - 20],
      [20, A3.height - 20],
    ],
    's',
  );
  c.line(880, 20, 880, A3.height - 20);
  // Walls.
  const ox = 80;
  const oy = 260;
  const pt = (x: number, y: number): [number, number] => [
    ox + x * M100,
    oy + y * M100,
  ];
  c.grey(0, 1.4);
  c.polyline([pt(0, 0), pt(26, 0), pt(26, 18), pt(0, 18)], 's');
  // Cold water.
  c.pen(0x0040d9, 1.2);
  c.polyline([pt(2, 2), pt(2, 16), pt(8, 16)]);
  c.pen(0xd91a1a, 1.2);
  c.polyline([pt(3, 3), pt(3, 15), pt(9, 15)]);
  c.pen(0x008c33, 0.6);
  c.polyline([pt(24, 2), pt(24, 16)]);
  // The line legend in the strip.
  if (!notes) {
    c.grey(0, 1);
    c.text('LEGEND', 900, 100, 11);
    c.pen(0x0040d9, 1.2);
    c.line(900, 140, 950, 140);
    c.text('Cold water', 960, 143, 9);
    c.pen(0xd91a1a, 1.2);
    c.line(900, 166, 950, 166);
    c.text('Hot water', 960, 169, 9);
    c.pen(0x008c33, 0.6);
    c.line(900, 192, 950, 192);
    c.text('Drainage', 960, 195, 9);
  }
  c.grey(0, 1);
  c.polyline(
    [
      [890, 640],
      [1170, 640],
      [1170, 750],
      [890, 750],
    ],
    's',
  );
  c.text('FIRST FLOOR SPRINKLER PLAN', 900, 670, 11);
  c.text('SCALE 1:100', 900, 690, 9);
  const r = 0.2 * M100;
  // Placed on the plan, with a light pen: discs filled only.
  c.pen(0x000000, 0.25);
  const discs: Array<[number, number]> = [
    [4, 4],
    [8, 4],
    [12, 4],
    [16, 4],
    [20, 4],
  ];
  for (const [x, y] of discs) circle(c, ...pt(x, y), r, 'f');
  for (const [x, y] of [
    [4, 10],
    [8, 10],
    [12, 10],
  ] as Array<[number, number]>)
    circle(c, ...pt(x, y), r, 'S');
  c.pen(0xd91a1a, 0.25);
  for (const [x, y] of [
    [18, 12],
    [22, 12],
  ] as Array<[number, number]>)
    c.square(...pt(x, y), 2 * r);
  if (notes) {
    c.grey(0, 1);
    const [nx, ny] = pt(12, 10);
    c.text(KEY.notes[0] as string, nx + 8, ny + 3, 8);
    const [qx, qy] = pt(22, 12);
    c.text(KEY.notes[1] as string, qx + 8, qy + 3, 8);
  }
  if (key) {
    // The key: a frame, a title, and a sample of each kind, heavier.
    c.grey(0, 0.5);
    c.polyline(
      [
        [40, 40],
        [320, 40],
        [320, 200],
        [40, 200],
      ],
      's',
    );
    c.text('SYMBOLS', 60, 60, 9);
    const sx = key === 'left' ? 280 : 80;
    c.pen(0x000000, 0.5);
    circle(c, sx, 90, r, 'b');
    circle(c, sx, 120, r, 'S');
    c.square(sx, 150, 2 * r);
    c.grey(0, 1);
    if (key === 'table') c.line(91, 75, 91, 165);
    if (key === 'shaft') {
      c.line(96, 70, 96, 170);
      c.line(106, 70, 106, 170);
      for (let y = 70; y < 170; y += 4) c.line(96, y + 4, 106, y);
    }
    const cx = { right: sx + 16, left: 215, table: sx + 16, shaft: sx + 36 }[
      key
    ];
    KEY.captions.forEach((t, i) => {
      c.text(t, cx, 93 + i * 30, 8);
    });
  }
  return buildPdf([{ ...A3, content: c }]);
}
