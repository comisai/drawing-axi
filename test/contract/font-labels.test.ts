import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import {
  buildPdf,
  Content,
  type PageSpec,
  type PdfOptions,
} from '../fixtures/pdf.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

const REEXPORT = /broken character map is unreliable[\s\S]*Ask for a PDF/;

const font = '/Subtype /Type1 /BaseFont /Helvetica';
const numberedFont = `${font} /Encoding << /Differences [1 /MT237 /MT229 /MT236 /MT249 17 /MT65 /MT49] >>`;
const unknownFont = `${font} /Encoding << /BaseEncoding /WinAnsiEncoding /Differences [65 /glyphA /glyphB] >>`;

function labelsPdf(
  content: Content,
  options: PdfOptions,
  comments: PageSpec['comments'] = [],
) {
  return buildPdf([{ width: 250, height: 200, content, comments }], options);
}

async function readLabels(dir: string, pdf: Buffer, ...flags: string[]) {
  writeFileSync(join(dir, 'fixture.pdf'), pdf);
  const result = await runBinary(['labels', 'fixture.pdf', ...flags], dir);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(result.stderr, '');
  return body(result.stdout);
}

it('recovers the legacy Hebrew and ASCII byte values named by the font', async () => {
  const pdf = labelsPdf(
    new Content().text('\x01\x02\x03\x04', 20, 30).text('\x11\x12', 20, 50),
    { font: numberedFont },
  );
  const doc = await readLabels(tempDir(), pdf, '--each', '--full');
  assert.deepEqual(rowsOf(doc, 'labels'), [
    { text: 'שלום', x: 28, y: 26, source: 'text', stored: 'םולש' },
    { text: 'A1', x: 24, y: 46, source: 'text', stored: null },
  ]);
  assert.equal(doc.text_status, undefined);
});

it('uses the font encoding for control mappings and keeps usable ToUnicode mappings', async () => {
  const pdf = labelsPdf(new Content().text('\x11\x01\x02\x03\x04', 20, 30), {
    font: numberedFont,
    toUnicode:
      '4 beginbfchar <01> <0001> <02> <0009> <03> <FFFD> <11> <0058> endbfchar',
  });
  const doc = await readLabels(tempDir(), pdf, '--each');
  assert.deepEqual(rowsOf(doc, 'labels'), [
    { text: 'שלוםX', x: 30, y: 26, source: 'text' },
  ]);
  assert.equal(doc.text_status, undefined);
});

it('keeps ordinary text in its declared encoding', async () => {
  const pdf = labelsPdf(new Content().text('Café \x97 forêt', 20, 30), {});
  const doc = await readLabels(tempDir(), pdf, '--each');
  assert.deepEqual(
    rowsOf(doc, 'labels').map((row) => row.text),
    ['Café — forêt'],
  );
});

it('reports unreadable font text even when no label matches', async () => {
  const pdf = labelsPdf(new Content().text('AB', 20, 30), {
    font: unknownFont,
    toUnicode: '2 beginbfchar <41> <0011> <42> <0008> endbfchar',
  });
  const dir = tempDir();
  const doc = await readLabels(
    dir,
    pdf,
    '--each',
    '--full',
    '--save',
    'labels.json',
  );
  assert.deepEqual(rowsOf(doc, 'labels'), []);
  assert.match(
    String(doc.text_status),
    /text not readable in this PDF.*Ask for a PDF/,
  );
  const saved = JSON.parse(readFileSync(join(dir, 'labels.json'), 'utf8'));
  assert.deepEqual(saved.labels, []);
  assert.equal(saved.text_status, doc.text_status);
  const filtered = await readLabels(dir, pdf, '--match', 'A');
  assert.deepEqual(rowsOf(filtered, 'labels'), []);
  assert.equal(filtered.text_status, doc.text_status);
});

it('keeps readable labels and reports text lost to an unknown encoding', async () => {
  const pdf = labelsPdf(
    new Content().text('AB', 20, 30).text('Ø63', 20, 50),
    { font: unknownFont },
    [{ text: 'Ø32', x0: 30, y0: 70, x1: 50, y1: 78 }],
  );
  const doc = await readLabels(tempDir(), pdf, '--sizes');
  assert.deepEqual(
    rowsOf(doc, 'sizes').map((row) => row.size),
    ['Ø32', 'Ø63'],
  );
  assert.match(
    String(doc.text_status),
    /Some font text not readable in this PDF/,
  );
});

it('keeps a page with no font text distinct from a page with unreadable text', async () => {
  const pdf = labelsPdf(new Content().line(10, 10, 100, 100), {});
  const doc = await readLabels(tempDir(), pdf);
  assert.deepEqual(rowsOf(doc, 'labels'), []);
  assert.equal(doc.text_status, undefined);
});

it('does not guess readable ASCII for a composite font with no character map', async () => {
  const pdf = labelsPdf(new Content().text('\x00A\x00B', 20, 30), {
    font: '/Subtype /Type0 /BaseFont /Fixture /Encoding /Identity-H /DescendantFonts [<< /Subtype /CIDFontType2 /DW 500 >>]',
  });
  const doc = await readLabels(tempDir(), pdf);
  assert.deepEqual(rowsOf(doc, 'labels'), []);
  assert.match(String(doc.text_status), /text not readable in this PDF/);
});

// Generic Hebrew, each glyph its own text run, in the order it sits on the
// sheet. Codes are the ToUnicode map below. A glyph is 5 points wide at 10 pt.
const HEBREW_MAP = [
  '12 beginbfchar',
  '<01> <05DE>', // mem
  '<02> <0022>', // quotation mark
  '<03> <05E0>', // nun
  '<04> <05E7>', // qof
  '<05> <05E8>', // resh
  '<06> <05E1>', // samekh
  '<07> <05D0>', // alef
  '<08> <05D1>', // bet
  '<09> <05D2>', // gimel
  '<0A> <05DD>', // final mem
  '<0B> <05D9>', // yod
  '<0C> <05D5>', // vav
  'endbfchar',
].join(' ');

function glyph(content: Content, code: string, x: number, y: number): Content {
  return content.text(code, x, y, 10);
}

it('joins Hebrew runs on one baseline before reordering them', async () => {
  const content = new Content();
  // Visual order, left to right. Reading order is the reverse.
  glyph(content, '\x01', 40, 30); // mem
  glyph(content, '\x02', 45, 30); // "
  glyph(content, '\x03', 50, 30); // nun
  glyph(content, '\x04', 55, 30); // qof
  glyph(content, '\x05', 40, 50); // resh
  glyph(content, '\x02', 45, 50);
  glyph(content, '\x01', 50, 50);
  glyph(content, '\x01', 40, 70);
  glyph(content, '\x02', 45, 70);
  glyph(content, '\x06', 50, 70);
  glyph(content, '\x09', 40, 90); // gimel bet alef, touching
  glyph(content, '\x08', 45, 90);
  glyph(content, '\x07', 50, 90);
  // A caption with a word space (just over 0.25 em, within 0.3 em).
  glyph(content, '\x09', 40, 110);
  glyph(content, '\x08', 47.7, 110);
  glyph(content, '\x07', 55.4, 110);
  // The same letters too far apart to be one caption.
  glyph(content, '\x07', 40, 140);
  glyph(content, '\x08', 80, 140);
  glyph(content, '\x09', 120, 140);
  content.text('Sca', 40, 170, 10).text('le', 55, 170, 10);
  const pdf = labelsPdf(content, { toUnicode: HEBREW_MAP });
  const doc = await readLabels(
    tempDir(),
    pdf,
    '--each',
    '--full',
    '--limit',
    '40',
  );
  assert.equal(doc.text_status, undefined);
  const byText = (a: unknown[], b: unknown[]) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
  assert.deepEqual(
    rowsOf(doc, 'labels')
      .map((row) => [row.text, row.stored])
      .sort(byText),
    [
      ['Scale', null],
      ['\u05d0', null],
      ['\u05d0 \u05d1 \u05d2', '\u05d2 \u05d1 \u05d0'],
      ['\u05d0\u05d1\u05d2', '\u05d2\u05d1\u05d0'],
      ['\u05d1', null],
      ['\u05d2', null],
      ['\u05de"\u05e8', '\u05e8"\u05de'],
      ['\u05e1"\u05de', '\u05de"\u05e1'],
      ['\u05e7\u05e0"\u05de', '\u05de"\u05e0\u05e7'],
    ].sort(byText),
  );
});

// Glyph names recover bet, gimel, dalet, he, and the digit 1. ToUnicode names
// different Hebrew letters for the first four, so the map cannot be trusted.
const BROKEN_FONT = `${font} /Encoding << /Differences [1 /MT225 /MT226 /MT227 /MT228 /MT49] >>`;
const BROKEN_MAP =
  '5 beginbfchar <01> <05DE> <02> <05E1> <03> <05E7> <04> <05E8> <05> <0031> endbfchar';

it('flags a label whose font map disagrees with the encoding recovery', async () => {
  // Visual order is the digit then mem, which reads as mem then 1.
  const pdf = labelsPdf(new Content().text('\x05\x01', 40, 40, 10), {
    font: BROKEN_FONT,
    toUnicode: BROKEN_MAP,
  });
  const doc = await readLabels(tempDir(), pdf, '--each', '--full');
  assert.deepEqual(rowsOf(doc, 'labels'), [
    {
      text: '\u05de1',
      x: 45,
      y: 35,
      source: 'text',
      stored: 'unreliable',
    },
  ]);
  assert.match(String(doc.text_status), REEXPORT);
});

it('does not let tags or the legend name a series from an unreliable label', async () => {
  const content = new Content()
    .text('\x05\x01', 40, 40, 10)
    .pen(0xff0000, 1.5)
    .line(30, 80, 90, 80)
    .pen(0x00aa00, 1.5)
    .line(30, 110, 90, 110)
    .pen(0x0000ff, 1.5)
    .line(30, 140, 90, 140)
    .pen(0xff8800, 1.5)
    .line(30, 170, 90, 170)
    .text('\x01\x02\x03', 110, 175, 10);
  const notes: PageSpec['comments'] = [
    { text: 'A1', x0: 200, y0: 30, x1: 224, y1: 42, author: 'Reviewer' },
    { text: 'Ø50', x0: 200, y0: 46, x1: 230, y1: 58, author: 'Reviewer' },
    { text: 'Ø110', x0: 36, y0: 44, x1: 64, y1: 54, author: 'Reviewer' },
    {
      text: 'cold water',
      x0: 110,
      y0: 72,
      x1: 190,
      y1: 88,
      author: 'Reviewer',
    },
    {
      text: 'storm drain',
      x0: 110,
      y0: 102,
      x1: 190,
      y1: 118,
      author: 'Reviewer',
    },
    {
      text: 'fire main',
      x0: 110,
      y0: 132,
      x1: 190,
      y1: 148,
      author: 'Reviewer',
    },
  ];
  const pdf = buildPdf(
    [{ width: 400, height: 240, content, comments: notes }],
    {
      font: BROKEN_FONT,
      toUnicode: BROKEN_MAP,
    },
  );
  const dir = tempDir();
  writeFileSync(join(dir, 'fixture.pdf'), pdf);
  const tagged = await runBinary(
    ['tags', 'fixture.pdf', '--loose', '--save', 'tags.json'],
    dir,
  );
  assert.equal(tagged.code, 0, tagged.stdout);
  const tags = body(tagged.stdout);
  assert.deepEqual(
    rowsOf(tags, 'tags').map((row) => row.series),
    ['A'],
  );
  assert.match(String(tags.text_status), REEXPORT);
  const savedTags = JSON.parse(readFileSync(join(dir, 'tags.json'), 'utf8'));
  assert.equal(savedTags.text_status, tags.text_status);
  const listed = await readLabels(dir, pdf, '--each', '--full');
  assert.equal(
    rowsOf(listed, 'labels').some((row) => row.stored === 'unreliable'),
    true,
  );
  const legend = await runBinary(['legend', 'fixture.pdf'], dir);
  assert.equal(legend.code, 0, legend.stdout);
  const lines = body(legend.stdout);
  assert.match(String(lines.text_status), REEXPORT);
  const names = rowsOf(lines, 'legend').map((row) => row.text);
  assert.deepEqual(names.sort(), ['cold water', 'fire main', 'storm drain']);
});
