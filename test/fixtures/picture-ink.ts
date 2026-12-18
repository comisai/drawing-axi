// An invented sheet whose pipes are pictures, as some exports plot a whole
// system: tiles of coloured pixels with the walls and labels as lines over
// them. Nothing here comes from a real drawing.

import { buildPdf, Content, type PageSpec, type PdfOptions } from './pdf.ts';

/** A tile is this many pixels a side, and this many points on the sheet. */
export const TILE = { px: 120, pt: 60 };
export const INK_SHEET = { width: 300, height: 200 };

export const COLD = 0x00c8ff;
export const HOT = 0xff6060;
export const WASTE = 0x009020;

type Rect = [number, number, number, number];
/** A rectangle of pixels [x0, y0, x1, y1), and its colour. */
export type Mark = [Rect, number];

/** The pixels of a tile: white paper with each mark painted on it. */
export function tile(marks: readonly Mark[], paper = 0xffffff): Uint8Array {
  const { px } = TILE;
  const out = new Uint8Array(px * px * 3);
  const put = (x: number, y: number, c: number) =>
    out.set([(c >> 16) & 255, (c >> 8) & 255, c & 255], (y * px + x) * 3);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) put(x, y, paper);
  for (const [[x0, y0, x1, y1], c] of marks)
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) put(x, y, c);
  return out;
}

/** A soft mask that shows only the marks. */
export function only(marks: readonly Mark[]): Uint8Array {
  const { px } = TILE;
  const out = new Uint8Array(px * px);
  for (const [[x0, y0, x1, y1]] of marks)
    for (let y = y0; y < y1; y++) out.fill(255, y * px + x0, y * px + x1);
  return out;
}

const size = `/Width ${TILE.px} /Height ${TILE.px} /BitsPerComponent 8`;
export const RGB = `${size} /ColorSpace /DeviceRGB`;
export const GREY = `${size} /ColorSpace /DeviceGray`;

type Image = NonNullable<PageSpec['images']>[number];

/** A sheet that draws each picture with its corner at [x, y], and one wall. */
export function pictureSheet(
  pictures: ReadonlyArray<Omit<Image, 'name'> & { at: [number, number] }>,
  options: PdfOptions & {
    twice?: boolean;
    side?: number;
    /** Operators before each picture's own, such as a clip. */
    first?: string;
    /** The operators of a second page that draws the same pictures. */
    again?: string;
  } = {},
): Buffer {
  const { twice, side = TILE.pt, again, first = '', ...rest } = options;
  const content = new Content();
  pictures.forEach(({ at }, i) => {
    const down = INK_SHEET.height - at[1] - side;
    content.ops.push({
      kind: 'raw',
      text: `q ${first} ${side} 0 0 ${side} ${at[0]} ${down} cm /P${i} Do Q`,
    });
    if (twice)
      content.ops.push({
        kind: 'raw',
        text: `q 40 0 0 40 ${at[0] + 150} ${down} cm /P${i} Do Q`,
      });
  });
  content.layer('WALL').pen(0x404040, 1).line(10, 150, 290, 150).end();
  content.layer('TEXT').pen(0, 0.25).text('ROOM 4', 200, 180).end();
  return buildPdf(
    [
      {
        ...INK_SHEET,
        content,
        images: pictures.map(({ at: _, ...image }, i) => ({
          ...image,
          name: `P${i}`,
        })),
      },
      ...(again === undefined
        ? []
        : [
            {
              ...INK_SHEET,
              sameImages: true,
              content: drawn(`q 60 0 0 60 20 20 cm ${again} Q`),
            },
          ]),
    ],
    rest,
  );
}

function drawn(text: string): Content {
  const content = new Content();
  content.ops.push({ kind: 'raw', text });
  return content;
}

/**
 * A JPEG 96 by 96 pixels: white, with a band of #00c8ff down columns 40 to
 * 43 and a band of #ff6060 along rows 70 to 73.
 */
export const JPEG_TILE = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDg' +
    'wPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsY' +
    'EA0QGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGB' +
    'j/wAARCABgAGADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL' +
    '/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0f' +
    'AkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1' +
    'dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1N' +
    'XW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQF' +
    'BgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRob' +
    'HBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVm' +
    'Z2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExc' +
    'bHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD7+ooooAKK' +
    'KKACvEv2e/8AmY/+3b/2rXtteJfs9/8AMx/9u3/tWvfy/wD5FmM/7h/+lM+Lzz/koMq/7j' +
    'f+kI9tooorwD7QKKKKACiiigAooooAKKKKACvEv2e/+Zj/AO3b/wBq17bXiX7Pf/Mx/wDb' +
    't/7Vr38v/wCRZjP+4f8A6Uz4vPP+Sgyr/uN/6Qj22iiivAPtAooooAKKKKACiiigAooooA' +
    'K8S/Z7/wCZj/7dv/ate214l+z3/wAzH/27f+1a9/L/APkWYz/uH/6Uz4vPP+Sgyr/uN/6Q' +
    'j22iiivAPtAooooAKKKKACiiigAooooAK8S/Z7/5mP8A7dv/AGrXtteJfs9/8zH/ANu3/t' +
    'Wvfy//AJFmM/7h/wDpTPi88/5KDKv+43/pCPbaKKK8A+0CiiigAooooA4j/hb/AMO/+hh/' +
    '8lJ//iKP+Fv/AA7/AOhh/wDJSf8A+Io/4VB8O/8AoXv/ACbn/wDi6P8AhUHw7/6F7/ybn/' +
    '8Ai64f9s/u/ifUf8Y7/wBP/wDymH/C3/h3/wBDD/5KT/8AxFH/AAt/4d/9DD/5KT//ABFH' +
    '/CoPh3/0L3/k3P8A/F0f8Kg+Hf8A0L3/AJNz/wDxdH+2f3fxD/jHf+n/AP5TD/hb/wAO/w' +
    'DoYf8AyUn/APiK8t+DnjDw54V/tr+3tR+yfafI8r9zJJu2+Zu+4px94dfWvUv+FQfDv/oX' +
    'v/Juf/4uvLfg54P8OeKv7a/t7Tvtf2byPK/fSR7d3mbvuMM/dHX0r18H/aX1HE+z9nye5z' +
    'X5r76W6b73+R8xmv8Aqj/bGA9t9Z9r+95Ley5fhXNzX12+G3Xc9S/4W/8ADv8A6GH/AMlJ' +
    '/wD4ij/hb/w7/wChh/8AJSf/AOIo/wCFQfDv/oXv/Juf/wCLo/4VB8O/+he/8m5//i68j/' +
    'bP7v4n0/8Axjv/AE//APKYf8Lf+Hf/AEMP/kpP/wDEUf8AC3/h3/0MP/kpP/8AEUf8Kg+H' +
    'f/Qvf+Tc/wD8XR/wqD4d/wDQvf8Ak3P/APF0f7Z/d/EP+Md/6f8A/lMP+Fv/AA7/AOhh/w' +
    'DJSf8A+Io/4W/8O/8AoYf/ACUn/wDiKP8AhUHw7/6F7/ybn/8Ai6P+FQfDv/oXv/Juf/4u' +
    'j/bP7v4h/wAY7/0//wDKZ29FFFdx8uFFFFABXiX7Pf8AzMf/AG7f+1a9trxL9nv/AJmP/t' +
    '2/9q17+X/8izGf9w//AEpnxeef8lBlX/cb/wBIR7bRRRXgH2gUUUUAFFFFAH//2Q==',
  'base64',
);
