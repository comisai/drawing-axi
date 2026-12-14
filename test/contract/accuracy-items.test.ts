import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { readAnswer } from '../../src/commands/stamp.ts';
import { readWorkbookValues } from '../../src/output/xlsx-read.ts';
import { accuracyCli } from '../accuracy-cli.ts';
import {
  cappedBar,
  channelSheet,
  channels,
  conventions,
  framedViews,
  registeredItems,
} from '../fixtures/accuracy.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
import { rowsOf } from '../helpers.ts';

const selector = '(no layer)@#0040d9';
for (const o of conventions())
  it(`counts capped lengths apart from runs ${JSON.stringify(o)}`, async () => {
    const { dir, run, read } = accuracyCli();
    for (const mode of ['sample', 'code', 'unnamed', 'given']) {
      const sample = mode === 'sample',
        code = mode === 'code';
      const pieces =
        o.seed === 513
          ? channels.pieces.map((p) => ({ ...p, angle: 30 }))
          : channels.pieces;
      const s = channelSheet(o, {
        ...channels,
        pieces,
        sample,
        code,
        catalogue: code || sample,
        leader: o.seed === 513,
        contrast: mode !== 'unnamed',
      });
      writeFileSync(join(dir, 's.pdf'), s.pdf);
      const args = [
        'summary',
        's.pdf',
        ...(mode === 'unnamed' ? [] : ['--system', 'R=(no layer)@#ce0033']),
        ...(sample ? ['--key', s.key] : []),
        ...(mode === 'given' ? ['--item', `${selector}=Given`] : []),
        '--save',
        's.json',
      ];
      await run(...args);
      const doc = read('s.json');
      const item =
        mode === 'unnamed' ? doc.framed_unnamed?.[0] : doc.items?.[0];
      assert.equal(
        item?.count,
        s.expect.count,
        JSON.stringify([doc.items, doc.framed_unnamed]),
      );
      assert.equal(item.selector, selector);
      assert.equal(item.inner, 'bars');
      assert.equal(item.length_m, s.expect.lengthM);
      assert.equal(item.width_m, 0.15);
      assert.ok(
        !doc.unassigned?.some(
          (r: { selector: string }) => r.selector === selector,
        ),
      );
      assert.ok(
        doc.checks.some(
          (r: { check: string; result: string }) =>
            r.check === 'framed items' &&
            r.result === (mode === 'unnamed' ? 'look' : 'pass'),
        ),
      );
      if (mode !== 'unnamed') {
        assert.equal(doc.items.length, 1);
        assert.equal(item.basis, mode);
        assert.equal(item.caption, mode === 'given' ? 'Given' : s.caption);
        if (mode !== 'given') assert.equal(item.section, s.section);
        assert.ok(
          doc.systems.some((r: { length_m: number }) => r.length_m === 5),
        );
        assert.ok(
          doc.checks.some((r: { check: string }) =>
            r.check.includes('two edges'),
          ),
        );
      }
      if (sample || mode === 'unnamed') {
        writeFileSync(
          join(dir, 'words.json'),
          JSON.stringify({ colours: { blue: 'ocean' } }),
        );
        await run(
          'bill',
          '1=s.json',
          '--xlsx',
          'b.xlsx',
          '--owner-labels',
          'words.json',
          '--force',
        );
        const file = readFileSync(join(dir, 'b.xlsx'));
        const answer = JSON.parse(
          readAnswer(readWorkbookValues(file).properties) ?? '',
        );
        if (sample) {
          const bill = records(readWorkbook(file), 'Bill');
          assert.equal(
            bill.find((r) => r.basis === 'measured items')?.quantity,
            10.5,
          );
          assert.equal(
            bill.find((r) => r.basis === 'counted items')?.quantity,
            3,
          );
        } else {
          assert.equal(answer.ask_selectors.length, 1);
          const ask = answer.ask_selectors[0];
          assert.ok(!('from' in ask));
          assert.match(ask.owner_label, /ocean/);
          assert.equal(answer.lines[ask.answer_row - 1].kind, 'ask');
        }
      }
    }
  });
it('allows small corner gaps, empty outlines and crosshatching', async () => {
  const { dir, run, read } = accuracyCli();
  const o = [...conventions()][0];
  assert.ok(o);
  for (const inner of ['none', 'hatch'] as const) {
    const s = channelSheet(o, {
      ...channels,
      inner,
      cornerGap: 0.8,
      contrast: false,
    });
    writeFileSync(join(dir, 's.pdf'), s.pdf);
    await run('summary', 's.pdf', '--key', s.key, '--save', 's.json');
    const r = read('s.json').items?.[0];
    assert.equal(r?.inner, inner);
    assert.equal(r.count, 3);
  }
});
it('keeps capped lengths out of pipe formulas on repeated floors', async () => {
  const { dir, run, read } = accuracyCli();
  const o = [...conventions()][0];
  assert.ok(o);
  const s = channelSheet(o, channels);
  writeFileSync(join(dir, 's.pdf'), s.pdf);
  await run(
    'summary',
    's.pdf',
    '--legend',
    s.key,
    '--system',
    'R=(no layer)@#ce0033',
    '--save',
    's.json',
  );
  const doc = read('s.json');
  assert.equal(doc.items?.[0]?.basis, 'sample');
  assert.equal(doc.items[0].count, 3);
  assert.equal(doc.totals.assigned, 5);
  await run('bill', '2-3=s.json', '--xlsx', 'b.xlsx');
  const book = readWorkbook(readFileSync(join(dir, 'b.xlsx')));
  const rows = records(book, 'Bill');
  assert.equal(rows.at(-1)?.quantity, 5);
  assert.ok(
    [...(book.formulas.get('Bill')?.values() ?? [])].some((f) =>
      f.includes('<>measured items'),
    ),
  );
  const summary = book.sheets.get('Summary');
  assert.equal(summary?.at(-1)?.[3], 10);
  assert.ok(summary?.some((r) => r[3] === 21));
  await run('bill', '--check', 'b.xlsx');
});
it('measures each frame at the scale of its own plan', async () => {
  const { dir, run, read } = accuracyCli();
  writeFileSync(join(dir, 's.pdf'), framedViews());
  await run(
    'summary',
    's.pdf',
    '--item',
    `${selector}=Listed`,
    '--save',
    's.json',
  );
  const doc = read('s.json');
  assert.equal(
    doc.items?.[0]?.length_m,
    6,
    JSON.stringify([doc.views, doc.items]),
  );
  assert.equal(doc.items[0].count, 3);
  assert.equal(
    doc.set_aside?.[0]?.length_m,
    0.6,
    JSON.stringify(doc.set_aside),
  );
});
it('reads the scale from the original page before filtering capped frames', async () => {
  const { dir, run, read } = accuracyCli();
  writeFileSync(join(dir, 's.pdf'), cappedBar());
  await run(
    'summary',
    's.pdf',
    '--item',
    'TITLE@#000000=Listed',
    '--save',
    's.json',
  );
  const doc = read('s.json');
  assert.equal(doc.scale.basis, 'bar');
  assert.equal(
    doc.systems.find((r: { selector: string }) => r.selector.includes('SEWER'))
      ?.length_m,
    43,
    JSON.stringify(doc.systems),
  );
  assert.equal(doc.items, undefined);
});
it('nets placed frames once without deducting them from ordinary runs', async () => {
  const { dir, run, read } = accuracyCli();
  for (const file of ['a', 'b']) {
    writeFileSync(join(dir, `${file}.pdf`), registeredItems());
    await run(
      'summary',
      `${file}.pdf`,
      '--item',
      `${selector}=Listed`,
      '--system',
      `R=${selector}`,
      '--save',
      `${file}.json`,
    );
    assert.equal(read(`${file}.json`).totals.assigned, 10);
  }
  await run(
    'overlap',
    'a.pdf',
    'b.pdf',
    '--group',
    `R=${selector}`,
    '--save',
    'o.json',
  );
  const o = read('o.json');
  assert.equal(o.details[0].placed, true);
  await run(
    'bill',
    '1=a.json',
    '1=b.json',
    '--overlap',
    'o.json',
    '--xlsx',
    'b.xlsx',
  );
  const bill = records(readWorkbook(readFileSync(join(dir, 'b.xlsx'))), 'Bill');
  assert.equal(bill.at(-1)?.quantity, 10);
  assert.equal(bill.find((r) => r.basis === 'measured items')?.quantity, 5);
  assert.equal(bill.find((r) => r.basis === 'counted items')?.quantity, 1);
  assert.equal(o.details[0].shared_m, 10);
  await run(
    'overlap',
    'a.pdf',
    'b.pdf',
    '--group',
    `R=${selector}`,
    '--no-items',
    '--save',
    'original.json',
  );
  assert.equal(read('original.json').details[0].shared_m, 15);
});
it('keeps single plan callouts and asks separately about distinct widths', async () => {
  const { dir, run, read } = accuracyCli();
  writeFileSync(join(dir, 's.pdf'), registeredItems(false, true));
  await run(
    'summary',
    's.pdf',
    '--item',
    `${selector}=Listed`,
    '--save',
    's.json',
  );
  assert.equal(read('s.json').items?.[0]?.length_m, 5);
  writeFileSync(join(dir, 's.pdf'), registeredItems(true));
  await run(
    'summary',
    's.pdf',
    '--system',
    `R=${selector}`,
    '--save',
    's.json',
  );
  assert.equal(read('s.json').framed_unnamed.length, 2);
  await run('bill', '1=s.json', '--xlsx', 'b.xlsx');
  const answer = JSON.parse(
    readAnswer(
      readWorkbookValues(readFileSync(join(dir, 'b.xlsx'))).properties,
    ) ?? '',
  );
  assert.equal(answer.ask_selectors.length, 2);
  for (const row of rowsOf(answer, 'ask_selectors')) {
    assert.ok(!('from' in row));
    assert.equal(row.owner_label, null);
  }
  assert.equal(new Set(answer.must_ask).size, 2);
  writeFileSync(
    join(dir, 'words.json'),
    JSON.stringify({
      colours: { blue: 'Level 3 m' },
      words: { 'framed pieces': 'capped lengths' },
    }),
  );
  const local = await run(
    'bill',
    '1=s.json',
    '--xlsx',
    'local.xlsx',
    '--units',
    'ft',
    '--owner-labels',
    'words.json',
    '--lang',
    'he',
  );
  const stamp = readAnswer(
    readWorkbookValues(readFileSync(join(dir, 'local.xlsx'))).properties,
  );
  assert.ok(stamp?.includes('capped lengths'));
  assert.ok(
    rowsOf(local, 'answer').some((r) => /Level 3 m.*ft/.test(String(r.text))),
  );
});
