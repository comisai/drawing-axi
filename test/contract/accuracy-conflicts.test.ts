import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { readAnswer } from '../../src/commands/stamp.ts';
import { readWorkbookValues } from '../../src/output/xlsx-read.ts';
import { accuracyCli } from '../accuracy-cli.ts';
import { conflictSheet, conventions, tagSet } from '../fixtures/accuracy.ts';
import { namedDrawing, oddDrawing } from '../fixtures/sample.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';

for (const o of conventions())
  it(`guards the written size ${JSON.stringify(o)}`, async () => {
    const { dir, run, read } = accuracyCli();
    for (const branch of ['3"', 'DN80', 'Ø90', 'Ø75'] as const)
      for (const mode of branch === '3"'
        ? ['clear', 'tie', 'vote']
        : ['clear']) {
        const s = conflictSheet(o, {
          branch,
          dropped: true,
          tie: mode === 'tie',
          bothOnOne: mode === 'vote',
        });
        writeFileSync(join(dir, 'c.pdf'), s.pdf);
        const measure = [
          'measure',
          'c.pdf',
          '--group',
          'G=(no layer)@#0040d9',
          '--save',
          'm.json',
        ];
        await run(...measure);
        const saved = read('m.json');
        const target = saved.runs.find(
          (r: { length_m: number }) =>
            r.length_m === (mode === 'vote' ? 20 : 6),
        );
        assert.equal(
          target?.size,
          s.expect.sizes.branch,
          JSON.stringify(saved.runs),
        );
        assert.equal(saved.size_conflicts?.length ?? 0, s.expect.conflicts);
        if (!s.expect.conflicts) continue;
        const row = saved.size_conflicts[0];
        assert.ok(row.own.includes(branch));
        assert.equal(row.outcome, mode === 'clear' ? 'own' : 'unsized');
        if (mode === 'clear') assert.equal(target.basis, 'plain');
        if (branch === 'Ø75') {
          await run(...measure, '--size-same', 'Ø75=3"');
          assert.equal(read('m.json').size_conflicts, undefined);
          continue;
        }
        await run('summary', 'c.pdf', '--legend', s.legend, '--save', 's.json');
        const summary = read('s.json');
        assert.equal(summary.size_conflicts?.length, 1);
        assert.ok(
          summary.checks.some(
            (r: { check: string; result: string }) =>
              r.check === 'own size' && r.result === 'look',
          ),
        );
        if (mode === 'clear') {
          await run('bill', '1=s.json', '--xlsx', 'b.xlsx');
          const gaps = records(
            readWorkbook(readFileSync(join(dir, 'b.xlsx'))),
            'Gaps',
          );
          assert.ok(
            gaps.some((r) =>
              Object.values(r).some(
                (v) => String(v).includes('Ø200') && String(v).includes('3"'),
              ),
            ),
          );
          assert.match(
            JSON.stringify(
              JSON.parse(
                readAnswer(
                  readWorkbookValues(readFileSync(join(dir, 'b.xlsx')))
                    .properties,
                ) ?? '',
              ).lines,
            ),
            /Ø200/,
          );
        }
      }
  });

it('reports nearby captions on two existing sheets without moving the best fit', async () => {
  const { dir, run, read } = accuracyCli();
  for (const [pdf, given, other] of [
    [namedDrawing(), 'Ø160', '3"'],
    [oddDrawing(), 'Ø63', '4"'],
  ] as const) {
    writeFileSync(join(dir, 'p.pdf'), pdf);
    await run('summary', 'p.pdf', '--save', 'p.json');
    const rows = read('p.json').size_conflicts;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].given, given);
    assert.deepEqual(rows[0].own, [other]);
    assert.equal(rows[0].outcome, 'own');
  }
});
it('leaves a size claimed by a rotated tag off a nearby run', async () => {
  const o = [...conventions()][1];
  assert.ok(o);
  const s = tagSet(o, {
    series: 'V',
    numbers: [1, 2, 3],
    onBoth: [1, 2, 3],
    shared: [],
    sizes: true,
    nearRun: true,
  });
  const { dir, run, read } = accuracyCli();
  writeFileSync(join(dir, 's.pdf'), s.ceiling);
  await run('summary', 's.pdf', '--legend', s.legends[1], '--save', 's.json');
  const doc = read('s.json');
  assert.deepEqual(doc.tag_series[0].sizes, ['Ø110']);
  assert.equal(doc.runs[0].size, null);
});
it('refuses invalid sizing options before saving a partial summary', async () => {
  const o = [...conventions()][0];
  assert.ok(o);
  const { dir, run } = accuracyCli();
  writeFileSync(
    join(dir, 's.pdf'),
    conflictSheet(o, {
      branch: '3"',
      tie: false,
      bothOnOne: true,
      dropped: false,
    }).pdf,
  );
  for (const pair of [
    ['--size-same', 'bogus'],
    ['--size-margin', '2'],
  ]) {
    await assert.rejects(
      run('summary', 's.pdf', ...pair, '--save', 's.json'),
      /usage/,
    );
    assert.equal(existsSync(join(dir, 's.json')), false);
  }
});
