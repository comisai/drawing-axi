// Sizes as other offices write them, end to end: a size written alone on
// one pipe sizes it in `summary` (basis plain), a feet-and-inches dimension
// is never a size, and `bill` reads DN 50 as a size, not a riser going
// down. The sheets are test/fixtures/summary.ts's plumbing plan with one
// more label; every label is invented.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { assignByLabels } from '../../src/commands/bill.ts';
import { plumbingSheet } from '../fixtures/summary.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]) => runBinary(args, dir);
type Json = Record<string, unknown>;
const saved = (name: string): Json =>
  JSON.parse(readFileSync(join(dir, name), 'utf8')) as Json;
const runsOf = (doc: Json) =>
  (doc.runs as Json[]).map((r) => [String(r.group), r.size, r.basis]);

before(() => {
  dir = tempDir();
  // US: a hyphenated inch size alone, and a feet-and-inches dimension.
  writeFileSync(
    join(dir, 'inch.pdf'),
    plumbingSheet({ lone: '1-1/4"', dimension: `24'-0"` }),
  );
  // Metric, with the unit and the sign after the number.
  writeFileSync(join(dir, 'metric.pdf'), plumbingSheet({ lone: '110mmØ' }));
  // No size anywhere.
  writeFileSync(join(dir, 'plain.pdf'), plumbingSheet());
});

describe('a size written alone on one run', () => {
  for (const [file, size] of [
    ['inch.pdf', '1 1/4"'],
    ['metric.pdf', 'Ø110'],
  ] as const)
    it(`summary sizes the run it lies on, as basis plain (${file})`, async () => {
      const r = await run('summary', file, '--save', `${file}.json`);
      assert.equal(r.code, 0, r.stdout);
      const doc = saved(`${file}.json`);
      const cold = runsOf(doc).filter(([g]) => g === 'Cold water');
      assert.ok(
        cold.some(([, s, b]) => s === size && b === 'plain'),
        JSON.stringify(cold),
      );
      // No other system takes it.
      assert.ok(
        runsOf(doc)
          .filter(([g]) => g !== 'Cold water')
          .every(([, s]) => s === null),
      );
      assert.match(String(doc.size_labels), /basis plain/);
    });

  it('measure leaves it out unless --plain is given', async () => {
    const group = ['--group', 'C=(no layer)@#0040d9'];
    const without = body((await run('measure', 'inch.pdf', ...group)).stdout);
    assert.deepEqual(
      rowsOf(without, 'sizes').map((s) => s.size),
      ['unsized'],
    );
    const plain = body(
      (await run('measure', 'inch.pdf', ...group, '--plain')).stdout,
    );
    assert.ok(rowsOf(plain, 'sizes').some((s) => s.size === '1 1/4"'));
  });

  it('a sheet with no size sizes nothing, and says so', async () => {
    const r = await run('summary', 'plain.pdf', '--save', 'plain.json');
    assert.equal(r.code, 0);
    const doc = saved('plain.json');
    assert.ok(runsOf(doc).every(([, s, b]) => s === null && b === 'none'));
    assert.match(String(doc.size_labels), /^0 of 0 size labels/);
  });
});

describe('a feet-and-inches dimension', () => {
  it('is never listed as a pipe size', async () => {
    const doc = body(
      (await run('labels', 'inch.pdf', '--sizes', '--full')).stdout,
    );
    assert.deepEqual(
      rowsOf(doc, 'sizes').map((s) => s.size),
      ['1 1/4"'],
    );
  });

  it('labels --status takes a list or none, and refuses other text', async () => {
    assert.equal(
      (await run('labels', 'inch.pdf', '--sizes', '--status', 'none')).code,
      0,
    );
    const bad = await run('labels', 'inch.pdf', '--sizes', '--status', '4"');
    assert.equal(bad.code, 2);
    assert.match(bad.stdout, /--status takes words of letters/);
  });
});

describe('bill files a colour by DN labels', () => {
  it('reads DN 50 as a size, and DN alone as a riser going down', () => {
    const doc = (labels: string) => ({
      unassigned: [{ selector: 'P@#00aa00', labels }],
    });
    const filed = (labels: string) => {
      const assign = new Map<string, string>();
      assignByLabels([doc(labels)], assign);
      return assign.get('#00aa00') ?? null;
    };
    assert.equal(filed('CW-DN 50; CW-DN 40'), 'CW');
    assert.equal(filed('CW-Ø50 DN; CW-Ø40 DN'), null);
    assert.equal(filed('CW-Ø50 UP; CW-Ø40 UP'), null);
  });
});
