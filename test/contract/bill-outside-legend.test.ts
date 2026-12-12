// `bill --outside` is for unverified or background lines. A system the
// sheet's legend names is neither, so naming one is refused: by its own name,
// by the name a --system or an --assign gave the legend's line, or by the
// colour that files it. The caller's own lines are still taken.
// Conventions: code captions on layers; word captions in Hebrew; colours on no
// layer, in feet; a legend on another sheet; and whole made-up plots through
// `summary`. Every name, colour and figure here is invented.

import assert from 'node:assert/strict';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { legendTakes } from '../../src/commands/outside.ts';
import {
  COLOURED,
  colourKey,
  colourPlan,
  layeredKey,
  layeredPlan,
} from '../fixtures/named-systems.ts';
import { PLUMBING, plumbingSheet } from '../fixtures/summary.ts';
import { body, fixtureFolder, type Ran, runBinary } from '../helpers.ts';

type Json = Record<string, unknown>;
let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  return body(r.stdout);
};
const refused = async (...args: string[]): Promise<string> => {
  const r = await run(...args);
  assert.equal(r.code, 2, `${args.join(' ')}: ${r.stdout}`);
  assert.equal(existsSync(join(dir, 'no.xlsx')), false);
  const message = String(body(r.stdout).message);
  assert.ok(
    message.includes(
      "Use --bill-scope '<scope>' --outside-legend '<system>=<other scope>|legend: <caption>' only if the drawing shows that the system belongs to another trade or scope.",
    ),
    message,
  );
  return message;
};
const save = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));

interface SystemIn {
  system: string;
  m: number;
  selector: string;
  basis?: 'flag' | 'legend' | 'legend-from';
}
/** A made-up summary: its systems, its legend's rows and the colours in none. */
const sheet = (
  file: string,
  systems: SystemIn[],
  more: {
    legend?: Array<{ text: string; layer: string; color: string }>;
    unassigned?: Array<{ selector: string; m: number }>;
    leftOut?: Array<{ text: string; selector: string; length_m: number }>;
  } = {},
): Json => {
  const sum = (l: Array<{ m: number }>) => l.reduce((t, x) => t + x.m, 0);
  return {
    file,
    page: 1,
    scale: { ratio: 50, pt_per_m: 56.7, basis: 'bar', text: '1:50, made up' },
    legend: more.legend ?? [],
    totals: {
      assigned: sum(systems),
      unassigned: sum(more.unassigned ?? []),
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
      size: 'unsized',
      length_m: s.m,
      labelled_m: 0,
      width_m: 0,
      runs: 2,
    })),
    runs: [],
    unassigned: (more.unassigned ?? []).map((u) => ({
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
    ...(more.leftOut ? { legend_left_out: more.leftOut } : {}),
  };
};

/** Each with 60 m of a large legend system, 3 m of a small one, 9 m of neither. */
const CONVENTIONS = [
  {
    name: 'code captions on layers, English',
    id: 'code',
    main: 'SW',
    small: 'FD',
    smallLine: { layer: 'P-FD', color: '#22aa44' },
    own: 'Branches to check',
    lang: [] as string[],
  },
  {
    name: 'word captions, Hebrew',
    id: 'words',
    main: 'מי שתייה',
    small: 'ניקוז',
    smallLine: { layer: 'AC', color: '#aa22ff' },
    own: 'קווים לבדיקה',
    lang: ['--lang', 'he'],
  },
  {
    name: 'colours on no layer, in feet',
    id: 'feet',
    main: 'Sprinkler main',
    small: 'Test and drain',
    smallLine: { layer: '(no layer)', color: '#0066cc' },
    own: 'Lines of another trade',
    lang: ['--units', 'ft'],
  },
];

const RULE = /--outside is only for unverified or background lines/;

before(() => {
  dir = realpathSync(fixtureFolder());
  writeFileSync(join(dir, 'plumbing.pdf'), plumbingSheet());
  writeFileSync(join(dir, 'cplan.pdf'), colourPlan());
  writeFileSync(join(dir, 'ckey.pdf'), colourKey());
  writeFileSync(join(dir, 'plan.pdf'), layeredPlan());
  writeFileSync(join(dir, 'key.pdf'), layeredKey());
  for (const c of CONVENTIONS) {
    const line = `${c.smallLine.layer}@${c.smallLine.color}`;
    const legend = [{ text: c.small, ...c.smallLine }];
    const main = { system: c.main, m: 60, selector: 'MAIN@#112233' };
    const own = {
      system: c.own,
      m: 9,
      selector: 'X@#ff00aa',
      basis: 'flag' as const,
    };
    save(
      `${c.id}.json`,
      sheet(
        `${c.id}.pdf`,
        [main, { system: c.small, m: 3, selector: line }, own],
        { legend, unassigned: [{ selector: 'Y@#777777', m: 4 }] },
      ),
    );
    // The same sheet with the legend's line under a name of the caller's,
    // and with that line in no system.
    save(
      `${c.id}-flag.json`,
      sheet(
        `${c.id}.pdf`,
        [main, { system: c.own, m: 3, selector: line, basis: 'flag' }],
        { legend },
      ),
    );
    save(
      `${c.id}-left.json`,
      sheet(`${c.id}.pdf`, [main], {
        legend,
        unassigned: [{ selector: line, m: 3 }],
      }),
    );
    // And with a --legend box that cut the row off.
    save(
      `${c.id}-cut.json`,
      sheet(`${c.id}.pdf`, [main], {
        unassigned: [{ selector: line, m: 3 }],
        leftOut: [{ text: c.small, selector: line, length_m: 3 }],
      }),
    );
  }
});

for (const c of CONVENTIONS)
  describe(`bill --outside of a legend system, ${c.name}`, () => {
    const bill = (file: string, ...args: string[]) => [
      'bill',
      `F1=${file}.json`,
      ...c.lang,
      '--xlsx',
      'no.xlsx',
      ...args,
    ];

    it('is refused, naming the system, however small and however written', async () => {
      for (const name of [c.small, ` ${c.small.toUpperCase()} `, c.main]) {
        const said = await refused(
          ...bill(c.id, '--outside', `${name}=few metres, no size label`),
        );
        assert.match(said, RULE);
        assert.ok(said.includes(`'${name.trim()}'`), said);
        assert.match(said, /the legend names/);
        assert.match(said, /Leave the flag out/);
      }
    });

    it('names each one, and not the lines that may be outside', async () => {
      const said = await refused(
        ...bill(
          c.id,
          '--outside',
          `${c.own}=no label`,
          '--outside',
          `${c.small}=small`,
          '--outside',
          `${c.main}=large`,
        ),
      );
      assert.ok(said.includes(`'${c.small}'`) && said.includes(`'${c.main}'`));
      assert.ok(!said.includes(c.own), said);
    });

    it("takes the caller's own line and a colour no legend row draws", async () => {
      const doc = await ok(
        'bill',
        `F1=${c.id}.json`,
        '--assign',
        `#777777=${c.small}`,
        '--confirm',
        c.small,
        '--outside',
        `${c.own}=no label`,
        '--outside',
        '#777777=background',
        '--xlsx',
        `${c.id}.xlsx`,
      );
      assert.equal(doc.set_total_m, 63);
      assert.equal(doc.outside_total_m, 13);
    });

    it("is refused under a name --system gave the legend's line", async () => {
      const said = await refused(
        ...bill(`${c.id}-flag`, '--outside', `${c.own}=no label`),
      );
      assert.match(said, RULE);
      assert.ok(said.includes(`'${c.own}'`) && said.includes(c.small), said);
    });

    it("is refused for the legend's colour filed by the legend or by --assign", async () => {
      const key = `${c.smallLine.layer}@${c.smallLine.color}`;
      // The bill files it under the legend's row by itself.
      for (const name of [c.small, key]) {
        const said = await refused(
          ...bill(`${c.id}-left`, '--outside', `${name}=no label`),
        );
        assert.match(said, RULE);
      }
      for (const name of [c.own, c.smallLine.color]) {
        const args = [
          '--assign',
          `${c.smallLine.color}=${c.own}`,
          '--outside',
          `${name}=no label`,
        ];
        const said = await refused(...bill(`${c.id}-left`, ...args));
        assert.match(said, RULE);
        assert.ok(said.includes(c.small), said);
        const cut = await runBinary(bill(`${c.id}-cut`, ...args), dir);
        assert.equal(cut.code, 2, cut.stdout);
        assert.match(String(body(cut.stdout).message), /legend rows left out/);
      }
    });

    it('is refused where another floor names it by --system', async () => {
      save(
        `${c.id}-2.json`,
        sheet(`${c.id}-2.pdf`, [
          { system: c.small, m: 5, selector: 'Z@#abcdef', basis: 'flag' },
        ]),
      );
      const said = await refused(
        ...bill(
          c.id,
          `F2=${c.id}-2.json`,
          '--outside',
          `${c.small}=no legend on F2`,
        ),
      );
      assert.match(said, RULE);
    });
  });

describe('bill --outside of a legend system, other ways to name it', () => {
  it('sends a name that says it is outside to --in-total', async () => {
    save(
      'said.json',
      sheet(
        'said.pdf',
        [
          {
            system: 'Unverified line',
            m: 3,
            selector: 'P-FD@#22aa44',
            basis: 'flag',
          },
        ],
        { legend: [{ text: 'FD', layer: 'P-FD', color: '#22aa44' }] },
      ),
    );
    const args = ['bill', 'F1=said.json', '--xlsx'];
    const said = await refused(
      ...args,
      'no.xlsx',
      '--outside',
      'Unverified line=no label',
    );
    assert.match(said, /--in-total 'Unverified line'/);
    assert.doesNotMatch(said, /Leave the flag out/);
    const doc = await ok(...args, 'said.xlsx', '--in-total', 'Unverified line');
    assert.equal(doc.set_total_m, 3);
  });

  it('leaves a --rows row its own reason, and refuses the flag on its name', async () => {
    writeFileSync(
      join(dir, 'risers.csv'),
      'floor,description,unit,quantity,basis,outside\nF1,FD,m,7,vertical,height assumed\n',
    );
    const args = ['bill', 'F1=code.json', '--rows', 'risers.csv', '--xlsx'];
    const doc = await ok(...args, 'risers.xlsx');
    assert.equal(doc.set_total_m, 72);
    assert.equal(doc.outside_total_m, 7);
    assert.match(
      await refused(...args, 'no.xlsx', '--outside', 'FD=height assumed'),
      RULE,
    );
  });

  it('tells the rule in --help', async () => {
    const r = await run('bill', '--help');
    assert.equal(r.code, 0);
    assert.match(
      r.stdout.replace(/\s+/g, ' '),
      /--outside .*unverified or background lines only.*legend/i,
    );
  });
});

describe('bill --outside over made-up plots', () => {
  const cold = `(no layer)@${PLUMBING.colours.cold}`;
  it('refuses a system the plot legend names, and the same line renamed', async () => {
    await ok('summary', 'plumbing.pdf', '--save', 'p.json');
    const args = ['bill', '--xlsx', 'no.xlsx'];
    const own = await refused(
      ...args,
      'F1=p.json',
      '--outside',
      'Hot water=no size',
    );
    assert.match(own, RULE);
    for (const selector of [cold, '(no layer)', `${cold} w1.20 solid`]) {
      await ok(
        'summary',
        'plumbing.pdf',
        '--system',
        `To check=${selector}`,
        '--save',
        'q.json',
        '--force',
      );
      const said = await refused(
        ...args,
        'F1=q.json',
        '--outside',
        'To check=no size',
      );
      assert.match(said, /'To check'.*Cold water/, selector);
    }
  });

  it('refuses a system a legend on another sheet names, and takes others', async () => {
    await ok(
      'summary',
      'plan.pdf',
      '--legend-from',
      'key.pdf',
      '--system',
      'Walls to check=A-WALL',
      '--save',
      'k.json',
    );
    const args = ['bill', 'F1=k.json', '--xlsx'];
    const said = await refused(
      ...args,
      'no.xlsx',
      '--outside',
      'DRAIN PIPING BELOW SLAB=no size',
    );
    assert.match(said, RULE);
    const doc = await ok(
      ...args,
      'k.xlsx',
      '--outside',
      'Walls to check=background',
    );
    assert.equal(doc.set_total_m, 20);
    // The row of that legend left to a --system is still the legend's.
    await ok(
      'summary',
      'cplan.pdf',
      '--legend-from',
      'ckey.pdf',
      '--system',
      `To check=(no layer)@${COLOURED.colours.cold}`,
      '--save',
      'c.json',
    );
    assert.match(
      await refused(
        'bill',
        'F1=c.json',
        '--xlsx',
        'no.xlsx',
        '--outside',
        'To check=no size',
      ),
      RULE,
    );
  });
});

describe("a selector that takes a legend row's line", () => {
  const legend = (...l: Array<[string, string, string]>) =>
    l.map(([text, layer, color]) => ({ text, layer, color }));
  const doc = (selectors: string[], rows: ReturnType<typeof legend>): Json => ({
    legend: rows,
    systems: selectors.map((selector, i) => ({ system: `S${i}`, selector })),
  });
  const SW = legend(['SW', 'P-SW', '#ff8800']);

  it('reads layers, colours, styles and joined layers', () => {
    for (const s of [
      'P-SW',
      'p-sw@#FF8800',
      'P-SW@ff8800',
      'X@#000000+P-SW',
      'P-SW@#ff8800 w0.70 solid',
      'P-SW dash6-3',
    ])
      assert.equal(legendTakes(doc([s], SW), s), 'SW', s);
    for (const s of [
      'P-SW@#00ff00',
      'P-SW-OLD',
      'P-SW OLD@#ff8800',
      'X@#ff8800',
      '(no layer)@#ff8800',
    ])
      assert.equal(legendTakes(doc([s], SW), s), null, s);
    // A line of a legend on another sheet is saved with its style.
    const from = (selector: string): Json => ({
      named_systems: {
        legend_from: {
          matched: [
            { system: 'DRAIN', selector: 'P-D dash6-3', left_to_flag: true },
          ],
        },
      },
      systems: [{ system: 'S', selector }],
    });
    for (const s of ['P-D', 'P-D@#101010', 'P-D dashed', 'P-D dash6-3'])
      assert.equal(legendTakes(from(s), s), 'DRAIN', s);
    for (const s of ['P-D solid', 'P-D dash2-2'])
      assert.equal(legendTakes(from(s), s), null, s);
    const plus = legend(['SW', 'P+SW', '#ff8800']);
    assert.equal(legendTakes(doc(['P+SW'], plus), 'P+SW'), 'SW');
  });

  it('leaves a style open where more styles share the line than rows do', () => {
    // One legend row, two styles of its layer and colour: which of them the
    // legend names cannot be told.
    const two = ['P-SW solid', 'P-SW dash6-3'];
    for (const s of two) assert.equal(legendTakes(doc(two, SW), s), null, s);
    // Two rows and two styles: the legend names both.
    const both = legend(['SW', 'P-SW', '#ff8800'], ['SV', 'P-SW', '#ff8800']);
    for (const s of two)
      assert.equal(legendTakes(doc(two, both), s), 'SW / SV', s);
  });
});
