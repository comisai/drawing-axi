import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { readAnswer } from '../../src/commands/stamp.ts';
import { readWorkbookValues } from '../../src/output/xlsx-read.ts';
import { accuracyCli } from '../accuracy-cli.ts';
import { captionSheet, captions, conventions } from '../fixtures/accuracy.ts';
import { readWorkbook } from '../fixtures/xlsx.ts';
import { rowsOf } from '../helpers.ts';

const near = (n: number, m: number) =>
  assert.ok(Math.abs(n - m) < 0.025, `${n} m, expected ${m} m`);
for (const o of conventions())
  it(`sets aside only annotation ink ${JSON.stringify(o)}`, async () => {
    const { dir, run } = accuracyCli();
    const { pdf, legend, expect } = captionSheet(o, captions);
    writeFileSync(join(dir, 'a.pdf'), pdf);
    const args = ['summary', 'a.pdf', '--legend', legend];
    const shown = await run(...args, '--save', 'a.json', '--full');
    const saved = JSON.parse(readFileSync(join(dir, 'a.json'), 'utf8'));
    const aside = rowsOf(saved, 'set_aside');
    assert.deepEqual(shown.set_aside, aside);
    assert.deepEqual(aside.map((r) => r.kind).sort(), [
      'cloud',
      'drawn text',
      'frame',
    ]);
    near(saved.totals.set_aside, expect.setAsideM);
    near(saved.totals.assigned, expect.assignedM);
    assert.equal(saved.totals.unassigned, expect.unassignedM);
    assert.equal(saved.unassigned.length, 1);
    assert.equal(saved.unassigned[0].selector, '(no layer)@#ff8000');
    assert.equal(
      saved.totals.unassigned_share_pct,
      Math.round((100 * 12) / (12 + saved.totals.assigned)),
    );
    assert.ok(
      rowsOf(saved, 'checks').some(
        (r) =>
          r.result === 'look' &&
          String(r.detail).includes('#0040d9') &&
          String(r.detail).includes('0.85 m'),
      ),
    );
    await run('bill', '1=a.json', '--xlsx', 'a.xlsx');
    const file = readFileSync(join(dir, 'a.xlsx'));
    const answer = JSON.parse(
      readAnswer(readWorkbookValues(file).properties) ?? '',
    );
    assert.deepEqual(answer.must_ask, ['#ff8000']);
    near(answer.set_aside.total_m, expect.setAsideM);
    assert.equal(answer.set_aside.groups.length, 3);
    assert.equal(
      rowsOf(answer, 'lines').filter(
        (r) => r.kind === 'note' && /set aside/i.test(String(r.text)),
      ).length,
      1,
    );
    const cells = readWorkbook(file).sheets.get('Unassigned') ?? [];
    assert.deepEqual(
      cells
        .flatMap((r) => (String(r[10]).startsWith('set aside') ? [r[10]] : []))
        .sort(),
      ['set aside: cloud', 'set aside: drawn text', 'set aside: frame'],
    );
    assert.equal(
      cells.find((r) => String(r[2]).includes('all floors'))?.[3],
      12,
    );
    await run(...args, '--keep-drawn-text', '--save', 'old.json');
    const old = JSON.parse(readFileSync(join(dir, 'old.json'), 'utf8'));
    assert.equal(old.set_aside, undefined);
    assert.ok(old.totals.unassigned > 12);
  });

it('applies the whole-selector threshold to measured ink and respects caller overrides', async () => {
  const { dir, run, read } = accuracyCli();
  const o = [...conventions()][0];
  assert.ok(o);
  const { pdf, legend } = captionSheet(o, {
    ...captions,
    frame: false,
    viewport: false,
    cloud: false,
    crossingPipeM: 4,
  });
  writeFileSync(join(dir, 'a.pdf'), pdf);
  const args = ['summary', 'a.pdf', '--legend', legend, '--save', 'a.json'];
  await run(...args);
  assert.equal(read('a.json').totals.unassigned, 0);
  await run(...args, '--aside', 'share=100');
  assert.equal(read('a.json').totals.unassigned, 4);
  await run(...args, '--aside', 'share=100', '--aside', 'glyphs=5');
  near(read('a.json').totals.set_aside, (40 * 27 * 25.4) / 720);
});
