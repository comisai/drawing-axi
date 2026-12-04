// `bill` from outside: made-up saved summaries and overlaps, with known
// lengths, become one workbook. Each floor's rows are per system and size,
// pipe drawn on a placed ceiling sheet and its floor sheet counts once, every
// sheet of a floor with several must be netted, unassigned colours stay in
// no total, and the gaps sheet says what the figures rest on.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { parseCsv } from '../../src/commands/bill.ts';
import { blankSheet, knockoutSheet } from '../fixtures/knockout.ts';
import { buildPdf, Content, type PageSpec } from '../fixtures/pdf.ts';
import { samplePages } from '../fixtures/sample.ts';
import { readWorkbook, records, type Workbook } from '../fixtures/xlsx.ts';
import {
  body,
  fixtureFolder,
  type Ran,
  rowsOf,
  runBinary,
} from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  assert.equal(r.stderr, '', args.join(' '));
  return body(r.stdout);
};
const book = (file: string): Workbook =>
  readWorkbook(readFileSync(join(dir, file)));
const save = (file: string, data: unknown) =>
  writeFileSync(join(dir, file), JSON.stringify(data));

const scale = (ratio: number) => ({
  ratio,
  pt_per_m: (72 / 25.4) * (1000 / ratio),
  basis: 'bar',
  text: `1:${ratio}, made up`,
});
const pass = { check: 'scale', result: 'pass', detail: 'bar agrees' };

// Level 1: a floor sheet and a ceiling sheet that repeats part of it.
const L1_FLOOR = {
  file: 'l1-floor.pdf',
  page: 1,
  scale: scale(50),
  totals: { assigned: 65, unassigned: 12, unassigned_share_pct: 16 },
  systems: [
    { system: 'Cold water', length_m: 40, runs: 3, selector: 'CW@#00ffff' },
    { system: 'Sewer', length_m: 25, runs: 1, selector: 'SEWER@#ff00ff' },
  ],
  sizes: [
    {
      group: 'Cold water',
      size: 'Ø25',
      length_m: 30,
      labelled_m: 20,
      width_m: 0,
      runs: 2,
    },
    {
      group: 'Cold water',
      size: 'unsized',
      length_m: 10,
      labelled_m: null,
      width_m: null,
      runs: 1,
    },
    {
      group: 'Sewer',
      size: 'Ø110',
      length_m: 25,
      labelled_m: 25,
      width_m: 0,
      runs: 1,
    },
  ],
  runs: [],
  unassigned: [
    {
      selector: '(no layer)@#888888',
      length_m: 12,
      runs: 3,
      share_pct: 16,
      labels: '-',
      legend: false,
    },
  ],
  measured: 'pieces up to 8 mm apart on paper are joined',
  size_labels: '3 of 3 size labels in the area sit on a measured run',
  checks: [
    pass,
    {
      check: 'legend',
      result: 'fail',
      detail: '1 colour carries runs the legend does not name',
      next: 'Run `drawing-axi layers <file.pdf> --by fill`',
    },
  ],
  not_read: [],
};
const L1_CEILING = {
  file: 'l1-ceiling.pdf',
  page: 1,
  scale: scale(50),
  totals: { assigned: 35, unassigned: 6, unassigned_share_pct: 15 },
  systems: [
    { system: 'Cold water', length_m: 20, runs: 2, selector: 'CW@#00ffff' },
    { system: 'Sprinkler', length_m: 15, runs: 1, selector: 'SPR@#ff0000' },
  ],
  sizes: [
    {
      group: 'Cold water',
      size: 'Ø25',
      length_m: 12,
      labelled_m: 12,
      width_m: 0,
      runs: 1,
    },
    {
      group: 'Cold water',
      size: 'Ø32',
      length_m: 8,
      labelled_m: 0,
      width_m: 8,
      runs: 1,
    },
    {
      group: 'Sprinkler',
      size: 'Ø25',
      length_m: 15,
      labelled_m: 5,
      width_m: 0,
      runs: 1,
    },
  ],
  runs: [
    {
      group: 'Cold water',
      size: 'Ø25',
      length_m: 12,
      from: [100, 100],
      to: [780.3, 100],
    },
    {
      group: 'Cold water',
      size: 'Ø32',
      length_m: 8,
      from: [100, 200],
      to: [553.5, 200],
    },
    {
      group: 'Sprinkler',
      size: 'Ø25',
      length_m: 15,
      from: [100, 300],
      to: [950.4, 300],
    },
  ],
  unassigned: [
    {
      selector: '(no layer)@#888888',
      length_m: 6,
      runs: 1,
      share_pct: 15,
      labels: '-',
      legend: false,
    },
  ],
  checks: [pass],
  not_read: [],
};
const L2_FLOOR = {
  file: 'l2-floor.pdf',
  page: 1,
  scale: scale(50),
  totals: { assigned: 18, unassigned: 0, unassigned_share_pct: 0 },
  systems: [
    { system: 'Cold water', length_m: 18, runs: 1, selector: 'CW@#00ffff' },
  ],
  sizes: [
    {
      group: 'Cold water',
      size: 'Ø25',
      length_m: 18,
      labelled_m: 18,
      width_m: 0,
      runs: 1,
    },
  ],
  runs: [],
  unassigned: [],
  checks: [pass],
  not_read: [],
};
/** overlap l1-floor.pdf l1-ceiling.pdf: 22 of the ceiling's 41 m on both. */
const overlapOf = (placed: boolean, shared: number) => ({
  general: { file: 'l1-floor.pdf', page: 1, scale: scale(50) },
  details: [
    {
      file: 'l1-ceiling.pdf',
      page: 1,
      scale: scale(50),
      placed,
      detail_m: 41,
      shared_m: placed ? shared : null,
      fit: {
        text: 'scale 1.0000 (stated 1.0000), turned 0° anticlockwise; RMS 0.1 mm',
      },
    },
  ],
  settings: { near_mm: 2, gap_mm: 8, min_mm: 6, systems: 'layers' },
  totals: {
    general_m: 77,
    detail_m: 41,
    shared_m: shared,
    only_m: 41 - shared,
    net_m: 77 + 41 - shared,
  },
  systems: [],
  runs: [
    // The ceiling's Ø25 cold water, drawn on the floor sheet too.
    {
      sheet: 'l1-ceiling.pdf',
      system: 'CW@#00ffff',
      length_m: 12,
      shared_m: 12,
      from: [780.3, 100],
      to: [100, 100],
    },
    {
      sheet: 'l1-ceiling.pdf',
      system: 'CW@#00ffff',
      length_m: 8,
      shared_m: 0,
      from: [100, 200],
      to: [553.5, 200],
    },
    // A sprinkler stub the summary measured as part of a longer run.
    {
      sheet: 'l1-ceiling.pdf',
      system: 'SPR@#ff0000',
      length_m: 4,
      shared_m: 4,
      from: [900, 900],
      to: [1100, 900],
    },
    // An unlisted grey on both sheets.
    {
      sheet: 'l1-ceiling.pdf',
      system: '(no layer)@#888888',
      length_m: 6,
      shared_m: 6,
      from: [0, 0],
      to: [300, 0],
    },
  ],
});

before(() => {
  dir = realpathSync(fixtureFolder());
  save('l1-floor.json', L1_FLOOR);
  save('l1-ceiling.json', L1_CEILING);
  save('l2-floor.json', L2_FLOOR);
  save('l1-overlap.json', overlapOf(true, 22));
  save('l1-apart.json', overlapOf(true, 2));
  save('l1-unplaced.json', overlapOf(false, 0));
  save('scan.json', {
    file: 'scan.pdf',
    page: 1,
    sheet: '842 x 595 pt',
    checks: [{ check: 'picture', result: 'look', detail: 'a scanned page' }],
    tiles: [],
    picture: { kind: 'scan' },
  });
  save('not-a-summary.json', { layers: [] });
  save('other-overlap.json', {
    ...overlapOf(true, 22),
    general: { file: 'elsewhere.pdf', page: 1 },
  });
});

describe('bill', () => {
  const L1 = ['L1=l1-floor.json', 'L1=l1-ceiling.json', 'L2=l2-floor.json'];

  it('writes rows per floor, system and size, netting the ceiling sheet', async () => {
    const doc = await ok(
      'bill',
      ...L1,
      '--overlap',
      'l1-overlap.json',
      '--xlsx',
      'bill.xlsx',
    );
    assert.equal(doc.workbook, join(dir, 'bill.xlsx'));
    assert.match(
      String(doc.summary),
      /^bill of 2 floors from 3 sheets: 102 m in 3 systems, 16 m drawn on two sheets counted once; 18 m unassigned, in no total$/,
    );
    assert.equal(doc.set_total_m, 102);
    // The README shows this answer.
    assert.equal(
      doc.workbook_sheets,
      'Bill 10, Coverage 3, Unassigned 3, Gaps 14',
    );
    assert.deepEqual(rowsOf(doc, 'floors'), [
      {
        floor: 'L1',
        sheets: 2,
        length_m: 84,
        counted_once_m: 16,
        unassigned_m: 18,
      },
      {
        floor: 'L2',
        sheets: 1,
        length_m: 18,
        counted_once_m: 0,
        unassigned_m: 0,
      },
    ]);
    const checks = rowsOf(doc, 'checks');
    for (const name of ['bill total', 'sizes add up', 'coverage'])
      assert.equal(checks.find((c) => c.check === name)?.result, 'pass', name);
    assert.equal(checks.find((c) => c.check === 'unassigned')?.result, 'look');

    const xlsx = book('bill.xlsx');
    assert.deepEqual(xlsx.names, ['Bill', 'Coverage', 'Unassigned', 'Gaps']);
    const bill = records(xlsx, 'Bill');
    const row = (floor: string, description: string, size: string | null) =>
      bill.find(
        (r) =>
          r.floor === floor &&
          r.description === description &&
          (size === null || r.size === size),
      );
    // Ø25 cold water: 30 m on the floor sheet and 12 m on the ceiling, the
    // ceiling's 12 m drawn on both and counted once.
    const cw = row('L1', 'Cold water', 'Ø25');
    assert.equal(cw?.quantity, 30);
    assert.equal(cw?.counted_once_m, 12);
    assert.equal(cw?.labelled_m, 32);
    assert.equal(cw?.item, '1.01');
    assert.equal(cw?.unit, 'm');
    assert.equal(cw?.basis, 'measured');
    assert.equal(cw?.sheet, 'l1-floor.pdf 30 m; l1-ceiling.pdf 12 m');
    assert.equal(cw?.unit_price, null);
    assert.equal(row('L1', 'Cold water', 'Ø32')?.quantity, 8);
    assert.equal(row('L1', 'Cold water', 'Ø32')?.remarks, 'by band width 8 m');
    assert.equal(row('L1', 'Cold water', 'unsized')?.quantity, 10);
    assert.equal(row('L1', 'Sewer', 'Ø110')?.quantity, 25);
    assert.equal(row('L1', 'Sprinkler', 'Ø25')?.quantity, 15);
    // Shared pipe the summary's runs do not hold is taken off its system.
    const spr = row(
      'L1',
      'Sprinkler: drawn on both sheets, counted once',
      null,
    );
    assert.equal(spr?.quantity, -4);
    assert.equal(spr?.size, 'all sizes');
    assert.equal(spr?.basis, 'overlap: counted once');
    assert.equal(row('L2', 'Cold water', 'Ø25')?.item, '2.01');
    // Totals are formulas, stored with their values.
    const l1 = row('L1', 'floor total, m', null);
    assert.equal(l1?.quantity, 84);
    assert.equal(l1?.counted_once_m, 16);
    assert.match(String(l1?.remarks), /^18 m unassigned, in no total/);
    assert.equal(row('L2', 'floor total, m', null)?.quantity, 18);
    const all = bill.at(-1);
    assert.equal(all?.description, 'all floors, m');
    assert.equal(all?.quantity, 102);
    const formulas = xlsx.formulas.get('Bill') ?? new Map();
    assert.equal(formulas.get('F8'), 'SUMIF(E2:E7,"m",F2:F7)');
    assert.equal(formulas.get('J8'), 'SUM(J2:J7)');
    assert.equal(formulas.get('J2'), 'IF(I2="","",F2*I2)');
    assert.equal(formulas.get('F11'), 'F8+F10');
    assert.match(xlsx.parts.get('xl/workbook.xml') ?? '', /fullCalcOnLoad="1"/);

    const coverage = records(xlsx, 'Coverage');
    assert.deepEqual(
      coverage.map((c) => [
        c.sheet,
        c.role,
        c.general_m,
        c.detail_m,
        c.shared_m,
        c.net_m,
      ]),
      [
        ['l1-floor.pdf', 'general', 77, null, null, 77],
        ['l1-ceiling.pdf', 'detail', null, 41, 22, 19],
        ['l2-floor.pdf', 'only sheet', null, null, null, 18],
      ],
    );
    assert.ok(coverage.every((c) => c.check === 'pass'));

    const unassigned = records(xlsx, 'Unassigned');
    assert.equal(unassigned[1]?.counted_once_m, 6);
    assert.equal(unassigned.at(-1)?.length_m, 18);

    const gaps = records(xlsx, 'Gaps');
    const gap = (item: string) => gaps.filter((g) => g.item === item);
    assert.equal(gap('scale').length, 3);
    assert.equal(gap('unsized')[0]?.detail, 'Cold water: 10 m with no size');
    assert.match(String(gap('unassigned')[0]?.detail), /^18 m in 1 colour/);
    assert.equal(
      gap('legend: fail')[0]?.next,
      'Run `drawing-axi layers <file.pdf> --by fill`',
    );
    assert.match(String(gap('overlap fit')[0]?.detail), /RMS 0\.1 mm/);
    assert.ok(
      gap('system layers').some((g) => g.detail === 'Sewer: SEWER@#ff00ff'),
    );
  });

  it('fails the coverage check when a floor of several sheets is not netted', async () => {
    const doc = await ok('bill', ...L1, '--xlsx', 'alone.xlsx');
    const coverage = rowsOf(doc, 'checks').find((c) => c.check === 'coverage');
    assert.equal(coverage?.result, 'fail');
    assert.match(
      String(coverage?.detail),
      /l1-ceiling\.pdf: no --overlap places this sheet/,
    );
    assert.match(
      String((doc.help as string[])[0]),
      /^Run `drawing-axi overlap <general\.pdf> <detail\.pdf>/,
    );
    // Without netting, each sheet counts whole.
    assert.equal(rowsOf(doc, 'floors')[0]?.length_m, 100);
    const sheets = records(book('alone.xlsx'), 'Coverage');
    assert.equal(sheets[0]?.role, 'not netted');
    assert.equal(
      records(book('alone.xlsx'), 'Gaps').filter((g) => g.item === 'coverage')
        .length,
      2,
    );
  });

  it('keeps a detail that shares under 10% apart, and says an unplaced one is unknown', async () => {
    const apart = await ok(
      'bill',
      ...L1,
      '--overlap',
      'l1-apart.json',
      '--xlsx',
      'apart.xlsx',
    );
    assert.equal(rowsOf(apart, 'floors')[0]?.length_m, 100);
    assert.equal(
      rowsOf(apart, 'checks').find((c) => c.check === 'coverage')?.result,
      'pass',
    );
    const kept = records(book('apart.xlsx'), 'Coverage')[1];
    assert.equal(kept?.role, 'detail, kept apart');
    assert.match(String(kept?.check), /^shares 5% of its length/);

    const unplaced = await ok(
      'bill',
      ...L1,
      '--overlap',
      'l1-unplaced.json',
      '--xlsx',
      'unplaced.xlsx',
    );
    assert.equal(rowsOf(unplaced, 'floors')[0]?.length_m, 100);
    assert.equal(
      rowsOf(unplaced, 'checks').find((c) => c.check === 'coverage')?.result,
      'fail',
    );
    assert.equal(records(book('unplaced.xlsx'), 'Coverage')[1]?.placed, 'no');
  });

  it('adds counts and gaps from a CSV, and files a colour with --assign', async () => {
    writeFileSync(
      join(dir, 'extra.csv'),
      '﻿floor,description,size,unit,quantity,basis,remarks,to,detail\r\n' +
        'L2,Floor drain,,each,7,counted symbols,"from symbols, ""FD""",,\r\n' +
        'L2,Riser,Ø110,m,6.5,computed from levels,2 x 3.25 m,,\r\n' +
        'L1,,,,,,,gaps,Sprinkler pipe over 3.5 m per head\r\n',
    );
    const doc = await ok(
      'bill',
      ...L1,
      '--overlap',
      'l1-overlap.json',
      '--rows',
      'extra.csv',
      '--assign',
      '#888888=Grey water',
      '--xlsx',
      'extra.xlsx',
    );
    const floors = rowsOf(doc, 'floors');
    // 12 + 6 m of grey filed on L1, its 6 m on both sheets counted once.
    assert.equal(floors[0]?.length_m, 96);
    assert.equal(floors[0]?.unassigned_m, 0);
    // A metre row joins its floor's total; a count does not.
    assert.equal(floors[1]?.length_m, 24.5);
    assert.equal(
      rowsOf(doc, 'checks').find((c) => c.check === 'bill total')?.result,
      'pass',
    );
    const xlsx = book('extra.xlsx');
    const bill = records(xlsx, 'Bill');
    const grey = bill.find((r) => r.description === 'Grey water');
    assert.equal(grey?.quantity, 12);
    assert.equal(grey?.counted_once_m, 6);
    assert.equal(grey?.basis, 'filed by labels');
    assert.equal(grey?.remarks, 'colour #888888, not in the legend');
    const drain = bill.find((r) => r.description === 'Floor drain');
    assert.equal(drain?.quantity, 7);
    assert.equal(drain?.unit, 'each');
    assert.equal(drain?.remarks, 'from symbols, "FD"');
    assert.equal(drain?.item, '2.02');
    const filed = records(xlsx, 'Unassigned');
    assert.equal(filed[0]?.filed_under, 'Grey water');
    assert.equal(filed.at(-1)?.length_m, 0);
    assert.equal(
      records(xlsx, 'Gaps').at(-1)?.detail,
      'Sprinkler pipe over 3.5 m per head',
    );
  });

  it('writes Hebrew headers right to left with --lang he', async () => {
    await ok('bill', 'l2-floor.json', '--lang', 'he', '--xlsx', 'he.xlsx');
    const xlsx = book('he.xlsx');
    assert.deepEqual(xlsx.names, ['כתב כמויות', 'כיסוי', 'פערים והנחות']);
    assert.equal(xlsx.sheets.get('כתב כמויות')?.[0]?.[5], 'כמות');
    assert.match(
      xlsx.parts.get('xl/worksheets/sheet1.xml') ?? '',
      /rightToLeft="1"/,
    );
    // With no floor given, a sheet's floor is its file name.
    assert.equal(xlsx.sheets.get('כתב כמויות')?.[1]?.[1], 'l2-floor');
    assert.equal(
      (xlsx.formulas.get('כתב כמויות') ?? new Map()).get('F3'),
      `SUMIF(E2:E2,"מ'",F2:F2)`,
    );
  });

  it('lists a picture page as not measured', async () => {
    const doc = await ok(
      'bill',
      'B=scan.json',
      'B2=l2-floor.json',
      '--xlsx',
      'scan.xlsx',
    );
    assert.equal(
      rowsOf(doc, 'checks').find((c) => c.check === 'not measured')?.result,
      'look',
    );
    assert.equal(
      records(book('scan.xlsx'), 'Coverage')[0]?.role,
      'picture page',
    );
    assert.deepEqual(
      records(book('scan.xlsx'), 'Gaps')
        .filter((g) => g.item === 'not measured')
        .map((g) => [g.sheet, g.detail]),
      [['scan.pdf', 'page 1 is a picture only: nothing measured']],
    );
  });

  it('keys each page of a file by its true page, a picture page too', async () => {
    // Page 2 is one picture and nothing else; pages 1 and 3 are drawn.
    const picture = new Content();
    picture.ops.push({
      kind: 'raw',
      text: 'q 200 0 0 100 0 0 cm BI /W 1 /H 1 /CS /G /BPC 8 ID \x00 EI Q',
    });
    const drawn = samplePages()[0] as PageSpec;
    writeFileSync(
      join(dir, 'set.pdf'),
      buildPdf([drawn, { width: 200, height: 100, content: picture }, drawn]),
    );
    for (const page of ['1', '2', '3'])
      await ok('summary', 'set.pdf', '--page', page, '--save', `p${page}.json`);
    const one = await ok('bill', 'p1.json', '--xlsx', 'one.xlsx');
    // The picture summary comes first, where it was read as page 1.
    const doc = await ok(
      'bill',
      'p2.json',
      'p1.json',
      'p3.json',
      '--xlsx',
      'set.xlsx',
    );
    assert.ok(Number(one.set_total_m) > 0);
    assert.ok(
      Math.abs(Number(doc.set_total_m) - 2 * Number(one.set_total_m)) <= 0.2,
      `${doc.set_total_m} vs twice ${one.set_total_m}`,
    );
    const checks = rowsOf(doc, 'checks');
    assert.equal(
      checks.find((c) => c.check === 'not measured')?.detail,
      '1 sheet with no lengths: set.pdf page 2',
    );
    const xlsx = book('set.xlsx');
    assert.deepEqual(
      records(xlsx, 'Coverage').map((c) => [c.page, c.role === 'picture page']),
      [
        [2, true],
        [1, false],
        [3, false],
      ],
    );
    assert.deepEqual(
      records(xlsx, 'Gaps')
        .filter((g) => g.item === 'not measured')
        .map((g) => [g.sheet, g.detail]),
      [['set.pdf', 'page 2 is a picture only: nothing measured']],
    );
    // The same page twice is still refused.
    const twice = await run('bill', 'p2.json', 'p2.json', '--xlsx', 'n.xlsx');
    assert.equal(twice.code, 2, twice.stdout);
  });

  it('does not call a sheet of fills, or an empty page, a picture', async () => {
    writeFileSync(join(dir, 'rooms.pdf'), knockoutSheet());
    writeFileSync(join(dir, 'blank.pdf'), blankSheet());
    writeFileSync(
      join(dir, 'empty.pdf'),
      buildPdf([{ width: 200, height: 100, content: new Content() }]),
    );
    for (const name of ['rooms', 'blank', 'empty'])
      await ok('summary', `${name}.pdf`, '--save', `${name}.json`);
    await ok(
      'bill',
      'rooms.json',
      'blank.json',
      'empty.json',
      '--xlsx',
      'fills.xlsx',
    );
    const xlsx = book('fills.xlsx');
    assert.deepEqual(
      records(xlsx, 'Coverage').map((c) => c.role),
      ['not measured', 'not measured', 'not measured'],
    );
    assert.equal(
      records(xlsx, 'Gaps').filter((g) => g.item === 'not measured').length,
      3,
    );
  });

  it('refuses what is not a bill, without echoing paths', async () => {
    const cases: Array<[string[], number, RegExp]> = [
      [['bill', 'l2-floor.json'], 2, /code: usage/],
      [['bill', 'l2-floor.json', '--xlsx', 'x.csv'], 2, /must end in \.xlsx/],
      [
        ['bill', 'not-a-summary.json', '--xlsx', 'n.xlsx'],
        1,
        /code: unsupported/,
      ],
      [['bill', 'missing.json', '--xlsx', 'n.xlsx'], 1, /code: not_found/],
      [
        ['bill', ...L1, '--overlap', 'other-overlap.json', '--xlsx', 'n.xlsx'],
        2,
        /no summary given holds/,
      ],
      [
        ['bill', 'l2-floor.json', 'l2-floor.json', '--xlsx', 'n.xlsx'],
        2,
        /same sheet and page/,
      ],
      [
        ['bill', 'l2-floor.json', '--assign', 'grey', '--xlsx', 'n.xlsx'],
        2,
        /--assign takes a colour/,
      ],
      [
        ['bill', 'l2-floor.json', '--lang', 'fr', '--xlsx', 'n.xlsx'],
        2,
        /--lang takes en or he/,
      ],
      [['bill', 'l2-floor.json', '--xlsx', 'bill.xlsx'], 1, /code: exists/],
    ];
    for (const [args, code, pattern] of cases) {
      const r = await run(...args);
      assert.equal(r.code, code, `${args.join(' ')}: ${r.stdout}`);
      assert.match(r.stdout, pattern, args.join(' '));
      assert.doesNotMatch(
        r.stdout.split('usage:')[0] ?? '',
        /missing\.json|other-overlap/,
      );
    }
    await ok('bill', 'l2-floor.json', '--xlsx', 'bill.xlsx', '--force');
  });

  it('takes the summaries a sheet saves, and matches their totals', async () => {
    const saved = await ok(
      'summary',
      'plan.pdf',
      '--save',
      'plan-summary.json',
    );
    const doc = await ok('bill', 'plan-summary.json', '--xlsx', 'plan.xlsx');
    const systems = rowsOf(saved, 'systems').reduce(
      (a, s) => a + Number(s.length_m),
      0,
    );
    assert.ok(
      Math.abs(Number(doc.set_total_m) - systems) <= 0.2,
      `${doc.set_total_m} vs ${systems}`,
    );
    assert.equal(
      rowsOf(doc, 'checks').find((c) => c.check === 'bill total')?.result,
      'pass',
    );
  });
});

describe('parseCsv', () => {
  it('reads quotes, doubled quotes, commas and line ends', () => {
    assert.deepEqual(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\n\n,z'), [
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['', 'z'],
    ]);
  });
});
