// A legend that writes each row twice, one language under the other: when
// the caption level with the sample lost letters (marked unreliable), the
// whole line at one offset under or over every such caption names the row.
// Captions are invented; letters lost are shown as the spaces a writer left.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type LegendOptions, readLegend } from '../../src/drawing/legend.ts';
import type { Label, Stroke } from '../../src/drawing/model.ts';

const MM = 72 / 25.4;
const OPTIONS: LegendOptions = {
  gap: 8 * MM,
  minSample: 4 * MM,
  maxSample: 60 * MM,
  reach: 110 * MM,
  aligned: true,
};

const label = (
  text: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  unreliable = false,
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
  ...(unreliable ? { unreliable: true } : {}),
});

/** A sample line on its own layer and colour, level with a caption at y. */
const sample = (row: number, y: number): Stroke => ({
  layer: row,
  color: row + 1,
  width: 1,
  dash: '',
  pts: [40, y, 100, y],
});

interface Row {
  /** The caption level with the sample, and whether it lost letters. */
  caption: string;
  lost: boolean;
  /** The other language's line, if the legend writes one. */
  line?: string;
}

/**
 * A legend whose rows lie `pitch` apart, the caption level with its sample
 * and the other line `offset` under it (over it when negative), 12 high.
 */
function legend(rows: Row[], pitch: number, offset: number) {
  const strokes: Stroke[] = [];
  const labels: Label[] = [];
  rows.forEach((row, i) => {
    const y = 60 + i * pitch;
    strokes.push(sample(i, y));
    labels.push(label(row.caption, 120, y - 6, 240, y + 6, row.lost));
    if (row.line)
      labels.push(
        label(row.line, 118, y + offset - 6, 236, y + offset + 6, false),
      );
  });
  return { strokes, labels };
}

const BILINGUAL: Row[] = [
  { caption: 'צי ור  י  קרי ', lost: true, line: 'cold water supply' },
  { caption: 'צי ור  י  ח י ', lost: true, line: 'hot water supply' },
  { caption: 'קו  יקוז', lost: true, line: 'condensate drain' },
];

describe('a legend row whose caption lost letters', () => {
  it('is named by the line under each caption, though it lies nearer the next row', () => {
    // Rows 26 apart, the second line 14 under its caption: 12 from the next.
    const { strokes, labels } = legend(BILINGUAL, 26, 14);
    const entries = readLegend(strokes, labels, OPTIONS);
    assert.deepEqual(
      entries.map((e) => [e.text, e.layer]),
      [
        ['cold water supply', 0],
        ['hot water supply', 1],
        ['condensate drain', 2],
      ],
    );
    // The row keeps its caption's place; its box takes in the line.
    const first = entries[0];
    assert.ok(first);
    assert.equal(first.y, 60);
    assert.deepEqual(first.line, [118, 68, 236, 80]);
    assert.equal(first.y1, 80);
  });

  it('is named by the line over each caption, the other way round', () => {
    const { strokes, labels } = legend(BILINGUAL, 30, -14);
    assert.deepEqual(
      readLegend(strokes, labels, OPTIONS).map((e) => e.text),
      ['cold water supply', 'hot water supply', 'condensate drain'],
    );
  });

  it('counts rows whose caption reads whole towards the pattern', () => {
    // One caption lost letters; the two others read whole and show the
    // second line at the same offset.
    const rows: Row[] = [
      { caption: 'צינור מים קרים', lost: false, line: 'cold water supply' },
      { caption: 'צי ור  י  ח י ', lost: true, line: 'hot water supply' },
      { caption: 'קו ניקוז', lost: false, line: 'condensate drain' },
    ];
    const { strokes, labels } = legend(rows, 30, 14);
    assert.deepEqual(
      readLegend(strokes, labels, OPTIONS).map((e) => e.text),
      ['צינור מים קרים', 'hot water supply', 'קו ניקוז'],
    );
  });

  it('stays unnamed with --level-captions', () => {
    const { strokes, labels } = legend(BILINGUAL, 26, 14);
    assert.deepEqual(
      readLegend(strokes, labels, { ...OPTIONS, levelCaptions: true }),
      [],
    );
  });

  it('stays unnamed when the legend writes no second line', () => {
    const rows = BILINGUAL.map(({ caption, lost }) => ({ caption, lost }));
    const { strokes, labels } = legend(rows, 30, 14);
    assert.deepEqual(readLegend(strokes, labels, OPTIONS), []);
  });

  it('stays unnamed when lines fit both under and over every caption', () => {
    // Lines halfway between rows: each could name the row above or below.
    const { strokes, labels } = legend(BILINGUAL, 30, 15);
    labels.push(label('legend of pipes', 118, 39, 236, 51));
    assert.deepEqual(readLegend(strokes, labels, OPTIONS), []);
  });

  it('is not named by one note under a single caption', () => {
    // One row lost letters, and a note lies under it; no other row writes
    // a second line, so nothing shows the legend writes rows twice.
    const rows: Row[] = [
      { caption: 'cold water', lost: false },
      { caption: 'storm drain', lost: false },
      { caption: 'fire main', lost: false },
      { caption: 'צי ור  י  ח י ', lost: true, line: 'all pipes insulated' },
    ];
    const { strokes, labels } = legend(rows, 30, 14);
    assert.deepEqual(
      readLegend(strokes, labels, OPTIONS).map((e) => e.text),
      ['cold water', 'storm drain', 'fire main'],
    );
  });

  it('changes nothing on a legend whose captions read whole', () => {
    const rows: Row[] = [
      { caption: 'cold water', lost: false, line: 'מים קרים' },
      { caption: 'hot water', lost: false, line: 'מים חמים' },
      { caption: 'storm drain', lost: false, line: 'ניקוז' },
    ];
    const { strokes, labels } = legend(rows, 26, 14);
    const entries = readLegend(strokes, labels, OPTIONS);
    assert.deepEqual(
      entries.map((e) => e.text),
      ['cold water', 'hot water', 'storm drain'],
    );
    assert.equal(
      entries.some((e) => e.line),
      false,
    );
  });
});
