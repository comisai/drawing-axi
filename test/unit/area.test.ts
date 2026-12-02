// The floor outline and its readings, on lines drawn here with known areas.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  type AreaOptions,
  crossesOf,
  type Line,
  mainTurn,
  namesGross,
  outlineOf,
  statedArea,
  voidKind,
} from '../../src/drawing/area.ts';

/** Ten points a metre: areas below are in square metres times 100. */
const M = 10;
const options: AreaOptions = {
  cell: 0.25,
  opening: 3 * M,
  seal: 0.2 * M,
  minPiece: 0.5,
  maxJamb: 1 * M,
};
const sq = (area: number) => area / (M * M);

/** A closed box, in metres. */
const box = (x0: number, y0: number, x1: number, y1: number): Line => [
  x0 * M,
  y0 * M,
  x1 * M,
  y0 * M,
  x1 * M,
  y1 * M,
  x0 * M,
  y1 * M,
  x0 * M,
  y0 * M,
];

/** A line, in metres. */
const seg = (x0: number, y0: number, x1: number, y1: number): Line => [
  x0 * M,
  y0 * M,
  x1 * M,
  y1 * M,
];

/**
 * A room 10 x 8 m to the outer face, walls 0.3 m thick drawn as boxes, with
 * a 1 m door and a 2.5 m window in its walls.
 */
function room(): Line[] {
  return [
    box(0, 0, 4, 0.3),
    box(6.5, 0, 10, 0.3),
    box(9.7, 0, 10, 8),
    box(0, 7.7, 5, 8),
    box(6, 7.7, 10, 8),
    box(0, 0, 0.3, 8),
  ];
}

describe('the floor outline', () => {
  it('closes doors and windows and measures to the outer face', () => {
    const o = outlineOf(room(), options);
    assert.ok(o);
    assert.ok(Math.abs(sq(o.area) - 80) < 0.3, `${sq(o.area)} m²`);
    assert.equal(o.openings.length, 2);
    assert.ok(Math.abs((o.openings[0]?.width ?? 0) / M - 2.5) < 0.1);
    assert.ok(o.onLine > 0.6 && o.onLine < 1);
  });

  it('leaves an opening wider than the setting open', () => {
    const o = outlineOf(room(), { ...options, opening: 2 * M });
    assert.ok(o);
    // The outside floods in through the window: only wall is left.
    assert.ok(sq(o.area) < 20, `${sq(o.area)} m²`);
  });

  it('measures a turned building as well as a square one', () => {
    const turn = (20 * Math.PI) / 180;
    const turned = room().map((p) => {
      const out: number[] = [];
      for (let k = 0; k + 1 < p.length; k += 2) {
        const x = p[k] as number;
        const y = p[k + 1] as number;
        out.push(
          x * Math.cos(turn) - y * Math.sin(turn) + 500,
          x * Math.sin(turn) + y * Math.cos(turn) + 100,
        );
      }
      return out;
    });
    assert.ok(Math.abs(mainTurn(turned) - 20) < 0.5, `${mainTurn(turned)}°`);
    const o = outlineOf(turned, options);
    assert.ok(o);
    assert.ok(Math.abs(sq(o.area) - 80) < 0.5, `${sq(o.area)} m²`);
  });

  it('leaves out a strip open at its ends, such as a neighbour’s wall', () => {
    // A line 0.6 m above the top wall runs 4 m past both ends.
    const o = outlineOf([...room(), seg(-4, -0.6, 14, -0.6)], options);
    assert.ok(o);
    assert.ok(Math.abs(sq(o.area) - 80) < 0.3, `${sq(o.area)} m²`);
  });

  it('does not run a corner on into a line beyond the building', () => {
    // A site line 2 m below the building, past its corners.
    const o = outlineOf([...room(), seg(-3, 10, 13, 10)], options);
    assert.ok(o);
    assert.ok(Math.abs(sq(o.area) - 80) < 0.3, `${sq(o.area)} m²`);
  });

  it('finds rooms, notches and spaces against the outside', () => {
    const lines = [
      // A U: 10 x 8 less a 2.4 x 3 m notch in the middle of its lower side.
      box(0, 0, 10, 0.3),
      box(9.7, 0, 10, 8),
      box(7, 7.7, 10, 8),
      box(6.7, 5, 7, 8),
      box(4, 4.7, 7, 5),
      box(4, 5, 4.3, 8),
      box(0, 7.7, 4.3, 8),
      box(0, 0, 0.3, 8),
      // A 2 x 3 m store inside, of single lines.
      seg(1, 1, 3, 1),
      seg(1, 1, 1, 4),
      seg(3, 1, 3, 4),
      seg(1, 4, 3, 4),
      // A 2 x 2 m stair against the left wall, outside.
      seg(-2, 2, 0, 2),
      seg(-2, 2, -2, 4),
      seg(-2, 4, 0, 4),
    ];
    const o = outlineOf(lines, options);
    assert.ok(o);
    // 80 less the notch, and the stair while it is in.
    assert.ok(Math.abs(sq(o.area) - 76.8) < 0.3, `${sq(o.area)} m²`);
    const store = o.faceAt(2 * M, 2.5 * M, 0);
    assert.ok(store);
    assert.ok(Math.abs(sq(store.area) - 6) < 0.1, `${sq(store.area)} m²`);
    const stair = o.attached(1 * M, 1 * M);
    assert.equal(stair.length, 1);
    assert.ok(Math.abs(sq(stair[0]?.area ?? 0) - 4) < 0.1);
    const notch = o.pockets(
      1 * M * M,
      stair.map((s) => s.id as number),
    );
    assert.equal(notch.length, 1);
    assert.ok(Math.abs(sq(notch[0]?.area ?? 0) - 7.2) < 0.3);
    assert.equal(o.inside(5 * M, 2 * M), true);
    assert.equal(o.inside(5.5 * M, 7 * M), false);
  });

  it('takes no corner of an L for a notch', () => {
    const o = outlineOf(
      [
        box(0, 0, 10, 0.3),
        box(9.7, 0, 10, 5),
        box(6, 4.7, 10, 5),
        box(6, 5, 6.3, 8),
        box(0, 7.7, 6.3, 8),
        box(0, 0, 0.3, 8),
      ],
      options,
    );
    assert.ok(o);
    assert.ok(Math.abs(sq(o.area) - 68.9) < 0.3, `${sq(o.area)} m²`);
    assert.equal(o.pockets(1 * M * M).length, 0);
  });

  it('is null without lines', () => {
    assert.equal(outlineOf([], options), null);
  });
});

describe('marks and labels', () => {
  it('finds a cross whose lines meet at their middles', () => {
    const crosses = crossesOf(
      [seg(0, 0, 2, 1), seg(2, 0, 0, 1), seg(5, 0, 7, 1), seg(5, 1, 6, 0)],
      0.5 * M,
      60 * M,
    );
    assert.equal(crosses.length, 1);
    assert.ok(Math.abs(sq(crosses[0]?.area ?? 0) - 2) < 1e-9);
    assert.deepEqual([crosses[0]?.x, crosses[0]?.y], [1 * M, 0.5 * M]);
  });

  it('reads the area a label states', () => {
    assert.equal(statedArea('12.50 m²'), 12.5);
    assert.equal(statedArea('12,5 m2'), 12.5);
    assert.equal(statedArea('A = 1,234.5 sqm'), 1234.5);
    assert.equal(statedArea('14.20מ"ר'), 14.2);
    assert.equal(statedArea('מ״ר 9.35'), 9.35);
    assert.equal(statedArea('+12.00'), null);
    assert.equal(statedArea('Ø160-1%'), null);
    assert.equal(statedArea('12 m'), null);
  });

  it('names voids, shafts and courtyards, and nothing else', () => {
    assert.equal(voidKind('VOID'), 'void');
    assert.equal(voidKind('Open to below'), 'void');
    assert.equal(voidKind('LIFT SHAFT'), 'shaft');
    assert.equal(voidKind('Courtyard'), 'courtyard');
    assert.equal(voidKind('חלל גבוה'), 'void');
    assert.equal(voidKind('פיר טכני'), 'shaft');
    assert.equal(voidKind('והחצר'), 'courtyard');
    assert.equal(voidKind('פירוט'), null);
    assert.equal(voidKind('OFFICE'), null);
  });

  it('knows a gross area label', () => {
    assert.equal(namesGross('GROSS AREA 540.00 m2'), true);
    assert.equal(namesGross('שטח ברוטו'), true);
    assert.equal(namesGross('OFFICE'), false);
  });
});

describe('a room to the wall centre lines', () => {
  it('moves a rectangle out by half a wall on every side', async () => {
    const { offsetArea } = await import('../../src/commands/area.ts');
    // 4 x 3 inside, walls 0.2 thick: 4.2 x 3.2 to the centre lines.
    const ring = [0, 0, 4, 0, 4, 3, 0, 3];
    assert.ok(Math.abs(offsetArea(ring, 0.1) - 4.2 * 3.2) < 1e-9);
    // The same ring the other way round gives the same area.
    const back = [0, 0, 0, 3, 4, 3, 4, 0];
    assert.ok(Math.abs(offsetArea(back, 0.1) - 4.2 * 3.2) < 1e-9);
  });

  it('moves an L-shaped room out with its inner corner going in', async () => {
    const { offsetArea } = await import('../../src/commands/area.ts');
    // An L of 6 x 4 less a 2 x 2 corner, moved out by 0.5: the same L drawn
    // 7 x 5 less a 2 x 2 corner, whose inner corner moved with it.
    const ring = [0, 0, 6, 0, 6, 2, 4, 2, 4, 4, 0, 4];
    assert.ok(Math.abs(offsetArea(ring, 0.5) - (7 * 5 - 2 * 2)) < 1e-9);
  });

  it('takes a finer count of the area when given one', async () => {
    const { offsetArea } = await import('../../src/commands/area.ts');
    const ring = [0, 0, 4, 0, 4, 3, 0, 3];
    assert.ok(
      Math.abs(offsetArea(ring, 0.1, 12.5) - (12.5 + 14 * 0.1 + 0.04)) < 1e-9,
    );
  });
});
