// A riser or fixture is often marked by a tag: a short identifier with the
// pipe size written under or over it, both inside one symbol ("O8" above
// "Ø110"). Pairing the two gives a count of vertical pipes per size.
//
// A number in a circle is also how plans mark rooms, grid lines and stairs,
// and a size label of a pipe often sits just below one. So by default an id
// pairs with a size only inside the same closed tag frame, or when its own
// frame is drawn by the sheet's own office on a layer that is not an
// architect's (see `tagLayer`). `--loose` pairs any id and size stacked one
// line apart, as before.

import type { Label, Sheet } from './model.ts';
import { sizeOf } from './sizes.ts';

export interface Tag {
  id: string;
  /** The letters the identifier starts with, or # for a number alone. */
  series: string;
  size: string;
  x: number;
  y: number;
  /** The label that gave the size. */
  sizeLabel: Label;
}

const ID =
  /^(?:[A-Za-z\u05d0-\u05ea]{1,3}[-.]?\d{1,3}[A-Za-z]?|\d{1,3}[A-Za-z]?)$/;

/**
 * The tags among labels. With `frames`, from `tagFrames`, an id pairs only
 * with a size inside its own tag frame, or with one stacked beside it when
 * that frame lies on a layer of the sheet's own office (`tagLayer`). Without
 * them, any id and size stacked one line apart pair.
 */
export function findTags(
  labels: readonly Label[],
  frames?: ReadonlyMap<string, readonly Frame[]>,
): Tag[] {
  const ids: Label[] = [];
  const sizes: Array<{ label: Label; size: string }> = [];
  for (const label of labels) {
    // A broken font map spells the wrong letters. Do not name a series from it.
    if (label.unreliable) continue;
    const text = label.text.trim();
    const size = sizeOf(text);
    // A size written alone, with no slope or system prefix, belongs to a tag.
    if (size && /^\u00d8?\s*[\d./ ]+"?$/.test(text))
      sizes.push({ label, size });
    else if (ID.test(text)) ids.push(label);
  }
  const cell = 40;
  const grid = new Map<string, Label[]>();
  for (const id of ids) {
    const k = `${Math.floor((id.x0 + id.x1) / 2 / cell)},${Math.floor((id.y0 + id.y1) / 2 / cell)}`;
    const list = grid.get(k);
    if (list) list.push(id);
    else grid.set(k, [id]);
  }
  const used = new Set<Label>();
  const tags: Tag[] = [];
  for (const { label, size } of sizes) {
    const cx = (label.x0 + label.x1) / 2;
    const cy = (label.y0 + label.y1) / 2;
    const height = Math.min(label.y1 - label.y0, label.x1 - label.x0);
    let best: Label | null = null;
    let bestDistance = Infinity;
    const gx = Math.floor(cx / cell);
    const gy = Math.floor(cy / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const id of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
          if (used.has(id)) continue;
          const ix = (id.x0 + id.x1) / 2;
          const iy = (id.y0 + id.y1) / 2;
          // Stacked: one above the other, about a text line apart.
          const across = Math.abs(ix - cx);
          const down = Math.abs(iy - cy);
          if (down > height * 1.8 || across > height * 1.5) continue;
          if (down < height * 0.3) continue;
          if (frames && !framed(id, cx, cy, frames)) continue;
          const d = Math.hypot(across, down);
          if (d < bestDistance) {
            best = id;
            bestDistance = d;
          }
        }
      }
    }
    if (!best) continue;
    used.add(best);
    const id = best.text.trim();
    tags.push({
      id,
      series: /^\d/.test(id) ? '#' : (/^[^\d\-.]+/.exec(id)?.[0] ?? '#'),
      size,
      x: (best.x0 + best.x1) / 2,
      y: (best.y0 + best.y1) / 2,
      sizeLabel: label,
    });
  }
  return tags;
}

/** A closed outline round a tag: a circle, square or diamond. */
export interface Frame {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** The name of the layer it is drawn on, empty for none. */
  layer: string;
}

/**
 * Layers whose frames are an architect's marks: by the layer standards most
 * CAD offices follow (the US National CAD Standard, ISO 13567, AIA), a name
 * starting A- is architectural and I- interiors, where room, door and window
 * numbers are drawn in circles. A referenced file's layers (a bar in the
 * name) are the background others drew, an architect's plan most often.
 */
const ARCHITECT_LAYER = /^[AI][-_]/i;

/**
 * Whether a frame's layer may hold a riser tag drawn beside its size: not an
 * architect's layer and not a referenced file's. A tag whose id and size lie
 * in one frame needs no such layer: a consultant's whole plan is often a
 * referenced file of the sheet, its tags with it.
 */
export const tagLayer = (layer: string): boolean =>
  !ARCHITECT_LAYER.test(layer.trim()) && !layer.includes('|');

/**
 * Whether an id may pair with the size whose middle is at (x, y): both lie
 * in one tag frame, or the id's frame lies on a layer `tagLayer` allows.
 */
function framed(
  id: Label,
  x: number,
  y: number,
  frames: ReadonlyMap<string, readonly Frame[]>,
): boolean {
  const frame = frameRound(id, frames);
  if (!frame) return false;
  if (x >= frame.x0 && x <= frame.x1 && y >= frame.y0 && y <= frame.y1)
    return true;
  return tagLayer(frame.layer);
}

/** A tag frame is at most this many times the height of its text. */
const FRAME_TEXT_HEIGHTS = 4;
/** A tag frame is at most this large on paper, in points (15 mm). */
const FRAME_MOST = (15 * 72) / 25.4;
/** A path closes when its ends are this close, in points. */
const FRAME_CLOSED = 0.5;
/** A label lies in a frame when its box is inside it within this, in points. */
const FRAME_SLACK = 1;
const FRAME_CELL = 48;

/**
 * The closed outlines on a sheet small enough to be tag frames. A layer of a
 * referenced file, whose name holds a bar, is the background others drew:
 * its boxes are rooms and fittings, not tags, unless `xrefs` asks for them,
 * as `tags` does for an id and a size in one frame.
 */
export function tagFrames(
  sheet: Sheet,
  options: { xrefs?: boolean } = {},
): Map<string, Frame[]> {
  const grid = new Map<string, Frame[]>();
  for (const stroke of sheet.strokes) {
    const p = stroke.pts;
    const n = p.length;
    if (n < 8) continue;
    if (
      Math.hypot(
        (p[0] as number) - (p[n - 2] as number),
        (p[1] as number) - (p[n - 1] as number),
      ) > FRAME_CLOSED
    )
      continue;
    if (!options.xrefs && sheet.layers[stroke.layer]?.name.includes('|'))
      continue;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < n; i += 2) {
      const x = p[i] as number;
      const y = p[i + 1] as number;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (Math.max(x1 - x0, y1 - y0) > FRAME_MOST || x1 - x0 < 1 || y1 - y0 < 1)
      continue;
    const k = `${Math.floor((x0 + x1) / 2 / FRAME_CELL)},${Math.floor((y0 + y1) / 2 / FRAME_CELL)}`;
    const list = grid.get(k);
    const frame = {
      x0,
      y0,
      x1,
      y1,
      layer: sheet.layers[stroke.layer]?.name ?? '',
    };
    if (list) list.push(frame);
    else grid.set(k, [frame]);
  }
  return grid;
}

/**
 * The smallest tag frame round a label: a closed outline holding its whole
 * box, at most four times its text height across.
 */
export function frameRound(
  label: Label,
  frames: ReadonlyMap<string, readonly Frame[]>,
): Frame | null {
  const height = Math.min(label.x1 - label.x0, label.y1 - label.y0);
  const most = FRAME_TEXT_HEIGHTS * height;
  const gx = Math.floor((label.x0 + label.x1) / 2 / FRAME_CELL);
  const gy = Math.floor((label.y0 + label.y1) / 2 / FRAME_CELL);
  let best: Frame | null = null;
  let bestArea = Infinity;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++)
      for (const f of frames.get(`${gx + dx},${gy + dy}`) ?? []) {
        if (
          f.x0 > label.x0 + FRAME_SLACK ||
          f.y0 > label.y0 + FRAME_SLACK ||
          f.x1 < label.x1 - FRAME_SLACK ||
          f.y1 < label.y1 - FRAME_SLACK
        )
          continue;
        if (Math.max(f.x1 - f.x0, f.y1 - f.y0) > most) continue;
        const area = (f.x1 - f.x0) * (f.y1 - f.y0);
        if (area < bestArea) {
          best = f;
          bestArea = area;
        }
      }
  return best;
}

/**
 * The pipe size written inside a tag frame with a label, such as Ø110 under
 * R1 in one circle: the size label nearest it whose middle is in the frame.
 */
export function sizeInFrame(
  label: Label,
  frame: Frame,
  labels: readonly Label[],
): string | null {
  const cx = (label.x0 + label.x1) / 2;
  const cy = (label.y0 + label.y1) / 2;
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const other of labels) {
    if (other === label || other.unreliable) continue;
    const x = (other.x0 + other.x1) / 2;
    const y = (other.y0 + other.y1) / 2;
    if (x < frame.x0 || x > frame.x1 || y < frame.y0 || y > frame.y1) continue;
    const size = sizeOf(other.text);
    if (!size) continue;
    const d = Math.hypot(x - cx, y - cy);
    if (d < bestDistance) {
      best = size;
      bestDistance = d;
    }
  }
  return best;
}
