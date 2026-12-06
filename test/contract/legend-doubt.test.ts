// A doubtful legend makes no system: `legend` says it is not confirmed,
// `summary` lists its lines as candidates and their colours as unassigned,
// and `summary --legend <box>` reads the rows the caller points at. Made-up
// sheets in test/fixtures/doubtful-legend.ts.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  furnitureSheet,
  LEFT,
  LINE_TAG_DUCT_M,
  LINE_TAGS,
  leftLegendSheet,
  lineTagsSheet,
  TAGS,
  tagsSheet,
} from '../fixtures/doubtful-legend.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]) => runBinary(args, dir);

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'tags.pdf'), tagsSheet());
  writeFileSync(join(dir, 'furniture.pdf'), furnitureSheet());
  writeFileSync(join(dir, 'left.pdf'), leftLegendSheet());
  writeFileSync(join(dir, 'imperial.pdf'), lineTagsSheet('imperial'));
  writeFileSync(join(dir, 'metric.pdf'), lineTagsSheet('metric'));
});

describe('a doubtful legend', () => {
  it('legend lists tags beside lines of one style, not confirmed', async () => {
    const r = await run('legend', 'tags.pdf', '--save', 'legend.json');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.match(String(doc.summary), /^legend not confirmed: 4 lines/);
    assert.match(String(doc.summary), /0 of 4 rows name a system/);
    assert.equal(doc.confirmed, 'no');
    assert.deepEqual(
      rowsOf(doc, 'legend').map((x) => x.text),
      TAGS.captions,
    );
    assert.match(r.stdout, /summary <file\.pdf> --legend <x0,y0,x1,y1>/);
    const saved = JSON.parse(readFileSync(join(dir, 'legend.json'), 'utf8'));
    assert.equal(saved.confirmed, false);
    assert.ok(saved.confidence < 0.5, String(saved.confidence));
    assert.ok(saved.doubts.length > 0);
  });

  it('summary makes no system of it: its colours are unassigned', async () => {
    const r = await run('summary', 'tags.pdf', '--save', 'tags.json');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.match(
      String(doc.summary),
      /^1:50; legend not confirmed \(4 candidate lines\): no system measured;/,
    );
    assert.equal(doc.systems, undefined);
    assert.equal(doc.legend_box, undefined);
    const saved = JSON.parse(readFileSync(join(dir, 'tags.json'), 'utf8'));
    assert.deepEqual(saved.systems, []);
    assert.deepEqual(saved.legend, []);
    assert.equal(saved.legend_confirmed, false);
    assert.equal(saved.legend_candidates.length, 4);
    assert.equal(saved.totals.assigned, 0);
    // The plan's duct, in both styles, is listed apart, with the tags'
    // own short lines: no box is left out for a legend not confirmed.
    const byStyle = new Map<string, number>(
      saved.unassigned.map((u: { selector: string; length_m: number }) => [
        u.selector,
        u.length_m,
      ]),
    );
    const duct = byStyle.get('M-DUCT@#ff0000') ?? 0;
    const box = byStyle.get('M-DUCT-BOX@#00a000') ?? 0;
    assert.ok(duct >= TAGS.duct_m && duct < TAGS.duct_m + 4, String(duct));
    assert.ok(box >= TAGS.box_m && box < TAGS.box_m + 2, String(box));
    const check = saved.checks.find(
      (c: { check: string }) => c.check === 'legend',
    );
    assert.equal(check.result, 'fail');
    assert.match(check.detail, /legend not confirmed/);
    assert.match(check.next, /--legend/);
  });

  it('summary --legend reads the rows in the box the caller gives', async () => {
    const r = await run(
      'summary',
      'tags.pdf',
      '--legend',
      TAGS.box,
      '--save',
      'given.json',
    );
    assert.equal(r.code, 0, r.stdout);
    const saved = JSON.parse(readFileSync(join(dir, 'given.json'), 'utf8'));
    assert.equal(saved.legend_given, TAGS.box);
    assert.equal(saved.legend_confirmed, undefined);
    assert.equal(saved.totals.assigned, TAGS.duct_m + TAGS.box_m);
    assert.deepEqual(
      saved.systems.map((s: { selector: string }) => s.selector).sort(),
      ['M-DUCT-BOX@#00a000', 'M-DUCT@#ff0000'],
    );
  });

  it('labels --count leaves no box out for it, as summary does', async () => {
    const r = await run('labels', 'tags.pdf', '--count', 'VD');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(rowsOf(doc, 'counts')[0]?.count, 1);
    assert.equal(doc.legend_box, undefined);
  });

  it('summary --legend takes a box of four numbers', async () => {
    const r = await run('summary', 'tags.pdf', '--legend', '1,2,3');
    assert.equal(r.code, 2);
    assert.match(r.stdout, /--legend takes four numbers/);
  });
});

// Duct tags whose rows came to exactly the legend's line: an airflow tag's
// code named its row, and an airflow in a style of its own scored a half.
describe('duct tags at the legend line', () => {
  for (const convention of ['imperial', 'metric'] as const) {
    const pdf = `${convention}.pdf`;
    const { captions, box } = LINE_TAGS[convention];
    it(`legend does not confirm them: they are tags (${convention})`, async () => {
      const r = await run('legend', pdf, '--save', `${convention}-l.json`);
      assert.equal(r.code, 0, r.stdout);
      const doc = body(r.stdout);
      assert.match(String(doc.summary), /^legend not confirmed: 3 lines/);
      assert.match(
        String(doc.summary),
        /3 of 3 rows are tags, a flow or a duct size, not a system/,
      );
      assert.deepEqual(
        rowsOf(doc, 'legend').map((x) => x.text),
        captions,
      );
      const saved = JSON.parse(
        readFileSync(join(dir, `${convention}-l.json`), 'utf8'),
      );
      assert.equal(saved.confirmed, false);
      assert.equal(saved.confidence, 0);
    });

    it(`summary makes no system of them: both duct styles are unassigned (${convention})`, async () => {
      const r = await run('summary', pdf, '--save', `${convention}-s.json`);
      assert.equal(r.code, 0, r.stdout);
      assert.match(
        String(body(r.stdout).summary),
        /^1:50; legend not confirmed \(3 candidate lines\): no system measured;/,
      );
      const saved = JSON.parse(
        readFileSync(join(dir, `${convention}-s.json`), 'utf8'),
      );
      assert.deepEqual(saved.systems, []);
      assert.equal(saved.legend_confirmed, false);
      assert.equal(saved.totals.assigned, 0);
      const byStyle = new Map<string, number>(
        saved.unassigned.map((u: { selector: string; length_m: number }) => [
          u.selector,
          u.length_m,
        ]),
      );
      const first = byStyle.get('M-DUCT@#ff0000') ?? 0;
      const second = byStyle.get('M-DUCT-EXH@#00a000') ?? 0;
      assert.ok(first >= LINE_TAG_DUCT_M.first, String(first));
      assert.ok(second >= LINE_TAG_DUCT_M.second, String(second));
    });

    it(`summary --legend still reads them when the caller points at them (${convention})`, async () => {
      const r = await run(
        'summary',
        pdf,
        '--legend',
        box,
        '--save',
        `${convention}-g.json`,
      );
      assert.equal(r.code, 0, r.stdout);
      const saved = JSON.parse(
        readFileSync(join(dir, `${convention}-g.json`), 'utf8'),
      );
      assert.equal(saved.legend_given, box);
      assert.equal(
        saved.totals.assigned,
        LINE_TAG_DUCT_M.first + LINE_TAG_DUCT_M.second,
      );
    });
  }
});

describe('a legend on the layers of a referenced file', () => {
  it('is no legend: its lines are candidates, and every colour is unassigned', async () => {
    const legend = await run('legend', 'furniture.pdf', '--save', 'fl.json');
    assert.match(
      String(body(legend.stdout).summary),
      /^legend not confirmed: 3 lines .*confidence 0 under 0\.5 \(no line passes the tests of a legend row: 3 on layers of referenced files\)/,
    );
    const fl = JSON.parse(readFileSync(join(dir, 'fl.json'), 'utf8'));
    assert.equal(fl.confirmed, false);
    assert.equal(fl.confidence, 0);
    const r = await run('summary', 'furniture.pdf', '--save', 'furn.json');
    const saved = JSON.parse(readFileSync(join(dir, 'furn.json'), 'utf8'));
    assert.deepEqual(saved.systems, []);
    assert.equal(saved.legend_confirmed, false);
    assert.deepEqual(
      saved.legend_candidates.map((c: { text: string }) => c.text),
      ['SOFA', 'TABLE', 'BENCH'],
    );
    assert.equal(saved.totals.assigned, 0);
    assert.ok(
      saved.unassigned.some(
        (u: { selector: string; length_m: number }) =>
          u.selector === 'P-CW@#0040d9' && u.length_m === 10,
      ),
    );
    assert.match(
      String(body(r.stdout).summary),
      /legend not confirmed \(3 candidate lines\): no system measured/,
    );
  });
});

describe('a real legend written right to left', () => {
  it('is confirmed, and each system is its stated length', async () => {
    const legend = await run('legend', 'left.pdf', '--save', 'left-l.json');
    assert.match(String(body(legend.stdout).summary), /^3 legend lines/);
    const saved = JSON.parse(readFileSync(join(dir, 'left-l.json'), 'utf8'));
    assert.equal(saved.confirmed, true);
    assert.equal(saved.confidence, 1);
    const r = await run('summary', 'left.pdf', '--save', 'left.json');
    const sum = JSON.parse(readFileSync(join(dir, 'left.json'), 'utf8'));
    assert.deepEqual(
      sum.systems.map((s: { system: string; length_m: number }) => [
        s.system,
        s.length_m,
      ]),
      LEFT.rows.map(([caption, , , m]) => [caption, m]),
    );
    assert.match(String(body(r.stdout).summary), /^1:50; 3 systems 28 m;/);
  });
});
