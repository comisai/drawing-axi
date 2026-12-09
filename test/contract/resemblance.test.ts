// Resemblance as data: for a colour the legend leaves out, `layers --by
// fill` and `summary` name the one legend system whose swatch lies within
// --resemble-within (default 30) of it, as `resembles`, and `-` where none
// does or two or more do; the `resemblance` line says why. They are printed
// when --resemble-within is given, so that output read without it is as it
// was; --save always keeps them, last in each row that any swatch lies near. Two conventions, code captions
// in Latin font text and word captions in Hebrew stroke-font text, pipes as
// lines and as filled bands, and a sheet with no legend. Every colour,
// caption and figure here is invented.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { RESEMBLE_WITHIN, resemblance } from '../../src/commands/common.ts';
import {
  RESEMBLE,
  RESEMBLE_LEGEND,
  resemblanceSheet,
} from '../fixtures/resemblance.ts';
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
  assert.equal(r.stderr, '', args.join(' '));
  return body(r.stdout);
};
type Json = Record<string, unknown>;
const saved = (file: string): Json =>
  JSON.parse(readFileSync(join(dir, file), 'utf8'));

const CONVENTIONS = ['code', 'words'] as const;
/** The name each convention's summary gives the legend's systems. */
const nameOf = (convention: (typeof CONVENTIONS)[number], i: number): string =>
  convention === 'code'
    ? `${RESEMBLE_LEGEND.code.names[i]} - ${RESEMBLE_LEGEND.code.captions[i]}`
    : (RESEMBLE_LEGEND.words.names[i] as string);

before(() => {
  dir = realpathSync(fixtureFolder());
  for (const c of CONVENTIONS) {
    writeFileSync(join(dir, `${c}-lines.pdf`), resemblanceSheet(c));
    writeFileSync(
      join(dir, `${c}-bands.pdf`),
      resemblanceSheet(c, { bands: true }),
    );
    writeFileSync(
      join(dir, `${c}-bare.pdf`),
      resemblanceSheet(c, { legend: false }),
    );
  }
});

describe('the legend system a colour resembles', () => {
  it('is the one system within the distance, or none', () => {
    const names = new Map(
      RESEMBLE_LEGEND.colours.map((c, i) => [c, nameOf('code', i)] as const),
    );
    const hex = (c: string) => Number.parseInt(c.slice(1), 16);
    const shade = resemblance(hex(RESEMBLE.shade.color), names, 30);
    assert.equal(shade.system, nameOf('code', 1));
    assert.deepEqual(
      shade.near.map((n) => n.system),
      [nameOf('code', 1)],
    );
    const between = resemblance(hex(RESEMBLE.between.color), names, 30);
    assert.equal(between.system, null);
    assert.deepEqual(
      between.near.map((n) => n.system),
      [nameOf('code', 3), nameOf('code', 0)],
    );
    assert.equal(resemblance(hex(RESEMBLE.far.color), names, 30).system, null);
    assert.deepEqual(resemblance(hex(RESEMBLE.far.color), names, 30).near, []);
    // A tighter distance takes the nearer of the two; a wider one more.
    assert.equal(
      resemblance(hex(RESEMBLE.between.color), names, 12).system,
      nameOf('code', 3),
    );
    assert.equal(
      resemblance(hex(RESEMBLE.shade.color), names, 12).system,
      null,
    );
    assert.equal(
      resemblance(hex(RESEMBLE.far.color), names, 70).system,
      nameOf('code', 1),
    );
    // Off, no legend, or a grey: none.
    assert.equal(resemblance(hex(RESEMBLE.shade.color), names, 0).system, null);
    assert.equal(
      resemblance(hex(RESEMBLE.shade.color), new Map(), 30).system,
      null,
    );
    assert.equal(
      resemblance(0x808080, new Map([[0x707070, 'G']]), 30).system,
      null,
    );
    // Two swatches of one system are one system.
    const two = new Map([
      [0xd91a1a, 'HW'],
      [0xe62e2e, 'HW'],
    ]);
    assert.equal(resemblance(hex(RESEMBLE.shade.color), two, 30).system, 'HW');
    assert.equal(RESEMBLE_WITHIN, 30);
  });
});

for (const convention of CONVENTIONS)
  describe(`resemblance, ${convention} captions`, () => {
    const shadeOf = nameOf(convention, 1);

    it('summary names the one system a colour resembles, and - for the others, when --resemble-within is given', async () => {
      const doc = await ok(
        'summary',
        `${convention}-lines.pdf`,
        '--resemble-within',
        '30',
        '--save',
        `${convention}-lines.json`,
      );
      const rows = rowsOf(doc, 'unassigned');
      const resembles = Object.fromEntries(
        rows.map((r) => [
          /#[0-9a-f]{6}/.exec(String(r.selector))?.[0],
          r.resembles,
        ]),
      );
      assert.deepEqual(resembles, {
        [RESEMBLE.shade.color]: shadeOf,
        [RESEMBLE.between.color]: '-',
        [RESEMBLE.far.color]: '-',
      });
      const line = String(doc.resemblance);
      assert.match(
        line,
        /^resembles: the one legend system whose swatch lies within 30 of the colour/,
      );
      assert.match(line, /--resemble-within/);
      assert.ok(
        line.includes(
          `so ask the owner: ${RESEMBLE.between.color} (${nameOf(convention, 3)} 11.7, ${nameOf(convention, 0)} 13.1)`,
        ),
        line,
      );
      assert.match(line, /bill --assign files it as filed by resemblance\.$/);
      // Each colour is still unassigned, in no system or total.
      assert.equal(rowsOf(doc, 'systems').length, 4);
      // The saved copy keeps every system within the distance apart from
      // the rows, under resembles, and the line, both last in the file; the
      // rows are as they were.
      const copy = saved(`${convention}-lines.json`);
      assert.equal(copy.resemblance, doc.resemblance);
      assert.deepEqual(Object.keys(copy).slice(-3), [
        'resembles',
        'resemblance',
        'sealed',
      ]);
      for (const u of copy.unassigned as Json[]) {
        assert.equal(u.resembles, undefined);
        assert.equal(u.resemblance, undefined);
      }
      const like = copy.resembles as Json[];
      const between = like.find((r) =>
        String(r.selector).endsWith(RESEMBLE.between.color),
      );
      assert.deepEqual(between, {
        selector: between?.selector,
        resembles: '-',
        within: 30,
        near: [
          { system: nameOf(convention, 3), distance: 11.7 },
          { system: nameOf(convention, 0), distance: 13.1 },
        ],
      });
      // A colour no swatch lies near is not listed.
      assert.equal(like.length, 2);
      assert.ok(
        !like.some((r) => String(r.selector).endsWith(RESEMBLE.far.color)),
      );
    });

    it('without --resemble-within, summary and layers print as before and save it all the same', async () => {
      for (const extra of [[], ['--full']]) {
        const doc = await ok(
          'summary',
          `${convention}-lines.pdf`,
          ...extra,
          '--save',
          `${convention}-lines-plain.json`,
        );
        assert.equal(doc.resemblance, undefined);
        assert.equal(rowsOf(doc, 'unassigned').length, 3);
        for (const r of rowsOf(doc, 'unassigned'))
          assert.equal(r.resembles, undefined);
        const fill = await ok(
          'layers',
          `${convention}-bands.pdf`,
          '--by',
          'fill',
          ...extra,
        );
        assert.equal(fill.resemblance, undefined);
        for (const r of rowsOf(fill, 'not_in_legend'))
          assert.equal(r.resembles, undefined);
      }
      const copy = saved(`${convention}-lines-plain.json`);
      assert.match(String(copy.resemblance), /^resembles: /);
      const shade = (copy.resembles as Json[]).find((u) =>
        String(u.selector).endsWith(RESEMBLE.shade.color),
      );
      assert.equal(shade?.resembles, shadeOf);
    });

    it('layers --by fill gives resembles beside nearest', async () => {
      const doc = await ok(
        'layers',
        `${convention}-bands.pdf`,
        '--by',
        'fill',
        '--resemble-within',
        '30',
        '--save',
        `${convention}-fill.json`,
      );
      const rows = rowsOf(doc, 'not_in_legend');
      assert.deepEqual(
        rows.map((r) => [r.color, r.nearest, r.resembles]),
        [
          [RESEMBLE.shade.color, shadeOf, shadeOf],
          [
            RESEMBLE.between.color,
            `${nameOf(convention, 3)} or ${nameOf(convention, 0)}`,
            '-',
          ],
          // Nearest still names the nearest swatch, however far.
          [RESEMBLE.far.color, shadeOf, '-'],
        ],
      );
      assert.match(
        String(doc.resemblance),
        /1 colour resembles one system; 1 lies within 30 of two or more/,
      );
      const copy = saved(`${convention}-fill.json`);
      assert.equal(copy.resemblance, doc.resemblance);
      assert.deepEqual(Object.keys(copy).slice(-2), [
        'resembles',
        'resemblance',
      ]);
      for (const r of copy.not_in_legend as Json[])
        assert.equal(r.resembles, undefined);
      const like = copy.resembles as Json[];
      assert.deepEqual(
        like.find((r) => r.color === RESEMBLE.shade.color),
        {
          color: RESEMBLE.shade.color,
          resembles: shadeOf,
          within: 30,
          near: [{ system: shadeOf, distance: 13.7 }],
        },
      );
      assert.deepEqual(
        like.map((r) => r.color),
        [RESEMBLE.shade.color, RESEMBLE.between.color],
      );
    });

    it('--resemble-within sets the distance, and 0 turns it off', async () => {
      const tight = await ok(
        'summary',
        `${convention}-lines.pdf`,
        '--resemble-within',
        '12',
      );
      const of = (doc: Json, color: string) =>
        rowsOf(doc, 'unassigned').find((r) =>
          String(r.selector).endsWith(color),
        )?.resembles;
      assert.equal(of(tight, RESEMBLE.between.color), nameOf(convention, 3));
      assert.equal(of(tight, RESEMBLE.shade.color), '-');
      assert.match(String(tight.resemblance), /within 12 of the colour/);
      const fill = await ok(
        'layers',
        `${convention}-bands.pdf`,
        '--by',
        'fill',
        '--resemble-within',
        '12',
      );
      assert.equal(
        rowsOf(fill, 'not_in_legend').find(
          (r) => r.color === RESEMBLE.between.color,
        )?.resembles,
        nameOf(convention, 3),
      );
      for (const [key, args] of [
        ['unassigned', ['summary', `${convention}-lines.pdf`]],
        [
          'not_in_legend',
          ['layers', `${convention}-bands.pdf`, '--by', 'fill'],
        ],
      ] as const) {
        const off = await ok(...args, '--resemble-within', '0');
        assert.equal(off.resemblance, undefined);
        assert.equal(rowsOf(off, key).length, 3);
        for (const r of rowsOf(off, key)) assert.equal(r.resembles, undefined);
      }
    });

    it('a sheet with no legend resembles nothing, and says so when asked', async () => {
      const plain = await ok('summary', `${convention}-bare.pdf`);
      assert.equal(plain.resemblance, undefined);
      for (const r of rowsOf(plain, 'unassigned'))
        assert.equal(r.resembles, undefined);
      const asked = await ok(
        'summary',
        `${convention}-bare.pdf`,
        '--resemble-within',
        '30',
      );
      assert.equal(
        asked.resemblance,
        'resembles: no legend colour was read on this sheet, so no colour resembles one. Read the legend first (legend --region <box>, or --legend <box>), or name the systems with --system.',
      );
      for (const r of rowsOf(asked, 'unassigned'))
        assert.equal(r.resembles, undefined);
    });
  });

describe('--resemble-within', () => {
  it('takes a distance from 0 to 360', async () => {
    for (const bad of ['x', '-1', '400', '1e3'])
      for (const args of [
        ['summary', 'code-lines.pdf'],
        ['layers', 'code-bands.pdf', '--by', 'fill'],
      ]) {
        const r = await run(...args, '--resemble-within', bad);
        assert.equal(r.code, 2, `${bad}: ${r.stdout}`);
        assert.match(
          String(body(r.stdout).message),
          /^--resemble-within takes a colour distance from 0 to 360/,
        );
      }
  });
});
