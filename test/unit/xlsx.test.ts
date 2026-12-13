// The workbook writer: a valid zip of the parts Excel needs, cells typed as
// numbers or text, text from a drawing made safe, and the same bytes for the
// same tables.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { workbook } from '../../src/output/xlsx.ts';
import { readWorkbook, styleOf } from '../fixtures/xlsx.ts';

const tables = [
  {
    name: 'Rooms',
    columns: ['room', 'area_m2', 'note'],
    rows: [
      ['HALL', 8.25, null],
      ['LOUNGE', 22.5, 'by the door'],
    ],
  },
  { name: 'Checks', columns: ['check', 'result'], rows: [['scale', 'pass']] },
];

describe('workbook', () => {
  it('writes each table as a sheet, numbers as numbers and text as text', () => {
    const book = readWorkbook(workbook(tables));
    assert.deepEqual(book.names, ['Rooms', 'Checks']);
    assert.deepEqual(book.sheets.get('Rooms'), [
      ['room', 'area_m2', 'note'],
      ['HALL', 8.25],
      ['LOUNGE', 22.5, 'by the door'],
    ]);
    assert.deepEqual(book.sheets.get('Checks'), [
      ['check', 'result'],
      ['scale', 'pass'],
    ]);
    for (const part of [
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ])
      assert.ok(book.parts.has(part), part);
  });

  it('gives the same bytes for the same tables', () => {
    assert.ok(workbook(tables).equals(workbook(tables)));
  });

  it('keeps text that looks like a formula as text, and escapes markup', () => {
    const book = readWorkbook(
      workbook([
        {
          name: 'Rooms',
          columns: ['room'],
          rows: [['=HYPERLINK("x")'], ['A & B <C>']],
        },
      ]),
    );
    const xml = book.parts.get('xl/worksheets/sheet1.xml') ?? '';
    assert.doesNotMatch(xml, /<f>/);
    assert.deepEqual(book.sheets.get('Rooms'), [
      ['room'],
      ['=HYPERLINK("x")'],
      ['A & B <C>'],
    ]);
  });

  it('shows control and invisible characters as escapes, and withholds a credential', () => {
    const book = readWorkbook(
      workbook([
        {
          name: 'Rooms',
          columns: ['room'],
          rows: [['BED\u0007‮1'], ['key sk-abcdefghijklmnop1234'], ['￿']],
        },
      ]),
    );
    const rows = book.sheets.get('Rooms') ?? [];
    assert.equal(rows[1]?.[0], 'BED\\u0007\\u202e1');
    assert.equal(rows[2]?.[0], '[withheld: looks like a credential]');
    assert.equal(rows[3]?.[0], '�');
  });

  it('leaves out a number that is not finite', () => {
    const book = readWorkbook(
      workbook([{ name: 'T', columns: ['a', 'b'], rows: [[Number.NaN, 1]] }]),
    );
    assert.deepEqual(book.sheets.get('T')?.[1], [null, 1]);
  });

  it('writes a formula with its value, and a sheet right to left', () => {
    const book = readWorkbook(
      workbook([
        {
          name: 'Bill',
          columns: ['quantity', 'total'],
          rows: [
            [2, { formula: 'IF(B2="","",A2*B2)', value: '' }],
            [{ formula: 'SUM(A2:A2)', value: 2 }, null],
          ],
          rtl: true,
        },
      ]),
    );
    assert.deepEqual(book.sheets.get('Bill')?.slice(1), [[2, ''], [2]]);
    assert.deepEqual(
      [...(book.formulas.get('Bill') ?? [])],
      [
        ['B2', 'IF(B2="","",A2*B2)'],
        ['A3', 'SUM(A2:A2)'],
      ],
    );
    assert.match(
      book.parts.get('xl/worksheets/sheet1.xml') ?? '',
      /rightToLeft="1"/,
    );
    assert.match(book.parts.get('xl/workbook.xml') ?? '', /fullCalcOnLoad="1"/);
    // A workbook with no formula is not recalculated on opening.
    const plain = readWorkbook(workbook(tables));
    assert.doesNotMatch(plain.parts.get('xl/workbook.xml') ?? '', /calcPr/);
  });
});

describe('workbook presentation', () => {
  it('styles only the cells it needs, freezes the header and alternates body fills', () => {
    const book = readWorkbook(workbook(tables));
    const sheet = book.parts.get('xl/worksheets/sheet1.xml') ?? '';
    assert.match(sheet, /showGridLines="0".*zoomScale="85"/);
    assert.match(sheet, /ySplit="1" topLeftCell="A2" activePane="bottomLeft"/);
    assert.doesNotMatch(sheet, /xSplit/);
    assert.match(sheet, /<autoFilter ref="A1:C3"/);
    const header = styleOf(book, 1, 'A1');
    assert.equal(header.index, 1);
    assert.match(header.font, /<b\/>/);
    assert.match(header.fill, /FF134866/);
    assert.match(header.border, /bottom style="medium".*FF116A6C/);
    assert.match(styleOf(book, 1, 'A2').fill, /FFFFFFFF/);
    assert.match(styleOf(book, 1, 'A3').fill, /FFF4F8FA/);
    assert.match(
      styleOf(book, 1, 'A3').border,
      /bottom style="thin".*FFD8E2E6/,
    );
    assert.equal(styleOf(book, 2, 'A2').index, styleOf(book, 1, 'A2').index);
    assert.match(
      book.parts.get('xl/styles.xml') ?? '',
      /<fills [^>]*><fill><patternFill patternType="none"\/><\/fill><fill><patternFill patternType="gray125"/,
    );
  });

  it('handles a note alone, empty tables, quoted names, internal links and RTL printing', () => {
    const book = readWorkbook(
      workbook(
        [
          {
            name: "A's view",
            columns: ['Area', 'Item'],
            kinds: ['item', 'unit'],
            rows: [],
            note: 'Only a note',
          },
          {
            name: 'מדגם',
            title: 'דוגמה',
            note: 'טיוטה',
            rtl: true,
            columns: ['אזור', 'פריט', 'מידה', 'פירוט'],
            kinds: ['location', 'item', 'item', 'note'],
            rows: [],
            back: { text: 'חזרה', sheet: "A's view" },
          },
        ],
        [],
        {
          title: 'A & B',
          paper: 'letter',
          font: 'Liberation Sans',
          active: 1,
          palette: { ink: '112233' },
          header: { start: 'R&D', end: 'Last' },
          footer: { end: '{page} of {pages}' },
        },
      ),
    );
    const one = book.parts.get('xl/worksheets/sheet1.xml') ?? '';
    const two = book.parts.get('xl/worksheets/sheet2.xml') ?? '';
    assert.match(one, /xSplit="1" ySplit="2" topLeftCell="B3"/);
    assert.match(one, /autoFilter ref="A2:B2"/);
    assert.match(one, /&amp;LR&amp;&amp;D&amp;RLast/);
    assert.match(two, /rightToLeft="1"/);
    assert.match(
      two,
      /xSplit="2" ySplit="3" topLeftCell="C4" activePane="bottomRight"/,
    );
    assert.match(two, /&amp;LLast&amp;RR&amp;&amp;D/);
    assert.match(two, /&amp;L&amp;P of &amp;N&amp;RA &amp;&amp; B/);
    assert.match(two, /paperSize="1" fitToWidth="1" fitToHeight="0"/);
    assert.match(two, /mergeCell ref="A1:C1".*mergeCell ref="A2:D2"/);
    assert.match(
      two,
      /<hyperlink ref="D1" location="'A''s view'!A1" display="חזרה"/,
    );
    assert.ok(!book.parts.has('xl/worksheets/_rels/sheet2.xml.rels'));
    const title = styleOf(book, 2, 'A1');
    assert.match(title.fill, /FF112233/);
    assert.match(title.font, /Liberation Sans/);
    assert.match(title.xf, /horizontal="right".*readingOrder="2"/);
    for (const ref of ['B1', 'C1'])
      assert.equal(styleOf(book, 2, ref).index, title.index);
    const wb = book.parts.get('xl/workbook.xml') ?? '';
    assert.match(wb, /activeTab="1"/);
    assert.match(
      wb,
      /_FilterDatabase" localSheetId="0" hidden="1">'A''s view'!\$A\$2:\$B\$2/,
    );
    assert.match(wb, /Print_Titles".*'A''s view'!\$1:\$2/);
    assert.match(wb, /Print_Area".*'A''s view'!\$A\$1:\$B\$2/);
    assert.match(
      book.parts.get('docProps/core.xml') ?? '',
      /A &amp; B.*1980-01-01T00:00:00Z/,
    );
    const tags = [
      'sheetPr',
      'dimension',
      'sheetViews',
      'sheetFormatPr',
      'cols',
      'sheetData',
      'autoFilter',
      'mergeCells',
      'hyperlinks',
      'printOptions',
      'pageMargins',
      'pageSetup',
      'headerFooter',
    ];
    let prev = -1;
    for (const tag of tags) {
      const at = two.indexOf(`<${tag}`);
      assert.ok(at > prev, tag);
      prev = at;
    }
  });

  it('formats by kind, unit, value and row and preserves banding across subtotals', () => {
    const kinds = [
      'text',
      'location',
      'item',
      'unit',
      'length',
      'count',
      'fine',
      'quantity',
      'money',
      'percent',
      'difference',
      'change',
      'status',
      'note',
    ] as const;
    const row = [
      'X',
      'West',
      'Block',
      'm',
      5.5,
      2,
      4.01,
      3,
      4.5,
      0.5,
      0,
      { formula: 'E2-F2', value: 3.5 },
      'ok',
      'x'.repeat(61),
    ];
    const data = workbook([
      {
        name: 'A',
        columns: [...kinds],
        kinds: [...kinds],
        unitColumn: 3,
        decimalUnits: ['m'],
        status: { ok: 'good' },
        tints: [null, null, null, null, 'a', 'b', null, 'result'],
        rows: [
          row,
          [],
          ['Y', '', '', 'each', 1, 2, 3, 4, 5, 0, 2, 0, '?', 'x'.repeat(181)],
          ['Aside'],
          ['All', null, null, null, null, 5],
        ],
        rowKinds: ['body', 'subtotal', 'body', 'apart', 'total'],
      },
    ]);
    const book = readWorkbook(data);
    const style = (ref: string) => styleOf(book, 1, ref);
    const xml = book.parts.get('xl/worksheets/sheet1.xml') ?? '';
    assert.match(xml, /ht="42".*ht="48.75"/);
    assert.match(xml, /width="14".*width="24".*width="8".*width="85"/);
    assert.match(style('A2').xf, /horizontal="left".*wrapText="1"/);
    assert.match(style('B2').font, /FF134866/);
    assert.match(style('B2').xf, /indent="1"/);
    assert.match(style('C2').font, /<b\/>/);
    assert.match(style('D2').xf, /horizontal="center"/);
    assert.match(style('N2').font, /sz val="9"/);
    assert.match(style('E2').fill, /FFE8F1F7/);
    assert.match(style('F2').fill, /FFF0F1FC/);
    assert.match(style('H2').fill, /FFE4F3EE/);
    assert.match(style('H2').font, /<b\/>/);
    assert.match(style('K2').font, /FF596F7B/);
    assert.match(style('L2').fill, /FFFFF0DC/);
    assert.match(style('K4').font, /FF8A3F21/);
    assert.match(style('M2').fill, /FFDDF1EC/);
    assert.match(style('M4').fill, /FFEEF1F3/);
    assert.match(style('A3').border, /top style="thin"/);
    assert.match(style('A4').fill, /FFF4F8FA/);
    assert.match(style('A5').font, /<i\/>/);
    assert.match(style('F6').border, /top style="medium"/);
    const codes = [
      '#,##0.0;[Red](#,##0.0);0.0',
      '#,##0;[Red](#,##0);0',
      '#,##0.0##;[Red](#,##0.0##);0.0',
      '#,##0.00;[Red](#,##0.00);0.00',
      '0.0%',
      '+#,##0.0;-#,##0.0;0.0',
      '+0.0%;-0.0%;0.0%',
    ];
    assert.deepEqual(
      ['E', 'F', 'G', 'I', 'J', 'K', 'L'].map((c) => style(`${c}2`).code),
      codes,
    );
    assert.equal(style('H2').code, codes[0]);
    assert.equal(style('H4').code, codes[1]);
    assert.equal(style('F6').code, codes[1]);
    const formats = book.parts.get('xl/styles.xml') ?? '';
    assert.match(formats, /<numFmts count="7"><numFmt numFmtId="164"/);
  });

  it('keeps caller labels out of the writer and layout command', () => {
    for (const path of [
      'output/xlsx.ts',
      'output/xlsx-styles.ts',
      'commands/workbook.ts',
    ]) {
      assert.doesNotMatch(
        readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8'),
        /\p{Script=Hebrew}|\b(?:pipe|pipes|sewer|sprinkler|plumbing|hvac|drainage)\b/iu,
      );
    }
  });
});
