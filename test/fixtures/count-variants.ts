// Made-up sheets for `labels --count '<text>|<variant>'`: an item written
// several ways beside a different item, in two conventions. A Latin sheet
// read left to right: a gully written in full and with a word left out, its
// abbreviation, and a tag code of another item. A Hebrew sheet read right to
// left: a socket written in full and with a preposition, its abbreviation
// with dots, its English name, and a panel. A third sheet has no labels.
// Nothing here comes from a real drawing.

import { buildPdf, type Comment, Content } from './pdf.ts';

/** The Hebrew socket: two words, then with a preposition on the second. */
const SOCKET = '\u05e9\u05e7\u05e2 \u05d7\u05e9\u05de\u05dc';
const SOCKET_FOR = '\u05e9\u05e7\u05e2 \u05dc\u05d7\u05e9\u05de\u05dc';
/** Its abbreviation: the two first letters, each with a dot. */
const SOCKET_ABBR = '\u05e9.\u05d7.';
/** A panel, numbered: another item. */
const PANEL = '\u05dc\u05d5\u05d7 7';

export const COUNT_VARIANTS = {
  latin: {
    text: 'Floor Gully DN 50',
    /** The same gully with a word left out: shares words. */
    spelling: 'Floor Gully 50',
    /** Its abbreviation: shares no word. */
    abbreviation: 'FG',
    /** A tag code of another item: shares no word. */
    other: 'TG4',
    /** A variant no label reads. */
    absent: 'XQ9',
    places: {
      text: [
        [100, 100],
        [200, 100],
        [300, 100],
      ],
      spelling: [[400, 100]],
      abbreviation: [
        [300, 200],
        [400, 200],
      ],
      other: [
        [100, 200],
        [200, 200],
      ],
    } as Record<string, Array<[number, number]>>,
  },
  hebrew: {
    text: SOCKET,
    spelling: SOCKET_FOR,
    abbreviation: SOCKET_ABBR,
    /** Its name in another language: shares no word. */
    english: 'Socket',
    other: PANEL,
    places: {
      text: [
        [450, 100],
        [350, 100],
        [250, 100],
      ],
      spelling: [[150, 100]],
      abbreviation: [
        [450, 200],
        [350, 200],
      ],
      english: [[250, 300]],
      other: [
        [250, 200],
        [150, 200],
      ],
    } as Record<string, Array<[number, number]>>,
  },
};

/** Stroke-font text centred on a point. */
const at = (text: string, x: number, y: number): Comment => ({
  text,
  x0: x - 3 * text.length,
  y0: y - 4,
  x1: x + 3 * text.length,
  y1: y + 4,
});

function sheet(comments: Comment[]): Buffer {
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
  return buildPdf([{ width: 600, height: 400, content: c, comments }]);
}

/** Each kind of a convention's labels at its places. */
function labelsOf(
  texts: Record<string, string>,
  places: Record<string, Array<[number, number]>>,
): Comment[] {
  return Object.entries(places).flatMap(([kind, list]) =>
    list.map(([x, y]) => at(texts[kind] as string, x, y)),
  );
}

export function latinSheet(): Buffer {
  const { places, ...texts } = COUNT_VARIANTS.latin;
  return sheet(labelsOf(texts, places));
}

export function hebrewSheet(): Buffer {
  const { places, ...texts } = COUNT_VARIANTS.hebrew;
  return sheet(labelsOf(texts, places));
}

/** A sheet with walls and no label. */
export function bareSheet(): Buffer {
  return sheet([]);
}
