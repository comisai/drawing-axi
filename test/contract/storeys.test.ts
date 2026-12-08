// `summary` from outside on made-up sheets: the storeys a level list names,
// read even where --exclude leaves its column out, and the tag series no
// legend label writes; a sheet with neither says nothing of them, and a
// --storey-box with none in it says so.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import type { Content } from '../fixtures/pdf.ts';
import { plumbingSheet } from '../fixtures/summary.ts';
import { body, fixtureFolder, type Ran, runBinary } from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  return body(r.stdout);
};

/** A level list in the corner, a tag on the plan, and one the legend writes. */
function marked(c: Content): void {
  c.grey(0, 1);
  ['5 Roof', '04', '03', '02', '01', '00', 'B1'].forEach((t, i) => {
    c.text(t, 20, 660 + i * 9, 7);
  });
  // Tags: an identifier over its size, in one frame.
  c.text('V1', 400, 440, 7);
  c.text('Ø110', 398, 449, 7);
  c.square(406, 443, 24);
  c.text('R1', 500, 440, 7);
  c.text('Ø110', 498, 449, 7);
  c.square(506, 443, 24);
  c.text('R1 rain riser', 960, 240, 9);
}

/** The level list again, with a use written beside its entries. */
function used(c: Content): void {
  marked(c);
  c.grey(0, 1);
  ['LOFTS', 'LOFTS', 'SHOPS'].forEach((t, i) => {
    c.text(t, 36, 669 + i * 9, 7);
  });
}

before(() => {
  dir = realpathSync(fixtureFolder());
  // A title block that names no floor: the storeys line says so.
  const title = 'PLUMBING PLAN';
  writeFileSync(join(dir, 'used.pdf'), plumbingSheet({ extra: used, title }));
  writeFileSync(
    join(dir, 'marked.pdf'),
    plumbingSheet({ extra: marked, title }),
  );
  writeFileSync(join(dir, 'plain.pdf'), plumbingSheet());
});

describe('summary storeys and tag series', () => {
  it('names the storeys of a level list, even in a box left out', async () => {
    const doc = await ok(
      'summary',
      'marked.pdf',
      '--exclude',
      '0,640,60,841',
      '--save',
      'marked.json',
    );
    assert.match(
      String(doc.storeys),
      /^00-04, B1, 5 Roof: 7 storeys at .* \(a level list, by its storey words\); no elevation written beside them; this sheet: no title names its floors/,
    );
    const saved = JSON.parse(readFileSync(join(dir, 'marked.json'), 'utf8'));
    assert.deepEqual(
      saved.storeys.map((s: { id: string }) => s.id),
      ['5', '4', '3', '2', '1', '0', 'B1'],
    );
    assert.equal(saved.storey_groups[0].how, 'storey words');
  });

  it('names the use written beside the entries of the level list', async () => {
    const doc = await ok('summary', 'used.pdf', '--save', 'used.json');
    assert.match(
      String(doc.storeys),
      /^00-04, B1, 5 Roof: 7 storeys at .*; no elevation written beside them; beside the entries: 03-04: LOFTS; 02: SHOPS; this sheet: no title names its floors/,
    );
    const saved = JSON.parse(readFileSync(join(dir, 'used.json'), 'utf8'));
    assert.deepEqual(
      saved.storeys.map((s: { id: string; use?: string }) => s.use ?? null),
      [null, 'LOFTS', 'LOFTS', 'SHOPS', null, null, null],
    );
  });

  it('lists the tag series no legend label writes', async () => {
    const doc = await ok('summary', 'marked.pdf', '--save', 'tags.json');
    assert.match(
      String(doc.tags_not_in_legend),
      /^V: 1 tag \(V1\) Ø110: no legend label writes this series/,
    );
    const saved = JSON.parse(
      readFileSync(join(dir, 'tags.json'), 'utf8'),
    ).tag_series;
    const by = Object.fromEntries(
      saved.map((s: { series: string; legend: boolean }) => [
        s.series,
        s.legend,
      ]),
    );
    assert.deepEqual(by, { R: true, V: false });
  });

  it('says nothing of either on a sheet without them, and so in a box with none', async () => {
    const doc = await ok('summary', 'plain.pdf', '--save', 'plain.json');
    assert.equal(doc.storeys, undefined);
    assert.equal(doc.tags_not_in_legend, undefined);
    const saved = JSON.parse(readFileSync(join(dir, 'plain.json'), 'utf8'));
    assert.deepEqual(saved.storeys, []);
    assert.deepEqual(saved.tag_series, []);
    const boxed = await ok('summary', 'plain.pdf', '--storey-box', '0,0,50,50');
    assert.match(String(boxed.storeys), /^no storeys in the --storey-box box/);
  });
});
