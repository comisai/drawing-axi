// Invented summaries only. These lines have no entry in the legend.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { readAnswer, stampedWorkbook } from '../../src/commands/stamp.ts';
import { readWorkbookValues } from '../../src/output/xlsx-read.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

const dir = tempDir();
const save = (file: string, data: unknown) =>
  writeFileSync(join(dir, file), JSON.stringify(data));
const book = (file: string) =>
  readWorkbookValues(readFileSync(join(dir, file)));
const run = (...args: string[]) => runBinary(['bill', ...args], dir);
async function ok(...args: string[]) {
  const r = await run(...args);
  assert.equal(r.code, 0, r.stdout);
  return body(r.stdout);
}

const pink = 'A @ B@#FF00FE w0.72 solid';
const black = 'Z@#000000 w0.72 solid';
const red = '(no layer)@#ff0000';
const boxed = 'Q@#00ffff';
const sheet = {
  file: 'sample.pdf',
  page: 1,
  scale: { text: '1:50, 20 mm on paper' },
  totals: { assigned: 20, unassigned: 12 },
  systems: [{ system: 'A', length_m: 20, selector: 'S@#0000ff' }],
  sizes: [{ group: 'A', size: '25', length_m: 20, labelled_m: 20 }],
  unassigned: [
    { selector: pink, length_m: 5 },
    { selector: black, layer: 'Z', length_m: 4 },
    { selector: red, length_m: 3 },
  ],
  excluded_runs: [{ selector: boxed, length_m: 1 }],
  legend_style_m: 0.3,
  checks: [
    {
      check: 'scale',
      result: 'look',
      detail: '20 mm on paper',
      next: '--exclude 1,2,3,4',
    },
  ],
  tag_series: [
    { series: 'Y', code: 'Y', ids: ['Y1'], count: 1, legend: false },
  ],
};
save('sample.json', seal(sheet));
const labels = {
  colours: { magenta: 'rose', black: 'noir', red: 'rouge', cyan: 'turquoise' },
  layers: { 'A @ B': 'contour', Z: 'fond', Q: 'limite' },
  words: {
    '--counts': 'compter',
    '--save': 'garder',
    status: 'état',
    '--exclude': 'écarté',
    '--legend-style-m': 'seuil',
    filing: 'classement',
    'label words': 'mots',
    on: 'oui',
    off: 'non',
    default: 'normal',
    changed: 'modifié',
    'labelled share': 'part',
    'label runs': 'lignes',
    'on paper': 'sur papier',
    layer: 'calque',
    hex: 'code',
    colour_key: 'clé',
    owner_label: 'nom',
  },
};
save('words.json', labels);

it('keeps the codes and old text, with selector fields for colour asks only', async () => {
  const bill = await ok('1=sample.json', '--xlsx', 'plain.xlsx');
  const check = await ok('--check', 'plain.xlsx');
  assert.equal(check.must_ask, 'A @ B@#FF00FE; Z; #ff0000; Y; #00ffff');
  assert.equal(check.building_total_m, 20);
  const fields = rowsOf(check, 'ask_selectors');
  assert.deepEqual(fields, [
    {
      code: 'A @ B@#FF00FE',
      from: { table: 'unassigned', index: 0 },
      answer_row: 3,
      selector: pink,
      layer: 'A @ B',
      hex: '#ff00fe',
      colour_key: 'magenta',
      colour_name: null,
      purpose: null,
      owner_label: null,
    },
    {
      code: 'Z',
      from: { table: 'unassigned', index: 1 },
      answer_row: 4,
      selector: black,
      layer: 'Z',
      hex: '#000000',
      colour_key: 'black',
      colour_name: null,
      purpose: null,
      owner_label: null,
    },
    {
      code: '#ff0000',
      from: { table: 'unassigned', index: 2 },
      answer_row: 5,
      selector: red,
      layer: null,
      hex: '#ff0000',
      colour_key: 'red',
      colour_name: null,
      purpose: null,
      owner_label: null,
    },
    {
      code: '#00ffff',
      from: { table: 'excluded_runs', index: 0 },
      answer_row: 8,
      selector: boxed,
      layer: 'Q',
      hex: '#00ffff',
      colour_key: 'cyan',
      colour_name: null,
      purpose: null,
      owner_label: null,
    },
  ]);
  assert.deepEqual(bill.ask_selectors, fields);
  const workbook = book('plain.xlsx');
  assert.deepEqual(
    JSON.parse(readAnswer(workbook.properties) ?? '').ask_selectors,
    fields,
  );
  assert.match(
    String(rowsOf(bill, 'answer').find((r) => r.code === 'Z')?.text),
    /^Z is in no system/,
  );
  assert.match(String(bill.answer_note), /colour.*layer.*purpose/);
  assert.doesNotMatch(String(bill.answer_note), /naming its code/);
  const cells =
    workbook.sheets.find((s) => s.name === 'Unassigned')?.cells ?? [];
  for (const value of [
    pink,
    'status',
    '--exclude',
    'A @ B',
    '#ff00fe',
    'magenta',
  ])
    assert.ok(
      cells.some((c) => c.value === value),
      value,
    );
  assert.ok(
    workbook.sheets.some((s) =>
      s.cells.some((c) =>
        c.value.startsWith('filing: label words on (default on)'),
      ),
    ),
  );
});

it('uses owner words for questions and workbook cells while preserving the selectors under the stamp', async () => {
  const doc = await ok(
    '1=sample.json',
    '--lang',
    'he',
    '--owner-labels',
    'words.json',
    '--label-words',
    'off',
    '--xlsx',
    'owner.xlsx',
  );
  const check = await ok('--check', 'owner.xlsx');
  assert.deepEqual(doc.ask_selectors, check.ask_selectors);
  const names = [
    'rose (contour)',
    'noir (fond)',
    'rouge',
    'turquoise (limite)',
  ];
  assert.deepEqual(
    rowsOf(check, 'ask_selectors').map((r) => r.owner_label),
    names,
  );
  const asks = rowsOf(doc, 'answer')
    .filter((r) => r.kind === 'ask')
    .map((r) => r.text)
    .join(' ');
  for (const name of names) assert.ok(asks.includes(name), asks);
  assert.doesNotMatch(asks, /#[a-f\d]{6}|--exclude|Boxed out/i);
  const cells = book('owner.xlsx').sheets.flatMap((s) =>
    s.cells.map((c) => c.value),
  );
  for (const value of [
    ...names,
    pink,
    black,
    red,
    boxed,
    'état',
    'écarté',
    'nom',
    'clé',
    'code',
    'calque',
  ])
    assert.ok(cells.includes(value), value);
  const text = cells.join('\n');
  assert.match(
    text,
    /classement: mots non \(normal oui\), modifié; part 10% \(normal 10%\); lignes 2 \(normal 2\); seuil 0.3/,
  );
  assert.match(text, /20 mm sur papier/);
  assert.match(text, /écarté 1,2,3,4/);
  assert.doesNotMatch(
    text,
    /\bstatus\b|filing:|label words|\bdefault\b|--[a-z]|on paper/,
  );
});

it('can label an existing bill at check time without writing it', async () => {
  await ok('1=sample.json', '--xlsx', 'saved.xlsx');
  const before = readFileSync(join(dir, 'saved.xlsx'));
  const check = await ok(
    '--check',
    'saved.xlsx',
    '--owner-labels',
    'words.json',
  );
  assert.equal(
    rowsOf(check, 'ask_selectors')[0]?.owner_label,
    'rose (contour)',
  );
  assert.deepEqual(readFileSync(join(dir, 'saved.xlsx')), before);
});

it('rejects malformed owner dictionaries before writing the workbook', async () => {
  for (const data of [
    { colours: { red: 2 } },
    { colours: { missing: 'unknown' } },
    { colours: { cyan: 'unused\uffff' } },
    { palette: { 'unused\ufffe': '#000000' } },
    { palette: [] },
    { palette: { grey: [] } },
    { palette: { red: ['#ff0000', '#fff'] } },
    { palette: { blue: 5 } },
    { palette: { green: Array(65).fill('#102030') } },
    {
      palette: Object.fromEntries(
        Array.from({ length: 51 }, (_, i) => [`added${i}`, '#123456']),
      ),
    },
    { words: [] },
    { layers: { Z: 'a'.repeat(501) } },
    { labels: [] },
  ]) {
    save('bad.json', data);
    const r = await run(
      '1=sample.json',
      '--owner-labels',
      'bad.json',
      '--xlsx',
      'bad.xlsx',
    );
    assert.equal(r.code, 2, r.stdout);
    assert.match(
      String(body(r.stdout).message),
      /^--owner-labels.*(words|colours|layers|palette)/,
    );
    assert.ok(!existsSync(join(dir, 'bad.xlsx')));
  }
});

it('uses an inclusive RGB distance and records the choice for replay', async () => {
  save(
    'distance.json',
    seal({
      ...sheet,
      tag_series: [],
      excluded_runs: [],
      unassigned: [
        { selector: '#030400', length_m: 6 },
        { selector: '#030401', length_m: 6 },
      ],
    }),
  );
  const doc = await ok(
    '1=distance.json',
    '--colour-within',
    '5',
    '--xlsx',
    'distance.xlsx',
    '--save',
    'settings.json',
  );
  assert.deepEqual(
    rowsOf(doc, 'ask_selectors').map((r) => r.colour_key),
    ['black', null],
  );
  const cells = book('distance.xlsx').sheets.flatMap((s) => s.cells);
  assert.ok(
    cells.some((c) => c.value.includes('--colour-within 5 (default 128)')),
  );
  const replay = await ok(
    '1=distance.json',
    '--again',
    'settings.json',
    '--xlsx',
    'replay.xlsx',
  );
  assert.deepEqual(replay.ask_selectors, doc.ask_selectors);
  const relabelled = await ok(
    '--check',
    'distance.xlsx',
    '--owner-labels',
    'words.json',
  );
  assert.deepEqual(
    rowsOf(relabelled, 'ask_selectors').map((r) => r.owner_label),
    ['noir', '#030401'],
  );
  for (const bad of ['-1', '443', 'NaN', '0x20']) {
    const r = await run(
      '1=sample.json',
      `--colour-within=${bad}`,
      '--xlsx',
      'bad-distance.xlsx',
    );
    assert.equal(r.code, 2, r.stdout);
    assert.match(String(body(r.stdout).message), /--colour-within/);
    assert.ok(!existsSync(join(dir, 'bad-distance.xlsx')));
  }
});

it('keeps each style and layer behind a shared ask, including a layer that looks like a colour', async () => {
  const first = 'Z@#123456@#8b0000 w0.3 solid';
  const second = 'Z@#123456@#8b0000 w0.7 solid';
  save(
    'styles.json',
    seal({
      ...sheet,
      tag_series: [],
      unassigned: [first, second].map((selector) => ({
        selector,
        length_m: 6,
      })),
      excluded_runs: [boxed, 'B@#00ffff'].map((selector) => ({
        selector,
        length_m: 1,
      })),
    }),
  );
  await ok('1=styles.json', '--xlsx', 'styles.xlsx');
  const checked = await ok('--check', 'styles.xlsx');
  assert.equal(checked.must_ask, 'Z@#123456@#8b0000; #00ffff');
  assert.deepEqual(
    rowsOf(checked, 'ask_selectors').map((r) => [
      r.selector,
      r.layer,
      r.colour_key,
    ]),
    [
      [first, 'Z@#123456', 'dark-red'],
      [second, 'Z@#123456', 'dark-red'],
      [boxed, 'Q', 'cyan'],
      ['B@#00ffff', 'B', 'cyan'],
    ],
  );
});

it('keeps saved labels separate, treats caller strings as text and leaves sheet data alone', async () => {
  save('read.json', {
    file: sheet.file,
    page: 1,
    labels: [{ text: 'on paper', count: 3 }],
  });
  save('unsafe.json', {
    colours: { red: '=3+4', magenta: 'a\u202eb' },
    words: { 'on paper': 'sur papier', status: 'état' },
  });
  const doc = await ok(
    '1=sample.json',
    '--labels',
    'read.json',
    '--owner-labels',
    'unsafe.json',
    '--xlsx',
    'text.xlsx',
  );
  const cells = book('text.xlsx').sheets.flatMap((s) => s.cells);
  assert.ok(cells.some((c) => c.value === '=3+4' && c.kind === 's'));
  assert.ok(cells.some((c) => c.value === 'on paper (3)'));
  const checked = await ok('--check', 'text.xlsx');
  assert.deepEqual(doc.ask_selectors, checked.ask_selectors);
  assert.equal(
    rowsOf(checked, 'ask_selectors')[0]?.owner_label,
    'a\\u202eb (A @ B)',
  );
});

it('names standard and nearby swatches, without guessing a colour from a bare layer', async () => {
  const colours = [
    ['#030405', 'black'],
    ['#fe0000', 'red'],
    ['#880000', 'dark-red'],
    ['#ff00ff', 'magenta'],
    ['#00ffff', 'cyan'],
    ['#0000fd', 'blue'],
    ['#00ff00', 'green'],
    ['#008000', 'green'],
    ['#ffff00', 'yellow'],
    ['#ffffff', 'white'],
    ['#818182', 'grey'],
    ['Outline', null],
  ];
  save(
    'swatches.json',
    seal({
      ...sheet,
      excluded_runs: [],
      tag_series: [],
      unassigned: colours.map(([selector]) => ({ selector, length_m: 1 })),
    }),
  );
  const doc = await ok(
    '1=swatches.json',
    '--ask-over',
    '0',
    '--xlsx',
    'swatches.xlsx',
  );
  assert.deepEqual(
    rowsOf(doc, 'ask_selectors').map((r) => [r.selector, r.colour_key]),
    colours,
  );
  const last = rowsOf(doc, 'ask_selectors').at(-1);
  assert.equal(last?.hex, null);
  assert.equal(last?.layer, 'Outline');
});

it('keeps the original selector for an owner-confirmed ask', async () => {
  save(
    'confirm.json',
    seal({
      ...sheet,
      tag_series: [],
      excluded_runs: [],
      unassigned: [],
      totals: { assigned: 20, unassigned: 0 },
      systems: [{ ...sheet.systems[0], selector: pink, asked: 'one label' }],
    }),
  );
  const doc = await ok(
    '1=confirm.json',
    '--confirm',
    'A',
    '--owner-labels',
    'words.json',
    '--xlsx',
    'confirm.xlsx',
  );
  const ask = rowsOf(doc, 'answer').find((r) => r.kind === 'ask');
  assert.equal(ask?.code, 'A');
  assert.match(String(ask?.text), /rose \(contour\)/);
  const checked = await ok('--check', 'confirm.xlsx');
  assert.equal(checked.must_ask, 'A');
  assert.deepEqual(rowsOf(checked, 'ask_selectors')[0]?.from, {
    table: 'confirmed',
    index: 0,
  });
  assert.deepEqual(
    rowsOf(checked, 'ask_selectors').map((r) => [r.code, r.selector]),
    [['A', pink]],
  );
});

it('keeps layer names and display labels literal when converting measured lengths to feet', async () => {
  const selector = 'Level 3 m@#ff0000';
  save(
    'level.json',
    seal({
      ...sheet,
      tag_series: [],
      excluded_runs: [],
      unassigned: [{ selector, length_m: 12 }],
    }),
  );
  const doc = await ok(
    '1=level.json',
    '--units',
    'ft',
    '--owner-labels',
    'words.json',
    '--xlsx',
    'level.xlsx',
  );
  const check = await ok('--check', 'level.xlsx');
  assert.deepEqual(doc.ask_selectors, check.ask_selectors);
  const question = rowsOf(doc, 'answer').find((r) => r.kind === 'ask');
  assert.equal(question?.code, selector);
  assert.match(String(question?.text), /rouge \(Level 3 m\).*39.4 ft/);
  const cells = book('level.xlsx').sheets.find(
    (s) => s.name === 'Unassigned',
  )?.cells;
  assert.equal(cells?.find((c) => c.ref === 'D2')?.value, '39.37');
  assert.equal(cells?.find((c) => c.ref === 'K2')?.value, 'Level 3 m');
  assert.equal(cells?.find((c) => c.ref === 'N2')?.value, 'rouge (Level 3 m)');
  const plain = await ok(
    '1=level.json',
    '--units',
    'ft',
    '--xlsx',
    'plain-level.xlsx',
  );
  const [ask] = rowsOf(plain, 'ask_selectors');
  assert.equal(
    rowsOf(plain, 'answer')[Number(ask?.answer_row) - 1]?.code,
    selector,
  );
});

it('keeps individual colours in a joined system and preserves plus signs in layer names', async () => {
  const selector = 'A+B@#f00+Q@#00ffff';
  save('joined-words.json', {
    ...labels,
    layers: { ...labels.layers, 'A+B@#f00+Q': 'unrelated' },
  });
  save(
    'joined.json',
    seal({
      ...sheet,
      tag_series: [],
      excluded_runs: [],
      unassigned: [],
      totals: { assigned: 20, unassigned: 0 },
      systems: [{ ...sheet.systems[0], selector, asked: 'one label' }],
    }),
  );
  const doc = await ok(
    '1=joined.json',
    '--confirm',
    'A',
    '--owner-labels',
    'joined-words.json',
    '--xlsx',
    'joined.xlsx',
  );
  const check = await ok('--check', 'joined.xlsx');
  assert.deepEqual(doc.ask_selectors, check.ask_selectors);
  const plain = await ok(
    '1=joined.json',
    '--confirm',
    'A',
    '--xlsx',
    'joined-plain.xlsx',
  );
  const relabelled = await ok(
    '--check',
    'joined-plain.xlsx',
    '--owner-labels',
    'joined-words.json',
  );
  assert.deepEqual(relabelled.ask_selectors, doc.ask_selectors);
  assert.deepEqual(
    rowsOf(plain, 'ask_selectors').map((r) => r.from),
    [
      { table: 'confirmed', index: 0 },
      { table: 'confirmed', index: 0 },
    ],
  );
  assert.deepEqual(
    rowsOf(doc, 'ask_selectors').map((r) => [r.layer, r.hex, r.owner_label]),
    [
      ['A+B', '#ff0000', 'rouge (A+B)'],
      ['Q', '#00ffff', 'turquoise (limite)'],
    ],
  );
});

it('preserves a bare layer ending in a style word through confirmation', async () => {
  const layer = 'Top Solid';
  save(
    'literal-layer.json',
    seal({
      ...sheet,
      tag_series: [],
      excluded_runs: [],
      unassigned: [
        {
          layer,
          selector: layer,
          length_m: 12,
          labels: 'T1-Ø40; T1-Ø50',
          run_labels: [{ label: 'T1-Ø40' }, { label: 'T1-Ø50' }],
          label_runs: [[0, 1]],
        },
      ],
    }),
  );
  save('layer-labels.json', { layers: { Top: 'other', [layer]: 'upper' } });
  const doc = await ok(
    '1=literal-layer.json',
    '--assign',
    `${layer}=A`,
    '--confirm',
    'A',
    '--owner-labels',
    'layer-labels.json',
    '--xlsx',
    'literal-layer.xlsx',
  );
  const check = await ok(
    '--check',
    'literal-layer.xlsx',
    '--owner-labels',
    'layer-labels.json',
  );
  assert.deepEqual(doc.ask_selectors, check.ask_selectors);
  const [s] = rowsOf(doc, 'ask_selectors');
  assert.deepEqual(s?.from, { table: 'confirmed', index: 0 });
  assert.equal(s?.layer, layer);
  assert.equal(s?.purpose, 'upper');
});

it('escapes characters outside XML in the JSON while preserving the selector', async () => {
  const selector = 'L\uffff@#ff0000';
  save(
    'xml.json',
    seal({
      ...sheet,
      tag_series: [],
      excluded_runs: [],
      unassigned: [{ selector, length_m: 12 }],
    }),
  );
  await ok('1=xml.json', '--xlsx', 'xml.xlsx');
  const raw = readAnswer(book('xml.xlsx').properties) ?? '';
  assert.doesNotMatch(raw, /[\ufffe\uffff]/u);
  assert.equal(JSON.parse(raw).ask_selectors[0].selector, selector);
  const check = await ok('--check', 'xml.xlsx');
  assert.equal(rowsOf(check, 'ask_selectors')[0]?.selector, selector);
});

it('keeps a gap for a joined selector outside the palette', async () => {
  const selector = 'A@#007ca5+B@#ff0000';
  save(
    'gap.json',
    seal({
      ...sheet,
      tag_series: [],
      excluded_runs: [],
      unassigned: [],
      totals: { assigned: 20, unassigned: 0 },
      systems: [{ ...sheet.systems[0], selector, asked: 'one label' }],
    }),
  );
  const doc = await ok(
    '1=gap.json',
    '--colour-within',
    '0',
    '--xlsx',
    'gap.xlsx',
  );
  assert.deepEqual(
    rowsOf(doc, 'ask_selectors').map((s) => s.colour_key),
    [null, 'red'],
  );
  const cells = book('gap.xlsx').sheets.find(
    (s) => s.name === 'Unassigned',
  )?.cells;
  assert.ok(cells?.some((c) => c.value === '- / red'));
});

it('links each question to its own selectors when codes coincide', async () => {
  save(
    'same.json',
    seal({
      ...sheet,
      tag_series: [],
      unassigned: [{ selector: red, length_m: 12 }],
      excluded_runs: [{ selector: 'Q@#ff0000', length_m: 1 }],
    }),
  );
  const doc = await ok('1=same.json', '--xlsx', 'same.xlsx');
  const check = await ok(
    '--check',
    'same.xlsx',
    '--owner-labels',
    'words.json',
  );
  const answer = rowsOf(doc, 'answer');
  const questions = rowsOf(check, 'ask_selectors');
  assert.deepEqual(
    questions.map((r) => r.owner_label),
    ['rouge', 'rouge (limite)'],
  );
  const names = questions.map((r) =>
    String(answer[Number(r.answer_row) - 1]?.text),
  );
  assert.match(names[0] ?? '', /12 m/);
  assert.match(names[1] ?? '', /Boxed out.*1 m/);
});

it('translates flags only by their full names and preserves quoted spellings', async () => {
  save(
    'flags.json',
    seal({
      ...sheet,
      checks: [
        {
          check: 'layer',
          result: 'look',
          detail: '--layer --list-layer',
          next: '--exclude',
        },
      ],
    }),
  );
  const text = 'Line on';
  save(
    'counts.json',
    seal({
      file: sheet.file,
      page: 1,
      counts: [
        {
          text,
          variants: [text],
          size: null,
          count: 1,
          places: [[100, 500]],
          left_out: 0,
        },
      ],
      near: [
        { text, near: 'Line onn', count: 1, at: '0,0', places: [[300, 500]] },
      ],
    }),
  );
  await ok(
    '1=flags.json',
    '--counts',
    '1=counts.json',
    '--owner-labels',
    'words.json',
    '--xlsx',
    'flags.xlsx',
  );
  const cells = book('flags.xlsx')
    .sheets.flatMap((s) => s.cells.map((c) => c.value))
    .join('\n');
  assert.match(cells, /--count 'Line on\|Line onn'/);
  assert.match(cells, /--layer --list-layer/);
});

it('recovers a confirmed colour from a legacy stamped answer', async () => {
  const legacy = {
    schema: 1,
    must_ask: ['Outline'],
    confirmed: [{ system: 'Outline', code: '#ff0000', floors: [] }],
  };
  writeFileSync(
    join(dir, 'legacy.xlsx'),
    stampedWorkbook(
      [{ name: 'Bill', columns: ['item'], rows: [] }],
      'bill',
      JSON.stringify(legacy),
    ),
  );
  const doc = await ok(
    '--check',
    'legacy.xlsx',
    '--owner-labels',
    'words.json',
  );
  assert.deepEqual(
    rowsOf(doc, 'ask_selectors').map((r) => [r.code, r.hex, r.owner_label]),
    [['Outline', '#ff0000', 'rouge']],
  );
});

it('retains original diagnostic usage for calls without a dictionary', async () => {
  for (const args of [
    ['--unknown'],
    ['--check', 'a.xlsx', '--lang', 'he'],
    ['--check', 'a.xlsx', '--against', 'b.xlsx', '--lang', 'he'],
  ]) {
    const r = await run(...args);
    assert.equal(r.code, 2);
    assert.doesNotMatch(r.stdout, /--owner-labels/);
  }
});

it('leaves both names literal when a confirmed system and a label have the same wording', async () => {
  const system = 'Level 3 m';
  save(
    'repeat.json',
    seal({
      ...sheet,
      tag_series: [],
      excluded_runs: [],
      unassigned: [],
      totals: { assigned: 20, unassigned: 0 },
      sizes: [{ ...sheet.sizes[0], group: system }],
      systems: [
        { ...sheet.systems[0], system, selector: red, asked: 'one label' },
      ],
    }),
  );
  save('repeat-words.json', { colours: { red: system } });
  const doc = await ok(
    '1=repeat.json',
    '--confirm',
    system,
    '--units',
    'ft',
    '--owner-labels',
    'repeat-words.json',
    '--xlsx',
    'repeat.xlsx',
  );
  const question = rowsOf(doc, 'answer').find((r) => r.kind === 'ask');
  assert.equal(question?.code, system);
  assert.match(
    String(question?.text),
    /^Level 3 m takes in Level 3 m .*65\.6 ft/,
  );
});

it('keeps overlap warnings in Coverage and Gaps even when a dictionary gives the sentence a passing name', async () => {
  const warning =
    'no --overlap places this sheet, and its floor has 2 sheets: pipe drawn on both may be counted twice';
  save('pass.json', { words: { [warning]: 'pass', '--overlap': 'placement' } });
  save('second.json', seal({ ...sheet, file: 'second.pdf' }));
  const doc = await ok(
    '1=sample.json',
    '1=second.json',
    '--owner-labels',
    'pass.json',
    '--xlsx',
    'coverage.xlsx',
  );
  assert.equal(
    rowsOf(doc, 'checks').find((c) => c.check === 'coverage')?.result,
    'fail',
  );
  for (const name of ['Coverage', 'Gaps']) {
    const cells = book('coverage.xlsx').sheets.find(
      (s) => s.name === name,
    )?.cells;
    assert.equal(
      cells?.filter(
        (c) => c.value === warning.replace('--overlap', 'placement'),
      ).length,
      2,
    );
  }
});

it('verifies a stamped answer with over 9999 parts and refuses an impossible part count', async () => {
  const answer = JSON.stringify({ must_ask: [], padding: 'x'.repeat(2550000) });
  const file = stampedWorkbook(
    [{ name: 'Bill', columns: ['item'], rows: [] }],
    'bill',
    answer,
  );
  writeFileSync(join(dir, 'large.xlsx'), file);
  assert.equal(
    readAnswer(readWorkbookValues(file).properties)?.length,
    answer.length,
  );
  assert.equal((await ok('--check', 'large.xlsx')).check, 'pass');
  assert.equal(
    readAnswer(new Map([['drawing-axi-answer', 'parts 100000000000']])),
    undefined,
  );
});

it('retains selector metadata for colour questions beyond the display limit', async () => {
  const unassigned = Array.from({ length: 21 }, (_, i) => ({
    selector: `A${i}@#ff0000`,
    length_m: 2,
  }));
  save(
    'limit.json',
    seal({
      ...sheet,
      tag_series: [],
      excluded_runs: [],
      unassigned,
      totals: { assigned: 20, unassigned: 42 },
    }),
  );
  const doc = await ok('1=limit.json', '--xlsx', 'limit.xlsx');
  const check = await ok('--check', 'limit.xlsx');
  assert.equal(
    rowsOf(doc, 'answer').filter((r) => r.kind === 'ask').length,
    20,
  );
  assert.deepEqual(doc.ask_selectors, check.ask_selectors);
  assert.equal(rowsOf(doc, 'ask_selectors').length, 21);
  assert.equal(rowsOf(doc, 'ask_selectors')[20]?.answer_row, null);
  assert.deepEqual(rowsOf(doc, 'ask_selectors')[20]?.from, {
    table: 'unassigned',
    index: 20,
  });
});

it('preserves literal layer names, quoted systems and status text in a feet workbook', async () => {
  const layer = 'A@#123456+B';
  save(
    'quoted.json',
    seal({
      ...sheet,
      unassigned: [{ selector: `${layer}@#ff0000`, length_m: 12 }],
      checks: [
        { check: 'scale', result: 'look', detail: "Check --confirm 'Line on'" },
      ],
    }),
  );
  save('literal.json', {
    layers: { [layer]: 'outline' },
    words: { '--exclude': 'Zone 3 m', on: 'yes', Check: 'Verify' },
  });
  const doc = await ok(
    '1=quoted.json',
    '--owner-labels',
    'literal.json',
    '--units',
    'ft',
    '--xlsx',
    'literal.xlsx',
  );
  const check = await ok('--check', 'literal.xlsx');
  assert.deepEqual(doc.ask_selectors, check.ask_selectors);
  assert.equal(rowsOf(doc, 'ask_selectors').length, 2);
  assert.equal(rowsOf(doc, 'ask_selectors')[0]?.owner_label, 'red (outline)');
  const values = book('literal.xlsx').sheets.flatMap((s) =>
    s.cells.map((c) => c.value),
  );
  assert.ok(values.includes("Verify --confirm 'Line on'"));
  assert.ok(values.includes('Zone 3 m'));
});

it('keeps a large selector table in the stamp when it cannot fit in --full', async () => {
  const excluded_runs = Array.from({ length: 1550 }, (_, i) => ({
    selector: `${'X'.repeat(90) + i}@#00ffff`,
    length_m: 1,
  }));
  save(
    'many.json',
    seal({
      ...sheet,
      tag_series: [],
      unassigned: [],
      totals: { assigned: 20, unassigned: 0 },
      excluded_runs,
    }),
  );
  const doc = await ok('1=many.json', '--full', '--xlsx', 'many.xlsx');
  assert.equal(doc.ask_selectors_in_workbook, 1550);
  const check = await ok('--check', 'many.xlsx');
  assert.equal(rowsOf(check, 'ask_selectors').length, 1550);
});
