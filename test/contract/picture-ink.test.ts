// `edit` with `erase_ink`: one colour inside a region goes from the pictures
// the sheet draws, and every other pixel stays as it was read.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { deflateSync } from 'node:zlib';
import { readSheet } from '../../src/drawing/extract.ts';
import { drawnOnce, formUse } from '../../src/edit/forms.ts';
import { alphaOf, pixelsOf } from '../../src/edit/ink.ts';
import { PdfDocument } from '../../src/pdf/document.ts';
import { decodeStream } from '../../src/pdf/filters.ts';
import {
  type Dict,
  Name,
  type Obj,
  Ref,
  Stream,
} from '../../src/pdf/objects.ts';
import { NewStream, rewrite } from '../../src/pdf/write.ts';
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
    const values = now.alpha;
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

/** Colours as one row of pixels. */
const row = (...colours: number[]): Uint8Array =>
  Uint8Array.from(
    colours.flatMap((c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255]),
  );
const RED = 0xff0000;
const BLUE = 0x0000ff;
const WHITE = 0xffffff;

describe('edit: erase_ink changes nothing it does not name', () => {
  /** One row of pixels across x 20 to 80, 60 points high. */
  const strip = (
    colours: readonly number[],
    soft?: readonly number[],
    extra = '',
  ): Picture => ({
    at: [20, 20],
    dict: `/Width ${colours.length} /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB ${extra}`,
    data: row(...colours),
    ...(soft
      ? {
          soft: {
            dict: `/Width ${soft.length} /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray`,
            data: Uint8Array.from(soft),
          },
        }
      : {}),
  });
  const across = (n: number, from: number, to: number) => [
    20 + (60 / n) * from + 1,
    20,
    20 + (60 / n) * to - 1,
    80,
  ];
  const left = async (picture: Picture, region: unknown, color = RED) => {
    const r = await edit([picture], [erase(region, color)]);
    assert.equal(r.ran.code, 0, r.ran.stdout);
    return look(readFileSync(r.after));
  };
  const unread = async (picture: Picture, region: unknown = ALL) => {
    const r = await edit([picture], [erase(region, RED)]);
    assert.equal(r.ran.code, 1, r.ran.stdout);
    assert.match(r.ran.stdout, /1 picture there could not be read/);
  };

  it('refuses a soft mask that covers several pixels with one value', () =>
    unread(strip([BLUE, RED, 0, WHITE], [255, 0])));

  it('refuses a Decode of its own, in the picture and in its mask', async () => {
    const colours = [WHITE, RED, RED, BLUE];
    await unread(strip(colours, undefined, '/Decode [0 .5 0 1 0 1]'));
    const masked = strip(colours, [255, 255, 255, 255]);
    assert.ok(masked.soft);
    masked.soft.dict += ' /Decode [0 .5]';
    await unread(masked);
    const same = strip(colours, undefined, '/Decode [0 1 0 1 0 1]');
    assert.equal((await left(same, across(4, 1, 3))).at(3, 0), BLUE);
  });

  it('refuses a palette index past its table, 16-bit samples and a matte', async () => {
    await unread({
      at: [20, 20],
      dict: '/Width 3 /Height 1 /BitsPerComponent 8 /ColorSpace [/Indexed /DeviceRGB 1 <ff00000000ff>]',
      data: Uint8Array.from([0, 255, 255]),
    });
    await unread({
      at: [20, 20],
      dict: '/Width 2 /Height 1 /BitsPerComponent 16 /ColorSpace /DeviceRGB',
      data: Uint8Array.from([255, 255, 0, 0, 0, 0, 0, 255, 0, 1, 254, 0]),
    });
    const matte = strip([RED, WHITE], [128, 255]);
    assert.ok(matte.soft);
    matte.soft.dict += ' /Matte [0 0 1]';
    await unread(matte);
  });

  it('refuses a predictor this reader leaves undone', () =>
    unread({
      at: [20, 20],
      dict: '/Width 3 /Height 1 /BitsPerComponent 4 /ColorSpace /DeviceRGB /Filter /FlateDecode /DecodeParms << /Predictor 2 /Colors 3 /Columns 3 /BitsPerComponent 4 >>',
      data: deflateSync(Uint8Array.from([0xf0, 0x00, 0xff, 0x11, 0x00])),
    }));

  it('keeps faint ink of another colour beside the line', async () => {
    const now = await left(
      strip([WHITE, RED, BLUE, WHITE], [0, 255, 60, 0]),
      ALL,
    );
    assert.equal(now.alpha[1], 0);
    assert.equal(now.alpha[2], 60);
    assert.equal(now.at(2, 0), BLUE);
  });

  it('keeps a wall on one side when the region ends at the pipe', async () => {
    const now = await left(
      strip([WHITE, RED, RED, 0, WHITE]),
      [32, 20, 80, 80],
    );
    assert.equal(now.at(3, 0), 0);
    assert.equal(now.at(1, 0), WHITE);
  });

  it('keeps a lighter colour under a tight tolerance', async () => {
    const r = await edit(
      [strip([WHITE, RED, WHITE, 0xff6464, WHITE])],
      [{ ...erase(ALL, RED), within: 1 }],
    );
    const now = look(readFileSync(r.after));
    assert.equal(now.at(1, 0), WHITE);
    assert.equal(now.at(3, 0), 0xff6464);
  });

  it('clears to white where only the same ink is left beside it', async () => {
    const now = await left(strip([RED, RED, RED, RED]), across(4, 1, 2));
    assert.deepEqual(
      [0, 1, 2, 3].map((x) => now.at(x, 0)),
      [RED, WHITE, RED, RED],
    );
  });

  it('keeps the soft mask it did not need to change', async () => {
    const now = await left(
      strip([WHITE, RED, WHITE, BLUE], [255, 255, 255, 0]),
      ALL,
    );
    assert.deepEqual([...now.alpha], [255, 255, 255, 0]);
  });

  it('clears a picture of many separate pixels', async () => {
    const px = 800;
    const data = new Uint8Array(px * px * 3).fill(255);
    for (let y = 0; y < px; y += 2)
      for (let x = 0; x < px; x += 2)
        data.fill(0, (y * px + x) * 3 + 1, (y * px + x) * 3 + 3);
    const now = await left(
      {
        at: [20, 20],
        dict: `/Width ${px} /Height ${px} /BitsPerComponent 8 /ColorSpace /DeviceRGB`,
        data,
      },
      ALL,
    );
    assert.ok(now.pixels.rgb.every((v) => v === 255));
  });

  it('clears a broad area in time', async () => {
    const px = 1500;
    const data = new Uint8Array(px * px * 3).fill(255);
    for (let i = 3; i < data.length - 3; i += 3) data.fill(0, i + 1, i + 3);
    const from = Date.now();
    await left(
      {
        at: [20, 20],
        dict: `/Width ${px} /Height ${px} /BitsPerComponent 8 /ColorSpace /DeviceRGB`,
        data,
      },
      ALL,
    );
    assert.ok(Date.now() - from < 20_000, `${Date.now() - from} ms`);
  });

  it('keeps every reference to an object of a later generation', async () => {
    const r = await edit([strip([WHITE, RED, WHITE])], [erase(ALL, RED)]);
    assert.equal(r.ran.code, 0, r.ran.stdout);
    const file = r.before.toString('latin1');
    const num = /\/XObject << \/P0 (\d+) 0 R/.exec(file)?.[1];
    assert.ok(num);
    const doc = PdfDocument.open(laterGeneration(r.before, Number(num)));
    const picture = doc.resolve(new Ref(Number(num), 1));
    assert.ok(picture instanceof Stream);
    const { bytes } = rewrite(
      doc,
      new Map([
        [Number(num), new NewStream(picture.dict, row(WHITE, WHITE, WHITE))],
      ]),
    );
    const out = Buffer.from(bytes).toString('latin1');
    assert.match(out, new RegExp(`/P0 ${num} 1 R`));
    assert.match(out, new RegExp(`\\n${num} 1 obj`));
  });

  it('refuses a picture another page draws with a comment before Do', async () => {
    for (const draw of [
      '/P0 Do',
      '/P0 % again\nDo',
      '/P0%a\n%b % c\n Do',
      'BT /F1 12 Tf (50%) Tj ET /P0 % again\nDo',
    ]) {
      const r = await edit([strip([WHITE, RED, WHITE])], [erase(ALL, RED)], {
        again: draw,
      });
      assert.equal(r.ran.code, 1, draw);
      assert.match(r.ran.stdout, /drawn in more than one place/);
    }
  });
});

describe('edit: erase_ink where pictures meet, end and repeat', () => {
  const alone = (marks: readonly Mark[]) => opaque(marks);
  const ran = async (
    pictures: readonly Picture[],
    ops: unknown,
    options: Options = {},
  ) => {
    const r = await edit(pictures, ops, options);
    assert.equal(r.ran.code, 0, r.ran.stdout);
    return r;
  };
  const line = (
    colours: readonly number[],
    soft?: readonly number[],
    extra = '',
  ): Picture => ({
    at: [20, 20],
    dict: `/Width ${colours.length} /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB`,
    data: row(...colours),
    ...(soft
      ? {
          soft: {
            dict: `/Width ${soft.length} /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray ${extra}`,
            data: Uint8Array.from(soft),
          },
        }
      : {}),
  });

  it('closes a line the ink crossed where two pictures meet', async () => {
    const r = await ran(
      [
        opaque([
          [[0, 60, 120, 64], WASTE],
          [[118, 0, 120, 120], RED],
        ]),
        opaque(
          [
            [[0, 60, 120, 64], WASTE],
            [[0, 0, 2, 120], RED],
          ],
          [80, 20],
        ),
      ],
      [erase(ALL, RED)],
    );
    const file = readFileSync(r.after);
    const [one, two] = [look(file), look(file, 1)];
    for (const x of [116, 117, 118, 119]) assert.equal(one.at(x, 61), WASTE);
    for (const x of [0, 1, 2, 3]) assert.equal(two.at(x, 61), WASTE);
    assert.equal(one.at(119, 20), WHITE);
    assert.equal(two.at(0, 20), WHITE);
  });

  it('takes the outline of a pipe drawn round that two pictures share', async () => {
    const r = await ran(
      [
        opaque([
          [[114, 0, 116, 120], 0x202020],
          [[116, 0, 120, 120], RED],
        ]),
        opaque(
          [
            [[0, 0, 4, 120], RED],
            [[4, 0, 6, 120], 0x202020],
          ],
          [80, 20],
        ),
      ],
      [erase(ALL, RED)],
    );
    const file = readFileSync(r.after);
    const [one, two] = [look(file), look(file, 1)];
    for (const x of [112, 114, 115, 116, 119])
      assert.equal(one.at(x, 9), WHITE);
    for (const x of [0, 3, 4, 5, 6]) assert.equal(two.at(x, 9), WHITE);
  });

  it('keeps a wall on one side of ink that ends with the picture', async () => {
    const r = await ran(
      [
        alone([
          [[0, 0, 4, 120], RED],
          [[4, 0, 6, 120], 0],
        ]),
      ],
      [erase(ALL, RED)],
    );
    const now = look(readFileSync(r.after));
    assert.deepEqual(
      [3, 4, 5, 6].map((x) => now.at(x, 9)),
      [WHITE, 0, 0, WHITE],
    );
  });

  it('leaves paper between two walls the ink ran along', async () => {
    const r = await ran(
      [
        alone([
          [[34, 0, 40, 120], 0x202020],
          [[40, 0, 46, 120], RED],
          [[46, 0, 52, 120], 0x202020],
        ]),
      ],
      [erase(ALL, RED)],
    );
    const now = look(readFileSync(r.after));
    assert.deepEqual(
      [33, 34, 39, 40, 43, 45, 46, 51, 52].map((x) => now.at(x, 60)),
      [
        WHITE,
        0x202020,
        0x202020,
        WHITE,
        WHITE,
        WHITE,
        0x202020,
        0x202020,
        WHITE,
      ],
    );
  });

  it('closes a line under ink of any width', async () => {
    for (const wide of [40, 63, 64, 90]) {
      const r = await ran(
        [
          alone([
            [[0, 60, 120, 64], WASTE],
            [[15, 0, 15 + wide, 120], RED],
          ]),
        ],
        [erase(ALL, RED)],
      );
      const now = look(readFileSync(r.after));
      for (const x of [14, 15, 40, 14 + wide, 15 + wide])
        assert.equal(now.at(x, 61), WASTE, `${wide} px wide at ${x}`);
      assert.equal(now.at(40, 20), WHITE);
    }
  });

  it('keeps a lighter line it crossed under a tight tolerance', async () => {
    const r = await ran(
      [
        alone([
          [[0, 60, 120, 61], 0xff6464],
          [[40, 0, 44, 120], RED],
        ]),
      ],
      [{ ...erase(ALL, RED), within: 1 }],
    );
    const now = look(readFileSync(r.after));
    for (let x = 0; x < 120; x++)
      assert.equal(now.at(x, 60), 0xff6464, `at ${x}`);
    assert.equal(now.at(41, 20), WHITE);
  });

  it('keeps faint grey ink beside the line', async () => {
    const r = await ran(
      [line([WHITE, RED, 0, WHITE], [0, 255, 60, 0])],
      [erase(ALL, RED)],
    );
    assert.deepEqual([...look(readFileSync(r.after)).alpha], [0, 0, 60, 0]);
  });

  it('clears light ink to white, not to the same ink beside it', async () => {
    const r = await ran(
      [line([0xffdddd, 0xffdddd, 0xffdddd])],
      [erase([41, 20, 59, 80], 0xffdddd)],
    );
    const now = look(readFileSync(r.after));
    assert.deepEqual(
      [0, 1, 2].map((x) => now.at(x, 0)),
      [0xffdddd, WHITE, 0xffdddd],
    );
  });

  it('says where ink one pixel wide goes on', async () => {
    const r = await ran(
      [
        {
          at: [20, 20],
          dict: '/Width 1 /Height 7 /BitsPerComponent 8 /ColorSpace /DeviceRGB',
          data: row(RED, RED, RED, RED, RED, RED, RED),
        },
      ],
      [erase([20, 38, 80, 62], RED)],
    );
    assert.match(did(r), /goes on past the region at 50,33 and 50,67/);
  });

  it('does not take ink the sheet clips away', async () => {
    const colours = [WHITE, RED, WHITE];
    const clip = '20 120 19 60 re W n';
    const r = await edit([line(colours)], [erase(ALL, RED)], { first: clip });
    assert.equal(r.ran.code, 1, r.ran.stdout);
    assert.match(r.ran.stdout, /hold no #ff0000 ink/);
    await ran([line(colours)], [erase(ALL, RED)], {
      first: '20 120 60 60 re W n',
    });
  });

  it('keeps how the soft mask is drawn when it changes it', async () => {
    const r = await ran(
      [
        line(
          [WHITE, RED, WHITE, BLUE, WHITE],
          [0, 255, 0, 255, 0],
          '/Interpolate true',
        ),
      ],
      [erase(ALL, RED)],
    );
    const file = readFileSync(r.after);
    const mask = PdfDocument.open(file).resolve(
      look(file).stream.dict.get('SMask') ?? null,
    );
    assert.ok(mask instanceof Stream);
    assert.equal(mask.dict.get('Interpolate'), true);
  });

  it('joins many separate pieces in time', async () => {
    const px = 400;
    const data = new Uint8Array(px * px * 3).fill(255);
    for (let y = 0; y < px; y += 2)
      for (let x = 0; x < px; x += 2)
        data.fill(0, (y * px + x) * 3 + 1, (y * px + x) * 3 + 3);
    const from = Date.now();
    await ran(
      [
        {
          at: [0, -200],
          dict: `/Width ${px} /Height ${px} /BitsPerComponent 8 /ColorSpace /DeviceRGB`,
          data,
        },
      ],
      [erase(ALL, RED)],
      { side: 400 },
    );
    assert.ok(Date.now() - from < 3_000, `${Date.now() - from} ms`);
  });

  it('refuses a JPEG that names its own colour transform', async () => {
    for (const way of [0, 1]) {
      const r = await edit(
        [
          {
            at: [20, 20],
            dict: `/Width 96 /Height 96 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode /DecodeParms << /ColorTransform ${way} >>`,
            data: JPEG_TILE,
          },
        ],
        [erase(ALL)],
      );
      assert.equal(r.ran.code, 1, r.ran.stdout);
      assert.match(r.ran.stdout, /1 picture there could not be read/);
    }
  });

  it('refuses a palette index past the last one the picture declares', async () => {
    const r = await edit(
      [
        {
          at: [20, 20],
          dict: '/Width 3 /Height 1 /BitsPerComponent 8 /ColorSpace [/Indexed /DeviceRGB 1 <ff00000000ff00ff00>]',
          data: Uint8Array.from([0, 1, 2]),
        },
      ],
      [erase(ALL, RED)],
    );
    assert.equal(r.ran.code, 1, r.ran.stdout);
    assert.match(r.ran.stdout, /1 picture there could not be read/);
  });

  it('refuses a picture a pattern repeats', () => {
    const doc = PdfDocument.open(pictureSheet([line([WHITE, RED, WHITE])]));
    const page = doc.pages()[0];
    assert.ok(page);
    const picture = readSheet(doc, 0).pictures[0]?.object as number;
    assert.equal(formUse(doc).drawn.get(picture), 1);
    const own = new Map<string, Obj>([
      ['XObject', new Map<string, Obj>([['P9', new Ref(picture, 0)]])],
    ]);
    const pattern = new Stream(
      new Map<string, Obj>([
        ['PatternType', 1],
        ['Resources', own],
        ['Length', 6],
      ]),
      0,
      Buffer.from('/P9 Do'),
    );
    page.resources.set('Pattern', new Map<string, Obj>([['PT0', pattern]]));
    assert.equal(formUse(doc).drawn.get(picture), 2);
  });

  it('keeps the references to content of a later generation', async () => {
    const flat = pictureSheet([line([WHITE, RED, WHITE])]);
    const num = Number(
      /\/Contents (\d+) 0 R/.exec(flat.toString('latin1'))?.[1],
    );
    assert.ok(num);
    writeFileSync(join(dir, 'later.pdf'), laterGeneration(flat, num));
    writeFileSync(
      join(dir, 'later.json'),
      JSON.stringify([
        erase(ALL, RED),
        { op: 'set_text', at: [212, 176], text: 'ROOM 4', value: 'ROOM 5' },
        {
          op: 'add_polyline',
          points: [
            [100, 100],
            [150, 100],
          ],
          color: '#ff0000',
          width_pt: 1,
        },
      ]),
    );
    const r = await runBinary(
      ['edit', 'later.pdf', '--ops', 'later.json', '--out', 'later-out.pdf'],
      dir,
    );
    assert.equal(r.code, 0, r.stdout);
    const out = readFileSync(join(dir, 'later-out.pdf')).toString('latin1');
    const contents = /\/Contents \[([^\]]+)\]/.exec(out)?.[1] ?? '';
    const refs = [...contents.matchAll(/(\d+) (\d+) R/g)];
    assert.equal(refs.length, 3, contents);
    for (const [, n, gen] of refs)
      assert.match(out, new RegExp(`\\n${n} ${gen} obj`));
  });

  it('reads a predictor whose values are objects of their own', () => {
    const data = deflateSync(
      Uint8Array.from([255, 0, 0, 0, 255, 255, 1, 1, 0]),
    );
    const dict = new Map<string, Obj>([
      ['Filter', new Name('FlateDecode')],
      [
        'DecodeParms',
        new Map<string, Obj>([
          ['Predictor', new Ref(9, 0)],
          ['Colors', 3],
          ['Columns', new Ref(10, 0)],
        ]),
      ],
    ]);
    const out = decodeStream(data, dict, (o) =>
      o instanceof Ref ? (o.num === 9 ? 2 : 3) : o,
    );
    assert.deepEqual([...out], [255, 0, 0, 255, 255, 255, 0, 0, 255]);
  });

  it('refuses a picture named where the file draws it in ways not followed', () => {
    const shared = (change: (doc: PdfDocument, picture: number) => void) => {
      const doc = PdfDocument.open(pictureSheet([line([WHITE, RED, WHITE])]));
      const picture = readSheet(doc, 0).pictures[0]?.object as number;
      assert.equal(drawnOnce(formUse(doc), picture), true);
      change(doc, picture);
      return !drawnOnce(formUse(doc), picture);
    };
    const named = (picture: number) =>
      new Map<string, Obj>([
        ['XObject', new Map<string, Obj>([['P9', new Ref(picture, 0)]])],
      ]);
    const drawing = (dict: Array<[string, Obj]>, text = '/P9 Do') =>
      new Stream(
        new Map<string, Obj>([...dict, ['Length', text.length]]),
        0,
        Buffer.from(text),
      );
    const page = (doc: PdfDocument) =>
      doc.pages()[0] as { resources: Dict; dict: Dict };
    // Forms in forms, deeper than they are followed, each an object of its own.
    const deeper = (doc: PdfDocument, inner: Dict) => {
      const forms = new Map<number, Stream>();
      const resolve = doc.resolve.bind(doc);
      doc.resolve = (o: Obj) =>
        (o instanceof Ref && forms.get(o.num)) || resolve(o);
      let own = inner;
      for (let k = 9000; k < 9014; k++) {
        forms.set(
          k,
          drawing([
            ['Subtype', new Name('Form')],
            ['Resources', own],
          ]),
        );
        own = named(k);
      }
      const nested = new Map<string, Obj>([['Resources', own]]);
      page(doc).resources.set(
        'Pattern',
        new Map<string, Obj>([['PT9', drawing([...nested])]]),
      );
    };
    assert.ok(shared((doc, picture) => deeper(doc, named(picture))));
    assert.ok(!shared((doc) => deeper(doc, new Map())));
    const into = (doc: PdfDocument, name: string, o: Obj) =>
      (doc.dict(page(doc).resources.get('XObject')) as Dict).set(name, o);
    // A font whose letters draw it, named in the font's own resources.
    assert.ok(
      shared((doc, picture) =>
        page(doc).resources.set(
          'Font',
          new Map<string, Obj>([
            [
              'F9',
              new Map<string, Obj>([
                ['Subtype', new Name('Type3')],
                ['Resources', named(picture)],
                ['CharProcs', new Map<string, Obj>([['a', drawing([])]])],
              ]),
            ],
          ]),
        ),
      ),
    );
    // A form that keeps what it is in an object of its own.
    assert.ok(
      shared((doc, picture) => {
        into(
          doc,
          'X9',
          drawing([
            ['Subtype', new Ref(9999, 0)],
            ['Resources', named(picture)],
          ]),
        );
      }),
    );
    // Another picture that reads its colours from it, and a page's thumbnail.
    assert.ok(
      shared((doc, picture) =>
        into(
          doc,
          'X9',
          drawing([
            ['Subtype', new Name('Image')],
            [
              'ColorSpace',
              [
                new Name('Indexed'),
                new Name('DeviceRGB'),
                2,
                new Ref(picture, 0),
              ],
            ],
          ]),
        ),
      ),
    );
    assert.ok(
      shared((doc, picture) =>
        page(doc).dict.set('Thumb', new Ref(picture, 0)),
      ),
    );
  });

  it('refuses a predictor that reads other samples than the picture has', async () => {
    const r = await edit(
      [
        {
          at: [20, 20],
          dict: '/Width 3 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /FlateDecode /DecodeParms << /Predictor 2 /BitsPerComponent 4 /Colors 3 /Columns 6 >>',
          data: deflateSync(
            Uint8Array.from([255, 1, 16, 255, 240, 0, 17, 16, 255]),
          ),
        },
      ],
      [erase([21, 20, 39, 80], RED)],
    );
    assert.equal(r.ran.code, 1, r.ran.stdout);
    assert.match(r.ran.stdout, /1 picture there could not be read/);
  });

  it('keeps a wall beside a pipe the region cuts along its length', async () => {
    const r = await ran(
      [
        opaque([
          [[40, 0, 44, 120], RED],
          [[44, 0, 46, 120], 0x000000],
        ]),
      ],
      [erase([41, 30, 60, 60], RED)],
    );
    const { at } = look(readFileSync(r.after));
    for (const y of [25, 50, 75])
      for (const x of [44, 45]) assert.equal(at(x, y), 0x000000, `${x},${y}`);
    assert.equal(at(43, 50), WHITE);
  });

  it('keeps a lighter line that runs beside the ink', async () => {
    const r = await ran(
      [
        opaque([
          [[0, 40, 120, 44], RED],
          [[0, 44, 120, 49], 0xff6464],
        ]),
      ],
      [{ ...erase(ALL, RED), within: 1 }],
    );
    const { at } = look(readFileSync(r.after));
    for (let y = 44; y < 49; y++) assert.equal(at(50, y), 0xff6464, `${y}`);
    assert.equal(at(50, 42), WHITE);
  });

  it('keeps faint grey under a soft mask beside the ink', async () => {
    const r = await ran(
      [line([WHITE, RED, 0xe0e0e0, WHITE], [0, 255, 60, 0])],
      [erase(ALL, RED)],
    );
    const { at, alpha } = look(readFileSync(r.after));
    assert.equal(at(2, 0), 0xe0e0e0);
    assert.equal(alpha[2], 60);
  });

  it('does not take ink in a hole of the clip, or past a slanted one', async () => {
    const colours = [WHITE, RED, WHITE];
    for (const first of [
      '20 120 60 60 re 39 120 22 60 re W* n',
      '20 120 m 80 120 l 20 125 l h W n',
      '20 120 60 60 re 39 120 m 39 180 l 61 180 l 61 120 l h W n',
    ]) {
      const r = await edit([line(colours)], [erase(ALL, RED)], { first });
      assert.equal(r.ran.code, 1, first);
      assert.match(r.ran.stdout, /hold no #ff0000 ink/);
    }
    // Both wound the same way: the inner one is no hole.
    await ran([line(colours)], [erase(ALL, RED)], {
      first: '20 120 60 60 re 39 120 22 60 re W n',
    });
  });

  it('follows a clip round a curve, and looks at nothing a clip hides', async () => {
    const curved = await ran(
      [opaque([[[0, 43, 120, 44], RED]])],
      [{ ...erase([30, 40, 34, 43], RED), within: 1 }],
      { first: '20 120 m 20 180 80 180 80 120 c h W n' },
    );
    assert.equal(look(readFileSync(curved.after)).at(27, 43), WHITE);
    const walled = await ran(
      [
        opaque([
          [[38, 0, 40, 120], 0x000000],
          [[40, 0, 44, 120], RED],
          [[44, 0, 46, 120], 0x000000],
        ]),
      ],
      [erase(ALL, RED)],
      { first: '40 120 40 60 re W n' },
    );
    const { at } = look(readFileSync(walled.after));
    assert.equal(at(44, 50), 0x000000);
    assert.equal(at(42, 50), WHITE);
  });

  it('does not take ink past the edge of the sheet', async () => {
    const r = await edit(
      [{ ...line([RED, WHITE, WHITE]), at: [-30, 20] }],
      [erase([-50, 0, 10, 90], RED)],
    );
    assert.equal(r.ran.code, 1, r.ran.stdout);
    assert.match(r.ran.stdout, /hold no #ff0000 ink/);
  });

  it('never closes a crossed line in the colour it clears', async () => {
    const r = await ran(
      [line([WHITE, 0xff3020, 0xff3020, 0xff2020, 0xff1020, 0xff1020, WHITE])],
      [{ ...erase(ALL, 0xff2020), within: 1 }],
    );
    const { at } = look(readFileSync(r.after));
    assert.notEqual(at(3, 0), 0xff2020);
    assert.equal(at(2, 0), 0xff3020);
    assert.equal(at(4, 0), 0xff1020);
  });

  it('says when a sheet draws too many pictures to check the areas', async () => {
    const areas = join(dir, 'far.json');
    writeFileSync(
      areas,
      JSON.stringify([{ name: 'shaft', region: [200, 100, 280, 140] }]),
    );
    const r = await edit(
      [line([WHITE, BLUE, WHITE])],
      [
        {
          op: 'add_polyline',
          points: [
            [100, 100],
            [150, 100],
          ],
          color: '#ff0000',
          width_pt: 1,
        },
      ],
      { first: '/P0 Do '.repeat(5_000) },
      ['--keep-out', areas, '--check'],
    );
    assert.equal(r.ran.code, 0, r.ran.stdout);
    assert.match(r.ran.stdout, /5000 pictures or more, and not all were read/);
  });
});

/** The file with object `num` and its references moved to generation 1. */
function laterGeneration(pdf: Buffer, num: number): Buffer {
  const text = pdf.toString('latin1');
  const at = text.indexOf(`\n${num} 0 obj`) + 1;
  const entry = `${String(at).padStart(10, '0')} 00000 n`;
  assert.ok(at > 0 && text.includes(entry));
  return Buffer.from(
    text
      .replace(entry, entry.replace('00000 n', '00001 n'))
      .replace(`\n${num} 0 obj`, `\n${num} 1 obj`)
      .replaceAll(` ${num} 0 R`, ` ${num} 1 R`),
    'latin1',
  );
}
