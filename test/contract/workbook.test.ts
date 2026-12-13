import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { readWorkbook, styleOf } from '../fixtures/xlsx.ts';
import { body, runBinary, tempDir } from '../helpers.ts';

const columns = [
  { csv: 'name', header: 'Name', kind: 'item' },
  { csv: 'a', header: 'Old', kind: 'count', tint: 'a', sum: true },
  { csv: 'b', header: 'New', kind: 'count', tint: 'b', sum: true },
  { header: 'Delta', kind: 'difference', of: ['Old', 'New'] },
  { header: 'Rate', kind: 'change', of: ['Old', 'New'] },
  { csv: 'state', header: 'Stage', kind: 'status' },
];
const sheet = {
  name: "A's list",
  title: 'Units',
  note: 'Draft',
  csv: 'items.csv',
  back: 'Return',
  family: 2,
  freeze: 2,
  columns,
  status: { open: 'warn', same: 'good' },
  rowKind: 'row',
};
const csv =
  'name,a,b,state,row\n=1+2,2,5,open,body\nSpare,0,0,same,body\nPartial,,,,subtotal\nSmall,2,,,body\nMore,4,4,same,body\nPartial,,,,subtotal\nAside,10,10,,apart\nAll,,,,total\n';
const reference = { sheet: sheet.name, row: 1, column: 'Old' };
const overview = {
  name: 'Overview',
  title: 'Comparison',
  note: 'Sample',
  callouts: [
    { label: 'Guide', text: 'Read across.' },
    { label: 'New', text: 'In blue.' },
  ],
  figures: {
    heading: 'Figures',
    columns: columns
      .slice(0, 5)
      .map(({ header, kind, of }) => ({ header, kind, of })),
    rows: [['First', reference, { ...reference, column: 'New' }, null, null]],
  },
  findings: { heading: 'Review', rows: [{ label: 'First', text: 'Changed.' }] },
  links: { heading: 'Browse' },
  legend: 'All units',
};
function setup(layout: unknown, source = csv) {
  const dir = tempDir();
  mkdirSync(join(dir, 'data'));
  writeFileSync(join(dir, 'data', 'items.csv'), source);
  writeFileSync(join(dir, 'data', 'layout.json'), JSON.stringify(layout));
  const run = (...flags: string[]) =>
    runBinary(
      [
        'workbook',
        '--layout',
        'data/layout.json',
        '--xlsx',
        'out.xlsx',
        ...flags,
      ],
      dir,
    );
  return { run, read: () => readWorkbook(readFileSync(join(dir, 'out.xlsx'))) };
}

it('writes linked figures and formulas with values, sums only selected rows and honours force', async () => {
  const { run, read } = setup({
    title: 'Comparisons',
    summary: overview,
    sheets: [sheet],
    paper: 'a4',
    font: 'Verdana',
    palette: { good: 'ABCDEF' },
  });
  const result = await run();
  assert.equal(result.code, 0, result.stdout);
  assert.match(String(body(result.stdout).workbook), /out\.xlsx$/);
  assert.match(result.stdout, /A's list.*8/);
  const book = read();
  assert.deepEqual(book.names, ['Overview', sheet.name]);
  assert.ok(!book.parts.has('docProps/custom.xml'));
  const rows = book.sheets.get(sheet.name);
  assert.ok(rows);
  const formulas = book.formulas.get(sheet.name);
  assert.ok(formulas);
  assert.deepEqual(rows[3], ['=1+2', 2, 5, 3, 1.5, 'open']);
  assert.equal(formulas.get('A4'), undefined);
  assert.equal(formulas.get('D4'), 'C4-B4');
  assert.equal(formulas.get('E4'), 'IF(B4=0,"",(C4-B4)/B4)');
  assert.equal(rows[4]?.[4], '');
  assert.equal(formulas.get('B6'), 'SUM(B4:B5)');
  assert.equal(formulas.has('D7'), false);
  assert.equal(rows[6]?.[3] ?? null, null);
  assert.equal(formulas.get('B9'), 'SUM(B7:B8)');
  assert.deepEqual(rows[10]?.slice(1, 4), [8, 9, 1]);
  assert.equal(styleOf(book, 2, 'D4').code, '+#,##0;-#,##0;0');
  assert.match(styleOf(book, 2, 'F4').fill, /FFFFF0DC/);
  assert.match(styleOf(book, 2, 'F5').fill, /FFABCDEF/);
  const xml = book.parts.get('xl/worksheets/sheet1.xml');
  assert.ok(xml);
  assert.match(xml, /zoomScale="95".*topLeftCell="A3"/);
  assert.match(xml, /width="17.7".*width="70.7"/);
  assert.match(xml, /ht="53.25".*ht="41.25"/);
  assert.match(xml, /location="'A''s list'!A1"/);
  assert.match(
    book.parts.get('xl/worksheets/sheet2.xml') ?? '',
    /FF168079.*topLeftCell="C4".*location="'Overview'!A1".*paperSize="9"/,
  );
  const figures = book.sheets.get('Overview');
  assert.ok(figures);
  const at = figures.findIndex((r) => r[0] === 'First' && r[1] === 2);
  assert.deepEqual(figures[at]?.slice(0, 5), ['First', 2, 5, 3, 1.5]);
  assert.equal(
    book.formulas.get('Overview')?.get(`B${at + 1}`),
    "'A''s list'!B4",
  );
  assert.equal(
    book.formulas.get('Overview')?.get(`D${at + 1}`),
    `C${at + 1}-B${at + 1}`,
  );
  assert.equal((await run()).code, 1);
  assert.equal((await run('--force')).code, 0);
});

it('accepts RTL caller labels, single tables, and explicit sums', async () => {
  const { run, read } = setup(
    {
      rtl: true,
      sheets: [
        {
          ...sheet,
          name: 'בדיקה',
          title: 'דוגמה',
          columns: [{ csv: 'name', header: 'פריט' }, ...columns.slice(1)],
        },
      ],
    },
    'name,a,b,state,row\nבדיקה,1,3,,body\nסך,5,6,,total',
  );
  const r = await run();
  assert.equal(r.code, 0, r.stdout);
  const book = read();
  assert.equal(book.sheets.get('בדיקה')?.[4]?.[1], 5);
  const xml = book.parts.get('xl/worksheets/sheet1.xml');
  assert.ok(xml);
  assert.match(xml, /rightToLeft="1"/);
  assert.doesNotMatch(xml, /<hyperlink/);
});

it('rejects invalid layouts and names the bad numeric cell by position', async () => {
  const bad = (over: object) => ({ sheets: [{ ...sheet, ...over }] });
  for (const layout of [
    { sheets: [] },
    { sheets: Array(51).fill(sheet) },
    { sheets: [sheet, { ...sheet, name: sheet.name.toUpperCase() }] },
    bad({ name: 'Bad/Name' }),
    bad({ name: 'a'.repeat(32) }),
    bad({ note: 'two\nlines' }),
    bad({ title: 'x'.repeat(121) }),
    bad({ columns: [{ kind: 'wat', header: 'A', csv: 'name' }] }),
    bad({ status: { open: 'dark' } }),
    bad({ columns: [{ header: 'X', csv: 'missing' }] }),
    bad({ rowKind: 'missing' }),
    bad({
      columns: [...columns.slice(0, 3), { ...columns[3], of: ['Name', 'Old'] }],
    }),
    {
      sheets: [sheet],
      summary: {
        ...overview,
        figures: {
          ...overview.figures,
          rows: [['X', { ...reference, row: 20 }, 1, null, null]],
        },
      },
    },
    { sheets: [sheet], footer: { start: 'a\nb' } },
    { sheets: [sheet], palette: { ink: '!' } },
  ]) {
    const r = await setup(layout).run();
    assert.equal(r.code, 2, JSON.stringify(layout) + r.stdout);
    assert.equal(body(r.stdout).code, 'usage');
  }
  const r = await setup(
    { sheets: [sheet] },
    csv.replace('2,5', '"2,500",5'),
  ).run();
  assert.equal(r.code, 2);
  assert.match(String(body(r.stdout).message), /sheet 1.*row 2.*column 2/i);
  assert.equal(
    (await setup({ sheets: [sheet] }, csv.replace('body', 'other')).run()).code,
    2,
  );
});

it('keeps a return link beside a single column and distinguishes an empty cell from zero', async () => {
  const { run, read } = setup(
    {
      summary: {
        name: 'Index',
        title: 'Results',
        figures: {
          heading: 'Checks',
          columns: [{ header: 'Read', kind: 'count' }],
          rows: [
            [{ sheet: 'List', row: 1, column: 'Value' }],
            [{ sheet: 'List', row: 2, column: 'Value' }],
          ],
        },
      },
      sheets: [
        {
          name: 'List',
          title: 'List',
          csv: 'items.csv',
          back: 'Return to index',
          columns: [{ csv: 'qty', header: 'Value', kind: 'count' }],
        },
      ],
    },
    'key,qty\nwest,\neast,0\n',
  );
  const r = await run();
  assert.equal(r.code, 0, r.stdout);
  const book = read();
  const xml = book.parts.get('xl/worksheets/sheet2.xml') ?? '';
  assert.match(xml, /autoFilter ref="A2:A4"/);
  assert.match(xml, /hyperlink ref="B1" location="'Index'!A1"/);
  assert.deepEqual(book.sheets.get('List')?.[0], ['List', 'Return to index']);
  assert.equal(
    book.formulas.get('Index')?.get('A5'),
    "IF(ISBLANK('List'!A3),\"\",'List'!A3)",
  );
  assert.equal(book.sheets.get('Index')?.[4]?.[0], '');
  assert.equal(book.sheets.get('Index')?.[5]?.[0], 0);
});

it('keeps empty CSV records in place for linked figures', async () => {
  const { run, read } = setup(
    {
      summary: {
        name: 'Index',
        figures: {
          heading: 'Readings',
          columns: [{ header: 'Result', kind: 'count' }],
          rows: [[{ sheet: 'Data', row: 2, column: 'a' }]],
        },
      },
      sheets: [
        {
          name: 'Data',
          csv: 'items.csv',
          columns: [
            { csv: 'a', header: 'a', kind: 'count' },
            { csv: 'b', header: 'b', kind: 'count' },
          ],
        },
      ],
    },
    'a,b\r\n1,2\r\n,\r\n3,4\r\n',
  );
  const result = await run();
  assert.equal(result.code, 0, result.stdout);
  const book = read();
  assert.equal(book.sheets.get('Data')?.length, 4);
  assert.deepEqual(book.sheets.get('Data')?.[3], [3, 4]);
  assert.equal(
    book.formulas.get('Index')?.get('A3'),
    "IF(ISBLANK('Data'!A3),\"\",'Data'!A3)",
  );
  assert.equal(book.sheets.get('Index')?.[2]?.[0], '');
});

it('rejects a malformed quoted CSV field without writing a workbook', async () => {
  for (const record of [
    '"West,10\nEast,20',
    '"West,10\n"East",20',
    '"West"text,10',
  ]) {
    const { run, read } = setup(
      { sheets: [{ name: 'Data', csv: 'items.csv' }] },
      `name,qty\n${record}\n`,
    );
    const result = await run();
    assert.equal(result.code, 2, result.stdout);
    assert.match(String(body(result.stdout).message), /quot/i);
    assert.throws(read, { code: 'ENOENT' });
  }
});

it('keeps line breaks and escaped quotes within one CSV record', async () => {
  const { run, read } = setup(
    { sheets: [{ name: 'Data', csv: 'items.csv' }] },
    'name,qty\r\n"West,\n""East""",10\r\n"",20',
  );
  const result = await run();
  assert.equal(result.code, 0, result.stdout);
  assert.deepEqual(read().sheets.get('Data'), [
    ['name', 'qty'],
    ['West,\n"East"', 10],
    [null, 20],
  ]);
});

it('infers types and keeps CSV order for a two-field layout', async () => {
  const notes = 'x'.repeat(61);
  const { run, read } = setup(
    {
      rtl: true,
      title: 'רשימה',
      sheets: [{ name: 'דוגמה', csv: 'items.csv' }],
    },
    `מקום,פריט,מספר,אורך,פרטים,סימן\nצפון,קו,2,1,${notes},=1+1\nדרום,דרך,,1.5,,א`,
  );
  const result = await run();
  assert.equal(result.code, 0, result.stdout);
  const book = read();
  const rows = book.sheets.get('דוגמה');
  assert.deepEqual(rows?.[0], [
    'מקום',
    'פריט',
    'מספר',
    'אורך',
    'פרטים',
    'סימן',
  ]);
  assert.deepEqual(rows?.[1], ['צפון', 'קו', 2, 1, notes, '=1+1']);
  assert.deepEqual(rows?.[2], ['דרום', 'דרך', null, 1.5, null, 'א']);
  assert.match(
    book.parts.get('xl/worksheets/sheet1.xml') ?? '',
    /rightToLeft="1".*topLeftCell="C2".*ht="42"/,
  );
  assert.match(styleOf(book, 1, 'B2').font, /<b\/>/);
  assert.match(styleOf(book, 1, 'C2').code ?? '', /^#,##0;/);
  assert.match(styleOf(book, 1, 'D2').code ?? '', /^#,##0\.0;/);
  assert.match(styleOf(book, 1, 'E2').font, /sz val="9"/);
  assert.equal(book.formulas.get('דוגמה')?.size, 0);
});

it('uses inferred headers and kinds in sums and comparisons, respecting overrides', async () => {
  const { run, read } = setup(
    {
      sheets: [
        {
          name: 'List',
          csv: 'items.csv',
          rowKind: 'row',
          columns: [
            { csv: 'code', kind: 'text' },
            { csv: 'x', sum: true },
            { csv: 'y', sum: true },
            { header: 'Delta', kind: 'difference', of: ['x', 'y'] },
          ],
        },
        { name: 'Raw', csv: 'items.csv', rowKind: 'row' },
      ],
    },
    'row,code,x,y\nbody,007,0,4\nsubtotal,,,\n',
  );
  const r = await run();
  assert.equal(r.code, 0, r.stdout);
  const book = read();
  assert.deepEqual(book.sheets.get('List'), [
    ['code', 'x', 'y', 'Delta'],
    ['007', 0, 4, 4],
    [null, 0, 4, 4],
  ]);
  assert.deepEqual(book.sheets.get('Raw')?.[0], ['code', 'x', 'y']);
  assert.equal(styleOf(book, 1, 'D2').code, '+#,##0;-#,##0;0');
});
