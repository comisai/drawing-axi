// `info`: what one sheet holds and whether it can be measured. `scale`: the
// scale and how it was found.

import type { CommandInput } from '../cli/table.ts';
import { MM_PER_PT } from '../drawing/model.ts';
import { nominalPtPerM, type Scale } from '../drawing/scale.ts';
import { sizeLabels } from '../drawing/sizes.ts';
import { AxiError } from '../errors.ts';
import { type Row, recordOutput } from '../output/views.ts';
import {
  areaOf,
  bandsOf,
  inkOf,
  inkText,
  knockoutLine,
  knockoutRows,
  knockoutsOf,
  openSheet,
  PICTURED,
  percent,
  round,
  STYLE_SPLIT,
  save,
  scaleOf,
  sheetSize,
  sourceDigest,
  str,
  swatchesOf,
} from './common.ts';

/** How the scale was found, in words. */
function basisText(scale: Scale): string {
  let text: string;
  if (scale.basis === 'flag' && !scale.bar)
    text =
      scale.given && scale.ptPerM !== nominalPtPerM(scale.ratio)
        ? 'points per metre given by flag'
        : 'given ratio; no scale bar found';
  else {
    const ratio = scale.given ? 'given ratio' : 'stated ratio';
    if (scale.basis === 'bar')
      text = `${ratio}, refined by the scale bar${scale.bar?.dimensionLabel ? ' and confirmed by a dimension' : ''}`;
    else if (scale.bar)
      text = `${ratio} used because the bar differs by more than 2% and has no confirming dimension`;
    else text = `${ratio}; no scale bar found`;
  }
  return scale.conflict ? `${text}; ${scale.conflict}` : text;
}

/** "1:100, 27.98 pt per m (stated ratio, refined by the scale bar)". */
export function scaleLine(scale: Scale): string {
  return `1:${scale.ratio}, ${round(scale.ptPerM, 2)} pt per m (${basisText(scale)})`;
}

/** Kept with length rows so that copying a row also copies its qualification. */
export function lengthWarning(scale: Scale | null): { scale_warning?: string } {
  if (!scale?.conflict) return {};
  return {
    scale_warning: `Verify view: 1:${scale.ratio} used, sheet also states 1:${scale.stated.find((n) => n !== scale.ratio)}.`,
  };
}

export function info(input: CommandInput): string {
  const opened = openSheet(input);
  const { sheet, doc } = opened;
  const count = { shx: 0, text: 0, note: 0 };
  for (const label of sheet.labels) count[label.source]++;
  const sizes = sizeLabels(sheet.labels);
  let scale: string;
  let ptPerM: number | null = null;
  try {
    const found = scaleOf(input.values, sheet);
    scale = scaleLine(found);
    ptPerM = found.ptPerM;
  } catch (error) {
    if (!(error instanceof AxiError) || error.code !== 'scale_unknown')
      throw error;
    scale =
      'not stated on the sheet; pass --scale 1:N to the measuring commands';
  }
  const meta = doc.dict(doc.trailer.get('Info'));
  const hidden = sheet.layers.filter((l) => l.hidden).length;
  const used = new Set(
    sheet.strokes.filter((s) => s.layer >= 0).map((s) => s.layer),
  ).size;
  const notes: string[] = [];
  // Most of the page a picture: whatever lines the file holds are what was
  // drawn over it, such as a grid, so no advice about layers or colours.
  const pictured = sheet.pictureShare >= PICTURED;
  if (!sheet.strokes.length && sheet.images)
    notes.push(
      'This page is a picture, such as a scan: it holds no lines to measure. Ask for the PDF plotted from the CAD file.',
    );
  // Real text over the pictures: no scan, but a plot that draws some of its
  // lines, often the coloured ones, as tiles of pixels.
  else if (
    pictured &&
    sheet.labels.filter((l) => l.source === 'text').length >= 20
  )
    notes.push(
      `Pictures cover ${percent(sheet.pictureShare)} of this page under real text: it is a plot, not a scan, that draws some lines, such as coloured pipes, as pixels. \`render --region <x0,y0,x1,y1> --zoom <n>\` shows them sharply. To move or delete one, \`edit\` clears its colour from the pictures in a region with erase_ink and draws the new line over them. Lines of pixels are not measured: for their lengths, ask for the DWG.`,
    );
  else if (pictured)
    notes.push(
      `Pictures cover ${percent(sheet.pictureShare)} of this page: the drawing is a picture. A pipe drawn in a picture is not a line, so it is not measured. \`render\` draws the pictures, and \`render --region <x0,y0,x1,y1> --zoom <n>\` reads part of one sharply. Ask for the PDF plotted from the CAD file, not a print of it.`,
    );
  else if (!sheet.strokes.length) notes.push('This page holds no lines.');
  // With no layers to go by, systems are told apart by colour; on a sheet in
  // greys colour will not do it, and line width and dash may.
  const ink = inkOf(sheet.strokes);
  const apart = ink.greyscale
    ? `Its ink is ${inkText(ink)}, so colour will not tell systems apart. Tell them apart by line width and dash: \`${STYLE_SPLIT}\`.`
    : 'Tell systems apart by colour: `drawing-axi layers <file.pdf> --split`.';
  if (!pictured && sheet.strokes.length && sheet.layers.length && !used)
    notes.push(`No line on this page is on a layer. ${apart}`);
  if (!pictured && sheet.strokes.length && !sheet.layers.length)
    notes.push(`The file keeps no layers. ${apart}`);
  // Pipes drawn as filled bands are read as lines along their middle.
  const bands = bandsOf(sheet.strokes);
  if (!pictured && bands.length) {
    const colors = new Set(bands.map((b) => b.color));
    const named = swatchesOf(sheet);
    const swatches = [...named.keys()].filter((c) => colors.has(c));
    const other = colors.size - swatches.length;
    notes.push(
      `${bands.length} pipe${bands.length === 1 ? ' is' : 's are'} drawn as filled bands, in ${colors.size} colour${colors.size === 1 ? '' : 's'}: each is read as a line along its middle, as wide as the band, with the style word band.${swatches.length ? ` The legend's filled swatches name ${swatches.length} of these colours; the other ${other} ${other === 1 ? 'is' : 'are'} not in the legend, and ${other === 1 ? 'is' : 'are'} pipe all the same.` : ''} List them by colour and width with \`drawing-axi layers <file.pdf> --by fill\`, and measure every colour with \`drawing-axi measure <file.pdf> --bands\`.`,
    );
  }
  // Walls drawn as a filled shape with a pale one over its inside.
  const knockouts = knockoutRows(
    sheet,
    knockoutsOf(sheet, ptPerM, areaOf(input.values)),
    ptPerM,
  );
  const knockoutNote = knockoutLine(knockouts);
  if (knockoutNote) notes.push(`${knockoutNote}.`);
  const knockoutFills = knockouts.reduce((n, r) => n + r.fills, 0);
  if (sheet.strokes.length && !sheet.labels.length)
    notes.push(
      'The file keeps no text. Sizes and names must come from looking at the sheet: `drawing-axi render`.',
    );
  if (doc.rebuilt)
    notes.push('The file was damaged; its object table was rebuilt.');
  for (const s of sheet.skipped) notes.push(`Skipped: ${s}.`);
  const record: Row = {
    file: opened.name,
    ...(input.values.full === true
      ? { source_sha256: sourceDigest(doc.buf) }
      : {}),
    page: `${sheet.page} of ${sheet.pages}`,
    sheet: sheetSize(sheet),
    made_by: [doc.text(meta?.get('Creator')), doc.text(meta?.get('Producer'))]
      .filter(Boolean)
      .join(' / '),
    scale,
    layers: `${used} with ink on this page, ${sheet.layers.length} in the file${hidden ? ` (${hidden} switched off)` : ''}`,
    geometry: `${sheet.strokes.length} strokes${bands.length ? ` (${bands.length} read from filled bands)` : ''}, ${sheet.fills.length} fills${knockoutFills ? ` (${knockoutFills} read as knock-out walls)` : ''}, ${sheet.images} images`,
    ...(sheet.strokes.length ? { ink: inkText(ink) } : {}),
    ...(sheet.images
      ? {
          pictures: `${sheet.images}, covering ${percent(sheet.pictureShare)} of the page`,
        }
      : {}),
    labels: `${count.shx} stroke-font, ${count.text} font text, ${count.note} notes`,
    size_labels: `${sizes.length} (${sizes.filter((s) => s.onRun).length} carry a slope or a system code, as a label on a pipe does)`,
    notes,
  };
  return recordOutput(
    record,
    input.values.full === true,
    'drawing-axi layers',
    [
      sheet.pages > 1
        ? `Run \`drawing-axi info <file.pdf> --page <n>\` for another of the ${sheet.pages} pages; every command takes --page`
        : 'Run `drawing-axi scale <file.pdf>` for how the scale was found',
      'Run `drawing-axi legend <file.pdf>` for which layer each legend line stands for',
      'Run `drawing-axi layers <file.pdf>` for the layers with the length drawn on each',
    ],
  );
}

export function scale(input: CommandInput): string {
  const { sheet, name } = openSheet(input);
  const found = scaleOf(input.values, sheet);
  const factor = found.ptPerM / nominalPtPerM(found.ratio);
  const record: Row = {
    file: name,
    scale: `1:${found.ratio}`,
    pt_per_m: round(found.ptPerM, 3),
    basis: basisText(found),
    scale_bar: found.bar
      ? `${found.bar.shown} in ${found.bar.cells} cells at x=${Math.round(found.bar.x)} y=${Math.round(found.bar.y)}`
      : null,
    scale_bar_length_pt: found.bar && round(found.bar.lengthPt, 3),
    scale_bar_label: found.bar?.label,
    scale_bar_pt_per_m: found.bar && round(found.bar.ptPerM, 3),
    scale_bar_difference_pct: found.bar?.differencePct,
    scale_dimension_label: found.bar?.dimensionLabel,
    plotted_at:
      Math.abs(factor - 1) > 0.002
        ? `${round(factor * 100, 1)}% of the ${found.given ? 'given' : 'stated'} scale`
        : null,
    stated: found.stated.map((r) => `1:${r}`).join(', ') || 'none',
    ...(found.conflict ? { conflict: found.conflict } : {}),
    sheet_covers: `${round(sheet.width / found.ptPerM, 1)} x ${round(sheet.height / found.ptPerM, 1)} m`,
    one_metre: `${round(found.ptPerM * MM_PER_PT, 2)} mm on paper`,
  };
  const saved = save(input.io, str(input.values, 'save'), record);
  if (saved) record.saved = saved;
  return recordOutput(record, true, 'drawing-axi scale', [
    'Run `drawing-axi measure <file.pdf> --group <name>=<layer> --group <name>=<layer>` to measure with this scale',
  ]);
}
