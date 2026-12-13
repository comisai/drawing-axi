import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { KEY, keySheet } from '../fixtures/key.ts';
import { KINDS, kindsDrawing } from '../fixtures/kinds.ts';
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
  return { read, write, json, ok, run };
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
