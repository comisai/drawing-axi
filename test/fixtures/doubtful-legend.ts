// Sheets whose legend is doubtful, or real, for the legend's confidence.
// All are made up: 1:50 plans on an A3 sheet.

import { buildPdf, Content } from './pdf.ts';

const A3 = { width: 1190.55, height: 841.89 };
/** Points per metre at 1:50. */
const M50 = ((72 / 25.4) * 1000) / 50;

/** What the doubtful sheet holds. */
export const TAGS = {
  /** The box round the tags and their lines. */
  box: '380,80,620,200',
  captions: ['1300 CFM', '780 CFM', '450 CFM', 'BOX 40X20'],
  /** Duct drawn on the plan in the tags' first style, and in the second. */
  duct_m: 12,
  box_m: 6,
};

/**
 * Airflow tags beside short lines of a duct layer, in a column as a legend's
 * rows are: four captions, two styles, no system named. The plan draws 12 m
 * of duct in the first style and 6 m in the second. A damper mark, VD,
 * lies over the first line.
 */
export function tagsSheet(): Buffer {
  const c = new Content();
  TAGS.captions.forEach((caption, i) => {
    const y = 100 + i * 30;
    if (i < 3) c.layer('M-DUCT').pen(0xff0000, 0.5);
    else c.layer('M-DUCT-BOX').pen(0x00a000, 0.5);
    c.line(400, y, 460, y);
    c.end();
    c.grey(0, 1);
    c.text(caption, 475, y + 3, 8);
  });
  c.layer('M-DUCT').pen(0xff0000, 0.5);
  c.line(200, 500, 200 + TAGS.duct_m * M50, 500);
  c.end();
  c.layer('M-DUCT-BOX').pen(0x00a000, 0.5);
  c.line(200, 600, 200 + TAGS.box_m * M50, 600);
  c.end();
  // A damper mark drawn over the first duct line: a label in the box that
  // is no caption.
  c.grey(0, 1);
  c.text('VD', 425, 96, 6);
  c.text('AIR PLAN', 900, 760, 11);
  c.text('SCALE 1:50', 900, 780, 9);
  return buildPdf([{ ...A3, content: c }]);
}

/**
 * Furniture names beside short lines on the architect's layers, brought in
 * from a referenced file (their names hold a bar): three kinds in a column,
 * as a legend would be. The plan's own pipe is 10 m of cold water.
 */
export function furnitureSheet(): Buffer {
  const c = new Content();
  ['SOFA', 'TABLE', 'BENCH'].forEach((caption, i) => {
    const y = 100 + i * 30;
    c.layer(`ARCH-BASE|A-FURN-${i}`).pen(0x3060c0 + i * 0x200000, 0.5);
    c.line(400, y, 460, y);
    c.end();
    c.grey(0, 1);
    c.text(caption, 475, y + 3, 8);
  });
  c.layer('P-CW').pen(0x0040d9, 0.7);
  c.line(200, 500, 200 + 10 * M50, 500);
  c.end();
  c.grey(0, 1);
  c.text('SCALE 1:50', 900, 780, 9);
  return buildPdf([{ ...A3, content: c }]);
}

/** What the left-caption legend sheet holds. */
export const LEFT = {
  rows: [
    ['COLD WATER', 'P-CW', 0x0040d9, 14],
    ['HOT WATER', 'P-HW', 0xd91a1a, 9],
    ['GAS SUPPLY', 'P-GAS', 0xd9b300, 5],
  ] as Array<[string, string, number, number]>,
};

/**
 * A legend whose captions stand to the left of their samples, as a legend
 * written right to left lays them out, each sample free of other ink; the
 * plan draws each system its stated length.
 */
export function leftLegendSheet(): Buffer {
  const c = new Content();
  LEFT.rows.forEach(([caption, layer, colour, m], i) => {
    const y = 100 + i * 30;
    c.layer(layer).pen(colour, 0.7);
    c.line(560, y, 620, y);
    c.line(150, 400 + i * 80, 150 + m * M50, 400 + i * 80);
    c.end();
    c.grey(0, 1);
    c.text(caption, 470, y + 3, 8);
  });
  c.grey(0, 1);
  c.text('SCALE 1:50', 900, 780, 9);
  return buildPdf([{ ...A3, content: c }]);
}
