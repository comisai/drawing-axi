// A made-up sheet for spelling variants in `labels --count` and `--match`:
// one item written several ways, in two conventions. Latin text left to
// right (Hose Station 3, Hose Station3'', Hose Station '3' L1-1), and Hebrew
// right to left: a two-word station name whose first word ends in he in one
// label and tav in the others, with a quoted number glued on or apart. Risers
// of two sizes, and a misspelt label one letter off. Nothing here comes from
// a real drawing.

import { buildPdf, type Comment, Content } from './pdf.ts';

/** A station: first word ending in tav (construct form). */
const STATION_TAV = '\u05e2\u05de\u05d3\u05ea \u05e9\u05d8\u05d9\u05e4\u05d4';
/** The same station, first word ending in he. */
const STATION_HE = '\u05e2\u05de\u05d3\u05d4 \u05e9\u05d8\u05d9\u05e4\u05d4';

export const SPELLINGS = {
  /** The Hebrew station as asked in one spelling and in the other. */
  stationTav: STATION_TAV,
  stationHeNumbered: `${STATION_HE}4''`,
  /** Its labels: two numbered by place, one spelt the other way. */
  hebrew: [
    `${STATION_TAV} '4' A1-1`,
    `${STATION_TAV} '4' A1-2`,
    `${STATION_HE}4''`,
  ],
  /** Latin hose stations, three spellings of one. */
  latin: ['Hose Station 3', "Hose Station3''", "Hose Station '3' L1-1"],
  /** One letter off: listed as near, never counted. */
  misspelt: 'Hose Staton 3',
  /** An abbreviation with dots, and two words whose first ends in a final mem. */
  abbreviation: '\u05de.\u05e8.',
  finalMem: '\u05d2\u05dd \u05e8\u05d1',
  /** Risers of two sizes: a size is never folded away. */
  risers: ['Riser 32', 'Riser 32', 'Riser 50'],
};

/** Stroke-font text centred on a point. */
const at = (text: string, x: number, y: number): Comment => ({
  text,
  x0: x - 3 * text.length,
  y0: y - 4,
  x1: x + 3 * text.length,
  y1: y + 4,
});

export function spellingSheet(): Buffer {
  const c = new Content();
  c.layer('WALLS').pen(0x000000, 0.5);
  c.polyline(
    [
      [40, 40],
      [560, 40],
      [560, 360],
      [40, 360],
    ],
    's',
  );
  c.end();
  const S = SPELLINGS;
  const comments: Comment[] = [
    ...S.hebrew.map((t, i) => at(t, 150 + 150 * i, 80)),
    ...S.latin.map((t, i) => at(t, 150 + 150 * i, 160)),
    at(S.misspelt, 150, 240),
    ...S.risers.map((t, i) => at(t, 150 + 150 * i, 320)),
    at(S.abbreviation, 300, 240),
    at(S.finalMem, 450, 240),
  ];
  return buildPdf([{ width: 600, height: 400, content: c, comments }]);
}
