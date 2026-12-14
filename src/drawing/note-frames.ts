// A note has to be inside the actual closed path. Its bounding box is
// only a search window. A side label or a connected system takes priority.
import type { AsideRow } from './annotations.ts';
import { components, loop } from './chains.ts';
import { frameBudget } from './items.ts';
import {
  BAND,
  type Box,
  colorHex,
  type Label,
  type Sheet,
  type Stroke,
} from './model.ts';
import { PointGrid } from './overlays.ts';
import { type GroupedRun, labelAlong } from './sizes.ts';

type Point = { x: number; y: number };
type Edge = GroupedRun;
type Piece = {
  stroke: Stroke;
  length: number;
  scale: number;
  labelled: boolean;
  closed: boolean;
};
type Charge = (n: number) => void;

function edges(stroke: Stroke) {
  const out: Edge[] = [];
  const p = stroke.pts;
  for (let i = 2; i < p.length; i += 2) {
    const x0 = p[i - 2] as number,
      y0 = p[i - 1] as number,
      x1 = p[i] as number,
      y1 = p[i + 1] as number;
    const length = Math.hypot(x1 - x0, y1 - y0);
    if (length)
      out.push({
        x0,
        y0,
        x1,
        y1,
        length,
        parts: 1,
        drawn: [0, length],
        group: 0,
        edge: stroke.dash === BAND ? stroke.width / 2 : 0,
      });
  }
  return out;
}

function inside(x: number, y: number, path: number[]) {
  let inLoop = false;
  for (let i = 2; i < path.length; i += 2) {
    const a = path[i - 2] as number,
      b = path[i - 1] as number,
      c = path[i] as number,
      d = path[i + 1] as number;
    if (b > y !== d > y && x < a + ((c - a) * (y - b)) / (d - b))
      inLoop = !inLoop;
  }
  return inLoop;
}
function crosses(edge: Box, path: number[]) {
  const { x0, y0, x1, y1 } = edge;
  const dx = x1 - x0,
    dy = y1 - y0;
  for (let i = 2; i < path.length; i += 2) {
    const a = path[i - 2] as number,
      b = path[i - 1] as number,
      c = path[i] as number,
      d = path[i + 1] as number;
    if (
      Math.max(x0, x1) < Math.min(a, c) ||
      Math.max(a, c) < Math.min(x0, x1) ||
      Math.max(y0, y1) < Math.min(b, d) ||
      Math.max(b, d) < Math.min(y0, y1)
    )
      continue;
    const side = (x: number, y: number) => dx * (y - y0) - dy * (x - x0);
    const other = (x: number, y: number) =>
      (c - a) * (y - b) - (d - b) * (x - a);
    if (side(a, b) * side(c, d) <= 0 && other(x0, y0) * other(x1, y1) <= 0)
      return true;
  }
  return false;
}

// Count baselines, not PDF fragments or a second copy of the same text.
// A single line must cover at least half the outline along its reading axis.
function isNote(text: Label[], box: Box, minimum: number) {
  let lines = 0,
    wide = false;
  for (const vertical of [false, true]) {
    const start = vertical ? 'y0' : 'x0',
      end = vertical ? 'y1' : 'x1';
    const top = vertical ? 'x0' : 'y0',
      bottom = vertical ? 'x1' : 'y1';
    const aligned = text
      .filter((l) => l.vertical === vertical)
      .sort((a, b) => a[top] - b[top]);
    for (let i = 0; i < aligned.length; ) {
      const first = aligned[i] as Label;
      let j = i + 1;
      while (
        j < aligned.length &&
        (aligned[j] as Label)[top] < (first[top] + first[bottom]) / 2
      )
        j++;
      lines++;
      let span = 0,
        right = -Infinity;
      for (const l of aligned.slice(i, j).sort((a, b) => a[start] - b[start])) {
        span += Math.max(0, l[end] - Math.max(l[start], right));
        right = Math.max(right, l[end]);
      }
      if (2 * span >= box[end] - box[start]) wide = true;
      i = j;
    }
  }
  return lines >= minimum || (lines === 1 && wide);
}

function outline(path: number[]) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity,
    area = 0;
  for (let i = 0; i < path.length; i += 2) {
    const x = path[i] as number,
      y = path[i + 1] as number;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
    if (i) area += (path[i - 2] as number) * y - (path[i - 1] as number) * x;
  }
  return Math.abs(area) > 0.01 ? { x0, y0, x1, y1 } : null;
}

function holds(text: Label, path: number[], charge: Charge) {
  charge(path.length);
  // A concave edge can cut the text even when all four corners are inside.
  const { x0, y0, x1, y1 } = text;
  return (
    inside(x0, y0, path) &&
    !crosses({ x0, y0, x1, y1: y0 }, path) &&
    !crosses({ x0, y0, x1: x0, y1 }, path) &&
    !crosses({ x0: x1, y0, x1, y1 }, path) &&
    !crosses({ x0, y0: y1, x1, y1 }, path)
  );
}

export function noteFrames(
  sheet: Pick<Sheet, 'strokes' | 'labels'>,
  options: {
    lines: number;
    reach: number;
    enabled: boolean;
    at: (x: number, y: number) => number | null;
    selector: (s: Stroke) => string | null;
    system: (s: Stroke) => boolean;
    pipeText: (l: Label) => boolean;
    given: (s: Stroke) => boolean;
    spansView?: (box: Box) => boolean;
  },
) {
  const charge = frameBudget(
    'Too many possible note frames. Use --exclude to limit the drawing.',
  );
  type Mark = Point & { label: Label };
  const labels = new PointGrid<Mark>();
  const pipeLabels = new PointGrid<Mark>();
  let pad = options.reach;
  for (const label of sheet.labels) {
    if (label.unreliable || !label.text.trim()) continue;
    const mark = {
      label,
      x: (label.x0 + label.x1) / 2,
      y: (label.y0 + label.y1) / 2,
    };
    labels.add(mark);
    if (options.pipeText(label)) {
      pipeLabels.add(mark);
      pad = Math.max(
        pad,
        options.reach + Math.max(label.x1 - label.x0, label.y1 - label.y0) / 2,
      );
    }
  }
  const systems = new PointGrid<Point & { edge: Edge }>();
  const groups = new Map<string, Piece[]>();
  const labelled = new Set<number>();
  const marked = new Set<number>();
  const keep = new Set<Stroke>();
  const removed = new Set<Stroke>();
  const apart: AsideRow[] = [];
  for (const stroke of sheet.strokes) {
    const selector = options.selector(stroke);
    if (!selector) continue;
    const parts = edges(stroke);
    const first = parts[0];
    if (!first) continue;
    const scale = options.at(
      (first.x0 + first.x1) / 2,
      (first.y0 + first.y1) / 2,
    );
    if (!scale) continue;
    const system = options.system(stroke);
    if (system) marked.add(stroke.color);
    const piece = { stroke, length: 0, scale, labelled: false, closed: false };
    const list = groups.get(selector) ?? [];
    list.push(piece);
    groups.set(selector, list);
    for (const e of parts) {
      charge(1);
      piece.length += e.length;
      const d = pad + (e.edge ?? 0) + 6;
      if (!piece.labelled)
        for (const l of pipeLabels.inBox(
          Math.min(e.x0, e.x1) - d,
          Math.min(e.y0, e.y1) - d,
          Math.max(e.x0, e.x1) + d,
          Math.max(e.y0, e.y1) + d,
          charge,
        )) {
          charge(1);
          if (labelAlong(l.label, e, options.reach)) {
            labelled.add(stroke.color);
            piece.labelled = true;
            break;
          }
        }
      if (!system || !options.enabled) continue;
      // No point of the segment lies more than 16 pt from an indexed
      // sample. The exact test below still uses the original segment.
      const steps = Math.ceil(e.length / 32);
      charge(steps);
      for (let i = 0; i <= steps; i++)
        systems.add({
          edge: e,
          x: e.x0 + ((e.x1 - e.x0) * i) / steps,
          y: e.y0 + ((e.y1 - e.y0) * i) / steps,
        });
    }
  }
  const touches = (b: Box, path: number[]) => {
    const seen = new Set<Edge>();
    for (const { edge } of systems.inBox(
      b.x0 - 16,
      b.y0 - 16,
      b.x1 + 16,
      b.y1 + 16,
      charge,
    )) {
      charge(1);
      if (seen.has(edge)) continue;
      seen.add(edge);
      charge(path.length);
      if (inside(edge.x0, edge.y0, path) || crosses(edge, path)) return true;
    }
    return false;
  };
  for (const [selector, pieces] of groups) {
    let m = 0;
    for (const group of components(
      pieces.filter((p) => p.stroke.dash !== BAND),
    )) {
      const path = loop(group);
      if (!path) continue;
      const box = outline(path);
      if (!box) continue;
      for (const p of group) p.closed = true;
      if (!options.enabled || group.some((p) => options.given(p.stroke)))
        continue;
      const text = [];
      for (const l of labels.inBox(box.x0, box.y0, box.x1, box.y1, charge)) {
        charge(1);
        if (l.x < box.x0 || l.y < box.y0 || l.x > box.x1 || l.y > box.y1)
          continue;
        if (holds(l.label, path, charge)) text.push(l.label);
      }
      if (!text.length) continue;
      const note = isNote(text, box, options.lines);
      const protectedSide = group.some(
        (p) => p.labelled || options.system(p.stroke),
      );
      const connected = note && touches(box, path);
      // Leave large plan borders enclosing systems to the existing viewport
      // check. A small note box that happens to hold a run is not a viewport.
      if (!protectedSide && connected && options.spansView?.(box)) continue;
      if (protectedSide || connected) {
        for (const p of group) keep.add(p.stroke);
        continue;
      }
      if (!note) continue;
      for (const p of group) {
        removed.add(p.stroke);
        m += p.length / p.scale;
      }
    }
    if (m)
      apart.push({
        selector,
        kind: 'note frame',
        length_m: Math.round(m * 100) / 100,
      });
  }

  // Use the remaining original strokes, before joined dashes, rounding
  // or a width collapse can create a closed path that was never drawn.
  function proof(strokes: ReadonlySet<Stroke>, colours: ReadonlySet<string>) {
    const byColour = new Map<
      string,
      {
        colour: string;
        closed_m: number;
        drawn_m: number;
        labelled: boolean;
        system: boolean;
      }
    >();
    for (const list of groups.values())
      for (const p of list) {
        if (!strokes.has(p.stroke)) continue;
        const colour = colorHex(p.stroke.color);
        if (!colours.has(colour)) continue;
        const row = byColour.get(colour) ?? {
          colour,
          closed_m: 0,
          drawn_m: 0,
          labelled: labelled.has(p.stroke.color),
          system: marked.has(p.stroke.color),
        };
        row.drawn_m += p.length / p.scale;
        if (p.closed) row.closed_m += p.length / p.scale;
        byColour.set(colour, row);
      }
    // A system colour can never qualify. Do not present the length of
    // its other layers (including scale bars) as evidence to the contrary.
    return [...byColour.values()].map((row) =>
      row.system ? { colour: row.colour, system: true } : row,
    );
  }
  return { keep, removed, apart, proof };
}
