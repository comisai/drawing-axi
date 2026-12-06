// A doubtful legend must not make systems. Each test draws a small made-up
// sheet in two drawing conventions where it matters (captions to the right
// of their samples, as Latin text runs, and to the left, as Hebrew text
// runs), and a sheet that lacks the feature.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  captionWords,
  type LegendEntry,
  type LegendOptions,
  legendConfidence,
  readLegend,
  tagCaption,
} from '../../src/drawing/legend.ts';
import type { Label, Stroke } from '../../src/drawing/model.ts';

const MM = 72 / 25.4;

const stroke = (pts: number[], layer = 0, color = 0): Stroke => ({
  layer,
  color,
  width: 1,
  dash: '',
  pts,
});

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

/** The options the CLI reads a whole sheet with. */
const whole = (background?: (layer: number) => boolean): LegendOptions => ({
  gap: 8 * MM,
  minSample: 4 * MM,
  maxSample: 60 * MM,
  reach: 110 * MM,
  aligned: true,
  ...(background ? { background } : {}),
  freeEnd: 1 * MM,
  maxWords: 12,
});

/** The same, before the tests of a doubtful legend. */
const before = (): LegendOptions => ({
  gap: 8 * MM,
  minSample: 4 * MM,
  maxSample: 60 * MM,
  reach: 110 * MM,
  aligned: true,
});

type Side = 'right' | 'left';

/**
 * A legend of rows 30 points apart from y = 100: a 60-point sample at
 * x 400, each on its own layer and colour, and its caption to the right of
 * it (Latin) or to the left (Hebrew).
 */
function legendRows(
  captions: string[],
  side: Side,
  layerOf: (row: number) => number = (row) => row,
): { strokes: Stroke[]; labels: Label[] } {
  const strokes: Stroke[] = [];
  const labels: Label[] = [];
  captions.forEach((text, row) => {
    const y = 100 + row * 30;
    strokes.push(stroke([400, y, 460, y], layerOf(row), 0x100 * (row + 1)));
    if (side === 'right') labels.push(label(text, 475, y - 6, 600, y + 6));
    else labels.push(label(text, 260, y - 6, 385, y + 6));
  });
  return { strokes, labels };
}

/** The plan: a long run in each sample's style, far from the legend. */
const planOf = (strokes: readonly Stroke[]): Stroke[] =>
  strokes.map((s, i) =>
    stroke([1000, 600 + i * 40, 1400, 600 + i * 40], s.layer, s.color),
  );

describe('legend rows over the whole sheet', () => {
  for (const side of ['right', 'left'] as const) {
    it(`keeps a legend whose samples stand free (captions ${side})`, () => {
      const captions =
        side === 'right'
          ? ['Cold water', 'Hot water', 'Gas supply']
          : ['קו מים', 'קו ביוב', 'קו ניקוז'];
      const { strokes, labels } = legendRows(captions, side);
      const entries = readLegend(
        [...strokes, ...planOf(strokes)],
        labels,
        whole(),
      );
      assert.deepEqual(
        entries.map((e) => e.text),
        captions,
      );
    });
  }

  it('takes no sample from a layer of a referenced file, but a box the caller drew still does', () => {
    // Furniture names beside short lines on the architect's layers: three
    // kinds, three rows, a legend by shape alone.
    const { strokes, labels } = legendRows(['SOFA', 'TABLE', 'BENCH'], 'right');
    const xref = (layer: number) => layer >= 0;
    assert.equal(readLegend(strokes, labels, before()).length, 3);
    assert.equal(readLegend(strokes, labels, whole(xref)).length, 0);
    const inBox = { ...whole(xref), aligned: false };
    assert.equal(readLegend(strokes, labels, inBox).length, 3);
  });

  it('takes no sample that meets other ink of its layer at an end: a ceiling grid', () => {
    // A grid of 12-point cells, each row's line ends on a cross line of the
    // same layer, with a note beside each.
    const strokes: Stroke[] = [];
    const labels: Label[] = [];
    [0, 1, 2].forEach((row) => {
      const y = 100 + row * 30;
      strokes.push(stroke([400, y, 460, y], row, 0x808080 + row));
      strokes.push(stroke([400, y - 10, 400, y + 10], row, 0x808080 + row));
      strokes.push(stroke([460, y - 10, 460, y + 10], row, 0x808080 + row));
      labels.push(
        label(`pipe runs above ceiling ${row}`, 475, y - 6, 600, y + 6),
      );
    });
    assert.equal(readLegend(strokes, labels, before()).length, 3);
    assert.equal(readLegend(strokes, labels, whole()).length, 0);
  });

  it('takes no sample that is a note leader: its end meets the slanted part', () => {
    const strokes: Stroke[] = [];
    const labels: Label[] = [];
    [0, 1, 2].forEach((row) => {
      const y = 100 + row * 30;
      strokes.push(stroke([400, y, 460, y, 500, y + 40], row, row + 1));
      labels.push(label(`FLOOR DRAIN ${row}`, 475, y - 12, 600, y - 2));
    });
    // The leader's level part, under its text, is the sample a caption meets.
    assert.equal(readLegend(strokes, labels, whole()).length, 0);
  });

  it('keeps a sample drawn as two edges closed at its ends', () => {
    // A pipe drawn as its two edges, 4 points apart, with short caps.
    const strokes: Stroke[] = [];
    const labels: Label[] = [];
    ['Storm drain', 'Sewer', 'Vent'].forEach((text, row) => {
      const y = 100 + row * 30;
      strokes.push(
        stroke([400, y, 460, y, 460, y + 4, 400, y + 4, 400, y], row, row + 1),
      );
      labels.push(label(text, 475, y - 4, 600, y + 8));
    });
    const entries = readLegend(
      [...strokes, ...planOf(strokes)],
      labels,
      whole(),
    );
    assert.deepEqual(
      [...new Set(entries.map((e) => e.text))],
      ['Storm drain', 'Sewer', 'Vent'],
    );
  });

  for (const side of ['right', 'left'] as const) {
    it(`takes no numbered note for a caption (captions ${side})`, () => {
      const captions =
        side === 'right'
          ? ['1. Pipes to be sleeved', '2. Keep 50 mm clear', 'B) See detail']
          : ['א. צנרת מים', 'ב. צנרת ביוב', 'ג. צנרת גז'];
      const { strokes, labels } = legendRows(captions, side);
      assert.equal(readLegend(strokes, labels, before()).length, 3);
      assert.equal(readLegend(strokes, labels, whole()).length, 0);
    });
  }

  it('takes no sentence of more than twelve words for a caption', () => {
    const { strokes, labels } = legendRows(
      [
        'all pipes in the ceiling are to be hung from the slab above with steel rods',
        'every valve is to be reached through an access panel in the ceiling or the wall',
        'no pipe is to run through a wall thinner than ten cm without a steel sleeve',
      ],
      'right',
    );
    assert.equal(readLegend(strokes, labels, whole()).length, 0);
    assert.equal(captionWords('Cold water pipe, PE 100 SDR 11'), 5);
  });

  it('takes no line of a paragraph of notes, but keeps a caption on two lines', () => {
    // Three paragraphs of four lines; only the first line of each has a
    // short line beside it.
    const strokes: Stroke[] = [];
    const labels: Label[] = [];
    [0, 1, 2].forEach((p) => {
      const top = 100 + p * 80;
      strokes.push(stroke([400, top + 6, 460, top + 6], p, p + 1));
      for (let line = 0; line < 4; line++)
        labels.push(
          label(
            `see the general notes for sleeves ${p}.${line}`,
            475,
            top + line * 14,
            600,
            top + line * 14 + 12,
          ),
        );
    });
    assert.equal(readLegend(strokes, labels, before()).length, 3);
    assert.equal(readLegend(strokes, labels, whole()).length, 0);
    // A legend whose second caption runs on a second line.
    const legend = legendRows(
      ['Cold water', 'Hot water', 'Fire main'],
      'right',
    );
    legend.labels.push(label('insulated', 475, 138, 600, 150));
    assert.deepEqual(
      readLegend(legend.strokes, legend.labels, whole()).map((e) => e.text),
      ['Cold water', 'Hot water', 'Fire main'],
    );
  });

  it('finds nothing on a sheet with no legend', () => {
    const strokes = planOf([stroke([], 0, 1), stroke([], 1, 2)]);
    const labels = [label('PLAN', 1000, 500, 1100, 512)];
    assert.deepEqual(readLegend(strokes, labels, whole()), []);
  });
});

describe('legend confidence', () => {
  const entriesOf = (
    captions: string[],
    side: Side,
    layerOf?: (row: number) => number,
  ) => {
    const { strokes, labels } = legendRows(captions, side, layerOf);
    const entries = readLegend(strokes, labels, {
      ...before(),
      aligned: false,
    });
    return { strokes, entries };
  };

  for (const side of ['right', 'left'] as const) {
    it(`confirms a legend that names its systems in styles the plan uses (captions ${side})`, () => {
      const captions =
        side === 'right'
          ? ['CW', 'Hot water', 'SAN-B']
          : ['מים קרים', 'שופכין', 'ניקוז'];
      const { strokes, entries } = entriesOf(captions, side);
      const c = legendConfidence(
        entries,
        [...strokes, ...planOf(strokes)],
        [],
        4 * MM,
      );
      assert.equal(c.score, 1);
      assert.equal(c.confirmed, true);
      assert.deepEqual(c.doubts, []);
    });
  }

  it('confirms a legend in words it does not know when each row has its own style on the plan', () => {
    const { strokes, entries } = entriesOf(
      ['Kaltwasser', 'Warmwasser', 'Schmutzwasser'],
      'right',
    );
    const c = legendConfidence(
      entries,
      [...strokes, ...planOf(strokes)],
      [],
      4 * MM,
    );
    assert.equal(c.score, 0.5);
    assert.equal(c.confirmed, true);
  });

  it('does not confirm tags beside lines of one style', () => {
    // Airflow tags beside duct lines: four captions, two styles, no system named.
    const { strokes, entries } = entriesOf(
      ['1300 CFM', '780 CFM', '450 CFM', 'BOX 40X20'],
      'right',
      (row) => (row < 3 ? 0 : 1),
    );
    const sameColour = strokes.map((s) => ({ ...s, color: s.layer }));
    const tagged = entries.map((e) => ({ ...e, color: e.layer }));
    const c = legendConfidence(
      tagged,
      [...sameColour, ...planOf(sameColour)],
      [],
      4 * MM,
    );
    assert.equal(c.confirmed, false);
    assert.ok(c.score < 0.5, String(c.score));
    assert.ok(
      c.doubts.some((d) => d.includes('name a system')),
      c.doubts.join('; '),
    );
  });

  // Tags whose points came to exactly the line: a code in an airflow tag
  // named its row, and an airflow in a style of its own scored a half.
  const lineTags = {
    right: ['VMAL-100 282 CFM', '35X30 RT', '1300 CFM'],
    left: ['VAV-12 2000 m3/h', '600x300 EXH', '1500 CMH'],
  };
  for (const side of ['right', 'left'] as const) {
    it(`does not confirm tags at the line: a code in a tag names no system (captions ${side})`, () => {
      const { strokes, entries } = entriesOf(lineTags[side], side, (row) =>
        row < 2 ? 0 : 1,
      );
      const sameColour = strokes.map((s) => ({ ...s, color: s.layer }));
      const tagged = entries.map((e) => ({ ...e, color: e.layer }));
      const c = legendConfidence(
        tagged,
        [...sameColour, ...planOf(sameColour)],
        [],
        4 * MM,
      );
      assert.deepEqual(
        c.rows.map((r) => [r.named, r.own, r.tag]),
        [
          [false, false, true],
          [false, false, true],
          [false, true, true],
        ],
      );
      assert.equal(c.score, 0);
      assert.equal(c.confirmed, false);
      assert.ok(
        c.doubts.includes(
          '3 of 3 rows are tags, a flow or a duct size, not a system',
        ),
        c.doubts.join('; '),
      );
    });
  }

  it('keeps a legend that keys its pipes by size, and one whose codes hold numbers', () => {
    for (const captions of [
      ['Ø110 PVC', 'Ø160 PVC', 'Ø200 HDPE'],
      ['CW-1', 'HW-2', 'GAS'],
    ]) {
      const { strokes, entries } = entriesOf(captions, 'right');
      const c = legendConfidence(
        entries,
        [...strokes, ...planOf(strokes)],
        [],
        4 * MM,
      );
      assert.equal(c.confirmed, true, captions.join());
      assert.ok(
        c.rows.every((r) => !r.tag),
        captions.join(),
      );
    }
  });

  it('tells a tag from a caption', () => {
    for (const tag of [
      '1300 CFM',
      '( 282 CFM)',
      '450 L/S',
      '2000 m3/h',
      '2000 m³/h',
      '40 GPM',
      '35X30 RT',
      '600x300',
      '12"x10"',
      '1200 CMH',
    ])
      assert.equal(tagCaption(tag), true, tag);
    for (const caption of [
      'Ø110',
      '2"',
      'CW',
      'VMAL-100',
      'Supply air 1300 CFM',
      'PE 110x6.6',
      'Ø110x10',
      'SCALE 1:50',
      'Kaltwasser',
      'קו מים',
    ])
      assert.equal(tagCaption(caption), false, caption);
  });

  it('gives three quarters to a named system the plan does not draw', () => {
    const { strokes, entries } = entriesOf(
      ['Cold water', 'Hot water', 'Gas'],
      'right',
    );
    const c = legendConfidence(entries, strokes, [], 4 * MM);
    assert.equal(c.score, 0.75);
    assert.ok(c.doubts.some((d) => d.includes('not drawn on the plan')));
  });

  it('scores nothing for no legend', () => {
    const c = legendConfidence([] as LegendEntry[], [], [], 4 * MM);
    assert.equal(c.confirmed, false);
    assert.equal(c.score, 0);
  });
});
