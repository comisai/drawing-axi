// `bill` from outside: made-up saved summaries and overlaps, with known
// lengths, become one workbook. Each floor's rows are per system and size,
// pipe drawn on a placed ceiling sheet and its floor sheet counts once, every
// sheet of a floor with several must be netted, unassigned colours stay in
// no total, and the gaps sheet says what the figures rest on.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  assignByLabels,
  labelFilings,
  layerEvidence,
  parseCsv,
  storeysFromNames,
} from '../../src/commands/bill.ts';
import { seal } from '../../src/commands/common.ts';
import { blankSheet, knockoutSheet } from '../fixtures/knockout.ts';
import { buildingSheet, generalPlan } from '../fixtures/overlap.ts';
import { buildPdf, Content, type PageSpec } from '../fixtures/pdf.ts';
import { samplePages } from '../fixtures/sample.ts';
import { LAYERED, layeredSheet } from '../fixtures/summary.ts';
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
/** A made-up summary or overlap, sealed as summary --save seals one. */
const save = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));
const saved = (file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(dir, file), 'utf8'));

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

/**
 * overlap l1-floor.pdf l1-ceiling.pdf where the ceiling shares 2 of its 41 m
 * (5%): the start of its Ø32 cold water. `fitScale` is the fit's scale: 1 for
 * a ceiling view at the floor's scale, 0.5 for a detail drawn at twice it.
 */
const thinOverlapOf = (fitScale: number) => {
  const o = overlapOf(true, 2);
  return {
    ...o,
    details: o.details.map((d) => ({
      ...d,
      fit: { ...d.fit, scale: fitScale },
    })),
    runs: [
      {
        sheet: 'l1-ceiling.pdf',
        system: 'CW@#00ffff',
        length_m: 8,
        shared_m: 2,
        from: [100, 200],
        to: [553.5, 200],
      },
    ],
  };
};

before(() => {
  dir = realpathSync(fixtureFolder());
  save('l1-floor.json', L1_FLOOR);
  save('l1-ceiling.json', L1_CEILING);
  save('l2-floor.json', L2_FLOOR);
  save('l1-overlap.json', overlapOf(true, 22));
  save('l1-apart.json', overlapOf(true, 2));
  save('l1-unplaced.json', overlapOf(false, 0));
  save('l1-thin.json', thinOverlapOf(1.004));
  save('l1-thin-detail.json', thinOverlapOf(0.5));
  // The same view, whose overlap also shares 1 m of a system neither
  // sheet's summary names: that metre is taken off no row.
  const thin = thinOverlapOf(1.004);
  save('l1-thin-unmatched.json', {
    ...thin,
    details: overlapOf(true, 3).details.map((d) => ({
      ...d,
      fit: { ...d.fit, scale: 1.004 },
    })),
    runs: [
      ...thin.runs,
      {
        sheet: 'l1-ceiling.pdf',
        system: 'GHOST@#123456',
        length_m: 4,
        shared_m: 1,
        from: [100, 400],
        to: [300, 400],
      },
    ],
  });
  save('l1-wide-detail.json', {
    ...overlapOf(true, 22),
    details: overlapOf(true, 22).details.map((d) => ({
      ...d,
      fit: { ...d.fit, scale: 0.5 },
    })),
  });
  save('l3-left-out.json', {
    ...L2_FLOOR,
    file: 'l3-floor.pdf',
    excluded_m: 4,
    excluded: [
      [0, 1380, 250, 2550],
      [2000, 1500, 2380, 1684],
    ],
  });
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
      'Bill 10, Coverage 4, Unassigned 3, Gaps 15',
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

    // Its last row writes the filing rules.
    const coverage = records(xlsx, 'Coverage');
    assert.equal(coverage.at(-1)?.floor, 'filing rules');
    assert.deepEqual(
      coverage
        .slice(0, -1)
        .map((c) => [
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
    assert.ok(coverage.slice(0, -1).every((c) => c.check === 'pass'));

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

  it("nets a view at the general sheet's scale whatever it shares", async () => {
    // A ceiling over its floor at one scale shares 2 of 41 m: those runs are
    // drawn twice, so they count once.
    const doc = await ok(
      'bill',
      ...L1,
      '--overlap',
      'l1-thin.json',
      '--xlsx',
      'thin.xlsx',
    );
    assert.deepEqual(rowsOf(doc, 'floors')[0], {
      floor: 'L1',
      sheets: 2,
      length_m: 98,
      counted_once_m: 2,
      unassigned_m: 18,
    });
    assert.match(
      String(doc.summary),
      /, 2 m drawn on two sheets counted once;/,
    );
    assert.equal(
      doc.same_scale_views,
      "L1: 2 m, l1-ceiling.pdf on l1-floor.pdf (5% of its length): a view of its floor at the general sheet's scale, such as a ceiling, draws the runs it shares twice, so they count once, however small the share. Each floor's counted_once_m holds them.",
    );
    const checks = rowsOf(doc, 'checks');
    for (const name of ['bill total', 'coverage'])
      assert.equal(checks.find((c) => c.check === name)?.result, 'pass', name);
    const xlsx = book('thin.xlsx');
    const cw32 = records(xlsx, 'Bill').find(
      (r) => r.description === 'Cold water' && r.size === 'Ø32',
    );
    assert.equal(cw32?.quantity, 6);
    assert.equal(cw32?.counted_once_m, 2);
    const ceiling = records(xlsx, 'Coverage')[1];
    assert.equal(ceiling?.role, 'detail');
    assert.equal(ceiling?.shared_m, 2);
    assert.equal(ceiling?.net_m, 39);
    assert.equal(ceiling?.check, 'pass');

    // A detail drawn at another scale that shares as little shows other
    // pipe: it stays apart, and nothing is said of views at one scale.
    const detail = await ok(
      'bill',
      ...L1,
      '--overlap',
      'l1-thin-detail.json',
      '--xlsx',
      'thin-detail.xlsx',
    );
    assert.equal(rowsOf(detail, 'floors')[0]?.length_m, 100);
    assert.equal(rowsOf(detail, 'floors')[0]?.counted_once_m, 0);
    assert.equal(detail.same_scale_views, undefined);
    assert.equal(
      records(book('thin-detail.xlsx'), 'Coverage')[1]?.role,
      'detail, kept apart',
    );

    // One at another scale that shares more than 10% nets as before.
    const wide = await ok(
      'bill',
      ...L1,
      '--overlap',
      'l1-wide-detail.json',
      '--xlsx',
      'wide-detail.xlsx',
    );
    assert.equal(rowsOf(wide, 'floors')[0]?.length_m, 84);
    assert.equal(wide.same_scale_views, undefined);
  });

  it('names in same_scale_views the metres the view takes off the rows, not what it shares', async () => {
    const doc = await ok(
      'bill',
      ...L1,
      '--overlap',
      'l1-thin-unmatched.json',
      '--xlsx',
      'thin-unmatched.xlsx',
    );
    assert.equal(rowsOf(doc, 'floors')[0]?.counted_once_m, 2);
    assert.equal(
      doc.same_scale_views,
      "L1: 2 m, l1-ceiling.pdf on l1-floor.pdf (5% of its length): a view of its floor at the general sheet's scale, such as a ceiling, draws the runs it shares twice, so they count once, however small the share. Each floor's counted_once_m holds them.",
    );
    assert.equal(
      records(book('thin-unmatched.xlsx'), 'Coverage')[1]?.shared_m,
      3,
    );
  });

  it('names the boxes a summary left out on the Coverage sheet', async () => {
    const doc = await ok(
      'bill',
      'L2=l2-floor.json',
      'L3=l3-left-out.json',
      '--xlsx',
      'left-out.xlsx',
    );
    assert.equal(doc.set_total_m, 36);
    const coverage = records(book('left-out.xlsx'), 'Coverage');
    assert.equal(coverage[0]?.left_out, null);
    assert.equal(coverage[1]?.left_out, '0,1380,250,2550; 2000,1500,2380,1684');
    // The metres the boxes held, and their share of the sheet's 18 + 4 m.
    assert.equal(coverage[1]?.left_out_m, 4);
    assert.equal(coverage[1]?.left_out_pct, 18);
    assert.equal(coverage[0]?.left_out_m, null);
    // No summary left a box out: no column for it.
    await ok('bill', 'L2=l2-floor.json', '--xlsx', 'none-left-out.xlsx');
    assert.ok(
      !Object.keys(
        records(book('none-left-out.xlsx'), 'Coverage')[0] ?? {},
      ).includes('left_out'),
    );
  });

  it('names summary --exclude in every answer, to change a sheet without rebuilding its rows', async () => {
    const exclude =
      'Run `drawing-axi summary <file.pdf> --exclude <x0,y0,x1,y1> --save <sheet>.json` again to leave a legend, key plan or title area out of a sheet, then this command again with --force; hand in this workbook, not rows rebuilt from it';
    const one = await ok('bill', 'L2=l2-floor.json', '--xlsx', 'help.xlsx');
    assert.deepEqual(one.help, [
      exclude,
      'Run `drawing-axi summary <file.pdf> --save <sheet>.json` for each sheet to add, then this command again with --force',
    ]);
    const open = await ok('bill', ...L1, '--xlsx', 'help-open.xlsx');
    assert.equal((open.help as string[]).length, 3);
    assert.equal((open.help as string[])[2], exclude);
  });

  it('adds counts and gaps from a CSV, and files a colour with --assign', async () => {
    writeFileSync(
      join(dir, 'extra.csv'),
      '﻿floor,description,size,unit,quantity,basis,remarks,to,detail\r\n' +
        'L2,Floor drain,,each,7,counted symbols,"from symbols, ""FD""",,\r\n' +
        'L2,Riser,Ø110,m,6.5,"vertical, from levels",2 x 3.25 m,,\r\n' +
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
      [['scan.pdf', 'page 1 is a picture: nothing measured']],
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
      records(xlsx, 'Coverage')
        .filter((c) => c.floor !== 'filing rules')
        .map((c) => [c.page, c.role === 'picture page']),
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
      [['set.pdf', 'page 2 is a picture: nothing measured']],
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
      records(xlsx, 'Coverage')
        .filter((c) => c.floor !== 'filing rules')
        .map((c) => c.role),
      ['not measured', 'not measured', 'not measured'],
    );
    assert.equal(
      records(xlsx, 'Gaps').filter((g) => g.item === 'not measured').length,
      3,
    );
  });

  it('counts a typical floor for its storeys on a Summary of formulas', async () => {
    writeFileSync(
      join(dir, 'typical.csv'),
      'floor,description,size,unit,quantity,basis\n' +
        'L2,Floor drain,,each,7,\n' +
        'L2,Riser,Ø110,m,6.5,vertical\n' +
        'L1,Floor drain,,each,3\n',
    );
    const args = [
      'bill',
      ...L1,
      '--overlap',
      'l1-overlap.json',
      '--rows',
      'typical.csv',
    ];
    const plainDoc = await ok(...args, '--xlsx', 'per-storey.xlsx');
    const doc = await ok(
      ...args,
      '--storeys',
      'L2=4',
      '--xlsx',
      'storeys.xlsx',
    );
    const floors = rowsOf(doc, 'floors');
    // The bill's own rows and totals stay per storey.
    assert.deepEqual(
      floors.map((f) => f.length_m),
      rowsOf(plainDoc, 'floors').map((f) => f.length_m),
    );
    assert.equal(doc.set_total_m, plainDoc.set_total_m);
    assert.deepEqual(
      floors.map((f) => f.storeys),
      [1, 4],
    );
    assert.equal(rowsOf(plainDoc, 'floors')[0]?.storeys, undefined);
    assert.equal(plainDoc.building_total_m, undefined);
    const l1 = Number(floors[0]?.length_m);
    const l2 = Number(floors[1]?.length_m);
    assert.equal(doc.building_total_m, Math.round((l1 + 4 * l2) * 10) / 10);
    assert.match(
      String(doc.summary),
      new RegExp(`the building with its storeys: ${doc.building_total_m} m`),
    );
    assert.equal(
      rowsOf(doc, 'checks').find((c) => c.check === 'bill total')?.result,
      'pass',
    );

    const xlsx = book('storeys.xlsx');
    assert.deepEqual(xlsx.names, [
      'Bill',
      'Summary',
      'Coverage',
      'Unassigned',
      'Gaps',
    ]);
    assert.deepEqual(book('per-storey.xlsx').names, [
      'Bill',
      'Coverage',
      'Unassigned',
      'Gaps',
    ]);
    const bill = records(xlsx, 'Bill');
    const l2Total = bill.find(
      (r) => r.floor === 'L2' && r.description === 'floor total, m',
    );
    assert.equal(
      l2Total?.remarks,
      'per storey; the Summary counts this floor 4 times',
    );
    assert.doesNotMatch(
      String(
        bill.find((r) => r.floor === 'L1' && r.description === 'floor total, m')
          ?.remarks,
      ),
      /per storey/,
    );
    const rowOf = (floor: string, description: string, size: string | null) =>
      bill.findIndex(
        (r) =>
          r.floor === floor &&
          r.description === description &&
          (r.size ?? null) === size,
      ) + 2;

    const summary = records(xlsx, 'Summary');
    const formulas = xlsx.formulas.get('Summary') ?? new Map<string, string>();
    assert.deepEqual(xlsx.sheets.get('Summary')?.[0], [
      'description',
      'size',
      'unit',
      'quantity',
      'floors',
      'unit_price',
      'total',
    ]);
    // An item on both floors is one row: L1 once, L2 four times.
    const cw = summary.findIndex(
      (r) => r.description === 'Cold water' && r.size === 'Ø25',
    );
    const cwL1 = bill.find(
      (r) =>
        r.floor === 'L1' && r.description === 'Cold water' && r.size === 'Ø25',
    );
    assert.equal(summary[cw]?.quantity, Number(cwL1?.quantity) + 4 * 18);
    assert.equal(summary[cw]?.floors, 'L1; L2 ×4');
    assert.equal(
      formulas.get(`D${cw + 2}`),
      `'Bill'!F${rowOf('L1', 'Cold water', 'Ø25')}+'Bill'!F${rowOf('L2', 'Cold water', 'Ø25')}*4`,
    );
    assert.equal(
      formulas.get(`G${cw + 2}`),
      `IF(F${cw + 2}="","",D${cw + 2}*F${cw + 2})`,
    );
    assert.equal(summary[cw]?.unit_price, null);
    // Counts and metre rows from --rows join it the same way.
    const drain = summary.find((r) => r.description === 'Floor drain');
    assert.equal(drain?.quantity, 3 + 4 * 7);
    assert.equal(drain?.unit, 'each');
    assert.equal(drain?.floors, 'L1; L2 ×4');
    const riser = summary.find((r) => r.description === 'Riser');
    assert.equal(riser?.quantity, 26);
    assert.equal(riser?.floors, 'L2 ×4');
    // No total row of the bill is an item.
    assert.ok(!summary.some((r) => r.description === 'floor total, m'));
    assert.ok(!summary.some((r) => r.description === 'all floors, m'));
    const last = summary.at(-1);
    assert.equal(last?.description, 'the building, m');
    assert.equal(last?.quantity, doc.building_total_m);
    assert.equal(
      formulas.get(`D${summary.length + 1}`),
      `SUMIF(C2:C${summary.length},"m",D2:D${summary.length})`,
    );
    assert.equal(
      formulas.get(`G${summary.length + 1}`),
      `SUM(G2:G${summary.length})`,
    );
  });

  it('writes a Hebrew Summary right to left, and other sheets from CSVs', async () => {
    writeFileSync(
      join(dir, 'risks.csv'),
      '﻿risk,where,metres,note\r\n' +
        'Clash with a beam,"L2, grid 4",12.5,=SUM(A1)\r\n' +
        'No riser on the plan,L1,,"said ""check"""\r\n',
    );
    writeFileSync(join(dir, 'open.csv'), 'question\nWhich fittings?\n');
    const doc = await ok(
      'bill',
      'l2-floor.json',
      '--lang',
      'he',
      '--storeys',
      'l2-floor=3',
      '--sheet',
      'סיכונים=risks.csv',
      '--sheet',
      'Open questions = open.csv',
      '--xlsx',
      'he-storeys.xlsx',
    );
    assert.equal(doc.building_total_m, 54);
    const xlsx = book('he-storeys.xlsx');
    assert.deepEqual(xlsx.names, [
      'כתב כמויות',
      'סיכום לבניין',
      'כיסוי',
      'פערים והנחות',
      'סיכונים',
      'Open questions',
    ]);
    assert.match(String(doc.workbook_sheets), /סיכונים 2, Open questions 1$/);
    const summary = xlsx.sheets.get('סיכום לבניין') ?? [];
    assert.equal(summary[0]?.[3], 'כמות');
    assert.deepEqual(summary[1], [
      'Cold water',
      'Ø25',
      "מ'",
      54,
      'l2-floor ×3',
      null,
      '',
    ]);
    assert.equal(summary[2]?.[0], 'סה"כ לבניין (מ\')');
    assert.equal(
      xlsx.formulas.get('סיכום לבניין')?.get('D2'),
      `'כתב כמויות'!F2*3`,
    );
    assert.equal(
      records(xlsx, 'כתב כמויות').find((r) => r.סעיף === null)?.הערות,
      'לקומה אחת; בסיכום לבניין הקומה נספרת 3 פעמים',
    );
    for (const n of [2, 5, 6])
      assert.match(
        xlsx.parts.get(`xl/worksheets/sheet${n}.xml`) ?? '',
        /rightToLeft="1"/,
      );
    // The CSV as it is: numbers as numbers, text that starts with = as text.
    assert.deepEqual(xlsx.sheets.get('סיכונים'), [
      ['risk', 'where', 'metres', 'note'],
      ['Clash with a beam', 'L2, grid 4', 12.5, '=SUM(A1)'],
      ['No riser on the plan', 'L1', null, 'said "check"'],
    ]);
    assert.equal(xlsx.formulas.get('סיכונים')?.size ?? 0, 0);
  });

  it('writes a Summary quantity too long for a formula as its value', async () => {
    const floors = Array.from({ length: 700 }, (_, i) => `F${i + 1}`);
    writeFileSync(
      join(dir, 'many.csv'),
      `floor,description,unit,quantity\n${floors.map((f) => `${f},Floor drain,each,2`).join('\n')}\n`,
    );
    const doc = await ok(
      'bill',
      'l2-floor.json',
      '--rows',
      'many.csv',
      '--storeys',
      'F1=3',
      '--xlsx',
      'many.xlsx',
    );
    assert.equal(doc.building_total_m, 18);
    const xlsx = book('many.xlsx');
    const drain = records(xlsx, 'Summary').findIndex(
      (r) => r.description === 'Floor drain',
    );
    assert.equal(records(xlsx, 'Summary')[drain]?.quantity, 2 * 3 + 2 * 699);
    assert.equal(xlsx.formulas.get('Summary')?.get(`D${drain + 2}`), undefined);
    assert.equal(xlsx.formulas.get('Summary')?.get('D2'), `'Bill'!F2`);
  });

  it('refuses a --sheet or --storeys it cannot write, naming why', async () => {
    writeFileSync(join(dir, 'one.csv'), 'a,b\n1,2\n');
    writeFileSync(join(dir, 'wide.csv'), 'a,b\n1,2,3\n');
    writeFileSync(join(dir, 'blank.csv'), '\n\n');
    const cases: Array<[string[], number, RegExp]> = [
      [
        ['--sheet', 'Bill=one.csv', '--sheet', 'Bill (drawing)=one.csv'],
        2,
        /--sheet 'Bill' takes the title of the bill's Bill sheet, and --sheet 'Bill \(drawing\)' the title the bill gives it then\. Give the bill's sheet a title with --own-title 'Bill=<title>'\./,
      ],
      [
        ['--own-title', 'Risks=one.csv'],
        2,
        /'Risks' is not a title the bill gives its own sheets: Bill, Summary, Rooms, Coverage, Unassigned, Gaps\./,
      ],
      [
        ['--lang', 'he', '--own-title', 'Risks=one'],
        2,
        /its own sheets: כתב כמויות, סיכום לבניין, חדרים, כיסוי, לא משויך, פערים והנחות\./,
      ],
      [
        ['--sheet', 'Risks=one.csv', '--sheet', 'risks=one.csv'],
        2,
        /'risks' is given twice/,
      ],
      [['--sheet', 'A/B=one.csv'], 2, /1-31 characters, without/],
      [['--sheet', `${'x'.repeat(32)}=one.csv`], 2, /1-31 characters/],
      [['--sheet', 'History=one.csv'], 2, /not History/],
      [['--sheet', 'one.csv'], 2, /--sheet takes a title and a CSV/],
      [['--sheet', 'Risks=missing.csv'], 1, /code: not_found/],
      [['--sheet', 'Risks=blank.csv'], 2, /is empty/],
      [['--sheet', 'Risks=wide.csv'], 2, /Row 2 of the --sheet 'Risks' file/],
      [
        ['--storeys', 'L9=4'],
        2,
        /--storeys names floor L9, which no summary or --rows row has\. The floors are: L1, L2\./,
      ],
      [['--storeys', 'L2=2.5'], 2, /whole number of storeys/],
      [['--storeys', 'L2=0'], 2, /whole number of storeys/],
      [['--storeys', 'L2'], 2, /whole number of storeys/],
      [['--storeys', 'L2=2', '--storeys', 'L2=3'], 2, /names floor L2 twice/],
    ];
    for (const [flags, code, pattern] of cases) {
      const args = ['bill', ...L1, ...flags, '--xlsx', 'refused.xlsx'];
      const r = await run(...args);
      assert.equal(r.code, code, `${args.join(' ')}: ${r.stdout}`);
      assert.match(r.stdout, pattern, args.join(' '));
      assert.doesNotMatch(r.stdout.split('usage:')[0] ?? '', /missing\.csv/);
    }
    assert.throws(() => readFileSync(join(dir, 'refused.xlsx')));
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

  it('takes summaries and overlaps only as the tool saved them, also with --force', async () => {
    writeFileSync(join(dir, 'site.pdf'), generalPlan());
    writeFileSync(join(dir, 'building.pdf'), buildingSheet());
    await ok('summary', 'site.pdf', '--save', 'site.json');
    await ok('summary', 'building.pdf', '--save', 'building.json');
    await ok('overlap', 'site.pdf', 'building.pdf', '--save', 'site-o.json');
    for (const file of ['site.json', 'building.json', 'site-o.json']) {
      const doc = saved(file);
      assert.match(String(doc.sealed), /^[0-9a-f]{32}$/, file);
      assert.equal(Object.keys(doc).at(-1), 'sealed', file);
    }
    const args = ['S=site.json', 'S=building.json', '--overlap', 'site-o.json'];
    const doc = await ok('bill', ...args, '--xlsx', 'sealed.xlsx');
    assert.ok(Number(rowsOf(doc, 'floors')[0]?.unassigned_m) > 0);
    assert.equal(
      rowsOf(doc, 'checks').find((c) => c.check === 'coverage')?.result,
      'pass',
    );

    // One total changed, the seal removed, the seal kept on other content.
    const site = saved('site.json');
    const totals = site.totals as Record<string, number>;
    writeFileSync(
      join(dir, 'site-edited.json'),
      JSON.stringify({ ...site, totals: { ...totals, assigned: 1 } }),
    );
    const { sealed: _s, ...unsealed } = site;
    writeFileSync(join(dir, 'site-unsealed.json'), JSON.stringify(unsealed));
    const overlap = saved('site-o.json');
    const net = overlap.totals as Record<string, number>;
    writeFileSync(
      join(dir, 'site-o-edited.json'),
      JSON.stringify({ ...overlap, totals: { ...net, net_m: 1 } }),
    );
    const { sealed: _o, ...bare } = overlap;
    writeFileSync(join(dir, 'site-o-unsealed.json'), JSON.stringify(bare));
    const route =
      /bill takes saved summaries unchanged: file a colour with --assign '#rrggbb=<system>', add counts with --rows, give a typical floor --storeys, add other sheets with --sheet, and run summary again to change what it measures\./;
    const cases: Array<[string[], RegExp]> = [
      [
        ['S=site-edited.json', 'S=building.json'],
        /Summary 1 \(site-edited\.json\) was changed after `drawing-axi summary --save` wrote it\./,
      ],
      [
        ['S=building.json', 'S=site-unsealed.json'],
        /Summary 2 \(site-unsealed\.json\) carries no seal, so it was not written by `drawing-axi summary --save` of this version; save it again\./,
      ],
      [
        ['S=site.json', 'S=building.json', '--overlap', 'site-o-edited.json'],
        /Overlap 1 \(site-o-edited\.json\) was changed after `drawing-axi overlap --save` wrote it\. bill takes saved overlaps unchanged; run overlap again to change what it nets\./,
      ],
      [
        ['S=site.json', 'S=building.json', '--overlap', 'site-o-unsealed.json'],
        /Overlap 1 \(site-o-unsealed\.json\) carries no seal/,
      ],
    ];
    for (const [flags, pattern] of cases)
      for (const force of [[], ['--force']]) {
        const all = ['bill', ...flags, ...force, '--xlsx', 'unsealed.xlsx'];
        const r = await run(...all);
        assert.equal(r.code, 1, `${all.join(' ')}: ${r.stdout}`);
        assert.match(r.stdout, /code: unsupported/, all.join(' '));
        assert.match(r.stdout, pattern, all.join(' '));
        if (flags[0] === 'S=site-edited.json') assert.match(r.stdout, route);
      }
    assert.throws(() => readFileSync(join(dir, 'unsealed.xlsx')));
    // A summary saved again with the same content is taken again.
    writeFileSync(
      join(dir, 'site-again.json'),
      `${JSON.stringify(site, null, 2)}\n`,
    );
    await ok('bill', 'S=site-again.json', '--xlsx', 'again.xlsx');
  });

  it('counts a floor named as a range once per storey, unless --storeys names it', async () => {
    const args = [
      'bill',
      '6-9=l1-floor.json',
      '6-9=l1-ceiling.json',
      'Level 10–12=l2-floor.json',
      '--overlap',
      'l1-overlap.json',
    ];
    const doc = await ok(...args, '--xlsx', 'ranges.xlsx');
    assert.equal(
      doc.storeys_from_floor_names,
      '6-9=4, Level 10–12=3; the Summary sheet counts each floor that often. A sheet that stands for one storey is named by that storey, not by a range.',
    );
    const floors = rowsOf(doc, 'floors');
    assert.deepEqual(
      floors.map((f) => [f.floor, f.storeys]),
      [
        ['6-9', 4],
        ['Level 10–12', 3],
      ],
    );
    const l1 = Number(floors[0]?.length_m);
    const l2 = Number(floors[1]?.length_m);
    assert.equal(doc.building_total_m, Math.round((4 * l1 + 3 * l2) * 10) / 10);
    assert.ok(book('ranges.xlsx').names.includes('Summary'));

    // --storeys may raise a range floor's count; the others still count by
    // name.
    const set = await ok(
      ...args,
      '--storeys',
      '6-9=6',
      '--xlsx',
      'ranges-set.xlsx',
    );
    assert.equal(
      set.storeys_from_floor_names,
      'Level 10–12=3; the Summary sheet counts each floor that often. A sheet that stands for one storey is named by that storey, not by a range.',
    );
    assert.deepEqual(
      rowsOf(set, 'floors').map((f) => f.storeys),
      [6, 3],
    );

    // It may not lower it: a sheet that stands for one storey is named by it.
    for (const lower of ['6-9=1', '6-9=3']) {
      const refused = await run(
        ...args,
        '--storeys',
        lower,
        '--xlsx',
        'ranges-lower.xlsx',
      );
      assert.equal(refused.code, 2);
      assert.match(
        String(body(refused.stdout).message),
        /^6-9 names 4 storeys, and --storeys gives it [13]\. If the sheet stands for one storey, name that storey as the floor\.$/,
      );
    }

    // Floors that do not name a range keep one storey and no Summary sheet.
    const plainDoc = await ok('bill', ...L1, '--xlsx', 'no-ranges.xlsx');
    assert.equal(plainDoc.storeys_from_floor_names, undefined);
    assert.ok(!book('no-ranges.xlsx').names.includes('Summary'));
  });

  it('reads a storey range from a floor name, and leaves other names alone', () => {
    const none = new Map<string, number>();
    const names = [
      '6-9',
      '05-12',
      'Floor 13 - 23',
      'קומה 11–15',
      'Level 2—3 typical',
      'B1-B5',
      'B1-5',
      'L6-9',
      '(7-8)',
      'L1',
      '9-6',
      '4-4',
      '1-200',
      'A-101-102',
      'roof',
    ];
    assert.deepEqual(
      [...storeysFromNames(names, none)],
      [
        ['6-9', 4],
        ['05-12', 8],
        ['Floor 13 - 23', 11],
        ['קומה 11–15', 5],
        ['Level 2—3 typical', 2],
        ['(7-8)', 2],
      ],
    );
    assert.deepEqual(
      [...storeysFromNames(['6-9', '05-12'], new Map([['6-9', 1]]))],
      [['05-12', 8]],
    );
  });

  it('files a colour by its pipe labels across the set, as --assign would', async () => {
    const colour = (hex: string, labels: string, length_m = 10) => ({
      selector: `(no layer)@${hex}`,
      length_m,
      runs: 1,
      share_pct: 0,
      labels,
      legend: false,
    });
    const sheet = (file: string, unassigned: object[]) => ({
      ...L2_FLOOR,
      file,
      totals: {
        ...L2_FLOOR.totals,
        unassigned: unassigned.length * 10,
      },
      unassigned,
    });
    save(
      'lab-a.json',
      sheet('lab-a.pdf', [
        colour('#112233', 'W1-Ø40; W1-Ø32'),
        colour('#445566', 'W1-Ø40; S2-Ø110'),
        colour('#778899', 'W3-Ø25'),
        colour('#aabbcc', 'W4-Ø25; W4-Ø32; W4-Ø40 and 2 more'),
        colour('#ddeeff', 'UP W5-Ø50; DN W5-Ø50'),
        colour('#123123', 'Kitchen; W6-Ø25; W6 ⌀32'),
        colour('#321321', 'W7-Ø25; W7-Ø32'),
        colour('#456456', 'W8-Ø25'),
      ]),
    );
    save(
      'lab-b.json',
      sheet('lab-b.pdf', [colour('#456456', 'w8-Ø32'), colour('#778899', '-')]),
    );
    const doc = await ok(
      'bill',
      'F1=lab-a.json',
      'F2=lab-b.json',
      '--assign',
      '#321321=Cold water',
      '--xlsx',
      'labels.xlsx',
    );
    assert.equal(
      doc.assigned_by_labels,
      "#112233=W1 (W1-Ø40, W1-Ø32); #123123=W6 (W6-Ø25, W6 ⌀32); #456456=W8 (W8-Ø25, w8-Ø32): each colour's own run labels name that system. Give --assign '#rrggbb=<system>' to file one otherwise.",
    );
    const total = rowsOf(doc, 'checks').find((c) => c.check === 'bill total');
    assert.equal(total?.result, 'pass');
    assert.match(
      String(total?.detail),
      /plus 50 m filed with --assign or by their labels/,
    );
    const bill = records(book('labels.xlsx'), 'Bill');
    const filed = (floor: string) =>
      bill
        .filter((r) => r.floor === floor && /^colour /.test(String(r.remarks)))
        .map((r) => [r.description, r.quantity, r.remarks]);
    assert.deepEqual(filed('F1'), [
      ['Cold water', 10, 'colour #321321, not in the legend'],
      ['W1', 10, 'colour #112233, not in the legend'],
      ['W6', 10, 'colour #123123, not in the legend'],
      ['W8', 10, 'colour #456456, not in the legend'],
    ]);
    assert.deepEqual(filed('F2'), [
      ['W8', 10, 'colour #456456, not in the legend'],
    ]);
    // Two codes, one label, a cut list and riser tags stay unassigned.
    assert.deepEqual(
      rowsOf(doc, 'floors').map((f) => f.unassigned_m),
      [40, 10],
    );

    // --assign files a colour its labels would have filed otherwise.
    const own = await ok(
      'bill',
      'F1=lab-a.json',
      'F2=lab-b.json',
      '--assign',
      '#112233=Hot water',
      '--xlsx',
      'labels-own.xlsx',
    );
    assert.match(String(own.assigned_by_labels), /^#123123=W6 .*#321321=W7/);
    assert.doesNotMatch(String(own.assigned_by_labels), /#112233/);
  });

  it('reads a system from pipe labels only when they agree', () => {
    const doc = (labels: string) => ({
      unassigned: [{ selector: 'P@#00aa00', labels }],
    });
    const filed = (...lists: string[]) => {
      const assign = new Map<string, string>();
      const { lines } = assignByLabels(lists.map(doc), assign);
      return [assign.get('#00aa00') ?? null, lines.length];
    };
    assert.deepEqual(filed('CW-P2-Ø40; CW-P2-Ø32'), ['CW-P2', 1]);
    assert.deepEqual(filed('SAN Ø110', 'san-Ø75'), ['SAN', 1]);
    assert.deepEqual(filed('W1-Ø40; W2-Ø40'), [null, 0]);
    assert.deepEqual(filed('W1-Ø40'), [null, 0]);
    assert.deepEqual(filed('W1-Ø40; W1-Ø40'), [null, 0]);
    assert.deepEqual(filed('W1-Ø40; W1-Ø32 and 1 more'), [null, 0]);
    assert.deepEqual(filed('W1-Ø40 UP; W1-Ø32 DN'), [null, 0]);
    assert.deepEqual(filed('Ø40; Ø32'), [null, 0]);
    assert.deepEqual(filed('-', '-'), [null, 0]);
    const given = new Map([['#00aa00', 'Cold water']]);
    assert.deepEqual(assignByLabels([doc('W1-Ø40; W1-Ø32')], given).lines, []);
    assert.equal(given.get('#00aa00'), 'Cold water');
  });

  it('refuses metres in --rows for a floor its summaries measure, unless vertical or stated', async () => {
    const rowsFile = (floor: string, basis: string) => {
      writeFileSync(
        join(dir, 'metres.csv'),
        'floor,description,size,unit,quantity,basis\n' +
          `${floor},Floor drain,,each,4,counted\n` +
          `${floor},Cold water,Ø25,m,12.5,${basis}\n`,
      );
      return run(
        'bill',
        ...L1,
        '--overlap',
        'l1-overlap.json',
        '--rows',
        'metres.csv',
        '--xlsx',
        'metres.xlsx',
        '--force',
      );
    };
    // Measured by hand, on a floor the summaries measure: refused, also when
    // the floor is written with another dash or spacing.
    for (const [floor, basis] of [
      ['L2', 'measured'],
      ['L2', ''],
      [' l2 ', 'from my own measure'],
    ]) {
      const r = await rowsFile(floor as string, basis as string);
      assert.equal(r.code, 2, r.stdout);
      assert.equal(
        body(r.stdout).message,
        'Row 3 of the --rows file gives metres for floor L2, which its summaries measure. Lengths come from the summaries. bill files a colour by its pipe labels; --assign files another colour or a layer. A riser or stack height takes basis vertical, and a length written on the sheet basis stated.',
      );
    }
    // A riser height or a length the sheet writes is the caller's to give.
    for (const basis of ['vertical', 'stated: 12.5 m on the section', 'אנכי']) {
      const r = await rowsFile('L2', basis);
      assert.equal(r.code, 0, r.stdout);
    }
    // A summary whose boxes left out all of its sheet's pipe still measures
    // its floor: counts pass, metres do not.
    save('l2-boxed-out.json', {
      ...L2_FLOOR,
      file: 'l2-boxed.pdf',
      totals: { assigned: 0, unassigned: 0, unassigned_share_pct: 0 },
      systems: [],
      sizes: [],
      excluded: [[0, 0, 2000, 2000]],
      excluded_m: 18,
    });
    writeFileSync(
      join(dir, 'boxed.csv'),
      'floor,description,size,unit,quantity,basis\n' +
        'L2,Floor drain,,each,4,counted\n' +
        'L2,Cold water,Ø25,m,12.5,measured\n',
    );
    const boxed = await run(
      'bill',
      'L2=l2-boxed-out.json',
      '--rows',
      'boxed.csv',
      '--xlsx',
      'boxed.xlsx',
    );
    assert.equal(boxed.code, 2, boxed.stdout);
    assert.match(
      String(body(boxed.stdout).message),
      /^Row 3 of the --rows file gives metres for floor L2, which its summaries measure\./,
    );
    writeFileSync(
      join(dir, 'boxed.csv'),
      'floor,description,size,unit,quantity,basis\nL2,Floor drain,,each,4,counted\n',
    );
    const counts = await ok(
      'bill',
      'L2=l2-boxed-out.json',
      '--rows',
      'boxed.csv',
      '--xlsx',
      'boxed.xlsx',
    );
    assert.equal(counts.set_total_m, 0);
    assert.equal(records(book('boxed.xlsx'), 'Coverage')[0]?.left_out_pct, 100);

    // A floor no summary measures takes metres as before.
    const other = await rowsFile('Roof', 'measured');
    assert.equal(other.code, 0, other.stdout);
    assert.equal(
      rowsOf(body(other.stdout), 'floors').find((f) => f.floor === 'Roof')
        ?.length_m,
      12.5,
    );
  });

  it('files a layer the summary lists by name, and refuses an --assign that files nothing', async () => {
    writeFileSync(join(dir, 'layered.pdf'), layeredSheet());
    await ok('summary', 'layered.pdf', '--save', 'layered.json');
    const plain = await ok('bill', 'F1=layered.json', '--xlsx', 'lay.xlsx');
    const sum = LAYERED.water_m + LAYERED.drain_m + LAYERED.gas_m;
    assert.equal(plain.set_total_m, sum);
    assert.equal(rowsOf(plain, 'floors')[0]?.unassigned_m, LAYERED.rain_m);
    const unassigned = records(book('lay.xlsx'), 'Unassigned');
    assert.equal(unassigned[0]?.colour, `${LAYERED.rainLayer}@#000000`);

    // A layer, its selector or its line style, as measure --group takes them.
    for (const key of [
      LAYERED.rainLayer,
      `${LAYERED.rainLayer}@#000000`,
      `${LAYERED.rainLayer}@#000000 w1.20 solid`,
    ]) {
      const doc = await ok(
        'bill',
        'F1=layered.json',
        '--assign',
        `${key}=Rain`,
        '--xlsx',
        'lay-filed.xlsx',
        '--force',
      );
      assert.equal(doc.set_total_m, sum + LAYERED.rain_m);
      assert.equal(rowsOf(doc, 'floors')[0]?.unassigned_m, 0);
      const rain = records(book('lay-filed.xlsx'), 'Bill').find(
        (r) => r.description === 'Rain',
      );
      assert.equal(rain?.quantity, LAYERED.rain_m);
      assert.equal(rain?.remarks, `layer ${key}, not in the legend`);
      assert.equal(
        rowsOf(doc, 'checks').find((c) => c.check === 'bill total')?.result,
        'pass',
      );
    }
    // The layer row's grey is the background's: a colour does not file it,
    // and an --assign that files nothing is refused.
    for (const key of ['#000000', 'NO-SUCH-LAYER']) {
      const r = await run(
        'bill',
        'F1=layered.json',
        '--assign',
        `${key}=Rain`,
        '--xlsx',
        'lay-none.xlsx',
      );
      assert.equal(r.code, 2, r.stdout);
      assert.match(
        String(body(r.stdout).message),
        /^--assign 1 names a (colour|layer) that no summary given lists under unassigned\./,
      );
    }
  });

  it('files the colour the summary note names by its labels', async () => {
    writeFileSync(
      join(dir, 'labelled.pdf'),
      layeredSheet({ labelledColour: true }),
    );
    const saved = await ok('summary', 'labelled.pdf', '--save', 'lab.json');
    assert.match(String(saved.unassigned_note), /bill files #cc00cc as W2 /);
    const doc = await ok('bill', 'F1=lab.json', '--xlsx', 'lab.xlsx');
    assert.match(String(doc.assigned_by_labels), /^#cc00cc=W2 \(/);
    assert.equal(rowsOf(doc, 'floors')[0]?.unassigned_m, LAYERED.rain_m);
  });

  it("says how many of a row's labels name the code it files under", () => {
    const doc = (labels: string, extra: object = {}) => ({
      unassigned: [{ selector: 'P@#00aa00', labels, ...extra }],
    });
    assert.deepEqual(
      labelFilings([doc('Kitchen; W1-Ø40; W1-Ø32; W1 UP')], new Map()),
      [
        {
          key: '#00aa00',
          code: 'W1',
          by: 'code',
          of: 2,
          total: 4,
          shown: ['W1-Ø40', 'W1-Ø32'],
          length: 0,
          labelledPct: null,
        },
      ],
    );
    // A layer row is filed by its layer, not by its grey.
    assert.equal(
      labelFilings(
        [doc('W1-Ø40; W1-Ø32', { selector: 'PIPES@#000000', layer: 'PIPES' })],
        new Map(),
      )[0]?.key,
      'PIPES',
    );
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

it('keeps a directly labelled size when filing a selector and leaves its other branch unsized', async () => {
  writeFileSync(join(dir, 'filed-size.pdf'), buildPdf(samplePages()));
  await ok('summary', 'filed-size.pdf', '--save', 'filed-size.json');
  await ok('bill', 'filed-size.json', '--xlsx', 'before-filing.xlsx');
  assert.equal(
    records(book('before-filing.xlsx'), 'Bill').some((r) => r.quantity === 9),
    false,
  );
  await ok(
    'bill',
    'filed-size.json',
    '--assign',
    '#0000ff=Water',
    '--xlsx',
    'filed-size.xlsx',
  );
  const lines = records(book('filed-size.xlsx'), 'Bill');
  const water = lines.find((r) => r.description === 'Water');
  assert.equal(water?.quantity, 9);
  assert.equal(water?.size, '3"');
  assert.equal(water?.labelled_m, 9);
  assert.ok(lines.some((r) => r.size === 'unsized' && r.quantity === 3));
});

it('files literal layers only for one fully supported run in the entire bill', async () => {
  writeFileSync(join(dir, 'literal.pdf'), buildPdf(samplePages()));
  await ok('summary', 'literal.pdf', '--save', 'literal.json');
  await ok(
    'bill',
    'literal.json',
    '--literal-layers',
    '--xlsx',
    'literal.xlsx',
    '--save',
    'audit.json',
  );
  const lines = records(book('literal.xlsx'), 'Bill');
  const row = lines.find((r) => r.description === 'WATER');
  assert.equal(row?.quantity, 9);
  assert.equal(row?.labelled_m, 9);
  assert.equal(row?.size, '3"');
  assert.match(String(row?.remarks), /W-3"/);
  assert.ok(lines.some((r) => r.quantity === 3 && r.size === 'unsized'));
  const result = saved('audit.json');
  assert.deepEqual(
    (result.replay as { flags: Record<string, unknown> }).flags[
      'literal-layers'
    ],
    true,
  );
  const original = saved('literal.json');
  const u = (original.unassigned as Record<string, unknown>[])[0];
  assert.ok(u);
  const page = { file: 'plan.pdf', page: 1, floor: 'F1', doc: original };
  const second = { ...page, floor: 'F2', file: 'plan-b.pdf' };
  assert.equal(layerEvidence([page, second], new Map()).literal.size, 0);
  assert.equal(
    layerEvidence([page], new Map([['#0000ff', 'Other']])).literal.size,
    0,
  );
  for (const extra of ['WALL@#aaaaaa', 'OTHER@#0000ff', 'WATER@#abcdef']) {
    const systems = [
      ...(original.systems as unknown[]),
      { selector: extra, legend: true },
    ];
    const doc = { ...original, systems };
    assert.equal(
      layerEvidence([{ ...page, doc }], new Map()).literal.size,
      0,
      extra,
    );
  }
  for (const [i, change] of [
    { runs: 2 },
    { labelled_m: 8.9 },
    { direct_size: null },
    { label_runs: [[1]] },
    { selector: 'WALL@#0000ff', labels: 'X-3"' },
    {
      run_labels: [
        { label: 'W-3"', labels: 1 },
        { label: 'X-3"', labels: 1 },
      ],
    },
  ].entries()) {
    const other = 'other-' + i;
    const file = { ...original, unassigned: [{ ...u, ...change }] };
    delete (file as Record<string, unknown>).sealed;
    writeFileSync(join(dir, other + '.json'), JSON.stringify(seal(file)));
    await ok(
      'bill',
      other + '.json',
      '--literal-layers',
      '--xlsx',
      other + '.xlsx',
    );
    assert.equal(
      records(book(other + '.xlsx'), 'Bill').some((r) => r.quantity === 9),
      false,
    );
  }
});

it('retains a competing printed legend colour after a system override', async () => {
  const page = samplePages()[0] as PageSpec;
  assert.ok(page.comments);
  page.content
    .layer('WATER')
    .pen(0xabcdef, 1.5)
    .line(1060, 210, 1120, 210)
    .end();
  page.comments.push({
    text: 'HOT WATER',
    x0: 1210,
    y0: 204,
    x1: 1350,
    y1: 216,
  });
  page.content.layer('WATER').pen(0xabcdef, 1.5).line(300, 800, 600, 800).end();
  writeFileSync(join(dir, 'competing.pdf'), buildPdf([page]));
  await ok(
    'summary',
    'competing.pdf',
    '--system',
    'HOT=WATER@#abcdef',
    '--save',
    'competing.json',
  );
  await ok(
    'bill',
    'competing.json',
    '--literal-layers',
    '--save',
    'competing-bill.json',
    '--xlsx',
    'competing.xlsx',
  );
  assert.equal(saved('competing-bill.json').literal_layers, undefined);
  assert.equal(
    records(book('competing.xlsx'), 'Bill').some(
      (r) => r.description === 'WATER',
    ),
    false,
  );
});

it('omits automatically billed runs from the numbered layer review', async () => {
  const page = samplePages()[0] as PageSpec;
  assert.ok(page.comments);
  page.content
    .layer('PIPE1')
    .pen(0xabcdef, 1.5)
    .line(1060, 210, 1120, 210)
    .end();
  page.comments.push({ text: 'Other', x0: 1210, y0: 204, x1: 1350, y1: 216 });
  for (const [y, size] of [
    [666, 30],
    [735, 40],
  ] as const) {
    page.content
      .layer('PIPE2')
      .pen(0x996655, 1.5)
      .line(300, y, 400, y)
      .line(420, y, 520, y)
      .end();
    page.comments.push({
      text: `CW-%%C${size}`,
      x0: 401,
      y0: y - 6,
      x1: 419,
      y1: y + 6,
    });
  }
  writeFileSync(join(dir, 'automatic.pdf'), buildPdf([page]));
  await ok('summary', 'automatic.pdf', '--save', 'automatic.json');
  await ok(
    'bill',
    'automatic.json',
    '--save',
    'automatic-bill.json',
    '--xlsx',
    'automatic.xlsx',
  );
  assert.ok(
    records(book('automatic.xlsx'), 'Bill').some((r) => r.description === 'CW'),
  );
  assert.equal(saved('automatic-bill.json').layer_review, undefined);
});

it('lists related numbered layers and contradictory labels by floor without filing them', () => {
  const uncertain = {
    selector: 'PIPE2@#bbbbbb',
    length_m: 10,
    labelled_m: 4,
    runs: 2,
    run_labels: [{ label: 'PIPE3-50', labels: 1 }],
  };
  const doc = {
    systems: [{ selector: 'pipe1@#aaaaaa', legend: true }],
    unassigned: [uncertain, { ...uncertain, selector: 'OTHER2@#bbbbbb' }],
  };
  const sheet = { file: 'floor.pdf', page: 2, floor: 'F2', doc };
  const { pending, literal } = layerEvidence([sheet], new Map());
  const review = pending(new Map(), new Map());
  assert.equal(literal.size, 0);
  assert.deepEqual(review, [
    {
      file: 'floor.pdf',
      page: 2,
      floor: 'F2',
      selector: uncertain.selector,
      gross_m: 10,
      labelled_m: 4,
      runs: 2,
      related_layers: ['PIPE1'],
      labels: uncertain.run_labels,
      conflicting_codes: ['PIPE3-50'],
    },
  ]);
  assert.equal(
    pending(new Map([['PIPE2@#bbbbbb', 'Named']]), new Map()).length,
    0,
  );
});

it('keeps a filed selector unsized if another run has no label or a different size', async () => {
  for (const kind of ['missing', 'different']) {
    const page = samplePages()[0] as PageSpec;
    page.content
      .layer('WATER')
      .pen(0x0000ff, 1.5)
      .line(420, 720, 473, 720)
      .line(493, 720, 550, 720)
      .end();
    if (kind === 'different')
      page.comments?.push({ text: 'W-4"', x0: 474, y0: 716, x1: 492, y1: 724 });
    const file = `partial-${kind}`;
    writeFileSync(join(dir, `${file}.pdf`), buildPdf([page]));
    await ok('summary', `${file}.pdf`, '--save', `${file}.json`);
    const rows = saved(`${file}.json`).unassigned as Record<string, unknown>[];
    const water = rows.find((r) => r.selector === 'WATER@#0000ff');
    assert.ok(water && Array.isArray(water.run_labels));
    assert.equal(water.runs, 2);
    assert.equal(water.direct_size, undefined);
    assert.equal(water.run_labels.length, kind === 'missing' ? 1 : 2);
    await ok(
      'bill',
      `${file}.json`,
      '--assign',
      '#0000ff=Water',
      '--xlsx',
      `${file}.xlsx`,
    );
    const line = records(book(`${file}.xlsx`), 'Bill').find(
      (r) => r.description === 'Water',
    );
    assert.equal(line?.size, 'unsized');
    assert.equal(line?.labelled_m, null);
  }
});

it('keeps selector deductions together on a netted detail even when a direct size is saved', async () => {
  save('labelled-detail.json', {
    ...L1_CEILING,
    unassigned: L1_CEILING.unassigned.map((u) => ({
      ...u,
      direct_size: 'Ø50',
    })),
  });
  await ok(
    'bill',
    'L1=l1-floor.json',
    'L1=labelled-detail.json',
    '--overlap',
    'l1-overlap.json',
    '--assign',
    '#888888=Grey water',
    '--xlsx',
    'deduct.xlsx',
  );
  const lines = records(book('deduct.xlsx'), 'Bill').filter(
    (r) => r.description === 'Grey water',
  );
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.quantity, 12);
  assert.equal(lines[0]?.counted_once_m, 6);
  assert.equal(lines[0]?.size, 'unsized');
});
