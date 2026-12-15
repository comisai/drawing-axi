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
import { buildRuns, distanceToRun, segmentsOf } from './runs.ts';
import { type GroupedRun, labelAlong } from './sizes.ts';

type Point = { x: number; y: number };
type Edge = GroupedRun;
type Piece = {
  stroke: Stroke;
  metres: number;
  complete: boolean;
  labelled: boolean;
  outline?: Piece[];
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
      // A multiline comment has one rectangle. Duplicate text objects
      // on this same baseline still count only once.
      let count = 1;
      for (let k = i; k < j; k++) {
        const l = aligned[k] as Label;
        count = Math.max(
          count,
          l.raw.split(/[\r\n]+/u).filter((t) => t.trim()).length,
        );
      }
      lines += count;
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

function outline(raw: number[]) {
  // Ignore zero-length edges, including a redundant close-path point.
  const path: number[] = [];
  for (let i = 0; i < raw.length; i += 2) {
    const x = raw[i] as number,
      y = raw[i + 1] as number;
    if (x !== path.at(-2) || y !== path.at(-1)) path.push(x, y);
  }
  // Returning to a vertex or doubling back along an edge can hide an
  // open branch within a closed PDF path.
  const seen = new Set<string>();
  const n = path.length - 2;
  for (let i = 0; i < n; i += 2) {
    const x = path[i] as number,
      y = path[i + 1] as number;
    const vertex = `${Math.round(x * 100)},${Math.round(y * 100)}`;
    if (seen.has(vertex)) return null;
    seen.add(vertex);
    const j = (i + n - 2) % n;
    const a = x - (path[j] as number),
      b = y - (path[j + 1] as number);
    const c = (path[i + 2] as number) - x,
      d = (path[i + 3] as number) - y;
    if (a * c + b * d < 0 && Math.abs(a * d - b * c) < 1e-6) return null;
  }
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
    gap?: number;
    enabled: boolean;
    at: (x: number, y: number) => number | null;
    selector: (s: Stroke) => string | null;
    system: (s: Stroke) => boolean;
    pipeText: (l: Label) => boolean;
    given: (s: Stroke) => boolean;
    spansView?: (box: Box) => boolean;
    sample?: (x: number, y: number) => boolean;
  },
) {
  const charge = frameBudget(
    'Too many possible note frames. Use --exclude to limit the drawing.',
  );
  type Mark = Point & { label: Label };
  const labels = new PointGrid<Mark>();
  const pipeLabels = new PointGrid<Mark>();
  let pad = options.reach;
  let anyPipeLabels = false;
  for (const label of sheet.labels) {
    if (label.unreliable || !label.text.trim()) continue;
    const mark = {
      label,
      x: (label.x0 + label.x1) / 2,
      y: (label.y0 + label.y1) / 2,
    };
    labels.add(mark);
    if (options.pipeText(label)) {
      anyPipeLabels = true;
      pipeLabels.add(mark);
      // A tall multiline comment may contain horizontal text. Protect
      // tags at the side in either plausible reading direction.
      const lines = label.raw.split(/\r\n?|\n/);
      if (lines.length > 1) {
        const h = (label.y1 - label.y0) / lines.length,
          w = (label.x1 - label.x0) / lines.length;
        for (const [i, text] of lines.entries()) {
          charge(1);
          if (!text.trim() || !options.pipeText({ ...label, text, raw: text }))
            continue;
          const x0 = label.x0 + w * i,
            y0 = label.y0 + h * i;
          pipeLabels.add({
            ...mark,
            y: y0 + h / 2,
            label: {
              ...label,
              text,
              raw: text,
              y0,
              y1: y0 + h,
              vertical: false,
            },
          });
          pipeLabels.add({
            ...mark,
            x: x0 + w / 2,
            label: {
              ...label,
              text,
              raw: text,
              x0,
              x1: x0 + w,
              vertical: true,
            },
          });
        }
      }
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
  function hasLabel(e: Edge) {
    const d = pad + (e.edge ?? 0) + 6;
    for (const l of pipeLabels.inBox(
      Math.min(e.x0, e.x1) - d,
      Math.min(e.y0, e.y1) - d,
      Math.max(e.x0, e.x1) + d,
      Math.max(e.y0, e.y1) + d,
      charge,
    )) {
      charge(1);
      if (labelAlong(l.label, e, options.reach)) return true;
    }
    return false;
  }
  for (const stroke of sheet.strokes) {
    const selector = options.selector(stroke);
    if (!selector) continue;
    const parts = edges(stroke);
    const system = options.system(stroke);
    const piece: Piece = { stroke, metres: 0, complete: true, labelled: false };
    for (const e of parts) {
      charge(1);
      // Match measurement's per-segment midpoint clipping, including
      // alternate scales. A clipped path cannot prove closure.
      const scale = options.at((e.x0 + e.x1) / 2, (e.y0 + e.y1) / 2);
      if (!scale) {
        piece.complete = false;
        continue;
      }
      if (system) marked.add(stroke.color);
      piece.metres += e.length / scale;
      if (!piece.labelled && hasLabel(e)) {
        labelled.add(stroke.color);
        piece.labelled = true;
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
    if (piece.metres > 0) {
      const list = groups.get(selector) ?? [];
      list.push(piece);
      groups.set(selector, list);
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
    // A tag centred in a gap can be too far from either individual
    // segment. Test joined runs for protection only, never for closure.
    const joined =
      anyPipeLabels && options.gap
        ? buildRuns(
            segmentsOf(pieces.filter((p) => p.complete).map((p) => p.stroke)),
            { gap: options.gap },
          ).filter(
            (run) => run.parts > 1 && hasLabel({ ...run, group: 0, edge: 0 }),
          )
        : [];
    if (joined.length) labelled.add((pieces[0] as Piece).stroke.color);
    for (const group of components(
      pieces.filter((p) => p.stroke.dash !== BAND),
    )) {
      const path = loop(group);
      if (!path) continue;
      const box = outline(path);
      if (!box) continue;
      if (group.some((p) => !p.complete)) continue;
      for (const p of group) p.outline = group;
      if (
        !options.enabled ||
        options.sample?.((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2) ||
        group.some((p) => options.given(p.stroke))
      )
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
        (p) =>
          p.labelled ||
          options.system(p.stroke) ||
          (joined.length > 0 &&
            edges(p.stroke).some((e) => {
              charge(joined.length);
              return joined.some(
                (r) =>
                  distanceToRun(e.x0, e.y0, r) < 0.5 &&
                  distanceToRun(e.x1, e.y1, r) < 0.5,
              );
            })),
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
        m += p.metres;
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
  function proof(strokes: ReadonlySet<Stroke>) {
    const complete = new Map<Piece[], boolean>();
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
        const row = byColour.get(colour) ?? {
          colour,
          closed_m: 0,
          drawn_m: 0,
          labelled: labelled.has(p.stroke.color),
          system: marked.has(p.stroke.color),
        };
        row.drawn_m += p.metres;
        if (p.outline) {
          if (!complete.has(p.outline))
            complete.set(
              p.outline,
              p.outline.every((part) => strokes.has(part.stroke)),
            );
          if (complete.get(p.outline)) row.closed_m += p.metres;
        }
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
