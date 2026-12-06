// Routes that must hold on drawings from any office, each on invented
// drawings in at least two conventions and on one that lacks the feature:
// riser tags and their frames, wide lines plotted as outlines, dash patterns,
// slopes written like scales, scale bars, text drawn as lines, and feet.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { statedArea } from '../../src/drawing/area.ts';
import { readSheet } from '../../src/drawing/extract.ts';
import type { Label, Sheet, Stroke } from '../../src/drawing/model.ts';
import {
  buildRuns,
  dashPeriodGap,
  type Run,
  segmentsOf,
} from '../../src/drawing/runs.ts';
import {
  nominalPtPerM,
  readableText,
  sheetScale,
  statedRatios,
} from '../../src/drawing/scale.ts';
import { findTags, tagFrames } from '../../src/drawing/tags.ts';
import {
  FEET_PER_M,
  feetDoc,
  feetTables,
  feetText,
  SF_PER_M2,
  unitsOf,
} from '../../src/output/units.ts';
import { PdfDocument } from '../../src/pdf/document.ts';
import { buildPdf, Content } from '../fixtures/pdf.ts';

const MM = 72 / 25.4;

const label = (
  text: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Label => ({
  text,
  raw: text,
  source: 'shx',
  layer: -1,
  x0,
  y0,
  x1,
  y1,
  vertical: false,
});

const stroke = (pts: number[], layer = 0, width = 0): Stroke => ({
  layer,
  color: 0,
  width,
  dash: '',
  pts,
});

function circle(cx: number, cy: number, r: number, layer: number): Stroke {
  const pts: number[] = [];
  for (let i = 0; i <= 24; i++) {
    const a = (2 * Math.PI * i) / 24;
    pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return stroke(pts, layer);
}

const blank = (over: Partial<Sheet>): Sheet =>
  ({
    page: 1,
    pages: 1,
    width: 1200,
    height: 800,
    layers: [],
    strokes: [],
    fills: [],
    wallBands: [],
    labels: [],
    unreadableText: 0,
    images: 0,
    ...over,
  }) as Sheet;

const ids = (tags: ReturnType<typeof findTags>) =>
  tags.map((t) => `${t.id} ${t.size}`).sort();

describe('riser tags need a frame', () => {
  // Convention one: id over size, both inside one circle. Convention two:
  // the id in a circle on the office's own layer, the size stacked below
  // the circle. A room number in a circle on an architect's layer, and one
  // on a referenced file's layer, with a pipe size just below, are not tags.
  const layers = [
    { name: 'P-RISER', hidden: false },
    { name: 'A-ROOM-IDEN', hidden: false },
    { name: 'ARCH|ROOM-NUMBERS', hidden: false },
  ];
  const sheet = blank({
    layers,
    strokes: [
      circle(100, 100, 12, 0),
      circle(300, 100, 7, 0),
      circle(500, 100, 7, 1),
      circle(700, 100, 7, 2),
    ],
    labels: [
      label('R1', 94, 92, 106, 99),
      label('Ø110', 92, 101, 108, 108),
      label('R2', 294, 96, 306, 103),
      label('Ø75', 293, 107, 307, 114),
      label('12', 495, 96, 505, 103),
      label('Ø160', 492, 107, 508, 114),
      label('14', 695, 96, 705, 103),
      label('Ø50', 693, 107, 707, 114),
    ],
  });

  it('pairs an id and a size in one frame, and beside a frame on its own layer', () => {
    assert.deepEqual(
      ids(findTags(sheet.labels, tagFrames(sheet, { xrefs: true }))),
      ['R1 Ø110', 'R2 Ø75'],
    );
  });

  it("pairs an id and a size in one frame on a referenced file's layer", () => {
    // A consultant's whole plan referenced into the sheet: size over id in
    // one circle, the circle on a layer whose name holds a bar.
    const xref = blank({
      layers: [{ name: 'PLUMBING|TAGS', hidden: false }],
      strokes: [circle(100, 100, 12, 0)],
      labels: [label('Ø125', 92, 92, 108, 99), label('3', 97, 101, 103, 108)],
    });
    assert.deepEqual(
      ids(findTags(xref.labels, tagFrames(xref, { xrefs: true }))),
      ['3 Ø125'],
    );
  });

  it('pairs an id and a size in a box drawn as four separate lines', () => {
    // An export that explodes a split tag box into lines: top, sides and
    // bottom, and the line between the id's cell and the size's. Three
    // sides alone make no box.
    const box = (x: number, open = false): Stroke[] => [
      stroke([x, 90, x + 26, 90]),
      stroke([x, 90, x, 116]),
      stroke([x + 26, 90, x + 26, 116]),
      stroke([x, 103, x + 26, 103]),
      ...(open ? [] : [stroke([x, 116, x + 26, 116])]),
    ];
    const exploded = blank({
      layers: [{ name: 'P-RISER', hidden: false }],
      strokes: [...box(100), ...box(300, true)],
      labels: [
        label('A1', 107, 94, 119, 101),
        label('Ø125', 104, 106, 122, 113),
        label('A2', 307, 94, 319, 101),
        label('Ø110', 304, 106, 322, 113),
      ],
    });
    const frames = tagFrames(exploded, { xrefs: true });
    const found = findTags(exploded.labels, frames);
    assert.deepEqual(ids(found), ['A1 Ø125']);
    assert.equal(found[0]?.frame?.shape, '4 corners');
  });

  it('leaves out numbers in circles on architect and referenced layers', () => {
    const all = ids(findTags(sheet.labels));
    assert.deepEqual(all, ['12 Ø160', '14 Ø50', 'R1 Ø110', 'R2 Ø75']);
  });

  it('finds no tag on a sheet that draws no frames, unless loose', () => {
    const bare = blank({ layers, labels: sheet.labels });
    assert.deepEqual(
      findTags(bare.labels, tagFrames(bare, { xrefs: true })),
      [],
    );
    assert.equal(findTags(bare.labels).length, 4);
  });
});

/** A wide line plotted as two hairline triangles, as some exports do. */
function triangulated(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
): Stroke[] {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const nx = (-(y1 - y0) / length) * (width / 2);
  const ny = ((x1 - x0) / length) * (width / 2);
  const a = [x0 + nx, y0 + ny];
  const b = [x0 - nx, y0 - ny];
  const c = [x1 + nx, y1 + ny];
  const d = [x1 - nx, y1 - ny];
  return [stroke([...a, ...b, ...c, ...a]), stroke([...b, ...c, ...d, ...b])];
}

const lengths = (runs: Run[]) =>
  runs.map((r) => Math.round(r.length * 10) / 10).sort((p, q) => q - p);

describe('a wide line plotted as its outline is one line', () => {
  it('reads a triangulated outline as its centre line, diagonal dropped', () => {
    const centres: number[] = [];
    const segs = segmentsOf(triangulated(0, 0, 100, 0, 5), {
      bandOutlines: true,
      centres,
    });
    assert.equal(segs.length, 4);
    assert.deepEqual(Array.from(segs).map(Math.round), [0, 0, 100, 0]);
    // The centre line read is handed back, so a caller can count it.
    assert.deepEqual(centres.map(Math.round), [0, 0, 100, 0]);
  });

  it('reads a plain four-sided outline the same, and two dashes sharing an end', () => {
    const box = stroke([0, -2, 60, -2, 60, 2, 0, 2, 0, -2]);
    const next = stroke([60, -2, 120, -2, 120, 2, 60, 2]);
    const runs = buildRuns(segmentsOf([box, next], { bandOutlines: true }), {
      gap: 1,
    });
    assert.deepEqual(lengths(runs), [120]);
  });

  it('reads an outline mitred where the line bends, and one a plotter rounded', () => {
    // An L of a band 2 points wide: each leg's outline is cut on the
    // diagonal at the bend, so neither is a rectangle; each is split into
    // its two triangles.
    const leg = (pts: number[]) => {
      const [a, b, c, d] = [0, 2, 4, 6].map((i) => pts.slice(i, i + 2));
      return [
        stroke([
          ...(a as number[]),
          ...(b as number[]),
          ...(c as number[]),
          ...(a as number[]),
        ]),
        stroke([
          ...(a as number[]),
          ...(c as number[]),
          ...(d as number[]),
          ...(a as number[]),
        ]),
      ];
    };
    const ell = [
      // Along x from 0 to the bend at 100, then up along y to 160.
      ...leg([0, -1, 101, -1, 99, 1, 0, 1]),
      ...leg([101, -1, 101, 160, 99, 160, 99, 1]),
    ];
    const centres: number[] = [];
    const runs = buildRuns(segmentsOf(ell, { bandOutlines: true, centres }), {
      gap: 1,
    });
    assert.equal(centres.length, 8);
    assert.deepEqual(lengths(runs), [160, 100]);
    // A side leaning a grid step at one end, as a 600 dpi plot rounds it.
    const leaning = [stroke([0, -1, 100, -1, 100, 1, 0, 1.12, 0, -1])];
    assert.equal(segmentsOf(leaning, { bandOutlines: true }).length, 4);
  });

  it('reads an outline with another meeting it at a tee', () => {
    // A drop 2 points wide leaves a main 2 points wide: its end cap lies
    // just inside the main's outline, and its sides go on out.
    const main = stroke([0, -1, 100, -1, 100, 1, 0, 1, 0, -1]);
    const drop = stroke([49, 0.5, 51, 0.5, 51, 60, 49, 60, 49, 0.5]);
    const centres: number[] = [];
    segmentsOf([main, drop], { bandOutlines: true, centres });
    assert.equal(centres.length, 8);
  });

  it('keeps a thick-lined box, a wide box and plain lines as they are', () => {
    const thick = [stroke([0, 0, 60, 0, 60, 4, 0, 4, 0, 0], 0, 2)];
    assert.equal(segmentsOf(thick, { bandOutlines: true }).length, 16);
    const wide = [stroke([0, 0, 60, 0, 60, 20, 0, 20, 0, 0])];
    assert.equal(segmentsOf(wide, { bandOutlines: true }).length, 16);
    // A short box crossed by both diagonals is a symbol: a shaft or a void.
    const crossed = [
      stroke([0, 0, 20, 0, 20, 4, 0, 4, 0, 0]),
      stroke([0, 0, 20, 4]),
      stroke([0, 4, 20, 0]),
    ];
    assert.equal(segmentsOf(crossed, { bandOutlines: true }).length, 24);
    // A long band with a narrower line drawn along its middle is still a
    // line: the narrow piece is no mark, and is read as its own centre.
    const overdrawn = [
      stroke([0, 0, 200, 0, 200, 4, 0, 4, 0, 0]),
      stroke([0, 0, 200, 4]),
      stroke([90, 1, 90, 3, 96, 3, 96, 1, 90, 1]),
    ];
    const centres: number[] = [];
    segmentsOf(overdrawn, { bandOutlines: true, centres });
    assert.deepEqual(
      [
        centres.length,
        ...[centres[0], centres[2]].sort((x, y) => (x ?? 0) - (y ?? 0)),
        centres[1],
        centres[3],
      ],
      [8, 0, 200, 2, 2],
    );
    // A narrow box with an arrow drawn inside it is a symbol too.
    const marked = [
      stroke([0, 0, 40, 0, 40, 8, 0, 8, 0, 0]),
      stroke([5, 4, 35, 4]),
      stroke([35, 4, 31, 2]),
    ];
    assert.equal(segmentsOf(marked, { bandOutlines: true }).length, 24);
    const lines = [stroke([0, 0, 100, 0]), stroke([0, 10, 100, 10])];
    assert.deepEqual(
      Array.from(segmentsOf(lines, { bandOutlines: true })),
      Array.from(segmentsOf(lines)),
    );
  });
});

/** Dashes along y, `dash` long with `gap` between, from 0 to `to`. */
function dashed(x: number, to: number, dash: number, gap: number): Stroke[] {
  const out: Stroke[] = [];
  for (let y = 0; y + dash <= to; y += dash + gap)
    out.push(stroke([x, y, x, y + dash]));
  return out;
}

describe('a style learns its join gap from its own dash pattern', () => {
  const gap = 8 * MM;
  it('learns a break past the default, on two lines or more', () => {
    // A dash-dot whose dot is too small to keep breaks 11 mm on paper.
    const pattern = [
      ...dashed(0, 600, 30, 11 * MM),
      ...dashed(100, 600, 30, 11 * MM),
    ];
    const learned = dashPeriodGap(segmentsOf(pattern), gap);
    assert.ok(learned !== null && learned > 11 * MM && learned < 13 * MM);
    const runs = buildRuns(segmentsOf(pattern), { gap: learned });
    assert.equal(runs.length, 2);
  });

  it('learns nothing where the default joins every break, or on one line', () => {
    const tight = [
      ...dashed(0, 600, 30, 3 * MM),
      ...dashed(100, 600, 30, 3 * MM),
    ];
    assert.equal(dashPeriodGap(segmentsOf(tight), gap), null);
    assert.equal(
      dashPeriodGap(segmentsOf(dashed(0, 900, 30, 11 * MM)), gap),
      null,
    );
  });

  it('learns nothing from a row of pieces spaced wider than a letter break', () => {
    // Desks 30 points long, 18 mm apart, in two rows: regular, but no dash.
    const desks = [
      ...dashed(0, 900, 30, 18 * MM),
      ...dashed(100, 900, 30, 18 * MM),
    ];
    assert.equal(dashPeriodGap(segmentsOf(desks), gap), null);
  });

  it('learns nothing from one fitting drawn in each of a row of risers', () => {
    // Ten risers, each broken once by the same fitting 10 mm long: every
    // break agrees, but no line repeats it, so it is no dash pattern.
    const risers: Stroke[] = [];
    for (let k = 0; k < 10; k++) {
      const x = k * 60;
      risers.push(stroke([x, 0, x, 100]), stroke([x, 100 + 10 * MM, x, 300]));
    }
    assert.equal(dashPeriodGap(segmentsOf(risers), gap), null);
  });

  it('learns nothing from breaks that do not repeat', () => {
    const ragged: Stroke[] = [];
    let y = 0;
    for (const b of [24, 40, 31, 55, 27, 46, 36, 60, 25, 50, 33])
      for (const x of [0, 100]) {
        ragged.push(stroke([x, y, x, y + 20]));
        y += x ? 20 + b : 0;
      }
    assert.equal(dashPeriodGap(segmentsOf(ragged), gap), null);
  });

  it('learns nothing from a few repeats on each line, as rows of doors', () => {
    // Four doors a row, each marked by a piece 21 mm long, walls 11 mm
    // between: breaks and pieces agree, but no line repeats them for long.
    const doors: Stroke[] = [];
    for (const x of [0, 100, 200, 300])
      doors.push(...dashed(x, 4 * 32 * MM, 21 * MM, 11 * MM));
    assert.equal(dashPeriodGap(segmentsOf(doors), gap), null);
  });

  it('learns nothing from a riser diagram, broken at each floor', () => {
    // Two risers, each stopping at every floor 50 points apart where it
    // turns into a branch: the breaks and spans repeat, but every end meets
    // a piece of the same style, so no dash is seen.
    const floors: Stroke[] = [];
    for (const x of [0, 200])
      for (let k = 0; k < 8; k++) {
        const y = k * (50 + 11 * MM);
        floors.push(stroke([x, y, x, y + 50]));
        floors.push(stroke([x, y + 50, x + 40, y + 50]));
        floors.push(stroke([x - 40, y, x, y]));
      }
    assert.equal(dashPeriodGap(segmentsOf(floors), gap), null);
  });

  it('learns nothing from like breaks between spans of many lengths', () => {
    // A line broken 10 mm wherever a column stands on its grid: the breaks
    // agree, the spans between them do not, so it is no linetype.
    const spans = [40, 95, 22, 160, 61, 130, 33];
    const columns: Stroke[] = [];
    for (const x of [0, 100]) {
      let y = 0;
      for (const s of spans) {
        columns.push(stroke([x, y, x, y + s]));
        y += s + 10 * MM;
      }
    }
    assert.equal(dashPeriodGap(segmentsOf(columns), gap), null);
  });
});

describe('a slope is not a scale', () => {
  const ratios = (...texts: string[]) =>
    statedRatios(
      blank({
        labels: texts.map((t, i) =>
          label(t, 10, 10 + i * 30, 200, 20 + i * 30),
        ),
      }),
    );
  it('reads 1:N after a slope word as a fall, in several conventions', () => {
    assert.deepEqual(ratios('SCALE 1:50', 'FALL: 1:80', 'FALL: 1:80'), [50]);
    assert.deepEqual(ratios('SCALE 1:100', 'GRADIENT 1 : 40'), [100]);
    assert.deepEqual(ratios('SCALE 1:100', 'Slope 1/60'), [100]);
    assert.deepEqual(ratios('קנ"מ 1:50', 'שיפוע 1:50', 'שיפוע 1:80'), [50]);
    assert.deepEqual(ratios('SCALE 1:100', 'PIPE @ 1:60'), [100]);
  });
  it('still reads a scale caption with no slope beside it', () => {
    assert.deepEqual(ratios('SCALE 1:50'), [50]);
    assert.deepEqual(ratios('FALL 2%'), []);
  });
});

describe('a scale bar needs numbers or its ratio at its ends', () => {
  /**
   * A bar of five cells, alternate cells ticked, with captions at its ends.
   * The scale caption sits far off, or right after the bar's end.
   */
  const bar = (
    caption: string,
    ptPerUnit: number,
    units: number,
    ends: [string, string] | null,
    captionAtEnd = false,
  ) => {
    const length = ptPerUnit * units;
    const c = captionAtEnd
      ? new Content().text(caption, 44 + length, 82, 6)
      : new Content().text(caption, 40, 20);
    c.line(40, 80, 40 + length, 80).line(40, 86, 40 + length, 86);
    const cell = length / 5;
    for (let i = 0; i < 5; i += 2)
      for (const offset of [0.25, 0.5, 0.75]) {
        const x = 40 + (i + offset) * cell;
        c.line(x, 81, x, 85);
      }
    if (ends) c.text(ends[0], 36, 72, 6).text(ends[1], 40 + length - 8, 72, 6);
    return sheetScale(
      readSheet(
        PdfDocument.open(buildPdf([{ width: 900, height: 400, content: c }])),
        0,
      ),
    );
  };

  it('reads a metric bar with 0 and a number at its ends', () => {
    const scale = bar('SCALE 1:100', nominalPtPerM(100), 5, ['0', '5']);
    assert.equal(scale.basis, 'bar');
    assert.equal(scale.bar?.shown, '5 m');
  });

  it('reads a bar in feet on a sheet scaled in feet and inches', () => {
    const scale = bar(`SCALE 1/8" = 1'-0"`, nominalPtPerM(96) * 0.3048, 16, [
      '0',
      "16'",
    ]);
    assert.equal(scale.ratio, 96);
    assert.equal(scale.basis, 'bar');
    assert.equal(scale.bar?.shown, '16 ft');
  });

  it('reads a bar captioned only by its ratio at its end', () => {
    // Some offices number no cell: the scale is written where the bar ends.
    const scale = bar('1 : 100', nominalPtPerM(100), 5, null, true);
    assert.equal(scale.basis, 'bar');
    assert.equal(scale.bar?.shown, '5 m');
  });

  it('takes no unlabelled ruling for a bar', () => {
    const scale = bar('SCALE 1:100', nominalPtPerM(100), 5, null);
    assert.equal(scale.basis, 'label');
    assert.equal(scale.bar, undefined);
  });
});

describe('text drawn as lines', () => {
  it('says the sheet holds no readable text, not that it states no scale', () => {
    assert.equal(
      readableText(blank({ labels: [label('F', 0, 0, 5, 5)] })),
      false,
    );
    assert.equal(
      readableText(blank({ labels: [label('SCALE 1:50', 0, 0, 50, 5)] })),
      true,
    );
    assert.equal(
      readableText(blank({ labels: [label('קנה מידה 1:50', 0, 0, 50, 5)] })),
      true,
    );
  });
});

describe('feet', () => {
  it('reads areas in square feet as well as square metres', () => {
    assert.ok(
      Math.abs((statedArea('OFFICE 135 SF') ?? 0) - 135 / SF_PER_M2) < 1e-9,
    );
    assert.ok(
      Math.abs((statedArea('1,200 sq. ft.') ?? 0) - 1200 / SF_PER_M2) < 1e-9,
    );
    assert.ok(Math.abs((statedArea('135 ft²') ?? 0) - 135 / SF_PER_M2) < 1e-9);
    assert.equal(statedArea('12.5 m²'), 12.5);
    assert.equal(statedArea('SF-1 supply fan'), null);
    assert.equal(statedArea('ROOM 101'), null);
  });

  it('restates lengths and areas, and leaves ratios and millimetres', () => {
    assert.equal(
      feetText('544 m in 2 systems'),
      `${Math.round(544 * FEET_PER_M * 10) / 10} ft in 2 systems`,
    );
    assert.equal(
      feetText('gross 10 m²'),
      `gross ${Math.round(10 * SF_PER_M2 * 10) / 10} SF`,
    );
    assert.equal(
      feetText('1:50, 20 mm on paper, 56.69 pt per m'),
      '1:50, 20 mm on paper, 56.69 pt per m',
    );
    assert.equal(
      feetText("12 מ' ללא קוטר"),
      `${Math.round(12 * FEET_PER_M * 10) / 10} ft ללא קוטר`,
    );
    assert.deepEqual(
      feetDoc({ length_m: 10, columns: ['floor', 'length_m'] }),
      {
        length_ft: 32.8,
        columns: ['floor', 'length_ft'],
      },
    );
    assert.equal(unitsOf(undefined), 'm');
    assert.throws(() => unitsOf('yd'));
  });

  it('writes pipe rows in LF and sums them by LF', () => {
    const [bill] = feetTables(
      [
        {
          name: 'Bill',
          columns: ['description', 'unit', 'quantity', 'labelled_m'],
          rows: [
            ['CW', 'm', 10, 5],
            ['heads', 'each', 12, null],
            [
              'floor total, m',
              'm',
              { formula: 'SUMIF(B2:B3,"m",C2:C3)', value: 10 },
              null,
            ],
          ],
        },
      ],
      'm',
      'unit',
      'quantity',
    );
    assert.deepEqual(bill?.columns, [
      'description',
      'unit',
      'quantity',
      'labelled_ft',
    ]);
    assert.deepEqual(bill?.rows[0], ['CW', 'LF', 32.81, 16.4]);
    assert.deepEqual(bill?.rows[1], ['heads', 'each', 12, null]);
    assert.deepEqual(bill?.rows[2], [
      'floor total, ft',
      'LF',
      { formula: 'SUMIF(B2:B3,"LF",C2:C3)', value: 32.81 },
      null,
    ]);
  });
});
