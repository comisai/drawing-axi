// A plotted stroke font has no character map. A copy needs both the
// annotation and the complete isolated paths at the two named places.
import type { Label, Stroke } from '../drawing/model.ts';
import { AxiError } from '../errors.ts';
import type { PdfDocument } from '../pdf/document.ts';
import { Name, PdfString, Ref } from '../pdf/objects.ts';
import type { Traced } from './apply.ts';
import { segKey, segmentMeetsRegion, styleKey } from './select.ts';

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
function overlaps(a: Box, b: Box): boolean {
  return a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;
}
function bounds(s: Stroke): Box {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (let i = 0; i < s.pts.length; i += 2) {
    const x = s.pts[i] as number,
      y = s.pts[i + 1] as number;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1 };
}
function inside(a: Box, b: Box) {
  return a.x0 > b.x0 && a.x1 < b.x1 && a.y0 > b.y0 && a.y1 < b.y1;
}

export function strokeLabel(
  doc: PdfDocument,
  t: Traced,
  content: Uint8Array,
  op: number,
  target: Label,
  donor: Label,
) {
  function refuse(why: string): never {
    throw new AxiError(
      'not_editable',
      `Operation ${op + 1}: ${why} Use an isolated matching stroke-font label or request a CAD replot.`,
      { op: op + 1 },
    );
  }
  const width = (l: Box) => l.x1 - l.x0;
  const height = (l: Box) => l.y1 - l.y0;
  if (
    overlaps(target, donor) ||
    target.text === donor.text ||
    Math.abs(height(target) - height(donor)) > 1 ||
    Math.abs(width(target) - width(donor)) > 1.5
  )
    refuse('Source and destination must be distinct labels of the same size.');
  function group(l: Label) {
    const ref = t.comments.get(l);
    if (
      !ref ||
      l.source !== 'shx' ||
      l.vertical ||
      l.unreliable ||
      height(l) <= 0 ||
      l.text.length > 64
    )
      return refuse('Expected a short horizontal stroke-font label.');
    const dict = doc.dict(ref);
    const type = dict?.get('Subtype');
    const contents = dict?.get('Contents');
    if (
      !dict ||
      !(type instanceof Name) ||
      type.name !== 'Square' ||
      !(contents instanceof PdfString) ||
      dict.has('AP') ||
      dict.has('RC')
    )
      return refuse('Unsupported stroke-font annotation.');
    const strokes: Stroke[] = [],
      paints: number[] = [],
      nearby: Stroke[] = [];
    t.sheet.strokes.forEach((s, i) => {
      const box = bounds(s);
      if (!overlaps(box, l)) return;
      if (!inside(box, l)) {
        nearby.push(s);
        return;
      }
      const p = t.strokePaint[i] ?? -1;
      if (
        p < 0 ||
        t.where[p] ||
        s.dash ||
        s.width <= 0 ||
        t.sheet.layers[s.layer]?.hidden
      )
        refuse('A path is hidden, dashed, filled or in a form.');
      const path = Buffer.from(content.subarray(t.start[p], t.end[p]))
        .toString('latin1')
        .trim();
      // Only replace one move followed by lines and a stroke. Never replay
      // bytes supplied by a PDF, a form, a clip or a graphics state change.
      const words = path.split(/\s+/);
      if (
        words.length !== s.pts.length * 1.5 + 1 ||
        words.pop() !== 'S' ||
        words.some((v, j) =>
          j % 3 === 2
            ? v !== (j === 2 ? 'm' : 'l')
            : !/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(v),
        )
      )
        refuse('The strokes share a path or use other drawing operators.');
      if (
        strokes.length &&
        (p !== Number(paints.at(-1)) + 1 ||
          styleKey(s) !== styleKey(strokes[0] as Stroke))
      )
        refuse('The strokes are interleaved or have different styles.');
      strokes.push(s);
      paints.push(p);
    });
    if (
      strokes.length < 2 ||
      strokes.length > 256 ||
      t.fillPaint.some((p) => paints.includes(p))
    )
      refuse('No isolated group of strokes.');
    const ink = bounds({
      ...(strokes[0] as Stroke),
      pts: strokes.flatMap((s) => s.pts),
    });
    if (height(ink) < height(l) * 0.35 || width(ink) < width(l) * 0.3)
      refuse('The ink does not span the label.');
    return { ref, dict, contents, strokes, paints, ink, nearby };
  }
  const a = group(target),
    b = group(donor);
  if (
    styleKey(a.strokes[0] as Stroke) !== styleKey(b.strokes[0] as Stroke) ||
    Math.abs(height(a.ink) - height(b.ink)) > 0.6
  )
    refuse('The labels have different stroke styles or heights.');
  let uses = 0;
  for (const page of doc.pages())
    for (const r of doc.array(page.dict.get('Annots')))
      if (r instanceof Ref && r.num === a.ref.num) uses++;
  if (uses !== 1) refuse('The annotation is shared.');
  const dx = (target.x0 + target.x1 - donor.x0 - donor.x1) / 2;
  const dy = (target.y0 + target.y1 - donor.y0 - donor.y1) / 2;
  const strokes = b.strokes.map((s) => ({
    ...s,
    pts: s.pts.map((v, i) => v + (i % 2 ? dy : dx)),
  }));
  // Different comments with the same segments are not evidence of
  // different letters, even when drawn in a different order.
  function segments(group: Stroke[]) {
    const keys = new Set<string>();
    for (const { pts } of group)
      for (let i = 2; i < pts.length; i += 2)
        keys.add(
          segKey(
            pts[i - 2] as number,
            pts[i - 1] as number,
            pts[i] as number,
            pts[i + 1] as number,
          ),
        );
    return [...keys].sort().join(';');
  }
  if (segments(a.strokes) === segments(strokes))
    refuse('Different comments have identical ink.');
  const moved = bounds({
    ...(strokes[0] as Stroke),
    pts: strokes.flatMap((s) => s.pts),
  });
  if (!inside(moved, target)) refuse('Copied strokes do not fit.');
  for (const [g, l, ink] of [
    [a, target, a.ink],
    [a, target, moved],
    [b, donor, b.ink],
  ] as const) {
    const pad = (g.strokes[0] as Stroke).width / 2;
    const area = {
      x0: ink.x0 - pad,
      x1: ink.x1 + pad,
      y0: ink.y0 - pad,
      y1: ink.y1 + pad,
    };
    if (
      !inside(area, l) ||
      g.nearby.some((s) => {
        for (let i = 2; i < s.pts.length; i += 2)
          if (
            segmentMeetsRegion(
              [
                area.x0 - s.width / 2,
                area.y0 - s.width / 2,
                area.x1 + s.width / 2,
                area.y1 + s.width / 2,
              ],
              s.pts[i - 2] as number,
              s.pts[i - 1] as number,
              s.pts[i] as number,
              s.pts[i + 1] as number,
            )
          )
            return true;
        return false;
      }) ||
      t.sheet.fills.some((x) => overlaps(x, area)) ||
      t.sheet.labels.some((x) => x !== l && overlaps(x, area))
    )
      refuse('Other content intersects the label.');
  }
  return {
    paints: a.paints,
    strokes,
    ref: a.ref.num,
    annotation: new Map(a.dict).set('Contents', b.contents),
  };
}
