// `bill` nets each floor's sheets on that floor's general sheet. A detail
// netted on another floor's general sheet, or the general sheet of a second
// overlap of one floor, is never laid on the floor's general sheet, so pipe
// drawn on both counts twice: the coverage check fails and names the sheet.
// Two conventions: a floor and its ceiling view at one scale (English
// headers, floors L1 and L2), and building-part sheets at twice the general
// sheet's scale (Hebrew headers, basement floors named by storey). A floor of
// one sheet, with no overlap, lacks the feature and passes.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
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
const save = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));
/** Coverage's sheet rows: its last row writes the filing rules. */
const coverageOf = (file: string, title = 'Coverage') =>
  records(readWorkbook(readFileSync(join(dir, file))), title).slice(0, -1);
const coverageCheck = (doc: Record<string, unknown>) =>
  rowsOf(doc, 'checks').find((c) => c.check === 'coverage');

const scale = (ratio: number) => ({
  ratio,
  pt_per_m: (72 / 25.4) * (1000 / ratio),
  basis: 'bar',
  text: `1:${ratio}, made up`,
});

/** A made-up summary of one sheet: one system, one size, `m` metres. */
const sheet = (file: string, m: number, ratio: number) => ({
  file,
  page: 1,
  scale: scale(ratio),
  totals: { assigned: m, unassigned: 0, unassigned_share_pct: 0 },
  systems: [
    { system: 'Cold water', length_m: m, runs: 1, selector: 'CW@#00ffff' },
  ],
  sizes: [
    {
      group: 'Cold water',
      size: 'Ø25',
      length_m: m,
      labelled_m: m,
      width_m: 0,
      runs: 1,
    },
  ],
  runs: [],
  unassigned: [],
  checks: [{ check: 'scale', result: 'pass', detail: 'bar agrees' }],
  not_read: [],
});

/**
 * A made-up overlap: each detail placed on `general` at the fit scale given
 * (1 for a view at the general sheet's scale, 0.5 for one drawn at twice
 * it), sharing `shared` of its `m` metres.
 */
const overlap = (
  general: string,
  generalM: number,
  details: Array<{ file: string; m: number; shared: number; fit: number }>,
) => ({
  general: { file: general, page: 1 },
  details: details.map((d) => ({
    file: d.file,
    page: 1,
    placed: true,
    detail_m: d.m,
    shared_m: d.shared,
    fit: { scale: d.fit, text: `scale ${d.fit}, made up; RMS 0.1 mm` },
  })),
  settings: { near_mm: 2, gap_mm: 8, min_mm: 6, systems: 'layers' },
  totals: {
    general_m: generalM,
    detail_m: details.reduce((a, d) => a + d.m, 0),
    shared_m: details.reduce((a, d) => a + d.shared, 0),
  },
  systems: [],
  runs: [],
});

before(() => {
  dir = realpathSync(fixtureFolder());
  // Floor and ceiling views at one scale.
  save('l1-floor.json', sheet('l1-floor.pdf', 80, 50));
  save('l1-ceiling.json', sheet('l1-ceiling.pdf', 40, 50));
  save('l1-riser.json', sheet('l1-riser.pdf', 20, 50));
  save('l1-shaft.json', sheet('l1-shaft.pdf', 10, 50));
  save('l2-floor.json', sheet('l2-floor.pdf', 60, 50));
  save('l2-ceiling.json', sheet('l2-ceiling.pdf', 30, 50));
  const ceiling = { file: 'l1-ceiling.pdf', m: 40, shared: 20, fit: 1 };
  const riser = { file: 'l1-riser.pdf', m: 20, shared: 10, fit: 1 };
  save('l1-ceiling-on-l1.json', overlap('l1-floor.pdf', 80, [ceiling]));
  save('l1-all-on-l1.json', overlap('l1-floor.pdf', 80, [ceiling, riser]));
  // L1's riser view netted on L2's ceiling, the only other general sheet.
  save('l1-riser-on-l2.json', overlap('l2-ceiling.pdf', 30, [riser]));
  save(
    'l2-on-l2.json',
    overlap('l2-floor.pdf', 60, [
      { file: 'l2-ceiling.pdf', m: 30, shared: 15, fit: 1 },
    ]),
  );
  // A second general sheet of L1, with its own detail.
  save(
    'l1-riser-general.json',
    overlap('l1-riser.pdf', 20, [
      { file: 'l1-shaft.pdf', m: 10, shared: 5, fit: 1 },
    ]),
  );
  // Building-part sheets at 1:50 over basement general sheets at 1:100.
  save('b1-general.json', sheet('b1-general.pdf', 600, 100));
  save('b1-part-a.json', sheet('b1-part-a.pdf', 250, 50));
  save('b1-part-b.json', sheet('b1-part-b.pdf', 200, 50));
  save('b2-general.json', sheet('b2-general.pdf', 900, 100));
  const partA = { file: 'b1-part-a.pdf', m: 250, shared: 200, fit: 0.5 };
  const partB = { file: 'b1-part-b.pdf', m: 200, shared: 150, fit: 0.5 };
  save('b1-parts-on-b2.json', overlap('b2-general.pdf', 900, [partA, partB]));
  save('b1-parts-on-b1.json', overlap('b1-general.pdf', 600, [partA, partB]));
});

describe('bill nets each floor on its own general sheet', () => {
  it("fails coverage for a detail netted on another floor's general sheet", async () => {
    const doc = await ok(
      'bill',
      'L1=l1-floor.json',
      'L1=l1-ceiling.json',
      'L1=l1-riser.json',
      'L2=l2-floor.json',
      'L2=l2-ceiling.json',
      '--overlap',
      'l1-ceiling-on-l1.json',
      '--overlap',
      'l2-on-l2.json',
      '--overlap',
      'l1-riser-on-l2.json',
      '--xlsx',
      'cross.xlsx',
    );
    const check = coverageCheck(doc);
    assert.equal(check?.result, 'fail');
    assert.equal(
      check?.detail,
      "l1-riser.pdf (L1) is netted on l2-ceiling.pdf (L2). Net every sheet of L1 in one overlap with L1's general sheet.",
    );
    assert.match(
      String((doc.help as string[])[0]),
      /^Run `drawing-axi overlap <general\.pdf> <detail\.pdf>/,
    );
    const rows = coverageOf('cross.xlsx');
    const riser = rows.find((r) => r.sheet === 'l1-riser.pdf');
    assert.equal(riser?.role, 'detail, on another floor');
    assert.equal(riser?.placed, 'yes');
    assert.equal(riser?.check, check?.detail);
    // Every other sheet is netted on its own floor's general sheet.
    for (const r of rows.filter((r) => r.sheet !== 'l1-riser.pdf'))
      assert.equal(r.check, 'pass', String(r.sheet));
  });

  it("passes when every sheet of the floor is netted on the floor's general sheet", async () => {
    const doc = await ok(
      'bill',
      'L1=l1-floor.json',
      'L1=l1-ceiling.json',
      'L1=l1-riser.json',
      'L2=l2-floor.json',
      'L2=l2-ceiling.json',
      '--overlap',
      'l1-all-on-l1.json',
      '--overlap',
      'l2-on-l2.json',
      '--xlsx',
      'same.xlsx',
    );
    assert.equal(coverageCheck(doc)?.result, 'pass');
    assert.deepEqual(
      coverageOf('same.xlsx').map((r) => [r.sheet, r.role, r.check]),
      [
        ['l1-floor.pdf', 'general', 'pass'],
        ['l1-ceiling.pdf', 'detail', 'pass'],
        ['l1-riser.pdf', 'detail', 'pass'],
        ['l2-floor.pdf', 'general', 'pass'],
        ['l2-ceiling.pdf', 'detail', 'pass'],
      ],
    );
  });

  it('fails coverage for the general sheet of a second overlap of one floor', async () => {
    const doc = await ok(
      'bill',
      'L1=l1-floor.json',
      'L1=l1-ceiling.json',
      'L1=l1-riser.json',
      'L1=l1-shaft.json',
      '--overlap',
      'l1-ceiling-on-l1.json',
      '--overlap',
      'l1-riser-general.json',
      '--xlsx',
      'second.xlsx',
    );
    const check = coverageCheck(doc);
    assert.equal(check?.result, 'fail');
    assert.equal(
      check?.detail,
      "l1-riser.pdf (L1) is the general sheet of another overlap than l1-floor.pdf, L1's general sheet: pipe drawn on both may be counted twice. Net every sheet of L1 in one overlap with L1's general sheet.",
    );
    assert.deepEqual(
      coverageOf('second.xlsx').map((r) => [r.sheet, r.role]),
      [
        ['l1-floor.pdf', 'general'],
        ['l1-ceiling.pdf', 'detail'],
        ['l1-riser.pdf', 'general, not netted'],
        ['l1-shaft.pdf', 'detail'],
      ],
    );
  });

  it('passes a sheet netted in turn on a detail of its own floor', async () => {
    // l1-riser is a detail of L1's general sheet and the general sheet of
    // the shaft's overlap: every sheet is placed in an overlap of L1.
    const doc = await ok(
      'bill',
      'L1=l1-floor.json',
      'L1=l1-ceiling.json',
      'L1=l1-riser.json',
      'L1=l1-shaft.json',
      '--overlap',
      'l1-all-on-l1.json',
      '--overlap',
      'l1-riser-general.json',
      '--xlsx',
      'chain.xlsx',
    );
    assert.equal(coverageCheck(doc)?.result, 'pass');
    assert.equal(
      coverageOf('chain.xlsx').find((r) => r.sheet === 'l1-riser.pdf')?.role,
      'detail',
    );
  });

  it('says so in Hebrew for building-part sheets at another scale', async () => {
    const cross = await ok(
      'bill',
      'מרתף 1=b1-general.json',
      'מרתף 1=b1-part-a.json',
      'מרתף 1=b1-part-b.json',
      'מרתף 2=b2-general.json',
      '--overlap',
      'b1-parts-on-b2.json',
      '--lang',
      'he',
      '--xlsx',
      'he-cross.xlsx',
    );
    const check = coverageCheck(cross);
    assert.equal(check?.result, 'fail');
    const detail = String(check?.detail);
    assert.match(detail, /^b1-general\.pdf: /);
    for (const part of ['b1-part-a.pdf', 'b1-part-b.pdf'])
      assert.ok(
        detail.includes(
          `${part} (מרתף 1) קוזז על b2-general.pdf (מרתף 2). יש לקזז כל גיליון של מרתף 1 בחפיפה אחת עם הגיליון הכללי של מרתף 1.`,
        ),
        part,
      );
    const roles = coverageOf('he-cross.xlsx', 'כיסוי').map(
      (r) => Object.values(r)[3],
    );
    assert.deepEqual(roles, [
      'לא קוזז',
      'פרט, בקומה אחרת',
      'פרט, בקומה אחרת',
      'כללי',
    ]);

    const same = await ok(
      'bill',
      'מרתף 1=b1-general.json',
      'מרתף 1=b1-part-a.json',
      'מרתף 1=b1-part-b.json',
      'מרתף 2=b2-general.json',
      '--overlap',
      'b1-parts-on-b1.json',
      '--lang',
      'he',
      '--xlsx',
      'he-same.xlsx',
    );
    assert.equal(coverageCheck(same)?.result, 'pass');
  });

  it('passes a floor of one sheet with no overlap', async () => {
    const doc = await ok(
      'bill',
      'L1=l1-floor.json',
      'L2=l2-floor.json',
      '--xlsx',
      'single.xlsx',
    );
    assert.equal(coverageCheck(doc)?.result, 'pass');
    assert.deepEqual(
      coverageOf('single.xlsx').map((r) => r.role),
      ['only sheet', 'only sheet'],
    );
  });
});
