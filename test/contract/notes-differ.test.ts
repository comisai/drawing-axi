// The notes of a set's sheets, from outside: `summary` keeps each sheet's
// notes (a label of many words, or lines stacked as one paragraph), and
// `bill` lists those one sheet writes one way and another sheet another way
// on its Gaps sheet and in the answer, as design questions; --not-relevant
// marks one that is not. A plot time, a room tag caught beside a note, and a
// floor's number after a title make no difference, and two notes of other
// topics that share only common words are not one note. Two conventions, English
// and Hebrew, and a set whose notes agree. Every sheet, note and figure here
// is made up.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import type { Comment, Content } from '../fixtures/pdf.ts';
import { plumbingSheet } from '../fixtures/summary.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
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
const save = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));

/** A note in lines, left aligned, under one another. */
const lines = (c: Content, x: number, y: number, list: string[]) => {
  c.grey(0, 1);
  list.forEach((t, i) => {
    c.text(t, x, y + i * 10, 7);
  });
};

/** The English sheets: the note's middle line is what differs. */
const english =
  (source: string, time: string, tag = 545, aside = ASIDE_A) =>
  (c: Content) => {
    lines(c, 300, 560, [
      'INSULATION: every exposed pipe in the car park is',
      source,
      'as the specification requires.',
    ]);
    // Another note, of another topic, sharing only common words.
    c.text(aside, 300, 700, 7);
    c.text('FLAT 3', 300, tag, 7);
    c.text(`Plotted on the office printer at ${time} 3/2/2025`, 600, 800, 6);
  };
const EN_A = 'wrapped in 25 mm foam on levels 1 to 9,';
const ASIDE_A = 'CONTRACTOR TO VERIFY ALL THE LOCATION OF FIXTURES';
const ASIDE_B = 'ALL THE LOCATION OF EXISTING PIPES TO BE KEPT';
const EN_B = 'wrapped in mineral wool on levels 8 to the top,';

/** Stroke-font text, as CAD writes Hebrew. */
const shx = (text: string, x: number, y: number, size = 7): Comment => ({
  text,
  x0: x - text.length * size * 0.55,
  y0: y - size,
  x1: x,
  y1: y,
});
/** The Hebrew sheets: right aligned lines, as Hebrew is written. */
const hebrew = (source: string): Comment[] =>
  ['כל צנרת גלויה בחניון תבודד', source, 'כנדרש במפרט הטכני.'].map((t, i) =>
    shx(t, 500, 560 + i * 10),
  );
const HE_A = 'בקצף 25 מ"מ במפלסים 1 עד 9 בלבד';
const HE_B = 'בצמר סלעים ממפלס 8 ועד העליון';

before(() => {
  dir = realpathSync(fixtureFolder());
  writeFileSync(
    join(dir, 'en-a.pdf'),
    plumbingSheet({ extra: english(EN_A, '09:41:07') }),
  );
  writeFileSync(
    join(dir, 'en-b.pdf'),
    plumbingSheet({ extra: english(EN_B, '09:42:15', 545, ASIDE_B) }),
  );
  writeFileSync(
    join(dir, 'en-a2.pdf'),
    // A room tag close above it is caught in the paragraph.
    plumbingSheet({ extra: english(EN_A, '09:43:20', 552) }),
  );
  writeFileSync(
    join(dir, 'he-a.pdf'),
    plumbingSheet({ comments: hebrew(HE_A) }),
  );
  writeFileSync(
    join(dir, 'he-b.pdf'),
    plumbingSheet({ comments: hebrew(HE_B) }),
  );
});

describe('summary keeps the sheet notes', () => {
  it('joins lines stacked as one paragraph into one note (en)', async () => {
    await ok('summary', 'en-a.pdf', '--save', 'en-a.json');
    const notes = saved('en-a.json').notes as Json[];
    assert.ok(
      notes.some(
        (n) =>
          n.text ===
          `INSULATION: every exposed pipe in the car park is ${EN_A} as the specification requires.`,
      ),
      JSON.stringify(notes),
    );
    // The room tag above is no part of it, and no note of its own.
    assert.ok(!notes.some((n) => String(n.text).includes('FLAT 3')));
  });

  it('joins right-aligned lines (he)', async () => {
    await ok('summary', 'he-a.pdf', '--save', 'he-a.json');
    const notes = saved('he-a.json').notes as Json[];
    assert.ok(
      notes.some((n) => String(n.text).includes(`בחניון תבודד ${HE_A} כנדרש`)),
      JSON.stringify(notes),
    );
  });
});

describe('bill lists the notes that differ between sheets', () => {
  before(async () => {
    for (const f of ['en-a', 'en-b', 'en-a2', 'he-a', 'he-b'])
      await ok('summary', `${f}.pdf`, '--save', `${f}.json`);
  });

  for (const lang of ['en', 'he'] as const)
    it(`lists one, with the sheets of each version and the words that differ (${lang})`, async () => {
      const doc = await ok(
        'bill',
        `1-9=${lang}-a.json`,
        `10-12=${lang}-b.json`,
        '--lang',
        lang,
        '--xlsx',
        `${lang}.xlsx`,
      );
      const asks = rowsOf(doc, 'answer').filter((l) =>
        String(l.text).startsWith(
          lang === 'en'
            ? 'Notes differ between sheets'
            : 'הערות שונות בין גיליונות',
        ),
      );
      assert.equal(asks.length, 1, JSON.stringify(rowsOf(doc, 'answer')));
      assert.equal(asks[0]?.kind, 'ask');
      const words =
        lang === 'en'
          ? ['foam', 'mineral', 'top']
          : ['בקצף', 'סלעים', 'העליון'];
      for (const w of words) assert.ok(String(asks[0]?.text).includes(w), w);
      const gaps = records(
        readWorkbook(readFileSync(join(dir, `${lang}.xlsx`))),
        lang === 'en' ? 'Gaps' : 'פערים והנחות',
      ).map((r) => Object.values(r).map(String));
      const row = gaps.find((r) =>
        r.includes(
          lang === 'en'
            ? 'notes that differ between sheets'
            : 'הערות שונות בין גיליונות',
        ),
      );
      assert.ok(row?.some((v) => v.includes(`${lang}-a.pdf`)));
      assert.ok(row?.some((v) => v.includes(`${lang}-b.pdf`)));
    });

  it('lists none where the sheets agree, a plot time and a room tag aside', async () => {
    const doc = await ok(
      'bill',
      '1-9=en-a.json',
      '10-12=en-a2.json',
      '--xlsx',
      'same.xlsx',
    );
    assert.ok(
      !rowsOf(doc, 'answer').some((l) =>
        String(l.text).startsWith('Notes differ'),
      ),
    );
  });

  it('marks one not relevant with --not-relevant, and refuses one it cannot match', async () => {
    const doc = await ok(
      'bill',
      '1-9=en-a.json',
      '10-12=en-b.json',
      '--not-relevant',
      'exposed pipe=the owner insulates the car park',
      '--xlsx',
      'marked.xlsx',
    );
    const line = rowsOf(doc, 'answer').find((l) =>
      String(l.text).startsWith('Notes differ'),
    );
    assert.equal(line?.kind, 'note');
    assert.match(
      String(line?.text),
      /marked not relevant: the owner insulates the car park/,
    );
    const bad = await run(
      'bill',
      '1-9=en-a.json',
      '10-12=en-b.json',
      '--not-relevant',
      'fire hose=none',
      '--xlsx',
      'bad.xlsx',
    );
    assert.equal(bad.code, 2);
    assert.match(bad.stdout, /--not-relevant 1 names no note that differs/);
  });

  it('keeps them in the answer property, and says which summaries kept no notes', async () => {
    const old = saved('en-b.json');
    delete old.notes;
    delete old.sealed;
    save('en-old.json', old);
    save('en-old2.json', { ...old, file: 'en-c.pdf' });
    const doc = await ok(
      'bill',
      '1-9=en-a.json',
      '10-12=en-old.json',
      '13=en-old2.json',
      '--xlsx',
      'old.xlsx',
    );
    assert.ok(
      !rowsOf(doc, 'answer').some((l) =>
        String(l.text).startsWith('Notes differ'),
      ),
    );
    const gaps = records(
      readWorkbook(readFileSync(join(dir, 'old.xlsx'))),
      'Gaps',
    );
    assert.ok(
      gaps.some(
        (g) =>
          g.detail ===
          "2 summaries saved before summaries kept the sheet's notes: their notes are not compared. Run summary again to compare them",
      ),
      JSON.stringify(gaps),
    );
  });

  it('names no picture sheet as unread: a scan has no text to keep notes of', async () => {
    // A scanned sheet, as summary saves it: a picture, not lines.
    save('scan.json', {
      summary: 'a picture, not lines: read it off renders',
      file: 'scan.pdf',
      page: '1 of 1',
      sheet: '841 x 594 mm',
      checks: [],
      tiles: [],
      picture: 'scan.png',
    });
    await ok(
      'bill',
      '1-9=en-a.json',
      '10-12=en-a2.json',
      '13=scan.json',
      '--xlsx',
      'scan.xlsx',
    );
    const gaps = records(
      readWorkbook(readFileSync(join(dir, 'scan.xlsx'))),
      'Gaps',
    );
    assert.ok(
      !gaps.some((g) => /kept the sheet's notes/.test(String(g.detail))),
      JSON.stringify(gaps),
    );
  });
});
