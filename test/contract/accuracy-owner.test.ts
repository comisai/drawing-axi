import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { readAnswer } from '../../src/commands/stamp.ts';
import { readWorkbookValues } from '../../src/output/xlsx-read.ts';
import { accuracyCli } from '../accuracy-cli.ts';
import {
  colourSamples,
  conventions,
  filedColours,
  filedColoursSheet,
  type SheetOptions,
} from '../fixtures/accuracy.ts';
import { rowsOf } from '../helpers.ts';

function answerOf(bytes: Buffer) {
  return JSON.parse(readAnswer(readWorkbookValues(bytes).properties) ?? '');
}

for (const o of conventions()) {
  it(`links filed and noted selectors without changing the asks ${JSON.stringify(o)}`, async () => {
    const { dir, run, read } = accuracyCli();
    const { pdf, legend, words, expect } = filedColoursSheet(o, filedColours);
    const put = (file: string, data: unknown) =>
      writeFileSync(join(dir, file), JSON.stringify(data));
    writeFileSync(join(dir, 'a.pdf'), pdf);
    await run('summary', 'a.pdf', '--legend', legend, '--save', 'a.json');
    const doc = read('a.json');
    // Model an older summary that left a legend colour open and kept
    // resemblance evidence separately. Bill uses the sealed record.
    const [system] = doc.systems;
    const selector = '(no layer)@#0040d9';
    system.length_m -= 3;
    doc.sizes[0].length_m -= 3;
    doc.totals.assigned -= 3;
    doc.totals.unassigned += 3;
    doc.unassigned.push({ selector, length_m: 3 });
    put('input.json', seal(doc));
    const colours =
      o.lang === 'he'
        ? { blue: words.cold, cyan: words.hot, magenta: words.legend[2] }
        : { blue: 'bleu', cyan: 'turquoise', magenta: 'rose' };
    put('owner.json', { colours });
    const args = [
      'bill',
      '1=input.json',
      '--lang',
      o.lang,
      '--assign',
      `#0050df=${system.system}`,
      '--labelled-share',
      '90',
      '--xlsx',
    ];
    const answer = (name: string) => answerOf(readFileSync(join(dir, name)));
    const output = await run(...args, 'plain.xlsx');
    const plain = answer('plain.xlsx');
    assert.deepEqual(output.ask_selectors, plain.ask_selectors);
    if (o.seed === 17 && o.lang === 'en' && o.units === 'metric' && !o.rotate) {
      const old = (file: string) =>
        readFileSync(
          new URL(`../fixtures/identity/0.4.2/${file}.xlsx`, import.meta.url),
        );
      assert.deepEqual(
        readFileSync(join(dir, 'plain.xlsx')),
        readFileSync(
          new URL('../fixtures/identity/plain.xlsx', import.meta.url),
        ),
      );
      assert.deepEqual(plain.lines, answerOf(old('plain')).lines);
      writeFileSync(join(dir, 'old.xlsx'), old('owner'));
      const stamped = await run(
        'bill',
        '--check',
        'old.xlsx',
        '--owner-labels',
        'owner.json',
      );
      assert.equal(rowsOf(stamped, 'ask_selectors').length, 1);
    }
    assert.deepEqual(plain.must_ask, ['#ff00ff']);
    assert.deepEqual(
      rowsOf(plain, 'ask_selectors').map((r) => [
        r.code,
        r.from,
        r.colour_key,
        r.colour_name,
        r.purpose,
        r.owner_label,
      ]),
      [
        [
          '#ff00ff',
          { table: 'unassigned', index: 0 },
          'magenta',
          null,
          null,
          null,
        ],
        [
          '#00bfff',
          { table: 'unassigned_labelled', index: 0 },
          'cyan',
          null,
          null,
          null,
        ],
        [
          '#0040d9',
          { table: 'legend_filed', index: 0 },
          'blue',
          null,
          null,
          null,
        ],
        ['#0050df', { table: 'resembled', index: 0 }, 'blue', null, null, null],
      ],
    );
    await run(...args, 'owner.xlsx', '--owner-labels', 'owner.json');
    const labeled = answer('owner.xlsx');
    assert.deepEqual(labeled.must_ask, plain.must_ask);
    const selectors = rowsOf(labeled, 'ask_selectors');
    assert.equal(selectors.length, expect.rows);
    for (const key of ['legend_filed', 'resembled', 'unassigned_labelled']) {
      const code = labeled[key][0].code;
      const row = selectors.find((s) => s.code === code);
      assert.ok(row);
      assert.deepEqual(row.from, { table: key, index: 0 });
      assert.deepEqual(plain[key], labeled[key]);
      assert.equal(row.colour_name, row.owner_label);
      assert.equal(row.purpose, null);
      const line = labeled.lines[Number(row.answer_row) - 1];
      const original = plain.lines[Number(row.answer_row) - 1];
      assert.equal(original.kind, 'note');
      assert.equal(original.text, line.text.replace(row.owner_label, code));
      assert.equal(line.kind, 'note');
      assert.equal(line.code, code);
      assert.ok(line.text.includes(row.owner_label));
      assert.ok(!line.text.includes(code));
      assert.equal(row.selector, `(no layer)@${code}`);
    }
    const check = await run('bill', '--check', 'owner.xlsx');
    assert.deepEqual(check.ask_selectors, selectors);
    const relabelled = await run(
      'bill',
      '--check',
      'plain.xlsx',
      '--owner-labels',
      'owner.json',
    );
    assert.deepEqual(relabelled.ask_selectors, selectors);
  });

  it(`retains the sheet's split between bare and coloured layers ${JSON.stringify(o)}`, async () => {
    const bare = o.seed === 17 ? 'A+B' : 'Top Solid';
    const { bill, doc } = await samples(
      o,
      [
        [0xff0000, 'End'],
        [0x800080, bare],
      ],
      1,
      `X=${bare}+End@#ff0000`,
    );
    const system = doc.systems.find(
      (row: { system: string }) => row.system === 'X',
    );
    assert.equal(system.length_m, 4);
    assert.deepEqual(system.selector_parts, [
      { selector: bare, layer: bare },
      { selector: 'End@#ff0000', layer: 'End' },
    ]);
    for (const confirmed of [false, true]) {
      const a = await bill(
        confirmed ? { layers: { [bare]: 'upper', Top: 'other' } } : undefined,
        '--ask-over',
        '0',
        ...(confirmed ? ['--confirm', 'X'] : []),
      );
      const table = confirmed ? 'confirmed' : 'unassigned';
      const selectors = rowsOf(a, 'ask_selectors');
      assert.deepEqual(
        selectors.map((s) => [s.layer, s.hex, s.from]),
        [
          [bare, null, { table, index: 0 }],
          ['End', '#ff0000', { table, index: 0 }],
        ],
      );
      assert.equal(selectors[0]?.purpose, confirmed ? 'upper' : null);
      assert.equal(a[table][0].floors[0].m, 4);
    }
  });

  it(`links repeated flags to the layer the joined group measured ${JSON.stringify(o)}`, async () => {
    // A is 2 m, B is 6 m and the literal A+B layer is 4 m.
    const { bill, doc } = await samples(
      o,
      [
        [0xff0000, 'A+B'],
        [0xff0000, 'A+B'],
        [0xff0000, 'A'],
        [0xff0000, 'B'],
        [0xff0000, 'B'],
        [0xff0000, 'B'],
      ],
      1,
      'X=A',
      'X=B@#ff0000',
    );
    const system = doc.systems.find(
      (s: { system: string }) => s.system === 'X',
    );
    assert.equal(system.length_m, 4);
    assert.deepEqual(system.selector_parts, [
      { selector: 'A+B@#ff0000', layer: 'A+B' },
    ]);
    const a = await bill({ layers: { 'A+B': 'combined' } }, '--confirm', 'X');
    assert.equal(a.confirmed[0].floors[0].m, 4);
    assert.deepEqual(
      rowsOf(a, 'ask_selectors')
        .filter((s) => s.code === 'X')
        .map((s) => [s.selector, s.purpose, s.from]),
      [['A+B@#ff0000', 'combined', { table: 'confirmed', index: 0 }]],
    );
  });

  it(`keeps all 26 notes and sums the unlabelled sample ${JSON.stringify(o)}`, async () => {
    const inks = Array.from({ length: 26 }, (_, i) => 0xe01010 + i * 0x400);
    const { bill } = await samples(o, [...inks, 0x008080], 26);
    for (const named of [false, true]) {
      const a = await bill(
        named ? { colours: { red: 'rouge', orange: 'amber' } } : undefined,
      );
      assert.deepEqual(a.must_ask, []);
      assert.deepEqual(a.unassigned_rest, { codes: ['#008080'], m: 2 });
      const selectors = rowsOf(a, 'ask_selectors');
      assert.equal(selectors.length, 26);
      assert.deepEqual(
        selectors.map((s) => s.code).sort(),
        inks.map((i) => `#${i.toString(16)}`),
      );
      for (const [index, s] of selectors.entries()) {
        assert.deepEqual(s.from, { table: 'unassigned_labelled', index });
        const row = a.unassigned_labelled[index];
        assert.equal(row.code, s.code);
        assert.equal(row.floors[0].m, 2);
        assert.equal(s.answer_row, index < 20 ? index + 3 : null);
        assert.equal(
          s.owner_label,
          named ? (s.colour_key === 'red' ? 'rouge' : 'amber') : null,
        );
        if (index < 20) {
          assert.equal(a.lines[index + 2].kind, 'note');
          assert.equal(a.lines[index + 2].code, s.code);
        }
      }
    }
  });

  it(`separates equal lengths in two tables and names unused colours ${JSON.stringify(o)}`, async () => {
    const { bill, doc } = await samples(o, [0xff8000, 0xff8000]);
    // Split the two identical strokes as a summary with one boxed out.
    assert.equal(doc.unassigned[0].length_m, 4);
    doc.totals.unassigned = 2;
    doc.unassigned[0].length_m = 2;
    doc.excluded_runs = [{ selector: doc.unassigned[0].selector, length_m: 2 }];
    const a = await bill(
      { colours: { orange: 'amber', cyan: 'turquoise' } },
      '--ask-over',
      '0',
    );
    assert.deepEqual(a.colour_names, {
      black: 'black',
      red: 'red',
      'dark-red': 'dark-red',
      magenta: 'magenta',
      cyan: 'turquoise',
      blue: 'blue',
      green: 'green',
      yellow: 'yellow',
      white: 'white',
      grey: 'grey',
      orange: 'amber',
      brown: 'brown',
      purple: 'purple',
      pink: 'pink',
    });
    assert.deepEqual(a.must_ask, ['#ff8000']);
    const selectors = rowsOf(a, 'ask_selectors');
    assert.deepEqual(
      selectors.map((r) => r.from),
      [
        { table: 'unassigned', index: 0 },
        { table: 'excluded_runs', index: 0 },
      ],
    );
    for (const [i, table] of ['unassigned', 'excluded_runs'].entries()) {
      assert.equal(a[table][0].floors[0].m, 2);
      assert.equal(a[table][0].code, selectors[i]?.code);
      assert.equal(a.lines[Number(selectors[i]?.answer_row) - 1].kind, 'ask');
    }
    assert.notEqual(selectors[0]?.answer_row, selectors[1]?.answer_row);
  });

  it(`names swatches within the chosen distance and keeps purposes separate ${JSON.stringify(o)}`, async () => {
    const { bill, doc } = await samples(o, [
      0xff8000,
      0x800080,
      0xffc0cb,
      [0xc0c0c0, 'A'],
      [0x404040, 'B'],
      0x8b4513,
      0x007ca5,
      [0x00a57c, 'C'],
      0x123456,
      [0x808080, 'Top Solid'],
    ]);
    // Older summaries may name a layer alone.
    doc.unassigned.find(
      (r: { layer: string }) => r.layer === 'Top Solid',
    ).selector = 'Top Solid';
    const layers = { C: 'edge', Top: 'other', 'Top Solid': 'outline (upper)' };
    const a = await bill({ layers }, '--ask-over', '0');
    const fields = (answer: Record<string, unknown>) =>
      Object.fromEntries(
        rowsOf(answer, 'ask_selectors').map((r) => [
          String(r.hex ?? r.layer),
          [r.colour_key, r.colour_name, r.purpose, r.owner_label],
        ]),
      );
    assert.deepEqual(fields(a), {
      '#ff8000': ['orange', 'orange', null, 'orange'],
      '#800080': ['purple', 'purple', null, 'purple'],
      '#ffc0cb': ['pink', 'pink', null, 'pink'],
      '#c0c0c0': ['grey', 'grey', 'A', 'grey (A)'],
      '#404040': ['grey', 'grey', 'B', 'grey (B)'],
      '#8b4513': ['brown', 'brown', null, 'brown'],
      '#007ca5': [null, null, null, '#007ca5'],
      '#00a57c': [null, null, 'edge', 'edge'],
      '#123456': ['grey', 'grey', null, 'grey'],
      'Top Solid': [null, null, 'outline (upper)', 'outline (upper)'],
    });
    const exact = await bill(
      {
        layers,
        palette: { orange: '#007CA5', ocean: ['#abcdef', '#00a57c'] },
        colours: { ocean: 'sea' },
      },
      '--ask-over',
      '0',
      '--colour-within',
      '0',
    );
    assert.equal(exact.colour_names.ocean, 'sea');
    assert.equal(exact.colour_within, 0);
    assert.deepEqual(exact.unassigned, a.unassigned);
    assert.deepEqual(exact.must_ask, a.must_ask);
    const matched = fields(exact);
    assert.deepEqual(matched['#00a57c'], [
      'ocean',
      'sea',
      'edge',
      'sea (edge)',
    ]);
    assert.deepEqual(matched['#007ca5'], ['orange', 'orange', null, 'orange']);
    assert.deepEqual(matched['#ff8000'], [null, null, null, '#ff8000']);
    const any = await bill(
      undefined,
      '--ask-over',
      '0',
      '--colour-within',
      '442',
    );
    assert.deepEqual(fields(any)['#007ca5'], ['grey', null, null, null]);
    assert.deepEqual(fields(any)['#00a57c'], ['green', null, null, null]);
    assert.equal(any.colour_names.orange, 'orange');
  });
}

async function samples(
  o: SheetOptions,
  inks: Parameters<typeof colourSamples>[1],
  labelled = 0,
  ...systems: string[]
) {
  const { dir, run, read } = accuracyCli();
  const { pdf, legend } = colourSamples(o, inks, labelled);
  writeFileSync(join(dir, 'lines.pdf'), pdf);
  await run(
    'summary',
    'lines.pdf',
    '--legend',
    legend,
    ...systems.flatMap((system) => ['--system', system]),
    '--save',
    'lines.json',
  );
  const doc = read('lines.json');
  const bill = async (owner?: object, ...options: string[]) => {
    writeFileSync(join(dir, 'sample.json'), JSON.stringify(seal(doc)));
    if (owner) writeFileSync(join(dir, 'labels.json'), JSON.stringify(owner));
    const output = await run(
      'bill',
      '1=sample.json',
      '--lang',
      o.lang,
      '--units',
      o.units === 'inch' ? 'ft' : 'm',
      '--xlsx',
      'lines.xlsx',
      '--force',
      ...(owner ? ['--owner-labels', 'labels.json'] : []),
      ...options,
    );
    const a = answerOf(readFileSync(join(dir, 'lines.xlsx')));
    const check = await run('bill', '--check', 'lines.xlsx');
    for (const result of [output, check]) {
      assert.deepEqual(result.ask_selectors, a.ask_selectors);
      assert.equal(result.colour_within, a.colour_within);
    }
    return a;
  };
  return { bill, doc };
}
