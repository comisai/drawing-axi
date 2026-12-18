// `edit` with `erase_ink`: one colour inside a region goes from the pictures
// the sheet draws, and every other pixel stays as it was read.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { readSheet } from '../../src/drawing/extract.ts';
import { alphaOf, pixelsOf } from '../../src/edit/ink.ts';
import { PdfDocument } from '../../src/pdf/document.ts';
import { Ref, type Stream } from '../../src/pdf/objects.ts';
import { turnPage } from '../fixtures/pdf.ts';
import {
  COLD,
  GREY,
  HOT,
  JPEG_TILE,
  type Mark,
  only,
  pictureSheet,
  RGB,
  TILE,
  tile,
  WASTE,
} from '../fixtures/picture-ink.ts';
import { body, type Ran, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
let n = 0;
before(() => {
  dir = tempDir();
});

type Picture = Parameters<typeof pictureSheet>[0][number];
type Options = NonNullable<Parameters<typeof pictureSheet>[1]> & {
  turned?: boolean;
};

async function edit(
  pictures: readonly Picture[],
  ops: unknown,
  options: Options = {},
  flags: readonly string[] = [],
): Promise<{
  ran: Ran;
  doc: Record<string, unknown>;
  before: Buffer;
  after: string;
}> {
  n++;
  const { turned, ...rest } = options;
  const flat = pictureSheet(pictures, rest);
  const file = turned ? turnPage(flat, 90) : flat;
  writeFileSync(join(dir, `in-${n}.pdf`), file);
  writeFileSync(join(dir, `ops-${n}.json`), JSON.stringify(ops));
  const ran = await runBinary(
    [
      'edit',
      `in-${n}.pdf`,
      '--ops',
      `ops-${n}.json`,
      '--out',
      `out-${n}.pdf`,
    ].concat(flags),
    dir,
  );
  assert.equal(ran.stderr, '');
  return {
    ran,
    doc: body(ran.stdout),
    before: file,
    after: join(dir, `out-${n}.pdf`),
  };
}

/** The pixels and the mask of picture `k`, in the order the sheet draws them. */
function look(file: Uint8Array, k = 0) {
  const doc = PdfDocument.open(file);
  const picture = readSheet(doc, 0).pictures[k];
  assert.ok(picture?.object !== undefined);
  const stream = doc.resolve(new Ref(picture.object, 0)) as Stream;
  const pixels = pixelsOf(doc, stream, Infinity);
  const alpha = alphaOf(doc, stream, Infinity);
  assert.ok(pixels && alpha);
  return {
    stream,
    alpha,
    pixels,
    at: (x: number, y: number) => {
      const i = (y * pixels.width + x) * 3;
      return (
        ((pixels.rgb[i] as number) << 16) |
        ((pixels.rgb[i + 1] as number) << 8) |
        (pixels.rgb[i + 2] as number)
      );
    },
  };
}

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
const erase = (region: unknown, color = COLD) => ({
  op: 'erase_ink',
  color: hex(color),
  region,
});
const opaque = (marks: readonly Mark[], at: [number, number] = [20, 20]) => ({
  at,
  dict: RGB,
  data: tile(marks),
});
const did = (r: { doc: Record<string, unknown> }) =>
  String(rowsOf(r.doc, 'changes')[0]?.did);
const ALL = [0, 0, 300, 200];

/** Cold water down columns 40 to 43, hot across rows 80 to 83. */
const PIPES: Mark[] = [
  [[40, 0, 44, 120], COLD],
  [[60, 80, 120, 84], HOT],
];

describe('edit: erase_ink', () => {
  it('clears one colour inside the region and leaves every other pixel', async () => {
    // The tile covers x 20 to 80 and y 20 to 80, two pixels a point. The
    // region ends at y 50, row 60.
    const r = await edit([opaque(PIPES)], [erase([30, 10, 60, 50])]);
    assert.equal(r.ran.code, 0, r.ran.stdout);
    const was = look(r.before);
    const now = look(readFileSync(r.after));
    for (let y = 0; y < TILE.px; y++)
      for (let x = 0; x < TILE.px; x++)
        assert.equal(
          now.at(x, y),
          x >= 40 && x < 44 && y < 60 ? 0xffffff : was.at(x, y),
          `${x},${y}`,
        );
    assert.match(
      did(r),
      /^cleared the #00c8ff ink in the region from 1 picture: 1 piece at 40,20,42,50, about 2\.00 pt wide; it goes on past the region at 41,50\.$/,
    );
  });

  it('takes the soft edge of a line with it', async () => {
    const r = await edit(
      [
        opaque([
          [[39, 0, 45, 120], 0xa0ecff],
          [[40, 0, 44, 120], COLD],
        ]),
      ],
      [erase(ALL)],
    );
    assert.equal(r.ran.code, 0, r.ran.stdout);
    const now = look(readFileSync(r.after));
    assert.ok(now.pixels.rgb.every((v) => v === 255));
    assert.match(did(r), /none of it goes on past the region/);
  });

  it('closes a line of another colour that the ink crossed', async () => {
    const r = await edit(
      [
        opaque([
          [[0, 60, 120, 64], WASTE],
          [[40, 0, 44, 120], COLD],
        ]),
      ],
      [erase(ALL)],
    );
    assert.equal(r.ran.code, 0, r.ran.stdout);
    const now = look(readFileSync(r.after));
    for (let x = 0; x < TILE.px; x++) {
      assert.equal(now.at(x, 59), 0xffffff, `above at ${x}`);
      assert.equal(now.at(x, 61), WASTE, `on the line at ${x}`);
      assert.equal(now.at(x, 64), 0xffffff, `below at ${x}`);
    }
  });

  it('takes a pipe drawn round: its shades and the outline on both sides', async () => {
    const pipe: Mark[] = [
      [[38, 0, 46, 120], 0x000000],
      [[39, 0, 45, 120], 0x006478],
      [[40, 0, 44, 120], COLD],
      // A wall along one side of another pipe, which has no outline.
      [[80, 0, 84, 120], COLD],
      [[84, 0, 86, 120], 0x101010],
      // A thin line that crosses both.
      [[0, 60, 120, 61], 0x000000],
    ];
    const r = await edit([opaque(pipe)], [erase([30, 10, 75, 70])]);
    assert.equal(r.ran.code, 0, r.ran.stdout);
    const now = look(readFileSync(r.after));
    for (let x = 0; x < 110; x++) {
      const wall = x === 84 || x === 85;
      assert.equal(now.at(x, 20), wall ? 0x101010 : 0xffffff, `clear at ${x}`);
      assert.equal(now.at(x, 60), 0, `the crossing line at ${x}`);
    }
    assert.equal(now.at(38, 105), 0, 'the outline past the region stays');
    assert.equal(now.at(41, 105), COLD);
  });

  it('leaves a darker pipe beside the ink, and clears a short region', async () => {
    const r = await edit(
      [
        opaque([
          [[40, 0, 44, 120], COLD],
          [[60, 0, 64, 120], 0x006478],
        ]),
      ],
      [erase([30, 40, 70, 43])],
    );
    assert.equal(r.ran.code, 0, r.ran.stdout);
    const now = look(readFileSync(r.after));
    assert.equal(now.at(62, 42), 0x006478);
    for (let y = 40; y < 46; y++) assert.equal(now.at(41, y), 0xffffff);
    assert.equal(now.at(41, 39), COLD);
    assert.equal(now.at(41, 46), COLD);
  });

  it('makes ink see-through where a soft mask shows only the ink', async () => {
    const marks = PIPES;
    const r = await edit(
      [
        {
          ...opaque(marks),
          data: tile(marks, 0x000000),
          soft: { dict: GREY, data: only(marks) },
        },
      ],
      [erase(ALL)],
    );
    assert.equal(r.ran.code, 0, r.ran.stdout);
    const now = look(readFileSync(r.after));
    const { values } = now.alpha;
    assert.equal(values[10 * TILE.px + 41], 0, 'the cold pipe is gone');
    assert.equal(values[81 * TILE.px + 100], 255, 'the hot pipe stays');
    assert.deepEqual(
      values.reduce((sum, v) => sum + (v ? 1 : 0), 0),
      60 * 4,
    );
  });

  it('reads a JPEG and a palette, and writes both again in full colour', async () => {
    const index = new Uint8Array(TILE.px * TILE.px);
    for (let y = 0; y < TILE.px; y++) {
      index.fill(1, y * TILE.px + 40, y * TILE.px + 44);
      if (y >= 80 && y < 84) index.fill(2, y * TILE.px + 60, (y + 1) * TILE.px);
    }
    const r = await edit(
      [
        {
          at: [20, 20],
          dict: '/Width 96 /Height 96 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode',
          data: JPEG_TILE,
        },
        {
          at: [120, 20],
          dict: `/Width ${TILE.px} /Height ${TILE.px} /BitsPerComponent 8 /ColorSpace [/Indexed /DeviceRGB 2 <ffffff00c8ffff6060>]`,
          data: index,
        },
      ],
      [erase(ALL)],
    );
    assert.equal(r.ran.code, 0, r.ran.stdout);
    assert.match(did(r), /from 2 pictures: 3 pieces/);
    const file = readFileSync(r.after);
    const jpeg = look(file, 0);
    const cyan = (c: number) => ((c >> 16) & 255) < 190 && (c & 255) > 190;
    for (let y = 0; y < 96; y++)
      for (let x = 0; x < 96; x++)
        assert.ok(!cyan(jpeg.at(x, y)), `${x},${y} is ${hex(jpeg.at(x, y))}`);
    assert.ok((jpeg.at(10, 71) & 255) < 130, 'the hot pipe stays');
    const palette = look(file, 1);
    assert.equal(palette.at(41, 10), 0xffffff);
    assert.equal(palette.at(100, 81), HOT);
  });

  it('clears a pipe across two pictures, and two colours in turn', async () => {
    const across: Mark[] = [[[0, 20, 120, 24], COLD]];
    const r = await edit(
      [opaque([...across, ...PIPES]), opaque(across, [80, 20])],
      [erase(ALL), erase(ALL, HOT)],
      {},
      ['--check'],
    );
    assert.equal(r.ran.code, 0, r.ran.stdout);
    assert.match(did(r), /from 2 pictures: 1 piece at 20,20,140,80/);
    const file = readFileSync(r.after);
    for (const k of [0, 1])
      assert.ok(look(file, k).pixels.rgb.every((v) => v === 255));
    assert.match(r.ran.stdout, /#00c8ff and #ff6060 ink cleared from pictures/);
  });

  it('works on a turned page and inside a polygon', async () => {
    // Turned a quarter clockwise, the point x, y shows at 200 - y, x.
    const r = await edit(
      [opaque(PIPES)],
      [
        erase([
          [190, 30],
          [190, 60],
          [150, 60],
          [150, 30],
        ]),
      ],
      { turned: true },
    );
    assert.equal(r.ran.code, 0, r.ran.stdout);
    const file = readFileSync(r.after);
    assert.equal(look(file).at(41, 59), 0xffffff);
    assert.equal(look(file).at(41, 61), COLD);
  });

  it('draws the new route as lines in the same edit', async () => {
    const r = await edit(
      [opaque(PIPES)],
      [
        erase([30, 10, 60, 50]),
        {
          op: 'add_polyline',
          points: [
            [41, 50],
            [70, 50],
            [70, 20],
          ],
          color: hex(COLD),
          width_pt: 2,
        },
      ],
    );
    assert.equal(r.ran.code, 0, r.ran.stdout);
    const sheet = readSheet(PdfDocument.open(readFileSync(r.after)), 0);
    assert.ok(sheet.strokes.some((s) => s.color === COLD && s.pts[0] === 41));
  });

  it('says what a keep-out area cannot show when a picture lies on it', async () => {
    const areas = join(dir, 'areas.json');
    writeFileSync(
      areas,
      JSON.stringify([
        { name: 'bath', region: [30, 30, 50, 50] },
        { name: 'hall', region: [200, 30, 250, 50] },
      ]),
    );
    const r = await edit([opaque(PIPES)], [erase(ALL)], {}, [
      '--check',
      '--keep-out',
      areas,
    ]);
    assert.equal(r.ran.code, 0, r.ran.stdout);
    assert.match(
      r.ran.stdout,
      /a picture lies on bath: a pipe drawn in a picture is not a line/,
    );
  });
});

describe('edit: what erase_ink refuses', () => {
  const refused = async (
    pictures: readonly Picture[],
    op: unknown,
    code: string,
    why: RegExp,
    options: Options = {},
  ) => {
    const r = await edit(pictures, [op], options);
    assert.notEqual(r.ran.code, 0, r.ran.stdout);
    assert.match(r.ran.stdout, new RegExp(code));
    assert.match(r.ran.stdout, why);
    assert.throws(() => readFileSync(r.after));
  };

  it('a colour the pictures do not hold there, naming those they do', async () => {
    await refused(
      [opaque(PIPES)],
      erase([30, 10, 60, 50], HOT),
      'no_target',
      /hold no #ff6060 ink\. They hold #08c8f8\./,
    );
    await refused(
      [opaque(PIPES)],
      erase([200, 100, 250, 120]),
      'no_target',
      /no picture is drawn in the region/,
    );
  });

  it('a delete of a line that is only pixels, naming erase_ink', async () => {
    for (const op of [
      { op: 'delete_run', from: [41, 25], to: [41, 45] },
      { op: 'delete_markup', color: hex(COLD), region: [30, 25, 60, 45] },
      {
        op: 'reroute',
        from: [41, 25],
        to: [41, 45],
        points: [
          [60, 25],
          [60, 45],
        ],
      },
    ])
      await refused(
        [opaque(PIPES)],
        op,
        'no_target',
        /A picture is drawn there, so the line may be pixels: erase_ink/,
      );
    const r = await edit(
      [opaque(PIPES)],
      [{ op: 'delete_run', from: [200, 100], to: [200, 120] }],
    );
    assert.doesNotMatch(r.ran.stdout, /erase_ink/);
  });

  it('a picture drawn in two places, which would change in both', async () => {
    await refused(
      [opaque(PIPES)],
      erase([0, 0, 100, 100]),
      'not_editable',
      /drawn in more than one place/,
      { twice: true },
    );
  });

  it('pictures it cannot read or write again, and says how many', async () => {
    const { px } = TILE;
    await refused(
      [
        {
          at: [20, 20],
          dict: `/Width ${px} /Height ${px} /BitsPerComponent 8 /ColorSpace /DeviceCMYK`,
          data: new Uint8Array(px * px * 4),
        },
        {
          at: [100, 20],
          dict: `${RGB} /Mask [0 10 0 10 0 10]`,
          data: tile(PIPES),
        },
      ],
      erase(ALL),
      'no_target',
      /2 pictures there could not be read/,
    );
  });

  it('a missing colour, white, a flat region and a tolerance out of range', async () => {
    const bad: Array<[object, RegExp]> = [
      [{ op: 'erase_ink', region: ALL }, /needs color/],
      [{ op: 'erase_ink', color: '#00c8ff' }, /needs color .* and region/],
      [erase(ALL, 0xfafafa), /is white or close to it/],
      [
        erase([
          [0, 0],
          [10, 10],
          [20, 20],
        ]),
        /must enclose some area/,
      ],
      [{ ...erase(ALL), within: 200 }, /within/],
      [{ ...erase(ALL), layer: 'WATER' }, /is not a field/],
    ];
    for (const [op, why] of bad)
      await refused([opaque(PIPES)], op, 'invalid_ops', why);
  });
});
