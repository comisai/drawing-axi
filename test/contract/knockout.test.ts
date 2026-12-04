// Walls drawn as knock-outs (test/fixtures/knockout.ts): a grey shape with a
// white one drawn over its inside. `area` measures the room to the grey
// shape's edge and the white one's, `render` draws both fills, and `info`,
// `layers --by fill` and `symbols` say the fills are walls.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  chamberSheet,
  KNOCKOUT,
  knockoutSheet,
  lShapedSheet,
  pairSheet,
  ringSheet,
  SHAPES,
  tintedSheet,
} from '../fixtures/knockout.ts';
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
/** Within the precision `area` states, or `within` when given. */
const near = (
  doc: Record<string, unknown>,
  actual: unknown,
  expected: number,
  within?: number,
) => {
  const stated = Number(/±([\d.]+)/.exec(String(doc.precision))?.[1]);
  const slack = within ?? stated;
  assert.ok(slack > 0, String(doc.precision));
  assert.ok(
    typeof actual === 'number' && Math.abs(actual - expected) <= slack,
    `${String(actual)} is not within ${slack} of ${expected}`,
  );
};

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'rooms.pdf'), knockoutSheet());
  writeFileSync(join(dir, 'white-first.pdf'), knockoutSheet(true));
  writeFileSync(join(dir, 'l.pdf'), lShapedSheet());
  writeFileSync(join(dir, 'even-odd.pdf'), ringSheet('even-odd'));
  writeFileSync(join(dir, 'non-zero.pdf'), ringSheet('non-zero'));
  writeFileSync(join(dir, 'pair.pdf'), pairSheet());
  writeFileSync(join(dir, 'tinted.pdf'), tintedSheet());
  writeFileSync(join(dir, 'chambers.pdf'), chamberSheet());
});

describe('area on knock-out walls', () => {
  for (const [name, room] of [
    ['A', KNOCKOUT.a],
    ['B', KNOCKOUT.b],
  ] as const)
    it(`measures room ${name} to the outer face, and inside the walls`, async () => {
      const doc = await ok('area', 'rooms.pdf', '--region', room.region);
      near(doc, doc.gross_m2, room.gross);
      assert.match(String(doc.outline), /knock-out wall/);
      assert.match(
        String(doc.outline),
        /a filled shape with a pale one drawn over its inside/,
      );
      assert.match(String(doc.walls), /^knock-out walls .* 200 mm thick/);
      const spaces = rowsOf(doc, 'spaces');
      assert.equal(spaces.length, 1);
      assert.equal(spaces[0]?.room, `Room ${name}`);
      near(doc, spaces[0]?.area_m2, room.inside);
      near(doc, spaces[0]?.centre_m2, room.centre);
      assert.deepEqual(rowsOf(doc, 'candidates')[0]?.layer, KNOCKOUT.style);
    });

  it('measures the larger room without --region, and names the style', async () => {
    const doc = await ok('area', 'rooms.pdf');
    near(doc, doc.gross_m2, KNOCKOUT.a.gross);
    assert.match(
      (doc.left_out as string[]).join('\n'),
      /1 other closed shape of these lines, 2\d\d(\.\d)? m²/,
    );
  });

  it('takes the knock-out style, and a layer, with --layer', async () => {
    for (const layer of [KNOCKOUT.style, '(no layer)@#999999', '(no layer)']) {
      const doc = await ok(
        'area',
        'rooms.pdf',
        '--layer',
        layer,
        '--region',
        KNOCKOUT.b.region,
      );
      near(doc, doc.gross_m2, KNOCKOUT.b.gross);
      assert.equal(doc.candidates, undefined, layer);
    }
    // A wall-band selector names no knock-out.
    const doc = await ok(
      'area',
      'rooms.pdf',
      '--layer',
      '(no layer)@#999999 wall',
      '--region',
      KNOCKOUT.b.region,
    );
    assert.match(String(doc.summary), /^0 m²/);
  });

  it('closes no outline when the white shape is drawn first', async () => {
    const doc = await ok(
      'area',
      'white-first.pdf',
      '--region',
      KNOCKOUT.a.region,
    );
    assert.match(String(doc.summary), /closes a floor outline here/);
    assert.equal(doc.gross_m2, undefined);
  });

  it('measures an L-shaped room by its outline, not its box', async () => {
    const doc = await ok('area', 'l.pdf');
    near(doc, doc.gross_m2, SHAPES.l.gross);
    assert.ok(Number(doc.gross_m2) < SHAPES.l.box - 20);
    near(doc, rowsOf(doc, 'spaces')[0]?.area_m2, SHAPES.l.inside);
  });

  for (const rule of ['even-odd', 'non-zero'])
    it(`reads a ring drawn as one path with a ${rule} hole`, async () => {
      const doc = await ok('area', `${rule}.pdf`);
      near(doc, doc.gross_m2, SHAPES.ring.gross);
      near(doc, rowsOf(doc, 'spaces')[0]?.area_m2, SHAPES.ring.inside);
    });

  it('reads two rooms knocked out of one shape, and the wall between them', async () => {
    const doc = await ok('area', 'pair.pdf');
    near(doc, doc.gross_m2, SHAPES.pair.gross);
    const spaces = rowsOf(doc, 'spaces');
    assert.deepEqual(
      spaces.map((s) => s.room),
      ['WEST', 'EAST'],
    );
    for (const s of spaces) near(doc, s.area_m2, SHAPES.pair.room);
  });

  it('measures a room over a pale tint by its lines; the tint is no wall', async () => {
    const doc = await ok('area', 'tinted.pdf');
    near(doc, doc.gross_m2, SHAPES.tinted.gross);
    assert.match(String(doc.outline), /solid line style/);
    assert.equal(doc.walls, undefined);
    assert.ok(
      !rowsOf(doc, 'candidates').some((c) => /knock-out/.test(String(c.layer))),
    );
  });

  it('draws the fills under the outline with --out', async () => {
    await ok(
      'area',
      'rooms.pdf',
      '--region',
      KNOCKOUT.a.region,
      '--out',
      'area.svg',
    );
    const svg = readFileSync(join(dir, 'area.svg'), 'utf8');
    const grey = svg.indexOf('fill="#999999"');
    const white = svg.indexOf('fill="#ffffff" d=');
    const outline = svg.indexOf('stroke="#e00000"');
    assert.ok(grey > 0 && white > grey && outline > white, svg.slice(0, 600));
  });
});

describe('the other commands on knock-out walls', () => {
  it('render draws the grey ring and the white room inside it', async () => {
    // Two pixels a point, from the region's corner.
    const args = ['--region', '0,200,440,440', '--zoom', '2'];
    const doc = await ok('render', 'rooms.pdf', ...args, '--out', 'room.png');
    assert.match(String(doc.fills), /^\d+ drawn under the lines/);
    const png = readFileSync(join(dir, 'room.png'));
    const at = (p: { x: number; y: number }) =>
      pixel(png, Math.round(p.x * 2), Math.round((p.y - 200) * 2));
    assert.deepEqual(at(KNOCKOUT.wall), [0x99, 0x99, 0x99]);
    assert.deepEqual(at(KNOCKOUT.inside), [255, 255, 255]);
    // Drawn the other way round, the grey covers the white.
    await ok('render', 'white-first.pdf', ...args, '--out', 'first.png');
    const first = readFileSync(join(dir, 'first.png'));
    assert.deepEqual(
      pixel(
        first,
        Math.round(KNOCKOUT.inside.x * 2),
        Math.round((KNOCKOUT.inside.y - 200) * 2),
      ),
      [0x99, 0x99, 0x99],
    );
  });

  it('render keeps a hole open, and draws the pale shapes over a chosen layer', async () => {
    await ok('render', 'even-odd.pdf', '--out', 'ring.svg');
    assert.match(
      readFileSync(join(dir, 'ring.svg'), 'utf8'),
      /<path fill="#999999" fill-rule="evenodd" d="M[^"]*ZM[^"]*Z"\/>/,
    );
    await ok(
      'render',
      'rooms.pdf',
      '--layer',
      KNOCKOUT.style,
      '--out',
      'chosen.svg',
    );
    const svg = readFileSync(join(dir, 'chosen.svg'), 'utf8');
    assert.equal(svg.match(/fill="#999999"/g)?.length, 2);
    assert.equal(svg.match(/fill="#ffffff" d=/g)?.length, 2);
  });

  it('info counts the fills read as knock-out walls', async () => {
    const doc = await ok('info', 'rooms.pdf');
    assert.equal(
      doc.geometry,
      '0 strokes, 4 fills (4 read as knock-out walls), 0 images',
    );
    assert.match(
      (doc.notes as string[]).join('\n'),
      /2 knock-out walls, read from 4 fills.*--layer '\(no layer\)@#999999 knock-out'/,
    );
    const plain = await ok('info', 'tinted.pdf');
    assert.doesNotMatch(String(plain.geometry), /knock-out/);
  });

  it('layers --by fill says the fills are walls, not pipes', async () => {
    const doc = await ok(
      'layers',
      'rooms.pdf',
      '--by',
      'fill',
      '--save',
      'fill.json',
    );
    assert.match(
      String(doc.summary),
      /^0 pipes drawn as filled bands: every pipe here is a line$/,
    );
    assert.match(String(doc.walls), /^2 knock-out walls, read from 4 fills/);
    const saved = JSON.parse(readFileSync(join(dir, 'fill.json'), 'utf8'));
    assert.deepEqual(saved.knockout_walls, [
      { style: KNOCKOUT.style, walls: 2, fills: 4, thickness_mm: 200 },
    ]);
    assert.deepEqual(saved.layers, []);
  });

  it('symbols leaves the walls out, and says so', async () => {
    const doc = await ok('symbols', 'rooms.pdf', '--by', 'style');
    assert.deepEqual(doc.symbols, []);
    assert.match(String(doc.walls), /^2 knock-out walls/);
  });
});

describe('shapes that only look like knock-out walls', () => {
  it('counts chambers and symbols as symbols, not walls', async () => {
    const info = await ok('info', 'chambers.pdf');
    assert.doesNotMatch(String(info.geometry), /knock-out/);
    const symbols = await ok('symbols', 'chambers.pdf', '--by', 'style');
    assert.equal(symbols.walls, undefined);
    assert.ok(rowsOf(symbols, 'symbols').length > 0);
    const layers = await ok('layers', 'chambers.pdf', '--by', 'fill');
    assert.equal(layers.walls, undefined);
  });

  it('reads no knock-out wall on a sheet with no scale', async () => {
    writeFileSync(join(dir, 'unscaled.pdf'), knockoutSheet(false, false));
    const info = await ok('info', 'unscaled.pdf');
    assert.doesNotMatch(String(info.geometry), /knock-out/);
  });
});
