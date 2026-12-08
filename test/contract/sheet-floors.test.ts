// The floors a sheet covers, from outside: `summary` reads them from the
// sheet's title (one label, or the storey words with the range written under
// them) and splits its level list into them and the floors listed elsewhere;
// --sheet-floors gives them where no title names them; `bill` merges every
// sheet's into the levels no sent sheet covers. Two conventions, English and
// Hebrew, a sheet whose title names no floor and a sheet with no level list.
// Every sheet, label and figure here is made up.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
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

/** A level list in the corner: 10 Roof, 09 down to 00, and B1, B2. */
function levelList(c: Content): void {
  c.grey(0, 1);
  ['10 Roof', '09', '08', '07', '06', '05', '04', '03', '02', '01', '00']
    .concat(['B1', 'B2'])
    .forEach((t, i) => {
      c.text(t, 20, 640 + i * 9, 7);
    });
}

/** English: the title on one label, a note naming a floor in small text. */
function english(c: Content): void {
  levelList(c);
  c.text('RESIDENTIAL FLOORS 03-05 WATER PLAN', 300, 60, 14);
  c.text('riser continues to floor 2', 600, 500, 6);
}

/** Stroke-font text, as CAD writes Hebrew: a comment over its place. */
const shx = (text: string, x: number, y: number, size: number): Comment => ({
  text,
  x0: x,
  y0: y - size,
  x1: x + text.length * size * 0.55,
  y1: y,
});

/** Hebrew: the storey words in the title block, the range on the line under. */
const HEBREW: Comment[] = [
  shx('תכנית מים קומות מגורים', 900, 720, 12),
  shx('06-08', 960, 735, 12),
  shx('המשך לקומה 1', 600, 500, 6),
];

/** A level list and a title that names no floor. */
function untitled(c: Content): void {
  levelList(c);
}

/**
 * A level list, and large text that is no title of floors: an elevation
 * written after a storey word, a plant room's number and a parking area's
 * name with a number, in both conventions.
 */
function rooms(c: Content): void {
  levelList(c);
  c.text('LEVEL +0.00', 300, 60, 14);
  c.text('TECHNICAL ROOM 9', 300, 90, 14);
  c.text('PARKING 4', 300, 120, 14);
}
const ROOMS_HE: Comment[] = [
  shx('מפלס-3.20', 900, 720, 14),
  shx('חדר טכני 9', 900, 760, 14),
  shx('חניון 4', 900, 800, 14),
];

/** A title, and no level list. */
function listless(c: Content): void {
  c.grey(0, 1);
  c.text('FLOOR 3 PLUMBING', 300, 60, 14);
}

before(() => {
  dir = realpathSync(fixtureFolder());
  writeFileSync(join(dir, 'en.pdf'), plumbingSheet({ extra: english }));
  writeFileSync(
    join(dir, 'he.pdf'),
    plumbingSheet({ extra: levelList, comments: HEBREW }),
  );
  writeFileSync(join(dir, 'untitled.pdf'), plumbingSheet({ extra: untitled }));
  writeFileSync(join(dir, 'listless.pdf'), plumbingSheet({ extra: listless }));
  writeFileSync(join(dir, 'rooms.pdf'), plumbingSheet({ extra: rooms }));
  writeFileSync(
    join(dir, 'rooms-he.pdf'),
    plumbingSheet({ extra: levelList, comments: ROOMS_HE }),
  );
});

describe('summary: the floors this sheet covers', () => {
  for (const f of ['rooms', 'rooms-he'])
    it(`reads no floors from an elevation, a plant room or a parking area (${f})`, async () => {
      const doc = await ok('summary', `${f}.pdf`, '--save', `${f}.json`);
      assert.match(
        String(doc.storeys),
        /; this sheet: no title names its floors/,
      );
      assert.equal(saved(`${f}.json`).sheet_floors, null);
    });

  it('reads them from a title on one label (en)', async () => {
    const doc = await ok('summary', 'en.pdf', '--save', 'en.json');
    assert.match(
      String(doc.storeys),
      /; this sheet: 03-05 \(its title: RESIDENTIAL FLOORS 03-05 WATER PLAN\); listed elsewhere: 00-02, 06-09, B1-B2, 10 Roof\. When the brief's units/,
    );
    const own = saved('en.json').sheet_floors as Json;
    assert.deepEqual(own.ids, ['3', '4', '5']);
    assert.equal(own.how, 'title');
    assert.deepEqual(own.listed_elsewhere, [
      '00-02',
      '06-09',
      'B1-B2',
      '10 Roof',
    ]);
  });

  it('reads them from storey words with the range under them (he)', async () => {
    const doc = await ok('summary', 'he.pdf', '--save', 'he.json');
    assert.match(
      String(doc.storeys),
      /; this sheet: 06-08 \(its title: תכנית מים קומות מגורים 06-08\); listed elsewhere: 00-05, 09, B1-B2, 10 Roof\. When the brief's units/,
    );
    assert.deepEqual((saved('he.json').sheet_floors as Json).ids, [
      '6',
      '7',
      '8',
    ]);
  });

  it('says so where no title names them, and takes --sheet-floors', async () => {
    const doc = await ok('summary', 'untitled.pdf', '--save', 'u.json');
    assert.match(
      String(doc.storeys),
      /; this sheet: no title names its floors, so the listed floors on other sheets are not told apart\. Give them with --sheet-floors <floors>/,
    );
    assert.equal(saved('u.json').sheet_floors, null);
    const given = await ok(
      'summary',
      'untitled.pdf',
      '--sheet-floors',
      '00-02',
      '--save',
      'u2.json',
    );
    assert.match(
      String(given.storeys),
      /; this sheet: 00-02 \(given with --sheet-floors\); listed elsewhere: 03-09, B1-B2, 10 Roof\. When the brief's units/,
    );
    const bad = await run('summary', 'untitled.pdf', '--sheet-floors', 'roof');
    assert.equal(bad.code, 2);
    assert.match(
      bad.stdout,
      /--sheet-floors takes the floors this sheet covers/,
    );
  });

  it('prints no storeys line without a level list, and saves the title floors', async () => {
    const doc = await ok('summary', 'listless.pdf', '--save', 'l.json');
    assert.equal(doc.storeys, undefined);
    assert.deepEqual((saved('l.json').sheet_floors as Json).ids, ['3']);
  });
});

/** The instruction for the brief's units, in each language. */
const UNITS = {
  en: "When the brief's units are on no sent sheet, match the owner's words for where they are to these floors, say which of them they are most likely on, and ask for their sheets.",
  he: 'כשהיחידות שבתדריך אינן באף גיליון שנשלח, התאם את דברי הבעלים על מיקומן לקומות האלה, אמור באילו מהן הן כנראה נמצאות, ובקש את הגיליונות שלהן.',
};

describe("the instruction for the brief's units, beside the floors listed elsewhere", () => {
  it('ends the storeys line where floors are listed elsewhere, and only there', async () => {
    const doc = await ok('summary', 'en.pdf');
    assert.ok(String(doc.storeys).endsWith(`10 Roof. ${UNITS.en}`));
    const none = await ok('summary', 'untitled.pdf');
    assert.ok(!String(none.storeys).includes(UNITS.en));
  });

  for (const lang of ['en', 'he'] as const)
    it(`ends bill's ask line and the Gaps row (${lang})`, async () => {
      await ok('summary', 'en.pdf', '--save', 'en.json');
      await ok('summary', 'he.pdf', '--save', 'he.json');
      const doc = await ok(
        'bill',
        'A=en.json',
        'B=he.json',
        '--lang',
        lang,
        '--xlsx',
        `units-${lang}.xlsx`,
      );
      const ask = rowsOf(doc, 'answer').find(
        (l) => l.kind === 'ask' && l.code === '00-02, 09, B1-B2, 10 Roof',
      );
      assert.ok(
        String(ask?.text).endsWith(` ${UNITS[lang]}`),
        String(ask?.text),
      );
      const gaps = records(
        readWorkbook(readFileSync(join(dir, `units-${lang}.xlsx`))),
        lang === 'en' ? 'Gaps' : 'פערים והנחות',
      ).map((r) => Object.values(r).map(String));
      assert.ok(gaps.some((r) => r.some((v) => v.endsWith(UNITS[lang]))));
    });
});

describe('bill: the levels no sent sheet covers', () => {
  before(async () => {
    for (const f of ['en', 'he', 'untitled'])
      if (f === 'untitled')
        await ok('summary', 'untitled.pdf', '--save', 'untitled.json');
      else await ok('summary', `${f}.pdf`, '--save', `${f}.json`);
  });

  it('merges every sheet’s own floors, whatever the floors are called', async () => {
    const doc = await ok(
      'bill',
      'typical A=en.json',
      'typical B=he.json',
      '--xlsx',
      'levels.xlsx',
    );
    const ask = rowsOf(doc, 'answer').find(
      (l) =>
        l.kind === 'ask' && /^Levels no sent sheet covers/.test(String(l.text)),
    );
    assert.equal(ask?.code, '00-02, 09, B1-B2, 10 Roof');
    const gaps = records(
      readWorkbook(readFileSync(join(dir, 'levels.xlsx'))),
      'Gaps',
    );
    const row = gaps.find((g) => g.item === 'levels no sent sheet covers');
    assert.match(
      String(row?.detail),
      /^the level list names 00-02, 09, B1-B2, 10 Roof/,
    );
  });

  it('writes it in Hebrew', async () => {
    const doc = await ok(
      'bill',
      'A=en.json',
      'B=he.json',
      '--lang',
      'he',
      '--xlsx',
      'levels-he.xlsx',
    );
    assert.ok(
      rowsOf(doc, 'answer').some((l) =>
        String(l.text).startsWith(
          'מפלסים שאף גיליון שנשלח אינו מכסה: 00-02, 09, B1-B2, 10 Roof',
        ),
      ),
    );
  });

  it('names every listed floor but the bill’s own when no title names any', async () => {
    const doc = await ok('bill', '03=untitled.json', '--xlsx', 'levels-u.xlsx');
    const ask = rowsOf(doc, 'answer').find(
      (l) =>
        l.kind === 'ask' && /^Levels no sent sheet covers/.test(String(l.text)),
    );
    assert.equal(ask?.code, '00-02, 04-09, B1-B2, 10 Roof');
  });
});
