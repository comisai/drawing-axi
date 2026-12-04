// A 1:50 plan that keeps no layers, drawn in greys with coloured pipes, as
// some exports write a sheet. Its legend's samples are small pictures of a
// pipe, not lines: a JPEG, a picture with a dark outline whose colour is a
// little off the pipe's ink, a plain one, and a longer one centred on the
// same line. In the plan, four room names each sit beside a short black or
// grey line the samples' length, all starting in one column: a legend of
// lines to a reader that cannot see the pictures. Every picture and name
// here is made up in the test.

import { deflateSync } from 'node:zlib';
import { buildPdf, Content } from './pdf.ts';

/** Points per metre at 1:50, and per millimetre on paper. */
const M50 = ((72 / 25.4) * 1000) / 50;
const MM = 72 / 25.4;

const WIDTH = 1190.55;
const HEIGHT = 841.89;

/** A JPEG 64 by 16 pixels of one colour, #ff7f00. */
const ORANGE_JPEG =
  '/9j/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ' +
  'EBAQEBAQEBAQEBAQEBAQEBAQH/wAARCAAQAEADAREAAhEAAxEA/8QAHwAAAQUBAQEBAQEA' +
  'AAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1' +
  'FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpT' +
  'VFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztL' +
  'W2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oADAMBAAIA' +
  'AwAAPwD62r+Vav6U6KKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKK//2Q==';

export const PICTURE_LEGEND = {
  /** Each row's caption and the ink the legend names, top first. */
  rows: [
    ['SAN sewer', '#ff7f00'],
    ['CW cold water', '#0080ff'],
    ['DR drainage', '#8000ff'],
    ['SP sprinkler', '#ff0000'],
  ],
  /** Metres of each pipe in the plan. */
  metres: {
    'SAN sewer': 20,
    'CW cold water': 10,
    'DR drainage': 6,
    'SP sprinkler': 8,
  },
  /** The legend column's left and right edges, with its captions. */
  column: [40, 170],
  /** The room names beside short plan lines. */
  rooms: ['LOBBY', 'STAIR HALL', 'SERVICE ROOM', 'STORE ROOM'],
};

/** RGB pixels `w` by `h`: `inside` with a `border` of `edge` pixels round it. */
function pipePicture(
  w: number,
  h: number,
  inside: [number, number, number],
  edge: number,
  border: [number, number, number] = [0x20, 0x20, 0x20],
): Buffer {
  const out = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const rim = x < edge || y < edge || x >= w - edge || y >= h - edge;
      out.set(rim ? border : inside, (y * w + x) * 3);
    }
  return out;
}

const rgbImage = (name: string, w: number, h: number, pixels: Buffer) => ({
  name,
  dict: `/Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`,
  data: deflateSync(pixels),
});

/**
 * The sheet. With `pictures: false` its legend is left out, so the room
 * names beside plan lines are the only rows a legend search could take.
 */
export function pictureLegendSheet({ pictures = true } = {}): Buffer {
  const c = new Content();
  const long = 12 * MM;
  const tall = 2 * MM;
  /** Draw image `name` over the sheet box from x, y (top), w by h points. */
  const place = (name: string, x: number, y: number, w: number, h: number) =>
    c.ops.push({
      kind: 'raw',
      text: `q ${w} 0 0 ${h} ${x} ${HEIGHT - y - h} cm /${name} Do Q`,
    });
  if (pictures) {
    PICTURE_LEGEND.rows.forEach(([caption], i) => {
      const y = 100 + i * 24;
      // The last sample is half as long again, centred on the same line.
      const w = i === 3 ? long * 1.5 : long;
      place(`Im${i}`, 40 + long / 2 - w / 2, y, w, tall);
      c.grey(0, 1);
      c.text(caption as string, 40 + long + 14, y + 5, 8);
    });
  }
  // The plan: grey walls, and room names beside short black and grey lines.
  c.grey(0.16, 0.7);
  c.polyline(
    [
      [400, 200],
      [1100, 200],
      [1100, 760],
      [400, 760],
    ],
    's',
  );
  PICTURE_LEGEND.rooms.forEach((room, i) => {
    const y = 300 + i * 30;
    if (i % 2) c.grey(0, 0.35);
    else c.grey(0.16, 0.35);
    c.line(560, y, 560 + long, y);
    c.grey(0, 1);
    c.text(room, 560 + long + 14, y + 3, 8);
  });
  // The pipes, in the inks the legend names.
  const pipe = (color: number, y: number, metres: number) => {
    c.pen(color, 0.7);
    c.line(450, y, 450 + metres * M50, y);
  };
  pipe(0xff7f00, 520, 20);
  pipe(0x0080ff, 560, 10);
  pipe(0x8000ff, 600, 6);
  pipe(0xff0000, 640, 8);
  c.grey(0, 1);
  c.text('GROUND FLOOR PLUMBING', 900, 790, 11);
  c.text('SCALE 1:50', 900, 810, 9);
  return buildPdf([
    {
      width: WIDTH,
      height: HEIGHT,
      content: c,
      images: pictures
        ? [
            {
              name: 'Im0',
              dict: '/Width 64 /Height 16 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',
              data: Buffer.from(ORANGE_JPEG, 'base64'),
            },
            // A little off the pipe's ink #0080ff, with a dark outline.
            rgbImage('Im1', 60, 12, pipePicture(60, 12, [0x02, 0x7e, 0xfc], 2)),
            rgbImage('Im2', 60, 12, pipePicture(60, 12, [0x80, 0x00, 0xff], 0)),
            rgbImage('Im3', 90, 12, pipePicture(90, 12, [0xff, 0x00, 0x00], 1)),
          ]
        : [],
    },
  ]);
}

export const TAGGED_PLAN = {
  /** The legend's rows: a sample line in each ink. */
  rows: [
    ['SAN sewer', '#ff7f00'],
    ['CW cold water', '#0080ff'],
    ['DR drainage', '#8000ff'],
  ],
  metres: { 'SAN sewer': 20, 'CW cold water': 10, 'DR drainage': 6 },
  /** Pipe tags in the plan, each beside a short piece of its pipe. */
  tags: [
    ['SAN-160', 0xff7f00],
    ['CWS-25', 0x0080ff],
    ['DRN-110', 0x8000ff],
    ['SAN-110', 0xff7f00],
  ] as Array<[string, number]>,
  /** The captions of a legend drawn over the plan. */
  over: [
    ['SAN sewer', 0xff7f00],
    ['CW cold water', 0x0080ff],
    ['DR drainage', 0x8000ff],
  ] as Array<[string, number]>,
};

/**
 * A 1:50 plan with no layers: a legend of three sample lines at the left,
 * in a clear margin, and in the plan, among grey walls drawn every 10
 * points, four pipe tags in a column, each beside a short piece of its
 * pipe the samples' length. The tags show as many inks as the legend, in
 * more rows: a reader that ranks columns by their rows alone takes them.
 * With `over`, there is no legend in the margin, and the column in the
 * plan is a legend drawn over it: its captions name what each pipe carries.
 */
export function taggedPlanSheet({ over = false } = {}): Buffer {
  const c = new Content();
  const long = 12 * MM;
  if (!over)
    TAGGED_PLAN.rows.forEach(([caption, hex], i) => {
      const y = 100 + i * 24;
      c.pen(Number.parseInt((hex as string).slice(1), 16), 0.7);
      c.line(40, y, 40 + long, y);
      c.grey(0, 1);
      c.text(caption as string, 40 + long + 14, y + 3, 8);
    });
  // The plan's walls: grey lines every 10 points.
  c.grey(0.16, 0.25);
  for (let x = 400; x <= 1100; x += 10) c.line(x, 200, x, 760);
  for (let y = 200; y <= 760; y += 10) c.line(400, y, 1100, y);
  (over ? TAGGED_PLAN.over : TAGGED_PLAN.tags).forEach(([tag, color], i) => {
    const y = 305 + i * 30;
    c.pen(color, 0.7);
    c.line(560, y, 560 + long, y);
    c.grey(0, 1);
    c.text(tag, 560 + long + 14, y + 3, 8);
  });
  const pipe = (color: number, y: number, metres: number) => {
    c.pen(color, 0.7);
    c.line(450, y, 450 + metres * M50, y);
  };
  pipe(0xff7f00, 525, 20 - (long / M50) * 2);
  pipe(0x0080ff, 565, 10 - long / M50);
  pipe(0x8000ff, 605, 6 - long / M50);
  c.grey(0, 1);
  c.text('GROUND FLOOR PLUMBING', 900, 790, 11);
  c.text('SCALE 1:50', 900, 810, 9);
  return buildPdf([{ width: WIDTH, height: HEIGHT, content: c }]);
}
