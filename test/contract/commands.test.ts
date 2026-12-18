// Every command, run as a separate process against the sample drawing. Set
// DRAWING_AXI_BIN=dist to run the built package instead of the source.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { withinImageBounds } from '../../src/drawing/png.ts';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import {
  EXPECT,
  PLAN,
  pictureDrawing,
  REVIEW_NOTE,
} from '../fixtures/sample.ts';
import {
  body,
  fixtureFolder,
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
const fails = async (code: string, exit: number, ...args: string[]) => {
  const r = await run(...args);
  const doc = body(r.stdout);
  assert.equal(doc.code, code, `${args.join(' ')}: ${r.stdout}`);
  assert.equal(r.code, exit, args.join(' '));
  assert.equal(r.stderr, '', args.join(' '));
  assert.equal(typeof doc.message, 'string');
  assert.match(String(doc.usage), /^drawing-axi/);
  return doc;
};

/** A closed ring of chords, the shape a flattened curve arrives as. */
function ring(cx: number, cy: number, r: number): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  const n = 32;
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return points;
}

function rect(
  cx: number,
  cy: number,
  w: number,
  h: number,
): Array<[number, number]> {
  return [
    [cx - w / 2, cy - h / 2],
    [cx + w / 2, cy - h / 2],
    [cx + w / 2, cy + h / 2],
    [cx - w / 2, cy + h / 2],
  ];
}

function crossed(
  drawing: Content,
  cx: number,
  cy: number,
  r: number,
  turn: number,
): void {
  drawing.polyline(ring(cx, cy, r), 's');
  const x = Math.cos(turn) * r;
  const y = Math.sin(turn) * r;
  drawing.line(cx - x, cy - y, cx + x, cy + y);
  const x2 = Math.cos(turn + Math.PI / 2) * r;
  const y2 = Math.sin(turn + Math.PI / 2) * r;
  drawing.line(cx - x2, cy - y2, cx + x2, cy + y2);
}

function hatched(drawing: Content, cx: number, cy: number, r: number): void {
  drawing.polyline(ring(cx, cy, r), 's');
  for (const offset of [-6, -3, 0, 3, 6]) {
    const half = Math.sqrt(r * r - offset * offset);
    drawing.line(cx - half, cy + offset, cx + half, cy + offset);
  }
}

const GROUPS = [
  '--group',
  'sewer=SEWER',
  '--group',
  'rain=RAIN',
  '--group',
  'fire=FIRE',
  '--group',
  'water=WATER@#0000ff',
  '--region',
  PLAN,
];

before(() => {
  // The process reports its folder with links resolved.
  dir = realpathSync(fixtureFolder());
});

describe('home', () => {
  it('lists the PDF files in the folder', async () => {
    const doc = await ok();
    assert.equal(doc.summary, '6 PDF files in this folder');
    const rows = rowsOf(doc, 'drawings');
    assert.deepEqual(
      rows.map((r) => r.file),
      [
        'locked.pdf',
        'odd.pdf',
        'picture.pdf',
        'plan-packed.pdf',
        'plan.pdf',
        'scan.pdf',
      ],
    );
    const plan = rows.find((r) => r.file === 'plan.pdf');
    assert.deepEqual(plan, {
      file: 'plan.pdf',
      pages: 2,
      sheet: '494 x 317 mm',
      layers: EXPECT.layers,
      comments: 27,
    });
    assert.equal(rows[0]?.sheet, 'not readable');
  });

  it('says so in a folder with no drawings', async () => {
    const r = await runBinary([], join(dir, '..'), { HOME: dir });
    assert.equal(r.code, 0);
    // The parent of a fresh temporary folder may hold PDFs of its own.
    assert.match(String(body(r.stdout).summary), /PDF files? in this folder$/);
  });
});

describe('info and scale', () => {
  it('describes a sheet', async () => {
    const doc = await ok('info', 'plan.pdf');
    assert.equal(doc.file, 'plan.pdf');
    assert.equal(doc.page, '1 of 2');
    assert.equal(doc.sheet, '494 x 317 mm');
    assert.equal(
      doc.scale,
      '1:100, 27.78 pt per m (stated ratio, refined by the scale bar)',
    );
    assert.equal(
      doc.layers,
      `${EXPECT.layers - 1} with ink on this page, ${EXPECT.layers} in the file (1 switched off)`,
    );
    assert.equal(doc.labels, '26 stroke-font, 1 font text, 1 notes');
    assert.equal(
      doc.size_labels,
      '9 (4 carry a slope or a system code, as a label on a pipe does)',
    );
    assert.equal(doc.notes, undefined);
  });

  it('reads another page, and says what a page lacks', async () => {
    const doc = await ok('info', 'plan.pdf', '--page', '2');
    assert.equal(doc.page, '2 of 2');
    assert.match(
      String(doc.scale),
      /^1:50, 56\.69 pt per m \(stated ratio; no scale bar/,
    );
    const scan = await ok('info', 'scan.pdf');
    assert.match(
      String((scan.notes as string[])[0]),
      /^This page is a picture/,
    );
    assert.match(String(scan.scale), /^not stated on the sheet/);
  });

  it('explains the scale', async () => {
    const doc = await ok('scale', 'plan.pdf');
    assert.equal(doc.scale, '1:100');
    assert.equal(doc.pt_per_m, 27.78);
    assert.equal(doc.plotted_at, '98% of the stated scale');
    assert.match(String(doc.scale_bar), /^10 m in 10 cells at x=1090 y=820$/);
    assert.equal(doc.scale_bar_length_pt, 277.795);
    assert.equal(doc.scale_bar_label, '10');
    const given = await ok('scale', 'plan.pdf', '--pt-per-m', '30');
    assert.equal(given.pt_per_m, 30);
    assert.equal(given.basis, 'points per metre given by flag');
  });

  for (const {
    name,
    dimension,
    ticks,
    refined,
    barLabel = '10 m',
    barFactor = 27.213,
    difference = -4,
  } of [
    { name: 'no dimension', dimension: null, ticks: false, refined: false },
    {
      name: 'a plain length label',
      dimension: '6 m',
      ticks: false,
      refined: false,
      barLabel: '10',
    },
    {
      name: 'a dimension that disagrees with the bar',
      dimension: '5.76 m',
      ticks: true,
      refined: false,
    },
    {
      name: 'a dimension that confirms the bar',
      dimension: '6000 mm',
      ticks: true,
      refined: true,
    },
    {
      name: 'a printed distance that implies a larger scale',
      dimension: null,
      ticks: false,
      refined: false,
      barLabel: '9.25 m',
      barFactor: 29.419,
      difference: 3.78,
    },
  ]) {
    it(`explains a scale bar discrepancy with ${name}`, async () => {
      const nominal = (72 / 25.4) * 10;
      const cell = nominal * 0.96;
      const end = 30 + 10 * cell;
      const c = new Content().text('SCALE 1:100', 30, 30);
      c.line(30, 65, end, 65).line(30, 71, end, 71);
      for (let i = 0; i < 10; i += 2) {
        for (const offset of [0.25, 0.5, 0.75]) {
          const x = 30 + (i + offset) * cell;
          c.line(x, 66, x, 70);
        }
      }
      c.text('0', 27, 60)
        .text('5 m', 30 + 5 * cell, 60)
        .text(barLabel, end - 7, 60);
      c.layer('PIPE')
        .line(30, 100, 30 + 5 * nominal, 100)
        .end();
      if (dimension) {
        const dimensionEnd = 30 + 6 * cell;
        c.line(30, 145, dimensionEnd, 145).text(dimension, 95, 141);
        if (ticks)
          c.line(30, 140, 30, 152).line(dimensionEnd, 140, dimensionEnd, 152);
      }
      const file = join(tempDir(), 'scale-bar.pdf');
      writeFileSync(file, buildPdf([{ width: 360, height: 210, content: c }]));
      const doc = await ok('scale', file);
      assert.equal(doc.scale, '1:100');
      assert.equal(doc.pt_per_m, refined ? 27.213 : 28.346);
      assert.equal(doc.scale_bar_length_pt, 272.126);
      assert.equal(doc.scale_bar_label, barLabel);
      assert.equal(doc.scale_bar_pt_per_m, barFactor);
      assert.equal(doc.scale_bar_difference_pct, difference);
      assert.equal(
        doc.plotted_at,
        refined ? '96% of the stated scale' : undefined,
      );
      assert.match(
        String(doc.basis),
        refined
          ? /confirmed by a dimension/
          : /stated ratio used because the bar differs by more than 2% and has no confirming dimension/,
      );
      assert.equal(doc.scale_dimension_label, refined ? dimension : undefined);
      const measured = await ok('measure', file, '--layer', 'PIPE');
      assert.match(
        String(measured.scale),
        refined ? /27\.21 pt per m/ : /28\.35 pt per m/,
      );
      assert.equal(rowsOf(measured, 'groups')[0]?.length_m, refined ? 5.2 : 5);
    });
  }
});

describe('layers and legend', () => {
  it('lists layers with the run length on each', async () => {
    const doc = await ok('layers', 'plan.pdf', '--region', PLAN);
    assert.equal(doc.summary, '7 layers with ink, longest runs first');
    const rows = rowsOf(doc, 'layers');
    const by = (name: string) => rows.find((r) => r.layer === name);
    assert.equal(by('SEWER')?.run_m, EXPECT.sewer.total);
    assert.equal(by('RAIN')?.run_m, EXPECT.rain.total);
    assert.equal(by('FIRE')?.run_m, EXPECT.fire.total);
    assert.equal(by('WATER')?.run_m, EXPECT.water.total + EXPECT.water.branch);
    assert.equal(by('WATER')?.color, '#0000ff +1');
    assert.equal(by('OLD (switched off)'), undefined);
    assert.equal(by('TEXT')?.color, '#000000');
  });

  it('excludes switched-off ink from a takeoff on a rotated page', async () => {
    const c = new Content();
    c.layer('Archive').pen(0x1177bb).line(10, 90, 170, 90);
    c.layer('Feed').line(10, 120, 110, 120).end().end();
    c.layer('Feed').line(10, 30, 80, 30).end();
    writeFileSync(
      join(dir, 'rotation.pdf'),
      buildPdf([{ width: 240, height: 180, content: c }], {
        hidden: ['Archive'],
        rotate: 90,
      }),
    );
    const args = [
      'rotation.pdf',
      '--pt-per-m',
      '10',
      '--group',
      'pipe=Feed+Archive',
    ];
    const takeoff = async (...extra: string[]) =>
      rowsOf(await ok('measure', ...args, ...extra), 'groups')[0]?.length_m;
    assert.equal(await takeoff(), 7);
    assert.equal(await takeoff('--include-off'), 33);
    assert.equal(await takeoff(), 7);
  });

  it('splits a layer by colour and filters by name', async () => {
    const doc = await ok(
      'layers',
      'plan.pdf',
      '--split',
      '--match',
      'water',
      '--region',
      PLAN,
    );
    assert.deepEqual(rowsOf(doc, 'layers'), [
      { layer: 'WATER', run_m: 9, strokes: 2, color: '#0000ff' },
      { layer: 'WATER', run_m: 3, strokes: 1, color: '#00ffff' },
    ]);
  });

  it('pairs the legend with layers', async () => {
    const doc = await ok('legend', 'plan.pdf');
    assert.deepEqual(
      rowsOf(doc, 'legend').map((r) => [r.text, r.layer, r.color]),
      [
        ['צנרת ביוב', 'SEWER', '#ff00ff'],
        ['צנרת ניקוז מי גשם', 'RAIN', '#00bfff'],
        ['צנרת מים כבוי אש (F)', 'FIRE', '#ff0000'],
        ['צנרת מים קרים', 'WATER', '#00ffff'],
      ],
    );
  });
});

describe('labels and tags', () => {
  it('groups labels, with counts', async () => {
    const doc = await ok('labels', 'plan.pdf', '--match', '^Ø');
    assert.deepEqual(
      rowsOf(doc, 'labels').map((r) => [r.text, r.count]),
      [
        ['Ø110', 3],
        ['Ø75', 2],
        ['Ø110-2%', 1],
        ['Ø160-1%', 1],
        ['Ø200-1%', 1],
      ],
    );
    // A search reads every kind of text, so nothing is left out of it.
    assert.equal(doc.also, undefined);
    const listing = await ok('labels', 'plan.pdf');
    assert.equal(
      listing.also,
      '1 font text labels not shown; add --source all',
    );
  });

  it('lists labels one by one, in reading order, with their place', async () => {
    const doc = await ok('labels', 'plan.pdf', '--match', 'צנרת', '--each');
    const rows = rowsOf(doc, 'labels');
    assert.equal(rows.length, 4);
    assert.deepEqual(rows[0], {
      text: 'צנרת ביוב',
      x: 1280,
      y: 110,
      source: 'shx',
    });
    const text = await ok('labels', 'plan.pdf', '--source', 'text', '--each');
    assert.deepEqual(rowsOf(text, 'labels')[0], {
      text: 'NOTE A',
      x: 92,
      y: 76,
      source: 'text',
    });
  });

  it('keeps Latin notes and decodes Hebrew ones', async () => {
    const doc = await ok(
      'labels',
      'plan.pdf',
      '--region',
      '200,80,700,120',
      '--each',
    );
    assert.deepEqual(
      rowsOf(doc, 'labels').map((r) => r.text),
      ['פתח 200X20 ס"מ', 'l=15.90', '(HDPE)'],
    );
  });

  it('counts the sizes the labels name', async () => {
    const doc = await ok('labels', 'plan.pdf', '--sizes');
    assert.equal(doc.summary, '6 ways a pipe size is written, in 9 labels');
    assert.deepEqual(rowsOf(doc, 'sizes'), [
      { code: '-', size: 'Ø110', slope: '-', labels: 3 },
      { code: '-', size: 'Ø75', slope: '-', labels: 2 },
      { code: 'W', size: '3"', slope: '-', labels: 1 },
      { code: '-', size: 'Ø110', slope: '2%', labels: 1 },
      { code: '-', size: 'Ø160', slope: '1%', labels: 1 },
      { code: '-', size: 'Ø200', slope: '1%', labels: 1 },
    ]);
  });

  it('pairs riser tags with sizes only in a frame, and stacked ones with --loose', async () => {
    // The sample draws its tags with no frame round them: by default an id
    // and a size stacked one line apart are no tag, and the head says so.
    const framed = await ok('tags', 'plan.pdf');
    assert.equal(
      framed.summary,
      '0 tags with a size: the sheet marks no identifier with a size beside it, and no label names a riser with a size and a direction',
    );
    assert.match(
      String(framed.left_out),
      /^5 id and size pairs stacked one line apart left out: .* Run with --loose to count them as tags$/,
    );
    const doc = await ok('tags', 'plan.pdf', '--loose');
    assert.equal(
      doc.summary,
      '5 tags with a size, in 2 rows by series, size and frame',
    );
    assert.equal(doc.left_out, undefined);
    // No outline is drawn round these tags: their frame is none, and no
    // legend line is named for them.
    assert.deepEqual(rowsOf(doc, 'tags'), [
      {
        series: 'G',
        size: 'Ø75',
        frame: 'none',
        count: EXPECT.tags.G,
        legend: null,
      },
      {
        series: 'O',
        size: 'Ø110',
        frame: 'none',
        count: EXPECT.tags.O,
        legend: null,
      },
    ]);
    const full = await ok('tags', 'plan.pdf', '--loose', '--full');
    assert.deepEqual(
      rowsOf(full, 'tags').map((r) => r.tags),
      ['G1 G2', 'O1 O2 O3'],
    );
    const each = await ok(
      'tags',
      'plan.pdf',
      '--each',
      '--loose',
      '--match',
      'O|Ø',
    );
    assert.deepEqual(rowsOf(each, 'tags')[0], {
      tag: 'O1',
      size: 'Ø110',
      frame: 'none',
      x: 700,
      y: 300,
    });
  });
});

describe('runs and measure', () => {
  it('lists runs with their ends', async () => {
    const doc = await ok(
      'runs',
      'plan.pdf',
      '--layer',
      'SEWER',
      '--region',
      PLAN,
    );
    assert.equal(doc.summary, '4 runs, 43 m in all, longest first');
    const rows = rowsOf(doc, 'runs');
    assert.deepEqual(
      rows.map((r) => r.length_m),
      [20, 10, 8, 5],
    );
    assert.equal(rows[0]?.from, '100,200');
    assert.equal(rows[0]?.to, '656,200');
    assert.equal(rows[0]?.group, 'SEWER');
  });

  it('measures groups by pipe size', async () => {
    const doc = await ok('measure', 'plan.pdf', ...GROUPS);
    assert.equal(doc.summary, '4 groups, 79 m in 7 runs');
    assert.deepEqual(rowsOf(doc, 'groups'), [
      { group: 'sewer', length_m: 43, runs: 4, sized_m: 38, unsized_m: 5 },
      { group: 'rain', length_m: 12, runs: 1, sized_m: 12, unsized_m: 0 },
      { group: 'fire', length_m: 15, runs: 1, sized_m: 0, unsized_m: 15 },
      { group: 'water', length_m: 9, runs: 1, sized_m: 9, unsized_m: 0 },
    ]);
    assert.deepEqual(rowsOf(doc, 'sizes'), [
      { group: 'sewer', size: 'Ø160', length_m: 30, labelled_m: 20, runs: 2 },
      { group: 'sewer', size: 'Ø200', length_m: 8, labelled_m: 8, runs: 1 },
      {
        group: 'sewer',
        size: 'unsized',
        length_m: 5,
        labelled_m: null,
        runs: 1,
      },
      { group: 'rain', size: 'Ø110', length_m: 12, labelled_m: 12, runs: 1 },
      {
        group: 'fire',
        size: 'unsized',
        length_m: 15,
        labelled_m: null,
        runs: 1,
      },
      { group: 'water', size: '3"', length_m: 9, labelled_m: 9, runs: 1 },
    ]);
  });

  it('gives the same answer for a packed, compressed copy', async () => {
    const plain = await ok('measure', 'plan.pdf', ...GROUPS);
    const packed = await ok('measure', 'plan-packed.pdf', ...GROUPS);
    assert.deepEqual(packed.groups, plain.groups);
    assert.deepEqual(packed.sizes, plain.sizes);
  });

  it('measures by the scale it is given', async () => {
    const doc = await ok(
      'measure',
      'plan.pdf',
      '--layer',
      'RAIN',
      '--region',
      PLAN,
      '--scale',
      '1:50',
    );
    // At 1:50 the same bar is five metres, so it still sets the factor.
    assert.equal(
      doc.scale,
      '1:50, 55.56 pt per m (given ratio, refined by the scale bar)',
    );
    assert.equal(rowsOf(doc, 'groups')[0]?.length_m, 6);
  });

  it('leaves out what --exclude names', async () => {
    const all = await ok('measure', 'plan.pdf', '--layer', 'SEWER');
    assert.equal(
      rowsOf(all, 'groups')[0]?.length_m,
      45.2,
      'with the legend sample',
    );
    const cut = await ok(
      'measure',
      'plan.pdf',
      '--layer',
      'SEWER',
      '--exclude',
      '1000,0,1400,900',
    );
    assert.equal(rowsOf(cut, 'groups')[0]?.length_m, 43);
  });

  it('saves every run as JSON', async () => {
    const doc = await ok(
      'measure',
      'plan.pdf',
      ...GROUPS,
      '--save',
      'takeoff.json',
    );
    assert.equal(doc.saved, join(dir, 'takeoff.json'));
    const saved = JSON.parse(readFileSync(join(dir, 'takeoff.json'), 'utf8'));
    assert.equal(saved.file, 'plan.pdf');
    assert.equal(saved.scale.ratio, 100);
    assert.equal(saved.runs.length, 7);
    assert.deepEqual(saved.runs[0], {
      group: 'sewer',
      layer: 'SEWER',
      size: 'Ø160',
      basis: 'label',
      label: 'Ø160-1%',
      length_m: 20,
      from: [100, 200],
      to: [655.6, 200],
    });
    // The screen rounds to a tenth of a metre; the file keeps a thousandth.
    assert.deepEqual(
      saved.sizes.map(
        (r: { length_m: number }) => Math.round(r.length_m * 10) / 10,
      ),
      rowsOf(doc, 'sizes').map((r) => r.length_m),
    );
  });
});

describe('symbols and render', () => {
  it('keeps a circle, a crossed circle, a hatched circle and a square of one size as separate kinds', async () => {
    const folder = tempDir();
    const drawing = new Content();
    const r = 10;
    drawing.layer('MARKS').pen(0x222222, 0.6);
    drawing.polyline(ring(50, 50, r), 's');
    crossed(drawing, 140, 50, r, 0);
    hatched(drawing, 230, 50, r);
    drawing.square(320, 50, 20).square(410, 50, 20);
    drawing.polyline(rect(50, 140, 30, 16), 's');
    drawing.polyline(rect(150, 140, 16, 30), 's');
    crossed(drawing, 260, 140, r, Math.PI / 4);
    drawing.polyline(ring(360, 140, r), 'f');
    drawing.polyline(rect(450, 140, 20, 20), 'f');
    drawing.end();
    writeFileSync(
      join(folder, 'marks.pdf'),
      buildPdf([{ width: 520, height: 200, content: drawing }]),
    );
    const ran = await runBinary(
      ['symbols', 'marks.pdf', '--layer', 'MARKS', '--save', 'marks.json'],
      folder,
    );
    assert.equal(ran.code, 0, ran.stdout);
    assert.equal(ran.stderr, '');
    const doc = body(ran.stdout);
    assert.equal(doc.summary, '10 symbols in 7 kinds, most frequent first');
    assert.deepEqual(rowsOf(doc, 'symbols'), [
      {
        shape: 'circle with cross',
        size: '7 x 7 mm on paper',
        parts: 3,
        count: 2,
        first_at: '140,50',
      },
      {
        shape: 'rectangle',
        size: '10.5 x 5.5 mm on paper',
        parts: 1,
        count: 2,
        first_at: '50,140',
      },
      {
        shape: 'square',
        size: '7 x 7 mm on paper',
        parts: 1,
        count: 2,
        first_at: '320,50',
      },
      {
        shape: 'hatched circle',
        size: '7 x 7 mm on paper',
        parts: 6,
        count: 1,
        first_at: '230,50',
      },
      {
        shape: 'circle',
        size: '7 x 7 mm on paper',
        parts: 1,
        count: 1,
        first_at: '50,50',
      },
      {
        shape: 'filled circle',
        size: '7 x 7 mm on paper',
        parts: 1,
        count: 1,
        first_at: '360,140',
      },
      {
        shape: 'filled square',
        size: '7 x 7 mm on paper',
        parts: 1,
        count: 1,
        first_at: '450,140',
      },
    ]);
    const circle = rowsOf(doc, 'symbols').find((row) => row.shape === 'circle');
    const square = rowsOf(doc, 'symbols').find((row) => row.shape === 'square');
    assert.equal(circle?.size, square?.size);
    assert.equal(circle?.parts, square?.parts);
    const saved = JSON.parse(readFileSync(join(folder, 'marks.json'), 'utf8'));
    assert.equal(
      saved.places.filter(
        (place: { shape: string }) => place.shape === 'circle with cross',
      ).length,
      2,
    );
  });

  it('lists shape kinds in every line style, and a region keeps one cluster', async () => {
    const folder = tempDir();
    const drawing = new Content();
    drawing.pen(0xcc3300, 0.5).square(240, 40, 12);
    drawing.layer('RISERS').pen(0x111111, 0.7);
    for (const x of [40, 80, 120]) drawing.polyline(ring(x, 40, 4), 's');
    drawing.end();
    drawing.layer('COLUMNS').pen(0x888888, 0.35);
    hatched(drawing, 80, 160, 16);
    hatched(drawing, 140, 160, 16);
    drawing.end();
    drawing.text('SCALE 1:100', 20, 240, 10);
    writeFileSync(
      join(folder, 'kinds.pdf'),
      buildPdf([{ width: 320, height: 260, content: drawing }]),
    );
    const ran = await runBinary(
      ['symbols', 'kinds.pdf', '--by', 'style', '--save', 'kinds.json'],
      folder,
    );
    assert.equal(ran.code, 0, ran.stdout);
    assert.equal(ran.stderr, '');
    const doc = body(ran.stdout);
    assert.equal(doc.summary, '6 symbols in 3 kinds, most frequent first');
    assert.deepEqual(rowsOf(doc, 'symbols'), [
      {
        shape: 'circle',
        size: '0.3 x 0.3 m',
        count: 3,
        first_at: '40,40',
        layer: 'RISERS@#111111 w0.70 solid',
      },
      {
        shape: 'hatched circle',
        size: '1.15 x 1.15 m',
        count: 2,
        first_at: '80,160',
        layer: 'COLUMNS@#888888 w0.35 solid',
      },
      {
        shape: 'square',
        size: '0.4 x 0.4 m',
        count: 1,
        first_at: '240,40',
        layer: '(no layer)@#cc3300 w0.50 solid',
      },
    ]);
    for (const row of rowsOf(doc, 'symbols'))
      assert.equal(Object.keys(row).length, 5);
    const region = await runBinary(
      ['symbols', 'kinds.pdf', '--by', 'style', '--region', '0,0,180,90'],
      folder,
    );
    assert.equal(region.code, 0, region.stdout);
    const kept = rowsOf(body(region.stdout), 'symbols');
    assert.deepEqual(
      kept.map((row) => [row.shape, row.count, row.layer]),
      [['circle', 3, 'RISERS@#111111 w0.70 solid']],
    );
    const saved = JSON.parse(readFileSync(join(folder, 'kinds.json'), 'utf8'));
    assert.equal(saved.places.length, 6);
    assert.equal(saved.symbols[0].parts, 1);
  });

  it('lists a head drawn in several styles of one layer once, under combined', async () => {
    const folder = tempDir();
    const drawing = new Content();
    drawing.layer('HEADS');
    // Three heads: a ring in one style round a disc in another.
    drawing.pen(0xcc0000, 0.3);
    for (const x of [40, 80, 120]) drawing.polyline(ring(x, 40, 5), 's');
    drawing.pen(0x0000cc, 0.3);
    for (const x of [40, 80, 120, 160]) drawing.polyline(ring(x, 40, 2), 'f');
    // Two more: four rays in a third style round a disc of the second.
    drawing.pen(0x00aa00, 0.25);
    for (const x of [40, 80]) {
      drawing.line(x - 6, 100, x + 6, 100);
      drawing.line(x, 94, x, 106);
    }
    drawing.pen(0x0000cc, 0.3);
    for (const x of [40, 80]) drawing.polyline(ring(x, 100, 2), 'f');
    // One square in a third style round a disc: a kind drawn once.
    drawing.pen(0x00aa00, 0.25).square(160, 160, 10);
    drawing.pen(0x0000cc, 0.3).polyline(ring(160, 160, 2), 'f');
    // A square drawn twice, in two near greys: linework, not a symbol.
    drawing.pen(0x555555, 0.3).square(240, 40, 10);
    drawing.pen(0x565656, 0.3).square(240, 40, 10);
    drawing.end();
    // A ring on another layer round a disc on this one: an overlay.
    drawing.layer('OTHER').pen(0xcc0000, 0.3);
    drawing.polyline(ring(200, 100, 5), 's');
    drawing.end();
    drawing.layer('HEADS').pen(0x0000cc, 0.3);
    drawing.polyline(ring(200, 100, 2), 'f');
    drawing.end();
    writeFileSync(
      join(folder, 'heads.pdf'),
      buildPdf([{ width: 320, height: 200, content: drawing }]),
    );
    const ran = await runBinary(
      ['symbols', 'heads.pdf', '--by', 'style', '--save', 'heads.json'],
      folder,
    );
    assert.equal(ran.code, 0, ran.stdout);
    assert.equal(ran.stderr, '');
    const doc = body(ran.stdout);
    // The style rows still count each part.
    const rows = rowsOf(doc, 'symbols');
    const disc = rows.find((row) => row.shape === 'filled circle');
    assert.equal(disc?.count, 8);
    assert.equal(disc?.layer, 'HEADS@#0000cc');
    assert.match(
      String(doc.combined_note),
      /^5 symbols are drawn in two or more styles of one layer at one centre.*combined counts each once, by its parts, for a kind drawn at least 2 times\. The style rows still count each part, and 1 overlay across layers was counted with the symbols at their centres\./,
    );
    const combined = rowsOf(doc, 'combined');
    assert.equal(combined.length, 2);
    assert.deepEqual(combined[0], {
      shape: 'circle + filled circle',
      size: '3.5 x 3.5 mm on paper',
      count: 3,
      first_at: '40,40',
      layer: 'HEADS@#cc0000 w0.30 solid + HEADS@#0000cc',
    });
    assert.deepEqual(combined[1], {
      shape: 'cross + filled circle',
      size: '3 x 3 mm on paper',
      count: 2,
      first_at: '40,100',
      layer: 'HEADS@#00aa00 w0.25 solid + HEADS@#0000cc',
    });
    // --save keeps every place of each combined kind, and what it is made of.
    const saved = JSON.parse(readFileSync(join(folder, 'heads.json'), 'utf8'));
    assert.deepEqual(saved.combined[0].places, [
      { x: 40, y: 40 },
      { x: 80, y: 40 },
      { x: 120, y: 40 },
    ]);
    assert.equal(
      saved.combined[0].parts,
      'circle 3.5 x 3.5 mm on paper + filled circle 1.5 x 1.5 mm on paper',
    );
    // One layer named with --layer and no --by style lists no combined row.
    const plain = await ok(
      'symbols',
      join(folder, 'heads.pdf'),
      '--layer',
      'HEADS',
    );
    assert.equal(plain.combined, undefined);
  });

  it('leaves combined out, saying how to get it, rather than lose a style row or refuse', async () => {
    const folder = tempDir();
    const drawing = new Content();
    // The layer's name sets how much room a row takes.
    drawing.layer('SPRINKLER-HEADS-FIRST-FLOOR-AB');
    // 1,100 kinds of head, each a ring and a disc in colours of its own,
    // drawn twice: 2,200 style rows, and more combined rows than --full holds.
    const KINDS = 1100;
    for (let i = 0; i < KINDS; i++) {
      const x = 20 + (i % 40) * 45;
      const y = 20 + Math.floor(i / 40) * 30;
      drawing.pen(0x400000 + i, 0.3);
      for (const dx of [0, 18]) drawing.polyline(ring(x + dx, y, 5), 's');
      drawing.pen(0x004000 + i, 0.3);
      for (const dx of [0, 18]) drawing.polyline(ring(x + dx, y, 2), 'f');
    }
    drawing.end();
    writeFileSync(
      join(folder, 'many.pdf'),
      buildPdf([{ width: 1800, height: 880, content: drawing }]),
    );
    const brief = await runBinary(
      ['symbols', 'many.pdf', '--by', 'style', '--limit', '100'],
      folder,
    );
    assert.equal(brief.code, 0, brief.stdout);
    assert.ok(brief.stdout.length <= 4000);
    const doc = body(brief.stdout);
    assert.equal(
      doc.combined_note,
      'combined left out to fit; --save writes it',
    );
    assert.equal(doc.combined, undefined);
    // The style rows fill the answer; combined took none of their room.
    assert.equal(rowsOf(doc, 'symbols').length, 35);
    const full = await runBinary(
      ['symbols', 'many.pdf', '--by', 'style', '--full', '--save', 'many.json'],
      folder,
    );
    assert.equal(full.code, 0, full.stdout.slice(0, 300));
    const all = body(full.stdout);
    assert.equal(
      all.combined_note,
      'combined left out: past the --full limit; --save writes it',
    );
    assert.equal(all.combined, undefined);
    assert.equal(rowsOf(all, 'symbols').length, 2 * KINDS);
    const saved = JSON.parse(readFileSync(join(folder, 'many.json'), 'utf8'));
    assert.equal(saved.combined.length, KINDS);
  });

  it('counts heads drawn on their pipe’s outline in one style, a turned one too', async () => {
    const folder = tempDir();
    const drawing = new Content();
    drawing.layer('HEADS').pen(0xff80c0, 0.3);
    /** A square head of side 5, each side drawn as six pieces, crossed. */
    const head = (cx: number, cy: number, turn: number) => {
      const at = (x: number, y: number): [number, number] => [
        cx + x * Math.cos(turn) - y * Math.sin(turn),
        cy + x * Math.sin(turn) + y * Math.cos(turn),
      ];
      const corners: Array<[number, number]> = [
        [-2.5, -2.5],
        [2.5, -2.5],
        [2.5, 2.5],
        [-2.5, 2.5],
      ];
      for (let k = 0; k < 4; k++) {
        const [ax, ay] = corners[k] as [number, number];
        const [bx, by] = corners[(k + 1) % 4] as [number, number];
        for (let i = 0; i < 6; i++) {
          const p = at(ax + ((bx - ax) * i) / 6, ay + ((by - ay) * i) / 6);
          const q = at(
            ax + ((bx - ax) * (i + 1)) / 6,
            ay + ((by - ay) * (i + 1)) / 6,
          );
          drawing.line(p[0], p[1], q[0], q[1]);
        }
      }
      const [a, b, c, d] = [
        at(-2.5, -2.5),
        at(2.5, 2.5),
        at(2.5, -2.5),
        at(-2.5, 2.5),
      ];
      drawing.line(a[0], a[1], b[0], b[1]).line(c[0], c[1], d[0], d[1]);
    };
    // Six heads 60 points apart on one pipe whose outline, two lines in the
    // heads' own style, runs from head to head.
    const xs = [60, 120, 180, 240, 300, 360];
    xs.forEach((x, i) => {
      head(x, 100, i === 3 ? Math.PI / 6 : 0);
    });
    for (let i = 0; i + 1 < xs.length; i++)
      for (const y of [99, 101])
        drawing.line(
          (xs[i] as number) + 2.5,
          y,
          (xs[i + 1] as number) - 2.5,
          y,
        );
    // A stray tick left inside one head.
    drawing.line(359, 98, 359, 98.6);
    drawing.end();
    drawing.text('SCALE 1:100', 20, 180, 10);
    writeFileSync(
      join(folder, 'heads.pdf'),
      buildPdf([{ width: 420, height: 200, content: drawing }]),
    );
    const ran = await runBinary(
      ['symbols', 'heads.pdf', '--layer', 'HEADS'],
      folder,
    );
    assert.equal(ran.code, 0, ran.stdout);
    const doc = body(ran.stdout);
    assert.equal(doc.summary, '6 symbols in 1 kind, most frequent first');
    assert.deepEqual(
      rowsOf(doc, 'symbols').map((r) => [r.shape, r.size, r.count]),
      [['square with cross', '0.2 x 0.2 m', 6]],
    );
    assert.match(String(doc.settings), /over 20 mm/);
  });

  it('counts a symbol with a fitting set against it under its kind, and lists odd sizes as candidates', async () => {
    const folder = tempDir();
    const drawing = new Content();
    drawing.layer('HEADS').pen(0xff80c0, 0.3);
    /** A ring with four spikes out to the corners: a head. */
    const head = (cx: number, cy: number, reach = 4) => {
      drawing.polyline(ring(cx, cy, 2), 's');
      for (const [dx, dy] of [
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ] as Array<[number, number]>)
        drawing.line(
          cx + dx * 1.5,
          cy + dy * 1.5,
          cx + dx * reach,
          cy + dy * reach,
        );
    };
    for (const x of [40, 80, 120, 160, 200, 240, 280, 320, 360, 400, 440])
      head(x, 60);
    // One head has a coupling set against it on its pipe: as wide, longer.
    head(480, 60);
    drawing.polyline(ring(486, 60, 2), 's');
    // One head is drawn smaller: a size to look at, not to count in.
    head(520, 60, 3.2);
    drawing.end();
    drawing.text('SCALE 1:100', 20, 120, 10);
    writeFileSync(
      join(folder, 'fitted.pdf'),
      buildPdf([{ width: 560, height: 140, content: drawing }]),
    );
    const ran = await runBinary(
      ['symbols', 'fitted.pdf', '--layer', 'HEADS', '--save', 'fitted.json'],
      folder,
    );
    assert.equal(ran.code, 0, ran.stdout);
    const doc = body(ran.stdout);
    const rows = rowsOf(doc, 'symbols');
    assert.deepEqual(
      [rows[0]?.shape, rows[0]?.count, rows[0]?.attached],
      ['circle with rays', 12, 1],
      ran.stdout,
    );
    assert.equal(rows.length, 2, ran.stdout);
    assert.match(
      String(doc.attached),
      /^1 symbol of a kind's shape, as wide and up to 2 times as long, is counted in that kind: the kind with a tag, leader or fitting attached/,
    );
    const candidates = rowsOf(doc, 'candidates');
    assert.deepEqual(
      candidates.map((c) => [c.shape, c.of, c.count, c.counted]),
      [
        ['circle with rays', rows[0]?.size, 1, 'yes, attached'],
        ['circle with rays', rows[0]?.size, 1, 'no, smaller'],
      ],
      ran.stdout,
    );
    assert.equal(candidates[0]?.first_at, '482,60');
    const saved = JSON.parse(readFileSync(join(folder, 'fitted.json'), 'utf8'));
    assert.equal(saved.candidates.length, 2);
    assert.equal(saved.symbols[0].attached, 1);
    // --attached 1 keeps them apart.
    const apart = await runBinary(
      ['symbols', 'fitted.pdf', '--layer', 'HEADS', '--attached', '1'],
      folder,
    );
    const kept = body(apart.stdout);
    assert.equal(rowsOf(kept, 'symbols')[0]?.count, 11, apart.stdout);
    assert.deepEqual(
      rowsOf(kept, 'candidates').map((c) => c.counted),
      ['no, longer', 'no, smaller'],
    );
  });

  it('keeps a turned pit drawn only as a fill the size of the others', async () => {
    const folder = tempDir();
    const drawing = new Content();
    drawing.pen(0xce6700, 0.3);
    /** A filled pit 74 by 50 points, turned by `turn` radians. */
    const pit = (cx: number, cy: number, turn: number) =>
      drawing.polyline(
        rect(0, 0, 74, 50).map(([x, y]): [number, number] => [
          cx + x * Math.cos(turn) - y * Math.sin(turn),
          cy + x * Math.sin(turn) + y * Math.cos(turn),
        ]),
        'f',
      );
    pit(80, 80, 0);
    pit(200, 80, 0);
    pit(320, 80, Math.PI / 2);
    pit(460, 90, Math.PI / 6);
    drawing.text('SCALE 1:100', 20, 180, 10);
    writeFileSync(
      join(folder, 'turned.pdf'),
      buildPdf([{ width: 560, height: 200, content: drawing }]),
    );
    const ran = await runBinary(
      ['symbols', 'turned.pdf', '--layer', '(no layer)@#ce6700'],
      folder,
    );
    assert.equal(ran.code, 0, ran.stdout);
    const doc = body(ran.stdout);
    assert.deepEqual(
      rowsOf(doc, 'symbols').map((r) => [r.shape, r.size, r.count]),
      [['filled rectangle', '2.6 x 1.75 m', 4]],
      ran.stdout,
    );
  });

  it('counts a filled disc at a pipe’s end as a symbol of its own, not with the bend beside it', async () => {
    const folder = tempDir();
    const drawing = new Content();
    drawing.pen(0xff7f00, 0.1);
    for (const y of [40, 80, 120]) {
      // A band pipe, a riser disc at its end, and the bend's wedge beside it.
      drawing.polyline(rect(120, y, 160, 4), 'f');
      drawing.polyline(ring(203, y, 3), 'f');
      if (y === 80) drawing.polyline(ring(203, y, 3), 'f');
      drawing.polyline(
        [
          [205.5, y - 2],
          [212, y - 2],
          [205.5, y + 4],
        ],
        'f',
      );
    }
    drawing.text('SCALE 1:100', 20, 170, 10);
    writeFileSync(
      join(folder, 'discs.pdf'),
      buildPdf([{ width: 260, height: 190, content: drawing }]),
    );
    const ran = await runBinary(
      ['symbols', 'discs.pdf', '--layer', '(no layer)@#ff7f00'],
      folder,
    );
    assert.equal(ran.code, 0, ran.stdout);
    const doc = body(ran.stdout);
    const disc = rowsOf(doc, 'symbols').find(
      (r) => r.shape === 'filled circle',
    );
    assert.equal(disc?.count, 3, ran.stdout);
    assert.equal(disc?.size, '0.2 x 0.2 m');
  });

  it('names heads by their shape where no legend names them, and leaves their band pipe out', async () => {
    const folder = tempDir();
    const drawing = new Content();
    drawing.pen(0x9230eb, 0.3);
    const u = Math.SQRT1_2;
    // Six upright heads, each a ring with four rays out to its corners, on a
    // pipe drawn as a filled band in their colour, in pieces from head to head.
    const xs = [60, 120, 180, 240, 300, 360];
    for (const x of xs) {
      drawing.polyline(ring(x, 100, 3), 's');
      for (const [dx, dy] of [
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ] as Array<[number, number]>)
        drawing.line(
          x + dx * u * 3.5,
          100 + dy * u * 3.5,
          x + dx * u * 6,
          100 + dy * u * 6,
        );
    }
    for (let i = 0; i + 1 < xs.length; i++)
      drawing.polyline(
        rect(((xs[i] as number) + (xs[i + 1] as number)) / 2, 100, 54, 3),
        'f',
      );
    // Three pendent heads: a disc in a ring, with six small triangles round
    // it that do not touch it.
    for (const x of [90, 210, 330]) {
      drawing.polyline(ring(x, 180, 2.4), 'f');
      drawing.polyline(ring(x, 180, 3), 's');
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3;
        const at = (r: number, turn: number): [number, number] => [
          x + r * Math.cos(a + turn),
          180 + r * Math.sin(a + turn),
        ];
        drawing.polyline([at(4.2, -0.15), at(4.2, 0.15), at(5.6, 0)], 's');
      }
    }
    drawing.text('SCALE 1:100', 20, 240, 10);
    writeFileSync(
      join(folder, 'heads.pdf'),
      buildPdf([{ width: 420, height: 260, content: drawing }]),
    );
    const ran = await runBinary(
      ['symbols', 'heads.pdf', '--layer', '(no layer)@#9230eb'],
      folder,
    );
    assert.equal(ran.code, 0, ran.stdout);
    const doc = body(ran.stdout);
    assert.equal(doc.summary, '9 symbols in 2 kinds, most frequent first');
    assert.deepEqual(
      rowsOf(doc, 'symbols').map((r) => [r.shape, r.size, r.count]),
      [
        ['circle with rays', '0.3 x 0.3 m', 6],
        ['filled circle with rays', '0.4 x 0.35 m', 3],
      ],
    );
  });

  it('leaves level tags out of the counts, and names chambers and pits by their depth labels', async () => {
    const folder = tempDir();
    const drawing = new Content();
    // Four chambers: a disc with a smaller disc drawn on it, in the system's
    // colour, each with a black ring round it.
    const xs = [80, 200, 320, 440];
    for (const x of xs) {
      drawing.pen(0xce6700, 0.3);
      drawing.polyline(ring(x, 80, 14), 'f');
      drawing.polyline(ring(x, 80, 8.5), 'f');
      drawing.pen(0x000000, 0.3).polyline(ring(x, 80, 14), 's');
    }
    // Two depth labels with a leader to their chamber, one written beside
    // its chamber, and one chamber with none.
    for (const x of [80, 200]) {
      drawing.text('H=55', x - 45, 52, 8);
      drawing.line(x - 28, 50, x - 14 * Math.SQRT1_2, 80 - 14 * Math.SQRT1_2);
    }
    drawing.text('H=60', 336, 84, 8);
    // A pit with its depth written inside it.
    drawing.pen(0xff7f00, 0.3).polyline(rect(580, 80, 74, 50), 'f');
    drawing.text('H=190', 570, 84, 8);
    // Three level tags, each a top level over an invert level on a white
    // mask: the levels of the pipe at that point.
    for (const x of [100, 250, 400]) {
      drawing.pen(0xffffff, 0.3).polyline(rect(x + 24, 201, 52, 22), 'f');
      drawing.text('T.L. = -5.82', x, 200, 8);
      drawing.text('I.L. = -5.98', x, 210, 8);
    }
    drawing.text('SCALE 1:100', 20, 280, 10);
    writeFileSync(
      join(folder, 'pits.pdf'),
      buildPdf([{ width: 680, height: 300, content: drawing }]),
    );
    const ran = await runBinary(
      ['symbols', 'pits.pdf', '--by', 'style', '--save', 'pits.json'],
      folder,
    );
    assert.equal(ran.code, 0, ran.stdout);
    const doc = body(ran.stdout);
    assert.match(
      String(doc.level_tags),
      /^3 level tags \(T\.L\.\/I\.L\., 3 of them pairs\): pipe levels, not manholes, drains or fixtures\. 3 groups drawn round them are left out of the counts$/,
    );
    assert.match(String(doc.depth_labels), /^4 of 4 depth labels \(H=\)/);
    const rows = rowsOf(doc, 'symbols');
    assert.ok(
      rows.every((r) => !String(r.layer).includes('#ffffff')),
      ran.stdout,
    );
    const chambers = rows.find(
      (r) => r.layer === '(no layer)@#ce6700' && r.shape === 'filled circle',
    );
    assert.deepEqual(
      [chambers?.size, chambers?.count, chambers?.with_depth],
      ['1 x 1 m', 4, 3],
    );
    const pit = rows.find((r) => r.layer === '(no layer)@#ff7f00');
    assert.deepEqual(
      [pit?.shape, pit?.count, pit?.with_depth],
      ['filled rectangle', 1, 1],
    );
    assert.match(
      String(doc.chambers),
      /^filled circle 1 x 1 m on \(no layer\)@#ce6700: 3 of 4 with a depth; filled rectangle/,
    );
    const saved = JSON.parse(readFileSync(join(folder, 'pits.json'), 'utf8'));
    assert.deepEqual(
      saved.places
        .filter((p: { depth?: string }) => p.depth)
        .map((p: { depth: string }) => p.depth)
        .sort(),
      ['H=190', 'H=55', 'H=55', 'H=60'],
    );
    assert.equal(saved.level_tags.length, 3);
    assert.equal(saved.level_tags[0].levels, 'T.L. = -5.82 / I.L. = -5.98');
    const tagged = await runBinary(['tags', 'pits.pdf'], folder);
    assert.equal(tagged.code, 0, tagged.stdout);
    const tags = body(tagged.stdout);
    assert.match(
      String(tags.level_tags),
      /^3 level tags \(T\.L\.\/I\.L\., 3 of them pairs\): pipe levels at a point, not fixtures, manholes or drains$/,
    );
    assert.match(String(tags.depth_labels), /^4 depth labels \(H=\)/);
  });

  it('counts symbols by kind', async () => {
    const doc = await ok('symbols', 'plan.pdf', '--layer', 'SYMBOLS');
    assert.equal(doc.summary, '6 symbols in 2 kinds, most frequent first');
    assert.deepEqual(rowsOf(doc, 'symbols'), [
      {
        shape: 'square',
        size: '0.2 x 0.2 m',
        parts: 1,
        count: EXPECT.squares,
        first_at: '400,320',
      },
      {
        shape: 'triangle with dot',
        size: '0.36 x 0.31 m',
        parts: 2,
        count: EXPECT.triangles,
        first_at: '420,380',
      },
    ]);
  });

  it('writes a picture, and replaces one only when told to', async () => {
    const doc = await ok(
      'render',
      'plan.pdf',
      '--layer',
      'SEWER',
      '--layer',
      'RAIN',
      '--region',
      '50,150,700,650',
      '--labels',
      '--grid',
      '--out',
      'crop.svg',
    );
    assert.equal(doc.wrote, join(dir, 'crop.svg'));
    assert.match(String(doc.picture), /^1600 x 1231 px, \d+ bytes$/);
    assert.match(String(doc.shows), /^2 layers, \d+ strokes, \d+ labels$/);
    const svg = readFileSync(join(dir, 'crop.svg'), 'utf8');
    assert.match(svg, /^<svg /);
    assert.match(svg, /stroke="#ff00ff"/);
    assert.match(svg, />Ø160-1%</);
    await fails('exists', 1, 'render', 'plan.pdf', '--out', 'crop.svg');
    await ok('render', 'plan.pdf', '--out', 'crop.svg', '--force');
    assert.ok(existsSync(join(dir, 'crop.svg')));
  });

  it('writes PNG previews with a 1568 px long side in either orientation', async () => {
    for (const [file, region, width, height] of [
      ['wide.PNG', '50,150,700,650', 1568, 1206],
      ['tall.png', '50,150,550,800', 1206, 1568],
      ['square.png', '50,150,550,650', 1568, 1568],
      ['small.png', '50,150,700,650', 130, 100],
    ] as const) {
      const args = [
        'render',
        'plan.pdf',
        '--layer',
        'SEWER',
        '--region',
        region,
        '--labels',
        '--grid',
        '--width',
        file === 'small.png' ? '130' : '8000',
        '--out',
        file,
      ];
      const doc = await ok(...args);
      const png = readFileSync(join(dir, file));
      assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.equal(png.toString('ascii', 12, 16), 'IHDR');
      assert.equal(png.readUInt32BE(16), width);
      assert.equal(png.readUInt32BE(20), height);
      assert.ok(withinImageBounds(width, height), `${width} x ${height} px`);
      assert.equal(doc.picture, `${width} x ${height} px, ${png.length} bytes`);
      assert.match(
        String(doc.shows),
        /^1 layer, [1-9]\d* strokes?, [1-9]\d* labels?$/,
      );
      assert.doesNotMatch(JSON.stringify(doc.help), /resvg/);
    }
    await fails('exists', 1, 'render', 'plan.pdf', '--out', 'tall.png');
    await ok('render', 'plan.pdf', '--out', 'tall.png', '--force');
  });
});

describe('help reference', () => {
  it('shows the same detailed help for every command in a single TOON document', async () => {
    const top = await ok('help');
    const all = await ok('help', '--all');
    const commands = rowsOf(all, 'commands');
    assert.deepEqual(
      commands.map((entry) => entry.command),
      rowsOf(top, 'commands').map((entry) => entry.command),
    );
    for (const entry of commands.slice(1)) {
      const name = String(entry.command).replace(/^drawing-axi /, '');
      const single = await ok('help', name);
      assert.deepEqual(entry, single);
      if (
        rowsOf(single, 'flags').some((f) =>
          String(f.flag).startsWith('--save '),
        )
      ) {
        assert.ok(single.saved_json, name);
      }
    }
    await fails('usage', 2, 'help', 'render', '--all');
  });

  it('documents the differing JSON shapes and optional fields', async () => {
    const measure = (await ok('help', 'measure')).saved_json;
    const runs = (await ok('help', 'runs')).saved_json;
    const labels = (await ok('help', 'labels')).saved_json;
    assert.match(JSON.stringify(measure), /from: \[number, number\]/);
    assert.match(JSON.stringify(measure), /size: string \| null/);
    assert.match(JSON.stringify(runs), /from: string/);
    assert.match(JSON.stringify(labels), /--sizes/);
    assert.match(JSON.stringify(labels), /--each/);
    assert.match(JSON.stringify(labels), /stored\?: string \| null/);
  });
});

describe('errors', () => {
  it('refuses what it cannot read, and says what to do', async () => {
    await fails('not_found', 1, 'info', 'missing.pdf');
    const notPdf = await fails('not_pdf', 1, 'info', 'notes.txt');
    assert.match(String(notPdf.message), /not a PDF/);
    const locked = await fails('encrypted', 1, 'layers', 'locked.pdf');
    assert.match(String(locked.message), /qpdf --decrypt/);
    const page = await fails('no_page', 1, 'info', 'plan.pdf', '--page', '9');
    assert.equal(page.pages, 2);
    await fails('scale_unknown', 1, 'scale', 'scan.pdf');
  });

  it('names an unknown layer and suggests near ones', async () => {
    const doc = await fails(
      'unknown_layer',
      1,
      'measure',
      'plan.pdf',
      '--layer',
      'SEW',
    );
    assert.match(
      String(doc.message),
      /no layer named `SEW`\. Layers that contain it: SEWER\./,
    );
    const lower = await ok(
      'measure',
      'plan.pdf',
      '--layer',
      'sewer',
      '--region',
      PLAN,
    );
    assert.equal(
      rowsOf(lower, 'groups')[0]?.length_m,
      43,
      'case is forgiven when unambiguous',
    );
  });

  it('refuses bad input as a usage error', async () => {
    await fails('usage', 2, 'frobnicate');
    await fails('usage', 2, 'info');
    await fails('usage', 2, 'info', 'plan.pdf', 'extra.pdf');
    await fails('usage', 2, 'layers', 'plan.pdf', '--bogus');
    await fails('usage', 2, 'layers', 'plan.pdf', '--limit', '0');
    await fails(
      'usage',
      2,
      'layers',
      'plan.pdf',
      '--limit',
      '5',
      '--limit',
      '6',
    );
    await fails('usage', 2, 'layers', 'plan.pdf', '--region', '1,2,3');
    await fails('usage', 2, 'labels', 'plan.pdf', '--match', '(');
    await fails('usage', 2, 'labels', 'plan.pdf', '--source', 'pencil');
    await fails('usage', 2, 'measure', 'plan.pdf');
    await fails('usage', 2, 'measure', 'plan.pdf', '--group', 'sewer');
    await fails(
      'usage',
      2,
      'measure',
      'plan.pdf',
      '--layer',
      'SEWER',
      '--scale',
      'big',
    );
    await fails('usage', 2, 'symbols', 'plan.pdf');
    await fails('usage', 2, 'symbols', 'plan.pdf', '--by', 'color');
    await fails('usage', 2, 'render', 'plan.pdf');
    await fails('usage', 2, 'render', 'plan.pdf', '--out', 'picture.jpg');
    await fails(
      'usage',
      2,
      'render',
      'plan.pdf',
      '--out',
      'oversized.png',
      '--grid',
      '--region',
      `0,0,${'9'.repeat(400)},100`,
    );
  });

  it('stops at the deadline it is given', async () => {
    const late = await runBinary(['layers', 'plan.pdf'], dir, {
      COMIS_DEADLINE: '1000000000000',
    });
    assert.equal(body(late.stdout).code, 'timed_out');
    assert.equal(late.code, 1);
    // The time is the shell call's: more time is not the caller's to give,
    // and a command started in the background keeps the time it started with.
    const said = String(body(late.stdout).message);
    assert.match(said, /This shell call's time ran out\./);
    assert.match(
      said,
      /Run each sheet's command in its own call, in the foreground: a command started in the background keeps the time of the call that started it\./,
    );
    assert.doesNotMatch(said, /more time|in a worker/);
    const odd = await runBinary(['layers', 'plan.pdf'], dir, {
      COMIS_DEADLINE: 'soon',
    });
    assert.equal(body(odd.stdout).code, 'usage');
    assert.equal(odd.code, 2);
    const fine = await runBinary(['layers', 'plan.pdf'], dir, {
      COMIS_DEADLINE: String(Date.now() + 60_000),
    });
    assert.equal(fine.code, 0);
  });

  it('shows a long note cut, and whole with --full', async () => {
    const cut = await ok('labels', 'plan.pdf', '--source', 'note');
    const shown = String(rowsOf(cut, 'labels')[0]?.text);
    assert.match(
      shown,
      new RegExp(
        ` … \\(truncated, ${REVIEW_NOTE.length} code points total; use --full to see all\\)$`,
      ),
    );
    const whole = await ok('labels', 'plan.pdf', '--source', 'note', '--full');
    assert.equal(rowsOf(whole, 'labels')[0]?.text, REVIEW_NOTE);
  });
});

describe('what a worker found hard', () => {
  it('says which layers have ink on the page, and how to read another page', async () => {
    const r = await run('info', 'plan.pdf', '--page', '2');
    const doc = body(r.stdout);
    assert.equal(
      doc.layers,
      '0 with ink on this page, 9 in the file (1 switched off)',
    );
    assert.match(
      String((doc.notes as string[])[0]),
      /^No line on this page is on a layer/,
    );
    const first = await run('info', 'plan.pdf');
    assert.match(
      first.stdout,
      /drawing-axi info <file\.pdf> --page <n>` for another of the 2 pages/,
    );
  });

  it('measures ink that is on no layer by the name it is listed under', async () => {
    const layers = await ok('layers', 'plan.pdf', '--page', '2');
    assert.equal(rowsOf(layers, 'layers')[0]?.layer, '(no layer)');
    const doc = await ok(
      'runs',
      'plan.pdf',
      '--page',
      '2',
      '--layer',
      '(no layer)',
    );
    assert.deepEqual(
      rowsOf(doc, 'runs').map((r) => r.length_m),
      [3.53],
    );
  });

  it("takes a group name in the legend's own words", async () => {
    const doc = await ok(
      'measure',
      'plan.pdf',
      '--group',
      'צנרת מים כבוי אש (F)=FIRE',
      '--group',
      'rain water=RAIN',
      '--region',
      PLAN,
    );
    assert.deepEqual(
      rowsOf(doc, 'groups').map((g) => [g.group, g.length_m]),
      [
        ['צנרת מים כבוי אש (F)', 15],
        ['rain water', 12],
      ],
    );
    const noName = await fails(
      'usage',
      2,
      'measure',
      'plan.pdf',
      '--group',
      '=FIRE',
    );
    assert.match(String(noName.message), /--group takes <name>=<layer>/);
    const long = await fails(
      'usage',
      2,
      'measure',
      'plan.pdf',
      '--group',
      `${'x'.repeat(61)}=FIRE`,
    );
    assert.match(String(long.message), /A group name is 1 to 60 characters/);
  });

  it('says how many size labels found a run, and what area was read', async () => {
    const all = await ok('measure', 'plan.pdf', ...GROUPS);
    assert.equal(
      all.size_labels,
      '4 of 4 size labels in the area sit on a measured run',
    );
    assert.match(String(all.settings), /; inside the region only$/);
    // Alone, the fire line still takes nothing from the rain label it crosses.
    const fire = await ok(
      'measure',
      'plan.pdf',
      '--layer',
      'FIRE',
      '--exclude',
      '1000,0,1400,900',
    );
    assert.equal(
      fire.size_labels,
      '0 of 4 size labels in the area sit on a measured run; the others belong to pipe that is not in these groups, or fit no run',
    );
    assert.match(
      String(fire.settings),
      /; whole sheet outside 1 excluded box$/,
    );
    assert.equal(rowsOf(fire, 'sizes')[0]?.size, 'unsized');
  });

  it("gives the legend's box, which leaves its samples out of a takeoff", async () => {
    const legend = await ok('legend', 'plan.pdf');
    assert.equal(legend.box, '1050,93,1360,202');
    const doc = await ok(
      'measure',
      'plan.pdf',
      '--layer',
      'SEWER',
      '--exclude',
      String(legend.box),
    );
    assert.equal(rowsOf(doc, 'groups')[0]?.length_m, 43);
  });

  it('saves the lines a workbook quotes, so nothing is retyped', async () => {
    await ok('measure', 'plan.pdf', ...GROUPS, '--save', 'm.json');
    const m = JSON.parse(readFileSync(join(dir, 'm.json'), 'utf8'));
    assert.equal(
      m.scale.text,
      '1:100, 27.78 pt per m (stated ratio, refined by the scale bar)',
    );
    assert.match(
      m.settings_text,
      /^pieces up to 8 mm apart on paper are joined/,
    );
    assert.equal(
      m.size_labels,
      '4 of 4 size labels in the area sit on a measured run',
    );
    await ok('scale', 'plan.pdf', '--save', 's.json');
    assert.equal(
      JSON.parse(readFileSync(join(dir, 's.json'), 'utf8')).plotted_at,
      '98% of the stated scale',
    );
    await ok('layers', 'plan.pdf', '--region', PLAN, '--save', 'l.json');
    const l = JSON.parse(readFileSync(join(dir, 'l.json'), 'utf8'));
    assert.equal(
      l.layers.find((row: { layer: string }) => row.layer === 'SEWER').run_m,
      43,
    );
    assert.equal(l.layers[0]._sort, undefined);
  });

  it('shows the stored text only where decoding changed it', async () => {
    const doc = await ok(
      'labels',
      'plan.pdf',
      '--region',
      '200,80,700,120',
      '--each',
      '--full',
    );
    assert.deepEqual(
      rowsOf(doc, 'labels').map((r) => [r.text, r.stored]),
      [
        ['פתח 200X20 ס"מ', 'p,j 02X002 x"n'],
        ['l=15.90', null],
        ['(HDPE)', ')EPDH('],
      ],
    );
  });
});

describe('what real sheets showed', () => {
  it('joins a line across the wider breaks left for its linetype letters', async () => {
    const doc = await ok('runs', 'odd.pdf', '--layer', 'HYDRANT');
    assert.deepEqual(
      rowsOf(doc, 'runs').map((r) => [r.length_m, r.pieces]),
      [[14, 4]],
    );
    assert.match(
      String(doc.settings),
      /^pieces up to 8 mm apart on paper are joined, and up to 16 mm where a linetype letter sits in the break;/,
    );
    // A smaller gap leaves the letter breaks out of reach.
    const tight = await ok(
      'runs',
      'odd.pdf',
      '--layer',
      'HYDRANT',
      '--gap',
      '5',
    );
    assert.equal(rowsOf(tight, 'runs').length, 4);
    const layers = await ok('layers', 'odd.pdf', '--match', 'HYDRANT');
    assert.equal(rowsOf(layers, 'layers')[0]?.run_m, 14);
  });

  it('gives a coded label only to the group named by that code', async () => {
    const named = await ok(
      'measure',
      'plan.pdf',
      '--group',
      'W=WATER@#0000ff',
      '--group',
      'rain=RAIN',
      '--region',
      PLAN,
    );
    assert.match(
      String(named.settings),
      /; labels coded W go only to the groups of those names;/,
    );
    assert.deepEqual(
      rowsOf(named, 'sizes').map((r) => [r.group, r.size, r.length_m]),
      [
        ['W', '3"', 9],
        ['rain', 'Ø110', 12],
      ],
    );
    // Name another group W: the label is written in a break of the water
    // line, so it still sizes that line. The group named W takes only
    // labels coded W, so the rain label no longer sizes the rain line.
    const other = await ok(
      'measure',
      'plan.pdf',
      '--group',
      'W=RAIN',
      '--group',
      'pipes=WATER@#0000ff',
      '--region',
      PLAN,
    );
    assert.deepEqual(
      rowsOf(other, 'sizes').map((r) => [r.group, r.size, r.length_m]),
      [
        ['W', 'unsized', 12],
        ['pipes', '3"', 9],
      ],
    );
  });

  it('gives a label in a break of a line to that line, whatever the groups are called', async () => {
    // The legend shows water in cyan, so a worker names that colour W. The
    // label W-3" is written in a break of the blue line.
    const doc = await ok(
      'measure',
      'plan.pdf',
      '--group',
      'W=WATER@#00ffff',
      '--group',
      'blue=WATER@#0000ff',
      '--region',
      PLAN,
    );
    assert.deepEqual(
      rowsOf(doc, 'sizes').map((r) => [r.group, r.size, r.length_m]),
      [
        ['W', 'unsized', 3],
        ['blue', '3"', 9],
      ],
    );
    assert.deepEqual(rowsOf(doc, 'sized_by'), [
      {
        group: 'blue',
        size: '3"',
        label: 'W-3"',
        off_mm: 0,
        labelled_m: 9,
        runs: 1,
      },
    ]);
    assert.equal(doc.labels_apart, undefined);
  });

  it('shows which label sized what, and saves it with exact lengths', async () => {
    const doc = await ok('measure', 'plan.pdf', ...GROUPS, '--save', 'e.json');
    assert.deepEqual(rowsOf(doc, 'sized_by'), [
      {
        group: 'sewer',
        size: 'Ø160',
        label: 'Ø160-1%',
        off_mm: 0,
        labelled_m: 20,
        runs: 1,
      },
      {
        group: 'sewer',
        size: 'Ø200',
        label: 'Ø200-1%',
        off_mm: 0,
        labelled_m: 8,
        runs: 1,
      },
      {
        group: 'rain',
        size: 'Ø110',
        label: 'Ø110-2%',
        off_mm: 0,
        labelled_m: 12,
        runs: 1,
      },
      {
        group: 'water',
        size: '3"',
        label: 'W-3"',
        off_mm: 0,
        labelled_m: 9,
        runs: 1,
      },
    ]);
    const saved = JSON.parse(readFileSync(join(dir, 'e.json'), 'utf8'));
    assert.deepEqual(saved.labels, doc.sized_by);
    assert.deepEqual(
      saved.runs.map((r: { label: string | null }) => r.label),
      ['Ø160-1%', null, 'Ø200-1%', null, 'Ø110-2%', null, 'W-3"'],
    );
    // A fire line of 15 m exactly, kept to a thousandth of a metre.
    assert.equal(saved.groups[2].length_m, 15);
    assert.equal(
      saved.sizes.every((r: { length_m: number }) =>
        Number.isInteger(Math.round(r.length_m * 1000)),
      ),
      true,
    );
  });

  it('lists a coded label that names a size but sits apart from the pipe', async () => {
    const doc = await ok(
      'measure',
      'odd.pdf',
      '--group',
      'HF=HYDRANT',
      '--save',
      'h.json',
    );
    assert.deepEqual(
      rowsOf(doc, 'sizes').map((r) => [r.group, r.size, r.length_m]),
      [['HF', 'unsized', 14]],
    );
    assert.deepEqual(rowsOf(doc, 'labels_apart'), [
      { group: 'HF', size: '4"', label: 'HF-Ø4"', labels: 1 },
    ]);
    const saved = JSON.parse(readFileSync(join(dir, 'h.json'), 'utf8'));
    assert.deepEqual(saved.labels_apart, doc.labels_apart);
    // A group that is not named by the code does not claim the label.
    const plain = await ok('measure', 'odd.pdf', '--group', 'hydrant=HYDRANT');
    assert.equal(plain.labels_apart, undefined);
  });

  it('takes a layer whose name holds a plus sign, alone or joined to another', async () => {
    const one = await ok('measure', 'odd.pdf', '--group', 'x=A+B');
    assert.deepEqual(
      rowsOf(one, 'groups').map((r) => [r.group, r.length_m]),
      [['x', 5]],
    );
    const two = await ok('measure', 'odd.pdf', '--group', 'x=C+A+B');
    assert.equal(rowsOf(two, 'groups')[0]?.length_m, 8);
    const none = await fails(
      'unknown_layer',
      1,
      'measure',
      'odd.pdf',
      '--group',
      'x=A+Z',
    );
    assert.match(String(none.message), /no layer named `A`/);
  });

  it('pairs a tag with a size written in font text, and saves every place', async () => {
    const doc = await ok('tags', 'odd.pdf', '--loose', '--save', 't.json');
    assert.deepEqual(rowsOf(doc, 'tags'), [
      { series: 'R', size: '4"', frame: 'none', count: 1, legend: null },
      { series: 'R', size: 'Ø110', frame: 'none', count: 1, legend: null },
    ]);
    const saved = JSON.parse(readFileSync(join(dir, 't.json'), 'utf8'));
    assert.deepEqual(
      [...saved.places].sort((a: { tag: string }, b: { tag: string }) =>
        a.tag.localeCompare(b.tag),
      ),
      [
        { tag: 'R1', series: 'R', size: '4"', frame: 'none', x: 600, y: 200 },
        {
          tag: 'R2',
          series: 'R',
          size: 'Ø110',
          frame: 'none',
          x: 700,
          y: 200,
        },
      ],
    );
  });

  it('groups symbols layer by layer, and saves where each one is', async () => {
    const doc = await ok(
      'symbols',
      'plan.pdf',
      '--layer',
      'SYMBOLS',
      '--layer',
      'RAIN',
      '--save',
      'y.json',
    );
    const rows = rowsOf(doc, 'symbols');
    // Every row names its layer, and a layer's symbols are counted alone.
    assert.deepEqual(
      rows.filter((r) => r.layer === 'SYMBOLS').map((r) => [r.shape, r.count]),
      [
        ['square', 4],
        ['triangle with dot', 2],
      ],
    );
    assert.ok(rows.every((r) => r.layer === 'SYMBOLS' || r.layer === 'RAIN'));
    const saved = JSON.parse(readFileSync(join(dir, 'y.json'), 'utf8'));
    assert.equal(
      saved.places.filter((p: { layer: string }) => p.layer === 'SYMBOLS')
        .length,
      6,
    );
    // With one layer the column is left out.
    const single = await ok('symbols', 'plan.pdf', '--layer', 'SYMBOLS');
    assert.equal(rowsOf(single, 'symbols')[0]?.layer, undefined);
    assert.deepEqual(saved.places[0], {
      layer: 'SYMBOLS',
      shape: 'square',
      size: '0.2 x 0.2 m',
      parts: 1,
      x: 400,
      y: 320,
    });
    assert.equal(saved.symbols[0].parts, 1);
    assert.equal(saved.symbols[0].shape, 'square');
  });

  it("lists only the drawing's own layers when asked", async () => {
    const all = await ok('layers', 'plan.pdf', '--region', PLAN);
    const own = await ok('layers', 'plan.pdf', '--region', PLAN, '--own');
    const names = (doc: Record<string, unknown>) =>
      rowsOf(doc, 'layers').map((r) => String(r.layer));
    assert.ok(names(all).includes('XREF|Walls'));
    assert.ok(!names(own).includes('XREF|Walls'));
    assert.equal(names(own).length, names(all).length - 1);
  });
});

describe('what a real level showed', () => {
  it('says when a group joins much further at a wider gap, and takes a gap for one group', async () => {
    const doc = await ok('measure', 'odd.pdf', '--group', 'W=WIDE');
    assert.equal(rowsOf(doc, 'groups')[0]?.length_m, 5.1);
    assert.equal(
      doc.gaps,
      'group W: at 12 mm its pieces join into 8 m, not 5.1 m; its dashes may be farther apart than --gap. Check with `drawing-axi runs`, then pass --group-gap W=12',
    );
    const wide = await ok(
      'measure',
      'odd.pdf',
      '--group',
      'W=WIDE',
      '--group-gap',
      'W=12',
    );
    assert.equal(rowsOf(wide, 'groups')[0]?.length_m, 8);
    assert.equal(wide.gaps, undefined);
    assert.match(
      String(wide.settings),
      /; group W joins pieces up to 12 mm apart;/,
    );
    const bad = await fails(
      'usage',
      2,
      'measure',
      'odd.pdf',
      '--group',
      'W=WIDE',
      '--group-gap',
      'X=12',
    );
    assert.match(String(bad.message), /names no group/);
  });

  it('leaves out linetype letters plotted beside their pipe, and says so', async () => {
    const doc = await ok(
      'measure',
      'odd.pdf',
      '--group',
      'S=SPR',
      '--save',
      's.json',
    );
    assert.deepEqual(
      rowsOf(doc, 'groups').map((r) => [r.group, r.length_m, r.runs]),
      [['S', 6, 1]],
    );
    assert.match(
      String(doc.settings),
      /; 1 run that rides along another, 5.9 m, left out as linetype lettering;/,
    );
    const runs = await ok('runs', 'odd.pdf', '--layer', 'SPR');
    assert.equal(rowsOf(runs, 'runs').length, 1);
  });

  it('saves the layers of each group and every label that found no run', async () => {
    await ok(
      'measure',
      'odd.pdf',
      '--group',
      'sewer=SEW',
      '--group',
      'x=A+B',
      '--save',
      'u.json',
    );
    const saved = JSON.parse(readFileSync(join(dir, 'u.json'), 'utf8'));
    assert.deepEqual(
      saved.groups.map((g: { group: string; layers: string[] }) => [
        g.group,
        g.layers,
      ]),
      [
        ['sewer', ['SEW']],
        ['x', ['A+B']],
      ],
    );
    assert.ok(
      saved.unplaced.some(
        (l: { label: string; x: number; y: number }) =>
          l.label === 'Ø160-1%' && l.x === 625 && l.y === 187,
      ),
    );
  });

  it('says what an unknown flag with a space in it means, without echoing it', async () => {
    const doc = await fails(
      'usage',
      2,
      'measure',
      'odd.pdf',
      '--group a=SEW --group b=C',
    );
    assert.match(String(doc.message), /The flag held a space/);
    assert.doesNotMatch(String(doc.message), /a=SEW/);
  });

  it('says how many more size labels a wider reach would place', async () => {
    const doc = await ok('measure', 'odd.pdf', '--group', 'sewer=SEW');
    assert.equal(rowsOf(doc, 'sizes')[0]?.size, 'unsized');
    assert.match(
      String(doc.size_labels),
      /; 1 more sits 2\.505 mm from a run\. Try --reach 2\.505 and check sized_by$/,
    );
    const near = await ok(
      'measure',
      'odd.pdf',
      '--group',
      'sewer=SEW',
      '--reach',
      '2.505',
    );
    assert.deepEqual(
      rowsOf(near, 'sizes').map((r) => [r.size, r.length_m]),
      [['Ø160', 8]],
    );
    assert.doesNotMatch(String(near.size_labels), /more sits/);
  });
});

describe('sizes written alone', () => {
  it('uses them with --plain only when no tag claims them', async () => {
    const args = [
      'measure',
      'odd.pdf',
      '--group',
      'grey=GREY',
      '--group',
      't=TAGLINE',
    ];
    const sizes = async (...more: string[]) =>
      rowsOf(await ok(...args, ...more), 'sizes').map((r) => [r.group, r.size]);
    assert.deepEqual(await sizes(), [
      ['grey', 'unsized'],
      ['t', 'unsized'],
    ]);
    // The size beside the grey line is its own; the one beside the other
    // line is riser R2's, and stays the tag's.
    assert.deepEqual(await sizes('--plain'), [
      ['grey', 'Ø63'],
      ['t', 'unsized'],
    ]);
    const tags = await ok('tags', 'odd.pdf', '--loose', '--full');
    assert.ok(rowsOf(tags, 'tags').some((r) => r.tags === 'R2'));
    // A size written alone sizes a group named by a code; a fixture's label
    // with its sizes in it sizes nothing.
    const coded = await ok(
      'measure',
      'odd.pdf',
      '--group',
      'CW=CWL',
      '--group',
      'grey=GREY',
      '--plain',
    );
    assert.deepEqual(
      rowsOf(coded, 'sized_by').map((r) => [r.group, r.label]),
      [
        ['CW', 'Ø32'],
        ['grey', 'Ø63'],
      ],
    );
  });
});

describe('a sheet whose drawing is a picture', () => {
  it('says so, and gives no advice to measure by colour', async () => {
    const doc = await ok('info', 'picture.pdf');
    assert.equal(doc.pictures, '4, covering 100% of the page');
    const notes = doc.notes as string[];
    assert.equal(notes.length, 1);
    assert.match(
      notes[0] as string,
      /^Pictures cover 100% of this page: the drawing is a picture\. A pipe drawn in a picture is not a line, so it is not measured\. `render` draws the pictures, and `render --region <x0,y0,x1,y1> --zoom <n>` reads part of one sharply\. Ask for the PDF plotted from the CAD file, not a print of it\.$/,
    );
    // The plan sheet has no pictures and no such line.
    const plan = await ok('info', 'plan.pdf');
    assert.equal(plan.pictures, undefined);
  });

  it('says one thing of a plot that draws some lines as pixels', async () => {
    const file = join(tempDir(), 'plotted.pdf');
    writeFileSync(file, pictureDrawing(24));
    const notes = (await ok('info', file)).notes as string[];
    assert.equal(notes.length, 1);
    const note = notes[0] as string;
    assert.match(note, /^Pictures cover 100% of this page under real text/);
    assert.match(note, /it is a plot, not a scan/);
    assert.match(note, /in a region with erase_ink/);
    // It is the plot already: another one would draw the same pixels.
    assert.doesNotMatch(note, /[Aa]sk for the PDF/);
  });

  it('warns when lengths are measured on it', async () => {
    const doc = await ok(
      'measure',
      'picture.pdf',
      '--group',
      'grid=(no layer)',
    );
    assert.equal(
      doc.pictures,
      'pictures cover 100% of the page; pipes drawn in them are not measured',
    );
    // The grid: four lines of 500 points and three of 700, at 1:100.
    assert.equal(rowsOf(doc, 'groups')[0]?.length_m, 144.6);
    const plan = await ok('measure', 'plan.pdf', ...GROUPS);
    assert.equal(plan.pictures, undefined);
  });

  it('shows where the pictures are in a rendering', async () => {
    const doc = await ok(
      'render',
      'picture.pdf',
      '--out',
      'picture.svg',
      '--force',
    );
    assert.match(String(doc.wrote), /picture\.svg$/);
    const svg = readFileSync(join(dir, 'picture.svg'), 'utf8');
    assert.equal(svg.match(/class="picture"/g)?.length, 4);
    // The lines are drawn over the pictures.
    assert.ok(svg.indexOf('class="picture"') < svg.indexOf('stroke="#ff8888"'));
  });
});

describe('pipe edges, scale bars and mixed legend colours', () => {
  const metre = (72 / 25.4) * 10;

  it('measures one centre line for a pipe drawn as two edges', async () => {
    const c = new Content();
    c.layer('PIPE').pen(0x008000, 0.5);
    for (const y of [80, 200]) {
      c.line(40, y, 40 + 25 * metre, y);
      c.line(40, y + 4, 40 + 25 * metre, y + 4);
    }
    c.end();
    c.text('SCALE 1:100', 40, 30);
    const file = join(tempDir(), 'two-edge.pdf');
    writeFileSync(file, buildPdf([{ width: 900, height: 400, content: c }]));
    const doc = await ok('measure', file, '--layer', 'PIPE');
    assert.equal(rowsOf(doc, 'groups')[0]?.length_m, 50);
    assert.match(String(doc.settings), /edge pairs: 2 joined/);
  });

  it('confirms a shrunk bar from a bare dimension with oblique ticks', async () => {
    const ptm = metre * 2 * 0.953;
    const c = new Content().text('SCALE 1:50', 40, 20);
    const bl = 5 * ptm;
    c.line(40, 200, 40 + bl, 200).line(40, 206, 40 + bl, 206);
    for (let k = 0; k < 10; k += 2)
      for (const offset of [0.25, 0.5, 0.75]) {
        const x = 40 + (k + offset) * (bl / 10);
        c.line(x, 201, x, 205);
      }
    c.text('0', 36, 190, 6).text('5m', 40 + bl - 10, 190, 6);
    const x0 = 40;
    const x1 = x0 + 2.9 * ptm;
    c.line(x0, 280, x1, 280)
      .line(x0 - 4, 284, x0 + 4, 276)
      .line(x1 - 4, 284, x1 + 4, 276)
      .text('2.90', (x0 + x1) / 2 - 10, 272, 8);
    const file = join(tempDir(), 'shrunk-bar.pdf');
    writeFileSync(file, buildPdf([{ width: 900, height: 400, content: c }]));
    const doc = await ok('scale', file);
    assert.equal(doc.pt_per_m, 54.028);
    assert.equal(doc.scale_dimension_label, '2.90');
    assert.match(String(doc.basis), /confirmed by a dimension/);
    assert.equal(doc.plotted_at, '95.3% of the stated scale');
  });

  it('names a legend colour and warns when a layer mixes colours', async () => {
    const c = new Content();
    c.layer('PRESS').pen(0xff00ff, 1.5);
    c.line(40, 80, 40 + 60 * metre, 80);
    c.pen(0x000000, 0.8);
    c.line(40, 160, 40 + 40 * metre, 160);
    c.line(40, 167, 40 + 40 * metre, 167);
    c.end();
    c.layer('PRESS').pen(0xff00ff, 1.5).line(1900, 300, 1960, 300).end();
    c.text('PRESSURE MAIN', 1980, 304, 8);
    c.layer('COLD').pen(0x00ffff, 1.5).line(1900, 330, 1960, 330).end();
    c.text('COLD SUPPLY', 1980, 334, 8);
    c.layer('FIRE').pen(0xff0000, 1.5).line(1900, 360, 1960, 360).end();
    c.text('FIRE SUPPLY', 1980, 364, 8);
    c.text('SCALE 1:100', 40, 30);
    const file = join(tempDir(), 'two-colours.pdf');
    writeFileSync(file, buildPdf([{ width: 2400, height: 500, content: c }]));
    const legend = await ok('legend', file);
    assert.match(String(legend.help), /PRESS@#ff00ff/);
    const mixed = await ok(
      'measure',
      file,
      '--layer',
      'PRESS',
      '--exclude',
      String(legend.box),
    );
    assert.equal(rowsOf(mixed, 'groups')[0]?.length_m, 100);
    assert.equal(
      mixed.colours,
      'PRESS: #ff00ff 60 m, #000000 40 m; the legend names #ff00ff',
    );
    const one = await ok(
      'measure',
      file,
      '--group',
      'main=PRESS@#ff00ff',
      '--exclude',
      String(legend.box),
    );
    assert.equal(rowsOf(one, 'groups')[0]?.length_m, 60);
    assert.equal(one.colours, undefined);
  });
});
