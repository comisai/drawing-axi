// `edit` with `erase_ink`: one colour inside a region goes from the pictures
// the sheet draws, and every other pixel stays as it was read.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { deflateSync } from 'node:zlib';
import { readSheet } from '../../src/drawing/extract.ts';
import { alphaOf, pixelsOf } from '../../src/edit/ink.ts';
import { PdfDocument } from '../../src/pdf/document.ts';
import { Ref, Stream } from '../../src/pdf/objects.ts';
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
    for (const draw of ['/P0 Do', '/P0 % again\nDo', '/P0%a\n%b % c\n Do']) {
      const r = await edit([strip([WHITE, RED, WHITE])], [erase(ALL, RED)], {
        again: draw,
      });
      assert.equal(r.ran.code, 1, draw);
      assert.match(r.ran.stdout, /drawn in more than one place/);
    }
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
