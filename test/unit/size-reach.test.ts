import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  type GroupedRun,
  learnReach,
  type Placements,
  type SizeLabel,
  sameSize,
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

const policy = {
  guard: { margin: 0.5, extra: [], same: sameSize([]) },
  carry: {
    cos: Math.cos(Math.PI / 6),
    stopped: () => true,
    why: true,
    agree: true,
  },
  reach: 4,
};
const segment = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  group = 0,
): GroupedRun => {
  const length = Math.hypot(x1 - x0, y1 - y0);
  return {
    x0,
    y0,
    x1,
    y1,
    group,
    length,
    parts: 1,
    drawn: [0, length],
    gap: 22,
  };
};
function vote(
  size: string,
  x: number,
  y: number,
  vertical = false,
  coded = false,
): SizeLabel {
  const w = vertical ? 3 : 16,
    h = vertical ? 16 : 3;
  return {
    ...tag,
    size,
    text: coded ? `Q-${size}` : `${size}-1%`,
    code: coded ? 'Q' : null,
    vertical,
    x0: x - w,
    x1: x + w,
    y0: y - h,
    y1: y + h,
  };
}
it('votes for the nearest eligible run past the default even with a different angle score', () => {
  const d = 11 * Math.SQRT2;
  const runs = [
    segment(-50, -16.2, 50, -16.2),
    segment(-50, -50 + d, 50, 50 + d, 1),
  ];
  const l = { ...vote('Ø125', 0, 0), y0: -6, y1: 6 };
  const sized = sizeRuns(runs, [l], { ...policy, reach: 12 });
  assert.deepEqual(
    sized.map((r) => r.size),
    [null, l.size],
  );
  assert.ok(Math.abs(Number(sized[1]?.off) - 5) < 0.001);
});
it('never rescues a contested standalone size when a branch offers another size', () => {
  const runs = [
    segment(0, 6, 100, 6),
    segment(0, 31, 100, 31, 1),
    segment(0, 6, 0, -90),
  ];
  const plain = {
    ...tag,
    size: 'Ø80',
    text: 'Ø80',
    alone: true,
    onRun: false,
    plain: true,
    code: null,
  };
  const main = vote('Ø200', -3, -45, true);
  for (const include of [true, false]) {
    const sized = sizeRuns(runs, include ? [main, plain] : [main], {
      reach: 8.5,
      guard: { ...policy.guard, extra: include ? [] : [plain] },
    });
    assert.equal(sized[0]?.size, null);
    assert.equal(sized[0]?.conflict?.outcome, 'unsized');
    assert.equal(sized[2]?.size, main.size);
  }
});
it('keeps a bound code from vetoing a closer label of another group', () => {
  const runs = [segment(0, 0, 100, 0), segment(0, 11, 100, 11, 1)];
  const labels = [
    { ...vote('Ø50', 30, 7), text: 'W-Ø50', code: 'W' },
    { ...vote('Ø110', 70, 14), text: 'S-Ø110', code: 'S' },
  ];
  const sized = sizeRuns(runs, labels, { ...policy, codes: ['W', 'S'] });
  assert.deepEqual(
    sized.map((r) => r.size),
    ['Ø50', 'Ø110'],
  );
  assert.ok(sized.every((r) => !r.conflict));
});
it('keeps a coded gap closed when another group carries a slope', () => {
  for (const unrelated of [false, true]) {
    const runs = [leg, segment(-5, -90, -5, 0), segment(105, 0, 105, 90)];
    const labels = [
      vote('Ø80', -8, -50, true, true),
      vote('Ø80', 108, 50, true, true),
    ];
    if (unrelated) {
      runs.push(segment(0, 200, 100, 200, 1));
      labels.push(vote('Ø125', 50, 203));
    }
    const sized = sizeRuns(
      runs.map((r) => ({ ...r, gap: 22 })),
      labels,
      policy,
    );
    assert.equal(sized[0]?.size, null);
    assert.equal(sized[0]?.proposal, undefined);
  }
});
it('checks all end sizes against each other even when each matches one nominal size', () => {
  const others = [
    segment(0, -90, 0, 0),
    segment(100, 0, 100, 90),
    segment(100, 0, 200, 0),
  ];
  const labels = [
    vote('DN100', -3, -50, true),
    vote('Ø110', 103, 50, true),
    vote('Ø125', 150, 3),
  ];
  for (const mid of [leg, segment(100, 0, 0, 0)]) {
    const sized = sizeRuns([mid, ...others], labels, policy);
    assert.equal(sized[0]?.size, null);
    assert.equal(sized[0]?.proposal, undefined);
    assert.deepEqual(
      sized.slice(1).map((r) => r.size),
      labels.map((l) => l.size),
    );
  }
});
it('does not turn two feeders at one chamber into support at both ends of a short run', () => {
  const runs = [
    segment(0, 0, 18, 0),
    segment(-90, 0, 0, 0),
    segment(0, 5, 0, 95),
  ];
  const labels = [vote('Ø80', -50, -3), vote('Ø80', -3, 50, true)];
  const sized = sizeRuns(runs, labels, policy);
  assert.equal(sized[0]?.proposal, undefined);
  assert.equal(sized[0]?.size, null);
  assert.deepEqual(
    sized.slice(1).map((r) => r.size),
    ['Ø80', 'Ø80'],
  );
});

it('does not let a placed slope veto a nearer pipe that rejects slopes', () => {
  const runs = [segment(0, 0, 100, 0), segment(0, 12, 100, 12, 1)];
  const labels = [
    { ...vote('Ø50', 30, -3), text: 'W-Ø50', code: 'W' },
    vote('Ø125', 70, 5),
  ];
  const sized = sizeRuns(runs, labels, { ...policy, codes: ['W', null] });
  assert.deepEqual(
    sized.map((r) => r.size),
    ['Ø50', 'Ø125'],
  );
});

it('requires independent labels when a slope travels both ways around a loop', () => {
  const runs = [
    segment(0, 100, 100, 100),
    segment(0, 0, 0, 100),
    segment(100, 0, 100, 100),
    segment(0, 0, 100, 0),
  ];
  const options = {
    ...policy,
    carry: {
      ...policy.carry,
      stopped: (_r: GroupedRun, _x: number, y: number) => y === 100,
    },
  };
  const labels = [vote('Ø110', 50, -3)];
  const one = sizeRuns(runs, labels, options);
  assert.deepEqual(
    one.map((r) => r.size),
    [null, 'Ø110', 'Ø110', 'Ø110'],
  );
  assert.equal(one[0]?.proposal, undefined);
  const two = sizeRuns(runs, [...labels, vote('Ø110', 103, 50, true)], options);
  assert.deepEqual(two[0]?.proposal?.labels, [
    labels[0]?.text,
    labels[0]?.text,
  ]);
});

it('stops a width at a chamber whether another system has a written size or not', () => {
  for (const unrelated of [false, true]) {
    const runs = [leg, { ...segment(-100, 0, 0, 0), width: 3 }];
    if (unrelated) runs.push(segment(0, 200, 100, 200, 1));
    const sized = sizeRuns(
      runs,
      unrelated ? [vote('Ø125', 50, 203, false, true)] : [],
      { ...policy, bandSize: () => 'Ø110' },
    );
    assert.equal(sized[1]?.size, 'Ø110');
    assert.equal(sized[0]?.size, null);
  }
});

it('keeps agreeing written inlets when an extra width also agrees', () => {
  const width = { ...segment(-100, 0, 0, 0), width: 3 };
  const left = segment(0, -90, 0, 0),
    right = segment(100, 0, 100, 90);
  const labels = [vote('Ø110', -3, -50, true), vote('Ø110', 103, 50, true)];
  for (const runs of [
    [leg, width, left, right],
    [leg, left, right, width],
  ]) {
    const sized = sizeRuns(runs, labels, { ...policy, bandSize: () => 'Ø110' });
    assert.equal(sized[0]?.size, 'Ø110');
    assert.deepEqual(
      sized[0]?.proposal?.labels,
      labels.map((l) => l.text),
    );
  }
});

it('keeps a caption beside a line from naming a distant band', () => {
  const caption: SizeLabel = {
    ...tag,
    y0: 1,
    y1: 7,
    bandOnly: true,
    onRun: false,
    code: null,
    text: 'Route Ø125',
  };
  const band = { ...segment(0, 45, 100, 45, 1), width: 4, edge: 2 };
  for (const runs of [
    [leg, band],
    [band, leg],
  ]) {
    for (const reach of [4, 60]) {
      const placed: Placements = { count: 0, missed: [], far: new Map() };
      const sized = sizeRuns(runs, [caption], { ...policy, reach }, placed);
      assert.equal(placed.far?.size, 0);
      assert.deepEqual(placed.missed, [caption]);
      assert.deepEqual(
        sized.map((r) => r.size),
        [null, null],
      );
    }
  }
  // With no line beside the text, the band remains a possible match.
  const alone: Placements = { count: 0, far: new Map() };
  sizeRuns([band], [caption], policy, alone);
  assert.equal(alone.far?.get(caption)?.best.off, 36);
  assert.equal(
    sizeRuns([band], [caption], { ...policy, reach: 60 })[0]?.size,
    caption.size,
  );
});

it('does not rescue a standalone size beside an unselected line through an incoming leg', () => {
  const runs = [leg, segment(0, 26, 100, 26, 1), segment(0, 0, 0, -100)];
  const plain = {
    ...vote('Ø80', 50, 11),
    text: 'Ø80',
    onRun: false,
    alone: true,
  };
  const labels = [plain, vote('Ø200', -3, -45, true)];
  const placed = { count: 0, missed: [], far: new Map() };
  const sized = sizeRuns(
    runs,
    labels,
    { reach: 8.5, guard: { ...policy.guard, outside: (l) => l === plain } },
    placed,
  );
  assert.deepEqual(placed.missed, [plain]);
  assert.equal(sized[0]?.size, 'Ø200');
  assert.equal(sized[0]?.basis, 'neighbour');
});

it('does not let a slope on an unselected line veto an unrelated coded pipe', () => {
  const runs = [leg, segment(0, 28, 100, 28, 1)];
  const slope = vote('Ø125', 50, 11);
  const labels = [slope, { ...vote('Ø50', 35, -3), text: 'W-Ø50', code: 'W' }];
  const sized = sizeRuns(runs, labels, {
    reach: 17,
    codes: ['W', null],
    guard: { ...policy.guard, outside: (l) => l === slope },
  });
  assert.deepEqual(
    sized.map((r) => r.size),
    ['Ø50', null],
  );
});
