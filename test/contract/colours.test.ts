// Pipes drawn in colours the legend does not show are still pipes: they are
// listed as not in the legend, with the labels along them and the nearest
// swatch, measured as their own systems, and never left out of a takeoff
// without a word. A band pipe's width at the sheet's scale is its outside
// diameter, so it sizes a band run that no label sizes.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  BUNDLE,
  bundleDrawing,
  NAMED,
  namedDrawing,
  UNLISTED,
  unlistedDrawing,
} from '../fixtures/sample.ts';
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
const near = (actual: unknown, expected: number, what: string, within = 0.5) =>
  assert.ok(
    Math.abs(Number(actual) - expected) < within,
    `${what}: ${actual}, expected ${expected}`,
  );
const band = (color: string) => `(no layer)@${color} band`;

before(() => {
  dir = realpathSync(fixtureFolder());
  writeFileSync(join(dir, 'unlisted.pdf'), unlistedDrawing());
  writeFileSync(join(dir, 'named.pdf'), namedDrawing());
  writeFileSync(join(dir, 'bundle.pdf'), bundleDrawing());
});

describe('band colours the legend does not show', () => {
  it('names each band row by its legend code, or as not in the legend', async () => {
    const doc = await ok('layers', 'unlisted.pdf', '--by', 'fill');
    const legend = Object.fromEntries(
      rowsOf(doc, 'layers').map((r) => [
        /@(#[0-9a-f]{6})/.exec(String(r.layer))?.[1],
        r.legend,
      ]),
    );
    assert.deepEqual(legend, {
      [UNLISTED.san.color]: UNLISTED.san.code,
      [UNLISTED.green.color]: 'not in the legend',
      [UNLISTED.blue.color]: 'not in the legend',
      [UNLISTED.navy.color]: 'not in the legend',
    });
  });

  it('lists each unlisted colour once, with its length, the labels along it and the nearest swatch', async () => {
    const doc = await ok('layers', 'unlisted.pdf', '--by', 'fill');
    const rows = rowsOf(doc, 'not_in_legend');
    assert.deepEqual(
      rows.map((r) => r.color),
      [UNLISTED.green.color, UNLISTED.blue.color, UNLISTED.navy.color],
    );
    const [green, blue, navy] = rows;
    near(green?.run_m, UNLISTED.green.metres, 'green');
    near(blue?.run_m, UNLISTED.blue.metres, 'blue');
    near(navy?.run_m, UNLISTED.navy.metres, 'navy');
    assert.match(String(green?.labels_on), /SEWER 2/);
    assert.match(String(blue?.labels_on), /Ø2"/);
    assert.equal(navy?.labels_on, null);
    // Nothing on this sheet runs beside another pipe, so there is no suggestion.
    assert.equal(navy?.runs_with ?? null, null);
    assert.equal(green?.runs_with ?? null, null);
    // Both blues are nearest the legend's cold water by hue.
    assert.equal(blue?.nearest, 'CW');
    assert.equal(navy?.nearest, 'CW');
    assert.match(String(doc.help), /--bands/);
    // Each colour's length by pipe size, read from the band's width.
    assert.match(String(green?.sizes), /^Ø1[01]\d 15 m$/);
    assert.match(String(blue?.sizes), /^Ø6\d 12 m$/);
    assert.match(String(navy?.sizes), /^Ø(8\d|9\d) 10 m$/);
    // The navy pipe has no label of its own to name it by.
    assert.match(
      String(doc.unlisted),
      /1 of them, 10 m, has no label of its own on this sheet/,
    );
  });

  it('saves every label along an unlisted colour, and its length by size', async () => {
    await ok('layers', 'unlisted.pdf', '--by', 'fill', '--save', 'fill.json');
    const saved = JSON.parse(readFileSync(join(dir, 'fill.json'), 'utf8'));
    const green = saved.not_in_legend.find(
      (r: { color: string }) => r.color === UNLISTED.green.color,
    );
    assert.deepEqual(green.labels, [
      { text: UNLISTED.green.caption, count: 1 },
    ]);
    assert.equal(green.sizes.length, 1);
    assert.equal(green.sizes[0].run_m, UNLISTED.green.metres);
    assert.ok(Math.abs(green.sizes[0].diameter_mm - UNLISTED.green.od) <= 5);
    const navy = saved.not_in_legend.find(
      (r: { color: string }) => r.color === UNLISTED.navy.color,
    );
    assert.deepEqual(navy.labels, []);
  });

  it('says which band colours a measure leaves out', async () => {
    const doc = await ok(
      'measure',
      'unlisted.pdf',
      '--group',
      `SAN=${band(UNLISTED.san.color)}`,
    );
    const left = String(doc.bands_left_out);
    for (const colour of [
      UNLISTED.green.color,
      UNLISTED.blue.color,
      UNLISTED.navy.color,
    ])
      assert.match(
        left,
        new RegExp(`${colour} \\d+(\\.\\d)? m \\(not in the legend`),
      );
    assert.match(left, /--bands/);
    assert.doesNotMatch(left, new RegExp(UNLISTED.san.color));
  });

  it('says nothing is left out when every band colour is in a group', async () => {
    const doc = await ok(
      'measure',
      'unlisted.pdf',
      '--group',
      `SAN=${band(UNLISTED.san.color)}`,
      '--group',
      `W=${band(UNLISTED.blue.color)}+${band(UNLISTED.navy.color)}`,
      '--group',
      `S2=${band(UNLISTED.green.color)}`,
    );
    assert.equal(doc.bands_left_out, undefined);
  });

  it('says when --bands has nothing to add', async () => {
    const doc = await ok(
      'measure',
      'unlisted.pdf',
      '--group',
      `ALL=${band(UNLISTED.san.color)}+${band(UNLISTED.green.color)}+${band(UNLISTED.blue.color)}+${band(UNLISTED.navy.color)}`,
      '--bands',
    );
    assert.match(String(doc.bands_note), /in a group already/);
    assert.equal(rowsOf(doc, 'groups').length, 1);
  });

  it('measures every band colour as its own system with --bands', async () => {
    const doc = await ok('measure', 'unlisted.pdf', '--bands');
    const groups = Object.fromEntries(
      rowsOf(doc, 'groups').map((r) => [r.group, r.length_m]),
    );
    assert.deepEqual(Object.keys(groups), [
      UNLISTED.san.code,
      `${UNLISTED.green.color} not in the legend`,
      `${UNLISTED.blue.color} not in the legend`,
      `${UNLISTED.navy.color} not in the legend`,
    ]);
    near(groups[UNLISTED.san.code], UNLISTED.san.metres, 'sewer');
    near(
      groups[`${UNLISTED.blue.color} not in the legend`],
      UNLISTED.blue.metres,
      'blue',
    );
    assert.equal(doc.bands_left_out, undefined);
  });

  it('adds the band colours no group takes with --bands beside named groups', async () => {
    const doc = await ok(
      'measure',
      'unlisted.pdf',
      '--group',
      `CW=${band(UNLISTED.blue.color)}+${band(UNLISTED.navy.color)}`,
      '--bands',
    );
    const groups = rowsOf(doc, 'groups').map((r) => r.group);
    assert.deepEqual(groups, [
      'CW',
      UNLISTED.san.code,
      `${UNLISTED.green.color} not in the legend`,
    ]);
    near(
      rowsOf(doc, 'groups')[0]?.length_m,
      UNLISTED.blue.metres + UNLISTED.navy.metres,
      'water',
    );
  });
});

describe('the system an unlisted colour’s own labels name', () => {
  const rowOf = async (color: string) => {
    const doc = await ok('layers', 'named.pdf', '--by', 'fill');
    const row = rowsOf(doc, 'not_in_legend').find((r) => r.color === color);
    assert.ok(row, JSON.stringify(doc));
    return row;
  };

  it('reads the label at the end of a leader line, not the rooms along the pipe', async () => {
    const blue = await rowOf(NAMED.blue.color);
    near(blue.run_m, NAMED.blue.metres, 'blue');
    assert.match(String(blue.labels_on), /WATER FROM MAIN METER 4"/);
    assert.doesNotMatch(String(blue.labels_on), /STORE ROOM/);
    assert.doesNotMatch(String(blue.labels_on), /L=/);
    assert.equal(blue.named, 'CW, 1 of 1 label');
  });

  it('names the system the labels along a colour name', async () => {
    const green = await rowOf(NAMED.green.color);
    assert.match(String(green.labels_on), /SEWER FLOOR1 Ø160-1% ×2/);
    assert.equal(green.named, 'SAN, 2 of 2 labels');
    assert.doesNotMatch(String(green.labels_on), /FIRE/);
  });

  it('names no system when the labels disagree, and shows both', async () => {
    const brown = await rowOf(NAMED.brown.color);
    assert.match(String(brown.labels_on), /SEWER Ø110-1%/);
    assert.match(String(brown.labels_on), /VENT Ø110/);
    assert.match(String(brown.labels_on), /FIRE MAIN 3"/);
    assert.equal(brown.named, null);
    assert.equal(brown.runs_with ?? null, null);
  });
});

describe('an unnamed band colour running beside a named one', () => {
  const share = (part: number, total: number) =>
    Math.round((100 * part) / total);
  const purpleM = BUNDLE.purple.along + BUNDLE.purple.apart;
  const pinkM = BUNDLE.pink.along + BUNDLE.pink.apart;
  // Both CW colours cover the same first stretch, so it counts once.
  const purpleWith =
    `runs with CW for ${share(BUNDLE.cw.metres, purpleM)}% of its length; ` +
    `SAN for ${share(BUNDLE.san.metres, purpleM)}% of its length`;
  const pinkWith = `runs with CW for ${share(BUNDLE.pink.along, pinkM)}% of its length`;

  const rows = async () => {
    const doc = await ok('layers', 'bundle.pdf', '--by', 'fill');
    return { doc, list: rowsOf(doc, 'not_in_legend') };
  };
  const row = (
    list: Array<Record<string, unknown>>,
    color: string,
  ): Record<string, unknown> => {
    const found = list.find((r) => r.color === color);
    assert.ok(found, color);
    return found;
  };

  it('says which named systems an unnamed colour runs beside, and the share of its length', async () => {
    const { doc, list } = await rows();
    const purple = row(list, BUNDLE.purple.color);
    near(purple.run_m, purpleM, 'purple', 0.05);
    assert.equal(purple.named, null);
    assert.equal(purple.labels_on, null);
    assert.equal(purple.runs_with, purpleWith);
    assert.match(String(doc.unlisted), /suggestion/);
    assert.match(String(doc.unlisted), /not an assignment/);
  });

  it('counts two colours of one system once when they cover the same stretch', async () => {
    const { list } = await rows();
    const purple = row(list, BUNDLE.purple.color);
    assert.equal(purple.runs_with, purpleWith);
    assert.doesNotMatch(String(purple.runs_with), /100%/);
  });

  it('names the system a label gives the colour beside it, not the nearest swatch', async () => {
    const { list } = await rows();
    const pink = row(list, BUNDLE.pink.color);
    const blue = row(list, BUNDLE.blue.color);
    near(pink.run_m, pinkM, 'pink', 0.05);
    near(blue.run_m, BUNDLE.blue.metres, 'blue', 0.05);
    assert.equal(pink.named, null);
    assert.equal(pink.nearest, 'HW');
    assert.equal(pink.runs_with, pinkWith);
    assert.equal(blue.named, 'CW, 1 of 1 label');
    // Already named: no suggestion, even though the pink runs beside it.
    assert.equal(blue.runs_with, null);
  });

  it('says nothing when a colour is parallel but clear of the bundle, or crosses it', async () => {
    const { list } = await rows();
    const red = row(list, BUNDLE.red.color);
    const teal = row(list, BUNDLE.teal.color);
    near(red.run_m, BUNDLE.red.metres, 'red', 0.05);
    near(teal.run_m, BUNDLE.teal.metres, 'teal', 0.05);
    assert.equal(red.named, null);
    assert.equal(teal.named, null);
    // Nearest by hue is not a reason to suggest a system: the red is parallel
    // but clear of the hot water, and the teal crosses the cold water.
    assert.equal(red.nearest, 'HW');
    assert.equal(teal.nearest, 'CW');
    assert.equal(red.runs_with, null);
    assert.equal(teal.runs_with, null);
  });

  it('keeps the suggestion in the saved copy', async () => {
    const out = join(dir, 'bundle-layers.json');
    await ok('layers', 'bundle.pdf', '--by', 'fill', '--save', out);
    const { readFileSync } = await import('node:fs');
    const saved = JSON.parse(readFileSync(out, 'utf8')) as {
      not_in_legend: Array<{ color: string; runs_with: string | null }>;
    };
    const purple = saved.not_in_legend.find(
      (r) => r.color === BUNDLE.purple.color,
    );
    assert.equal(purple?.runs_with, purpleWith);
  });
});

describe('--bands on a sheet of lines', () => {
  it('adds no group, and says so', async () => {
    const doc = await ok('measure', 'plan.pdf', '--bands');
    assert.match(
      String(doc.bands_note),
      /no pipe in the area is drawn as a filled band/,
    );
    assert.deepEqual(doc.groups, []);
  });
});

describe('a band pipe sized by its width', () => {
  it('pairs a size written alone beside a band pipe, without --plain', async () => {
    const doc = await ok(
      'measure',
      'unlisted.pdf',
      '--group',
      `W=${band(UNLISTED.blue.color)}`,
    );
    assert.deepEqual(rowsOf(doc, 'sized_by'), [
      {
        group: 'W',
        size: UNLISTED.blue.size,
        label: 'Ø2"',
        off_mm: 0.709,
        labelled_m: UNLISTED.blue.metres,
        runs: 1,
      },
    ]);
  });

  it('gives each band run its outside diameter, and a size from it where no label does', async () => {
    const doc = await ok('measure', 'unlisted.pdf', '--bands');
    const sizes = rowsOf(doc, 'sizes');
    const of = (group: string) => sizes.find((r) => r.group === group);
    const san = of(UNLISTED.san.code);
    assert.equal(san?.size, 'Ø160');
    near(san?.od_mm, UNLISTED.san.od, 'sewer OD', 3);
    near(san?.labelled_m, UNLISTED.san.metres, 'sewer labelled');
    const green = of(`${UNLISTED.green.color} not in the legend`);
    assert.equal(green?.size, 'Ø110');
    near(green?.od_mm, UNLISTED.green.od, 'green OD', 3);
    near(green?.width_m, UNLISTED.green.metres, 'green by width');
    assert.equal(green?.labelled_m, 0);
    const navy = of(`${UNLISTED.navy.color} not in the legend`);
    assert.equal(navy?.size, UNLISTED.navy.size);
    near(navy?.od_mm, UNLISTED.navy.od, 'navy OD', 3);
    near(navy?.width_m, UNLISTED.navy.metres, 'navy by width');
    assert.ok(
      sizes.every((r) => r.size !== 'unsized'),
      JSON.stringify(sizes),
    );
    assert.match(String(doc.band_widths), /outside diameter/);
  });

  it('keeps each run’s diameter and basis in the saved copy', async () => {
    const out = join(dir, 'unlisted-measure.json');
    await ok('measure', 'unlisted.pdf', '--bands', '--save', out);
    const { readFileSync } = await import('node:fs');
    const saved = JSON.parse(readFileSync(out, 'utf8'));
    const navy = saved.runs.find(
      (r: { group: string }) =>
        r.group === `${UNLISTED.navy.color} not in the legend`,
    );
    assert.equal(navy.basis, 'width');
    assert.equal(navy.size, UNLISTED.navy.size);
    near(navy.od_mm, UNLISTED.navy.od, 'navy OD', 3);
  });
});

describe('line colours the legend does not show', () => {
  it('marks a coloured line in no legend colour when layers are split by colour', async () => {
    const doc = await ok('layers', 'unlisted.pdf', '--split');
    const rows = rowsOf(doc, 'layers');
    const magenta = rows.find((r) => r.color === UNLISTED.line.color);
    const san = rows.find((r) => r.color === UNLISTED.san.color);
    assert.ok(magenta && san, JSON.stringify(rows));
    assert.equal(magenta.legend, 'not in the legend');
    assert.equal(san.legend, UNLISTED.san.code);
    const grey = rows.find((r) => r.color === '#666666');
    assert.equal(grey?.legend ?? null, null);
  });
});

describe('summary: the system an unassigned colour’s labels name', () => {
  it('gives each unassigned row labels_name, and keeps it out of every total', async () => {
    const doc = await ok(
      'summary',
      'named.pdf',
      '--full',
      '--save',
      'named-summary.json',
    );
    const rows = rowsOf(doc, 'unassigned');
    const name = (color: string) =>
      rows.find((r) => String(r.selector).endsWith(`@${color}`))?.labels_name;
    assert.equal(name(NAMED.blue.color), 'CW, 1 of 1 label');
    assert.equal(name(NAMED.green.color), 'SAN, 2 of 2 labels');
    // The brown's labels disagree: no system is named.
    assert.equal(name(NAMED.brown.color), '-');
    const totals = doc.totals as Record<string, unknown>;
    assert.equal(totals.assigned, 0);
    assert.equal(
      totals.unassigned,
      NAMED.blue.metres + NAMED.green.metres + NAMED.brown.metres,
    );
    const saved = JSON.parse(
      readFileSync(join(dir, 'named-summary.json'), 'utf8'),
    );
    const green = saved.unassigned.find((r: { selector: string }) =>
      r.selector.endsWith(`@${NAMED.green.color}`),
    );
    assert.equal(green.labels_name, 'SAN, 2 of 2 labels');
    assert.ok(
      saved.systems.every((s: { length_m: number }) => s.length_m === 0),
    );
  });
});
