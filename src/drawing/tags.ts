// A riser or fixture is often marked by a tag: a short identifier with the
// pipe size written under or over it, both inside one symbol ("O8" above
// "Ø110"). Pairing the two gives a count of vertical pipes per size. The
// outline round a tag (its frame: a circle, or straight sides with some
// number of corners) often says
// what the tag is, and the legend shows the same frame beside a caption.
// A riser may also be written as one label: a code, a size and a direction
// ("P-7 Ø4\" UP/DN").
//
// A number in a circle is also how plans mark rooms, grid lines and stairs,
// and a size label of a pipe often sits just below one. So by default an id
// pairs with a size only inside the same closed tag frame, or when its own
// frame is drawn by the sheet's own office on a layer that is not an
// architect's (see `tagLayer`). `--loose` pairs any id and size stacked one
// line apart, as before.

import { components, loop } from './chains.ts';
import type { Label, Sheet, Stroke } from './model.ts';
import { pipeSize, sizeOf, sizeText } from './sizes.ts';

export interface Tag {
  id: string;
  /**
   * The letters the identifier starts with; # for a number alone, #-# for a
   * number with a sub-number, letter for a letter alone.
   */
  series: string;
  size: string;
  x: number;
  y: number;
  /** The label that gave the size. */
  sizeLabel: Label;
  /** The closed outline round the identifier and its size, when there is one. */
  frame: Frame | null;
}

const ID =
  /^(?:[A-Za-z\u05d0-\u05ea]{1,3}[-.]?\d{1,3}[A-Za-z]?|\d{1,3}[A-Za-z]?)$/;
/**
 * Identifiers that are a tag only inside a frame shared with their size: a
 * letter alone ("A"), or a number with a sub-number ("3-2"). Bare, such text
 * is as often a grid line, a view or a dimension.
 */
const FRAMED_ID = /^(?:[A-Za-z]|\d{1,3}-\d{1,2})$/;

/** A joined label must repeat the entire id and its prefix. */
export function tagIds(text: string): string[] {
  if (ID.test(text)) return [text];
  if (text.length > 200) return [];
  const ids = text.split(/\s*(?:[+,/&]|-(?=[A-Za-z\u05d0-\u05ea]))\s*|\s+/u);
  const first = ids[0] ?? '';
  return ids.length > 1 &&
    !/^\d/.test(first) &&
    ids.every((id) => ID.test(id) && seriesOf(id) === seriesOf(first))
    ? [...new Set(ids)]
    : [];
}

/** Whether a label's middle lies in a frame's box. */
export const middleIn = (
  l: Label,
  f: Pick<Frame, 'x0' | 'y0' | 'x1' | 'y1'>,
): boolean => {
  const x = (l.x0 + l.x1) / 2;
  const y = (l.y0 + l.y1) / 2;
  return x >= f.x0 && x <= f.x1 && y >= f.y0 && y <= f.y1;
};

/**
 * The tag frame an identifier and its size share: the smallest frame round
 * the identifier (see frameRound), when the size's middle lies in it too.
 * Null when they share none.
 */
export function frameShared(
  id: Label,
  size: Label,
  frames: ReadonlyMap<string, readonly Frame[]>,
): Frame | null {
  const f = frameRound(id, frames);
  return f && middleIn(size, f) ? f : null;
}

/** The series an identifier belongs to. */
export function seriesOf(id: string): string {
  if (/^\d{1,3}-\d{1,2}$/.test(id)) return '#-#';
  if (/^[A-Za-z]$/.test(id)) return 'letter';
  return /^\d/.test(id) ? '#' : (/^[^\d\-.]+/.exec(id)?.[0] ?? '#');
}

/**
 * The tags among labels. Given the sheet's tag frames, an id pairs only
 * with a size inside its own tag frame, or with one stacked beside it when
 * that frame lies on a layer of the sheet's own office (`tagLayer`); with
 * `loose`, or no frames, any id and size stacked one line apart pair. Given
 * frames, a letter alone or a number with a sub-number is an identifier too,
 * when it shares a frame with its size; and each tag carries its frame.
 */
export function findTags(
  labels: readonly Label[],
  frames?: ReadonlyMap<string, readonly Frame[]>,
  options: { loose?: boolean; selected?: ReadonlySet<Label> | undefined } = {},
): Tag[] {
  const ids: Label[] = [];
  const framedOnly = new Set<Label>();
  const sizes: Array<{ label: Label; size: string }> = [];
  for (const label of labels) {
    // A broken font map spells the wrong letters. Do not name a series from it.
    if (label.unreliable) continue;
    const text = label.text.trim();
    const size = sizeOf(text);
    // A size written alone, with no slope or system prefix, belongs to a tag.
    // Its signs and fractions are read as sizeOf reads them: ⌀110, 1-1/4".
    // A metric size under 12 mm is a piece of a broken label, as measure
    // reads it, and pairs with no tag.
    if (size && pipeSize(size) && /^\u00d8?\s*[\d./ ]+"?$/.test(sizeText(text)))
      sizes.push({ label, size });
    else if (options.selected && !options.selected.has(label)) continue;
    else if (tagIds(text).length) ids.push(label);
    else if (frames && FRAMED_ID.test(text)) {
      ids.push(label);
      framedOnly.add(label);
    }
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
          if (framedOnly.has(id) && !(frames && frameShared(id, label, frames)))
            continue;
          const ix = (id.x0 + id.x1) / 2;
          const iy = (id.y0 + id.y1) / 2;
          // Stacked: one above the other, about a text line apart.
          const turned =
            id.vertical &&
            label.vertical &&
            frames &&
            frameShared(id, label, frames);
          const across = Math.abs(turned ? iy - cy : ix - cx);
          const down = Math.abs(turned ? ix - cx : iy - cy);
          if (down > height * 1.8 || across > height * 1.5) continue;
          if (down < height * 0.3) continue;
          if (frames && !options.loose && !framed(id, cx, cy, frames)) continue;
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
      series: seriesOf(id),
      size,
      x: (best.x0 + best.x1) / 2,
      y: (best.y0 + best.y1) / 2,
      sizeLabel: label,
      frame: frames ? frameShared(best, label, frames) : null,
    });
  }
  return tags;
}

/**
 * The outline of a frame, as plain geometry with no meaning built in:
 * "circle"; "N corners" for a closed outline of straight sides, with
 * "turned D°" when no side is square to the sheet (a square stood on its
 * corner is "4 corners, turned 45°"); or "other outline" for a curve that is
 * no circle. What a frame means comes from the sheet's own legend.
 */
export type FrameShape = string;

/** A closed outline round a tag. */
export interface Frame {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  shape: FrameShape;
  /** The name of the layer it is drawn on, empty for none. */
  layer: string;
}

/** The shape of a closed curve that is no circle and has no corners. */
export const OTHER_OUTLINE = 'other outline';

/** A circle has at least this many points round it, all this close to one radius. */
const CIRCLE_POINTS = 12;
const CIRCLE_SPREAD = 0.08;
/** A corner turns at least this far, in radians (30 degrees). */
const CORNER_TURN = Math.PI / 6;
/** A side this close to the sheet's axes, in radians (10 degrees), is square to the sheet. */
const EDGE_SLACK = Math.PI / 18;
/** Outlines with more corners than this are not told apart by them. */
const MOST_CORNERS = 12;
/** A turn is given to this many degrees. */
const TURN_STEP = 5;

/** The shape of a closed outline given as x0, y0, x1, y1, ... */
export function frameShape(pts: readonly number[]): FrameShape {
  const v: Array<[number, number]> = [];
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const x = pts[i] as number;
    const y = pts[i + 1] as number;
    const last = v[v.length - 1];
    if (last && Math.hypot(last[0] - x, last[1] - y) < 0.01) continue;
    v.push([x, y]);
  }
  const first = v[0];
  const end = v[v.length - 1];
  if (
    first &&
    end &&
    v.length > 1 &&
    Math.hypot(first[0] - end[0], first[1] - end[1]) <= FRAME_CLOSED
  )
    v.pop();
  if (v.length < 3) return OTHER_OUTLINE;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of v) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w > 0 && h > 0)) return OTHER_OUTLINE;
  if (v.length >= CIRCLE_POINTS && Math.min(w, h) / Math.max(w, h) >= 0.85) {
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const radii = v.map(([x, y]) => Math.hypot(x - cx, y - cy));
    const mean = radii.reduce((a, r) => a + r, 0) / radii.length;
    if (radii.every((r) => Math.abs(r - mean) <= CIRCLE_SPREAD * mean))
      return 'circle';
  }
  // The corners: points where the outline turns. Between them it runs
  // straight, or it is a curve.
  const n = v.length;
  const corners: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const a = v[(i + n - 1) % n] as [number, number];
    const b = v[i] as [number, number];
    const c = v[(i + 1) % n] as [number, number];
    const turn = Math.abs(
      Math.atan2(
        (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]),
        (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]),
      ),
    );
    if (turn >= CORNER_TURN) corners.push(b);
  }
  const k = corners.length;
  if (k < 3 || k > MOST_CORNERS) return OTHER_OUTLINE;
  // Straight sides: every point between two corners lies on the line
  // joining them, within a twentieth of the outline's size.
  const slack = Math.max(w, h) / 20;
  const at = corners.map((c) => v.indexOf(c));
  for (let j = 0; j < k; j++) {
    const p = corners[j] as [number, number];
    const q = corners[(j + 1) % k] as [number, number];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (!(len > 0)) return OTHER_OUTLINE;
    for (
      let i = ((at[j] as number) + 1) % n;
      i !== at[(j + 1) % k];
      i = (i + 1) % n
    ) {
      const [x, y] = v[i] as [number, number];
      const off =
        Math.abs((q[0] - p[0]) * (p[1] - y) - (p[0] - x) * (q[1] - p[1])) / len;
      if (off > slack) return OTHER_OUTLINE;
    }
  }
  // The turn: the angle of the side nearest the sheet's horizontal, folded
  // into 0 to 90 degrees.
  let turn = Math.PI / 2;
  for (let j = 0; j < k; j++) {
    const p = corners[j] as [number, number];
    const q = corners[(j + 1) % k] as [number, number];
    const angle = Math.atan2(q[1] - p[1], q[0] - p[0]);
    const folded = ((angle % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
    const off = Math.min(folded, Math.PI / 2 - folded);
    if (off <= EDGE_SLACK) return `${k} corners`;
    turn = Math.min(turn, folded);
  }
  const degrees = Math.round((turn * 180) / Math.PI / TURN_STEP) * TURN_STEP;
  return `${k} corners, turned ${degrees}\u00b0`;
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

/** A side of a box drawn as separate lines is square to the sheet within this, in points. */
const SIDE_SQUARE = 0.2;
/** Corners of a box drawn as separate lines meet within this, in points. */
const SIDE_CORNER = 0.5;

/**
 * Boxes drawn as four separate lines, as many exports explode a rectangle:
 * a side along x, two sides along y from its ends, as long as each other,
 * and a side along x joining their far ends. Each as [x0, y0, x1, y1, layer].
 */
function boxesOfLines(
  sheet: Sheet,
  xrefs: boolean,
): Array<[number, number, number, number, number]> {
  const across: Array<[number, number, number, number]> = [];
  const down = new Map<string, Array<[number, number, number]>>();
  const at = (x: number, y: number) =>
    `${Math.round(x / SIDE_CORNER)},${Math.round(y / SIDE_CORNER)}`;
  const flat = new Set<string>();
  for (const stroke of sheet.strokes) {
    const p = stroke.pts;
    if (p.length !== 4) continue;
    if (!xrefs && sheet.layers[stroke.layer]?.name.includes('|')) continue;
    let [ax, ay, bx, by] = p as unknown as [number, number, number, number];
    const w = Math.abs(bx - ax);
    const h = Math.abs(by - ay);
    if (h <= SIDE_SQUARE && w >= 1 && w <= FRAME_MOST) {
      if (bx < ax) [ax, bx] = [bx, ax];
      across.push([ax, (ay + by) / 2, bx, stroke.layer]);
      flat.add(`${at(ax, ay)}:${at(bx, ay)}`);
    } else if (w <= SIDE_SQUARE && h >= 1 && h <= FRAME_MOST) {
      if (by < ay) [ay, by] = [by, ay];
      const x = (ax + bx) / 2;
      for (const k of [at(x, ay), at(x, by)]) {
        const list = down.get(k);
        if (list) list.push([x, ay, by]);
        else down.set(k, [[x, ay, by]]);
      }
    }
  }
  const out: Array<[number, number, number, number, number]> = [];
  for (const [x0, y, x1, layer] of across) {
    // The sides down from this side's ends: it is the box's top.
    const left = (down.get(at(x0, y)) ?? []).filter(
      ([x, ya]) =>
        Math.abs(x - x0) <= SIDE_CORNER && Math.abs(ya - y) <= SIDE_CORNER,
    );
    const right = (down.get(at(x1, y)) ?? []).filter(
      ([x, ya]) =>
        Math.abs(x - x1) <= SIDE_CORNER && Math.abs(ya - y) <= SIDE_CORNER,
    );
    for (const [, , yl] of left)
      for (const [, , yr] of right) {
        if (Math.abs(yl - yr) > SIDE_CORNER) continue;
        const y1 = (yl + yr) / 2;
        if (!flat.has(`${at(x0, y1)}:${at(x1, y1)}`)) continue;
        out.push([x0, y, x1, y1, layer]);
      }
  }
  return out;
}

// A circle may be stroked one arc at a time. Only combine open
// curves on one layer in one colour when they close to a circle.
function* framePaths(sheet: Sheet) {
  const open = new Map<string, { stroke: Stroke }[]>();
  for (const stroke of sheet.strokes) {
    const p = stroke.pts;
    if (p.length < 6) continue;
    if (
      Math.hypot(
        (p[0] as number) - (p.at(-2) as number),
        (p[1] as number) - (p.at(-1) as number),
      ) <= FRAME_CLOSED
    ) {
      yield stroke;
      continue;
    }
    const key = `${stroke.layer}|${stroke.color}`;
    const parts = open.get(key) ?? [];
    parts.push({ stroke });
    open.set(key, parts);
  }
  for (const list of open.values())
    for (const group of components(list)) {
      const pts = loop(group);
      if (pts && group[0] && frameShape(pts) === 'circle')
        yield { ...group[0].stroke, pts };
    }
}

/**
 * The closed outlines on a sheet small enough to be tag frames: a closed
 * path, or a box drawn as four separate lines. A layer of a referenced file,
 * whose name holds a bar, is the background others drew: its boxes are rooms
 * and fittings, not tags, unless `xrefs` asks for them, as `tags` does for an
 * id and a size in one frame.
 */
export function tagFrames(
  sheet: Sheet,
  options: { xrefs?: boolean } = {},
): Map<string, Frame[]> {
  const grid = new Map<string, Frame[]>();
  for (const stroke of framePaths(sheet)) {
    const p = stroke.pts;
    const n = p.length;
    if (n < 8) continue;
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
      shape: frameShape(p),
      layer: sheet.layers[stroke.layer]?.name ?? '',
    };
    if (list) list.push(frame);
    else grid.set(k, [frame]);
  }
  for (const [x0, y0, x1, y1, layer] of boxesOfLines(sheet, !!options.xrefs)) {
    const k = `${Math.floor((x0 + x1) / 2 / FRAME_CELL)},${Math.floor((y0 + y1) / 2 / FRAME_CELL)}`;
    const frame = {
      x0,
      y0,
      x1,
      y1,
      shape: '4 corners',
      layer: sheet.layers[layer]?.name ?? '',
    };
    const list = grid.get(k);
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

/** A frame drawn empty beside a caption: the legend's sample of a kind of tag. */
export interface FrameSample {
  shape: FrameShape;
  caption: string;
  /** The sample's width and height, in points. */
  w: number;
  h: number;
  x: number;
  y: number;
  /** How many samples stand in its legend column, itself included. */
  column: number;
}

/** A legend sample is at most this many times the largest tag frame. */
const SAMPLE_MOST = 2;
/** A caption starts within this many sample widths of its sample. */
const CAPTION_REACH = 8;
/** A legend sample's short side is at least this share of its long side. */
const SAMPLE_ASPECT = 0.3;
/** Legend samples stand one under another at most this many sample heights apart. */
const COLUMN_STEP = 4;
/** Samples of one legend column are within this factor of each other in size. */
const COLUMN_SIZES = 2;

/**
 * The legend's frame samples: closed outlines, a circle or straight sides,
 * holding no word or number, each with a caption written on its row beside
 * it. A caption is a label with letters in it, not a size or a tag
 * identifier. Over the whole sheet, a sample counts only in a column of
 * them: two or more one under another, captions on the same side, as a
 * legend draws them. Inside a box given round the legend, every one counts.
 */
export function frameSamples(
  sheet: Sheet,
  labels: readonly Label[],
  legendBox: readonly [number, number, number, number] | null = null,
): FrameSample[] {
  const most = FRAME_MOST * SAMPLE_MOST;
  const content = labels.filter((l) => /[\p{L}\p{N}]/u.test(l.text));
  const words = content.filter((l) => {
    const t = l.text.trim();
    return (
      !l.unreliable &&
      (t.match(/\p{L}/gu)?.length ?? 0) >= 3 &&
      !sizeOf(t) &&
      !ID.test(t)
    );
  });
  const inLegend = (x: number, y: number): boolean =>
    !legendBox ||
    (x >= legendBox[0] &&
      x <= legendBox[2] &&
      y >= legendBox[1] &&
      y <= legendBox[3]);
  // A caption cannot jump across a panel border, even if a note on
  // the far side is closer than the label in the sample's own panel.
  const rules: [number, number, number][] = [];
  for (const { pts } of sheet.strokes) {
    for (let i = 2; i < pts.length; i += 2) {
      const x = pts[i] as number,
        a = pts[i - 1] as number,
        b = pts[i + 1] as number;
      if (Math.abs(x - (pts[i - 2] as number)) < 0.1 && Math.abs(a - b) > 12)
        rules.push([x, Math.min(a, b), Math.max(a, b)]);
    }
  }
  const found: Array<Omit<FrameSample, 'column'> & { side: number }> = [];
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
    const w = x1 - x0;
    const h = y1 - y0;
    if (Math.max(w, h) > most || w < 1 || h < 1) continue;
    // A sample is about as wide as tall: a sliver is a rule or a box edge.
    if (Math.min(w, h) < SAMPLE_ASPECT * Math.max(w, h)) continue;
    if (!inLegend(x0, y0) || !inLegend(x1, y1)) continue;
    const shape = frameShape(p);
    if (shape === OTHER_OUTLINE) continue;
    const f = { x0, y0, x1, y1, shape };
    if (content.some((l) => middleIn(l, f))) continue;
    const cy = (y0 + y1) / 2;
    let caption: Label | null = null;
    let gap = Infinity;
    let side = 0;
    for (const l of words) {
      const ly = (l.y0 + l.y1) / 2;
      if (Math.abs(ly - cy) > h / 2) continue;
      const right = l.x0 >= x1;
      const d = right ? l.x0 - x1 : l.x1 <= x0 ? x0 - l.x1 : -1;
      if (d < 0 || d > CAPTION_REACH * w) continue;
      if (d < gap) {
        if (!inLegend(l.x0, l.y0) || !inLegend(l.x1, l.y1)) continue;
        if (
          rules.some(
            ([x, a, b]) =>
              a <= y0 &&
              b >= y1 &&
              (right ? x > x1 && x < l.x0 : x < x0 && x > l.x1),
          )
        )
          continue;
        caption = l;
        gap = d;
        side = right ? 1 : -1;
      }
    }
    if (!caption) continue;
    found.push({
      shape,
      caption: caption.text.trim(),
      w,
      h,
      x: (x0 + x1) / 2,
      y: cy,
      side,
    });
  }
  // One sample drawn twice is one.
  const once = found.filter(
    (s, i) =>
      !found
        .slice(0, i)
        .some(
          (o) =>
            o.shape === s.shape &&
            o.caption === s.caption &&
            Math.hypot(o.x - s.x, o.y - s.y) <= FRAME_CLOSED * 4,
        ),
  );
  type Found = (typeof once)[number];
  const near = (s: Found, o: Found) =>
    o !== s &&
    o.side === s.side &&
    o.caption !== s.caption &&
    Math.max(o.w, o.h, s.w, s.h) <=
      COLUMN_SIZES * Math.min(Math.max(o.w, o.h), Math.max(s.w, s.h)) &&
    Math.abs(o.x - s.x) <= Math.max(o.w, s.w) / 2 &&
    Math.abs(o.y - s.y) <= COLUMN_STEP * Math.max(o.h, s.h);
  // The columns: samples linked one under another.
  const column = once.map((_, i) => i);
  const root = (i: number): number => {
    while (column[i] !== i) i = column[i] as number;
    return i;
  };
  for (let i = 0; i < once.length; i++)
    for (let j = i + 1; j < once.length; j++)
      if (near(once[i] as Found, once[j] as Found)) column[root(j)] = root(i);
  const sizes = new Map<number, number>();
  for (let i = 0; i < once.length; i++)
    sizes.set(root(i), (sizes.get(root(i)) ?? 0) + 1);
  return once
    .map(({ side: _, ...s }, i) => ({
      ...s,
      column: legendBox ? once.length : (sizes.get(root(i)) ?? 1),
    }))
    .filter((s) => legendBox || s.column >= 2);
}

/** A legend sample matches a tag frame of its shape from this share of its size to this many times it. */
const SAMPLE_SMALLEST = 0.5;
const SAMPLE_LARGEST = 3;
/** Samples this much further from the frame's size than the nearest, on a log scale (about 20%), are as near. */
const SAMPLE_NEAREST = 0.2;

/** The legend samples of a frame's shape and about its size. */
export function samplesOf(
  frame: { shape: FrameShape; x0: number; y0: number; x1: number; y1: number },
  samples: readonly FrameSample[],
): FrameSample[] {
  const size = Math.max(frame.x1 - frame.x0, frame.y1 - frame.y0);
  const fit = samples.filter((s) => {
    if (s.shape !== frame.shape) return false;
    const ratio = Math.max(s.w, s.h) / size;
    return ratio >= SAMPLE_SMALLEST && ratio <= SAMPLE_LARGEST;
  });
  // Samples in several columns: those of the longest column, the legend;
  // of columns as long, the samples nearest the frame's size.
  const longest = Math.max(0, ...fit.map((s) => s.column));
  const off = (s: FrameSample) => Math.abs(Math.log(Math.max(s.w, s.h) / size));
  const inLongest = fit.filter((s) => s.column === longest);
  const best = Math.min(...inLongest.map(off));
  return inLongest.filter((s) => off(s) <= best + SAMPLE_NEAREST);
}

/** The words that mark a label as a riser going up or down, by default. */
export const RISER_WORDS = ['UP', 'DN', 'DOWN'];

/** A riser written as one label: a code, a pipe size and a direction. */
export interface Riser {
  /** The text before the size, such as P-7. */
  series: string;
  size: string;
  /** The direction as written, such as UP/DN. */
  direction: string;
  text: string;
  x: number;
  y: number;
}

/**
 * Where a label writes its size: Ø110, 4", 1 1/2" or DN100, else 110Ø as
 * right-to-left text stores it. The forward forms come first, so "P-7Ø4\""
 * is P-7 at Ø4\", not SP at 2Ø.
 */
const SIZE_TOKENS = [
  /\u00d8\s*\d+(?:[.,]\d+)?(?:\s*\d\/\d)?\s*"?/,
  /\d+(?:\s+\d\/\d|\/\d+)?\s*"/,
  /\bDN\s*\d+/i,
  /\d+(?:[.,]\d+)?\s*\u00d8/,
];
const sizeToken = (text: string): RegExpExecArray | null => {
  for (const re of SIZE_TOKENS) {
    const m = re.exec(text);
    if (m) return m;
  }
  return null;
};

/** Spaces, dashes, underscores, colons and commas at either end left out. */
const trimSeparators = (t: string): string =>
  t.replace(/^[\s\-\u2010-\u2015_:,]+|[\s\-\u2010-\u2015_:,]+$/gu, '');

/** A number beside a diameter mark or an inch mark. */
const SIZE_PIECE = /\d\s*[\u00d8"]|\u00d8\s*\d/;

/** A label this close to another of the same text, in points (1 mm), is one drawn twice. */
const SAME_RISER = 72 / 25.4;

/**
 * Risers written as one label: a pipe size and a direction word ("UP", "DN"
 * or both), with the series written before the size. One drawn twice at a
 * place is one.
 */
export function findRisers(
  labels: readonly Label[],
  words: readonly string[] = RISER_WORDS,
  unclear: Label[] = [],
): Riser[] {
  if (!words.length) return [];
  // A word stands alone when no letter of its own script, nor a digit, is
  // glued to it: UP glued to a Hebrew word is still UP.
  const one = words
    .map((w) => {
      const edge = /^[\x20-\x7e]+$/.test(w) ? '[A-Za-z0-9]' : '[\\p{L}\\p{N}]';
      const e = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return `(?<!${edge})${e}(?!${edge})`;
    })
    .join('|');
  const dir = new RegExp(`(?:${one})(?:\\s*/\\s*(?:${one}))?`, 'iu');
  const out: Riser[] = [];
  for (const l of labels) {
    if (l.unreliable) continue;
    const text = l.text.trim();
    const size = sizeOf(text);
    if (!size) continue;
    // The direction is a word outside the size, so the DN of a size such
    // as DN 50 is no direction. The series is what is written before the
    // size, or after it when the size comes first, less the direction and
    // the separators.
    const token = sizeToken(text);
    if (!token) continue;
    const head = text.slice(0, token.index);
    const tail = text.slice(token.index + token[0].length);
    const d = dir.exec(head) ?? dir.exec(tail);
    if (!d) continue;
    // A second size piece, such as 1/2" 1\u00d8 where right-to-left
    // reordering split \u00d81 1/2", leaves the size unclear: never guess it.
    if (SIZE_PIECE.test(head) || SIZE_PIECE.test(tail)) {
      unclear.push(l);
      continue;
    }
    const before = trimSeparators(head.replace(dir, ' '));
    const after = trimSeparators(tail.replace(dir, ' '));
    const series = before || after;
    if (!series) continue;
    const x = (l.x0 + l.x1) / 2;
    const y = (l.y0 + l.y1) / 2;
    if (
      out.some(
        (r) => r.text === text && Math.hypot(r.x - x, r.y - y) <= SAME_RISER,
      )
    )
      continue;
    out.push({
      series,
      size,
      direction: d[0].replace(/\s+/g, '').toUpperCase(),
      text,
      x,
      y,
    });
  }
  return out;
}

/** A series of tags on a sheet, and whether the legend writes it. */
export interface TagSeries {
  /**
   * The letters its identifiers start with, or a kind with no letters of
   * its own: # for numbers, #-# for numbers with a sub-number, letter for a
   * letter alone (see seriesOf).
   */
  series: string;
  /** What an answer names it by: the letters, or a kind's first identifier. */
  code: string;
  count: number;
  /** Its identifiers, in number order, each once. */
  ids: string[];
  sizes: string[];
  /** Whether a legend label writes it; null when no legend was read. */
  legend: boolean | null;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Series with no letters of their own, named by their first identifier. */
export const SERIES_KINDS: ReadonlySet<string> = new Set([
  '#',
  '#-#',
  'letter',
]);

/**
 * The tag series found on a sheet, each with whether a label of its legend
 * writes it: the series' letters as a word or before a number (R, R1,
 * R-1), or for a kind with no letters, an identifier of that kind alone,
 * as a sample tag.
 * With no legend labels given, `legend` is null: unknown, not missing.
 */
export function tagSeriesOf(
  tags: readonly import('./numbered.ts').PointTag[],
  legendLabels: readonly Label[] | null,
): TagSeries[] {
  const bySeries = new Map<string, import('./numbered.ts').PointTag[]>();
  for (const t of tags) {
    const list = bySeries.get(t.series) ?? [];
    list.push(t);
    bySeries.set(t.series, list);
  }
  const texts = legendLabels?.map((l) => l.text.trim()) ?? null;
  const written = (series: string): boolean | null => {
    if (!texts) return null;
    if (SERIES_KINDS.has(series))
      return texts.some(
        (t) =>
          /^(?:\d{1,3}[A-Za-z]?|\d{1,3}-\d{1,2}|[A-Za-z])$/.test(t) &&
          seriesOf(t) === series,
      );
    const word = new RegExp(
      `(?<![\\p{L}\\d])${escapeRe(series)}(?:[-.]?\\d|(?![\\p{L}\\d]))`,
      'u',
    );
    return texts.some((t) => word.test(t));
  };
  return [...bySeries]
    .map(([series, list]) => {
      const ids = [...new Set(list.map((t) => t.id))].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      );
      return {
        series,
        code: SERIES_KINDS.has(series) ? (ids[0] as string) : series,
        count: list.length,
        ids,
        sizes: [...new Set(list.flatMap((t) => (t.size ? [t.size] : [])))],
        legend: written(series),
      };
    })
    .sort((a, b) => b.count - a.count || a.series.localeCompare(b.series));
}
