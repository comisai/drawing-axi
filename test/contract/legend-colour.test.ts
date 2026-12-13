// `bill` from outside: a colour a summary left unassigned that is the
// legend's colour for a row (a --system list named other systems) is filed
// under that row's own text, a row naming several systems as one combined
// row, and the answer names it with its metres. A colour on another layer
// than the legend's sample, or one the legend does not give, stays
// unassigned; --assign still files it otherwise. Two conventions, English
// and Hebrew. Every name, label and figure here is made up.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
import {
  body,
  fixtureFolder,
  type Ran,
  rowsOf,
  runBinary,
} from '../helpers.ts';

type Json = Record<string, unknown>;
let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  return body(r.stdout);
};
const save = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));
const sheetOf = (file: string, name: string): Json[] =>
  records(readWorkbook(readFileSync(join(dir, file))), name);

/** The answer a workbook keeps, its parts joined, parsed. */
function answerIn(file: string): Json {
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
  return JSON.parse(
    parts
      ? Array.from(
          { length: Number(parts[1]) },
          (_, i) => props.get(`drawing-axi-answer-${i + 1}`) ?? '',
        ).join('')
      : head,
  ) as Json;
}

/** The conventions: a named system, and a legend row of two systems. */
const CASES = {
  en: {
    named: 'Cold water',
    row: ['Garden irrigation', 'IR-1', 'IR-2 drip'],
    combined: 'Garden irrigation / IR-1 / IR-2 drip',
  },
  he: {
    named: 'מים קרים',
    row: ['השקיית גינה', 'IR-1', 'IR-2 טפטוף'],
    combined: 'השקיית גינה / IR-1 / IR-2 טפטוף',
  },
};

/**
 * A summary made with --system: cold water named, and 1.9 m in purple, the
 * legend's colour for a row naming two systems, left unassigned; 0.8 m of
 * purple on a layer of its own; 1.3 m in a colour no legend row gives.
 */
const summary = (file: string, k: (typeof CASES)['en']): Json => ({
  file,
  page: 1,
  scale: { ratio: 100, pt_per_m: 28.35, basis: 'bar', text: '1:100' },
  legend_box: [900, 80, 1100, 300],
  totals: { assigned: 20, unassigned: 4, unassigned_share_pct: 17 },
  systems: [
    {
      system: k.named,
      length_m: 20,
      runs: 2,
      selector: '(no layer)@#0080ff',
      basis: 'named',
    },
  ],
  sizes: [
    {
      group: k.named,
      size: 'Ø25',
      length_m: 20,
      labelled_m: 20,
      width_m: 0,
      runs: 2,
    },
  ],
  runs: [],
  unassigned: [
    {
      selector: '(no layer)@#b04fc8',
      length_m: 1.9,
      runs: 2,
      share_pct: 8,
      labels: '-',
      legend: false,
      legend_colour_of: k.combined,
    },
    {
      selector: 'FURNITURE@#b04fc8',
      length_m: 0.8,
      runs: 1,
      share_pct: 3,
      labels: '-',
      legend: false,
      legend_colour_of: k.combined,
    },
    {
      selector: '(no layer)@#40c040',
      length_m: 1.3,
      runs: 1,
      share_pct: 5,
      labels: '-',
      legend: false,
      legend_colour_of: '-',
    },
  ],
  legend: [
    { text: k.named, layer: '(no layer)', color: '#0080ff', at: '950,100' },
    ...k.row.map((text, i) => ({
      text,
      layer: '(no layer)',
      color: '#b04fc8',
      at: `950,${120 + i * 10}`,
    })),
  ],
  checks: [],
  not_read: [],
});

before(() => {
  dir = fixtureFolder();
  for (const [lang, k] of Object.entries(CASES))
    save(`${lang}.json`, summary(`${lang}.pdf`, k));
});

describe('bill: a legend colour is filed under its row', () => {
  for (const [lang, k] of Object.entries(CASES))
    it(`files it under the row's text, one combined row, and names it (${lang})`, async () => {
      const doc = await ok(
        'bill',
        `03-07=${lang}.json`,
        '--lang',
        lang,
        '--xlsx',
        `${lang}.xlsx`,
      );
      const bill = sheetOf(
        `${lang}.xlsx`,
        lang === 'en' ? 'Bill' : 'כתב כמויות',
      );
      const values = (r: Json) => Object.values(r).map(String);
      const red = bill.find((r) => values(r).includes(k.combined));
      assert.ok(red, JSON.stringify(bill));
      assert.ok(values(red).includes('1.9'));
      assert.ok(
        values(red).some((v) =>
          lang === 'en'
            ? v === 'filed by legend colour'
            : v === 'שויך לפי צבע המקרא',
        ),
      );
      assert.ok(values(red).some((v) => v.includes('#b04fc8')));
      // The floor's total holds it; the other two stay out.
      const floor = rowsOf(doc, 'floors')[0];
      assert.equal(floor?.length_m, 21.9);
      assert.equal(floor?.unassigned_m, 2.1);
      // The Unassigned sheet says where it was filed, as for --assign.
      const unassigned = sheetOf(
        `${lang}.xlsx`,
        lang === 'en' ? 'Unassigned' : 'לא משויך',
      ).map((r) => Object.values(r).map(String));
      const filedUnder = (colour: string) =>
        unassigned.find((r) => r[2] === colour)?.[9]; // filed_under stays in J
      assert.equal(filedUnder('(no layer)@#b04fc8'), k.combined);
      assert.equal(filedUnder('FURNITURE@#b04fc8'), 'null');
      assert.equal(filedUnder('(no layer)@#40c040'), 'null');
      const note = rowsOf(doc, 'answer').find((l) => l.code === '#b04fc8');
      assert.ok(String(note?.text).includes(k.combined));
      assert.ok(String(note?.text).includes('1.9'));
    });

  it('keeps it in the answer property with its metres', async () => {
    await ok('bill', '03-07=en.json', '--xlsx', 'prop.xlsx');
    const answer = answerIn('prop.xlsx');
    assert.deepEqual(answer.legend_filed, [
      {
        code: '#b04fc8',
        legend_row: CASES.en.combined,
        floors: [{ floor: '03-07', m: 1.9, share_pct: 8.7 }],
      },
    ]);
    // Never in the unassigned list.
    assert.ok(!JSON.stringify(answer.unassigned).includes('#b04fc8'));
  });

  it('files it otherwise with --assign, and files none the legend does not give', async () => {
    const doc = await ok(
      'bill',
      '03-07=en.json',
      '--assign',
      '#b04fc8=Fire main',
      '--xlsx',
      'assigned.xlsx',
    );
    const bill = sheetOf('assigned.xlsx', 'Bill');
    assert.ok(
      !bill.some((r) =>
        Object.values(r).map(String).includes(CASES.en.combined),
      ),
    );
    assert.equal(
      rowsOf(doc, 'answer').find((l) => l.code === '#b04fc8'),
      undefined,
    );
  });
});
