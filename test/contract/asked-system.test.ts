// A colour the legend does not list, labelled on one run, is a question for
// the owner even when `summary --system` names it: the summary marks the
// system `asked`, and `bill` lists it among the questions with its metres
// and keeps it out of the totals until `bill --confirm <system>` takes it
// in. Each --confirm goes into the answer, which must say that the owner
// confirmed it and when. A --min-label-runs under the default that files a
// colour the default holds needs --confirm as an --assign of it does. Made-up sheets (test/fixtures/label-filing.ts) in two conventions,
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
import { readWorkbook } from '../fixtures/xlsx.ts';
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

/** The answer a workbook keeps, its parts joined, parsed. */
function answerIn(file: string): Json {
  const custom =
    readWorkbook(readFileSync(join(dir, file))).parts.get(
      'docProps/custom.xml',
    ) ?? '';
  const props = new Map<string, string>();
  for (const m of custom.matchAll(
    /name="([^"]+)"><vt:lpwstr>([\s\S]*?)<\/vt:lpwstr>/g,
  ))
    props.set(
      m[1] as string,
      (m[2] as string)
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&'),
    );
  const head = props.get('drawing-axi-answer') ?? '';
  const parts = /^parts (\d+)$/.exec(head);
  return JSON.parse(
    parts
      ? Array.from(
          { length: Number(parts[1]) },
          (_, i) => props.get(`drawing-axi-answer-${i + 1}`) ?? '',
        ).join('')
      : head,
  ) as Json;
}

/** The answer names the system as confirmed, with its 5 m, and must say so. */
const saysConfirmed = (doc: Json, xlsx: string, system: string) => {
  const line = rowsOf(doc, 'answer').find(
    (l) => l.code === system && /--confirm/.test(String(l.text)),
  );
  assert.equal(line?.kind, 'ask', JSON.stringify(rowsOf(doc, 'answer')));
  assert.equal(
    line?.text,
    `${system} takes in ${WORDED_COLOURS.oneRun} on the owner's word, given with --confirm: ${WORDED_M.oneRun} m on F1. Say in the answer that the owner confirmed it, and when; if the owner has not, bill again without --confirm and ask.`,
  );
  const answer = answerIn(xlsx);
  assert.ok((answer.must_ask as string[]).includes(system));
  const [entry] = answer.confirmed as Array<Json & { floors: Json[] }>;
  assert.equal(entry?.system, system);
  assert.equal(entry?.code, WORDED_COLOURS.oneRun);
  assert.equal(entry?.floors[0]?.m, WORDED_M.oneRun);
};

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
      saysConfirmed(doc, `a-${script}-c.xlsx`, 'Cold extension');
    });

  it('writes the confirmed line in Hebrew', async () => {
    const doc = await ok(
      'bill',
      'F1=a-hebrew.json',
      '--lang',
      'he',
      '--xlsx',
      'a-he-c.xlsx',
      '--confirm',
      'Cold extension',
    );
    const line = rowsOf(doc, 'answer').find((l) => l.code === 'Cold extension');
    assert.equal(line?.kind, 'ask');
    assert.match(String(line?.text), /--confirm/);
    assert.match(String(line?.text), /5 מ'/);
  });

  it('keeps no confirmed entry in an answer given no --confirm', async () => {
    await ok('bill', 'F1=a-latin.json', '--xlsx', 'a-none.xlsx');
    assert.equal(answerIn('a-none.xlsx').confirmed, undefined);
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

  // `--assign` of the held colour would take the run into a total without
  // the owner's word: refused, under the system or under another, until
  // --confirm names it.
  const held = (
    target: string,
    confirmed: boolean,
    key = WORDED_COLOURS.oneRun,
  ) =>
    new RegExp(
      `^--assign 1 files ${key.replace(/[()]/g, '\\$&')} under ${target}, but Cold extension is held for the owner \\(labels on 1 of its runs, a colour the legend does not list\\): its ${WORDED_M.oneRun} m stay out of the totals until the owner answers\\. Ask in the answer; pass --confirm 'Cold extension' ${confirmed ? 'only after the owner says it is that pipe' : `with this --assign only after the owner says it is ${target}`}\\.$`,
    );
  /** Each way --assign names the colour, and how the refusal writes it. */
  const ONE_KEYS = [
    [WORDED_COLOURS.oneRun, WORDED_COLOURS.oneRun],
    [WORDED_COLOURS.oneRun.slice(1).toUpperCase(), WORDED_COLOURS.oneRun],
    [
      `(no layer)@${WORDED_COLOURS.oneRun}`,
      `(no layer)@${WORDED_COLOURS.oneRun}`,
    ],
  ];

  for (const script of ['latin', 'hebrew'] as const) {
    it(`refuses --assign of its colour without --confirm (${script})`, async () => {
      for (const [i, [key, shown]] of ONE_KEYS.entries()) {
        const r = await run(
          'bill',
          `F1=a-${script}.json`,
          '--xlsx',
          `a-${script}-held-${i}.xlsx`,
          '--assign',
          `${key}=Cold extension`,
        );
        assert.equal(r.code, 2, r.stdout);
        assert.match(
          String(body(r.stdout).message),
          held('Cold extension', true, shown),
        );
      }
    });

    it(`refuses --assign of its colour under another system (${script})`, async () => {
      const r = await run(
        'bill',
        `F1=a-${script}.json`,
        '--xlsx',
        `a-${script}-other.xlsx`,
        '--assign',
        `${WORDED_COLOURS.oneRun}=Cold branch`,
      );
      assert.equal(r.code, 2, r.stdout);
      assert.match(String(body(r.stdout).message), held('Cold branch', false));
    });

    it(`takes --assign of its colour with --confirm, as --confirm alone (${script})`, async () => {
      const doc = await ok(
        'bill',
        `F1=a-${script}.json`,
        '--xlsx',
        `a-${script}-ac.xlsx`,
        '--assign',
        `${WORDED_COLOURS.oneRun}=Cold extension`,
        '--confirm',
        'Cold extension',
      );
      const floor = rowsOf(doc, 'floors')[0];
      assert.equal(floor?.length_m, LEGEND_M + WORDED_M.cold + WORDED_M.oneRun);
      assert.equal(floor?.unassigned_m, WORDED_M.mixed);
      assert.match(String(doc.confirmed), /^Cold extension: taken in/);
      saysConfirmed(doc, `a-${script}-ac.xlsx`, 'Cold extension');
      assert.ok(
        !rowsOf(doc, 'answer').some((l) => l.code === WORDED_COLOURS.oneRun),
      );
    });

    it(`files its run under another system with --confirm and that --assign (${script})`, async () => {
      const doc = await ok(
        'bill',
        `F1=a-${script}.json`,
        '--xlsx',
        `a-${script}-ao.xlsx`,
        '--assign',
        `${WORDED_COLOURS.oneRun}=Cold branch`,
        '--confirm',
        'Cold extension',
      );
      const floor = rowsOf(doc, 'floors')[0];
      assert.equal(floor?.length_m, LEGEND_M + WORDED_M.cold + WORDED_M.oneRun);
      assert.equal(floor?.unassigned_m, WORDED_M.mixed);
      assert.equal(doc.confirmed, undefined);
      saysConfirmed(doc, `a-${script}-ao.xlsx`, 'Cold branch');
      const total = (rowsOf(doc, 'checks') as Json[]).find(
        (c) => c.check === 'bill total',
      );
      assert.match(
        String(total?.detail),
        new RegExp(`plus ${WORDED_M.oneRun} m filed with --assign`),
      );
      assert.ok(
        !rowsOf(doc, 'answer').some((l) => l.code === WORDED_COLOURS.oneRun),
      );
    });

    it(`still files an unheld colour with --assign, and still asks about the held one (${script})`, async () => {
      const doc = await ok(
        'bill',
        `F1=a-${script}.json`,
        '--xlsx',
        `a-${script}-mixed.xlsx`,
        '--assign',
        `${WORDED_COLOURS.mixed}=Mixed`,
      );
      const floor = rowsOf(doc, 'floors')[0];
      assert.equal(floor?.length_m, LEGEND_M + WORDED_M.cold + WORDED_M.mixed);
      assert.equal(floor?.unassigned_m, WORDED_M.oneRun);
      const ask = rowsOf(doc, 'answer').find(
        (l) => l.code === WORDED_COLOURS.oneRun,
      );
      assert.equal(ask?.kind, 'ask');
    });
  }

  it('files a colour with --assign on the sheet lacking labels, which holds nothing', async () => {
    const doc = await ok(
      'bill',
      'F1=a-bare.json',
      '--xlsx',
      'a-bare-mixed.xlsx',
      '--assign',
      `${WORDED_COLOURS.mixed}=Mixed`,
    );
    const floor = rowsOf(doc, 'floors')[0];
    assert.equal(
      floor?.length_m,
      LEGEND_M + WORDED_M.cold + WORDED_M.oneRun + WORDED_M.mixed,
    );
    assert.equal(floor?.unassigned_m, 0);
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

// A colour the legend does not list, whose labels name a system but lie on
// fewer runs than --min-label-runs, with no `summary --system` naming it:
// the bill itself keeps it out of the totals and asks. An --assign that
// files it is refused the same way until --confirm names the system it
// files it under; the owner's answer. Two conventions of the same labels
// (Latin font and Hebrew stroke-font words), a colour tagged by a code on
// one run, and the sheet lacking labels, which holds nothing.
describe('bill --assign of a colour the bill holds for the owner', () => {
  before(async () => {
    dir ??= fixtureFolder();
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
      await ok('summary', `${f}.pdf`, '--save', `${f}-plain.json`);
    // A third convention: pipe labels of a code and a DN size, both on the
    // long run of the two.
    writeFileSync(
      join(dir, 't-coded.pdf'),
      plumbingSheet({
        titleStrip: 'right',
        extra: (c: Content) => {
          c.pen(0x00a0a0, 1.2);
          c.line(LONG.x0, LONG.y, LONG.x1, LONG.y);
          c.line(SHORT.x, SHORT.y0, SHORT.x, SHORT.y1);
          c.grey(0, 1);
          c.text('SW-1 DN50', LONG.x0 + 20, LONG.y - 1.5, 7);
          c.text('SW-1 DN65', LONG.x0 + 120, LONG.y - 1.5, 7);
        },
      }),
    );
    await ok('summary', 't-coded.pdf', '--save', 't-coded-plain.json');
  });

  const heldBy = (key: string, target: string, named: string, metres: number) =>
    new RegExp(
      `^--assign 1 files ${key.replace(/[()]/g, '\\$&')} under ${target}, but bill holds ${WORDED_COLOURS.oneRun.replace(/[()]/g, '\\$&')} for the owner \\(its labels name ${named} but lie on fewer than 2 of its runs, a colour the legend does not list\\): its ${metres} m stay out of the totals until the owner answers\\. Ask in the answer; pass --confirm '${target}' with this --assign only after the owner says it is ${target}\\.$`,
    );

  for (const script of ['latin', 'hebrew'] as const) {
    const row = WORDED[script].legend[0];
    const file = `F1=a-${script}-plain.json`;

    it(`asks about it with no --assign (${script})`, async () => {
      const doc = await ok('bill', file, '--xlsx', `p-${script}.xlsx`);
      const ask = rowsOf(doc, 'answer').find(
        (l) => l.code === WORDED_COLOURS.oneRun,
      );
      assert.equal(ask?.kind, 'ask');
      assert.match(String(ask?.text), /One labelled run/);
    });

    it(`refuses --assign of it, under its labels' system or another (${script})`, async () => {
      for (const [i, [key, target]] of [
        [WORDED_COLOURS.oneRun, row],
        [`(no layer)@${WORDED_COLOURS.oneRun}`, row],
        [WORDED_COLOURS.oneRun, 'Cold extension'],
      ].entries()) {
        const r = await run(
          'bill',
          file,
          '--xlsx',
          `p-${script}-held-${i}.xlsx`,
          '--assign',
          `${key}=${target}`,
        );
        assert.equal(r.code, 2, r.stdout);
        assert.match(
          String(body(r.stdout).message),
          heldBy(key as string, target as string, row, WORDED_M.oneRun),
        );
      }
    });

    it(`files it with --assign and --confirm of that system (${script})`, async () => {
      const doc = await ok(
        'bill',
        file,
        '--xlsx',
        `p-${script}-ok.xlsx`,
        '--assign',
        `${WORDED_COLOURS.oneRun}=Cold extension`,
        '--confirm',
        'cold extension',
      );
      const floor = rowsOf(doc, 'floors')[0];
      assert.equal(floor?.length_m, LEGEND_M + WORDED_M.cold + WORDED_M.oneRun);
      assert.equal(floor?.unassigned_m, WORDED_M.mixed);
      assert.ok(
        !rowsOf(doc, 'answer').some((l) => l.code === WORDED_COLOURS.oneRun),
      );
      saysConfirmed(doc, `p-${script}-ok.xlsx`, 'Cold extension');
    });

    it(`still files a colour it does not hold with --assign (${script})`, async () => {
      const doc = await ok(
        'bill',
        file,
        '--xlsx',
        `p-${script}-mixed.xlsx`,
        '--assign',
        `${WORDED_COLOURS.mixed}=Mixed`,
      );
      const ask = rowsOf(doc, 'answer').find(
        (l) => l.code === WORDED_COLOURS.oneRun,
      );
      assert.equal(ask?.kind, 'ask');
    });

    it(`refuses --min-label-runs 1 that files it, with --assign or without (${script})`, async () => {
      const lowered = [
        'bill',
        file,
        '--xlsx',
        `p-${script}-runs1.xlsx`,
        '--min-label-runs',
        '1',
      ];
      const r = await run(...lowered);
      assert.equal(r.code, 2, r.stdout);
      assert.equal(
        String(body(r.stdout).message),
        `--min-label-runs 1 files ${WORDED_COLOURS.oneRun} under ${row}, but bill holds ${WORDED_COLOURS.oneRun} for the owner (its labels name ${row} but lie on fewer than 2 of its runs, a colour the legend does not list): its ${WORDED_M.oneRun} m stay out of the totals until the owner answers. Ask in the answer; pass --confirm '${row}' with this --min-label-runs only after the owner says it is ${row}.`,
      );
      const a = await run(
        ...lowered,
        '--assign',
        `${WORDED_COLOURS.oneRun}=Cold extension`,
      );
      assert.equal(a.code, 2, a.stdout);
      assert.match(
        String(body(a.stdout).message),
        heldBy(WORDED_COLOURS.oneRun, 'Cold extension', row, WORDED_M.oneRun),
      );
    });

    it(`files it with --min-label-runs 1 and --confirm of the system its labels name (${script})`, async () => {
      const doc = await ok(
        'bill',
        file,
        '--xlsx',
        `p-${script}-runs1c.xlsx`,
        '--min-label-runs',
        '1',
        '--confirm',
        row,
      );
      const floor = rowsOf(doc, 'floors')[0];
      assert.equal(floor?.length_m, LEGEND_M + WORDED_M.cold + WORDED_M.oneRun);
      saysConfirmed(doc, `p-${script}-runs1c.xlsx`, row);
    });

    it(`refuses --min-label-runs 1 that files an asked system's colour (${script})`, async () => {
      await ok(
        'summary',
        `a-${script}.pdf`,
        '--system',
        ONE,
        '--save',
        `n-${script}.json`,
      );
      const r = await run(
        'bill',
        `F1=n-${script}.json`,
        '--xlsx',
        `n-${script}.xlsx`,
        '--min-label-runs',
        '1',
      );
      assert.equal(r.code, 2, r.stdout);
      assert.match(
        String(body(r.stdout).message),
        /^--min-label-runs 1 files .* pass --confirm 'Cold extension' with this --min-label-runs only after the owner says it is Cold extension\.$/,
      );
    });
  }

  it('takes --min-label-runs 1 that files nothing the default holds', async () => {
    await ok(
      'bill',
      'F1=a-bare-plain.json',
      '--xlsx',
      'p-bare-runs1.xlsx',
      '--min-label-runs',
      '1',
    );
  });

  it('refuses --min-label-runs 1 for a colour whose code labels lie on one run, until --confirm names the code', async () => {
    const lowered = [
      'bill',
      'F1=t-coded-plain.json',
      '--min-label-runs',
      '1',
      '--xlsx',
    ];
    const r = await run(...lowered, 't-coded-1.xlsx');
    assert.equal(r.code, 2, r.stdout);
    assert.match(
      String(body(r.stdout).message),
      new RegExp(
        `^--min-label-runs 1 files ${TEAL} under SW-1, but bill holds`,
      ),
    );
    const doc = await ok(...lowered, 't-coded-1c.xlsx', '--confirm', 'sw-1');
    assert.ok(
      rowsOf(doc, 'answer').some((l) => l.kind === 'ask' && l.code === 'SW-1'),
    );
  });

  it('refuses --confirm that names no held --assign', async () => {
    const r = await run(
      'bill',
      'F1=a-latin-plain.json',
      '--xlsx',
      'p-bad.xlsx',
      '--assign',
      `${WORDED_COLOURS.oneRun}=Cold extension`,
      '--confirm',
      'Cold extension',
      '--confirm',
      'Steam',
    );
    assert.equal(r.code, 2, r.stdout);
    assert.match(
      String(body(r.stdout).message),
      /^--confirm Steam names no asked system/,
    );
  });

  it('refuses --assign of a colour whose code labels lie on one run', async () => {
    const doc = await ok(
      'bill',
      'F1=t-coded-plain.json',
      '--xlsx',
      't-coded.xlsx',
    );
    const ask = rowsOf(doc, 'answer').find((l) => l.code === TEAL);
    assert.equal(ask?.kind, 'ask', JSON.stringify(rowsOf(doc, 'answer')));
    for (const target of ['SW-1', 'Storm']) {
      const r = await run(
        'bill',
        'F1=t-coded-plain.json',
        '--xlsx',
        `t-coded-${target}.xlsx`,
        '--assign',
        `${TEAL}=${target}`,
      );
      assert.equal(r.code, 2, r.stdout);
      assert.match(
        String(body(r.stdout).message),
        new RegExp(
          `^--assign 1 files ${TEAL} under ${target}, but bill holds ${TEAL} for the owner \\(its labels name SW-1 but lie on fewer than 2 of its runs`,
        ),
      );
    }
    await ok(
      'bill',
      'F1=t-coded-plain.json',
      '--xlsx',
      't-coded-ok.xlsx',
      '--assign',
      `${TEAL}=Storm`,
      '--confirm',
      'Storm',
    );
  });

  it('files a colour with --assign on the sheet lacking labels, which holds nothing', async () => {
    await ok(
      'bill',
      'F1=a-bare-plain.json',
      '--xlsx',
      'p-bare.xlsx',
      '--assign',
      `${WORDED_COLOURS.oneRun}=Cold extension`,
    );
  });
});
