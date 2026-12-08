// The storeys a sheet names, read from made-up labels in several layouts:
// a level list with storey words, one with elevations on either side, a
// section, a table, labels written left to right and right to left, and
// sheets that name none, which must say so rather than guess.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Label } from '../../src/drawing/model.ts';
import {
  sheetFloorsOf,
  storeyRanges,
  storeysOf,
  storeysOfKey,
  storeyUses,
  storeyWords,
} from '../../src/drawing/storeys.ts';
import { seriesOf, type Tag, tagSeriesOf } from '../../src/drawing/tags.ts';

/** A label of text h points high, its left end at x and middle at y. */
const label = (text: string, x: number, y: number, h = 3): Label => ({
  text,
  raw: text,
  source: 'text',
  layer: 0,
  x0: x,
  y0: y - h / 2,
  x1: x + text.length * h * 0.6,
  y1: y + h / 2,
  vertical: false,
});

/** A column of labels, one every `step` points down from y. */
const column = (texts: string[], x: number, y: number, step = 5) =>
  texts.map((t, i) => label(t, x, y + i * step));

const ids = (labels: Label[], words = storeyWords()) =>
  storeysOf(labels, words).flatMap((g) => g.storeys.map((s) => s.id));

describe('storeysOf', () => {
  it('reads a level list by its storey words, top floor first', () => {
    const labels = column(
      [
        '9 Roof',
        '8 Tech',
        '07',
        '06',
        '05',
        '04',
        '03',
        '02',
        '01',
        '00',
        'B1',
        'B2',
      ],
      30,
      100,
    );
    const groups = storeysOf(labels);
    assert.equal(groups.length, 1);
    assert.equal(groups[0]?.how, 'storey words');
    assert.deepEqual(ids(labels), [
      '9',
      '8',
      '7',
      '6',
      '5',
      '4',
      '3',
      '2',
      '1',
      '0',
      'B1',
      'B2',
    ]);
    assert.deepEqual(storeyRanges(groups[0]?.storeys ?? []), [
      '00-07',
      'B1-B2',
      '9 Roof',
      '8 Tech',
    ]);
  });

  it('reads a list of plain numbers with an elevation beside each, on either side', () => {
    const floors = ['6', '5', '4', '3', '2', '1'];
    const right = [
      ...column(floors, 30, 100, 6),
      ...floors.map((f, i) =>
        label(`+${(Number(f) * 3.2).toFixed(2)}`, 50, 100 + i * 6),
      ),
    ];
    const groups = storeysOf(right);
    assert.equal(groups[0]?.how, 'elevations');
    assert.deepEqual(
      groups[0]?.storeys.map((s) => [s.id, s.elevation]),
      floors.map((f) => [f, Number((Number(f) * 3.2).toFixed(2))]),
    );
    // Right to left: the elevation is written left of the floor.
    const left = [
      ...column(floors, 80, 100, 6),
      ...floors.map((f, i) =>
        label(`+${(Number(f) * 3.2).toFixed(2)}`, 50, 100 + i * 6),
      ),
    ];
    assert.deepEqual(
      storeysOf(left)[0]?.storeys.map((s) => s.elevation),
      floors.map((f) => Number((Number(f) * 3.2).toFixed(2))),
    );
  });

  it('reads storeys in a section: a worded label with its elevation under it', () => {
    const labels = [
      label('Floor 3', 200, 100),
      label('+9.60', 200, 105),
      label('Floor 2', 200, 140),
      label('+6.40', 200, 145),
      label('Ground', 200, 180),
      label('±0.00', 200, 185),
    ];
    const got = storeysOf(labels).flatMap((g) => g.storeys);
    assert.deepEqual(
      got.map((s) => [s.label, s.elevation]),
      [
        ['Floor 3', 9.6],
        ['Floor 2', 6.4],
      ],
    );
  });

  it('reads a table of storeys and elevations, in Hebrew, right to left', () => {
    // The word may come before or after the number, as the text was stored.
    const labels = [
      label('קומה 3', 300, 100),
      label('+9.60', 260, 100),
      label('4 קומה', 300, 110),
      label('+12.80', 260, 110),
    ];
    const got = storeysOf(labels).flatMap((g) => g.storeys);
    assert.deepEqual(
      got.map((s) => [s.id, s.elevation]),
      [
        ['4', 12.8],
        ['3', 9.6],
      ],
    );
  });

  it('takes plain numbers beside elevations only when the elevations rise with them', () => {
    const rising = [
      label('1', 400, 300),
      label('+3.10', 410, 300),
      label('2', 400, 200),
      label('+6.20', 410, 200),
      label('3', 400, 100),
      label('+9.30', 410, 100),
    ];
    assert.deepEqual(ids(rising).sort(), ['1', '2', '3']);
    // Dimension numbers beside spot levels on a plan do not rise so.
    const plan = [
      label('60', 100, 300),
      label('+0.15', 112, 300),
      label('120', 500, 120),
      label('-0.05', 515, 120),
      label('45', 700, 400),
      label('+0.30', 710, 400),
    ];
    assert.deepEqual(storeysOf(plan), []);
  });

  it('takes prefixed labels beside elevations only as a group that runs as storeys do', () => {
    // Basements in a section: the deeper, the lower.
    const basements = [
      label('B1', 400, 100),
      label('-3.20', 410, 100),
      label('B2', 400, 140),
      label('-6.40', 410, 140),
      label('B3', 400, 180),
      label('-9.60', 410, 180),
    ];
    assert.deepEqual(ids(basements), ['B1', 'B2', 'B3']);
    // The same labels with levels that rise as they go down are no storeys.
    const odd = [
      label('B1', 400, 100),
      label('-9.60', 410, 100),
      label('B2', 400, 140),
      label('-6.40', 410, 140),
      label('B3', 400, 180),
      label('-3.20', 410, 180),
    ];
    assert.deepEqual(storeysOf(odd), []);
    // A lone tag beside a spot level on a plan, such as a sump, is none.
    assert.deepEqual(
      storeysOf([label('T4', 700, 300), label('-8.40', 712, 300)]),
      [],
    );
  });

  it('names none on a sheet without them: a revision table, item numbers, a plan', () => {
    const revisions = [
      ...column(['0', '1', '2', '3', '4', '5', '6'], 30, 50, 13),
      ...[
        '01.02.24',
        '05.03.24',
        '09.04.24',
        '11.05.24',
        '12.06.24',
        '01.07.24',
        '02.08.24',
      ].map((d, i) => label(d, 60, 50 + i * 13)),
    ];
    assert.deepEqual(storeysOf(revisions), []);
    const items = column(
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
      500,
      600,
    );
    assert.deepEqual(storeysOf(items), []);
    assert.deepEqual(
      storeysOf([label('CW 25', 10, 10), label('Room 3', 50, 50)]),
      [],
    );
  });

  it('takes another word with --storey-word, and reads a box it is given without one', () => {
    const labels = column(
      ['Etage 6', 'Etage 5', 'Etage 4', 'Etage 3', 'Etage 2', 'Etage 1'],
      30,
      100,
    );
    assert.deepEqual(storeysOf(labels), []);
    assert.deepEqual(ids(labels, storeyWords(['etage'])), [
      '6',
      '5',
      '4',
      '3',
      '2',
      '1',
    ]);
    const plain = column(['4', '3', '2', '1'], 30, 100);
    assert.deepEqual(storeysOf(plain), []);
    assert.deepEqual(
      storeysOf(plain, storeyWords(), [0, 90, 60, 130])[0]?.storeys.map(
        (s) => s.id,
      ),
      ['4', '3', '2', '1'],
    );
    assert.equal(
      storeysOf(plain, storeyWords(), [0, 90, 60, 130])[0]?.how,
      'box given',
    );
  });
});

describe('storey uses', () => {
  /** The level list of the first test, a storey every 5 points from y 100. */
  const LIST = [
    '9 Roof',
    '08',
    '07',
    '06',
    '05',
    '04',
    '03',
    '02',
    '01',
    '00',
    'B1',
  ];
  const uses = (labels: Label[], box?: [number, number, number, number]) => {
    const groups = storeysOf(labels, storeyWords(), box ?? null);
    return {
      line: storeyUses(groups),
      each: groups.flatMap((g) => g.storeys.map((s) => [s.id, s.use ?? null])),
    };
  };

  it('reads the word written beside each entry, and joins a run of one use', () => {
    const labels = [
      ...column(LIST, 30, 100),
      ...['LOFTS', 'LOFTS', 'LOFTS', 'LOFTS'].map((t, i) =>
        label(t, 45, 105 + i * 5),
      ),
      ...['OFFICES', 'OFFICES', 'OFFICES', 'OFFICES'].map((t, i) =>
        label(t, 45, 125 + i * 5),
      ),
      label('RETAIL', 45, 145),
      label('STORAGE', 45, 150),
    ];
    const got = uses(labels);
    assert.equal(
      got.line,
      '05-08: LOFTS; 01-04: OFFICES; 00: RETAIL; B1: STORAGE',
    );
    assert.deepEqual(got.each[0], ['9', null]);
    assert.deepEqual(got.each[1], ['8', 'LOFTS']);
  });

  it('reads a use on the left of a list written right to left, and one under its entry', () => {
    // A Hebrew list: each use stands left of its storey; the lowest storey's
    // use is written under it instead.
    const labels = [
      ...column(['גג 7', '06', '05', '04', '03', '02', '01'], 300, 100, 8),
      ...['מלונאות', 'מלונאות', 'מלונאות']
        .map((t) => label(t, 270, 0))
        .map((l, i) => ({ ...l, y0: 106.5 + i * 8, y1: 109.5 + i * 8 })),
      { ...label('אולם כניסה', 300, 0), y0: 151.2, y1: 154.2 },
    ];
    // Each use ends 4 points left of its storey label.
    for (const l of labels.slice(7, 10)) {
      const w = l.x1 - l.x0;
      l.x1 = 296;
      l.x0 = 296 - w;
    }
    const got = uses(labels);
    assert.equal(got.line, '04-06: מלונאות; 01: אולם כניסה');
  });

  it('reads a use written after the elevation of a table row', () => {
    const labels = [
      ...column(['12', '11', '10', '09', '08', '07'], 30, 100),
      ...['+36.00', '+33.00', '+30.00', '+27.00', '+24.00', '+21.00'].map(
        (t, i) => label(t, 45, 100 + i * 5),
      ),
      ...['HOTEL', 'HOTEL', 'HOTEL'].map((t, i) => label(t, 70, 100 + i * 5)),
    ];
    const got = uses(labels);
    assert.equal(got.line, '10-12: HOTEL');
  });

  it('reads nothing on a list with no use, nor a word far along its line', () => {
    const plain = column(LIST, 30, 100);
    assert.equal(uses(plain).line, null);
    assert.ok(uses(plain).each.every(([, u]) => u === null));
    // A title block's word on the line of entry 05, 60 text heights off.
    const far = [...plain, label('PROJECT TITLE', 210, 120)];
    assert.equal(uses(far).line, null);
  });

  it('reads any word on an entry line inside a --storey-box', () => {
    const labels = [
      ...column(['03', '02', '01'], 30, 100),
      label('STUDIOS', 150, 100),
    ];
    assert.equal(uses(labels, [0, 90, 220, 115]).line, '03: STUDIOS');
    assert.equal(uses(labels, [0, 90, 100, 115]).line, null);
  });
});

describe('storeysOfKey', () => {
  it('reads the storeys a floor key names', () => {
    assert.deepEqual([...storeysOfKey('3-7')], ['3', '4', '5', '6', '7']);
    assert.deepEqual([...storeysOfKey('05-07')], ['5', '6', '7']);
    assert.deepEqual([...storeysOfKey('L6-L8')], ['6', '7', '8']);
    assert.deepEqual([...storeysOfKey('B1-B3')], ['B1', 'B2', 'B3']);
    assert.deepEqual([...storeysOfKey('Floor 4')], ['4']);
    assert.deepEqual([...storeysOfKey('קומה 12')], ['12']);
    assert.deepEqual([...storeysOfKey('Station 3 and 5')], ['3', '5']);
    assert.deepEqual([...storeysOfKey('Ground')], []);
    // A file name glued to its number names no storey.
    assert.deepEqual([...storeysOfKey('plan0512')], []);
  });
});

describe('tagSeriesOf', () => {
  const tag = (id: string, size = 'Ø110'): Tag => ({
    id,
    series: seriesOf(id),
    size,
    x: 0,
    y: 0,
    sizeLabel: label(size, 0, 0),
    frame: null,
  });
  const tags = [tag('R1'), tag('R2'), tag('V1', 'Ø160'), tag('3'), tag('4')];

  it('says which series a legend label writes', () => {
    const series = tagSeriesOf(tags, [
      label('R1 - rain riser', 0, 0),
      label('1', 0, 10),
    ]);
    const by = Object.fromEntries(series.map((s) => [s.series, s]));
    assert.equal(by.R?.legend, true);
    assert.equal(by.V?.legend, false);
    assert.equal(by['#']?.legend, true);
    assert.equal(by['#']?.code, '3');
    assert.deepEqual(by.R?.ids, ['R1', 'R2']);
    assert.equal(by.V?.code, 'V');
  });

  it('reads a series written as a word, not inside another word', () => {
    const [v] = tagSeriesOf([tag('V1')], [label('Vent stack (V)', 0, 0)]);
    assert.equal(v?.legend, true);
    const [w] = tagSeriesOf([tag('V1')], [label('Valve', 0, 0)]);
    assert.equal(w?.legend, false);
  });

  it('names a series with no letters by its first tag, and finds its sample tag', () => {
    const kinds = [tag('3-1'), tag('3-2'), tag('A'), tag('B')];
    const by = Object.fromEntries(
      tagSeriesOf(kinds, [label('3-1', 0, 0)]).map((s) => [s.series, s]),
    );
    assert.equal(by['#-#']?.code, '3-1');
    assert.equal(by['#-#']?.legend, true);
    assert.equal(by.letter?.code, 'A');
    assert.equal(by.letter?.legend, false);
  });

  it('leaves it unknown, not missing, when no legend was read', () => {
    for (const s of tagSeriesOf(tags, null)) assert.equal(s.legend, null);
  });
});

describe('sheetFloorsOf', () => {
  // A level list in the title strip: 10 Roof, 09 to 00, 05M, B1, B2.
  const list = column(
    [
      '10 Roof',
      '09',
      '08',
      '07',
      '06',
      '05M',
      '05',
      '04',
      '03',
      '02',
      '01',
    ].concat(['00', 'B1', 'B2']),
    20,
    600,
  );
  const view = { x0: 100, y0: 0, x1: 1000, y1: 800 };
  const floors = (more: Label[], legend: Label[] = []) => {
    const labels = [...list, ...more];
    const legendBox = legend.length
      ? {
          x0: Math.min(...legend.map((l) => l.x0)) - 1,
          y0: Math.min(...legend.map((l) => l.y0)) - 1,
          x1: Math.max(...legend.map((l) => l.x1)) + 1,
          y1: Math.max(...legend.map((l) => l.y1)) + 1,
        }
      : null;
    return (
      sheetFloorsOf([...labels, ...legend], storeysOf(labels), undefined, {
        view,
        legend: legendBox,
      })?.ids ?? null
    );
  };

  it('reads a storey number written as one with its word, in either language', () => {
    assert.deepEqual(floors([label('SEWER PLAN LEVEL07', 10, 760, 8)]), ['7']);
    assert.deepEqual(floors([label('תכנית ביוב קומה07', 10, 760, 8)]), ['7']);
  });

  it('takes the title block before larger text on the plan', () => {
    assert.deepEqual(
      floors([
        label('WATER FLOOR 05', 10, 760, 6),
        label('MACHINE ROOM LEVEL 1', 400, 300, 14),
      ]),
      ['5'],
    );
  });

  it('takes no riser tag, pipe size or legend entry as the title', () => {
    assert.deepEqual(
      floors(
        [label('FLOOR 08', 10, 760, 6), label('RW-2 FLOOR 2', 10, 740, 6)],
        [label('Riser to floor 9', 10, 500, 6)],
      ),
      ['8'],
    );
    assert.equal(floors([label('FLOOR 4 100mm', 10, 760, 6)]), null);
    assert.equal(floors([label('קומה 6 Ø50', 10, 760, 6)]), null);
  });

  it('reads a range, a list, an ordinal, a part of a floor and a minus sign', () => {
    assert.deepEqual(floors([label('TYPICAL FLOORS (04-06)', 10, 760, 6)]), [
      '4',
      '5',
      '6',
    ]);
    assert.deepEqual(floors([label('קומה טיפוסית 04-05', 10, 760, 6)]), [
      '4',
      '5',
    ]);
    assert.deepEqual(floors([label('FLOORS 2, 5 & 7', 10, 760, 6)]), [
      '2',
      '5',
      '7',
    ]);
    assert.deepEqual(floors([label('3RD FLOOR PLAN', 10, 760, 6)]), ['3']);
    assert.deepEqual(floors([label('FLOOR 05-M', 10, 760, 6)]), ['5M']);
    // A part the list does not hold: the floor it is part of.
    assert.deepEqual(floors([label('FLOOR 06-E', 10, 760, 6)]), ['6']);
    assert.deepEqual(floors([label('LEVEL -2', 10, 760, 6)]), ['B2']);
  });

  it('reads a basement and the ground floor as the list writes them', () => {
    assert.deepEqual(floors([label('BASEMENTS 1-2', 10, 760, 6)]), [
      'B1',
      'B2',
    ]);
    assert.deepEqual(floors([label('תקרת מרתף2', 10, 760, 6)]), ['B2']);
    assert.deepEqual(floors([label('GROUND FLOOR', 10, 760, 6)]), ['0']);
    assert.deepEqual(floors([label('תכנית מפלס קרקע', 10, 760, 6)]), ['0']);
    // A ground marker alone is no title.
    assert.equal(floors([label('GF', 10, 760, 6)]), null);
  });

  it('names no floor where nothing names the sheet’s own', () => {
    // A fitting named after a floor, a count, and a section's markers
    // written at several places on the plan.
    assert.equal(floors([label('FLOOR DRAIN 2', 400, 300, 14)]), null);
    assert.equal(floors([label('2 FLOOR DRAINS', 400, 300, 14)]), null);
    assert.equal(
      floors([
        label('BASEMENT (-1)', 400, 300, 8),
        label('BASEMENT (-1)', 700, 300, 8),
        label('GROUND FLOOR', 400, 200, 8),
        label('GROUND FLOOR', 700, 200, 8),
      ]),
      null,
    );
    assert.equal(floors([label('SITE PLAN', 10, 760, 8)]), null);
  });

  it('reads ground as 0 only where the list holds a 0', () => {
    const labels = [
      ...column(['04', '03', '02', '01', 'B1', 'B2'], 20, 600),
      label('GROUND FLOOR', 10, 760, 6),
    ];
    assert.equal(sheetFloorsOf(labels, storeysOf(labels)), null);
  });
});
