// Made-up sheets for `summary --system` and `--legend-from`: systems named by
// layer or style when the legend is not on the plan. Two conventions, each a
// plan and a separate key sheet: a layered set plotted in greys, keyed by
// layer name, and a set with no layers keyed by colour and dash. Every line,
// caption and number here is invented.

import { buildPdf, Content, type PageSpec } from './pdf.ts';

/** Points per metre at 1:100. */
const M = ((72 / 25.4) * 1000) / 100;
const A3 = { width: 1190.55, height: 841.89 };

/** What the layered plan holds, in metres. */
export const LAYERED = {
  /** P-SUP: 10 m in grey and 2 m in black, as a set greys most of a layer. */
  supply_m: 12,
  /** P-DRN dashed, under the slab. */
  drain_m: 8,
  /** A-WALL: walls in black, no system. */
  walls_m: 2 * (30 + 16),
};

/**
 * A 1:100 plan on layers, every line in grey or black and no legend on the
 * sheet: supply on P-SUP, drainage dashed on P-DRN, walls on A-WALL.
 */
export function layeredPlan(): Buffer {
  const c = new Content();
  const x = 60;
  const y = 100;
  c.layer('A-WALL').grey(0, 1.4);
  c.polyline(
    [
      [x, y],
      [x + 30 * M, y],
      [x + 30 * M, y + 16 * M],
      [x, y + 16 * M],
    ],
    's',
  );
  c.end();
  c.layer('P-SUP');
  c.grey(0.6, 0.5);
  c.line(x + 2 * M, y + 3 * M, x + 12 * M, y + 3 * M);
  c.grey(0, 0.5);
  c.line(x + 2 * M, y + 6 * M, x + 4 * M, y + 6 * M);
  c.end();
  c.layer('P-DRN').grey(0, 0.5).dash([6, 3]);
  c.line(x + 2 * M, y + 10 * M, x + 10 * M, y + 10 * M);
  c.dash().end();
  c.grey(0, 1);
  c.text('GROUND FLOOR PLAN  SCALE 1:100', 700, 780, 12);
  return buildPdf([{ ...A3, content: c }]);
}

/**
 * The layered set's key sheet: four line rows, each a sample on a layer and
 * its caption to the right. P-DRN has two rows told apart by dash: the plan
 * draws only the dashed one. P-GAS is on no layer of the plan.
 */
export function layeredKey(): Buffer {
  const c = new Content();
  const rows: Array<[string, number[], string]> = [
    ['P-SUP', [], 'DOMESTIC SUPPLY PIPING'],
    ['P-DRN', [6, 3], 'DRAIN PIPING BELOW SLAB'],
    ['P-DRN', [], 'DRAIN PIPING ABOVE SLAB'],
    ['P-GAS', [], 'GAS PIPING'],
  ];
  rows.forEach(([layer, dash, caption], i) => {
    const y = 120 + i * 24;
    c.layer(layer).grey(0, 0.5).dash(dash);
    c.line(100, y, 150, y);
    c.dash().end();
    c.grey(0, 1);
    c.text(caption, 160, y + 3, 9);
  });
  c.text('PLUMBING SYMBOLS', 100, 90, 12);
  return buildPdf([{ ...A3, content: c }]);
}

/** What the colour plan holds, in metres. */
export const COLOURED = {
  cold_m: 12,
  hot_m: 7,
  colours: { cold: '#0050c8', hot: '#c81e1e' },
};

/**
 * A 1:100 plan with no layers: cold water solid blue, hot water dashed red,
 * walls in black, and no legend on the sheet.
 */
export function colourPlan(): Buffer {
  const c = new Content();
  const x = 60;
  const y = 100;
  c.grey(0, 1.4);
  c.polyline(
    [
      [x, y],
      [x + 30 * M, y],
      [x + 30 * M, y + 16 * M],
      [x, y + 16 * M],
    ],
    's',
  );
  c.pen(0x0050c8, 0.7);
  c.line(x + 2 * M, y + 3 * M, x + 14 * M, y + 3 * M);
  c.pen(0xc81e1e, 0.7).dash([8, 4]);
  c.line(x + 2 * M, y + 8 * M, x + 9 * M, y + 8 * M);
  c.dash();
  c.grey(0, 1);
  c.text('FIRST FLOOR  SCALE 1:100', 700, 780, 12);
  return buildPdf([{ ...A3, content: c }]);
}

/**
 * The colour set's key sheet, with no layers and its captions to the left of
 * the samples, as a right-to-left legend reads: cold and hot water in the
 * plan's colours and dash, gas in a green the plan does not draw, and an
 * existing pipe in grey, which no style alone can match.
 */
export function colourKey(): Buffer {
  const c = new Content();
  const rows: Array<[number | null, number[], string]> = [
    [0x0050c8, [], 'Cold water supply'],
    [0xc81e1e, [8, 4], 'Hot water supply'],
    [0x1e8c1e, [], 'Gas line'],
    [null, [], 'Existing pipe'],
  ];
  rows.forEach(([colour, dash, caption], i) => {
    const y = 120 + i * 24;
    if (colour === null) c.grey(0.5, 0.7);
    else c.pen(colour, 0.7);
    c.dash(dash);
    c.line(400, y, 450, y);
    c.dash();
    c.grey(0, 1);
    c.text(caption, 300, y + 3, 9);
  });
  return buildPdf([{ ...A3, content: c }]);
}

/** A sheet with a title and a scale and no legend: nothing to key a plan. */
export function keylessSheet(): Buffer {
  const c = new Content();
  c.grey(0, 1);
  c.text('GENERAL NOTES', 100, 100, 12);
  c.text('SCALE 1:100', 100, 130, 10);
  return buildPdf([{ ...A3, content: c }]);
}

// Windows-1252 for bytes 0x80 to 0x9A, 0 where it has none.
const CP1252 = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0, 0x017d, 0, 0, 0x2018, 0x2019, 0x201c, 0x201d,
  0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161,
];

/**
 * Hebrew as a PDF writer stores a DOS Hebrew stroke font's comment when it
 * leaves a space for each letter it could not convert: a partial word.
 */
function lostLetters(text: string): string {
  return [...text]
    .reverse()
    .map((c) => {
      const i = c.charCodeAt(0) - 0x05d0;
      if (i < 0 || i > 26) return c;
      if ('בםןנאלמרת'.includes(c)) return ' ';
      return String.fromCharCode(CP1252[i] || 0x80 + i);
    })
    .join('');
}

/**
 * The layered set's key sheet as a writer that lost letters exported it:
 * three line rows, on P-SUP, P-DRN and P-GAS, whose stroke-font captions are
 * partial words, so no row can be named from them, and notes in the same
 * font.
 */
export function lostLetterKey(): Buffer {
  const c = new Content();
  const rows: Array<[string, number[], string]> = [
    ['P-SUP', [], 'צינור אספקה'],
    ['P-DRN', [6, 3], 'צינור ניקוז'],
    ['P-GAS', [], 'צינור גז'],
  ];
  const notes = ['מגוף ראשי', 'שסתום אל חוזר', 'תא ביקורת', 'מחסום רצפה'];
  const comments: PageSpec['comments'] = [];
  rows.forEach(([layer, dash, caption], i) => {
    const y = 120 + i * 24;
    c.layer(layer).grey(0, 0.5).dash(dash);
    c.line(100, y, 150, y);
    c.dash().end();
    comments.push({
      text: lostLetters(caption),
      x0: 160,
      y0: y - 6,
      x1: 250,
      y1: y + 6,
    });
  });
  notes.forEach((note, i) => {
    comments.push({
      text: lostLetters(note),
      x0: 600,
      y0: 300 + i * 30,
      x1: 700,
      y1: 312 + i * 30,
    });
  });
  return buildPdf([{ ...A3, content: c, comments }]);
}
