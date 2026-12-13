import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { readAnswer } from '../../src/commands/stamp.ts';
import { readWorkbookValues } from '../../src/output/xlsx-read.ts';
import { turnedPlanSheet } from '../fixtures/legend.ts';
import { buildPdf, type Comment, Content, turnPage } from '../fixtures/pdf.ts';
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
const sharedColor = '#5d38bd';
const sharedCaptions = [
  'Drainage branch',
  'Drainage collector',
  'Drainage outlet',
  'Drainage return',
  'Drainage riser',
];
// Invented captions for one colour, in words, codes and zone names.
const codeCaptions = [
  'QA',
  'QA-17',
  'QA gallery',
  'Quartz aeration for gallery',
  'QA Quartz aeration return',
];
const hebrewCaptions = ['צנרת מים קרים', 'צינור מים קרים'];
const [keptHebrew, thirdHebrew] = ['צנרת מים חמים', 'צנרת ניקוז'];

/** 11 m in the shared colour and 8 m and 6 m in the other two. */
function sharedColourSheet(
  captions: Array<string | readonly [string, string]>,
  { hebrew = false, separateLayer = false, splitStyle = false } = {},
): Buffer {
  const content = new Content();
  const comments: Comment[] = [];
  const write = (caption: string, x: number, y: number) => {
    if (hebrew)
      comments.push({
        text: caption,
        x0: x,
        y0: y - 8,
        x1: x + caption.length * 5,
        y1: y,
      });
    else content.grey(0, 1).text(caption, x, y, 9);
  };
  const colors = [0x5d38bd, 0xcd3113, 0x19a351] as const;
  const m100 = (72 * 1000) / (25.4 * 100);
  const rows = [
    ...captions.map((caption) => [colors[0], caption] as const),
    [colors[1], hebrew ? keptHebrew : 'Heating main'],
    [colors[2], hebrew ? thirdHebrew : 'Alarm conduits'],
  ] as const;
  write(hebrew ? 'מקרא' : 'LEGEND', 850, 100);
  for (const [i, [color, caption]] of rows.entries()) {
    const y = 140 + i * 26;
    if (separateLayer && i === 0) content.layer('LEGEND-SAMPLE');
    content.pen(color, 0.7).line(850, y, 900, y);
    if (separateLayer && i === 0) content.end();
    if (typeof caption === 'string') write(caption, 910, y + 3);
    else {
      write(caption[0], 910, y + 3);
      write(caption[1], 975, y + 4);
    }
  }
  for (const [i, color] of colors.entries()) {
    const metres = [11, 8, 6][i] as number;
    const y = 425 + i * 60;
    if (separateLayer && i === 0) content.layer('PLAN-PIPE');
    content.pen(color, 0.7).line(100, y, 100 + metres * m100, y);
    if (separateLayer && i === 0) content.end();
  }
  if (splitStyle)
    content.pen(colors[0], 0.3).line(100, 470, 100 + 4 * m100, 470);
  content.grey(0, 1).text('SCALE 1:100', 900, 750, 12);
  return buildPdf([{ width: 1190.55, height: 841.89, content, comments }]);
}

const sharedSystem = (name: string): string => {
  const sheet = JSON.parse(read(`${name}.json`).toString());
  const system = rowsOf(sheet, 'systems').find((row) =>
    String(row.selector).endsWith(`@${sharedColor}`),
  );
  assert.equal(system?.length_m, 11);
  return String(system?.system);
};

before(async () => {
  for (const [name, pdf] of [
    ['code', resemblanceSheet('code')],
    ['turned', turnPage(turnedPlanSheet(), 90)],
    ['he', resemblanceSheet('words')],
    ['shared', sharedColourSheet(sharedCaptions)],
    ['pair', sharedColourSheet(['Quartz return'])],
    ['shared-codes', sharedColourSheet(codeCaptions)],
    [
      'shared-zones',
      turnPage(
        sharedColourSheet(['QV-L', 'Z-27', 'Z-27 Annex', 'Beacon loop Annex']),
        90,
      ),
    ],
    [
      'shared-other-zone',
      sharedColourSheet([...codeCaptions, 'QA Signal ladder']),
    ],
    ['shared-other-trade', sharedColourSheet([...codeCaptions, 'BRINE'])],
    ['shared-turned', turnPage(sharedColourSheet(sharedCaptions), 90)],
    [
      'shared-mixed',
      sharedColourSheet([...sharedCaptions, 'Ventilation return']),
    ],
    ['shared-own', sharedColourSheet([...sharedCaptions, 'Heating return'])],
    ['shared-he', sharedColourSheet(hebrewCaptions, { hebrew: true })],
  ] as const) {
    writeFileSync(join(dir, `${name}.pdf`), pdf);
    await output('summary', `${name}.pdf`, '--save', `${name}.json`);
  }
  const summary = JSON.parse(read('code.json').toString());
  const { sealed: _sealed, ...codeOnly } = JSON.parse(
    read('code.json').toString().replaceAll('HW - HOT WATER', 'HW'),
  );
  writeFileSync(join(dir, 'code-only.json'), JSON.stringify(seal(codeOnly)));
  writeFileSync(
    join(dir, 'note.json'),
    JSON.stringify(
      seal({ ...summary, notes: [{ text: note, at: [100, 100], places: 1 }] }),
    ),
  );
});

it('keeps the 0.3.28 bill output, cells and stamp without an override', async () => {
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
  // The 0.4.0 styles change the zip bytes. Compare the contents read from
  // the original workbook, including formula text and all custom properties.
  const { sheets, properties } = readWorkbookValues(read('baseline.xlsx'));
  assert.deepEqual(
    [
      sha(r.stdout.replaceAll(dir, '<worktree>')),
      sha(JSON.stringify([sheets, [...properties]])),
    ],
    [
      '0e47cc0f79d4f2259cc64533d60e18837879b8ee42a6ec2091fd0697a26266de',
      '11ea893e94f6a2b7d15a65feca79bc5a3c9160a28d24dc6f395fa2ebb77f20ef',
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
    `${gas}=Gas|legend: ${gas}`,
    '--outside-legend',
    'CW cold water=Cold water|legend: CW cold water',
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
    `${cold}=Cold water|legend: ${cold}`,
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
    `${cold}=Cold water|legend: ${cold}`,
  ];
  await refuses(/both/i, ...flag, '--in-total', cold);
  await refuses(
    /twice/i,
    ...flag,
    '--outside-legend',
    `${cold}=Cold water|legend: ${cold}`,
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
  assert.match(String(body(r.stdout).message), /different legend colours/);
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
    `${cold}=Cold water|legend: ${cold}`,
    '--xlsx',
    'own.xlsx',
  );
  assert.equal(doc.set_total_m, 25);
  assert.equal(doc.outside_total_m, 6);
});

for (const [name, billScope, scope, captions] of [
  ['shared', 'Heating', 'Drainage', sharedCaptions],
  ['shared-turned', 'Heating', 'Drainage', sharedCaptions],
  ['shared-he', keptHebrew, 'מים קרים', hebrewCaptions],
] as const) {
  it(`excludes and reports every same-scope caption in one colour (${name})`, async () => {
    const system = sharedSystem(name);
    const file = `${name}.xlsx`;
    const doc = await output(
      'bill',
      `F1=${name}.json`,
      '--storeys',
      'F1=2',
      '--bill-scope',
      billScope,
      '--outside-legend',
      `${system}=${scope}|legend: ${captions[0]}`,
      '--xlsx',
      file,
    );
    assert.equal(doc.set_total_m, 14);
    assert.equal(doc.building_total_m, 28);
    assert.equal(doc.outside_total_m, 11);
    assert.equal(doc.outside_building_m, 22);
    const overrides = rowsOf(doc, 'legend_overrides');
    assert.equal(overrides.length, 1);
    assert.equal(overrides[0]?.system, system);
    assert.deepEqual(overrides[0]?.colors, [sharedColor]);
    assert.deepEqual(
      new Set(overrides[0]?.captions as string[]),
      new Set(captions),
    );
    const reason = String(overrides[0]?.reason);
    assert.ok(reason.includes(scope), reason);
    const check = await output('bill', '--check', file);
    assert.deepEqual(check.legend_overrides, overrides);
    const book = readWorkbookValues(read(file));
    const answer = JSON.parse(readAnswer(book.properties) ?? '');
    assert.deepEqual(answer.legend_overrides, overrides);
    const answerRow = rowsOf(doc, 'answer').find((r) =>
      String(r.text).includes(reason),
    );
    assert.ok(answerRow);
    for (const name of ['Bill', 'Summary', 'Gaps']) {
      const cell = book.sheets
        .find((s) => s.name === name)
        ?.cells.find((c) => String(c.value).includes(reason));
      assert.ok(cell, name);
      for (const value of [sharedColor, ...captions])
        assert.ok(String(cell.value).includes(value), `${name}: ${value}`);
    }
  });
}

for (const [name, message] of [
  ['shared-mixed', /every legend caption.*other scope/i],
  ['shared-own', /bill.*own scope/i],
  ['shared', /evidence/i],
] as const) {
  it(`refuses an unsafe legend override (${name})`, async () => {
    const system = sharedSystem(name);
    const evidence = name === 'shared' ? ' ' : sharedCaptions[0];
    const r = await bill(
      `F1=${name}.json`,
      '--bill-scope',
      'Heating',
      '--outside-legend',
      `${system}=Drainage|legend: ${evidence}`,
      '--xlsx',
      'refused.xlsx',
    );
    assert.equal(r.code, 2, r.stdout);
    assert.match(String(body(r.stdout).message), message);
    assert.equal(existsSync(join(dir, 'refused.xlsx')), false);
  });
}

it('refuses a code-only caption as evidence of the stated scope', async () => {
  const r = await bill(
    'F1=code-only.json',
    '--bill-scope',
    'Heating',
    '--outside-legend',
    'HW=Hot water|legend: HW',
    '--xlsx',
    'refused.xlsx',
  );
  assert.equal(r.code, 2, r.stdout);
  assert.match(String(body(r.stdout).message), /evidence.*other scope/i);
  assert.equal(existsSync(join(dir, 'refused.xlsx')), false);
});

it('refuses a legend box that clips the samples or captions', async () => {
  for (const [pdf, box] of [
    ['shared.pdf', '875,120,1140,315'],
    ['shared.pdf', '840,120,935,315'],
    ['shared-mixed.pdf', '840,120,1140,255'],
  ] as const) {
    const r = await run(
      'summary',
      pdf,
      '--legend',
      box,
      '--save',
      'clipped.json',
    );
    assert.equal(r.code, 2, r.stdout);
    assert.match(String(body(r.stdout).message), /--legend.*clips.*row/i);
    assert.equal(existsSync(join(dir, 'clipped.json')), false);
  }
});

it('refuses plain --outside for a colour renamed by --system on another layer', async () => {
  writeFileSync(
    join(dir, 'renamed-colour.pdf'),
    sharedColourSheet(['Heating return'], { separateLayer: true }),
  );
  for (const [name, legend] of [
    ['renamed-colour', []],
    ['renamed-cut-colour', ['--legend', '840,150,1140,210']],
  ] as const) {
    await output(
      'summary',
      'renamed-colour.pdf',
      '--system',
      `Return=PLAN-PIPE@${sharedColor}`,
      ...legend,
      '--save',
      `${name}.json`,
    );
    const r = await bill(
      `F1=${name}.json`,
      '--outside',
      'Return=claimed outside',
      '--xlsx',
      'refused.xlsx',
    );
    assert.equal(r.code, 2, r.stdout);
    assert.match(
      String(body(r.stdout).message),
      /Heating return.*the legend names/i,
    );
    assert.equal(existsSync(join(dir, 'refused.xlsx')), false);
  }
});

for (const [file, scope, caption] of [
  ['shared-codes', 'Quartz aeration', 'Quartz aeration for gallery'],
  ['shared-zones', 'Beacon loop', 'Beacon loop Annex'],
] as const)
  it(`accepts scoped words with schematic codes and corroborated zones (${file})`, async () => {
    const doc = await output(
      'bill',
      `F1=${file}.json`,
      '--bill-scope',
      'Heating',
      '--outside-legend',
      `${sharedSystem(file)}=${scope}|legend: ${caption}`,
      '--xlsx',
      `${file}.xlsx`,
    );
    assert.equal(doc.set_total_m, 14);
    assert.equal(doc.outside_total_m, 11);
    assert.equal(
      (rowsOf(doc, 'legend_overrides')[0]?.captions as string[] | undefined)
        ?.length,
      file === 'shared-codes' ? 5 : 4,
    );
  });

for (const file of ['shared-other-zone', 'shared-other-trade'] as const)
  it(`refuses a different trade alongside the scoped caption (${file})`, async () => {
    const r = await bill(
      `F1=${file}.json`,
      '--bill-scope',
      'Heating',
      '--outside-legend',
      `${sharedSystem(file)}=Quartz aeration|legend: Quartz aeration for gallery`,
      '--xlsx',
      'refused.xlsx',
    );
    assert.equal(r.code, 2, r.stdout);
    assert.match(
      String(body(r.stdout).message),
      /every legend caption.*other scope/,
    );
  });

it('rejects duplicate approved metres across retitled books and allows outside subtotals', async () => {
  await output('bill', 'F1=pair.json', '--xlsx', 'primary.xlsx');
  await output(
    'bill',
    'Ground=pair.json',
    '--storeys',
    'Ground=2',
    '--lang',
    'he',
    '--units',
    'ft',
    '--own-title',
    'Bill=Flats',
    '--xlsx',
    'retitled.xlsx',
  );
  const duplicate = await bill(
    '--check',
    'retitled.xlsx',
    '--against',
    'primary.xlsx',
  );
  assert.equal(duplicate.code, 1, duplicate.stdout);
  assert.match(String(body(duplicate.stdout).message), /both bills.*approved/i);

  const systems = rowsOf(JSON.parse(read('pair.json').toString()), 'systems');
  const flags = systems.flatMap((row) => {
    const system = String(row.system);
    const scope = system;
    return ['--outside-legend', `${system}=${scope}|legend: ${system}`];
  });
  const outside = await output(
    'bill',
    'F1=pair.json',
    '--bill-scope',
    'Survey wiring',
    ...flags,
    '--xlsx',
    'apart.xlsx',
  );
  assert.equal(outside.set_total_m, 0);
  assert.ok(Number(outside.outside_total_m) > 0);
  const checked = await output(
    'bill',
    '--check',
    'primary.xlsx',
    '--against',
    'apart.xlsx',
  );
  assert.equal(checked.check, 'pass');

  await output('bill', 'F1=shared.json', '--xlsx', 'independent.xlsx');
  assert.equal(
    (
      await output(
        'bill',
        '--check',
        'primary.xlsx',
        '--against',
        'independent.xlsx',
      )
    ).check,
    'pass',
  );
  await output(
    'bill',
    'F1=pair.json',
    '--bill-scope',
    'Survey wiring',
    '--outside-legend',
    'Quartz return=Quartz return|legend: Quartz return',
    '--xlsx',
    'some-outside.xlsx',
  );
  assert.equal(
    (await bill('--check', 'primary.xlsx', '--against', 'some-outside.xlsx'))
      .code,
    1,
  );
});

const hebrewScope = 'מים קרים';
const prefixedScope = `ל${hebrewScope}`;
const clippedScope = hebrewScope.slice(0, -1);

for (const [name, caption, other, scope, billScope, hebrew] of [
  [
    'split-en',
    'cold water',
    'cold water to the tank',
    'cold water',
    'Quartz assembly',
    false,
  ],
  ['split-he', prefixedScope, clippedScope, hebrewScope, keptHebrew, true],
] as const) {
  for (const rotation of [0, 90] as const) {
    it(`uses code and words on one legend row as scope evidence (${name}, ${rotation})`, async () => {
      const file = `${name}-${rotation}`;
      const drawing = sharedColourSheet(
        [['QA-1', caption], ['QA-2', other], 'QA-3'],
        { hebrew },
      );
      writeFileSync(
        join(dir, `${file}.pdf`),
        rotation ? turnPage(drawing, rotation) : drawing,
      );
      await output('summary', `${file}.pdf`, '--save', `${file}.json`);
      const doc = await output(
        'bill',
        `F1=${file}.json`,
        '--bill-scope',
        billScope,
        '--outside-legend',
        `${sharedSystem(file)}=${scope}|legend: QA-1 ${caption}`,
        '--xlsx',
        `${file}.xlsx`,
      );
      assert.equal(doc.set_total_m, 14);
      assert.equal(doc.outside_total_m, 11);
      const captions = rowsOf(doc, 'legend_overrides')[0]?.captions as string[];
      assert.deepEqual(
        new Set(captions),
        new Set([`QA-1 ${caption}`, `QA-2 ${other}`, 'QA-3']),
      );
    });
  }
}

it('links a bare code only when its legend row supplies the words', async () => {
  writeFileSync(
    join(dir, 'linked.pdf'),
    sharedColourSheet([['QA-1', 'cold water'], 'QA', 'cold water to the tank']),
  );
  await output('summary', 'linked.pdf', '--save', 'linked.json');
  const doc = await output(
    'bill',
    'F1=linked.json',
    '--bill-scope',
    'Heating',
    '--outside-legend',
    `${sharedSystem('linked')}=cold water|legend: cold water`,
    '--xlsx',
    'linked.xlsx',
  );
  assert.equal(doc.outside_total_m, 11);
  assert.deepEqual(
    new Set(rowsOf(doc, 'legend_overrides')[0]?.captions as string[]),
    new Set(['QA-1 cold water', 'QA', 'cold water to the tank']),
  );
});

it('requires a link to a bare code even when the scope has those initials', async () => {
  writeFileSync(
    join(dir, 'initials.pdf'),
    sharedColourSheet(['QAM', 'Quartz aeration manifold']),
  );
  await output('summary', 'initials.pdf', '--save', 'initials.json');
  const r = await bill(
    'F1=initials.json',
    '--bill-scope',
    'Heating',
    '--outside-legend',
    `${sharedSystem('initials')}=Quartz aeration manifold|legend: Quartz aeration manifold`,
    '--xlsx',
    'initials.xlsx',
  );
  assert.equal(r.code, 2, r.stdout);
  assert.match(String(body(r.stdout).message), /every legend caption/);
});

it('keeps one-letter prefixes and clipped endings in Hebrew evidence only', async () => {
  for (const [index, prefix] of [...'והבלמשכ'].entries()) {
    const file = `prefix-${index}`;
    const caption = prefix + clippedScope;
    writeFileSync(
      join(dir, `${file}.pdf`),
      sharedColourSheet([caption], { hebrew: true }),
    );
    await output('summary', `${file}.pdf`, '--save', `${file}.json`);
    const doc = await output(
      'bill',
      `F1=${file}.json`,
      '--bill-scope',
      keptHebrew,
      '--outside-legend',
      `${sharedSystem(file)}=${hebrewScope}|legend: ${caption}`,
      '--xlsx',
      `${file}.xlsx`,
    );
    assert.equal(doc.outside_total_m, 11);
  }
  const english = await bill(
    'F1=pair.json',
    '--bill-scope',
    'Heating',
    '--outside-legend',
    'Quartz return=Quartz returns|legend: Quartz return',
    '--xlsx',
    'refused.xlsx',
  );
  assert.equal(english.code, 2, english.stdout);
  assert.match(String(body(english.stdout).message), /evidence.*other scope/);
});

for (const rotation of [0, 90] as const) {
  it(`lists only the runs a style selector leaves out on Unassigned (${rotation})`, async () => {
    const file = `styles-${rotation}`;
    const drawing = sharedColourSheet(['Quartz return'], { splitStyle: true });
    writeFileSync(
      join(dir, `${file}.pdf`),
      rotation ? turnPage(drawing, rotation) : drawing,
    );
    const selector = `(no layer)@${sharedColor}`;
    for (const [suffix, flags, expected] of [
      ['narrow', ['--system', `Quartz return=${selector} w0.70`], 4],
      [
        'covered',
        [
          '--system',
          `Quartz return=${selector} w0.70`,
          '--system',
          `Quartz branch=${selector} w0.30`,
        ],
        0,
      ],
    ] as const) {
      const name = `${file}-${suffix}`;
      const summary = await output(
        'summary',
        `${file}.pdf`,
        ...flags,
        '--save',
        `${name}.json`,
      );
      const leftover = (
        Array.isArray(summary.unassigned) ? rowsOf(summary, 'unassigned') : []
      ).find((r) => r.selector === `${selector} w0.30 solid`);
      assert.equal(leftover?.length_m ?? 0, expected);
      const doc = await output(
        'bill',
        `F1=${name}.json`,
        '--xlsx',
        `${name}.xlsx`,
      );
      assert.equal(doc.set_total_m, 29 - expected);
      const unassigned = readWorkbookValues(read(`${name}.xlsx`)).sheets.find(
        (s) => s.name === 'Unassigned',
      );
      const row = unassigned?.cells.find(
        (c) => c.value === `${selector} w0.30 solid`,
      );
      if (expected) {
        assert.ok(row);
        assert.ok(
          unassigned?.cells.some(
            (c) =>
              c.ref.replace(/^[A-Z]+/, '') === row.ref.replace(/^[A-Z]+/, '') &&
              c.value === String(expected),
          ),
        );
      } else assert.equal(row, undefined);
    }
  });
}
