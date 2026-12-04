// Hatch drawn in a pipe's colour, such as the strokes across a tank, is no
// pipe: `measure` and `summary` leave it out, and say where it was
// (test/fixtures/hatch.ts).

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  BUNDLE,
  bundleSheet,
  HATCHED,
  hatchedSheet,
} from '../fixtures/hatch.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]) => runBinary(args, dir);

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'hatched.pdf'), hatchedSheet());
  writeFileSync(join(dir, 'bundle.pdf'), bundleSheet());
});

describe('hatch in a pipe colour', () => {
  it('summary measures the pipes and leaves the tank hatch out', async () => {
    const r = await run('summary', 'hatched.pdf', '--save', 'hatched.json');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    const systems = rowsOf(doc, 'systems');
    const length = (name: string) =>
      systems.find((s) => s.system === name)?.length_m;
    // 10 m of pipe and the two 8 m pipes of the trench, not the hatch.
    assert.equal(length('Cold water'), HATCHED.cold_m);
    assert.equal(length('Hot water'), HATCHED.hot_m);
    assert.equal(length('Waste'), HATCHED.waste_m);
    const check = rowsOf(doc, 'checks').find((c) => c.check === 'hatch');
    assert.equal(check?.result, 'look');
    assert.match(
      String(check?.detail),
      new RegExp(
        `^${HATCHED.fields} fields of parallel short lines in ${HATCHED.colour} \\(Cold water\\), [\\d.]+ m, left out as hatch; first at \\d+,\\d+`,
      ),
    );
    const saved = JSON.parse(readFileSync(join(dir, 'hatched.json'), 'utf8'));
    assert.ok(saved.checks.some((c: { check: string }) => c.check === 'hatch'));
  });

  it('measure gives the same length, and names the hatch it left out', async () => {
    const r = await run(
      'measure',
      'hatched.pdf',
      '--group',
      `CW=(no layer)@${HATCHED.colour}`,
      '--exclude',
      HATCHED.legend,
      '--save',
      'cw.json',
    );
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(rowsOf(doc, 'groups')[0]?.length_m, HATCHED.cold_m);
    assert.match(
      String(doc.hatch),
      /^CW #0080ff: 2 fields of parallel short lines, [\d.]+ m, first at \d+,\d+\. Left out as hatch/,
    );
    assert.match(String(doc.settings), /2 fields of parallel short lines/);
    const saved = JSON.parse(readFileSync(join(dir, 'cw.json'), 'utf8'));
    assert.equal(saved.hatch_fields.length, 1);
    assert.equal(saved.hatch_fields[0].fields, HATCHED.fields);
    assert.equal(saved.hatch_fields[0].colour, HATCHED.colour);
  });

  it('says nothing of hatch where there is none', async () => {
    const r = await run(
      'measure',
      'hatched.pdf',
      '--group',
      'HW=(no layer)@#d91a1a',
    );
    const doc = body(r.stdout);
    assert.equal(doc.hatch, undefined);
    assert.doesNotMatch(String(doc.settings), /hatch/);
  });
});

describe('a bundle of pipes side by side', () => {
  it('measures every pipe: they turn a corner together, as hatch does not', async () => {
    const r = await run('summary', 'bundle.pdf');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    const cold = rowsOf(doc, 'systems').find((s) => s.system === 'Cold water');
    assert.equal(cold?.length_m, BUNDLE.cold_m);
    assert.equal(
      rowsOf(doc, 'checks').find((c) => c.check === 'hatch'),
      undefined,
    );
  });
});
