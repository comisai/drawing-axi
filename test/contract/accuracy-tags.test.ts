import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { readAnswer } from '../../src/commands/stamp.ts';
import { readWorkbookValues } from '../../src/output/xlsx-read.ts';
import { accuracyCli } from '../accuracy-cli.ts';
import {
  conventions,
  type SheetOptions,
  tagSet,
} from '../fixtures/accuracy.ts';
import { WORDED } from '../fixtures/label-filing.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
import { rowsOf } from '../helpers.ts';

const normal = {
  series: 'V',
  numbers: [1, 2, 3, 4, 5, 6, 7, 8, 9],
  onBoth: [2, 3, 7],
  shared: [],
};
const first: SheetOptions = {
  seed: 17,
  lang: 'en',
  units: 'metric',
  rotate: 0,
  scale: 100,
};
async function readSet(o: SheetOptions, t: Parameters<typeof tagSet>[1]) {
  const { dir, run, read } = accuracyCli();
  const set = tagSet(o, t);
  for (const i of [0, 1] as const) {
    const key = i ? 'ceiling' : 'floor';
    writeFileSync(join(dir, `${key}.pdf`), set[key]);
    await run(
      'summary',
      `${key}.pdf`,
      '--legend',
      set.legends[i],
      '--save',
      `${key}.json`,
    );
    await run('tags', `${key}.pdf`, '--save', `${key}-tags.json`);
  }
  writeFileSync(join(dir, 'overlap.json'), JSON.stringify(set.overlap));
  const bill = async (...args: string[]) => {
    const floor = t.floors === 2 ? '2' : '1';
    const reversed = args[0] === 'reverse';
    if (reversed) args.shift();
    const result = await run(
      'bill',
      '1=floor.json',
      `${floor}=ceiling.json`,
      '--counts',
      reversed ? `${floor}=ceiling-tags.json` : '1=floor-tags.json',
      '--counts',
      reversed ? '1=floor-tags.json' : `${floor}=ceiling-tags.json`,
      '--force',
      '--xlsx',
      'b.xlsx',
      '--full',
      ...args,
    );
    const workbook = readWorkbook(readFileSync(join(dir, 'b.xlsx')));
    const lines = records(workbook, 'Bill').filter((r) => r.basis === 'tags');
    return {
      answer: JSON.parse(
        readAnswer(
          readWorkbookValues(readFileSync(join(dir, 'b.xlsx'))).properties,
        ) ?? '',
      ),
      checks: rowsOf(result, 'checks'),
      gaps: JSON.stringify(records(workbook, 'Gaps')),
      lines,
      n: lines.reduce((sum, r) => sum + Number(r.quantity), 0),
    };
  };
  return {
    run,
    read,
    bill,
    expect: set.expect,
    tags: read('floor-tags.json'),
    summary: read('floor.json'),
  };
}
for (const o of conventions())
  it(`counts numbered points per floor ${JSON.stringify(o)}`, async () => {
    const series = o.lang === 'he' ? (WORDED.hebrew.cold[0] as string) : 'V';
    for (const shifted of [false, true]) {
      const { bill, expect, tags, summary } = await readSet(
        shifted ? { ...o, shift: [32, 45] } : o,
        {
          ...normal,
          series,
          sizes: shifted,
          ...(shifted ? { moved: { 7: 10 } } : {}),
        },
      );
      const b = await bill();
      assert.equal(b.n, expect.points);
      assert.match(
        String(b.lines[0]?.remarks),
        /3 drawn on two sheets, counted once by number/,
      );
      assert.doesNotMatch(b.gaps, /counted on each/);
      if (shifted) {
        assert.equal(b.lines[0]?.size, o.units === 'metric' ? 'Ø110' : '3"');
        const placed = await bill('--overlap', 'overlap.json');
        assert.equal(placed.n, 9);
        assert.equal(
          placed.checks.filter((r) => r.check === 'moved_ids').length,
          1,
        );
      } else {
        assert.equal(tags.ids.length, 9);
        assert.equal(tags.ids[0].size, null);
        assert.deepEqual(summary.tag_series[0].numbers, normal.numbers);
        const old = await bill('--tag-identity', 'place');
        assert.equal(old.n, 12);
        assert.match(old.gaps, /counted on each/);
      }
    }
  });
for (const sign of ['+', ',', '/', ' & ', ' ', '-'])
  it(`counts a shared point written with ${sign}`, async () => {
    const { bill, tags, summary } = await readSet(first, {
      ...normal,
      numbers: [1, 2, 3, 4, 5, 6],
      onBoth: [],
      shared: [[4, 5]],
      join: sign,
    });
    assert.deepEqual(
      tags.ids.find((r: { id: string }) => r.id === 'V4').joined_with,
      ['V5'],
    );
    assert.equal(summary.tag_series[0].shared_points.length, 1);
    const points = await bill();
    assert.equal(points.n, 5);
    assert.match(
      String(points.lines[0]?.remarks),
      /2 numbers at one point: V4, V5/,
    );
    assert.equal((await bill('--count-ids', 'numbers')).n, 6);
  });
it('reports gaps and repetitions without inventing tags', async () => {
  const { bill, tags, run } = await readSet(first, {
    ...normal,
    numbers: [1, 2, 3, 4, 5, 7, 8],
    onBoth: [],
    repeated: [3],
  });
  assert.equal(
    tags.ids.find((r: { id: string }) => r.id === 'V3').places.length,
    2,
  );
  const b = await bill();
  assert.equal(b.n, 8);
  for (const key of ['missing_ids', 'repeated_ids'])
    assert.ok(b.checks.some((r) => r.check === key && r.result === 'look'));
  const shown = await run('tags', 'floor.pdf');
  assert.match(String(shown.missing), /6/);
  assert.match(String(rowsOf(shown, 'tags')[0]?.numbers), /1-8, no 6/);
});
it('leaves a range open, rejects grids and allows a short series by request', async () => {
  const { tags } = await readSet(first, {
    ...normal,
    numbers: [4],
    range: 'V4-7',
    onBoth: [],
  });
  assert.equal(tags.ambiguous_ids.length, 1);
  assert.equal(tags.places.length, 0);
  const grid = await readSet(first, {
    ...normal,
    numbers: [1, 2, 3, 4, 5],
    grid: true,
    onBoth: [],
  });
  assert.equal(grid.tags.places.length, 0);
  const short = await readSet(first, {
    ...normal,
    numbers: [1, 2],
    onBoth: [],
  });
  assert.equal(short.tags.places.length, 0);
  for (const args of [
    ['--id-series-min', '2'],
    ['--match', 'V'],
  ]) {
    const shown = await short.run('tags', 'floor.pdf', ...args);
    assert.equal(rowsOf(shown, 'tags')[0]?.count, 2);
  }
});
it('keeps four per floor when two floors use the same ids', async () => {
  const { bill } = await readSet(first, {
    ...normal,
    numbers: [1, 2, 3, 4],
    onBoth: [1, 2, 3, 4],
    floors: 2,
  });
  assert.equal((await bill()).n, 8);
});

for (const group of [
  [4, 5],
  [4, 5, 6],
])
  it(`describes ${group.length} numbers at one point only once across two sheets`, async () => {
    const { bill } = await readSet(first, {
      ...normal,
      shared: [group],
      onBoth: [1, 2, 3, 4, 5, 6],
    });
    const b = await bill();
    assert.equal(b.n, 10 - group.length);
    assert.equal(b.answer.tag_series[0]?.points, 10 - group.length);
    assert.deepEqual(b.answer.tag_series[0]?.numbers, normal.numbers);
  });
it('resolves joined labels before counting regardless of input order', async () => {
  const { bill } = await readSet(first, {
    ...normal,
    shared: [[4, 5]],
    split: true,
    onBoth: [1, 2, 3, 4, 5],
  });
  for (const args of [[], ['reverse']]) {
    const b = await bill(...args);
    assert.equal(b.n, 8);
    assert.equal((await bill(...args, '--count-ids', 'numbers')).n, 9);
  }
});
it('retains distinct suffixes of a numbered id', async () => {
  const { bill } = await readSet(first, { ...normal, suffixes: ['A', 'B'] });
  assert.equal((await bill()).n, 12);
});
it('keeps the paired size when --match selects just the identifier', async () => {
  const { run, read } = await readSet(first, { ...normal, sizes: true });
  await run('tags', 'floor.pdf', '--match', 'V', '--save', 'picked.json');
  const picked = read('picked.json');
  assert.equal(picked.places.length, 9);
  assert.equal(picked.places[0].size, 'Ø110');
});
it('uses a written size in either file order when the other drawing omits it', async () => {
  const { bill } = await readSet(first, {
    ...normal,
    numbers: [1, 2, 3],
    onBoth: [1, 2, 3],
    ceilingSizes: true,
  });
  for (const args of [[], ['reverse']]) {
    const b = await bill(...args);
    assert.deepEqual(
      b.lines
        .filter((l) => Number(l.quantity) > 0)
        .map((l) => [l.size, l.quantity]),
      [['Ø110', 3]],
    );
  }
});
it('requires evidence for a joined tag before using it to activate the series', async () => {
  const { run, read } = await readSet(first, {
    ...normal,
    numbers: [1, 2, 3],
    onBoth: [],
    stray: true,
  });
  await run('tags', 'floor.pdf', '--id-series-min', '5', '--save', 'high.json');
  assert.equal(read('high.json').places.length, 0);
});
