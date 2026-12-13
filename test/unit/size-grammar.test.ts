// How sizes are written by offices that write them differently: inch
// sizes with a hyphen or a fraction sign, feet-and-inches dimensions that
// are no size, metric sizes with other diameter signs or a unit, a size
// written before its system code, and a size written alone on one run.
// Every label here is invented.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { grammarOf } from '../../src/commands/measure.ts';
import type { Label } from '../../src/drawing/model.ts';
import {
  type GroupedRun,
  onOneRun,
  type SizeLabel,
  STATUS_WORDS,
  sameSize,
  sizeLabels,
  sizeOf,
  sizeRuns,
  sizeText,
} from '../../src/drawing/sizes.ts';
import { findTags } from '../../src/drawing/tags.ts';

const label = (
  text: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Label => ({
  text,
  raw: text,
  source: 'text',
  layer: -1,
  x0,
  y0,
  x1,
  y1,
  vertical: y1 - y0 > (x1 - x0) * 1.2,
});
const run = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  group = 0,
): GroupedRun => {
  const length = Math.hypot(x1 - x0, y1 - y0);
  return { x0, y0, x1, y1, length, parts: 1, drawn: [0, length], group };
};
const one = (text: string, status?: readonly string[]) =>
  sizeLabels(
    [label(text, 0, 0, 40, 10)],
    status === undefined ? {} : { status },
  )[0];

describe('inch sizes', () => {
  it('reads a whole number and a fraction joined by a hyphen as one size', () => {
    assert.equal(sizeOf('1-1/4"'), '1 1/4"');
    assert.equal(sizeOf('2-1/2" CW'), '2 1/2"');
    assert.equal(sizeOf('HW-1-1/2"'), '1 1/2"');
    assert.equal(one('1-1/2"')?.alone, true);
    // A decimal inch size is written alone too.
    assert.equal(one('Ø2.5"')?.alone, true);
    // A number right after a letter is the code's: W1 then 3/4".
    assert.equal(sizeOf('W1-3/4"'), '3/4"');
  });

  it('reads a fraction written as one character', () => {
    assert.equal(sizeOf('1½"'), '1 1/2"');
    assert.equal(sizeOf('¾"'), '3/4"');
    assert.equal(sizeText('2¼"'), '2 1/4"');
  });

  it('never reads a feet-and-inches dimension as a pipe size', () => {
    assert.equal(sizeOf(`24'-0"`), null);
    assert.equal(sizeOf(`3' 6 1/2"`), null);
    assert.equal(sizeOf(`10'-6"`), null);
    assert.equal(sizeOf('0"'), null);
    assert.deepEqual(sizeLabels([label(`12'-0"`, 0, 0, 30, 8)]), []);
    // An inch fraction is less than one: 6/4" is no size, nor Ø6 mm.
    assert.equal(sizeOf('ø6/4"'), null);
    assert.equal(sizeOf('2/2"'), null);
    // The sizes a sheet writes as inches still read.
    assert.equal(sizeOf('4"'), '4"');
    assert.equal(sizeOf('1 1/2"'), '1 1/2"');
  });
});

describe('metric sizes', () => {
  it('reads every diameter sign as Ø', () => {
    assert.equal(sizeOf('⌀110'), 'Ø110');
    assert.equal(sizeOf('∅63'), 'Ø63');
    assert.equal(sizeOf('ø50'), 'Ø50');
    assert.equal(one('⌀110')?.alone, true);
  });

  it('reads a size with its unit, before or after the sign', () => {
    assert.equal(sizeOf('110mmØ'), 'Ø110');
    assert.equal(sizeOf('Ø110mm'), 'Ø110');
    assert.equal(sizeOf('110 mm'), 'Ø110');
    assert.equal(sizeOf('DN 100'), 'DN100');
    for (const t of ['110mmØ', 'Ø110mm', '110 mm', 'DN 100'])
      assert.equal(one(t)?.alone, true, t);
    // A four-digit figure in mm is a dimension.
    assert.equal(sizeOf('1200 mm'), null);
    assert.equal(sizeOf('1.5 mm'), null);
  });
});

describe('a size written before its system code', () => {
  it('takes the code after the size', () => {
    for (const [text, code] of [
      ['4" CW', 'CW'],
      ['Ø150 SD', 'SD'],
      ['1-1/4" HW', 'HW'],
    ] as const) {
      const s = one(text);
      assert.equal(s?.code, code, text);
      assert.equal(s?.onRun, true, text);
    }
    // A duct's 12" X 8" names no system, nor does a count.
    assert.equal(one('12" X 8"')?.code, null);
    assert.equal(one('Ø2"X3')?.code, null);
    // A code may be followed by a bracket, a comma or a slope.
    assert.equal(one('6" RW (1/8" / 12")')?.code, 'RW');
    assert.equal(one('1/2" CW, TYP')?.code, 'CW');
    assert.equal(one('Ø100 SD 1%')?.code, 'SD');
  });

  it('reads a word followed by more words as a note, not a system', () => {
    for (const text of ['Ø75 THROUGH WALL', '1" DRAIN VALVE BELOW']) {
      const s = one(text);
      assert.equal(s?.code, null, text);
      assert.equal(s?.onRun, false, text);
    }
  });

  it('never reads a width by a height in mm as a size', () => {
    assert.equal(sizeOf('600mm W x 900mm H OPENING'), null);
    assert.equal(sizeOf('400 x 300 mm'), null);
  });

  it('skips a status word before the size', () => {
    assert.ok(STATUS_WORDS.includes('EX'));
    assert.equal(one('EX-1" CW')?.code, 'CW');
    assert.equal(one('NEW 2" HW')?.code, 'HW');
    // With no code after the size, the first word is the code, as before.
    assert.equal(one('EX-4"')?.code, 'EX');
    // An office whose EX is a system names a group EX in measure.
    assert.equal(one('EX-1" CW', [])?.code, 'EX');
    assert.deepEqual(grammarOf(['EX', 'CW']).status?.includes('EX'), false);
    assert.equal(one('EX-1" CW', grammarOf(['EX']).status)?.code, 'EX');
    // A code first, then the size, is read as before.
    assert.equal(one('F-Ø3"')?.code, 'F');
    assert.equal(one('Ø160-1%')?.code, null);
  });

  it('pairs no tag with a piece of a broken label', () => {
    const tags = findTags([
      label('12', 100, 100, 112, 108),
      label('ø6', 98, 110, 110, 118),
    ]);
    assert.deepEqual(tags, []);
  });

  it('pairs a hyphenated size alone with its tag', () => {
    const tags = findTags([
      label('R3', 100, 100, 112, 108),
      label('1-1/4"', 98, 110, 116, 118),
    ]);
    assert.deepEqual(
      tags.map((t) => [t.id, t.size]),
      [['R3', '1 1/4"']],
    );
  });
});

describe('a size written alone on one run', () => {
  const lone = sizeLabels([label('1-1/4"', 40, -12, 64, -2)])[0];

  it('sizes the run when it lies on that run alone', () => {
    assert.ok(lone);
    const runs = [run(0, 0, 200, 0), run(0, 80, 200, 80, 1)];
    assert.equal(onOneRun(lone, runs, 4), true);
    const sized = sizeRuns(runs, [{ ...lone, plain: true }], { reach: 4 });
    assert.deepEqual(
      sized.map((r) => [r.size, r.basis]),
      [
        ['1 1/4"', 'plain'],
        [null, 'none'],
      ],
    );
  });

  it('is the label of a pipe drawn as a band, as before', () => {
    assert.ok(lone);
    const band = { ...run(0, 0, 200, 0), width: 4 };
    const sized = sizeRuns([band], [{ ...lone, plain: true }], { reach: 4 });
    assert.deepEqual(
      sized.map((r) => [r.size, r.basis]),
      [['1 1/4"', 'label']],
    );
  });

  it('sizes its own run and no neighbour', () => {
    assert.ok(lone);
    // The labelled run and one that continues it, end to end.
    const runs = [run(0, 0, 200, 0), run(200, 0, 400, 0)];
    const sized = sizeRuns(runs, [{ ...lone, plain: true }], { reach: 4 });
    assert.deepEqual(
      sized.map((r) => [r.size, r.basis]),
      [
        ['1 1/4"', 'plain'],
        [null, 'none'],
      ],
    );
  });

  it('never outvotes a run label on the same run', () => {
    const runs = [run(0, 0, 200, 0)];
    const coded = sizeLabels([label('CW-Ø110', 120, -12, 150, -2)]);
    const alone = (x: number) => ({
      ...(sizeLabels([label('Ø50', x, -12, x + 14, -2)])[0] as SizeLabel),
      plain: true,
    });
    const sized = sizeRuns(runs, [...coded, alone(20), alone(60)], {
      reach: 4,
    });
    assert.deepEqual(
      sized.map((r) => [r.size, r.basis]),
      [['Ø110', 'label']],
    );
  });

  it('is left out between two runs, and on none', () => {
    assert.ok(lone);
    // Another pipe just above the label: the size may be either's.
    assert.equal(
      onOneRun(lone, [run(0, 0, 200, 0), run(0, -14, 200, -14, 1)], 4),
      false,
    );
    assert.equal(onOneRun(lone, [run(0, 80, 200, 80)], 4), false);
    assert.equal(onOneRun(lone, [], 4), false);
  });

  it('reads nothing on a sheet that writes no size', () => {
    const labels = sizeLabels([
      label('KITCHEN', 0, 0, 40, 10),
      label('NOTE 12', 0, 20, 40, 30),
      label(`12'-0"`, 0, 40, 40, 50),
    ]);
    assert.deepEqual(labels, []);
    const sized = sizeRuns([run(0, 0, 200, 0)], labels, { reach: 4 });
    assert.deepEqual(
      sized.map((r) => [r.size, r.basis]),
      [[null, 'none']],
    );
  });
});
it('cannot rescue a size rejected by the system code', () => {
  const runs = [
    run(0, 0, 200, 0),
    run(200, 0, 400, 0),
    run(0, 100, 400, 100, 1),
  ];
  const labels = sizeLabels([
    label('F-3"', 20, -10, 60, 0),
    label('CW-Ø50', 260, -10, 295, 0),
  ]);
  const result = sizeRuns(runs, labels, {
    reach: 4,
    codes: ['F', 'CW'],
    guard: { extra: [], margin: 0.5, same: sameSize([]) },
  });
  assert.equal(result[1]?.size, null);
});
it('accepts equivalent sizes at both ends of a run', () => {
  for (const right of ['DN80', 'Ø90', 'Ø75']) {
    const runs = [run(0, 0, 200, 0), run(200, 0, 400, 0), run(400, 0, 600, 0)];
    const labels = sizeLabels([
      label('3" 2%', 20, -10, 60, 0),
      label(`${right} 2%`, 460, -10, 495, 0),
    ]);
    const result = sizeRuns(runs, labels, {
      reach: 4,
      guard: { extra: [], margin: 0.5, same: sameSize([['Ø75', '3"']]) },
    });
    assert.equal(result[1]?.basis, 'neighbour');
  }
});
