// A two-swatch legend. `turnedSwatchLegend` is the same drawing with only the
// page's /Rotate set to 90, so the rows read down the sheet a viewer shows.

import { buildPdf, Content, turnPage } from './pdf.ts';

const WIDTH = 640;
const HEIGHT = 420;

function swatchSheet(): Content {
  const c = new Content();
  const row = (y: number, color: number, caption: string) => {
    c.pen(color, 0.3);
    c.polyline(
      [
        [40, y],
        [100, y],
        [100, y + 14],
        [40, y + 14],
      ],
      'f',
    );
    c.text(caption, 120, y + 11, 9);
  };
  row(80, 0x3366cc, 'COLD WATER PIPE');
  row(112, 0xcc6633, 'STORM DRAIN PIPE');
  return c;
}

/** The legend as drawn, with no page rotation. */
export function flatSwatchLegend(): Buffer {
  return buildPdf([{ width: WIDTH, height: HEIGHT, content: swatchSheet() }]);
}

/** The same legend after the page key alone is set to /Rotate 90. */
export function turnedSwatchLegend(): Buffer {
  return turnPage(flatSwatchLegend(), 90);
}
