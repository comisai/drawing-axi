// Made-up ventilation plans with known lengths, for the size of a rectangular
// duct, and a drainage plan full of what looks like one and is none. Every
// name, room and figure is invented. All sheets are drawn at 1:100.

import { buildPdf, Content } from './pdf.ts';

/** One metre at 1:100, in points. */
const M = 1000 / 100 / (25.4 / 72);
const MM = 72 / 25.4;
const X = 70;
const Y = 90;
const px = (m: number) => X + m * M;
const py = (m: number) => Y + m * M;

/** The main's clear space to its text, in mm on paper. */
const CLEAR = 1.2;

/** A size above a level duct, its left end `x` metres along the sheet. */
export const over = (
  c: Content,
  text: string,
  x: number,
  y: number,
  clear = CLEAR,
  size = 8,
) => c.text(text, px(x), py(y) - clear * MM, size);
/** A size written up a standing duct, on its left side. */
export const up = (
  c: Content,
  text: string,
  x: number,
  y: number,
  clear = CLEAR,
  size = 8,
) => c.textUp(text, px(x) - clear * MM, py(y), size);

/** How an office draws its ducts: by layer, or all on one layer by colour. */
export interface Office {
  supply: string | null;
  extract: string | null;
  /** A width by a height, as the office writes it. */
  write: (w: number, h: number) => string;
  clear?: number;
  /** What the round extract main carries; by default its bare size. */
  round?: string;
}

export const LAYERED: Office = {
  supply: 'H-DUCT-SUP',
  extract: 'H-DUCT-EXT',
  write: (w, h) => `${w}x${h}`,
};

const SUPPLY = 0x1450b4;
const EXTRACT = 0x3c8c46;

const open = (c: Content, layer: string | null, colour: number) => {
  if (layer) c.layer(layer);
  return c.pen(colour, 1.4);
};
const close = (c: Content, layer: string | null) => {
  if (layer) c.end();
};

const title = (c: Content) =>
  c
    .grey(0, 0.5)
    .text('SCALE 1:100 @ A3', 60, 800, 9)
    .text('LARKMOOR HALL, VENTILATION', 60, 780, 9);

/** The lengths of `ductPlan`, in metres. */
export const PLAN = {
  supply: { '800x400': 9, '600x350': 8, '300x200': 8, unsized: 3 },
  extract: { Ø400: 12, unsized: 4 },
  supply_m: 28,
  extract_m: 16,
};

/**
 * Supply: a main of two lines that meet where its size changes, 800x400 for
 * 9 m and 600x350 for 8 m; two branches of 300x200, 4 m each; and a branch
 * of 3 m that names no size. Extract: a round main, Ø400 for 12 m, and a
 * branch of 4 m that names none.
 */
export function drawPlan(c: Content, office: Office): Content {
  const clear = office.clear ?? CLEAR;
  open(c, office.supply, SUPPLY);
  c.line(px(1), py(8), px(10), py(8)).line(px(10), py(8), px(18), py(8));
  c.line(px(4), py(8), px(4), py(4)).line(px(7), py(8), px(7), py(4));
  c.line(px(15), py(8), px(15), py(11));
  close(c, office.supply);
  open(c, office.extract, EXTRACT);
  c.line(px(2), py(16), px(14), py(16)).line(px(9), py(16), px(9), py(20));
  close(c, office.extract);
  c.grey(0, 0.5);
  over(c, office.write(800, 400), 1.6, 8, clear);
  over(c, office.write(600, 350), 12, 8, clear);
  up(c, office.write(300, 200), 4, 6.6, clear);
  up(c, office.write(300, 200), 7, 6.6, clear);
  over(c, office.round ?? 'Ø400', 4, 16, clear);
  return c;
}

const page = (content: Content) => ({ width: 1191, height: 842, content });

export const ductPlan = (office: Office = LAYERED): Buffer =>
  buildPdf([page(title(drawPlan(new Content(), office)))]);

/**
 * The same plan as an office draws it that keeps everything on one layer and
 * says in a legend what each colour is.
 */
export function ductPlanWithLegend(write: Office['write']): Buffer {
  const c = drawPlan(new Content(), {
    supply: null,
    extract: null,
    write,
  });
  c.text('LEGEND', 900, 100, 10);
  for (const [i, colour, caption] of [
    [0, SUPPLY, 'Supply air duct'],
    [1, EXTRACT, 'Extract air duct'],
    [2, 0xb42828, 'Heating water pipe'],
  ] as const) {
    const y = 130 + i * 24;
    c.pen(colour, 1.4).line(900, y, 950, y);
    c.grey(0, 0.5).text(caption, 962, y + 3, 9);
  }
  // A heating pipe on the plan, so that each row of the legend is drawn.
  c.pen(0xb42828, 1.4).line(px(20), py(4), px(20), py(12));
  return buildPdf([page(title(c))]);
}

/**
 * One straight supply duct of 18 m with a 500x300 near its start and a
 * 400x250 near its end, drawn as lines that meet at the given metres.
 */
export function changeSheet(meets: number[], layer = 'H-DUCT-SUP'): Buffer {
  const c = new Content();
  open(c, layer, SUPPLY);
  const at = [1, ...meets, 19];
  for (let i = 0; i + 1 < at.length; i++)
    c.line(px(at[i] as number), py(8), px(at[i + 1] as number), py(8));
  close(c, layer);
  c.grey(0, 0.5);
  over(c, '500x300', 1.5, 8);
  over(c, '400x250', 16.5, 8);
  return buildPdf([page(title(c))]);
}

/** A size between two ducts 5 mm apart on paper, and one on its own duct. */
export function betweenSheet(): Buffer {
  const c = new Content();
  open(c, 'H-DUCT-SUP', SUPPLY);
  c.line(px(1), py(8), px(13), py(8)).line(px(1), py(8.5), px(13), py(8.5));
  c.line(px(1), py(14), px(9), py(14));
  close(c, 'H-DUCT-SUP');
  c.grey(0, 0.5);
  c.text('500x300', px(5), py(8.5) - 1.5 * MM, 6);
  over(c, '400x250', 3, 14);
  return buildPdf([page(title(c))]);
}

/** A size beside its duct's end of a leader line, 14 mm from the duct. */
export function leaderSheet(): Buffer {
  const c = new Content();
  open(c, 'H-DUCT-SUP', SUPPLY);
  c.line(px(1), py(8), px(13), py(8));
  close(c, 'H-DUCT-SUP');
  c.grey(0, 0.4);
  c.text('450x250', px(6), py(8) - 14 * MM, 8);
  c.line(px(6) + 14, py(8) - 13.6 * MM, px(6), py(8));
  return buildPdf([page(title(c))]);
}

/**
 * Drainage pipes among openings, a ceiling grid, a cable, a room's size and
 * a fixture's: every one a width by a height along a pipe, and none a duct's.
 */
export function lookalikeSheet(layer = 'P-WASTE'): Buffer {
  const c = new Content();
  open(c, layer, 0x8c5014);
  c.line(px(1), py(8), px(17), py(8));
  c.line(px(5), py(8), px(5), py(4)).line(px(11), py(8), px(11), py(12));
  close(c, layer);
  c.grey(0, 0.5);
  over(c, '400x300', 2, 8);
  over(c, '600 x 600', 8, 8);
  over(c, '4x16', 13, 8);
  over(c, '3600 x 4200', 14, 8);
  up(c, '600x1200', 5, 6.4);
  return buildPdf([page(title(c))]);
}

/** One supply duct of 12 m with these texts above it, 4 m apart. */
export function notedSheet(texts: string[], layer = 'H-DUCT-SUP'): Buffer {
  const c = new Content();
  open(c, layer, SUPPLY);
  c.line(px(1), py(8), px(13), py(8));
  close(c, layer);
  c.grey(0, 0.5);
  for (const [i, text] of texts.entries()) over(c, text, 2 + i * 4, 8);
  return buildPdf([page(title(c))]);
}
