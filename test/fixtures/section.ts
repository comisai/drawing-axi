// Made-up sheets for telling a storey band from a void: a section whose
// storey lines run across the whole building, a plan with a corridor across
// it, and a small house section. Every line, label and number here is
// invented. Latin words are font text; Hebrew words come as CAD stroke-font
// comments, as `area.ts` writes them.

import { M } from './area.ts';
import { buildPdf, type Comment, Content } from './pdf.ts';

const OX = 150;
const OY = 150;
const X = (m: number) => OX + m * M;
const Y = (m: number) => OY + m * M;

/** The walls' style, as `layers --by style` names it. */
export const SECTION_WALLS = '(no layer)@#666666 w0.70 solid';

/** The section: 30 m wide, five storeys of 3 m, so 450 m² inside its outline. */
export const SECTION = {
  width: 30,
  storey: 3,
  storeys: 5,
  gross: 30 * 15,
  /** A point in the second storey from the top, as --void takes it. */
  band: `${Math.round(X(5))},${Math.round(Y(4.5))}`,
};

/** A label: Latin as font text, anything else as a stroke-font comment. */
function word(
  c: Content,
  comments: Comment[],
  text: string,
  xm: number,
  ym: number,
): void {
  if (/^[\x20-\x7e]+$/.test(text)) {
    c.text(text, X(xm) - text.length * 2.2, Y(ym), 8);
    return;
  }
  comments.push({
    text,
    x0: X(xm) - 12,
    y0: Y(ym) - 5,
    x1: X(xm) + 12,
    y1: Y(ym) + 2,
  });
}

/** Words for each convention: a shaft, a riser shaft, a level, a title. */
export const WORDS = {
  en: {
    shaft: 'SHAFT',
    riser: 'RISER SHAFT',
    void: 'VOID',
    title: 'SECTION A-A',
  },
  he: {
    shaft: 'פיר',
    riser: 'פיר שירות',
    void: 'חלל',
    title: 'חתך א-א',
  },
} as const;

/**
 * A section through a five-storey building: the outer walls and the roof
 * and ground lines close it, and each floor slab is a line across its whole
 * width, with its level written at the left. Shaft and void words stand in
 * three storeys, as a riser diagram writes them beside its pipes; a vertical
 * shaft is drawn through every storey in a dashed style of its own, and a
 * cross is drawn over the lowest storey.
 */
export function sectionSheet(lang: keyof typeof WORDS): Buffer {
  const w = WORDS[lang];
  const c = new Content();
  const comments: Comment[] = [];
  const { width, storey, storeys } = SECTION;
  const height = storey * storeys;
  c.grey(0, 0.28);
  c.polyline(
    [
      [10, 10],
      [1290, 10],
      [1290, 890],
      [10, 890],
    ],
    's',
  );
  c.grey(0.4, 0.7);
  c.polyline(
    [
      [X(0), Y(0)],
      [X(width), Y(0)],
      [X(width), Y(height)],
      [X(0), Y(height)],
    ],
    's',
  );
  for (let k = 1; k < storeys; k++)
    c.line(X(0), Y(k * storey), X(width), Y(k * storey));
  // A shaft drawn through every storey, dashed: not the walls' style.
  c.grey(0.5, 0.35).dash([6, 3]);
  c.line(X(12), Y(0), X(12), Y(height));
  c.line(X(14), Y(0), X(14), Y(height));
  c.dash();
  // A cross over the lowest storey, as a riser diagram marks a plant room.
  c.grey(0, 0.25);
  const mid = height - storey / 2;
  c.line(X(7), Y(mid - 2), X(23), Y(mid + 2));
  c.line(X(23), Y(mid - 2), X(7), Y(mid + 2));
  for (let k = 0; k <= storeys; k++)
    c.text(
      `+${((storeys - k) * storey).toFixed(2)}`,
      X(-4),
      Y(k * storey) + 3,
      7,
    );
  // Two shaft words in one storey, as a riser diagram names each riser.
  word(c, comments, w.shaft, 13, 4.5);
  word(c, comments, w.shaft, 25, 4.5);
  word(c, comments, w.riser, 13, 7.5);
  word(c, comments, w.void, 22, 10.5);
  word(c, comments, w.title, 12, 18);
  c.text('SCALE 1:100', 1150, 870, 10);
  return buildPdf([{ width: 1300, height: 900, content: c, comments }]);
}

/** The plan: 30 x 12 m, a 2 m corridor across it, a closed 1.5 x 1.5 m shaft. */
export const STRIP_PLAN = {
  gross: 30 * 12,
  corridor: 30 * 2,
  shaft: 1.5 * 1.5,
  /** A point in the corridor, as --void takes it. */
  corridorAt: `${Math.round(X(20))},${Math.round(Y(6))}`,
};

/**
 * A floor plan with one corridor running across the whole building between
 * two rows of offices, and a shaft closed by its own lines in an office. A
 * shaft word stands in the corridor too, with no lines of its own round it:
 * the corridor may be the shaft, or the word may only name what is near.
 */
export function stripPlan(lang: keyof typeof WORDS): Buffer {
  const w = WORDS[lang];
  const c = new Content();
  const comments: Comment[] = [];
  c.grey(0.4, 0.7);
  c.polyline(
    [
      [X(0), Y(0)],
      [X(30), Y(0)],
      [X(30), Y(12)],
      [X(0), Y(12)],
    ],
    's',
  );
  c.line(X(0), Y(5), X(30), Y(5));
  c.line(X(0), Y(7), X(30), Y(7));
  for (const xm of [10, 20]) {
    c.line(X(xm), Y(0), X(xm), Y(5));
    c.line(X(xm), Y(7), X(xm), Y(12));
  }
  c.polyline(
    [
      [X(2), Y(1)],
      [X(3.5), Y(1)],
      [X(3.5), Y(2.5)],
      [X(2), Y(2.5)],
    ],
    's',
  );
  word(c, comments, w.shaft, 2.75, 1.9);
  word(c, comments, w.shaft, 15, 6.2);
  c.text('SCALE 1:100', 1150, 870, 10);
  return buildPdf([{ width: 1300, height: 900, content: c, comments }]);
}

/** A two-storey house section, 10 m wide: storeys too short to tell from rooms. */
export const HOUSE = { gross: 10 * 6, storey: 10 * 3 };

export function houseSection(): Buffer {
  const c = new Content();
  c.grey(0.4, 0.7);
  c.polyline(
    [
      [X(0), Y(0)],
      [X(10), Y(0)],
      [X(10), Y(6)],
      [X(0), Y(6)],
    ],
    's',
  );
  c.line(X(0), Y(3), X(10), Y(3));
  c.text('SHAFT', X(5) - 11, Y(4.5), 8);
  c.text('SCALE 1:100', 1150, 870, 10);
  return buildPdf([{ width: 1300, height: 900, content: c }]);
}

/** The ring plan: a 40 x 24 m building 2.5 m inside a 45 x 29 m site line. */
export const RING_PLAN = { gross: 45 * 29, shaft: 1.5 * 1.5 };

/**
 * A plan drawn inside its site line, so a ring of yard runs round the
 * building, with two corridors across the building and a shaft closed by
 * its own lines. The ring spans the outline both ways and the corridors are
 * two: no stack of storeys.
 */
export function ringPlan(): Buffer {
  const c = new Content();
  c.grey(0.4, 0.7);
  const rect = (x0: number, y0: number, x1: number, y1: number) =>
    c.polyline(
      [
        [X(x0), Y(y0)],
        [X(x1), Y(y0)],
        [X(x1), Y(y1)],
        [X(x0), Y(y1)],
      ],
      's',
    );
  rect(0, 0, 45, 29);
  rect(2.5, 2.5, 42.5, 26.5);
  for (const ym of [9.5, 11.5, 17.5, 19.5])
    c.line(X(2.5), Y(ym), X(42.5), Y(ym));
  for (const xm of [15, 30]) {
    c.line(X(xm), Y(2.5), X(xm), Y(9.5));
    c.line(X(xm), Y(11.5), X(xm), Y(17.5));
    c.line(X(xm), Y(19.5), X(xm), Y(26.5));
  }
  rect(5, 5, 6.5, 6.5);
  c.text('SHAFT', X(5.75) - 11, Y(5.9), 8);
  c.text('SCALE 1:100', 1450, 1070, 10);
  return buildPdf([{ width: 1600, height: 1100, content: c }]);
}

/**
 * Terraces of a site plan drawn as strips across the outline between a
 * level line and a sloped one: wedges, one over another, not storeys. A
 * void word stands in one, closed by its lines.
 */
export function wedgePlan(): Buffer {
  const c = new Content();
  c.grey(0.4, 0.7);
  c.polyline(
    [
      [X(0), Y(0)],
      [X(30), Y(0)],
      [X(30), Y(15)],
      [X(0), Y(15)],
    ],
    's',
  );
  for (let k = 1; k < 5; k++) c.line(X(0), Y(k * 3), X(30), Y(k * 3));
  for (let k = 0; k < 5; k++) c.line(X(0), Y(k * 3), X(30), Y(k * 3 + 2.5));
  c.text('VOID', X(25) - 9, Y(4), 8);
  c.text('SCALE 1:100', 1150, 870, 10);
  return buildPdf([{ width: 1300, height: 900, content: c }]);
}
