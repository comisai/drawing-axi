// What `labels --count` and `--match` fold: only what never changes a word,
// in any script (NFKC and case, final letter forms, quote marks, spaces).
// A digit or a different last letter is another spelling: listed as near,
// never counted, since R1 and R2 are different items.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { foldText, oneEdit, speller } from '../../src/commands/labels.ts';

/** An invented two-word station name, first word ending in tav. */
const TAV = '\u05e2\u05de\u05d3\u05ea \u05e9\u05d8\u05d9\u05e4\u05d4';
/** The same name, first word ending in he. */
const HE = '\u05e2\u05de\u05d3\u05d4 \u05e9\u05d8\u05d9\u05e4\u05d4';

describe('foldText', () => {
  it('folds case, NFKC and quote marks', () => {
    assert.equal(foldText('\uff26\uff24'), 'fd');
    assert.equal(foldText("Station '3'"), 'station 3');
    assert.equal(foldText('Station \u05f43\u05f4'), 'station 3');
    assert.equal(foldText('F.D.'), 'F.D.');
  });

  it('reads a final letter form as its letter, in Hebrew and Greek', () => {
    // Water, written with a final mem, and with the plain mem.
    assert.equal(
      foldText('\u05de\u05d9\u05dd'),
      foldText('\u05de\u05d9\u05de'),
    );
    assert.equal(foldText('\u039f\u0394\u039f\u03a3'), 'οδοσ');
  });

  it('never folds a digit, a joined number or a different last letter', () => {
    assert.notEqual(foldText('R1'), foldText('R2'));
    assert.notEqual(foldText('Station 3'), foldText("Station3''"));
    assert.notEqual(foldText(TAV), foldText(HE));
  });
});

describe('oneEdit', () => {
  it('finds one insertion, deletion or change, and no more', () => {
    assert.equal(oneEdit('station', 'staton'), true);
    assert.equal(oneEdit('station', 'stations'), true);
    assert.equal(oneEdit('station', 'stotion'), true);
    assert.equal(oneEdit('station', 'stotoin'), false);
  });
});

describe('case', () => {
  it('folds case in a word and keeps it in a one-letter code', () => {
    assert.equal(foldText('Hose STATION'), foldText('hose station'));
    assert.notEqual(foldText('C'), foldText('c'));
    assert.notEqual(foldText('C1'), foldText('c1'));
  });

  it('lists a one-letter code in another case as near, not counted', () => {
    const s = speller([['C']], true);
    assert.equal(s.owns('c'), undefined);
    assert.equal(s.near('c'), 0);
    assert.equal(speller([['C|c'.split('|')].flat()], true).owns('c'), 0);
  });
});

describe('speller', () => {
  it('counts only folded equals, and lists a numbered or one-letter spelling as near', () => {
    const s = speller([[TAV]], true);
    assert.equal(s.owns(`${TAV}\u05f4`), 0);
    // The other last letter with a quoted number: near, not counted.
    assert.equal(s.owns(`${HE}4''`), undefined);
    assert.equal(s.near(`${HE}4''`), 0);
  });

  it('lists a text equal once digits are dropped, however short', () => {
    const s = speller([['R1']], true);
    assert.equal(s.owns('R2'), undefined);
    assert.equal(s.near('R2'), 0);
    assert.equal(s.near('S2'), undefined);
  });

  it('lists one edit away only from four letters', () => {
    assert.equal(speller([['Hose Station']], true).near('Hose Staton 3'), 0);
    assert.equal(speller([['FD']], true).near('FE'), undefined);
  });

  it('compares as written with --exact', () => {
    const s = speller([['Hose Station 3']], false);
    assert.equal(s.owns('Hose Station 3'), 0);
    assert.equal(s.owns('hose station 3'), undefined);
  });
});
