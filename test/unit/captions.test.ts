// Legend captions as names: a caption may carry invisible format characters
// (a soft hyphen, a direction mark, a zero-width space) that a CAD export
// writes into its text. The names taken from it leave them out.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  captionName,
  legendSystems,
  swatchNames,
} from '../../src/commands/common.ts';
import type { LegendEntry } from '../../src/drawing/legend.ts';

const SOFT_HYPHEN = '­';
const RLM = '‏';
const ZWSP = '​';
const BOM = '﻿';

/** A swatch legend row; the place does not matter here. */
const swatch = (text: string, color: number): LegendEntry => ({
  text,
  layer: -1,
  color,
  x: 0,
  y: 0,
  x0: 0,
  y0: 0,
  x1: 0,
  y1: 0,
  swatch: true,
});

describe('captionName', () => {
  it('takes out format characters and turns control characters into spaces', () => {
    assert.equal(captionName(`Rain${SOFT_HYPHEN}water`), 'Rainwater');
    assert.equal(captionName(`${RLM}Soil stack${RLM}`), 'Soil stack');
    assert.equal(captionName(`Con${ZWSP}den${ZWSP}sate`), 'Condensate');
    assert.equal(captionName(`${BOM}Vent`), 'Vent');
    assert.equal(captionName('Hot\twater\n'), 'Hot water');
    assert.equal(captionName(`${SOFT_HYPHEN}${ZWSP}`), '');
  });

  it('keeps ordinary text, Hebrew included, as it is', () => {
    assert.equal(captionName('Cold water = CW'), 'Cold water = CW');
    assert.equal(captionName('מים קרים'), 'מים קרים');
    assert.equal(captionName('  Gas  '), 'Gas');
  });
});

describe('legend swatch names', () => {
  it('names each colour without the format characters of its caption', () => {
    const names = swatchNames([
      swatch(`Rain${SOFT_HYPHEN}water`, 0x0040d9),
      swatch(`${RLM}Soil stack`, 0xd91a1a),
      swatch(`Con${ZWSP}densate`, 0x008c33),
    ]);
    assert.deepEqual(
      [...names.values()],
      ['Rainwater', 'Soil stack', 'Condensate'],
    );
  });

  it('reads a code beside a swatch through a direction mark', () => {
    const names = swatchNames([
      swatch('Cold water', 0x0040d9),
      swatch(`${RLM}CW`, 0x0040d9),
      swatch('Hot water', 0xd91a1a),
      swatch('Drain', 0x008c33),
    ]);
    assert.equal(names.get(0x0040d9), 'CW');
  });

  it('keeps a word whole across a soft hyphen', () => {
    const systems = legendSystems([
      swatch(`Rain${SOFT_HYPHEN}water`, 0x0040d9),
      swatch('Soil stack', 0xd91a1a),
      swatch('Condensate', 0x008c33),
    ]);
    assert.deepEqual(systems.find((s) => s.name === 'Rainwater')?.words, [
      'rainwater',
    ]);
  });
});
