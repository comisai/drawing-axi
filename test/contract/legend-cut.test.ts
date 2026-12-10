// A `summary --legend` box that cuts off a row of the sheet's legend must not
// make that row's pipe vanish: the pipe drawn in the row's layer and colour
// is listed under `unassigned` with its metres, the sample itself left out,
// and the check `legend rows left out` names the row. Two conventions, both
// made up: systems on layers of their own, the cut row a black layer, as
// walls are drawn (styledLayerSheet), and systems told apart by colour on no
// layers, the cut row a colour drawn for under a metre, or drainage
// (plumbingSheet), and filled bands named by swatches (bandSheet). Sheets lacking the feature: a box round every row, a sheet
// with no legend, and no --legend at all.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { band } from '../fixtures/sample.ts';
import {
  PLUMBING,
  plumbingSheet,
  STYLED,
  styledLayerSheet,
} from '../fixtures/summary.ts';
import { body, type Ran, rowsOf, runBinary, tempDir } from '../helpers.ts';

type Json = Record<string, unknown>;
let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  return body(r.stdout);
};
const saved = (file: string): Json =>
  JSON.parse(readFileSync(join(dir, file), 'utf8'));

const CHECK = 'legend rows left out';
const checkOf = (doc: Json) =>
  (doc.checks as Json[]).find((c) => c.check === CHECK);

/** Points per metre at 1:100. */
const M100 = ((72 / 25.4) * 1000) / 100;
/** The vent: a short run in the plan and the legend's last row. */
const VENT_M = 0.8;
const vent = (c: Content): void => {
  c.pen(0xa000a0, 0.7);
  c.line(900, 250, 950, 250);
  c.line(400, 470, 400 + VENT_M * M100, 470);
  c.grey(0, 1);
  c.text('Vent pipe', 960, 253, 9);
};

/** The line vent of a 1:50 band sheet, shorter than its own swatch. */
const LINE_VENT_M = 0.35;
/** A band stub, too short for `measure --bands` to make a group of. */
const STUB_M = 0.25;
/**
 * A plan with no layers whose pipes are filled bands and whose legend rows
 * are swatches, the vent's the last: its pipe is under 1 m, a band at 1:100
 * or, at 1:50, a line or a stub of band. `colours` more lines are in colours no row names.
 */
const bandSheet = (vent: 'band' | 'line' | 'stub', colours = 0): Buffer => {
  const m1 = vent === 'band' ? M100 : 2 * M100;
  const c = new Content();
  c.grey(0, 0.5);
  c.polyline(
    [
      [60, 110],
      [800, 110],
      [800, 620],
      [60, 620],
    ],
    's',
  );
  c.grey(0, 1).text('LEGEND', 900, 100, 11);
  for (const [i, [colour, name, m]] of (
    [
      [0x0040d9, 'Cold water', 10],
      [0xd91a1a, 'Hot water', 8],
      [0x008c33, 'Drainage', 6],
      [
        0xa000a0,
        'Vent pipe',
        { band: VENT_M, line: LINE_VENT_M, stub: STUB_M }[vent],
      ],
    ] as const
  ).entries()) {
    const y = 200 + i * 60;
    c.pen(colour, 0.1);
    // Too short for a run, but for the line's, a run of its own.
    band(c, 900, 140 + i * 26, vent === 'line' ? 924 : 916, 140 + i * 26, 3);
    if (i < 3 || vent !== 'line')
      band(c, 100, y, 100 + m * m1, y, vent === 'stub' ? 2.27 : 3);
    else c.pen(colour, 0.7).line(100, y, 100 + m * m1, y);
    c.grey(0, 1).text(name, 960, 143 + i * 26, 9);
  }
  for (let i = 0; i < colours; i++)
    c.pen(0x40a000 + i * 0x020003, 0.7).line(
      400,
      130 + i * 7,
      600,
      130 + i * 7,
    );
  c.grey(0, 1);
  c.text(`Scale 1:${vent === 'band' ? 100 : 50} at A3`, 900, 690, 9);
  return buildPdf([{ width: 1190.55, height: 841.89, content: c }]);
};

/** Metres of the crowded sheet's overflow line, and how many rows name it. */
const LINE_M = 3;
/**
 * More symbol kinds than one answer prints, and a line whose legend row, if
 * it has a sample, lies under the others: `rows` rows in that one line.
 */
const crowded =
  (rows: number) =>
  (c: Content): void => {
    for (let i = 0; i < 24; i++) {
      c.pen(0x000000 + (i % 4) * 0x200000, 0.5);
      const r = 4 + i * 0.7;
      for (const dy of [0, 45]) {
        const x = 100 + (i % 12) * 34;
        const y = 560 + Math.floor(i / 12) * 100 + dy;
        c.polyline(
          i % 2
            ? [
                [x, y],
                [x + r, y],
                [x + r / 2, y + r],
              ]
            : [
                [x, y],
                [x + r, y],
                [x + r, y + r],
                [x, y + r],
              ],
          's',
        );
      }
    }
    c.pen(0xa000a0, 0.7);
    c.line(400, 470, 400 + LINE_M * M100, 470);
    for (let i = 0; i < Math.max(1, rows); i++) {
      if (rows) c.pen(0xa000a0, 0.7).line(900, 250 + i * 18, 950, 250 + i * 18);
      c.grey(0, 1).text(`Vent pipe ${'ABCDEF'[i]}`, 960, 253 + i * 18, 9);
    }
  };

/** Boxes round every row, and round all but the last one drawn. */
const LAYERS = { all: '890,125,1150,230', cut: '890,125,1150,205' };
const COLOURS = { all: '890,125,1150,260', cut: '890,125,1150,232' };
/** All but the band sheet's vent. */
const BANDS_CUT = '890,125,1150,204';
/** Cold and hot water only: drainage and the rows under it are cut off. */
const TWO_ROWS = '890,125,1150,178';

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'layers.pdf'), styledLayerSheet({ rain: true }));
  writeFileSync(join(dir, 'twice.pdf'), styledLayerSheet({ rain: 'twice' }));
  writeFileSync(
    join(dir, 'no-legend.pdf'),
    styledLayerSheet({ rain: true, legend: false }),
  );
  writeFileSync(join(dir, 'colours.pdf'), plumbingSheet({ extra: vent }));
  for (const vent of ['band', 'line', 'stub'] as const)
    writeFileSync(join(dir, `bands-${vent}.pdf`), bandSheet(vent));
  writeFileSync(join(dir, 'bands-full.pdf'), bandSheet('band', 62));
  for (const n of [0, 1, 5])
    writeFileSync(
      join(dir, `crowded-${n}.pdf`),
      plumbingSheet({ extra: crowded(n) }),
    );
});

describe('summary --legend that cuts off a legend row', () => {
  it('measures every row with a box round them all, and says nothing', async () => {
    const layered = await ok('summary', 'layers.pdf', '--legend', LAYERS.all);
    assert.equal(
      rowsOf(layered, 'systems').find((s) => s.system === 'Rainwater')
        ?.length_m,
      STYLED.rain_m,
    );
    assert.equal(checkOf(layered), undefined);
    const coloured = await ok(
      'summary',
      'colours.pdf',
      '--legend',
      COLOURS.all,
    );
    assert.ok(
      rowsOf(coloured, 'systems').some((s) => s.system === 'Vent pipe'),
    );
    assert.equal(checkOf(coloured), undefined);
  });

  it('lists the pipe of a black layer it cuts off under unassigned, by its layer (layers)', async () => {
    const doc = await ok(
      'summary',
      'layers.pdf',
      '--legend',
      LAYERS.cut,
      '--save',
      'layers.json',
    );
    assert.ok(!rowsOf(doc, 'systems').some((s) => s.system === 'Rainwater'));
    const row = rowsOf(doc, 'unassigned').find(
      (u) => u.selector === 'RW@#000000',
    );
    // The plan's 12 m, without the sample in the legend.
    assert.equal(row?.length_m, STYLED.rain_m);
    assert.equal(row?.layer, 'RW');
    assert.equal((doc.totals as Json).unassigned, STYLED.rain_m);
    const check = checkOf(doc);
    assert.equal(check?.result, 'fail');
    assert.match(
      String(check?.detail),
      /^the --legend box leaves out 1 row of the sheet's legend: Rainwater \(RW@#000000\) 12 m\. Its pipe is in no system and no total, and is listed under unassigned$/,
    );
    assert.deepEqual(saved('layers.json').legend_left_out, [
      { text: 'Rainwater', selector: 'RW@#000000', length_m: STYLED.rain_m },
    ]);
  });

  it('gives the metres of two cut rows drawn in one line once (layers)', async () => {
    const doc = await ok(
      'summary',
      'twice.pdf',
      '--legend',
      LAYERS.cut,
      '--save',
      'twice.json',
    );
    assert.match(
      String(checkOf(doc)?.detail),
      /leaves out 2 rows of the sheet's legend: Rainwater \/ Gutter \(RW@#000000\) 12 m\. Their pipe/,
    );
    assert.deepEqual(saved('twice.json').legend_left_out, [
      {
        text: 'Rainwater / Gutter',
        selector: 'RW@#000000',
        length_m: STYLED.rain_m,
      },
    ]);
  });

  it('names the box round every row as the next step, and that box measures the row', async () => {
    const doc = await ok('summary', 'layers.pdf', '--legend', LAYERS.cut);
    const box = /--legend ([\d.]+,[\d.]+,[\d.]+,[\d.]+)/.exec(
      (doc.help as string[]).join('\n'),
    )?.[1];
    assert.ok(box, JSON.stringify(doc.help));
    const again = await ok('summary', 'layers.pdf', '--legend', box);
    assert.equal(checkOf(again), undefined);
    assert.equal(
      rowsOf(again, 'systems').find((s) => s.system === 'Rainwater')?.length_m,
      STYLED.rain_m,
    );
  });

  for (const [file, cut, m] of [
    ['colours.pdf', COLOURS.cut, VENT_M],
    ['bands-line.pdf', BANDS_CUT, LINE_VENT_M],
    ['bands-stub.pdf', BANDS_CUT, STUB_M],
  ] as const)
    it(`lists the pipe of a colour it cuts off however short (${file})`, async () => {
      const doc = await ok('summary', file, '--legend', cut);
      const row = rowsOf(doc, 'unassigned').find(
        (u) => u.selector === '(no layer)@#a000a0',
      );
      assert.equal(row?.length_m, m);
      assert.match(
        String(checkOf(doc)?.detail),
        /leaves out 1 row of the sheet's legend: Vent pipe \(\(no layer\)@#a000a0\) 0\.\d+ m/,
      );
    });

  it('leaves a band its swatch names in its system, cut row or not (bands)', async () => {
    const doc = await ok('summary', 'bands-band.pdf', '--legend', BANDS_CUT);
    assert.equal(
      rowsOf(doc, 'systems').find((s) => s.system === 'Vent pipe')?.length_m,
      VENT_M,
    );
    assert.equal(doc.unassigned, undefined);
    assert.equal(checkOf(doc), undefined);
  });

  it('names a coloured row it cuts off, its metres those of the plan (colours)', async () => {
    const doc = await ok('summary', 'colours.pdf', '--legend', TWO_ROWS);
    const row = rowsOf(doc, 'unassigned').find((u) =>
      String(u.selector).includes(PLUMBING.colours.drain),
    );
    assert.equal(row?.length_m, PLUMBING.drain_m);
    const detail = String(checkOf(doc)?.detail);
    assert.match(detail, /Drainage/);
    assert.match(detail, /Vent pipe/);
  });

  it('names every row for a box that holds none of them', async () => {
    const doc = await ok('summary', 'layers.pdf', '--legend', '5,5,15,15');
    const detail = String(checkOf(doc)?.detail);
    for (const caption of ['Water', 'Fire main', 'Gas supply', 'Rainwater'])
      assert.ok(detail.includes(`${caption} (`), detail);
    assert.ok(
      rowsOf(doc, 'unassigned').some((u) => u.selector === 'RW@#000000'),
    );
  });

  it('shortens the names of many rows drawn in one line (colours)', async () => {
    const doc = await ok('summary', 'crowded-5.pdf', '--legend', COLOURS.cut);
    assert.match(
      String(checkOf(doc)?.detail),
      /leaves out 5 rows of the sheet's legend: Vent pipe A \/ Vent pipe B \/ … \(\(no layer\)@#a000a0\) 3 m\. Their pipe/,
    );
  });

  it('takes no symbol row off a full answer', async () => {
    const shown = async (file: string) => {
      const doc = await ok('summary', file, '--legend', COLOURS.cut);
      return {
        check: checkOf(doc) !== undefined,
        more: doc.symbols_more,
        symbols: rowsOf(doc, 'symbols').length,
      };
    };
    // The same sheet, its line in the plan but no sample in the legend.
    const plain = await shown('crowded-0.pdf');
    assert.equal(plain.check, false);
    assert.ok(plain.more, 'the sheet is not crowded');
    for (const file of ['crowded-1.pdf', 'crowded-5.pdf'])
      assert.deepEqual(await shown(file), { ...plain, check: true }, file);
  });

  // A colour drawn this long is listed, and its excluded pipe counted, with
  // or without its legend row.
  for (const [file, cut, where, pipe, out] of [
    ['layers.pdf', LAYERS.cut, '440,320,670,440', 'layers', 0],
    ['colours.pdf', COLOURS.cut, '398,466,425,474', 'colours', VENT_M],
  ] as const)
    it(`adds no pipe and no box for a cut row whose pipe --exclude leaves out (${pipe})`, async () => {
      const doc = await ok(
        'summary',
        file,
        '--legend',
        cut,
        '--exclude',
        where,
        '--save',
        `out-${pipe}.json`,
      );
      assert.equal(checkOf(doc), undefined);
      const json = saved(`out-${pipe}.json`);
      assert.equal(json.excluded_m, out);
      // The legend's box and the caller's own.
      assert.match(String(json.measured), /outside 2 excluded boxes$/);
    });

  it('lists such a band where one measure has no room for its system (bands)', async () => {
    const doc = await ok(
      'summary',
      'bands-full.pdf',
      '--legend',
      BANDS_CUT,
      '--full',
    );
    assert.equal(
      rowsOf(doc, 'unassigned').find((u) => u.selector === '(no layer)@#a000a0')
        ?.length_m,
      VENT_M,
    );
    assert.match(String(checkOf(doc)?.detail), /Vent pipe/);
  });

  it('still takes --empties for a band system of a cut row (bands)', async () => {
    const doc = await ok(
      'summary',
      'bands-band.pdf',
      '--legend',
      BANDS_CUT,
      '--exclude',
      '95,370,130,390',
      '--main-view',
      '140,120,790,610',
      '--empties',
      'Vent pipe=a key',
    );
    assert.match(String(doc.excluded_pipe), /^0\.8 m of /);
    assert.equal(checkOf(doc), undefined);
  });

  it('counts the same boxes in measured as without the cut row', async () => {
    await ok(
      'summary',
      'layers.pdf',
      '--legend',
      LAYERS.cut,
      '--save',
      'boxes.json',
    );
    assert.match(
      String(saved('boxes.json').measured),
      /outside 1 excluded box$/,
    );
  });

  it('leaves a cut row whose line a --system takes to that system', async () => {
    const doc = await ok(
      'summary',
      'layers.pdf',
      '--legend',
      LAYERS.cut,
      '--system',
      'Rain=RW',
    );
    assert.equal(checkOf(doc), undefined);
    assert.equal(
      rowsOf(doc, 'systems').find((s) => s.system === 'Rain')?.length_m,
      STYLED.rain_m,
    );
  });

  it('says nothing on a sheet with no legend, or with no --legend', async () => {
    assert.equal(
      checkOf(await ok('summary', 'no-legend.pdf', '--legend', LAYERS.cut)),
      undefined,
    );
    assert.equal(checkOf(await ok('summary', 'layers.pdf')), undefined);
    assert.equal(checkOf(await ok('summary', 'no-legend.pdf')), undefined);
  });
});

describe('bill and a legend row the --legend box cut off', () => {
  for (const lang of ['en', 'he'] as const)
    it(`asks about its pipe with its metres, and names the row last (${lang})`, async () => {
      await ok(
        'summary',
        'layers.pdf',
        '--legend',
        LAYERS.cut,
        '--save',
        `cut-${lang}.json`,
      );
      const doc = await ok(
        'bill',
        `1=cut-${lang}.json`,
        '--lang',
        lang,
        '--xlsx',
        `cut-${lang}.xlsx`,
      );
      const ask = rowsOf(doc, 'answer').find((l) => l.code === 'RW');
      assert.equal(ask?.kind, 'ask');
      assert.match(String(ask?.text), /12 (m|מ')/);
      // The row's name comes last, in a line of its own: no question before
      // it is longer or lower for it.
      assert.doesNotMatch(String(ask?.text), /Rainwater|--legend/);
      const last = rowsOf(doc, 'answer').at(-1);
      assert.equal(last?.kind, 'note');
      assert.match(String(last?.text), /--legend/);
      assert.match(String(last?.text), /RW \(Rainwater\)/);
    });
});
