import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { labelEvidence } from '../../src/commands/bill.ts';
import { systemsNamed } from '../../src/commands/common.ts';
import { accuracyCli } from '../accuracy-cli.ts';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { rowsOf } from '../helpers.ts';

function sheet(texts: string[]) {
  const c = new Content();
  for (const [i, text] of texts.entries()) {
    const y = 120 + 70 * i;
    c.layer('Routes').pen(0x0033bb).line(100, y, 450, y).end();
    c.grey(0).text(text, 190, y - 1, 7);
  }
  c.text('SCALE 1:100', 500, 650);
  return buildPdf([{ width: 800, height: 720, content: c }]);
}

for (const [code, other] of [
  ['D', 'V'],
  ['DR', 'SW'],
] as const) {
  const labels = [
    `${code}-Ø100?`,
    `${code}/${other}?`,
    `${code} / ${other}`,
    `${code}-Ø80`,
    `${code}-Ø90?`,
  ];
  it(`shows uncertain and alternative ${code} labels apart from literal code matches`, async () => {
    const { dir, run, read } = accuracyCli();
    writeFileSync(join(dir, 'marks.pdf'), sheet(labels));
    const out = await run(
      'labels',
      'marks.pdf',
      '--match',
      code,
      '--save',
      'labels.json',
    );
    assert.deepEqual(
      rowsOf(out, 'labels').map((r) => r.text),
      [labels[3]],
    );
    assert.equal(rowsOf(out, 'ambiguous').length, 4);
    assert.equal(read('labels.json').ambiguous.length, 4);
    const sizes = await run('labels', 'marks.pdf', '--sizes');
    assert.deepEqual(
      rowsOf(sizes, 'sizes').map((r) => r.size),
      ['Ø80'],
    );
    const measured = await run(
      'measure',
      'marks.pdf',
      '--layer',
      'Routes',
      '--save',
      'm.json',
    );
    assert.ok(measured);
    assert.deepEqual(
      read('m.json')
        .runs.map((r: { size: string | null }) => r.size)
        .filter(Boolean),
      ['Ø80'],
    );
  });
  it(`refuses ${code} as a single system from ambiguous evidence`, () => {
    const systems = [code, other].map((name) => ({
      name,
      code: name,
      words: [name.toLowerCase()],
    }));
    for (const l of labels.filter((x) => x !== labels[3]))
      assert.deepEqual(systemsNamed(l, systems), []);
    assert.equal(systemsNamed(labels[3] as string, systems)[0]?.code, code);
    const u = {
      selector: 'Routes@#0033bb',
      labels: labels.join('; '),
      length_m: 10,
      labelled_m: 10,
    };
    const evidence = labelEvidence([{ unassigned: [u] }], new Map());
    assert.deepEqual(evidence.filings, []);
    assert.ok(evidence.questions.length);
  });
}
it('keeps fractional inches and numeric slopes as evidence', async () => {
  const { dir, run } = accuracyCli();
  writeFileSync(join(dir, 'marks.pdf'), sheet(['HW-1 1/2"', 'HW-Ø25 1/80']));
  const out = await run('labels', 'marks.pdf', '--match', 'HW');
  assert.equal(rowsOf(out, 'labels').length, 2);
});

it('separates alternatives after a size while preserving flow rates', async () => {
  const { dir, run } = accuracyCli();
  writeFileSync(
    join(dir, 'rates.pdf'),
    sheet(['DR-DN 50 / SW-DN 75', 'DR-Ø100 2 L/s', 'DR-Ø125 15 m/s']),
  );
  const matches = await run('labels', 'rates.pdf', '--match', 'DR');
  assert.equal(rowsOf(matches, 'ambiguous')[0]?.text, 'DR-DN 50 / SW-DN 75');
  assert.equal(rowsOf(matches, 'labels').length, 2);
  const sizes = await run('labels', 'rates.pdf', '--sizes');
  assert.deepEqual(
    rowsOf(sizes, 'sizes').map((r) => r.size),
    ['Ø100', 'Ø125'],
  );
  const raw = await run('labels', 'rates.pdf', '--match', 'DR', '--exact');
  assert.equal(rowsOf(raw, 'labels').length, 3);
});
it('leaves riser directions out of filing evidence', () => {
  const u = {
    selector: 'Routes@#0033bb',
    labels: 'DR-Ø80; DR-Ø100; P-7 Ø4" UP/DN',
    length_m: 10,
    labelled_m: 10,
  };
  const e = labelEvidence([{ unassigned: [u] }], new Map());
  assert.equal(e.filings[0]?.code, 'DR');
  assert.deepEqual(e.questions, []);
});

it('keeps nominal sizes followed by alternatives out of filing', () => {
  const u = {
    selector: 'Routes@#0033bb',
    labels: 'DR-Ø80; DR-Ø100; DR-DN 50/SW-DN 75',
    length_m: 10,
    labelled_m: 10,
  };
  const e = labelEvidence([{ unassigned: [u] }], new Map());
  assert.equal(e.filings.length, 0);
  assert.equal(e.questions.length, 1);
});
it('distinguishes dotted alternatives from parenthesised rates', async () => {
  const { dir, run } = accuracyCli();
  writeFileSync(
    join(dir, 'rates.pdf'),
    sheet(['C.W./H.W.-Ø50', 'DR-Ø100 (2 L/s)']),
  );
  const sizes = await run('labels', 'rates.pdf', '--sizes');
  assert.deepEqual(
    rowsOf(sizes, 'sizes').map((r) => r.size),
    ['Ø100'],
  );
});

it('refuses inch alternatives while keeping riser directions and qualified rates', async () => {
  const { dir, run } = accuracyCli();
  writeFileSync(
    join(dir, 'marks.pdf'),
    sheet(['DR-2" / 3" SW', 'DR-Ø100 Q=2 L/s', 'P-7 Ø4" UP/DN']),
  );
  const found = await run('labels', 'marks.pdf', '--match', 'DR');
  assert.equal(rowsOf(found, 'ambiguous')[0]?.text, 'DR-2" / 3" SW');
  assert.equal(rowsOf(found, 'labels')[0]?.text, 'DR-Ø100 Q=2 L/s');
  const riser = await run('labels', 'marks.pdf', '--match', 'P');
  assert.equal(rowsOf(riser, 'labels')[0]?.text, 'P-7 Ø4" UP/DN');
  const sizes = await run('labels', 'marks.pdf', '--sizes');
  assert.deepEqual(
    rowsOf(sizes, 'sizes')
      .map((r) => r.size)
      .sort(),
    ['4"', 'Ø100'],
  );
});

it('keeps joined fixture dimensions as uncoded annotations only', async () => {
  const { dir, run, read } = accuracyCli();
  writeFileSync(
    join(dir, 'fixtures.pdf'),
    sheet(['FX4"/2"', 'AB6"/3"', 'FX4"/2"?', 'AB-6"/3" CD']),
  );
  const sizes = await run('labels', 'fixtures.pdf', '--sizes');
  assert.deepEqual(
    systemsNamed('FX4"/2"', [{ name: 'FX', code: 'FX', words: ['fx'] }]),
    [],
  );
  const marks = {
    selector: 'Routes@#0033bb',
    labels: 'FX4"/2"; AB6"/3"',
    length_m: 8,
    labelled_m: 0,
  };
  const evidence = labelEvidence([{ unassigned: [marks] }], new Map());
  assert.deepEqual(evidence.filings, []);
  assert.deepEqual(evidence.questions, []);
  assert.deepEqual(
    rowsOf(sizes, 'sizes').map((r) => [r.code, r.size, r.labels]),
    [
      ['-', '4"', 1],
      ['-', '6"', 1],
    ],
  );
  await run(
    'measure',
    'fixtures.pdf',
    '--layer',
    'Routes',
    '--save',
    'runs.json',
  );
  assert.ok(
    read('runs.json').runs.every((r: { size: string | null }) => !r.size),
  );
});
