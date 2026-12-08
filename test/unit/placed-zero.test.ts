// The floors where a counted legend symbol is placed nowhere, from saved
// summaries alone: a sample is its caption, shape and colour; the same shape
// in another colour is counted beside the zero, never as the sample's; and a
// caption that is no symbol's is not listed: a pipe row's, a title's, a
// view's, a tint's, the background's. Two conventions (English and Hebrew captions)
// and a sheet with no legend samples. Every caption and figure is made up.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  captionWords,
  notSymbol,
  placedZeroOf,
} from '../../src/commands/placed-zero.ts';

type Json = Record<string, unknown>;

const row = (
  caption: string,
  style: string,
  placed: number,
  others = 0,
  shape = 'circle',
): Json => ({
  caption,
  shape,
  size: '0.3 x 0.3 m',
  style,
  at: '900,200',
  placed,
  others,
  others_at: others ? '120,340' : null,
});

const RED = 'P-HEADS@#d91a1a w0.50 solid';
const BLACK = 'P-HEADS@#000000 w0.50 solid';

describe('notSymbol: a caption that names no symbol', () => {
  const doc: Json = {
    legend: [
      { text: 'Rain  Water', layer: 'P-RAIN', color: '#008c33', at: '1,1' },
      { text: 'קו שירות', layer: 'P-RAIN', color: '#008c33', at: '1,2' },
    ],
    legend_samples: [
      { caption: 'Zone A', shape: 'filled rectangle', style: '0@#e0e0e0' },
      { caption: 'Tag box', shape: 'filled rectangle', style: '0@#ffffff' },
      { caption: 'Tag box', shape: 'rectangle', style: '0@#000000 w0.25' },
    ],
    sheet_floors: { ids: ['B2'], text: 'BASEMENT 2 FIRE PLAN', how: 'title' },
  };

  it("a pipe row's name, compared without case or runs of spaces", () => {
    assert.equal(notSymbol(row('rain water', RED, 0), doc), 'pipe row');
    assert.equal(notSymbol(row('קו שירות', RED, 0), doc), 'pipe row');
  });

  it("a pipe row's caption opening with the legend's word for pipe", () => {
    const pipe = captionWords([], [], new Set(['line', 'קו']));
    assert.equal(
      notSymbol(row('LINE, WASTE 100 MM', BLACK, 0), doc, pipe),
      'pipe row',
    );
    assert.equal(
      notSymbol(row('קו שירות 50 מ"מ', BLACK, 0), doc, pipe),
      'pipe row',
    );
    // A fitting whose caption names the pipe it sits on.
    assert.equal(notSymbol(row('Cleanout on line', BLACK, 0), doc, pipe), null);
    // With no pipe words, no such rule.
    assert.equal(notSymbol(row('Line valve', BLACK, 0), doc), null);
  });

  it("the sheet's title, or a caption of title-block words only", () => {
    assert.equal(notSymbol(row('BASEMENT 2 FIRE PLAN', RED, 0), doc), 'title');
    assert.equal(notSymbol(row('PLUMBING', BLACK, 0), doc), 'title');
    assert.equal(notSymbol(row('Drawing title:', BLACK, 0), doc), 'title');
    assert.equal(notSymbol(row('שרטוט', BLACK, 0), doc), 'title');
    assert.equal(notSymbol(row('קנ"מ', BLACK, 0), doc), 'title');
    // A firm's name in the title block.
    assert.equal(
      notSymbol(row('Acme Water Engineers Ltd.', BLACK, 0), doc),
      'title',
    );
    assert.equal(notSymbol(row('מהנדסים אלף בע"מ', BLACK, 0), doc), 'title');
    // A fitting's caption with one such word is a symbol's.
    assert.equal(notSymbol(row('Plumbing fixture unit', BLACK, 0), doc), null);
    assert.equal(notSymbol(row('Ceiling head', RED, 0), doc), null);
    // An office's own word.
    const own = captionWords(['Fach']);
    assert.equal(notSymbol(row('FACH', BLACK, 0), doc, own), 'title');
    assert.equal(notSymbol(row('FACH', BLACK, 0), doc), null);
  });

  it("a view's mark: a caption opening with a view word", () => {
    assert.equal(notSymbol(row('SECTION A-A', BLACK, 0), doc), 'view');
    assert.equal(notSymbol(row('חתך ב-ב', BLACK, 0), doc), 'view');
    assert.equal(
      notSymbol(row('Floor drain, see detail 3', BLACK, 0), doc),
      null,
    );
    const own = captionWords([], ['Schnitt']);
    assert.equal(notSymbol(row('Schnitt B', BLACK, 0), doc, own), 'view');
    assert.equal(notSymbol(row('Schnitt B', BLACK, 0), doc), null);
  });

  it('a tint: every sample under the caption too pale to show', () => {
    assert.equal(
      notSymbol(row('Zone A', '0@#e0e0e0', 0, 0, 'filled rectangle'), doc),
      'tint',
    );
    // A mask under an outline drawn in ink is a symbol's.
    assert.equal(
      notSymbol(row('Tag box', '0@#ffffff', 0, 0, 'filled rectangle'), doc),
      null,
    );
    // No sample listed: the row's own colour.
    assert.equal(notSymbol(row('Mask', '0@#f0f0f0', 0), {}), 'tint');
  });

  it("the background's: a referenced file's layer", () => {
    assert.equal(
      notSymbol(row('Floor trap', 'BASE-PLAN|FIXT@#8899aa w0.30', 0), doc),
      'background',
    );
  });
});

describe('placedZeroOf', () => {
  const floors = [{ floor: 'B1' }, { floor: 'B2' }, { floor: 'B3' }];

  it('lists a zero in its own colour with the marks of its shape in another', () => {
    const sheets = [
      {
        floor: 'B1',
        file: 'b1.pdf',
        doc: {
          legend_placed: [
            row('Ceiling head', RED, 0, 29),
            row('Wall head', BLACK, 4),
          ],
        },
      },
    ];
    assert.deepEqual(placedZeroOf(floors, sheets), [
      {
        floor: 'B1',
        caption: 'Ceiling head',
        shape: 'circle',
        colour: '#d91a1a',
        others: 29,
        others_at: { sheet: 'b1.pdf', at: '120,340' },
      },
    ]);
  });

  it('takes a caption as placed on a floor when any sample beside it is, on any of its sheets', () => {
    const sheets = [
      // B2: one sheet places the red head; the other's red is 0.
      { floor: 'B2', doc: { legend_placed: [row('ראש תקרה', RED, 3)] } },
      { floor: 'B2', doc: { legend_placed: [row('ראש תקרה', RED, 0, 5)] } },
      // B3: the caption's black sample placed, its red one nowhere.
      {
        floor: 'B3',
        file: 'b3.pdf',
        doc: {
          legend_placed: [row('ראש תקרה', BLACK, 6), row('ראש תקרה', RED, 0)],
        },
      },
    ];
    assert.deepEqual(placedZeroOf(floors, sheets), []);
  });

  it('leaves a zero in doubt when its shape is placed in its own colour on another layer', () => {
    const symbols = (style: string) => [
      { shape: 'circle', size: '0.32 x 0.32 m', style, count: 12, legend: '-' },
    ];
    const sheet = (style: string) => [
      {
        floor: 'B1',
        doc: {
          legend_placed: [row('Ceiling head', RED, 0, 12)],
          symbols: symbols(style),
        },
      },
    ];
    // The key on a layer of its own, the heads on the plan's: in doubt.
    assert.deepEqual(
      placedZeroOf(floors, sheet('P-PLAN@#d91a1a w0.25 solid')),
      [],
    );
    // In another colour: none in its own.
    assert.equal(
      placedZeroOf(floors, sheet('P-PLAN@#00a0ff w0.25 solid')).length,
      1,
    );
    // Marks summary keys to another caption are that symbol's.
    const keyed = sheet('P-PLAN@#d91a1a w0.25 solid');
    (keyed[0]?.doc.symbols[0] as Record<string, unknown>).legend = 'Wall head';
    assert.equal(placedZeroOf(floors, keyed).length, 1);
  });

  it('leaves out captions that name no symbol, and a sheet with no samples', () => {
    const sheets = [
      {
        floor: 'B1',
        doc: {
          legend: [{ text: 'XW-9' }],
          legend_placed: [
            row('XW-9', BLACK, 0, 28, 'square'),
            row('PLUMBING', BLACK, 0, 0, 'square'),
            row('Floor trap', 'X-REF|FIXT@#8899aa w0.30 solid', 0),
          ],
        },
      },
      { floor: 'B2', doc: { legend_placed: [] } },
      { floor: 'B3', doc: {} },
    ];
    assert.deepEqual(placedZeroOf(floors, sheets), []);
  });
});
