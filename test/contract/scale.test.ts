// Sheets at 1:100 that also carry text the scale is easy to misread from: pipe
// sizes in inches, and a template bar captioned with another ratio.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  barOnlySheet,
  halfInchSheet,
  templateBarSheet,
  viewRatioSheet,
} from '../fixtures/scale.ts';
import { body, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const scale = async (file: string) => {
  const r = await runBinary(['scale', file], dir);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.stderr, '');
  return body(r.stdout);
};

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'half-inch.pdf'), halfInchSheet());
  writeFileSync(join(dir, 'template-bar.pdf'), templateBarSheet());
  writeFileSync(join(dir, 'views.pdf'), viewRatioSheet());
  writeFileSync(join(dir, 'bar-only.pdf'), barOnlySheet());
});

describe('a stated scale among look-alikes', () => {
  it('does not read 1/2" pipe sizes as a 1:2 scale', async () => {
    const doc = await scale('half-inch.pdf');
    assert.equal(doc.scale, '1:100');
    assert.equal(doc.pt_per_m, 28.346);
    assert.equal(doc.stated, '1:100');
  });

  it('takes the title block over a template bar caption', async () => {
    const doc = await scale('template-bar.pdf');
    assert.equal(doc.scale, '1:100');
    assert.equal(doc.pt_per_m, 28.346);
    assert.equal(doc.stated, '1:100');
    assert.equal(doc.conflict, undefined);
  });

  it('uses the ratio nearest the largest view and names the others', async () => {
    const doc = await scale('views.pdf');
    assert.equal(doc.scale, '1:50');
    assert.equal(doc.stated, '1:50, 1:25');
    assert.equal(doc.conflict, 'the sheet also states 1:25');
    assert.match(String(doc.basis), /the sheet also states 1:25/);
  });

  it('refuses a graphic bar caption when the sheet states no view scale', async () => {
    const r = await runBinary(['scale', 'bar-only.pdf'], dir);
    assert.equal(r.code, 1, r.stdout);
    assert.equal(r.stderr, '');
    const doc = body(r.stdout);
    assert.equal(doc.code, 'scale_unknown');
    assert.match(String(doc.message), /VISUAL SCALE 1:50/);
    assert.match(String(doc.message), /not the view's scale/);
  });
});
