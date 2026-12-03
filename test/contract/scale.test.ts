// Sheets at 1:100 that also carry text the scale is easy to misread from: pipe
// sizes in inches, and a template bar captioned with another ratio.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import {
  barOnlySheet,
  halfInchSheet,
  templateBarSheet,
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
