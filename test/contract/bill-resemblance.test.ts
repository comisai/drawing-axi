// An --assign made by resemblance carries that basis: `bill --assign` of a
// colour under the one legend system its summary says it resembles
// (`resembles`), where no label names a system, writes the Bill row's basis
// `filed by resemblance` (`שויך לפי דמיון` with --lang he), not `filed by
// labels`, with the distance in its remarks, the `filed_by_resemblance` head
// line and a note in the answer. Any other --assign is filed as before. Two
// conventions, code captions in English and word captions in Hebrew, and a
// summary that gives no resemblance. Every colour, caption and figure here
// is invented.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  RESEMBLE,
  RESEMBLE_LEGEND,
  resemblanceSheet,
} from '../fixtures/resemblance.ts';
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
/** The Bill sheet's rows, in English column names whatever --lang. */
const HEBREW: Record<string, string> = {
  תיאור: 'description',
  כמות: 'quantity',
  בסיס: 'basis',
  הערות: 'remarks',
};
const bill = (file: string) => {
  const book = readWorkbook(readFileSync(join(dir, file)));
  const he = book.names.includes('כתב כמויות');
  return records(book, he ? 'כתב כמויות' : 'Bill').map((r) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [HEBREW[k] ?? k, v])),
  );
};

const CONVENTIONS = [
  {
    name: 'code',
    lang: [] as string[],
    of: (i: number) =>
      `${RESEMBLE_LEGEND.code.names[i]} - ${RESEMBLE_LEGEND.code.captions[i]}`,
    resembled: 'filed by resemblance',
    labels: 'filed by labels',
  },
  {
    name: 'words',
    lang: ['--lang', 'he'],
    of: (i: number) => RESEMBLE_LEGEND.words.names[i] as string,
    resembled: 'שויך לפי דמיון',
    labels: 'שויך לפי תוויות',
  },
] as const;

before(async () => {
  dir = realpathSync(fixtureFolder());
  for (const c of CONVENTIONS) {
    writeFileSync(join(dir, `${c.name}.pdf`), resemblanceSheet(c.name));
    await ok('summary', `${c.name}.pdf`, '--save', `${c.name}.json`);
    await ok(
      'summary',
      `${c.name}.pdf`,
      '--resemble-within',
      '0',
      '--save',
      `${c.name}-off.json`,
    );
  }
});

for (const c of CONVENTIONS)
  describe(`bill --assign by resemblance, ${c.name} captions`, () => {
    const hot = c.of(1);

    it('writes basis filed by resemblance, the distance, a head line and an answer note', async () => {
      const doc = await ok(
        'bill',
        `F1=${c.name}.json`,
        '--assign',
        `${RESEMBLE.shade.color}=${hot}`,
        '--xlsx',
        `${c.name}-res.xlsx`,
        '--force',
        ...c.lang,
      );
      const row = bill(`${c.name}-res.xlsx`).find(
        (r) => r.basis === c.resembled,
      );
      assert.ok(row, JSON.stringify(bill(`${c.name}-res.xlsx`)));
      assert.equal(row?.description, hot);
      assert.equal(row?.quantity, RESEMBLE.shade.metres);
      assert.match(String(row?.remarks), /13\.7/);
      assert.match(String(row?.remarks), /30/);
      assert.ok(String(row?.remarks).includes(RESEMBLE.shade.color));
      assert.equal(
        doc.filed_by_resemblance,
        `${RESEMBLE.shade.color}=${hot} (13.7, within 30): each --assign files a colour under the one legend system its summary says it resembles, and no label names it. Say in the answer that it is filed by resemblance.`,
      );
      assert.equal(
        rowsOf(doc, 'checks').find((k) => k.check === 'bill total')?.result,
        'pass',
      );
      const note = rowsOf(doc, 'answer').find(
        (r) => r.code === RESEMBLE.shade.color,
      );
      assert.equal(note?.kind, 'note');
      assert.match(String(note?.text), /13\.7/);
      // The colour joins the floor's total.
      assert.equal(doc.set_total_m, 24 + RESEMBLE.shade.metres);
    });

    it('files any other --assign as before', async () => {
      for (const [file, assign] of [
        // A colour between two systems resembles none.
        [`${c.name}.json`, `${RESEMBLE.between.color}=${c.of(0)}`],
        // A colour filed under a system it does not resemble.
        [`${c.name}.json`, `${RESEMBLE.shade.color}=${c.of(2)}`],
        [`${c.name}.json`, `${RESEMBLE.far.color}=${hot}`],
        // A summary that gives no resemblance.
        [`${c.name}-off.json`, `${RESEMBLE.shade.color}=${hot}`],
      ] as const) {
        const doc = await ok(
          'bill',
          `F1=${file}`,
          '--assign',
          assign,
          '--xlsx',
          `${c.name}-other.xlsx`,
          '--force',
          ...c.lang,
        );
        assert.equal(doc.filed_by_resemblance, undefined, assign);
        const bases = bill(`${c.name}-other.xlsx`).map((r) => r.basis);
        assert.ok(bases.includes(c.labels), `${assign}: ${bases}`);
        assert.ok(!bases.includes(c.resembled), assign);
        assert.equal(
          rowsOf(doc, 'answer').find(
            (r) =>
              r.kind === 'note' && /resemblance|דמיון/.test(String(r.text)),
          ),
          undefined,
        );
      }
    });
  });
