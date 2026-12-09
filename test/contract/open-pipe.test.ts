// Pipe in an open overlap, measured once and in no total: `summary --open
// '<name>=<box>'` leaves the box out as --exclude does and measures its
// pipe apart, by system (`open_pipe`, and `open` in the save); `bill`
// counts each name once over the sheets that draw it, at its longest
// measure, in no floor or building total, lists it on Gaps and asks whose
// it is. Two conventions, code captions in English and word captions in
// Hebrew, and sheets with no --open. Every code, caption and figure here is
// invented.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  LINK,
  LINK_BOX,
  LINK_LEGEND,
  linkSheet,
} from '../fixtures/open-link.ts';
import { readWorkbook } from '../fixtures/xlsx.ts';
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
type Json = Record<string, unknown>;
const saved = (file: string): Json =>
  JSON.parse(readFileSync(join(dir, file), 'utf8'));
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const OWN_A = sum(LINK.own.a);
const OWN_B = sum(LINK.own.b);
const LINK_A = sum(LINK.link.a);
const LINK_B = sum(LINK.link.b);

/** The Gaps sheet's rows as cells, whatever --lang. */
const gaps = (file: string): unknown[][] => {
  const book = readWorkbook(readFileSync(join(dir, file)));
  const name = book.names.find((n) => /^(Gaps|פערים)/.test(n));
  return (book.sheets.get(name as string) ?? []).slice(1);
};

const CONVENTIONS = [
  { name: 'code', lang: [] as string[], gap: 'open pipe', unit: 'm' },
  { name: 'words', lang: ['--lang', 'he'], gap: 'צנרת פתוחה', unit: "מ'" },
] as const;

before(async () => {
  dir = realpathSync(fixtureFolder());
  for (const c of CONVENTIONS)
    for (const b of ['a', 'b'] as const) {
      writeFileSync(join(dir, `${c.name}-${b}.pdf`), linkSheet(b, c.name));
      await ok(
        'summary',
        `${c.name}-${b}.pdf`,
        '--save',
        `${c.name}-${b}-plain.json`,
      );
      await ok(
        'summary',
        `${c.name}-${b}.pdf`,
        '--exclude',
        LINK_BOX,
        '--save',
        `${c.name}-${b}-excluded.json`,
      );
    }
});

for (const c of CONVENTIONS)
  describe(`pipe in an open overlap, ${c.name} captions`, () => {
    const cw = LINK_LEGEND[c.name][0];
    const san = LINK_LEGEND[c.name][1];

    it('summary --open leaves the box out of every total and measures its pipe apart, by system', async () => {
      const doc = await ok(
        'summary',
        `${c.name}-a.pdf`,
        '--open',
        `link=${LINK_BOX}`,
        '--save',
        `${c.name}-a.json`,
      );
      assert.equal((doc.totals as Json).assigned, OWN_A);
      assert.equal(
        doc.open_pipe,
        `link: ${LINK_A} m (${cw} ${LINK.link.a[0]} m; ${san} ${LINK.link.a[1]} m) in --open ${LINK_BOX}: pipe whose building or floor is open, left out of every total here. Hand this summary to bill: it counts each name once, in no total, and asks the owner whose it is; once the owner says, run summary again without --open on the sheet of that floor.`,
      );
      const copy = saved(`${c.name}-a.json`);
      assert.deepEqual(copy.open, [
        {
          name: 'link',
          box: LINK_BOX.split(',').map(Number),
          length_m: LINK_A,
          systems: [
            { system: cw, length_m: LINK.link.a[0], in_legend: true },
            { system: san, length_m: LINK.link.a[1], in_legend: true },
          ],
        },
      ]);
      assert.equal(copy.excluded_m, LINK_A);
      // The plain summary counts the link in its floor.
      assert.equal(
        (saved(`${c.name}-a-plain.json`).totals as Json).assigned,
        OWN_A + LINK_A,
      );
      await ok(
        'summary',
        `${c.name}-b.pdf`,
        '--open',
        ` Link =${LINK_BOX}`,
        '--save',
        `${c.name}-b.json`,
      );
    });

    it('bill counts the link once, at its longest measure, in no total, on Gaps and as a question', async () => {
      const doc = await ok(
        'bill',
        `A=${c.name}-a.json`,
        `B=${c.name}-b.json`,
        '--xlsx',
        `${c.name}-open.xlsx`,
        '--force',
        ...c.lang,
      );
      assert.deepEqual(
        rowsOf(doc, 'floors').map((f) => [f.floor, f.length_m]),
        [
          ['A', OWN_A],
          ['B', OWN_B],
        ],
      );
      assert.equal(doc.set_total_m, OWN_A + OWN_B);
      assert.equal(
        doc.open_pipe,
        `link ${LINK_B} m on ${c.name}-a.pdf, ${c.name}-b.pdf: pipe in --open boxes, whose building or floor is open: each name counted once, at its longest measure, and in no floor or building total. The answer asks whose it is; Gaps lists it.`,
      );
      const ask = rowsOf(doc, 'answer').filter((r) => r.code === 'link');
      assert.equal(ask.length, 1);
      assert.equal(ask[0]?.kind, 'ask');
      assert.ok(String(ask[0]?.text).includes(`${LINK_B} ${c.unit}`));
      assert.ok(
        String(ask[0]?.text).includes(`${san} ${LINK.link.b[1]} ${c.unit}`),
      );
      const rows = gaps(`${c.name}-open.xlsx`).filter((g) => g[2] === c.gap);
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.[0], 'A; B');
      assert.equal(rows[0]?.[1], `${c.name}-b.pdf`);
    });

    it('takes the link once from the one sheet that marks it open when the other leaves it out', async () => {
      const doc = await ok(
        'bill',
        `A=${c.name}-a.json`,
        `B=${c.name}-b-excluded.json`,
        '--xlsx',
        `${c.name}-one.xlsx`,
        '--force',
        ...c.lang,
      );
      assert.equal(doc.set_total_m, OWN_A + OWN_B);
      assert.match(
        String(doc.open_pipe),
        new RegExp(`^link ${LINK_A} m on ${c.name}-a\\.pdf:`),
      );
    });

    it('without --open, bills the link in each floor as before, and says nothing of it', async () => {
      const doc = await ok(
        'bill',
        `A=${c.name}-a-plain.json`,
        `B=${c.name}-b-plain.json`,
        '--xlsx',
        `${c.name}-plain.xlsx`,
        '--force',
        ...c.lang,
      );
      assert.equal(doc.set_total_m, OWN_A + LINK_A + OWN_B + LINK_B);
      assert.equal(doc.open_pipe, undefined);
      assert.equal(
        rowsOf(doc, 'answer').find((r) => r.code === 'link'),
        undefined,
      );
      assert.equal(
        gaps(`${c.name}-plain.xlsx`).filter((g) => g[2] === c.gap).length,
        0,
      );
    });
  });

describe('summary --open', () => {
  it('takes a name and a box, and says so', async () => {
    for (const bad of [LINK_BOX, `=${LINK_BOX}`, 'link=1,2,3', 'link=']) {
      const r = await run('summary', 'code-a.pdf', '--open', bad);
      assert.equal(r.code, 2, `${bad}: ${r.stdout}`);
      assert.match(String(body(r.stdout).message), /^--open /);
    }
  });
});
