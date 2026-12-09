import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { glyphNameText } from '../../src/pdf/glyph-names.ts';
import { readTrueType } from '../../src/pdf/truetype.ts';
import { trueTypeProgram } from '../fixtures/font-encoding.ts';

describe('glyph names', () => {
  it('reads list names, uniXXXX and uXXXX names', () => {
    assert.equal(glyphNameText('A'), 'A');
    assert.equal(glyphNameText('space'), ' ');
    assert.equal(glyphNameText('eacute'), 'é');
    assert.equal(glyphNameText('Euro'), '€');
    assert.equal(glyphNameText('alef'), 'א');
    assert.equal(glyphNameText('tavhebrew'), 'ת');
    assert.equal(glyphNameText('afii57664'), 'א');
    assert.equal(glyphNameText('afii57690'), 'ת');
    assert.equal(glyphNameText('uni05D0'), 'א');
    assert.equal(glyphNameText('uni05D005D1'), 'אב');
    assert.equal(glyphNameText('u1D400'), '\u{1d400}');
  });

  it('drops a suffix and joins ligature parts', () => {
    assert.equal(glyphNameText('a.sc'), 'a');
    assert.equal(glyphNameText('f_i'), 'fi');
    assert.equal(glyphNameText('uni05D0.alt'), 'א');
  });

  it('gives no text for a name off the list, a surrogate or lower-case hex', () => {
    assert.equal(glyphNameText('glyph12'), null);
    assert.equal(glyphNameText('g3'), null);
    assert.equal(glyphNameText('uniD800'), null);
    assert.equal(glyphNameText('uni05d0'), null);
    assert.equal(glyphNameText('.notdef'), null);
    assert.equal(glyphNameText('f_glyph12'), null);
  });
});

describe('embedded TrueType programs', () => {
  it('names each glyph from a format 4 Unicode map', () => {
    const font = readTrueType(
      trueTypeProgram({
        glyphs: 10,
        unicode: [
          [0x41, 3],
          [0x05d0, 4],
          [0x20, 1],
          [0xa0, 1],
        ],
      }),
    );
    assert.ok(font);
    assert.deepEqual(font.textOf(3), ['A']);
    assert.deepEqual(font.textOf(4), ['א']);
    assert.deepEqual(font.textOf(1).sort(), [' ', ' ']);
    assert.deepEqual(font.textOf(5), []);
    assert.deepEqual(font.textOf(0), []);
  });

  it('reads a format 12 map and leaves out glyphs past the font', () => {
    const font = readTrueType(
      trueTypeProgram({
        glyphs: 5,
        format12: true,
        unicode: [
          [0x1d400, 2],
          [0x42, 9],
        ],
      }),
    );
    assert.ok(font);
    assert.deepEqual(font.textOf(2), ['\u{1d400}']);
    assert.deepEqual(font.textOf(9), []);
  });

  it('names glyphs from post table names and finds a simple font glyph by its symbol map', () => {
    const font = readTrueType(
      trueTypeProgram({
        glyphs: 6,
        symbol: [
          [0x31, 2],
          [0x32, 3],
        ],
        names: { 2: 'alef', 3: 'uni05D1', 4: 'glyph4' },
      }),
    );
    assert.ok(font);
    assert.equal(font.simpleGlyph(0x31), 2);
    assert.equal(font.simpleGlyph(0x33), null);
    assert.deepEqual(font.textOf(2), ['א']);
    assert.deepEqual(font.textOf(3), ['ב']);
    assert.deepEqual(font.textOf(4), []);
  });

  it('gives nothing for data that is not a TrueType program', () => {
    assert.equal(readTrueType(Uint8Array.of(1, 2, 3)), null);
    assert.equal(readTrueType(new TextEncoder().encode('OTTO and more')), null);
  });
});
