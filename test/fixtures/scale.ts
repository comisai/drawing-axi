// Sheets whose stated scale is easy to misread. Every line, label and number
// here is made up; each sheet's main view is drawn at 1:100.

import { buildPdf, Content } from './pdf.ts';
import { band, swatchKey } from './sample.ts';

/** Points per metre at 1:100. */
export const PT_PER_M_100 = ((72 / 25.4) * 1000) / 100;
const W = 3370;
const H = 2384;

/**
 * A title block that says 1 : 100 with no caption the tool knows, and forty
 * small pipes labelled 1/2", which is a size in inches, not a 1:2 scale.
 */
export function halfInchSheet(): Buffer {
  const c = new Content();
  c.grey(0, 0.5);
  for (let k = 0; k < 40; k++) {
    const x = 300 + (k % 10) * 250;
    const y = 400 + Math.floor(k / 10) * 300;
    c.line(x, y, x + 5 * PT_PER_M_100, y);
    c.text('1/2"', x + 40, y - 4, 7);
  }
  c.text('1 : 100', 3150, 2300, 10);
  return buildPdf([{ width: W, height: H, content: c }]);
}

/**
 * A view and title block at 1:100, and a graphic bar from the sheet template
 * captioned VISUAL SCALE 1:50 and drawn at 1:50. A 3.35 m dimension, written
 * "335" in centimetres, spans 3.35 m at 1:100.
 */
export function templateBarSheet(): Buffer {
  const c = new Content();
  c.grey(0, 0.5);
  for (let k = 0; k < 10; k++)
    c.line(300, 400 + k * 120, 300 + 30 * PT_PER_M_100, 400 + k * 120);
  const x0 = 600;
  const x1 = x0 + 3.35 * PT_PER_M_100;
  c.line(x0, 1800, x1, 1800);
  c.line(x0 - 3, 1803, x0 + 3, 1797);
  c.line(x1 - 3, 1803, x1 + 3, 1797);
  c.text('335', (x0 + x1) / 2 - 8, 1795, 8);
  // The template bar: 5 m in 5 cells at 1:50, alternately filled.
  const m50 = PT_PER_M_100 * 2;
  for (let k = 0; k < 5; k++) {
    const x = 330 + k * m50;
    c.polyline(
      [
        [x, 2290],
        [x + m50, 2290],
        [x + m50, 2296],
        [x, 2296],
      ],
      k % 2 ? 's' : 'b',
    );
  }
  c.text('0m', 326, 2286, 6);
  c.text('5m', 330 + 5 * m50 - 6, 2286, 6);
  c.text('VISUAL SCALE 1:50', 330, 2310, 8);
  c.text('1 : 100', 3150, 2300, 10);
  return buildPdf([{ width: W, height: H, content: c }]);
}

/**
 * A large plan titled 1:50, two smaller sections titled SCALE 1:25, and a
 * template bar captioned VISUAL SCALE 1:10. The title block says "As indicated".
 * A border runs round the sheet and must not join the plan to the sections.
 */
export function viewRatioSheet(): Buffer {
  const c = new Content();
  c.grey(0, 0.4);
  // The plan is the largest view. The sections sit clear of it.
  for (let y = 200; y <= 1400; y += 36)
    for (let x = 200; x < 2000; x += 48) c.line(x, y, x + 28, y);
  for (let y = 200; y <= 480; y += 36)
    for (let x = 2500; x < 2900; x += 48) c.line(x, y, x + 28, y);
  for (let y = 700; y <= 980; y += 36)
    for (let x = 2500; x < 2900; x += 48) c.line(x, y, x + 28, y);
  // Longer than a view, so it is not ink that joins the plan to the sections.
  c.line(40, 40, 3300, 40)
    .line(3300, 40, 3300, 2300)
    .line(3300, 2300, 40, 2300)
    .line(40, 2300, 40, 40);
  c.text('SCALE 1:50', 900, 1480, 12);
  c.text('SCALE 1:25', 2500, 520, 10);
  c.text('SCALE 1:25', 2500, 1020, 10);
  c.text('VISUAL SCALE 1:10', 2800, 2100, 10);
  c.text('As indicated', 2600, 2200, 12);
  return buildPdf([{ width: W, height: H, content: c }]);
}

/** A title block that says "As indicated" and a template bar at 1:50. */
export function barOnlySheet(): Buffer {
  const c = new Content();
  c.grey(0, 0.5);
  c.line(100, 300, 500, 300);
  c.text('As indicated', 400, 80, 12);
  c.text('VISUAL SCALE 1:50', 80, 200, 10);
  return buildPdf([{ width: 800, height: 500, content: c }]);
}

/** Points per metre at 1:20. */
const PT_PER_M_20 = PT_PER_M_100 * 5;

/**
 * A drainage plan at 1:100, captioned by its title, and a detail of one of
 * its pipes at 1:20 lower down, captioned "Detail ... | Scale 1:20". The
 * plan's pipes run 18 m and 7 m; the detail draws the 7 m pipe again, five
 * times larger. The detail's caption sits nearer the plan's short pipe than
 * the title's caption does, so distance alone would choose 1:20.
 */
export const DETAIL_VIEW = {
  width: 1280,
  height: 800,
  plan: [18, 7],
  detailMetres: 7,
  /** Round the detail and its caption, clear of the plan. */
  detailBox: '40,480,1200,620',
};

export function detailViewSheet(): Buffer {
  const c = new Content();
  c.text('Drainage installation: grid K', 48, 40, 16);
  c.text('Scale 1:100', 48, 62, 8);
  c.pen(0x00943d, 2);
  const [first, second] = DETAIL_VIEW.plan as [number, number];
  const split = 85 + first * PT_PER_M_100;
  c.line(85, 265, split, 265);
  c.line(split, 265, split + second * PT_PER_M_100, 265);
  c.text('K1 to K2', 89, 256);
  c.text('K2 to K3', split + 4, 256);
  c.text('Detail K2 to K3 | Scale 1:20', 85, 515);
  c.line(85, 575, 85 + DETAIL_VIEW.detailMetres * PT_PER_M_20, 575);
  c.text('K2 to K3', 89, 566);
  swatchKey(c, 0x00943d, 1100, 40);
  return buildPdf([
    { width: DETAIL_VIEW.width, height: DETAIL_VIEW.height, content: c },
  ]);
}

/**
 * Two plans on one sheet, each captioned under it: the ground floor at 1:100,
 * the larger view, and the roof at 1:50. Neither is a detail of the other.
 * Each pipe is drawn in short pieces, as a plotted linetype is.
 */
export const TWO_PLANS = { ground: 20, roof: 6 };

export function twoPlansSheet({ stray = false } = {}): Buffer {
  const c = new Content();
  // A ratio no drawn view is near: nothing explains it.
  if (stray) c.text('Detail A | Scale 1:20', 900, 760, 10);
  c.pen(0xcc2200, 2);
  const pipe = (x: number, y: number, metres: number, ptPerM: number) => {
    const end = x + metres * ptPerM;
    for (let at = x; at < end; at += 100)
      c.line(at, y, Math.min(at + 100, end), y);
  };
  pipe(80, 200, TWO_PLANS.ground / 2, PT_PER_M_100);
  pipe(80, 260, TWO_PLANS.ground / 2, PT_PER_M_100);
  c.text('GROUND FLOOR PLAN  SCALE 1:100', 80, 300, 10);
  pipe(80, 520, TWO_PLANS.roof, PT_PER_M_100 * 2);
  c.text('ROOF PLAN  SCALE 1:50', 80, 560, 10);
  swatchKey(c, 0xcc2200, 1100, 40);
  return buildPdf([{ width: 1280, height: 800, content: c }]);
}

/**
 * The two plans again, with each pipe a filled band of 160 mm and no size
 * label, so each is sized by its width at its own plan's scale.
 */
export function twoBandPlansSheet(): Buffer {
  const c = new Content();
  c.pen(0xcc2200, 0.1);
  const pipe = (x: number, y: number, metres: number, ptPerM: number) =>
    band(c, x, y, x + metres * ptPerM, y, 0.16 * ptPerM);
  pipe(80, 200, TWO_PLANS.ground / 2, PT_PER_M_100);
  pipe(80, 260, TWO_PLANS.ground / 2, PT_PER_M_100);
  c.text('GROUND FLOOR PLAN  SCALE 1:100', 80, 300, 10);
  pipe(80, 520, TWO_PLANS.roof, PT_PER_M_100 * 2);
  c.text('ROOF PLAN  SCALE 1:50', 80, 560, 10);
  swatchKey(c, 0xcc2200, 1100, 40);
  return buildPdf([{ width: 1280, height: 800, content: c }]);
}

/** What the sheet of a plan and two sections holds. */
export const SECTIONS = {
  plan_m: 30,
  /** Each section draws 3 m of the pipe at 1:25. */
  section_m: 3,
  sections: 2,
};

/**
 * A 1:50 plan captioned PLAN with a separate " 1 : 50" under it, and two
 * sections to its right, each titled SECTION A or SECTION B with a
 * separate " 1 : 25" under the title. The plan's dimension line reaches a
 * little across the second section's box. Drainage is a swatch-legend
 * colour drawn as lines: 30 m on the plan, 3 m in each section.
 */
export function planAndSectionsSheet(): Buffer {
  const c = new Content();
  const m50 = PT_PER_M_100 * 2;
  const m25 = PT_PER_M_100 * 4;
  // The plan: walls, a dimension line, and the drain in two legs.
  c.grey(0.5, 0.5);
  c.polyline(
    [
      [100, 100],
      [1500, 100],
      [1500, 1100],
      [100, 1100],
    ],
    's',
  );
  c.line(100, 1250, 1620, 1250);
  // Rooms: partitions 4 m apart each way, with a door gap in each.
  for (let x = 100 + 4 * m50; x < 1500; x += 4 * m50) {
    c.line(x, 100, x, 560);
    c.line(x, 620, x, 1100);
  }
  for (let y = 100 + 4 * m50; y < 1100; y += 4 * m50) {
    c.line(100, y, 760, y);
    c.line(820, y, 1500, y);
  }
  c.pen(0x8000ff, 0.7);
  c.polyline([
    [200, 300],
    [200 + 20 * m50, 300],
    [200 + 20 * m50, 300 + 10 * m50],
  ]);
  c.grey(0, 1);
  c.text('PLAN', 600, 1150, 12);
  c.text(' 1 : 50', 600, 1172, 10);
  // The sections, each 3 m of the drain at 1:25 in a box.
  for (const [y, name] of [
    [150, 'A'],
    [700, 'B'],
  ] as const) {
    c.grey(0.5, 0.5);
    c.polyline(
      [
        [1600, y],
        [2000, y],
        [2000, y + 300],
        [1600, y + 300],
      ],
      's',
    );
    c.pen(0x8000ff, 0.7);
    c.line(1630, y + 150, 1630 + SECTIONS.section_m * m25, y + 150);
    c.grey(0, 1);
    c.text(`SECTION ${name}`, 1700, y + 340, 10);
    c.text(' 1 : 25', 1715, y + 362, 10);
  }
  // A legend of two filled swatches.
  const long = 8 * (72 / 25.4);
  for (const [i, hex, caption] of [
    [0, 0x8000ff, 'DR drainage'],
    [1, 0x0080ff, 'CW cold water'],
  ] as const) {
    c.pen(hex, 0.1);
    c.polyline(
      [
        [100, 1400 + i * 24],
        [100 + long, 1400 + i * 24],
        [100 + long, 1408 + i * 24],
        [100, 1408 + i * 24],
      ],
      'f',
    );
    c.grey(0, 1);
    c.text(caption, 135, 1407 + i * 24, 8);
  }
  return buildPdf([{ width: 2400, height: 1700, content: c }]);
}
