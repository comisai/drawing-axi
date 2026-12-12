import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { readAnswer } from '../../src/commands/stamp.ts';
import { readWorkbookValues } from '../../src/output/xlsx-read.ts';
import { turnedPlanSheet } from '../fixtures/legend.ts';
import { turnPage } from '../fixtures/pdf.ts';
import { RESEMBLE_LEGEND, resemblanceSheet } from '../fixtures/resemblance.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

const dir = tempDir();
const run = (...args: string[]) => runBinary(args, dir);
const read = (file: string) => readFileSync(join(dir, file));
const bill = (...args: string[]) => run('bill', ...args);

async function output(...args: string[]) {
  const r = await run(...args);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.stderr, '');
  return body(r.stdout);
}

async function refuses(message: RegExp, ...args: string[]) {
  const r = await bill('F1=code.json', '--xlsx', 'refused.xlsx', ...args);
  assert.equal(r.code, 2, r.stdout);
  assert.equal(r.stderr, '');
  assert.match(String(body(r.stdout).message), message);
  assert.equal(existsSync(join(dir, 'refused.xlsx')), false);
}

const cold = 'CW - COLD WATER';
const gas = 'GAS gas';
const note = 'CW - COLD WATER is part of the domestic supply contract';

before(async () => {
  for (const [name, pdf] of [
    ['code', resemblanceSheet('code')],
    ['turned', turnPage(turnedPlanSheet(), 90)],
    ['he', resemblanceSheet('words')],
  ] as const) {
    writeFileSync(join(dir, `${name}.pdf`), pdf);
    await output('summary', `${name}.pdf`, '--save', `${name}.json`);
  }
  const summary = JSON.parse(read('code.json').toString());
  writeFileSync(
    join(dir, 'note.json'),
    JSON.stringify(
      seal({ ...summary, notes: [{ text: note, at: [100, 100], places: 1 }] }),
    ),
  );
});

it('keeps the 0.3.26 bill output and workbook bytes without an override', async () => {
  const r = await bill(
    'F1=code.json',
    'F2=he.json',
    '--storeys',
    'F2=2',
    '--xlsx',
    'baseline.xlsx',
  );
  assert.equal(r.code, 0, r.stdout);
  const sha = (data: string | Buffer) =>
    createHash('sha256').update(data).digest('hex');
  const refused = await bill(
    'F1=code.json',
    '--outside',
    `${cold}=background`,
    '--xlsx',
    'no.xlsx',
  );
  assert.equal(refused.code, 2);
  assert.deepEqual(
    [
      sha(r.stdout.replaceAll(dir, '<worktree>')),
      sha(read('baseline.xlsx')),
      sha(refused.stdout),
    ],
    [
      '0e47cc0f79d4f2259cc64533d60e18837879b8ee42a6ec2091fd0697a26266de',
      'a1d6fb2b68874a8c6ffeb99206d0d5e2bc428da3e88e066be329b545a9c5f015',
      'b4a50db92019f35a6a49e60aa5eeb56fed3534ca42a9df167c89ed0a19d3fe5b',
    ],
  );
});

it('lists each exclusion across floors on turned pages and in the stamped workbook', async () => {
  writeFileSync(join(dir, 'turned-2.pdf'), turnPage(turnedPlanSheet(), 90));
  await output('summary', 'turned-2.pdf', '--save', 'turned-2.json');
  const doc = await output(
    'bill',
    'F1=turned.json',
    'F2=turned-2.json',
    '--storeys',
    'F2=3',
    '--bill-scope',
    'Fire',
    '--outside-legend',
    `${gas}=Fuel services|legend: ${gas}`,
    '--outside-legend',
    'CW cold water=Domestic supply|legend: CW cold water',
    '--xlsx',
    'turned.xlsx',
  );
  assert.equal(doc.set_total_m, 40);
  assert.equal(doc.building_total_m, 80);
  assert.equal(doc.outside_total_m, 20);
  assert.equal(doc.outside_building_m, 40);
  assert.deepEqual(
    rowsOf(doc, 'floors').map((row) => [row.length_m, row.outside_m]),
    [
      [20, 10],
      [20, 10],
    ],
  );
  const overrides = rowsOf(doc, 'legend_overrides');
  assert.deepEqual(
    overrides.map((r) => r.system),
    [gas, 'CW cold water'],
  );
  const book = readWorkbookValues(read('turned.xlsx'));
  const answer = JSON.parse(readAnswer(book.properties) ?? '');
  assert.deepEqual(answer.legend_overrides, overrides);
  assert.deepEqual(
    answer.outside.groups.find((g: { name: string }) => g.name === gas).floors,
    [
      { floor: 'F1', m: 5 },
      { floor: 'F2', m: 5 },
    ],
  );
  const check = await output('bill', '--check', 'turned.xlsx');
  assert.equal(check.check, 'pass');
  assert.deepEqual(check.legend_overrides, overrides);
  for (const row of overrides) {
    assert.ok(
      typeof row.reason === 'string' &&
        row.reason.includes(String(row.evidence)),
    );
    assert.ok(
      rowsOf(doc, 'answer').some((a) =>
        String(a.text).includes(String(row.reason)),
      ),
    );
    for (const name of ['Bill', 'Summary', 'Gaps']) {
      assert.ok(
        book.sheets
          .find((s) => s.name === name)
          ?.cells.some((c) => String(c.value).includes(String(row.reason))),
        name,
      );
    }
  }
});

it('takes Hebrew captions and keeps a distinct system in the bill', async () => {
  const [water, , sewer] = RESEMBLE_LEGEND.words.names;
  const doc = await output(
    'bill',
    'F1=he.json',
    '--lang',
    'he',
    '--bill-scope',
    water,
    '--outside-legend',
    `${sewer}=${sewer}|legend: ${sewer}`,
    '--xlsx',
    'he.xlsx',
  );
  assert.equal(doc.set_total_m, 18);
  assert.equal(doc.outside_total_m, 6);
  assert.equal(rowsOf(doc, 'legend_overrides')[0]?.system, sewer);
  const kept = readWorkbookValues(read('he.xlsx')).sheets[0]?.cells;
  assert.ok(kept?.some((c) => c.value === water));
});

it('takes a quote from a drawing note when the note names the system and scope', async () => {
  const doc = await output(
    'bill',
    'F1=note.json',
    '--bill-scope',
    'Heating',
    '--outside-legend',
    `${cold}=Domestic supply|note: ${note}`,
    '--xlsx',
    'note.xlsx',
  );
  assert.equal(doc.set_total_m, 18);
  assert.equal(rowsOf(doc, 'legend_overrides')[0]?.evidence, `note: ${note}`);
});

it('requires the bill scope and refuses empty, generic, or unrelated evidence', async () => {
  await refuses(
    /--bill-scope/,
    '--outside-legend',
    `${cold}=Domestic|legend: ${cold}`,
  );
  for (const reason of [
    '',
    'Domestic|',
    'Domestic|out of scope',
    'Domestic|legend: other',
    `Other|legend: ${cold}`,
    'Domestic|legend: HW - HOT WATER',
    `Domestic|note: ${note}`,
  ])
    await refuses(
      /scope|evidence|caption|note/i,
      '--bill-scope',
      'Heating',
      '--outside-legend',
      `${cold}=${reason}`,
    );
});

it('refuses exclusions from the bill’s scope and conflicting instructions', async () => {
  await refuses(
    /bill.*own scope/i,
    '--bill-scope',
    ' Domestic supply ',
    '--outside-legend',
    `${cold}=DOMESTIC  SUPPLY|legend: ${cold}`,
  );
  await refuses(
    /bill.*own scope/i,
    '--bill-scope',
    'Cold Water',
    '--outside-legend',
    `${cold}=Heating|legend: ${cold}`,
  );
  const flag = [
    '--bill-scope',
    'Heating',
    '--outside-legend',
    `${cold}=Domestic|legend: ${cold}`,
  ];
  await refuses(/both/i, ...flag, '--in-total', cold);
  await refuses(
    /twice/i,
    ...flag,
    '--outside-legend',
    `${cold}=Domestic|legend: ${cold}`,
  );
  await refuses(
    /legend system/i,
    '--bill-scope',
    'Heating',
    '--outside-legend',
    `Unknown=Electrical|legend: ${cold}`,
  );
});

it('refuses a bill group combining the cited caption with another legend system', async () => {
  await output(
    'summary',
    'code.pdf',
    '--system',
    'Combined=(no layer)@#0040d9+(no layer)@#d91a1a',
    '--save',
    'combined.json',
  );
  const r = await bill(
    'F1=combined.json',
    '--bill-scope',
    'Fuel services',
    '--outside-legend',
    'Combined=Domestic supply|legend: CW - COLD WATER',
    '--xlsx',
    'combined.xlsx',
  );
  assert.equal(r.code, 2, r.stdout);
  assert.match(String(body(r.stdout).message), /different legend captions/);
  assert.equal(existsSync(join(dir, 'combined.xlsx')), false);
});

it('excludes only measured system rows when an extra row shares their name', async () => {
  writeFileSync(
    join(dir, 'own.csv'),
    `floor,description,unit,quantity,basis\nF1,${cold},m,7,stated\n`,
  );
  const doc = await output(
    'bill',
    'F1=code.json',
    '--rows',
    'own.csv',
    '--bill-scope',
    'Heating',
    '--outside-legend',
    `${cold}=Domestic supply|legend: ${cold}`,
    '--xlsx',
    'own.xlsx',
  );
  assert.equal(doc.set_total_m, 25);
  assert.equal(doc.outside_total_m, 6);
});
