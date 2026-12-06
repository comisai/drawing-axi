// Tag frames as plain geometry, and risers written as one label.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Label } from '../../src/drawing/model.ts';
import {
  findRisers,
  frameShape,
  frameShared,
  OTHER_OUTLINE,
  seriesOf,
  tagFrames,
} from '../../src/drawing/tags.ts';

/** A regular outline of n corners, the first at the given angle, closed. */
function polygon(n: number, r = 10, start = 0, cx = 50, cy = 50): number[] {
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = start + (i / n) * 2 * Math.PI;
    pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return pts;
}

const label = (text: string, x = 0, y = 0): Label => ({
  text,
  raw: text,
  source: 'shx',
  layer: 0,
  x0: x - 10,
  y0: y - 4,
  x1: x + 10,
  y1: y + 4,
  vertical: false,
});

describe('frameShape', () => {
  it('names a circle, and a closed outline by its corners and turn', () => {
    assert.equal(frameShape(polygon(32)), 'circle');
    // A square stood square to the sheet, and on its corner.
    assert.equal(frameShape(polygon(4, 10, Math.PI / 4)), '4 corners');
    assert.equal(frameShape(polygon(4)), '4 corners, turned 45\u00b0');
    // A rectangle is 4 corners too: the legend, not the name, tells them apart.
    assert.equal(frameShape([0, 0, 30, 0, 30, 10, 0, 10, 0, 0]), '4 corners');
    assert.equal(frameShape(polygon(6)), '6 corners');
    assert.equal(frameShape(polygon(3, 10, Math.PI / 2)), '3 corners');
    // A side with points along it is still one side.
    assert.equal(
      frameShape([0, 0, 10, 0, 20, 0, 20, 20, 0, 20, 0, 0]),
      '4 corners',
    );
  });

  it('calls a curve that is no circle another outline, not a shape it is not', () => {
    const ellipse: number[] = [];
    for (let i = 0; i <= 32; i++) {
      const a = (i / 32) * 2 * Math.PI;
      ellipse.push(50 + 20 * Math.cos(a), 50 + 8 * Math.sin(a));
    }
    assert.equal(frameShape(ellipse), OTHER_OUTLINE);
    assert.equal(frameShape([0, 0, 10, 0, 0, 0]), OTHER_OUTLINE);
  });
});

describe('frameShared', () => {
  it('gives the frame an identifier and its size share, and none when the size is outside it', () => {
    const ring: number[] = [];
    for (let i = 0; i <= 32; i++) {
      const a = (i / 32) * 2 * Math.PI;
      ring.push(50 + 11 * Math.cos(a), 50 + 11 * Math.sin(a));
    }
    const frames = tagFrames({
      strokes: [{ layer: 0, color: 0, width: 0.35, dash: '', pts: ring }],
      layers: [{ name: 'TAGS' }],
    } as unknown as Parameters<typeof tagFrames>[0]);
    const id = { ...label('R1', 50, 45), x0: 47, x1: 53 };
    const inside = { ...label('\u00d8110', 50, 56), x0: 44, x1: 56 };
    const outside = { ...label('\u00d8110', 50, 75), x0: 44, x1: 56 };
    assert.equal(frameShared(id, inside, frames)?.shape, 'circle');
    assert.equal(frameShared(id, outside, frames), null);
  });
});

describe('seriesOf', () => {
  it('names the letters before the number, and marks numbers and letters alone', () => {
    assert.equal(seriesOf('R2'), 'R');
    assert.equal(seriesOf('12'), '#');
    assert.equal(seriesOf('3A'), '#');
    assert.equal(seriesOf('7-2'), '#-#');
    assert.equal(seriesOf('C'), 'letter');
  });
});

describe('findRisers', () => {
  it('reads a series, a size and a direction from one label, whichever comes first', () => {
    const risers = findRisers([
      label('SP-2 \u00d84" UP/DN', 0, 0),
      label('SP-2\u00d84" UP', 100, 0),
      label('\u00d83" W-2 DN', 200, 0),
      label('FS-1 DN100 down', 300, 0),
    ]);
    assert.deepEqual(
      risers.map((r) => [r.series, r.size, r.direction]),
      [
        ['SP-2', '4"', 'UP/DN'],
        ['SP-2', '4"', 'UP'],
        ['W-2', '3"', 'DN'],
        ['FS-1', 'DN100', 'DOWN'],
      ],
    );
  });

  it('counts a label drawn twice at a place once, and needs a size and a direction word', () => {
    const risers = findRisers([
      label('SP-2 \u00d84" UP/DN', 0, 0),
      label('SP-2 \u00d84" UP/DN', 0.5, 0),
      label('SP-2 \u00d84"', 100, 0),
      label('UP', 200, 0),
      // A word that only holds the direction word is not one.
      label('SP-2 \u00d84" SUPPLY', 300, 0),
      // The DN of a nominal size is no direction.
      label('Floor Trap DN 75', 400, 0),
    ]);
    assert.equal(risers.length, 1);
  });

  it('reads a direction word glued to a word of another script, and sets aside a size split in two', () => {
    const unclear: Label[] = [];
    const risers = findRisers(
      [
        label('\u05d0\u05d1\u05d2UP/DN 2"\u00d8', 0, 0),
        label('\u05d0\u05d1\u05d2UP/DN 1/2" 1\u00d8', 100, 0),
      ],
      undefined,
      unclear,
    );
    assert.deepEqual(
      risers.map((r) => [r.series, r.size, r.direction]),
      [['\u05d0\u05d1\u05d2', '2"', 'UP/DN']],
    );
    assert.equal(unclear.length, 1);
  });

  it('takes an office its own direction words, and none', () => {
    const labels = [label('W-2 \u00d83" RISE'), label('W-2 \u00d83" UP', 100)];
    assert.deepEqual(
      findRisers(labels, ['RISE', 'DROP']).map((r) => r.direction),
      ['RISE'],
    );
    assert.deepEqual(findRisers(labels, []), []);
  });
});
