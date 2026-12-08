// A --sheet the owner names with one of the bill's own sheet titles keeps
// it: the owner asked for that sheet by name. The bill gives its own sheet
// another title, its own with " (drawing)" (" (שרטוט)" with --lang he), or
// the one --own-title gives, and says so in its output, its answer and the
// answer the workbook keeps, so a hand-in finds the bill's sheets under
// their new titles. Two drawing conventions: an English set whose systems
// are named by layer, and a Hebrew set whose systems are named by colour.
// A set whose owner sheets take no title of the bill's keeps every title.
// Every name, code and figure here is invented.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { readWorkbook, records, type Workbook } from '../fixtures/xlsx.ts';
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
  assert.equal(r.stderr, '', args.join(' '));
  return body(r.stdout);
};
const book = (file: string): Workbook =>
  readWorkbook(readFileSync(join(dir, file)));
const save = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));

/** The answer a workbook keeps, its parts joined, parsed. */
function answerIn(file: string): Record<string, unknown> {
  const custom = book(file).parts.get('docProps/custom.xml') ?? '';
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
  const text = parts
    ? Array.from(
        { length: Number(parts[1]) },
        (_, i) => props.get(`drawing-axi-answer-${i + 1}`) ?? '',
      ).join('')
    : head;
  return JSON.parse(text) as Record<string, unknown>;
}

const scale = {
  ratio: 100,
  pt_per_m: (72 / 25.4) * 10,
  basis: 'bar',
  text: '1:100, made up',
};
const pass = { check: 'scale', result: 'pass', detail: 'bar agrees' };
const sized = (group: string, size: string, length_m: number) => ({
  group,
  size,
  length_m,
  labelled_m: size === 'unsized' ? null : length_m,
  width_m: size === 'unsized' ? null : 0,
  runs: 1,
});

// An English sheet: systems by layer, one colour no legend names, and pipe
// with no size label.
const EN_SHEET = {
  file: 'en-level-3.pdf',
  page: 1,
  scale,
  totals: { assigned: 47, unassigned: 5, unassigned_share_pct: 10 },
  systems: [
    { system: 'Hot water', length_m: 31, runs: 2, selector: 'PL-HOTW' },
    { system: 'Waste', length_m: 16, runs: 1, selector: 'PL-WST' },
  ],
  sizes: [
    sized('Hot water', 'DN20', 24),
    sized('Hot water', 'unsized', 7),
    sized('Waste', 'DN100', 16),
  ],
  runs: [],
  unassigned: [
    {
      selector: 'PL-MISC@#a0a0a0',
      length_m: 5,
      runs: 2,
      share_pct: 10,
      labels: '-',
      legend: false,
    },
  ],
  checks: [pass],
  not_read: [],
};
// A Hebrew sheet: systems by colour.
const HE_SHEET = {
  file: 'he-floor-2.pdf',
  page: 1,
  scale,
  totals: { assigned: 33, unassigned: 0, unassigned_share_pct: 0 },
  systems: [
    { system: 'השקיה', length_m: 21, runs: 2, selector: '#3366cc' },
    { system: 'שפכים', length_m: 12, runs: 1, selector: '#996633' },
  ],
  sizes: [sized('השקיה', 'Ø20', 21), sized('שפכים', 'Ø90', 12)],
  runs: [],
  unassigned: [],
  checks: [pass],
  not_read: [],
};

before(() => {
  dir = realpathSync(fixtureFolder());
  save('en.json', EN_SHEET);
  save('he.json', HE_SHEET);
  writeFileSync(
    join(dir, 'po.csv'),
    'Part,Metres,Required pieces,Ordered pieces,Shortage pieces\n' +
      'Hot water DN20,24,4,3,1\nWaste DN100,16,3,3,0\n',
  );
  writeFileSync(join(dir, 'order.csv'), 'Part,Ordered\nHot water DN20,3\n');
  writeFileSync(join(dir, 'he.csv'), 'פריט,מטר\nהשקיה Ø20,21\n');
});

describe('bill: an owner sheet named as one of the bill own sheets', () => {
  it('keeps the owner titles, English, compared without case', async () => {
    const doc = await ok(
      'bill',
      'L3=en.json',
      '--storeys',
      'L3=2',
      '--sheet',
      'Coverage=po.csv',
      '--sheet',
      'bill=order.csv',
      '--xlsx',
      'en.xlsx',
    );
    const xlsx = book('en.xlsx');
    assert.deepEqual(xlsx.names, [
      'Bill (drawing)',
      'Summary',
      'Coverage (drawing)',
      'Unassigned',
      'Gaps',
      'Coverage',
      'bill',
    ]);
    // The owner's sheets keep their titles and rows.
    assert.deepEqual(xlsx.sheets.get('Coverage'), [
      [
        'Part',
        'Metres',
        'Required pieces',
        'Ordered pieces',
        'Shortage pieces',
      ],
      ['Hot water DN20', 24, 4, 3, 1],
      ['Waste DN100', 16, 3, 3, 0],
    ]);
    assert.deepEqual(xlsx.sheets.get('bill'), [
      ['Part', 'Ordered'],
      ['Hot water DN20', 3],
    ]);
    // The bill's sheets hold what they hold under their own titles.
    assert.equal(
      records(xlsx, 'Coverage (drawing)')[0]?.sheet,
      'en-level-3.pdf',
    );
    assert.ok(
      records(xlsx, 'Bill (drawing)').some((r) => r.description === 'Waste'),
    );
    // The Summary's formulas read the bill's sheet by its new title.
    assert.equal(
      xlsx.formulas.get('Summary')?.get('D2'),
      `'Bill (drawing)'!F2*2`,
    );
    assert.deepEqual(rowsOf(doc, 'retitled'), [
      { own: 'Bill', title: 'Bill (drawing)' },
      { own: 'Coverage', title: 'Coverage (drawing)' },
    ]);
    assert.match(
      String(doc.workbook_sheets),
      /^Bill \(drawing\) \d+, Summary \d+, Coverage \(drawing\) \d+, Unassigned \d+, Gaps \d+, Coverage 2, bill 1$/,
    );
    const answer = answerIn('en.xlsx');
    assert.deepEqual(answer.sheets_added, ['Coverage', 'bill']);
    assert.deepEqual(answer.retitled, [
      { own: 'Bill', title: 'Bill (drawing)' },
      { own: 'Coverage', title: 'Coverage (drawing)' },
    ]);
    const note = rowsOf(doc, 'answer').find((r) => r.code === 'sheet titles');
    assert.equal(
      note?.text,
      "Sheet titles: the owner's bill keeps its title, and the drawing's Bill sheet is Bill (drawing); the owner's Coverage keeps its title, and the drawing's Coverage sheet is Coverage (drawing).",
    );
    // The workbook is the one bill wrote.
    const check = await ok('bill', '--check', 'en.xlsx');
    assert.equal(check.check, 'pass');
    assert.equal(
      check.retitled,
      'Bill=Bill (drawing); Coverage=Coverage (drawing)',
    );
  });

  it('names a retitled sheet by its new title where the bill points to it', async () => {
    const doc = await ok(
      'bill',
      'L3=en.json',
      '--sheet',
      'Gaps=po.csv',
      '--sheet',
      'UNASSIGNED=order.csv',
      '--xlsx',
      'en-gaps.xlsx',
    );
    const xlsx = book('en-gaps.xlsx');
    assert.deepEqual(xlsx.names, [
      'Bill',
      'Coverage',
      'Unassigned (drawing)',
      'Gaps (drawing)',
      'Gaps',
      'UNASSIGNED',
    ]);
    const rows = records(xlsx, 'Bill');
    assert.equal(
      rows.find((r) => r.size === 'unsized')?.remarks,
      'no size label or band width: see Gaps (drawing)',
    );
    assert.equal(
      rows.find((r) => r.item === null && r.floor === 'L3')?.remarks,
      '5 m unassigned, in no total: see Unassigned (drawing)',
    );
    assert.match(
      String(
        rowsOf(doc, 'checks').find((c) => c.check === 'unassigned')?.detail,
      ),
      /on the Unassigned \(drawing\) sheet/,
    );
  });

  it('takes the title --own-title gives, with or without an owner sheet', async () => {
    const doc = await ok(
      'bill',
      'L3=en.json',
      '--sheet',
      'Coverage=po.csv',
      '--own-title',
      'coverage=Drawing coverage',
      '--own-title',
      'Bill=Takeoff',
      '--xlsx',
      'en-own.xlsx',
    );
    assert.deepEqual(book('en-own.xlsx').names, [
      'Takeoff',
      'Drawing coverage',
      'Unassigned',
      'Gaps',
      'Coverage',
    ]);
    assert.deepEqual(rowsOf(doc, 'retitled'), [
      { own: 'Bill', title: 'Takeoff' },
      { own: 'Coverage', title: 'Drawing coverage' },
    ]);
    assert.equal(
      rowsOf(doc, 'answer').find((r) => r.code === 'sheet titles')?.text,
      "Sheet titles: the drawing's Bill sheet is Takeoff, as --own-title gives it; the owner's Coverage keeps its title, and the drawing's Coverage sheet is Drawing coverage.",
    );
    assert.equal((await ok('bill', '--check', 'en-own.xlsx')).check, 'pass');
  });

  it('keeps the owner title in Hebrew', async () => {
    const doc = await ok(
      'bill',
      'F2=he.json',
      '--lang',
      'he',
      '--sheet',
      'כיסוי=he.csv',
      '--xlsx',
      'he.xlsx',
    );
    const xlsx = book('he.xlsx');
    assert.deepEqual(xlsx.names, [
      'כתב כמויות',
      'כיסוי (שרטוט)',
      'פערים והנחות',
      'כיסוי',
    ]);
    assert.deepEqual(xlsx.sheets.get('כיסוי'), [
      ['פריט', 'מטר'],
      ['השקיה Ø20', 21],
    ]);
    assert.deepEqual(rowsOf(doc, 'retitled'), [
      { own: 'כיסוי', title: 'כיסוי (שרטוט)' },
    ]);
    assert.deepEqual(answerIn('he.xlsx').retitled, [
      { own: 'כיסוי', title: 'כיסוי (שרטוט)' },
    ]);
    assert.equal(
      rowsOf(doc, 'answer').find((r) => r.code === 'sheet titles')?.text,
      'שמות הגיליונות: הגיליון כיסוי של הבעלים נשאר בשמו, וגיליון כיסוי של השרטוט נקרא כיסוי (שרטוט).',
    );
    const check = await ok('bill', '--check', 'he.xlsx');
    assert.equal(check.check, 'pass');
    assert.equal(check.retitled, 'כיסוי=כיסוי (שרטוט)');
    // --own-title names the bill's sheet in either language.
    await ok(
      'bill',
      'F2=he.json',
      '--lang',
      'he',
      '--sheet',
      'כיסוי=he.csv',
      '--own-title',
      'Coverage=כיסוי השרטוט',
      '--xlsx',
      'he-own.xlsx',
    );
    assert.deepEqual(book('he-own.xlsx').names, [
      'כתב כמויות',
      'כיסוי השרטוט',
      'פערים והנחות',
      'כיסוי',
    ]);
  });

  it('keeps every title when no owner sheet takes one of the bill', async () => {
    for (const [lang, file, title] of [
      ['en', 'L3=en.json', 'Orders'],
      ['he', 'F2=he.json', 'הזמנות'],
    ] as const) {
      const out = `plain-${lang}.xlsx`;
      const doc = await ok(
        'bill',
        file,
        '--lang',
        lang,
        '--sheet',
        `${title}=po.csv`,
        // A title of the bill's in the other language is no clash.
        '--sheet',
        `${lang === 'en' ? 'כיסוי' : 'Coverage'}=order.csv`,
        '--xlsx',
        out,
      );
      assert.equal(doc.retitled, undefined, lang);
      assert.equal('retitled' in answerIn(out), false, lang);
      assert.equal(
        rowsOf(doc, 'answer').some((r) => r.code === 'sheet titles'),
        false,
        lang,
      );
      assert.equal(
        book(out).names.includes(lang === 'en' ? 'Coverage' : 'כיסוי'),
        true,
        lang,
      );
      const check = await ok('bill', '--check', out);
      assert.equal(check.check, 'pass', lang);
      assert.equal('retitled' in check, false, lang);
    }
  });

  it('refuses a title it cannot give, naming --own-title', async () => {
    const cases: Array<[string[], RegExp]> = [
      [
        [
          '--sheet',
          'Coverage=po.csv',
          '--sheet',
          'coverage (drawing)=order.csv',
        ],
        /--sheet 'Coverage' takes the title of the bill's Coverage sheet, and --sheet 'coverage \(drawing\)' the title the bill gives it then\. Give the bill's sheet a title with --own-title 'Coverage=<title>'\./,
      ],
      [
        [
          '--lang',
          'he',
          '--sheet',
          'כיסוי=po.csv',
          '--sheet',
          'כיסוי (שרטוט)=order.csv',
        ],
        /--own-title 'כיסוי=<title>'/,
      ],
      [
        [
          '--sheet',
          'Coverage=po.csv',
          '--own-title',
          'Coverage=Orders',
          '--sheet',
          'Orders=order.csv',
        ],
        /--own-title 'Coverage=Orders' gives the bill's Coverage sheet the title of the owner's --sheet 'Orders'\. Give it another title\./,
      ],
      [
        ['--own-title', 'Bill=Gaps'],
        /The bill's Bill and Gaps sheets would both be titled 'Gaps'\. Give each its own title with --own-title\./,
      ],
      [
        ['--own-title', 'Orders=Mine'],
        /--own-title 'Orders' is not a title the bill gives its own sheets: Bill, Summary, Rooms, Coverage, Unassigned, Gaps\./,
      ],
      [
        ['--own-title', 'Gaps=A', '--own-title', 'gaps=B'],
        /names the bill's Gaps sheet twice/,
      ],
      [['--own-title', 'Gaps=History'], /not History/],
      [['--own-title', 'Gaps'], /--own-title '<own>=<new>'/],
      [
        ['--sheet', 'Coverage=po.csv', '--sheet', 'COVERAGE=order.csv'],
        /--sheet 'COVERAGE' is given twice\. Give each sheet its own title\./,
      ],
    ];
    for (const [flags, pattern] of cases) {
      const args = ['bill', 'L3=en.json', ...flags, '--xlsx', 'refused.xlsx'];
      const r = await run(...args);
      assert.equal(r.code, 2, `${args.join(' ')}: ${r.stdout}`);
      assert.match(r.stdout, pattern, args.join(' '));
    }
  });
});
