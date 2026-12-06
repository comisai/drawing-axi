// What is read off a sheet: scale, runs, sizes, tags, symbols and the legend.
// The sample sheet's lengths are chosen in test/fixtures/sample.ts.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pictureShare, readSheet } from '../../src/drawing/extract.ts';
import { readLegend } from '../../src/drawing/legend.ts';
import {
  aroundLevelTag,
  findLevelTags,
  isDepthLabel,
  isLevelLabel,
} from '../../src/drawing/levels.ts';
import type { Fill, Label, Sheet, Stroke } from '../../src/drawing/model.ts';
import { parseColor } from '../../src/drawing/model.ts';
import {
  buildRuns,
  collapseEdgePairs,
  drawnWithin,
  dropShadows,
  type Run,
  segmentsOf,
} from '../../src/drawing/runs.ts';
import {
  nominalPtPerM,
  ScaleUnknown,
  sheetScale,
  statedRatios,
} from '../../src/drawing/scale.ts';
import {
  codeOf,
  type GroupedRun,
  nominalSize,
  pipeSize,
  type SizeLabel,
  sizeFamilies,
  sizeLabels,
  sizeOf,
  sizeRuns,
} from '../../src/drawing/sizes.ts';
import { renderSvg } from '../../src/drawing/svg.ts';
import { groupSymbols } from '../../src/drawing/symbols.ts';
import { findTags } from '../../src/drawing/tags.ts';
import { PdfDocument } from '../../src/pdf/document.ts';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { COLORS, EXPECT, PT_PER_M } from '../fixtures/sample.ts';
import { sampleSheet } from '../helpers.ts';

const MM = 72 / 25.4;
const sheet = sampleSheet();
const inPlan = (s: Stroke) =>
  Math.max(...s.pts.filter((_, i) => i % 2 === 0)) < 1000;
const layerStrokes = (name: string, color?: number): Stroke[] => {
  const index = sheet.layers.findIndex((l) => l.name === name);
  return sheet.strokes.filter(
    (s) =>
      s.layer === index &&
      inPlan(s) &&
      (color === undefined || s.color === color),
  );
};
const runsOf = (name: string, color?: number): Run[] =>
  buildRuns(segmentsOf(layerStrokes(name, color)), { gap: 8 * MM }).filter(
    (r) => r.length >= 6 * MM,
  );
const metres = (runs: Run[]) =>
  runs.reduce((s, r) => s + r.length, 0) / PT_PER_M;
const near = (actual: number, expected: number, what: string) =>
  assert.ok(
    Math.abs(actual - expected) < 0.01,
    `${what}: ${actual} is not ${expected}`,
  );

const stroke = (pts: number[]): Stroke => ({
  layer: 0,
  color: 0,
  width: 1,
  dash: '',
  pts,
});

/** A closed ring of chords, the shape a flattened curve arrives as. */
function circlePts(cx: number, cy: number, r: number, n = 32): number[] {
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (2 * Math.PI * i) / n;
    pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return pts;
}

function rectPts(cx: number, cy: number, w: number, h: number): number[] {
  const x0 = cx - w / 2;
  const y0 = cy - h / 2;
  const x1 = cx + w / 2;
  const y1 = cy + h / 2;
  return [x0, y0, x1, y0, x1, y1, x0, y1, x0, y0];
}

function hatchStrokes(cx: number, cy: number, r: number): Stroke[] {
  return [-6, -3, 0, 3, 6].map((offset) => {
    const half = Math.sqrt(r * r - offset * offset);
    return stroke([cx - half, cy + offset, cx + half, cy + offset]);
  });
}

/** One open quarter-arc. Four of these, meeting at the ends, are one circle. */
function quarter(cx: number, cy: number, r: number, start: number): number[] {
  const pts: number[] = [];
  for (let i = 0; i <= 8; i++) {
    const a = start + (Math.PI / 2) * (i / 8);
    pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return pts;
}

/** Four cubic quarters, flattened with the reader's eight steps per curve. */
function bezierCircle(cx: number, cy: number, r: number): number[] {
  const k = 0.5522847498 * r;
  const right = { x: cx + r, y: cy };
  const corners = [
    {
      x: cx + r,
      y: cy,
      c1x: cx + r,
      c1y: cy + k,
      c2x: cx + k,
      c2y: cy + r,
      ex: cx,
      ey: cy + r,
    },
    {
      x: cx,
      y: cy + r,
      c1x: cx - k,
      c1y: cy + r,
      c2x: cx - r,
      c2y: cy + k,
      ex: cx - r,
      ey: cy,
    },
    {
      x: cx - r,
      y: cy,
      c1x: cx - r,
      c1y: cy - k,
      c2x: cx - k,
      c2y: cy - r,
      ex: cx,
      ey: cy - r,
    },
    {
      x: cx,
      y: cy - r,
      c1x: cx + k,
      c1y: cy - r,
      c2x: cx + r,
      c2y: cy - k,
      ex: cx + r,
      ey: cy,
    },
  ];
  const pts = [right.x, right.y];
  for (const c of corners) {
    for (let i = 1; i <= 8; i++) {
      const t = i / 8;
      const u = 1 - t;
      pts.push(
        u * u * u * c.x +
          3 * u * u * t * c.c1x +
          3 * u * t * t * c.c2x +
          t * t * t * c.ex,
        u * u * u * c.y +
          3 * u * u * t * c.c1y +
          3 * u * t * t * c.c2y +
          t * t * t * c.ey,
      );
    }
  }
  return pts;
}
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
  vertical: y1 - y0 > (x1 - x0) * 1.2,
});
const run = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  group = 0,
): GroupedRun => {
  const length = Math.hypot(x1 - x0, y1 - y0);
  return { x0, y0, x1, y1, length, parts: 1, drawn: [0, length], group };
};

describe('scale', () => {
  it('reads the stated ratio and refines it from the scale bar', () => {
    const scale = sheetScale(sheet);
    assert.equal(scale.ratio, 100);
    assert.equal(scale.basis, 'bar');
    near(scale.ptPerM, PT_PER_M, 'points per metre');
    assert.equal(scale.bar?.metres, 10);
    assert.equal(scale.bar?.cells, 10);
    assert.ok(Math.abs(scale.ptPerM / nominalPtPerM(100) - 0.98) < 1e-6);
  });

  it('falls back to the stated ratio where there is no bar', () => {
    const scale = sheetScale(sampleSheet({}, 1));
    assert.equal(scale.ratio, 50);
    assert.equal(scale.basis, 'label');
    near(scale.ptPerM, nominalPtPerM(50), 'points per metre');
  });

  it('takes a ratio or a measured factor from the caller', () => {
    assert.equal(sheetScale(sheet, { ratio: 200 }).ratio, 200);
    const measured = sheetScale(sheet, { ptPerM: 30 });
    assert.equal(measured.basis, 'flag');
    assert.equal(measured.ptPerM, 30);
  });

  it('says so when the sheet states no scale', () => {
    const bare: Sheet = { ...sheet, labels: [] };
    assert.deepEqual(statedRatios(bare), []);
    assert.throws(() => sheetScale(bare), ScaleUnknown);
  });

  it('prefers the ratio beside a scale caption to ratios of details', () => {
    const labels = [
      label('1:20', 100, 100, 130, 110),
      label('1:20', 300, 100, 330, 110),
      label('1:20', 500, 100, 530, 110),
      label('SCALE', 900, 800, 940, 810),
      label('1:100', 950, 800, 990, 810),
    ];
    assert.equal(statedRatios({ ...sheet, labels })[0], 100);
  });

  it('reads complete imperial equations and rejects incomplete dimensions', () => {
    for (const [caption, ratio] of [
      [`Scale 3/16" = 1'-0"`, 64],
      ['1 1/2\u2033 = 1\u2032', 8],
      [`1" = 20'`, 240],
      [`0.125" = 1'`, 96],
      [`1/4" = 1'-6"`, 72],
      [`0" = 1'`, null],
      [`1/0" = 1'`, null],
      [`1/16 " pipe`, null],
      [`1/8" = 1'-`, null],
      [`VISUAL SCALE 1/8" = 1'-0"`, null],
    ] as const) {
      const labels = [label(caption, 30, 20, 180, 28)];
      assert.deepEqual(
        statedRatios({ ...sheet, labels }),
        ratio ? [ratio] : [],
        caption,
      );
    }
  });

  it('does not read pipe sizes in inches as a scale', () => {
    const labels = [
      ...Array.from({ length: 40 }, (_, k) =>
        label('1/2"', 100 + k * 20, 100, 115 + k * 20, 110),
      ),
      label('1 1/2"', 100, 300, 130, 310),
      label('\u00d81/4\u2033', 200, 300, 230, 310),
      label('3/1/2', 300, 300, 330, 310),
      label('1/2', 400, 300, 420, 310),
      label('1 : 100', 950, 800, 990, 810),
    ];
    assert.deepEqual(statedRatios({ ...sheet, labels }), [100]);
  });

  it('prefers the title block to a template bar caption', () => {
    // The title block's caption comes out of the PDF in pieces, right to
    // left, and the sheet template carries a bar captioned VISUAL SCALE 1:50.
    const labels = [
      label('\u05de', 640, 700, 644, 710),
      label('"', 646, 700, 648, 710),
      label('\u05e7\u05e0', 650, 700, 658, 710),
      label(' 1 : 100', 600, 716, 632, 730),
      label('VISUAL SCALE 1:50', 200, 760, 270, 770),
    ];
    assert.equal(statedRatios({ ...sheet, labels })[0], 100);
    const bare = [
      label('1 : 100', 950, 800, 990, 810),
      label('GRAPHIC SCALE 1:50', 330, 760, 400, 770),
    ];
    assert.deepEqual(statedRatios({ ...sheet, labels: bare }), [100]);
    // A graphic bar is not a scale, even when the sheet states nothing else.
    const alone = [label('VISUAL SCALE 1:50', 200, 760, 270, 770)];
    assert.deepEqual(statedRatios({ ...sheet, labels: alone }), []);
    assert.throws(
      () => sheetScale({ ...sheet, labels: alone }),
      (error: unknown) => {
        assert.ok(error instanceof ScaleUnknown);
        assert.equal(error.bar, 'VISUAL SCALE 1:50');
        return true;
      },
    );
    // The ratio printed beside the bar caption, not in it, is still the bar's.
    const split = [
      label('VISUAL SCALE', 200, 760, 270, 770),
      label('1:50', 280, 760, 310, 770),
      label('SCALE', 900, 800, 940, 810),
      label('1:100', 950, 800, 990, 810),
    ];
    assert.deepEqual(statedRatios({ ...sheet, labels: split }), [100]);
  });

  it('prefers the ratio nearest the largest view and reports the others', () => {
    const hatch = (x0: number, y0: number, x1: number, y1: number) => {
      const strokes: Stroke[] = [];
      for (let y = y0; y <= y1; y += 24)
        for (let x = x0; x < x1; x += 36)
          strokes.push(stroke([x, y, Math.min(x + 24, x1), y]));
      return strokes;
    };
    const labels = [
      label('SCALE 1:50', 280, 494, 360, 506),
      label('SCALE 1:25', 980, 224, 1060, 236),
      label('SCALE 1:25', 980, 424, 1060, 436),
      label('VISUAL SCALE 1:10', 1080, 734, 1200, 746),
      label('As indicated', 880, 754, 980, 766),
    ];
    const drawn: Sheet = {
      ...sheet,
      width: 1400,
      height: 900,
      fills: [],
      labels,
      strokes: [
        ...hatch(80, 80, 680, 460),
        ...hatch(1000, 80, 1180, 200),
        ...hatch(1000, 280, 1180, 400),
        stroke([30, 30, 1330, 30]),
        stroke([1330, 30, 1330, 800]),
        stroke([1330, 800, 30, 800]),
        stroke([30, 800, 30, 30]),
      ],
    };
    const scale = sheetScale(drawn);
    assert.equal(scale.ratio, 50);
    assert.deepEqual(scale.stated, [50, 25]);
    assert.equal(scale.conflict, 'the sheet also states 1:25');
  });

  it('ranks a caption naming a detail or section below the plan, however near', () => {
    const strokes: Stroke[] = [];
    for (let y = 300; y <= 500; y += 24)
      for (let x = 300; x < 700; x += 36)
        strokes.push(stroke([x, y, x + 24, y]));
    const drawn = (caption: string): Sheet => ({
      ...sheet,
      width: 1400,
      height: 900,
      fills: [],
      strokes,
      labels: [
        // Far from the drawn view, by the title block.
        label('Scale 1:100', 1200, 850, 1280, 860),
        // Right under the drawn view.
        label(caption, 300, 510, 460, 520),
      ],
    });
    for (const caption of [
      'Detail K2 | Scale 1:20',
      'DETAIL A  SCALE 1:20',
      'SECTION A-A  SCALE 1:20',
      'Enlarged plan, scale 1:20',
      'TYPICAL CONNECTION SCALE 1:20',
      'פרט 3 קנ"מ 1:20',
      'חתך א-א קנ"מ 1:20',
      'הגדלה קנ"מ 1:20',
    ]) {
      const scale = sheetScale(drawn(caption));
      assert.equal(scale.ratio, 100, caption);
      assert.deepEqual(scale.stated, [100, 20], caption);
      assert.equal(scale.conflict, 'the sheet also states 1:20', caption);
    }
    // A plain view caption nearer the view still wins on distance.
    assert.equal(sheetScale(drawn('PLAN SCALE 1:20')).ratio, 20);
  });

  it('does not take a field of paving hatch for the scale bar', () => {
    // A paving hatch inside the plan: rows of alternating filled cells, each
    // band 2 m long at 102.4% of the stated scale, banded by full lines.
    const cell = (nominalPtPerM(100) * 2 * 1.024) / 10;
    const strokes = [...sheet.strokes];
    const fills = [...sheet.fills];
    for (let row = 0; row <= 4; row++)
      strokes.push(
        stroke([100, 600 + row * 4, 100 + cell * 10, 600 + row * 4]),
      );
    for (let row = 0; row < 4; row++)
      for (let i = 0; i < 10; i++)
        if ((i + row) % 2 === 0)
          fills.push({
            layer: -1,
            color: 0,
            x0: 100 + i * cell,
            y0: 600 + row * 4,
            x1: 100 + (i + 1) * cell,
            y1: 604 + row * 4,
            area: cell * 4,
          });
    // Put the field first, so a tie would take it.
    const scale = sheetScale({
      ...sheet,
      strokes: strokes.reverse(),
      fills: fills.reverse(),
    });
    assert.equal(scale.bar?.metres, 10);
    assert.ok(Math.abs(scale.ptPerM / nominalPtPerM(100) - 0.98) < 1e-6);
  });

  it('does not take a ruled table for a scale bar', () => {
    // Two equal lines ten metres long with evenly spread ink between them.
    const strokes = [
      stroke([100, 100, 383.4, 100]),
      stroke([100, 110, 383.4, 110]),
    ];
    for (let x = 105; x < 380; x += 6) strokes.push(stroke([x, 103, x, 107]));
    const scale = sheetScale({
      ...sheet,
      strokes,
      fills: [],
      labels: [label('1:100', 10, 10, 40, 20)],
    });
    assert.equal(scale.basis, 'label');
  });

  it('does not take a pipe bundle for a scale bar, and still reads a labelled one', () => {
    const cell = nominalPtPerM(100);
    const length = 5 * cell;
    const band = (pipes: boolean, labelled: boolean) => {
      const c = new Content().text('SCALE 1:100', 40, 20);
      c.line(40, 80, 40 + length, 80).line(40, 86, 40 + length, 86);
      for (let i = 0; i < 5; i += 2)
        for (const offset of [0.25, 0.5, 0.75]) {
          const x = 40 + (i + offset) * cell;
          c.line(x, 81, x, 85);
        }
      if (pipes)
        for (const y of [81.2, 82.4, 83.6, 84.8]) c.line(40, y, 40 + length, y);
      if (labelled) c.text('0', 36, 72, 6).text('5m', 40 + length - 8, 72, 6);
      return readSheet(
        PdfDocument.open(buildPdf([{ width: 800, height: 400, content: c }])),
        0,
      );
    };
    // The same cells, with pipes running through them, are not a bar.
    const bundle = sheetScale(band(true, false));
    assert.equal(bundle.basis, 'label');
    assert.equal(bundle.bar, undefined);
    // Without the pipes and without numbers at its ends, the cells are
    // ruling, not a bar: a bar's ends are numbered.
    const clean = sheetScale(band(false, false));
    assert.equal(clean.basis, 'label');
    assert.equal(clean.bar, undefined);
    // A printed 0 or a unit at an end keeps a bar even when pipes cross it.
    const labelled = sheetScale(band(true, true));
    assert.equal(labelled.basis, 'bar');
    assert.equal(labelled.bar?.metres, 5);
  });

  it('confirms a shrunk bar from a bare dimension with oblique ticks or arrowheads', () => {
    const ptm = nominalPtPerM(50) * 0.953;
    const drawn = (mark: 'tick' | 'arrow' | 'none', text: string) => {
      const c = new Content().text('SCALE 1:50', 40, 20);
      const bl = 5 * ptm;
      c.line(40, 200, 40 + bl, 200).line(40, 206, 40 + bl, 206);
      for (let k = 0; k < 10; k += 2)
        for (const offset of [0.25, 0.5, 0.75]) {
          const x = 40 + (k + offset) * (bl / 10);
          c.line(x, 201, x, 205);
        }
      c.text('0', 36, 190, 6).text('5m', 40 + bl - 10, 190, 6);
      const x0 = 40;
      const x1 = x0 + 2.9 * ptm;
      c.line(x0, 280, x1, 280).text(text, (x0 + x1) / 2 - 10, 272, 8);
      if (mark === 'tick') {
        c.line(x0 - 4, 284, x0 + 4, 276).line(x1 - 4, 284, x1 + 4, 276);
      } else if (mark === 'arrow') {
        c.line(x0, 280, x0 - 10, 277)
          .line(x0, 280, x0 - 10, 283)
          .line(x1, 280, x1 + 10, 277)
          .line(x1, 280, x1 + 10, 283);
      }
      return sheetScale(
        readSheet(
          PdfDocument.open(buildPdf([{ width: 900, height: 400, content: c }])),
          0,
        ),
      );
    };
    const metres = drawn('tick', '2.90');
    assert.equal(metres.basis, 'bar');
    assert.equal(metres.bar?.dimensionLabel, '2.90');
    near(metres.ptPerM, nominalPtPerM(50) * 0.953, 'bare metres');
    const centimetres = drawn('tick', '290');
    assert.equal(centimetres.basis, 'bar');
    assert.equal(centimetres.bar?.dimensionLabel, '290');
    const arrows = drawn('arrow', '2.90');
    assert.equal(arrows.basis, 'bar');
    assert.equal(arrows.bar?.dimensionLabel, '2.90');
    const bare = drawn('none', '2.90');
    assert.equal(bare.basis, 'label');
    assert.equal(bare.bar?.dimensionLabel, undefined);
  });
});

describe('runs', () => {
  it('joins plotted dashes into runs and measures them end to end', () => {
    const sewer = runsOf('SEWER');
    assert.equal(sewer.length, 4);
    near(metres(sewer), EXPECT.sewer.total, 'sewer');
    near((sewer[0] as Run).length / PT_PER_M, 20, 'the longest sewer run');
    assert.ok((sewer[0] as Run).parts > 30, 'made of many dashes');
  });

  it('bridges the breaks left for linetype letters and inline labels', () => {
    const fire = runsOf('FIRE');
    assert.equal(fire.length, 1);
    near(metres(fire), EXPECT.fire.total, 'fire');
    const water = runsOf('WATER', COLORS.water);
    assert.equal(water.length, 1);
    near(metres(water), EXPECT.water.total, 'water');
  });

  it('keeps runs that meet at a corner apart', () => {
    const runs = buildRuns(
      segmentsOf([stroke([0, 0, 100, 0]), stroke([100, 0, 100, 60])]),
      { gap: 20 },
    );
    assert.deepEqual(
      runs.map((r) => Math.round(r.length)),
      [100, 60],
    );
  });

  it('does not let a dot at a corner merge the two runs', () => {
    const runs = buildRuns(
      segmentsOf([
        stroke([0, 0, 100, 0]),
        stroke([100, 0, 100.1, 0.1]),
        stroke([100, 0, 100, 60]),
      ]),
      { gap: 20 },
    );
    assert.deepEqual(
      runs.map((r) => Math.round(r.length)),
      [100, 60],
    );
  });

  it('counts a line drawn twice once', () => {
    const runs = buildRuns(
      segmentsOf([stroke([0, 0, 100, 0]), stroke([100, 0, 0, 0])]),
      { gap: 5 },
    );
    assert.equal(runs.length, 1);
    assert.equal(Math.round((runs[0] as Run).length), 100);
  });

  it('leaves parallel lines and far pieces apart', () => {
    const runs = buildRuns(
      segmentsOf([
        stroke([0, 0, 100, 0]),
        stroke([0, 5, 100, 5]),
        stroke([200, 0, 300, 0]),
      ]),
      { gap: 20 },
    );
    assert.equal(runs.length, 3);
  });

  it('joins across a wider break only where a linetype letter sits in it', () => {
    const pieces = segmentsOf([
      stroke([0, 0, 100, 0]),
      stroke([140, 0, 240, 0]),
      stroke([280, 0, 380, 0]),
    ]);
    // Breaks of 40 points are wider than the gap of 25.
    assert.equal(buildRuns(pieces, { gap: 25 }).length, 3);
    const lettered = buildRuns(pieces, {
      gap: 25,
      letterGap: 50,
      letters: [
        { x: 120, y: 1 },
        { x: 260, y: -2 },
      ],
    });
    assert.deepEqual(
      lettered.map((r) => Math.round(r.length)),
      [380],
    );
    // A letter beside the line, or beyond the break, joins nothing.
    assert.equal(
      buildRuns(pieces, {
        gap: 25,
        letterGap: 50,
        letters: [
          { x: 120, y: 30 },
          { x: 50, y: 0 },
        ],
      }).length,
      3,
    );
    // A break wider than the letter gap stays a break.
    assert.equal(
      buildRuns(pieces, { gap: 25, letterGap: 35, letters: [{ x: 120, y: 0 }] })
        .length,
      3,
    );
    // Two pipes side by side with a letter between their staggered ends
    // stay two pipes.
    const sideBySide = buildRuns(
      segmentsOf([stroke([0, 0, 100, 0]), stroke([130, 5, 300, 5])]),
      { gap: 10, letterGap: 60, letters: [{ x: 115, y: 2 }] },
    );
    assert.deepEqual(
      sideBySide.map((r) => Math.round(r.length)).sort((a, b) => a - b),
      [100, 170],
    );
    // A letter where two lines meet at a corner joins nothing.
    assert.equal(
      buildRuns(
        segmentsOf([stroke([0, 0, 100, 0]), stroke([120, 20, 120, 120])]),
        { gap: 5, letterGap: 60, letters: [{ x: 110, y: 5 }] },
      ).length,
      2,
    );
  });

  it('stays quick when every line end is piled on the letters', () => {
    // 6,000 spokes that all stop short of one point, and a letter on it.
    const spokes = [];
    for (let k = 0; k < 6000; k++) {
      const angle = (k / 6000) * Math.PI * 2;
      spokes.push(
        stroke([
          500 + Math.cos(angle) * 10,
          500 + Math.sin(angle) * 10,
          500 + Math.cos(angle) * 200,
          500 + Math.sin(angle) * 200,
        ]),
      );
    }
    const started = performance.now();
    const runs = buildRuns(segmentsOf(spokes), {
      gap: 5,
      letterGap: 60,
      letters: Array.from({ length: 4000 }, () => ({ x: 500, y: 500 })),
    });
    // Without a bound this is 36 million pairs for each of 4,000 letters.
    assert.ok(performance.now() - started < 3000);
    assert.ok(runs.length >= 1);
  });

  it('measures how much of the page pictures cover', () => {
    assert.equal(pictureShare([], 800, 600), 0);
    // Four tiles of a quarter each, one of them drawn twice.
    const tiles = [
      { x0: 0, y0: 0, x1: 400, y1: 300 },
      { x0: 400, y0: 0, x1: 800, y1: 300 },
      { x0: 0, y0: 300, x1: 400, y1: 600 },
      { x0: 0, y0: 300, x1: 400, y1: 600 },
    ];
    assert.equal(pictureShare(tiles, 800, 600), 0.75);
    // A logo in a corner is about a hundredth of the page.
    const logo = pictureShare(
      [{ x0: 700, y0: 540, x1: 780, y1: 590 }],
      800,
      600,
    );
    assert.ok(logo > 0.005 && logo < 0.015, String(logo));
  });

  it('drops a row of linetype letters that rides along a pipe, and keeps real lines', () => {
    // A pipe dashed 30 on, 6 off; a row of letter bars 2 points above it,
    // 3 long every 15; a solid pipe 4 points below; and a second dashed pipe
    // 3 points further down.
    const dashes = (y: number, on: number, off: number, to: number) => {
      const out = [];
      for (let x = 0; x < to; x += on + off)
        out.push(stroke([x, y, Math.min(to, x + on), y]));
      return out;
    };
    const pipe = dashes(100, 30, 6, 360);
    const letters = dashes(98, 3, 12, 360);
    const solid = [stroke([0, 104, 360, 104])];
    const second = dashes(107, 30, 6, 360);
    const built = buildRuns(
      segmentsOf([...pipe, ...letters, ...solid, ...second]),
      { gap: 14 },
    );
    assert.equal(built.length, 4);
    const { kept, dropped } = dropShadows(built);
    assert.equal(dropped, 1);
    assert.deepEqual(
      kept
        .map((r: Run) => Math.round(r.y0))
        .sort((a: number, b: number) => a - b),
      [100, 104, 107],
    );
    // A short run beside a long one is kept when it is drawn as fully.
    const tee = buildRuns(
      segmentsOf([stroke([0, 100, 360, 100]), stroke([100, 102, 160, 102])]),
      { gap: 8 },
    );
    assert.equal(dropShadows(tee).dropped, 0);
  });

  it('knows where a run carries ink', () => {
    const [only] = buildRuns(
      segmentsOf([stroke([0, 0, 40, 0]), stroke([60, 0, 100, 0])]),
      { gap: 30 },
    ) as [Run];
    assert.equal(Math.round(only.length), 100);
    assert.equal(drawnWithin(only, 42, 58), 0);
    assert.equal(drawnWithin(only, 30, 70), 20);
  });

  it('collapses two pipe edges into one centre line and leaves a third line', () => {
    const edge = (x0: number, y0: number, x1: number, y1: number): Run => {
      const length = Math.hypot(x1 - x0, y1 - y0);
      return { x0, y0, x1, y1, length, parts: 1, drawn: [0, length] };
    };
    const pair = collapseEdgePairs([edge(0, 0, 200, 0), edge(0, 4, 200, 4)]);
    assert.equal(pair.joined, 1);
    assert.equal(pair.kept.length, 1);
    near((pair.kept[0] as Run).length, 200, 'centre line');
    near((pair.kept[0] as Run).y0, 2, 'halfway');
    // Drawn the other way, and standing up the sheet.
    const flipped = collapseEdgePairs([
      edge(0, 10, 0, 210),
      edge(5, 210, 5, 10),
    ]);
    assert.equal(flipped.joined, 1);
    assert.equal(flipped.kept.length, 1);
    near((flipped.kept[0] as Run).length, 200, 'vertical centre line');
    // A centre line with two sides, and a pair too far apart, stay.
    assert.equal(
      collapseEdgePairs([
        edge(0, 0, 200, 0),
        edge(0, 4, 200, 4),
        edge(0, 8, 200, 8),
      ]).joined,
      0,
    );
    assert.equal(
      collapseEdgePairs([edge(0, 0, 200, 0), edge(0, 12, 200, 12)]).joined,
      0,
    );
    // The shorter run must cover most of the longer one.
    assert.equal(
      collapseEdgePairs([edge(0, 0, 200, 0), edge(80, 4, 200, 4)]).joined,
      0,
    );
  });

  it('carries each centre line on to the centre line of the pipe it meets', () => {
    const edge = (x0: number, y0: number, x1: number, y1: number): Run => {
      const length = Math.hypot(x1 - x0, y1 - y0);
      return { x0, y0, x1, y1, length, parts: 1, drawn: [0, length] };
    };
    const total = (runs: Run[]) => runs.reduce((t, r) => t + r.length, 0);
    // A corner: the centre line runs 0,2 to 100,2 to 100,102. Each inner
    // edge stops at the other leg's near edge, 2 points short.
    const corner = collapseEdgePairs([
      edge(0, 0, 102, 0),
      edge(102, 0, 102, 102),
      edge(0, 4, 98, 4),
      edge(98, 4, 98, 102),
    ]);
    assert.equal(corner.joined, 2);
    near(total(corner.kept), 200, 'corner');
    // A tee: a branch from the main's middle. The main's near edge comes
    // joined across the branch's opening, and the main stays as drawn.
    const tee = collapseEdgePairs([
      edge(0, 0, 200, 0),
      { ...edge(0, 4, 200, 4), drawn: [0, 98, 102, 200] },
      edge(98, 4, 98, 100),
      edge(102, 4, 102, 100),
    ]);
    near(total(tee.kept), 200 + 98, 'tee');
    const branch = tee.kept.find((r) => r.x0 === r.x1) as Run;
    near(Math.min(branch.y0, branch.y1), 2, 'branch reaches the main');
    // A pipe that stops short of another, and one that runs past it, stay.
    const apart = collapseEdgePairs([
      edge(0, 0, 200, 0),
      edge(0, 4, 200, 4),
      edge(98, 12, 98, 100),
      edge(102, 12, 102, 100),
    ]);
    near(total(apart.kept), 200 + 88, 'apart');
    const past = collapseEdgePairs([
      edge(0, 0, 90, 0),
      edge(0, 4, 90, 4),
      edge(98, 4, 98, 100),
      edge(102, 4, 102, 100),
    ]);
    near(total(past.kept), 90 + 96, 'beside');
  });
});

describe('sizes', () => {
  it('reads the size a label states', () => {
    assert.equal(sizeOf('Ø160-1%'), 'Ø160');
    assert.equal(sizeOf('F-Ø3"'), '3"');
    assert.equal(sizeOf('C.W.2- 3"'), '3"');
    assert.equal(sizeOf('1 1/2"'), '1 1/2"');
    assert.equal(sizeOf('DN100'), 'DN100');
    assert.equal(sizeOf('NOTE 12'), null);
    assert.equal(sizeOf('l=15.90'), null);
  });

  it('tells labels written along runs from sizes written alone', () => {
    const found = sizeLabels(sheet.labels);
    const along = found
      .filter((l) => l.onRun)
      .map((l) => l.size)
      .sort();
    assert.deepEqual(along, ['3"', 'Ø110', 'Ø160', 'Ø200']);
    assert.equal(found.filter((l) => !l.onRun).length, 5, 'the five tag sizes');
  });

  it('sizes runs from labels beside them, and their neighbours in the group', () => {
    const groups = [
      runsOf('SEWER'),
      runsOf('RAIN'),
      runsOf('FIRE'),
      runsOf('WATER', COLORS.water),
    ];
    const all: GroupedRun[] = groups.flatMap((runs, group) =>
      runs.map((r) => ({ ...r, group })),
    );
    const sized = sizeRuns(
      all,
      sizeLabels(sheet.labels).filter((l) => l.onRun),
      { reach: 1.5 * MM },
    );
    const total = (group: number, size: string | null, basis?: string) =>
      sized
        .filter(
          (r) =>
            r.group === group &&
            r.size === size &&
            (basis === undefined || r.basis === basis),
        )
        .reduce((s, r) => s + r.length, 0) / PT_PER_M;
    near(total(0, 'Ø160'), EXPECT.sewer.d160, 'sewer 160');
    near(
      total(0, 'Ø160', 'label'),
      EXPECT.sewer.d160Labelled,
      'sewer 160 by label',
    );
    near(total(0, 'Ø160', 'neighbour'), 10, 'sewer 160 by neighbour');
    near(total(0, 'Ø200'), EXPECT.sewer.d200, 'sewer 200');
    near(total(0, null), EXPECT.sewer.unsized, 'sewer unsized');
    near(total(1, 'Ø110'), EXPECT.rain.d110, 'rain 110');
    // The fire line runs through the middle of the rain label: not its pipe.
    near(total(2, null), EXPECT.fire.total, 'fire stays unsized');
    // The water line is broken for its label: that is its pipe.
    near(total(3, '3"', 'label'), EXPECT.water.total, 'water 3 inch');
  });

  it('does not pass a size to a touching run of another group', () => {
    const sized = sizeRuns(
      [run(0, 0, 100, 0), run(100, 0, 100, 80, 1), run(0, 0, 0, 80)],
      sizeLabels([label('Ø160-1%', 30, -12, 76, 1)]),
      { reach: 4 },
    );
    assert.deepEqual(
      sized.map((r) => [r.size, r.basis]),
      [
        ['Ø160', 'label'],
        [null, 'none'],
        ['Ø160', 'neighbour'],
      ],
    );
  });

  it('leaves a run unsized when its neighbours disagree', () => {
    const sized = sizeRuns(
      [run(0, 0, 100, 0), run(100, 0, 100, 80), run(100, 80, 200, 80)],
      sizeLabels([
        label('Ø160-1%', 30, -12, 76, 1),
        label('Ø200-1%', 130, 68, 176, 81),
      ]),
      { reach: 4 },
    );
    assert.deepEqual(
      sized.map((r) => r.size),
      ['Ø160', null, 'Ø200'],
    );
  });

  it('matches an upright label to an upright run only', () => {
    const upright = run(50, 0, 50, 200);
    const flat = run(0, 100, 200, 100);
    const sized = sizeRuns(
      [upright, flat],
      sizeLabels([label('Ø110-1%', 38, 40, 51, 86)]),
      { reach: 4 },
    );
    // The two runs cross; crossing is not touching, so no size passes on.
    assert.deepEqual(
      sized.map((r) => r.basis),
      ['label', 'none'],
    );
    const alone = sizeRuns(
      [flat],
      sizeLabels([label('Ø110-1%', 38, 77, 51, 123)]),
      { reach: 4 },
    );
    assert.equal(alone[0]?.size, null);
  });

  it('keeps a label with a system code for the group that carries that code', () => {
    const fire = run(0, 100, 300, 100, 0);
    const water = run(0, 300, 300, 300, 1);
    const beside = (text: string, y: number) =>
      label(text, 100, y - 12, 146, y + 1);
    const sized = (codes: Array<string | null>, ...labels: Label[]) =>
      sizeRuns([fire, water], sizeLabels(labels), { reach: 4, codes }).map(
        (r) => r.size,
      );
    // With no codes, a water label beside the fire run sizes it.
    assert.deepEqual(sized([null, null], beside('CW1-Ø3"', 100)), ['3"', null]);
    // Named by their codes, each group takes only its own labels.
    assert.deepEqual(sized(['F', 'CW'], beside('CW1-Ø3"', 100)), [null, null]);
    assert.deepEqual(sized(['F', 'CW'], beside('C.W.2- 3"', 300)), [
      null,
      '3"',
    ]);
    assert.deepEqual(sized(['F', 'CW'], beside('F-Ø4"', 100)), ['4"', null]);
    // Another code is another system, even with no group of its own.
    assert.deepEqual(sized(['F', 'CW'], beside('H.F.-Ø4"', 100)), [null, null]);
    // A group named by a code takes only labels of that code: a slope label
    // with no code is a gravity pipe's, not a water line's.
    assert.deepEqual(sized(['F', 'CW'], beside('Ø160-1%', 300)), [null, null]);
    assert.deepEqual(sized(['F', null], beside('Ø160-1%', 300)), [
      null,
      'Ø160',
    ]);
  });

  it('gives a label written in a break of a line to that line, whatever the groups are called', () => {
    // The legend's water line is group W, and has no label. The label W-3"
    // sits in a break of another line, which the caller named otherwise.
    const legendLine = run(0, 100, 300, 100, 0);
    const broken: GroupedRun = {
      ...run(0, 300, 300, 300, 1),
      // Ink on both sides of the label, none under it.
      drawn: [0, 100, 150, 300],
    };
    const inline = label('W-3"', 102, 294, 148, 306);
    const sized = sizeRuns([legendLine, broken], sizeLabels([inline]), {
      reach: 4,
      codes: ['W', null],
    });
    assert.deepEqual(
      sized.map((r) => [r.size, r.label]),
      [
        [null, null],
        ['3"', 'W-3"'],
      ],
    );
    // Beside the other line, and not in a break of it, the code still decides.
    const beside = label('W-3"', 102, 288, 148, 301);
    const whole = run(0, 300, 300, 300, 1);
    assert.deepEqual(
      sizeRuns([legendLine, whole], sizeLabels([beside]), {
        reach: 4,
        codes: ['W', null],
      }).map((r) => r.size),
      [null, null],
    );
  });

  it('lists the labels that found no run', () => {
    const placed = { count: 0, missed: [] as SizeLabel[] };
    sizeRuns(
      [run(0, 100, 300, 100, 0)],
      sizeLabels([
        label('F-Ø4"', 100, 88, 146, 101),
        label('F-Ø3"', 100, 30, 146, 43),
      ]),
      { reach: 4, codes: ['F'] },
      placed,
    );
    assert.equal(placed.count, 1);
    assert.deepEqual(
      placed.missed.map((l) => l.text),
      ['F-Ø3"'],
    );
  });

  it('reads a system code as the letters before the first digit', () => {
    assert.equal(codeOf('OD7A-'), 'OD');
    assert.equal(codeOf('OD10A-'), 'OD');
    assert.equal(codeOf('C.W.2-'), 'CW');
    assert.equal(codeOf('H.F.-'), 'HF');
    assert.equal(codeOf('CW1-'), 'CW');
    assert.equal(codeOf('F-'), 'F');
    assert.equal(codeOf('SPRK'), 'SPRK');
    assert.equal(codeOf('2-'), null);
    const labels = sizeLabels([label('OD7A-Ø3"', 0, 0, 40, 12)]);
    assert.equal(labels[0]?.code, 'OD');
  });

  it('remembers which label sized a run', () => {
    const sized = sizeRuns(
      [run(0, 0, 100, 0), run(100, 0, 100, 80)],
      sizeLabels([label('Ø160-1%', 30, -12, 76, 1)]),
      { reach: 4 },
    );
    assert.deepEqual(
      sized.map((r) => r.label),
      ['Ø160-1%', null],
    );
  });

  it('gives a label to the one run it fits best', () => {
    // Two pipes side by side; the label is written above the upper one.
    const sized = sizeRuns(
      [run(0, 100, 300, 100), run(0, 112, 300, 112, 1)],
      sizeLabels([label('Ø200-1%', 100, 88, 146, 101)]),
      { reach: 4 },
    );
    assert.deepEqual(
      sized.map((r) => r.size),
      ['Ø200', null],
    );
  });
});

describe('tags, symbols and the legend', () => {
  it('pairs each tag with the size written under it', () => {
    const tags = findTags(sheet.labels);
    assert.deepEqual(tags.map((t) => `${t.id} ${t.size}`).sort(), [
      'G1 Ø75',
      'G2 Ø75',
      'O1 Ø110',
      'O2 Ø110',
      'O3 Ø110',
    ]);
    assert.deepEqual([...new Set(tags.map((t) => t.series))].sort(), [
      'G',
      'O',
    ]);
  });

  it('does not name a series from an unreliable label', () => {
    const tags = findTags([
      { ...label('\u05de1', 10, 10, 30, 22), unreliable: true },
      label('Ø110', 10, 24, 40, 36),
      label('A1', 80, 10, 100, 22),
      label('Ø50', 80, 24, 110, 36),
    ]);
    assert.deepEqual(
      tags.map((t) => t.id),
      ['A1'],
    );
  });

  it('groups strokes and fills into symbols', () => {
    const index = sheet.layers.findIndex((l) => l.name === 'SYMBOLS');
    const groups = groupSymbols(
      sheet.strokes.filter((s) => s.layer === index),
      sheet.fills.filter((f) => f.layer === index),
      { join: 1.5 * MM, maxPiece: 30 * MM },
    );
    assert.equal(groups.filter((g) => g.parts === 1).length, EXPECT.squares);
    assert.equal(groups.filter((g) => g.parts === 2).length, EXPECT.triangles);
    assert.equal(
      groups.filter((g) => g.shape === 'square').length,
      EXPECT.squares,
    );
    assert.equal(
      groups.filter((g) => g.shape === 'triangle with dot').length,
      EXPECT.triangles,
    );
  });

  it('names a circle, a crossed circle, a hatched circle and a square apart', () => {
    const opts = { join: 3, maxPiece: 80 };
    const only = (strokes: Stroke[], fills: Fill[] = []) => {
      const groups = groupSymbols(strokes, fills, opts);
      assert.equal(groups.length, 1);
      return groups[0] as (typeof groups)[number];
    };
    const ring = only([stroke(circlePts(0, 0, 10))]);
    const square = only([stroke(rectPts(0, 0, 20, 20))]);
    // Same extent and the same number of parts: only the shape differs.
    assert.equal(ring.parts, 1);
    assert.equal(square.parts, 1);
    assert.equal(ring.x1 - ring.x0, square.x1 - square.x0);
    assert.equal(ring.shape, 'circle');
    assert.equal(square.shape, 'square');
    assert.equal(
      only([
        stroke(circlePts(0, 0, 10)),
        stroke([-10, 0, 10, 0]),
        stroke([0, -10, 0, 10]),
      ]).shape,
      'circle with cross',
    );
    assert.equal(
      only([
        stroke(circlePts(0, 0, 10)),
        stroke([-7, -7, 7, 7]),
        stroke([-7, 7, 7, -7]),
      ]).shape,
      'circle with cross',
    );
    assert.equal(
      only([stroke(circlePts(0, 0, 10)), ...hatchStrokes(0, 0, 10)]).shape,
      'hatched circle',
    );
    assert.equal(
      only([
        stroke(rectPts(0, 0, 20, 20)),
        ...[-6, -2, 2, 6].map((y) => stroke([-9, y, 9, y])),
      ]).shape,
      'hatched square',
    );
    assert.equal(
      only([
        stroke([0, 0, 20, 0]),
        stroke([20, 0, 20, 20]),
        stroke([20, 20, 0, 20]),
        stroke([0, 20, 0, 0]),
      ]).shape,
      'square',
    );
    assert.equal(
      only([
        stroke(quarter(0, 0, 10, 0)),
        stroke(quarter(0, 0, 10, Math.PI / 2)),
        stroke(quarter(0, 0, 10, Math.PI)),
        stroke(quarter(0, 0, 10, (3 * Math.PI) / 2)),
      ]).shape,
      'circle',
    );
    assert.equal(only([stroke(bezierCircle(0, 0, 10))]).shape, 'circle');
    // Eight sides is an octagon, not a circle. A plotted circle is rounder.
    assert.equal(only([stroke(circlePts(0, 0, 10, 8))]).shape, 'octagon');
    const wide = only([stroke(rectPts(0, 0, 30, 16))]);
    const tall = only([stroke(rectPts(0, 0, 16, 30))]);
    assert.equal(wide.shape, 'rectangle');
    assert.equal(tall.shape, 'rectangle');
    assert.equal(
      only([stroke(circlePts(0, 0, 10)), stroke([-10, 0, 10, 0])]).shape,
      'circle with line',
    );
    assert.equal(
      only([stroke([-10, 0, 10, 0]), stroke([0, -10, 0, 10])]).shape,
      'cross',
    );
    const disk = only(
      [],
      [
        {
          layer: 0,
          color: 0,
          x0: -10,
          y0: -10,
          x1: 10,
          y1: 10,
          area: Math.PI * 100,
        },
      ],
    );
    const block = only(
      [],
      [{ layer: 0, color: 0, x0: -10, y0: -10, x1: 10, y1: 10, area: 400 }],
    );
    assert.equal(disk.shape, 'filled circle');
    assert.equal(block.shape, 'filled square');
    assert.equal(disk.parts, block.parts);
  });

  it('names stars, octagons and heads with rays by their shape', () => {
    const opts = { join: 3, maxPiece: 80 };
    const only = (strokes: Stroke[], fills: Fill[] = []) => {
      const groups = groupSymbols(strokes, fills, opts);
      assert.equal(groups.length, 1, JSON.stringify(groups));
      return (groups[0] as (typeof groups)[number]).shape;
    };
    const disc = (cx: number, cy: number, r: number): Fill => ({
      layer: 0,
      color: 0,
      x0: cx - r,
      y0: cy - r,
      x1: cx + r,
      y1: cy + r,
      area: Math.PI * r * r,
    });
    // A five-pointed star drawn as one closed line.
    const star: number[] = [];
    for (let i = 0; i <= 10; i++) {
      const r = i % 2 ? 4 : 10;
      const a = (Math.PI * i) / 5 - Math.PI / 2;
      star.push(r * Math.cos(a), r * Math.sin(a));
    }
    assert.equal(only([stroke(star)]), 'star');
    // Three lines through the middle: a star, where two are a cross.
    assert.equal(
      only([
        stroke([-10, 0, 10, 0]),
        stroke([-5, -8.66, 5, 8.66]),
        stroke([-5, 8.66, 5, -8.66]),
      ]),
      'star',
    );
    // A ring with four rays out to its corners: an upright head.
    const rays = [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ].map(([dx, dy]) =>
      stroke([
        (dx as number) * 4,
        (dy as number) * 4,
        (dx as number) * 8,
        (dy as number) * 8,
      ]),
    );
    assert.equal(
      only([stroke(circlePts(0, 0, 5)), ...rays]),
      'circle with rays',
    );
    // The same with a disc in the ring: a pendent head. The disc is the
    // ring's, not a symbol of its own.
    assert.equal(
      only([stroke(circlePts(0, 0, 5)), ...rays], [disc(0, 0, 4)]),
      'filled circle with rays',
    );
    // An octagon with rays, its ring drawn in two halves.
    const half = (from: number): number[] => {
      const pts: number[] = [];
      for (let i = 0; i <= 4; i++) {
        const a = from + (Math.PI * i) / 4 + Math.PI / 8;
        pts.push(5 * Math.cos(a), 5 * Math.sin(a));
      }
      return pts;
    };
    assert.equal(
      only([stroke(half(0)), stroke(half(Math.PI)), ...rays]),
      'octagon with rays',
    );
    // One ray is a line from a ring, two are not yet rays: a circle.
    assert.notEqual(
      only([stroke(circlePts(0, 0, 5)), ...rays.slice(0, 2)]),
      'circle with rays',
    );
    // A disc drawn over a disc covers one circle's share of its box.
    assert.equal(only([], [disc(0, 0, 10), disc(0, 0, 6)]), 'filled circle');
  });

  it('joins a head’s detached rays to it again when it is split from its pipe', () => {
    const strokes: Stroke[] = [];
    const xs = [0, 60, 120];
    for (const x of xs) {
      strokes.push(stroke(circlePts(x, 0, 3)));
      // Six small triangles round the ring, apart from it and each other.
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3 + Math.PI / 6;
        const at = (r: number, t: number) => [
          x + r * Math.cos(a + t),
          r * Math.sin(a + t),
        ];
        strokes.push(
          stroke([
            ...at(4, -0.2),
            ...at(4, 0.2),
            ...at(5.5, 0),
            ...at(4, -0.2),
          ]),
        );
      }
    }
    // The pipe's two outlines run from head to head.
    for (let i = 0; i + 1 < xs.length; i++)
      for (const y of [-1, 1])
        for (let k = 0; k < 6; k++) {
          const from = (xs[i] as number) + 3 + k * 9;
          strokes.push(stroke([from, y, from + 9, y]));
        }
    const split = groupSymbols(strokes, [], {
      join: 4,
      maxPiece: 80,
      maxSymbol: 50,
      line: 8,
    });
    assert.deepEqual(
      split.map((g) => g.shape),
      ['circle with rays', 'circle with rays', 'circle with rays'],
    );
  });

  it('reads level tags and depth labels, which give heights and are no symbols', () => {
    for (const text of ['T.L. = -5.82', 'I.L.=-5.98', 'IL 12.30', 'INV. -3.1'])
      assert.ok(isLevelLabel(text), text);
    for (const text of ['C.L.', 'TL', 'O8', 'Ø110', 'H=55'])
      assert.ok(!isLevelLabel(text), text);
    for (const text of ['H=55', 'H = 1.20', 'h=190cm'])
      assert.ok(isDepthLabel(text), text);
    assert.ok(!isDepthLabel('HW=55'));
    const tags = findLevelTags([
      label('T.L. = -5.82', 100, 92, 148, 100),
      label('I.L. = -5.98', 100, 102, 148, 110),
      label('T.L. = -6.10', 300, 92, 348, 100),
      label('Ø110', 120, 112, 140, 120),
    ]);
    assert.deepEqual(
      tags.map((t) => t.labels.map((l) => l.text)),
      [['T.L. = -5.82', 'I.L. = -5.98'], ['T.L. = -6.10']],
    );
    const pair = tags[0];
    assert.ok(pair);
    // A mask behind the pair is the tag's; a chamber beside it is not.
    assert.ok(aroundLevelTag({ x0: 98, y0: 90, x1: 150, y1: 112 }, pair));
    assert.ok(!aroundLevelTag({ x0: 150, y0: 80, x1: 180, y1: 110 }, pair));
  });

  it('leaves long lines out of symbols', () => {
    const groups = groupSymbols(
      [
        stroke([0, 0, 400, 0]),
        stroke([10, 10, 16, 10]),
        stroke([10, 11, 16, 11]),
      ],
      [],
      { join: 4, maxPiece: 80 },
    );
    assert.equal(groups.length, 1);
    assert.equal(groups[0]?.parts, 2);
  });

  it('splits symbols from the outline of the pipe they sit on, and drops what is left of the line', () => {
    // Four rings of radius 3, 40 points apart, on a pipe whose two outline
    // lines run from ring to ring in pieces, with a square end cap.
    const strokes: Stroke[] = [];
    const xs = [0, 40, 80, 120];
    for (const x of xs) strokes.push(stroke(circlePts(x, 0, 3)));
    for (let i = 0; i + 1 < xs.length; i++)
      for (const y of [-1, 1])
        for (let k = 0; k < 4; k++) {
          const from = (xs[i] as number) + 3 + k * 8.5;
          strokes.push(stroke([from, y, from + 8.5, y]));
        }
    strokes.push(stroke([123, -1, 140, -1]), stroke([123, 1, 140, 1]));
    strokes.push(stroke([140, -1, 140, 1]));
    const opts = { join: 4, maxPiece: 80 };
    assert.equal(groupSymbols(strokes, [], opts).length, 1);
    const split = groupSymbols(strokes, [], {
      ...opts,
      maxSymbol: 50,
      line: 8,
    });
    assert.deepEqual(
      split.map((g) => g.shape),
      ['circle', 'circle', 'circle', 'circle'],
    );
  });

  it('measures a turned symbol by its smallest box', () => {
    const turn = Math.PI / 7;
    const pts: number[] = [];
    for (const [x, y] of [
      [-10, -5],
      [10, -5],
      [10, 5],
      [-10, 5],
      [-10, -5],
    ] as Array<[number, number]>)
      pts.push(
        x * Math.cos(turn) - y * Math.sin(turn),
        x * Math.sin(turn) + y * Math.cos(turn),
      );
    const [g] = groupSymbols([stroke(pts)], [], { join: 3, maxPiece: 80 });
    assert.ok(Math.abs((g?.long ?? 0) - 20) < 0.01, String(g?.long));
    assert.ok(Math.abs((g?.short ?? 0) - 10) < 0.01, String(g?.short));
    assert.equal(g?.shape, 'rectangle');
  });

  it('reads a legend whose samples differ by a point, whose rows run on, and whose one sample is indented', () => {
    // Laid out as a real legend: an indented vent row on top; seven rows whose
    // samples start at 3798 and are 69 points long; two at 3795 and 70 long,
    // as a plotter rounds them; a row with no sample; and two more rows.
    const rows: Array<[number, number | null, number]> = [
      [702, 3873, 69],
      ...[726, 748, 772, 795, 820, 845, 875].map(
        (y) => [y, 3798, 69] as [number, number, number],
      ),
      [907, 3795, 70],
      [935, 3795, 70],
      [962, null, 0],
      [994, 3795, 70],
      [1025, 3795, 70],
    ];
    const strokes: Stroke[] = [];
    const labels: Label[] = [];
    rows.forEach(([y, x0, length], row) => {
      if (x0 !== null)
        strokes.push({
          ...stroke([x0, y + 2, x0 + length, y + 2]),
          layer: row,
          color: row,
        });
      labels.push(label(`system number ${row}`, 3990, y - 7, 4105, y + 7));
    });
    const entries = readLegend(strokes, labels, {
      gap: 8 * MM,
      minSample: 4 * MM,
      maxSample: 60 * MM,
      reach: 110 * MM,
      aligned: true,
    });
    assert.deepEqual(
      entries.map((e) => e.layer),
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12],
    );
  });

  it('does not name a legend row from an unreliable caption', () => {
    const strokes: Stroke[] = [0, 1, 2, 3].map((row) => ({
      ...stroke([40, 40 + row * 30, 100, 40 + row * 30]),
      layer: row,
      color: row + 1,
    }));
    const captions = ['cold water', 'storm drain', 'fire main', 'broken name'];
    const labels = captions.map((text, row) =>
      label(text, 120, 32 + row * 30, 200, 48 + row * 30),
    );
    const broken = labels[3];
    assert.ok(broken);
    broken.unreliable = true;
    const entries = readLegend(strokes, labels, {
      gap: 8 * MM,
      minSample: 4 * MM,
      maxSample: 60 * MM,
      reach: 110 * MM,
      aligned: true,
    });
    assert.deepEqual(
      entries.map((e) => e.text),
      ['cold water', 'storm drain', 'fire main'],
    );
  });

  it('pairs legend captions with the layer and colour of their samples', () => {
    const entries = readLegend(sheet.strokes, sheet.labels, {
      gap: 8 * MM,
      minSample: 4 * MM,
      maxSample: 60 * MM,
      reach: 110 * MM,
      aligned: true,
    });
    assert.deepEqual(
      entries.map((e) => [sheet.layers[e.layer]?.name, e.color]),
      [
        ['SEWER', COLORS.sewer],
        ['RAIN', COLORS.rain],
        ['FIRE', COLORS.fire],
        ['WATER', COLORS.waterBranch],
      ],
    );
    assert.equal(entries[0]?.text, 'צנרת ביוב');
  });

  it('keeps a first legend row whose sample is a line between end dashes', () => {
    const c = new Content();
    for (const [y, layer, color, caption] of [
      [130, 'COLD', 0x00ffff, 'COLD SUPPLY'],
      [160, 'FIRE', 0xff0000, 'FIRE SUPPLY'],
      [190, 'WARM', 0x0000ff, 'WARM SUPPLY'],
    ] as const) {
      c.layer(layer).pen(color, 1.2).line(400, y, 470, y).end();
      c.text(caption, 500, y + 3, 8);
    }
    c.layer('DRAIN').pen(0x000000, 0.6);
    c.line(400, 100, 416, 100).line(454, 100, 470, 100);
    c.pen(0xff00ff, 1.2).line(416, 100, 454, 100).end();
    c.text('VIOLET DRAIN', 500, 103, 8);
    const drawn = readSheet(
      PdfDocument.open(buildPdf([{ width: 900, height: 400, content: c }])),
      0,
    );
    const entries = readLegend(drawn.strokes, drawn.labels, {
      gap: 8 * MM,
      minSample: 4 * MM,
      maxSample: 60 * MM,
      reach: 110 * MM,
      aligned: true,
    });
    assert.deepEqual(
      entries.map((e) => [e.text, drawn.layers[e.layer]?.name, e.color]),
      [
        ['VIOLET DRAIN', 'DRAIN', 0xff00ff],
        ['COLD SUPPLY', 'COLD', 0x00ffff],
        ['FIRE SUPPLY', 'FIRE', 0xff0000],
        ['WARM SUPPLY', 'WARM', 0x0000ff],
      ],
    );
  });

  it('reads a two-swatch legend whose rows run down a turned page', () => {
    // Display coordinates after /Rotate 90. The swatches are tall and the
    // captions read downward. Three short horizontal captions sit on line
    // samples; those were vertical pipe labels before the page was turned.
    const swatch = (x: number, y: number, color: number): Fill => ({
      layer: 0,
      color,
      x0: x,
      y0: y,
      x1: x + 14,
      y1: y + 60,
      area: 14 * 60,
    });
    const fills = [swatch(100, 40, 0x3366cc), swatch(140, 40, 0xcc6633)];
    const labels = [
      label('COLD WATER PIPE', 96, 120, 118, 250),
      label('STORM DRAIN PIPE', 136, 120, 158, 260),
      label('PIPE', 300, 40, 340, 52),
      label('MARK', 300, 70, 340, 82),
      label('NOTE', 300, 100, 340, 112),
    ];
    const strokes = [40, 70, 100].map((y) => stroke([300, y + 6, 360, y + 6]));
    const entries = readLegend(
      strokes,
      labels,
      {
        gap: 8 * MM,
        minSample: 4 * MM,
        maxSample: 60 * MM,
        reach: 110 * MM,
        aligned: true,
        maxSwatch: 15 * MM,
      },
      fills,
    );
    assert.deepEqual(
      entries.map((entry) => [entry.text, entry.color, entry.swatch]),
      [
        ['COLD WATER PIPE', 0x3366cc, true],
        ['STORM DRAIN PIPE', 0xcc6633, true],
      ],
    );
  });

  it('takes a longer picture centred on a swatch column, and not a filled path', () => {
    // Three swatches 34 points long in one column, and a fourth sample half
    // as long again, centred on the same line: a legend of pictures draws
    // its samples so; a piece of a band pipe in the plan may lie so by chance.
    const swatch = (x0: number, x1: number, y: number, color: number) => ({
      layer: -1,
      color,
      x0,
      y0: y - 3,
      x1,
      y1: y + 3,
      area: (x1 - x0) * 6,
    });
    const fills: Fill[] = [
      swatch(100, 134, 100, 0xff7f00),
      swatch(100, 134, 124, 0x0080ff),
      swatch(100, 134, 148, 0x8000ff),
    ];
    const long = swatch(91.5, 142.5, 172, 0xff0000);
    const labels = [
      label('SAN SEWER', 150, 96, 200, 104),
      label('CW COLD WATER', 150, 120, 220, 128),
      label('DR DRAINAGE', 150, 144, 210, 152),
      label('SP SPRINKLER', 150, 168, 214, 176),
    ];
    const options = {
      gap: 8 * MM,
      minSample: 4 * MM,
      maxSample: 60 * MM,
      reach: 110 * MM,
      aligned: true,
      maxSwatch: 15 * MM,
    };
    const read = (fourth: Fill) =>
      readLegend([], labels, options, [...fills, fourth]).map((e) => e.text);
    assert.deepEqual(read({ ...long, picture: true }), [
      'SAN SEWER',
      'CW COLD WATER',
      'DR DRAINAGE',
      'SP SPRINKLER',
    ]);
    assert.deepEqual(read(long), ['SAN SEWER', 'CW COLD WATER', 'DR DRAINAGE']);
  });

  it('finds no legend on a sheet without one', () => {
    const plan: Sheet = {
      ...sheet,
      strokes: sheet.strokes.filter(inPlan),
      labels: sheet.labels.filter((l) => l.x1 < 1000),
    };
    assert.deepEqual(
      readLegend(plan.strokes, plan.labels, {
        gap: 8 * MM,
        minSample: 4 * MM,
        maxSample: 60 * MM,
        reach: 110 * MM,
        aligned: true,
      }),
      [],
    );
  });
});

describe('picture', () => {
  it('draws the chosen strokes and labels as SVG', () => {
    const picture = renderSvg(layerStrokes('SEWER'), sheet.labels, {
      x0: 0,
      y0: 0,
      x1: 1000,
      y1: 900,
      width: 800,
      labels: true,
      grid: true,
    });
    assert.match(
      picture.svg,
      /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="800" height="720"/,
    );
    assert.match(picture.svg, /stroke="#ff00ff"/);
    assert.match(picture.svg, />Ø160-1%<\/text>/);
    assert.ok(picture.strokes > 50);
    assert.ok(picture.svg.endsWith('</svg>\n'));
  });

  it('escapes label text', () => {
    const picture = renderSvg([], [label('<b> & "q"', 10, 10, 60, 20)], {
      x0: 0,
      y0: 0,
      x1: 100,
      y1: 100,
      width: 100,
      labels: true,
      grid: false,
    });
    assert.match(picture.svg, />&lt;b&gt; &amp; &quot;q&quot;<\/text>/);
  });

  it('reads colours with or without a hash', () => {
    assert.equal(parseColor('#ff00ff'), 0xff00ff);
    assert.equal(parseColor('0AF'), 0x00aaff);
    assert.equal(parseColor('magenta'), null);
  });
});

describe('sizes written right to left', () => {
  it('reads a size and a slope whose signs come after their numbers', () => {
    // Text in a right-to-left script is stored in the order it is seen, so
    // "Ø160 -1%" after a caption reads "%1- 160Ø".
    assert.equal(sizeOf('SEWER  %1.0- 160Ø'), 'Ø160');
    assert.equal(sizeOf('110Ø'), 'Ø110');
    assert.equal(sizeOf('WATER 4"Ø'), '4"');
    assert.equal(sizeOf('ROOM 12'), null);
    const [slope, alone, inch] = sizeLabels([
      label('SEWER  %1.0- 160Ø', 0, 0, 90, 10),
      label('110Ø', 0, 20, 20, 30),
      label('4"Ø', 0, 40, 20, 50),
    ]);
    assert.equal(slope?.onRun, true);
    assert.equal(alone?.alone, true);
    assert.equal(inch?.alone, true);
  });
});

describe('sizes of band pipes', () => {
  it('counts an inch size written with a diameter sign as a size alone', () => {
    const [two, half] = sizeLabels([
      label('Ø2"', 0, 0, 20, 10),
      label('Ø1 1/2"', 0, 20, 40, 30),
    ]);
    assert.equal(two?.size, '2"');
    assert.equal(two?.alone, true);
    assert.equal(half?.size, '1 1/2"');
    assert.equal(half?.alone, true);
  });

  it('names the standard pipe an outside diameter belongs to', () => {
    const inch = sizeFamilies(sizeLabels([label('Ø2"', 0, 0, 20, 10)]));
    assert.deepEqual(inch, ['inch']);
    assert.equal(nominalSize(48, inch), '1 1/2"');
    assert.equal(nominalSize(58, inch), '2"');
    assert.equal(nominalSize(85, inch), '3"');
    assert.equal(nominalSize(109, inch), '4"');
    // Too far from any standard pipe: no size.
    assert.equal(nominalSize(97, inch), null);
    const metric = sizeFamilies(sizeLabels([label('Ø110', 0, 0, 20, 10)]));
    assert.deepEqual(metric, ['metric']);
    assert.equal(nominalSize(109, metric), 'Ø110');
    assert.equal(nominalSize(161, metric), 'Ø160');
    // Both written on the sheet: the nearer standard wins.
    const both = ['inch', 'metric'] as const;
    assert.equal(nominalSize(161, both), 'Ø160');
    assert.equal(nominalSize(115, both), '4"');
    assert.equal(nominalSize(60, both), '2"');
    const dn = sizeFamilies(sizeLabels([label('DN100', 0, 0, 20, 10)]));
    assert.equal(nominalSize(112, dn), 'DN100');
    // A broken label such as Ø4 is no metric pipe.
    assert.deepEqual(sizeFamilies(sizeLabels([label('Ø4', 0, 0, 9, 9)])), []);
    assert.equal(pipeSize('Ø4'), false);
    assert.equal(pipeSize('Ø16'), true);
    assert.equal(pipeSize('1 1/2"'), true);
  });

  it('sizes a band run by its width where no label does, and a line run never', () => {
    const band = { ...run(0, 0, 100, 0), edge: 1.5, width: 3 };
    const line = run(0, 50, 100, 50);
    const sized = sizeRuns([band, line], [], {
      reach: 4,
      bandSize: (width) => (width === 3 ? '2"' : null),
    });
    assert.deepEqual(
      sized.map((r) => [r.size, r.basis]),
      [
        ['2"', 'width'],
        [null, 'none'],
      ],
    );
  });

  it('gives a band no size its width rules out, from a label or a neighbour', () => {
    // At 1:100 a point is 35.3 mm: a 2" pipe is 1.7 points across.
    const odMm = (width: number) => width * 35.28;
    const branch = { ...run(0, 0, 100, 0), edge: 0.85, width: 1.7 };
    // A main 5.5 points across, 194 mm: no standard pipe, three times a 2".
    const tee = { ...run(100, -50, 100, 50), edge: 2.75, width: 5.5 };
    const along = { ...run(0, 200, 100, 200), edge: 2.75, width: 5.5 };
    const options = {
      reach: 4,
      odMm,
      bandSize: (width: number) => (width === 1.7 ? '2"' : null),
    };
    const sized = sizeRuns(
      [branch, tee, along],
      sizeLabels([
        label('Ø2"', 30, -12, 50, -1),
        label('Ø2"', 30, 188, 50, 196),
      ]),
      options,
    );
    assert.deepEqual(
      sized.map((r) => [r.size, r.basis]),
      [
        ['2"', 'label'],
        [null, 'none'],
        [null, 'none'],
      ],
    );
    // Within twice its width, a label still sizes the band: an office may
    // draw a pipe wider than its outside diameter.
    const wide = sizeRuns(
      [{ ...run(0, 0, 100, 0), edge: 1.25, width: 2.5 }],
      sizeLabels([label('Ø1 1/2"', 30, -14, 54, -3)]),
      options,
    );
    assert.deepEqual([wide[0]?.size, wide[0]?.basis], ['1 1/2"', 'label']);
    // One half of a 2" pipe drawn in two halves, its other half not found,
    // still takes the size of the branch it carries on from.
    const halfSized = sizeRuns(
      [branch, { ...run(100, 0, 200, 0), edge: 0.425, width: 0.85 }],
      sizeLabels([label('Ø2"', 30, -12, 50, -1)]),
      options,
    );
    assert.deepEqual(
      halfSized.map((r) => [r.size, r.basis]),
      [
        ['2"', 'label'],
        ['2"', 'neighbour'],
      ],
    );
  });

  it('pairs a label meant for band pipes with a band run only', () => {
    const [plain] = sizeLabels([label('Ø2"', 30, -14, 50, -3)]);
    assert.ok(plain);
    const bandOnly = { ...plain, bandOnly: true };
    const line = sizeRuns([run(0, 0, 100, 0)], [bandOnly], { reach: 4 });
    assert.equal(line[0]?.size, null);
    const band = sizeRuns(
      [{ ...run(0, 0, 100, 0), edge: 1.5, width: 3 }],
      [bandOnly],
      { reach: 4 },
    );
    assert.deepEqual([band[0]?.size, band[0]?.basis], ['2"', 'label']);
  });
});
