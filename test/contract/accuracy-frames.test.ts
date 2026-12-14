import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { readAnswer } from '../../src/commands/stamp.ts';
import { readWorkbookValues } from '../../src/output/xlsx-read.ts';
import { accuracyCli } from '../accuracy-cli.ts';
import {
  channelSheet,
  channels,
  conventions,
  type SheetOptions,
} from '../fixtures/accuracy.ts';
import { buildPdf, type Comment, Content, turnPage } from '../fixtures/pdf.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';

const base = {
  ...channels,
  layer: 'PARTS',
  widthM: 0.2,
  sample: false,
  contrast: false,
  inner: 'none' as const,
  singleRow: true,
};
const first = [...conventions()][0] as SheetOptions;

function* rotations() {
  for (const o of conventions()) {
    yield o;
    if (!o.rotate) yield { ...o, rotate: 180 as const };
  }
}

for (const o of rotations())
  it(`uses written evidence for background frames ${JSON.stringify(o)}`, async () => {
    const { dir, run, read } = accuracyCli();
    const pieces =
      o.seed === 513
        ? base.pieces.map((p) => ({ ...p, angle: 30 }))
        : base.pieces;
    for (const colour of [0, 0x777777, 0xddeeff, 0x0040d9]) {
      const data = { ...base, pieces, colour, leader: o.seed === 513 };
      const nested = colour === 0 || colour === 0x0040d9;
      const s = channelSheet(o, {
        ...data,
        ...(nested ? { insetM: 0.04 } : {}),
      });
      writeFileSync(join(dir, 'plan.pdf'), s.pdf);
      await run('summary', 'plan.pdf', '--save', 's.json');
      const doc = read('s.json');
      assert.equal(
        doc.items?.length,
        1,
        JSON.stringify([doc.items, doc.framed_skipped]),
      );
      const item = doc.items[0];
      assert.equal(item.basis, 'code');
      assert.equal(item.caption, s.caption);
      assert.equal(item.count, s.expect.count);
      assert.equal(item.inner, 'none');
      assert.equal(item.length_m, s.expect.lengthM);
      assert.equal(item.width_m, base.widthM);
      assert.equal(doc.framed_skipped, undefined);
      if (nested) {
        assert.equal(doc.item_nested, 'outer');
        assert.equal(
          item.inner_length_m,
          Number(s.expect.innerLengthM?.toFixed(3)),
        );
        assert.equal(
          item.inner_width_m,
          Number(s.expect.innerWidthM?.toFixed(3)),
        );
      }
    }
    for (const mode of ['sample', 'none', 'conflict']) {
      const s = channelSheet(o, {
        ...base,
        pieces,
        colour: 0,
        code: mode === 'conflict',
        sample: mode === 'sample',
        catalogue: mode === 'conflict',
        conflict: mode === 'conflict',
        singleRow: false,
        inner: 'bars',
      });
      writeFileSync(join(dir, 'plan.pdf'), s.pdf);
      await run(
        'summary',
        'plan.pdf',
        ...(mode === 'sample' ? ['--key', s.key] : []),
        '--save',
        's.json',
      );
      const doc = read('s.json');
      const sample = mode === 'sample';
      const row = sample ? doc.items?.[0] : doc.framed_skipped?.[0];
      assert.equal(
        row?.count,
        s.expect.count,
        JSON.stringify([mode, doc.items, doc.framed_skipped]),
      );
      assert.equal(row.length_m, s.expect.lengthM);
      assert.equal(row.inner, 'bars');
      assert.equal(row.selector, 'PARTS@#000000');
      if (sample) {
        assert.equal(row.basis, 'sample');
        assert.equal(row.caption, s.caption);
      } else {
        assert.equal(doc.items, undefined);
        assert.equal(doc.framed_unnamed, undefined);
        assert.ok(row.first_at);
        assert.match(
          row.reason,
          mode === 'conflict' ? /conflicting/ : /no matching/,
        );
        const check = doc.checks.find(
          (r: { check: string }) => r.check === 'framed items',
        );
        assert.equal(check.result, 'look');
        assert.match(check.detail, /1 kind \(3 pieces\)/);
        assert.match(check.next, /render .*first_at.*--item/);
        await run('summary', 'plan.pdf', '--no-items', '--save', 'old.json');
        const old = read('old.json');
        assert.deepEqual(doc.totals, old.totals);
        assert.deepEqual(doc.runs, old.runs);
        assert.equal(old.framed_skipped, undefined);
      }
    }
  });

const m = 720 / 25.4;
function frame(c: Content, x: number, y: number, l: number, w: number) {
  c.polyline(
    [
      [x, y],
      [x + l * m, y],
      [x + l * m, y + w * m],
      [x, y + w * m],
    ],
    's',
  );
}
function sheet(c: Content, comments: Comment[] = [], o = first) {
  c.grey(0).text(o.units === 'metric' ? '1:100' : '1" = 8\'-4"', 950, 760, 8);
  const data = buildPdf([{ width: 1200, height: 820, content: c, comments }]);
  return o.rotate ? turnPage(data, o.rotate) : data;
}
it('lists windows without asking and limits a layerless code to its own piece', async () => {
  const { dir, run, read } = accuracyCli();
  const count = 12;
  for (const named of [false, true]) {
    const c = new Content();
    if (!named) c.layer('EDGES');
    c.grey(0, 0.6);
    for (let i = 0; i < count; i++) frame(c, 120, 180 + i * 40, 1.2, 0.2);
    if (!named) c.end();
    const comments = named
      ? [
          { text: 'X1', x0: 130, x1: 142, y0: 168, y1: 174 },
          { text: 'X1 Narrow assembly 200', x0: 640, x1: 760, y0: 70, y1: 76 },
        ]
      : [];
    c.layer('LINES')
      .pen(0x0040d9)
      .line(160, 80, 160 + 9 * m, 80)
      .end();
    writeFileSync(join(dir, 'w.pdf'), sheet(c, comments));
    await run('summary', 'w.pdf', '--system', 'R=LINES', '--save', 'w.json');
    const doc = read('w.json');
    assert.equal(doc.framed_skipped?.length, 1);
    assert.equal(doc.framed_skipped[0].count, count - Number(named));
    assert.equal(doc.totals.assigned, 9);
    assert.equal(doc.totals.unassigned, 0);
    if (named) {
      assert.equal(doc.items[0].count, 1);
      assert.equal(doc.items[0].length_m, 1.2);
    } else {
      assert.equal(doc.items, undefined);
      await run('bill', '1=w.json', '--xlsx', 'b.xlsx');
      const answer = JSON.parse(
        readAnswer(
          readWorkbookValues(readFileSync(join(dir, 'b.xlsx'))).properties,
        ) ?? '',
      );
      assert.deepEqual(answer.must_ask, []);
      await run(
        'summary',
        'w.pdf',
        '--item',
        'EDGES@#000000=Given',
        '--save',
        'given.json',
      );
      assert.equal(read('given.json').items[0].count, count);
    }
  }
});

it('shows the selected number of kinds, with a counted layer ahead of longer pieces', async () => {
  const { dir, run, read } = accuracyCli();
  const c = new Content();
  for (let i = 1; i <= 7; i++) {
    c.layer(`L${i}`).grey(0, 0.6);
    frame(c, 100, 100 + 60 * i, i, 0.2);
    if (i === 1) c.text('A Ø125 UP', 650, 600);
    c.end();
  }
  c.layer('REF|OTHER').grey(0, 0.6);
  frame(c, 100, 610, 10, 0.2);
  c.end();
  writeFileSync(join(dir, 's.pdf'), sheet(c));
  for (const n of [5, 0, 7]) {
    const out = await run(
      'summary',
      's.pdf',
      ...(n === 5 ? [] : ['--frames-listed', String(n)]),
      '--save',
      's.json',
    );
    const doc = read('s.json');
    assert.equal(doc.framed_skipped.length, n);
    assert.equal(doc.framed_skipped_more ?? 0, 7 - n);
    assert.equal(doc.frames_listed, n);
    assert.deepEqual(
      doc.framed_skipped.map((r: { length_m: number }) => r.length_m),
      [1, 7, 6, 5, 4, 3, 2].slice(0, n),
    );
    if (n === 5) assert.deepEqual(out.framed_skipped, doc.framed_skipped);
  }
});

it('keeps neighbours and a much shorter enclosed piece distinct', async () => {
  const { dir, run, read } = accuracyCli();
  const c = new Content().layer('PARTS').grey(0, 0.6);
  frame(c, 100, 100, 5, 0.2);
  frame(c, 100, 108, 5, 0.2);
  frame(c, 100, 300, 10, 1);
  frame(c, 180, 300 + 0.4 * m, 2, 0.2);
  c.end();
  writeFileSync(join(dir, 's.pdf'), sheet(c));
  await run(
    'summary',
    's.pdf',
    '--item',
    'PARTS@#000000=Given',
    '--save',
    's.json',
  );
  const items = read('s.json').items;
  assert.deepEqual(
    items
      .map((r: { count: number; length_m: number }) => [r.count, r.length_m])
      .sort(),
    [
      [1, 10],
      [3, 12],
    ],
  );
});

it('keeps outer dimensions in summary and bills the chosen outline', async () => {
  const { dir, run, read } = accuracyCli();
  const s = channelSheet(first, { ...base, colour: 0, insetM: 0.04 });
  writeFileSync(join(dir, 's.pdf'), s.pdf);
  for (const mode of ['outer', 'inner', 'separate']) {
    await run(
      'summary',
      's.pdf',
      '--item-nested',
      mode,
      '--remember',
      '--save',
      's.json',
    );
    const doc = read('s.json');
    assert.equal(doc.items.length, mode === 'separate' ? 2 : 1);
    assert.equal(doc.items[0].length_m, s.expect.lengthM);
    assert.equal(doc.replay.flags['item-nested'], mode);
    await run('bill', '1=s.json', '--xlsx', 'b.xlsx', '--force');
    const rows = records(
      readWorkbook(readFileSync(join(dir, 'b.xlsx'))),
      'Bill',
    );
    const lengths = rows
      .filter((r) => r.basis === 'measured items')
      .map((r) => r.quantity)
      .sort();
    const inside = Number(s.expect.innerLengthM?.toFixed(3));
    assert.deepEqual(
      lengths,
      mode === 'separate'
        ? [inside, s.expect.lengthM]
        : [mode === 'inner' ? inside : s.expect.lengthM],
    );
  }
});

function registrationGrid() {
  const c = new Content().grey(0.5, 0.4);
  for (let i = 0; i < 24; i++) {
    const x = 80 + 29 * i,
      y = 87 + 23 * i;
    c.line(x, 180 + (i % 3) * 10, x, 430 - i * 3).line(
      110 + 2 * i,
      y,
      740 - i * 4,
      y,
    );
  }
  return c;
}
it('nets coded double outlines once and leaves uncoded black strokes in both length passes', async () => {
  const { dir, run, read } = accuracyCli();
  const c = registrationGrid();
  c.layer('PARTS').grey(0, 0.6);
  const inset = 0.04,
    length = 5,
    runM = 10;
  c.line(180, 255, 180 + runM * m, 255);
  frame(c, 170, 360, length, 0.2);
  frame(
    c,
    170 + inset * m,
    360 + inset * m,
    length - 2 * inset,
    0.2 - 2 * inset,
  );
  c.end().layer('OTHER').grey(0, 0.6);
  frame(c, 170, 465, length, 0.2);
  c.end();
  const data = sheet(c, [
    { text: 'X1', x0: 194, x1: 204, y0: 350, y1: 356 },
    { text: 'X1 Narrow assembly 200', x0: 640, x1: 760, y0: 70, y1: 76 },
  ]);
  const selector = 'PARTS@#000000';
  for (const file of ['a', 'b']) {
    writeFileSync(join(dir, `${file}.pdf`), data);
    await run(
      'summary',
      `${file}.pdf`,
      '--item-nested',
      'inner',
      '--system',
      `R=${selector}`,
      '--save',
      `${file}.json`,
    );
    const doc = read(`${file}.json`);
    assert.equal(doc.totals.assigned, runM);
    assert.equal(doc.items[0].count, 1);
    assert.equal(doc.framed_skipped[0].selector, 'OTHER@#000000');
  }
  await run(
    'overlap',
    'a.pdf',
    'b.pdf',
    '--item-nested',
    'inner',
    '--group',
    `R=${selector}`,
    '--save',
    'o.json',
  );
  const o = read('o.json');
  assert.equal(o.details[0].placed, true);
  assert.equal(o.details[0].shared_m, runM);
  await run(
    'bill',
    '1=a.json',
    '1=b.json',
    '--overlap',
    'o.json',
    '--xlsx',
    'b.xlsx',
  );
  const rows = records(readWorkbook(readFileSync(join(dir, 'b.xlsx'))), 'Bill');
  assert.equal(
    rows.find((r) => r.basis === 'measured items')?.quantity,
    length - 2 * inset,
  );
  assert.equal(rows.find((r) => r.basis === 'counted items')?.quantity, 1);
  await run(
    'overlap',
    'a.pdf',
    'b.pdf',
    '--group',
    'B=OTHER',
    '--save',
    'unclaimed.json',
  );
  assert.equal(read('unclaimed.json').details[0].shared_m, length);
  await run(
    'overlap',
    'a.pdf',
    'b.pdf',
    '--group',
    'B=OTHER',
    '--item',
    'OTHER@#000000=Given',
    '--save',
    'claimed.json',
  );
  assert.equal(read('claimed.json').details[0].shared_m, 0);
});

it('prefers actual corner joins when the two outlines fit within the allowed corner gap', async () => {
  const { dir, run, read } = accuracyCli();
  const c = new Content().layer('PARTS').grey(0, 0.6);
  const length = 5,
    width = 0.2,
    d = 0.01;
  for (const [i, order] of [
    [d, 0],
    [0, d],
  ].entries()) {
    const x = 180,
      y = 160 + i * 100;
    for (const inset of order) {
      const a = x + inset * m,
        b = x + (length - inset) * m,
        u = y + inset * m,
        v = y + (width - inset) * m;
      c.line(a, u, b, u).line(a, v, b, v).line(a, u, a, v).line(b, u, b, v);
    }
  }
  c.end();
  writeFileSync(join(dir, 's.pdf'), sheet(c));
  await run(
    'summary',
    's.pdf',
    '--item',
    'PARTS@#000000=Given',
    '--save',
    's.json',
  );
  const items = read('s.json').items;
  assert.equal(items.length, 1);
  assert.equal(items[0].count, 2);
  assert.equal(items[0].length_m, 2 * length);
  assert.equal(items[0].inner_length_m, 2 * (length - 2 * d));
  assert.equal(items[0].inner_width_m, Number((width - 2 * d).toFixed(3)));
});

it('bills adjacent double outlines with different inner widths on one sheet', async () => {
  const { dir, run, read } = accuracyCli();
  const c = new Content().layer('PARTS').grey(0, 0.6);
  const length = 5,
    width = 0.2,
    insets = [0.03, 0.04];
  for (const [i, d] of insets.entries()) {
    const y = 100 + 8 * i;
    frame(c, 100, y, length, width);
    frame(c, 100 + d * m, y + d * m, length - 2 * d, width - 2 * d);
  }
  c.end();
  writeFileSync(join(dir, 's.pdf'), sheet(c));
  await run(
    'summary',
    's.pdf',
    '--item',
    'PARTS@#000000=Given',
    '--item-nested',
    'inner',
    '--save',
    's.json',
  );
  assert.equal(read('s.json').items.length, 2);
  await run('bill', '1=s.json', '--xlsx', 'b.xlsx');
  const rows = records(readWorkbook(readFileSync(join(dir, 'b.xlsx'))), 'Bill');
  assert.equal(
    rows.find((r) => r.basis === 'counted items')?.quantity,
    insets.length,
  );
  assert.equal(
    rows.find((r) => r.basis === 'measured items')?.quantity,
    Number(insets.reduce((sum, d) => sum + length - 2 * d, 0).toFixed(3)),
  );
});

it('bounds the printed list and retains the requested number in a save', async () => {
  const { dir, run, read } = accuracyCli();
  const c = new Content().grey(0, 0.6);
  const count = 55;
  for (let i = 0; i < count; i++)
    frame(c, 100, 80 + 12 * i, 4, 0.06 + i * 0.005);
  writeFileSync(join(dir, 's.pdf'), sheet(c));
  const doc = await run(
    'summary',
    's.pdf',
    '--frames-listed',
    String(count),
    '--save',
    's.json',
  );
  const n = (doc.framed_skipped as unknown[]).length;
  assert.ok(n > 0 && n < count);
  assert.equal(doc.framed_skipped_more, count - n);
  assert.equal(read('s.json').framed_skipped.length, count);
  await assert.rejects(
    run('summary', 's.pdf', '--frames-listed', '1.2'),
    /--frames-listed takes/,
  );
  await assert.rejects(
    run('summary', 's.pdf', '--item-nested', 'both'),
    /--item-nested takes/,
  );
});

it('keeps a named inner selector and recognises bars that only span a narrow inset', async () => {
  const { dir, run, read } = accuracyCli();
  const c = new Content();
  const width = 0.4,
    inner = 0.16,
    end = 0.04,
    length = 5;
  for (const y of [180, 270, 360]) {
    c.layer('EDGES').grey(0, 0.6);
    frame(c, 150, y, length, width);
    if (y === 360) c.end().layer('PARTS').pen(0x0040d9, 0.6);
    const top = y + (m * (width - inner)) / 2;
    frame(c, 150 + m * end, top, length - 2 * end, inner);
    if (y === 180)
      for (const x of [170, 190, 210]) c.line(x, top, x, top + m * inner);
    c.end();
  }
  writeFileSync(
    join(dir, 's.pdf'),
    sheet(c, [
      { text: 'X1', x0: 190, x1: 200, y0: 170, y1: 176 },
      { text: 'X1 Narrow assembly 200', x0: 640, x1: 760, y0: 70, y1: 76 },
    ]),
  );
  await run(
    'summary',
    's.pdf',
    '--item',
    'PARTS@#0040d9=Named',
    '--save',
    's.json',
  );
  const doc = read('s.json');
  const [code, given] = ['code', 'given'].map((basis) =>
    doc.items.find((r: { basis: string }) => r.basis === basis),
  );
  assert.equal(code.count, 1);
  assert.equal(code.inner, 'bars');
  assert.equal(given.count, 1);
  assert.equal(given.selector, 'PARTS@#0040d9');
  assert.equal(given.inner_length_m, length - 2 * end);
  assert.equal(doc.framed_skipped[0].inner, 'none');
  assert.equal(doc.framed_skipped[0].count, 1);
  await run(
    'summary',
    's.pdf',
    '--item-nested',
    'inner',
    '--frames-listed',
    '0',
    '--save',
    'plain.json',
  );
  await run(
    'summary',
    's.pdf',
    '--again',
    'plain.json',
    '--save',
    'replayed.json',
  );
  const replay = read('replayed.json');
  assert.equal(replay.item_nested, 'inner');
  assert.equal(replay.frames_listed, 0);
  assert.equal(replay.framed_skipped_more, 1);
});

it('keeps compatible key and catalogue captions and ignores inner caps as bars in separate mode', async () => {
  const { dir, run, read } = accuracyCli();
  const c = new Content().layer('PARTS').grey(0, 0.6);
  for (const d of [0, 0.04]) {
    frame(c, 750 + d * m, 100 + d * m, 2 - d * 2, 0.2 - d * 2);
    const x = 150 + d * m,
      y = 220 + d * m,
      r = 150 + (5 - d) * m,
      b = 220 + (0.2 - d) * m;
    c.line(x, y, r, y).line(r, b, x, b).line(x, y, x, b).line(r, b, r, y);
  }
  c.end();
  writeFileSync(
    join(dir, 's.pdf'),
    sheet(c, [
      { text: 'X1', x0: 170, x1: 180, y0: 210, y1: 216 },
      { text: 'X1 Assembly', x0: 814, x1: 864, y0: 99, y1: 107 },
      { text: 'X1 Assembly 200', x0: 810, x1: 910, y0: 490, y1: 498 },
    ]),
  );
  await run(
    'summary',
    's.pdf',
    '--key',
    '730,90,880,130',
    '--item-nested',
    'separate',
    '--save',
    's.json',
  );
  const doc = read('s.json');
  assert.equal(doc.items?.length, 2);
  for (const item of doc.items) {
    assert.equal(item.basis, 'sample');
    assert.equal(item.section, '200');
    assert.equal(item.inner, 'none');
  }
});

it('keeps enlarged detail frames out of shared pipe and matches a double outline before its neighbour', async () => {
  const { dir, run, read } = accuracyCli();
  const length = 5,
    neighbour = length + 0.1,
    inset = 0.04,
    runM = 10;
  const options = ['--item-nested', 'inner', '--item', 'PARTS@#0040d9=Named'];
  for (const file of ['a', 'b']) {
    const c = registrationGrid();
    c.layer('PARTS').pen(0x0040d9, 0.6);
    c.line(180, 255, 180 + runM * m, 255);
    function double(y: number, l: number, pen: number) {
      c.pen(0x0040d9, pen);
      frame(c, 170, y, l, 0.2);
      frame(c, 170 + inset * m, y + inset * m, l - 2 * inset, 0.2 - 2 * inset);
    }
    if (file === 'b') double(354, neighbour, 0.35);
    double(360, length, 0.6);
    frame(c, 170, 740, 2 * 2, 0.2 * 2);
    c.end()
      .grey(0)
      .text('MAIN PLAN SCALE 1:100', 120, 170)
      .text('DETAIL SCALE 1:50', 170, 770);
    writeFileSync(join(dir, `${file}.pdf`), sheet(c));
    await run(
      'summary',
      `${file}.pdf`,
      ...options,
      '--system',
      'R=PARTS',
      '--save',
      `${file}.json`,
    );
    const s = read(`${file}.json`);
    assert.equal(s.totals.assigned, runM);
    assert.equal(s.views.length, 1);
    assert.equal(s.items.length, file === 'b' ? 2 : 1);
  }
  await run(
    'overlap',
    'a.pdf',
    'b.pdf',
    ...options,
    '--group',
    'R=PARTS',
    '--save',
    'o.json',
  );
  const o = read('o.json');
  assert.equal(o.details[0].shared_m, runM);
  await run(
    'bill',
    '1=a.json',
    '1=b.json',
    '--overlap',
    'o.json',
    '--xlsx',
    'b.xlsx',
  );
  const rows = records(readWorkbook(readFileSync(join(dir, 'b.xlsx'))), 'Bill');
  assert.equal(rows.find((r) => r.basis === 'counted items')?.quantity, 2);
  assert.equal(
    rows.find((r) => r.basis === 'measured items')?.quantity,
    length + neighbour - 4 * inset,
  );
  assert.equal(rows.at(-1)?.quantity, runM);
});

it('keeps conflicting named pieces out of measured pipe and colour questions', async () => {
  const { dir, run, read } = accuracyCli();
  for (const colour of [0, 0x0040d9]) {
    const plan = channelSheet(first, {
      ...base,
      colour,
      singleRow: false,
      conflict: true,
      contrast: true,
    });
    writeFileSync(join(dir, 's.pdf'), plan.pdf);
    await run('summary', 's.pdf', '--system', 'R=PARTS', '--save', 's.json');
    const doc = read('s.json');
    assert.equal(doc.framed_skipped[0].count, plan.expect.count);
    assert.equal(doc.totals.assigned, 0);
    assert.ok(
      !doc.unassigned.some(
        (r: { selector: string }) =>
          r.selector === doc.framed_skipped[0].selector,
      ),
    );
  }
});

it('distinguishes unnamed inset widths and pens in the owner questions', async () => {
  const { dir, run, read } = accuracyCli();
  const c = new Content().layer('PARTS').pen(0x0040d9, 0.6);
  for (const [i, d] of [0.03, 0.04, 0.04].entries()) {
    if (i === 2) c.pen(0x0040d9, 0.35);
    const y = 180 + i * 60;
    frame(c, 150, y, 5, 0.2);
    frame(c, 150 + d * m, y + d * m, 5 - 2 * d, 0.2 - 2 * d);
  }
  c.end();
  writeFileSync(join(dir, 's.pdf'), sheet(c));
  await run('summary', 's.pdf', '--save', 's.json');
  const doc = read('s.json');
  assert.equal(doc.framed_unnamed.length, 3);
  await run('bill', '1=s.json', '--xlsx', 'b.xlsx');
  const answer = JSON.parse(
    readAnswer(
      readWorkbookValues(readFileSync(join(dir, 'b.xlsx'))).properties,
    ) ?? '',
  );
  assert.equal(new Set(answer.must_ask).size, doc.framed_unnamed.length);
});

it('reads an outer sample before an inner override and refuses any two written codes', async () => {
  const { dir, run, read } = accuracyCli();
  for (const conflict of [false, true]) {
    const c = new Content().layer('OUTER').grey(0, 0.6);
    frame(c, 150, 220, 5, 0.2);
    frame(c, 750, 100, 2, 0.2);
    const comments = [
      { text: 'X1 Assembly', x0: 814, x1: 864, y0: 99, y1: 107 },
    ];
    if (conflict) {
      frame(c, 750, 160, 2, 0.2);
      comments.push(
        { text: 'Assembly 200', x0: 814, x1: 872, y0: 159, y1: 167 },
        { text: 'Y1', x0: 180, x1: 192, y0: 211, y1: 217 },
        { text: 'Y1 Assembly 200', x0: 810, x1: 910, y0: 490, y1: 498 },
      );
    }
    c.end().layer('INSET').grey(0, 0.6);
    frame(c, 150 + 0.04 * m, 220 + 0.04 * m, 4.92, 0.12);
    c.end();
    writeFileSync(join(dir, 's.pdf'), sheet(c, comments));
    await run(
      'summary',
      's.pdf',
      '--key',
      '730,90,880,180',
      '--item',
      'INSET@#000000=Other',
      '--save',
      's.json',
    );
    const doc = read('s.json');
    if (conflict) {
      assert.equal(doc.items, undefined);
      assert.equal(doc.framed_skipped[0].reason, 'conflicting names');
    } else {
      assert.equal(doc.items[0].caption, 'Assembly');
      assert.equal(doc.items[0].basis, 'sample');
      assert.equal(doc.items[0].selector, 'OUTER@#000000');
    }
  }
});

it('measures only untouched layerless strokes when a nearby piece has conflicting codes', async () => {
  const { dir, run, read } = accuracyCli();
  const c = registrationGrid().grey(0, 0.6);
  const length = 5;
  frame(c, 170, 360, length, 0.2);
  frame(c, 170, 470, length, 0.2);
  const data = sheet(c, [
    { text: 'X1', x0: 190, x1: 200, y0: 350, y1: 356 },
    { text: 'Y1', x0: 220, x1: 230, y0: 350, y1: 356 },
    { text: 'X1 Assembly 200', x0: 810, x1: 910, y0: 490, y1: 498 },
    { text: 'Y1 Assembly 200', x0: 810, x1: 910, y0: 510, y1: 518 },
  ]);
  const group = 'R=(no layer)@#000000';
  for (const f of ['a', 'b']) writeFileSync(join(dir, `${f}.pdf`), data);
  await run('summary', 'a.pdf', '--system', group, '--save', 's.json');
  const doc = read('s.json');
  assert.equal(doc.totals.assigned, length);
  assert.equal(
    doc.framed_skipped.find(
      (r: { reason: string }) => r.reason === 'conflicting names',
    ).count,
    1,
  );
  await run('overlap', 'a.pdf', 'b.pdf', '--group', group, '--save', 'o.json');
  assert.equal(read('o.json').details[0].shared_m, length);
});

it('uses the scale of a second plan for retained outlines in both passes', async () => {
  const { dir, run, read } = accuracyCli();
  const c = registrationGrid().layer('OTHER').grey(0, 0.6);
  const length = 5;
  frame(c, 170, 740, length * 2, 0.2 * 2);
  c.end()
    .grey(0)
    .text('MAIN PLAN SCALE 1:100', 120, 170)
    .text('ROOF PLAN SCALE 1:50', 170, 770);
  const data = sheet(c);
  for (const f of ['a', 'b']) {
    writeFileSync(join(dir, `${f}.pdf`), data);
    await run(
      'summary',
      `${f}.pdf`,
      '--system',
      'R=OTHER',
      '--save',
      `${f}.json`,
    );
    const doc = read(`${f}.json`);
    assert.equal(doc.views.length, 1);
    assert.equal(doc.totals.assigned, length);
  }
  await run(
    'overlap',
    'a.pdf',
    'b.pdf',
    '--group',
    'R=OTHER',
    '--save',
    'o.json',
  );
  const o = read('o.json');
  assert.equal(o.details[0].shared_m, length);
  assert.equal(o.totals.general_m, length);
  // Disabling the reader keeps the previous single-scale overlap pass.
  await run(
    'overlap',
    'a.pdf',
    'b.pdf',
    '--group',
    'R=OTHER',
    '--no-items',
    '--save',
    'original.json',
  );
  assert.equal(read('original.json').details[0].shared_m, 2 * length);
  await run(
    'bill',
    '1=a.json',
    '1=b.json',
    '--overlap',
    'o.json',
    '--xlsx',
    'b.xlsx',
  );
  const rows = records(readWorkbook(readFileSync(join(dir, 'b.xlsx'))), 'Bill');
  assert.equal(rows.at(-1)?.quantity, length);
});

it('ranks a counted label above an isolated copy with the same spelling', async () => {
  const { dir, run, read } = accuracyCli();
  const c = new Content();
  for (const [i, layer] of ['A', 'B'].entries()) {
    c.layer(layer).grey(0, 0.6);
    frame(c, 120, 300 + 60 * i, 2 + i, 0.2);
    c.text('DN50', 175, 180 + 110 * i, 5).end();
  }
  c.layer('LINES').pen(0x0040d9).line(150, 180, 450, 180).end();
  writeFileSync(join(dir, 's.pdf'), sheet(c));
  await run(
    'summary',
    's.pdf',
    '--system',
    'R=LINES',
    '--frames-listed',
    '1',
    '--save',
    's.json',
  );
  assert.equal(read('s.json').framed_skipped[0].selector, 'A@#000000');
});

for (const mode of [
  'named',
  'grey',
  'touched grey',
  'mixed grey',
  'restricted mixed grey',
  'joined system',
  'general only',
  'detail only',
  'extension',
])
  it(`nets registered sheets with a text box, ${mode}`, async () => {
    const named = !mode.includes('grey');
    const touched = mode === 'touched grey' || mode.endsWith('mixed grey');
    const extra = mode === 'extension' ? 0.6 : 0;
    const { dir, run, read } = accuracyCli();
    const c = registrationGrid()
      .layer('AUX')
      .pen(named ? 0x0040d9 : 0x777777, 0.75);
    c.line(150, 200, 150 + 6 * m, 200);
    frame(c, 180, 340, 6, 4);
    if (mode.endsWith('mixed grey')) frame(c, 480, 340, 6, 4);
    if (extra) c.line(180 + 6.1 * m, 340, 180 + 6.6 * m, 340);
    c.end()
      .layer('ROUTE')
      .pen(0xc50022, 1)
      .line(370, 290, 370 + 10 * m, 290);
    if (touched) c.line(210, 340 - 2 * m, 210, 340);
    c.end();
    const notes = [
      { text: 'First', x0: 210, x1: 254, y0: 370, y1: 378 },
      { text: 'Second', x0: 210, x1: 254, y0: 395, y1: 403 },
    ];
    if (mode.endsWith('mixed grey'))
      notes.push(
        ...notes.map((n) => ({ ...n, x0: n.x0 + 300, x1: n.x1 + 300 })),
      );
    for (const file of ['a', 'b']) {
      const data = sheet(
        c,
        mode === (file === 'a' ? 'detail only' : 'general only') ? [] : notes,
      );
      writeFileSync(join(dir, `${file}.pdf`), data);
      await run(
        'summary',
        `${file}.pdf`,
        ...(mode === 'joined system'
          ? ['--system', 'Flow=AUX+ROUTE']
          : [
              '--system',
              'R=ROUTE',
              ...(named ? ['--system', 'A=AUX'] : ['--list-layer', 'AUX']),
            ]),
        '--save',
        `${file}.json`,
      );
      const s = read(`${file}.json`);
      assert.equal(s.totals.assigned, named ? 36 + extra : touched ? 12 : 10);
      assert.equal(s.totals.unassigned, named ? 0 : touched ? 26 : 6);
    }
    await run(
      'overlap',
      'a.pdf',
      'b.pdf',
      ...(mode === 'restricted mixed grey'
        ? ['--exclude', '135,185,340,215']
        : []),
      '--save',
      'o.json',
    );
    const o = read('o.json');
    assert.equal(o.details[0].placed, true);
    assert.ok(o.note_runs.length >= 4);
    await run(
      'bill',
      '1=a.json',
      '1=b.json',
      '--overlap',
      'o.json',
      ...(named ? [] : ['--assign', 'AUX=A']),
      '--xlsx',
      'b.xlsx',
    );
    const doc = JSON.parse(
      readAnswer(
        readWorkbookValues(readFileSync(join(dir, 'b.xlsx'))).properties,
      ) ?? '',
    );
    assert.equal(
      doc.set_total_m,
      named
        ? 36 + extra
        : mode === 'restricted mixed grey'
          ? 44
          : touched
            ? 38
            : 16,
    );
  });

it('nets registered sheets from different pages of the same file without matching a page to itself', async () => {
  const { dir, run, read } = accuracyCli();
  const pages = [1, 2].map((page) => {
    const c = registrationGrid().layer('AUX').pen(0x0040d9, 0.75);
    c.line(150, 200, 150 + 6 * m, 200);
    if (page === 2) frame(c, 180, 340, 6, 4);
    c.end().grey(0).text('1:100', 950, 760, 8);
    return {
      width: 1200,
      height: 820,
      content: c,
      comments:
        page === 1
          ? []
          : [
              { text: 'First', x0: 210, x1: 254, y0: 370, y1: 378 },
              { text: 'Second', x0: 210, x1: 254, y0: 395, y1: 403 },
            ],
    };
  });
  writeFileSync(join(dir, 'plan.pdf'), buildPdf(pages));
  for (const page of ['1', '2'])
    await run(
      'summary',
      'plan.pdf',
      '--page',
      page,
      '--system',
      'A=AUX',
      '--save',
      `p${page}.json`,
    );
  await run(
    'overlap',
    'plan.pdf',
    'plan.pdf',
    '--detail-page',
    '2',
    '--save',
    'o.json',
  );
  assert.ok(read('o.json').details[0].placed);
  await run(
    'bill',
    '1=p1.json',
    '1=p2.json',
    '--overlap',
    'o.json',
    '--xlsx',
    'b.xlsx',
  );
  const doc = JSON.parse(
    readAnswer(
      readWorkbookValues(readFileSync(join(dir, 'b.xlsx'))).properties,
    ) ?? '',
  );
  assert.equal(doc.set_total_m, 26);
});
