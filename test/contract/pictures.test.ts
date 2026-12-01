// A sheet printed as pictures: `render` draws the pictures themselves, so a
// region of a scanned schematic can be read, and says how finely to draw it.
// Every picture here is made up in the test.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { deflateSync, inflateSync } from 'node:zlib';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

/** The colour of one pixel of an 8-bit RGB or RGBA PNG, as [r, g, b]. */
function pixel(png: Buffer, x: number, y: number): [number, number, number] {
  let at = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      assert.equal(data[8], 8, 'bit depth');
      channels = data[9] === 6 ? 4 : data[9] === 2 ? 3 : 0;
      assert.ok(channels, 'an RGB or RGBA picture');
    } else if (type === 'IDAT') idat.push(data);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rows: Buffer[] = [];
  for (let r = 0; r < height; r++) {
    const filter = raw[r * (stride + 1)] as number;
    const line = Buffer.from(
      raw.subarray(r * (stride + 1) + 1, (r + 1) * (stride + 1)),
    );
    const up = rows[r - 1];
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? (line[i - channels] as number) : 0;
      const b = up ? (up[i] as number) : 0;
      const c = up && i >= channels ? (up[i - channels] as number) : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = Math.floor((a + b) / 2);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = ((line[i] as number) + add) & 255;
    }
    rows.push(line);
  }
  const row = rows[y] as Buffer;
  return [
    row[x * channels] as number,
    row[x * channels + 1] as number,
    row[x * channels + 2] as number,
  ];
}

/** Pixels of one colour, `w` by `h`, as RGB bytes. */
function fill(w: number, h: number, rgb: [number, number, number]): Buffer {
  const out = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) out.set(rgb, i * 3);
  return out;
}

const RED: [number, number, number] = [255, 0, 0];
const BLUE: [number, number, number] = [0, 0, 255];

describe('render draws the pictures a page holds', () => {
  it('draws a picture the right way up, sharp at the zoom asked', async () => {
    const folder = tempDir();
    // A picture 40 by 20 pixels: its top half red, its bottom half blue.
    const pixels = Buffer.concat([fill(40, 10, RED), fill(40, 10, BLUE)]);
    const c = new Content();
    // Drawn over the box 100,100 to 300,200 of a 400 by 300 sheet.
    c.ops.push({ kind: 'raw', text: 'q 200 0 0 100 100 100 cm /Im0 Do Q' });
    c.pen(0x000000, 0.5).line(20, 20, 380, 20);
    c.text('SCALE 1:100', 20, 280, 10);
    writeFileSync(
      join(folder, 'schematic.pdf'),
      buildPdf([
        {
          width: 400,
          height: 300,
          content: c,
          images: [
            {
              name: 'Im0',
              dict: '/Width 40 /Height 20 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode',
              data: deflateSync(pixels),
            },
          ],
        },
      ]),
    );
    const ran = await runBinary(
      [
        'render',
        'schematic.pdf',
        '--region',
        '100,100,300,200',
        '--zoom',
        '2',
        '--out',
        'crop.png',
      ],
      folder,
    );
    assert.equal(ran.code, 0, ran.stdout);
    const doc = body(ran.stdout);
    assert.match(String(doc.picture), /^400 x 200 px, \d+ bytes$/);
    assert.equal(
      doc.pictures,
      '1 drawn; it holds 0.2 px per point, and this picture draws 2',
    );
    const png = readFileSync(join(folder, 'crop.png'));
    assert.deepEqual(pixel(png, 200, 40), RED);
    assert.deepEqual(pixel(png, 200, 160), BLUE);
  });

  it('keeps a JPEG picture as the file stores it', async () => {
    const folder = tempDir();
    const jpeg = Buffer.from('made-up JPEG bytes', 'latin1');
    const c = new Content();
    c.ops.push({ kind: 'raw', text: 'q 200 0 0 100 100 100 cm /Im0 Do Q' });
    writeFileSync(
      join(folder, 'photo.pdf'),
      buildPdf([
        {
          width: 400,
          height: 300,
          content: c,
          images: [
            {
              name: 'Im0',
              dict: '/Width 40 /Height 20 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',
              data: jpeg,
            },
          ],
        },
      ]),
    );
    const ran = await runBinary(
      ['render', 'photo.pdf', '--out', 'photo.svg'],
      folder,
    );
    assert.equal(ran.code, 0, ran.stdout);
    const svg = readFileSync(join(folder, 'photo.svg'), 'utf8');
    assert.ok(
      svg.includes(`href="data:image/jpeg;base64,${jpeg.toString('base64')}"`),
      svg,
    );
    assert.ok(!svg.includes('class="picture"'), 'no empty box drawn for it');
  });

  it('lists the regions that read a picture at its own detail when the whole page is coarser', async () => {
    const folder = tempDir();
    // A grey page picture of 3200 by 1600 pixels over a sheet of 1600 by 800
    // points: two pixels a point.
    const c = new Content();
    c.ops.push({ kind: 'raw', text: 'q 1600 0 0 800 0 0 cm /Im0 Do Q' });
    writeFileSync(
      join(folder, 'print.pdf'),
      buildPdf([
        {
          width: 1600,
          height: 800,
          content: c,
          images: [
            {
              name: 'Im0',
              dict: '/Width 3200 /Height 1600 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode',
              data: deflateSync(Buffer.alloc(3200 * 1600, 200)),
            },
          ],
        },
      ]),
    );
    const ran = await runBinary(
      ['render', 'print.pdf', '--out', 'page.png'],
      folder,
    );
    assert.equal(ran.code, 0, ran.stdout);
    const doc = body(ran.stdout);
    assert.equal(
      doc.pictures,
      '1 drawn; it holds 2 px per point, and this picture draws 0.98',
    );
    assert.deepEqual(
      rowsOf(doc, 'tiles').map((t) => t.region),
      [
        '0,0,533,400',
        '533,0,1067,400',
        '1067,0,1600,400',
        '0,400,533,800',
        '533,400,1067,800',
        '1067,400,1600,800',
      ],
    );
    assert.ok(
      (doc.help as string[]).some((h) => h.includes('--zoom 2')),
      ran.stdout,
    );
    // A zoom too fine for one picture says how large a region fits.
    const tooFine = await runBinary(
      ['render', 'print.pdf', '--zoom', '2', '--out', 'all.png'],
      folder,
    );
    assert.equal(tooFine.code, 2, tooFine.stdout);
    assert.match(
      String(body(tooFine.stdout).message),
      /at most 784 points on a side/,
    );
  });
});
