// A colour the legend does not list, labelled on one run, is a question for
// the owner even when `summary --system` names it: the summary marks the
// system `asked`, and `bill` lists it among the questions with its metres
// and keeps it out of the totals until `bill --confirm <system>` takes it
// in. Made-up sheets (test/fixtures/label-filing.ts) in two conventions,
// Latin font text and Hebrew stroke-font text, with a colour drawn as one
// 5 m run that two cold water labels lie on, and a colour labelled along
// both of its runs; and the same sheet with no labels, which lacks the
// feature.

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
import type { Content } from '../fixtures/pdf.ts';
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
const saved = (file: string): Json =>
  JSON.parse(readFileSync(join(dir, file), 'utf8'));

const ONE = `Cold extension=(no layer)@${WORDED_COLOURS.oneRun}`;
const TWO = `Cold branch=(no layer)@${WORDED_COLOURS.cold}`;
/** The legend's four colours, 6 m each. */
const LEGEND_M = 4 * WORDED_M.legend;

const systemOf = (doc: Json, name: string): Json | undefined =>
  (doc.systems as Json[]).find((s) => s.system === name);

describe('summary --system marks a one-run colour off the legend as asked', () => {
  before(async () => {
    dir = fixtureFolder();
    for (const script of ['latin', 'hebrew'] as const)
      writeFileSync(
        join(dir, `a-${script}.pdf`),
        wordedSheet(script, { oneRun: true }),
      );
    writeFileSync(
      join(dir, 'a-bare.pdf'),
      wordedSheet('latin', { labels: false, oneRun: true }),
    );
    for (const f of ['a-latin', 'a-hebrew', 'a-bare'])
      await ok(
        'summary',
        `${f}.pdf`,
        '--system',
        ONE,
        '--system',
        TWO,
        '--save',
        `${f}.json`,
      );
  });

  for (const script of ['latin', 'hebrew'] as const)
    it(`marks it, with its run and labels, and not the colour labelled along two runs (${script})`, async () => {
      const doc = saved(`a-${script}.json`);
      const one = systemOf(doc, 'Cold extension');
      assert.equal(one?.length_m, WORDED_M.oneRun);
      assert.match(
        String(one?.asked),
        /^labels on 1 of its runs, under 2, on a colour the legend does not list: bill asks the owner and keeps it out of the totals until --confirm 'Cold extension'$/,
      );
      assert.deepEqual(one?.label_runs, [[0, 1]]);
      assert.deepEqual(
        ((one?.run_labels ?? []) as Json[]).map((l) => l.label).sort(),
        [`${WORDED[script].cold} Ø40`, `${WORDED[script].cold} Ø50`].sort(),
      );
      assert.equal(systemOf(doc, 'Cold branch')?.asked, undefined);
      // The legend's systems are never asked.
      assert.ok(
        (doc.systems as Json[])
          .filter((s) => s.basis === 'legend')
          .every((s) => s.asked === undefined),
      );
      // The answer says so in a check.
      const check = (doc.checks as Json[]).find(
        (c) => c.check === 'asked systems',
      );
      assert.equal(check?.result, 'look');
      assert.match(String(check?.detail), /^Cold extension 5 m: labels on 1/);
    });

  it('marks nothing on the sheet lacking labels', () => {
    const doc = saved('a-bare.json');
    assert.ok((doc.systems as Json[]).every((s) => s.asked === undefined));
    assert.ok(!(doc.checks as Json[]).some((c) => c.check === 'asked systems'));
  });

  it('shows the mark on screen', async () => {
    const r = await ok('summary', 'a-latin.pdf', '--system', ONE);
    const row = rowsOf(r, 'systems').find((s) => s.system === 'Cold extension');
    assert.match(String(row?.asked), /^labels on 1 of its runs/);
  });
});

describe('bill and an asked system', () => {
  for (const script of ['latin', 'hebrew'] as const)
    it(`asks about it with its metres and keeps it out of the totals (${script})`, async () => {
      const doc = await ok(
        'bill',
        `F1=a-${script}.json`,
        '--xlsx',
        `a-${script}.xlsx`,
      );
      const floor = rowsOf(doc, 'floors')[0];
      // The legend's colours and the colour labelled along both runs.
      assert.equal(floor?.length_m, LEGEND_M + WORDED_M.cold);
      assert.equal(
        floor?.unassigned_m,
        WORDED_M.oneRun + WORDED_M.mixed,
        JSON.stringify(floor),
      );
      const ask = rowsOf(doc, 'answer').find(
        (l) => l.code === WORDED_COLOURS.oneRun,
      );
      assert.equal(ask?.kind, 'ask');
      assert.match(String(ask?.text), /5 m on F1/);
      assert.match(
        String(ask?.text),
        new RegExp(
          `One labelled run: its labels lie on fewer than 2 of its runs\\. Include it in ${WORDED[script].legend[0]}\\?`,
        ),
      );
    });

  for (const script of ['latin', 'hebrew'] as const)
    it(`takes it in with --confirm (${script})`, async () => {
      const doc = await ok(
        'bill',
        `F1=a-${script}.json`,
        '--xlsx',
        `a-${script}-c.xlsx`,
        '--confirm',
        'cold extension',
      );
      const floor = rowsOf(doc, 'floors')[0];
      assert.equal(floor?.length_m, LEGEND_M + WORDED_M.cold + WORDED_M.oneRun);
      assert.ok(
        !rowsOf(doc, 'answer').some((l) => l.code === WORDED_COLOURS.oneRun),
      );
    });

  it('refuses --confirm for a system no summary asks about', async () => {
    for (const name of ['Cold branch', 'Steam']) {
      const r = await run(
        'bill',
        'F1=a-latin.json',
        '--xlsx',
        'a-bad.xlsx',
        '--confirm',
        name,
      );
      assert.equal(r.code, 2, r.stdout);
      assert.match(
        String(body(r.stdout).message),
        new RegExp(
          `^--confirm ${name} names no asked system: the summaries ask about Cold extension`,
        ),
      );
    }
  });

  it('bills the sheet lacking labels as before', async () => {
    const doc = await ok('bill', 'F1=a-bare.json', '--xlsx', 'a-bare.xlsx');
    assert.equal(
      rowsOf(doc, 'floors')[0]?.length_m,
      LEGEND_M + WORDED_M.cold + WORDED_M.oneRun,
    );
  });
});

/** Points per metre at 1:100. */
const M100 = ((72 / 25.4) * 1000) / 100;
/** A colour no legend row lists, in two runs: 7 m along y = 507, 4 m down x = 755. */
const LONG = { x0: 542, x1: 542 + 7 * M100, y: 507 };
const SHORT = { x: 755, y0: 167, y1: 167 + 4 * M100 };
const TEAL = '#00a0a0';

/**
 * The colour's runs, a size label along the long one only, and tags that
 * start with the system's code: by each run (`own`), by one run (`one`),
 * or by the cold water pipe, another colour's run (`elsewhere`).
 */
const teal =
  (tags: 'own' | 'one' | 'elsewhere') =>
  (c: Content): void => {
    c.pen(0x00a0a0, 1.2);
    c.line(LONG.x0, LONG.y, LONG.x1, LONG.y);
    c.line(SHORT.x, SHORT.y0, SHORT.x, SHORT.y1);
    c.grey(0, 1);
    c.text('Ø75', LONG.x0 + 60, LONG.y - 1.5, 7);
    if (tags === 'own' || tags === 'one')
      c.text('SW-1', LONG.x0 + 20, LONG.y - 12, 7);
    if (tags === 'own') c.text('SW-2', SHORT.x + 8, SHORT.y0 + 30, 7);
    if (tags === 'elsewhere') {
      c.text('SW-3', 122, 300, 7);
      c.text('SW-4', 122, 400, 7);
    }
  };

describe('summary --system and a colour whose own tags name it', () => {
  before(() => {
    for (const tags of ['own', 'one', 'elsewhere'] as const)
      writeFileSync(
        join(dir, `t-${tags}.pdf`),
        plumbingSheet({ titleStrip: 'right', extra: teal(tags) }),
      );
  });

  const asked = async (file: string) => {
    const r = await ok('summary', file, '--system', `SW=(no layer)@${TEAL}`);
    return rowsOf(r, 'systems').find((s) => s.system === 'SW')?.asked;
  };

  it('does not ask about a system whose tags lie by two of its runs', async () => {
    assert.equal(await asked('t-own.pdf'), undefined);
  });

  it('asks about one whose tags lie by one run only', async () => {
    assert.match(String(await asked('t-one.pdf')), /^labels on 1 of its runs/);
  });

  it("asks about one whose name is written on another colour's pipe", async () => {
    assert.match(
      String(await asked('t-elsewhere.pdf')),
      /^labels on 1 of its runs/,
    );
  });
});
