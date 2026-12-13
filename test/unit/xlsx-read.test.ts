// Reading cell values back: the workbook this tool writes and one another
// writer spells differently read as the same cells, so their stamps agree;
// formatting and a formula's stored value are not read; a file that is not
// a workbook is said to be one.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { stampedWorkbook, stampOf } from '../../src/commands/stamp.ts';
import { workbook } from '../../src/output/xlsx.ts';
import {
  headerRowOf,
  NotWorkbook,
  readWorkbookValues,
} from '../../src/output/xlsx-read.ts';
import { resave, storedZip } from '../fixtures/xlsx.ts';

const tables = [
  {
    name: 'Bill',
    columns: ['item', 'quantity', 'total'],
    rows: [
      ['pipe & fittings', 12.5, { formula: 'B2*2', value: 25 }],
      ['valve', 3, null],
    ],
  },
];

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** The same cells as `tables`, the way another writer might spell them. */
function otherSpelling(): Buffer {
  return storedZip([
    [
      '_rels/.rels',
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="R1" Type="${REL}/officeDocument" Target="/book/main.xml"/></Relationships>`,
    ],
    [
      'book/main.xml',
      `<x:workbook xmlns:x="${MAIN}" xmlns:rel="${REL}"><x:sheets><x:sheet name="Bill" sheetId="4" rel:id="s1"/></x:sheets></x:workbook>`,
    ],
    [
      'book/_rels/main.xml.rels',
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="s1" Type="${REL}/worksheet" Target="parts/../sheets/one.xml"/><Relationship Id="s2" Type="${REL}/sharedStrings" Target="strings.xml"/></Relationships>`,
    ],
    [
      'book/strings.xml',
      `<x:sst xmlns:x="${MAIN}"><x:si><x:t>item</x:t></x:si><x:si><x:r><x:rPr><x:b/></x:rPr><x:t>pipe &amp; </x:t></x:r><x:r><x:t>fittings</x:t></x:r><x:rPh sb="0" eb="1"><x:t>ignored</x:t></x:rPh></x:si></x:sst>`,
    ],
    [
      'book/sheets/one.xml',
      `<x:worksheet xmlns:x="${MAIN}"><x:cols><x:col min="1" max="3" width="50"/></x:cols><x:sheetData>` +
        '<x:row><x:c t="s"><x:v>0</x:v></x:c><x:c t="inlineStr"><x:is><x:t>quantity</x:t></x:is></x:c><x:c t="inlineStr" s="7"><x:is><x:t>total</x:t></x:is></x:c></x:row>' +
        '<x:row r="2"><x:c r="A2" t="s"><x:v>1</x:v></x:c><x:c r="B2"><x:v>1.25E1</x:v></x:c><x:c r="C2"><x:f>B2*2</x:f><x:v/></x:c><x:c r="D2" s="3"/></x:row>' +
        '<x:row r="3"><x:c r="A3" t="str"><x:v>valve</x:v></x:c><x:c r="B3" t="n"><x:v>3.0</x:v></x:c><x:c r="C3"><x:v/></x:c></x:row>' +
        '</x:sheetData></x:worksheet>',
    ],
  ]);
}

describe('readWorkbookValues', () => {
  it('reads each cell: its place, kind and value, a formula by its formula', () => {
    const { sheets } = readWorkbookValues(workbook(tables));
    assert.deepEqual(sheets, [
      {
        name: 'Bill',
        headerRow: 1,
        cells: [
          { ref: 'A1', kind: 's', value: 'item' },
          { ref: 'B1', kind: 's', value: 'quantity' },
          { ref: 'C1', kind: 's', value: 'total' },
          { ref: 'A2', kind: 's', value: 'pipe & fittings' },
          { ref: 'B2', kind: 'n', value: '12.5' },
          { ref: 'C2', kind: 'f', value: 'B2*2' },
          { ref: 'A3', kind: 's', value: 'valve' },
          { ref: 'B3', kind: 'n', value: '3' },
        ],
      },
    ]);
  });

  it('reads another spelling of the same cells the same, so the stamps agree', () => {
    const ours = readWorkbookValues(workbook(tables));
    const theirs = readWorkbookValues(otherSpelling());
    assert.deepEqual(theirs.sheets, ours.sheets);
    assert.equal(stampOf(theirs.sheets), stampOf(ours.sheets));
  });

  it('reads the stamp a stamped workbook carries, and it is the stamp of its cells', () => {
    const book = readWorkbookValues(stampedWorkbook(tables, 'bill'));
    assert.equal(book.properties.get('drawing-axi-bill'), stampOf(book.sheets));
    assert.equal(book.properties.get('drawing-axi-bill-by'), 'bill');
    assert.match(
      book.properties.get('drawing-axi-bill-sheet-1') ?? '',
      /^[0-9a-f]{16} Bill$/,
    );
    assert.equal(readWorkbookValues(workbook(tables)).properties.size, 0);
  });

  it('a stamp changes with a value, a place or a sheet name', () => {
    const base = stampOf(readWorkbookValues(workbook(tables)).sheets);
    const changed = [
      [{ ...tables[0], rows: [['pipe & fittings', 12.6, null]] }],
      [{ ...tables[0], name: 'Other' }],
      [{ ...tables[0], columns: ['quantity', 'item', 'total'] }],
    ];
    for (const t of changed)
      assert.notEqual(
        stampOf(readWorkbookValues(workbook(t as typeof tables)).sheets),
        base,
      );
  });

  it('says a file that is not a workbook is not one', () => {
    assert.throws(
      () => readWorkbookValues(Buffer.from('not a zip')),
      NotWorkbook,
    );
    assert.throws(
      () => readWorkbookValues(storedZip([['a.txt', 'hello']])),
      NotWorkbook,
    );
    // The CRC the zip directory gives the workbook part, made wrong.
    const damaged = Buffer.from(workbook(tables));
    const crc = damaged.lastIndexOf('xl/workbook.xml') - 30;
    damaged.writeUInt32LE((damaged.readUInt32LE(crc) ^ 1) >>> 0, crc);
    assert.throws(() => readWorkbookValues(damaged), NotWorkbook);
  });
});

it('finds the first filtered row and reads moved cells across a resave', () => {
  assert.equal(headerRowOf('<x:autoFilter ref="$A$4:$D$42"/>'), 4);
  assert.equal(headerRowOf('<sheetData/>'), 1);
  assert.ok(tables[0]);
  const data = workbook([{ ...tables[0], title: 'Review', note: 'Version A' }]);
  const original = readWorkbookValues(workbook(tables)).sheets[0];
  assert.ok(original);
  for (const file of [data, resave(data, { shared: true })]) {
    const sheet = readWorkbookValues(file).sheets[0];
    assert.ok(sheet);
    assert.equal(sheet.headerRow, 3);
    assert.deepEqual(
      sheet.cells.slice(2),
      original.cells.map((c) => ({
        ...c,
        ref: c.ref.replace(/\d+$/, (n) => String(Number(n) + 2)),
      })),
    );
  }
});
