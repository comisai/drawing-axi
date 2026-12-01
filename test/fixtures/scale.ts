// Sheets whose stated scale is easy to misread. Every line, label and number
// here is made up; each sheet is drawn at 1:100.

import { buildPdf, Content } from './pdf.ts';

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
