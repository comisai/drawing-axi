import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { accuracyCli } from '../accuracy-cli.ts';
import { carrySheet, conventions } from '../fixtures/accuracy.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
import { rowsOf } from '../helpers.ts';

const legsM = [6, 4, 8, 3, 5];
for (const o of conventions())
  it(`carries only a written slope ${JSON.stringify(o)}`, async () => {
    const { dir, run, read } = accuracyCli();
    for (const bendGapPt of [5, 2]) {
      const wide = bendGapPt === 5;
      const s = carrySheet(o, {
        legsM,
        bendGapPt,
        slopeForm:
          o.seed === 513 ? 'i=' : o.lang === 'he' ? 'mirrored' : 'dash',
        branch: wide,
        chamber: wide,
        pressure: wide,
      });
      writeFileSync(join(dir, 's.pdf'), s.pdf);
      const args = [
        'measure',
        's.pdf',
        '--exclude',
        s.legend,
        '--group',
        'G=(no layer)@#0040d9',
        ...(wide ? ['--group', 'W=(no layer)@#ce0033'] : []),
        '--save',
        'm.json',
      ];
      await run(...args);
      const m = read('m.json');
      const sizes = rowsOf(m, 'sizes');
      const main = sizes.find((r) => r.size === s.expect.main.size);
      assert.equal(main?.length_m, 26, JSON.stringify(m.runs));
      assert.equal(main?.labelled_m, 6);
      assert.equal(main?.along_m, wide ? 20 : undefined);
      assert.equal(
        rowsOf(m, 'runs').filter(
          (r) =>
            r.basis === (wide ? 'along' : 'neighbour') &&
            r.size === s.expect.main.size &&
            (!wide || r.label === s.label),
        ).length,
        4,
      );
      if (!wide) continue;
      assert.equal(sizes.find((r) => r.size === 'Ø125')?.length_m, 3);
      assert.equal(sizes.find((r) => r.size === '3"')?.length_m, 6);
      assert.equal(
        sizes.find((r) => r.group === 'W' && r.size === 'unsized')?.length_m,
        20,
      );
      await run(...args, '--why-unsized');
      const why = rowsOf(read('m.json'), 'unsized_why');
      assert.equal(why.length, 5);
      assert.equal(
        why.find((r) => r.group === 'G')?.reason,
        'stopped at a chamber',
      );
      const sizesText = await run('labels', 's.pdf', '--sizes');
      assert.equal(
        rowsOf(sizesText, 'sizes').find((r) => r.size === s.expect.main.size)
          ?.slope,
        '2%',
      );
      await run('summary', 's.pdf', '--legend', s.legend, '--save', 's.json');
      await run('bill', '1=s.json', '--xlsx', 'b.xlsx');
      const b = records(
        readWorkbook(readFileSync(join(dir, 'b.xlsx'))),
        'Bill',
      );
      assert.ok(
        b.some((r) =>
          String(r.remarks).includes('by label 6 m, along the run 20 m'),
        ),
        JSON.stringify(b).slice(0, 500),
      );
    }
  });
for (const codedBranch of [true, false])
  for (const gap of [2, 5])
    it(`keeps a ${gap} pt bend on the main when a differently sized branch ends on it (coded ${codedBranch})`, async () => {
      const o = [...conventions()][0];
      assert.ok(o);
      const s = carrySheet(o, {
        legsM,
        bendGapPt: gap,
        codedBranch,
        branch: true,
        chamber: false,
        pressure: false,
        slopeForm: 'dash',
      });
      const { dir, run, read } = accuracyCli();
      writeFileSync(join(dir, 's.pdf'), s.pdf);
      await run(
        'measure',
        's.pdf',
        '--exclude',
        s.legend,
        '--group',
        'G=(no layer)@#0040d9',
        '--save',
        'm.json',
      );
      const sizes = rowsOf(read('m.json'), 'sizes');
      assert.equal(sizes.find((r) => r.size === 'Ø200')?.length_m, 26);
      assert.equal(sizes.find((r) => r.size === 'Ø125')?.length_m, 3);
    });
