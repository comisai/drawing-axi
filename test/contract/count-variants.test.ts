// `labels --count '<text>|<variant>'` from outside: each variant is listed
// with its own count and places; a variant that shares no word with its text
// and is read at places of its own is refused, naming both and their counts,
// unless --same-item confirms them as one item (an abbreviation, a name in
// another language). A spelling that shares a word counts with its text as
// before, and a variant no label reads changes nothing. Labels are read left
// to right (Latin) and right to left (Hebrew); a sheet without labels counts 0.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  bareSheet,
  COUNT_VARIANTS,
  hebrewSheet,
  latinSheet,
} from '../fixtures/count-variants.ts';
import { body, type Ran, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  assert.equal(r.stderr, '', args.join(' '));
  return body(r.stdout);
};
const refused = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 2, `${args.join(' ')}: ${r.stdout}`);
  const doc = body(r.stdout);
  assert.equal(doc.code, 'usage');
  return String(doc.message);
};
const saved = (file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(dir, file), 'utf8'));
const counts = (doc: Record<string, unknown>) =>
  rowsOf(doc, 'counts').map((r) => [r.text, r.count]);
const variants = (doc: Record<string, unknown>) =>
  rowsOf(doc, 'by_variant').map((r) => [r.variant, r.count, r.shares_word]);

const L = COUNT_VARIANTS.latin;
const H = COUNT_VARIANTS.hebrew;
const ADVICE =
  'if it is a different item, count it with its own --count; if it is the same item written differently, such as an abbreviation or its name in another language, pass --same-item.';

before(() => {
  dir = realpathSync(tempDir());
  writeFileSync(join(dir, 'latin.pdf'), latinSheet());
  writeFileSync(join(dir, 'hebrew.pdf'), hebrewSheet());
  writeFileSync(join(dir, 'bare.pdf'), bareSheet());
});

describe('labels --count, a variant after |', () => {
  it('refuses two different labels joined by |, naming both and their counts', async () => {
    const message = await refused(
      'labels',
      'latin.pdf',
      '--count',
      `${L.text}|${L.other}`,
      '--save',
      'refused.json',
    );
    assert.equal(
      message,
      `'${L.other}' shares no word with '${L.text}' (3 places) and has its own 2 places: ${ADVICE}`,
    );
    assert.equal(existsSync(join(dir, 'refused.json')), false);
    const rtl = await refused(
      'labels',
      'hebrew.pdf',
      '--count',
      `${H.text}|${H.other}`,
    );
    assert.equal(
      rtl,
      `'${H.other}' shares no word with '${H.text}' (3 places) and has its own 2 places: ${ADVICE}`,
    );
  });

  it('names every such variant of the call in one refusal', async () => {
    const message = await refused(
      'labels',
      'latin.pdf',
      '--count',
      `${L.text}|${L.other}|${L.abbreviation}`,
      '--count',
      L.spelling,
    );
    assert.equal(
      message,
      `'${L.other}' shares no word with '${L.text}' (3 places) and has its own 2 places; '${L.abbreviation}' shares no word with '${L.text}' (3 places) and has its own 2 places: ${ADVICE}`,
    );
  });

  it('counts a spelling variant that shares a word with its text, listing each one', async () => {
    const doc = await ok(
      'labels',
      'latin.pdf',
      '--count',
      `${L.text}|${L.spelling}`,
      '--save',
      'latin.json',
    );
    assert.deepEqual(counts(doc), [[L.text, 4]]);
    assert.deepEqual(variants(doc), [
      [L.text, 3, 'yes'],
      [L.spelling, 1, 'yes'],
    ]);
    assert.equal(doc.same_item, undefined);
    const file = saved('latin.json');
    assert.deepEqual(file.by_variant, [
      {
        text: L.text,
        variant: L.text,
        count: 3,
        shares_word: true,
        places: L.places.text,
      },
      {
        text: L.text,
        variant: L.spelling,
        count: 1,
        shares_word: true,
        places: L.places.spelling,
      },
    ]);
    assert.equal((file.settings as Record<string, unknown>).same_item, false);
    const rtl = await ok(
      'labels',
      'hebrew.pdf',
      '--count',
      `${H.text}|${H.spelling}`,
    );
    assert.deepEqual(counts(rtl), [[H.text, 4]]);
    assert.deepEqual(variants(rtl), [
      [H.text, 3, 'yes'],
      [H.spelling, 1, 'yes'],
    ]);
  });

  it('counts an abbreviation or a name in another language together with --same-item', async () => {
    assert.match(
      await refused(
        'labels',
        'latin.pdf',
        '--count',
        `${L.text}|${L.abbreviation}`,
      ),
      /^'FG' shares no word with 'Floor Gully DN 50' \(3 places\) and has its own 2 places: /,
    );
    const doc = await ok(
      'labels',
      'latin.pdf',
      '--count',
      `${L.text}|${L.abbreviation}`,
      '--same-item',
      '--save',
      'same.json',
    );
    assert.deepEqual(counts(doc), [[L.text, 5]]);
    assert.deepEqual(variants(doc), [
      [L.text, 3, 'yes'],
      [L.abbreviation, 2, 'no'],
    ]);
    assert.equal(
      doc.same_item,
      `'${L.abbreviation}' (2 places) shares no word with '${L.text}': counted with it, as --same-item confirms`,
    );
    assert.equal(
      (saved('same.json').settings as Record<string, unknown>).same_item,
      true,
    );
    const rtl = await ok(
      'labels',
      'hebrew.pdf',
      '--count',
      `${H.text}|${H.abbreviation}|${H.english}`,
      '--same-item',
    );
    assert.deepEqual(counts(rtl), [[H.text, 6]]);
    assert.deepEqual(variants(rtl), [
      [H.text, 3, 'yes'],
      [H.abbreviation, 2, 'no'],
      [H.english, 1, 'no'],
    ]);
  });

  it('counts as before when the variant has no places on the sheet', async () => {
    const doc = await ok(
      'labels',
      'latin.pdf',
      '--count',
      `${L.text}|${L.absent}`,
    );
    assert.deepEqual(counts(doc), [[L.text, 3]]);
    assert.deepEqual(variants(doc), [
      [L.text, 3, 'yes'],
      [L.absent, 0, 'no'],
    ]);
    assert.equal(doc.same_item, undefined);
    // A sheet with no labels: every variant has no places, so nothing is refused.
    const bare = await ok(
      'labels',
      'bare.pdf',
      '--count',
      `${L.text}|${L.other}`,
    );
    assert.deepEqual(counts(bare), [[L.text, 0]]);
    assert.match(
      String(bare.not_found),
      /^Floor Gully DN 50: no label reads it/,
    );
  });

  it('keeps a single text without a by_variant list, and refuses --same-item without --count', async () => {
    const doc = await ok('labels', 'latin.pdf', '--count', L.other);
    assert.deepEqual(counts(doc), [[L.other, 2]]);
    assert.equal(doc.by_variant, undefined);
    assert.match(
      await refused('labels', 'latin.pdf', '--same-item'),
      /^--same-item confirms a --count variant as the same item/,
    );
  });
});
