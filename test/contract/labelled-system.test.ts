// A run labelled with its system is that system's pipe, whatever its drawn
// width. `summary --empties <system>` is refused for a system whose runs on
// the sheet carry labels of its own, and so are boxes inside the main view
// that leave out --cut-share (50%) or more of such a system's length there.
// Made-up sheets (test/fixtures/summary.ts) with an extra system drawn in
// two runs, 7 m and 4 m, in two labelling conventions: tags that start with
// the system's code (SW-1, SW-2, SWØ100 UP) and size labels written along the
// run with no code (Ø75). Each on a sheet with a right and with a bottom
// title strip; the same system with no labels of its own is still cut as
// before, and emptied with a reason, its runs being in its legend style.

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
/** The long run: 7 m along y = 507. */
const LONG = { x0: 542, x1: 542 + 7 * M100, y: 507 };
/** The short run: 4 m down x = 755. */
const SHORT = { x: 755, y0: 167, y1: 167 + 4 * M100 };
/** A box a few mm high over the long run, as one drawn by eye is: 64% of the system. */
const LONG_BOX = `${LONG.x0 - 4},${LONG.y - 5},${Math.ceil(LONG.x1 + 4)},${LONG.y + 5}`;
/** A box a few mm wide over the short run: 36% of the system. */
const SHORT_BOX = `${SHORT.x - 5},${SHORT.y0 - 4},${SHORT.x + 5},${Math.ceil(SHORT.y1 + 4)}`;
/** A part of the plan round the long run, 200 by 160 points (71 by 56 mm). */
const PART = '530,420,790,600';

type Labels = 'tags' | 'sizes' | 'marks' | 'none';

/** A legend row for the system, its two runs, and its labels as `labels` says. */
const sw =
  (labels: Labels) =>
  (c: Content): void => {
    c.pen(0x00a0a0, 1.2);
    c.line(900, 270, 950, 270);
    c.grey(0, 1);
    c.text(
      labels === 'tags' || labels === 'marks'
        ? 'SW - Storm water'
        : 'Storm water',
      960,
      273,
      9,
    );
    c.pen(0x00a0a0, 1.2);
    c.line(LONG.x0, LONG.y, LONG.x1, LONG.y);
    c.line(SHORT.x, SHORT.y0, SHORT.x, SHORT.y1);
    c.grey(0, 1);
    if (labels === 'tags') {
      c.text('SW-1', LONG.x0 + 20, LONG.y - 12, 7);
      c.text('SW-2', SHORT.x + 8, SHORT.y0 + 30, 7);
      c.text('SWØ100 UP', LONG.x1 - 40, LONG.y + 16, 7);
    } else if (labels === 'marks') {
      // The code alone, as a mark beside a symbol: no tag or size.
      c.text('SW', LONG.x0 + 20, LONG.y - 12, 7);
      c.text('SW', SHORT.x + 8, SHORT.y0 + 30, 7);
    } else if (labels === 'sizes') {
      c.text('Ø75', LONG.x0 + 60, LONG.y - 1.5, 7);
      c.text('Ø75', LONG.x0 + 140, LONG.y - 1.5, 7);
    }
  };

const files: Array<[string, Labels, 'right' | 'bottom']> = [
  ['tags-right.pdf', 'tags', 'right'],
  ['tags-bottom.pdf', 'tags', 'bottom'],
  ['sizes-right.pdf', 'sizes', 'right'],
  ['sizes-bottom.pdf', 'sizes', 'bottom'],
  ['none-right.pdf', 'none', 'right'],
  ['none-bottom.pdf', 'none', 'bottom'],
  ['marks-right.pdf', 'marks', 'right'],
];

before(() => {
  dir = tempDir();
  for (const [file, labels, titleStrip] of files)
    writeFileSync(
      join(dir, file),
      plumbingSheet({ titleStrip, extra: sw(labels) }),
    );
});

const nameOf = (labels: Labels): string =>
  labels === 'tags' || labels === 'marks' ? 'SW - Storm water' : 'Storm water';

const EMPTIES_REFUSED = (name: string) =>
  new RegExp(
    `^${name.replace(/[-]/g, '\\$&')} carries \\d+ of its own labels on this sheet \\(.+\\); a labelled run or band is that system's pipe whatever its drawn width\\. File doubts as a question; --empties takes only a system with no labels of its own\\.$`,
  );

describe('summary and a system labelled on its own runs', () => {
  for (const [file, labels] of files.filter(
    ([, l]) => l === 'tags' || l === 'sizes',
  ))
    it(`measures it, 11 m in two runs (${file})`, async () => {
      const r = await run('summary', file);
      assert.equal(r.code, 0, r.stdout);
      const row = rowsOf(body(r.stdout), 'systems').find(
        (s) => s.system === nameOf(labels),
      );
      assert.equal(row?.length_m, 11);
    });

  for (const [file, labels] of files.filter(
    ([, l]) => l === 'tags' || l === 'sizes',
  ))
    it(`refuses --empties for it, and names its labels (${file})`, async () => {
      const r = await run(
        'summary',
        file,
        '--exclude',
        LONG_BOX,
        '--exclude',
        SHORT_BOX,
        '--empties',
        nameOf(labels),
      );
      assert.equal(r.code, 2, r.stdout);
      const doc = body(r.stdout);
      assert.equal(doc.code, 'usage');
      assert.match(String(doc.message), EMPTIES_REFUSED(nameOf(labels)));
      const named = /\(([^)]+)\);/.exec(String(doc.message))?.[1] ?? '';
      assert.deepEqual(
        named.split(', ').sort(),
        labels === 'tags' ? ['SW-1', 'SW-2', 'SWØ100 UP'] : ['Ø75'],
      );
    });

  it('refuses --empties for it even when the boxes leave some of it', async () => {
    const r = await run(
      'summary',
      'tags-right.pdf',
      '--exclude',
      SHORT_BOX,
      '--empties',
      'sw - storm water',
    );
    assert.equal(r.code, 2, r.stdout);
    assert.match(
      String(body(r.stdout).message),
      EMPTIES_REFUSED('SW - Storm water'),
    );
  });

  // Its runs are drawn in its legend sample's style: --empties takes them
  // only under --legend-style-m (test/contract/empties-style.test.ts).
  it('takes --empties with a reason for a system whose code is written alone, with no number or size', async () => {
    const r = await run(
      'summary',
      'marks-right.pdf',
      '--exclude',
      LONG_BOX,
      '--exclude',
      SHORT_BOX,
      '--empties',
      'SW - Storm water=a test reason',
      '--legend-style-m',
      '20',
    );
    assert.equal(r.code, 0, r.stdout);
  });

  for (const file of ['none-right.pdf', 'none-bottom.pdf'])
    it(`takes --empties with a reason for the same system with no labels of its own (${file})`, async () => {
      const plain = await run(
        'summary',
        file,
        '--exclude',
        LONG_BOX,
        '--exclude',
        SHORT_BOX,
        '--empties',
        'Storm water=a test reason',
      );
      assert.equal(plain.code, 2, plain.stdout);
      assert.match(
        String(body(plain.stdout).message),
        /^Storm water is drawn in its legend style here \(11 m in 2 runs/,
      );
      const r = await run(
        'summary',
        file,
        '--exclude',
        LONG_BOX,
        '--exclude',
        SHORT_BOX,
        '--empties',
        'Storm water=a test reason',
        '--legend-style-m',
        '20',
      );
      assert.equal(r.code, 0, r.stdout);
      assert.match(
        String(body(r.stdout).emptied),
        /^Storm water 11 m \(named by --empties: a test reason\)/,
      );
    });

  for (const [file, labels] of files.filter(
    ([, l]) => l === 'tags' || l === 'sizes',
  ))
    it(`refuses a box that leaves out half or more of it in the plan (${file})`, async () => {
      const r = await run('summary', file, '--exclude', LONG_BOX);
      assert.equal(r.code, 2, r.stdout);
      const message = String(body(r.stdout).message);
      assert.match(
        message,
        new RegExp(
          `^The boxes leave out 64% of ${nameOf(labels)} \\(7 of 11 m\\) in the plan, and it carries \\d+ of its own labels on this sheet \\(.+\\); a labelled run or band is that system's pipe whatever its drawn width\\.`,
        ),
      );
      assert.match(
        message,
        /--cut-share <percent> sets the share, default 50\.$/,
      );
    });

  for (const [file, labels] of files.filter(
    ([, l]) => l === 'tags' || l === 'sizes',
  ))
    it(`takes a box that leaves out less than half of it (${file})`, async () => {
      const r = await run('summary', file, '--exclude', SHORT_BOX);
      assert.equal(r.code, 0, r.stdout);
      const row = rowsOf(body(r.stdout), 'systems').find(
        (s) => s.system === nameOf(labels),
      );
      assert.equal(row?.length_m, 7);
    });

  it('takes the long box with a higher --cut-share, and refuses a share not in 1 to 100', async () => {
    const r = await run(
      'summary',
      'tags-right.pdf',
      '--exclude',
      LONG_BOX,
      '--cut-share',
      '70',
    );
    assert.equal(r.code, 0, r.stdout);
    const low = await run(
      'summary',
      'tags-right.pdf',
      '--exclude',
      SHORT_BOX,
      '--cut-share',
      '30',
    );
    assert.equal(low.code, 2, low.stdout);
    assert.match(
      String(body(low.stdout).message),
      /^The boxes leave out 36% of SW - Storm water \(4 of 11 m\)/,
    );
    for (const bad of ['0', '101', 'half']) {
      const b = await run('summary', 'tags-right.pdf', '--cut-share', bad);
      assert.equal(b.code, 2, b.stdout);
      assert.match(
        String(body(b.stdout).message),
        /^--cut-share takes a percent from 1 to 100/,
      );
    }
  });

  for (const file of ['none-right.pdf', 'none-bottom.pdf'])
    it(`takes the long box for the same system with no labels of its own (${file})`, async () => {
      const r = await run('summary', file, '--exclude', LONG_BOX);
      assert.equal(r.code, 0, r.stdout);
      const row = rowsOf(body(r.stdout), 'systems').find(
        (s) => s.system === 'Storm water',
      );
      assert.equal(row?.length_m, 4);
    });

  it('takes a box that splits off a part of the plan, labelled system or not', async () => {
    const r = await run('summary', 'tags-right.pdf', '--exclude', PART);
    assert.equal(r.code, 0, r.stdout);
    const row = rowsOf(body(r.stdout), 'systems').find(
      (s) => s.system === 'SW - Storm water',
    );
    assert.equal(row?.length_m, 4);
  });

  it('takes boxes outside the main view, in the title strip', async () => {
    const r = await run(
      'summary',
      'tags-bottom.pdf',
      '--exclude',
      '20,760,1171,822',
    );
    assert.equal(r.code, 0, r.stdout);
  });
});
