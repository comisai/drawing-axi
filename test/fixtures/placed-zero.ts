// Made-up 1:100 sprinkler sheets for the floors where a legend symbol is
// placed nowhere. The legend in the right strip names two pipe rows and two
// head samples of one shape and size, one per colour; beside them stand a
// pipe row whose name a small box frames, as a legend writes a system's code
// in a box, and a title-block word in a cell of its own. In English, or in
// Hebrew as CAD writes it: stroke-font text kept as comments. Every line,
// label and number here is invented.

import { buildPdf, type Comment, Content } from './pdf.ts';

/** Points per metre at 1:100. */
const M100 = ((72 / 25.4) * 1000) / 100;
const A3 = { width: 1190.55, height: 841.89 };

/** The captions in each convention. */
export const HEAD_KEY = {
  en: {
    cold: 'Cold water',
    hot: 'Hot water',
    rain: 'Rain water',
    red: 'Ceiling head',
    black: 'Wall head',
    title: 'PLUMBING',
    sheet: 'BASEMENT FIRE PLAN',
  },
  he: {
    cold: 'קו אספקה',
    hot: 'קו חזרה',
    rain: 'קו שירות',
    red: 'ראש תקרה',
    black: 'ראש קיר',
    title: 'שרטוט',
    sheet: 'תכנית מרתף אש',
  },
} as const;

/** The head sample's colours: the legend's red and black, and an off-legend grey. */
export const HEAD_COLOURS = {
  red: 0xd91a1a,
  black: 0x000000,
  grey: 0x7a5c3d,
} as const;

/** A circle as four curves, stroked. */
function circle(c: Content, cx: number, cy: number, r: number): void {
  const k = 0.5523 * r;
  c.bezier(cx + r, cy, cx + r, cy + k, cx + k, cy + r, cx, cy + r);
  c.bezier(cx, cy + r, cx - k, cy + r, cx - r, cy + k, cx - r, cy);
  c.bezier(cx - r, cy, cx - r, cy - k, cx - k, cy - r, cx, cy - r);
  c.bezier(cx, cy - r, cx + k, cy - r, cx + r, cy - k, cx + r, cy);
}

/** Stroke-font text, as CAD writes Hebrew: a comment over its place. */
const shx = (text: string, x: number, y: number, size: number): Comment => ({
  text,
  x0: x,
  y0: y - size,
  x1: x + text.length * size * 0.55,
  y1: y,
});

/**
 * A basement sprinkler plan: walls, a cold water run and a rain water run,
 * `red` heads in the legend's red, `black` in its black, and `grey` of the
 * same circle in a colour the legend does not draw. The legend: the two pipe
 * rows (the rain row's name framed by a small box in its colour), the red
 * and the black head sample, each a circle 0.3 m across, and a title-block
 * cell holding the discipline's word. In `lang`'s captions; Hebrew as
 * stroke-font comments.
 */
export function headKeySheet({
  lang = 'en',
  red = 0,
  black = 3,
  grey = 0,
}: {
  lang?: 'en' | 'he';
  red?: number;
  black?: number;
  grey?: number;
} = {}): Buffer {
  const words = HEAD_KEY[lang];
  const c = new Content();
  const comments: Comment[] = [];
  const write = (text: string, x: number, y: number, size: number) => {
    if (lang === 'he') comments.push(shx(text, x, y, size));
    else c.text(text, x, y, size);
  };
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
  // Cold, hot and rain water.
  c.pen(0x0040d9, 1.2);
  c.polyline([pt(2, 2), pt(2, 16), pt(13, 16)]);
  c.pen(0xd91a1a, 1.2);
  c.polyline([pt(3, 3), pt(3, 15), pt(11, 15)]);
  c.pen(0x008c33, 1.2);
  c.polyline([pt(24, 2), pt(24, 16)]);
  // Heads, 0.3 m across, along three rows.
  const r = 0.15 * M100;
  const heads = (colour: number, n: number, y: number) => {
    c.pen(colour, 0.5);
    for (let i = 0; i < n; i++) circle(c, ...pt(4 + i * 3, y), r);
  };
  heads(HEAD_COLOURS.red, red, 4);
  heads(HEAD_COLOURS.black, black, 8);
  heads(HEAD_COLOURS.grey, grey, 12);
  // The legend.
  const lx = 900;
  c.grey(0, 1);
  c.text('LEGEND', lx, 100, 11);
  c.pen(0x0040d9, 1.2);
  c.line(lx, 140, lx + 50, 140);
  write(words.cold, lx + 75, 143, 9);
  // The head samples, one per colour.
  c.pen(HEAD_COLOURS.red, 0.5);
  circle(c, lx + 25, 166, r);
  write(words.red, lx + 75, 169, 9);
  c.pen(HEAD_COLOURS.black, 0.5);
  circle(c, lx + 25, 192, r);
  write(words.black, lx + 75, 195, 9);
  // A title-block cell holding the discipline's word, inside the legend.
  c.grey(0, 0.5);
  c.square(lx + 25, 218, 10);
  write(words.title, lx + 75, 221, 9);
  c.pen(0xd91a1a, 1.2);
  c.line(lx, 244, lx + 50, 244);
  write(words.hot, lx + 75, 247, 9);
  // The rain row: its sample line, then a small box before its name, as a
  // legend frames a system's code.
  c.pen(0x008c33, 1.2);
  c.line(lx, 270, lx + 50, 270);
  c.pen(0x008c33, 0.5);
  c.square(lx + 62, 270, 8);
  write(words.rain, lx + 75, 273, 9);
  // The title and the scale.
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
  write(words.sheet, 900, 670, 11);
  c.text('SCALE 1:100', 900, 690, 9);
  return buildPdf([{ ...A3, content: c, comments }]);
}
