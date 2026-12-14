import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  type GroupedRun,
  learnReach,
  type Placements,
  type SizeLabel,
  sizeRuns,
} from '../../src/drawing/sizes.ts';

const leg: GroupedRun = {
  x0: 0,
  y0: 0,
  x1: 100,
  y1: 0,
  length: 100,
  drawn: [0, 100],
  parts: 1,
  group: 0,
};
const tag: SizeLabel = {
  x0: 15,
  x1: 55,
  y0: 14,
  y1: 20,
  short: false,
  vertical: false,
  onRun: true,
  alone: false,
  code: 'Q',
  text: 'Q-Ø125',
  size: 'Ø125',
};

it('learns thousands of label gaps with a spatial search and a single interval', () => {
  const runs = Array.from({ length: 3000 }, (_, i) => ({
    ...leg,
    x0: 200 * i,
    x1: 200 * i + 100,
  }));
  const labels = runs.map((r) => ({
    ...tag,
    x0: r.x0 + tag.x0,
    x1: r.x0 + tag.x1,
  }));
  const far = new Map();
  const placed: Placements = { count: 0, far };
  sizeRuns(runs, labels, { reach: 4 }, placed);
  assert.equal(placed.count, 0);
  const learned = learnReach(far, 3, 3);
  assert.ok(learned);
  assert.equal(learned.labels.size, labels.length);
  assert.equal(learned.reach, tag.y0);
  assert.equal(
    sizeRuns(runs, labels, {
      reach: learned.reach,
      learned: learned.labels,
    }).filter((r) => r.size === tag.size).length,
    labels.length,
  );
});
it('bounds the work before indexing a run longer than the grid budget', () => {
  const length = 1_000_000_000;
  assert.throws(
    () =>
      sizeRuns([{ ...leg, x1: length, length, drawn: [0, length] }], [tag], {
        reach: 5,
      }),
    { code: 'too_large' },
  );
});
it('applies the distance margin to eligible runs even when the second is beyond reach', () => {
  const near = { ...leg, y0: 4, y1: 4 };
  const far = { ...leg, y0: 36, y1: 36, group: 1 };
  const guard = {
    margin: 0.5,
    extra: [],
    same: (a: string, b: string) => a === b,
  };
  const read = (margin: number, codes?: (string | null)[]) =>
    sizeRuns([near, far], [tag], {
      reach: 12,
      guard: { ...guard, margin },
      ...(codes ? { codes } : {}),
    });
  assert.equal(read(0.5)[0]?.size, null);
  assert.equal(read(0.7)[0]?.size, tag.size);
  assert.equal(read(0.5, ['Q', 'Z'])[0]?.size, tag.size);
  assert.equal(read(0.5, ['Z', 'Q'])[0]?.size, null);
});
it('vetoes a vote only on a sentence’s nearest run', () => {
  const near = { ...leg, y0: 0, y1: 0 },
    far = { ...leg, y0: 24, y1: 24 };
  const sentence = {
    ...tag,
    text: 'line 2" to rack',
    size: '2"',
    code: null,
    onRun: false,
    y0: 15,
    y1: 21,
  };
  const close = { ...tag, y0: -7, y1: -1 };
  const guard = {
    margin: 0.5,
    extra: [sentence],
    same: (a: string, b: string) => a === b,
  };
  const runs = sizeRuns([near, far], [close], { reach: 17, guard });
  assert.equal(runs[0]?.size, close.size);
  assert.equal(runs[0]?.conflict?.outcome, 'own');
  assert.equal(runs[1]?.size, null);
});
