// Spelling variants from outside: `labels --count` and `--match` count only
// spellings that differ in case, quote marks or a final letter form, and
// list a spelling that differs by a number or one letter as near, with its
// count and place, without counting it. --exact compares as written. Labels
// are read left to right (Latin) and right to left (Hebrew); a sheet without
// the text says so and counts 0.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { SPELLINGS, spellingSheet } from '../fixtures/spellings.ts';
import { body, type Ran, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  assert.equal(r.stderr, '', args.join(' '));
  return body(r.stdout);
};

before(() => {
  dir = realpathSync(tempDir());
  writeFileSync(join(dir, 'sheet.pdf'), spellingSheet());
});

describe('labels --count, spelling folded', () => {
  it('lists a right-to-left station spelt with the other ending as near, in either direction', async () => {
    const doc = await ok(
      'labels',
      'sheet.pdf',
      '--count',
      SPELLINGS.stationTav,
    );
    assert.deepEqual(
      rowsOf(doc, 'counts').map((r) => r.count),
      [0],
    );
    assert.deepEqual(
      rowsOf(doc, 'near').map((r) => r.near),
      [SPELLINGS.hebrew[2]],
    );
    const back = await ok(
      'labels',
      'sheet.pdf',
      '--count',
      SPELLINGS.stationHeNumbered,
    );
    assert.deepEqual(
      rowsOf(back, 'counts').map((r) => r.count),
      [1],
    );
    // Adding the near spelling as a variant counts both.
    const both = await ok(
      'labels',
      'sheet.pdf',
      '--count',
      `${SPELLINGS.hebrew[0]}|${SPELLINGS.hebrew[1]}|${SPELLINGS.hebrew[2]}`,
    );
    assert.deepEqual(
      rowsOf(both, 'counts').map((r) => r.count),
      [3],
    );
  });

  it('lists a left-to-right station joined to its number, or one letter off, as near, and saves them', async () => {
    const doc = await ok(
      'labels',
      'sheet.pdf',
      '--count',
      'Hose Station 3',
      '--save',
      'counts.json',
    );
    assert.equal(
      doc.summary,
      "1 place of 1 text counted, in 1 row; 2 near spellings not counted: add one with --count '<text>|<variant>' if it names the same item",
    );
    assert.deepEqual(
      rowsOf(doc, 'near').map((r) => [r.near, r.count]),
      [
        ["Hose Station3''", 1],
        [SPELLINGS.misspelt, 1],
      ],
    );
    const saved = JSON.parse(readFileSync(join(dir, 'counts.json'), 'utf8'));
    assert.equal(saved.settings.spelling, 'folded');
    assert.deepEqual(saved.near[1].places, [[150, 240]]);
  });

  it('counts a spelling that differs in case or quote marks, and says so', async () => {
    const doc = await ok('labels', 'sheet.pdf', '--count', 'hose station 3');
    assert.deepEqual(
      rowsOf(doc, 'counts').map((r) => r.count),
      [1],
    );
    assert.deepEqual(rowsOf(doc, 'variants'), [
      { text: 'hose station 3', spelling: 'Hose Station 3', count: 1 },
    ]);
  });

  it('never counts another size', async () => {
    const doc = await ok('labels', 'sheet.pdf', '--count', 'Riser 32');
    assert.deepEqual(
      rowsOf(doc, 'counts').map((r) => [r.text, r.count]),
      [['Riser 32', 2]],
    );
    assert.deepEqual(
      rowsOf(doc, 'near').map((r) => [r.near, r.count]),
      [['Riser 50', 1]],
    );
  });

  it('compares as written with --exact', async () => {
    const doc = await ok(
      'labels',
      'sheet.pdf',
      '--count',
      'hose station 3',
      '--exact',
    );
    assert.deepEqual(
      rowsOf(doc, 'counts').map((r) => r.count),
      [0],
    );
  });

  it('says plainly when no label reads a text in any spelling', async () => {
    const doc = await ok('labels', 'sheet.pdf', '--count', 'Gate Valve');
    assert.equal(
      doc.not_found,
      'Gate Valve: no label reads it, case, quote marks and final letter forms aside, so its row is 0',
    );
    assert.equal(doc.near, undefined);
  });

  it('refuses two texts that are one once folded', async () => {
    const r = await run(
      'labels',
      'sheet.pdf',
      '--count',
      'Hose Station 3',
      '--count',
      'HOSE STATION 3',
    );
    assert.equal(r.code, 2);
    assert.match(r.stdout, /once its spelling is folded/);
  });
});

describe('labels --match, spelling folded', () => {
  it('lists the other spelling of a plain pattern as near, and matches it once given', async () => {
    const doc = await ok(
      'labels',
      'sheet.pdf',
      '--match',
      SPELLINGS.stationTav,
    );
    assert.equal(
      doc.summary,
      '2 different labels from 2 labels matching, most frequent first; 1 near spelling not matched: widen --match to take one if it names the same item',
    );
    assert.deepEqual(
      rowsOf(doc, 'near').map((r) => r.text),
      [SPELLINGS.hebrew[2]],
    );
    const wider = await ok(
      'labels',
      'sheet.pdf',
      '--match',
      `${SPELLINGS.stationTav}|${SPELLINGS.stationHeNumbered.slice(0, -3)}`,
    );
    assert.match(String(wider.summary), /^3 different labels from 3 labels/);
  });

  it('never folds an expression it did not write in a foldable form', async () => {
    // \u05de.\u05e8 means the abbreviation; read with the final mem as a
    // plain one, it would match across the space after it.
    const doc = await ok('labels', 'sheet.pdf', '--match', '\u05de.\u05e8');
    assert.deepEqual(
      rowsOf(doc, 'labels').map((r) => r.text),
      [SPELLINGS.abbreviation],
    );
  });

  it('lists a label one letter off as near', async () => {
    const doc = await ok('labels', 'sheet.pdf', '--match', 'hose station 3');
    assert.deepEqual(
      rowsOf(doc, 'near').map((r) => r.text),
      ["Hose Station3''", SPELLINGS.misspelt],
    );
  });
});
