// Whether a sheet writes a length its stated scale could be checked
// against, in the ways different offices write one: metric with and without
// units, feet and inches, Hebrew units; and the text that is not a length.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Label, Sheet } from '../../src/drawing/model.ts';
import { noWrittenLength, writesLength } from '../../src/drawing/scale.ts';

const label = (text: string, over: Partial<Label> = {}): Label => ({
  text,
  raw: text,
  source: 'text',
  layer: -1,
  x0: 0,
  y0: 0,
  x1: 10,
  y1: 4,
  vertical: false,
  ...over,
});

const sheet = (labels: Label[], over: Partial<Sheet> = {}): Sheet =>
  ({
    page: 1,
    pages: 1,
    width: 1200,
    height: 800,
    layers: [],
    strokes: [],
    fills: [],
    wallBands: [],
    labels,
    unreadableText: 0,
    images: 0,
    pictures: [],
    pictureShare: 0,
    skipped: [],
    ...over,
  }) as Sheet;

describe('a written length', () => {
  it('reads metric dimensions, bare or with a unit', () => {
    for (const text of [
      '3.20',
      '3,20',
      '3200',
      '45',
      '3.20 2.80',
      '3.2 m',
      '320 cm',
      '1200 mm',
      'L=12.5m',
      '12.5 m²',
      '14 sqm',
    ])
      assert.equal(writesLength(text), true, text);
  });

  it('reads feet and inches', () => {
    for (const text of [
      `12'-6"`,
      `12' 6 1/2"`,
      `12'`,
      '12 ft',
      `EL. 100'-0"`,
      '40 FEET',
    ])
      assert.equal(writesLength(text), true, text);
  });

  it('reads Hebrew units', () => {
    for (const text of [`3.20 מ'`, '320 ס"מ', '1200 מ"מ', '12.5 מ"ר'])
      assert.equal(writesLength(text), true, text);
  });

  it('takes no scale, slope, size, level, grid number or word for a length', () => {
    for (const text of [
      `Scale: 1/8" = 1'-0"`,
      `SCALE 1/4" = 1'-0"`,
      'SCALE 1:50',
      'קנ"מ 1:100',
      'FALL 1:80',
      '4"',
      '1 1/2" CW',
      'Ø110',
      'DN100',
      '+3.20',
      '1',
      'A',
      'RETURN',
      'Ground floor plan',
      'SLOPE 2%',
    ])
      assert.equal(writesLength(text), false, text);
  });
});

describe('a sheet with nothing to check its scale against', () => {
  it('is one whose every label was read and none writes a length', () => {
    assert.equal(
      noWrittenLength(
        sheet([label('Ground floor'), label('SCALE 1:100'), label('DRAIN')]),
        0.05,
      ),
      true,
    );
    assert.equal(
      noWrittenLength(sheet([label('SCALE 1:100'), label('4.50')]), 0.05),
      false,
    );
  });

  it('is never one whose text could not all be read, or that is partly a picture', () => {
    const plain = [label('Ground floor'), label('SCALE 1:100')];
    assert.equal(
      noWrittenLength(sheet(plain, { unreadableText: 3 }), 0.05),
      false,
    );
    assert.equal(
      noWrittenLength(
        sheet([...plain, label('D?A?N', { unreliable: true })]),
        0.05,
      ),
      false,
    );
    assert.equal(
      noWrittenLength(sheet(plain, { pictureShare: 0.2 }), 0.05),
      false,
    );
  });
});
