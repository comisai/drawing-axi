// `summary --exclude` with a box whose edge cuts through a symbol key's
// sample: the piece outside the box is part of the sample, not a symbol the
// plan places, so the counts are the plain summary's. Made-up sheets
// (test/fixtures/cut-key.ts) in two conventions, English captions on the
// right and Hebrew stroke-font captions on the left; a box that holds the
// whole key; a head placed beside the key column, which stays counted; and a
// sheet with no key.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { CUT_KEY, CUT_KEY_CAPTIONS, cutKeySheet } from '../fixtures/cut-key.ts';
import { body, type Ran, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);

interface Saved {
  symbols: Array<{
    shape: string;
    size: string;
    count: number;
    legend: string;
  }>;
  legend_placed?: Array<{ caption: string; placed: number }>;
  checks: Array<{ check: string; result: string; detail: string }>;
}

/** The summary of `file`, with `more` flags, as saved. */
const summary = async (file: string, ...more: string[]): Promise<Saved> => {
  const save = `${file}-${more.join('_').replace(/[^\w]/g, '') || 'plain'}.json`;
  const r = await run('summary', file, ...more, '--save', save);
  assert.equal(r.code, 0, `${file} ${more.join(' ')}: ${r.stdout}`);
  body(r.stdout);
  return JSON.parse(readFileSync(join(dir, save), 'utf8')) as Saved;
};

/** Each kind's shape, size and count, in one order. */
const counts = (s: Saved) =>
  s.symbols.map((k) => `${k.shape} ${k.size}: ${k.count}`).sort();

/** Each kind's shape and size with the sample that names it, in one order. */
const named = (s: Saved) =>
  s.symbols.map((k) => `${k.shape} ${k.size}: ${k.legend}`).sort();

/** Each key sample's caption and the number placed, in one order. */
const placed = (s: Saved) =>
  (s.legend_placed ?? []).map((p) => `${p.caption}: ${p.placed}`).sort();

const cutCheck = (s: Saved) =>
  s.checks.find((c) => c.check === 'key cut by --exclude');

/** The rayed head's count: the kind its ring and rays read as. */
const rayedCount = (s: Saved) =>
  s.symbols
    .filter((k) => k.shape === 'polygon' && k.size === '0.55 x 0.55 m')
    .reduce((n, k) => n + k.count, 0);

before(() => {
  dir = tempDir();
  for (const lang of ['en', 'he'] as const) {
    writeFileSync(join(dir, `${lang}.pdf`), cutKeySheet({ lang }));
    writeFileSync(
      join(dir, `${lang}-near.pdf`),
      cutKeySheet({ lang, near: true }),
    );
  }
  writeFileSync(join(dir, 'none.pdf'), cutKeySheet({ key: false }));
});

describe('summary --exclude across a key sample', () => {
  for (const lang of ['en', 'he'] as const) {
    const file = `${lang}.pdf`;
    const cutCaption = CUT_KEY_CAPTIONS[lang][2];

    it(`counts what the plain summary counts when the box cuts a sample (${lang})`, async () => {
      const plain = await summary(file);
      const cut = await summary(file, '--exclude', CUT_KEY.cut);
      assert.deepEqual(counts(cut), counts(plain));
      assert.equal(rayedCount(cut), CUT_KEY.placed.rayed);
      // Each kind is named by the sample the plain summary names.
      assert.deepEqual(named(cut), named(plain));
      // The cut sample keeps its row, with the plan's count.
      assert.deepEqual(placed(cut), placed(plain));
      assert.ok(
        placed(cut).includes(`${cutCaption}: ${CUT_KEY.placed.rayed}`),
        placed(cut).join('; '),
      );
      // The check names the cut sample and the box.
      const check = cutCheck(cut);
      assert.equal(check?.result, 'pass');
      assert.match(check?.detail ?? '', new RegExp(cutCaption));
      assert.match(check?.detail ?? '', new RegExp(CUT_KEY.cut));
      assert.equal(cutCheck(plain), undefined);
    });

    it(`reads the end row a box cuts, the other rows inside it (${lang})`, async () => {
      const plain = await summary(file);
      const end = await summary(file, '--exclude', CUT_KEY.end);
      assert.deepEqual(counts(end), counts(plain));
      assert.deepEqual(named(end), named(plain));
      // Each key row whole, its sample's shape, size and style too.
      assert.deepEqual(end.legend_placed, plain.legend_placed);
      const check = cutCheck(end);
      assert.equal(check?.result, 'pass');
      assert.match(check?.detail ?? '', new RegExp(CUT_KEY_CAPTIONS[lang][3]));
    });

    it(`reads a box that holds the whole key as before (${lang})`, async () => {
      const plain = await summary(file);
      const whole = await summary(file, '--exclude', CUT_KEY.whole);
      assert.deepEqual(counts(whole), counts(plain));
      assert.deepEqual(placed(whole), placed(plain));
      assert.equal(cutCheck(whole), undefined);
    });

    it(`still counts a head placed beside the key column (${lang})`, async () => {
      const near = `${lang}-near.pdf`;
      const plain = await summary(near);
      const cut = await summary(near, '--exclude', CUT_KEY.cut);
      assert.equal(rayedCount(plain), CUT_KEY.placed.rayed + 1);
      assert.equal(rayedCount(cut), CUT_KEY.placed.rayed + 1);
      assert.deepEqual(counts(cut), counts(plain));
      assert.deepEqual(placed(cut), placed(plain));
    });
  }

  it('changes nothing on a sheet with no key', async () => {
    const plain = await summary('none.pdf');
    const cut = await summary('none.pdf', '--exclude', CUT_KEY.cut);
    assert.deepEqual(counts(cut), counts(plain));
    assert.equal(cut.legend_placed, undefined);
    assert.equal(cutCheck(cut), undefined);
  });
});
