import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FULL_LIMIT, OUTPUT_LIMIT } from '../../src/output/toon.ts';
import {
  type ListView,
  listOutput,
  recordOutput,
} from '../../src/output/views.ts';

describe('spare content', () => {
  const view = (rows: number, width: number, full = false): ListView => ({
    key: 'rows',
    summary: `${rows} rows`,
    head: { first: 'a'.repeat(600), note: null, last: 'b' },
    rows: Array.from({ length: rows }, (_, i) => ({
      name: `${i} ${'x'.repeat(width)}`,
    })),
    columns: ['name'],
    help: [],
    full,
    narrower: 'a narrower command',
    tables: [{ key: 'more', rows: [], columns: ['name'] }],
  });
  const spare: ListView['spare'] = [
    {
      head: { note: 'all of more' },
      tables: { more: [{ name: 'y'.repeat(300) }, { name: 'z'.repeat(300) }] },
    },
    { head: { note: 'more left out' } },
  ];
  /** The answer less what the spare content adds. */
  const without = (text: string) =>
    text
      .replace(/^note: .*\n/m, '')
      .replace(/^more\[\d+\].*\n( {2}.*\n)*/m, '');

  it('is added whole where there is room, in the place kept for it', () => {
    const text = listOutput({ ...view(2, 10), spare });
    assert.match(text, /\nnote: all of more\nlast: b\nrows\[2\]/);
    assert.match(text, /\nmore\[2\]\{name\}:\n/);
    assert.equal(without(text), listOutput(view(2, 10)));
  });

  it('never drops a row or cuts a field that the answer without it keeps', () => {
    for (let rows = 1; rows <= 60; rows++) {
      const base = listOutput(view(rows, 90));
      const text = listOutput({ ...view(rows, 90), spare });
      assert.ok(text.length <= Math.max(OUTPUT_LIMIT, base.length));
      assert.equal(without(text), base, `${rows} rows`);
    }
    const crowded = listOutput({ ...view(30, 90), spare });
    assert.doesNotMatch(crowded, /all of more/);
  });

  it('never turns a --full answer into a refusal', () => {
    const rows = 2000;
    const bytes = Buffer.byteLength(listOutput(view(rows, 100, true)));
    // A row wider by what is left over takes the answer close to the limit.
    const width = 100 + Math.floor((FULL_LIMIT - bytes) / rows);
    const base = listOutput(view(rows, width, true));
    const big = { name: 'y'.repeat(3000) };
    const text = listOutput({
      ...view(rows, width, true),
      spare: [
        { head: { note: 'all of more' }, tables: { more: [big] } },
        { head: { note: 'more left out' } },
      ],
    });
    assert.match(text, /\nnote: more left out\n/);
    assert.equal(without(text), base);
    assert.ok(Buffer.byteLength(text) <= FULL_LIMIT);
  });
});

describe('content printed whole on top of the bound', () => {
  const view = (
    rows: number,
    answer: number,
    width = 90,
    pad = 0,
  ): ListView => ({
    key: 'rows',
    summary: `${rows} rows`,
    head: { first: 'a'.repeat(600), pad: 'p'.repeat(pad) },
    rows: Array.from({ length: rows }, (_, i) => ({
      name: `${i} ${'x'.repeat(width)}`,
    })),
    columns: ['name'],
    help: [],
    full: false,
    narrower: 'a narrower command',
    tables: [
      {
        key: 'answer',
        rows: Array.from({ length: answer }, (_, i) => ({
          text: `${i} ${'y'.repeat(700)}`,
        })),
        columns: ['text'],
      },
    ],
    uncut: ['answer'],
  });
  /** The output less its answer table. */
  const without = (text: string) =>
    text.replace(/^answer\[\d+\].*\n( {2}.*\n)*/m, '');

  it('leaves every row and field as the output without it has them', () => {
    for (const rows of [1, 10, 40, 80]) {
      const base = listOutput(view(rows, 0));
      const text = listOutput(view(rows, 3));
      assert.equal(without(text), base, `${rows} rows`);
      assert.equal(text.match(/y{700}/g)?.length, 3, 'the answer is whole');
    }
    // One character at a time across the bound: not one more of room.
    for (let pad = 1; pad <= 120; pad++) {
      const base = listOutput(view(35, 0, 90, pad));
      assert.equal(without(listOutput(view(35, 2, 90, pad))), base, `${pad}`);
    }
  });

  it('keeps a record field whole and the others as without it', () => {
    const doc = {
      first: 'a'.repeat(3000),
      second: 'b'.repeat(900),
      answer: 'c'.repeat(1500),
    };
    const base = recordOutput({ ...doc, answer: null }, false, 'n');
    const text = recordOutput(doc, false, 'n', [], [], ['answer']);
    assert.ok(text.includes('c'.repeat(1500)));
    assert.equal(text.replace(/^answer: .*\n/m, ''), base);
    // A field just under or over what fits is cut as it is without it.
    for (let n = 3400; n <= 4100; n += 7) {
      const at = { first: 'a'.repeat(n), answer: 'c'.repeat(300) };
      const without = recordOutput({ ...at, answer: null }, false, 'n');
      const withIt = recordOutput(at, false, 'n', [], [], ['answer']);
      assert.equal(withIt.replace(/^answer: .*\n/m, ''), without, `${n}`);
    }
  });
});
