// A `summary --legend` box that cuts off a row of the sheet's legend must not
// make that row's pipe vanish: the pipe drawn in the row's layer and colour
// is listed under `unassigned` with its metres, the sample itself left out,
// and the check `legend rows left out` names the row. Two conventions, both
// made up: systems on layers of their own, the cut row a black layer, as
// walls are drawn (styledLayerSheet), and systems told apart by colour on no
// layers, the cut row a colour drawn for under a metre, or drainage
// (plumbingSheet). Sheets lacking the feature: a box round every row, a sheet
// with no legend, and no --legend at all.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import type { Content } from '../fixtures/pdf.ts';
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

/** Boxes round every row, and round all but the last one drawn. */
const LAYERS = { all: '890,125,1150,230', cut: '890,125,1150,205' };
const COLOURS = { all: '890,125,1150,260', cut: '890,125,1150,232' };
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

  it('lists the pipe of a colour it cuts off however short (colours)', async () => {
    const doc = await ok('summary', 'colours.pdf', '--legend', COLOURS.cut);
    const row = rowsOf(doc, 'unassigned').find(
      (u) => u.selector === '(no layer)@#a000a0',
    );
    assert.equal(row?.length_m, VENT_M);
    assert.match(
      String(checkOf(doc)?.detail),
      /leaves out 1 row of the sheet's legend: Vent pipe \(\(no layer\)@#a000a0\) 0\.8 m/,
    );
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
    it(`asks about its pipe by the row's name, with its metres (${lang})`, async () => {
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
      assert.match(String(ask?.text), /Rainwater/);
      assert.match(String(ask?.text), /--legend/);
    });
});
