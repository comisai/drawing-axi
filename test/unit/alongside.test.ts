// How much of one pipe runs beside another: parallel, and within a clear gap.
// Shares are of the pipe being described. Two companions over one stretch
// count once.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { alongsideShare, runsWithText } from '../../src/commands/common.ts';
import type { GroupedRun } from '../../src/drawing/sizes.ts';

const run = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  edge = 0,
): GroupedRun => {
  const length = Math.hypot(x1 - x0, y1 - y0);
  return {
    x0,
    y0,
    x1,
    y1,
    length,
    parts: 1,
    drawn: [0, length],
    group: 0,
    edge,
  };
};

const near = (actual: number, expected: number, what: string) =>
  assert.ok(
    Math.abs(actual - expected) < 0.02,
    `${what}: ${actual} is not ${expected}`,
  );

describe('pipes running beside each other', () => {
  it('counts a parallel pipe within the clear gap, and not one past it', () => {
    const pipe = run(0, 0, 100, 0, 4);
    assert.equal(alongsideShare([pipe], [run(0, 16, 100, 16, 4)], 8), 1);
    assert.equal(alongsideShare([pipe], [run(0, 20, 100, 20, 4)], 8), 0);
  });

  it('counts only the stretch that overlaps, and the same stretch once', () => {
    const pipe = run(0, 0, 100, 0);
    assert.equal(alongsideShare([pipe], [run(50, 2, 150, 2)], 10), 0.5);
    const twice = alongsideShare(
      [pipe],
      [run(0, 2, 80, 2), run(0, -3, 80, -3)],
      10,
    );
    near(twice, 0.8, 'same stretch twice');
  });

  it('counts a pipe drawn the other way, and not one that turns away', () => {
    const pipe = run(0, 0, 100, 0);
    assert.equal(alongsideShare([pipe], [run(100, 2, 0, 2)], 10), 1);
    const turn = (20 * Math.PI) / 180;
    assert.equal(
      alongsideShare(
        [pipe],
        [run(0, 0, 100 * Math.cos(turn), 100 * Math.sin(turn))],
        10,
      ),
      0,
    );
  });

  it('keeps only the part of a slight divergence that stays inside the gap', () => {
    const pipe = run(0, 0, 200, 0);
    const angle = (3 * Math.PI) / 180;
    const other = run(0, 0, 200 * Math.cos(angle), 200 * Math.sin(angle));
    const share = alongsideShare([pipe], [other], 8);
    near(share, 8 / (Math.tan(angle) * 200), 'divergence');
  });

  it('does not count a pipe as beside itself', () => {
    const pipe = run(0, 0, 100, 0);
    assert.equal(alongsideShare([pipe], [pipe], 10), 0);
  });
});

describe('the suggestion for an unnamed colour', () => {
  it('names the longest shares, and leaves out a brief meeting', () => {
    assert.equal(
      runsWithText([{ name: 'CW', share: 0.824 }]),
      'runs with CW for 82% of its length',
    );
    assert.equal(
      runsWithText([
        { name: 'SAN', share: 0.4 },
        { name: 'CW', share: 0.6 },
        { name: 'VENT', share: 0.04 },
      ]),
      'runs with CW for 60% of its length; SAN for 40% of its length',
    );
    assert.equal(runsWithText([{ name: 'CW', share: 0.09 }]), null);
    assert.equal(runsWithText([]), null);
  });

  it('keeps three systems and breaks a tie by name', () => {
    assert.equal(
      runsWithText([
        { name: 'D', share: 0.2 },
        { name: 'C', share: 0.5 },
        { name: 'B', share: 0.5 },
        { name: 'A', share: 0.3 },
      ]),
      'runs with B for 50% of its length; C for 50% of its length; A for 30% of its length',
    );
  });
});
