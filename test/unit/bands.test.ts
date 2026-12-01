// Thin filled bands: a pipe some programs export as a filled shape, not a
// line. The reader keeps the fill and adds a line along the band's middle.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pickLayer, strokesOf } from '../../src/commands/common.ts';
import { bandCentre, readSheet } from '../../src/drawing/extract.ts';
import { BAND, type Sheet, styleText } from '../../src/drawing/model.ts';
import { splitAtWidths } from '../../src/drawing/runs.ts';
import { PdfDocument } from '../../src/pdf/document.ts';
import { buildPdf, Content } from '../fixtures/pdf.ts';

const read = (content: Content): Sheet =>
  readSheet(
    PdfDocument.open(buildPdf([{ width: 800, height: 600, content }])),
    0,
  );

/** A rectangle from (x0, y) to (x1, y), `w` points across. */
const rect = (x0: number, x1: number, y: number, w: number): number[] => [
  x0,
  y - w / 2,
  x1,
  y - w / 2,
  x1,
  y + w / 2,
  x0,
  y + w / 2,
];

const lengthOf = (pts: readonly number[]): number =>
  Math.hypot(
    (pts[2] as number) - (pts[0] as number),
    (pts[3] as number) - (pts[1] as number),
  );

describe('the middle line of a thin band', () => {
  it('runs along a rectangle, as wide as it is', () => {
    const band = bandCentre(rect(10, 110, 50, 2));
    assert.ok(band);
    assert.ok(Math.abs(band.width - 2) < 1e-9);
    assert.deepEqual(
      band.pts.map((v) => Math.round(v * 1000) / 1000),
      [10, 50, 110, 50],
    );
  });

  it('ignores a closing corner, and corners in the middle of a side', () => {
    const pts = [10, 49, 60, 49, 110, 49, 110, 51, 10, 51, 10, 49];
    const band = bandCentre(pts);
    assert.ok(band);
    assert.ok(Math.abs(band.width - 2) < 1e-9);
    assert.ok(Math.abs(lengthOf(band.pts) - 100) < 1e-6);
  });

  it('follows a sloping band, and takes a mitred end at its middle', () => {
    // 100 points long on the middle, 4 across, at 30 degrees; the far end is
    // cut at 45 degrees, as where two pipes meet at a corner.
    const a = Math.PI / 6;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const vx = -uy;
    const vy = ux;
    const at = (t: number, s: number): [number, number] => [
      200 + ux * t + vx * s,
      100 + uy * t + vy * s,
    ];
    const pts = [...at(0, -2), ...at(98, -2), ...at(102, 2), ...at(0, 2)];
    const band = bandCentre(pts);
    assert.ok(band);
    assert.ok(Math.abs(band.width - 4) < 1e-9);
    assert.ok(Math.abs(lengthOf(band.pts) - 100) < 1e-6);
    const angle = Math.atan2(
      (band.pts[3] as number) - (band.pts[1] as number),
      (band.pts[2] as number) - (band.pts[0] as number),
    );
    assert.ok(Math.abs(Math.abs(Math.sin(angle)) - 0.5) < 1e-6);
  });

  it('keeps the width as drawn', () => {
    assert.ok(
      Math.abs((bandCentre(rect(0, 100, 0, 1.46))?.width ?? 0) - 1.46) < 1e-9,
    );
  });

  it('is not found in a triangle, a bend, or a band too wide or too thin', () => {
    assert.equal(bandCentre([0, 0, 40, 3, 0, 6]), null);
    // An L: two arms 60 points long and 2 across.
    assert.equal(bandCentre([0, 0, 60, 0, 60, 60, 58, 60, 58, 2, 0, 2]), null);
    assert.equal(bandCentre(rect(0, 400, 0, 20)), null);
    assert.equal(bandCentre(rect(0, 100, 0, 0.05)), null);
  });

  it('marks a band short under six times its width, and drops a shorter one', () => {
    assert.equal(bandCentre(rect(0, 100, 0, 2))?.short, false);
    assert.equal(bandCentre(rect(0, 10, 0, 2))?.short, true);
    assert.equal(bandCentre(rect(0, 10, 0, 10))?.short, true);
    // Half a round symbol: as long as a short band, but rounded.
    const half: number[] = [];
    for (let k = 0; k <= 16; k++)
      half.push(
        Math.cos((Math.PI * k) / 16) * 5,
        Math.sin((Math.PI * k) / 16) * 5,
      );
    assert.equal(bandCentre(half), null);
  });
});

describe('filled wall bands', () => {
  it('keeps a grey band as its edges, turned or not, and not as a pipe', () => {
    const c = new Content();
    c.ops.push({ kind: 'raw', text: '0.4 g' });
    c.polyline(
      [
        [10, 40],
        [110, 40],
        [110, 48],
        [10, 48],
      ],
      'f',
    );
    const a = Math.PI / 6;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const vx = -uy;
    const vy = ux;
    const at = (t: number, s: number): [number, number] => [
      200 + ux * t + vx * s,
      100 + uy * t + vy * s,
    ];
    c.polyline([at(0, -3), at(80, -3), at(80, 3), at(0, 3)], 'f');
    const sheet = read(c);
    assert.equal(sheet.strokes.filter((s) => s.dash === BAND).length, 0);
    assert.equal(sheet.wallBands.length, 2);
    const flat = sheet.wallBands[0];
    const turned = sheet.wallBands[1];
    assert.ok(flat && turned);
    assert.ok(Math.abs(flat.width - 8) < 1e-6);
    // The file rounds coordinates, so a turned edge is not exact.
    assert.ok(Math.abs(turned.width - 6) < 1e-3);
    const angle = Math.atan2(
      (turned.pts[3] as number) - (turned.pts[1] as number),
      (turned.pts[2] as number) - (turned.pts[0] as number),
    );
    assert.ok(Math.abs(angle - a) < 1e-6, `${angle}`);
  });

  it('keeps a coloured band too wide for a pipe as a wall, and a thin one as a pipe', () => {
    const wide = new Content().pen(0xff0000, 0.1);
    wide.polyline(
      [
        [0, 0],
        [100, 0],
        [100, 20],
        [0, 20],
      ],
      'f',
    );
    const wideSheet = read(wide);
    assert.equal(wideSheet.wallBands.length, 1);
    assert.equal(wideSheet.strokes.filter((s) => s.dash === BAND).length, 0);
    assert.ok(Math.abs((wideSheet.wallBands[0]?.width ?? 0) - 20) < 1e-6);
    const thin = new Content().pen(0xff0000, 0.1);
    thin.polyline(
      [
        [0, 0],
        [100, 0],
        [100, 4],
        [0, 4],
      ],
      'f',
    );
    const thinSheet = read(thin);
    // The edges are kept so area can judge the thickness; the centre line
    // is still the pipe.
    assert.equal(thinSheet.wallBands.length, 1);
    assert.equal(thinSheet.strokes.filter((s) => s.dash === BAND).length, 1);
  });
});

describe('reading filled bands', () => {
  it('adds a band line in the fill colour, and keeps the fill', () => {
    const c = new Content().pen(0xff7f00, 0.1);
    c.polyline(
      [
        [10, 50],
        [110, 50],
        [110, 52.2],
        [10, 52.2],
      ],
      'f',
    );
    const sheet = read(c);
    assert.equal(sheet.fills.length, 1);
    assert.equal(sheet.strokes.length, 1);
    const s = sheet.strokes[0];
    assert.ok(s);
    assert.equal(s.color, 0xff7f00);
    assert.equal(s.dash, BAND);
    assert.equal(s.width, 2.2);
    assert.equal(styleText(s), 'w2.20 band');
    assert.ok(Math.abs(lengthOf(s.pts) - 100) < 1e-6);
  });

  it('leaves grey and black bands as fills only: walls, poché, scale bars', () => {
    const c = new Content();
    c.ops.push({ kind: 'raw', text: '0.5 g' });
    c.polyline(
      [
        [10, 50],
        [110, 50],
        [110, 54],
        [10, 54],
      ],
      'f',
    );
    c.ops.push({ kind: 'raw', text: '0 g' });
    c.polyline(
      [
        [10, 80],
        [110, 80],
        [110, 83],
        [10, 83],
      ],
      'f',
    );
    const sheet = read(c);
    assert.equal(sheet.fills.length, 2);
    assert.equal(sheet.strokes.length, 0);
  });

  it('draws a band filled and outlined in its own colour once, along its middle', () => {
    const c = new Content().pen(0x00aa00, 0.2);
    c.polyline(
      [
        [10, 50],
        [110, 50],
        [110, 52],
        [10, 52],
      ],
      'b',
    );
    const sheet = read(c);
    assert.deepEqual(
      sheet.strokes.map((s) => [s.dash, Math.round(lengthOf(s.pts))]),
      [[BAND, 100]],
    );
  });

  it('keeps the outline of a band outlined in another colour', () => {
    const c = new Content().pen(0x00aa00, 0.2);
    c.ops.push({ kind: 'raw', text: '0 0 0 RG' });
    c.polyline(
      [
        [10, 50],
        [110, 50],
        [110, 52],
        [10, 52],
      ],
      'b',
    );
    const sheet = read(c);
    assert.deepEqual(sheet.strokes.map((s) => [s.color, s.dash]).sort(), [
      [0, ''],
      [0x00aa00, BAND],
    ]);
  });
});

describe('joining band halves', () => {
  const half = (
    y0: number,
    y1: number,
    x0 = 10,
    x1 = 210,
  ): [number, number][] => [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];

  it('rounds widths to a tenth of a point', () => {
    const c = new Content().pen(0x0066ff, 0.1);
    c.polyline(half(50, 51.46), 'f');
    c.polyline(half(80, 81.54), 'f');
    assert.deepEqual(
      read(c).strokes.map((s) => s.width),
      [1.5, 1.5],
    );
  });

  it('reads a pipe drawn as two half bands as one band along its middle', () => {
    const c = new Content().pen(0xff7f00, 0.1);
    c.polyline(half(100, 104.53), 'f');
    c.polyline(half(104.53, 109.06, 12, 208), 'f');
    // Outlined in black, as exported: the outline stays a line of its own.
    c.ops.push({ kind: 'raw', text: '0 0 0 RG 0.28 w' });
    c.polyline(half(100, 109.06), 's');
    const sheet = read(c);
    const bands = sheet.strokes.filter((s) => s.dash === BAND);
    assert.equal(bands.length, 1);
    const b = bands[0];
    assert.ok(b);
    assert.equal(b.width, 9.1);
    assert.ok(Math.abs(lengthOf(b.pts) - 200) < 1e-6);
    assert.ok(Math.abs((b.pts[1] as number) - 104.53) < 1e-6);
    assert.equal(sheet.strokes.filter((s) => s.color === 0).length, 1);
  });

  it('keeps a short piece of pipe only as one of two halves', () => {
    const c = new Content().pen(0xff7f00, 0.1);
    // A stub 7 points long between two joints, in two halves.
    c.polyline(half(100, 104.53, 10, 17), 'f');
    c.polyline(half(104.53, 109.06, 10, 17), 'f');
    // A ring round a joint: two short pieces end to end, no half beside it.
    c.polyline(half(200, 204.5, 10, 11.4), 'f');
    c.polyline(half(204.5, 209, 10, 11.4), 'f');
    // A lone coloured square.
    c.polyline(half(300, 310, 10, 20), 'f');
    const bands = read(c).strokes;
    assert.equal(bands.length, 1);
    assert.equal(bands[0]?.width, 9.1);
    assert.ok(Math.abs(lengthOf(bands[0]?.pts ?? []) - 7) < 1e-6);
  });

  it('keeps two pipes apart that lie side by side with a gap', () => {
    const c = new Content().pen(0xff7f00, 0.1);
    c.polyline(half(100, 104.5), 'f');
    c.polyline(half(106, 110.5), 'f');
    assert.equal(read(c).strokes.length, 2);
  });

  it('keeps halves of other colours, or that overlap little, apart', () => {
    const c = new Content().pen(0xff7f00, 0.1);
    c.polyline(half(100, 104.5), 'f');
    c.polyline(half(104.5, 109, 150, 400), 'f');
    c.pen(0x0066ff, 0.1);
    c.polyline(half(200, 204.5), 'f');
    c.pen(0x00aa00, 0.1);
    c.polyline(half(204.5, 209), 'f');
    assert.equal(read(c).strokes.length, 4);
  });
});

describe('bands at a bend', () => {
  const box = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): [number, number][] => [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];

  it('meet where their middle lines cross, through the fitting', () => {
    const c = new Content().pen(0xff7f00, 0.1);
    // Across from 10 to 100 on y = 50, then down from 56 to 150 on x = 106;
    // the elbow between them is no band.
    c.polyline(box(10, 48, 100, 52), 'f');
    c.polyline(box(104, 56, 108, 150), 'f');
    const lengths = read(c)
      .strokes.map((s) => Math.round(lengthOf(s.pts) * 1000) / 1000)
      .sort((a, b) => a - b);
    assert.deepEqual(lengths, [96, 100]);
  });

  it('carries a branch to the middle of the pipe it joins', () => {
    const c = new Content().pen(0xff7f00, 0.1);
    c.polyline(box(10, 48, 200, 52), 'f');
    c.polyline(box(98, 56, 102, 150), 'f');
    const lengths = read(c)
      .strokes.map((s) => Math.round(lengthOf(s.pts) * 1000) / 1000)
      .sort((a, b) => a - b);
    assert.deepEqual(lengths, [100, 190]);
  });

  it('leaves ends alone that are far from a corner, or in another colour', () => {
    const c = new Content().pen(0xff7f00, 0.1);
    c.polyline(box(10, 48, 100, 52), 'f');
    c.polyline(box(124, 76, 128, 150), 'f');
    c.pen(0x0066ff, 0.1);
    c.polyline(box(10, 248, 100, 252), 'f');
    c.pen(0xff7f00, 0.1);
    c.polyline(box(104, 256, 108, 350), 'f');
    const lengths = read(c)
      .strokes.map((s) => Math.round(lengthOf(s.pts) * 1000) / 1000)
      .sort((a, b) => a - b);
    assert.deepEqual(lengths, [74, 90, 90, 94]);
  });
});

describe('picking band lines', () => {
  const c = new Content().pen(0xff7f00, 0.5);
  c.line(10, 20, 200, 20);
  c.dash([6, 3]).line(10, 30, 200, 30).dash();
  c.polyline(
    [
      [10, 50],
      [110, 50],
      [110, 52],
      [10, 52],
    ],
    'f',
  );
  const sheet = read(c);
  const take = (spec: string) =>
    strokesOf(sheet, pickLayer(sheet, spec)).map((s) => s.dash);

  it('takes bands by the word band, and with a width', () => {
    assert.deepEqual(take('(no layer)@#ff7f00 band'), [BAND]);
    assert.deepEqual(take('(no layer)@#ff7f00 w2.00 band'), [BAND]);
    assert.deepEqual(take('(no layer) w2 band'), [BAND]);
  });

  it('leaves bands out of solid and dashed', () => {
    assert.deepEqual(take('(no layer)@#ff7f00 solid'), ['']);
    assert.deepEqual(take('(no layer)@#ff7f00 dashed'), ['6-3']);
    assert.deepEqual(take('(no layer)@#ff7f00'), ['', '6-3', BAND]);
  });
});

describe('a band run cut where its width changes', () => {
  const runOf = (length: number) => ({
    x0: 0,
    y0: 0,
    x1: length,
    y1: 0,
    length,
    parts: 3,
    drawn: [0, length],
  });
  const piece = (x0: number, x1: number, width: number) => ({
    x0,
    y0: 0,
    x1,
    y1: 0,
    width,
  });

  it('keeps a run of one width whole, with that width', () => {
    const parts = splitAtWidths(runOf(100), [piece(0, 100, 3)], 10);
    assert.deepEqual(
      parts.map((p) => [p.length, p.width]),
      [[100, 3]],
    );
  });

  it('cuts at a reducer, giving the gap to the nearer piece, and keeps the length', () => {
    const parts = splitAtWidths(
      runOf(200),
      [piece(0, 118, 5), piece(122, 200, 3)],
      10,
    );
    assert.deepEqual(
      parts.map((p) => [p.x0, p.x1, p.width]),
      [
        [0, 120, 5],
        [120, 200, 3],
      ],
    );
    assert.equal(
      parts.reduce((s, p) => s + p.length, 0),
      200,
    );
  });

  it('folds a sliver at a fitting into the pipe beside it', () => {
    const parts = splitAtWidths(
      runOf(200),
      [piece(0, 98, 5), piece(98, 102, 0.4), piece(102, 200, 5)],
      10,
    );
    assert.deepEqual(
      parts.map((p) => [p.length, p.width]),
      [[200, 5]],
    );
  });

  it('leaves a run with no band along it as it is', () => {
    const parts = splitAtWidths(runOf(100), [piece(0, 100, 3)].slice(1), 10);
    assert.deepEqual(
      parts.map((p) => [p.length, p.width]),
      [[100, undefined]],
    );
  });
});
