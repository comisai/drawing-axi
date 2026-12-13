import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { KEY, keySheet } from '../fixtures/key.ts';
import {
  compositeKinds,
  KINDS,
  kindsDrawing,
  shapedKinds,
} from '../fixtures/kinds.ts';
import { wordedSheet } from '../fixtures/label-filing.ts';
import { LINK_BOX, linkSheet } from '../fixtures/open-link.ts';
import { HEAD_KEY, headKeySheet } from '../fixtures/placed-zero.ts';
import { roomPlan } from '../fixtures/plan.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

function setup() {
  const dir = tempDir();
  const write = (file: string, content: string | Buffer) =>
    writeFileSync(join(dir, file), content);
  const json = (file: string) =>
    JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const read = (file: string) => readFileSync(join(dir, file));
  const run = (...args: string[]) => runBinary(args, dir);
  const ok = async (...args: string[]) => {
    const result = await run(...args);
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.stderr, '');
    return body(result.stdout);
  };
  return { dir, read, write, json, ok, run };
}

it('reuses summary options, appends exclusions and systems and overrides scalars', async () => {
  const { ok, run, write, json } = setup();
  write('p.pdf', roomPlan(2, 3, 20));
  const original = ['--exclude', '1,1,5,5', '--system', 'One=P-PIPE-0'];
  const extra = [
    '--exclude',
    '6,6,9,9',
    '--system',
    'Two=P-PIPE-1',
    '--scale',
    '1:90',
  ];
  await ok(
    'summary',
    'p.pdf',
    ...original,
    '--remember',
    '--part-mm',
    '30',
    '--scale',
    '1:100',
    '--save',
    'one.json',
  );
  await ok(
    'summary',
    'p.pdf',
    '--again',
    'one.json',
    ...extra,
    '--save',
    'two.json',
  );
  await ok(
    'summary',
    'p.pdf',
    ...original,
    ...extra,
    '--part-mm',
    '30',
    '--remember',
    '--save',
    'cold.json',
  );
  assert.deepEqual(json('two.json'), json('cold.json'));
  await ok('summary', 'p.pdf', ...original, '--save', 'old.json');
  await ok(
    'summary',
    'p.pdf',
    '--again',
    'old.json',
    ...extra,
    '--save',
    'legacy.json',
  );
  assert.deepEqual(
    json('legacy.json').named_systems,
    json('two.json').named_systems,
  );
  assert.deepEqual(json('legacy.json').excluded, json('two.json').excluded);
  const edited = json('one.json');
  edited.file = 'other.pdf';
  write('edited.json', JSON.stringify(edited));
  assert.equal(
    (await run('summary', 'p.pdf', '--again', 'edited.json')).code,
    1,
  );
  edited.replay.flags.out = 'hidden.svg';
  write('unsafe.json', JSON.stringify(seal(edited)));
  assert.equal(
    (await run('summary', 'p.pdf', '--again', 'unsafe.json')).code,
    1,
  );
});

it('lists all kinds, batches misses, reads UTF-8 reasons and reuses a saved bill', async () => {
  const { ok, run, write, read, json } = setup();
  const kinds = Array.from({ length: 14 }, (_, i) => `Fixture ${i + 1}`);
  kinds.push('ארון');
  write(
    's.json',
    JSON.stringify(
      seal({
        file: 'p.pdf',
        page: 1,
        rooms: [],
        room_names: [],
        checks: [],
        systems: [],
        unassigned: [],
        legend: [],
      }),
    ),
  );
  write(
    'l.json',
    JSON.stringify({
      file: 'p.pdf',
      page: 1,
      labels: kinds.map((text) => ({ text, count: 3, at: '100,100' })),
    }),
  );
  const args = ['bill', 'F=s.json', '--labels', 'l.json'];
  const result = await ok(
    ...args,
    '--xlsx',
    'all.xlsx',
    '--save',
    'bill.json',
    '--full',
  );
  const detail = String(
    rowsOf(result, 'checks').find((r) => r.check === 'label kinds')?.detail,
  );
  const coverage = records(readWorkbook(read('all.xlsx')), 'Coverage');
  for (const text of kinds) {
    assert.ok(detail.includes(text), detail);
    assert.ok(String(coverage[0]?.not_filed).includes(text));
  }
  assert.equal(json('bill.json').not_filed.length, kinds.length);
  const missing = await run(
    'bill',
    'F=s.json',
    '--again',
    'bill.json',
    '--xlsx',
    'oops.xlsx',
  );
  assert.equal(missing.code, 2);
  assert.match(String(body(missing.stdout).message), /--labels/);
  const brief = await ok(...args, '--xlsx', 'brief.xlsx');
  assert.match(
    String(
      rowsOf(brief, 'checks').find((r) => r.check === 'label kinds')?.detail,
    ),
    /--full/,
  );
  write('bad.txt', 'Missing=note\nFixture 1=note\nMissing again=note\n');
  const bad = await run(
    ...args,
    '--xlsx',
    'bad.xlsx',
    '--not-quantity-file',
    'bad.txt',
  );
  assert.equal(bad.code, 2);
  assert.match(String(body(bad.stdout).message), /1, 3/);
  write('bad.txt', 'Missing=note\n'.repeat(300));
  const many = await run(
    ...args,
    '--xlsx',
    'bad.xlsx',
    '--not-quantity-file',
    'bad.txt',
    '--full',
  );
  assert.equal(many.code, 2);
  assert.deepEqual(
    body(many.stdout).missing_entries,
    Array.from({ length: 300 }, (_, i) => i + 1),
  );
  write('bad.txt', Buffer.from([255, 61, 65]));
  assert.equal(
    (await run(...args, '--xlsx', 'bad.xlsx', '--not-quantity-file', 'bad.txt'))
      .code,
    2,
  );
  write('kinds.txt', '\ufeffFixture 1=existing\r\nארון=הערה\r\n');
  await ok(
    ...args,
    '--not-quantity',
    'Fixture 2=existing',
    '--not-quantity-file',
    'kinds.txt',
    '--xlsx',
    'some.xlsx',
    '--save',
    'some.json',
  );
  assert.equal(json('some.json').not_filed.length, kinds.length - 3);
  write('kinds.txt', 'Fixture 1=updated');
  await ok(
    ...args,
    '--again',
    'some.json',
    '--not-quantity-file',
    'kinds.txt',
    '--xlsx',
    'updated.xlsx',
    '--save',
    'updated.json',
  );
  const decisions = json('updated.json');
  assert.deepEqual(
    decisions.replay.flags['not-quantity'].filter((v: string) =>
      v.startsWith('Fixture 1='),
    ),
    ['Fixture 1=updated'],
  );
  assert.equal(decisions.answer.not_quantity.length, 3);
  await ok(
    ...args,
    '--again',
    'some.json',
    '--not-quantity',
    'Fixture 3=note',
    '--xlsx',
    'more.xlsx',
    '--save',
    'more.json',
  );
  assert.equal(json('more.json').not_filed.length, kinds.length - 4);
  assert.equal(
    (await run('bill', 'F=s.json', '--again', 'l.json', '--xlsx', 'bad.xlsx'))
      .code,
    1,
  );
});

it('checks rooms left out and zero placements against the floors in the bill', async () => {
  const { write, ok } = setup();
  write('rooms.pdf', roomPlan(2, 3, 16));
  write('zero.pdf', headKeySheet({ lang: 'he' }));
  for (const file of ['rooms', 'zero'])
    await ok('summary', `${file}.pdf`, '--save', `${file}.json`);
  const result = await ok(
    'bill',
    'One=rooms.json',
    'Two=zero.json',
    '--no-rooms',
    '--preflight',
    '--xlsx',
    'x.xlsx',
    '--full',
  );
  const checks = rowsOf(result, 'checks');
  assert.equal(checks.find((c) => c.check === 'rooms')?.result, 'fail');
  const zero = checks.find((c) => c.check === 'zero placements');
  assert.equal(zero?.result, 'look');
  assert.ok(String(zero?.detail).includes(HEAD_KEY.he.red));
  assert.ok(String(zero?.detail).includes('Two'));
});

it('prices a sealed symbol count by key caption without counting samples or excluded marks', async () => {
  const { ok, write, json, run, read } = setup();
  write('p.pdf', keySheet('right'));
  await ok(
    'symbols',
    'p.pdf',
    '--by',
    'style',
    '--key',
    KEY.box,
    '--for-bill',
    '--save',
    'symbols.json',
  );
  await ok('summary', 'p.pdf', '--save', 's.json');
  const args = ['bill', 'F=s.json', '--counts', 'F=symbols.json'];
  await ok(...args, '--xlsx', 'b.xlsx');
  const items = records(readWorkbook(read('b.xlsx')), 'Bill');
  for (const [i, count] of [5, 3, 0].entries()) {
    const row = items.find((r) => r.description === KEY.captions[i]);
    assert.equal(row?.quantity, count, JSON.stringify(items));
  }
  await ok(
    'summary',
    'p.pdf',
    '--exclude',
    '180,360,207,388',
    '--save',
    'cut.json',
  );
  await ok(
    'bill',
    'F=cut.json',
    '--counts',
    'F=symbols.json',
    '--xlsx',
    'cut.xlsx',
  );
  const cut = records(readWorkbook(read('cut.xlsx')), 'Bill');
  assert.equal(cut.find((r) => r.description === KEY.captions[0])?.quantity, 4);
  assert.doesNotMatch(
    String(items.find((r) => r.description === KEY.captions[2])?.remarks),
    /no label|Gaps/,
  );
  write(
    'labels.json',
    JSON.stringify({
      file: 'p.pdf',
      page: 1,
      labels: [{ text: KEY.captions[1], count: 3, at: '100,100' }],
    }),
  );
  await ok(
    ...args,
    '--labels',
    'labels.json',
    '--save',
    'priced.json',
    '--xlsx',
    'priced.xlsx',
  );
  assert.deepEqual(json('priced.json').not_filed, []);
  const copy = json('symbols.json');
  copy.symbols = [];
  write('symbols.json', JSON.stringify(copy));
  assert.equal((await run(...args, '--xlsx', 'changed.xlsx')).code, 1);
});

it('counts combined marks once without a key, alongside labels on the same page', async () => {
  const { ok, write, json, read, run } = setup();
  write('p.pdf', kindsDrawing());
  await ok('summary', 'p.pdf', '--scale', '1:100', '--save', 's.json');
  await ok(
    'symbols',
    'p.pdf',
    '--by',
    'style',
    '--exclude',
    KINDS.key,
    '--for-bill',
    '--save',
    'marks.json',
  );
  const counts = json('marks.json').bill_counts;
  assert.deepEqual(
    counts.map((c: { places: unknown[] }) => c.places.length),
    [KINDS.ringed, KINDS.rayed, KINDS.squares],
  );
  write(
    'labels.json',
    JSON.stringify(
      seal({
        file: 'p.pdf',
        page: 1,
        counts: [{ text: 'Test', places: [[100, 100]] }],
      }),
    ),
  );
  const args = ['bill', 'F=s.json', '--counts', 'F=marks.json'];
  const bill = await ok(
    ...args,
    '--counts',
    'F=labels.json',
    '--xlsx',
    'b.xlsx',
    '--full',
  );
  assert.equal(
    rowsOf(bill, 'checks').find((r) => r.check === 'counted items')?.result,
    'pass',
  );
  const items = records(readWorkbook(read('b.xlsx')), 'Bill');
  assert.deepEqual(
    items
      .filter((r) => r.basis === 'symbols')
      .map((r) => r.quantity)
      .sort((a, b) => Number(a) - Number(b)),
    [6, 8, 10],
  );
  assert.equal(
    (await run(...args, '--counts', 'F=marks.json', '--xlsx', 'duplicate.xlsx'))
      .code,
    2,
  );
});

it('bills one combined mark once and distinguishes samples with a shared part', async () => {
  const { ok, write, json } = setup();
  write('p.pdf', kindsDrawing());
  const args = ['symbols', 'p.pdf', '--by', 'style', '--for-bill'];
  await ok(...args, '--key', KINDS.key, '--save', 'key.json');
  const keyed = json('key.json');
  assert.deepEqual(
    keyed.bill_counts.map((c: { text: string; places: unknown[] }) => [
      c.text,
      c.places.length,
    ]),
    KINDS.captions.map((text, i) => [
      text,
      [KINDS.ringed, KINDS.rayed, KINDS.squares][i],
    ]),
  );
  await ok(...args, '--region', '100,230,140,270', '--save', 'one.json');
  assert.deepEqual(
    json('one.json').bill_counts.map(
      (c: { places: unknown[] }) => c.places.length,
    ),
    [1],
  );
});

it('keeps open links separate from exclusions in ordinary summary saves', async () => {
  const { ok, write, json } = setup();
  write('p.pdf', linkSheet('a', 'code'));
  const open = ['--open', `link=${LINK_BOX}`];
  await ok('summary', 'p.pdf', ...open, '--save', 'first.json');
  for (const extra of [[], open]) {
    await ok(
      'summary',
      'p.pdf',
      '--again',
      'first.json',
      ...extra,
      '--save',
      'next.json',
    );
    assert.deepEqual(json('next.json').open, json('first.json').open);
    assert.equal(json('next.json').open[0].length_m, 7);
    assert.deepEqual(json('next.json').excluded, json('first.json').excluded);
  }
});

it('never transfers owner confirmation when an assignment changes', async () => {
  const { ok, run, write, json } = setup();
  write('p.pdf', wordedSheet('latin', { oneRun: true }));
  await ok('summary', 'p.pdf', '--save', 's.json');
  const args = ['bill', 'F=s.json'];
  await ok(
    ...args,
    '--assign',
    '#22aa22=Cold extension',
    '--confirm',
    'Cold extension',
    '--save',
    'b.json',
    '--xlsx',
    'b.xlsx',
  );
  assert.equal(json('b.json').replay.flags.confirm, undefined);
  const change = ['--assign', '#22aa22=Fire line'];
  const fresh = await run(...args, ...change, '--xlsx', 'new.xlsx');
  const again = await run(
    ...args,
    ...change,
    '--again',
    'b.json',
    '--xlsx',
    'new.xlsx',
    '--force',
  );
  assert.equal(again.code, fresh.code);
  assert.equal(again.code, 2);
  assert.match(String(body(again.stdout).message), /--confirm/);
  assert.equal(body(again.stdout).message, body(fresh.stdout).message);
});

it('keeps groups containing equals signs distinct and rejects aliasing output paths', async () => {
  const { dir, ok, run, write, json } = setup();
  write(
    's.json',
    JSON.stringify(
      seal({
        file: 'p.pdf',
        page: 1,
        rooms: [],
        checks: [],
        systems: [],
        unassigned: [],
        legend: [],
      }),
    ),
  );
  write(
    'r.csv',
    'floor,description,unit,quantity,basis\nF,Link=A,m,5,vertical\nF,Link=B,m,3,vertical',
  );
  const args = ['bill', 'F=s.json', '--rows', 'r.csv'];
  await ok(
    ...args,
    '--outside',
    'Link=A=existing',
    '--save',
    'b.json',
    '--xlsx',
    'b.xlsx',
  );
  const doc = await ok(
    ...args,
    '--again',
    'b.json',
    '--outside',
    'Link=B=existing',
    '--xlsx',
    'both.xlsx',
    '--save',
    'both.json',
  );
  assert.equal(doc.outside_total_m, 8);
  assert.equal(json('both.json').floors[0].length_m, 0);
  const bad = await run(
    ...args,
    '--xlsx',
    'alias.xlsx',
    '--save',
    `${dir}/./alias.xlsx`,
  );
  assert.equal(bad.code, 2);
});

it('uses complete composite kinds for keyed and unkeyed pricing', async () => {
  const { ok, write, read } = setup();
  for (const split of [false, true]) {
    write('p.pdf', compositeKinds(split));
    await ok('summary', 'p.pdf', '--scale', '1:100', '--save', 's.json');
    await ok(
      'symbols',
      'p.pdf',
      '--by',
      'style',
      ...(split ? ['--exclude', KINDS.key] : ['--key', KINDS.key]),
      '--for-bill',
      '--save',
      'm.json',
    );
    write('owner.json', JSON.stringify({ words: { symbols: 'measured' } }));
    const doc = await ok(
      'bill',
      'F=s.json',
      '--counts',
      'F=m.json',
      '--owner-labels',
      'owner.json',
      '--xlsx',
      'b.xlsx',
      '--force',
      '--full',
    );
    const items = records(readWorkbook(read('b.xlsx')), 'Bill').filter(
      (r) => r.basis === 'measured',
    );
    if (split)
      assert.deepEqual(
        items.map((r) => r.quantity),
        [2, 2],
      );
    else
      assert.deepEqual(
        ['Ring', 'Disc', 'Combined'].map(
          (t) => items.find((r) => r.description === t)?.quantity,
        ),
        [0, 0, 3],
      );
    assert.equal(
      rowsOf(doc, 'checks').find((c) => c.check === 'bill total')?.result,
      'pass',
    );
  }
});

it('prefers a matching shape for equal-size keyed composites', async () => {
  const { write, ok, json } = setup();
  write('p.pdf', shapedKinds());
  await ok(
    'symbols',
    'p.pdf',
    '--by',
    'style',
    '--key',
    KINDS.key,
    '--for-bill',
    '--save',
    'k.json',
  );
  assert.deepEqual(
    json('k.json').bill_counts.map(
      (c: { places: unknown[] }) => c.places.length,
    ),
    [2, 3],
  );
});

it('keeps a saved outside reason separate from new group names', async () => {
  const { write, ok } = setup();
  write(
    's.json',
    JSON.stringify(
      seal({
        file: 'p.pdf',
        page: 1,
        rooms: [],
        checks: [],
        systems: [],
        unassigned: [],
        legend: [],
      }),
    ),
  );
  const csv = 'floor,description,unit,quantity,basis\nF,Link,m,5,vertical';
  const args = ['bill', 'F=s.json', '--rows', 'r.csv'];
  write('r.csv', csv);
  await ok(
    ...args,
    '--outside',
    'Link=A=existing',
    '--save',
    'b.json',
    '--xlsx',
    'b.xlsx',
  );
  write('r.csv', `${csv}\nF,Link=A,m,3,vertical`);
  const result = await ok(
    ...args,
    '--again',
    'b.json',
    '--outside',
    'Link=revised',
    '--xlsx',
    'new.xlsx',
  );
  assert.equal(result.outside_total_m, 5);
  assert.equal(result.set_total_m, 3);
});
