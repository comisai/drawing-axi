// `tags` frames and legend samples, risers written as one label, and
// `labels --count` leaving the legend out, from outside; then `bill
// --counts` pricing a tags save per floor and storey. Two drawing
// conventions: captions right of their samples and left of them.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { framesA, framesB } from '../fixtures/tag-frames.ts';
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
const sheetRows = (file: string, sheet: string) =>
  records(readWorkbook(readFileSync(join(dir, file))), sheet);

/** A made-up summary of a sheet with no pipe, sealed as summary saves one. */
const summary = (file: string) =>
  seal({
    file,
    page: 1,
    scale: { ratio: 100, pt_per_m: 28.35, basis: 'bar', text: '1:100' },
    legend_box: null,
    legend: [],
    totals: { assigned: 0, unassigned: 0, unassigned_share_pct: 0 },
    systems: [],
    sizes: [],
    runs: [],
    unassigned: [],
    checks: [{ check: 'scale', result: 'pass', detail: 'made up' }],
    not_read: [],
  });

before(() => {
  dir = realpathSync(tempDir());
  writeFileSync(join(dir, 'a.pdf'), framesA());
  writeFileSync(join(dir, 'a2.pdf'), framesA());
  writeFileSync(join(dir, 'b.pdf'), framesB());
  for (const f of ['a', 'a2'])
    writeFileSync(
      join(dir, `${f}-summary.json`),
      JSON.stringify(summary(`${f}.pdf`)),
    );
});

describe('tags frames', () => {
  it('gives each tag its frame as geometry, and the legend line whose sample has that frame', async () => {
    const doc = await ok('tags', 'a.pdf', '--full', '--save', 'a-tags.json');
    assert.equal(
      doc.summary,
      '7 tags with a size, 7 of them in a frame, and 3 riser labels, in 6 rows by series, size and frame',
    );
    assert.deepEqual(
      rowsOf(doc, 'tags').map((r) => [
        r.series,
        r.size,
        r.frame,
        r.count,
        r.legend,
        r.tags,
      ]),
      [
        // A number over a size with no outline round it is left out.
        ['#', '\u00d8125', 'circle', 3, 'RAIN LEADER', '1 2 3'],
        ['#-#', '\u00d8110', 'circle', 1, 'RAIN LEADER', '4-1'],
        // Letters count only in a frame shared with their size: D has none.
        ['letter', '\u00d8110', '4 corners', 2, 'WASTE STACK', 'A B'],
        [
          'letter',
          '\u00d8160',
          '4 corners, turned 45\u00b0',
          1,
          'TERRACE DRAIN',
          'C',
        ],
        // Risers written as one label; one drawn twice at a place is one.
        ['K-3', '2"', 'riser label', 1, null, 'DN'],
        ['P-7', '4"', 'riser label', 2, null, 'UP/DN UP'],
      ],
    );
    // A lone empty circle beside a word is no legend: it stands in no column.
    assert.equal(
      doc.legend_samples,
      '4 corners, turned 45\u00b0: TERRACE DRAIN; 4 corners: WASTE STACK; circle: RAIN LEADER',
    );
    const file = saved('a-tags.json');
    assert.match(String(file.sealed), /^[0-9a-f]{32}$/);
    assert.equal(file.page, 1);
    assert.equal(
      (file.places as unknown[]).length,
      7,
      'every tag place is saved',
    );
    assert.equal((file.riser_places as unknown[]).length, 3);
    // It is counted with --loose, with no frame.
    assert.match(String(doc.left_out), /^1 id and size pair stacked/);
    const loose = await ok('tags', 'a.pdf', '--full', '--loose');
    assert.deepEqual(rowsOf(loose, 'tags')[0], {
      series: '#',
      size: '\u00d8110',
      frame: 'none',
      count: 1,
      legend: null,
      tags: '5',
    });
  });

  it('reads a legend with captions left of its samples, and says plainly when a frame has none', async () => {
    const doc = await ok('tags', 'b.pdf', '--full');
    assert.deepEqual(
      rowsOf(doc, 'tags').map((r) => [r.series, r.frame, r.count, r.legend]),
      [
        ['T', '3 corners', 1, null],
        ['W', '6 corners', 2, 'VENT STACK'],
      ],
    );
    assert.match(
      String(doc.no_legend),
      /^no legend sample of a 3 corners frame .*never guess$/,
    );
  });

  it('counts risers marked with an office its own words only when told them', async () => {
    const plain = await ok('tags', 'b.pdf', '--full');
    assert.equal(
      rowsOf(plain, 'tags').some((r) => r.frame === 'riser label'),
      false,
    );
    const told = await ok('tags', 'b.pdf', '--full', '--risers', 'RISE|DROP');
    assert.deepEqual(
      rowsOf(told, 'tags')
        .filter((r) => r.frame === 'riser label')
        .map((r) => [r.series, r.size, r.count, r.tags]),
      [['W-2', '3"', 2, 'RISE DROP']],
    );
    const none = await ok('tags', 'a.pdf', '--risers', 'none');
    assert.equal(none.risers, 'not counted: --risers none');
    const bad = await run('tags', 'a.pdf', '--risers', '|');
    assert.equal(bad.code, 2);
  });
});

describe('labels --count and the legend', () => {
  it('leaves the legend box out by itself, and counts it with --keep-legend', async () => {
    const doc = await ok(
      'labels',
      'a.pdf',
      '--count',
      'FD',
      '--count',
      'FLOOR DRAIN',
      '--save',
      'a-counts.json',
    );
    assert.deepEqual(
      rowsOf(doc, 'counts').map((r) => [r.text, r.count]),
      [
        ['FD', 2],
        // A legend caption is no sample of itself.
        ['FLOOR DRAIN', 1],
      ],
    );
    assert.match(
      String(doc.legend_box),
      /^\d+,\d+,\d+,\d+: 1 label in it left out as the legend's samples; add --keep-legend to count them$/,
    );
    const file = saved('a-counts.json');
    assert.equal((file.legend_box as number[]).length, 4);
    const kept = await ok('labels', 'a.pdf', '--count', 'FD', '--keep-legend');
    assert.equal(rowsOf(kept, 'counts')[0]?.count, 3);
  });

  it('says how many more of each text lie outside --region', async () => {
    const doc = await ok(
      'labels',
      'a.pdf',
      '--count',
      'FD',
      '--count',
      'RAIN LEADER',
      '--region',
      '0,0,130,400',
    );
    assert.equal(rowsOf(doc, 'counts')[0]?.count, 1);
    // The legend's FD is left out of the rest of the sheet too.
    assert.equal(
      doc.outside_region,
      'FD: 1 more outside the region; RAIN LEADER: 1 more outside the region. Run without --region to count the whole sheet, and use --exclude for a box to leave out',
    );
    const whole = await ok('labels', 'a.pdf', '--count', 'FD');
    assert.equal(whole.outside_region, undefined);
  });
});

describe('bill --counts with tags', () => {
  before(async () => {
    await ok('tags', 'a.pdf', '--save', 'a-tags.json');
    await ok('tags', 'a2.pdf', '--save', 'a2-tags.json');
    await ok('tags', 'a.pdf', '--each', '--save', 'a-each.json');
    await ok('labels', 'a.pdf', '--count', 'FD', '--save', 'a-counts.json');
  });

  it('prices a row per series, size and frame on each floor, and counts a range floor per storey', async () => {
    const doc = await ok(
      'bill',
      '1=a-summary.json',
      '3-7=a2-summary.json',
      '--counts',
      '1=a-tags.json',
      '--counts',
      '1=a-counts.json',
      '--counts',
      '3-7=a2-tags.json',
      '--xlsx',
      'tags.xlsx',
    );
    const rows = sheetRows('tags.xlsx', 'Bill').filter(
      (r) => r.basis === 'tags',
    );
    assert.deepEqual(
      rows
        .filter((r) => r.floor === '1')
        .map((r) => [r.description, r.size, r.unit, r.quantity]),
      [
        ['RAIN LEADER: # tags, frame: circle', '\u00d8125', 'each', 3],
        ['RAIN LEADER: #-# tags, frame: circle', '\u00d8110', 'each', 1],
        ['WASTE STACK: letter tags, frame: 4 corners', '\u00d8110', 'each', 2],
        [
          'TERRACE DRAIN: letter tags, frame: 4 corners, turned 45\u00b0',
          '\u00d8160',
          'each',
          1,
        ],
        ['K-3 riser', '2"', 'each', 1],
        ['P-7 riser', '4"', 'each', 2],
      ],
    );
    // The label count of the same sheet stays beside the tags.
    assert.equal(
      sheetRows('tags.xlsx', 'Bill').find((r) => r.description === 'FD')
        ?.quantity,
      2,
    );
    // The typical floor stands for 5 storeys on the Summary sheet.
    const total = sheetRows('tags.xlsx', 'Summary').find(
      (r) => r.description === 'RAIN LEADER: # tags, frame: circle',
    );
    assert.equal(total?.quantity, 3 + 3 * 5);
    // labels --count left the legend out itself: no summary needed for it.
    assert.equal(
      sheetRows('tags.xlsx', 'Gaps').some((g) =>
        /no legend box is left out/.test(String(g.detail)),
      ),
      false,
    );
    assert.ok(doc.summary);
  });

  it('writes the tags rows in the owner language', async () => {
    await ok(
      'bill',
      '1=a-summary.json',
      '--counts',
      '1=a-tags.json',
      '--lang',
      'he',
      '--xlsx',
      'tags-he.xlsx',
    );
    const book = readWorkbook(readFileSync(join(dir, 'tags-he.xlsx')));
    const sheet = [...book.sheets.keys()][0] as string;
    const descriptions = records(book, sheet).map((r) =>
      String(Object.values(r)[2]),
    );
    assert.ok(
      descriptions.includes(
        'TERRACE DRAIN: \u05ea\u05d2\u05d9 letter, \u05de\u05e1\u05d2\u05e8\u05ea 4 \u05e4\u05d9\u05e0\u05d5\u05ea, \u05de\u05e1\u05d5\u05d1\u05d1 45\u00b0',
      ),
      descriptions.join('\n'),
    );
  });

  it('refuses a tags --each save and a changed tags save', async () => {
    const each = await run(
      'bill',
      '1=a-summary.json',
      '--counts',
      '1=a-each.json',
      '--xlsx',
      'each.xlsx',
    );
    assert.equal(each.code, 1);
    assert.match(each.stdout, /is a tags --each save/);
    const changed = saved('a-tags.json');
    const first = (changed.places as Array<{ x: number }>)[0];
    if (first) first.x += 1;
    writeFileSync(join(dir, 'changed-tags.json'), JSON.stringify(changed));
    const edited = await run(
      'bill',
      '1=a-summary.json',
      '--counts',
      '1=changed-tags.json',
      '--xlsx',
      'edited.xlsx',
    );
    assert.equal(edited.code, 1);
    assert.match(edited.stdout, /was changed after `drawing-axi tags --save`/);
  });
});

it('keeps captions inside the panel and examples outside the count', async () => {
  writeFileSync(join(dir, 'panel.pdf'), framesA(true));
  for (const args of [[], ['--key', '461,20,599,200']]) {
    const doc = await ok('tags', 'panel.pdf', ...args, '--save', 'panel.json');
    const row = rowsOf(doc, 'tags').find((r) => r.series === '#');
    assert.equal(row?.legend, 'RAIN LEADER');
    assert.equal(row?.count, args.length ? 3 : 4);
  }
  const data = saved('panel.json');
  assert.match(String(data.sheet_key), /^[a-f0-9]{64}$/);
  const clipped = await ok('tags', 'panel.pdf', '--key', '461,20,500,200');
  assert.ok(rowsOf(clipped, 'tags').every((r) => !r.legend));
});

it('refuses to price tags from a different revision at the same filename', async () => {
  writeFileSync(join(dir, 'rev.pdf'), framesA());
  await ok('summary', 'rev.pdf', '--scale', '1:100', '--save', 'rev.json');
  writeFileSync(join(dir, 'rev.pdf'), framesA(true));
  await ok('tags', 'rev.pdf', '--save', 'rev-tags.json');
  const r = await run(
    'bill',
    '1=rev.json',
    '--counts',
    '1=rev-tags.json',
    '--xlsx',
    'mixed.xlsx',
  );
  assert.match(r.stdout, /different PDF revisions/);
  assert.notEqual(r.code, 0);
});

it('retains competing captions without assigning either one to the count', async () => {
  writeFileSync(join(dir, 'shared.pdf'), framesA(false, true));
  const doc = await ok(
    'tags',
    'shared.pdf',
    '--key',
    '461,20,599,200',
    '--save',
    'shared.json',
  );
  assert.equal(rowsOf(doc, 'tags').find((r) => r.series === '#')?.legend, null);
  assert.match(String(doc.ambiguous_legend), /circle/);
  const examples = JSON.stringify(saved('shared.json').legend_samples);
  assert.match(examples, /RAIN LEADER/);
  assert.match(examples, /OTHER STACK/);
});
