// What `bill` names that the sheets show and the bill does not file, from
// outside: the Rooms sheet whenever a summary names rooms (--no-rooms), riser
// labels no --counts save counts, near spellings a count left out, label
// kinds no row files (--labels, --not-quantity), a colour labelled on one
// run asked about rather than filed (--min-label-runs), pipe per head
// (--head-range), and the filing rules used. Two conventions each, English
// and Hebrew, and a sheet lacking the feature. Every name, label and figure
// here is made up.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { labelEvidence } from '../../src/commands/bill.ts';
import { HEAD_WORDS, isHeadRow } from '../../src/commands/checks.ts';
import { seal } from '../../src/commands/common.ts';
import {
  WORDED,
  WORDED_COLOURS,
  WORDED_M,
  WORDED_RISER,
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

type Json = Record<string, unknown>;
let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  return body(r.stdout);
};
const save = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));
const saved = (file: string): Json =>
  JSON.parse(readFileSync(join(dir, file), 'utf8'));
const sheetOf = (file: string, name: string): Json[] =>
  records(readWorkbook(readFileSync(join(dir, file))), name);
/** The answer bill kept in the workbook, as the printed table gives it. */
const lines = (doc: Json): Json[] => rowsOf(doc, 'answer');
const checkOf = (doc: Json, name: string): Json | undefined =>
  rowsOf(doc, 'checks').find((c) => c.check === name);

/** A made-up summary of one sheet: 20 m of one system, and what it names. */
const summary = (file: string, extra: Json = {}): Json => ({
  file,
  page: 1,
  scale: {
    ratio: 100,
    pt_per_m: 28.35,
    basis: 'bar',
    text: '1:100, made up',
  },
  legend_box: [900, 80, 1100, 300],
  totals: { assigned: 20, unassigned: 0, unassigned_share_pct: 0 },
  systems: [
    {
      system: 'Cold water',
      length_m: 20,
      runs: 2,
      selector: 'CW@#00ffff',
      legend: true,
    },
  ],
  sizes: [
    {
      group: 'Cold water',
      size: 'Ø25',
      length_m: 20,
      labelled_m: 20,
      width_m: 0,
      runs: 2,
    },
  ],
  runs: [],
  unassigned: [],
  legend: [{ text: 'Cold water', at: '950,100' }],
  checks: [{ check: 'scale', result: 'pass', detail: 'bar agrees' }],
  not_read: [],
  ...extra,
});

// Room names in two conventions.
const ROOMS = {
  en: [
    { room: 'Bathroom', places: [[100, 100] as const, [300, 100] as const] },
    { room: 'Office', places: [[100, 400] as const] },
  ],
  he: [
    { room: 'חדר רחצה', places: [[100, 100] as const, [300, 100] as const] },
  ],
};

describe('bill: the Rooms sheet whenever a summary names rooms', () => {
  before(() => {
    dir = fixtureFolder();
    save('r-en.json', summary('r-en.pdf', { room_names: ROOMS.en }));
    save('r-he.json', summary('r-he.pdf', { room_names: ROOMS.he }));
    save('r-none.json', summary('r-none.pdf', { room_names: [] }));
    // Saved before room_names: its rooms with no place of their names.
    save(
      'r-old.json',
      summary('r-old.pdf', { rooms: [{ name: 'Bathroom', area_m2: 4 }] }),
    );
  });

  for (const lang of ['en', 'he'] as const)
    it(`writes it without --rooms (${lang})`, async () => {
      const doc = await ok(
        'bill',
        `F1=r-${lang}.json`,
        '--xlsx',
        `r-${lang}.xlsx`,
        '--lang',
        lang,
      );
      // The sheet holds the rooms; the output lists them only with --rooms,
      // so they do not push the answer down.
      const rooms = sheetOf(
        `r-${lang}.xlsx`,
        lang === 'en' ? 'Rooms' : 'חדרים',
      );
      assert.deepEqual(
        rooms
          .map((r) => [Object.values(r)[1], Object.values(r)[2]])
          .filter((r) => r[1] !== null),
        ROOMS[lang].map((r) => [r.room, r.places.length]),
      );
      assert.equal(doc.rooms, undefined);
      const asked = await ok(
        'bill',
        `F1=r-${lang}.json`,
        '--xlsx',
        `r-${lang}-asked.xlsx`,
        '--lang',
        lang,
        '--rooms',
      );
      assert.deepEqual(
        rowsOf(asked, 'rooms').map((r) => [r.room, r.count]),
        ROOMS[lang].map((r) => [r.room, r.places.length]),
      );
      assert.match(
        String(doc.workbook_sheets),
        lang === 'en' ? /Rooms 4/ : /חדרים 2/,
      );
      assert.equal(checkOf(doc, 'rooms')?.result, 'pass');
    });

  it('leaves it out with --no-rooms, and refuses --no-rooms with --rooms', async () => {
    const doc = await ok(
      'bill',
      'F1=r-en.json',
      '--xlsx',
      'r-no.xlsx',
      '--no-rooms',
    );
    assert.doesNotMatch(String(doc.workbook_sheets), /Rooms/);
    assert.equal(checkOf(doc, 'rooms'), undefined);
    const r = await run(
      'bill',
      'F1=r-en.json',
      '--xlsx',
      'r-both.xlsx',
      '--no-rooms',
      '--rooms',
    );
    assert.equal(r.code, 2);
    assert.match(r.stdout, /--no-rooms leaves the Rooms sheet out/);
  });

  it('writes none for a sheet that names no room', async () => {
    const doc = await ok('bill', 'F1=r-none.json', '--xlsx', 'r-none.xlsx');
    assert.doesNotMatch(String(doc.workbook_sheets), /Rooms/);
    assert.equal(checkOf(doc, 'rooms'), undefined);
  });

  it('names a summary saved before room_names in Gaps, and refuses it only with --rooms', async () => {
    await ok('bill', 'F1=r-en.json', 'F2=r-old.json', '--xlsx', 'r-old.xlsx');
    const gaps = sheetOf('r-old.xlsx', 'Gaps').filter(
      (g) => g.item === 'rooms',
    );
    assert.equal(gaps.length, 1);
    assert.equal(gaps[0]?.sheet, 'r-old.pdf');
    assert.match(String(gaps[0]?.detail), /save it again/);
    const r = await run(
      'bill',
      'F1=r-en.json',
      'F2=r-old.json',
      '--xlsx',
      'r-old2.xlsx',
      '--rooms',
    );
    assert.notEqual(r.code, 0);
    assert.match(r.stdout, /saved by an earlier version/);
  });
});

describe('bill: riser labels no --counts save counts', () => {
  before(() => {
    dir = fixtureFolder();
    const risers = (texts: string[]) =>
      texts.map((t, i) => ({
        series: t.split(' ')[0],
        size: 'Ø50',
        direction: 'UP',
        text: t,
        at: [200 + i * 40, 200],
      }));
    save(
      'u-en.json',
      summary('u-en.pdf', {
        risers: risers(['P-7 Ø50 UP', 'P-8 Ø50 UP']),
        tag_series: [
          {
            series: '#',
            code: '#',
            count: 3,
            ids: ['1', '2', '3'],
            sizes: ['Ø75'],
            legend: true,
          },
        ],
      }),
    );
    save(
      'u-he.json',
      summary('u-he.pdf', { risers: risers(['קו-7 Ø50 עולה']) }),
    );
    save('u-none.json', summary('u-none.pdf', { risers: [], tag_series: [] }));
    save('u-en-tags.json', {
      file: 'u-en.pdf',
      page: 1,
      tags: [{ series: '#', size: 'Ø75', frame: 'circle', count: 3 }],
      places: [
        { series: '#', size: 'Ø75', frame: 'circle', x: 10, y: 10 },
        { series: '#', size: 'Ø75', frame: 'circle', x: 20, y: 10 },
        { series: '#', size: 'Ø75', frame: 'circle', x: 30, y: 10 },
      ],
      risers: [{ series: 'P-7', size: 'Ø50', count: 1 }],
      riser_places: [{ series: 'P-7', size: 'Ø50', x: 200, y: 200 }],
    });
    save('u-he-counts.json', {
      file: 'u-he.pdf',
      page: 1,
      counts: [
        {
          text: 'קו-7 Ø50 עולה',
          variants: ['קו-7 Ø50 עולה'],
          size: null,
          count: 1,
          places: [[200, 200]],
          left_out: 0,
        },
      ],
    });
  });

  it('writes a gaps row per floor, and names it in the answer (English, tags and UP labels)', async () => {
    const doc = await ok(
      'bill',
      'F1=u-en.json',
      'F2=u-none.json',
      '--xlsx',
      'u.xlsx',
    );
    const gaps = sheetOf('u.xlsx', 'Gaps').filter(
      (g) => g.item === 'riser labels',
    );
    assert.deepEqual(
      gaps.map((g) => [g.floor, g.sheet]),
      [['F1', 'u-en.pdf']],
    );
    assert.match(
      String(gaps[0]?.detail),
      /^5 riser labels \(tags and one-label risers\) counted by no --counts save; run `tags --save` and pass it$/,
    );
    assert.equal(checkOf(doc, 'riser labels')?.result, 'look');
    // One answer line for every floor.
    assert.deepEqual(
      lines(doc)
        .filter((l) => l.code === 'riser labels')
        .map((l) => l.text),
      [
        'Riser labels (tags and one-label risers) counted by no tag count, so not in the bill: floor F1 5.',
      ],
    );
  });

  it('writes none once a tags save of the sheet, or a row on counted tags, is given', async () => {
    const doc = await ok(
      'bill',
      'F1=u-en.json',
      '--counts',
      'F1=u-en-tags.json',
      '--xlsx',
      'u-tags.xlsx',
    );
    assert.equal(checkOf(doc, 'riser labels'), undefined);
    // Or a --rows row of the floor on the worker's own tag count, in either
    // language's basis.
    for (const [basis, lang] of [
      ['counted tags', 'en'],
      ['ספירת תגיות', 'he'],
    ]) {
      writeFileSync(
        join(dir, `u-rows-${lang}.csv`),
        `floor,description,size,unit,quantity,basis\nF1,Riser,Ø50,each,5,${basis}\n`,
      );
      const own = await ok(
        'bill',
        'F1=u-en.json',
        '--rows',
        `u-rows-${lang}.csv`,
        '--xlsx',
        `u-rows-${lang}.xlsx`,
      );
      assert.equal(checkOf(own, 'riser labels'), undefined);
    }
    // A row on another basis leaves the gap.
    writeFileSync(
      join(dir, 'u-rows-other.csv'),
      'floor,description,size,unit,quantity,basis\nF1,Valve,Ø50,each,5,symbols\n',
    );
    const other = await ok(
      'bill',
      'F1=u-en.json',
      '--rows',
      'u-rows-other.csv',
      '--xlsx',
      'u-rows-other.xlsx',
    );
    assert.equal(checkOf(other, 'riser labels')?.result, 'look');
  });

  it('counts a riser label a labels --count save counts as covered (Hebrew)', async () => {
    const before = await ok(
      'bill',
      'F1=u-he.json',
      '--xlsx',
      'u-he.xlsx',
      '--lang',
      'he',
    );
    const gaps = sheetOf('u-he.xlsx', 'פערים והנחות').filter(
      (g) => g.נושא === 'תוויות זקפים',
    );
    assert.equal(gaps.length, 1);
    assert.match(String(checkOf(before, 'riser labels')?.detail), /F1: 1/);
    const after = await ok(
      'bill',
      'F1=u-he.json',
      '--counts',
      'F1=u-he-counts.json',
      '--xlsx',
      'u-he2.xlsx',
    );
    assert.equal(checkOf(after, 'riser labels'), undefined);
  });
});

describe('bill: near spellings a --counts save did not count', () => {
  before(() => {
    dir = fixtureFolder();
    save('n-a.json', summary('n-a.pdf'));
    save('n-b.json', summary('n-b.pdf'));
    const counts = (
      file: string,
      t: string,
      near: string,
      places: number[][],
    ) => ({
      file,
      page: 1,
      legend_box: [900, 80, 1100, 300],
      counts: [
        {
          text: t,
          variants: [t],
          size: null,
          count: 2,
          places: [
            [100, 500],
            [200, 500],
          ],
          left_out: 0,
        },
      ],
      near: [{ text: t, near, count: places.length, at: '0,0', places }],
    });
    // English: two near spellings on the plan, one in the legend box.
    save(
      'n-a-counts.json',
      counts('n-a.pdf', 'FD', 'F.D', [
        [300, 500],
        [400, 500],
        [950, 150],
      ]),
    );
    // Hebrew: one near spelling.
    save(
      'n-b-counts.json',
      counts('n-b.pdf', 'תא ביקורת', 'תא בקורת', [[300, 500]]),
    );
  });

  for (const [floor, file, row] of [
    ['F1', 'n-a', "'F.D' near 'FD' not counted (2)"],
    ['F2', 'n-b', "'תא בקורת' near 'תא ביקורת' not counted (1)"],
  ] as const)
    it(`writes it per floor, the legend box left out (${file})`, async () => {
      const doc = await ok(
        'bill',
        `${floor}=${file}.json`,
        '--counts',
        `${floor}=${file}-counts.json`,
        '--xlsx',
        `${file}.xlsx`,
      );
      const gaps = sheetOf(`${file}.xlsx`, 'Gaps').filter(
        (g) => g.item === 'near spellings',
      );
      assert.deepEqual(
        gaps.map((g) => [g.floor, g.detail]),
        [[floor, row]],
      );
      assert.match(String(gaps[0]?.next), /--count '/);
      assert.equal(checkOf(doc, 'near spellings')?.result, 'look');
      // Nothing is added by itself.
      assert.equal(rowsOf(doc, 'floors')[0]?.counted, 2);
    });

  it('writes none for a near label of another pipe size, or a lone letter', async () => {
    const row = (t: string) => ({
      text: t,
      variants: [t],
      size: null,
      count: 1,
      places: [[100, 500]],
      left_out: 0,
    });
    save('n-d-counts.json', {
      file: 'n-a.pdf',
      page: 1,
      counts: [row('CW Ø25'), row('3A')],
      near: [
        {
          text: 'CW Ø25',
          near: 'CW Ø32',
          count: 3,
          at: '0,0',
          places: [[300, 500]],
        },
        { text: '3A', near: 'A', count: 4, at: '0,0', places: [[400, 500]] },
      ],
    });
    const doc = await ok(
      'bill',
      'F1=n-a.json',
      '--counts',
      'F1=n-d-counts.json',
      '--xlsx',
      'n-d.xlsx',
    );
    assert.equal(checkOf(doc, 'near spellings'), undefined);
  });

  it('writes none for a count without near spellings', async () => {
    save('n-c-counts.json', {
      file: 'n-a.pdf',
      page: 1,
      counts: [
        {
          text: 'FD',
          variants: ['FD'],
          size: null,
          count: 1,
          places: [[1, 1]],
          left_out: 0,
        },
      ],
    });
    const doc = await ok(
      'bill',
      'F1=n-a.json',
      '--counts',
      'F1=n-c-counts.json',
      '--xlsx',
      'n-c.xlsx',
    );
    assert.equal(checkOf(doc, 'near spellings'), undefined);
  });
});

describe('bill: label kinds no row files (--labels)', () => {
  const KINDS = {
    en: {
      file: 'k-en.pdf',
      labels: [
        ['Valve chamber', 4],
        ['Meter niche', 2],
        ['FD', 3],
        ['CW Ø25', 6],
        ['Cold water', 2],
        ['Bathroom', 2],
        ['+3.20', 5],
        ['GENERAL NOTES', 1],
        ['A', 9],
        ['See detail 4 on sheet P-201 for every fixing', 2],
        // In the title strip, outside the main view, and in the legend box.
        ['ISSUED FOR TENDER', 3, '1150,800'],
        ['Gas valve', 2, '900,100'],
      ],
      unfiled: ['Valve chamber (4)', 'Meter niche (2)'],
      counted: 'FD',
    },
    he: {
      file: 'k-he.pdf',
      labels: [
        ['תא מגופים', 3],
        ['גומחת מונה', 5],
        ['Ø110', 4],
        ['חדר רחצה', 2],
        ['לעיון', 2, '1150,800'],
      ],
      unfiled: ['תא מגופים (3)'],
      counted: 'גומחת מונה',
    },
  } as const;

  before(() => {
    dir = fixtureFolder();
    for (const [lang, k] of Object.entries(KINDS)) {
      save(
        `k-${lang}.json`,
        summary(k.file, {
          room_names: ROOMS[lang as 'en' | 'he'],
          main_view: { box: [20, 20, 1100, 760], basis: 'frame' },
          legend_box: [850, 40, 1000, 200],
        }),
      );
      writeFileSync(
        join(dir, `k-${lang}-labels.json`),
        JSON.stringify({
          file: k.file,
          page: 1,
          labels: k.labels.map(([text, count, at]) => ({
            text,
            count,
            at: at ?? '100,100',
          })),
        }),
      );
      save(`k-${lang}-counts.json`, {
        file: k.file,
        page: 1,
        counts: [
          {
            text: k.counted,
            variants: [k.counted],
            size: null,
            count: 1,
            places: [[5, 500]],
            left_out: 0,
          },
        ],
      });
    }
    save('k-bare.json', summary('k-bare.pdf'));
    writeFileSync(
      join(dir, 'k-bare-labels.json'),
      JSON.stringify({
        file: 'k-bare.pdf',
        page: 1,
        labels: [{ text: 'NOTES', count: 1 }],
      }),
    );
  });

  for (const lang of ['en', 'he'] as const)
    it(`lists each kind no count, size, system, room or row files on Coverage (${lang})`, async () => {
      const k = KINDS[lang];
      const doc = await ok(
        'bill',
        `F1=k-${lang}.json`,
        '--counts',
        `F1=k-${lang}-counts.json`,
        '--labels',
        `k-${lang}-labels.json`,
        '--xlsx',
        `k-${lang}.xlsx`,
      );
      const coverage = sheetOf(`k-${lang}.xlsx`, 'Coverage');
      assert.equal(coverage[0]?.not_filed, k.unfiled.join('; '));
      assert.equal(checkOf(doc, 'label kinds')?.result, 'look');
      const note = lines(doc).find((l) => l.code === 'not filed');
      assert.match(
        String(note?.text),
        new RegExp(`^Not filed: ${k.unfiled.length} label kind`),
      );
      for (const u of k.unfiled) assert.ok(String(note?.text).includes(u), u);
    });

  it('takes a kind filed by --rows or marked not a quantity, and keeps the reason', async () => {
    writeFileSync(
      join(dir, 'k-rows.csv'),
      'floor,description,unit,quantity,basis\nF1,Valve chamber,each,4,symbols\n',
    );
    const doc = await ok(
      'bill',
      'F1=k-en.json',
      '--counts',
      'F1=k-en-counts.json',
      '--labels',
      'F1=k-en-labels.json',
      '--rows',
      'k-rows.csv',
      '--not-quantity',
      'Meter niche=an outline priced with the structure',
      '--xlsx',
      'k-done.xlsx',
    );
    assert.equal(sheetOf('k-done.xlsx', 'Coverage')[0]?.not_filed, 'pass');
    assert.equal(checkOf(doc, 'label kinds')?.result, 'pass');
    assert.ok(!lines(doc).some((l) => l.code === 'not filed'));
    const nq = lines(doc).find((l) => l.code === 'not a quantity');
    assert.match(
      String(nq?.text),
      /Meter niche \(an outline priced with the structure\)/,
    );
  });

  it('lists nothing for a sheet whose labels name no kind, and adds no column without --labels', async () => {
    const bare = await ok(
      'bill',
      'F1=k-bare.json',
      '--labels',
      'k-bare-labels.json',
      '--xlsx',
      'k-bare.xlsx',
    );
    assert.equal(checkOf(bare, 'label kinds')?.result, 'pass');
    const none = await ok('bill', 'F1=k-en.json', '--xlsx', 'k-none.xlsx');
    assert.equal(checkOf(none, 'label kinds'), undefined);
    assert.ok(!('not_filed' in (sheetOf('k-none.xlsx', 'Coverage')[0] ?? {})));
  });

  it('refuses what it cannot match, naming what is missing', async () => {
    const cases: Array<[string[], RegExp]> = [
      [
        ['--not-quantity', 'Valve chamber=a note'],
        /give each sheet's `labels --save` with --labels/,
      ],
      [
        ['--labels', 'k-en-labels.json', '--not-quantity', 'Pump=a note'],
        /--not-quantity 1 names a text no --labels save lists/,
      ],
      [
        ['--labels', 'k-he-labels.json'],
        /is of a sheet no summary given holds/,
      ],
      [
        ['--labels', 'k-en-labels.json', '--not-quantity', 'Valve chamber'],
        /--not-quantity takes/,
      ],
    ];
    for (const [flags, message] of cases) {
      const r = await run(
        'bill',
        'F1=k-en.json',
        ...flags,
        '--xlsx',
        'k-bad.xlsx',
      );
      assert.equal(r.code, 2, flags.join(' '));
      assert.match(r.stdout, message);
    }
  });
});

describe('bill: a colour labelled on one run is asked about, not filed', () => {
  before(async () => {
    dir = fixtureFolder();
    for (const script of ['latin', 'hebrew'] as const)
      writeFileSync(
        join(dir, `o-${script}.pdf`),
        wordedSheet(script, { oneRun: true }),
      );
    writeFileSync(
      join(dir, 'o-bare.pdf'),
      wordedSheet('latin', { labels: false, oneRun: true }),
    );
    for (const f of ['o-latin', 'o-hebrew', 'o-bare'])
      await ok('summary', `${f}.pdf`, '--save', `${f}.json`);
  });

  for (const script of ['latin', 'hebrew'] as const)
    it(`saves the runs each label lies on, and asks about the one-run colour (${script})`, async () => {
      const words = WORDED[script];
      const rows = saved(`o-${script}.json`).unassigned as Json[];
      const one = rows.find((u) =>
        String(u.selector).endsWith(WORDED_COLOURS.oneRun),
      );
      const cold = rows.find((u) =>
        String(u.selector).endsWith(WORDED_COLOURS.cold),
      );
      // Two labels on one run; two runs with one label each.
      assert.deepEqual(one?.label_runs, [[0, 1]]);
      assert.deepEqual(cold?.label_runs, [[0], [1]]);
      const doc = await ok(
        'bill',
        `F1=o-${script}.json`,
        '--xlsx',
        `o-${script}.xlsx`,
      );
      assert.match(
        String(doc.assigned_by_labels),
        new RegExp(`^${WORDED_COLOURS.cold}=`),
      );
      assert.doesNotMatch(
        String(doc.assigned_by_labels),
        new RegExp(WORDED_COLOURS.oneRun),
      );
      // Asked whatever its share: 5 m of a 47 m floor is under --ask-over.
      const ask = lines(doc).find((l) => l.code === WORDED_COLOURS.oneRun);
      assert.equal(ask?.kind, 'ask');
      assert.match(
        String(ask?.text),
        new RegExp(
          `One labelled run: its labels lie on fewer than 2 of its runs\\. Include it in ${words.legend[0]}\\?`,
        ),
      );
      // --min-label-runs 1 files it, once --confirm names the system.
      const one1 = await ok(
        'bill',
        `F1=o-${script}.json`,
        '--xlsx',
        `o-${script}-1.xlsx`,
        '--min-label-runs',
        '1',
        '--confirm',
        words.legend[0],
      );
      assert.match(
        String(one1.assigned_by_labels),
        new RegExp(WORDED_COLOURS.oneRun),
      );
      assert.equal(rowsOf(one1, 'floors')[0]?.unassigned_m, WORDED_M.mixed);
    });

  it('asks nothing of a sheet whose colours carry no label', async () => {
    const doc = await ok('bill', 'F1=o-bare.json', '--xlsx', 'o-bare.xlsx');
    assert.equal(doc.assigned_by_labels, undefined);
    assert.ok(!lines(doc).some((l) => /One labelled run/.test(String(l.text))));
  });

  it('counts the places of a summary saved before label_runs, as before', () => {
    const colour = (
      labels: Array<[string, number]>,
      runs?: number[][],
    ): Json => ({
      selector: '(no layer)@#123456',
      length_m: 10,
      labels: '-',
      labelled_m: 8,
      run_labels: labels.map(([label, n]) => ({ label, labels: n })),
      ...(runs ? { label_runs: runs } : {}),
    });
    const docs = (u: Json) => [
      {
        systems: [
          { system: 'Cold water pipe', legend: true },
          { system: 'Gas pipe', legend: true },
        ],
        unassigned: [u],
      },
    ];
    const old = labelEvidence(
      docs(
        colour([
          ['W1-Ø40', 1],
          ['W1-Ø32', 1],
        ]),
      ),
      new Map(),
    );
    assert.deepEqual(
      old.filings.map((f) => f.code),
      ['W1'],
    );
    const one = labelEvidence(
      docs(
        colour(
          [
            ['W1-Ø40', 1],
            ['W1-Ø32', 1],
          ],
          [[0, 1]],
        ),
      ),
      new Map(),
    );
    assert.deepEqual(
      one.questions.map((q) => [q.reason, q.rows]),
      [['run', ['W1']]],
    );
    const loose = labelEvidence(
      docs(
        colour(
          [
            ['W1-Ø40', 1],
            ['W1-Ø32', 1],
          ],
          [[0, 1]],
        ),
      ),
      new Map(),
      { labelledShare: 10, words: true, labelRuns: 1 },
    );
    assert.deepEqual(
      loose.filings.map((f) => f.code),
      ['W1'],
    );
  });

  it('asks about a colour whose one labelled run names a system, whatever its share', () => {
    // `layers --by fill` read the colour's one label as naming a system: the
    // name a worker would file it by.
    const named = (labelsName: string, runs?: number[][]): Json => ({
      selector: '(no layer)@#654321',
      length_m: 12,
      labels: 'W1-Ø100',
      labels_name: labelsName,
      labelled_m: 1,
      run_labels: [{ label: 'W1-Ø100', labels: 1 }],
      ...(runs ? { label_runs: runs } : {}),
    });
    const ask = (u: Json, rules?: Parameters<typeof labelEvidence>[2]) =>
      labelEvidence([{ systems: [], unassigned: [u] }], new Map(), rules)
        .questions.filter((q) => q.reason === 'run')
        .map((q) => [q.reason, q.rows]);
    for (const name of ['Rising main, 1 of 1 label', 'קו עולה, 1 of 1 label'])
      assert.deepEqual(ask(named(name, [[0]])), [
        ['run', [name.slice(0, name.indexOf(','))]],
      ]);
    // A summary saved before label_runs: its count of labels stands in.
    assert.deepEqual(ask(named('Rising main, 1 of 1 label')), [
      ['run', ['Rising main']],
    ]);
    // On two runs, or with --min-label-runs 1, no one-run question.
    assert.deepEqual(
      ask({
        ...named('Rising main, 2 of 2 labels', [[0], [1]]),
        run_labels: [
          { label: 'W1-Ø100', labels: 1 },
          { label: 'W1-Ø80', labels: 1 },
        ],
      }),
      [],
    );
    assert.deepEqual(
      ask(named('Rising main, 1 of 1 label', [[0]]), {
        labelledShare: 10,
        words: true,
        labelRuns: 1,
      }),
      [],
    );
    // A colour no labels name asks nothing by name.
    assert.deepEqual(ask(named('-', [[0]])), []);
  });
});

describe('bill: pipe per head on each floor with heads and pipe', () => {
  before(() => {
    dir = fixtureFolder();
    save('h1.json', summary('h1.pdf'));
    save('h2.json', summary('h2.pdf'));
    save('h3.json', summary('h3.pdf'));
    // English heads in range, Hebrew heads out of it, a floor with none.
    writeFileSync(
      join(dir, 'h.csv'),
      'floor,description,unit,quantity,basis\nB1,Pendent head,each,8,symbols\nB2,ראש מתז,each,2,symbols\nB3,Valve chamber,each,2,symbols\n',
    );
  });

  it('writes m per head on Coverage, and a gap outside the range, never a change', async () => {
    const doc = await ok(
      'bill',
      'B1=h1.json',
      'B2=h2.json',
      'B3=h3.json',
      '--rows',
      'h.csv',
      '--xlsx',
      'h.xlsx',
    );
    const coverage = sheetOf('h.xlsx', 'Coverage').filter((r) => r.sheet);
    assert.deepEqual(
      coverage.map((r) => [r.floor, r.heads, r.per_head_m]),
      [
        ['B1', 8, 2.5],
        ['B2', 2, 10],
        ['B3', null, null],
      ],
    );
    const gaps = sheetOf('h.xlsx', 'Gaps').filter(
      (g) => g.item === 'pipe per head',
    );
    assert.deepEqual(
      gaps.map((g) => [g.floor, g.detail]),
      [
        [
          'B2',
          '20 m over 2 heads: 10 m per head, outside 2-5 m: check the pipe and the heads; nothing is changed',
        ],
      ],
    );
    assert.equal(checkOf(doc, 'pipe per head')?.result, 'look');
    assert.deepEqual(
      rowsOf(doc, 'floors').map((f) => f.length_m),
      [20, 20, 20],
    );
  });

  it('reads a head row by a whole word, not equipment named after heads', () => {
    for (const d of [
      'Pendent head',
      'Upright heads, K5.6',
      'ראש מתז פנדנט',
      'וראש מתז',
      'מתז',
      'ראשים',
    ])
      assert.ok(isHeadRow(d, HEAD_WORDS), d);
    for (const d of [
      'Sprinkler station',
      'Sprinkler valve',
      'Headroom clearance',
      'תחנת מתזים קומתית',
      'נקודת ניקוז מתזים',
      'צינור ראשי',
    ])
      assert.ok(!isHeadRow(d, HEAD_WORDS), d);
    assert.ok(isHeadRow('Pendent sprinkler', ['sprinkler']));
  });

  it('takes --head-range and --heads, and writes nothing for a set with no heads', async () => {
    const wide = await ok(
      'bill',
      'B1=h1.json',
      'B2=h2.json',
      '--rows',
      'h.csv',
      '--head-range',
      '2-12',
      '--xlsx',
      'h-wide.xlsx',
    );
    assert.equal(checkOf(wide, 'pipe per head')?.result, 'pass');
    const own = await ok(
      'bill',
      'B3=h3.json',
      '--rows',
      'h.csv',
      '--heads',
      'chamber',
      '--xlsx',
      'h-own.xlsx',
    );
    assert.match(String(checkOf(own, 'pipe per head')?.detail), /B3: 10 m/);
    const none = await ok('bill', 'B3=h3.json', '--xlsx', 'h-none.xlsx');
    assert.equal(checkOf(none, 'pipe per head'), undefined);
    const bad = await run(
      'bill',
      'B1=h1.json',
      '--head-range',
      '5-2',
      '--xlsx',
      'h-bad.xlsx',
    );
    assert.equal(bad.code, 2);
    assert.match(bad.stdout, /--head-range takes/);
  });
});

describe('bill: the filing rules used, on Coverage and in the answer', () => {
  before(() => {
    dir = fixtureFolder();
    save('f.json', summary('f.pdf'));
  });

  it('writes every rule with its default, and nothing more at the defaults', async () => {
    const doc = await ok('bill', 'F1=f.json', '--xlsx', 'f.xlsx');
    const rows = sheetOf('f.xlsx', 'Coverage');
    const last = rows.at(-1);
    assert.equal(last?.floor, 'filing rules');
    assert.equal(
      last?.check,
      'filing: label words on (default on); labelled share 10% (default 10%); label runs 2 (default 2)',
    );
    assert.equal(checkOf(doc, 'filing rules'), undefined);
    assert.ok(!lines(doc).some((l) => l.code === 'filing rules'));
  });

  for (const lang of ['en', 'he'] as const)
    it(`marks each rule away from its default, and the answer names it (${lang})`, async () => {
      const doc = await ok(
        'bill',
        'F1=f.json',
        '--label-words',
        'off',
        '--labelled-share',
        '100',
        '--lang',
        lang,
        '--xlsx',
        `f-${lang}.xlsx`,
      );
      const rows = sheetOf(
        `f-${lang}.xlsx`,
        lang === 'en' ? 'Coverage' : 'כיסוי',
      );
      const last = rows.at(-1) as Json;
      assert.equal(
        Object.values(last)[0],
        lang === 'en' ? 'filing rules' : 'כללי שיוך',
      );
      assert.ok(
        Object.values(last).includes(
          'filing: label words off (default on), changed; labelled share 100% (default 10%), changed; label runs 2 (default 2)',
        ),
      );
      assert.equal(checkOf(doc, 'filing rules')?.result, 'look');
      const line = lines(doc).find((l) => l.code === 'filing rules');
      assert.match(
        String(line?.text),
        /label words off \(default on\); labelled share 100% \(default 10%\)/,
      );
    });
});

describe('summary: the risers written as one label', () => {
  before(() => {
    dir = fixtureFolder();
    for (const script of ['latin', 'hebrew'] as const) {
      writeFileSync(
        join(dir, `s-${script}.pdf`),
        wordedSheet(script, { risers: true }),
      );
      writeFileSync(join(dir, `s-${script}-none.pdf`), wordedSheet(script));
    }
  });

  for (const script of ['latin', 'hebrew'] as const)
    it(`saves each, with the office's direction words (${script})`, async () => {
      const r = WORDED_RISER[script];
      const words = r.words ? ['--risers', r.words] : [];
      await ok(
        'summary',
        `s-${script}.pdf`,
        ...words,
        '--save',
        `s-${script}.json`,
      );
      await ok(
        'summary',
        `s-${script}-none.pdf`,
        ...words,
        '--save',
        `s-${script}-none.json`,
      );
      const risers = saved(`s-${script}.json`).risers as Json[];
      assert.deepEqual(
        risers.map((x) => [x.text, x.size]),
        [[r.text, 'Ø50']],
      );
      assert.deepEqual(saved(`s-${script}-none.json`).risers, []);
      // Without the office's words, a Hebrew direction word marks no riser.
      if (r.words) {
        await ok(
          'summary',
          `s-${script}.pdf`,
          '--save',
          `s-${script}-dflt.json`,
        );
        assert.deepEqual(saved(`s-${script}-dflt.json`).risers, []);
      }
      const doc = await ok(
        'bill',
        `F1=s-${script}.json`,
        '--xlsx',
        `s-${script}.xlsx`,
      );
      assert.match(
        String(checkOf(doc, 'riser labels')?.detail),
        /^riser labels \(tags and one-label risers\) counted by no --counts save, F1: 1; run /,
      );
    });
});
