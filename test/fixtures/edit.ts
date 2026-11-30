// An invented drawing to edit: two pipes drawn as double lines, a branch
// that ends on one, a water line, font labels beside the pipes, a stroke-font
// label, and a reviewer's markup. Nothing here comes from a real drawing.

import { buildPdf, Content, type PdfOptions } from './pdf.ts';

export const EDIT_SHEET = { width: 800, height: 600 };

/** Where things are, in sheet points from the top-left corner. */
export const EDIT = {
  /** A sewer drawn as two lines 4.5 pt apart (160 mm at 1:100 is 4.54). */
  sewer: { y0: 200, y1: 204.5, x0: 100, x1: 500 },
  /** A branch whose two lines end on the sewer's lower outline. */
  branch: { x0: 300, x1: 304.5, y1: 320 },
  /** A second sewer, 5.67 pt wide (200 mm), far from the first. */
  main: { x: 650, w: 5.67, y0: 100, y1: 500 },
  /** A water line with a corner. */
  water: [
    [100, 420],
    [300, 420],
    [300, 520],
  ] as Array<[number, number]>,
  /** Font labels: their centres as `labels --each` prints them. */
  label: { text: 'D160', x: 200, y: 190 },
  other: { text: 'D110', x: 320, y: 300 },
  keep: { text: 'KEEP', x: 60, y: 60 },
};

export function editPages(): Content {
  const c = new Content();
  const { sewer, branch, main, water } = EDIT;
  c.layer('SEWER')
    .pen(0x008000, 1.4)
    .line(sewer.x0, sewer.y0, sewer.x1, sewer.y0)
    .line(sewer.x0, sewer.y1, sewer.x1, sewer.y1)
    .line(branch.x0, sewer.y1, branch.x0, branch.y1)
    .line(branch.x1, sewer.y1, branch.x1, branch.y1)
    .line(main.x, main.y0, main.x, main.y1)
    .line(main.x + main.w, main.y0, main.x + main.w, main.y1)
    .end();
  c.layer('WATER').pen(0x0000ff, 0.5).polyline(water).end();
  // Labels: text() places the baseline's left end, 8 pt Helvetica.
  c.layer('TEXT')
    .pen(0, 0.25)
    .text('D160', 184, 193)
    .text('D110', 304, 303)
    .text('KEEP', 44, 63)
    .end();
  return c;
}

export function editDrawing(options: PdfOptions = {}): Buffer {
  return buildPdf(
    [
      {
        ...EDIT_SHEET,
        content: editPages(),
        comments: [
          // CAD stroke-font text: the drawing's own, never removed.
          { text: 'MH 7', x0: 700, y0: 40, x1: 740, y1: 52 },
          // A reviewer's notes.
          {
            text: 'make this 250',
            x0: 520,
            y0: 520,
            x1: 600,
            y1: 540,
            author: 'Reviewer',
          },
          {
            text: 'check fall',
            x0: 600,
            y0: 560,
            x1: 680,
            y1: 580,
            author: 'Reviewer',
          },
        ],
      },
    ],
    options,
  );
}
