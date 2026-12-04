// A two-swatch legend on a page whose /Rotate is 90 and whose content was not
// redrawn. The rows read down the sheet a viewer shows.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  flatSwatchLegend,
  TURNED_PLAN,
  turnedPlanSheet,
  turnedSwatchLegend,
  turnedWallKeySheet,
} from '../fixtures/legend.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'flat.pdf'), flatSwatchLegend());
  writeFileSync(join(dir, 'turned.pdf'), turnedSwatchLegend());
  writeFileSync(join(dir, 'turned-plan.pdf'), turnedPlanSheet());
  writeFileSync(join(dir, 'wall-key.pdf'), turnedWallKeySheet());
});

const legend = async (file: string) => {
  const r = await runBinary(['legend', file], dir);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.stderr, '');
  return body(r.stdout);
};

const pairs = (doc: Record<string, unknown>) =>
  rowsOf(doc, 'legend').map((row) => [row.text, row.color]);

describe('a legend on a turned page', () => {
  it('pairs the same swatches after /Rotate 90 as on the upright page', async () => {
    const expected = [
      ['COLD WATER PIPE', '#3366cc'],
      ['STORM DRAIN PIPE', '#cc6633'],
    ];
    const flat = await legend('flat.pdf');
    const turned = await legend('turned.pdf');
    assert.deepEqual(pairs(flat), expected);
    assert.deepEqual(pairs(turned), expected);
    assert.equal(typeof turned.box, 'string');
  });
});

describe('an upright legend beside a plan drawn turned', () => {
  it('reads the upright legend, not a table of notes that reads down', async () => {
    assert.deepEqual(pairs(await legend('turned-plan.pdf')), TURNED_PLAN.rows);
  });

  it('measures the plan pipe in each legend colour', async () => {
    const r = await runBinary(['summary', 'turned-plan.pdf'], dir);
    assert.equal(r.code, 0, r.stdout);
    const systems = rowsOf(body(r.stdout), 'systems');
    assert.deepEqual(
      systems.map((s) => [s.system, s.length_m]),
      TURNED_PLAN.rows.map(([caption]) => [caption, TURNED_PLAN.each_m]),
    );
  });
});

describe('a small key read the other way from the sheet', () => {
  it('is no legend: the direction the sheet reads is kept', async () => {
    const doc = await legend('wall-key.pdf');
    assert.deepEqual(rowsOf(doc, 'legend'), []);
  });
});
