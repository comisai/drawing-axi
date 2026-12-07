// A fill or symbol in a system's colour: many runs, both ways, in a small
// patch of the sheet. A pipe, a pipe network laid out across the sheet, and
// a row of parallel pipes are none.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isFill } from '../../src/drawing/hatch.ts';

const run = (x0: number, y0: number, x1: number, y1: number) => ({
  from: [x0, y0],
  to: [x1, y1],
});

/** A framed box 60 x 40 points, hatched upright at odd steps and crossed. */
const pit = [
  run(100, 200, 160, 200),
  run(100, 220, 160, 220),
  run(100, 240, 160, 240),
  run(100, 200, 100, 240),
  run(160, 200, 160, 240),
  ...[111, 125, 137].map((x) => run(x, 200, x, 240)),
  run(100, 200, 160, 240),
  run(100, 240, 160, 200),
];

describe('isFill', () => {
  it('takes a framed, hatched and crossed box drawn in runs', () => {
    assert.equal(isFill(pit), true);
  });
  it('takes no pipe of a run or two, nor runs one way only', () => {
    assert.equal(isFill([run(100, 200, 160, 200)]), false);
    assert.equal(isFill(pit.slice(0, 2)), false);
    assert.equal(
      isFill(
        [0, 4, 8, 12, 16, 20, 24, 28].map((d) =>
          run(100, 200 + d, 150, 200 + d),
        ),
      ),
      false,
    );
  });
  it('takes no network of as many runs spread across the sheet', () => {
    const grid = [
      ...[0, 85, 170, 255].map((d) => run(100, 200 + d, 400, 200 + d)),
      ...[0, 85, 170, 255].map((d) => run(100 + d, 200, 100 + d, 500)),
    ];
    assert.equal(isFill(grid), false);
  });
});
