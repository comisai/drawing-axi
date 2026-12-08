// `summary` and `symbols --key` say, for each legend or key sample, how many
// the drawing places: "placed: N", and 0 as searched in the drawing area, so
// "none drawn" is a tool figure and not a guess. Made-up sheets in three
// conventions: samples in the line legend (test/fixtures/summary.ts), a key
// column in the drawing's field with captions on the right, and one with
// captions on the left (test/fixtures/key.ts); a key sheet with no line
// legend whose plan writes notes beside symbols; and a sheet with no sample.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { KEY, keySheet } from '../fixtures/key.ts';
import { PLUMBING, plumbingSheet } from '../fixtures/summary.ts';
import { body, type Ran, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  return body(r.stdout);
};

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'right.pdf'), keySheet('right'));
  writeFileSync(join(dir, 'left.pdf'), keySheet('left'));
  writeFileSync(join(dir, 'none.pdf'), keySheet());
  writeFileSync(join(dir, 'table.pdf'), keySheet('table'));
  writeFileSync(join(dir, 'shaft.pdf'), keySheet('shaft'));
  writeFileSync(join(dir, 'noted.pdf'), keySheet('right', true));
  writeFileSync(join(dir, 'plumbing.pdf'), plumbingSheet());
});

/** The key sheet's placed line, as both conventions read it. */
const KEY_PLACED = [
  /Type A head \(filled circle 0\.4 x 0\.4 m\): placed: 5(;|$)/,
  /Type B head \(circle 0\.4 x 0\.4 m\): placed: 3(;|$)/,
  /Valve box \(square 0\.4 x 0\.4 m\): placed: 0, searched in the drawing area \(2 like it in another layer or colour, first at \d+,\d+: look first\)/,
];

describe('summary legend_placed', () => {
  for (const side of ['right', 'left'] as const)
    it(`counts each key sample on the plan, captions on the ${side}`, async () => {
      const doc = await ok(
        'summary',
        `${side}.pdf`,
        '--save',
        `${side}.json`,
        '--full',
      );
      for (const re of KEY_PLACED) assert.match(String(doc.legend_placed), re);
      // The key's samples are not placed symbols: the plan's counts hold
      // only the plan's, and a kind drawn with a lighter pen than its
      // sample is still the sample's.
      const kinds = rowsOf(doc, 'symbols');
      const disc = kinds.find((k) => k.shape === 'filled circle');
      assert.equal(disc?.count, KEY.placed.disc);
      assert.equal(disc?.legend, 'Type A head');
      const ring = kinds.filter((k) => k.shape === 'circle');
      assert.deepEqual(
        ring.map((k) => [k.count, k.legend]),
        [[KEY.placed.ring, 'Type B head']],
      );
      const saved = JSON.parse(readFileSync(join(dir, `${side}.json`), 'utf8'));
      const placed = Object.fromEntries(
        (saved.legend_placed as Array<{ caption: string; placed: number }>).map(
          (p) => [p.caption, p.placed],
        ),
      );
      assert.deepEqual(placed, {
        'Type A head': KEY.placed.disc,
        'Type B head': KEY.placed.ring,
        'Valve box': 0,
      });
      assert.equal(saved.symbol_key[0].how, 'column');
    });

  for (const side of ['right', 'left'] as const)
    it(`keeps a key's samples when --exclude leaves its box out, captions on the ${side}`, async () => {
      const save = `${side}-out.json`;
      const doc = await ok(
        'summary',
        `${side}.pdf`,
        '--exclude',
        KEY.box,
        '--save',
        save,
        '--full',
      );
      for (const re of KEY_PLACED) assert.match(String(doc.legend_placed), re);
      // Nothing in the box left out is counted on the plan.
      const kinds = rowsOf(doc, 'symbols');
      assert.equal(
        kinds.find((k) => k.shape === 'filled circle')?.count,
        KEY.placed.disc,
      );
      assert.deepEqual(
        kinds.filter((k) => k.shape === 'circle').map((k) => k.count),
        [KEY.placed.ring],
      );
      const saved = JSON.parse(readFileSync(join(dir, save), 'utf8'));
      assert.equal(saved.legend_samples.length > 0, true);
      assert.equal(saved.symbol_key[0].how, 'column');
    });

  it('reads no key from a box left out on a sheet with none', async () => {
    const doc = await ok(
      'summary',
      'none.pdf',
      '--exclude',
      KEY.box,
      '--save',
      'none-out.json',
    );
    assert.equal(doc.legend_placed, undefined);
    const saved = JSON.parse(readFileSync(join(dir, 'none-out.json'), 'utf8'));
    assert.equal(saved.symbol_key ?? null, null);
    // Only the line legend's samples, as without --exclude.
    await ok('summary', 'none.pdf', '--save', 'none-in.json');
    const whole = JSON.parse(readFileSync(join(dir, 'none-in.json'), 'utf8'));
    assert.deepEqual(saved.legend_samples, whole.legend_samples);
  });

  it('counts a key sample whose kind the plan also writes a note beside', async () => {
    // With no line legend, a symbol on the plan with a note beside it is
    // read as a sample of that note; the key's sample still names the kind.
    const doc = await ok('summary', 'noted.pdf', '--full');
    const placed = String(doc.legend_placed);
    assert.match(
      placed,
      /Type A head \(filled circle 0\.4 x 0\.4 m\): placed: 5(;|$)/,
    );
    // The ring the note stands beside is the note's sample, not a count.
    assert.match(
      placed,
      new RegExp(
        `Type B head \\(circle 0\\.4 x 0\\.4 m\\): placed: ${KEY.placed.ring - 1}(;|$)`,
      ),
    );
    // A red square with a note beside it is still one like the valve box.
    assert.match(
      placed,
      /Valve box \(square 0\.4 x 0\.4 m\): placed: 0, searched in the drawing area \(1 like it in another layer or colour, first at \d+,\d+: look first\)/,
    );
    const ring = rowsOf(doc, 'symbols').find((k) => k.shape === 'circle');
    assert.equal(ring?.legend, 'Type B head');
  });

  it('finds a key drawn as a table, a cell line between samples and captions', async () => {
    const doc = await ok('summary', 'table.pdf');
    for (const re of KEY_PLACED) assert.match(String(doc.legend_placed), re);
  });

  it('finds no key where a wall stands between symbols and their tags', async () => {
    const doc = await ok('summary', 'shaft.pdf', '--save', 'shaft.json');
    assert.equal(doc.legend_placed, undefined);
    const saved = JSON.parse(readFileSync(join(dir, 'shaft.json'), 'utf8'));
    assert.equal(saved.symbol_key, undefined);
  });

  it('counts the samples of a line legend that draws a symbol', async () => {
    const doc = await ok('summary', 'plumbing.pdf');
    assert.match(
      String(doc.legend_placed),
      new RegExp(
        `^Floor drain \\(circle [\\d.]+ x [\\d.]+ m\\): placed: ${PLUMBING.floor_drains}$`,
      ),
    );
  });

  it('takes the key from --key where the column rule finds none', async () => {
    const doc = await ok(
      'summary',
      'right.pdf',
      '--key',
      KEY.box,
      '--save',
      'given.json',
    );
    for (const re of KEY_PLACED) assert.match(String(doc.legend_placed), re);
    const saved = JSON.parse(readFileSync(join(dir, 'given.json'), 'utf8'));
    assert.equal(saved.symbol_key[0].how, 'given');
  });

  it('says nothing on a sheet with no symbol sample, and says a --key box holds none', async () => {
    const doc = await ok('summary', 'none.pdf');
    assert.equal(doc.legend_placed, undefined);
    const given = await ok('summary', 'none.pdf', '--key', KEY.box);
    assert.match(
      String(given.legend_placed),
      /^no captioned symbol in the --key box: give the box round the key's samples and their captions$/,
    );
  });
});

describe('symbols --key', () => {
  for (const side of ['right', 'left'] as const)
    it(`lists each key sample with the number placed outside the key, captions on the ${side}`, async () => {
      const doc = await ok(
        'symbols',
        `${side}.pdf`,
        '--by',
        'style',
        '--key',
        KEY.box,
        '--save',
        `${side}-symbols.json`,
      );
      for (const re of KEY_PLACED) assert.match(String(doc.key_placed), re);
      const saved = JSON.parse(
        readFileSync(join(dir, `${side}-symbols.json`), 'utf8'),
      );
      assert.deepEqual(
        (saved.key as Array<{ caption: string; placed: number }>).map((k) => [
          k.caption,
          k.placed,
        ]),
        [
          ['Type A head', KEY.placed.disc],
          ['Type B head', KEY.placed.ring],
          ['Valve box', 0],
        ],
      );
    });

  it('says so when the --key box holds no symbol', async () => {
    const doc = await ok(
      'symbols',
      'none.pdf',
      '--by',
      'style',
      '--key',
      KEY.box,
    );
    assert.match(
      String(doc.key_placed),
      /^no symbol in the --key box: give the box round the key's samples$/,
    );
  });
});
