// `bill --check` from outside: a workbook `bill` or `summary --xlsx` wrote
// passes as it was written and after another tool saves it again with only
// its formatting changed; a changed value or formula, a sheet deleted, added,
// renamed or moved, and a workbook with its stamp removed each fail, saying
// what differs, with exit 1. Made-up summaries and the sample drawing only.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import {
  type Resave,
  readWorkbook,
  resave,
  styleOf,
  type Workbook,
} from '../fixtures/xlsx.ts';
import { body, fixtureFolder, type Ran, runBinary } from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const check = (file: string) => run('bill', '--check', file);
const passes = async (file: string, by = 'drawing-axi bill') => {
  const r = await check(file);
  assert.equal(r.code, 0, `${file}: ${r.stdout}`);
  const doc = body(r.stdout);
  assert.equal(doc.check, 'pass');
  assert.equal(doc.written_by, by);
  return doc;
};
const fails = async (file: string) => {
  const r = await check(file);
  assert.equal(r.code, 1, `${file}: ${r.stdout}`);
  const doc = body(r.stdout);
  assert.equal(doc.code, 'not_bill');
  return doc;
};
/** The workbook in `from`, saved again as `to` the way another tool would. */
const again = (from: string, to: string, o: Resave = {}) =>
  writeFileSync(join(dir, to), resave(readFileSync(join(dir, from)), o));

const summary = (file: string) => ({
  file,
  page: 1,
  scale: {
    ratio: 50,
    pt_per_m: (72 / 25.4) * 20,
    basis: 'bar',
    text: '1:50, made up',
  },
  totals: { assigned: 55, unassigned: 0, unassigned_share_pct: 0 },
  systems: [
    { system: 'Cold water', length_m: 30, runs: 2, selector: 'CW@#00ffff' },
    { system: 'Sewer', length_m: 25, runs: 1, selector: 'SEWER@#ff00ff' },
  ],
  sizes: [
    {
      group: 'Cold water',
      size: 'Ø25',
      length_m: 30,
      labelled_m: 30,
      width_m: 0,
      runs: 2,
    },
    {
      group: 'Sewer',
      size: 'Ø110',
      length_m: 25,
      labelled_m: 25,
      width_m: 0,
      runs: 1,
    },
  ],
  runs: [],
  unassigned: [],
  measured: 'pieces up to 8 mm apart on paper are joined',
  size_labels: '2 of 2 size labels in the area sit on a measured run',
  checks: [{ check: 'scale', result: 'pass', detail: 'bar agrees' }],
  not_read: [],
});

before(async () => {
  dir = realpathSync(fixtureFolder());
  writeFileSync(join(dir, 'a.json'), JSON.stringify(seal(summary('a.pdf'))));
  writeFileSync(join(dir, 'b.json'), JSON.stringify(seal(summary('b.pdf'))));
  writeFileSync(
    join(dir, 'rows.csv'),
    'floor,description,size,unit,quantity\nB1,Sprinkler head,K5.6,each,12\n',
  );
  writeFileSync(
    join(dir, 'risks.csv'),
    'risk,note\nno ceiling sheet,=SUM(A1)\n2,three\n',
  );
  for (const [file, lang] of [
    ['bill.xlsx', 'en'],
    ['bill-he.xlsx', 'he'],
  ] as const) {
    const r = await run(
      'bill',
      'B1=a.json',
      '2-3=b.json',
      '--rows',
      'rows.csv',
      '--sheet',
      'Risks=risks.csv',
      '--lang',
      lang,
      '--xlsx',
      file,
    );
    assert.equal(r.code, 0, r.stdout);
  }
  const r = await run('summary', 'plan.pdf', '--xlsx', 'summary.xlsx');
  assert.equal(r.code, 0, r.stdout);
});

describe('bill --check', () => {
  it('passes the workbook bill wrote, in either language', async () => {
    const doc = await passes('bill.xlsx');
    assert.equal(doc.sheets, 'Bill, Summary, Coverage, Gaps, Risks');
    assert.match(String(doc.detail), /formatting is not checked/);
    await passes('bill-he.xlsx');
  });

  it('stamps the workbook with its cells, and the same tables give the same bytes', async () => {
    const book = readWorkbook(readFileSync(join(dir, 'bill.xlsx')));
    const custom = book.parts.get('docProps/custom.xml') ?? '';
    assert.match(custom, /name="drawing-axi-bill"><vt:lpwstr>[0-9a-f]{32}</);
    assert.match(
      custom,
      /name="drawing-axi-bill-sheet-1"><vt:lpwstr>[0-9a-f]{16} Bill</,
    );
    assert.match(custom, /name="drawing-axi-bill-by"><vt:lpwstr>bill</);
    assert.match(book.parts.get('_rels/.rels') ?? '', /custom-properties/);
    assert.match(
      book.parts.get('[Content_Types].xml') ?? '',
      /\/docProps\/custom\.xml/,
    );
    const r = await run(
      'bill',
      'B1=a.json',
      '2-3=b.json',
      '--rows',
      'rows.csv',
      '--sheet',
      'Risks=risks.csv',
      '--xlsx',
      'bill-again.xlsx',
    );
    assert.equal(r.code, 0, r.stdout);
    assert.deepEqual(
      readFileSync(join(dir, 'bill-again.xlsx')),
      readFileSync(join(dir, 'bill.xlsx')),
    );
  });

  it('passes it saved again by another tool, with or without shared strings, its formula values dropped', async () => {
    again('bill.xlsx', 'resaved.xlsx');
    await passes('resaved.xlsx');
    again('bill.xlsx', 'shared.xlsx', { shared: true });
    await passes('shared.xlsx');
    again('bill-he.xlsx', 'shared-he.xlsx', { shared: true });
    await passes('shared-he.xlsx');
  });

  it('passes it with its widths and fonts changed', async () => {
    again('bill.xlsx', 'widths.xlsx', {
      sheet: (_n, xml) =>
        xml.replace(/width="\d+"/g, 'width="33"').replace(/ s="1"/g, ' s="0"'),
    });
    await passes('widths.xlsx');
  });

  it('fails a changed value, naming its sheet', async () => {
    again('bill.xlsx', 'value.xlsx', {
      sheet: (n, xml) =>
        n === 'Bill' ? xml.replace(/(<c r="F2"[^>]*><v>)[^<]*/, '$1999') : xml,
    });
    const doc = await fails('value.xlsx');
    assert.equal(doc.changed, 'Bill');
    assert.equal(doc.written_by, 'drawing-axi bill');
    assert.match(
      String(doc.message),
      /^The --check workbook is not the one `drawing-axi bill` wrote: sheet Bill changed\. To change what it holds, run bill again with --rows, --sheet, --assign, --storeys or a summary saved with --exclude/,
    );
  });

  it('fails a changed formula and a text cell made a number', async () => {
    again('bill.xlsx', 'formula.xlsx', {
      sheet: (n, xml) =>
        n === 'Bill' ? xml.replace(/<f>[^<]*<\/f>/, '<f>1+1</f>') : xml,
    });
    assert.equal((await fails('formula.xlsx')).changed, 'Bill');
    again('bill.xlsx', 'kind.xlsx', {
      sheet: (n, xml) =>
        n === 'Risks'
          ? xml.replace(
              /<c r="A3"[^>]*>[\s\S]*?<\/c>/,
              '<c r="A3" t="inlineStr"><is><t>2</t></is></c>',
            )
          : xml,
    });
    assert.equal((await fails('kind.xlsx')).changed, 'Risks');
  });

  it('fails a deleted sheet', async () => {
    again('bill.xlsx', 'deleted.xlsx', { drop: ['Gaps'] });
    const doc = await fails('deleted.xlsx');
    assert.equal(doc.missing, 'Gaps');
    assert.equal(doc.differs, 'sheet Gaps missing');
  });

  it('fails a sheet another tool added', async () => {
    again('bill.xlsx', 'added.xlsx', {
      add: [
        {
          name: 'Takeoff',
          rows: [
            ['item', 'quantity'],
            ['pipe', 12],
          ],
        },
      ],
    });
    const doc = await fails('added.xlsx');
    assert.equal(doc.added, 'Takeoff');
    assert.equal(doc.differs, 'sheet Takeoff added');
  });

  it('fails a workbook whose sheets were replaced by its own', async () => {
    again('bill.xlsx', 'replaced.xlsx', {
      drop: ['Bill', 'Summary'],
      add: [{ name: 'Bill', rows: [['item'], ['pipe']] }],
    });
    const doc = await fails('replaced.xlsx');
    assert.equal(doc.missing, 'Summary');
    assert.equal(doc.changed, 'Bill');
  });

  it('fails sheets put in another order', async () => {
    again('bill.xlsx', 'order.xlsx', {
      order: ['Bill', 'Summary', 'Coverage', 'Risks', 'Gaps'],
    });
    const doc = await fails('order.xlsx');
    assert.equal(doc.reordered, 'Bill, Summary, Coverage, Risks, Gaps');
    assert.match(
      String(doc.differs),
      /another order; bill wrote Bill, Summary, Coverage, Gaps, Risks/,
    );
  });

  it('fails a workbook with no stamp', async () => {
    again('bill.xlsx', 'unstamped.xlsx', { noProperties: true });
    const doc = await fails('unstamped.xlsx');
    assert.equal(doc.differs, 'no property');
    assert.match(String(doc.message), /carries no drawing-axi-bill property/);
  });

  it('never echoes the file it was given', async () => {
    const secret = 'sk-test-0123456789abcdefXYZ';
    again('bill.xlsx', `${secret}.xlsx`, { drop: ['Gaps'] });
    const r = await check(`${secret}.xlsx`);
    assert.equal(r.code, 1);
    assert.ok(!r.stdout.includes(secret), r.stdout);
  });

  it('passes the workbook summary --xlsx wrote, and fails it changed, naming summary', async () => {
    await passes('summary.xlsx', 'drawing-axi summary');
    again('summary.xlsx', 'summary-shared.xlsx', { shared: true });
    await passes('summary-shared.xlsx', 'drawing-axi summary');
    again('summary.xlsx', 'summary-added.xlsx', {
      add: [{ name: 'Mine', rows: [['a', 1]] }],
    });
    const doc = await fails('summary-added.xlsx');
    assert.equal(doc.written_by, 'drawing-axi summary');
    assert.equal(doc.added, 'Mine');
    assert.match(
      String(doc.message),
      /is not the one `drawing-axi summary` wrote: sheet Mine added\. To change what it holds, run summary again with --xlsx/,
    );
  });

  it('refuses --check with anything else, a file that is not a workbook, and no file', async () => {
    let r = await run('bill', 'B1=a.json', '--check', 'bill.xlsx');
    assert.equal(r.code, 2, r.stdout);
    r = await run('bill', '--check', 'bill.xlsx', '--lang', 'he');
    assert.equal(r.code, 2, r.stdout);
    r = await check('notes.txt');
    assert.equal(r.code, 1);
    assert.equal(body(r.stdout).code, 'unsupported');
    r = await check('none.xlsx');
    assert.equal(r.code, 1);
    assert.equal(body(r.stdout).code, 'not_found');
  });
});

/** Read every operand (including interior range cells) from the saved workbook. */
function evaluated(book: Workbook, name: string, formula: string) {
  const inputs: unknown[] = [];
  function get(ref: string | undefined) {
    assert.ok(ref);
    const match = /^(?:'(.+)'!)?([A-Z])(\d+)$/.exec(ref);
    assert.ok(match, ref);
    const sheet = match[1]?.replaceAll("''", "'") ?? name;
    const rows = book.sheets.get(sheet);
    assert.ok(rows);
    const row = Number(match[3]);
    assert.ok(match[2]);
    const value = rows[row - 1]?.[match[2].charCodeAt(0) - 65] ?? null;
    const header = rows.findIndex((r) => r[1] != null);
    inputs.push([sheet, match[2], row - header, value]);
    return value;
  }
  function range(ref: string | undefined) {
    assert.ok(ref);
    const match = /^([A-Z])(\d+):\1(\d+)$/.exec(ref);
    assert.ok(match, ref);
    return Array.from(
      { length: Number(match[3]) - Number(match[2]) + 1 },
      (_, i) => get(match[1] + String(Number(match[2]) + i)),
    );
  }
  const add = (xs: unknown[]) =>
    xs.reduce<number>((total, v) => total + Number(v), 0);
  function calculate() {
    const conditional = /^IF\((\w+)="","",(\w+)\*(\w+)\)$/.exec(formula);
    if (conditional) {
      const price = get(conditional[1]);
      const product = Number(get(conditional[2])) * Number(get(conditional[3]));
      return price == null ? '' : product;
    }
    const sum = /^SUM\((.+)\)$/.exec(formula);
    if (sum) return add(range(sum[1]));
    const sumIf = /^SUMIF\(([^,]+),"(.*)",(.+)\)$/.exec(formula);
    if (sumIf) {
      const keys = range(sumIf[1]);
      return add(
        range(sumIf[3]).filter((_, i) => (keys[i] ?? '') === sumIf[2]),
      );
    }
    return add(
      formula
        .split('+')
        .map((term) =>
          term
            .split('*')
            .reduce((p, f) => p * Number(/^\d+$/.test(f) ? f : get(f)), 1),
        ),
    );
  }
  return { value: calculate(), inputs };
}

it('moves every formula and operand with its table, preserving values and answer', async () => {
  for (const lang of ['en', 'he']) {
    const base = lang === 'en' ? 'bill.xlsx' : 'bill-he.xlsx';
    const file = `shift-${lang}.xlsx`;
    const title = lang === 'en' ? 'Review' : 'בדיקה';
    const r = await run(
      'bill',
      'B1=a.json',
      '2-3=b.json',
      '--rows',
      'rows.csv',
      '--sheet',
      'Risks=risks.csv',
      '--lang',
      lang,
      '--title',
      title,
      '--note',
      'Draft',
      '--xlsx',
      file,
    );
    assert.equal(r.code, 0, r.stdout);
    await passes(file);
    const repeated = await run('bill', '--check', file, '--against', base);
    assert.equal(repeated.code, 1);
    assert.match(repeated.stdout, /both bills/i);
    // A spreadsheet editor can remove a filter without changing a stamped cell.
    again(file, 'filtered.xlsx', {
      sheet: (_, xml) => xml.replace(/<autoFilter [^>]*\/>/, ''),
    });
    await passes('filtered.xlsx');
    const unfiltered = await run(
      'bill',
      '--check',
      'filtered.xlsx',
      '--against',
      base,
    );
    assert.match(unfiltered.stdout, /both bills/i);
    const load = (f: string) => readWorkbook(readFileSync(join(dir, f)));
    const original = load(base),
      shifted = load(file);
    const answer = (b: Workbook) =>
      b.parts
        .get('docProps/custom.xml')
        ?.match(/name="drawing-axi-answer[^<]*<vt:lpwstr>[^<]*/g);
    assert.deepEqual(answer(shifted), answer(original));
    for (const [i, name] of original.names.entries()) {
      const offset = i === 0 ? 2 : 1;
      const rows = shifted.sheets.get(name);
      assert.ok(rows);
      assert.equal(rows[0]?.[0], title);
      assert.deepEqual(rows.slice(offset), original.sheets.get(name));
      assert.equal(
        shifted.formulas.get(name)?.size,
        original.formulas.get(name)?.size,
      );
      for (const [ref, f] of original.formulas.get(name) ?? []) {
        const row = Number(ref.slice(1)) + offset;
        const moved = shifted.formulas.get(name)?.get(ref[0] + String(row));
        assert.ok(moved, ref);
        const got = evaluated(shifted, name, moved);
        assert.deepEqual(got, evaluated(original, name, f));
        assert.equal(got.value, rows[row - 1]?.[ref.charCodeAt(0) - 65]);
      }
    }
    assert.match(styleOf(shifted, 1, 'F4').fill, /FFE4F3EE/);
    assert.match(styleOf(shifted, 2, 'A3').font, /<b\/>/);
    assert.match(styleOf(shifted, 3, 'L3').fill, /FFDDF1EC/);
    assert.match(styleOf(shifted, 4, 'D3').font, /sz val="9"/);
    again(file, 'edited.xlsx', {
      sheet: (name, xml) =>
        name === original.names[0]
          ? xml.replace(/(<c r="F4"[^>]*><v>)[^<]*/, '$1999')
          : xml,
    });
    await fails('edited.xlsx');
  }
});

it('styles summary and rejects multi-line or oversized bands', async () => {
  const result = await run(
    'summary',
    'plan.pdf',
    '--title',
    'Draft A',
    '--note',
    'Sample',
    '--xlsx',
    'title.xlsx',
  );
  assert.equal(result.code, 0, result.stdout);
  await passes('title.xlsx', 'drawing-axi summary');
  const book = readWorkbook(readFileSync(join(dir, 'title.xlsx')));
  for (const [i, name] of book.names.entries()) {
    const rows = book.sheets.get(name);
    assert.ok(rows);
    assert.equal(rows[0]?.[0], 'Draft A');
    assert.equal(rows[1]?.[0] === 'Sample', i === 0);
  }
  for (const args of [
    ['bill', 'B1=a.json', '--title', 'a\nb'],
    ['summary', 'plan.pdf', '--note', 'x'.repeat(401)],
  ]) {
    const r = await run(...args, '--xlsx', 'bad.xlsx');
    assert.equal(r.code, 2);
    assert.match(r.stdout, /one line|400/);
  }
});

it('keeps rooms, unassigned amounts and outside rows separate under bands', async () => {
  writeFileSync(
    join(dir, 'mixed.json'),
    JSON.stringify(
      seal({
        ...summary('mixed.pdf'),
        room_names: [
          {
            room: 'Studio',
            places: [
              [100, 100],
              [300, 100],
            ],
          },
        ],
        totals: { assigned: 55, unassigned: 10, unassigned_share_pct: 15.4 },
        unassigned: [
          {
            selector: 'X@#888888',
            length_m: 10,
            runs: 1,
            share_pct: 15.4,
            labels: '-',
            legend: false,
          },
        ],
      }),
    ),
  );
  writeFileSync(
    join(dir, 'extra.csv'),
    'floor,description,unit,quantity,outside\nF1,Add-on,each,7,by others\n',
  );
  for (const [name, flags] of [
    ['short', []],
    ['long', ['--title', 'Review', '--note', 'Pending']],
    ['note', ['--note', 'Draft']],
  ] as const) {
    const r = await run(
      'bill',
      'F1=mixed.json',
      '--storeys',
      'F1=2',
      '--rows',
      'extra.csv',
      ...flags,
      '--xlsx',
      `${name}.xlsx`,
    );
    assert.equal(r.code, 0, r.stdout);
    const book = readWorkbook(readFileSync(join(dir, `${name}.xlsx`)));
    assert.deepEqual(book.names, [
      'Bill',
      'Summary',
      'Rooms',
      'Coverage',
      'Unassigned',
      'Gaps',
    ]);
    const first = name === 'long' ? 3 : 2;
    const billFirst = 2 + flags.length / 2;
    assert.equal(
      book.formulas.get('Rooms')?.get(`E${first}`),
      `C${first}*D${first}`,
    );
    assert.equal(
      book.formulas.get('Unassigned')?.get(`D${first + 1}`),
      `SUMIF(J${first}:J${first},"",D${first}:D${first})`,
    );
    assert.match(styleOf(book, 3, `C${first}`).code ?? '', /^#,##0;/);
    assert.match(styleOf(book, 5, `E${first}`).code ?? '', /^#,##0\.0##;/);
    assert.match(styleOf(book, 1, `C${billFirst + 4}`).font, /<i\/>/);
    assert.match(styleOf(book, 2, `A${first + 3}`).font, /<i\/>/);
    for (const [sheet, formulas] of book.formulas) {
      for (const [ref, formula] of formulas) {
        const result = evaluated(book, sheet, formula);
        assert.equal(
          result.value,
          book.sheets.get(sheet)?.[Number(ref.slice(1)) - 1]?.[
            ref.charCodeAt(0) - 65
          ],
          formula,
        );
      }
    }
  }
});

it('shows fractional custom units in both bill and summary quantities', async () => {
  writeFileSync(
    join(dir, 'freight.csv'),
    'floor,description,unit,quantity\nB1,Freight,t,1.5\nB1,Sample,t,0.04\n',
  );
  const r = await run(
    'bill',
    'B1=a.json',
    '--rows',
    'freight.csv',
    '--storeys',
    'B1=2',
    '--xlsx',
    'freight.xlsx',
  );
  assert.equal(r.code, 0, r.stdout);
  const book = readWorkbook(readFileSync(join(dir, 'freight.xlsx')));
  const bill = book.sheets.get('Bill') ?? [];
  const summary = book.sheets.get('Summary') ?? [];
  for (const [item, qty] of [
    ['Freight', 1.5],
    ['Sample', 0.04],
  ] as const) {
    const i = bill.findIndex((row) => row[2] === item);
    const j = summary.findIndex((row) => row[0] === item);
    assert.equal(bill[i]?.[5], qty);
    assert.equal(summary[j]?.[3], qty * 2);
    const n = i + 1;
    assert.equal(
      book.formulas.get('Bill')?.get(`J${n}`),
      `IF(I${n}="","",F${n}*I${n})`,
    );
    assert.match(styleOf(book, 1, `F${n}`).code ?? '', /^#,##0\.0##;/);
    assert.match(styleOf(book, 2, `D${j + 1}`).code ?? '', /^#,##0\.0##;/);
  }
});
