import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

function sheet(id: string, ends: [string, string], change = '') {
  const c = new Content();
  for (const y of change.startsWith('third') ? [100, 350, 520] : [100, 350]) {
    const copy = y === 350;
    const x =
      (copy && change === 'longer') || (y === 520 && change === 'third-long')
        ? 420
        : 400;
    const [a, b] = copy ? [ends[1], ends[0]] : ends;
    c.layer('Routes').pen(0x335577).line(100, y, x, y).end();
    c.grey(0)
      .text(a, 94, y - 3)
      .text(copy && change === 'end' ? 'Z90' : b, x - 6, y - 3);
    if (change === 'offset') c.text(id, 104, y - 9, 7);
    else c.text(copy && change === 'id' ? 'R-99' : id, 217, y - 4);
    if (
      (copy && change === 'parallel') ||
      (y === 520 && change === 'third-tie')
    )
      c.layer('Routes')
        .pen(0x335577)
        .line(100, y - 12, x, y - 12)
        .end();
    if (copy && change === 'tie') c.text('V-02', 250, y + 6);
    c.text(
      copy
        ? change === 'scales'
          ? 'SECTION 1:50'
          : 'SECTION 1:100'
        : 'PLAN 1:100',
      150,
      y + 50,
    );
    if (change === 'scales' && copy) c.grey(0.7).line(150, 100, 150, 350);
  }
  return buildPdf([{ width: 620, height: 690, content: c }]);
}

async function read(pdf: Buffer, ...flags: string[]) {
  const dir = tempDir();
  writeFileSync(join(dir, 'routes.pdf'), pdf);
  const r = await runBinary(
    [
      'summary',
      'routes.pdf',
      '--system',
      'Feed=Routes',
      '--save',
      's.json',
      ...flags,
    ],
    dir,
  );
  assert.equal(r.code, 0, r.stdout);
  return {
    doc: body(r.stdout),
    saved: JSON.parse(readFileSync(join(dir, 's.json'), 'utf8')),
  };
}

for (const [id, a, b] of [
  ['R-17', 'A1', 'B2'],
  ['V.32', '101', '102'],
] as const) {
  it(`flags both views of ${id} with reversed ends, keeping the drawn total`, async () => {
    const { doc, saved } = await read(sheet(id, [a, b]));
    assert.equal(saved.systems[0].runs, 2);
    const [row] = rowsOf(doc, 'repeated_views');
    assert.equal(row?.id, id);
    assert.equal(row?.ends, `${a} / ${b}`);
    assert.equal(row?.system, 'Feed');
    assert.equal(row?.drawings, 2);
    assert.deepEqual(
      saved.repeated_views[0].places
        .map((p: { from: number[] }) => p.from[1])
        .sort(),
      [100, 350],
    );
    assert.ok(
      rowsOf(doc, 'checks').some(
        (r) => r.check === 'repeated views' && r.result === 'look',
      ),
    );
  });
}
for (const change of ['end', 'id', 'longer', 'tie', 'parallel']) {
  it(`does not identify a repeat with conflicting evidence (${change})`, async () => {
    const { saved } = await read(sheet('R-17', ['A1', 'B2'], change));
    assert.equal(saved.repeated_views, undefined);
  });
}
it('respects label reach and excludes a reviewed copy', async () => {
  const pdf = sheet('T5', ['A1', 'A2']);
  assert.equal(
    (await read(pdf, '--repeat-reach', '0.5')).saved.repeated_views,
    undefined,
  );
  const { saved } = await read(pdf, '--exclude', '60,270,480,460');
  assert.equal(saved.repeated_views, undefined);
  assert.equal(saved.systems[0].runs, 1);
});

for (const change of ['third-long', 'third-tie'])
  it(`keeps an independent pair despite ${change}`, async () => {
    const { saved } = await read(sheet('T5', ['A1', 'A2'], change));
    assert.equal(saved.repeated_views[0].drawings, 2);
  });

function spans(lengths: number[], shared = false) {
  const c = new Content();
  for (const [i, length] of lengths.entries()) {
    const y = 100 + i * (shared ? 22 : 120);
    c.layer('Routes')
      .pen(0x335577)
      .line(100, y, 100 + length, y)
      .end();
    c.grey(0).text('R42', 220, y + 3);
    if (!shared || i === 0) {
      const line = shared ? 114 : y + 3;
      c.text('E1', 96, line).text('E2', 96 + length, line);
    }
  }
  c.text('SCALE 1:100', 100, 480);
  return buildPdf([{ width: 640, height: 550, content: c }]);
}

it('compares exact spans at the paper tolerance boundary', async () => {
  const pdf = spans([300, 301.44]);
  assert.equal((await read(pdf)).saved.repeated_views, undefined);
  assert.equal(
    (await read(pdf, '--repeat-tolerance', '0.51')).saved.repeated_views[0]
      .drawings,
    2,
  );
});
it('keeps both overlapping pairs but never joins incompatible outer spans', async () => {
  const { saved } = await read(spans([300, 301.1, 302.2]));
  assert.deepEqual(
    saved.repeated_views.map((r: { drawings: number }) => r.drawings),
    [2, 2],
  );
});
it('requires independent end labels for parallel runs', async () => {
  const { saved } = await read(spans([300, 300], true));
  assert.equal(saved.systems[0].runs, 2);
  assert.equal(saved.repeated_views, undefined);
});

it('does not compare unresolved scales', async () => {
  const { saved } = await read(sheet('T5', ['A1', 'A2'], 'scales'));
  assert.ok(saved.runs[0].scale_warning);
  assert.equal(saved.repeated_views, undefined);
});
it('accepts an ID near one end but outside the end label radius', async () => {
  const { saved } = await read(sheet('R-17', ['A1', 'A2'], 'offset'));
  assert.equal(saved.repeated_views[0].drawings, 2);
});
