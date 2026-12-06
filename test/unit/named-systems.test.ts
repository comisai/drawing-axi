// The parts of `summary --system` and `--legend-from` that need no sheet:
// when two selectors take one line, and how the flag names a page.

import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { LayerPick } from '../../src/commands/common.ts';
import { legendFromFlag, picksOverlap } from '../../src/commands/systems.ts';

const pick = (over: Partial<LayerPick>): LayerPick => ({
  layer: 0,
  name: 'P',
  color: null,
  width: null,
  dash: null,
  ...over,
});

describe('picksOverlap', () => {
  it('a whole layer takes every colour and style on it', () => {
    assert.ok(picksOverlap(pick({}), pick({ color: 0xff0000, dash: '6-3' })));
  });

  it('other layers, colours, widths or dashes take other lines', () => {
    assert.ok(!picksOverlap(pick({ layer: 1 }), pick({})));
    assert.ok(!picksOverlap(pick({ color: 1 }), pick({ color: 2 })));
    assert.ok(!picksOverlap(pick({ width: 35 }), pick({ width: 70 })));
    assert.ok(!picksOverlap(pick({ dash: '' }), pick({ dash: '6-3' })));
  });

  it('dashed takes any dash, not a solid line or a band', () => {
    assert.ok(picksOverlap(pick({ dash: 'dashed' }), pick({ dash: '6-3' })));
    assert.ok(!picksOverlap(pick({ dash: 'dashed' }), pick({ dash: '' })));
    assert.ok(!picksOverlap(pick({ dash: 'band' }), pick({ dash: 'dashed' })));
  });
});

describe('legendFromFlag', () => {
  const dir = mkdtempSync(join(tmpdir(), 'drawing-axi-legend-from-'));
  const io = { cwd: dir } as never;
  const flag = (value: string) =>
    legendFromFlag({
      values: { 'legend-from': value },
      positionals: [],
      tokens: [],
      io,
    });

  it('reads page 1 unless a page follows the last colon', () => {
    assert.deepEqual(flag('key.pdf'), { file: 'key.pdf', page: 1 });
    assert.deepEqual(flag('key.pdf:3'), { file: 'key.pdf', page: 3 });
  });

  it('keeps a colon that is part of a file name', () => {
    writeFileSync(join(dir, 'set:2'), 'x');
    assert.deepEqual(flag('set:2'), { file: 'set:2', page: 1 });
  });
});
