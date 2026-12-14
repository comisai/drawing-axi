// A sheet whose pipes are thin filled bands, not lines. Each band is read as
// a line along its middle, as wide as the band and marked `band`, so layers,
// runs, measure and legend see the pipes; grey bands (walls, a scale bar)
// stay out.

import assert from 'node:assert/strict';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  BANDS,
  bandDrawing,
  bandLegend,
  MAINS,
  mainsDrawing,
  STUBS,
  SWATCH,
  stubDrawing,
  swatchDrawing,
} from '../fixtures/sample.ts';
import {
  body,
  fixtureFolder,
  type Ran,
  rowsOf,
  runBinary,
} from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  assert.equal(r.stderr, '', args.join(' '));
  return body(r.stdout);
};
const near = (actual: unknown, expected: number, what: string) =>
  assert.ok(
    Math.abs(Number(actual) - expected) < 0.5,
    `${what}: ${actual}, expected ${expected}`,
  );

before(() => {
  dir = realpathSync(fixtureFolder());
  writeFileSync(join(dir, 'bands.pdf'), bandDrawing());
  writeFileSync(join(dir, 'band-legend.pdf'), bandLegend());
  writeFileSync(join(dir, 'swatch.pdf'), swatchDrawing());
  writeFileSync(join(dir, 'stubs.pdf'), stubDrawing());
  writeFileSync(join(dir, 'mains.pdf'), mainsDrawing());
});

describe('pipes drawn as filled bands', () => {
  it('lists each colour of band pipe as a layer row', async () => {
    const doc = await ok('layers', 'bands.pdf', '--split');
    const rows = rowsOf(doc, 'layers');
    const sewer = rows.find((r) => r.color === BANDS.sewer.color);
    const water = rows.find((r) => r.color === BANDS.water.color);
    assert.ok(sewer && water, JSON.stringify(rows));
    near(sewer.run_m, BANDS.sewer.metres, 'sewer');
    near(water.run_m, BANDS.water.metres, 'water');
  });

  it('names band pipes by their width and the word band', async () => {
    const doc = await ok('layers', 'bands.pdf', '--split', '--by', 'style');
    const rows = rowsOf(doc, 'layers');
    const bands = rows.filter((r) => / band$/.test(String(r.layer)));
    assert.deepEqual(
      bands.map((r) => r.layer),
      [BANDS.sewer.style, BANDS.water.style],
    );
    near(bands[0]?.run_m, BANDS.sewer.metres, 'sewer');
    near(bands[1]?.run_m, BANDS.water.metres, 'water');
  });

  it('measures band pipes by colour and by style', async () => {
    const doc = await ok(
      'measure',
      'bands.pdf',
      '--group',
      `S=(no layer)@${BANDS.sewer.color}`,
      '--group',
      `W=${BANDS.water.style}`,
    );
    const groups = rowsOf(doc, 'groups');
    near(groups[0]?.length_m, BANDS.sewer.metres, 'sewer');
    assert.equal(groups[0]?.runs, BANDS.sewer.runs);
    near(groups[1]?.length_m, BANDS.water.metres, 'water');
    assert.equal(groups[1]?.runs, BANDS.water.runs);
  });

  it('joins bands that meet end to end into one run', async () => {
    const doc = await ok('runs', 'bands.pdf', '--layer', BANDS.water.style);
    const rows = rowsOf(doc, 'runs');
    assert.equal(rows.length, 1);
    near(rows[0]?.length_m, BANDS.water.metres, 'the water run');
  });

  it('keeps grey bands, fills that are not bands, and dashed picks out', async () => {
    const doc = await ok('layers', 'bands.pdf', '--split', '--by', 'style');
    const rows = rowsOf(doc, 'layers');
    const bands = rows.filter((r) => / band$/.test(String(r.layer)));
    assert.equal(bands.length, 2, JSON.stringify(rows));
    const dashed = await ok(
      'measure',
      'bands.pdf',
      '--layer',
      `(no layer)@${BANDS.sewer.color} dashed`,
    );
    near(rowsOf(dashed, 'groups')[0]?.length_m ?? 0, 0, 'dashed');
  });

  it('pairs a legend caption with its band sample', async () => {
    const doc = await ok('legend', 'band-legend.pdf');
    assert.deepEqual(
      rowsOf(doc, 'legend').map((r) => [r.text, r.color]),
      [
        ['SEWER', BANDS.sewer.color],
        ['WATER', BANDS.water.color],
        ['VENT', '#ffbf00'],
      ],
    );
  });
});

describe('pipes drawn as two half bands, with a legend of swatches', () => {
  it('lists the band pipes alone, with their diameter and legend code', async () => {
    const doc = await ok('layers', 'swatch.pdf', '--by', 'fill');
    assert.match(String(doc.summary), /band pipe colours and widths/);
    const rows = rowsOf(doc, 'layers');
    assert.deepEqual(
      rows.map((r) => [r.layer, r.strokes, r.legend]),
      [
        [SWATCH.san.style, 2, SWATCH.san.code],
        [SWATCH.dr.style, 1, SWATCH.dr.code],
      ],
    );
    // The width is kept to a tenth of a point: the diameter to a millimetre or two.
    assert.ok(Math.abs(Number(rows[0]?.diameter_mm) - 160) <= 2);
    assert.ok(Math.abs(Number(rows[1]?.diameter_mm) - 110) <= 2);
    near(rowsOf(doc, 'layers')[0]?.run_m, SWATCH.san.metres, 'sewer');
  });

  it('says there are none on a sheet of lines', async () => {
    const doc = await ok('layers', 'plan.pdf', '--by', 'fill');
    assert.match(String(doc.summary), /^0 pipes drawn as filled bands/);
  });

  it('pairs each swatch with its code and caption', async () => {
    const doc = await ok('legend', 'swatch.pdf');
    assert.deepEqual(
      rowsOf(doc, 'legend').map((r) => [r.text, r.color]),
      [
        ['SAN', SWATCH.san.color],
        ['SEWER PIPE', SWATCH.san.color],
        ['DR', SWATCH.dr.color],
        ['RAIN PIPE', SWATCH.dr.color],
        ['VENT', '#ffbf00'],
        ['VENT PIPE', '#ffbf00'],
      ],
    );
  });

  it('names the method in info', async () => {
    const doc = await ok('info', 'swatch.pdf');
    const notes = String(doc.notes);
    assert.match(notes, /3 pipes are drawn as filled bands, in 2 colours/);
    assert.match(notes, /legend's filled swatches name 2 of these colours/);
    assert.match(notes, /--by fill/);
    assert.match(String(doc.geometry), /\(3 read from filled bands\)/);
  });

  it('measures each system, and sizes pipes from labels beside an edge or on a leader', async () => {
    const doc = await ok(
      'measure',
      'swatch.pdf',
      '--group',
      `${SWATCH.san.code}=(no layer)@${SWATCH.san.color} band`,
      '--group',
      `${SWATCH.dr.code}=${SWATCH.dr.style}`,
      '--exclude',
      '0,250,300,450',
    );
    const groups = rowsOf(doc, 'groups');
    near(groups[0]?.length_m, SWATCH.san.metres, 'sewer');
    near(groups[1]?.length_m, SWATCH.dr.metres, 'rain');
    assert.deepEqual(rowsOf(doc, 'sized_by'), [
      {
        group: SWATCH.san.code,
        size: 'Ø160',
        label: 'Ø160-1%',
        off_mm: 0.688,
        labelled_m: SWATCH.san.labelled,
        runs: 1,
      },
      {
        group: SWATCH.dr.code,
        size: 'Ø110',
        label: 'Ø110-1%',
        off_mm: 0.006,
        labelled_m: SWATCH.dr.metres,
        runs: 1,
      },
    ]);
    assert.match(
      String(doc.size_labels),
      /^2 of 2 size labels .* \(1 at the end of a leader line\)/,
    );
  });
});

describe('short stubs of band pipe, in three small sizes', () => {
  it('measures the stubs to the risers, though each is under 6 mm on paper', async () => {
    // The fitting in the same colour stays out: 0.2 m of body under three
    // widths long, and arms too thin for any pipe size.
    const doc = await ok('measure', 'stubs.pdf', '--bands');
    const groups = rowsOf(doc, 'groups');
    assert.equal(groups.length, 1, JSON.stringify(groups));
    const stubs = STUBS.sizes.reduce((n, s) => n + s.stubs.length, 0);
    assert.equal(groups[0]?.runs, STUBS.sizes.length + stubs);
    assert.ok(
      Math.abs(Number(groups[0]?.length_m) - STUBS.metres) < 0.1,
      `all of the pipe: ${groups[0]?.length_m}, expected ${STUBS.metres}`,
    );
    assert.equal(groups[0]?.unsized_m, 0);
    const sizes = rowsOf(doc, 'sizes');
    for (const s of STUBS.sizes) {
      const row = sizes.find((r) => r.size === s.size);
      const metres = s.run + s.stubs.reduce((a, b) => a + b, 0);
      assert.ok(
        row && Math.abs(Number(row.length_m) - metres) < 0.06,
        `${s.size}: ${row?.length_m}, expected ${metres}`,
      );
      assert.equal(row?.runs, 1 + s.stubs.length);
    }
    assert.match(
      String(doc.settings),
      /runs under 6 mm on paper are left out, except 6 band pipe stubs, 2\.[45] m, each a standard size and at least 3 times as long as it is wide/,
    );
  });

  it('lists the same stubs as runs', async () => {
    const doc = await ok(
      'runs',
      'stubs.pdf',
      '--layer',
      `(no layer)@${STUBS.color}`,
    );
    const rows = rowsOf(doc, 'runs');
    assert.equal(rows.length, 9, JSON.stringify(rows));
    const total = rows.reduce((s, r) => s + Number(r.length_m), 0);
    assert.ok(Math.abs(total - STUBS.metres) < 0.1, `runs: ${total}`);
  });
});

describe('a band far wider than the size beside it', () => {
  const group = `${MAINS.color} not in the legend`;

  it('takes no size from a label along it or from the pipes that tee into it', async () => {
    const doc = await ok('measure', 'mains.pdf', '--bands');
    const sizes = rowsOf(doc, 'sizes').filter((r) => r.group === group);
    const of = (size: string) => sizes.find((r) => r.size === size);
    near(of(MAINS.branch.size)?.length_m, MAINS.branch.metres, '2" branches');
    near(of(MAINS.arm.size)?.length_m, MAINS.arm.metres, '1 1/2" arm');
    const unsized = of('unsized');
    near(unsized?.length_m, MAINS.main.metres, 'mains');
    assert.equal(unsized?.od_mm, MAINS.main.od);
    const [row] = rowsOf(doc, 'groups');
    near(row?.unsized_m, MAINS.main.metres, 'group unsized');
  });

  it('says how much band no size fits, and to look at it before counting it', async () => {
    const doc = await ok('measure', 'mains.pdf', '--bands');
    assert.match(
      String(doc.band_widths),
      new RegExp(
        `${MAINS.main.metres} m of band runs are left unsized: no standard pipe is ${MAINS.main.od} mm across`,
      ),
    );
    assert.match(String(doc.band_widths), /drawing-axi render/);
  });
});
