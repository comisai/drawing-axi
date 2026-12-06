// Stroke-font text: control codes, Hebrew typed on Latin keys, digits stored
// back to front, DOS Hebrew, and the Latin text that must be left alone.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Label } from '../../src/drawing/model.ts';
import {
  controlCodes,
  decodeLabels,
  strokeFontText,
  visualToLogical,
} from '../../src/drawing/shx.ts';

const HEBREW_SHEET = [
  'mbr, nho erho',
  'mbr, chuc',
  'eupx, cheur,',
  'njxuo rhmpv',
];

/** Decode labels as they would be on a sheet that uses a Hebrew stroke font. */
function decode(raws: string[], context: string[] = HEBREW_SHEET): string[] {
  const labels: Label[] = [...context, ...raws].map((raw) => ({
    text: '',
    raw,
    source: 'shx',
    layer: -1,
    x0: 0,
    y0: 0,
    x1: 10,
    y1: 10,
    vertical: false,
  }));
  decodeLabels(labels);
  return labels.slice(context.length).map((l) => l.text);
}

describe('stroke-font text', () => {
  it('turns control codes into the signs they draw', () => {
    assert.equal(controlCodes('%%C110'), 'Ø110');
    assert.equal(controlCodes('%%c200-1%'), 'Ø200-1%');
    assert.equal(controlCodes('45%%d'), '45°');
    assert.equal(controlCodes('%%p0.5'), '±0.5');
    assert.equal(controlCodes('%%uTITLE%%u'), 'TITLE');
    assert.equal(controlCodes('100%%%'), '100%');
    assert.equal(controlCodes('%%065'), 'A');
  });

  it('reads Hebrew typed on Latin keys', () => {
    assert.deepEqual(
      decode(['mbr, nho erho', 'nert', 'r/d/', 'nxw', 'ebwwn', 'kghui']),
      ['צנרת מים קרים', 'מקרא', 'ר.ג.', "מס'", 'קנ"מ', 'לעיון'],
    );
  });

  it('puts digits and Latin letters inside Hebrew back in reading order', () => {
    assert.deepEqual(
      decode([
        'p,j 02X002 x"n',
        'cehcuk, 0063 khyr',
        'nprhs auni 1M',
        'cnhsu, 002X051X003 x"n',
      ]),
      [
        'פתח 200X20 ס"מ',
        'בקיבולת 3600 ליטר',
        'מפריד שומן M1',
        'במידות 300X150X200 ס"מ',
      ],
    );
  });

  it('turns brackets and inch marks the way the sheet shows them', () => {
    assert.deepEqual(
      decode([
        'mbr, nho fcuh ta )F(',
        'gns, fcuh ta )c/a/"2+dkdkui(',
        'bphkv n-n/r/"4\\"8',
        'crz arhpv "2',
      ]),
      [
        'צנרת מים כבוי אש (F)',
        'עמדת כבוי אש (ב.ש.2"+גלגלון)',
        'נפילה מ-מ.ר.8"\\4"',
        'ברז שריפה 2"',
      ],
    );
  });

  it('leaves Latin text alone on a Hebrew sheet', () => {
    const latin = [
      'l=15.90',
      '-l=12.50-',
      "E'Mail",
      'office@example.com',
      'S=100/50 L=12m',
      'o.k.=10.00',
      'CW1-%%C3"',
      'F-%%C3"',
      'PLAN-A 100',
      '200x20',
    ];
    assert.deepEqual(
      decode(latin),
      latin.map((s) => controlCodes(s)),
    );
  });

  it('decodes nothing on a sheet with no Hebrew stroke font', () => {
    const english = [
      'sanitary sewer',
      'storm drain',
      'cold water',
      'fire main',
      'see detail',
    ];
    assert.deepEqual(decode(['vent', 'text', ...english], english), [
      'vent',
      'text',
      ...english,
    ]);
  });

  it('reverses Latin text fed to a right-to-left font', () => {
    assert.deepEqual(decode([')EPDH(']), ['(HDPE)']);
  });

  it('reads DOS Hebrew that reached the file as Windows-1252 punctuation', () => {
    // Bytes 97 89 83 85 87 (qof yod dalet vav het) stored in sheet order.
    assert.deepEqual(decode(['1-‡…ƒ‰—']), ['קידוח-1']);
  });

  it('keeps comments people wrote as they are', () => {
    const note: Label = {
      text: '',
      raw: 'check %%C size, mbr,',
      source: 'note',
      layer: -1,
      x0: 0,
      y0: 0,
      x1: 1,
      y1: 1,
      vertical: false,
    };
    decodeLabels([note]);
    assert.equal(note.text, 'check %%C size, mbr,');
  });

  it('puts text stored in sheet order into reading order', () => {
    assert.equal(visualToLogical('plain text'), 'plain text');
    // "abc 12" in Hebrew letters, stored left to right as the sheet shows it.
    assert.equal(visualToLogical('12 גבא'), 'אבג 12');
    assert.equal(visualToLogical('(\u05d1\u05d0)'), '(\u05d0\u05d1)');
  });
});

it('Stroke-font labels: a Latin system code in brackets after Hebrew words stays Latin', () => {
  const labels = [
    'mbr, nh dav',
    'mbr, chuc kprhs auni',
    'eu xbhev kchuc )o(',
    'eu xbhev knprhs auni )Do(',
  ].map((raw) => ({
    text: raw,
    raw,
    source: 'shx' as const,
    layer: -1,
    x0: 0,
    y0: 0,
    x1: 1,
    y1: 1,
    vertical: false,
  }));
  decodeLabels(labels);
  assert.deepEqual(
    labels.map((l) => l.text),
    [
      '\u05e6\u05e0\u05e8\u05ea \u05de\u05d9 \u05d2\u05e9\u05d4',
      '\u05e6\u05e0\u05e8\u05ea \u05d1\u05d9\u05d5\u05d1 \u05dc\u05e4\u05e8\u05d9\u05d3 \u05e9\u05d5\u05de\u05df',
      '\u05e7\u05d5 \u05e1\u05e0\u05d9\u05e7\u05d4 \u05dc\u05d1\u05d9\u05d5\u05d1 (O)',
      '\u05e7\u05d5 \u05e1\u05e0\u05d9\u05e7\u05d4 \u05dc\u05de\u05e4\u05e8\u05d9\u05d3 \u05e9\u05d5\u05de\u05df (OD)',
    ],
  );
});

// Windows-1252 for bytes 0x80 to 0x9A, 0 where it has none: how DOS Hebrew
// letters reach a PDF.
const CP1252 = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0, 0x017d, 0, 0, 0x2018, 0x2019, 0x201c, 0x201d,
  0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161,
];

/**
 * A Hebrew text as a DOS Hebrew stroke font stores it, in sheet order. A
 * byte Windows-1252 leaves undefined is its C1 control, as Windows converts
 * it. A letter in `lost` is a space, as a PDF writer leaves for a byte its
 * code page lacks.
 */
function dos(text: string, lost = ''): string {
  return [...text]
    .reverse()
    .map((c) => {
      const i = c.charCodeAt(0) - 0x05d0;
      if (i < 0 || i > 26) return c;
      if (lost.includes(c)) return ' ';
      return String.fromCharCode(CP1252[i] || 0x80 + i);
    })
    .join('');
}

function shxLabels(raws: string[]): Label[] {
  const labels: Label[] = raws.map((raw) => ({
    text: '',
    raw,
    source: 'shx',
    layer: -1,
    x0: 0,
    y0: 0,
    x1: 10,
    y1: 10,
    vertical: false,
  }));
  decodeLabels(labels);
  return labels;
}

// Invented captions of a plumbing legend: 109 letters in all, 67 of them
// left when the letters in LOST are lost.
const CAPTIONS = [
  'צינור מים קרים',
  'צינור מים חמים',
  'קו ניקוז',
  'מרזב גשם',
  'שסתום אל חוזר',
  'מגוף ראשי',
  'צינור דלוחין',
  'קו סניקה',
  'גוף חימום',
  'תא ביקורת',
  'מחסום רצפה',
  'כיור ידיים',
];
// Letters one writer cannot convert: the bytes Windows-1252 leaves undefined
// and five others.
const LOST = 'בםןנאלמרת';

describe('DOS Hebrew that lost letters', () => {
  it('reads every letter when the writer kept them, undefined bytes as C1 controls', () => {
    const labels = shxLabels(CAPTIONS.map((c) => dos(c)));
    assert.deepEqual(
      labels.map((l) => l.text),
      CAPTIONS,
    );
    assert.equal(
      labels.some((l) => l.unreliable),
      false,
    );
  });

  it('reads a comment stored as bytes, not as PDFDocEncoding', () => {
    // 0x81 0x90 0x89 0x89 0x8F: bet nun yod yod final-nun, in sheet order.
    const bytes = Uint8Array.of(0x8f, 0x89, 0x89, 0x90, 0x81);
    const raw = strokeFontText(bytes);
    assert.equal(raw, '\u008f\u0089\u0089\u0090\u0081');
    assert.deepEqual(
      shxLabels([raw]).map((l) => l.text),
      ['בניין'],
    );
    // UTF-16 with its byte order mark reads as before.
    assert.equal(strokeFontText(Uint8Array.of(0xfe, 0xff, 0, 0x41)), 'A');
    // Other bytes read as PDFDocEncoding, as before.
    assert.equal(strokeFontText(Uint8Array.of(0x41, 0xa0)), 'A€');
  });

  it('marks every DOS Hebrew label on a sheet whose common letters never occur', () => {
    const labels = shxLabels([
      ...CAPTIONS.map((c) => dos(c, LOST)),
      'FS',
      'Ø110',
    ]);
    const marked = labels.map((l) => l.unreliable === true);
    // One caption keeps a whole word and no lone letter: the sheet still
    // shows the loss.
    assert.equal(labels[2]?.text, 'קו  יקוז');
    assert.deepEqual(marked, [...CAPTIONS.map(() => true), false, false]);
    // Latin labels on the sheet keep their text.
    assert.deepEqual(
      labels.slice(CAPTIONS.length).map((l) => l.text),
      ['FS', 'Ø110'],
    );
  });

  it('reads letters coded as %%nnn, and still sees the loss on a sheet that codes some', () => {
    // A writer that codes some labels' letters as %%nnn and leaves spaces
    // for the same letters in the others.
    const coded = (text: string) =>
      [...dos(text)]
        .map((c) => {
          const code = c.charCodeAt(0);
          const index = CP1252.indexOf(code);
          if (index >= 0) return `%%${0x80 + index}`;
          return code >= 0x80 && code <= 0x9a ? `%%${code}` : c;
        })
        .join('');
    const labels = shxLabels([
      coded('צינור מים קרים'),
      ...CAPTIONS.slice(1).map((c) => dos(c, LOST)),
    ]);
    assert.equal(labels[0]?.text, 'צינור מים קרים');
    assert.equal(
      labels.every((l) => l.unreliable === true),
      true,
    );
  });

  it('trusts a label stored with no space on a sheet that shows the loss', () => {
    // The writer leaves a space for each letter it loses, at the ends too:
    // a word stored with none lost none, and one that lost its first or
    // last letter keeps the space where it stood.
    const labels = shxLabels([
      ...CAPTIONS.map((c) => dos(c, LOST)),
      dos('יחידה', LOST),
      dos('קוטר', LOST),
      dos('צינור', LOST),
      dos('קידוח', LOST),
    ]);
    const words = labels.slice(CAPTIONS.length);
    assert.deepEqual(
      words.map((l) => [l.text, l.unreliable === true]),
      [
        ['יחידה', false],
        ['קוט', true],
        ['צי ו', true],
        ['קידוח', false],
      ],
    );
    // The captions the sheet rule caught are still marked.
    assert.equal(
      labels.slice(0, CAPTIONS.length).every((l) => l.unreliable === true),
      true,
    );
  });

  it('trusts a word whose letters a writer coded as %%nnn, with no space', () => {
    // A writer that codes one label's letters and loses them elsewhere.
    const coded = [...dos('מנהל')]
      .map((c) => {
        const index = CP1252.indexOf(c.charCodeAt(0));
        return index >= 0 ? `%%${0x80 + index}` : c;
      })
      .join('');
    const labels = shxLabels([coded, ...CAPTIONS.map((c) => dos(c, LOST))]);
    assert.equal(labels[0]?.text, 'מנהל');
    assert.equal(labels[0]?.unreliable, undefined);
  });

  it('marks a label with a letter standing alone on a sheet too short to judge', () => {
    const labels = shxLabels([dos('צינור מים קרים', LOST), dos('קו חוזק')]);
    assert.equal(labels[0]?.unreliable, true);
    assert.equal(labels[1]?.text, 'קו חוזק');
    assert.equal(labels[1]?.unreliable, undefined);
  });

  it('keeps abbreviations and a one-letter grid name', () => {
    const labels = shxLabels([dos('ק"ק מים'), dos("ק' צינור"), dos('ציר א.')]);
    assert.equal(
      labels.some((l) => l.unreliable),
      false,
    );
  });

  it('never turns an English sheet into Hebrew', () => {
    const raws = [
      'PUMP “A” – SEE NOTE 2…',
      'VALVE ‘B’ TYP.',
      'RISER 1\u00962',
      'COLD WATER SUPPLY',
    ];
    const labels = shxLabels(raws);
    assert.deepEqual(
      labels.map((l) => l.text),
      [
        'PUMP “A” – SEE NOTE 2…',
        'VALVE ‘B’ TYP.',
        'RISER 1–2',
        'COLD WATER SUPPLY',
      ],
    );
    assert.equal(
      labels.some((l) => l.unreliable),
      false,
    );
  });

  it('leaves Hebrew typed on Latin keys unmarked', () => {
    const labels = shxLabels(HEBREW_SHEET);
    assert.equal(labels[0]?.text, 'צנרת מים קרים');
    assert.equal(
      labels.some((l) => l.unreliable),
      false,
    );
  });
});
