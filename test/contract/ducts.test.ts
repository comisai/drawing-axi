// The metres of a rectangular duct by size, from the sheet to the workbook:
// on made-up plans of two offices (test/fixtures/ducts.ts), in each way the
// size is written, and on sheets where a size must not be given.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  betweenSheet,
  changeSheet,
  ductPlan,
  ductPlanWithLegend,
  LAYERED,
  leaderSheet,
  lookalikeSheet,
  notedSheet,
  PLAN,
} from '../fixtures/ducts.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

const WAYS = {
  joined: (w: number, h: number) => `${w}x${h}`,
  spaced: (w: number, h: number) => `${w} x ${h}`,
  capital: (w: number, h: number) => `${w}X${h}`,
  sign: (w: number, h: number) => `${w}\u00d7${h}`,
};

let dir: string;
const run = (...args: string[]) => runBinary(args, dir);
const write = (name: string, pdf: Buffer) =>
  writeFileSync(join(dir, name), pdf);

/** The metres of one group by size, as `measure --save` keeps them. */
const metres = (rows: Array<Record<string, unknown>>, group: string) =>
  Object.fromEntries(
    rows
      .filter((r) => r.group === group)
      .map((r) => [r.size, Math.round(Number(r.length_m) * 100) / 100]),
  );
let saves = 0;
const measured = async (file: string, ...args: string[]) => {
  const save = `m${++saves}.json`;
  const r = await run('measure', file, ...args, '--save', save);
  assert.equal(r.code, 0, r.stdout);
  const doc = JSON.parse(readFileSync(join(dir, save), 'utf8'));
  return { doc, text: r.stdout, of: (g: string) => metres(doc.sizes, g) };
};

before(() => {
  dir = tempDir();
  for (const [name, way] of Object.entries(WAYS)) {
    write(`${name}.pdf`, ductPlan({ ...LAYERED, write: way }));
    write(`${name}-legend.pdf`, ductPlanWithLegend(way));
  }
  write('far.pdf', ductPlan({ ...LAYERED, clear: 2.3 }));
  write('plain.pdf', ductPlan({ ...LAYERED, supply: 'H-S', extract: 'H-E' }));
  write('change-one.pdf', changeSheet([11]));
  write('change-two.pdf', changeSheet([8, 12]));
  write('change-none.pdf', changeSheet([]));
  write('between.pdf', betweenSheet());
  write('leader.pdf', leaderSheet());
  write('look.pdf', lookalikeSheet());
  const colours = { ...LAYERED, supply: null, extract: null };
  write('colours.pdf', ductPlan(colours));
  write('coded.pdf', ductPlan({ ...colours, round: 'EA-Ø400' }));
});

const DUCTS = ['--group', 'Supply=H-DUCT-SUP', '--group', 'Extract=H-DUCT-EXT'];

describe('measure on a ventilation plan', () => {
  for (const name of Object.keys(WAYS))
    it(`gives the metres by size (${name})`, async () => {
      const m = await measured(`${name}.pdf`, ...DUCTS);
      assert.deepEqual(m.of('Supply'), PLAN.supply);
      assert.deepEqual(m.of('Extract'), PLAN.extract);
    });

  it('reads a size that stands off by less than its own height', async () => {
    const m = await measured('far.pdf', ...DUCTS);
    assert.deepEqual(m.of('Supply'), PLAN.supply);
    assert.deepEqual(m.of('Extract'), PLAN.extract);
    // A reach that is given is the reach, for a duct too.
    const near = await measured('far.pdf', ...DUCTS, '--reach', '0.5');
    assert.deepEqual(near.of('Supply'), { unsized: PLAN.supply_m });
  });

  it('passes no size from a main to its branch with --plain either', async () => {
    const m = await measured('joined.pdf', ...DUCTS, '--plain');
    assert.deepEqual(m.of('Supply'), PLAN.supply);
    assert.deepEqual(m.of('Extract'), PLAN.extract);
  });

  it('takes a group for a duct by its name where the layer says nothing', async () => {
    const as = (name: string) =>
      measured('plain.pdf', '--group', `${name}=H-S`);
    assert.deepEqual((await as('Supply duct')).of('Supply duct'), PLAN.supply);
    const bare = await as('SUP');
    assert.deepEqual(bare.of('SUP'), { unsized: PLAN.supply_m });
    // It says what would settle it, and no more.
    assert.match(
      bare.text,
      /4 labels along SUP write a width by a height, such as 800x400/,
    );
    assert.match(bare.text, /--group '?SUP duct=/);
  });

  it('follows a leader line from the size to its duct', async () => {
    const m = await measured('leader.pdf', '--group', 'Supply=H-DUCT-SUP');
    assert.deepEqual(m.of('Supply'), { '450x250': 12 });
  });
});

describe('a size that is not certain', () => {
  const one = (file: string) => measured(file, '--group', 'Supply=H-DUCT-SUP');

  it('is given on each side of the one place the duct is drawn to change', async () => {
    assert.deepEqual((await one('change-one.pdf')).of('Supply'), {
      '500x300': 10,
      '400x250': 8,
    });
  });

  it('is left open between two such places', async () => {
    assert.deepEqual((await one('change-two.pdf')).of('Supply'), {
      '500x300': 7,
      '400x250': 7,
      unsized: 4,
    });
  });

  it('is refused on one line with two sizes, and both are named', async () => {
    const m = await one('change-none.pdf');
    assert.deepEqual(m.of('Supply'), { unsized: 18 });
    const [row] = m.doc.size_conflicts;
    assert.deepEqual([row.given, ...row.own].sort(), ['400x250', '500x300']);
  });

  it('is not taken from a note, a room or a cable', async () => {
    for (const [i, text] of [
      '500x300 existing, to remain',
      '3600 x 4200',
      '4x16',
    ].entries()) {
      write(`note-${i}.pdf`, notedSheet([text]));
      const m = await one(`note-${i}.pdf`);
      assert.deepEqual(m.of('Supply'), { unsized: 12 }, text);
    }
  });

  it('is refused where a note on the same duct says another', async () => {
    write('both.pdf', notedSheet(['500x300', '400x250 existing, to remain']));
    const m = await one('both.pdf');
    assert.deepEqual(m.of('Supply'), { unsized: 12 });
    assert.equal(m.doc.size_conflicts.length, 1);
    // A note that says the same size agrees.
    write('same.pdf', notedSheet(['500x300', '500x300 existing, to remain']));
    const same = await one('same.pdf');
    assert.deepEqual(same.of('Supply'), { '500x300': 12 });
  });

  it('is refused between two ducts', async () => {
    assert.deepEqual((await one('between.pdf')).of('Supply'), {
      '400x250': 8,
      unsized: 24,
    });
  });
});

describe('a width by a height on a pipe sheet', () => {
  it('is no pipe size, whatever the flags', async () => {
    for (const flags of [[], ['--plain'], ['--plain', '--reach', '6']]) {
      const m = await measured('look.pdf', '--group', 'W=P-WASTE', ...flags);
      assert.deepEqual(m.of('W'), { unsized: 24 }, flags.join(' '));
    }
  });

  it('is no reason to speak of a duct when there is only one', async () => {
    write('one.pdf', notedSheet(['400x300'], 'P-WASTE'));
    write('two.pdf', notedSheet(['400x300', '400x300'], 'P-WASTE'));
    const of = (file: string) => measured(file, '--group', 'W=P-WASTE');
    assert.equal((await of('one.pdf')).doc.duct_sizes, undefined);
    assert.match((await of('two.pdf')).doc.duct_sizes, /^2 labels along W /);
  });
});

describe('summary and the workbook', () => {
  for (const name of Object.keys(WAYS))
    it(`puts the metres by size on the first sheet (${name})`, async () => {
      const s = await run(
        'summary',
        `${name}-legend.pdf`,
        '--save',
        `${name}.json`,
      );
      assert.equal(s.code, 0, s.stdout);
      const doc = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8'));
      assert.deepEqual(metres(doc.sizes, 'Supply air duct'), PLAN.supply);
      assert.deepEqual(metres(doc.sizes, 'Extract air duct'), PLAN.extract);
      const b = await run('bill', `1=${name}.json`, '--xlsx', `${name}.xlsx`);
      assert.equal(b.code, 0, b.stdout);
      const book = readWorkbook(readFileSync(join(dir, `${name}.xlsx`)));
      const first = records(book, book.names[0] as string).map((r) => ({
        group: r.description,
        size: r.size,
        length_m: r.quantity,
      }));
      assert.deepEqual(metres(first, 'Supply air duct'), PLAN.supply);
      assert.deepEqual(metres(first, 'Extract air duct'), PLAN.extract);
    });
});

describe('a duct that the caller names by its colour', () => {
  const summed = async (sheet: string, save: string) => {
    const r = await run(
      'summary',
      sheet,
      '--system',
      'Supply duct=(no layer)@#1450b4',
      '--system',
      'Extract duct=(no layer)@#3c8c46',
      '--save',
      save,
    );
    assert.equal(r.code, 0, r.stdout);
    return rowsOf(body(r.stdout), 'systems');
  };

  it('stays in the total when only one of its runs carries a size', async () => {
    const systems = await summed('colours.pdf', 'c.json');
    for (const s of systems) assert.ok(!('asked' in s) || s.asked === '-');
    const b = await run('bill', '1=c.json', '--xlsx', 'c.xlsx');
    assert.equal(b.code, 0, b.stdout);
    assert.equal(
      body(b.stdout).set_total_m,
      PLAN.supply_m + PLAN.extract_m,
      b.stdout,
    );
  });

  it('is still asked about when the one label names a system', async () => {
    const systems = await summed('coded.pdf', 'k.json');
    const extract = systems.find((s) => s.system === 'Extract duct');
    assert.match(String(extract?.asked), /labels on 1 of its runs/);
  });
});

describe('labels --sizes', () => {
  it('names the sizes of a duct apart from those of a pipe', async () => {
    const r = await run('labels', 'sign.pdf', '--sizes', '--save', 'sign.json');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.deepEqual(
      rowsOf(doc, 'sizes').map((x) => [x.size, x.labels]),
      [['Ø400', 1]],
    );
    assert.match(
      String(doc.duct_sizes),
      /^300x200 \(2 labels\), 600x350 \(1 label\), 800x400 \(1 label\)\. /,
    );
    const saved = JSON.parse(readFileSync(join(dir, 'sign.json'), 'utf8'));
    assert.deepEqual(saved.duct_sizes, [
      { size: '300x200', labels: 2 },
      { size: '600x350', labels: 1 },
      { size: '800x400', labels: 1 },
    ]);
  });

  it('names none on a sheet that names no duct', async () => {
    const r = await run('labels', 'look.pdf', '--sizes');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.match(String(doc.summary), /^0 labels name a pipe size/);
    assert.equal(doc.duct_sizes, undefined);
  });
});
