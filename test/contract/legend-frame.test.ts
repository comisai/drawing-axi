// A legend of filled swatches on a plan crowded with short lines of the
// swatches' length: plan marks beside a label, and a plan line crossing a
// row, are no legend rows (test/fixtures/legend.ts).

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  CROWDED_SWATCHES,
  crowdedSwatchLegend,
  drawingOffPage,
  OUTLINED_BANDS,
  outlinedBandLegend,
  repeatedCaptionLegend,
} from '../fixtures/legend.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]) => runBinary(args, dir);

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'crowded.pdf'), crowdedSwatchLegend());
  writeFileSync(join(dir, 'repeated.pdf'), repeatedCaptionLegend());
  writeFileSync(
    join(dir, 'repeated-short.pdf'),
    repeatedCaptionLegend({ short: true }),
  );
  writeFileSync(join(dir, 'outlined.pdf'), outlinedBandLegend());
  writeFileSync(join(dir, 'off-page.pdf'), drawingOffPage());
});

/** The box a `legend_box` or `box` field gives. */
const box = (value: unknown) => String(value).split(',').map(Number);

describe('a swatch legend among plan marks', () => {
  it('lists each swatch row once, in its swatch colour', async () => {
    const r = await run('legend', 'crowded.pdf');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.deepEqual(
      rowsOf(doc, 'legend').map((row) => [row.text, row.color]),
      CROWDED_SWATCHES.rows,
    );
    // The swatch column's box: no plan label beside it widens it.
    const [x0, , x1] = box(doc.box);
    assert.ok((x0 as number) >= 170 && (x1 as number) <= 290, String(doc.box));
  });

  it('measures the swatch colours and no black or grey plan line', async () => {
    const r = await run('summary', 'crowded.pdf');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    const systems = rowsOf(doc, 'systems');
    const length = (name: string) =>
      systems.find((s) => s.system === name)?.length_m;
    assert.equal(length('SAN sewer'), CROWDED_SWATCHES.san_m);
    assert.equal(length('CW cold water'), CROWDED_SWATCHES.cw_m);
    assert.ok(
      systems.every((s) => !/#(000000|808080)$/.test(String(s.selector))),
      JSON.stringify(systems),
    );
    const [x0, , x1] = box(doc.legend_box);
    assert.ok((x0 as number) >= 170 && (x1 as number) <= 290);
  });

  it('reads no label that lies off the page', async () => {
    const r = await run('labels', 'crowded.pdf', '--match', 'WHEEL', '--each');
    const doc = body(r.stdout);
    const rows = rowsOf(doc, 'labels');
    assert.equal(rows.length, CROWDED_SWATCHES.wheel_stops_on_page);
    const info = body((await run('info', 'crowded.pdf')).stdout);
    assert.match(JSON.stringify(info.notes), /2 labels off the page/);
  });
});

describe('a drawing that runs off its page', () => {
  it('keeps the labels off the page, as it keeps the lines', async () => {
    const r = await run('scale', 'off-page.pdf');
    assert.equal(r.code, 0, r.stdout);
    assert.match(String(body(r.stdout).scale), /^1:100/);
    const info = body((await run('info', 'off-page.pdf')).stdout);
    assert.doesNotMatch(JSON.stringify(info.notes ?? ''), /off the page/);
  });
});

describe('a legend row whose caption is a plan note', () => {
  it('drops a caption written many times over the plan that names no system', async () => {
    const r = await run('legend', 'repeated.pdf');
    assert.equal(r.code, 0, r.stdout);
    assert.deepEqual(
      rowsOf(body(r.stdout), 'legend').map((row) => row.text),
      ['Cold water', 'Hot water', 'Gas'],
    );
  });
});

describe('a legend left too short by its plan notes', () => {
  it('is no legend when two line rows are left: a line legend needs three', async () => {
    const r = await run('legend', 'repeated-short.pdf');
    assert.equal(r.code, 0, r.stdout);
    assert.deepEqual(rowsOf(body(r.stdout), 'legend'), []);
  });
});

describe('a legend of bands drawn with an outline', () => {
  it('keeps each band colour with its outline, as one sample', async () => {
    const r = await run('legend', 'outlined.pdf');
    assert.equal(r.code, 0, r.stdout);
    const rows = rowsOf(body(r.stdout), 'legend').map((row) => [
      row.text,
      row.color,
    ]);
    for (const want of OUTLINED_BANDS.rows)
      assert.ok(
        rows.some((row) => row[0] === want[0] && row[1] === want[1]),
        `${want.join(' ')} in ${JSON.stringify(rows)}`,
      );
  });
});
