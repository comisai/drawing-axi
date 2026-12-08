// The summary's scale check on made-up sheets that state a scale and have no
// scale bar: with a written dimension the check stays open and says where
// to find one; with none, it says the lengths rest on the stated ratio and
// asks for no check the sheet cannot give. Metric and imperial sheets, a
// sheet with a bar, and sheets that state no scale or two.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { sampleDrawing } from '../fixtures/sample.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]) => runBinary(args, dir);

/** Points per metre at 1:N. */
const ptPerM = (n: number) => ((72 / 25.4) * 1000) / n;

/**
 * A sheet with a caption, a scale note and one pipe on a layer of its own,
 * named by a label beside it; `extra` adds labels such as a dimension.
 */
function sheet(
  scaleNote: string | null,
  ratio: number,
  pipeM: number,
  extra: Array<[string, number, number]> = [],
): Buffer {
  const c = new Content();
  c.text('Heating loop', 40, 30, 12);
  if (scaleNote) c.text(scaleNote, 40, 50, 9);
  c.layer('Loop').pen(0x2060c0, 0.7);
  c.line(60, 200, 60 + pipeM * ptPerM(ratio), 200).end();
  c.text('LOOP', 70, 190, 8);
  for (const [text, x, y] of extra) c.text(text, x, y, 8);
  return buildPdf([{ width: 842, height: 595, content: c }]);
}

const scaleCheck = (doc: Record<string, unknown>) =>
  rowsOf(doc, 'checks').find((c) => c.check === 'scale');

const summary = async (file: string, ...flags: string[]) => {
  const r = await run('summary', file, ...flags);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.stderr, '');
  return body(r.stdout);
};

const NO_DIMENSION =
  /taken as true: the sheet has no scale bar and no written dimension to check it against, so the lengths rest on the stated ratio/;

before(() => {
  dir = tempDir();
  // Imperial: 1/4" = 1'-0" is 1:48; 12 ft of pipe.
  writeFileSync(
    join(dir, 'imperial-bare.pdf'),
    sheet(`SCALE: 1/4" = 1'-0"`, 48, 12 * 0.3048),
  );
  writeFileSync(
    join(dir, 'imperial-dimensioned.pdf'),
    sheet(`SCALE: 1/4" = 1'-0"`, 48, 12 * 0.3048, [[`12'-0"`, 120, 215]]),
  );
  // Metric: 1:50, 6 m of pipe.
  writeFileSync(join(dir, 'metric-bare.pdf'), sheet('SCALE 1:50', 50, 6));
  writeFileSync(
    join(dir, 'metric-dimensioned.pdf'),
    sheet('SCALE 1:50', 50, 6, [['6.00', 150, 215]]),
  );
  writeFileSync(
    join(dir, 'metric-millimetres.pdf'),
    sheet('SCALE 1:50', 50, 6, [['6000', 150, 215]]),
  );
  writeFileSync(join(dir, 'unscaled.pdf'), sheet(null, 50, 6));
  writeFileSync(
    join(dir, 'two-scales.pdf'),
    sheet('SCALE 1:50', 50, 6, [['SCALE 1:20', 600, 500]]),
  );
  writeFileSync(join(dir, 'barred.pdf'), sampleDrawing());
});

describe('a stated scale with no bar and no written dimension', () => {
  for (const [name, file, metres] of [
    ['imperial', 'imperial-bare.pdf', 3.66],
    ['metric', 'metric-bare.pdf', 6],
  ] as const)
    it(`says the ${name} lengths rest on the stated ratio, and asks for no check`, async () => {
      const r = await run('summary', file, '--save', `${file}.json`);
      assert.equal(r.code, 0, r.stdout);
      const doc = body(r.stdout);
      const check = scaleCheck(doc);
      assert.equal(check?.result, 'pass');
      assert.match(String(check?.detail), NO_DIMENSION);
      assert.doesNotMatch(String(check?.detail), /check one written dimension/);
      assert.equal(check?.next, undefined);
      assert.doesNotMatch(r.stdout, /for a written dimension/);
      assert.equal(rowsOf(doc, 'unassigned')[0]?.length_m, metres);
      assert.match(String(doc.summary), /checks: 1 pass, 1 open/);
    });
});

describe('a stated scale with no bar and a written dimension', () => {
  for (const file of [
    'imperial-dimensioned.pdf',
    'metric-dimensioned.pdf',
    'metric-millimetres.pdf',
  ])
    it(`keeps the check open and names where to find one: ${file}`, async () => {
      const r = await run('summary', file);
      assert.equal(r.code, 0, r.stdout);
      const check = scaleCheck(body(r.stdout));
      assert.equal(check?.result, 'unchecked');
      assert.match(String(check?.detail), /check one written dimension/);
      assert.match(r.stdout, /for a written dimension/);
    });

  it('passes the scale a caller gives once a dimension is checked', async () => {
    const check = scaleCheck(
      await summary('metric-dimensioned.pdf', '--scale', '1:50'),
    );
    assert.equal(check?.result, 'pass');
    assert.match(String(check?.detail), /1:50 as given/);
  });
});

describe('the other scale checks stand', () => {
  it('passes a scale bar that agrees, as before', async () => {
    const check = scaleCheck(await summary('barred.pdf'));
    assert.equal(check?.result, 'pass');
    assert.match(String(check?.detail), /the scale bar's/);
  });

  it('still refuses a sheet that states no scale', async () => {
    const check = scaleCheck(await summary('unscaled.pdf'));
    assert.equal(check?.result, 'fail');
    assert.match(String(check?.detail), /states no scale/);
  });

  it('still fails a sheet that states two scales it cannot tell apart', async () => {
    const doc = await summary('two-scales.pdf');
    assert.equal(
      rowsOf(doc, 'checks').find((c) => c.check === 'one scale')?.result,
      'fail',
    );
    assert.equal(scaleCheck(doc)?.result, 'pass');
  });
});
