// Pipe outside the main view: `summary` lists the metres measured in a title
// strip or the margin, such as a key plan, with their box, and `bill`
// repeats the line until the box is excluded or confirmed as drawing with
// --main-view. No
// total changes. Made-up sheets in two layouts (test/fixtures/summary.ts),
// with and without a key plan.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { sealedOk } from '../../src/commands/common.ts';
import {
  KEY_PLAN,
  PLUMBING,
  plumbingSheet,
  TITLE_STRIP,
} from '../fixtures/summary.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]) => runBinary(args, dir);
const PLAN_M = PLUMBING.cold_m + PLUMBING.hot_m + PLUMBING.drain_m;

before(() => {
  dir = tempDir();
  writeFileSync(
    join(dir, 'right.pdf'),
    plumbingSheet({ keyPlan: true, titleStrip: 'right' }),
  );
  writeFileSync(
    join(dir, 'bottom.pdf'),
    plumbingSheet({ keyPlan: true, titleStrip: 'bottom' }),
  );
  writeFileSync(
    join(dir, 'right-none.pdf'),
    plumbingSheet({ titleStrip: 'right' }),
  );
  writeFileSync(
    join(dir, 'bottom-none.pdf'),
    plumbingSheet({ titleStrip: 'bottom' }),
  );
  writeFileSync(join(dir, 'no-frame.pdf'), plumbingSheet({ keyPlan: true }));
});

const summed = async (file: string, ...args: string[]) => {
  const json = file.replace(/\.pdf$/, '.json');
  const r = await run('summary', file, ...args, '--save', json, '--force');
  assert.equal(r.code, 0, r.stdout);
  return {
    doc: body(r.stdout),
    saved: JSON.parse(readFileSync(join(dir, json), 'utf8')),
  };
};
const length = (doc: Record<string, unknown>, system: string) =>
  rowsOf(doc, 'systems').find((x) => x.system === system)?.length_m;
const parts = (saved: Record<string, unknown>) =>
  (saved.outside_view ?? []) as Array<{
    side: string;
    box: number[];
    length_m: number;
    groups: Array<{ group: string; length_m: number }>;
  }>;

describe('summary: pipe outside the main view', () => {
  it('lists a key plan in a title strip on the right, with its box, and changes no total', async () => {
    const { doc, saved } = await summed('right.pdf');
    const [part, ...more] = parts(saved);
    assert.equal(more.length, 0);
    assert.equal(part?.side, 'right');
    // From the strip's line to the sheet's edge, the whole height.
    assert.deepEqual(part?.box, [TITLE_STRIP.right_x, 0, 1191, 842]);
    // The key plan's cold and hot runs, and its orange frame, unassigned.
    const keyM = KEY_PLAN.cold_m + KEY_PLAN.hot_m + KEY_PLAN.frame_m;
    assert.ok(
      Math.abs((part?.length_m ?? 0) - keyM) < 0.2,
      String(part?.length_m),
    );
    assert.deepEqual(
      part?.groups.map((g) => g.group),
      [KEY_PLAN.colour, 'Cold water', 'Hot water'],
    );
    // Every total is as before: the key plan's runs are still measured.
    assert.equal(length(doc, 'Cold water'), PLUMBING.cold_m + KEY_PLAN.cold_m);
    assert.equal(length(doc, 'Hot water'), PLUMBING.hot_m + KEY_PLAN.hot_m);
    assert.ok(sealedOk(saved));
    assert.equal(saved.main_view.basis, 'title strip');
    const box = part?.box.join(',');
    assert.match(
      String(doc.summary),
      / m outside the main view \(a key plan or title area\?\); /,
    );
    assert.match(
      String(doc.outside_view),
      new RegExp(
        `^${keyM.toFixed(0)}(\\.\\d)? m of measured pipe lies outside the main view \\(20,20,880,822, inside the drawing's frame, clear of its title strip\\): .* in the right part, box ${box} \\(.*\\)\\. A key plan or title area\\? Exclude it with --exclude ${box}, or confirm it is drawing with --main-view 20,0,1191,842$`,
      ),
    );
    const check = rowsOf(doc, 'checks').find((c) => c.check === 'main view');
    assert.equal(check?.result, 'look');
    // The check points at the line, which is printed whole.
    assert.match(String(check?.detail), /^\d+(\.\d)? m: see outside_view$/);
    const savedCheck = (
      saved.checks as Array<{ check: string; detail: string }>
    ).find((c) => c.check === 'main view');
    assert.equal(savedCheck?.detail, saved.outside_note);
  });

  it('lists a key plan in a title strip along the bottom', async () => {
    const { saved } = await summed('bottom.pdf');
    const [part, ...more] = parts(saved);
    assert.equal(more.length, 0);
    assert.equal(part?.side, 'bottom');
    assert.equal(part?.box[1], TITLE_STRIP.bottom_y);
    assert.equal(part?.box[3], 842);
    assert.equal(
      part?.length_m,
      TITLE_STRIP.bottom_cold_m + TITLE_STRIP.bottom_hot_m,
    );
    assert.deepEqual(part?.groups, [
      { group: 'Cold water', length_m: TITLE_STRIP.bottom_cold_m },
      { group: 'Hot water', length_m: TITLE_STRIP.bottom_hot_m },
    ]);
  });

  it('says nothing on a sheet whose strip holds no pipe', async () => {
    for (const file of ['right-none.pdf', 'bottom-none.pdf']) {
      const { doc, saved } = await summed(file);
      assert.equal(doc.outside_view, undefined, file);
      assert.equal('outside_view' in saved, false, file);
      assert.doesNotMatch(String(doc.summary), /main view/, file);
      assert.equal(
        rowsOf(doc, 'checks').some((c) => c.check === 'main view'),
        false,
        file,
      );
      assert.equal(saved.totals.assigned, PLAN_M, file);
    }
  });

  it('says nothing where no frame or strip line is drawn', async () => {
    const { doc, saved } = await summed('no-frame.pdf');
    assert.equal(doc.outside_view, undefined);
    assert.equal(saved.main_view, null);
  });

  it('stops listing a box once it is excluded or confirmed as drawing', async () => {
    const { saved: first } = await summed('right.pdf');
    const box = parts(first)[0]?.box.join(',') as string;
    const out = await summed('right.pdf', '--exclude', box);
    assert.equal(out.doc.outside_view, undefined);
    assert.equal(out.saved.totals.assigned, PLAN_M);
    // The view widened to take in the strip, as the line names it.
    const kept = await summed('right.pdf', '--main-view', '20,0,1191,842');
    assert.equal(kept.doc.outside_view, undefined);
    assert.equal(kept.saved.main_view.basis, 'given');
    assert.equal(kept.saved.totals.assigned, first.totals.assigned);
  });

  it('takes the main view the caller gives', async () => {
    const { saved } = await summed(
      'no-frame.pdf',
      '--main-view',
      '0,0,880,842',
    );
    assert.equal(saved.main_view.basis, 'given');
    assert.equal(parts(saved)[0]?.box.join(','), '880,0,1191,842');
  });
});

describe('bill: pipe outside the main view', () => {
  it('repeats the line on Coverage and in a check until the box is excluded', async () => {
    const { saved } = await summed('right.pdf');
    const box = parts(saved)[0]?.box.join(',') as string;
    const r = await run(
      'bill',
      'L1=right.json',
      'L2=bottom-none.json',
      '--xlsx',
      'bill.xlsx',
      '--force',
    );
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    const check = rowsOf(doc, 'checks').find((c) => c.check === 'main view');
    assert.equal(check?.result, 'look');
    assert.match(
      String(check?.detail),
      new RegExp(
        `^1 sheet measure.* right\\.pdf .* m at ${box}\\. A key plan or title area\\?`,
      ),
    );
    const coverage = records(
      readWorkbook(readFileSync(join(dir, 'bill.xlsx'))),
      'Coverage',
    );
    assert.equal(coverage[0]?.outside_main_view, saved.outside_note);
    assert.equal(coverage[1]?.outside_main_view, null);

    await summed('right.pdf', '--exclude', box);
    const again = await run(
      'bill',
      'L1=right.json',
      'L2=bottom-none.json',
      '--xlsx',
      'bill2.xlsx',
      '--force',
    );
    assert.equal(again.code, 0, again.stdout);
    const doc2 = body(again.stdout);
    assert.equal(
      rowsOf(doc2, 'checks').some((c) => c.check === 'main view'),
      false,
    );
    const names = Object.keys(
      records(
        readWorkbook(readFileSync(join(dir, 'bill2.xlsx'))),
        'Coverage',
      )[0] ?? {},
    );
    assert.equal(names.includes('outside_main_view'), false);
  });
});
