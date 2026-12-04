// The one colour of a picture drawn as a legend sample: a pipe in one
// colour, shaded and outlined, has it; a logo, a grey picture or a white
// one with a speck of colour has none.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pixelColour } from '../../src/drawing/pictures.ts';

type Rgb = [number, number, number];

/** RGB pixels, `w` by `h`, each the colour `at` gives. */
function picture(w: number, h: number, at: (x: number, y: number) => Rgb) {
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) out.set(at(x, y), (y * w + x) * 3);
  return out;
}

describe('pixelColour', () => {
  it('reads a shaded pipe with a dark outline as its commonest colour', () => {
    const pipe = picture(60, 12, (x, y) => {
      if (x < 2 || y < 2 || x >= 58 || y >= 10) return [0x20, 0x20, 0x20];
      // Shades of one orange, lighter in the middle.
      if (y >= 4 && y <= 7) return [0xfd, 0x80, 0x02];
      return y < 4 ? [0xe7, 0x73, 0x02] : [0xcf, 0x68, 0x01];
    });
    assert.equal(pixelColour(pipe, 3), 0xfd8002);
  });

  it('reads RGBA pixels as well', () => {
    const rgb = picture(20, 4, () => [0x01, 0x7f, 0x7e]);
    const rgba = new Uint8Array(20 * 4 * 4);
    for (let i = 0; i < 80; i++)
      rgba.set([...rgb.subarray(i * 3, i * 3 + 3), 255], i * 4);
    assert.equal(pixelColour(rgba, 4), 0x017f7e);
  });

  it('gives no colour to a picture of many colours, grey or nearly white', () => {
    const hues: Rgb[] = [
      [255, 0, 0],
      [0, 160, 0],
      [0, 0, 255],
      [240, 200, 0],
    ];
    const logo = picture(40, 10, (x) => hues[Math.floor(x / 10)] as Rgb);
    assert.equal(pixelColour(logo, 3), null);
    const grey = picture(40, 10, (x) => [x * 6, x * 6, x * 6]);
    assert.equal(pixelColour(grey, 3), null);
    const speck = picture(40, 10, (x, y) =>
      x < 4 && y < 4 ? [255, 0, 0] : [255, 255, 255],
    );
    assert.equal(pixelColour(speck, 3), null);
  });
});
