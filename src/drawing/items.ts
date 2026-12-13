// Inspect original segments before joining dashes or collapsing edge pairs.
// Every claimed long side must have its own two caps. Mere proximity between
// parallel runs never establishes an item.
import { AxiError } from '../errors.ts';
import { isFill } from './hatch.ts';
import { type Label, type Stroke, styleText } from './model.ts';
import { PointGrid } from './overlays.ts';

type Point = { x: number; y: number };
type Edge = { a: Point; b: Point; stroke: Stroke; length: number };
type Frame = {
  selector: string;
  style: string;
  inner: 'bars' | 'hatch' | 'none';
  length: number;
  width: number;
  scale: number;
  a: Point;
  b: Point;
  ink: Set<Stroke>;
};
type Geometry = {
  bar?: (Point & { lengthPt: number }) | undefined;
  scale: (p: Point) => number | null;
  min: number;
  max: number;
  aspect: number;
  gap: number;
  tolerance: number;
  selector: (s: Stroke) => string | null;
};
type Settings = Geometry & {
  reach: number;
  sample: (p: Point) => boolean;
  exclude: (p: Point) => boolean;
  given: Map<string, string>;
};
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Point, b: Point) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});
const at = (l: Label) => ({ x: (l.x0 + l.x1) / 2, y: (l.y0 + l.y1) / 2 });
const round = (v: number) => Math.round(v * 1000) / 1000;
const pt = (p: Point) => ({ x: Math.round(p.x), y: Math.round(p.y) });
function* frames(
  selector: string,
  strokes: Stroke[],
  s: Geometry,
  charge: (n: number) => void,
): Generator<Frame> {
  const edges: Edge[] = [];
  const ends = new PointGrid<Point & { edge: Edge; other: Point }>();
  for (const stroke of strokes) {
    const p = stroke.pts;
    // Avoid claiming part of a longer path, for example a connected pipe.
    if (p.length > 10) continue;
    for (let i = 2; i < p.length; i += 2) {
      const a = { x: p[i - 2] as number, y: p[i - 1] as number },
        b = { x: p[i] as number, y: p[i + 1] as number };
      const length = distance(a, b);
      if (length < 0.01) continue;
      const edge = { a, b, stroke, length };
      edges.push(edge);
      ends.add({ ...a, edge, other: b });
      ends.add({ ...b, edge, other: a });
    }
  }
  function* near(p: Point) {
    const d = s.gap + 0.01;
    for (const e of ends.inBox(p.x - d, p.y - d, p.x + d, p.y + d)) {
      charge(1);
      if (distance(p, e) <= d) yield e;
    }
  }
  const used = new Set<Edge>();
  for (const side of edges.sort((a, b) => b.length - a.length)) {
    const scale = s.scale(mid(side.a, side.b));
    if (
      !scale ||
      used.has(side) ||
      side.length < s.min * scale * s.aspect - 0.01
    )
      continue;
    const { a, b, length } = side,
      ux = (b.x - a.x) / length,
      uy = (b.y - a.y) / length;
    const along = (p: Point) => (p.x - a.x) * ux + (p.y - a.y) * uy;
    const across = (p: Point) => (p.y - a.y) * ux - (p.x - a.x) * uy;
    // Start at a corner and walk the four edges. A nearby bar cannot
    // substitute for an absent end cap farther away than the corner gap.
    search: for (const cap of near(a)) {
      if (
        cap.edge === side ||
        cap.edge.length > s.max * scale * (1 + s.tolerance) ||
        Math.abs(along(cap.other) - along(cap)) > s.gap + 0.01
      )
        continue;
      for (const far of near(cap.other)) {
        if (
          far.edge === side ||
          used.has(far.edge) ||
          Math.abs(far.edge.length - length) > 2 * s.gap + 0.02
        )
          continue;
        const c = far,
          d = far.other;
        const span = (across(c) + across(d)) / 2;
        const width = Math.abs(span);
        if (
          width < s.min * scale - 0.01 ||
          width > s.max * scale + 0.01 ||
          length + 0.01 < width * s.aspect ||
          Math.abs(across(c) - across(d)) > 0.02 + width * 0.01 ||
          Math.abs(along(c)) > 2 * s.gap + 0.02 ||
          Math.abs(along(d) - length) > 2 * s.gap + 0.02
        )
          continue;
        const fits = (e: Edge) =>
          Math.abs(e.length - width) <= width * s.tolerance + 0.01;
        if (!fits(cap.edge)) continue;
        for (const last of near(b)) {
          if (!fits(last.edge) || distance(last.other, d) > s.gap + 0.01)
            continue;
          const outline = new Set([side, far.edge, cap.edge, last.edge]);
          if (outline.size !== 4) continue;
          const ink = new Set([...outline].map((e) => e.stroke));
          if ([...ink].reduce((n, e) => n + e.pts.length / 2 - 1, 0) !== 4)
            continue;
          const inner = new Set<Edge>();
          const box = [a, b, c, d],
            xs = box.map((p) => p.x),
            ys = box.map((p) => p.y);
          const inside = (p: Point) =>
            along(p) > 0.01 &&
            along(p) < length - 0.01 &&
            across(p) / span >= -0.01 &&
            across(p) / span <= 1.01;
          for (const { edge: e } of ends.inBox(
            Math.min(...xs) - 1,
            Math.min(...ys) - 1,
            Math.max(...xs) + 1,
            Math.max(...ys) + 1,
          )) {
            charge(1);
            if (
              outline.has(e) ||
              e.stroke.pts.length !== 4 ||
              !inside(e.a) ||
              !inside(e.b)
            )
              continue;
            if (
              Math.abs(across(e.a) - across(e.b)) >= width * 0.5 &&
              e.length <= width * 2
            )
              inner.add(e);
          }
          const bars = [...inner].sort((e, f) => along(e.a) - along(f.a));
          const hatch = bars
            .slice(0, 16)
            .map((e) => ({ from: [e.a.x, e.a.y], to: [e.b.x, e.b.y] }));
          for (const bar of bars) ink.add(bar.stroke);
          used.add(side);
          used.add(far.edge);
          const start = mid(cap, cap.other),
            end = mid(last, last.other);
          yield {
            selector,
            style: styleText(side.stroke),
            inner: isFill(hatch) ? 'hatch' : bars.length ? 'bars' : 'none',
            length: distance(start, end),
            scale,
            width,
            a: start,
            b: end,
            ink,
          };
          break search;
        }
      }
    }
  }
}

type Name = { caption: string; code?: string; section?: string };
function nameOf(text: string): Name {
  const code = /^([\p{L}\p{N}]+(?:[.-][\p{L}\p{N}]+)*)\s+(?=.+)/u.exec(
    text,
  )?.[1];
  const key = code && /\d/.test(code) && /\p{L}/u.test(code) ? code : undefined;
  const words = key ? text.slice(key.length).trim() : text;
  const section =
    /\s+((?:[A-Za-z]\s*=\s*)?\d+(?:[.,]\d+)?(?:\s*mm|\s*"\s*\p{L}*)?)$/u.exec(
      words,
    )?.[1];
  return {
    caption: section ? words.slice(0, -section.length).trim() : words,
    ...(key ? { code: key } : {}),
    ...(section ? { section } : {}),
  };
}
function gap(p: Point, f: Frame) {
  const dx = f.b.x - f.a.x,
    dy = f.b.y - f.a.y;
  const u = Math.max(
    0,
    Math.min(1, ((p.x - f.a.x) * dx + (p.y - f.a.y) * dy) / f.length ** 2),
  );
  return distance(p, { x: f.a.x + u * dx, y: f.a.y + u * dy }) - f.width / 2;
}
function stacked(l: Label, r: Label) {
  if (l.vertical !== r.vertical) return false;
  const h = Math.min(l.x1 - l.x0, l.y1 - l.y0),
    k = Math.min(r.x1 - r.x0, r.y1 - r.y0);
  if (Math.max(h, k) > Math.min(h, k) * 1.5) return false;
  const cross = l.vertical ? 'x' : 'y',
    d = Math.abs(at(l)[cross] - at(r)[cross]);
  return (
    d > 0.3 * h &&
    d <= 3 * h &&
    (l.vertical
      ? Math.min(Math.abs(l.y0 - r.y0), Math.abs(l.y1 - r.y1))
      : Math.min(Math.abs(l.x0 - r.x0), Math.abs(l.x1 - r.x1))) <=
      h * 2
  );
}
function captionNear(l: Label, f: Frame, reach: number) {
  const p = at(l);
  const aligned = l.vertical
    ? Math.abs(f.a.x - f.b.x) < 1
    : Math.abs(f.a.y - f.b.y) < 1;
  if (!aligned) return false;
  const d = l.vertical ? Math.abs(p.x - f.a.x) : Math.abs(p.y - f.a.y);
  const h = Math.min(l.x1 - l.x0, l.y1 - l.y0);
  return (
    d < Math.max(h, f.width) &&
    gap(p, f) <= reach + Math.max(l.x1 - l.x0, l.y1 - l.y0) / 2
  );
}
export function findFrames(strokes: Stroke[], s: Geometry) {
  // Bound dense plots, including thousands of coincident endpoints.
  let budget = 25_000_000;
  const charge = (n: number) => {
    budget -= n;
    if (budget < 0)
      throw new AxiError(
        'too_large',
        'Too many possible framed items. Use --no-items to keep the original linework.',
      );
  };
  const by = new Map<string, Stroke[]>();
  for (const stroke of strokes) {
    const key = s.selector(stroke);
    if (!key || stroke.dash) continue;
    const list = by.get(key) ?? [];
    list.push(stroke);
    by.set(key, list);
  }
  const found: Frame[] = [];
  for (const [key, list] of by)
    for (const f of frames(key, list, s, charge)) found.push(f);
  return { found, charge };
}

export function framedItems(
  strokes: Stroke[],
  labels: readonly Label[],
  s: Settings,
) {
  const { found, charge } = findFrames(strokes, s);
  const removed = new Set<Stroke>();
  const items: Record<string, unknown>[] = [],
    unnamed: Record<string, unknown>[] = [];
  if (!found.length) return { items, unnamed, removed };
  const text = labels.filter((l) => !l.unreliable && l.text.trim());
  const candidates = text
    .map((l) => ({ l, row: nameOf(l.text.trim()) }))
    .filter((t) => t.row.code);
  charge(candidates.length ** 2);
  const catalogue = candidates.filter((t) =>
    candidates.some((r) => r !== t && stacked(t.l, r.l)),
  );
  const codes: Array<{ row: Name; points: Point[] }> = [];
  const marks = new PointGrid<Point & { points: Point[] }>();
  const byCode = new Map<string, Point[]>();
  for (const l of text) {
    const code = l.text.trim();
    if (s.sample(at(l)) || s.exclude(at(l))) continue;
    const list = byCode.get(code) ?? [];
    list.push(at(l));
    byCode.set(code, list);
  }
  for (const { row } of catalogue) {
    const points = byCode.get(row.code as string);
    if (!points) continue;
    charge(points.length);
    for (const p of points) marks.add({ ...p, points });
    codes.push({ row, points });
  }
  // Only a leader starting beside the original text can carry its code.
  // Never follow a chain of nearby strokes through the entire network.
  if (codes.length)
    for (const stroke of strokes) {
      const p = stroke.pts;
      const a = { x: p[0] as number, y: p[1] as number },
        b = { x: p.at(-2) as number, y: p.at(-1) as number };
      const d = s.reach;
      if (distance(a, b) <= d) continue;
      for (const [start, end] of [
        [a, b],
        [b, a],
      ] as const)
        for (const mark of marks.inBox(
          start.x - d,
          start.y - d,
          start.x + d,
          start.y + d,
        )) {
          charge(1);
          if (distance(mark, start) <= d) mark.points.push(end);
        }
    }
  const samples: Array<{ frame: Frame; name: Name }> = [];
  const kinds: Frame[][] = [];
  const same = (f: Frame, g: Frame) =>
    f.selector === g.selector &&
    f.style === g.style &&
    f.inner === g.inner &&
    Math.abs(g.width / g.scale - f.width / f.scale) <=
      (s.tolerance * f.width + 0.01) / f.scale;
  for (const f of found) {
    const middle = mid(f.a, f.b);
    const sample = s.sample(middle);
    charge((sample ? text.length : candidates.length) + kinds.length);
    const captions = (sample ? text : catalogue.map((t) => t.l)).filter((l) =>
      captionNear(l, f, s.reach),
    );
    if (!sample && !captions.length && s.exclude(middle)) continue;
    for (const stroke of f.ink) removed.add(stroke);
    // The paired edges used to calibrate the page can have caps too.
    if (
      s.bar &&
      Math.abs(f.length - s.bar.lengthPt) < 0.1 &&
      Math.min(distance(f.a, s.bar), distance(f.b, s.bar)) <= f.width / 2 + 0.1
    )
      continue;
    if (sample || captions.length) {
      for (const l of captions)
        samples.push({ frame: f, name: nameOf(l.text.trim()) });
      continue;
    }
    const group = kinds.find(
      (g) =>
        g[0] &&
        same(f, g[0]) &&
        round(f.width / f.scale) === round(g[0].width / g[0].scale),
    );
    if (group) group.push(f);
    else kinds.push([f]);
  }
  for (const group of kinds) {
    const f = group[0] as Frame;
    charge(
      samples.length +
        group.length * codes.reduce((n, c) => n + c.points.length, 0),
    );
    const matches = samples.filter((r) => same(f, r.frame)).map((r) => r.name);
    const near = codes
      .filter((c) =>
        group.some((g) => c.points.some((p) => gap(p, g) <= s.reach)),
      )
      .map((c) => c.row);
    const given =
      s.given.get(f.selector) ?? s.given.get(`${f.selector} ${f.style}`);
    const basis = matches.length ? 'sample' : near.length ? 'code' : 'given';
    const names = matches.length
      ? matches
      : near.length
        ? near
        : given
          ? [{ caption: given }]
          : [];
    const name = names[0];
    const places = group.map((g) => ({
      ...pt(mid(g.a, g.b)),
      start: pt(g.a),
      end: pt(g.b),
      length_m: round(g.length / g.scale),
    }));
    const row = {
      selector: f.selector,
      inner: f.inner,
      count: group.length,
      length_m: round(group.reduce((n, g) => n + g.length / g.scale, 0)),
      width_m: round(
        group.reduce((n, g) => n + g.width / g.scale, 0) / group.length,
      ),
    };
    if (name && names.every((n) => JSON.stringify(n) === JSON.stringify(name)))
      items.push({ ...name, ...row, basis, places });
    else unnamed.push({ ...row, first_at: pt(mid(f.a, f.b)) });
  }
  return { items, unnamed, removed };
}
