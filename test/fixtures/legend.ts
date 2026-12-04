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
 * more times over the plan: a plan note, not a system.
 */
export function repeatedCaptionLegend(): Buffer {
  const c = new Content();
  const rows: Array<[number, string]> = [
    [0x0040d9, 'Cold water'],
    [0xd91a1a, 'Hot water'],
    [0xd9b300, 'Gas'],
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
