// A two-swatch legend. `turnedSwatchLegend` is the same drawing with only the
// page's /Rotate set to 90, so the rows read down the sheet a viewer shows.

import { buildPdf, Content, turnPage } from './pdf.ts';

const WIDTH = 640;
const HEIGHT = 420;

function swatchSheet(): Content {
  const c = new Content();
  const row = (y: number, color: number, caption: string) => {
    c.pen(color, 0.3);
    c.polyline(
      [
        [40, y],
        [100, y],
        [100, y + 14],
        [40, y + 14],
      ],
      'f',
    );
    c.text(caption, 120, y + 11, 9);
  };
  row(80, 0x3366cc, 'COLD WATER PIPE');
  row(112, 0xcc6633, 'STORM DRAIN PIPE');
  return c;
}

/** The legend as drawn, with no page rotation. */
export function flatSwatchLegend(): Buffer {
  return buildPdf([{ width: WIDTH, height: HEIGHT, content: swatchSheet() }]);
}

/** The same legend after the page key alone is set to /Rotate 90. */
export function turnedSwatchLegend(): Buffer {
  return turnPage(flatSwatchLegend(), 90);
}

/** Points per metre at 1:50, and per millimetre on paper. */
const M50 = ((72 / 25.4) * 1000) / 50;
const MM = 72 / 25.4;

/** What the crowded swatch legend sheet holds. */
export const CROWDED_SWATCHES = {
  rows: [
    ['SAN sewer', '#ff7f00'],
    ['DR drainage', '#8000ff'],
    ['CW cold water', '#0080ff'],
    ['ELE cable', '#004040'],
  ],
  san_m: 30,
  cw_m: 12,
  /** Parking marks beside a WHEEL STOP label on the page; two are off it. */
  wheel_stops_on_page: 2,
};

/**
 * A 1:50 plan with a legend of four filled swatches, 8 mm long, at x 180,
 * and 40 short black parking marks of the swatches' length. Four marks have
 * a WHEEL STOP label: two labels lie off the page to the left, one sits in
 * the captions' column with its mark 120 points right of the swatches, and
 * one sits under the legend's last row with its mark in the swatch column.
 * A grey plan line crosses the last row, and a plan note sits on the cold
 * water row beyond its caption. The plan draws 30 m of sewer and
 * 12 m of cold water as lines in the swatches' colours.
 */
export function crowdedSwatchLegend(): Buffer {
  const c = new Content();
  const long = 8 * MM;
  CROWDED_SWATCHES.rows.forEach(([caption, hex], i) => {
    const y = 100 + i * 24;
    c.pen(Number.parseInt((hex as string).slice(1), 16), 0.1);
    c.polyline(
      [
        [180, y],
        [180 + long, y],
        [180 + long, y + 8],
        [180, y + 8],
      ],
      'f',
    );
    c.grey(0, 1);
    c.text(caption as string, 215, y + 7, 8);
  });
  // A grey plan line through the last row.
  c.grey(0.5, 0.5);
  c.polyline([
    [300, 120],
    [300, 176],
    [300 + long, 176],
    [300 + long, 320],
  ]);
  // Parking marks, black, the swatches' length.
  c.grey(0, 0.5);
  const mark = (x: number, y: number) => c.line(x, y, x + long, y);
  mark(10, 300);
  mark(10, 340);
  mark(300, 220);
  mark(180, 196);
  for (let i = 0; i < 36; i++)
    mark(450 + (i % 9) * 60, 380 + Math.floor(i / 9) * 50);
  c.text('WHEEL STOP', -150, 303, 8);
  c.text('WHEEL STOP', -150, 343, 8);
  c.text('WHEEL STOP', 215, 223, 8);
  c.text('WHEEL STOP', 215, 199, 8);
  // A plan note on the cold-water row, beyond its caption.
  c.text('NO PARKING', 330, 155, 8);
  // The pipes: sewer in three legs, 12, 6 and 12 m; cold water 12 m.
  c.pen(0xff7f00, 0.7);
  c.polyline([
    [380, 300],
    [380 + 12 * M50, 300],
    [380 + 12 * M50, 300 + 6 * M50],
    [380, 300 + 6 * M50],
  ]);
  c.pen(0x0080ff, 0.7);
  c.line(380, 700, 380 + 12 * M50, 700);
  c.grey(0, 1);
  c.text('PARKING PLAN', 900, 790, 11);
  c.text('SCALE 1:50', 900, 810, 9);
  return buildPdf([{ width: 1190.55, height: 841.89, content: c }]);
}

/**
 * A legend of three sample lines, Cold water, Hot water and Gas, and a
 * fourth row in the same column whose caption, WHEEL STOP, is written 12
 * more times over the plan: a plan note, not a system. With `short`, there
 * is no Gas row, so the legend is left with two rows.
 */
export function repeatedCaptionLegend({ short = false } = {}): Buffer {
  const c = new Content();
  const rows: Array<[number, string]> = [
    [0x0040d9, 'Cold water'],
    [0xd91a1a, 'Hot water'],
    ...(short ? [] : ([[0xd9b300, 'Gas']] as Array<[number, string]>)),
    [0x000000, 'WHEEL STOP'],
  ];
  rows.forEach(([colour, caption], i) => {
    const y = 100 + i * 24;
    c.pen(colour, 0.7);
    c.line(60, y, 110, y);
    c.grey(0, 1);
    c.text(caption, 120, y + 3, 8);
  });
  for (let i = 0; i < 12; i++)
    c.text('WHEEL STOP', 300 + (i % 4) * 120, 300 + Math.floor(i / 4) * 80, 8);
  c.text('SCALE 1:50', 500, 560, 9);
  return buildPdf([{ width: WIDTH * 1.2, height: HEIGHT * 1.5, content: c }]);
}

/** What the sheet with a turned plan holds. */
export const TURNED_PLAN = {
  rows: [
    ['SAN sewer', '#ff7f00'],
    ['DR drainage', '#8000ff'],
    ['CW cold water', '#0080ff'],
    ['HW hot water', '#d91a1a'],
    ['FP fire', '#a00000'],
    ['GAS gas', '#c8c800'],
  ],
  /** Each colour draws one pipe of 5 m on the plan. */
  each_m: 5,
};

/**
 * A 1:50 sheet whose plan is drawn turned: its 40 room labels read down the
 * sheet, more letters than the legend's. The legend stands upright: six
 * filled swatches with captions across. Beside it, a table of three notes
 * reads down, each with a cyan fill before it, as a lift's notes are drawn.
 */
export function turnedPlanSheet(): Buffer {
  const c = new Content();
  const height = 841.89;
  const long = 8 * MM;
  /** Text read from top to bottom, left end at x, y. */
  const down = (text: string, x: number, y: number, size = 8) =>
    c.ops.push({
      kind: 'raw',
      text: `BT /F1 ${size} Tf 0 -1 1 0 ${x} ${height - y} Tm (${text}) Tj ET`,
    });
  TURNED_PLAN.rows.forEach(([caption, hex], i) => {
    const y = 80 + i * 24;
    c.pen(Number.parseInt((hex as string).slice(1), 16), 0.1);
    c.polyline(
      [
        [60, y],
        [60 + long, y],
        [60 + long, y + 8],
        [60, y + 8],
      ],
      'f',
    );
    c.grey(0, 1);
    c.text(caption as string, 95, y + 7, 8);
  });
  // The plan, turned: room labels read down, pipes drawn down the sheet.
  for (let i = 0; i < 40; i++)
    down('STOREROOM', 320 + (i % 10) * 45, 380 + Math.floor(i / 10) * 100);
  TURNED_PLAN.rows.forEach(([, hex], i) => {
    c.pen(Number.parseInt((hex as string).slice(1), 16), 0.7);
    c.line(300 + i * 80, 60, 300 + i * 80, 60 + TURNED_PLAN.each_m * M50);
  });
  // A table of notes reading down, each after a cyan fill.
  [0x00c8c8, 0x00a0b4, 0x0090ff].forEach((colour, i) => {
    const x = 1000 + i * 24;
    c.pen(colour, 0.1);
    c.polyline(
      [
        [x - 4, 100],
        [x + 4, 100],
        [x + 4, 100 + long],
        [x - 4, 100 + long],
      ],
      'f',
    );
    c.grey(0, 1);
    down(`LIFT NOTE ${['ONE', 'TWO', 'THREE'][i]}`, x - 3, 100 + long + 8);
  });
  c.text('SCALE 1:50', 900, 800, 9);
  return buildPdf([{ width: 1190.55, height, content: c }]);
}

/** The legend of bands drawn with an outline: each colour and its caption. */
export const OUTLINED_BANDS = {
  rows: [
    ['Sewer', '#00ff00'],
    ['Drainage', '#00ffff'],
    ['Rain', '#ff8080'],
  ],
};

/**
 * A line legend whose samples are bands: each a filled bar in the system's
 * colour, 30 mm long, with a thin black line along its top and bottom
 * edges, as some offices draw a thick pipe. The caption stands to the right.
 */
export function outlinedBandLegend(): Buffer {
  const c = new Content();
  OUTLINED_BANDS.rows.forEach(([, hex], i) => {
    const y = 100 + i * 26;
    const x0 = 60;
    const x1 = 60 + 30 * MM;
    c.pen(Number.parseInt((hex as string).slice(1), 16), 0.1);
    c.polyline(
      [
        [x0, y - 4],
        [x1, y - 4],
        [x1, y + 4],
        [x0, y + 4],
      ],
      'f',
    );
    c.pen(0x000000, 0.25);
    c.line(x0 + 2, y - 4, x1 - 2, y - 4);
    c.line(x0 + 2, y + 4, x1 - 2, y + 4);
  });
  c.grey(0, 1);
  OUTLINED_BANDS.rows.forEach(([caption], i) => {
    c.text(caption as string, 60 + 30 * MM + 12, 103 + i * 26, 8);
  });
  c.text('SCALE 1:100', 500, 560, 9);
  return buildPdf([{ width: WIDTH * 1.2, height: HEIGHT * 1.5, content: c }]);
}

/**
 * A 1:50 plan with no legend: its 40 room labels read across, and a small
 * key of wall types stands turned beside it, three captions reading down,
 * each after a fill in one of two pale colours. A key that small, read the
 * other way from the sheet, is no legend of pipes.
 */
export function turnedWallKeySheet(): Buffer {
  const c = new Content();
  const height = 841.89;
  const long = 8 * MM;
  for (let i = 0; i < 40; i++)
    c.text('STOREROOM', 320 + (i % 10) * 60, 380 + Math.floor(i / 10) * 100, 8);
  c.pen(0x0080ff, 0.7);
  c.line(300, 340, 300 + 5 * M50, 340);
  [0xaad4ff, 0xaad4ff, 0xffaaaa].forEach((colour, i) => {
    const x = 1000 + i * 24;
    c.pen(colour, 0.1);
    c.polyline(
      [
        [x - 4, 100],
        [x + 4, 100],
        [x + 4, 100 + long],
        [x - 4, 100 + long],
      ],
      'f',
    );
    c.grey(0, 1);
    c.ops.push({
      kind: 'raw',
      text: `BT /F1 8 Tf 0 -1 1 0 ${x - 3} ${height - (100 + long + 8)} Tm (WALL TYPE ${'ABC'[i]}) Tj ET`,
    });
  });
  c.text('SCALE 1:50', 900, 800, 9);
  return buildPdf([{ width: 1190.55, height, content: c }]);
}

/**
 * A sheet whose page box was cut smaller than its drawing: a 600 by 400 pt
 * page, and a plan that runs on to the right of it, most of its walls and
 * its pipe off the page, with the scale written there too.
 */
export function drawingOffPage(): Buffer {
  const c = new Content();
  c.grey(0.5, 0.35);
  for (let i = 0; i < 12; i++) c.line(100 + i * 110, 60, 100 + i * 110, 340);
  c.line(100, 60, 1310, 60);
  c.line(100, 340, 1310, 340);
  c.pen(0x0080ff, 0.7);
  c.line(150, 200, 1250, 200);
  c.grey(0, 1);
  c.text('SCALE 1:100', 1000, 380, 9);
  return buildPdf([{ width: 600, height: 400, content: c }]);
}
