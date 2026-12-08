// The notes a sheet writes: text blocks of several words, such as a general
// note or a note repeated beside each flat, read so `bill` can compare the
// notes of a set's sheets and list those that differ between them.
//
// A note [universal] is a label, or lines of text stacked as one paragraph,
// of more words than a label kind has (NOTE_WORDS) [default], at least
// NOTE_LETTER_WORDS of them words of three letters or more, not codes: a
// stack of riser tags is no note, and nor is a path or an address. Lines are one
// paragraph when each stands under the one before at most PARA_LINES text
// heights lower, in text of a like height (PARA_HEIGHT), and their left
// ends, right ends or middles line up within a text height [default]: the
// way CAD writes a note it breaks into lines, in any language or alignment.
// Text in the legend or symbol key is no note. Every place of a note counts
// once: a note repeated beside each flat is one note of the sheet.

import type { Label } from './model.ts';

/** A note has at least this many words; a label kind has at most 6. */
export const NOTE_WORDS = 7;
/** And at least this many different words of three letters or more. */
const NOTE_LETTER_WORDS = 4;
/** A path, a web or mail address, or a file name. */
const ADDRESS = /:\/\/|[\w.-]+@[\w-]+\.\w|\.(?:rvt|dwg|dxf|pdf|pln|ifc)\b/i;
/** The next line of a paragraph is at most this many text heights lower. */
const PARA_LINES = 1.8;
/** Lines of a paragraph are within this ratio of each other's height. */
const PARA_HEIGHT = 1.45;
/** A note's text is kept to this many characters. */
export const NOTE_CHARS = 600;
/** At most this many notes of a sheet are kept. */
export const MAX_NOTES = 200;

export interface SheetNote {
  text: string;
  /** Where it is first written, as x,y. */
  at: [number, number];
  /** How many places write it. */
  places: number;
}

type Box = readonly [number, number, number, number];

const middle = (l: Label) => ({ x: (l.x0 + l.x1) / 2, y: (l.y0 + l.y1) / 2 });
const height = (l: Label) => Math.max(0.1, l.y1 - l.y0);
const words = (t: string): string[] =>
  t.match(/[\p{L}\p{N}]+(?:[-.'"][\p{L}\p{N}]+)*/gu) ?? [];

/**
 * The notes of a sheet, each once with the places that write it, the
 * longest first. `aside` boxes (the legend, a symbol key) hold none.
 */
export function notesOf(
  labels: readonly Label[],
  aside: readonly Box[] = [],
): SheetNote[] {
  const inAside = (l: Label) => {
    const { x, y } = middle(l);
    return aside.some((b) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]);
  };
  const lines = labels
    .filter(
      (l) =>
        !l.unreliable &&
        !l.vertical &&
        l.source !== 'note' &&
        /\p{L}{2,}/u.test(l.text) &&
        !inAside(l),
    )
    .sort((a, b) => middle(a).y - middle(b).y || a.x0 - b.x0);
  // Paragraphs: each line joins the block whose last line stands just above
  // it, lined up with it, in text of a like height.
  const blocks: Label[][] = [];
  let open: Label[][] = [];
  for (const l of lines) {
    const h = height(l);
    const y = middle(l).y;
    open = open.filter((b) => {
      const last = b[b.length - 1] as Label;
      return y - middle(last).y <= PARA_LINES * PARA_HEIGHT * height(last) + 1;
    });
    let home: Label[] | null = null;
    for (const b of open) {
      const last = b[b.length - 1] as Label;
      const hl = height(last);
      if (Math.max(h, hl) > PARA_HEIGHT * Math.min(h, hl)) continue;
      const down = y - middle(last).y;
      const unit = Math.max(h, hl);
      if (down <= 0.3 * unit || down > PARA_LINES * unit) continue;
      const lined =
        Math.abs(l.x0 - last.x0) <= unit ||
        Math.abs(l.x1 - last.x1) <= unit ||
        Math.abs(middle(l).x - middle(last).x) <= unit;
      if (!lined) continue;
      home = b;
      break;
    }
    if (home) home.push(l);
    else {
      const b = [l];
      blocks.push(b);
      open.push(b);
    }
  }
  const out = new Map<string, SheetNote>();
  for (const b of blocks) {
    const text = b
      .map((l) => l.text.trim())
      .join(' ')
      .replace(/\s+/g, ' ')
      .slice(0, NOTE_CHARS);
    const all = words(text);
    if (all.length < NOTE_WORDS) continue;
    // Words, not codes: a stack of riser tags (CW-1 UP, DN) is no note.
    const plain = new Set(all.filter((w) => /^\p{L}{3,}$/u.test(w)));
    if (plain.size < NOTE_LETTER_WORDS) continue;
    // A path, a web or mail address, a file name: no note.
    if (ADDRESS.test(text)) continue;
    const first = b[0] as Label;
    const seen = out.get(text);
    if (seen) seen.places++;
    else
      out.set(text, {
        text,
        at: [Math.round(middle(first).x), Math.round(middle(first).y)],
        places: 1,
      });
  }
  return [...out.values()]
    .sort((a, b) => b.text.length - a.text.length)
    .slice(0, MAX_NOTES);
}
