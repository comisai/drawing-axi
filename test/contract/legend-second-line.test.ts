// A legend in two languages whose stroke-font captions lost letters: each
// row's other line, whole, names it in `legend` and `summary`, and says so;
// `legend --level-captions` leaves the rows unnamed, as `unread`. Captions and
// words are invented; the lost letters are the spaces a writer left.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { buildPdf, Content, type PageSpec } from '../fixtures/pdf.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

// Windows-1252 for bytes 0x80 to 0x9A, 0 where it has none.
const CP1252 = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0, 0x017d, 0, 0, 0x2018, 0x2019, 0x201c, 0x201d,
  0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161,
];

/** Hebrew as a writer that lost these letters stores a DOS Hebrew comment. */
function lost(text: string): string {
  return [...text]
    .reverse()
    .map((c) => {
      const i = c.charCodeAt(0) - 0x05d0;
      if (i < 0 || i > 26) return c;
      if ('בםןנאלמרת'.includes(c)) return ' ';
      return String.fromCharCode(CP1252[i] || 0x80 + i);
    })
    .join('');
}

const ROWS = [
  { caption: 'צינור מים קרים', line: 'COLD WATER SUPPLY', layer: 'CW' },
  { caption: 'צינור מים חמים', line: 'HOT WATER SUPPLY', layer: 'HW' },
  { caption: 'קו ניקוז', line: 'CONDENSATE DRAIN', layer: 'DR' },
];
const COLORS = [0x0000ff, 0xff0000, 0x00aa00];
const PLAN = [
  'מרזב גשם',
  'שסתום אל חוזר',
  'מגוף ראשי',
  'צינור דלוחין',
  'קו סניקה',
  'גוף חימום',
  'תא ביקורת',
  'מחסום רצפה',
  'כיור ידיים',
];

/**
 * Rows 26 apart, each English line `offset` under its Hebrew caption (over
 * it when negative): 14 under puts it 12 from the next row's caption.
 */
function sheet(offset: number): Buffer {
  const content = new Content();
  ROWS.forEach((row, i) => {
    const y = 60 + i * 26;
    content
      .layer(row.layer)
      .pen(COLORS[i] as number, 1.5)
      .line(30, y, 90, y)
      .end();
    // The plan: each system runs well past its sample.
    content
      .layer(row.layer)
      .pen(COLORS[i] as number, 1.5)
      .line(250, 60 + i * 40, 560, 60 + i * 40)
      .end();
  });
  const comments: PageSpec['comments'] = [
    ...ROWS.flatMap((row, i) => {
      const y = 60 + i * 26;
      return [
        { text: lost(row.caption), x0: 100, y0: y - 6, x1: 190, y1: y + 6 },
        {
          text: row.line,
          x0: 98,
          y0: y + offset - 6,
          x1: 188,
          y1: y + offset + 6,
        },
      ];
    }),
    ...PLAN.map((text, i) => ({
      text: lost(text),
      x0: 250 + (i % 3) * 110,
      y0: 200 + Math.floor(i / 3) * 30,
      x1: 340 + (i % 3) * 110,
      y1: 212 + Math.floor(i / 3) * 30,
    })),
  ];
  return buildPdf([{ width: 600, height: 320, content, comments }]);
}

async function run(offset: number, ...args: string[]) {
  const dir = tempDir();
  writeFileSync(join(dir, 'sheet.pdf'), sheet(offset));
  const result = await runBinary(
    [args[0] as string, 'sheet.pdf', ...args.slice(1)],
    dir,
  );
  assert.equal(result.code, 0, result.stdout);
  assert.equal(result.stderr, '');
  return body(result.stdout);
}

for (const [where, offset] of [
  ['under', 14],
  ['over', -14],
] as const)
  it(`names each row by its whole line ${where} the caption that lost letters`, async () => {
    const legend = await run(offset, 'legend');
    assert.deepEqual(
      rowsOf(legend, 'legend').map((row) => [row.text, row.layer, row.at]),
      ROWS.map((row, i) => [row.line, row.layer, `145,${60 + i * 26}`]),
    );
    assert.equal(legend.unread, undefined);
    assert.match(
      String(legend.named_by_line),
      /^3 rows whose caption is marked unreliable, named by the whole line the legend writes under or over each: CW at 145,60 from the line at 143,\d+; HW .*`drawing-axi legend <file.pdf> --level-captions` leaves them unnamed$/,
    );
    const summary = await run(offset, 'summary', '--scale', '1:50');
    assert.deepEqual(
      rowsOf(summary, 'systems').map((row) => row.system),
      ROWS.map((row) => row.line),
    );
    const check = rowsOf(summary, 'checks').find(
      (row) => row.check === 'legend',
    );
    assert.match(String(check?.detail), /named by the whole line/);
  });

it('leaves the rows unnamed with --level-captions', async () => {
  const legend = await run(14, 'legend', '--level-captions');
  assert.deepEqual(rowsOf(legend, 'legend'), []);
  assert.equal(legend.named_by_line, undefined);
  assert.match(
    String(legend.unread),
    /^3 rows whose caption is marked unreliable, not named: CW at 145,60; HW at 145,86; DR at 145,112\./,
  );
});
