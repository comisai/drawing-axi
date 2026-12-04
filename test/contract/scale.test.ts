// Sheets at 1:100 that also carry text the scale is easy to misread from: pipe
// sizes in inches, and a template bar captioned with another ratio.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { swatchKey } from '../fixtures/sample.ts';
import {
  barOnlySheet,
  DETAIL_VIEW,
  detailViewSheet,
  halfInchSheet,
  planAndSectionsSheet,
  SECTIONS,
  TWO_PLANS,
  templateBarSheet,
  twoBandPlansSheet,
  twoPlansSheet,
  viewRatioSheet,
} from '../fixtures/scale.ts';
import {
  PLANT_ROOM,
  plantRoomSheet,
  TWO_FLOORS,
  twoFloorsSheet,
  zonesDetailSheet,
  zonesSheet,
} from '../fixtures/summary.ts';
import { readWorkbook } from '../fixtures/xlsx.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const near = (actual: unknown, expected: number) =>
  assert.ok(
    Math.abs(Number(actual) - expected) < 0.2,
    `${actual}, expected ${expected}`,
  );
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
  writeFileSync(
    join(dir, 'two-plans-stray.pdf'),
    twoPlansSheet({ stray: true }),
  );
  writeFileSync(join(dir, 'two-band-plans.pdf'), twoBandPlansSheet());
  writeFileSync(join(dir, 'plant-room.pdf'), plantRoomSheet());
  writeFileSync(join(dir, 'sections.pdf'), planAndSectionsSheet());
  writeFileSync(join(dir, 'two-floors.pdf'), twoFloorsSheet());
  writeFileSync(join(dir, 'zones.pdf'), zonesSheet());
  writeFileSync(join(dir, 'zones-detail.pdf'), zonesDetailSheet());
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
    c.line(600, 270, 720, 270);
    swatchKey(c, 0x1166bb, 660, 20);
    c.end();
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
      /^1:100; 2 systems 25 m; detail at 1:20 7 m apart;/,
    );
    const systems = rowsOf(doc, 'systems');
    assert.equal(systems.length, 2);
    assert.equal(systems[0]?.length_m, 25);
    assert.equal(systems[0]?.scale_warning, undefined);
    const views = rowsOf(doc, 'views');
    assert.equal(views.length, 1);
    assert.equal(
      views[0]?.view,
      'detail at 1:20, not in the total (enlargement of part of the plan)',
    );
    assert.equal(views[0]?.length_m, DETAIL_VIEW.detailMetres);
    assert.equal(views[0]?.caption, 'Detail K2 to K3 | Scale 1:20');
    const one = rowsOf(doc, 'checks').find((row) => row.check === 'one scale');
    assert.equal(one?.result, 'pass');
    assert.match(
      String(one?.detail),
      /detail at 1:20 .*left out of the lengths/,
    );
    const book = readWorkbook(readFileSync(join(dir, 'detail.xlsx'))).sheets;
    assert.ok(book.get('Views')?.[0]?.includes('caption'));
  });

  it('adds a second plan at its own scale to the total', async () => {
    const r = await runBinary(['summary', 'two-plans.pdf'], dir);
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.match(String(doc.scale), /^1:100, /);
    const total = TWO_PLANS.ground + TWO_PLANS.roof;
    assert.match(
      String(doc.summary),
      new RegExp(
        `^1:100; 2 systems ${total} m \\(includes a second plan at 1:50\\);`,
      ),
    );
    const systems = rowsOf(doc, 'systems');
    assert.equal(systems[0]?.length_m, total);
    assert.equal(systems[0]?.scale_warning, undefined);
    const views = rowsOf(doc, 'views');
    assert.equal(views.length, 1);
    assert.equal(views[0]?.view, 'second plan at 1:50, in the total');
    assert.equal(views[0]?.length_m, TWO_PLANS.roof);
    const one = rowsOf(doc, 'checks').find((row) => row.check === 'one scale');
    assert.equal(one?.result, 'pass');
    assert.match(
      String(one?.detail),
      /second plan at 1:50 .*added to the total/,
    );
  });

  it("adds a second plan's symbols at its own size and its floor", async () => {
    const r = await runBinary(['summary', 'two-floors.pdf'], dir);
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    const { ground, roof } = TWO_FLOORS;
    const note = '\\(includes a second plan at 1:50\\)';
    assert.match(
      String(doc.summary),
      new RegExp(
        `^1:100; 2 systems ${ground.drainage_m + roof.drainage_m} m ${note};`,
      ),
    );
    // At the sheet's 1:100 the roof's drains would read 0.6 m, a kind of
    // their own; at the roof's 1:50 they are the ground floor's 0.3 m.
    const symbols = rowsOf(doc, 'symbols');
    assert.equal(symbols.length, 1);
    assert.equal(symbols[0]?.size, '0.3 x 0.3 m');
    assert.equal(symbols[0]?.count, ground.drains + roof.drains);
    assert.match(
      String(doc.area),
      new RegExp(
        `^gross ${ground.area_m2 + roof.area_m2} m², net ${ground.area_m2 + roof.area_m2} m² ${note}`,
      ),
    );
    const rooms = Object.fromEntries(
      rowsOf(doc, 'rooms').map((row) => [
        row.room,
        Math.round(Number(row.area_m2) * 10) / 10,
      ]),
    );
    assert.deepEqual(rooms, TWO_FLOORS.rooms);
    const views = rowsOf(doc, 'views');
    assert.equal(views.length, 1);
    assert.equal(views[0]?.view, 'second plan at 1:50, in the total');
    assert.equal(views[0]?.length_m, roof.drainage_m);
    assert.equal(views[0]?.area_m2, roof.area_m2);
    assert.match(
      String(views[0]?.symbols),
      /^2 circle with cross 0\.3 x 0\.3 m/,
    );
  });

  it("leaves a detail's symbols and floor out of the sheet's", async () => {
    // Alone, area takes the detail's walls, the larger outline on paper.
    const alone = await runBinary(['area', 'plant-room.pdf'], dir);
    assert.equal(alone.code, 0, alone.stdout);
    assert.notEqual(body(alone.stdout).gross_m2, PLANT_ROOM.area_m2);
    const r = await runBinary(['summary', 'plant-room.pdf'], dir);
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(rowsOf(doc, 'systems')[0]?.length_m, PLANT_ROOM.drainage_m);
    const symbols = rowsOf(doc, 'symbols');
    assert.equal(symbols.length, 1);
    assert.equal(symbols[0]?.count, PLANT_ROOM.drains);
    assert.match(
      String(doc.area),
      new RegExp(`^gross ${PLANT_ROOM.area_m2} m²`),
    );
    const rooms = Object.fromEntries(
      rowsOf(doc, 'rooms').map((row) => [
        row.room,
        Math.round(Number(row.area_m2)),
      ]),
    );
    assert.deepEqual(rooms, PLANT_ROOM.rooms);
    const views = rowsOf(doc, 'views');
    assert.equal(views.length, 1);
    assert.match(String(views[0]?.view), /^detail at 1:20, not in the total/);
    assert.equal(views[0]?.length_m, PLANT_ROOM.detail_m);
    assert.match(
      String(views[0]?.symbols),
      new RegExp(`^${PLANT_ROOM.detail_drains} circle with cross`),
    );
  });

  it('gives the same totals with or without a detail beside the plan', async () => {
    const plain = body((await runBinary(['summary', 'zones.pdf'], dir)).stdout);
    const doc = body(
      (await runBinary(['summary', 'zones-detail.pdf'], dir)).stdout,
    );
    // This sheet's legend names no pipe, so its pipe is unassigned.
    for (const key of ['unassigned', 'symbols', 'rooms'])
      assert.deepEqual(rowsOf(doc, key), rowsOf(plain, key), key);
    assert.equal(doc.area, plain.area);
    assert.equal(rowsOf(doc, 'views').length, 1);
  });

  it('keeps the warning when it cannot tell which view is the detail', async () => {
    // The detail's caption sits between the plan and the detail, nearest
    // the plan: neither view can be given to it.
    const c = new Content();
    c.text('Scale 1:100', 48, 62);
    c.pen(0x00943d, 2).line(85, 265, 85 + 10 * 28.346, 265);
    c.line(85, 400, 85 + 2 * 141.732, 400);
    c.text('Detail A | Scale 1:20', 85, 300);
    swatchKey(c, 0x00943d, 1100, 40);
    writeFileSync(
      join(dir, 'unsure.pdf'),
      buildPdf([{ width: 1280, height: 800, content: c }]),
    );
    const r = await runBinary(['summary', 'unsure.pdf'], dir);
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.match(String(doc.summary), /\(provisional\)/);
    assert.equal(doc.views, undefined);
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

describe("a summary's saved JSON, beside views at their own scale", () => {
  type Saved = Record<'sizes' | 'runs' | 'systems' | 'views', Row[]>;
  type Row = Record<string, unknown>;
  const saved = async (file: string) => {
    const out = file.replace('.pdf', '.json');
    const r = await runBinary(['summary', file, '--save', out], dir);
    assert.equal(r.code, 0, r.stdout);
    const text = readFileSync(join(dir, out), 'utf8');
    return { text, doc: JSON.parse(text) as Saved, shown: body(r.stdout) };
  };
  const metres = (list: Row[]) =>
    Math.round(list.reduce((t, r) => t + Number(r.length_m), 0) * 100) / 100;
  const ofSecondPlan = (list: Row[]) => list.filter((r) => 'note' in r);

  it("lists a second plan's runs with their scale and a note", async () => {
    const { text, doc } = await saved('two-plans.pdf');
    const total = TWO_PLANS.ground + TWO_PLANS.roof;
    assert.equal(metres(doc.runs), total);
    assert.equal(metres(doc.sizes), total);
    assert.equal(metres(doc.systems), total);
    const second = ofSecondPlan(doc.runs);
    assert.equal(metres(second), TWO_PLANS.roof);
    for (const run of second) {
      assert.equal(run.scale, '1:50');
      assert.equal(run.note, 'second plan at 1:50, in the total');
      assert.equal(run.group, doc.systems[0]?.system);
    }
    // The plan's own runs are at the sheet's scale and say nothing more.
    for (const run of doc.runs.filter((r) => !('note' in r)))
      assert.equal(run.scale, undefined);
    assert.doesNotMatch(text, /scale_warning/);
  });

  it('keeps a detail in its own list, out of runs and sizes', async () => {
    const { text, doc } = await saved('detail-view.pdf');
    const total = DETAIL_VIEW.plan.reduce((sum, m) => sum + m, 0);
    assert.equal(metres(doc.runs), total);
    assert.equal(metres(doc.sizes), total);
    assert.deepEqual(ofSecondPlan(doc.runs), []);
    assert.deepEqual(
      doc.views.map((v) => [v.view, v.length_m]),
      [
        [
          'detail at 1:20, not in the total (enlargement of part of the plan)',
          DETAIL_VIEW.detailMetres,
        ],
      ],
    );
    assert.doesNotMatch(text, /scale_warning/);
  });

  it('keeps the warning on every length where the summary keeps it', async () => {
    const { doc, shown } = await saved('two-plans-stray.pdf');
    assert.match(String(shown.summary), /\(provisional\)/);
    const warning = rowsOf(shown, 'systems')[0]?.scale_warning;
    assert.match(String(warning), /1:100 used/);
    assert.ok(ofSecondPlan(doc.runs).length, 'second plan runs are listed');
    for (const row of [...doc.systems, ...doc.sizes, ...doc.runs])
      assert.equal(row.scale_warning, warning);
  });

  it("adds a second plan's band width to its size", async () => {
    const { doc } = await saved('two-band-plans.pdf');
    const total = TWO_PLANS.ground + TWO_PLANS.roof;
    assert.equal(doc.sizes.length, 1, JSON.stringify(doc.sizes));
    near(doc.sizes[0]?.length_m, total);
    near(doc.sizes[0]?.width_m, total);
    near(metres(doc.runs), total);
    near(metres(ofSecondPlan(doc.runs)), TWO_PLANS.roof);
  });
});

describe('sections titled above a separate ratio', () => {
  for (const given of [[], ['--scale', '1:50']])
    it(`reads the plan at 1:50 and keeps both sections apart${given.length ? ', with --scale 1:50' : ''}`, async () => {
      const r = await runBinary(['summary', 'sections.pdf', ...given], dir);
      assert.equal(r.code, 0, r.stdout);
      const doc = body(r.stdout);
      assert.match(String(doc.scale), /^1:50, /);
      const views = rowsOf(doc, 'views');
      assert.equal(views.length, SECTIONS.sections);
      for (const view of views) {
        assert.match(String(view.view), /^detail at 1:25, not in the total/);
        assert.equal(view.length_m, SECTIONS.section_m);
        assert.match(String(view.caption), /^SECTION [AB] 1 : 25$/);
      }
      const systems = rowsOf(doc, 'systems');
      assert.equal(systems[0]?.length_m, SECTIONS.plan_m);
      assert.equal(systems[0]?.scale_warning, undefined);
    });
});
