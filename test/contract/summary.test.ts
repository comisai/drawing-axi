// `summary`, and the readings it rests on, on made-up sheets whose answers
// are known (test/fixtures/summary.ts).

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { sealedOk } from '../../src/commands/common.ts';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import {
  layeredSwatchSheet,
  legendLayerSheet,
  namedDrawing,
  pictureDrawing,
  UNLISTED,
  unlistedDrawing,
} from '../fixtures/sample.ts';
import {
  CAPTIONS,
  CROWDED,
  CROWDED_PLANS,
  captionsSheet,
  crowdedPlansSheet,
  crowdedSheet,
  FLAT,
  flatSheet,
  KEY_PLAN,
  LAYERED,
  layeredSheet,
  MANY_COLOURS,
  manyColoursSheet,
  oddCentimetresSheet,
  otherColour,
  PLUMBING,
  plumbingSheet,
  ZONES,
  zonesSheet,
} from '../fixtures/summary.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]) => runBinary(args, dir);
const near = (actual: unknown, expected: number, within: number) =>
  assert.ok(
    typeof actual === 'number' && Math.abs(actual - expected) <= within,
    `${String(actual)} is not within ${within} of ${expected}`,
  );

/** A 1:100 sheet with two boxes, one filled, and no labels at their ends. */
function unlabelledPair(): Buffer {
  const c = new Content();
  const m = ((72 / 25.4) * 1000) / 100;
  c.grey(0, 1);
  c.ops.push({ kind: 'raw', text: '0 g' });
  c.polyline(
    [
      [300, 300],
      [300 + m, 300],
      [300 + m, 305],
      [300, 305],
    ],
    'b',
  );
  c.polyline(
    [
      [300 + m, 300],
      [300 + 2 * m, 300],
      [300 + 2 * m, 305],
      [300 + m, 305],
    ],
    's',
  );
  c.text('Scale 1:100', 600, 500, 9);
  return buildPdf([{ width: 800, height: 600, content: c }]);
}

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'plumbing.pdf'), plumbingSheet());
  writeFileSync(
    join(dir, 'plumbing-single.pdf'),
    plumbingSheet({ singleSample: true }),
  );
  writeFileSync(join(dir, 'key-plan.pdf'), plumbingSheet({ keyPlan: true }));
  writeFileSync(join(dir, 'flat.pdf'), flatSheet());
  writeFileSync(join(dir, 'zones.pdf'), zonesSheet());
  writeFileSync(join(dir, 'pair.pdf'), unlabelledPair());
  writeFileSync(join(dir, 'crowded.pdf'), crowdedSheet());
  writeFileSync(join(dir, 'captions.pdf'), captionsSheet());
  writeFileSync(join(dir, 'many-colours.pdf'), manyColoursSheet());
  writeFileSync(
    join(dir, 'no-legend.pdf'),
    manyColoursSheet({ legend: false }),
  );
  writeFileSync(join(dir, 'shared.pdf'), manyColoursSheet({ shared: 40 }));
  writeFileSync(join(dir, 'crowded-plans.pdf'), crowdedPlansSheet());
  writeFileSync(join(dir, 'unlisted.pdf'), unlistedDrawing());
  writeFileSync(join(dir, 'named.pdf'), namedDrawing());
  writeFileSync(join(dir, 'layered-swatch.pdf'), layeredSwatchSheet());
  writeFileSync(join(dir, 'legend-layer.pdf'), legendLayerSheet());
  writeFileSync(join(dir, 'odd-cm.pdf'), oddCentimetresSheet());
  writeFileSync(join(dir, 'layered.pdf'), layeredSheet());
  writeFileSync(
    join(dir, 'layered-walls.pdf'),
    layeredSheet({ wallsAtPipeWidth: true }),
  );
  writeFileSync(
    join(dir, 'labelled.pdf'),
    layeredSheet({ labelledColour: true }),
  );
});

describe('scale bars drawn as one box per cell', () => {
  it('finds a five-cell bar whose cells are separate boxes', async () => {
    const doc = body((await run('scale', 'plumbing.pdf')).stdout);
    assert.equal(doc.basis, 'stated ratio, refined by the scale bar');
    assert.equal(doc.scale_bar_label, '5 m');
    assert.equal(doc.scale_bar_difference_pct, 0);
  });

  it('finds a two-cell bar with 0 at one end and 2 m at the other', async () => {
    const doc = body((await run('scale', 'flat.pdf')).stdout);
    assert.equal(doc.basis, 'stated ratio, refined by the scale bar');
    assert.match(String(doc.scale_bar), /^2 m in 2 cells/);
  });

  it('takes no bar from two boxes that carry no end labels', async () => {
    const doc = body((await run('scale', 'pair.pdf')).stdout);
    assert.equal(doc.basis, 'stated ratio; no scale bar found');
  });
});

describe('area names each room', () => {
  it('measures each named room inside its walls and to the wall centre lines', async () => {
    const r = await run('area', 'flat.pdf', '--save', 'flat-area.json');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    const rooms = rowsOf(doc, 'spaces');
    assert.equal(rooms.length, Object.keys(FLAT.rooms).length);
    for (const [name, m2] of Object.entries(FLAT.rooms)) {
      const row = rooms.find((x) => x.room === name);
      assert.ok(row, `no row for ${name}`);
      near(row?.centre_m2, m2, 0.05);
      // Inside the walls, each side is one wall thickness shorter.
      assert.ok((row?.area_m2 as number) < m2);
    }
    assert.match(
      String(doc.spaces_total),
      /^5 named rooms: 59 m² inside the walls, 66 m² to the wall centre lines$/,
    );
    const saved = JSON.parse(readFileSync(join(dir, 'flat-area.json'), 'utf8'));
    assert.equal(saved.spaces.length, 5);
    assert.ok(saved.spaces[0].polygon.length >= 4);
  });

  it('closes rooms with a style drawn as one closed line and two more', async () => {
    const doc = body(
      (await run('area', 'zones.pdf', '--exclude', '860,100,1190,842')).stdout,
    );
    assert.match(String(doc.outline), /\(no layer\)@#000000 w2\.00 solid/);
    assert.deepEqual(
      rowsOf(doc, 'spaces')
        .map((s) => s.room)
        .sort(),
      Object.keys(ZONES.heads).sort(),
    );
  });
});

describe('summary', () => {
  it('measures each legend system, counts symbols by their legend name, and checks the scale', async () => {
    const r = await run(
      'summary',
      'plumbing.pdf',
      '--save',
      'plumbing.json',
      '--out',
      'plumbing.png',
    );
    assert.equal(r.code, 0, r.stdout);
    assert.equal(r.stderr, '');
    const doc = body(r.stdout);
    const systems = rowsOf(doc, 'systems');
    const length = (name: RegExp) =>
      systems.find((s) => name.test(String(s.system)))?.length_m;
    near(length(/^Cold water$/), PLUMBING.cold_m, PLUMBING.cold_m * 0.03);
    near(length(/^Hot water$/), PLUMBING.hot_m, PLUMBING.hot_m * 0.03);
    // On its centre line, through each corner: not short by half the
    // pipe's width at each end that meets another run.
    near(length(/^Drainage/), PLUMBING.drain_m, 0.05);
    assert.ok(systems.every((s) => s.in_legend === 'yes'));
    const symbols = rowsOf(doc, 'symbols');
    assert.equal(symbols.length, 1, 'scale bar cells are not symbols');
    assert.equal(symbols[0]?.count, PLUMBING.floor_drains);
    assert.equal(symbols[0]?.legend, 'Floor drain');
    const checks = rowsOf(doc, 'checks');
    const result = (name: string) =>
      checks.find((c) => c.check === name)?.result;
    // The summary says it measured the two edges as one pipe.
    assert.equal(result('two edges, one pipe'), 'pass');
    assert.match(
      String(checks.find((c) => c.check === 'two edges, one pipe')?.detail),
      /^3 runs of Drainage .* drawn as two parallel edges, as the legend sample is, measured once: on the centre line/,
    );
    assert.equal(result('scale'), 'pass');
    assert.equal(result('legend'), 'pass');
    // The legend draws a plain circle; the plan's drains carry a cross.
    assert.equal(result('symbol shape'), 'look');
    assert.ok(existsSync(join(dir, 'plumbing.png')));
    const saved = JSON.parse(readFileSync(join(dir, 'plumbing.json'), 'utf8'));
    assert.equal(saved.systems.length, 3);
    assert.ok(saved.runs.length >= 3);
    assert.equal(saved.symbols[0].places.length, PLUMBING.floor_drains);
    assert.equal(saved.checks.length, checks.length);
  });

  it('passes paired edges whose legend sample is one line, and that carry no size label of their own', async () => {
    const doc = body((await run('summary', 'plumbing-single.pdf')).stdout);
    const check = rowsOf(doc, 'checks').filter(
      (c) => c.check === 'two edges, one pipe',
    );
    assert.equal(check.length, 1);
    assert.equal(check[0]?.result, 'pass');
    assert.match(
      String(check[0]?.detail),
      /^one pipe: one label between the edges\. 3 runs of Drainage .*: 3 with none; no edge carries a size label of its own$/,
    );
  });

  it('gives each named room to the wall centre lines', async () => {
    const doc = body((await run('summary', 'flat.pdf')).stdout);
    const rooms = rowsOf(doc, 'rooms');
    let total = 0;
    for (const [name, m2] of Object.entries(FLAT.rooms)) {
      const row = rooms.find((x) => x.room === name);
      near(row?.centre_m2, m2, 0.05);
      total += row?.centre_m2 as number;
    }
    near(total, FLAT.total, 0.1);
    assert.equal(
      rowsOf(doc, 'checks').find((c) => c.check === 'scale')?.result,
      'pass',
    );
  });

  it('counts each symbol kind in each named zone, and keeps other kinds apart', async () => {
    const doc = body(
      (await run('summary', 'zones.pdf', '--save', 'zones.json')).stdout,
    );
    const symbols = rowsOf(doc, 'symbols');
    assert.equal(symbols[0]?.shape, 'circle with rays');
    assert.equal(symbols[0]?.count, ZONES.total);
    assert.equal(
      symbols.find((s) => s.shape !== 'circle with rays')?.count,
      ZONES.detectors,
    );
    const rooms = rowsOf(doc, 'rooms');
    for (const [zone, heads] of Object.entries(ZONES.heads)) {
      const row = rooms.find((x) => x.room === zone);
      assert.match(
        String(row?.symbols),
        new RegExp(`^${heads} circle with rays`),
      );
    }
    // No legend is said, not passed. No bar and no written dimension: the
    // lengths rest on the stated ratio, which nothing on the sheet can check.
    const checks = rowsOf(doc, 'checks');
    assert.equal(checks.find((c) => c.check === 'scale')?.result, 'pass');
    assert.match(
      String(checks.find((c) => c.check === 'scale')?.detail),
      /no scale bar and no written dimension/,
    );
    assert.equal(checks.find((c) => c.check === 'legend')?.result, 'unchecked');
  });

  it('shows fewer rows rather than cutting a field when a sheet holds many', async () => {
    const r = await run('summary', 'crowded.pdf', '--save', 'crowded.json');
    assert.equal(r.code, 0, r.stdout);
    assert.doesNotMatch(r.stdout, /truncated, /);
    const doc = body(r.stdout);
    assert.match(
      String(doc.rooms_more),
      /^\d+ more rooms, use --save or --full$/,
    );
    assert.match(String(doc.summary), new RegExp(`${CROWDED.rooms} rooms`));
    const saved = JSON.parse(readFileSync(join(dir, 'crowded.json'), 'utf8'));
    assert.equal(saved.rooms.length, CROWDED.rooms);
    assert.equal(
      saved.symbols.reduce((n: number, k: { count: number }) => n + k.count, 0),
      CROWDED.circles,
    );
    // A size note and an opening note in a room do not name it.
    assert.ok(
      saved.rooms.every((x: { room: string }) => /^STORE /.test(x.room)),
    );
    const whole = await run('summary', 'crowded.pdf', '--full');
    assert.equal(rowsOf(body(whole.stdout), 'rooms').length, CROWDED.rooms);
  });

  it('names each system from a legend caption that holds invisible format characters', async () => {
    const r = await run('summary', 'captions.pdf', '--save', 'captions.json');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(doc.not_read, undefined, String(doc.not_read));
    const systems = rowsOf(doc, 'systems');
    assert.deepEqual(
      systems.map((s) => s.system).sort(),
      CAPTIONS.systems.map((s) => s.name).sort(),
    );
    for (const { name, colour, m } of CAPTIONS.systems) {
      const row = systems.find((s) => s.system === name);
      near(row?.length_m, m, m * 0.03);
      assert.equal(row?.in_legend, 'yes');
      assert.equal(row?.selector, `(no layer)@${colour}`);
    }
    assert.doesNotMatch(r.stdout, /\\u00ad|\\u200[bf]|\\ufeff/);
    const saved = JSON.parse(readFileSync(join(dir, 'captions.json'), 'utf8'));
    for (const s of saved.systems)
      assert.doesNotMatch(String(s.system), /[\p{Cc}\p{Cf}=+]/u);
    // The legend itself still prints each caption as the sheet wrote it.
    const legend = body((await run('legend', 'captions.pdf')).stdout);
    assert.match(
      String(rowsOf(legend, 'legend')[0]?.text),
      /^Rain\\u00adwater/,
    );
  });

  it('measures at most 60 colours, legend lines first, and names the rest', async () => {
    const r = await run(
      'summary',
      'many-colours.pdf',
      '--save',
      'many-colours.json',
      '--full',
    );
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(doc.not_read, undefined, String(doc.not_read));
    const systems = [...rowsOf(doc, 'systems'), ...rowsOf(doc, 'unassigned')];
    assert.equal(systems.length, MANY_COLOURS.measured);
    for (const { name, m } of MANY_COLOURS.legend) {
      const row = systems.find((s) => s.system === name);
      near(row?.length_m, m, 0.05);
      assert.equal(row?.in_legend, 'yes');
    }
    // The other colours with the longest runs fill the rest; the shortest
    // are left out.
    const left = MANY_COLOURS.others - (MANY_COLOURS.measured - 3);
    const selectors = new Set(systems.map((s) => s.selector));
    for (let i = 0; i < MANY_COLOURS.others; i++)
      assert.equal(
        selectors.has(`(no layer)@${otherColour(i)}`),
        i >= left,
        `colour ${i}, ${otherColour(i)}`,
      );
    const check = rowsOf(doc, 'checks').find(
      (c) => c.check === 'colours measured',
    );
    assert.equal(check?.result, 'look');
    assert.match(
      String(check?.detail),
      /60 of 67 colours with runs measured, as many as one measure takes: the 3 legend lines and the 57 other colours with the longest runs\. Not measured: /,
    );
    for (let i = 0; i < left; i++)
      assert.match(
        String(check?.detail),
        new RegExp(`\\(no layer\\)@${otherColour(i)} ${2 + i / 10} m`),
      );
    // The way to measure the rest is in help, and in the saved check.
    assert.ok(
      rowsOf(doc, 'help').some((h) =>
        /drawing-axi measure <file\.pdf> --group/.test(String(h)),
      ),
    );
    const saved = JSON.parse(
      readFileSync(join(dir, 'many-colours.json'), 'utf8'),
    );
    assert.equal(
      saved.systems.length + saved.unassigned.length,
      MANY_COLOURS.measured,
    );
    const savedCheck = saved.checks.find(
      (c: { check: string }) => c.check === 'colours measured',
    );
    assert.equal(savedCheck?.detail, check?.detail);
    assert.match(
      String(savedCheck?.next),
      /drawing-axi measure <file\.pdf> --group/,
    );
  });

  it('keeps colours the legend does not name out of every total', async () => {
    const r = await run(
      'summary',
      'many-colours.pdf',
      '--save',
      'split.json',
      '--force',
      '--xlsx',
      'split.xlsx',
      '--full',
    );
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    const metres = (list: Array<Record<string, unknown>>) =>
      Math.round(list.reduce((t, x) => t + Number(x.length_m), 0) * 10) / 10;
    // The three legend lines, 10 m each; the 57 other colours measured,
    // 2.7 to 8.3 m; the 7 shortest, 2 to 2.6 m, not measured.
    assert.match(
      String(doc.summary),
      /^1:100; 3 legend systems 30 m; 57 colours not in the legend, 313\.5 m unassigned \(91% of the measured length\), in no total; /,
    );
    assert.equal(
      doc.unassigned_note,
      'Not legend evidence: 313.5 m (91% of the measured length) in 57 colours the legend does not name, listed under unassigned, and 7 more colours not measured. None of it is in a system, size or total: it may be walls, furniture or other background lines, or a pipe the legend leaves out',
    );
    const legendNames = MANY_COLOURS.legend.map((x) => x.name);
    assert.deepEqual(
      rowsOf(doc, 'systems').map((x) => x.system),
      legendNames,
    );
    const unassigned = rowsOf(doc, 'unassigned');
    assert.equal(unassigned.length, 57);
    assert.ok(unassigned.every((x) => x.legend === false));
    assert.equal(metres(unassigned), 313.5);
    assert.equal(unassigned[0]?.selector, `(no layer)@${otherColour(63)}`);
    // The size written on an unnamed colour is in no size row.
    assert.deepEqual(
      [...new Set(rowsOf(doc, 'sizes').map((x) => x.system))].sort(),
      [...legendNames].sort(),
    );
    const check = rowsOf(doc, 'checks').find(
      (c) => c.check === 'colours measured',
    );
    assert.match(
      String(check?.detail),
      /^Unassigned, not legend evidence and in no total: 313\.5 m measured in 57 colours the legend does not name; 7 colours not measured hold 16\.1 m of runs\. 60 of 67 /,
    );

    const saved = JSON.parse(readFileSync(join(dir, 'split.json'), 'utf8'));
    for (const key of ['systems', 'sizes', 'runs'])
      assert.equal(metres(saved[key]), 30, key);
    assert.equal(metres(saved.unassigned), 313.5);
    assert.ok(saved.unassigned.every((x: { legend: boolean }) => !x.legend));
    assert.equal(saved.unassigned_note, doc.unassigned_note);

    const book = readWorkbook(readFileSync(join(dir, 'split.xlsx')));
    assert.equal(records(book, 'Systems').length, 3);
    assert.equal(metres(records(book, 'Sizes')), 30);
    const sheet = records(book, 'Unassigned');
    assert.equal(sheet.length, 57);
    assert.ok(sheet.every((x) => x.legend === 'false'));
    const about = new Map(
      records(book, 'Drawing').map((x) => [x.item, x.value]),
    );
    assert.equal(about.get('systems total m'), 30);
    assert.equal(about.get('unassigned m, not in any total'), 313.5);
  });

  it('keeps the headline and the unassigned line whole in a cut answer', async () => {
    const r = await run('summary', 'shared.pdf');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    // So many checks that long fields are cut.
    assert.match(r.stdout, /truncated/);
    assert.match(
      String(doc.summary),
      /^1:100; \d+ legend systems [\d.]+ m; \d+ colours not in the legend, [\d.]+ m unassigned \(\d+% of the measured length\), in no total; .*checks: \d+ pass, \d+ open$/,
    );
    assert.match(
      String(doc.unassigned_note),
      /^Not legend evidence: .*the legend leaves out$/,
    );
    assert.equal(rowsOf(doc, 'unassigned').length, 3);
    assert.match(String(doc.unassigned_more), /^\d+ more/);
  });

  const total = (list: Array<Record<string, unknown>>) =>
    Math.round(list.reduce((t, x) => t + Number(x.length_m), 0) * 100) / 100;
  const summed = async (file: string) => {
    const out = file.replace('.pdf', '-totals.json');
    const r = await run('summary', file, '--full', '--save', out, '--force');
    assert.equal(r.code, 0, r.stdout);
    return {
      doc: body(r.stdout),
      saved: JSON.parse(readFileSync(join(dir, out), 'utf8')),
    };
  };

  it('adds up legend colours only, on a sheet of a few colours too', async () => {
    const { doc, saved } = await summed('unlisted.pdf');
    const { san, green, blue, navy, line } = UNLISTED;
    const other = green.metres + blue.metres + navy.metres + line.metres;
    const share = Math.round((other / (san.metres + other)) * 100);
    assert.match(
      String(doc.summary),
      new RegExp(
        `^1:50; 3 legend systems ${san.metres} m; 4 colours not in the legend, ${other} m unassigned \\(${share}% of the measured length\\), in no total; `,
      ),
    );
    const totals = {
      assigned: san.metres,
      unassigned: other,
      unassigned_share_pct: share,
    };
    assert.deepEqual(doc.totals, totals);
    assert.deepEqual(saved.totals, totals);
    assert.equal(total(rowsOf(doc, 'systems')), san.metres);
    assert.ok(saved.systems.every((x: { legend: boolean }) => x.legend));
    for (const key of ['systems', 'sizes', 'runs'])
      assert.equal(total(saved[key]), san.metres, key);
    const rows = rowsOf(doc, 'unassigned');
    assert.deepEqual(
      rows.map((x) => [x.selector, x.length_m, x.legend]),
      [green, blue, navy, line].map((p) => [
        `(no layer)@${p.color}`,
        p.metres,
        false,
      ]),
    );
    assert.equal(
      rows[0]?.share_pct,
      Math.round((green.metres / (san.metres + other)) * 100),
    );
    // What is written on a colour is shown beside it.
    assert.equal(rows[0]?.labels, green.caption);
    assert.match(String(rows[1]?.labels), /2"/);
    assert.equal(rows[2]?.labels, '-');
    assert.equal(rows[0]?.legend_colour_of, undefined);
  });

  it('keeps the layer of a band a swatch colour names, and counts it', async () => {
    const { doc } = await summed('layered-swatch.pdf');
    const named = rowsOf(doc, 'systems').find(
      (x) => x.system === 'Pipes@PIPE RUN',
    );
    assert.equal(named?.length_m, 25);
    assert.equal(named?.in_legend, 'yes');
    assert.equal((doc.totals as { assigned: number }).assigned, 25);
    // A line in a swatch's colour is not a band, so no swatch names it; the
    // row says whose colour it is.
    assert.deepEqual(
      rowsOf(doc, 'unassigned').map((x) => [
        x.selector,
        x.length_m,
        x.legend_colour_of,
      ]),
      [
        ['Pipes@#8000ff', 20, 'PIPE RUN'],
        ['Pipes@#33aa55', 15, '-'],
      ],
    );
  });

  it("says whose colour another layer's line is in, and leaves it out", async () => {
    const { doc } = await summed('legend-layer.pdf');
    assert.match(
      String(doc.summary),
      /^1:100; 3 legend systems 8 m; 1 colour not in the legend, 12 m unassigned \(60% of the measured length\), in no total; /,
    );
    const row = rowsOf(doc, 'unassigned')[0];
    assert.equal(row?.selector, 'Pipes@#0040d9');
    assert.equal(row?.legend_colour_of, 'Supply');
  });

  it('gives no headline length where the legend colours measure nothing', async () => {
    const { doc } = await summed('named.pdf');
    assert.match(
      String(doc.summary),
      /^1:50; no legend system measured; 3 colours not in the legend, 29 m unassigned \(100% of the measured length\), in no total; /,
    );
    assert.equal((doc.totals as { assigned: number }).assigned, 0);
  });

  it('gives totals that are the sum of the rows listed', async () => {
    const { saved } = await summed('odd-cm.pdf');
    assert.equal(saved.unassigned.length, 4);
    assert.equal(saved.totals.assigned, total(saved.systems));
    assert.equal(saved.totals.unassigned, total(saved.unassigned));
  });

  it('adds nothing about unassigned colours where there is none', async () => {
    const { doc, saved } = await summed('plumbing.pdf');
    assert.doesNotMatch(String(doc.summary), /legend system|unassigned/);
    assert.equal(doc.unassigned, undefined);
    assert.equal(doc.unassigned_note, undefined);
    assert.equal(saved.totals.unassigned, 0);
    assert.deepEqual(saved.unassigned, []);
    near(saved.totals.assigned, total(saved.systems), 0.05);
  });

  it('gives no headline length where the legend names no colour', async () => {
    const r = await run('summary', 'no-legend.pdf', '--full');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.match(
      String(doc.summary),
      /^1:100; no legend system measured; 60 colours not in the legend, 343\.5 m unassigned \(100% of the measured length\), in no total; /,
    );
    assert.equal(doc.systems, undefined);
    assert.equal(doc.sizes, undefined);
    assert.equal(rowsOf(doc, 'unassigned').length, 60);
    assert.equal(
      rowsOf(doc, 'checks').find((c) => c.check === 'legend')?.detail,
      'no legend line found: no colour is taken for a system',
    );
  });

  it("keeps them out of a second plan's length too", async () => {
    const r = await run('summary', 'crowded-plans.pdf', '--full');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    const { ground, roof, roofOther } = CROWDED_PLANS;
    assert.match(
      String(doc.summary),
      new RegExp(
        `^1:100; 3 legend systems ${3 * ground + roof} m \\(includes a second plan at 1:50\\); `,
      ),
    );
    const view = rowsOf(doc, 'views')[0];
    assert.equal(view?.length_m, roof);
    assert.equal(view?.unassigned_m, roofOther);
    assert.doesNotMatch(String(view?.systems), /#/);
    const other = rowsOf(doc, 'unassigned').find(
      (x) => x.selector === `(no layer)@${otherColour(62)}`,
    );
    assert.equal(other?.length_m, roofOther);
  });

  it('says nothing of colours measured when every colour fits one measure', async () => {
    const doc = body((await run('summary', 'plumbing.pdf')).stdout);
    assert.ok(
      rowsOf(doc, 'checks').every((c) => c.check !== 'colours measured'),
    );
    assert.equal(doc.unassigned, undefined);
    assert.equal(doc.unassigned_note, undefined);
  });

  it('says a picture is a picture and measures nothing on it', async () => {
    writeFileSync(join(dir, 'picture.pdf'), pictureDrawing());
    const doc = body((await run('summary', 'picture.pdf')).stdout);
    assert.match(String(doc.summary), /picture/);
    assert.equal(rowsOf(doc, 'checks')[0]?.result, 'fail');
    assert.equal(doc.systems, undefined);
  });

  it('refuses an --out that is not a picture, or one already there', async () => {
    const bad = await run('summary', 'flat.pdf', '--out', 'flat.txt');
    assert.equal(bad.code, 2);
    writeFileSync(join(dir, 'taken.png'), 'x');
    const taken = await run('summary', 'flat.pdf', '--out', 'taken.png');
    assert.equal(taken.code, 1);
    assert.match(taken.stdout, /code: exists/);
  });
});

describe('summary --xlsx', () => {
  const book = (file: string) => readWorkbook(readFileSync(join(dir, file)));

  it('writes the systems, symbols and checks the answer shows, as a workbook', async () => {
    const r = await run('summary', 'plumbing.pdf', '--xlsx', 'plumbing.xlsx');
    assert.equal(r.code, 0, r.stdout);
    assert.equal(r.stderr, '');
    const doc = body(r.stdout);
    assert.equal(doc.workbook, join(dir, 'plumbing.xlsx'));
    assert.match(
      String(doc.workbook_sheets),
      /^Systems 3, Symbols 1, Checks 4/,
    );
    const xlsx = book('plumbing.xlsx');
    assert.equal(xlsx.names[0], 'Systems');
    assert.deepEqual(xlsx.sheets.get('Systems')?.[0], [
      'system',
      'length_m',
      'runs',
      'in_legend',
      'selector',
    ]);
    // The same figures as the answer, numbers as numbers.
    assert.deepEqual(records(xlsx, 'Systems'), rowsOf(doc, 'systems'));
    const symbols = records(xlsx, 'Symbols');
    assert.equal(symbols[0]?.count, PLUMBING.floor_drains);
    assert.equal(symbols[0]?.legend, 'Floor drain');
    const checks = records(xlsx, 'Checks');
    assert.equal(checks.length, rowsOf(doc, 'checks').length);
    // The drainage, drawn as two edges like its legend sample, passes once.
    assert.equal(
      checks.find((c) => c.check === 'two edges, one pipe')?.result,
      'pass',
    );
    // A check that does not pass keeps the command that settles it.
    assert.match(
      String(checks.find((c) => c.check === 'symbol shape')?.next),
      /^Run `drawing-axi render/,
    );
    const sheet = records(xlsx, 'Drawing');
    assert.equal(sheet.find((x) => x.item === 'file')?.value, 'plumbing.pdf');
    near(
      sheet.find((x) => x.item === 'systems total m')?.value,
      PLUMBING.cold_m + PLUMBING.hot_m + PLUMBING.drain_m,
      3,
    );
  });

  it('gives each room its areas and one count column per symbol kind', async () => {
    const r = await run('summary', 'zones.pdf', '--xlsx', 'zones.xlsx');
    assert.equal(r.code, 0, r.stdout);
    const xlsx = book('zones.xlsx');
    const rooms = records(xlsx, 'Rooms');
    assert.equal(rooms.length, Object.keys(ZONES.heads).length);
    const heads = Object.keys(rooms[0] ?? {}).find((k) =>
      k.startsWith('circle with rays'),
    );
    assert.ok(heads, 'a column for the heads');
    for (const [zone, n] of Object.entries(ZONES.heads)) {
      const row = rooms.find((x) => x.room === zone);
      assert.equal(row?.[heads], n, zone);
      assert.equal(typeof row?.area_m2, 'number');
    }
    const flat = await run('summary', 'flat.pdf', '--xlsx', 'flat.xlsx');
    assert.equal(flat.code, 0, flat.stdout);
    const flatRooms = records(book('flat.xlsx'), 'Rooms');
    assert.equal(book('flat.xlsx').names[0], 'Rooms');
    for (const [name, m2] of Object.entries(FLAT.rooms))
      near(flatRooms.find((x) => x.room === name)?.centre_m2, m2, 0.05);
    near(
      records(book('flat.xlsx'), 'Drawing').find(
        (x) => x.item === 'rooms total centre_m2',
      )?.value,
      FLAT.total,
      0.1,
    );
  });

  it('holds every room when the answer shows fewer, and sums kinds past the columns', async () => {
    const r = await run('summary', 'crowded.pdf', '--xlsx', 'crowded.xlsx');
    assert.equal(r.code, 0, r.stdout);
    assert.match(String(body(r.stdout).rooms_more), /more rooms/);
    const xlsx = book('crowded.xlsx');
    const rooms = records(xlsx, 'Rooms');
    assert.equal(rooms.length, CROWDED.rooms);
    const head = xlsx.sheets.get('Rooms')?.[0] ?? [];
    assert.ok(head.includes('other kinds'));
    // Each room holds one circle, whichever column counts it.
    let circles = 0;
    for (const row of rooms) {
      const n = Object.entries(row)
        .filter(([k]) => !['room', 'area_m2', 'centre_m2'].includes(k))
        .reduce((t, [, v]) => t + (typeof v === 'number' ? v : 0), 0);
      assert.equal(n, 1, String(row.room));
      circles += n;
    }
    assert.equal(circles, CROWDED.circles);
  });

  it('refuses an --xlsx that is not .xlsx, or one already there unless --force', async () => {
    const bad = await run('summary', 'flat.pdf', '--xlsx', 'flat.csv');
    assert.equal(bad.code, 2);
    assert.match(bad.stdout, /--xlsx must end in \.xlsx/);
    writeFileSync(join(dir, 'taken.xlsx'), 'x');
    const taken = await run('summary', 'flat.pdf', '--xlsx', 'taken.xlsx');
    assert.equal(taken.code, 1);
    assert.match(taken.stdout, /code: exists/);
    assert.equal(readFileSync(join(dir, 'taken.xlsx'), 'utf8'), 'x');
    const forced = await run(
      'summary',
      'flat.pdf',
      '--xlsx',
      'taken.xlsx',
      '--force',
    );
    assert.equal(forced.code, 0, forced.stdout);
    assert.equal(book('taken.xlsx').names[0], 'Rooms');
  });

  it('writes only the check for a picture page', async () => {
    writeFileSync(join(dir, 'picture2.pdf'), pictureDrawing());
    const r = await run('summary', 'picture2.pdf', '--xlsx', 'picture.xlsx');
    assert.equal(r.code, 0, r.stdout);
    const xlsx = book('picture.xlsx');
    assert.deepEqual(xlsx.names, ['Checks', 'Drawing']);
    assert.equal(records(xlsx, 'Checks')[0]?.result, 'fail');
  });
});

describe('summary --exclude', () => {
  const summed = async (...args: string[]) => {
    const r = await run(
      'summary',
      'key-plan.pdf',
      ...args,
      '--save',
      'key-plan.json',
      '--force',
    );
    assert.equal(r.code, 0, r.stdout);
    return {
      doc: body(r.stdout),
      saved: JSON.parse(readFileSync(join(dir, 'key-plan.json'), 'utf8')),
    };
  };
  const length = (doc: Record<string, unknown>, system: string) =>
    rowsOf(doc, 'systems').find((x) => x.system === system)?.length_m;
  const drains = (doc: Record<string, unknown>) =>
    rowsOf(doc, 'symbols').find((x) => x.shape === 'circle with cross')?.count;

  it("measures a key plan drawn in the pipes' colours, unless it is left out", async () => {
    const whole = await summed();
    assert.equal(
      length(whole.doc, 'Cold water'),
      PLUMBING.cold_m + KEY_PLAN.cold_m,
    );
    assert.equal(
      length(whole.doc, 'Hot water'),
      PLUMBING.hot_m + KEY_PLAN.hot_m,
    );
    assert.equal(drains(whole.doc), PLUMBING.floor_drains + KEY_PLAN.drains);
    near(
      rowsOf(whole.doc, 'unassigned').find(
        (x) => x.selector === `(no layer)@${KEY_PLAN.colour}`,
      )?.length_m,
      KEY_PLAN.frame_m,
      0.05,
    );
    assert.equal(whole.doc.excluded, undefined);
    assert.equal('excluded' in whole.saved, false);

    const { doc, saved } = await summed('--exclude', KEY_PLAN.box);
    assert.equal(length(doc, 'Cold water'), PLUMBING.cold_m);
    assert.equal(length(doc, 'Hot water'), PLUMBING.hot_m);
    assert.equal(
      length(doc, 'Drainage (drawn to scale, 200 mm)'),
      PLUMBING.drain_m,
    );
    assert.equal(drains(doc), PLUMBING.floor_drains);
    assert.equal(doc.unassigned, undefined);
    assert.match(String(doc.summary), /^1:100; 3 systems 93\.5 m; /);
    // The box held the key plan's cold and hot runs: 7 of 100.5 m.
    const out = KEY_PLAN.cold_m + KEY_PLAN.hot_m;
    assert.equal(
      doc.excluded,
      `1 box left out of every length, symbol and area: ${KEY_PLAN.box}`,
    );
    assert.equal(
      doc.excluded_pipe,
      `${out} m of the sheet's ${93.5 + out} m of measured pipe (7%)`,
    );
    // The saved summary keeps the box and its metres, under its seal, for
    // bill to show.
    assert.deepEqual(saved.excluded, [KEY_PLAN.box.split(',').map(Number)]);
    assert.equal(saved.excluded_m, out);
    assert.ok(sealedOk(saved));
    assert.match(saved.measured, /whole sheet outside 2 excluded boxes$/);
    assert.equal(saved.totals.assigned, 93.5);
  });

  it('still reads a legend that lies in a box left out', async () => {
    const { doc } = await summed('--exclude', '880,90,1180,580');
    assert.equal(rowsOf(doc, 'systems').length, 3);
    assert.equal(length(doc, 'Cold water'), PLUMBING.cold_m);
    const kind = rowsOf(doc, 'symbols')[0];
    assert.equal(kind?.count, PLUMBING.floor_drains);
    assert.equal(kind?.legend, 'Floor drain');
    assert.match(String(doc.legend_samples), /beside legend captions/);
  });

  it('writes the boxes to the workbook, and refuses a box that is not one', async () => {
    const r = await run(
      'summary',
      'key-plan.pdf',
      '--exclude',
      KEY_PLAN.box,
      '--exclude',
      '0,0,10,10',
      '--xlsx',
      'key-plan.xlsx',
      '--force',
    );
    assert.equal(r.code, 0, r.stdout);
    assert.match(
      String(body(r.stdout).excluded),
      /^2 boxes left out of every length, symbol and area: 880,260,1180,580; 0,0,10,10$/,
    );
    const drawing = records(
      readWorkbook(readFileSync(join(dir, 'key-plan.xlsx'))),
      'Drawing',
    );
    assert.equal(
      drawing.find((x) => x.item === 'left out')?.value,
      `${KEY_PLAN.box}; 0,0,10,10`,
    );
    for (const bad of ['1,2,3', '5,5,5,9', 'a,b,c,d']) {
      const refused = await run('summary', 'key-plan.pdf', '--exclude', bad);
      assert.equal(refused.code, 2, bad);
      assert.match(refused.stdout, /--exclude/);
    }
  });

  it('says when the boxes leave out the whole drawing, by colour or by layer', async () => {
    for (const [file, boxes] of [
      ['key-plan.pdf', ['0,0,1191,842']],
      // Two boxes that leave only the title block and the legend.
      ['layered.pdf', ['0,0,880,842', '880,300,1191,590']],
    ] as const) {
      const r = await run(
        'summary',
        file,
        ...boxes.flatMap((b) => ['--exclude', b]),
        '--save',
        'none-left.json',
        '--force',
      );
      assert.equal(r.code, 0, r.stdout);
      assert.match(
        String(body(r.stdout).excluded_pipe),
        /^([\d.]+) m of the sheet's \1 m of measured pipe \(100%\)\. The boxes leave out the whole drawing: bill takes counts for its floor, but no metres from --rows\. Exclude only a legend, key plan or title area to bill its pipe$/,
      );
      const saved = JSON.parse(
        readFileSync(join(dir, 'none-left.json'), 'utf8'),
      );
      assert.ok(saved.excluded_m > 0);
      assert.equal(saved.totals?.assigned ?? 0, 0);
    }
  });
});

describe('summary unassigned layers and label filing', () => {
  const summed = async (file: string, ...args: string[]) => {
    const r = await run('summary', file, ...args, '--full');
    assert.equal(r.code, 0, r.stdout);
    return body(r.stdout);
  };

  it("lists a black layer drawn in a legend system's width, not the walls", async () => {
    const doc = await summed('layered.pdf');
    assert.deepEqual(
      rowsOf(doc, 'systems').map((x) => [x.system, x.length_m, x.selector]),
      [
        ['Water', LAYERED.water_m, 'W1@#000000'],
        ['Drainage', LAYERED.drain_m, 'D1@#000000'],
        ['Gas supply', LAYERED.gas_m, 'G1@#000000'],
      ],
    );
    const rows = rowsOf(doc, 'unassigned');
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.selector, `${LAYERED.rainLayer}@#000000`);
    assert.equal(rows[0]?.layer, LAYERED.rainLayer);
    assert.equal(rows[0]?.length_m, LAYERED.rain_m);
    assert.match(
      String(doc.summary),
      /; 1 layer not in the legend, 9 m unassigned /,
    );
    assert.match(
      String(doc.unassigned_note),
      /in 1 layer the legend does not name, listed under unassigned\. None of it is in a system/,
    );
  });

  it("lists none where walls share the pipes' width, unless --list-layer names one", async () => {
    const plain = await summed('layered-walls.pdf');
    assert.equal(plain.unassigned, undefined);
    assert.equal(plain.unassigned_note, undefined);
    const listed = await summed(
      'layered-walls.pdf',
      '--list-layer',
      LAYERED.rainLayer,
      '--list-layer',
      'NO-SUCH-LAYER',
    );
    assert.deepEqual(
      rowsOf(listed, 'unassigned').map((x) => [x.layer, x.length_m]),
      [[LAYERED.rainLayer, LAYERED.rain_m]],
    );
    const check = rowsOf(listed, 'checks').find(
      (c) => c.check === 'listed layers',
    );
    assert.equal(check?.result, 'look');
    assert.match(
      String(check?.detail),
      /^--list-layer 2 names a layer with no/,
    );
  });

  it('lists no layer on a sheet whose systems are told apart by colour', async () => {
    const doc = await summed('key-plan.pdf');
    for (const row of rowsOf(doc, 'unassigned'))
      assert.equal('layer' in row, false);
  });

  it('names in its note the colour bill files by its labels, and only the rest as in no system', async () => {
    const doc = await summed('labelled.pdf');
    const colour = rowsOf(doc, 'unassigned').find(
      (x) => x.selector === 'P@#cc00cc',
    );
    assert.equal(colour?.layer, '-');
    assert.equal(colour?.length_m, LAYERED.labelled_m);
    assert.match(
      String(doc.unassigned_note),
      /\. bill files #cc00cc as W2 by 2 of 2 labels, unless --assign files it otherwise\. None of the other 9 m is in a system, size or total: /,
    );
  });
});
