// When a `labels --count` variant reads as another spelling of its text:
// equal with case and marks left out, or sharing a word (a word one letter
// off, from four letters, being the same word). An abbreviation, a name in
// another language or a different code shares none. Invented texts, Latin
// and Hebrew.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { countWords, sharesWord } from '../../src/commands/labels.ts';

describe('countWords', () => {
  it('splits at spaces and slashes, leaves marks out, keeps words with a letter', () => {
    assert.deepEqual(countWords('Floor Gully DN 50'), ['floor', 'gully', 'dn']);
    assert.deepEqual(countWords('F.D.'), ['fd']);
    assert.deepEqual(countWords('UP/DN'), ['up', 'dn']);
    assert.deepEqual(countWords('Q=7.1'), ['q71']);
    // A letter alone is a code and a number alone a size: neither is a word.
    assert.deepEqual(countWords('A 110'), []);
  });

  it('folds as --count does: quote marks and final letter forms', () => {
    // An invented Hebrew word with gershayim, and with its final mem as plain mem.
    assert.deepEqual(countWords('\u05d0"\u05de'), countWords('\u05d0\u05de'));
    assert.deepEqual(
      countWords('\u05de\u05d9\u05dd'),
      countWords('\u05de\u05d9\u05de'),
    );
  });
});

describe('sharesWord', () => {
  it('takes a spelling equal with case, spaces and marks left out', () => {
    assert.equal(sharesWord('FD', 'F.D.'), true);
    assert.equal(sharesWord('R1', 'R-1'), true);
    assert.equal(sharesWord('C', 'c'), true);
    assert.equal(sharesWord('XB 3', 'XB3'), true);
  });

  it('takes a variant sharing a word, or a word one letter off', () => {
    assert.equal(sharesWord('Floor Gully DN 50', 'Floor Gully 50'), true);
    assert.equal(sharesWord('UP', 'UP/DN'), true);
    assert.equal(sharesWord('Cleanout', 'Cleanot'), true);
    // Socket, written with a preposition on its second word.
    assert.equal(
      sharesWord(
        '\u05e9\u05e7\u05e2 \u05d7\u05e9\u05de\u05dc',
        '\u05e9\u05e7\u05e2 \u05dc\u05d7\u05e9\u05de\u05dc',
      ),
      true,
    );
  });

  it('refuses a different code, an abbreviation or another language', () => {
    assert.equal(sharesWord('Floor Gully DN 50', 'TG4'), false);
    assert.equal(sharesWord('Floor Gully DN 50', 'FG'), false);
    assert.equal(sharesWord('XB3', 'XB4'), false);
    assert.equal(sharesWord('Q=7.1', 'Q=3.3'), false);
    assert.equal(sharesWord('UP', 'DN'), false);
    // A shared size is no shared word.
    assert.equal(sharesWord('Gully 50', 'Vent 50'), false);
    assert.equal(
      sharesWord('\u05e9\u05e7\u05e2 \u05d7\u05e9\u05de\u05dc', 'Socket'),
      false,
    );
    assert.equal(
      sharesWord(
        '\u05e9\u05e7\u05e2 \u05d7\u05e9\u05de\u05dc',
        '\u05e9.\u05d7.',
      ),
      false,
    );
  });
});
