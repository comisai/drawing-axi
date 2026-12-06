// The main view read from a sheet's own frame and title strip lines, on
// made-up sheets in two layouts, and on sheets that have neither.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readSheet } from '../../src/drawing/extract.ts';
import { mainView, outsideParts } from '../../src/drawing/mainview.ts';
import { PdfDocument } from '../../src/pdf/document.ts';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { plumbingSheet, TITLE_STRIP } from '../fixtures/summary.ts';

const sheetOf = (pdf: Buffer) => readSheet(PdfDocument.open(pdf), 0);
const A3 = { width: 1190.55, height: 841.89 };

/** A sheet drawn by `draw` on an A3 page. */
const drawn = (draw: (c: Content) => void, size = A3) => {
  const c = new Content();
  draw(c);
  return sheetOf(buildPdf([{ ...size, content: c }]));
};

/** The frame 20 points in from the edge. */
const frame = (c: Content, w = A3.width, h = A3.height) => {
  c.grey(0, 0.5);
  c.polyline(
    [
      [20, 20],
      [w - 20, 20],
      [w - 20, h - 20],
      [20, h - 20],
    ],
    's',
  );
};

describe('mainView', () => {
  it('reads a title strip on the right, its line drawn in two pieces', () => {
    const sheet = sheetOf(plumbingSheet({ titleStrip: 'right' }));
    const view = mainView(sheet);
    assert.ok(view);
    assert.equal(view.basis, 'title strip');
    assert.deepEqual(view.strips, ['right']);
    assert.deepEqual(
      [view.box.x0, view.box.y0, view.box.x1, view.box.y1].map(Math.round),
      [20, 20, TITLE_STRIP.right_x, Math.round(A3.height - 20)],
    );
    // The part outside on the right runs from the line to the sheet's edge.
    const right = outsideParts(sheet, view.box).find((p) => p.side === 'right');
    assert.equal(Math.round(right?.box.x0 ?? 0), TITLE_STRIP.right_x);
    assert.equal(right?.box.x1, sheet.width);
  });

  it('reads a title strip along the bottom', () => {
    const view = mainView(
      sheetOf(plumbingSheet({ titleStrip: 'bottom', keyPlan: true })),
    );
    assert.ok(view);
    assert.deepEqual(view.strips, ['bottom']);
    assert.equal(Math.round(view.box.y1), TITLE_STRIP.bottom_y);
    assert.ok(Math.abs(view.box.x1 - (A3.width - 20)) < 1);
  });

  it('takes a frame with no strip as the view, its margin outside', () => {
    const view = mainView(drawn((c) => frame(c)));
    assert.ok(view);
    assert.equal(view.basis, 'frame');
    assert.deepEqual(view.strips, []);
    assert.deepEqual([view.box.x0, view.box.y0].map(Math.round), [20, 20]);
  });

  it('finds no view on a sheet with no frame and no strip', () => {
    assert.equal(mainView(sheetOf(plumbingSheet())), null);
    assert.equal(mainView(sheetOf(plumbingSheet({ keyPlan: true }))), null);
  });

  it('takes no plan line, dashed line or short line for a strip', () => {
    const view = mainView(
      drawn((c) => {
        frame(c);
        // A long wall down the middle of the plan: too far in for a strip.
        c.line(600, 30, 600, 810);
        // A dashed grid line near the edge, the whole sheet long.
        c.dash([12, 4]);
        c.line(1100, 20, 1100, 822);
        c.dash();
        // A solid line near the edge, but only half the sheet long.
        c.line(1000, 20, 1000, 420);
      }),
    );
    assert.ok(view);
    assert.equal(view.basis, 'frame');
    assert.ok(Math.abs(view.box.x1 - (A3.width - 20)) < 1);
  });

  it('takes no line that stops short of the frame, as a riser does', () => {
    const view = mainView(
      drawn((c) => {
        frame(c);
        // A coloured riser and a table's rule, each 85% of the height, near
        // the left edge, both ending well inside the frame.
        c.pen(0x00a000, 1);
        c.line(200, 60, 200, 776);
        c.grey(0, 0.5);
        c.line(260, 60, 260, 776);
      }),
    );
    assert.ok(view);
    assert.equal(view.basis, 'frame');
    assert.equal(Math.round(view.box.x0), 20);
  });

  it('takes no line a measured run crosses, as a grid line drawn solid', () => {
    const sheet = drawn((c) => {
      frame(c);
      // Frame to frame, a sixth of the way down: a strip line or a grid line.
      c.line(20, 140, 1170, 140);
    });
    assert.equal(Math.round(mainView(sheet)?.box.y0 ?? 0), 140);
    // A pipe run from above the line to below it: the line is the plan's.
    const view = mainView(sheet, [[300, 100, 300, 400]]);
    assert.equal(view?.basis, 'frame');
    assert.equal(Math.round(view?.box.y0 ?? 0), 20);
    // The frame's own edge, drawn in a pipe's colour and measured, is a run
    // along the frame, and crosses nothing.
    assert.equal(
      Math.round(mainView(sheet, [[20, 20, 20, 822]])?.box.y0 ?? 0),
      140,
    );
    // A run that only reaches the line does not cross it.
    assert.equal(
      Math.round(mainView(sheet, [[300, 141, 300, 400]])?.box.y0 ?? 0),
      140,
    );
  });

  it('keeps the innermost line of a strip with columns', () => {
    const view = mainView(
      drawn((c) => {
        frame(c);
        c.line(1080, 20, 1080, 822);
        c.line(960, 20, 960, 822);
      }),
    );
    assert.equal(Math.round(view?.box.x1 ?? 0), 960);
  });

  it('finds no view when the lines would leave less than half the sheet', () => {
    const view = mainView(
      drawn((c) => {
        c.grey(0, 0.5);
        c.line(340, 0, 340, 842);
        c.line(850, 0, 850, 842);
      }),
    );
    assert.equal(view, null);
  });
});
