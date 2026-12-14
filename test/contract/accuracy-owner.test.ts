import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { readAnswer } from '../../src/commands/stamp.ts';
import { readWorkbookValues } from '../../src/output/xlsx-read.ts';
import { accuracyCli } from '../accuracy-cli.ts';
import {
  conventions,
  filedColours,
  filedColoursSheet,
} from '../fixtures/accuracy.ts';
import { rowsOf } from '../helpers.ts';

for (const o of conventions())
  it(`links filed and noted selectors without changing the asks ${JSON.stringify(o)}`, async () => {
    const { dir, run, read } = accuracyCli();
    const { pdf, legend, words, expect } = filedColoursSheet(o, filedColours);
    const put = (file: string, data: unknown) =>
      writeFileSync(join(dir, file), JSON.stringify(data));
    writeFileSync(join(dir, 'a.pdf'), pdf);
    await run('summary', 'a.pdf', '--legend', legend, '--save', 'a.json');
    const doc = read('a.json');
    // Model an older summary that left a legend colour open and kept
    // resemblance evidence separately. Bill uses the sealed record.
    const [system] = doc.systems;
    const selector = '(no layer)@#0040d9';
    system.length_m -= 3;
    doc.sizes[0].length_m -= 3;
    doc.totals.assigned -= 3;
    doc.totals.unassigned += 3;
    doc.unassigned.push({ selector, length_m: 3 });
    put('input.json', seal(doc));
    const colours =
      o.lang === 'he'
        ? { blue: words.cold, cyan: words.hot, magenta: words.legend[2] }
        : { blue: 'bleu', cyan: 'turquoise', magenta: 'rose' };
    put('owner.json', { colours });
    const args = [
      'bill',
      '1=input.json',
      '--lang',
      o.lang,
      '--assign',
      `#0050df=${system.system}`,
      '--labelled-share',
      '90',
      '--xlsx',
    ];
    const answer = (name: string) =>
      JSON.parse(
        readAnswer(
          readWorkbookValues(readFileSync(join(dir, name))).properties,
        ) ?? '',
      );
    await run(...args, 'plain.xlsx');
    if (o.seed === 17 && o.lang === 'en' && o.units === 'metric' && !o.rotate) {
      const old = (file: string) =>
        readFileSync(
          new URL(`../fixtures/identity/0.4.2/${file}.xlsx`, import.meta.url),
        );
      assert.deepEqual(readFileSync(join(dir, 'plain.xlsx')), old('plain'));
      writeFileSync(join(dir, 'old.xlsx'), old('owner'));
      const stamped = await run(
        'bill',
        '--check',
        'old.xlsx',
        '--owner-labels',
        'owner.json',
      );
      assert.equal(rowsOf(stamped, 'ask_selectors').length, 1);
    }
    const plain = answer('plain.xlsx');
    assert.deepEqual(plain.must_ask, ['#ff00ff']);
    assert.equal(plain.ask_selectors.length, 1);
    await run(...args, 'owner.xlsx', '--owner-labels', 'owner.json');
    const labeled = answer('owner.xlsx');
    assert.deepEqual(labeled.must_ask, plain.must_ask);
    const selectors = rowsOf(labeled, 'ask_selectors');
    assert.equal(selectors.length, expect.rows);
    for (const key of ['legend_filed', 'resembled', 'unassigned_labelled']) {
      const code = labeled[key][0].code;
      const row = selectors.find((s) => s.code === code);
      assert.ok(row);
      const line = labeled.lines[Number(row.answer_row) - 1];
      assert.equal(line.kind, 'note');
      assert.equal(line.code, code);
      assert.ok(line.text.includes(row.owner_label));
      assert.ok(!line.text.includes(code));
      assert.equal(row.selector, `(no layer)@${code}`);
    }
    const check = await run('bill', '--check', 'owner.xlsx');
    assert.deepEqual(check.ask_selectors, selectors);
    const legacy = await run(
      'bill',
      '--check',
      'plain.xlsx',
      '--owner-labels',
      'owner.json',
    );
    assert.equal(rowsOf(legacy, 'ask_selectors').length, 1);
  });
