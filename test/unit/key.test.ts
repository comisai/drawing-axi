// The symbol-key rules on made-up samples: a caption on either side, a
// column of captioned samples of several kinds, a series of one kind that is
// no key, and a placed kind matched to its sample by style, then by layer
// and colour, never by another colour.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CUT_EDGE,
  captionBeside,
  cutBoxes,
  edgeCuts,
  gapCrossings,
  KEY_ROWS,
  keyColumns,
  likeSample,
  placedText,
  sampleOf,
  standsAlone,
  styleFamily,
  symbolLike,
  underSample,
} from '../../src/drawing/key.ts';
import type { Label } from '../../src/drawing/model.ts';

/** A label 4 points high from x0 to x1, its middle at y. */
const label = (text: string, x0: number, x1: number, y: number): Label => ({
  text,
  raw: text,
  source: 'text',
  layer: 0,
  x0,
  y0: y - 2,
  x1,
  y1: y + 2,
  vertical: false,
});

describe('captionBeside', () => {
  const labels = [
    label('Gate valve', 120, 160, 100),
    label('בקר זרימה', 20, 80, 200),
    label('V2', 120, 130, 300),
  ];
  it('takes the word on the right of a sample, on its line', () => {
    assert.equal(captionBeside(labels, 110, 100, 10)?.label.text, 'Gate valve');
    assert.equal(captionBeside(labels, 110, 120, 10), null);
  });
  it('takes the word on the left only when asked, as a right-to-left key writes it', () => {
    assert.equal(captionBeside(labels, 95, 200, 10), null);
    assert.deepEqual(
      [
        captionBeside(labels, 95, 200, 10, true)?.label.text,
        captionBeside(labels, 95, 200, 10, true)?.side,
      ],
      ['בקר זרימה', 'left'],
    );
  });
  it('keeps drawing order at equal distances and includes tall captions at the boundary', () => {
    const first = label('Lower', 120, 160, 109);
    const other = label('Upper', 120, 160, 91);
    const tall = { ...label('Tall', 120, 160, 230), y0: 217.5, y1: 242.5 };
    const labels = [label('Left', 10, 90, 109), first, other, tall];
    assert.equal(captionBeside(labels, 110, 100, 10, true)?.label, first);
    assert.equal(captionBeside(labels, 110, 200, 10)?.label, tall);
    assert.equal(captionBeside(labels, 110, 199, 10), null);
  });
  it('takes no word of fewer than 3 letters', () => {
    assert.equal(captionBeside(labels, 110, 300, 10, true), null);
  });
});

describe('keyColumns', () => {
  const item = (x: number, y: number, kind: string) => ({
    x,
    y,
    sizePt: 10,
    kind,
  });
  it('finds a column of captioned samples of several kinds', () => {
    const cols = keyColumns([
      item(50, 100, 'disc'),
      item(51, 120, 'ring'),
      item(49, 150, 'square'),
      item(300, 100, 'disc'),
    ]);
    assert.deepEqual(cols, [[0, 1, 2]]);
  });
  it('takes no column of one kind, nor one too short or broken by a gap', () => {
    assert.deepEqual(
      keyColumns([
        item(50, 100, 'disc'),
        item(50, 120, 'disc'),
        item(50, 140, 'disc'),
      ]),
      [],
    );
    assert.deepEqual(
      keyColumns([item(50, 100, 'disc'), item(50, 120, 'ring')]),
      [],
    );
    // Leader arrowheads beside callout notes: smaller than the notes' text.
    const noted = (y: number, kind: string, sizePt: number, text: string) => ({
      x: 50,
      y,
      sizePt,
      kind,
      caption: { x0: 60, x1: 120, text, height: 14 },
    });
    assert.deepEqual(
      keyColumns([
        noted(100, 'triangle|0.2 x 0.08 m', 11, 'Turn here'),
        noted(124, 'triangle|0.13 x 0.05 m', 7, 'Sleeve'),
        noted(148, 'triangle|0.2 x 0.08 m', 11, 'Solar line'),
      ]),
      [],
    );
    // A key of one shape at two sizes, drawn as large as its text, is one.
    assert.deepEqual(
      keyColumns([
        noted(100, 'polygon|0.55 x 0.45 m', 16, 'Hose reel'),
        noted(124, 'polygon|0.7 x 0.45 m', 20, 'Extinguisher'),
        noted(148, 'polygon|0.55 x 0.45 m', 16, 'Fire point'),
      ]),
      [[0, 1, 2]],
    );
    assert.equal(KEY_ROWS, 3);
    assert.deepEqual(
      keyColumns([
        item(50, 100, 'disc'),
        item(50, 120, 'ring'),
        item(50, 400, 'square'),
      ]),
      [],
    );
  });
});

describe('a key apart from notes and tags', () => {
  it('takes no mark with no breadth for a symbol', () => {
    assert.equal(symbolLike('3.75 x 0 m'), false);
    assert.equal(symbolLike('0.4 x 0.35 m'), true);
    assert.equal(symbolLike('2 x 2 mm on paper'), true);
  });
  it('takes a sample standing alone on its line, not a letter of a row of strokes', () => {
    const row = [0, 1, 2, 3, 4].map((i) => ({ x: 100 + i * 6, y: 50 }));
    assert.equal(standsAlone(row, 100, 50, 5), false);
    // A disc's fill and outline at one place are one sample.
    assert.equal(
      standsAlone(
        [
          { x: 100, y: 50 },
          { x: 100.5, y: 50 },
          { x: 100, y: 80 },
        ],
        100,
        50,
        10,
      ),
      true,
    );
  });
  it('takes no column whose captions start and end at odd places, as tags beside plan symbols do', () => {
    const at = (y: number, kind: string, x0: number, x1: number) => ({
      x: 50,
      y,
      sizePt: 10,
      kind,
      caption: { x0, x1, text: `${kind} sample`, height: 4 },
    });
    assert.deepEqual(
      keyColumns([
        at(100, 'disc', 70, 120),
        at(120, 'ring', 90, 130),
        at(140, 'square', 64, 160),
      ]),
      [],
    );
    // Lined up on the left, as a left-to-right key is; or on the right, as a
    // right-to-left key beside its samples is.
    assert.deepEqual(
      keyColumns([
        at(100, 'disc', 70, 120),
        at(120, 'ring', 71, 150),
        at(140, 'square', 70, 99),
      ]),
      [[0, 1, 2]],
    );
    // A caption written twice names no key: a schedule's rows repeat.
    assert.deepEqual(
      keyColumns([
        at(100, 'disc', 70, 120),
        at(120, 'ring', 70, 120),
        at(140, 'square', 70, 120),
        at(160, 'ring', 70, 120),
      ]),
      [],
    );
    // One tag beside each of a column of plan symbols names no key.
    assert.deepEqual(
      keyColumns(
        [
          at(100, 'disc', 70, 120),
          at(120, 'ring', 70, 120),
          at(140, 'square', 70, 120),
        ].map((it) => ({ ...it, caption: { ...it.caption, text: 'R-1' } })),
      ),
      [],
    );
    assert.deepEqual(
      keyColumns([
        at(100, 'disc', -60, 40),
        at(120, 'ring', -10, 41),
        at(140, 'square', -90, 40),
      ]),
      [[0, 1, 2]],
    );
  });
});

describe('sampleOf', () => {
  const samples = [
    {
      shape: 'filled circle',
      style: 'KEY@#000000 w0.50 solid',
      size: 4,
      rank: 2,
    },
    { shape: 'circle', style: 'KEY@#000000 w0.50 solid', size: 4, rank: 2 },
    { shape: 'circle', style: 'KEY@#000000 w0.50 solid', size: 4, rank: 1 },
    { shape: 'square', style: 'KEY@#ff0000 w0.50 solid', size: 4, rank: 1 },
  ];
  it('names a layer and colour without the width', () => {
    assert.equal(styleFamily('KEY@#000000 w0.50 solid'), 'key@#000000');
    assert.equal(styleFamily('(no layer)@#00FF00'), '(no layer)@#00ff00');
  });
  it('matches a kind drawn with another pen by layer and colour, the plainer sample first', () => {
    const ring = sampleOf(
      { shape: 'circle', style: 'KEY@#000000 w0.25 solid', size: 4.5 },
      samples,
    );
    assert.equal(ring, samples[2]);
    const disc = sampleOf(
      { shape: 'filled circle', style: 'KEY@#000000', size: 3.5 },
      samples,
    );
    assert.equal(disc, samples[0]);
  });
  it('matches no kind of another colour or size, and names one of another colour', () => {
    const red = { shape: 'circle', style: 'KEY@#ff0000 w0.25 solid', size: 4 };
    assert.equal(sampleOf(red, samples), null);
    assert.equal(likeSample(red, samples[1] as (typeof samples)[number]), true);
    assert.equal(
      sampleOf(
        { shape: 'circle', style: 'KEY@#000000 w0.25 solid', size: 8 },
        samples,
      ),
      null,
    );
  });
  it('says 0 as searched, and names what else has the shape', () => {
    assert.equal(
      placedText({ name: 'Valve box', placed: 0, others: 2, othersAt: '5,6' }),
      'Valve box: placed: 0, searched in the drawing area (2 like it in another layer or colour, first at 5,6: look first)',
    );
    assert.equal(
      placedText({ name: 'Head', placed: 3, others: 0, othersAt: null }),
      'Head: placed: 3',
    );
  });
});

describe('gapCrossings', () => {
  it('counts each stroke that crosses a gap once, not one along it or outside it', () => {
    const gaps = [
      { x0: 10, x1: 40, y: 100 },
      { x0: 10, x1: 40, y: 200 },
    ];
    const strokes = [
      // A wall face down through both gaps.
      { pts: [20, 50, 20, 250] },
      // A hatch stroke through the first, as a zigzag meeting it twice.
      { pts: [25, 95, 30, 105, 35, 95] },
      // Along the second gap's line, and past its end.
      { pts: [0, 200, 60, 200] },
      { pts: [50, 150, 50, 250] },
    ];
    assert.deepEqual(gapCrossings(strokes, gaps), [2, 1]);
  });
});

describe('cutBoxes', () => {
  // A key column of three samples 20 points across, at x 100, 30 points
  // apart, and the marks read round it.
  const samples = [
    { x: 100, y: 100, sizePt: 20 },
    { x: 100, y: 130, sizePt: 20 },
    { x: 100, y: 160, sizePt: 20 },
  ];
  const box = (x0: number, y0: number, x1: number, y1: number) => ({
    x0,
    y0,
    x1,
    y1,
  });

  it('finds a box whose lower edge cuts a sample, through the piece left outside', () => {
    const edge = box(0, 0, 300, 127);
    const piece = { x: 100, y: 133, sizePt: 12 };
    assert.deepEqual(cutBoxes(samples, [edge], [piece]), [edge]);
  });

  it('finds a box whose side cuts the column, as a key beside a title block is cut', () => {
    const side = box(105, 0, 400, 400);
    const piece = { x: 97.5, y: 130, sizePt: 15 };
    assert.deepEqual(cutBoxes(samples, [side], [piece]), [side]);
  });

  it('takes a piece that ends short of the edge, within CUT_EDGE', () => {
    const edge = box(0, 0, 300, 127);
    const short = { x: 100, y: 127 + CUT_EDGE + 3, sizePt: 8 };
    assert.deepEqual(cutBoxes(samples, [edge], [short]), [edge]);
    const clear = { x: 100, y: 127 + 2 * CUT_EDGE + 5, sizePt: 8 };
    assert.deepEqual(cutBoxes(samples, [edge], [clear]), []);
  });

  it('finds no cut where the edge passes between rows, through no mark', () => {
    const between = box(0, 0, 300, 115);
    const marks = samples.map((s) => ({ ...s, sizePt: 8 }));
    assert.deepEqual(cutBoxes(samples, [between], marks), []);
  });

  it('finds no cut where the box holds the whole column, or none of it', () => {
    const marks = [{ x: 100, y: 133, sizePt: 12 }];
    assert.deepEqual(cutBoxes(samples, [box(0, 0, 300, 300)], marks), []);
    assert.deepEqual(cutBoxes(samples, [box(500, 500, 600, 600)], marks), []);
  });

  it('finds no cut through a mark beside the column, clear of its strip', () => {
    // A placed symbol across the edge, 40 points left of the samples.
    const edge = box(0, 0, 300, 127);
    const beside = { x: 50, y: 127, sizePt: 10 };
    assert.deepEqual(cutBoxes(samples, [edge], [beside]), []);
  });

  it('finds nothing for a sheet with no key column', () => {
    assert.deepEqual(
      cutBoxes([], [box(0, 0, 300, 127)], [{ x: 100, y: 133, sizePt: 12 }]),
      [],
    );
  });
});

describe('underSample', () => {
  const sample = { x: 100, y: 130, sizePt: 20 };
  it('takes a middle within half the sample both ways', () => {
    assert.equal(underSample(sample, 100, 133), true);
    assert.equal(underSample(sample, 110, 140), true);
  });
  it('leaves a symbol beside the sample, clear of it', () => {
    assert.equal(underSample(sample, 72, 144), false);
    assert.equal(underSample(sample, 100, 156), false);
  });
});

describe('edgeCuts', () => {
  // A mark 20 points across at 100,130.
  const mark = { x: 100, y: 130, sizePt: 20 };
  const box = (x0: number, y0: number, x1: number, y1: number) => ({
    x0,
    y0,
    x1,
    y1,
  });
  it('finds an edge through the mark, its middle in the box or out', () => {
    assert.equal(edgeCuts(box(0, 0, 300, 125), mark), true);
    assert.equal(edgeCuts(box(0, 0, 300, 135), mark), true);
    assert.equal(edgeCuts(box(95, 0, 300, 300), mark), true);
  });
  it('finds an edge that ends short of the mark within CUT_EDGE', () => {
    assert.equal(edgeCuts(box(0, 0, 300, 120 - CUT_EDGE / 2), mark), true);
    assert.equal(edgeCuts(box(0, 0, 300, 120 - 2 * CUT_EDGE), mark), false);
  });
  it('leaves a mark wholly inside a box, or clear of it', () => {
    assert.equal(edgeCuts(box(0, 0, 300, 300), mark), false);
    assert.equal(edgeCuts(box(200, 0, 300, 300), mark), false);
  });
});
