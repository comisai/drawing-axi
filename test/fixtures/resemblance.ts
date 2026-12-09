// Made-up sheets for resemblance: a 1:100 plan whose legend names four
// systems by colour, and three pipes in colours the legend leaves out, with
// no label of their own: a shade of one legend system, a colour between two
// legend systems, and a colour like none of them. Two conventions: code
// captions in Latin font text (`CW  COLD WATER`), and word captions in Hebrew
// stroke-font text (comments). The pipes are drawn as lines, or as filled
// bands with a legend of filled swatches. Nothing here comes from a real
// drawing.

import { buildPdf, type Comment, Content } from './pdf.ts';
import { band } from './sample.ts';

const M100 = ((72 / 25.4) * 1000) / 100;
const A3 = { width: 1190.55, height: 841.89 };

/** The legend's four systems, in each convention, and their colours. */
export const RESEMBLE_LEGEND = {
  colours: [0x0040d9, 0xd91a1a, 0x008c33, 0x00a0e6],
  code: {
    names: ['CW', 'HW', 'DR', 'CWD'],
    captions: ['COLD WATER', 'HOT WATER', 'DRAIN', 'DRINKING WATER'],
  },
  words: {
    names: ['מי שתייה', 'מים מושבים', 'שפכים', 'אוויר דחוס'],
  },
} as const;

/**
 * The colours outside the legend, their metres, and how far each lies from
 * the legend's swatches (hue degrees, plus 60 a unit of saturation and 15 a
 * unit of brightness).
 */
export const RESEMBLE = {
  /** A lighter red: 13.7 from HW's red, over 150 from the rest. */
  shade: { color: '#e64d4d', metres: 12, of: 1 },
  /** A blue between CW (13.1) and CWD (11.7). */
  between: { color: '#0073e6', metres: 9, near: [0, 3] },
  /** A magenta: 68.7 from HW's red, the nearest. */
  far: { color: '#c000c0', metres: 7 },
  /** Each legend colour's pipe on the plan. */
  legend: 6,
} as const;

const hex = (c: string): number => Number.parseInt(c.slice(1), 16);

/**
 * The sheet in one convention. `bands` draws the pipes as filled bands 0.4 m
 * across and the legend's samples as filled swatches; `legend: false`
 * leaves the legend out, a sheet lacking the feature.
 */
export function resemblanceSheet(
  convention: 'code' | 'words',
  { bands = false, legend = true } = {},
): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  const write = (t: string, x: number, y: number, size = 8) => {
    if (convention === 'code') {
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
  const pipe = (colour: number, y: number, metres: number) => {
    if (bands) {
      c.pen(colour, 0.1);
      band(c, ...pt(0, y), ...pt(metres, y), 0.4 * M100);
    } else {
      c.pen(colour, 1);
      c.line(...pt(0, y), ...pt(metres, y));
    }
  };
  RESEMBLE_LEGEND.colours.forEach((colour, i) => {
    pipe(colour, i * 3, RESEMBLE.legend);
  });
  pipe(hex(RESEMBLE.shade.color), 16, RESEMBLE.shade.metres);
  pipe(hex(RESEMBLE.between.color), 19, RESEMBLE.between.metres);
  pipe(hex(RESEMBLE.far.color), 22, RESEMBLE.far.metres);
  if (legend) {
    const lx = 900;
    write(convention === 'code' ? 'LEGEND' : 'מקרא', lx, 100, 11);
    RESEMBLE_LEGEND.colours.forEach((colour, i) => {
      const y = 140 + i * 26;
      if (bands) {
        c.pen(colour, 0.1);
        c.polyline(
          [
            [lx, y - 9],
            [lx + 18, y - 9],
            [lx + 18, y + 9],
            [lx, y + 9],
          ],
          'f',
        );
      } else {
        c.pen(colour, 1);
        c.line(lx, y, lx + 50, y);
      }
      write(
        convention === 'code'
          ? `${RESEMBLE_LEGEND.code.names[i]} - ${RESEMBLE_LEGEND.code.captions[i]}`
          : (RESEMBLE_LEGEND.words.names[i] as string),
        lx + 60,
        y + 3,
        9,
      );
    });
  }
  c.grey(0, 1);
  c.text('SCALE 1:100', 1000, 750, 12);
  return buildPdf([{ ...A3, content: c, comments }]);
}
