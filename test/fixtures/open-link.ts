// Made-up sheets for pipe in an open overlap: two buildings' 1:100 sheets,
// each drawing its own building's pipe and the link between the two
// buildings, whose building is open. The legend names three systems by
// colour; the link carries two of them. Two conventions: code captions in Latin font text, and word
// captions in Hebrew stroke-font text (comments). Nothing here comes from a
// real drawing.

import { buildPdf, type Comment, Content } from './pdf.ts';

const M100 = ((72 / 25.4) * 1000) / 100;
const A3 = { width: 1190.55, height: 841.89 };
const OX = 80;
const OY = 120;

/** The legend's three systems, in each convention, and their colours. */
export const LINK_LEGEND = {
  colours: [0x0040d9, 0x8c5a00, 0x008c33],
  code: ['CW - COLD WATER', 'SAN - SEWER', 'DR - DRAIN'],
  words: ['מי שתייה', 'שפכים', 'קו גז'],
} as const;

/** What each building's sheet draws, in metres. */
export const LINK = {
  /** Each building's own pipe: cold water, sewer and drain. */
  own: { a: [10, 8, 5], b: [12, 6, 5] },
  /** The link, drawn on both sheets: a touch longer on B's; no drain. */
  link: { a: [4, 3, 0], b: [4, 3.5, 0] },
  /** Where the link's runs start, in metres from the plan's corner. */
  at: 14,
} as const;

/** The box round the link on either sheet, as --open takes it. */
export const LINK_BOX = [
  Math.floor(OX + (LINK.at - 0.5) * M100),
  Math.floor(OY - 1 * M100),
  Math.ceil(OX + (LINK.at + 5) * M100),
  Math.ceil(OY + 4 * M100),
].join(',');

/** One building's sheet, `a` or `b`, in one convention. */
export function linkSheet(
  building: 'a' | 'b',
  convention: 'code' | 'words',
): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  const write = (t: string, x: number, y: number, size = 9) => {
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
  const pt = (x: number, y: number): [number, number] => [
    OX + x * M100,
    OY + y * M100,
  ];
  LINK_LEGEND.colours.forEach((colour, i) => {
    c.pen(colour, 1);
    // The building's own pipe, then the link, 4 m clear of it.
    c.line(...pt(0, i * 3), ...pt(LINK.own[building][i] as number, i * 3));
    const link = LINK.link[building][i] as number;
    if (link) c.line(...pt(LINK.at, i * 3), ...pt(LINK.at + link, i * 3));
  });
  const lx = 900;
  write(convention === 'code' ? 'LEGEND' : 'מקרא', lx, 100, 11);
  LINK_LEGEND.colours.forEach((colour, i) => {
    const y = 140 + i * 26;
    c.pen(colour, 1);
    c.line(lx, y, lx + 50, y);
    write(LINK_LEGEND[convention][i] as string, lx + 60, y + 3);
  });
  c.grey(0, 1);
  c.text('SCALE 1:100', 1000, 750, 12);
  return buildPdf([{ ...A3, content: c, comments }]);
}
