// `bill --rows` reads a length unit however an office spells metres: `m`,
// `m net`, `lm`, `l.m.`, `מ' נטו`, `м`, `п.м.`, `م`. Such a row is a row in
// metres: it joins its floor's total on a floor no summary measures, and is
// refused on a floor a summary measures, as a row in `m` is. Areas, volumes
// and counts are not metres. Two legend conventions are covered: code
// captions in English and word captions in Hebrew. Every code, caption and
// figure here is invented.

import assert from 'node:assert/strict';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import {
  body,
  fixtureFolder,
  type Ran,
  rowsOf,
  runBinary,
} from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const save = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));

const scale = {
  ratio: 50,
  pt_per_m: (72 / 25.4) * 20,
  basis: 'bar',
  text: '1:50, made up',
};
/** A measured floor: one legend system of 30 m, in the given caption. */
const floorSheet = (file: string, system: string, selector: string) => ({
  file,
  page: 1,
  scale,
  totals: { assigned: 30, unassigned: 0, unassigned_share_pct: 0 },
  systems: [{ system, length_m: 30, runs: 2, selector }],
  sizes: [
    {
      group: system,
      size: 'Ø32',
      length_m: 30,
      labelled_m: 30,
      width_m: 0,
      runs: 2,
    },
  ],
  runs: [],
  unassigned: [],
  checks: [{ check: 'scale', result: 'pass', detail: 'bar agrees' }],
  not_read: [],
});

/** The two conventions: a code caption in English, a word caption in Hebrew. */
const CONVENTIONS = [
  {
    name: 'code captions, English',
    file: 'units-code.json',
    sheet: floorSheet('units-code.pdf', 'CW', 'P-CW@#00aaff'),
    lang: [] as string[],
    description: 'Cold water riser',
    metre: 'm',
  },
  {
    name: 'word captions, Hebrew',
    file: 'units-words.json',
    sheet: floorSheet('units-words.pdf', 'מי שתייה', 'P-MS@#00aaff'),
    lang: ['--lang', 'he'],
    description: 'מי שתייה',
    metre: "מ'",
  },
];

/** Every spelling of metres a --rows row may carry. */
const METRES = [
  'm',
  'M',
  'metres',
  'm net',
  'net m',
  'm (net)',
  'm, net',
  'M NET',
  'lm',
  'l.m.',
  'LM',
  'rm',
  "מ'",
  'מ׳',
  "מ' נטו",
  'מ׳ נטו',
  'מטר',
  'מ"א',
  'м',
  'п.м.',
  'пог. м',
  'м нетто',
  'م',
  'متر',
  'م.ط',
];
/** Units that are not lengths: areas, volumes and counts. */
const NOT_METRES = [
  'm²',
  'm2',
  'm³',
  'm3',
  'sqm',
  'm2 net',
  'מ"ר',
  'מ"ק',
  'м²',
  'each',
  'kg',
  'ml',
];

before(() => {
  dir = realpathSync(fixtureFolder());
  for (const c of CONVENTIONS) save(c.file, c.sheet);
});

const rowsCsv = (
  floor: string,
  description: string,
  unit: string,
  basis = '',
) =>
  'floor,description,size,unit,quantity,basis\n' +
  `${floor},${description},Ø32,"${unit.replace(/"/g, '""')}",7.25,${basis}\n`;

for (const c of CONVENTIONS)
  describe(`bill --rows units, ${c.name}`, () => {
    const bill = (unit: string, floor: string, basis = '') => {
      writeFileSync(
        join(dir, 'units.csv'),
        rowsCsv(floor, c.description, unit, basis),
      );
      return run(
        'bill',
        `F1=${c.file}`,
        '--rows',
        'units.csv',
        '--xlsx',
        'units.xlsx',
        '--force',
        ...c.lang,
      );
    };

    it('refuses a row in any spelling of metres for a floor a summary measures', async () => {
      for (const unit of METRES) {
        const r: Ran = await bill(unit, 'F1');
        assert.equal(r.code, 2, `${unit}: ${r.stdout}`);
        assert.match(
          String(body(r.stdout).message),
          /^Row 2 of the --rows file gives metres for floor F1, which its summaries measure\./,
          unit,
        );
      }
    });

    it('takes such a row with basis vertical, in the floor total, written as metres', async () => {
      for (const unit of ['m net', 'lm', "מ' נטו", 'п.м.']) {
        const r = await bill(unit, 'F1', 'vertical');
        assert.equal(r.code, 0, `${unit}: ${r.stdout}`);
        const floor = rowsOf(body(r.stdout), 'floors').find(
          (f) => f.floor === 'F1',
        );
        assert.equal(floor?.length_m, 37.3, unit);
      }
    });

    it('adds a row in any spelling of metres to a floor no summary measures', async () => {
      for (const unit of METRES) {
        const r = await bill(unit, 'Roof');
        assert.equal(r.code, 0, `${unit}: ${r.stdout}`);
        const roof = rowsOf(body(r.stdout), 'floors').find(
          (f) => f.floor === 'Roof',
        );
        assert.equal(roof?.length_m, 7.3, unit);
      }
    });

    it('keeps an area, a volume or a count out of the metres, and takes it', async () => {
      for (const unit of NOT_METRES) {
        const r = await bill(unit, 'F1');
        assert.equal(r.code, 0, `${unit}: ${r.stdout}`);
        const floor = rowsOf(body(r.stdout), 'floors').find(
          (f) => f.floor === 'F1',
        );
        assert.equal(floor?.length_m, 30, unit);
      }
    });
  });

describe('bill --rows units, with no summary at all', () => {
  it('totals a floor of rows only, each spelling of metres once', async () => {
    writeFileSync(
      join(dir, 'only.csv'),
      `floor,description,unit,quantity\n${METRES.map(
        (u) => `R,Riser,"${u.replace(/"/g, '""')}",1`,
      ).join('\n')}\n${NOT_METRES.map(
        (u) => `R,Other,"${u.replace(/"/g, '""')}",1`,
      ).join('\n')}\n`,
    );
    const r = await run(
      'bill',
      `F1=${CONVENTIONS[0]?.file}`,
      '--rows',
      'only.csv',
      '--xlsx',
      'only.xlsx',
      '--force',
    );
    assert.equal(r.code, 0, r.stdout);
    const roof = rowsOf(body(r.stdout), 'floors').find((f) => f.floor === 'R');
    assert.equal(roof?.length_m, METRES.length);
  });
});
