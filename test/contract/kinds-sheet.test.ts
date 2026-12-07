// `symbols --kinds-out`: one picture of the sheet's key and of a place of
// each kind, so an agent names every kind from one look.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { KINDS, kindsDrawing } from '../fixtures/kinds.ts';
import {
  body,
  pixel,
  type Ran,
  rowsOf,
  runBinary,
  tempDir,
} from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  assert.equal(r.stderr, '', args.join(' '));
  return body(r.stdout);
};
const size = (png: Buffer): [number, number] => [
  png.readUInt32BE(16),
  png.readUInt32BE(20),
];
const near = (
  [r, g, b]: [number, number, number],
  [er, eg, eb]: [number, number, number],
  what: string,
) =>
  assert.ok(
    Math.abs(r - er) < 40 && Math.abs(g - eg) < 40 && Math.abs(b - eb) < 40,
    `${what}: ${r},${g},${b}`,
  );
const RED: [number, number, number] = [255, 0, 0];
const GREY: [number, number, number] = [128, 128, 128];
const WHITE: [number, number, number] = [255, 255, 255];

/** The key, 300 x 100 points, is drawn 960 px wide: 3.2 px a point. */
const KEY_SCALE = 3.2;
const KEY_HEIGHT = 320;
/** Below the key: 8 px, then rows of tiles 240 px square with 48 px of caption. */
const TILES_TOP = KEY_HEIGHT + 8;
const TILE_ROW = 288;
/** Four tiles a row: C1 and C2 (the heads), then S1 to S4; S3 is the valve. */
const ROWS = 2;
const VALVE_COLUMN = 0;
const VALVE_ROW = 1;
const GREEN: [number, number, number] = [0, 170, 0];

before(() => {
  dir = realpathSync(tempDir());
  writeFileSync(join(dir, 'kinds.pdf'), kindsDrawing());
});

describe('symbols --kinds-out', () => {
  it('draws the key, then a tile of each kind, and says so in the head', async () => {
    const doc = await ok(
      'symbols',
      'kinds.pdf',
      '--by',
      'style',
      '--kinds-out',
      'kinds.png',
      '--key',
      KINDS.key,
    );
    const line = String(doc.kinds_sheet);
    assert.ok(line.startsWith(join(dir, 'kinds.png')), line);
    assert.match(
      line,
      /the key with its captions, then one place of each of 6 kinds, each tile a C \(combined\) or an S \(symbols\) row by its place in the list, with its count/,
    );
    assert.match(line, /crop only a kind it leaves unclear/);
    // The rows are as without the picture.
    const plain = await ok('symbols', 'kinds.pdf', '--by', 'style');
    assert.deepEqual(rowsOf(doc, 'symbols'), rowsOf(plain, 'symbols'));
    assert.equal(plain.kinds_sheet, undefined);
    const png = readFileSync(join(dir, 'kinds.png'));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    // The key is 960 x 320 px; two rows of tiles go under it.
    assert.deepEqual(size(png), [960, TILES_TOP + ROWS * TILE_ROW]);
    assert.equal(rowsOf(doc, 'combined').length, 2);
    // C1, a ring round a disc: the disc in the middle of the first tile.
    near(pixel(png, 120, TILES_TOP + 116), RED, 'C1');
    // C2, rays round a disc: a ray 5 points right of the middle, at 232 px
    // across three times its 3.5 mm.
    const c2 = 232 / ((3 * 3.5 * 72) / 25.4);
    near(pixel(png, 360 + Math.round(5 * c2), TILES_TOP + 116), GREEN, 'C2');
    // The key's first sample, a red disc at 60,55, is drawn in the key.
    near(
      pixel(png, (60 - 30) * KEY_SCALE, (55 - 30) * KEY_SCALE),
      RED,
      'the key sample',
    );
    // A key caption is drawn: some dark ink in its row.
    let ink = 0;
    for (let x = 200; x < 360; x++)
      if (pixel(png, x, (55 - 30) * KEY_SCALE)[0] < 128) ink++;
    assert.ok(ink > 5, 'a key caption');
  });

  it('shows a place on the plan, not the key sample, when the key is given', async () => {
    // S3 is the valve: the fifth tile, 232 px across 28 points round its
    // place. The plan's valves have a pipe 8 points under them; the key's
    // sample has none.
    const pipeY = (top: number) =>
      Math.round(
        top + VALVE_ROW * TILE_ROW + 116 + (KINDS.pipeBelow * 232) / 28,
      );
    const pipeX = VALVE_COLUMN * 240 + 80;
    await ok(
      'symbols',
      'kinds.pdf',
      '--by',
      'style',
      '--kinds-out',
      'plan.png',
      '--key',
      KINDS.key,
    );
    const withKey = readFileSync(join(dir, 'plan.png'));
    near(pixel(withKey, pipeX, pipeY(TILES_TOP)), GREY, 'the pipe on the plan');
    // Without --key the first place is the key's sample.
    const doc = await ok(
      'symbols',
      'kinds.pdf',
      '--by',
      'style',
      '--kinds-out',
      'alone.png',
    );
    assert.match(
      String(doc.kinds_sheet),
      /: one place of each of 6 kinds.*Name each kind from the sheet's key and this one picture/,
    );
    const alone = readFileSync(join(dir, 'alone.png'));
    assert.deepEqual(size(alone), [960, ROWS * TILE_ROW]);
    near(pixel(alone, pipeX, pipeY(0)), WHITE, 'no pipe by the key sample');
  });

  it('writes nothing when there is no kind to draw and no key', async () => {
    const doc = await ok(
      'symbols',
      'kinds.pdf',
      '--by',
      'style',
      '--region',
      '700,500,800,580',
      '--kinds-out',
      'empty.png',
    );
    assert.match(String(doc.kinds_sheet), /^nothing written: no kind/);
    assert.equal(existsSync(join(dir, 'empty.png')), false);
  });

  it('replaces a file already there, as --save does, and refuses a bad flag', async () => {
    writeFileSync(join(dir, 'taken.png'), 'x');
    const args = ['symbols', 'kinds.pdf', '--by', 'style', '--kinds-out'];
    await ok(...args, 'taken.png');
    const png = readFileSync(join(dir, 'taken.png'));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    for (const bad of [
      [...args, 'kinds.jpg'],
      [...args, 'k.png', '--key', '1,2,3'],
      [...args, 'k.png', '--key', '0,0,0,10'],
    ]) {
      const r = await run(...bad);
      assert.equal(r.code, 2, bad.join(' '));
      assert.equal(body(r.stdout).code, 'usage');
    }
    // --key alone lists the key's samples, each with the number placed.
    const keyed = await ok(
      'symbols',
      'kinds.pdf',
      '--by',
      'style',
      '--key',
      KINDS.key,
    );
    assert.match(
      String(keyed.key_placed),
      /^PENDENT HEAD \(filled circle [^)]+\): placed: \d+; SIDEWALL HEAD \(.+\): placed: \d+; VALVE \(square [^)]+\): placed: 8$/,
    );
    assert.equal(keyed.kinds_sheet, undefined);
  });
});
