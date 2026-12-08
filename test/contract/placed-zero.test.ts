// `bill`'s answer names each floor where the summaries place none of a
// counted legend symbol, as `placed_zero: {floor, caption, shape, colour,
// others}[]`, so the answer states that floor as 0 placed and not as
// unknown. Made-up sheets in several conventions: a line legend whose floor
// drain sample one floor draws and another does not (test/fixtures/summary.ts);
// a key column whose valve box sample no plan places, though its shape is
// drawn in another colour (test/fixtures/key.ts); a sprinkler legend, in
// English and in Hebrew stroke-font text, with two head samples of one shape
// in two colours, one placed and one not while the plan draws that shape in
// a third colour, beside a pipe row whose name a box frames and a title
// block's discipline word (test/fixtures/placed-zero.ts); and a sheet with no
// sample. Every sheet, caption and figure here is made up.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { KEY, keySheet } from '../fixtures/key.ts';
import { HEAD_KEY, headKeySheet } from '../fixtures/placed-zero.ts';
import { plumbingSheet } from '../fixtures/summary.ts';
import { readWorkbook } from '../fixtures/xlsx.ts';
import { type Ran, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
};

/** The answer a workbook keeps, its parts joined, parsed. */
function answerIn(file: string): Record<string, unknown> {
  const custom =
    readWorkbook(readFileSync(join(dir, file))).parts.get(
      'docProps/custom.xml',
    ) ?? '';
  const props = new Map<string, string>();
  for (const m of custom.matchAll(
    /name="([^"]+)"><vt:lpwstr>([\s\S]*?)<\/vt:lpwstr>/g,
  ))
    props.set(
      m[1] as string,
      (m[2] as string)
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&'),
    );
  const head = props.get('drawing-axi-answer') ?? '';
  const parts = /^parts (\d+)$/.exec(head);
  const text = parts
    ? Array.from(
        { length: Number(parts[1]) },
        (_, i) => props.get(`drawing-axi-answer-${i + 1}`) ?? '',
      ).join('')
    : head;
  return JSON.parse(text) as Record<string, unknown>;
}

before(async () => {
  dir = tempDir();
  writeFileSync(join(dir, 'drains.pdf'), plumbingSheet());
  writeFileSync(join(dir, 'dry.pdf'), plumbingSheet({ drains: false }));
  writeFileSync(join(dir, 'key.pdf'), keySheet('right'));
  writeFileSync(join(dir, 'nokey.pdf'), keySheet());
  // Red heads unplaced, black placed, the same circle in an off-legend colour.
  writeFileSync(join(dir, 'en.pdf'), headKeySheet({ lang: 'en', grey: 4 }));
  writeFileSync(join(dir, 'he.pdf'), headKeySheet({ lang: 'he', grey: 4 }));
  // Red heads placed, black not, and nothing else of their shape.
  writeFileSync(
    join(dir, 'en-red.pdf'),
    headKeySheet({ lang: 'en', red: 2, black: 0 }),
  );
  // Both placed.
  writeFileSync(join(dir, 'en-both.pdf'), headKeySheet({ red: 2, black: 3 }));
  for (const f of [
    'drains',
    'dry',
    'key',
    'nokey',
    'en',
    'he',
    'en-red',
    'en-both',
  ])
    await ok('summary', `${f}.pdf`, '--save', `${f}.json`);
  // The key left out of the plan's area by --exclude, as a worker may.
  await ok(
    'summary',
    'key.pdf',
    '--exclude',
    KEY.box,
    '--save',
    'key-out.json',
  );
});

describe('bill: the floors where a counted legend symbol is placed nowhere', () => {
  it('names each such floor with the sample’s caption', async () => {
    await ok('bill', 'L1=drains.json', 'L2=dry.json', '--xlsx', 'a.xlsx');
    assert.deepEqual(answerIn('a.xlsx').placed_zero, [
      {
        floor: 'L2',
        caption: 'Floor drain',
        shape: 'circle',
        colour: '#008c33',
        others: 0,
      },
    ]);
  });

  it('takes a floor as placing it when any of its sheets does', async () => {
    await ok('bill', 'L1=drains.json', 'L1=dry.json', '--xlsx', 'b.xlsx');
    assert.equal(answerIn('b.xlsx').placed_zero, undefined);
  });

  it('names a zero whose shape is drawn in another colour, with those marks, and no floor without the sample', async () => {
    // The key's valve box: 0 placed in its colour, its square drawn in red.
    await ok('bill', 'K1=key.json', 'K2=nokey.json', '--xlsx', 'c.xlsx');
    const zero = answerIn('c.xlsx').placed_zero as Array<
      Record<string, unknown>
    >;
    assert.equal(zero.length, 1);
    assert.equal(zero[0]?.floor, 'K1');
    assert.equal(zero[0]?.caption, KEY.captions[2]);
    assert.equal(zero[0]?.others, KEY.redSquares);
    assert.equal(
      (zero[0]?.others_at as Record<string, string> | undefined)?.sheet,
      'key.pdf',
    );
  });

  it('names it where --exclude left the key out of the plan', async () => {
    await ok('bill', 'K1=key-out.json', '--xlsx', 'c2.xlsx');
    const zero = answerIn('c2.xlsx').placed_zero as
      | Array<Record<string, unknown>>
      | undefined;
    assert.deepEqual(
      zero?.map((z) => [z.floor, z.caption, z.others]),
      [['K1', KEY.captions[2], KEY.redSquares]],
    );
  });

  for (const lang of ['en', 'he'] as const) {
    const words = HEAD_KEY[lang];
    it(`${lang}: one shape in two colours: the unplaced colour is 0 although the shape is placed in others; no pipe row or title word`, async () => {
      await ok('bill', `B1=${lang}.json`, '--xlsx', `${lang}.xlsx`);
      assert.deepEqual(answerIn(`${lang}.xlsx`).placed_zero, [
        {
          floor: 'B1',
          caption: words.red,
          shape: 'circle',
          colour: '#d91a1a',
          others: 4,
          others_at: { sheet: `${lang}.pdf`, at: '173,450' },
        },
      ]);
    });
  }

  it('names the other colour where it is the unplaced one, and each floor apart', async () => {
    await ok(
      'bill',
      'B1=en.json',
      'B2=en-red.json',
      'B3=en-both.json',
      '--xlsx',
      'd.xlsx',
    );
    const zero = answerIn('d.xlsx').placed_zero as Array<
      Record<string, unknown>
    >;
    assert.deepEqual(
      zero.map((z) => [z.floor, z.caption, z.colour, z.others]),
      [
        ['B1', HEAD_KEY.en.red, '#d91a1a', 4],
        ['B2', HEAD_KEY.en.black, '#000000', 0],
      ],
    );
    assert.equal(zero[1]?.others_at, undefined);
  });

  it('takes a colour as placed on a floor when another sheet of it places it', async () => {
    await ok('bill', 'B1=en.json', 'B1=en-red.json', '--xlsx', 'e.xlsx');
    assert.equal(answerIn('e.xlsx').placed_zero, undefined);
  });

  it('--not-symbol: an office’s own title-block word is no symbol, a bad one refused', async () => {
    await ok('bill', 'B1=en-both.json', '--xlsx', 'f.xlsx');
    assert.equal(answerIn('f.xlsx').placed_zero, undefined);
    await ok(
      'bill',
      'B1=en-red.json',
      '--not-symbol',
      'title=wall',
      '--not-symbol',
      'title=head',
      '--xlsx',
      'g.xlsx',
    );
    assert.equal(answerIn('g.xlsx').placed_zero, undefined);
    const bad = await run(
      'bill',
      'B1=en-red.json',
      '--not-symbol',
      'wall',
      '--xlsx',
      'h.xlsx',
    );
    assert.equal(bad.code, 2);
    assert.match(bad.stdout, /--not-symbol takes 'title=<word>'/);
    assert.equal(existsSync(join(dir, 'h.xlsx')), false);
  });
});
