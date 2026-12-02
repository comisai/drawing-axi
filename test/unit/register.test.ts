// Placing a detail sheet on the general sheet it repeats: the scale, turn and
// shift are found from the lines the two share, whatever the turn, and a
// sheet of another place is not placed.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PLACED } from '../../src/commands/overlap.ts';
import { DeadlinePassed } from '../../src/drawing/extract.ts';
import {
  apply,
  generalLines,
  register,
  scaleOfTransform,
  turnOf,
} from '../../src/drawing/register.ts';
import {
  ENLARGED,
  enlargedSegments,
  OVERLAP,
  onBay,
  onDetail,
  onGeneral,
  onHall,
  overlapSegments,
} from '../fixtures/overlap.ts';

/** 2 mm on paper, in points. */
const NEAR = (2 * 72) / 25.4;

/** The turn the detail needs, anticlockwise as seen, for a sheet drawn `turn` clockwise. */
const wrap = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

describe('placing a detail sheet on the general sheet', () => {
  for (const turn of [0, 30, -69, 90, 200]) {
    it(`finds the scale, the turn and the shift of a sheet turned ${turn}°`, () => {
      const { general, detail } = overlapSegments(turn);
      const reg = register(detail, generalLines(general, NEAR), {
        scale: OVERLAP.scale,
      });
      assert.ok(reg, 'placed');
      assert.ok(
        Math.abs(scaleOfTransform(reg.transform) - OVERLAP.scale) < 0.002,
        `scale ${scaleOfTransform(reg.transform)}`,
      );
      assert.ok(
        Math.abs(wrap(turnOf(reg.transform) - turn)) < 0.1,
        `turn ${turnOf(reg.transform)}, expected ${turn}`,
      );
      // A corner of an inner wall lands where the general plan draws it.
      for (const p of [
        [22, 17],
        [3, 10],
        [30, 0],
      ] as Array<[number, number]>) {
        const [x, y] = onDetail(p, turn);
        const [X, Y] = apply(reg.transform, x, y);
        const [gx, gy] = onGeneral(p);
        assert.ok(
          Math.hypot(X - gx, Y - gy) < 0.5,
          `${p} lands at ${X},${Y}, not ${gx},${gy}`,
        );
      }
      assert.ok(reg.closeShare > 0.9, `close share ${reg.closeShare}`);
      assert.ok(reg.rms < 0.2, `rms ${reg.rms}`);
    });
  }

  it('lays the box the detail covers on the general sheet', () => {
    const { general, detail } = overlapSegments(30);
    const reg = register(detail, generalLines(general, NEAR), {
      scale: OVERLAP.scale,
    });
    const [x0, y0] = onGeneral([0, 0]);
    const [x1, y1] = onGeneral([30, 20]);
    assert.ok(reg?.box);
    assert.ok(Math.abs(reg.box.x0 - x0) < 2 && Math.abs(reg.box.y0 - y0) < 2);
    assert.ok(Math.abs(reg.box.x1 - x1) < 2 && Math.abs(reg.box.y1 - y1) < 2);
  });

  it('places an enlarged plan whose lines are all cut short, from where they cross', () => {
    const { general, detail } = enlargedSegments();
    const reg = register(detail, generalLines(general, NEAR), {
      scale: ENLARGED.scale,
    });
    assert.ok(reg, 'placed');
    assert.ok(reg.closeShare >= PLACED, `close share ${reg.closeShare}`);
    assert.ok(
      Math.abs(turnOf(reg.transform)) < 0.05,
      `turn ${turnOf(reg.transform)}`,
    );
    assert.ok(
      Math.abs(scaleOfTransform(reg.transform) - ENLARGED.scale) < 0.0005,
      `scale ${scaleOfTransform(reg.transform)}`,
    );
    // The crossing of grid C and grid 3, and the branch's end, land where the plan draws them.
    for (const p of [
      [12, 12],
      [8, 2],
    ] as Array<[number, number]>) {
      const [x, y] = onBay(p);
      const [X, Y] = apply(reg.transform, x, y);
      const [gx, gy] = onHall(p);
      assert.ok(
        Math.hypot(X - gx, Y - gy) < 0.5,
        `${p} lands at ${X},${Y}, not ${gx},${gy}`,
      );
    }
  });

  it('does not place a building the general sheet does not show', () => {
    const { general, detail } = overlapSegments(0, true);
    const reg = register(detail, generalLines(general, NEAR), {
      scale: OVERLAP.scale,
    });
    assert.ok(
      !reg || reg.closeShare < PLACED,
      `close share ${reg?.closeShare}`,
    );
  });

  it('places nothing from a sheet of a few lines', () => {
    const { general } = overlapSegments(0);
    const reg = register(
      new Float64Array([0, 0, 100, 0, 0, 0, 0, 100]),
      generalLines(general, NEAR),
      { scale: OVERLAP.scale },
    );
    assert.equal(reg, null);
  });

  it('stops at the deadline', () => {
    const { general, detail } = overlapSegments(30);
    assert.throws(
      () =>
        register(detail, generalLines(general, NEAR), {
          scale: OVERLAP.scale,
          deadline: 0,
          now: () => 1,
        }),
      DeadlinePassed,
    );
  });
});
