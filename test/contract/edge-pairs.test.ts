// A pipe drawn as two edges, from outside: `summary` counts the size labels
// on or between each pair's edges. A pair with one label, or none, is one
// pipe and passes; only a pair whose edges each carry a size label of their
// own may be two pipes side by side. `bill` refuses a --rows length that
// repeats a run the summary measured once, on the centre line between two
// edges. Two label conventions (metric and inch), and a sheet whose legend
// draws the pair too. Every sheet, label and figure here is made up.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { plumbingSheet } from '../fixtures/summary.ts';
import {
  body,
  fixtureFolder,
  type Ran,
  rowsOf,
  runBinary,
} from '../helpers.ts';

type Json = Record<string, unknown>;
let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  return body(r.stdout);
};
const pairChecks = (doc: Json) =>
  rowsOf(doc, 'checks').filter((c) => c.check === 'two edges, one pipe');

/** The conventions: a metric size and an inch size, two of each. */
const CONVENTIONS = {
  metric: ['Ø110', 'Ø75'],
  inch: ['4"', '3"'],
} as const;

before(() => {
  dir = realpathSync(fixtureFolder());
  for (const [name, [a, b]] of Object.entries(CONVENTIONS)) {
    writeFileSync(
      join(dir, `${name}-one.pdf`),
      plumbingSheet({ singleSample: true, edgeLabels: [a] }),
    );
    writeFileSync(
      join(dir, `${name}-each.pdf`),
      plumbingSheet({ singleSample: true, edgeLabels: [a, b] }),
    );
  }
  // The legend draws drainage as two edges too.
  writeFileSync(
    join(dir, 'sampled.pdf'),
    plumbingSheet({ edgeLabels: ['Ø110', 'Ø75'] }),
  );
});

describe('summary: the size labels of a pair of edges', () => {
  for (const name of Object.keys(CONVENTIONS))
    it(`passes a pair with one size label as one pipe, and asks for a look only where each edge has its own (${name})`, async () => {
      const one = pairChecks(await ok('summary', `${name}-one.pdf`));
      assert.equal(one.length, 1, JSON.stringify(one));
      assert.equal(one[0]?.result, 'pass');
      assert.match(
        String(one[0]?.detail),
        /^one pipe: one label between the edges\. 3 runs of Drainage .*: 1 with one size label on or between the edges, 2 with none;/,
      );
      const each = pairChecks(await ok('summary', `${name}-each.pdf`));
      assert.deepEqual(
        each.map((c) => c.result),
        ['pass', 'look'],
      );
      assert.match(String(each[0]?.detail), /^one pipe: .*2 runs of Drainage/);
      assert.match(
        String(each[1]?.detail),
        /^1 run of Drainage drawn as two parallel edges, each edge with a size label of its own, .*they may be two pipes side by side$/,
      );
    });

  it('passes a pair drawn as its legend sample is, whatever its labels', async () => {
    const checks = pairChecks(await ok('summary', 'sampled.pdf'));
    assert.deepEqual(
      checks.map((c) => c.result),
      ['pass'],
    );
    assert.match(String(checks[0]?.detail), /as the legend sample is/);
  });

  it('marks the runs it measured on a centre line in the saved summary', async () => {
    await ok('summary', 'metric-one.pdf', '--save', 'metric-one.json');
    const saved = JSON.parse(
      readFileSync(join(dir, 'metric-one.json'), 'utf8'),
    ) as Json;
    const runs = saved.runs as Json[];
    const centre = runs.filter((r) => r.edges === 2);
    assert.equal(centre.length, 3);
    assert.ok(centre.every((r) => r.group === 'Drainage'));
    assert.ok(runs.some((r) => r.group === 'Cold water' && !('edges' in r)));
  });
});

/** A made-up summary: a pair measured once as 6.2 m, and a line of 4.8 m. */
const summary = (file: string): Json => ({
  file,
  page: 1,
  scale: { ratio: 100, pt_per_m: 28.35, basis: 'bar', text: '1:100' },
  totals: { assigned: 11, unassigned: 0, unassigned_share_pct: 0 },
  systems: [
    {
      system: 'Drainage',
      length_m: 6.2,
      runs: 2,
      selector: '(no layer)@#008c33',
      legend: true,
    },
    {
      system: 'Cold water',
      length_m: 4.8,
      runs: 1,
      selector: '(no layer)@#0040d9',
      legend: true,
    },
  ],
  sizes: [
    {
      group: 'Drainage',
      size: 'Ø110',
      length_m: 6.2,
      labelled_m: 6.2,
      width_m: 0,
      runs: 2,
    },
    {
      group: 'Cold water',
      size: 'Ø25',
      length_m: 4.8,
      labelled_m: 4.8,
      width_m: 0,
      runs: 1,
    },
  ],
  runs: [
    { group: 'Drainage', size: 'Ø110', edges: 2, length_m: 4.1 },
    { group: 'Drainage', size: 'Ø110', edges: 2, length_m: 2.1 },
    { group: 'Cold water', size: 'Ø25', length_m: 4.8 },
  ],
  unassigned: [],
  legend: [],
  checks: [],
  not_read: [],
});

describe('bill: a --rows length that repeats a centre-line run', () => {
  before(() => {
    writeFileSync(
      join(dir, 'pair.json'),
      JSON.stringify(seal(summary('pair.pdf'))),
    );
    const csv = (file: string, rows: string[]) =>
      writeFileSync(
        join(dir, file),
        ['floor,description,size,unit,quantity,basis', ...rows].join('\n'),
      );
    // The pair's second edge, as a riser beside it: once a run, once all.
    csv('run.csv', ['1,Drainage second pipe,Ø110,m,4.1,vertical']);
    csv('sum.csv', ["1,ניקוז צינור שני,Ø110,מ',6.2,אנכי"]);
    // A riser of a length no centre line has, and a line's own length.
    csv('riser.csv', [
      '1,Drainage riser,Ø110,m,3,vertical',
      '1,Cold water riser,Ø25,m,4.8,vertical',
    ]);
  });

  for (const [file, lang] of [
    ['run.csv', 'en'],
    ['sum.csv', 'he'],
  ] as const)
    it(`refuses it, and takes it with --not-repeat (${lang})`, async () => {
      const r = await run(
        'bill',
        '1=pair.json',
        '--rows',
        file,
        '--lang',
        lang,
        '--xlsx',
        `${lang}.xlsx`,
      );
      assert.equal(r.code, 2, r.stdout);
      assert.match(
        r.stdout,
        /Row 2 of the --rows file gives the length of Drainage that summary measured once, on the centre line between its two edges: .*--not-repeat 2/,
      );
      await ok(
        'bill',
        '1=pair.json',
        '--rows',
        file,
        '--lang',
        lang,
        '--not-repeat',
        '2',
        '--xlsx',
        `${lang}.xlsx`,
      );
    });

  it('does not replay duplicate exceptions on a different CSV row', async () => {
    const args = ['bill', '1=pair.json', '--rows', 'run.csv'];
    await ok(
      ...args,
      '--not-repeat',
      '2',
      '--save',
      'except.json',
      '--xlsx',
      'except.xlsx',
    );
    writeFileSync(
      join(dir, 'changed.csv'),
      'floor,description,size,unit,quantity,basis\n1,Drainage second pipe,Ø110,m,2.1,vertical',
    );
    const result = await run(
      'bill',
      '1=pair.json',
      '--rows',
      'changed.csv',
      '--again',
      'except.json',
      '--xlsx',
      'changed.xlsx',
    );
    assert.equal(result.code, 2);
    assert.match(result.stdout, /--not-repeat 2/);
  });

  it('takes a length no centre line has, and refuses a bad --not-repeat', async () => {
    await ok('bill', '1=pair.json', '--rows', 'riser.csv', '--xlsx', 'r.xlsx');
    const bad = await run(
      'bill',
      '1=pair.json',
      '--rows',
      'riser.csv',
      '--not-repeat',
      'two',
      '--xlsx',
      'b.xlsx',
    );
    assert.equal(bad.code, 2);
    assert.match(bad.stdout, /--not-repeat takes the line of a --rows row/);
  });
});
