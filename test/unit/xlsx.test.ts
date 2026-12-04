// The workbook writer: a valid zip of the parts Excel needs, cells typed as
// numbers or text, text from a drawing made safe, and the same bytes for the
// same tables.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { workbook } from '../../src/output/xlsx.ts';
import { readWorkbook } from '../fixtures/xlsx.ts';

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
