// DOS Hebrew stroke-font text from outside: a PDF writer that left a space
// for each letter it could not convert gives partial words, which `labels`
// marks unreliable and no legend row or count is named from; a writer that
// kept every letter, as Windows-1252 characters and C1 controls or as bytes,
// reads whole. Captions and words are invented.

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

type Writer = 'kept' | 'lost' | 'bytes';

/** Hebrew text as each writer stores a DOS Hebrew font's comment. */
function stored(text: string, writer: Writer): string {
  return [...text]
    .reverse()
    .map((c) => {
      const i = c.charCodeAt(0) - 0x05d0;
      if (i < 0 || i > 26) return c;
      if (writer === 'bytes') return String.fromCharCode(0x80 + i);
      if (writer === 'lost' && 'בםןנאלמרת'.includes(c)) return ' ';
      return String.fromCharCode(CP1252[i] || 0x80 + i);
    })
    .join('');
}

const ROWS = [
  { caption: 'צינור מים קרים', layer: 'WATER-COLD', color: 0x0000ff, y: 60 },
  { caption: 'צינור מים חמים', layer: 'WATER-HOT', color: 0xff0000, y: 90 },
  { caption: 'קו ניקוז', layer: 'DRAIN', color: 0x00aa00, y: 120 },
];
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

function sheet(writer: Writer): Buffer {
  const content = new Content();
  for (const row of ROWS)
    content
      .layer(row.layer)
      .pen(row.color, 1.5)
      .line(30, row.y, 90, row.y)
      .end();
  // The plan: each system runs well past its sample.
  for (const [i, row] of ROWS.entries())
    content
      .layer(row.layer)
      .pen(row.color, 1.5)
      .line(250, 60 + i * 40, 560, 60 + i * 40)
      .end();
  const comments: PageSpec['comments'] = [
    ...ROWS.map((row) => ({
      text: stored(row.caption, writer),
      x0: 100,
      y0: row.y - 6,
      x1: 190,
      y1: row.y + 6,
      bytes: writer === 'bytes',
    })),
    ...PLAN.map((text, i) => ({
      text: stored(text, writer),
      x0: 250 + (i % 3) * 110,
      y0: 200 + Math.floor(i / 3) * 30,
      x1: 340 + (i % 3) * 110,
      y1: 212 + Math.floor(i / 3) * 30,
      bytes: writer === 'bytes',
    })),
  ];
  return buildPdf([{ width: 600, height: 320, content, comments }]);
}

async function run(writer: Writer, ...args: string[]) {
  const dir = tempDir();
  writeFileSync(join(dir, 'sheet.pdf'), sheet(writer));
  const result = await runBinary(
    [args[0] as string, 'sheet.pdf', ...args.slice(1)],
    dir,
  );
  assert.equal(result.code, 0, result.stdout);
  assert.equal(result.stderr, '');
  return body(result.stdout);
}

const LOST = /Stroke-font text lost letters/;

it('marks the partial words a writer left and names no legend row from them', async () => {
  const listed = await run('lost', 'labels', '--each', '--full');
  assert.match(String(listed.text_status), LOST);
  const rows = rowsOf(listed, 'labels');
  assert.equal(rows.length, ROWS.length + PLAN.length);
  assert.equal(
    rows.every((row) => row.stored === 'unreliable'),
    true,
  );

  const legend = await run('lost', 'legend');
  assert.deepEqual(rowsOf(legend, 'legend'), []);
  assert.match(
    String(legend.summary),
    /every caption beside a sample line is marked unreliable/,
  );
  // The rows' layers and places stay, without the partial names.
  assert.match(
    String(legend.unread),
    /^3 rows whose caption is marked unreliable, not named: WATER-COLD at \d+,60; WATER-HOT at \d+,90; DRAIN at \d+,120\./,
  );

  const summary = await run('lost', 'summary');
  const check = rowsOf(summary, 'checks').find((row) => row.check === 'legend');
  assert.equal(check?.result, 'unchecked');
  assert.match(String(check?.detail), /lost letters/);
  assert.match(String(summary.summary), /no systems measured/);
});

it('counts no partial word', async () => {
  // The partial word the writer left for 'קו ניקוז', spaces run together.
  const counted = await run('lost', 'labels', '--count', 'קו יקוז');
  assert.deepEqual(
    rowsOf(counted, 'counts').map((row) => row.count),
    [0],
  );
  assert.match(
    String(counted.not_counted),
    /^12 labels marked unreliable, not read for any text/,
  );
});

for (const writer of ['kept', 'bytes'] as const)
  it(`reads every caption whole when the writer kept the letters (${writer})`, async () => {
    const listed = await run(writer, 'labels', '--each', '--full');
    assert.equal(listed.text_status, undefined);
    assert.equal(
      rowsOf(listed, 'labels').some((row) => row.stored === 'unreliable'),
      false,
    );
    const legend = await run(writer, 'legend');
    assert.deepEqual(
      rowsOf(legend, 'legend').map((row) => [row.text, row.layer]),
      ROWS.map((row) => [row.caption, row.layer]),
    );
    assert.equal(legend.unread, undefined);
    const counted = await run(writer, 'labels', '--count', 'קו ניקוז');
    assert.deepEqual(
      rowsOf(counted, 'counts').map((row) => row.count),
      [1],
    );
    assert.equal(counted.not_counted, undefined);
  });
