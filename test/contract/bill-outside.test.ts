// `bill --outside`, and the `outside` column of --rows: a group outside the
// approved quantity (pipe no one has verified, a background line) is in no
// floor's total, not in the bottom total and not in the building's, in metres
// and in price, and has a subtotal of its own. The approved total is the one
// quantity the output, the answer, the workbook's last row and its stamp
// give. A group whose given name says it is outside is refused until the
// caller says which it is; a legend's own caption is never read so.
// Conventions: code captions on layers, English; word captions, Hebrew;
// colours on no layer, in feet; a typical floor for its storeys; sheets netted
// by an overlap. Every name, colour and figure here is invented.

import assert from 'node:assert/strict';
import {
  existsSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { saysOutside } from '../../src/commands/outside.ts';
import { type Cell, readWorkbook, records } from '../fixtures/xlsx.ts';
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
  assert.equal(r.stderr, '', args.join(' '));
  return body(r.stdout);
};
const refused = async (pattern: RegExp, ...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 2, `${args.join(' ')}: ${r.stdout}`);
  assert.match(String(body(r.stdout).message), pattern);
};
const save = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));
const book = (file: string) => readWorkbook(readFileSync(join(dir, file)));
const answerOf = (file: string): Json => {
  const xml = book(file).parts.get('docProps/custom.xml') ?? '';
  const prop = (name: string) =>
    (new RegExp(`name="${name}"[^>]*><vt:lpwstr>([^<]*)<`).exec(xml)?.[1] ?? '')
      .replace(/&quot;/g, '"')
      .replace(/&apos;|&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  const first = prop('drawing-axi-answer');
  const parts = /^parts (\d+)$/.exec(first)?.[1];
  return JSON.parse(
    parts
      ? Array.from({ length: Number(parts) }, (_, i) =>
          prop(`drawing-axi-answer-${i + 1}`),
        ).join('')
      : first,
  );
};

/**
 * A workbook's sheets worked out again by their formulas, every item at the
 * unit price given: what an owner who fills the prices in reads.
 */
function worked(file: string, price: number) {
  const b = book(file);
  const cell = (sheet: string, ref: string): Cell => {
    const [, letters, digits] = /^([A-Z]+)(\d+)$/.exec(ref) as RegExpExecArray;
    const c = (letters as string).charCodeAt(0) - 65;
    const head = b.sheets.get(sheet)?.[0]?.[c];
    const row = b.sheets.get(sheet)?.[Number(digits) - 1];
    if ((head === 'unit_price' || head === 'מחיר יחידה') && Number(digits) > 1)
      return price;
    const f = b.formulas.get(sheet)?.get(ref);
    return f === undefined ? (row?.[c] ?? null) : solve(sheet, f);
  };
  const range = (sheet: string, r: string): Cell[] => {
    const [, l, a, z] = /^([A-Z])(\d+):\1(\d+)$/.exec(r) as RegExpExecArray;
    return Array.from({ length: Number(z) - Number(a) + 1 }, (_, i) =>
      cell(sheet, `${l}${Number(a) + i}`),
    );
  };
  const solve = (sheet: string, f: string): number => {
    const sumif = /^SUMIF\(([A-Z0-9:]+),"([^"]*)",([A-Z0-9:]+)\)$/.exec(f);
    if (sumif) {
      const by = range(sheet, sumif[1] as string);
      return range(sheet, sumif[3] as string).reduce<number>(
        (t, v, i) => t + (by[i] === sumif[2] ? Number(v) : 0),
        0,
      );
    }
    const sum = /^SUM\(([A-Z0-9:]+)\)$/.exec(f);
    if (sum)
      return range(sheet, sum[1] as string).reduce<number>(
        (t, v) => t + Number(v ?? 0),
        0,
      );
    const priced = /^IF\([A-Z]+\d+="","",([A-Z]+\d+)\*([A-Z]+\d+)\)$/.exec(f);
    if (priced)
      return (
        Number(cell(sheet, priced[1] as string)) *
        Number(cell(sheet, priced[2] as string))
      );
    return f.split('+').reduce((t, part) => {
      const m = /^(?:'([^']+)'!)?([A-Z]+\d+)(?:\*(\d+))?$/.exec(part);
      assert.ok(m, `a formula the test cannot work out: ${f}`);
      return (
        t +
        Number(cell(m[1] ?? sheet, m[2] as string)) * (m[3] ? Number(m[3]) : 1)
      );
    }, 0);
  };
  return (sheet: string) => {
    const rows = b.sheets.get(sheet) ?? [];
    return rows.slice(1).map((r, i) =>
      (rows[0] ?? []).map((_, c) => {
        const ref = `${String.fromCharCode(65 + c)}${i + 2}`;
        return cell(sheet, ref) ?? r[c] ?? null;
      }),
    );
  };
}
const near = (a: unknown, b: number, what = '') =>
  assert.ok(Math.abs(Number(a) - b) < 0.06, `${what} ${a} is not ${b}`);

interface SystemIn {
  system: string;
  m: number;
  selector: string;
  size?: string;
  /** `flag`: named by the caller's --system, not by the sheet's legend. */
  basis?: 'flag' | 'legend' | 'legend-from';
}
/** A made-up summary: its systems, and the colours in none. */
const sheet = (
  file: string,
  systems: SystemIn[],
  unassigned: Array<{ selector: string; m: number }> = [],
): Json => {
  const sum = (l: Array<{ m: number }>) => l.reduce((t, x) => t + x.m, 0);
  return {
    file,
    page: 1,
    scale: {
      ratio: 50,
      pt_per_m: (72 / 25.4) * 20,
      basis: 'bar',
      text: '1:50, made up',
    },
    totals: {
      assigned: sum(systems),
      unassigned: sum(unassigned),
      unassigned_share_pct: 0,
    },
    systems: systems.map((s) => ({
      system: s.system,
      length_m: s.m,
      runs: 2,
      in_legend: (s.basis ?? 'legend') === 'legend' ? 'yes' : 'no',
      basis: s.basis ?? 'legend',
      selector: s.selector,
    })),
    sizes: systems.map((s) => ({
      group: s.system,
      size: s.size ?? 'unsized',
      length_m: s.m,
      labelled_m: s.size ? s.m : 0,
      width_m: 0,
      runs: 2,
    })),
    runs: [],
    unassigned: unassigned.map((u) => ({
      selector: u.selector,
      length_m: u.m,
      runs: 2,
      share_pct: 1,
      labels: '-',
      labels_name: '-',
      legend: false,
    })),
    checks: [{ check: 'scale', result: 'pass', detail: 'bar agrees' }],
    not_read: [],
  };
};

/** The bill conventions: each with 100 m approved on two floors, 30 m outside. */
const CONVENTIONS = [
  {
    name: 'code captions on layers, English',
    id: 'code',
    floors: {
      F1: sheet('code-1.pdf', [
        { system: 'SW', m: 60, selector: 'P-SW@#ff8800', size: 'Ø50' },
        {
          system: 'Branches to check',
          m: 14,
          selector: 'P-X@#ff00aa',
          basis: 'flag',
        },
      ]),
      F2: sheet(
        'code-2.pdf',
        [
          { system: 'SW', m: 40, selector: 'P-SW@#ff8800', size: 'Ø50' },
          {
            system: 'Branches to check',
            m: 6,
            selector: 'P-X@#ff00aa',
            basis: 'flag',
          },
        ],
        [{ selector: 'A-GRID@#777777', m: 10 }],
      ),
    },
    args: ['--assign', '#777777=Grid lines'],
    outside: {
      'Branches to check': 'no size on the sheet',
      'Grid lines': 'not pipe',
    },
    lang: [] as string[],
    bill: 'Bill',
    metre: 'm',
    factor: 1,
    words: {
      floor: 'floor total, approved quantity, m',
      set: 'all floors, approved quantity, m',
      outside: 'outside the approved quantity, in no total, m',
      remark: /^outside the approved quantity: no size on the sheet/,
      totals: /The building: 100 m of pipe in the bill, .*30 m outside/,
    },
  },
  {
    name: 'word captions, Hebrew',
    id: 'words',
    floors: {
      'קומה 1': sheet('words-1.pdf', [
        { system: 'מי שתייה', m: 60, selector: 'W@#0088ff', size: 'Ø32' },
        {
          system: 'קווים לבדיקה',
          m: 30,
          selector: 'X@#ff00aa',
          basis: 'flag',
        },
      ]),
      'קומה 2': sheet('words-2.pdf', [
        { system: 'מי שתייה', m: 40, selector: 'W@#0088ff', size: 'Ø32' },
      ]),
    },
    args: [] as string[],
    outside: { 'קווים לבדיקה': 'ללא תווית קוטר' },
    lang: ['--lang', 'he'],
    bill: 'כתב כמויות',
    metre: "מ'",
    factor: 1,
    words: {
      floor: 'סה"כ קומה, כמות מאושרת (מ\')',
      set: 'סה"כ כל הקומות, כמות מאושרת (מ\')',
      outside: "מחוץ לכמות המאושרת ולכל סיכום (מ')",
      remark: /^מחוץ לכמות המאושרת: ללא תווית קוטר/,
      totals: /הבניין: 100 מ' .*30 מ' מחוץ/,
    },
  },
  {
    name: 'colours on no layer, in feet',
    id: 'feet',
    floors: {
      L1: sheet(
        'feet-1.pdf',
        [
          {
            system: 'Sprinkler main',
            m: 60,
            selector: '(no layer)@#cc0000',
            size: '2"',
          },
        ],
        [{ selector: '(no layer)@#00cc66', m: 30 }],
      ),
      L2: sheet('feet-2.pdf', [
        {
          system: 'Sprinkler main',
          m: 40,
          selector: '(no layer)@#cc0000',
          size: '2"',
        },
      ]),
    },
    args: ['--assign', '#00cc66=Sprinkler main'],
    // Named by the colour it was filed by: the system's other pipe stays.
    outside: { '#00cc66': 'drawn by another trade' },
    lang: ['--units', 'ft'],
    bill: 'Bill',
    metre: 'LF',
    factor: 1 / 0.3048,
    words: {
      floor: 'floor total, approved quantity, ft',
      set: 'all floors, approved quantity, ft',
      outside: 'outside the approved quantity, in no total, ft',
      remark: /^outside the approved quantity: drawn by another trade/,
      totals: /The building: 328\.1 ft of pipe in the bill, .*98\.4 ft outside/,
    },
  },
];

before(() => {
  dir = realpathSync(fixtureFolder());
  for (const c of CONVENTIONS)
    Object.values(c.floors).forEach((s, i) => {
      save(`${c.id}-${i + 1}.json`, s);
    });
});

for (const c of CONVENTIONS)
  describe(`bill --outside, ${c.name}`, () => {
    const floors = Object.keys(c.floors);
    const sheets = floors.map((f, i) => `${f}=${c.id}-${i + 1}.json`);
    const given = [
      ...Object.entries(c.outside).flatMap(([name, why]) => [
        '--outside',
        `${name}=${why}`,
      ]),
      ...c.args
        .slice(1)
        .flatMap((spec) => ['--confirm', spec.split('=')[1] as string]),
    ];
    const bill = (xlsx: string, ...args: string[]) =>
      ok('bill', ...sheets, ...c.args, ...c.lang, '--xlsx', xlsx, ...args);

    it('leaves the groups out of every total, and gives them a subtotal', async () => {
      const doc = await bill(`${c.id}.xlsx`, ...given);
      const set = c.factor === 1 ? doc.set_total_m : doc.set_total_ft;
      const out = c.factor === 1 ? doc.outside_total_m : doc.outside_total_ft;
      near(set, 100 * c.factor, 'set total');
      near(out, 30 * c.factor, 'outside');
      // The workbook's last row is the approved quantity, in words too.
      const rows = book(`${c.id}.xlsx`).sheets.get(c.bill) ?? [];
      const last = rows.at(-1) ?? [];
      assert.equal(last[2], c.words.set);
      near(last[5], 100 * c.factor, 'bottom total');
      assert.equal(rows.filter((r) => r[2] === c.words.floor).length, 2);
      const sub = rows.filter((r) => r[2] === c.words.outside);
      assert.equal(sub.length, 1);
      near(sub[0]?.[5], 30 * c.factor, 'subtotal');
      // Its rows stand together, after every floor's total, before it.
      const at = rows.indexOf(sub[0] as Cell[]);
      const marked = rows.filter(
        (r) => r[0] !== null && c.words.remark.test(String(r[12])),
      );
      assert.ok(marked.length >= 1);
      for (const r of marked) {
        const i = rows.indexOf(r);
        assert.ok(i < at);
        assert.ok(i > rows.findLastIndex((x) => x[2] === c.words.floor));
      }
      assert.equal(at, rows.length - 2);
    });

    it('its formulas give the same, priced and not', () => {
      const bill = worked(`${c.id}.xlsx`, 10)(c.bill);
      const row = (name: string) =>
        bill.filter((r) => r[2] === name) as Cell[][];
      near(row(c.words.set)[0]?.[5], 100 * c.factor, 'quantity');
      near(
        row(c.words.floor).reduce((t, r) => t + Number(r[5]), 0),
        100 * c.factor,
        'floors',
      );
      near(Number(row(c.words.set)[0]?.[9]) / 10, 100 * c.factor, 'price');
      near(row(c.words.outside)[0]?.[5], 30 * c.factor, 'outside');
      near(Number(row(c.words.outside)[0]?.[9]) / 10, 30 * c.factor, 'price');
    });

    it('answers the approved quantity, and names each group apart', async () => {
      const doc = await ok('bill', '--check', `${c.id}.xlsx`);
      assert.equal(doc.building_total_m, 100);
      assert.equal(doc.outside_total_m, 30);
      const answer = answerOf(`${c.id}.xlsx`);
      assert.equal(answer.set_total_m, 100);
      assert.equal(answer.building_total_m, 100);
      assert.equal(
        (answer.floors as Json[]).reduce((t, f) => t + Number(f.total_m), 0),
        100,
      );
      const outside = answer.outside as Json;
      assert.equal(outside.total_m, 30);
      assert.equal(outside.building_m, 30);
      const groups = outside.groups as Json[];
      assert.equal(groups.length, Object.keys(c.outside).length);
      assert.deepEqual(
        groups.map((g) => g.reason).sort(),
        Object.values(c.outside).sort(),
      );
      assert.equal(
        groups
          .flatMap((g) => g.floors as Json[])
          .reduce((t, f) => t + Number(f.m), 0),
        30,
      );
      const said = await bill(`${c.id}-b.xlsx`, ...given);
      const lines = rowsOf(said, 'answer');
      assert.match(
        String(lines.filter((l) => l.kind === 'total').at(-1)?.text),
        c.words.totals,
      );
      for (const why of Object.values(c.outside))
        assert.ok(
          lines.some((l) => l.kind === 'note' && String(l.text).includes(why)),
          why,
        );
      // The rows still reconcile with what the summaries measured.
      const checks = rowsOf(said, 'checks');
      assert.equal(
        checks.find((k) => k.check === 'bill total')?.result,
        'pass',
      );
    });

    it('without --outside writes them in the totals, under the plain labels', async () => {
      const doc = await bill(`${c.id}-plain.xlsx`);
      near(
        c.factor === 1 ? doc.set_total_m : doc.set_total_ft,
        130 * c.factor,
        'set total',
      );
      assert.equal(doc.outside_total_m, undefined);
      const rows = book(`${c.id}-plain.xlsx`).sheets.get(c.bill) ?? [];
      assert.ok(rows.every((r) => r[2] !== c.words.outside));
      assert.ok(rows.every((r) => r[2] !== c.words.set));
      assert.equal(answerOf(`${c.id}-plain.xlsx`).outside, undefined);
    });
  });

describe('bill --outside with storeys', () => {
  it('leaves the groups out of the building, and counts their storeys apart', async () => {
    const doc = await ok(
      'bill',
      '3-5=code-1.json',
      'Roof=code-2.json',
      '--assign',
      '#777777=Grid lines',
      '--confirm',
      'Grid lines',
      '--outside',
      'branches  TO check=to be verified',
      '--outside',
      'Grid lines=not pipe',
      '--xlsx',
      'storeys.xlsx',
    );
    // 60 m on each of 3 storeys and 40 m; outside, 14 m on each of 3 and 16 m.
    assert.equal(doc.building_total_m, 220);
    assert.equal(doc.outside_building_m, 58);
    const summary = worked('storeys.xlsx', 2)('Summary');
    const last = summary.at(-1) as Cell[];
    assert.equal(last[0], 'the building, approved quantity, m');
    near(last[3], 220);
    near(last[6], 440);
    const sub = summary.at(-2) as Cell[];
    assert.equal(sub[0], 'outside the approved quantity, in no total, m');
    near(sub[3], 58);
    near(sub[6], 116);
    const answer = answerOf('storeys.xlsx');
    assert.equal(answer.building_total_m, 220);
    assert.equal((answer.outside as Json).total_m, 30);
    assert.equal((answer.outside as Json).building_m, 58);
  });

  it('keeps a system apart from its own pipe outside, by the colour it is filed by', async () => {
    await ok(
      'bill',
      '3-5=feet-1.json',
      '--assign',
      '#00cc66=Sprinkler main',
      '--confirm',
      'Sprinkler main',
      '--outside',
      '#00CC66=another trade',
      '--xlsx',
      'storeys-colour.xlsx',
    );
    const summary = worked('storeys-colour.xlsx', 1)('Summary');
    near(summary.at(-1)?.[3], 180);
    near(summary.at(-2)?.[3], 90);
  });
});

describe('bill --outside where an overlap nets two sheets', () => {
  it('takes pipe counted once off the side it is on', async () => {
    const systems = (cw: number, x: number): SystemIn[] => [
      { system: 'CW', m: cw, selector: 'CW@#00aaff', size: 'Ø25' },
      { system: 'To check', m: x, selector: 'X@#aa5500', basis: 'flag' },
    ];
    save('o-a.json', sheet('o-a.pdf', systems(50, 20)));
    save('o-b.json', sheet('o-b.pdf', systems(30, 12)));
    const shared = (system: string, m: number) => ({
      sheet: 'o-b.pdf',
      system,
      length_m: m,
      shared_m: m,
    });
    save('o-ab.json', {
      general: { file: 'o-a.pdf', page: 1 },
      details: [
        {
          file: 'o-b.pdf',
          page: 1,
          placed: true,
          detail_m: 42,
          shared_m: 15,
          fit: { scale: 1, text: 'scale 1, made up; RMS 0.1 mm' },
        },
      ],
      settings: { near_mm: 2, gap_mm: 8, min_mm: 6, systems: 'layers' },
      totals: { general_m: 70, detail_m: 42, shared_m: 15 },
      systems: [],
      runs: [shared('CW', 10), shared('To check', 5)],
    });
    const doc = await ok(
      'bill',
      'B1=o-a.json',
      'B1=o-b.json',
      '--overlap',
      'o-ab.json',
      '--outside',
      'To check=no label',
      '--xlsx',
      'o.xlsx',
    );
    assert.equal(doc.set_total_m, 70);
    assert.equal(doc.outside_total_m, 27);
    const rows = worked('o.xlsx', 1)('Bill');
    near(rows.at(-1)?.[5], 70);
    near(rows.at(-2)?.[5], 27);
    near(rows.at(-2)?.[9], 27);
    const check = rowsOf(doc, 'checks').find((k) => k.check === 'bill total');
    assert.equal(check?.result, 'pass');
  });
});

describe('bill --rows with an outside column', () => {
  const csv = (name: string, text: string) =>
    writeFileSync(join(dir, name), text);

  it('keeps each such row out of the totals, its reason beside it', async () => {
    csv(
      'out.csv',
      'floor,description,size,unit,quantity,basis,outside\n' +
        'F1,Riser A,Ø50,m,9,vertical,\n' +
        'F1,Riser B,Ø50,m,7,vertical,height assumed\n' +
        'Yard,Trench,,m,21,,by others\n' +
        'F1,Valve,Ø50,each,3,,\n' +
        'F1,Old valve,Ø50,each,2,,existing\n',
    );
    const doc = await ok(
      'bill',
      'F1=code-1.json',
      '--in-total',
      'Branches to check',
      '--rows',
      'out.csv',
      '--xlsx',
      'rows.xlsx',
    );
    assert.equal(doc.set_total_m, 60 + 14 + 9);
    assert.equal(doc.outside_total_m, 28);
    const rows = worked('rows.xlsx', 1)('Bill');
    near(rows.at(-1)?.[5], 83);
    // Priced at 1 a unit: the approved rows with their valves, and the rest.
    near(rows.at(-1)?.[9], 86);
    near(rows.at(-2)?.[9], 30);
    const yard = rowsOf(doc, 'floors').find((f) => f.floor === 'Yard');
    assert.equal(yard?.length_m, 0);
    assert.equal(yard?.outside_m, 21);
    const items = records(book('rows.xlsx'), 'Bill').map((r) => r.item);
    const named = items.filter((i) => i !== null);
    assert.equal(new Set(named).size, named.length, named.join(' '));
  });

  it('refuses a yes or a no for the reason, and a gaps row with one', async () => {
    for (const mark of ['yes', 'x', 'TRUE', '1', 'לא']) {
      csv(
        'bad.csv',
        `floor,description,unit,quantity,basis,outside\nF1,Riser,m,9,vertical,${mark}\n`,
      );
      await refused(
        /^Row 2 of the --rows file has outside = .+: give the reason/,
        'bill',
        'F1=code-1.json',
        '--rows',
        'bad.csv',
        '--xlsx',
        'bad.xlsx',
      );
    }
    csv('gap.csv', 'to,floor,detail,outside\ngaps,F1,Ask,by others\n');
    await refused(
      /^Row 2 of the --rows file is a gaps row/,
      'bill',
      'F1=code-1.json',
      '--rows',
      'gap.csv',
      '--xlsx',
      'bad.xlsx',
    );
  });
});

describe('bill, a group whose own name says it is outside', () => {
  const NAMES = [
    'Unverified line',
    'Lines not yet verified',
    'Background (architecture)',
    'For reference only',
    'Outside the approved quantity',
    'קו לא מאומת',
    'קווי רקע',
    'מחוץ לכמות המאושרת',
    'Не подтверждено',
    'غير معتمد',
  ];

  for (const name of NAMES)
    it(`is refused until the caller says which it is: ${name}`, async () => {
      save(
        'named.json',
        sheet(
          'named.pdf',
          [
            { system: 'CW', m: 20, selector: 'CW@#00aaff' },
            { system: name, m: 5, selector: 'X@#aa5500', basis: 'flag' },
          ],
          [{ selector: 'Y@#aa5599', m: 4 }],
        ),
      );
      const args = ['bill', 'F1=named.json', '--force', '--xlsx', 'named.xlsx'];
      const r = await run(...args);
      assert.equal(r.code, 2, r.stdout);
      const message = String(body(r.stdout).message);
      assert.ok(message.includes(name) && message.includes('5 m'), message);
      assert.match(message, /--outside .*--in-total /);
      assert.equal(existsSync(join(dir, 'named.xlsx')), false);
      const out = await ok(...args, '--outside', `${name}=no size`);
      assert.equal(out.set_total_m, 20);
      assert.equal(out.outside_total_m, 5);
      const all = await ok(...args, '--in-total', name);
      assert.equal(all.set_total_m, 25);
      assert.equal(all.outside_total_m, undefined);
      rmSync(join(dir, 'named.xlsx'));
      // The same name given to a colour with --assign, or on a --rows row.
      const other = [
        'bill',
        'F1=code-1.json',
        '--xlsx',
        'named-2.xlsx',
        '--force',
      ];
      writeFileSync(
        join(dir, 'named.csv'),
        `floor,description,unit,quantity\nYard,${name},m,5\n`,
      );
      await refused(/--outside .*--in-total /, ...other, '--rows', 'named.csv');
      await refused(
        /--outside .*--in-total /,
        'bill',
        'F1=code-2.json',
        '--assign',
        `#777777=${name}`,
        '--xlsx',
        'named-2.xlsx',
      );
    });

  it('takes a legend caption as the sheet writes it', async () => {
    for (const basis of ['legend', 'legend-from'] as const) {
      save(
        'legend.json',
        sheet('legend.pdf', [
          { system: 'Background heating', m: 20, selector: 'H@#aa0000', basis },
        ]),
      );
      const doc = await ok(
        'bill',
        'F1=legend.json',
        '--xlsx',
        'legend.xlsx',
        '--force',
      );
      assert.equal(doc.set_total_m, 20);
    }
  });

  it('reads the words, not parts of others', () => {
    for (const name of NAMES) assert.equal(saysOutside(name), true, name);
    for (const name of [
      'Cold water',
      'Outside drain',
      'Verified main',
      'Approved pipe',
      'Reference line 3',
      'Roof outlet, not insulated',
      'מי גשם חיצוני',
      'צינור מאושר',
      'ניקוז מרקע',
      'Фонтан',
      'ХВС',
      'مياه باردة',
    ])
      assert.equal(saysOutside(name), false, name);
  });
});

describe('bill --outside, what it refuses', () => {
  const args = ['bill', 'F2=code-2.json', '--xlsx', 'no.xlsx'];
  it('a name that no row of the bill has, and a colour already in no total', async () => {
    await refused(
      /^--outside 'Gas' names no group of the bill\. The groups are: SW, Branches to check\./,
      ...args,
      '--outside',
      'Gas=by others',
    );
    await refused(
      /#777777.* is unassigned, so it is in no total already/,
      ...args,
      '--outside',
      '#777777=not pipe',
    );
    await refused(
      /^--in-total 'Gas' names no group of the bill/,
      ...args,
      '--in-total',
      'Gas',
    );
    assert.equal(existsSync(join(dir, 'no.xlsx')), false);
  });
  it('a group with no reason, named twice, or named both ways', async () => {
    for (const v of ['SW', 'SW=', '=why'])
      await refused(
        /^--outside takes a group and the reason/,
        ...args,
        '--outside',
        v,
      );
    await refused(
      /^--outside names 'sw' twice/,
      ...args,
      '--outside',
      'SW=a reason',
      '--outside',
      'sw=another',
    );
    await refused(
      /'SW' is given to both --outside and --in-total/,
      ...args,
      '--outside',
      'SW=a reason',
      '--in-total',
      'SW',
    );
  });
  it('reads a name that holds an equals sign', async () => {
    save(
      'eq.json',
      sheet('eq.pdf', [
        { system: 'PN=16 main', m: 9, selector: 'A@#112233', basis: 'flag' },
        { system: 'PN=16', m: 4, selector: 'B@#112244', basis: 'flag' },
      ]),
    );
    const doc = await ok(
      'bill',
      'F1=eq.json',
      '--outside',
      'PN=16=a = b',
      '--xlsx',
      'eq.xlsx',
    );
    assert.equal(doc.set_total_m, 9);
    assert.equal(
      ((answerOf('eq.xlsx').outside as Json).groups as Json[])[0]?.reason,
      'a = b',
    );
  });
});
