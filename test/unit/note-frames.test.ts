import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Label } from '../../src/drawing/model.ts';
import { noteFrames } from '../../src/drawing/note-frames.ts';

const options = {
  lines: 2,
  enabled: true,
  reach: 4,
  at: () => 10,
  selector: () => 'layer',
  given: () => false,
  system: () => false,
  pipeText: () => false,
};
const label: Label = {
  text: 'Sample',
  raw: 'Sample',
  layer: 0,
  source: 'text',
  vertical: false,
  x0: 30,
  y0: 35,
  x1: 70,
  y1: 45,
};
function read(pts: number[], labels: Label[]) {
  const strokes = [{ layer: 0, color: 0x1166cc, width: 1, dash: '', pts }];
  return noteFrames({ strokes, labels }, options);
}

it('requires the whole text inside the outline, including across concave sides', () => {
  const outline = [0, 0, 100, 0, 100, 100, 0, 100, 0, 0];
  const lines = [label, { ...label, y0: 56, y1: 66 }];
  assert.equal(read(outline, lines).removed.size, 1);
  outline.splice(2, 0, 46, 0, 46, 50, 54, 50, 54, 0);
  assert.equal(read(outline, lines).removed.size, 0);
});

it('bounds the containment work for dense outlines and coincident labels', () => {
  const points = [0, 0, 100, 0, 100, 100, 0, 100];
  for (let i = 2500; i >= 0; i--) points.push(0, i / 25);
  assert.throws(() => read(points, Array(5100).fill(label)), {
    code: 'too_large',
  });
});
