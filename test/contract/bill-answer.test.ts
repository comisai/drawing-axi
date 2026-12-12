// `bill`'s answer from outside: made-up saved summaries become an `answer`
// table in the --lang language, and the same answer is kept in the
// workbook's drawing-axi-answer property under its stamp. It gives each
// floor's total and the building's, asks about each colour or layer in no
// total over --ask-over of a floor's bill, each tag series no legend
// writes, and the storeys a level list names that no floor covers, and
// records the titles --sheet added. Systems told apart by colour and by
// layer both appear. Every code, label and figure here is invented.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { readWorkbook, resave } from '../fixtures/xlsx.ts';
import {
  body,
  fixtureFolder,
  type Ran,
  rowsOf,
  runBinary,
} from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  return body(r.stdout);
};
const save = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));

/** The answer a workbook keeps, its parts joined, parsed. */
function answerIn(file: string): Record<string, unknown> {
  const custom =
    readWorkbook(readFileSync(join(dir, file))).parts.get(
      'docProps/custom.xml',
    ) ?? '';
  const props = new Map<string, string>();
  for (const m of custom.matchAll(
    /name="([^"]+)"><vt:lpwstr>([\s\S]*?)<\/vt:lpwstr>/g,
  ))
    props.set(
      m[1] as string,
      (m[2] as string)
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&'),
    );
  const head = props.get('drawing-axi-answer') ?? '';
  const parts = /^parts (\d+)$/.exec(head);
  const text = parts
    ? Array.from(
        { length: Number(parts[1]) },
        (_, i) => props.get(`drawing-axi-answer-${i + 1}`) ?? '',
      ).join('')
    : head;
  for (const v of props.values())
    assert.ok(v.length <= 255, 'each property value fits Excel');
  return JSON.parse(text) as Record<string, unknown>;
}

const scale = {
  ratio: 50,
  pt_per_m: (72 / 25.4) * 20,
  basis: 'bar',
  text: '1:50, made up',
};
const sized = (group: string, size: string, length_m: number) => ({
  group,
  size,
  length_m,
  labelled_m: length_m,
  width_m: 0,
  runs: 1,
});
const unassigned = (
  selector: string,
  length_m: number,
  labels = '-',
): Record<string, unknown> => ({
  selector,
  length_m,
  runs: 2,
  share_pct: 10,
  labels,
  labels_name: '-',
  legend: false,
});
const storeys = (labels: string[]) =>
  labels.map((l, i) => ({
    storey: l,
    id: /\d/.test(l) ? String(Number(/\d+/.exec(l)?.[0])) : l,
    elevation: null,
    at: `20,${600 + i * 5}`,
  }));

/** A typical floor, 3-5: 40 m in the legend; three colours and layers outside it. */
const TYPICAL = {
  file: 'typical.pdf',
  page: 1,
  scale,
  totals: { assigned: 40, unassigned: 17, unassigned_share_pct: 30 },
  systems: [
    { system: 'Cold water', length_m: 40, runs: 3, selector: 'CW@#00ffff' },
  ],
  sizes: [sized('Cold water', 'Ø25', 40)],
  runs: [],
  unassigned: [
    // On no layer, told apart by colour; one pipe label is not enough to file it.
    unassigned('(no layer)@#aa0000 w0.25 solid', 10, 'W1-Ø40; Station 3'),
    // On a layer of its own.
    unassigned('PIPES-X@#0000aa w0.5 solid', 6),
    unassigned('(no layer)@#00aa00 w0.25 solid', 1),
  ],
  tag_series: [
    {
      series: 'V',
      code: 'V',
      count: 2,
      ids: ['V1', 'V2'],
      sizes: ['Ø110'],
      legend: false,
    },
    {
      series: 'R',
      code: 'R',
      count: 1,
      ids: ['R1'],
      sizes: ['Ø110'],
      legend: true,
    },
  ],
  storeys: storeys(['08', '07', '06', '05', '04', '03', '02', '01']),
  checks: [{ check: 'scale', result: 'pass', detail: 'bar agrees' }],
  not_read: [],
};
/** The ground floor, 1: 20 m, a tag series of numbers no legend writes. */
const GROUND = {
  ...TYPICAL,
  file: 'ground.pdf',
  totals: { assigned: 20, unassigned: 0, unassigned_share_pct: 0 },
  systems: [
    { system: 'Cold water', length_m: 20, runs: 1, selector: 'CW@#00ffff' },
  ],
  sizes: [sized('Cold water', 'Ø25', 20)],
  unassigned: [],
  tag_series: [
    {
      series: 'V',
      code: 'V',
      count: 1,
      ids: ['V3'],
      sizes: ['Ø110'],
      legend: false,
    },
  ],
  storeys: [],
};

before(() => {
  dir = realpathSync(fixtureFolder());
  save('typical.json', TYPICAL);
  save('ground.json', GROUND);
  save('plain.json', {
    ...GROUND,
    file: 'plain.pdf',
    tag_series: [],
    storeys: [],
  });
  writeFileSync(join(dir, 'risks.csv'), 'risk,owner\nlate sheets,owner\n');
});

const textOf = (doc: Record<string, unknown>) =>
  rowsOf(doc, 'answer').map((r) => String(r.text));

describe('bill answer', () => {
  it('gives the totals and asks about colours, layers, tags and storeys', async () => {
    const doc = await ok(
      'bill',
      '3-5=typical.json',
      '1=ground.json',
      '--sheet',
      'Risks=risks.csv',
      '--xlsx',
      'a.xlsx',
    );
    const rows = rowsOf(doc, 'answer');
    const text = textOf(doc);
    assert.deepEqual(
      rows.filter((r) => r.kind === 'total').map((r) => r.text),
      [
        'Floor 3-5: 40 m per storey, 3 storeys: 120 m',
        'Floor 1: 20 m',
        'The building: 140 m of pipe in the bill, each typical floor counted for its storeys',
      ],
    );
    assert.deepEqual(
      rows.filter((r) => r.kind === 'ask').map((r) => r.code),
      ['#aa0000', 'PIPES-X@#0000aa', 'V', '02, 06-08'],
    );
    assert.ok(
      text.some(
        (t) =>
          t.startsWith('#aa0000 is in no system and no total: 10 m on 3-5') &&
          t.includes('labels beside it: W1-Ø40, Station 3'),
      ),
      text.join('\n'),
    );
    assert.ok(text.some((t) => t.includes('PIPES-X@#0000aa is in no system')));
    // Under 5% of the floor's bill: summed, with its metres, not asked.
    assert.ok(
      text.some((t) =>
        t.startsWith('1 more colour holds 1 m on 3-5, each under 5%'),
      ),
    );
    assert.ok(
      text.some((t) =>
        t.startsWith(
          'Tag series V (3 tags: V1, V2, V3) on 3-5, 1 is in no legend',
        ),
      ),
    );
    // R is in a legend: not asked.
    assert.ok(!text.some((t) => t.includes('Tag series R')));
    assert.ok(
      text.some((t) =>
        t.startsWith(
          'Levels no sent sheet covers: 02, 06-08, as the level list on typical.pdf names them',
        ),
      ),
    );

    const kept = answerIn('a.xlsx');
    assert.equal(kept.schema, 1);
    assert.equal(kept.lang, 'en');
    assert.equal(kept.building_total_m, 140);
    assert.equal(kept.set_total_m, 60);
    assert.equal(kept.ask_over_pct, 5);
    assert.deepEqual(kept.must_ask, [
      '#aa0000',
      'PIPES-X@#0000aa',
      'V',
      '02',
      '06-08',
    ]);
    assert.deepEqual(kept.sheets_added, ['Risks']);
    assert.deepEqual(kept.storeys, {
      sheets: ['typical.pdf'],
      listed: 8,
      unnamed: ['8', '7', '6', '2'],
      ranges: ['02', '06-08'],
    });
    assert.deepEqual((kept.unassigned as Array<Record<string, unknown>>)[0], {
      code: '#aa0000',
      floors: [{ floor: '3-5', m: 10, share_pct: 25 }],
      labels: ['W1-Ø40', 'Station 3'],
    });
    assert.deepEqual(
      (kept.lines as Array<Record<string, unknown>>).map((l) => l.text),
      text,
    );

    const check = body((await run('bill', '--check', 'a.xlsx')).stdout);
    assert.equal(check.check, 'pass');
    assert.equal(check.building_total_m, 140);
    assert.equal(check.must_ask, '#aa0000; PIPES-X@#0000aa; V; 02; 06-08');
  });

  it('asks about colours over --ask-over, and refuses a share that is not one', async () => {
    const over = (pct: string) =>
      ok(
        'bill',
        '3-5=typical.json',
        '--ask-over',
        pct,
        '--xlsx',
        `o${pct}.xlsx`,
      ).then((doc) =>
        rowsOf(doc, 'answer')
          .filter((r) => r.kind === 'ask' && String(r.code).includes('#'))
          .map((r) => r.code),
      );
    assert.deepEqual(await over('20'), ['#aa0000']);
    assert.deepEqual(await over('30'), []);
    assert.deepEqual(await over('0'), [
      '#aa0000',
      'PIPES-X@#0000aa',
      '#00aa00',
    ]);
    assert.equal(answerIn('o30.xlsx').ask_over_pct, 30);
    const bad = await run(
      'bill',
      '3-5=typical.json',
      '--ask-over',
      'many',
      '--xlsx',
      'bad.xlsx',
    );
    assert.equal(bad.code, 2, bad.stdout);
    assert.match(
      String(body(bad.stdout).message),
      /--ask-over takes a percentage/,
    );
  });

  it('asks about no colour or layer --assign files, by colour or by layer', async () => {
    await ok(
      'bill',
      '3-5=typical.json',
      '--assign',
      '#aa0000=Rain',
      '--assign',
      'PIPES-X=Waste',
      '--ask-over',
      '0',
      '--xlsx',
      'filed.xlsx',
    );
    const asked = answerIn('filed.xlsx').must_ask as string[];
    assert.ok(!asked.includes('#aa0000'), asked.join('; '));
    assert.ok(!asked.includes('PIPES-X@#0000aa'), asked.join('; '));
    assert.ok(asked.includes('#00aa00'), asked.join('; '));
  });

  it('writes the answer in Hebrew with --lang he', async () => {
    const doc = await ok(
      'bill',
      '3-5=typical.json',
      '--lang',
      'he',
      '--xlsx',
      'he.xlsx',
    );
    const text = textOf(doc);
    assert.equal(text[0], "קומה 3-5: 40 מ' לקומה, 3 קומות: 120 מ'");
    assert.ok(text.some((t) => t.startsWith('#aa0000 אינו משויך לאף מערכת')));
    assert.ok(text.some((t) => t.startsWith('סדרת התגים V')));
    assert.equal(answerIn('he.xlsx').lang, 'he');
  });

  it('says plainly when no sheet has a level list, or a floor names no storey', async () => {
    const none = textOf(await ok('bill', '1=plain.json', '--xlsx', 'n.xlsx'));
    assert.ok(
      none.includes(
        'No sheet has a level list, so the floors no sheet was given for are not named.',
      ),
      none.join('\n'),
    );
    assert.equal(answerIn('n.xlsx').storeys, null);
    assert.deepEqual(answerIn('n.xlsx').must_ask, []);
    const blind = textOf(
      await ok(
        'bill',
        'Ground=ground.json',
        '3-5=typical.json',
        '--xlsx',
        'b.xlsx',
      ),
    );
    assert.ok(
      blind.some((t) =>
        t.startsWith(
          "Ground: the floor's name holds no level number, so the level list is not matched to it",
        ),
      ),
      blind.join('\n'),
    );
    // A floor named with a word is written as it is, a number after Floor.
    assert.ok(
      blind.some((t) => /^Ground: \d/.test(t)),
      blind.join('\n'),
    );
    assert.ok(
      blind.some((t) => /^Floor 3-5: \d/.test(t)),
      blind.join('\n'),
    );
  });

  it('fails the check when the answer property is changed or removed', async () => {
    await ok('bill', '3-5=typical.json', '1=ground.json', '--xlsx', 'c.xlsx');
    const again = (to: string, edit: (xml: string) => string) =>
      writeFileSync(
        join(dir, to),
        resave(readFileSync(join(dir, 'c.xlsx')), { properties: edit }),
      );
    again('same.xlsx', (xml) => xml);
    assert.equal(
      body((await run('bill', '--check', 'same.xlsx')).stdout).check,
      'pass',
    );
    again('edited.xlsx', (xml) => xml.replace('#aa0000', '#aa0001'));
    const edited = await run('bill', '--check', 'edited.xlsx');
    assert.equal(edited.code, 1, edited.stdout);
    assert.equal(body(edited.stdout).answer, 'changed');
    assert.match(
      String(body(edited.stdout).message),
      /its drawing-axi-answer property is not the one bill wrote/,
    );
    again('gone.xlsx', (xml) =>
      xml.replace(
        /<property [^>]*name="drawing-axi-answer[^"]*">[\s\S]*?<\/property>/g,
        '',
      ),
    );
    const gone = await run('bill', '--check', 'gone.xlsx');
    assert.equal(gone.code, 1, gone.stdout);
    assert.match(
      String(body(gone.stdout).message),
      /its drawing-axi-answer property was removed/,
    );
  });
});

it('asks about each restated building total that differs, in either sheet convention', async () => {
  writeFileSync(
    join(dir, 'total-en.csv'),
    'description,unit,quantity\nBuilding total,m,141\nGrand total,each,50\nTotal,m,140.01\n',
  );
  const hebrewTotal = 'סה"כ לבניין (מ\')'.replaceAll('"', '""');
  writeFileSync(
    join(dir, 'total-he.csv'),
    `description,unit,quantity\n"${hebrewTotal}",מטר,138\n`,
  );
  writeFileSync(join(dir, 'total-equal.csv'), 'building_total_m\n140\n');
  const doc = await ok(
    'bill',
    '3-5=typical.json',
    '1=ground.json',
    '--sheet',
    'Pricing=total-en.csv',
    '--sheet',
    'Check=total-he.csv',
    '--sheet',
    'Matched=total-equal.csv',
    '--xlsx',
    'totals.xlsx',
  );
  const answer = answerIn('totals.xlsx');
  assert.equal(answer.building_total_m, 140);
  const ask = rowsOf(doc, 'answer').filter((r) => r.kind === 'ask');
  assert.deepEqual(
    ask
      .filter((r) => r.code === 'Pricing')
      .map((r) => String(r.text).match(/gives ([\d.]+) m/)?.[1]),
    ['141', '140.01'],
  );
  assert.match(String(ask.find((r) => r.code === 'Check')?.text), /138.*140/);
  assert.ok(!ask.some((r) => r.code === 'Matched'));
  assert.ok((answer.must_ask as string[]).includes('Pricing'));
  assert.ok((answer.must_ask as string[]).includes('Check'));
});

it('checks the priced quantity against the answer when floor rounding grows across storeys', async () => {
  writeFileSync(
    join(dir, 'fraction.csv'),
    'floor,description,unit,quantity,basis\n1,Stub,m,0.04,stated\n',
  );
  const doc = await ok(
    'bill',
    '1=ground.json',
    '--storeys',
    '1=3',
    '--rows',
    'fraction.csv',
    '--xlsx',
    'fraction.xlsx',
  );
  const answer = answerIn('fraction.xlsx');
  assert.equal(answer.building_total_m, 60.1);
  assert.ok((answer.must_ask as string[]).includes('Summary'));
  assert.ok(
    rowsOf(doc, 'answer').some(
      (r) => r.kind === 'total' && /60\.1 m/.test(String(r.text)),
    ),
  );
});
