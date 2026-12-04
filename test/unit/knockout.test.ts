// Knock-out walls read from fills: a coloured shape with pale ones drawn
// over its inside. The fills here are made up in the test.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readSheet } from '../../src/drawing/extract.ts';
import { knockoutWalls } from '../../src/drawing/knockout.ts';
import type { Fill } from '../../src/drawing/model.ts';
import { PdfDocument } from '../../src/pdf/document.ts';
import { M200, ringSheet } from '../fixtures/knockout.ts';

/** A filled rectangle, closed, as the reader keeps one. */
function rect(
  color: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  extra: Partial<Fill> = {},
): Fill {
  return {
    layer: -1,
    color,
    x0,
    y0,
    x1,
    y1,
    area: (x1 - x0) * (y1 - y0),
    pts: [x0, y0, x1, y0, x1, y1, x0, y1, x0, y0],
    ...extra,
  };
}

const GREY = 0x999999;
const WHITE = 0xffffff;
/** Walls from 1 to 10 points thick. */
const walls = (fills: Fill[]) => knockoutWalls(fills, 1, 10);

describe('knock-out walls', () => {
  it('reads a grey shape with a white one drawn over its inside', () => {
    const found = walls([rect(GREY, 0, 0, 100, 60), rect(WHITE, 3, 3, 97, 57)]);
    assert.equal(found.length, 1);
    const [wall] = found;
    assert.ok(wall);
    assert.equal(wall.color, GREY);
    assert.deepEqual(wall.fills, [0, 1]);
    assert.equal(wall.rooms.length, 1);
    assert.ok(Math.abs(wall.width - 3) < 1e-9, String(wall.width));
  });

  it('needs the white shape drawn after the grey one', () => {
    assert.equal(
      walls([rect(WHITE, 3, 3, 97, 57), rect(GREY, 0, 0, 100, 60)]).length,
      0,
    );
  });

  it('leaves out a pale shape that only overlaps, or lies far inside', () => {
    assert.equal(
      walls([rect(GREY, 0, 0, 100, 60), rect(WHITE, 3, 3, 120, 57)]).length,
      0,
    );
    // A white label mask in the middle of a grey block is no room.
    assert.equal(
      walls([rect(GREY, 0, 0, 100, 60), rect(WHITE, 40, 25, 60, 35)]).length,
      0,
    );
    // A wall thinner or thicker than the range given is no wall.
    assert.equal(
      walls([rect(GREY, 0, 0, 100, 60), rect(WHITE, 0.5, 0.5, 99.5, 59.5)])
        .length,
      0,
    );
    assert.equal(
      walls([rect(GREY, 0, 0, 100, 60), rect(WHITE, 20, 20, 80, 40)]).length,
      0,
    );
  });

  it('reads a pale tint as no wall, and a coloured shape over a tint as none', () => {
    assert.equal(
      walls([rect(0xeeeeee, 0, 0, 100, 60), rect(WHITE, 3, 3, 97, 57)]).length,
      0,
    );
  });

  it('keeps two rooms in one grey shape, with the wall between them', () => {
    const found = walls([
      rect(GREY, 0, 0, 100, 60),
      rect(WHITE, 3, 3, 48.5, 57),
      rect(WHITE, 51.5, 3, 97, 57),
    ]);
    assert.equal(found.length, 1);
    assert.equal(found[0]?.rooms.length, 2);
  });

  it('leaves out a mask inside a room', () => {
    const found = walls([
      rect(GREY, 0, 0, 100, 60),
      rect(WHITE, 3, 3, 97, 57),
      rect(WHITE, 4, 4, 9, 8),
    ]);
    assert.equal(found.length, 1);
    assert.deepEqual(found[0]?.fills, [0, 1]);
  });

  it('measures the wall across each side, not to the nearest edge', () => {
    // A mask in a corner of a grey block: two sides lie near the block's
    // edges, but the wall across the other two is the whole block.
    assert.equal(
      walls([rect(GREY, 0, 0, 100, 60), rect(WHITE, 3, 3, 20, 12)]).length,
      0,
    );
  });

  it('reads no room from pale shapes that overlap each other', () => {
    assert.equal(
      walls([
        rect(GREY, 0, 0, 100, 60),
        rect(WHITE, 3, 3, 60, 57),
        rect(WHITE, 40, 3, 97, 57),
      ]).length,
      0,
    );
  });

  it('reads an L-shaped room wrapped round a small one', () => {
    const l = (x0: number, y0: number, pts: number[]): Fill => ({
      ...rect(
        WHITE,
        x0,
        y0,
        Math.max(...pts.filter((_, i) => i % 2 === 0)),
        57,
      ),
      pts,
    });
    const found = walls([
      rect(GREY, 0, 0, 100, 60),
      l(3, 3, [3, 3, 97, 3, 97, 30, 50, 30, 50, 57, 3, 57, 3, 3]),
      rect(WHITE, 53, 33, 97, 57),
    ]);
    assert.equal(found.length, 1);
    assert.equal(found[0]?.rooms.length, 2);
  });

  it('reads a ring drawn as one path with a hole, by either fill rule', () => {
    for (const rule of ['even-odd', 'non-zero'] as const) {
      const sheet = readSheet(PdfDocument.open(ringSheet(rule)), 0);
      assert.equal(sheet.fills.length, 2, rule);
      assert.equal(sheet.fills[1]?.joined, true, rule);
      assert.equal(sheet.fills[0]?.evenOdd === true, rule === 'even-odd');
      const found = knockoutWalls(sheet.fills, 0.09 * M200, 0.8 * M200);
      assert.equal(found.length, 1, rule);
      assert.ok(
        Math.abs((found[0]?.width ?? 0) / M200 - 0.2) < 0.005,
        String(found[0]?.width),
      );
    }
  });

  it('takes only a grey or black fill for a wall', () => {
    const room = rect(WHITE, 3, 3, 97, 57);
    for (const color of [0x000000, 0x666666, 0x9a9896])
      assert.equal(walls([rect(color, 0, 0, 100, 60), room]).length, 1);
    // A chamber or a tank drawn in its service's colour is no wall.
    for (const color of [0xce6700, 0xdfbfff, 0x1b5589, 0xd5e5d5])
      assert.equal(walls([rect(color, 0, 0, 100, 60), room]).length, 0);
  });

  it('needs one room-sized room in the wall, when a room size is given', () => {
    const sized = (fills: Fill[]) => knockoutWalls(fills, 1, 10, 20);
    const block = (w: number, h: number) => [
      rect(GREY, 0, 0, w + 6, h + 6),
      rect(WHITE, 3, 3, w + 3, h + 3),
    ];
    assert.equal(sized(block(20, 20)).length, 1);
    // A symbol: too narrow, however long.
    assert.equal(sized(block(19, 80)).length, 0);
    // A small room stays with a wall that holds a large one.
    const found = sized([
      rect(GREY, 0, 0, 100, 60),
      rect(WHITE, 3, 3, 80, 57),
      rect(WHITE, 83, 3, 97, 57),
    ]);
    assert.equal(found[0]?.rooms.length, 2);
    // A diamond whose box is room-sized, but whose floor is not.
    const diamond = (r: number): number[] => [
      50,
      50 - r,
      50 + r,
      50,
      50,
      50 + r,
      50 - r,
      50,
      50,
      50 - r,
    ];
    const shape = (color: number, r: number): Fill => ({
      ...rect(color, 50 - r, 50 - r, 50 + r, 50 + r),
      pts: diamond(r),
    });
    assert.equal(sized([shape(GREY, 17), shape(WHITE, 12)]).length, 0);
  });

  it('reads no hole in a path whose inner ring winds the same way, by the non-zero rule', () => {
    const outer = rect(GREY, 0, 0, 100, 60);
    const inner = rect(GREY, 3, 3, 97, 57, { joined: true });
    assert.equal(walls([outer, inner]).length, 0);
    assert.equal(
      walls([
        { ...outer, evenOdd: true },
        { ...inner, evenOdd: true },
      ]).length,
      1,
    );
  });
});
