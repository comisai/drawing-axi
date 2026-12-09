// Captions in custom-encoded fonts: read from the ToUnicode map, checked
// against the glyph the embedded program draws, then from the encoding's
// glyph names, and left out (and said so) when nothing reads them.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  compositeLegend,
  ENGLISH_SYSTEMS,
  HEBREW_SYSTEMS,
  type LegendSystem,
  namedLegend,
  RIGHT_MAP,
  SHIFTED_MAP,
  STALE_PROGRAM,
} from '../fixtures/font-encoding.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

const dir = tempDir();

async function read(pdf: Buffer, name: string) {
  writeFileSync(join(dir, name), pdf);
  const labels = await runBinary(['labels', name, '--full'], dir);
  assert.equal(labels.code, 0, labels.stdout);
  const summary = await runBinary(['summary', name], dir);
  assert.equal(summary.code, 0, summary.stdout);
  return { labels: body(labels.stdout), summary: body(summary.stdout) };
}

function assertNamed(
  got: Awaited<ReturnType<typeof read>>,
  systems: LegendSystem[],
): void {
  const texts = rowsOf(got.labels, 'labels').map((l) => String(l.text));
  for (const s of systems) assert.ok(texts.includes(s.caption), s.caption);
  assert.ok(texts.includes('Scale 1:100'), texts.join(' | '));
  assert.equal(got.labels.text_status, undefined);
  const named = rowsOf(got.summary, 'systems');
  assert.deepEqual(
    named.map((r) => r.system).sort(),
    systems.map((s) => s.caption).sort(),
  );
  for (const s of systems) {
    const row = named.find((r) => r.system === s.caption);
    assert.equal(row?.in_legend, 'yes');
    assert.ok(Math.abs(Number(row?.length_m) - s.m) < s.m * 0.03);
  }
  assert.equal(got.summary.not_read, undefined, String(got.summary.not_read));
}

const conventions: Array<[string, LegendSystem[]]> = [
  ['Hebrew', HEBREW_SYSTEMS],
  ['English', ENGLISH_SYSTEMS],
];

describe('captions in a composite font with an embedded TrueType program', () => {
  for (const [convention, systems] of conventions) {
    it(`reads ${convention} captions through a right ToUnicode map`, async () => {
      const pdf = compositeLegend(systems, { map: RIGHT_MAP });
      assertNamed(await read(pdf, `right-${convention}.pdf`), systems);
    });

    it(`reads the glyph drawn where the ToUnicode map names another ${convention} letter`, async () => {
      const pdf = compositeLegend(systems, { map: SHIFTED_MAP });
      assertNamed(await read(pdf, `shifted-${convention}.pdf`), systems);
    });

    it(`reads ${convention} captions from the program when there is no ToUnicode map`, async () => {
      const pdf = compositeLegend(systems, {});
      assertNamed(await read(pdf, `program-${convention}.pdf`), systems);
    });
  }

  it('marks text unreliable where a subset program names another letter than the map', async () => {
    // A subset may be renumbered with its old character map left in, so its
    // program cannot overrule the map: which is right is not known.
    const pdf = compositeLegend(HEBREW_SYSTEMS, {
      map: SHIFTED_MAP,
      subset: true,
    });
    const got = await read(pdf, 'subset.pdf');
    assert.match(
      String(got.labels.text_status),
      /broken character map is unreliable/,
    );
    const systems = got.summary.systems ? rowsOf(got.summary, 'systems') : [];
    for (const s of HEBREW_SYSTEMS)
      assert.ok(!systems.some((r) => r.system === s.caption), s.caption);
    for (const row of systems) assert.notEqual(row.in_legend, 'yes');
    assert.ok(
      ((got.summary.not_read ?? []) as string[]).some((t) =>
        /^font text: \d+ labels on this page are from a font whose character map contradicts its encoding, marked unreliable/.test(
          t,
        ),
      ),
      JSON.stringify(got.summary.not_read),
    );
  });

  it('reads a subset whose program agrees with its map', async () => {
    const pdf = compositeLegend(ENGLISH_SYSTEMS, {
      map: RIGHT_MAP,
      subset: true,
    });
    assertNamed(await read(pdf, 'subset-right.pdf'), ENGLISH_SYSTEMS);
  });

  it('keeps the ToUnicode map where the program disagrees across scripts', async () => {
    const pdf = compositeLegend(HEBREW_SYSTEMS, {
      map: RIGHT_MAP,
      program: STALE_PROGRAM,
    });
    assertNamed(await read(pdf, 'stale.pdf'), HEBREW_SYSTEMS);
  });
});

/** Glyph names of the Adobe Glyph List for the characters the sheets use. */
const NAMES: Record<string, string> = {
  ' ': 'space',
  ':': 'colon',
  '1': 'one',
  '0': 'zero',
};
const HEBREW_NAMES =
  'alef bet gimel dalet he vav zayin het tet yod finalkaf kaf lamed finalmem mem finalnun nun samekh ayin finalpe pe finaltsadi tsadi qof resh shin tav'.split(
    ' ',
  );

/** Hebrew letters by their names, Latin letters as themselves. */
function listName(ch: string): string {
  const cp = ch.codePointAt(0) as number;
  if (cp >= 0x05d0 && cp <= 0x05ea) return HEBREW_NAMES[cp - 0x05d0] as string;
  return NAMES[ch] ?? ch;
}

/** Every character as uniXXXX. */
function uniName(ch: string): string {
  return `uni${(ch.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, '0')}`;
}

describe('captions in a simple font named only by glyph names', () => {
  it('reads Hebrew captions from the letters named in the encoding', async () => {
    const pdf = namedLegend(HEBREW_SYSTEMS, listName);
    assertNamed(await read(pdf, 'names-hebrew.pdf'), HEBREW_SYSTEMS);
  });

  it('reads English captions from uniXXXX glyph names', async () => {
    const pdf = namedLegend(ENGLISH_SYSTEMS, uniName);
    assertNamed(await read(pdf, 'names-english.pdf'), ENGLISH_SYSTEMS);
  });
});

describe('captions nothing reads', () => {
  const unread = async (pdf: Buffer, name: string) => {
    const got = await read(pdf, name);
    // No caption is guessed: the labels list holds no text from the font.
    assert.deepEqual(rowsOf(got.labels, 'labels'), []);
    assert.match(String(got.labels.text_status), /text not readable/);
    // Summary names no system from a caption, and says why.
    const systems = got.summary.systems ? rowsOf(got.summary, 'systems') : [];
    for (const row of systems)
      assert.equal(row.in_legend, 'no', String(row.system));
    const notRead = (got.summary.not_read ?? []) as string[];
    assert.ok(
      notRead.some((t) =>
        /^font text: \d+ labels on this page are in a font whose codes no character map, encoding or glyph name reads, left out rather than guessed/.test(
          t,
        ),
      ),
      JSON.stringify(got.summary.not_read),
    );
  };

  it('leaves out captions whose glyph names are not standard names', async () => {
    let n = 0;
    const codeName = () => `glyph${++n}`;
    await unread(namedLegend(HEBREW_SYSTEMS, codeName), 'unnamed.pdf');
  });

  it('leaves out captions in a composite font with no map and no program', async () => {
    await unread(
      compositeLegend(ENGLISH_SYSTEMS, { program: null }),
      'no-map.pdf',
    );
  });
});
