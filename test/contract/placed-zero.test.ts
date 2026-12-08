// `bill`'s answer names each floor where the summaries place none of a
// counted legend symbol, as `placed_zero: {floor, caption}[]`, so the answer
// states that floor as 0 placed and not as unknown. Made-up sheets in two
// conventions: a line legend whose floor drain sample one floor draws and
// another does not (test/fixtures/summary.ts), and a key column whose valve
// box sample no plan places but which is drawn in another colour, a zero in
// doubt (test/fixtures/key.ts); and a sheet with no sample. Every sheet,
// caption and figure here is made up.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { keySheet } from '../fixtures/key.ts';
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
  for (const f of ['drains', 'dry', 'key', 'nokey'])
    await ok('summary', `${f}.pdf`, '--save', `${f}.json`);
});

describe('bill: the floors where a counted legend symbol is placed nowhere', () => {
  it('names each such floor with the sample’s caption', async () => {
    await ok('bill', 'L1=drains.json', 'L2=dry.json', '--xlsx', 'a.xlsx');
    assert.deepEqual(answerIn('a.xlsx').placed_zero, [
      { floor: 'L2', caption: 'Floor drain' },
    ]);
  });

  it('takes a floor as placing it when any of its sheets does', async () => {
    await ok('bill', 'L1=drains.json', 'L1=dry.json', '--xlsx', 'b.xlsx');
    assert.equal(answerIn('b.xlsx').placed_zero, undefined);
  });

  it('names no zero in doubt, nor a floor without the sample', async () => {
    // The key's valve box: 0 placed, but drawn in another colour.
    await ok('bill', 'K1=key.json', 'K2=nokey.json', '--xlsx', 'c.xlsx');
    assert.equal(answerIn('c.xlsx').placed_zero, undefined);
  });
});
