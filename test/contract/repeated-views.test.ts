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
    c.text(copy && change === 'id' ? 'R-99' : id, 217, y - 4);
    if (
      (copy && change === 'parallel') ||
      (y === 520 && change === 'third-tie')
    )
      c.layer('Routes')
        .pen(0x335577)
        .line(100, y - 12, x, y - 12)
        .end();
    if (copy && change === 'tie') c.text('V-02', 250, y + 6);
    c.text(copy ? 'SECTION 1:100' : 'PLAN 1:100', 150, y + 50);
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
