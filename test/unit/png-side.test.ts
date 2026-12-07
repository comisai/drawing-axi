// The PNG side limit: a preview reaches a vision model without scaling.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  IMAGE_SIDE_BOUND,
  IMAGE_TILE_BUDGETS,
  MAX_PNG_SIDE,
  withinImageBounds,
} from '../../src/drawing/png.ts';

describe('PNG side limit', () => {
  it('keeps the largest preview, a square, within every bound', () => {
    assert.ok(MAX_PNG_SIDE <= IMAGE_SIDE_BOUND);
    for (const { tile, most } of IMAGE_TILE_BUDGETS)
      assert.ok(
        Math.ceil(MAX_PNG_SIDE / tile) ** 2 <= most,
        `${MAX_PNG_SIDE} px square covers more than ${most} tiles of ${tile} px`,
      );
    assert.ok(withinImageBounds(MAX_PNG_SIDE, MAX_PNG_SIDE));
  });

  it('holds every picture within the limit to the bounds', () => {
    for (let w = 1; w <= MAX_PNG_SIDE; w += 97)
      for (const h of [1, w, MAX_PNG_SIDE])
        assert.ok(withinImageBounds(w, h), `${w} x ${h} px`);
  });

  it('refuses a picture one of the bounds would scale down', () => {
    assert.equal(withinImageBounds(IMAGE_SIDE_BOUND + 1, 100), false);
    // 1601 px square: 51 x 51 = 2,601 tiles of 32 px.
    assert.equal(withinImageBounds(1601, 1601), false);
    // 2000 x 1960 px: 72 x 70 = 5,040 tiles of 28 px, 63 x 62 of 32 px.
    assert.equal(withinImageBounds(2000, 1960), false);
  });
});
