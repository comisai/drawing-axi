import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { readAnswer } from '../../src/commands/stamp.ts';
import { readWorkbookValues } from '../../src/output/xlsx-read.ts';
import { accuracyCli } from '../accuracy-cli.ts';
import { buildPdf, type Comment, Content, turnPage } from '../fixtures/pdf.ts';
import { swatchKey } from '../fixtures/sample.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';

const summary = ['summary', 'p.pdf', '--system', 'R=ROUTE', '--save', 's.json'];
const selector = 'BOX@#0040d9';
const hex = '#0040d9';
const m = 720 / 25.4;
const perimeter = Math.round(((2 * (170 + 68)) / m) * 100) / 100;
const reason = 'Closed borders around drawing notes';
function sample(
  opt: {
    rows?: number;
    wide?: boolean;
    page?: boolean;
    split?: boolean;
    height?: number;
    rotate?: 90 | 180 | 270;
    label?: string;
    extra?: number;
    open?: boolean;
    lineOnly?: boolean;
    anotherLayer?: boolean;
    legend?: boolean;
    symbol?: boolean;
    contact?: 'touch' | 'cross' | 'inside';
    sameLine?: boolean;
  } = {},
) {
  const c = new Content();
  const comments: Comment[] = [];
  const bottom = 240 + (opt.height ?? 68);
  c.layer('ROUTE')
    .pen(0xc00030, 1)
    .line(40, 80, 40 + 24 * m, 80);
  if (opt.contact === 'touch') c.line(200, 120, 200, 240);
  if (opt.contact === 'cross') c.line(205, 150, 205, 400);
  if (opt.contact === 'inside') c.line(144, 294, 238, 294);
  c.end();
  if (opt.legend) {
    c.layer('KEY');
    swatchKey(c, 0x0040d9, 746, 30);
    swatchKey(c, 0x008822, 746, 82);
    c.end();
  }
  c.layer('BOX').pen(0x0040d9, 0.75);
  const corners: [number, number][] = [
    [100, 240],
    [270, 240],
    [270, bottom],
    [100, bottom],
  ];
  if (opt.lineOnly) c.line(100, 240, 145, 240);
  else if (opt.split)
    c.line(100, 240, 270, 240)
      .line(270, bottom, 270, 240)
      .line(270, bottom, 100, bottom)
      .line(100, 240, 100, bottom);
  else c.polyline(corners, opt.open ? 'S' : 's');
  if (opt.anotherLayer) c.end().layer('SECOND').pen(0x0040d9, 0.65);
  if (opt.extra) c.line(400, 240, 400 + opt.extra, 240);
  c.end().grey(0).text('1:100', 580, 450, 9);
  if (opt.symbol) c.square(180, 268, 5);
  for (let i = 0; i < (opt.rows ?? 0); i++) {
    const x = opt.sameLine ? 115 + i * 45 : 115,
      y = opt.sameLine ? 263 : 244 + 13 * i;
    const text = opt.wide ? 'Check location before use' : `Note ${i + 1}`;
    if (opt.page) c.text(text, x, y + 8, 8);
    else
      comments.push({
        text,
        x0: x,
        x1: x + (opt.wide ? 126 : 26),
        y0: y,
        y1: y + 8,
      });
  }
  if (opt.label)
    comments.push({ text: opt.label, x0: 152, x1: 198, y0: 230, y1: 238 });
  const pdf = buildPdf([{ width: 970, height: 520, content: c, comments }]);
  return opt.rotate ? turnPage(pdf, opt.rotate) : pdf;
}
function answer(bytes: Buffer) {
  return JSON.parse(readAnswer(readWorkbookValues(bytes).properties) ?? '');
}
for (const page of [false, true])
  for (const rotate of [undefined, 90, 180, 270] as const)
    it(`sets aside the full note perimeter (page text=${page}, rotation=${rotate ?? 0})`, async () => {
      const { dir, run, read } = accuracyCli();
      writeFileSync(
        join(dir, 'p.pdf'),
        sample({ page, rows: 4, split: !page, ...(rotate ? { rotate } : {}) }),
      );
      await run(...summary);
      const s = read('s.json');
      assert.equal(s.totals.assigned, 24);
      assert.equal(s.totals.unassigned, 0);
      assert.deepEqual(s.set_aside, [
        { selector, kind: 'note frame', length_m: perimeter },
      ]);
      assert.equal(s.totals.set_aside, perimeter);
      assert.equal(s.framed_unnamed, undefined);
      await run('bill', '1=s.json', '--xlsx', 'b.xlsx');
      const a = answer(readFileSync(join(dir, 'b.xlsx')));
      assert.equal(a.set_aside.total_m, perimeter);
      assert.ok(!a.must_ask.includes(selector));
      assert.equal(
        a.lines.filter(
          (l: { kind: string; text: string }) =>
            l.kind === 'note' && l.text.includes('set aside'),
        ).length,
        1,
      );
    });
it('counts lines, recognises a wide single line before items, and honours both overrides', async () => {
  const { dir, run, read } = accuracyCli();
  for (const [opts, flags, aside] of [
    [{ rows: 1, wide: true, height: 20 }, [], true],
    [{ rows: 1, height: 20 }, [], false],
    [{ rows: 2, sameLine: true }, [], false],
    [{ rows: 2 }, ['--aside', 'notelines=3'], false],
    [{ rows: 1 }, ['--aside', 'notelines=1'], true],
    [{ rows: 2 }, ['--keep-drawn-text'], false],
    [{ rows: 2 }, ['--no-items'], true],
    [{}, [], false],
    [{ symbol: true }, [], false],
  ] as const) {
    writeFileSync(join(dir, 'p.pdf'), sample(opts));
    await run(...summary, ...flags);
    const s = read('s.json');
    assert.equal(
      !!s.set_aside,
      aside,
      JSON.stringify([opts, flags, s.set_aside]),
    );
    if (aside) assert.equal(s.framed_unnamed, undefined);
    else if ('height' in opts) assert.equal(s.framed_unnamed[0].count, 1);
    else assert.ok(s.totals.unassigned >= perimeter - 0.01);
  }
  for (const n of ['0', '2.5', 'abc'])
    await assert.rejects(run(...summary, '--aside', `notelines=${n}`), /usage/);
});
it('keeps measured systems and labels on all sides of note-like pipe loops', async () => {
  const { dir, run, read } = accuracyCli();
  for (const opts of [
    { contact: 'touch' },
    { contact: 'cross' },
    { contact: 'inside' },
    { label: 'Ø125-2%' },
    { label: 'R' },
    { legend: true },
  ] as const) {
    writeFileSync(join(dir, 'p.pdf'), sample({ ...opts, rows: 2 }));
    await run(
      ...summary,
      ...('legend' in opts ? ['--legend', '730,10,950,148'] : []),
    );
    const s = read('s.json');
    assert.ok(!s.set_aside, JSON.stringify([opts, s.set_aside]));
    assert.ok(
      s.totals.assigned + s.totals.unassigned >= 24 + perimeter - 0.01,
      JSON.stringify([opts, s.totals]),
    );
  }
});
it('leaves a proved outline unassigned and replaces its question with a note and reason', async () => {
  const { dir, run, read } = accuracyCli();
  writeFileSync(join(dir, 'p.pdf'), sample());
  await run(...summary);
  const saved = read('s.json');
  await run('bill', '1=s.json', '--xlsx', 'before.xlsx');
  const before = readFileSync(join(dir, 'before.xlsx'));
  assert.ok(answer(before).must_ask.includes(selector));
  for (const key of [hex, selector]) {
    await run(
      'bill',
      '1=s.json',
      '--not-pipe',
      `${key}=${reason}`,
      '--xlsx',
      'b.xlsx',
      '--force',
    );
    const file = readFileSync(join(dir, 'b.xlsx'));
    const doc = answer(file);
    assert.ok(!doc.must_ask.includes(selector));
    const note = doc.lines.find((l: { code: string }) => l.code === selector);
    assert.equal(note.kind, 'note');
    assert.ok(note.text.includes(reason));
    assert.ok(
      note.text.includes(String(Math.round(saved.totals.unassigned * 10) / 10)),
    );
    assert.deepEqual(
      records(readWorkbook(file), 'Bill'),
      records(readWorkbook(before), 'Bill'),
    );
    const row = records(readWorkbook(file), 'Unassigned').find(
      (r) => r.colour === selector,
    );
    assert.ok(row && String(row.status).includes(reason), JSON.stringify(row));
    assert.equal(row.filed_under, null);
    assert.doesNotMatch(
      JSON.stringify(records(readWorkbook(file), 'Gaps')),
      /ask the owner once/,
    );
    await run('bill', '--check', 'b.xlsx');
  }
});
it('requires closed outlines on every floor and refuses open, labelled or legend colours', async () => {
  const { dir, run } = accuracyCli();
  const flag = [
    '--not-pipe',
    `${hex}=${reason}`,
    '--xlsx',
    'b.xlsx',
    '--force',
  ];
  writeFileSync(join(dir, 'p.pdf'), sample({ extra: 52 }));
  await run(...summary);
  await run('bill', '1=s.json', ...flag);
  for (const opts of [
    { open: true },
    { extra: 54 },
    { label: 'Ø125-2%' },
    { label: 'R' },
    { legend: true },
  ] as const) {
    writeFileSync(join(dir, 'q.pdf'), sample(opts));
    await run(
      'summary',
      'q.pdf',
      ...summary.slice(2, -1),
      'second.json',
      ...('legend' in opts ? ['--legend', '730,10,950,148'] : []),
    );
    await assert.rejects(
      run('bill', '1=s.json', '2=second.json', ...flag),
      /leave .*unassigned.*ask/i,
      JSON.stringify(opts),
    );
  }
  await assert.rejects(
    run('bill', '1=s.json', '--not-pipe', `${hex}=`, '--xlsx', 'bad.xlsx'),
    /usage/,
  );
  await assert.rejects(
    run('bill', '1=s.json', ...flag, '--assign', `${hex}=R`),
    /usage/,
  );
});

it('records an unnamed piece as a note without billing it, also in owner mode', async () => {
  const { dir, run, read } = accuracyCli();
  writeFileSync(join(dir, 'p.pdf'), sample({ height: 20, rows: 1 }));
  await run(...summary);
  const piece = read('s.json').framed_unnamed[0];
  writeFileSync(
    join(dir, 'labels.json'),
    JSON.stringify({ colours: { blue: 'azure' } }),
  );
  await run(
    'bill',
    '1=s.json',
    '--owner-labels',
    'labels.json',
    '--not-pipe',
    `${selector}=${reason}`,
    '--xlsx',
    'b.xlsx',
  );
  const file = readFileSync(join(dir, 'b.xlsx'));
  const doc = answer(file);
  assert.equal(doc.not_pipe[0].reason, reason);
  assert.equal(
    doc.lines.filter((r: { kind: string }) => r.kind === 'ask').length,
    0,
  );
  const ref = doc.ask_selectors.find(
    (r: { from: { table: string } }) => r.from.table === 'not_pipe',
  );
  assert.equal(doc.lines[ref.answer_row - 1].kind, 'note');
  const row = records(readWorkbook(file), 'Unassigned').find(
    (r) => r.colour === selector,
  );
  assert.ok(row && String(row.status).includes(reason));
  assert.equal(row.length_m, piece.length_m);
});
it('uses the note threshold on both sides of an overlap with items disabled', async () => {
  const { dir, run, read } = accuracyCli();
  for (const file of ['p.pdf', 'q.pdf'])
    writeFileSync(join(dir, file), sample({ rows: 2 }));
  for (const flags of [[], ['--aside', 'notelines=3'], ['--keep-drawn-text']]) {
    await run(
      'overlap',
      'p.pdf',
      'q.pdf',
      '--no-items',
      '--save',
      'o.json',
      ...flags,
    );
    const { totals, details } = read('o.json');
    for (const metres of [totals.general_m, details[0].detail_m])
      assert.ok(
        Math.abs(metres - (24 + (flags.length ? perimeter : 0))) < 0.01,
        JSON.stringify([flags, totals]),
      );
  }
});
it('weighs the full colour across layers and sheets before accepting one selector', async () => {
  const { dir, run, read } = accuracyCli();
  const flag = [
    '--not-pipe',
    `${selector}=${reason}`,
    '--xlsx',
    'b.xlsx',
    '--force',
  ];
  writeFileSync(join(dir, 'p.pdf'), sample({ extra: 60, anotherLayer: true }));
  await run(...summary);
  await assert.rejects(run('bill', '1=s.json', ...flag), /less than 90%/);
  writeFileSync(join(dir, 'p.pdf'), sample());
  writeFileSync(join(dir, 'q.pdf'), sample({ lineOnly: true }));
  await run(...summary);
  await run('summary', 'q.pdf', ...summary.slice(2, -1), 'extra.json');
  assert.equal(read('extra.json').outline_proof[0].closed_m, 0);
  await run('bill', '1=s.json', '1=extra.json', ...flag);
  await assert.rejects(
    run('bill', '1=s.json', '2=extra.json', ...flag),
    /less than 90%.*floor 2/,
  );
});

it('rechecks a saved reason against the current geometry, including floor changes', async () => {
  const { dir, run } = accuracyCli();
  writeFileSync(join(dir, 'p.pdf'), sample());
  await run(...summary);
  await run(
    'bill',
    '1=s.json',
    '--not-pipe',
    `${hex}=${reason}`,
    '--save',
    'decision.json',
    '--xlsx',
    'first.xlsx',
  );
  const replay = [
    'bill',
    '2=s.json',
    '--again',
    'decision.json',
    '--xlsx',
    'second.xlsx',
    '--force',
  ];
  await run(...replay);
  const doc = answer(readFileSync(join(dir, 'second.xlsx')));
  assert.equal(doc.not_pipe[0].reason, reason);
  writeFileSync(join(dir, 'p.pdf'), sample({ open: true }));
  await run(...summary);
  await assert.rejects(run(...replay), /leave .*unassigned.*ask/i);
});
