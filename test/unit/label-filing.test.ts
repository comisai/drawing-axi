// Filing a colour the legend leaves out by the legend's own words (Fix 37):
// the words a label names a legend row by, the filing rule, the question
// left when the labels do not settle it, and the labelled-share guard. Two
// conventions: Latin captions and labels, and Hebrew ones. Every caption and
// label here is made up.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { labelEvidence } from '../../src/commands/bill.ts';
import {
  legendRowsOf,
  rowsNamed,
  rowsSharing,
  wordsOf,
} from '../../src/commands/filing.ts';

type Json = Record<string, unknown>;

/** A saved summary: its legend systems and its unassigned rows. */
const summary = (systems: string[], unassigned: Json[]): Json => ({
  systems: systems.map((system) => ({ system, legend: true })),
  unassigned,
});
/** An unassigned colour with labels along it, as summary saves it. */
const colour = (
  hex: string,
  labels: Array<[string, number]>,
  length = 100,
  labelled = 60,
): Json => ({
  selector: `(no layer)@${hex}`,
  length_m: length,
  labels: labels.map(([t]) => t).join('; ') || '-',
  labelled_m: labelled,
  run_labels: labels.map(([label, n]) => ({ label, labels: n })),
});

const LATIN = [
  'Cold water pipe / CW',
  'Hot water pipe / HW',
  'Drainage pipe / D',
  'Gas pipe / G',
];
// Cold water, hot water, kitchen waste, gas: each "<line> <what>".
const LINE = 'קו';
const WATER = 'מים';
const COLD = 'קרים';
const HOT = 'חמים';
const WASTE = 'שפכים';
const KITCHEN = 'מטבח';
const GAS = 'גז';
const HEBREW = [
  `${LINE} ${WATER} ${COLD} / CW`,
  `${LINE} ${WATER} ${HOT} / HW`,
  `${LINE} ${WASTE} ${KITCHEN} / D-B`,
  `${LINE} ${GAS} / G`,
];

describe('legend words', () => {
  it('reads words in any script, folded only where a word stays the same', () => {
    assert.deepEqual(wordsOf('Cold WATER 3/4"'), ['cold', 'water', '3', '4']);
    assert.deepEqual(wordsOf('SAN-B Ø110'), ['san-b', 'ø110']);
    // A code of single letters keeps its case, as labels --count reads it.
    assert.deepEqual(wordsOf('C.W Ø20'), ['C.W', 'Ø20']);
    // A final letter form is its letter; a prefix letter is not cut off.
    assert.deepEqual(wordsOf(`${LINE} מים`), [LINE, 'מימ']);
  });

  it('leaves out the words most of a legend’s rows share', () => {
    for (const [legend, pipe] of [
      [LATIN, 'pipe'],
      [HEBREW, LINE],
    ] as const) {
      const rows = legendRowsOf([summary(legend, [])]);
      assert.equal(rows.length, 4);
      // "pipe" ("line") is in every row: no row is named by it.
      for (const r of rows) assert.ok(!r.words.has(pipe));
    }
    // Two rows: what both say tells neither apart.
    const two = legendRowsOf([summary(['Supply water', 'Return water'], [])]);
    assert.deepEqual(
      two.map((r) => r.keys),
      [[['supply']], [['return']]],
    );
    // One row keeps its words.
    assert.deepEqual(legendRowsOf([summary(['Sprinkler pipe'], [])])[0]?.keys, [
      ['sprinkler', 'pipe'],
    ]);
  });

  it('names a row by its words in order, and the fuller of two', () => {
    const latin = legendRowsOf([summary(LATIN, [])]);
    assert.deepEqual(rowsNamed('COLD WATER Ø32', latin), [LATIN[0]]);
    assert.deepEqual(rowsNamed('cold water riser 3/4"', latin), [LATIN[0]]);
    assert.deepEqual(rowsNamed('water cold Ø32', latin), []);
    assert.deepEqual(rowsNamed('Ø32', latin), []);
    const hebrew = legendRowsOf([summary(HEBREW, [])]);
    assert.deepEqual(rowsNamed(`${WASTE} ${KITCHEN} 160Ø`, hebrew), [
      HEBREW[2],
    ]);
    // A word with a prefix letter is another word: not named.
    assert.deepEqual(rowsNamed(`ל${WASTE} ${KITCHEN} 160Ø`, hebrew), []);
    // "water" and "hot water": a label of hot water names hot water only.
    const nested = legendRowsOf([
      summary(
        ['Water pipe', 'Hot water pipe', 'Gas pipe', 'Drain pipe', 'Vent pipe'],
        [],
      ),
    ]);
    assert.deepEqual(rowsNamed('hot water Ø25', nested), ['Hot water pipe']);
    assert.deepEqual(rowsNamed('water Ø25', nested), ['Water pipe']);
  });

  it('lists the rows sharing a word with labels that name none', () => {
    const latin = legendRowsOf([summary(LATIN, [])]);
    assert.deepEqual(rowsSharing(['water for drinking Ø40'], latin), [
      LATIN[0],
      LATIN[1],
    ]);
    assert.deepEqual(rowsSharing(['Ø40'], latin), []);
  });
});

describe('filing by labels', () => {
  const evidence = (docs: Json[], share = 5) =>
    labelEvidence(docs, new Map(), { labelledShare: share, words: true });

  for (const [name, legend, cold, hot] of [
    ['Latin', LATIN, 'cold water', 'hot water'],
    ['Hebrew', HEBREW, `${WATER} ${COLD}`, `${WATER} ${HOT}`],
  ] as const) {
    it(`files a colour two labels name one row by (${name})`, () => {
      const found = evidence([
        summary(legend, [
          colour('#0000ff', [
            [`${cold} Ø32`, 3],
            [`${cold} Ø25`, 1],
            ['Ø20', 2],
          ]),
        ]),
      ]);
      assert.deepEqual(
        found.filings.map((f) => [f.key, f.code, f.by, f.of, f.total]),
        [['#0000ff', legend[0], 'words', 2, 3]],
      );
      assert.deepEqual(found.questions, []);
    });

    it(`asks when the labels name two rows (${name})`, () => {
      const found = evidence([
        summary(legend, [
          colour('#0000ff', [
            [`${cold} Ø32`, 3],
            [`${hot} Ø25`, 2],
          ]),
        ]),
      ]);
      assert.deepEqual(found.filings, []);
      assert.deepEqual(
        found.questions.map((q) => [q.key, q.reason, q.rows]),
        [['#0000ff', 'two', [legend[0], legend[1]]]],
      );
    });
  }

  it('asks with the rows sharing a word when no label names a row', () => {
    const found = evidence([
      summary(LATIN, [colour('#00aaff', [['water for drinking Ø40', 4]])]),
    ]);
    assert.deepEqual(found.filings, []);
    const [q] = found.questions;
    assert.equal(q?.reason, 'none');
    assert.deepEqual(q?.rows, [LATIN[0], LATIN[1]]);
    assert.deepEqual(q?.labels, ['water for drinking Ø40']);
  });

  it('asks when one label alone names a row', () => {
    const found = evidence([
      summary(LATIN, [colour('#00aaff', [['cold water Ø40', 1]])]),
    ]);
    assert.deepEqual(
      found.questions.map((q) => [q.reason, q.rows]),
      [['one', [LATIN[0]]]],
    );
  });

  it('pools a colour’s labels over every sheet given', () => {
    // The general sheet carries the labels; the ceiling sheet none.
    const general = summary(HEBREW, [
      colour('#0000ff', [[`${WATER} ${COLD} 2"`, 1]], 300, 120),
    ]);
    const ceiling = summary(HEBREW, [colour('#0000ff', [], 200, 0)]);
    const alone = evidence([ceiling]);
    assert.deepEqual([alone.filings, alone.questions], [[], []]);
    // One label on one sheet is one label: asked.
    assert.equal(evidence([general, ceiling]).questions[0]?.reason, 'one');
    const second = summary(HEBREW, [
      colour('#0000ff', [[`${WATER} ${COLD} 3/4"`, 1]], 50, 30),
    ]);
    const pooled = evidence([general, ceiling, second]);
    assert.deepEqual(
      pooled.filings.map((f) => [f.key, f.code, f.length, f.labelledPct]),
      [['#0000ff', HEBREW[0], 550, 27.3]],
    );
  });

  it('asks about a colour whose labels lie along too little of it', () => {
    const grey = colour(
      '#808080',
      [
        [`${WASTE} ${KITCHEN} 160Ø`, 6],
        [`${WASTE} ${KITCHEN} 110Ø`, 3],
      ],
      5000,
      60,
    );
    const found = evidence([summary(HEBREW, [grey])]);
    assert.deepEqual(found.filings, []);
    assert.deepEqual(
      found.questions.map((q) => [q.reason, q.rows, q.labelledPct]),
      [['few', [HEBREW[2]], 1.2]],
    );
    // The guard is a default: 0 turns it off.
    assert.equal(evidence([summary(HEBREW, [grey])], 0).filings.length, 1);
    // A code found only in the whole list is guarded the same way.
    const coded = {
      ...colour(
        '#808080',
        [
          ['W1-Ø40', 3],
          ['W1-Ø32', 1],
        ],
        5000,
        60,
      ),
      labels: 'W1-Ø40',
    };
    assert.equal(evidence([summary([], [coded])]).questions[0]?.reason, 'few');
  });

  it('files a colour whose shown labels give one code, as before, unguarded', () => {
    // Two pipe labels of one code beside it, along little of a long colour.
    const coded = colour(
      '#808080',
      [
        ['W1-Ø40', 3],
        ['W1-Ø32', 1],
        ['F-2Ø4" UP', 1],
      ],
      5000,
      60,
    );
    const found = evidence([summary(LATIN, [coded])]);
    assert.deepEqual(
      found.filings.map((f) => [f.key, f.code, f.by, f.of, f.total]),
      [['#808080', 'W1', 'code', 2, 3]],
    );
    assert.deepEqual(found.questions, []);
    // Shown labels cut short are not settled by the first rule.
    const cut = { ...coded, labels: 'W1-Ø40; W1-Ø32; Ø20 and 4 more' };
    assert.equal(evidence([summary(LATIN, [cut])]).questions[0]?.reason, 'few');
  });

  it('files nothing by words on a sheet with no legend, or when told not to', () => {
    const labels: Array<[string, number]> = [['cold water Ø32', 3]];
    const bare = evidence([summary([], [colour('#0000ff', labels)])]);
    assert.deepEqual([bare.filings, bare.questions], [[], []]);
    const off = labelEvidence(
      [summary(LATIN, [colour('#0000ff', labels)])],
      new Map(),
      { labelledShare: 5, words: false },
    );
    assert.deepEqual(off.filings, []);
    // A colour with no labels is left as it was.
    const none = evidence([summary(LATIN, [colour('#0000ff', [])])]);
    assert.deepEqual([none.filings, none.questions], [[], []]);
  });

  it('leaves a colour --assign files to --assign', () => {
    const found = labelEvidence(
      [summary(LATIN, [colour('#0000ff', [['cold water Ø32', 3]])])],
      new Map([['#0000ff', 'Irrigation']]),
    );
    assert.deepEqual([found.filings, found.questions], [[], []]);
  });

  it('never files a list an older summary cut short', () => {
    const old = {
      selector: '(no layer)@#0000ff',
      length_m: 10,
      labels: 'cold water Ø32; cold water Ø25; Ø20 and 4 more',
    };
    const found = evidence([summary(LATIN, [old])]);
    assert.deepEqual(found.filings, []);
    assert.equal(found.questions[0]?.reason, 'cut');
  });
});
