// Invented sheets whose notes live inside form XObjects (reused blocks): a
// form drawn once, the same form drawn twice, a form inside a form, and a
// page with no form at all. Nothing here comes from a real drawing.

/** The sheet, in points; the page has no rotation, so sheet y = 400 - PDF y. */
export const FORM_SHEET = { width: 600, height: 400 };

/** Where the form is drawn, as `cm` translations in PDF user space. */
export const PLACES = {
  first: [100, 300] as const,
  second: [100, 100] as const,
};

/** A form's note: its text, and the line drawn under it. */
export const NOTE = 'Sample note A';

/** The note's line, in the form's own space: under the text, 60 pt long. */
const NOTE_FORM =
  `BT /F1 10 Tf 0 0 Td (${NOTE}) Tj ET\n` + '0.5 w 0 -6 m 60 -6 l S\n';

/** The page's own label, outside every form. */
export const TITLE = 'Sheet title';

type Layout = 'once' | 'twice' | 'nested-twice' | 'nested-inner-twice' | 'none';

/**
 * A one-page PDF:
 * - once: form /N1 drawn once;
 * - twice: form /N1 drawn at both places;
 * - nested-twice: form /B1 draws /N1, and the page draws /B1 twice;
 * - nested-inner-twice: /B1 draws /N1 twice, and the page draws /B1 once;
 * - none: the note written in the page's own content.
 */
export function formDrawing(layout: Layout): Buffer {
  const objects = new Map<number, string | { dict: string; data: string }>();
  const at = (p: readonly [number, number]) => `1 0 0 1 ${p[0]} ${p[1]} cm`;
  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>');
  objects.set(2, '<< /Type /Pages /Kids [4 0 R] /Count 1 >>');
  objects.set(
    3,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  );
  const note = {
    dict: '/Type /XObject /Subtype /Form /BBox [-5 -10 80 15] /Resources << /Font << /F1 3 0 R >> >>',
    data: NOTE_FORM,
  };
  const title = `BT /F1 10 Tf 400 380 Td (${TITLE}) Tj ET\n`;
  let page = title;
  let xobjects = '';
  switch (layout) {
    case 'once':
      objects.set(6, note);
      xobjects = '/N1 6 0 R';
      page += `q ${at(PLACES.first)} /N1 Do Q\n`;
      break;
    case 'twice':
      objects.set(6, note);
      xobjects = '/N1 6 0 R';
      page += `q ${at(PLACES.first)} /N1 Do Q\nq ${at(PLACES.second)} /N1 Do Q\n`;
      break;
    case 'nested-twice':
      objects.set(6, note);
      objects.set(7, {
        dict: '/Type /XObject /Subtype /Form /BBox [-5 -10 80 15] /Resources << /XObject << /N1 6 0 R >> >>',
        data: 'q /N1 Do Q\n',
      });
      xobjects = '/B1 7 0 R';
      page += `q ${at(PLACES.first)} /B1 Do Q\nq ${at(PLACES.second)} /B1 Do Q\n`;
      break;
    case 'nested-inner-twice':
      objects.set(6, note);
      objects.set(7, {
        dict: '/Type /XObject /Subtype /Form /BBox [-5 -210 80 15] /Resources << /XObject << /N1 6 0 R >> >>',
        data: `q /N1 Do Q\nq 1 0 0 1 0 ${PLACES.second[1] - PLACES.first[1]} cm /N1 Do Q\n`,
      });
      xobjects = '/B1 7 0 R';
      page += `q ${at(PLACES.first)} /B1 Do Q\n`;
      break;
    case 'none':
      page += `q ${at(PLACES.first)} ${NOTE_FORM}Q\n`;
      break;
  }
  objects.set(5, { dict: '', data: page });
  objects.set(
    4,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${FORM_SHEET.width} ${FORM_SHEET.height}] /Resources << /Font << /F1 3 0 R >>${xobjects ? ` /XObject << ${xobjects} >>` : ''} >> /Contents 5 0 R >>`,
  );
  const chunks: string[] = ['%PDF-1.7\n'];
  let length = chunks[0]?.length ?? 0;
  const offsets: number[] = [];
  const size = Math.max(...objects.keys()) + 1;
  for (let n = 1; n < size; n++) {
    const o = objects.get(n);
    if (o === undefined) continue;
    offsets[n] = length;
    const text =
      typeof o === 'string'
        ? `${n} 0 obj\n${o}\nendobj\n`
        : `${n} 0 obj\n<< ${o.dict} /Length ${o.data.length} >>\nstream\n${o.data}\nendstream\nendobj\n`;
    chunks.push(text);
    length += text.length;
  }
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n < size; n++) {
    const off = offsets[n];
    xref +=
      off === undefined
        ? '0000000000 65535 f \n'
        : `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  chunks.push(
    `${xref}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`,
  );
  return Buffer.from(chunks.join(''), 'latin1');
}
