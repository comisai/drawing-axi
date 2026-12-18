// The size of a rectangular duct, a width by a height, in the ways offices
// write it; what looks like one and is none; which systems are ducts; and
// where a straight duct changes its size. Every label and name is invented.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cutAtSizes, namesDuct } from '../../src/drawing/ducts.ts';
import type { Label } from '../../src/drawing/model.ts';
import { buildRuns, type Run } from '../../src/drawing/runs.ts';
import {
  type GroupedRun,
  rectangularSize,
  sizeLabels,
  sizeOf,
  sizeRuns,
} from '../../src/drawing/sizes.ts';

const label = (text: string): Label => ({
  text,
  raw: text,
  source: 'text',
  layer: -1,
  x0: 0,
  y0: 0,
  x1: 40,
  y1: 8,
  vertical: false,
});
const read = (text: string) =>
  sizeLabels([label(text)], { rectangular: true })[0];

describe('a width by a height', () => {
  it('is read in each way offices write it, as one size', () => {
    for (const text of [
      '500x250',
      '500 x 250',
      '500X250',
      '500×250',
      '500 X 250',
      '500 × 250',
      '500x250mm',
      '500 x 250 mm',
      '500mm x 250mm',
    ]) {
      const s = read(text);
      assert.equal(s?.size, '500x250', text);
      assert.equal(s?.alone, true, text);
      assert.equal(s?.rectangular, 'size', text);
    }
    // Sheets in centimetres write two digits. The unit is not stated, so the
    // size stays as written.
    assert.equal(rectangularSize('35X30'), '35x30');
    // The sides keep their order: the width comes first.
    assert.notEqual(rectangularSize('250x500'), rectangularSize('500x250'));
  });

  it('is read in inches when the sheet marks them', () => {
    for (const text of ['12"x8"', '12" X 8"', '12x8"', '12” × 8”'])
      assert.equal(rectangularSize(text), '12"x8"', text);
    // One mark on the first side alone leaves the second side's unit open.
    assert.equal(rectangularSize('12"x8'), null);
  });

  it('takes a system code before or after it', () => {
    assert.equal(read('SA-500x250')?.code, 'SA');
    assert.equal(read('500x250 SA')?.code, 'SA');
    assert.equal(read('500x250 SA')?.alone, false);
    assert.equal(read('500x250 SA')?.rectangular, 'size');
  });

  it('is refused where the text is not one size of two sides', () => {
    for (const text of [
      // An opening, with a letter for each side.
      '720mm W x 1550mm H',
      '500 W x 250 H',
      '500 x 250 H',
      // Three sides, a count, two sizes, a question.
      '500x250x1200',
      '2 x 500x250',
      '500x250 - 400x200',
      '500x250/400x200',
      '500x250?',
      '500x250 or 400x200',
      // A decimal, another unit, a piece of a longer number or code.
      '1.5x2.5',
      '50x25 cm',
      '5 x 3 m',
      '500x25000',
      'B500x250',
      '0500x250',
      '002x051',
      // No second side.
      '500x',
      '500 250',
    ])
      assert.equal(rectangularSize(text), null, text);
  });

  it('only warns where the numbers or the words do not settle it', () => {
    // A cable's cores, a room, and a note on a size: none sizes a duct, and
    // each keeps another size off the duct it is written on.
    for (const text of [
      '4x16',
      '3600x4200',
      '500x250"',
      '12x2"',
      '500x250 existing, to remain',
      '500x250 BELOW SLAB',
      '500x250 HOLE',
      'DOOR-500x250',
      'SA-see note 500x250',
    ])
      assert.equal(read(text)?.rectangular, 'doubt', text);
  });

  it('is never a pipe size', () => {
    for (const text of ['500x250', '500 x 250', '500×250', '500x250 mm'])
      assert.equal(sizeOf(text), null, text);
    assert.deepEqual(sizeLabels([label('500x250')]), []);
  });
});

describe('a system that is a duct', () => {
  it('says so in its name or its layer', () => {
    for (const name of [
      'Supply duct, new',
      'DUCT',
      'Extract ductwork',
      'M-DUCT-SUPPLY',
      'M_DUCTS_01',
      'Existing ducts',
      'Supply air',
      'RETURN AIR',
      'fresh_air',
    ])
      assert.equal(namesDuct(name), true, name);
  });

  it('is not a pipe, a cable, or a word that only holds the letters', () => {
    for (const name of [
      'Waste',
      'P-WASTE',
      'Ductile iron',
      'PRODUCT',
      'CONDUCTOR',
      'AQUEDUCT',
      'Compressed air',
      'Vent',
      'Water pipe in duct',
      'Cable duct',
      'Duct drain',
      'Supply air diffuser',
      'Extract air grilles',
      'Duct fire damper',
      '',
    ])
      assert.equal(namesDuct(name), false, name);
  });
});

const straight = (meets: number[], from = 0, to = 200): GroupedRun => {
  const at = [from, ...meets, to];
  const segs = at.slice(1).flatMap((x, i) => [at[i] as number, 0, x, 0]);
  const [run] = buildRuns(Float64Array.from(segs), { gap: 10, meets: true });
  return { ...(run as Run), group: 0 };
};
const mark = (at: number, size: string) => ({ at, half: 10, size });
const parts = (run: GroupedRun, marks: ReturnType<typeof mark>[]) =>
  cutAtSizes(run, marks).map((r) => [r.x0, r.x1]);

describe('a straight duct that changes its size', () => {
  it('is cut where its two lines meet between the two sizes', () => {
    const run = straight([90]);
    assert.deepEqual(run.meets, [90]);
    assert.deepEqual(parts(run, [mark(30, 'a'), mark(150, 'b')]), [
      [0, 90],
      [90, 200],
    ]);
    // The order the labels were read in does not matter.
    assert.deepEqual(parts(run, [mark(150, 'b'), mark(30, 'a')]), [
      [0, 90],
      [90, 200],
    ]);
  });

  it('leaves open the stretch between two places that could be it', () => {
    const run = straight([60, 90, 120]);
    assert.deepEqual(parts(run, [mark(30, 'a'), mark(160, 'b')]), [
      [0, 60],
      [60, 120],
      [120, 200],
    ]);
  });

  it('is cut in the middle of a break in the line', () => {
    const segs = Float64Array.from([0, 0, 90, 0, 96, 0, 200, 0]);
    const [run] = buildRuns(segs, { gap: 10, meets: true });
    assert.deepEqual(
      parts({ ...(run as Run), group: 0 }, [mark(30, 'a'), mark(150, 'b')]),
      [
        [0, 93],
        [93, 200],
      ],
    );
  });

  it('stays whole where nothing drawn shows the change', () => {
    // One line; a meeting place outside the two labels; one under a label;
    // and one size written twice.
    assert.equal(
      parts(straight([]), [mark(30, 'a'), mark(150, 'b')]).length,
      1,
    );
    assert.equal(
      parts(straight([180]), [mark(30, 'a'), mark(150, 'b')]).length,
      1,
    );
    assert.equal(
      parts(straight([35]), [mark(30, 'a'), mark(150, 'b')]).length,
      1,
    );
    assert.equal(
      parts(straight([90]), [mark(30, 'a'), mark(150, 'a')]).length,
      1,
    );
  });

  it('keeps its length and its ink', () => {
    const run = straight([60, 120]);
    const cut = cutAtSizes(run, [mark(30, 'a'), mark(160, 'b')]);
    assert.equal(
      cut.reduce((s, r) => s + r.length, 0),
      run.length,
    );
    for (const r of cut) assert.deepEqual(r.drawn, [0, r.length]);
  });

  it('never moves a place where a pipe is drawn twice', () => {
    // A second line drawn over both: the change is not drawn after all.
    const segs = Float64Array.from([0, 0, 90, 0, 90, 0, 200, 0, 0, 0, 200, 0]);
    const [run] = buildRuns(segs, { gap: 10, meets: true });
    assert.equal(run?.meets, undefined);
  });
});

describe('a size on a run', () => {
  const along = (text: string, x = 80) => ({
    ...(read(text) as NonNullable<ReturnType<typeof read>>),
    x0: x,
    x1: x + 40,
    y0: -12,
    y1: -4,
    reach: 8,
  });

  it('sizes a duct, and no pipe', () => {
    const run = straight([]);
    for (const [ducts, size] of [
      [[true], '500x250'],
      [[false], null],
      [undefined, null],
    ] as const)
      assert.equal(
        sizeRuns([run], [along('500x250')], {
          reach: 8,
          ...(ducts ? { ducts } : {}),
        })[0]?.size,
        size,
      );
  });

  it('leaves the drawn width of a rectangular duct without a name', () => {
    const wide = { ...straight([]), width: 6, edge: 3 };
    const other = { ...wide, y0: 60, y1: 60 };
    const widths = (labels: ReturnType<typeof along>[]) =>
      sizeRuns([wide, other], labels, {
        reach: 8,
        ducts: [true],
        bandSize: () => 'Ø200',
      }).map((r) => r.size);
    assert.deepEqual(widths([along('500x250')]), ['500x250', null]);
    // A duct whose sheet writes no width by a height may be round.
    assert.deepEqual(widths([]), ['Ø200', 'Ø200']);
  });

  it('never passes to a duct it touches', () => {
    const main = straight([]);
    const branch = { ...straight([]), x0: 100, x1: 100, y1: 100, length: 100 };
    const coded = { ...along('500x250 SA'), code: null };
    for (const ducts of [[true], [false]]) {
      const round = { ...coded, size: 'Ø200', rectangular: undefined };
      const sized = sizeRuns(
        [main, { ...branch, drawn: [0, 100] }],
        [ducts[0] ? coded : (round as never)],
        { reach: 8, ducts },
      );
      assert.deepEqual(
        sized.map((r) => r.size),
        ducts[0] ? ['500x250', null] : ['Ø200', 'Ø200'],
      );
    }
  });
});
