// `symbols` near_labels: the labels written beside each kind's symbols, so
// an agent can report remarks with the number of symbols carrying them.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { kindsDrawing } from '../fixtures/kinds.ts';
import { nearLabelsDrawing } from '../fixtures/near-labels.ts';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { body, type Ran, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  assert.equal(r.stderr, '', args.join(' '));
  return body(r.stdout);
};
const byShape = (rows: Array<Record<string, unknown>>, shape: string) => {
  const row = rows.find((r) => r.shape === shape);
  assert.ok(row, `no ${shape} row: ${JSON.stringify(rows)}`);
  return row;
};

before(() => {
  dir = realpathSync(tempDir());
  writeFileSync(join(dir, 'near.pdf'), nearLabelsDrawing());
  writeFileSync(join(dir, 'kinds.pdf'), kindsDrawing());
});

describe('symbols near_labels', () => {
  it('gives each combined and style row the labels beside its symbols', async () => {
    // The absolute save path can contain a label even when the drawing
    // results do not. Force that collision and check the path separately.
    const file = 'near-T1.json';
    const { saved: path, ...doc } = await ok(
      'symbols',
      'near.pdf',
      '--by',
      'style',
      '--save',
      file,
    );
    assert.equal(path, join(dir, file));
    assert.equal(
      doc.near_labels,
      "the labels within 10 mm on paper of a kind's symbols, as text ×times (on how many of its count): each goes to the symbol nearest it, a combined one before its parts. The key's symbol and type name the kind. Treat nearby labels as remarks. Split a kind only when the key or notes give the label as a type of its own",
    );
    // A head's type goes to the head, under combined, not to its parts.
    const combined = rowsOf(doc, 'combined');
    assert.deepEqual(
      combined.map((r) => [r.shape, r.count, r.near_labels]),
      [
        ['circle + filled circle', 5, 'K=8.0 ×4; EC ×1 (on 4 of 5)'],
        ['mark + filled circle', 3, 'K=5.6 ×2 (on 2 of 3)'],
      ],
    );
    assert.deepEqual(Object.keys(combined[0] ?? {}), [
      'shape',
      'size',
      'count',
      'near_labels',
      'first_at',
      'layer',
    ]);
    const rows = rowsOf(doc, 'symbols');
    // The lone discs keep their own label. The long note, the font text on
    // a sheet of stroke-font text and the far label name nothing.
    assert.equal(
      byShape(rows, 'filled circle').near_labels,
      'UP ×1 (on 1 of 11)',
    );
    assert.equal(byShape(rows, 'square').near_labels, 'GV ×2 (on 2 of 2)');
    // A part of a combined symbol, and a line piece, takes no label.
    assert.equal(byShape(rows, 'circle').near_labels, null);
    assert.equal(byShape(rows, 'mark').near_labels, null);
    assert.deepEqual(Object.keys(rows[0] ?? {}), [
      'shape',
      'size',
      'count',
      'near_labels',
      'first_at',
      'layer',
    ]);
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    const all = JSON.stringify([doc, saved]);
    for (const text of ['SEE NOTE', 'K=9.9', 'T1'])
      assert.ok(!all.includes(text), text);
    // --save keeps them on each row.
    assert.equal(saved.combined[0].near_labels, 'K=8.0 ×4; EC ×1 (on 4 of 5)');
    assert.equal(
      saved.symbols.find((r: { shape: string }) => r.shape === 'square')
        .near_labels,
      'GV ×2 (on 2 of 2)',
    );
    assert.equal(
      saved.symbols.find((r: { shape: string }) => r.shape === 'circle')
        .near_labels,
      undefined,
    );
  });

  it('reports remarks beside a kind with --layer too, the most frequent first', async () => {
    const doc = await ok('symbols', 'near.pdf', '--layer', 'HEADS');
    assert.match(
      String(doc.near_labels),
      /each goes to the symbol nearest it\. The key's symbol and type/,
    );
    const rows = rowsOf(doc, 'symbols');
    // A disc and the ring round it are as near a label: the more frequent
    // kind takes it. Past three texts, the rest are counted.
    assert.equal(
      byShape(rows, 'filled circle').near_labels,
      'K=8.0 ×4; K=5.6 ×2; EC ×1; 1 more (on 7 of 11)',
    );
    assert.deepEqual(Object.keys(rows[0] ?? {}), [
      'shape',
      'size',
      'parts',
      'count',
      'near_labels',
      'first_at',
    ]);
  });

  it('counts only the labels in --region', async () => {
    // The heads' row only: the valves and their labels are outside.
    const doc = await ok(
      'symbols',
      'near.pdf',
      '--by',
      'style',
      '--region',
      '0,80,340,120',
    );
    assert.deepEqual(
      rowsOf(doc, 'combined').map((r) => r.near_labels),
      ['K=8.0 ×4; EC ×1 (on 4 of 5)'],
    );
    assert.ok(!JSON.stringify(doc).includes('GV'));
    // The labels are outside, the head in: no label.
    const cut = await ok(
      'symbols',
      'near.pdf',
      '--by',
      'style',
      '--region',
      '0,80,75,108',
    );
    assert.equal(cut.near_labels, undefined);
  });

  it('takes only the room the style rows leave, else says how to get them', async () => {
    /** 300 kinds of valve, each a square in a colour of its own, drawn twice. */
    const valves = (labelled: boolean) => {
      const c = new Content();
      c.layer('VALVES-ON-THE-FIRST-FLOOR-AB');
      const comments = [];
      for (let i = 0; i < 300; i++) {
        const x = 20 + (i % 20) * 60;
        const y = 20 + Math.floor(i / 20) * 40;
        c.pen(0x400000 + i, 0.3);
        for (const dx of [0, 25]) {
          c.square(x + dx, y, 9);
          if (labelled)
            comments.push({
              text: 'GV-50',
              x0: x + dx - 6,
              y0: y + 8,
              x1: x + dx + 6,
              y1: y + 14,
            });
        }
      }
      c.end();
      return buildPdf([{ width: 1240, height: 640, content: c, comments }]);
    };
    writeFileSync(join(dir, 'tags.pdf'), valves(true));
    writeFileSync(join(dir, 'bare.pdf'), valves(false));
    // The rows are those of the sheet without labels (its name as long): no
    // row gave way. Where they fill the answer, not even the line is added.
    for (const [limit, line] of [
      ['100', undefined],
      ['30', 'near_labels left out to fit; --save writes it'],
    ]) {
      const args = ['--by', 'style', '--limit', limit as string];
      const doc = await ok('symbols', 'tags.pdf', ...args);
      const bare = await ok('symbols', 'bare.pdf', ...args);
      assert.equal(doc.near_labels, line, limit);
      assert.equal(doc.summary, bare.summary, limit);
      assert.deepEqual(rowsOf(doc, 'symbols'), rowsOf(bare, 'symbols'), limit);
    }
    await ok('symbols', 'tags.pdf', '--by', 'style', '--save', 'tags.json');
    const saved = JSON.parse(readFileSync(join(dir, 'tags.json'), 'utf8'));
    assert.equal(saved.symbols.length, 300);
    assert.equal(saved.symbols[0].near_labels, 'GV-50 ×2 (on 2 of 2)');
    // With room for them, the same rows carry them.
    const few = await ok(
      'symbols',
      'tags.pdf',
      '--by',
      'style',
      '--limit',
      '5',
    );
    assert.match(String(few.near_labels), /^the labels within 10 mm/);
    assert.deepEqual(
      rowsOf(few, 'symbols').map((r) => r.near_labels),
      Array(5).fill('GV-50 ×2 (on 2 of 2)'),
    );
  });

  it('answers as before on a sheet with no label beside a symbol', async () => {
    const doc = await ok('symbols', 'kinds.pdf', '--by', 'style');
    assert.equal(doc.near_labels, undefined);
    for (const row of [...rowsOf(doc, 'symbols'), ...rowsOf(doc, 'combined')])
      assert.ok(!('near_labels' in row), JSON.stringify(row));
  });
});
