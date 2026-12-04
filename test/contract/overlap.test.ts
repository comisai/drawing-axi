// `overlap` from outside: a building drawn at 1:50 and turned on its sheet is
// placed on the general plan at 1:100, and each system's pipe drawn on both
// is counted once. A building the plan does not show is not placed.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  buildingSheet,
  ENLARGED,
  enlargedBay,
  generalPlan,
  hallPlan,
  OVERLAP,
  oneLineDetail,
  oneLinePlan,
  otherBuilding,
} from '../fixtures/overlap.ts';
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
const near = (actual: unknown, expected: number, what: string, by = 0.3) =>
  assert.ok(
    Math.abs(Number(actual) - expected) <= by,
    `${what}: ${actual}, expected ${expected}`,
  );

before(() => {
  dir = realpathSync(fixtureFolder());
  writeFileSync(join(dir, 'site.pdf'), generalPlan());
  writeFileSync(join(dir, 'building.pdf'), buildingSheet());
  writeFileSync(join(dir, 'elsewhere.pdf'), otherBuilding());
  writeFileSync(join(dir, 'site-lines.pdf'), generalPlan({ lines: true }));
  writeFileSync(
    join(dir, 'building-lines.pdf'),
    buildingSheet({ lines: true }),
  );
  writeFileSync(
    join(dir, 'site-as-indicated.pdf'),
    generalPlan({ asIndicated: true }),
  );
  writeFileSync(
    join(dir, 'building-25.pdf'),
    buildingSheet({ misCaptioned: true }),
  );
  writeFileSync(join(dir, 'one-line-plan.pdf'), oneLinePlan());
  writeFileSync(join(dir, 'one-line.pdf'), oneLineDetail());
  writeFileSync(join(dir, 'hall.pdf'), hallPlan());
  writeFileSync(join(dir, 'bay.pdf'), enlargedBay());
});

const system = (rows: Array<Record<string, unknown>>, color: string) => {
  const row = rows.find((r) => String(r.system).startsWith(color));
  assert.ok(row, `${color} in ${JSON.stringify(rows)}`);
  return row;
};

describe('overlap', () => {
  it('places a turned 1:50 sheet on the 1:100 plan and states the fit', async () => {
    const doc = await ok('overlap', 'site.pdf', 'building.pdf');
    const [sheet] = rowsOf(doc, 'sheets');
    assert.ok(sheet);
    assert.equal(sheet.placed, 'yes');
    near(sheet.turn, OVERLAP.turn, 'turn', 0.1);
    assert.match(String(sheet.close), /^\d+%$/);
    assert.ok(
      Number.parseInt(String(sheet.close), 10) >= 80,
      String(sheet.close),
    );
    const fits = doc.fits as string[];
    assert.match(fits[0] ?? '', /scale 0\.5000 \(stated 0\.5000\)/);
    assert.match(fits[0] ?? '', /turned 30° anticlockwise/);
    assert.match(fits[0] ?? '', /RMS \d/);
  });

  it('gives per system the pipe drawn on both, and the net length', async () => {
    const doc = await ok('overlap', 'site.pdf', 'building.pdf');
    const rows = rowsOf(doc, 'systems');
    for (const want of [OVERLAP.sewer, OVERLAP.water]) {
      const row = system(rows, want.color);
      near(row.general_m, want.general, `${want.color} general`);
      near(row.detail_m, want.detail, `${want.color} detail`);
      near(row.shared_m, want.shared, `${want.color} shared`);
      near(row.only_m, want.only, `${want.color} only`);
      near(row.net_m, want.net, `${want.color} net`);
    }
    assert.match(
      String(doc.summary),
      /^1 detail sheet of 1 placed on site\.pdf: 60 of 70 m .*net 100 m = general 90 m \+ 10 m on the details only/,
    );
    assert.match(String(doc.net), /count the general sheet whole/);
    assert.match(String(doc.settings), /within 2 mm/);
  });

  it('nets a second sheet against the first as well as the plan', async () => {
    const doc = await ok('overlap', 'site.pdf', 'building.pdf', 'building.pdf');
    const sheets = rowsOf(doc, 'sheets');
    near(sheets[0]?.only_m, OVERLAP.sewer.only + OVERLAP.water.only, 'first');
    near(sheets[1]?.only_m, 0, 'second');
    const rows = rowsOf(doc, 'systems');
    near(system(rows, OVERLAP.sewer.color).net_m, OVERLAP.sewer.net, 'net');
  });

  it('does not place a building the plan does not show', async () => {
    const doc = await ok('overlap', 'site.pdf', 'elsewhere.pdf');
    const [sheet] = rowsOf(doc, 'sheets');
    assert.equal(sheet?.placed, 'no');
    assert.equal(sheet?.shared_m, null);
    assert.match(String(doc.summary), /^0 detail sheets of 1 placed/);
    assert.match(
      String(doc.summary),
      /Not placed, and left out of net: elsewhere\.pdf/,
    );
    const help = String(
      (await run('overlap', 'site.pdf', 'elsewhere.pdf')).stdout,
    );
    assert.match(help, /drawing-axi scale/);
  });

  it('nets pipes drawn as lines, by layer, and takes named groups', async () => {
    const doc = await ok('overlap', 'site-lines.pdf', 'building-lines.pdf');
    const rows = rowsOf(doc, 'systems');
    const sewer = rows.find((r) => String(r.system).startsWith('SEWER@'));
    assert.ok(sewer, JSON.stringify(rows));
    near(sewer.only_m, OVERLAP.sewer.only, 'sewer only');
    near(sewer.shared_m, OVERLAP.sewer.shared, 'sewer shared');
    const named = await ok(
      'overlap',
      'site-lines.pdf',
      'building-lines.pdf',
      '--group',
      'sewer=SEWER',
      '--layer',
      'WATER',
    );
    const groups = rowsOf(named, 'systems');
    assert.deepEqual(groups.map((r) => r.system).sort(), ['WATER', 'sewer']);
    const water = groups.find((r) => r.system === 'WATER');
    near(water?.net_m, OVERLAP.water.net, 'water net');
  });

  it('writes every run with its place on both sheets to --save', async () => {
    await ok('overlap', 'site.pdf', 'building.pdf', '--save', 'o.json');
    const saved = JSON.parse(readFileSync(join(dir, 'o.json'), 'utf8'));
    assert.equal(saved.general.file, 'site.pdf');
    assert.equal(saved.details[0].placed, true);
    near(saved.details[0].fit.turn_deg, OVERLAP.turn, 'turn', 0.1);
    near(saved.details[0].fit.scale, OVERLAP.scale, 'scale', 0.002);
    near(saved.totals.net_m, 100, 'net');
    near(saved.totals.only_m, 10, 'only');
    const branch = saved.runs.find(
      (r: { shared_m: number; length_m: number }) =>
        Math.abs(r.length_m - 6) < 0.3,
    );
    assert.ok(branch, 'the detail-only branch');
    near(branch.shared_m, 0, 'branch shared');
    assert.equal(branch.at_from.length, 2);
  });

  it('places an enlarged bay whose grid lines and pipes are cut at its edge', async () => {
    const doc = await ok(
      'overlap',
      'hall.pdf',
      'bay.pdf',
      '--group',
      `D=(no layer)@${ENLARGED.drain.color}`,
    );
    const [sheet] = rowsOf(doc, 'sheets');
    assert.ok(sheet);
    assert.equal(sheet.placed, 'yes');
    near(sheet.turn, 0, 'turn', 0.05);
    const [drain] = rowsOf(doc, 'systems');
    near(drain?.general_m, ENLARGED.drain.general, 'drain general');
    near(drain?.detail_m, ENLARGED.drain.detail, 'drain detail');
    near(drain?.shared_m, ENLARGED.drain.shared, 'drain shared');
    near(drain?.only_m, 0, 'drain only');
    near(drain?.net_m, ENLARGED.drain.net, 'drain net');
  });

  it('refuses a missing detail sheet and an unknown flag', async () => {
    const r = await run('overlap', 'site.pdf');
    assert.equal(r.code, 2);
    assert.match(r.stdout, /code: usage/);
    assert.match(r.stdout, /<detail\.pdf>/);
    const bad = await run('overlap', 'site.pdf', 'building.pdf', '--near', 'x');
    assert.equal(bad.code, 2);
  });
});

describe('overlap on a general sheet that states no scale', () => {
  it('reads the general scale from where a detail fits', async () => {
    const doc = await ok(
      'overlap',
      'site-as-indicated.pdf',
      'building.pdf',
      '--save',
      'as-indicated.json',
    );
    assert.equal(
      doc.general,
      'site-as-indicated.pdf, 1:100 from the fit of building.pdf (stated 1:50) at 0.5000',
    );
    const [sheet] = rowsOf(doc, 'sheets');
    assert.equal(sheet?.placed, 'yes');
    const rows = rowsOf(doc, 'systems');
    near(
      system(rows, OVERLAP.water.color).shared_m,
      OVERLAP.water.shared,
      'water',
    );
    near(
      system(rows, OVERLAP.sewer.color).shared_m,
      OVERLAP.sewer.shared,
      'sewer',
    );
    const saved = JSON.parse(
      readFileSync(join(dir, 'as-indicated.json'), 'utf8'),
    );
    assert.equal(saved.general.scale.ratio, 100);
    assert.equal(saved.general.scale.basis, 'fit');
    assert.match(
      saved.general.scale.text,
      /^1:100 from the fit of building\.pdf/,
    );
  });

  it('refuses when no detail fits, and when the details disagree', async () => {
    const none = await run('overlap', 'site-as-indicated.pdf', 'elsewhere.pdf');
    assert.equal(none.code, 1);
    assert.match(none.stdout, /code: scale_unknown/);
    assert.match(none.stdout, /no detail sheet fits on it closely enough/);
    const two = await run(
      'overlap',
      'site-as-indicated.pdf',
      'building.pdf',
      'building-25.pdf',
    );
    assert.equal(two.code, 1);
    assert.match(
      two.stdout,
      /fits disagree: building\.pdf reads 1:100 and building-25\.pdf reads 1:200/,
    );
  });

  it('summary still refuses the general sheet, and names overlap as the way', async () => {
    const doc = await ok('summary', 'site-as-indicated.pdf');
    const check = rowsOf(doc, 'checks').find((c) => c.check === 'scale');
    assert.equal(check?.result, 'fail');
    assert.match(String(check?.detail), /title block gives it as indicated/);
    const help = JSON.stringify(doc.help);
    assert.match(help, /drawing-axi overlap <file\.pdf> <detail\.pdf>/);
    const scale = await run('scale', 'site-as-indicated.pdf');
    assert.equal(scale.code, 1);
    assert.match(
      scale.stdout,
      /gives the scale as indicated: run `drawing-axi overlap/,
    );
  });
});

describe('overlap of a fit that collapses', () => {
  it('does not place a detail whose lines all lie on one general line', async () => {
    const doc = await ok('overlap', 'one-line-plan.pdf', 'one-line.pdf');
    const [sheet] = rowsOf(doc, 'sheets');
    assert.equal(sheet?.placed, 'no');
    assert.equal(sheet?.shared_m, null);
    const fits = doc.fits as string[];
    assert.match(
      fits[0] ?? '',
      /not placed: the fit collapsed: check the sheet's direction and scale$/,
    );
    assert.match(
      String(doc.summary),
      /Not placed, and left out of net: one-line\.pdf/,
    );
  });
});
