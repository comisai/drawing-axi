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
import { type Resave, readWorkbook, resave } from '../fixtures/xlsx.ts';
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
