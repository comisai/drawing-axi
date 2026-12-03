// Sheets at 1:100 that also carry text the scale is easy to misread from: pipe
// sizes in inches, and a template bar captioned with another ratio.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import {
  barOnlySheet,
  DETAIL_VIEW,
  detailViewSheet,
  halfInchSheet,
  TWO_PLANS,
  templateBarSheet,
  twoPlansSheet,
  viewRatioSheet,
} from '../fixtures/scale.ts';
import { readWorkbook } from '../fixtures/xlsx.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const scale = async (file: string) => {
  const r = await runBinary(['scale', file], dir);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.stderr, '');
  return body(r.stdout);
};

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'half-inch.pdf'), halfInchSheet());
  writeFileSync(join(dir, 'template-bar.pdf'), templateBarSheet());
  writeFileSync(join(dir, 'views.pdf'), viewRatioSheet());
  writeFileSync(join(dir, 'bar-only.pdf'), barOnlySheet());
  writeFileSync(join(dir, 'detail-view.pdf'), detailViewSheet());
  writeFileSync(join(dir, 'two-plans.pdf'), twoPlansSheet());
});

describe('a stated scale among look-alikes', () => {
  it('does not read 1/2" pipe sizes as a 1:2 scale', async () => {
    const doc = await scale('half-inch.pdf');
    assert.equal(doc.scale, '1:100');
    assert.equal(doc.pt_per_m, 28.346);
    assert.equal(doc.stated, '1:100');
  });

  it('measures an architectural inch-to-foot caption in metres', async () => {
    const file = 'inch-scale.pdf';
    const c = new Content();
    c.text(`1/8" = 1'-0"`, 30, 35);
    c.layer('Spur').line(30, 70, 174, 70).end();
    writeFileSync(
      join(dir, file),
      buildPdf([{ width: 240, height: 160, content: c }]),
    );
    const doc = await scale(file);
    assert.equal(doc.scale, '1:96');
    assert.equal(doc.pt_per_m, 29.528);
    assert.equal(doc.stated, '1:96');
    const r = await runBinary(['measure', file, '--layer', 'Spur'], dir);
    assert.equal(r.code, 0, r.stdout);
    // Two inches on paper represent sixteen feet, or 4.8768 metres.
    assert.equal(rowsOf(body(r.stdout), 'groups')[0]?.length_m, 4.9);
  });

  it('takes the title block over a template bar caption', async () => {
    const doc = await scale('template-bar.pdf');
    assert.equal(doc.scale, '1:100');
    assert.equal(doc.pt_per_m, 28.346);
    assert.equal(doc.stated, '1:100');
    assert.equal(doc.conflict, undefined);
  });

  it('uses the ratio nearest the largest view and names the others', async () => {
    const doc = await scale('views.pdf');
    assert.equal(doc.scale, '1:50');
    assert.equal(doc.stated, '1:50, 1:25');
    assert.equal(doc.conflict, 'the sheet also states 1:25');
    assert.match(String(doc.basis), /the sheet also states 1:25/);
  });

  it('refuses a graphic bar caption when the sheet states no view scale', async () => {
    const r = await runBinary(['scale', 'bar-only.pdf'], dir);
    assert.equal(r.code, 1, r.stdout);
    assert.equal(r.stderr, '');
    const doc = body(r.stdout);
    assert.equal(doc.code, 'scale_unknown');
    assert.match(String(doc.message), /VISUAL SCALE 1:50/);
    assert.match(String(doc.message), /not the view's scale/);
  });
});

describe('lengths on a sheet with a detail at another scale', () => {
  it('flags length rows and lets the caller isolate the main view', async () => {
    const c = new Content();
    c.layer('Feed').pen(0x1166bb).line(20, 80, 200, 80);
    c.line(600, 270, 720, 270).end();
    c.text('Scale 1:80', 20, 48).text('1:20', 600, 240);
    const file = 'detail.pdf';
    writeFileSync(
      join(dir, file),
      buildPdf([{ width: 800, height: 380, content: c }]),
    );
    for (const [command, table, args] of [
      ['layers', 'layers', []],
      ['runs', 'runs', ['--layer', 'Feed']],
      ['measure', 'groups', ['--layer', 'Feed']],
      ['summary', 'systems', ['--xlsx', 'mixed.xlsx']],
    ] as const) {
      const r = await runBinary(
        [command, file, ...args, '--save', 'mixed.json'],
        dir,
      );
      assert.equal(r.code, 0, r.stdout);
      const doc = body(r.stdout);
      const saved = JSON.parse(readFileSync(join(dir, 'mixed.json'), 'utf8'));
      for (const data of [doc, saved]) {
        const row = rowsOf(data, table)[0];
        assert.match(String(row?.scale_warning), /1:80/);
        assert.equal(typeof (row?.length_m ?? row?.run_m), 'number');
      }
      assert.match(String(doc.scale), /1:20/);
    }
    const systems = readWorkbook(
      readFileSync(join(dir, 'mixed.xlsx')),
    ).sheets.get('Systems');
    assert.ok(systems?.[0]?.includes('scale_warning'));
    const cropped = await runBinary(
      ['measure', file, '--layer', 'Feed', '--region', '0,0,300,160'],
      dir,
    );
    const detail = await runBinary(
      [
        'measure',
        file,
        '--layer',
        'Feed',
        '--region',
        '550,200,780,320',
        '--scale',
        '1:20',
      ],
      dir,
    );
    assert.equal(detail.code, 0, detail.stdout);
    assert.match(String(body(detail.stdout).scale), /also states 1:80/);
    assert.equal(rowsOf(body(detail.stdout), 'groups')[0]?.length_m, 0.8);
    assert.equal(cropped.code, 0, cropped.stdout);
    assert.equal(rowsOf(body(cropped.stdout), 'groups')[0]?.length_m, 5.1);
  });
});

describe('a detail captioned with its own scale', () => {
  it('keeps the plan scale for the sheet, however near the detail sits', async () => {
    const doc = await scale('detail-view.pdf');
    assert.equal(doc.scale, '1:100');
    assert.equal(doc.pt_per_m, 28.346);
    assert.equal(doc.stated, '1:100, 1:20');
    assert.equal(doc.conflict, 'the sheet also states 1:20');
  });

  it('totals the plan alone and lists the detail apart at its own scale', async () => {
    const r = await runBinary(
      ['summary', 'detail-view.pdf', '--xlsx', 'detail.xlsx'],
      dir,
    );
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.match(String(doc.scale), /^1:100, /);
    assert.match(
      String(doc.summary),
      /^1:100; 1 system 25 m; detail at 1:20 7 m apart;/,
    );
    const systems = rowsOf(doc, 'systems');
    assert.equal(systems.length, 1);
    assert.equal(systems[0]?.length_m, 25);
    assert.equal(systems[0]?.scale_warning, undefined);
    const apart = rowsOf(doc, 'apart');
    assert.equal(apart.length, 1);
    assert.equal(
      apart[0]?.view,
      'detail at 1:20, not in the total (enlargement of part of the plan)',
    );
    assert.equal(apart[0]?.length_m, DETAIL_VIEW.detailMetres);
    assert.equal(apart[0]?.caption, 'Detail K2 to K3 | Scale 1:20');
    const one = rowsOf(doc, 'checks').find((row) => row.check === 'one scale');
    assert.equal(one?.result, 'pass');
    assert.match(String(one?.detail), /1:20.*left out of the total/);
    const book = readWorkbook(readFileSync(join(dir, 'detail.xlsx'))).sheets;
    assert.ok(book.get('Apart')?.[0]?.includes('caption'));
  });

  it('measures two plans at two scales each at its own scale', async () => {
    const r = await runBinary(['summary', 'two-plans.pdf'], dir);
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.match(String(doc.scale), /^1:100, /);
    assert.equal(rowsOf(doc, 'systems')[0]?.length_m, TWO_PLANS.ground);
    assert.equal(rowsOf(doc, 'systems')[0]?.scale_warning, undefined);
    const apart = rowsOf(doc, 'apart');
    assert.equal(apart.length, 1);
    assert.equal(
      apart[0]?.view,
      'view at 1:50, not in the total (a separate view at its own scale)',
    );
    assert.equal(apart[0]?.length_m, TWO_PLANS.roof);
  });

  it('keeps the warning when it cannot tell which view is the detail', async () => {
    // The detail's caption sits between the plan and the detail, nearest
    // the plan: neither view can be given to it.
    const c = new Content();
    c.text('Scale 1:100', 48, 62);
    c.pen(0x00943d, 2).line(85, 265, 85 + 10 * 28.346, 265);
    c.line(85, 400, 85 + 2 * 141.732, 400);
    c.text('Detail A | Scale 1:20', 85, 300);
    writeFileSync(
      join(dir, 'unsure.pdf'),
      buildPdf([{ width: 1280, height: 800, content: c }]),
    );
    const r = await runBinary(['summary', 'unsure.pdf'], dir);
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.match(String(doc.summary), /\(provisional\)/);
    assert.equal(doc.apart, undefined);
    assert.match(String(rowsOf(doc, 'systems')[0]?.scale_warning), /1:20/);
    const one = rowsOf(doc, 'checks').find((row) => row.check === 'one scale');
    assert.equal(one?.result, 'fail');
  });

  it('flags every run the detail draws', async () => {
    const r = await runBinary(
      ['runs', 'detail-view.pdf', '--layer', '(no layer)'],
      dir,
    );
    assert.equal(r.code, 0, r.stdout);
    const runs = rowsOf(body(r.stdout), 'runs');
    assert.ok(runs.length >= 2, r.stdout);
    for (const run of runs) assert.match(String(run.scale_warning), /1:20/);
  });

  it('gives the plan length once the caller leaves the detail out', async () => {
    const r = await runBinary(
      [
        'measure',
        'detail-view.pdf',
        '--layer',
        '(no layer)',
        '--exclude',
        DETAIL_VIEW.detailBox,
      ],
      dir,
    );
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.match(String(doc.scale), /^1:100, /);
    const total = DETAIL_VIEW.plan.reduce((sum, m) => sum + m, 0);
    assert.equal(rowsOf(doc, 'groups')[0]?.length_m, total);
  });
});
