// `labels --count` and `bill --counts` from outside: labels of an exact text
// counted once a place, sized by the tag frame round them, saved sealed, and
// priced per floor in the bill: two sheets of one floor netted by position
// through their overlap, the legend's samples left out, a typical floor
// counted per storey, and a text no label reads given a 0 row and a gap.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { countText } from '../../src/commands/labels.ts';
import {
  DETAIL_ONLY_ON_FLOOR,
  detailSheet,
  FIT,
  floorSheet,
  LABEL_COUNTS,
} from '../fixtures/label-counts.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
import { body, type Ran, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  assert.equal(r.stderr, '', args.join(' '));
  return body(r.stdout);
};
const saved = (file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(dir, file), 'utf8'));
const write = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));
const sheetRows = (file: string, sheet: string) =>
  records(readWorkbook(readFileSync(join(dir, file))), sheet);

/** A made-up summary of a sheet with no pipe, sealed as summary saves one. */
const summary = (file: string, legendBox: number[] | null) => ({
  file,
  page: 1,
  scale: { ratio: 100, pt_per_m: 28.35, basis: 'bar', text: '1:100' },
  legend_box: legendBox,
  legend: [],
  totals: { assigned: 0, unassigned: 0, unassigned_share_pct: 0 },
  systems: [],
  sizes: [],
  runs: [],
  unassigned: [],
  checks: [{ check: 'scale', result: 'pass', detail: 'made up' }],
  not_read: [],
});

const COUNT = ['--count', 'FD|F.D.', '--count', 'R1', '--count', 'R2'];

before(async () => {
  dir = realpathSync(tempDir());
  writeFileSync(join(dir, 'floor.pdf'), floorSheet());
  writeFileSync(join(dir, 'detail.pdf'), detailSheet());
  write('floor-summary.json', summary('floor.pdf', LABEL_COUNTS.legendBox));
  write('detail-summary.json', summary('detail.pdf', null));
  write('overlap.json', {
    general: { file: 'floor.pdf', page: 1 },
    details: [
      {
        file: 'detail.pdf',
        page: 1,
        placed: true,
        detail_m: 10,
        shared_m: 8,
        fit: { text: 'made up', scale: FIT.a, transform: FIT },
      },
    ],
    totals: {},
    systems: [],
    runs: [],
  });
});

describe('labels --count', () => {
  it('counts each exact text once a place, its variants with it, sized by its tag frame', async () => {
    const doc = await ok(
      'labels',
      'floor.pdf',
      ...COUNT,
      '--count',
      'GV',
      '--save',
      'floor-counts.json',
    );
    assert.equal(
      doc.summary,
      '10 places of 4 texts counted, in 6 rows, 3 sized by their tag frame; 1 label drawn twice at one place counted once',
    );
    // Three drains, one written twice, F.D. and the legend's sample: five places.
    assert.deepEqual(
      rowsOf(doc, 'counts').map((r) => [r.text, r.size, r.count]),
      [
        ['FD', '-', 5],
        ['R1', 'Ø110', 2],
        ['R1', 'Ø75', 1],
        // An R1 with no circle, and an R2 in a box too large to be a tag frame.
        ['R1', '-', 1],
        ['R2', '-', 1],
        ['GV', '-', 0],
      ],
    );
    assert.equal(
      doc.not_found,
      'GV: no label reads it, case, quote marks and final letter forms aside, so its row is 0',
    );
    const file = saved('floor-counts.json');
    assert.equal(file.file, 'floor.pdf');
    assert.equal(file.page, 1);
    assert.match(String(file.sealed), /^[0-9a-f]{32}$/);
    const counts = file.counts as Array<Record<string, unknown>>;
    assert.deepEqual(counts[0]?.variants, ['FD', 'F.D.']);
    assert.equal((counts[0]?.places as unknown[] | undefined)?.length, 5);
    assert.deepEqual(counts[1]?.places, [
      [100, 250],
      [160, 250],
    ]);
  });

  it('compares text after NFC, without invisible characters or extra spaces', () => {
    assert.equal(countText('  Café­  drain '), 'Café drain');
    assert.equal(countText('F.D.'), 'F.D.');
    assert.notEqual(countText('fd'), countText('FD'));
  });

  it('refuses a text given twice, and --each, --sizes or --match beside it', async () => {
    const twice = await run(
      'labels',
      'floor.pdf',
      '--count',
      'FD',
      '--count',
      'X|FD',
    );
    assert.equal(twice.code, 2);
    assert.match(twice.stdout, /gives one text twice: FD/);
    const each = await run('labels', 'floor.pdf', '--count', 'FD', '--each');
    assert.equal(each.code, 2);
    assert.match(each.stdout, /leave out --each/);
  });
});

describe('bill --counts', () => {
  before(async () => {
    await ok(
      'labels',
      'floor.pdf',
      ...COUNT,
      '--count',
      'GV',
      '--save',
      'floor-counts.json',
    );
    await ok(
      'labels',
      'detail.pdf',
      ...COUNT,
      '--count',
      'GV',
      '--save',
      'detail-counts.json',
    );
  });

  it('prices a row per text and size, two sheets of a floor netted by position, the legend left out', async () => {
    const doc = await ok(
      'bill',
      'L1=floor-summary.json',
      'L1=detail-summary.json',
      '--overlap',
      'overlap.json',
      '--counts',
      'L1=floor-counts.json',
      '--counts',
      'L1=detail-counts.json',
      '--xlsx',
      'bill.xlsx',
    );
    const rows = sheetRows('bill.xlsx', 'Bill').filter(
      (r) => r.basis === 'counted labels',
    );
    // Floor: 4 drains (the legend's sample left out). Detail: 3, of which
    // 2 lie on floor drains: 1 more.
    assert.deepEqual(
      rows.map((r) => [r.description, r.size, r.unit, r.quantity, r.remarks]),
      [
        [
          'FD',
          null,
          'each',
          5,
          '2 drawn on two sheets, counted once; 1 in the legend box or a box left out, not counted',
        ],
        ['R1', 'Ø110', 'each', 2, null],
        ['R1', 'Ø75', 'each', 1, null],
        ['R1', null, 'each', 1, null],
        ['R2', null, 'each', 1, null],
        ['GV', null, 'each', 0, 'no label reads it: see Gaps'],
      ],
    );
    assert.equal(rows[0]?.sheet, 'floor.pdf 4; detail.pdf 1');
    assert.equal(rows[0]?.total, '');
    assert.deepEqual(
      rowsOf(doc, 'floors').map((r) => [r.floor, r.counted]),
      [['L1', 10]],
    );
    const check = rowsOf(doc, 'checks').find(
      (c) => c.check === 'counted labels',
    );
    assert.equal(check?.result, 'look');
    assert.match(String(check?.detail), /2 drawn on two sheets counted once/);
    const gaps = sheetRows('bill.xlsx', 'Gaps').filter(
      (g) => g.item === 'counted labels',
    );
    assert.deepEqual(
      gaps.map((g) => [g.floor, g.detail]),
      [
        [
          'L1',
          "GV: no label on the floor's sheets reads it exactly; its row is 0",
        ],
      ],
    );
    assert.match(String(gaps[0]?.next), /--match <text>/);
    // The detail's own drain is not on the floor sheet.
    assert.ok(
      LABEL_COUNTS.drains.every(
        ([x, y]) =>
          Math.hypot(x - DETAIL_ONLY_ON_FLOOR[0], y - DETAIL_ONLY_ON_FLOOR[1]) >
          20,
      ),
    );
  });

  it('gives a text read only in the legend a row of 0 and no gap', async () => {
    await ok(
      'labels',
      'floor.pdf',
      '--count',
      'FLOOR DRAIN',
      '--save',
      'legend-counts.json',
    );
    await ok(
      'bill',
      'L1=floor-summary.json',
      '--counts',
      'L1=legend-counts.json',
      '--xlsx',
      'legend.xlsx',
    );
    const row = sheetRows('legend.xlsx', 'Bill').find(
      (r) => r.description === 'FLOOR DRAIN',
    );
    assert.equal(row?.quantity, 0);
    assert.equal(
      row?.remarks,
      '1 in the legend box or a box left out, not counted',
    );
    assert.equal(
      sheetRows('legend.xlsx', 'Gaps').some((g) => g.item === 'counted labels'),
      false,
    );
  });

  it('counts a label the summary read as a legend caption: it is no sample', async () => {
    write('caption-summary.json', {
      ...summary('floor.pdf', LABEL_COUNTS.legendBox),
      legend: [
        {
          text: 'FLOOR DRAIN',
          layer: 'TEXT',
          color: '#000000',
          at: `${LABEL_COUNTS.legendDrain[0] + 50},${LABEL_COUNTS.legendDrain[1]}`,
        },
      ],
    });
    await ok(
      'labels',
      'floor.pdf',
      '--count',
      'FLOOR DRAIN',
      '--count',
      'FD',
      '--save',
      'caption-counts.json',
    );
    await ok(
      'bill',
      'L1=caption-summary.json',
      '--counts',
      'L1=caption-counts.json',
      '--xlsx',
      'caption.xlsx',
    );
    const bill = sheetRows('caption.xlsx', 'Bill');
    assert.equal(
      bill.find((r) => r.description === 'FLOOR DRAIN')?.quantity,
      1,
    );
    // The drain's sample beside it is still left out.
    assert.equal(bill.find((r) => r.description === 'FD')?.quantity, 3);
  });

  it('counts each sheet whole, and says so, when no overlap places them', async () => {
    const doc = await ok(
      'bill',
      'L1=floor-summary.json',
      'L1=detail-summary.json',
      '--counts',
      'L1=floor-counts.json',
      '--counts',
      'L1=detail-counts.json',
      '--xlsx',
      'apart.xlsx',
    );
    const fd = sheetRows('apart.xlsx', 'Bill').find(
      (r) => r.description === 'FD',
    );
    assert.equal(fd?.quantity, 7);
    const gaps = sheetRows('apart.xlsx', 'Gaps').filter(
      (g) => g.item === 'counted labels',
    );
    assert.ok(
      gaps.some((g) =>
        /no --overlap places them on each other/.test(String(g.detail)),
      ),
    );
    const check = rowsOf(doc, 'checks').find(
      (c) => c.check === 'counted labels',
    );
    assert.match(
      String(check?.detail),
      /not netted, no overlap places their sheets: L1/,
    );
  });

  it('counts a typical floor once per storey on the Summary sheet', async () => {
    await ok(
      'bill',
      '6-9=floor-summary.json',
      '--counts',
      '6-9=floor-counts.json',
      '--xlsx',
      'storeys.xlsx',
    );
    const fd = sheetRows('storeys.xlsx', 'Bill').find(
      (r) => r.description === 'FD',
    );
    assert.equal(fd?.quantity, 4);
    const book = readWorkbook(readFileSync(join(dir, 'storeys.xlsx')));
    const total = records(book, 'Summary').find((r) => r.description === 'FD');
    assert.equal(total?.quantity, 16);
    assert.equal(total?.floors, '6-9 ×4');
    assert.ok(
      [...(book.formulas.get('Summary')?.values() ?? [])].some((f) =>
        /^'Bill'!F\d+\*4$/.test(f),
      ),
    );
  });

  it('takes a count only as labels saved it, on the floor its summary names', async () => {
    const changed = saved('floor-counts.json');
    const first = (changed.counts as Array<{ places: number[][] }>)[0];
    first?.places.push([1, 1]);
    writeFileSync(join(dir, 'changed-counts.json'), JSON.stringify(changed));
    const edited = await run(
      'bill',
      'L1=floor-summary.json',
      '--counts',
      'L1=changed-counts.json',
      '--xlsx',
      'edited.xlsx',
    );
    assert.equal(edited.code, 1);
    assert.match(
      edited.stdout,
      /was changed after `drawing-axi labels --count --save`/,
    );
    const moved = await run(
      'bill',
      'L1=floor-summary.json',
      '--counts',
      'L2=floor-counts.json',
      '--xlsx',
      'moved.xlsx',
    );
    assert.equal(moved.code, 2);
    assert.match(moved.stdout, /its summary puts it on floor L1/);
  });

  it('writes and answers as before without --counts', async () => {
    const doc = await ok(
      'bill',
      'L1=floor-summary.json',
      '--xlsx',
      'plain.xlsx',
    );
    assert.equal(
      rowsOf(doc, 'checks').some((c) => c.check === 'counted labels'),
      false,
    );
    assert.equal('counted' in (rowsOf(doc, 'floors')[0] ?? {}), false);
  });
});
