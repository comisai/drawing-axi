import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { accuracyCli } from '../accuracy-cli.ts';
import {
  chamberLegs,
  conventions,
  reachSheet,
  tagSet,
} from '../fixtures/accuracy.ts';
import { buildPdf, type Comment, Content, turnPage } from '../fixtures/pdf.ts';
import { band, swatchKey } from '../fixtures/sample.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';

const args = ['measure', 'p.pdf', '--group', 'G=ROUTE', '--save', 'm.json'];
const summary = ['summary', 'p.pdf', '--system', 'G=ROUTE', '--save', 's.json'];
const first = [...conventions()][0];
assert.ok(first);
for (const c of conventions())
  for (const o of c.rotate ? [c] : [c, { ...c, rotate: 180 as const }]) {
    it(`learns a repeated paper gap ${JSON.stringify(o)}`, async () => {
      const { dir, run, read } = accuracyCli();
      for (const gap of [2.5, 5]) {
        const s = reachSheet(o, [1, ...Array(5).fill(gap)]);
        writeFileSync(join(dir, 'p.pdf'), s.pdf);
        const doc = await run(...args);
        const m = read('m.json');
        assert.equal(m.groups[0].sized_m, 6 * s.length, JSON.stringify(m.runs));
        assert.equal(m.settings.reach_mm, gap);
        assert.equal(m.settings.reach_labels, 5);
        assert.deepEqual(
          m.labels.map((l: { off_mm: number }) => l.off_mm),
          [gap, 1],
        );
        assert.deepEqual(doc.sized_by, m.labels);
        assert.match(String(doc.settings), /learned from 5 labels/);
        for (const flags of [
          ['--reach-learn', 'off'],
          ['--reach', '1.5'],
        ]) {
          await run(...args, ...flags);
          assert.equal(read('m.json').groups[0].sized_m, s.length);
        }
      }
    });
    it(`keeps both competing runs visible ${JSON.stringify(o)}`, async () => {
      const { dir, run, read } = accuracyCli();
      const text =
        o.units === 'inch' ? '5" 2%' : o.lang === 'he' ? '%2-125Ø' : 'Ø125-2%';
      const note = o.units === 'inch' ? 'line Ø80 to rack' : 'line 2" to rack';
      const pair = competing(126, note, text, o.units === 'inch');
      writeFileSync(
        join(dir, 'p.pdf'),
        o.rotate ? turnPage(pair, o.rotate) : pair,
      );
      await run(
        'measure',
        'p.pdf',
        '--group',
        'A=ONE',
        '--group',
        'B=TWO',
        '--reach',
        '6',
        '--save',
        'm.json',
      );
      const m = read('m.json');
      assert.deepEqual(
        m.groups.map((r: { sized_m: number }) => r.sized_m),
        [0, 0],
      );
      assert.deepEqual(
        m.unplaced[0].runs.map((r: { group: string }) => r.group),
        ['B', 'A'],
      );
      assert.equal(m.size_conflicts[0].outcome, 'unsized');
    });
    it(`offers a leg only between agreeing chambers ${JSON.stringify(o)}`, async () => {
      const { dir, run, read } = accuracyCli();
      for (const last of ['same', 'different', 'absent'] as const) {
        const s = chamberLegs(o, last);
        writeFileSync(join(dir, 'p.pdf'), s.pdf);
        await run(...args);
        const m = read('m.json');
        assert.equal(
          m.groups[0].unsized_m,
          s.middle + (last === 'absent' ? s.width : 0),
          JSON.stringify(m.runs),
        );
        if (last !== 'same') {
          assert.equal(m.size_proposals, undefined);
          continue;
        }
        assert.equal(m.size_proposals?.length, 1);
        const p = m.size_proposals[0];
        assert.equal(p.length_m, s.middle);
        assert.equal(p.size, s.size);
        assert.deepEqual(p.labels.sort(), [`${s.size}-1%`, `${s.size}-2%`]);
        await run(...args, '--carry-chambers', 'agree');
        const carried = read('m.json');
        assert.equal(carried.groups[0].unsized_m, 0);
        assert.equal(
          carried.runs.find(
            (r: { length_m: number }) => r.length_m === s.middle,
          ).basis,
          'along',
        );
      }
    });
  }

it('does not learn from isolated, scattered, distant or standalone sizes', async () => {
  const { dir, run, read } = accuracyCli();
  for (const [gaps, plain] of [
    [[5, 5, null, null, null, null], false],
    [[2, 4, 6], false],
    [[7, 7, 7], false],
    [[5, 5, 5], true],
  ] as const) {
    const s = reachSheet(first, [...gaps], plain);
    writeFileSync(join(dir, 'p.pdf'), s.pdf);
    const doc = await run(...args, ...(plain ? ['--plain'] : []));
    const m = read('m.json');
    assert.equal(m.groups[0].sized_m, 0);
    assert.equal(m.settings.reach_mm, 1.5);
    if (gaps.length === 6) {
      assert.match(String(doc.size_labels), /2 more sit 5 mm from a run/);
      await run(...args, '--reach-labels', '2');
      assert.equal(read('m.json').groups[0].sized_m, 2 * s.length);
    }
    if (gaps[0] === 7) {
      await run(...args, '--reach-max', '4');
      assert.equal(read('m.json').groups[0].sized_m, 3 * s.length);
    }
  }
});

function competing(
  second: number,
  note?: string,
  text = 'Ø125-2%',
  inch = false,
) {
  const c = new Content();
  const m = 720 / 25.4;
  c.layer('ONE')
    .pen(0x0040d9, 1)
    .line(100, 100, 100 + 10 * m, 100)
    .end();
  c.layer('TWO')
    .pen(0xce0033, 1)
    .line(100, second, 100 + 10 * m, second)
    .end();
  c.grey(0).text(inch ? '1" = 8\'-4"' : '1:100', 450, 200, 8);
  const comments: Comment[] = [{ text, x0: 150, x1: 195, y0: 111, y1: 118 }];
  if (note)
    comments.push({
      text: note,
      x0: 250,
      x1: 320,
      y0: second + 1,
      y1: second + 7,
    });
  return buildPdf([{ width: 650, height: 320, content: c, comments }]);
}
it('checks both competing runs including the one beyond an explicit reach', async () => {
  const { dir, run, read } = accuracyCli();
  writeFileSync(join(dir, 'p.pdf'), competing(126));
  for (const reach of ['3', '6']) {
    await run(
      'measure',
      'p.pdf',
      '--group',
      'A=ONE',
      '--group',
      'B=TWO',
      '--reach',
      reach,
      '--save',
      'm.json',
    );
    const m = read('m.json');
    assert.deepEqual(
      m.groups.map((g: { sized_m: number }) => g.sized_m),
      [0, 0],
    );
    assert.deepEqual(
      m.unplaced[0].runs.map((r: { group: string }) => r.group),
      ['B', 'A'],
    );
  }
});
it('uses a sentence as contrary evidence only on its own run', async () => {
  const { dir, run, read } = accuracyCli();
  for (const near of [true, false]) {
    writeFileSync(
      join(dir, 'p.pdf'),
      competing(near ? 126 : 142, 'service line 2" to rack'),
    );
    await run(
      'measure',
      'p.pdf',
      '--group',
      'A=ONE',
      '--group',
      'B=TWO',
      '--reach',
      '6',
      '--save',
      'm.json',
    );
    const m = read('m.json');
    if (near) {
      assert.equal(m.groups[1].sized_m, 0);
      assert.equal(m.size_conflicts[0].outcome, 'unsized');
      assert.deepEqual(m.size_conflicts[0].own, ['2"']);
    } else assert.equal(m.groups[0].sized_m, 10);
  }
});
it('uses the selected reach and chamber policy in summary and bill', async () => {
  const { dir, run, read } = accuracyCli();
  const s = reachSheet(first, [1, 5, 5, 5, 5, 5]);
  writeFileSync(join(dir, 'p.pdf'), s.pdf);
  const learned = await run(...summary);
  assert.deepEqual(learned.settings, { reach_mm: 5, reach_labels: 5 });
  assert.equal(read('s.json').settings.reach_labels, 5);
  assert.equal(
    read('s.json').sizes.find((r: { size: string }) => r.size === s.size)
      .length_m,
    s.length * 6,
  );
  await run(...summary, '--reach', '1.5');
  assert.equal(
    read('s.json').sizes.find((r: { size: string }) => r.size === s.size)
      .length_m,
    s.length,
  );
  const a = chamberLegs(first, 'same');
  writeFileSync(join(dir, 'p.pdf'), a.pdf);
  for (const agree of [false, true]) {
    await run(...summary, ...(agree ? ['--carry-chambers', 'agree'] : []));
    const doc = read('s.json');
    if (!agree) assert.equal(doc.size_proposals[0].length_m, a.middle);
    const expected = 2 * a.width + (agree ? a.middle : 0);
    assert.equal(
      doc.sizes.find((r: { size: string }) => r.size === a.size).length_m,
      expected,
    );
    await run('bill', '1=s.json', '--xlsx', 'b.xlsx', '--force');
    const rows = records(
      readWorkbook(readFileSync(join(dir, 'b.xlsx'))),
      'Bill',
    );
    assert.ok(
      rows.some((r) => r.quantity === expected),
      JSON.stringify(rows).slice(0, 450),
    );
  }
  writeFileSync(join(dir, 'p.pdf'), chamberLegs(first, 'same', true).pdf);
  await run(...args, '--carry-chambers', 'agree');
  assert.equal(read('m.json').size_proposals, undefined);
  assert.equal(read('m.json').groups[0].unsized_m, a.middle);
});

it('keeps fixed reach and chamber choices through replay, and rejects invalid settings', async () => {
  const { dir, run, read } = accuracyCli();
  const s = chamberLegs(first, 'same', false, true);
  writeFileSync(join(dir, 'p.pdf'), s.pdf);
  await run(...args);
  assert.equal(read('m.json').size_proposals[0].length_m, s.middle);
  await run(
    ...summary,
    '--carry-chambers',
    'agree',
    '--reach-learn',
    'off',
    '--remember',
  );
  await run('summary', 'p.pdf', '--again', 's.json', '--save', 'again.json');
  const saved = read('again.json');
  assert.equal(
    saved.sizes.find((r: { size: string }) => r.size === s.size).length_m,
    2 * s.width + s.middle,
  );
  for (const [key, value] of Object.entries({
    'reach-labels': '0',
    'reach-max': '0',
    'reach-learn': 'yes',
    'carry-chambers': 'all',
  })) {
    for (const cmd of [summary, args])
      await assert.rejects(run(...cmd, `--${key}`, value), /usage/);
  }
});
it('learns only the agreed distances, and leaves two equally supported gaps open', async () => {
  const { dir, run, read } = accuracyCli();
  for (const gaps of [
    [2.5, 5, 5.2, 5.4],
    [2, 2, 2, 5, 5, 5],
  ]) {
    const s = reachSheet(first, gaps);
    writeFileSync(join(dir, 'p.pdf'), s.pdf);
    await run(...args);
    assert.equal(
      read('m.json').groups[0].sized_m,
      gaps.length === 4 ? 3 * s.length : 0,
    );
  }
});
it('leaves a proposed size open when only a sentence disagrees, including on a learned placement', async () => {
  const { dir, run, read } = accuracyCli();
  for (const n of [1, 3]) {
    const c = new Content().layer('ROUTE').pen(0x0040d9, 1);
    const comments: Comment[] = [];
    for (let i = 0; i < n; i++) {
      const y = 100 + i * 95;
      c.line(100, y, 100 + (10 * 720) / 25.4, y);
      comments.push({
        text: 'Q-Ø125',
        x0: 140,
        x1: 185,
        y0: y + 11,
        y1: y + 17,
      });
    }
    c.end().grey(0).text('1:100', 440, 200, 8);
    comments.push({
      text: 'service line 2" to rack',
      x0: 220,
      x1: 310,
      y0: n === 1 ? 101 : 108,
      y1: n === 1 ? 107 : 114,
    });
    writeFileSync(
      join(dir, 'p.pdf'),
      buildPdf([{ width: 650, height: 380, content: c, comments }]),
    );
    await run(...args, ...(n === 1 ? ['--reach', '6'] : []));
    const doc = read('m.json');
    assert.equal(doc.groups[0].unsized_m, 10);
    assert.equal(doc.size_conflicts[0].given, 'Ø125');
    assert.equal(doc.size_conflicts[0].outcome, 'unsized');
    assert.deepEqual(doc.size_conflicts[0].own, ['2"']);
  }
});

it('does not reuse contested labels to file an unassigned colour in the bill', async () => {
  const { dir, run, read } = accuracyCli();
  const c = new Content();
  const comments: Comment[] = [];
  const m = 720 / 25.4;
  for (const [i, size] of ['Ø80', 'Ø100'].entries()) {
    const y = 120 + 130 * i;
    c.layer('FIRST')
      .pen(0x0040d9, 1)
      .line(100, y, 100 + 10 * m, y)
      .end();
    c.layer('SECOND')
      .pen(0xce0033, 1)
      .line(100, y + 34, 100 + 10 * m, y + 34)
      .end();
    comments.push({
      text: `Q-${size}`,
      x0: 135,
      x1: 165,
      y0: y + 8,
      y1: y + 14,
    });
  }
  c.grey(0).text('1:100', 450, 350, 8);
  writeFileSync(
    join(dir, 'p.pdf'),
    buildPdf([{ width: 600, height: 420, content: c, comments }]),
  );
  await run(
    'summary',
    'p.pdf',
    '--reach',
    '3',
    '--size-margin',
    '0.3',
    '--save',
    's.json',
  );
  const s = read('s.json');
  assert.equal(s.unplaced.length, 2);
  assert.equal(s.unassigned.length, 2);
  for (const row of s.unassigned) assert.equal(row.labelled_m, 0);
  await run('bill', '1=s.json', '--xlsx', 'out.xlsx');
  const rows = records(
    readWorkbook(readFileSync(join(dir, 'out.xlsx'))),
    'Bill',
  );
  assert.ok(
    !rows.some((r) => r.quantity === 20),
    JSON.stringify(rows).slice(0, 450),
  );
});
it('checks contrary sentences even for a standalone size accepted by summary', async () => {
  const { dir, run, read } = accuracyCli();
  const c = new Content()
    .layer('ROUTE')
    .pen(0x0040d9, 1)
    .line(100, 100, 100 + 7200 / 25.4, 100)
    .end()
    .grey(0)
    .text('1:100', 450, 350, 8);
  const comments = [
    { text: 'Ø125', x0: 140, x1: 160, y0: 92, y1: 98 },
    { text: 'service line 2" to rack', x0: 215, x1: 310, y0: 92, y1: 98 },
  ];
  writeFileSync(
    join(dir, 'p.pdf'),
    buildPdf([{ width: 600, height: 420, content: c, comments }]),
  );
  await run(...summary);
  const doc = read('s.json');
  assert.equal(doc.size_conflicts[0].outcome, 'unsized');
  assert.equal(doc.runs[0].size, null);
  assert.equal(doc.runs[0].length_m, 10);
});
it('keeps the measured gaps learned only on a second counted plan', async () => {
  const { dir, run, read } = accuracyCli();
  const c = new Content().layer('ROUTE').pen(0x0040d9, 1);
  const m = 720 / 25.4;
  const comments: Comment[] = [];
  for (const y of [80, 110, 140, 170, 200, 230]) c.line(80, y, 80 + 12 * m, y);
  for (const y of [520, 600, 680]) {
    c.line(80, y, 80 + 10 * m, y);
    const y1 = y - (5 * 72) / 25.4;
    comments.push({ text: 'Ø125-2%', x0: 120, x1: 165, y0: y1 - 6, y1 });
  }
  c.end()
    .grey(0.5, 0.4)
    .line(90, 480, 90, 686)
    .grey(0)
    .text('GROUND PLAN SCALE 1:100', 80, 250, 10)
    .text('ROOF PLAN SCALE 1:50', 80, 715, 10);
  writeFileSync(
    join(dir, 'p.pdf'),
    buildPdf([{ width: 1200, height: 810, content: c, comments }]),
  );
  await run(...summary, '--scale', '1:100');
  const doc = read('s.json');
  assert.equal(
    doc.views[0].settings?.reach_labels,
    3,
    JSON.stringify([doc.views, doc.runs, doc.measured, doc.size_labels]),
  );
  assert.equal(doc.sized_by[0].off_mm, 5);
  assert.equal(doc.sized_by[0].labelled_m, 15);
});

for (const mode of ['simple', 'leader', 'local', 'local-fixed'])
  it(`does not file a band colour by contested labels picked up in the fill lookup (${mode})`, async () => {
    const leader = mode === 'leader';
    const { dir, run, read } = accuracyCli();
    const c = new Content();
    const comments: Comment[] = [];
    const m = 720 / 25.4;
    c.layer('Key');
    swatchKey(c, 0x008c33, 500, 40);
    swatchKey(c, 0xff7f00, 500, 92);
    c.end();
    for (const [i, size] of ['Ø90', 'Ø110'].entries()) {
      const y = 120 + 130 * i;
      const y0 = y + (2 * 72) / 25.4,
        y1 = y0 + 6;
      const other = y1 + (2.5 * 72) / 25.4;
      c.layer('FIRST').pen(0x0040d9, 0.1);
      band(c, 100, y, 100 + 10 * m, y, 0.1 * m);
      c.end().layer('SECOND').pen(0xce0033, 0.1);
      band(c, 100, other, 100 + 10 * m, other, 0.1 * m);
      c.end();
      if (leader) c.grey(0, 0.2).line(165, y - 24, 185, y + 8);
      if (mode.startsWith('local'))
        c.grey(0, 0.25).line(100, y0 - 1, 300, y0 - 1);
      comments.push({
        text: `Q-${size}`,
        x0: 135,
        x1: 165,
        y0: leader ? y - 30 : y0,
        y1: leader ? y - 24 : y1,
      });
    }
    c.grey(0).text('1:100', 450, 350, 8);
    writeFileSync(
      join(dir, 'p.pdf'),
      buildPdf([{ width: 760, height: 420, content: c, comments }]),
    );
    await run('layers', 'p.pdf', '--by', 'fill', '--save', 'l.json');
    const fill = read('l.json').not_in_legend;
    assert.ok(
      fill?.some((r: { labels: unknown[] }) => r.labels.length === 2),
      JSON.stringify(read('l.json')).slice(0, 1200),
    );
    await run(
      'summary',
      'p.pdf',
      ...(mode === 'local' ? [] : ['--reach', '3']),
      '--save',
      's.json',
    );
    const s = read('s.json');
    assert.equal(s.unplaced.length, 2);
    for (const row of s.unplaced) assert.equal(row.runs.length, 2);
    assert.equal(s.unassigned.length, 2);
    await run('bill', '1=s.json', '--xlsx', 'out.xlsx');
    const rows = records(
      readWorkbook(readFileSync(join(dir, 'out.xlsx'))),
      'Bill',
    );
    assert.ok(
      !rows.some((r) => r.quantity === 20),
      JSON.stringify(rows).slice(0, 450),
    );
    for (const row of s.unassigned) assert.doesNotMatch(row.labels, /Q-/);
  });

it('uses the same fixed sizing reach for the whole plan in the exclusion share check', async () => {
  const { dir, run } = accuracyCli();
  const m = 720 / 25.4;
  const c = new Content()
    .layer('ROUTE')
    .pen(0x0040d9, 1)
    .line(100, 100, 100 + 12 * m, 100)
    .line(100, 250, 100 + 8 * m, 250)
    .end()
    .grey(0)
    .text('1:100', 450, 350, 8);
  const y0 = 250 + (3 * 72) / 25.4;
  const comments = [{ text: 'Ø125-2%', x0: 135, x1: 165, y0, y1: y0 + 6 }];
  writeFileSync(
    join(dir, 'p.pdf'),
    buildPdf([{ width: 600, height: 420, content: c, comments }]),
  );
  const cut = [
    ...summary,
    '--main-view',
    '50,50,480,330',
    '--exclude',
    '90,95,450,105',
  ];
  await assert.rejects(
    run(...cut, '--reach', '4'),
    /leave out 60% of the drawn length \(12 of 20 m\) in the plan, including G, which carries 1 of its own label/,
  );
  // The only size label is 3 mm away. A shorter reach leaves G unlabelled.
  await run(...cut, '--reach', '1.5');
});

it('replays the large tag reach accepted by earlier summaries', async () => {
  const { dir, run, read } = accuracyCli();
  const s = tagSet(first, {
    series: 'V',
    numbers: [1, 2, 3],
    onBoth: [],
    shared: [],
    sizes: true,
  });
  writeFileSync(join(dir, 'p.pdf'), s.floor);
  await run(
    'summary',
    'p.pdf',
    '--legend',
    s.legends[0],
    '--reach',
    '60',
    '--remember',
    '--save',
    's.json',
  );
  const original = read('s.json');
  assert.ok(original.tag_series.length);
  await run('summary', 'p.pdf', '--again', 's.json', '--save', 'again.json');
  assert.deepEqual(read('again.json').tag_series, original.tag_series);
  assert.equal(read('again.json').settings.reach_mm, 60);
});

it('suggests a fixed reach that preserves the learned placements', async () => {
  const { dir, run, read } = accuracyCli();
  const s = reachSheet(first, [2, 5, 5, 5]);
  writeFileSync(join(dir, 'p.pdf'), s.pdf);
  const doc = await run(...args);
  assert.equal(read('m.json').groups[0].sized_m, 3 * s.length);
  assert.match(String(doc.size_labels), /Try --reach 5 /);
  await run(...args, '--reach', '5');
  assert.equal(read('m.json').groups[0].sized_m, 4 * s.length);
});

it('does not borrow a repeated gap from labels already beside unselected runs', async () => {
  const { dir, run, read } = accuracyCli();
  const m = 720 / 25.4;
  for (const other of [
    'beside',
    'through',
    'diagonal',
    'absent',
    'dashes',
    'stubs',
  ]) {
    const local = ['beside', 'dashes', 'stubs'].includes(other);
    const c = new Content();
    const comments: Comment[] = [];
    for (const y of [100, 200, 300]) {
      const y1 = y - (5 * 72) / 25.4;
      c.layer('ROUTE')
        .pen(0x0040d9, 1)
        .line(100, y, 100 + 10 * m, y)
        .end();
      const at = local ? y1 + 3 : y1 - 3;
      c.layer('OTHER').pen(0xce0033, 1);
      if (other === 'diagonal') c.line(140, at - 29, 198, at + 29);
      else if (other === 'dashes') {
        for (let i = 0; i < 7; i++) c.line(100 + 40 * i, at, 112 + 40 * i, at);
      } else if (other === 'stubs') band(c, 161, at, 176, at, 2.1);
      else if (other !== 'absent') c.line(100, at, 100 + 10 * m, at);
      c.end();
      comments.push({
        text: other === 'stubs' ? 'Ø75-2%' : 'Ø125-2%',
        x0: 150,
        x1: 188,
        y0: y1 - 6,
        y1,
      });
    }
    c.grey(0).text('1:100', 450, 350, 8);
    writeFileSync(
      join(dir, 'p.pdf'),
      buildPdf([{ width: 600, height: 420, content: c, comments }]),
    );
    for (const flags of [[], ['--reach', '6']]) {
      const doc = await run(...args, ...flags);
      const saved = read('m.json');
      assert.equal(saved.groups[0].sized_m, local ? 0 : 30, other);
      if (local) {
        assert.equal(saved.unplaced.length, 3);
        assert.doesNotMatch(String(doc.size_labels), /Try --reach/);
        assert.equal(saved.settings.reach_labels, undefined);
      }
    }
  }
});

it('does not turn a line split beside a caption into a leader to a different band', async () => {
  const { dir, run, read } = accuracyCli();
  for (const split of [false, true]) {
    const c = new Content().layer('ROUTE').pen(0x0040d9, 1);
    if (split)
      c.line(60, 100, 100, 100)
        .line(100, 100, 150, 100)
        .line(150, 100, 400, 100);
    else c.line(60, 100, 400, 100);
    c.end().layer('OTHER').pen(0xce0033, 0.1);
    band(c, 60, 116, 400, 116, (0.11 * 720) / 25.4);
    c.end().grey(0).text('1:100', 450, 350, 8);
    const comments = [
      { text: 'Route Ø125', x0: 100, x1: 136, y0: 101, y1: 107 },
    ];
    writeFileSync(
      join(dir, 'p.pdf'),
      buildPdf([{ width: 600, height: 420, content: c, comments }]),
    );
    await run(...args, '--group', 'B=OTHER', '--reach', '6');
    const r = read('m.json').runs.find(
      (r: { group: string }) => r.group === 'B',
    );
    assert.equal(r.size, 'Ø110');
    assert.equal(r.basis, 'width');
  }
});

it('keeps a real leader from competing with its own tip on a wider reach', async () => {
  const { dir, run, read } = accuracyCli();
  const c = new Content()
    .layer('ROUTE')
    .pen(0x0040d9, 1)
    .line(100, 100, 400, 100)
    .end()
    .grey(0, 0.2)
    .line(80, 65, 115, 94)
    .text('1:100', 450, 350, 8);
  const comments = [{ text: 'Ø125-2%', x0: 45, x1: 80, y0: 59, y1: 65 }];
  writeFileSync(
    join(dir, 'p.pdf'),
    buildPdf([{ width: 600, height: 420, content: c, comments }]),
  );
  await run(...args, '--reach', '3');
  const m = read('m.json');
  assert.equal(m.runs[0].size, 'Ø125');
  assert.equal(m.labels[0].off_mm, 2.117);
});
