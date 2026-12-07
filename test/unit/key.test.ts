// The symbol-key rules on made-up samples: a caption on either side, a
// column of captioned samples of several kinds, a series of one kind that is
// no key, and a placed kind matched to its sample by style, then by layer
// and colour, never by another colour.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  captionBeside,
  KEY_ROWS,
  keyColumns,
  likeSample,
  placedText,
  sampleOf,
  styleFamily,
} from '../../src/drawing/key.ts';
import type { Label } from '../../src/drawing/model.ts';

/** A label 4 points high from x0 to x1, its middle at y. */
const label = (text: string, x0: number, x1: number, y: number): Label => ({
  text,
  raw: text,
  source: 'text',
  layer: 0,
  x0,
  y0: y - 2,
  x1,
  y1: y + 2,
  vertical: false,
});

describe('captionBeside', () => {
  const labels = [
    label('Gate valve', 120, 160, 100),
    label('בקר זרימה', 20, 80, 200),
    label('V2', 120, 130, 300),
  ];
  it('takes the word on the right of a sample, on its line', () => {
    assert.equal(captionBeside(labels, 110, 100, 10)?.label.text, 'Gate valve');
    assert.equal(captionBeside(labels, 110, 120, 10), null);
  });
  it('takes the word on the left only when asked, as a right-to-left key writes it', () => {
    assert.equal(captionBeside(labels, 95, 200, 10), null);
    assert.deepEqual(
      [
        captionBeside(labels, 95, 200, 10, true)?.label.text,
        captionBeside(labels, 95, 200, 10, true)?.side,
      ],
      ['בקר זרימה', 'left'],
    );
  });
  it('takes no word of fewer than 3 letters', () => {
    assert.equal(captionBeside(labels, 110, 300, 10, true), null);
  });
});

describe('keyColumns', () => {
  const item = (x: number, y: number, kind: string) => ({
    x,
    y,
    sizePt: 10,
    kind,
  });
  it('finds a column of captioned samples of several kinds', () => {
    const cols = keyColumns([
      item(50, 100, 'disc'),
      item(51, 120, 'ring'),
      item(49, 150, 'square'),
      item(300, 100, 'disc'),
    ]);
    assert.deepEqual(cols, [[0, 1, 2]]);
  });
  it('takes no column of one kind, nor one too short or broken by a gap', () => {
    assert.deepEqual(
      keyColumns([
        item(50, 100, 'disc'),
        item(50, 120, 'disc'),
        item(50, 140, 'disc'),
      ]),
      [],
    );
    assert.deepEqual(
      keyColumns([item(50, 100, 'disc'), item(50, 120, 'ring')]),
      [],
    );
    assert.equal(KEY_ROWS, 3);
    assert.deepEqual(
      keyColumns([
        item(50, 100, 'disc'),
        item(50, 120, 'ring'),
        item(50, 400, 'square'),
      ]),
      [],
    );
  });
});

describe('sampleOf', () => {
  const samples = [
    {
      shape: 'filled circle',
      style: 'KEY@#000000 w0.50 solid',
      size: 4,
      rank: 2,
    },
    { shape: 'circle', style: 'KEY@#000000 w0.50 solid', size: 4, rank: 2 },
    { shape: 'circle', style: 'KEY@#000000 w0.50 solid', size: 4, rank: 1 },
    { shape: 'square', style: 'KEY@#ff0000 w0.50 solid', size: 4, rank: 1 },
  ];
  it('names a layer and colour without the width', () => {
    assert.equal(styleFamily('KEY@#000000 w0.50 solid'), 'key@#000000');
    assert.equal(styleFamily('(no layer)@#00FF00'), '(no layer)@#00ff00');
  });
  it('matches a kind drawn with another pen by layer and colour, the plainer sample first', () => {
    const ring = sampleOf(
      { shape: 'circle', style: 'KEY@#000000 w0.25 solid', size: 4.5 },
      samples,
    );
    assert.equal(ring, samples[2]);
    const disc = sampleOf(
      { shape: 'filled circle', style: 'KEY@#000000', size: 3.5 },
      samples,
    );
    assert.equal(disc, samples[0]);
  });
  it('matches no kind of another colour or size, and names one of another colour', () => {
    const red = { shape: 'circle', style: 'KEY@#ff0000 w0.25 solid', size: 4 };
    assert.equal(sampleOf(red, samples), null);
    assert.equal(likeSample(red, samples[1] as (typeof samples)[number]), true);
    assert.equal(
      sampleOf(
        { shape: 'circle', style: 'KEY@#000000 w0.25 solid', size: 8 },
        samples,
      ),
      null,
    );
  });
  it('says 0 as searched, and names what else has the shape', () => {
    assert.equal(
      placedText({ name: 'Valve box', placed: 0, others: 2, othersAt: '5,6' }),
      'Valve box: placed: 0, searched in the drawing area; 2 of its shape and size in another layer or colour, first at 5,6: look before counting them as this',
    );
    assert.equal(
      placedText({ name: 'Head', placed: 3, others: 0, othersAt: null }),
      'Head: placed: 3',
    );
  });
});
