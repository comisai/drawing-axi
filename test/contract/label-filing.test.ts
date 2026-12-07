// Filing a colour the legend leaves out by the legend's own words (Fix 37),
// from outside: summary lists every label along a colour's runs, bill pools
// them over the sheets it is given, files a colour whose labels name one
// legend row, shows those metres on the Coverage sheet apart from the
// legend's, and asks about a colour whose labels name two rows, with its
// evidence. Two conventions, Latin font text and Hebrew stroke-font text,
// and a sheet with no labels.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  WORDED,
  WORDED_COLOURS,
  WORDED_M,
  wordedSheet,
} from '../fixtures/label-filing.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
import {
  body,
  fixtureFolder,
  type Ran,
  rowsOf,
  runBinary,
} from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  return body(r.stdout);
};
const saved = (file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(dir, file), 'utf8'));
type Json = Record<string, unknown>;
const unassignedOf = (file: string): Json[] => saved(file).unassigned as Json[];

describe('filing a colour by the legend’s words', () => {
  before(async () => {
    dir = fixtureFolder();
    writeFileSync(join(dir, 'latin.pdf'), wordedSheet('latin'));
    writeFileSync(join(dir, 'hebrew.pdf'), wordedSheet('hebrew'));
    writeFileSync(
      join(dir, 'hebrew-bare.pdf'),
      wordedSheet('hebrew', { labels: false }),
    );
    for (const f of ['latin', 'hebrew', 'hebrew-bare'])
      await ok('summary', `${f}.pdf`, '--save', `${f}.json`);
  });

  for (const script of ['latin', 'hebrew'] as const) {
    it(`lists every label along a colour, and what bill files by them (${script})`, async () => {
      const words = WORDED[script];
      const rows = unassignedOf(`${script}.json`);
      const cold = rows.find((u) =>
        String(u.selector).endsWith(WORDED_COLOURS.cold),
      );
      assert.deepEqual(
        cold?.run_labels,
        [`${words.cold} Ø32`, `${words.cold} Ø25`].map((label) => ({
          label,
          labels: 1,
        })),
      );
      assert.equal(cold?.labelled_m, WORDED_M.cold);
      const note = String(saved(`${script}.json`).unassigned_note);
      assert.match(
        note,
        new RegExp(
          `bill files ${WORDED_COLOURS.cold} as ${words.legend[0]} by 2 of 2 labels naming its legend row`,
        ),
      );
      assert.doesNotMatch(note, new RegExp(`files ${WORDED_COLOURS.mixed}`));
    });
  }

  it('lists no label on a sheet without them, and files nothing by it alone', async () => {
    const rows = unassignedOf('hebrew-bare.json');
    assert.deepEqual(
      rows.map((u) => [u.run_labels, u.labelled_m, u.labels]),
      [
        [[], 0, '-'],
        [[], 0, '-'],
      ],
    );
    assert.doesNotMatch(
      String(saved('hebrew-bare.json').unassigned_note),
      /bill files/,
    );
    const doc = await ok(
      'bill',
      'F2=hebrew-bare.json',
      '--xlsx',
      'bare.xlsx',
      '--lang',
      'he',
    );
    assert.equal(doc.assigned_by_labels, undefined);
    assert.equal(
      rowsOf(doc, 'floors')[0]?.unassigned_m,
      WORDED_M.cold + WORDED_M.mixed,
    );
  });

  it('pools labels over the sheets, files by them, and asks about the rest', async () => {
    const he = WORDED.hebrew;
    const doc = await ok(
      'bill',
      'F1=hebrew.json',
      'F2=hebrew-bare.json',
      '--xlsx',
      'pooled.xlsx',
    );
    assert.match(
      String(doc.assigned_by_labels),
      new RegExp(`^${WORDED_COLOURS.cold}=${he.legend[0]} \\(`),
    );
    // The bare sheet's colour is filed by the labelled sheet's labels.
    const legendM = WORDED_M.legend * he.legend.length;
    assert.deepEqual(
      rowsOf(doc, 'floors').map((f) => [f.length_m, f.unassigned_m]),
      [
        [legendM + WORDED_M.cold, WORDED_M.mixed],
        [legendM + WORDED_M.cold, WORDED_M.mixed],
      ],
    );
    // Coverage: the metres labels filed, per colour, apart from the legend's.
    const coverage = records(
      readWorkbook(readFileSync(join(dir, 'pooled.xlsx'))),
      'Coverage',
    ).filter((r) => r.floor !== 'filing rules');
    assert.deepEqual(
      coverage.map((r) => [r.sheet_m, r.by_labels_m, r.by_labels]),
      [
        [
          legendM,
          WORDED_M.cold,
          `${WORDED_COLOURS.cold} ${WORDED_M.cold} m as ${he.legend[0]} (labels name its legend row)`,
        ],
        [
          legendM,
          WORDED_M.cold,
          `${WORDED_COLOURS.cold} ${WORDED_M.cold} m as ${he.legend[0]} (labels name its legend row)`,
        ],
      ],
    );
    // The colour labelled with two rows' words is asked, with its evidence.
    const ask = rowsOf(doc, 'answer').find(
      (a) => a.code === WORDED_COLOURS.mixed,
    );
    assert.equal(ask?.kind, 'ask');
    assert.match(String(ask?.text), new RegExp(`${he.cold} Ø20`));
    assert.match(
      String(ask?.text),
      new RegExp(`They name more than one: ${he.legend[0]}; ${he.legend[1]}`),
    );
  });

  it('keeps the guard and the word rule as defaults it can be told off', async () => {
    const off = await ok(
      'bill',
      'F1=latin.json',
      '--xlsx',
      'off.xlsx',
      '--label-words',
      'off',
    );
    assert.equal(off.assigned_by_labels, undefined);
    // No colour filed by labels: Coverage keeps its columns.
    const coverage = records(
      readWorkbook(readFileSync(join(dir, 'off.xlsx'))),
      'Coverage',
    );
    assert.equal('by_labels_m' in (coverage[0] ?? {}), false);
    // Labels along all of it: filed under any share up to 100%.
    const strict = await ok(
      'bill',
      'F1=latin.json',
      '--xlsx',
      'strict.xlsx',
      '--labelled-share',
      '100',
    );
    assert.match(String(strict.assigned_by_labels), /Cold water pipe/);
    const r = await run(
      'bill',
      'F1=latin.json',
      '--xlsx',
      'bad.xlsx',
      '--labelled-share',
      'most',
    );
    assert.equal(r.code, 2);
    assert.match(r.stdout, /--labelled-share takes a percentage/);
  });
});
