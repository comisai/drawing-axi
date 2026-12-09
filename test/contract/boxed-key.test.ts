// `summary --exclude` with a box that holds a whole symbol key, or the line
// legend's sample rows, or a box drawn tight round the legend whose edge
// runs through a sample: each sample is classed as the plain summary
// classes it, so every kind the plain summary names is named the same, and
// each key row and sample is the plain summary's. Made-up sheets (test/fixtures/boxed-key.ts) in
// two conventions, English captions on the right and Hebrew stroke-font
// captions on the left; a box clear of the key, which changes nothing; and a
// sheet with no key.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  BOXED_KEY,
  BOXED_KEY_CAPTIONS,
  boxedKeySheet,
} from '../fixtures/boxed-key.ts';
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
  legend_placed?: Array<Record<string, unknown>>;
  legend_samples?: Array<Record<string, unknown>>;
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

/** Each kind's shape, size and count with the sample that names it. */
const named = (s: Saved) =>
  s.symbols.map((k) => `${k.shape} ${k.size}: ${k.count} ${k.legend}`).sort();

/** Each key row whole: caption, shape, size, style, place and count. */
const rowsOf = (s: Saved) =>
  (s.legend_placed ?? []).map((p) => JSON.stringify(p)).sort();

/** Every legend and key sample: caption, shape, size and style. */
const samplesOf = (s: Saved) =>
  (s.legend_samples ?? []).map((p) => JSON.stringify(p)).sort();

/** The kind a sample names, by its shape and size. */
const legendOf = (s: Saved, shape: string, size: string) =>
  s.symbols.find((k) => k.shape === shape && k.size === size)?.legend;

before(() => {
  dir = tempDir();
  for (const lang of ['en', 'he'] as const) {
    writeFileSync(join(dir, `${lang}.pdf`), boxedKeySheet({ lang }));
    writeFileSync(
      join(dir, `${lang}-legend.pdf`),
      boxedKeySheet({ lang, inLegend: true }),
    );
  }
  writeFileSync(join(dir, 'none.pdf'), boxedKeySheet({ key: false }));
});

describe('summary --exclude round a whole key', () => {
  for (const lang of ['en', 'he'] as const) {
    const [discCaption, , ringedCaption] = BOXED_KEY_CAPTIONS[lang];

    it(`names each kind as the plain summary does, key in the box (${lang})`, async () => {
      const file = `${lang}.pdf`;
      const plain = await summary(file);
      const boxed = await summary(file, '--exclude', BOXED_KEY.key);
      // The plain summary names the small disc in a ring by its sample.
      assert.equal(
        legendOf(plain, 'filled circle', '0.2 x 0.2 m'),
        ringedCaption,
      );
      assert.deepEqual(named(boxed), named(plain));
      // Each key row, its style too, is the plain summary's: the filled
      // disc's sample is read in its fill's style, not its outline's.
      assert.deepEqual(rowsOf(boxed), rowsOf(plain));
      assert.deepEqual(samplesOf(boxed), samplesOf(plain));
      const disc = boxed.legend_placed?.find((p) => p.caption === discCaption);
      assert.equal(disc?.placed, BOXED_KEY.placed.disc);
      assert.equal(disc?.style, '(no layer)@#000000');
      // No box edge cuts the key, so no sample is read as cut.
      assert.equal(
        boxed.checks.find((c) => c.check === 'key cut by --exclude'),
        undefined,
      );
    });

    it(`names each kind as the plain summary does, legend rows in the box (${lang})`, async () => {
      const file = `${lang}-legend.pdf`;
      const plain = await summary(file);
      const boxed = await summary(file, '--exclude', BOXED_KEY.legend);
      assert.equal(
        legendOf(plain, 'filled circle', '0.2 x 0.2 m'),
        ringedCaption,
      );
      assert.deepEqual(named(boxed), named(plain));
      assert.deepEqual(rowsOf(boxed), rowsOf(plain));
      assert.deepEqual(samplesOf(boxed), samplesOf(plain));
    });

    it(`reads whole a legend sample a tight box's edge cuts (${lang})`, async () => {
      // The legend's box given, and a box drawn tight round it whose edge
      // runs through a sample below that box: the sample is read whole, as
      // on the plain sheet, and the pieces the edge leaves are not marks.
      const file = `${lang}-legend.pdf`;
      const given = ['--legend', BOXED_KEY.legendGiven];
      const plain = await summary(file, ...given);
      const tight = await summary(file, ...given, '--exclude', BOXED_KEY.tight);
      assert.equal(
        legendOf(plain, 'circle', '0.4 x 0.4 m'),
        BOXED_KEY_CAPTIONS[lang][1],
      );
      assert.deepEqual(named(tight), named(plain));
      assert.deepEqual(rowsOf(tight), rowsOf(plain));
      assert.deepEqual(samplesOf(tight), samplesOf(plain));
    });

    it(`keeps a given --key's samples and rows in an --exclude box (${lang})`, async () => {
      // The key given with --key, inside the worker's own --exclude box
      // (the same box, and a larger one): the samples are read from the
      // whole sheet, as with the key found by search, so every row and
      // sample is the plain --key summary's, and none is counted.
      const file = `${lang}.pdf`;
      const given = ['--key', BOXED_KEY.key];
      const plain = await summary(file, ...given);
      assert.equal(plain.legend_placed?.length, 3, rowsOf(plain).join('; '));
      for (const box of [BOXED_KEY.key, BOXED_KEY.keyWide]) {
        const boxed = await summary(file, ...given, '--exclude', box);
        assert.deepEqual(rowsOf(boxed), rowsOf(plain), box);
        assert.deepEqual(samplesOf(boxed), samplesOf(plain), box);
        assert.deepEqual(named(boxed), named(plain), box);
        assert.equal(
          boxed.checks.find((c) => /--key box/.test(c.detail)),
          undefined,
          box,
        );
        const disc = boxed.legend_placed?.find(
          (p) => p.caption === discCaption,
        );
        assert.equal(disc?.placed, BOXED_KEY.placed.disc, box);
      }
    });

    it(`changes nothing with a box clear of the key (${lang})`, async () => {
      const file = `${lang}.pdf`;
      const plain = await summary(file);
      const clear = await summary(file, '--exclude', BOXED_KEY.title);
      assert.deepEqual(named(clear), named(plain));
      assert.deepEqual(rowsOf(clear), rowsOf(plain));
    });
  }

  it("counts a plan mark a box's edge runs through by its middle", async () => {
    // As measure --exclude leaves a run out by its middle: a ring whose
    // middle is outside the box is counted whole, of the plain summary's
    // kind and name, and one whose middle is inside is not counted; no
    // piece the edge leaves is a mark of its own.
    const ring = (k: string) => k.startsWith('circle 0.4 x 0.4 m');
    const plain = await summary('en.pdf');
    const out = await summary('en.pdf', '--exclude', BOXED_KEY.ringsOut);
    assert.deepEqual(named(out), named(plain));
    const inside = await summary('en.pdf', '--exclude', BOXED_KEY.ringsIn);
    assert.deepEqual(
      named(inside),
      named(plain).filter((k) => !ring(k)),
    );
    assert.ok(named(plain).some(ring), named(plain).join('; '));
  });

  it('reads no key from the box on a sheet with none', async () => {
    const plain = await summary('none.pdf');
    const boxed = await summary('none.pdf', '--exclude', BOXED_KEY.key);
    assert.deepEqual(named(boxed), named(plain));
    assert.equal(boxed.legend_placed, undefined);
  });
});
