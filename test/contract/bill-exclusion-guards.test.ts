import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { colorHex } from '../../src/drawing/model.ts';
import { readWorkbookValues } from '../../src/output/xlsx-read.ts';
import { PLUMBING, plumbingSheet } from '../fixtures/summary.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

const dir = tempDir();
const run = (...args: string[]) => runBinary(args, dir);
const M100 = (72 * 1000) / (25.4 * 100);
const violetInk = 0x8b43c6;
const amberInk = 0xef8a35;
const purple = colorHex(violetInk);
const orange = colorHex(amberInk);
const cold = PLUMBING.colours.cold;
const boxed = '295,445,364,477';

async function ok(...args: string[]) {
  const r = await run(...args);
  assert.equal(r.code, 0, r.stdout);
  return body(r.stdout);
}

before(async () => {
  for (const layered of [false, true]) {
    const name = layered ? 'layered' : 'coloured';
    writeFileSync(
      join(dir, `${name}.pdf`),
      plumbingSheet({
        extra: (c) => {
          if (layered) c.layer('OTHER');
          c.pen(violetInk, 1).line(300, 450, 300 + 2 * M100, 450);
          c.pen(amberInk, 1).line(300, 470, 300 + M100, 470);
          c.grey(0, 1).text('ZZ Ø25', 309, 447, 8);
          if (layered) c.end();
          c.pen(Number.parseInt(cold.slice(1), 16), 1).line(
            300,
            515,
            300 + 2 * M100,
            515,
          );
          c.grey(0, 1).text('Ø32', 321, 512, 8);
        },
      }),
    );
    await ok('summary', `${name}.pdf`, '--save', `${name}.json`);
  }
});

it('records an explicit lower style threshold in Coverage settings and bill --check', async () => {
  await ok(
    'summary',
    'coloured.pdf',
    '--legend-style-m',
    '0.3',
    '--save',
    'style.json',
  );
  await ok('bill', 'F1=style.json', '--xlsx', 'style.xlsx');
  const book = readWorkbookValues(readFileSync(join(dir, 'style.xlsx')));
  const coverage = book.sheets.find((sheet) => sheet.name === 'Coverage');
  assert.ok(
    coverage?.cells.some((cell) =>
      String(cell.value).includes('--legend-style-m 0.3'),
    ),
  );
  const check = await ok('bill', '--check', 'style.xlsx');
  assert.deepEqual(
    rowsOf(check, 'legend_style_m').map((r) => r.metres),
    [0.3],
  );
});

it('rejects a threshold above the default', async () => {
  const r = await run('summary', 'coloured.pdf', '--legend-style-m', '0.51');
  assert.equal(r.code, 2, r.stdout);
  assert.match(String(body(r.stdout).message), /--legend-style-m.*0\.5/);
});

for (const name of ['coloured', 'layered'])
  it(`asks about wholly boxed-out unassigned runs even below the normal ask threshold (${name})`, async () => {
    await ok(
      'summary',
      `${name}.pdf`,
      '--exclude',
      boxed,
      '--save',
      `${name}-boxed.json`,
    );
    const bill = await ok(
      'bill',
      `F1=${name}-boxed.json`,
      '--ask-over',
      '100',
      '--xlsx',
      `${name}-boxed.xlsx`,
    );
    for (const [colour, m] of [
      [purple, 2],
      [orange, 1],
    ] as const) {
      const ask = rowsOf(bill, 'answer').find((r) => r.code === colour);
      assert.equal(ask?.kind, 'ask');
      assert.match(String(ask?.text), new RegExp(`\\b${m} m\\b`));
    }
    const book = readWorkbookValues(
      readFileSync(join(dir, `${name}-boxed.xlsx`)),
    );
    const cells =
      book.sheets.find((sheet) => sheet.name === 'Unassigned')?.cells ?? [];
    for (const [colour, m] of [
      [purple, 2],
      [orange, 1],
    ] as const) {
      const selector = cells.find((c) => String(c.value).includes(colour));
      assert.ok(selector, colour);
      assert.equal(
        cells.find((c) => c.ref === selector.ref.replace(/^C/, 'D'))?.value,
        String(m),
      );
    }
    const check = await ok('bill', '--check', `${name}-boxed.xlsx`);
    assert.ok(String(check.must_ask).includes(purple));
    assert.ok(String(check.must_ask).includes(orange));
  });

it('rejects filing an unlabelled colour under a new name to take it outside', async () => {
  for (const target of ['Rough background', orange]) {
    const r = await run(
      'bill',
      'F1=coloured.json',
      '--assign',
      `${orange}=Rough background`,
      '--outside',
      `${target}=looks like the wall detail`,
      '--xlsx',
      'unsupported.xlsx',
    );
    assert.equal(r.code, 2, r.stdout);
    assert.match(String(body(r.stdout).message), /--assign.*label.*owner/);
    assert.equal(existsSync(join(dir, 'unsupported.xlsx')), false);
  }
});

it('takes a filed system name which the run label supports', async () => {
  const doc = await ok(
    'bill',
    'F1=layered.json',
    '--assign',
    `${purple}=ZZ`,
    '--outside',
    'ZZ=part of a separate scope',
    '--xlsx',
    'labelled.xlsx',
  );
  assert.equal(doc.outside_total_m, 2);
});

it('lists a labelled run cut from a system that still has measured pipe', async () => {
  await ok(
    'summary',
    'coloured.pdf',
    '--exclude',
    '295,506,364,520',
    '--save',
    'sized-cut.json',
  );
  const bill = await ok(
    'bill',
    'F1=sized-cut.json',
    '--ask-over',
    '100',
    '--xlsx',
    'sized-cut.xlsx',
  );
  const ask = rowsOf(bill, 'answer').find((r) => r.code === cold);
  assert.equal(ask?.kind, 'ask');
  assert.match(String(ask?.text), /2 m.*Ø32/);
  const check = await ok('bill', '--check', 'sized-cut.xlsx');
  assert.ok(String(check.must_ask).includes(cold));
});

it('accepts the owner’s identification for an unlabelled filing excluded from totals', async () => {
  const doc = await ok(
    'bill',
    'F1=coloured.json',
    '--assign',
    `${orange}=Equipment guide`,
    '--outside',
    'Equipment guide=owner identified the line',
    '--confirm',
    'Equipment guide',
    '--xlsx',
    'owner.xlsx',
  );
  assert.equal(doc.outside_total_m, 1);
});

it('refuses a saved summary from before the whole-legend-system guard', async () => {
  const summary = JSON.parse(readFileSync(join(dir, 'coloured.json'), 'utf8'));
  writeFileSync(
    join(dir, 'old.json'),
    JSON.stringify(
      seal({
        ...summary,
        emptied: [
          {
            system: 'Cold water',
            length_m: 41,
            why: 'named by --empties: separate scope',
          },
        ],
      }),
    ),
  );
  const r = await run('bill', 'F1=old.json', '--xlsx', 'old.xlsx');
  assert.equal(r.code, 2, r.stdout);
  assert.match(
    String(body(r.stdout).message),
    /legend system emptied with --empties/,
  );
  assert.equal(existsSync(join(dir, 'old.xlsx')), false);
});
