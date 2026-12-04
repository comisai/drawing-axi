// A sheet with no layers whose legend samples are pictures of a pipe, and
// whose plan has room names beside short grey and black lines
// (test/fixtures/picture-legend.ts): the pictures are the legend, and a grey
// or black line is no sample on such a sheet.

import assert from 'node:assert/strict';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  PICTURE_LEGEND,
  pictureLegendSheet,
  TAGGED_PLAN,
  taggedPlanSheet,
} from '../fixtures/picture-legend.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]) => runBinary(args, dir);

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'pictures.pdf'), pictureLegendSheet());
  writeFileSync(
    join(dir, 'no-legend.pdf'),
    pictureLegendSheet({ pictures: false }),
  );
  writeFileSync(join(dir, 'tagged.pdf'), taggedPlanSheet());
  writeFileSync(join(dir, 'over.pdf'), taggedPlanSheet({ over: true }));
});

const box = (value: unknown) => String(value).split(',').map(Number);

/** Whether a selector's colour is a grey or black. */
const greySelector = (selector: unknown) => {
  const hex = String(selector).split('@#')[1] ?? '';
  const v = Number.parseInt(hex, 16);
  const ch = [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  return Math.max(...ch) - Math.min(...ch) <= 6;
};

describe('a legend drawn with pictures of pipes', () => {
  it('reads each picture as a swatch in the ink of the pipe it shows', async () => {
    const r = await run('legend', 'pictures.pdf');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    // A JPEG, an outlined picture a little off its ink, a plain one and a
    // longer one centred on the same line; no room name beside a plan line.
    assert.deepEqual(
      rowsOf(doc, 'legend').map((row) => [row.text, row.color]),
      PICTURE_LEGEND.rows,
    );
    const [x0, , x1] = box(doc.box);
    const [left, right] = PICTURE_LEGEND.column as [number, number];
    assert.ok(
      (x0 as number) >= left - 25 && (x1 as number) <= right,
      String(doc.box),
    );
  });

  it('measures each system the pictures name, and no grey or black line', async () => {
    const r = await run('summary', 'pictures.pdf');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    const systems = rowsOf(doc, 'systems');
    for (const [name, metres] of Object.entries(PICTURE_LEGEND.metres))
      assert.equal(
        systems.find((s) => s.system === name)?.length_m,
        metres,
        `${name}: ${r.stdout}`,
      );
    assert.ok(!systems.some((s) => greySelector(s.selector)), r.stdout);
  });

  it('keeps the pictures’ colours in the sheet cache', async () => {
    const first = await run('legend', 'pictures.pdf');
    const cached = readdirSync(join(dir, '.cache', 'drawing-axi'));
    assert.ok(cached.length > 0, 'the sheet is cached');
    const again = await run('legend', 'pictures.pdf');
    assert.equal(again.code, 0, again.stdout);
    assert.deepEqual(
      rowsOf(body(again.stdout), 'legend'),
      rowsOf(body(first.stdout), 'legend'),
    );
  });
});

describe('room names beside grey and black lines on a sheet with no layers', () => {
  it('are no legend', async () => {
    const r = await run('legend', 'no-legend.pdf');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.deepEqual(rowsOf(doc, 'legend'), []);
    const said = JSON.stringify(doc);
    for (const room of PICTURE_LEGEND.rooms)
      assert.ok(!said.includes(room), said);
  });

  it('make no system, and leave the pipes unassigned', async () => {
    const r = await run('summary', 'no-legend.pdf');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(doc.systems, undefined, r.stdout);
    assert.match(String(doc.summary), /no legend system measured/);
    const unassigned = rowsOf(doc, 'unassigned');
    assert.ok(unassigned.length > 0, r.stdout);
    assert.ok(!unassigned.some((u) => greySelector(u.selector)), r.stdout);
  });
});

describe('a column of pipe tags among the walls of a plan', () => {
  it('is passed over for the legend in the margin', async () => {
    const r = await run('legend', 'tagged.pdf');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.deepEqual(
      rowsOf(doc, 'legend').map((row) => [row.text, row.color]),
      TAGGED_PLAN.rows,
    );
    const [x0, , x1] = box(doc.box);
    assert.ok((x0 as number) < 200 && (x1 as number) < 200, String(doc.box));
    const summary = await run('summary', 'tagged.pdf');
    const systems = rowsOf(body(summary.stdout), 'systems');
    for (const [name, metres] of Object.entries(TAGGED_PLAN.metres))
      assert.equal(
        systems.find((s) => s.system === name)?.length_m,
        metres,
        `${name}: ${summary.stdout}`,
      );
  });

  it('is still a legend when drawn over the plan with captions that name systems', async () => {
    const r = await run('legend', 'over.pdf');
    assert.equal(r.code, 0, r.stdout);
    assert.deepEqual(
      rowsOf(body(r.stdout), 'legend').map((row) => row.text),
      TAGGED_PLAN.over.map(([caption]) => caption),
    );
  });
});
