// Made-up sheets for filing a colour by the legend's own words (Fix 37):
// a 1:100 plan whose legend names four systems by colour, in words, and
// pipes in two colours the legend leaves out, labelled with a system's words
// and a size as an office writes them. Two conventions: captions and labels
// in Latin font text, and in Hebrew stroke-font text (comments). Nothing
// here comes from a real drawing.

import { buildPdf, type Comment, Content } from './pdf.ts';

const M100 = ((72 / 25.4) * 1000) / 100;
const A3 = { width: 1190.55, height: 841.89 };

const PIPE_HE = 'קו';
const WATER_HE = 'מים';

/** Each convention's legend captions and labels. */
export const WORDED = {
  latin: {
    legend: ['Cold water pipe', 'Hot water pipe', 'Drainage pipe', 'Gas pipe'],
    cold: 'Cold water',
    hot: 'Hot water',
  },
  hebrew: {
    legend: [
      `${PIPE_HE} ${WATER_HE} קרים`,
      `${PIPE_HE} ${WATER_HE} חמים`,
      `${PIPE_HE} שפכים`,
      `${PIPE_HE} גז`,
    ],
    cold: `${WATER_HE} קרים`,
    hot: `${WATER_HE} חמים`,
  },
} as const;

/** What the sheets hold, in metres. */
export const WORDED_M = {
  /** Each legend colour's pipe on the plan. */
  legend: 6,
  /** The colour labelled cold water twice: 10 + 8 m. */
  cold: 18,
  /** The colour labelled cold water and hot water: 7 m. */
  mixed: 7,
  /** With `oneRun`, a colour drawn as one run with two cold water labels: 5 m. */
  oneRun: 5,
};
export const WORDED_COLOURS = {
  legend: [0x0040d9, 0xd91a1a, 0x008c33, 0xe6b800],
  cold: '#00bfff',
  mixed: '#ff00ff',
  oneRun: '#22aa22',
};

/** With `risers`, the riser written as one label, in each convention. */
export const WORDED_RISER = {
  latin: { text: 'P-7 Ø50 UP', words: undefined },
  hebrew: { text: 'קו-7 Ø50 עולה', words: 'עולה|יורד' },
} as const;

/**
 * The sheet in one convention. With `labels: false`, the unassigned colours
 * are drawn with no label: a sheet lacking the feature, or a companion
 * sheet whose labels are on another.
 */
export function wordedSheet(
  script: keyof typeof WORDED,
  { labels = true, oneRun = false, risers = false } = {},
): Buffer {
  const words = WORDED[script];
  const c = new Content();
  const comments: Comment[] = [];
  const text = (t: string, x: number, y: number, size = 8) => {
    if (script === 'latin') {
      c.grey(0, 1);
      c.text(t, x, y, size);
    } else
      comments.push({
        text: t,
        x0: x,
        y0: y - size,
        x1: x + t.length * size * 0.55,
        y1: y,
      });
  };
  const ox = 80;
  const oy = 120;
  const pt = (x: number, y: number): [number, number] => [
    ox + x * M100,
    oy + y * M100,
  ];
  WORDED_COLOURS.legend.forEach((colour, i) => {
    c.pen(colour, 1);
    c.line(...pt(0, i * 3), ...pt(WORDED_M.legend, i * 3));
  });
  // A colour the legend leaves out, labelled cold water along both runs.
  c.pen(0x00bfff, 1);
  c.line(...pt(0, 16), ...pt(10, 16));
  c.line(...pt(0, 19), ...pt(8, 19));
  // Another, labelled cold water on one run and hot water on the other.
  c.pen(0xff00ff, 1);
  c.line(...pt(0, 22), ...pt(4, 22));
  c.line(...pt(8, 22), ...pt(11, 22));
  // With oneRun: a colour drawn as one run, with two cold water labels on it.
  if (oneRun) {
    c.pen(0x22aa22, 1);
    c.line(...pt(0, 25), ...pt(WORDED_M.oneRun, 25));
    if (labels) {
      text(`${words.cold} Ø40`, ...pt(0.5, 24.9));
      text(`${words.cold} Ø50`, ...pt(3, 24.9));
    }
  }
  if (risers) text(WORDED_RISER[script].text, ...pt(14, 10));
  if (labels) {
    text(`${words.cold} Ø32`, ...pt(2, 15.9));
    text(`${words.cold} Ø25`, ...pt(2, 18.9));
    text(`${words.cold} Ø20`, ...pt(0.5, 21.9));
    text(`${words.hot} Ø20`, ...pt(8.5, 21.9));
  }
  // The legend.
  const lx = 900;
  text(script === 'latin' ? 'LEGEND' : 'מקרא', lx, 100, 11);
  words.legend.forEach((caption, i) => {
    const y = 140 + i * 26;
    c.pen(WORDED_COLOURS.legend[i] as number, 1);
    c.line(lx, y, lx + 50, y);
    text(caption, lx + 60, y + 3, 9);
  });
  c.grey(0, 1);
  c.text('SCALE 1:100', 1000, 750, 12);
  return buildPdf([{ ...A3, content: c, comments }]);
}
