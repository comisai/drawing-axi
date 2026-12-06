// `summary --system` and `--legend-from`: systems named by layer or style
// when the legend is not on the plan, on made-up sheets of two conventions
// (test/fixtures/named-systems.ts), and on sheets that lack what each needs.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { tagsSheet } from '../fixtures/doubtful-legend.ts';
import {
  COLOURED,
  colourKey,
  colourPlan,
  keylessSheet,
  LAYERED,
  layeredKey,
  layeredPlan,
  lostLetterKey,
} from '../fixtures/named-systems.ts';
import { PLUMBING, plumbingSheet } from '../fixtures/summary.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]) => runBinary(args, dir);
const checkOf = (doc: Record<string, unknown>, name: string) =>
  rowsOf(doc, 'checks').find((c) => c.check === name);
const systemOf = (doc: Record<string, unknown>, name: string) =>
  rowsOf(doc, 'systems').find((s) => s.system === name);

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'plan.pdf'), layeredPlan());
  writeFileSync(join(dir, 'key.pdf'), layeredKey());
  writeFileSync(join(dir, 'cplan.pdf'), colourPlan());
  writeFileSync(join(dir, 'ckey.pdf'), colourKey());
  writeFileSync(join(dir, 'none.pdf'), keylessSheet());
  writeFileSync(join(dir, 'lost.pdf'), lostLetterKey());
  writeFileSync(join(dir, 'plumbing.pdf'), plumbingSheet());
  writeFileSync(join(dir, 'tags.pdf'), tagsSheet());
});

describe('summary without --system or --legend-from', () => {
  it('names no system from a layer name by itself', async () => {
    const r = await run('summary', 'plan.pdf');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.match(String(doc.summary), /no systems measured/);
    assert.equal(doc.systems, undefined);
    assert.equal(doc.legend_from, undefined);
    assert.ok(!checkOf(doc, 'named systems'));
    assert.doesNotMatch(r.stdout, /--legend-from/);
  });

  it('keeps a sheet legend answer as it was: no basis column', async () => {
    const r = await run('summary', 'plumbing.pdf', '--save', 'p.json');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.ok(rowsOf(doc, 'systems').every((s) => !('basis' in s)));
    const saved = JSON.parse(readFileSync(join(dir, 'p.json'), 'utf8'));
    assert.equal(saved.named_systems, undefined);
    assert.ok(saved.systems.every((s: { legend: boolean }) => s.legend));
  });
});

describe('summary --system', () => {
  it('measures each named layer as a system, marked basis flag (layered set in greys)', async () => {
    const r = await run(
      'summary',
      'plan.pdf',
      '--system',
      'SUP=P-SUP',
      '--system',
      'DRN=P-DRN',
      '--save',
      'flag.json',
    );
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    const sup = systemOf(doc, 'SUP');
    const drn = systemOf(doc, 'DRN');
    assert.equal(sup?.length_m, LAYERED.supply_m);
    assert.equal(drn?.length_m, LAYERED.drain_m);
    assert.equal(sup?.basis, 'flag');
    assert.equal(sup?.in_legend, 'no');
    assert.equal(sup?.selector, 'P-SUP');
    assert.match(
      String(doc.summary),
      /2 systems 20 m \(2 named by --system or --legend-from\)/,
    );
    assert.equal(checkOf(doc, 'named systems')?.result, 'pass');
    const saved = JSON.parse(readFileSync(join(dir, 'flag.json'), 'utf8'));
    assert.deepEqual(saved.named_systems.flags, [
      { system: 'SUP', selector: 'P-SUP' },
      { system: 'DRN', selector: 'P-DRN' },
    ]);
    assert.ok(saved.systems.every((s: { legend: boolean }) => !s.legend));
  });

  it('takes a colour and a line style as measure --group does (no layers, colour set)', async () => {
    const r = await run(
      'summary',
      'cplan.pdf',
      '--system',
      `COLD=(no layer)@${COLOURED.colours.cold}`,
      '--system',
      `HOT=(no layer)@${COLOURED.colours.hot} dash8-4`,
    );
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(systemOf(doc, 'COLD')?.length_m, COLOURED.cold_m);
    assert.equal(systemOf(doc, 'HOT')?.length_m, COLOURED.hot_m);
  });

  it('adds to the sheet legend, and takes a legend line it names itself', async () => {
    const r = await run(
      'summary',
      'plumbing.pdf',
      '--system',
      `COLD=(no layer)@${PLUMBING.colours.cold}`,
    );
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(systemOf(doc, 'COLD')?.basis, 'flag');
    assert.equal(systemOf(doc, 'COLD')?.length_m, PLUMBING.cold_m);
    assert.equal(systemOf(doc, 'Hot water')?.basis, 'legend');
    assert.equal(systemOf(doc, 'Cold water'), undefined);
    assert.match(
      String(checkOf(doc, 'named systems')?.detail),
      /1 legend line of this sheet left to a named system that takes the same line: Cold water/,
    );
  });

  it('flags a named system that measures nothing', async () => {
    const r = await run(
      'summary',
      'plan.pdf',
      '--system',
      'WALL=A-WALL@#ff0000',
    );
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(checkOf(doc, 'named systems measured')?.result, 'fail');
  });

  it('refuses a layer the plan does not have, and a flag with no name', async () => {
    const unknown = await run('summary', 'plan.pdf', '--system', 'X=P-NONE');
    assert.equal(unknown.code, 1);
    assert.match(unknown.stdout, /code: unknown_layer/);
    const bare = await run('summary', 'plan.pdf', '--system', '=P-SUP');
    assert.equal(bare.code, 2);
    assert.match(bare.stdout, /--system takes <name>=<layer>/);
  });

  it('stands beside a legend not confirmed, whose colour it takes', async () => {
    const r = await run('summary', 'tags.pdf', '--system', 'SUPPLY=M-DUCT');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(systemOf(doc, 'SUPPLY')?.basis, 'flag');
    assert.match(
      String(doc.summary),
      /^1:50; 1 system [\d.]+ m \(1 named by --system or --legend-from\)/,
    );
    // The candidate's colour is the named system's, not unassigned too.
    assert.ok(
      rowsOf(doc, 'unassigned').every(
        (u) => !String(u.selector).startsWith('M-DUCT@'),
      ),
    );
    assert.equal(checkOf(doc, 'legend')?.result, 'fail');
  });

  it('carries into bill as any system does', async () => {
    const saved = await run(
      'summary',
      'plan.pdf',
      '--system',
      'SUP=P-SUP',
      '--system',
      'DRN=P-DRN',
      '--save',
      'b.json',
    );
    assert.equal(saved.code, 0, saved.stdout);
    const r = await run('bill', 'B=b.json', '--xlsx', 'b.xlsx');
    assert.equal(r.code, 0, r.stdout);
    assert.match(String(body(r.stdout).summary), /20 m in 2 systems/);
  });
});

describe('summary --legend-from', () => {
  it('matches a key sheet by layer name, telling one layer apart by dash (layered set in greys)', async () => {
    const r = await run(
      'summary',
      'plan.pdf',
      '--legend-from',
      'key.pdf',
      '--save',
      'lf.json',
    );
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    const supply = systemOf(doc, 'DOMESTIC SUPPLY PIPING');
    // Every colour of the layer: a set greys most of a layer.
    assert.equal(supply?.length_m, LAYERED.supply_m);
    assert.equal(supply?.selector, 'P-SUP');
    assert.equal(supply?.basis, 'legend-from');
    const below = systemOf(doc, 'DRAIN PIPING BELOW SLAB');
    assert.equal(below?.length_m, LAYERED.drain_m);
    assert.equal(below?.selector, 'P-DRN dash6-3');
    assert.equal(systemOf(doc, 'DRAIN PIPING ABOVE SLAB'), undefined);
    assert.match(
      String(doc.legend_from),
      /key\.pdf page 1: 4 legend rows, 2 matched/,
    );
    const check = checkOf(doc, 'named systems');
    assert.equal(check?.result, 'look');
    assert.match(
      String(check?.detail),
      /DRAIN PIPING ABOVE SLAB \(the plan draws no line on P-DRN in this sample's style/,
    );
    assert.match(
      String(check?.detail),
      /GAS PIPING \(the plan has no layer P-GAS, and a grey or black sample is no evidence by its style alone\)/,
    );
    const saved = JSON.parse(readFileSync(join(dir, 'lf.json'), 'utf8'));
    assert.equal(saved.named_systems.legend_from.rows.length, 4);
    assert.equal(saved.named_systems.legend_from.unmatched.length, 2);
  });

  it('matches a key sheet with no layers by colour and dash, captions on the left (colour set)', async () => {
    const r = await run('summary', 'cplan.pdf', '--legend-from', 'ckey.pdf:1');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(systemOf(doc, 'Cold water supply')?.length_m, COLOURED.cold_m);
    assert.equal(systemOf(doc, 'Hot water supply')?.length_m, COLOURED.hot_m);
    assert.equal(
      systemOf(doc, 'Hot water supply')?.selector,
      `(no layer)@${COLOURED.colours.hot} dash8-4`,
    );
    assert.match(
      String(checkOf(doc, 'named systems')?.detail),
      /Gas line \(the plan draws no line in this sample's colour and dash\)/,
    );
  });

  it('leaves a key row to a --system that takes the same line', async () => {
    const r = await run(
      'summary',
      'plan.pdf',
      '--legend-from',
      'key.pdf',
      '--system',
      'SUP=P-SUP',
      '--full',
    );
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(systemOf(doc, 'SUP')?.length_m, LAYERED.supply_m);
    assert.equal(systemOf(doc, 'DOMESTIC SUPPLY PIPING'), undefined);
    assert.match(
      String(checkOf(doc, 'named systems')?.detail),
      /1 legend-sheet row left to a --system that takes the same line: DOMESTIC SUPPLY PIPING/,
    );
  });

  it('says plainly when the other sheet holds no legend, and names no system', async () => {
    const r = await run('summary', 'plan.pdf', '--legend-from', 'none.pdf');
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(doc.systems, undefined);
    const check = checkOf(doc, 'named systems');
    assert.equal(check?.result, 'fail');
    assert.match(
      String(check?.detail),
      /no legend row found on none\.pdf page 1/,
    );
  });

  it('names no row from a caption that lost letters, and says where those rows are', async () => {
    const r = await run(
      'summary',
      'plan.pdf',
      '--legend-from',
      'lost.pdf',
      '--save',
      'lost.json',
    );
    assert.equal(r.code, 0, r.stdout);
    const doc = body(r.stdout);
    assert.equal(doc.systems, undefined);
    const check = checkOf(doc, 'named systems');
    assert.equal(check?.result, 'fail');
    assert.match(
      String(check?.detail),
      /lost\.pdf page 1: 3 rows whose caption is marked unreliable, not named: P-SUP at \d+,120; P-DRN at \d+,144; P-GAS at \d+,168/,
    );
    assert.doesNotMatch(String(check?.detail), /no legend row found/);
    const saved = JSON.parse(readFileSync(join(dir, 'lost.json'), 'utf8'));
    assert.match(saved.named_systems.legend_from.unread, /^3 rows/);
  });

  it('refuses a missing file or page, naming the flag', async () => {
    const missing = await run(
      'summary',
      'plan.pdf',
      '--legend-from',
      'gone.pdf:2',
    );
    assert.equal(missing.code, 1);
    assert.match(missing.stdout, /--legend-from gone\.pdf: No file/);
    const page = await run('summary', 'plan.pdf', '--legend-from', 'key.pdf:3');
    assert.equal(page.code, 1);
    assert.match(page.stdout, /code: no_page/);
  });
});
