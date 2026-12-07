// `summary --exclude` refuses boxes that leave out all of a system's measured
// length on a sheet, unless each box that does lies in an area the summary
// read as no plan: the legend, a symbol key, or the title strip and margin
// outside the main view. A short run counts as much as a long one. Made-up
// sheets (test/fixtures/summary.ts) with a short Vent system, in two title
// strip layouts, and on a sheet with no frame, where --main-view names the
// plan's field.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import type { Content } from '../fixtures/pdf.ts';
import { plumbingSheet } from '../fixtures/summary.ts';
import { body, type Ran, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);

/** Points per metre at 1:100. */
const M100 = ((72 / 25.4) * 1000) / 100;
/** The Vent run: 1.5 m, inside the plan, along y = 195. */
const VENT_IN = { x0: 627, x1: 627 + 1.5 * M100, y: 195 };
/** A box 3 points high round it, as a hand-drawn box over one run is. */
const VENT_BOX = `${VENT_IN.x0 - 4},${VENT_IN.y - 1.5},${Math.ceil(VENT_IN.x1 + 4)},${VENT_IN.y + 1.5}`;

/** A legend row for Vent, and its one run where `at` says. */
const vent =
  (at: 'plan' | 'right strip' | 'bottom strip') =>
  (c: Content): void => {
    c.pen(0x8000c0, 1.2);
    c.line(900, 244, 950, 244);
    c.grey(0, 1);
    c.text('Vent', 960, 247, 9);
    c.pen(0x8000c0, 1.2);
    if (at === 'plan') c.line(VENT_IN.x0, VENT_IN.y, VENT_IN.x1, VENT_IN.y);
    else if (at === 'right strip') c.line(1000, 560, 1000 + 1.5 * M100, 560);
    else c.line(500, 790, 500 + 1.5 * M100, 790);
  };

before(() => {
  dir = tempDir();
  writeFileSync(
    join(dir, 'right.pdf'),
    plumbingSheet({ titleStrip: 'right', extra: vent('plan') }),
  );
  writeFileSync(
    join(dir, 'bottom.pdf'),
    plumbingSheet({ titleStrip: 'bottom', extra: vent('plan') }),
  );
  writeFileSync(
    join(dir, 'right-strip.pdf'),
    plumbingSheet({ titleStrip: 'right', extra: vent('right strip') }),
  );
  writeFileSync(
    join(dir, 'bottom-strip.pdf'),
    plumbingSheet({ titleStrip: 'bottom', extra: vent('bottom strip') }),
  );
  writeFileSync(
    join(dir, 'no-frame.pdf'),
    plumbingSheet({ extra: vent('plan') }),
  );
});

const REFUSAL =
  /^The boxes leave out all of Vent \(1\.5 m\) on this sheet\. Exclude only a legend, key plan or title area; file a false run with --assign\./;

describe('summary --exclude and whole systems', () => {
  for (const file of ['right.pdf', 'bottom.pdf'])
    it(`refuses a small box over a short system's only run in the plan (${file})`, async () => {
      const r = await run('summary', file, '--exclude', VENT_BOX);
      assert.equal(r.code, 2, r.stdout);
      const doc = body(r.stdout);
      assert.match(String(doc.message), REFUSAL);
      assert.equal(doc.code, 'usage');
    });

  it('measures the short system when no box covers it', async () => {
    const r = await run('summary', 'right.pdf');
    assert.equal(r.code, 0, r.stdout);
    const vent = rowsOf(body(r.stdout), 'systems').find(
      (s) => s.system === 'Vent',
    );
    assert.equal(vent?.length_m, 1.5);
  });

  it('takes a box that leaves part of each system', async () => {
    const r = await run('summary', 'right.pdf', '--exclude', '600,180,640,210');
    assert.equal(r.code, 0, r.stdout);
  });

  for (const file of ['right-strip.pdf', 'bottom-strip.pdf'])
    it(`takes a box in the title strip that holds all of a system (${file})`, async () => {
      const box =
        file === 'right-strip.pdf' ? '990,550,1060,570' : '490,780,560,800';
      const r = await run('summary', file, '--exclude', box);
      assert.equal(r.code, 0, r.stdout);
      assert.equal(
        rowsOf(body(r.stdout), 'systems').find((s) => s.system === 'Vent')
          ?.length_m ?? 0,
        0,
      );
    });

  it('takes a strip box that reaches a little into the plan, when the system it empties lies only in the strip', async () => {
    const r = await run(
      'summary',
      'right-strip.pdf',
      '--exclude',
      '860,550,1060,570',
    );
    assert.equal(r.code, 0, r.stdout);
    assert.equal(
      rowsOf(body(r.stdout), 'systems').find((s) => s.system === 'Vent')
        ?.length_m ?? 0,
      0,
    );
  });

  it('still takes boxes that leave out the whole drawing, for a counts-only summary', async () => {
    const r = await run('summary', 'right.pdf', '--exclude', '0,0,1191,842');
    assert.equal(r.code, 0, r.stdout);
    assert.match(
      String(body(r.stdout).excluded_pipe),
      /The boxes leave out the whole drawing/,
    );
  });

  it('refuses on a sheet with no frame, and says how to name the field', async () => {
    const r = await run('summary', 'no-frame.pdf', '--exclude', VENT_BOX);
    assert.equal(r.code, 2, r.stdout);
    const message = String(body(r.stdout).message);
    assert.match(message, REFUSAL);
    assert.match(
      message,
      /No main view was read on this sheet: give the plan's field with --main-view, and a box outside it is taken\.$/,
    );
  });

  it('takes the box once --main-view leaves it outside the plan', async () => {
    const r = await run(
      'summary',
      'no-frame.pdf',
      '--exclude',
      VENT_BOX,
      '--main-view',
      '0,230,1190,841',
    );
    assert.equal(r.code, 0, r.stdout);
  });
});
