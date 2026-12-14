// Inspect original segments before joining dashes or collapsing edge pairs.
// Every claimed long side must have its own two caps. Mere proximity between
// parallel runs never establishes an item.
import { AxiError } from '../errors.ts';
import { isFill } from './hatch.ts';
import { isGrey, isPale, type Label, type Stroke, styleText } from './model.ts';
import { PointGrid } from './overlays.ts';

type Point = { x: number; y: number };
type Edge = { a: Point; b: Point; stroke: Stroke; length: number };
type Frame = {
  selector: string;
  side: Stroke;
  style: string;
  inner: 'bars' | 'hatch' | 'none';
  length: number;
  width: number;
  scale: number;
  a: Point;
  b: Point;
  ink: Set<Stroke>;
  bars: Edge[];
  inset?: Frame;
};
type Geometry = {
  bar?: (Point & { lengthPt: number; cells: number }) | undefined;
  scale: (p: Point) => number | null;
  min: number;
  max: number;
  aspect: number;
  gap: number;
  tolerance: number;
  selector: (s: Stroke) => string | null;
};
type Settings = Geometry & {
  nested: 'outer' | 'inner' | 'separate';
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
function pattern(bars: Edge[]): Frame['inner'] {
  const hatch = bars.slice(0, 16).map((e) => ({
    from: [e.a.x, e.a.y],
    to: [e.b.x, e.b.y],
  }));
  return isFill(hatch) ? 'hatch' : bars.length ? 'bars' : 'none';
}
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
    // The other outline can be closer than the allowed corner gap. Walk
    // exact joins first, regardless of which outline the PDF painted first.
    const loose = [];
    for (const e of ends.inBox(p.x - d, p.y - d, p.x + d, p.y + d)) {
      charge(1);
      const off = distance(p, e);
      if (off <= 0.01) yield e;
      else if (off <= d) loose.push({ e, off });
    }
    for (const { e } of loose.sort((a, b) => a.off - b.off)) yield e;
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
          used.add(side);
          used.add(far.edge);
          const start = mid(cap, cap.other),
            end = mid(last, last.other);
          yield {
            selector,
            side: side.stroke,
            style: styleText(side.stroke),
            bars,
            inner: 'none',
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

// Project both caps onto the outer frame. This also works for a reversed
// path or a diagonal piece. Allow the same point rounding as the corner walk.
function nested(outer: Frame, inner: Frame): boolean {
  if (outer.scale !== inner.scale || inner.width >= outer.width) return false;
  const ux = (outer.b.x - outer.a.x) / outer.length,
    uy = (outer.b.y - outer.a.y) / outer.length;
  const along = (p: Point) => (p.x - outer.a.x) * ux + (p.y - outer.a.y) * uy;
  const across = (p: Point) => (p.y - outer.a.y) * ux - (p.x - outer.a.x) * uy;
  const offset = across(inner.a);
  if (Math.abs(offset - across(inner.b)) > 0.02) return false;
  const a = along(inner.a),
    b = along(inner.b);
  const side = (outer.width - inner.width) / 2;
  return [
    Math.min(a, b),
    outer.length - Math.max(a, b),
    side - offset,
    side + offset,
  ].every((gap) => gap >= -0.01 && gap <= outer.width / 2 + 0.01);
}

const backgroundInk = (f: Frame) =>
  isGrey(f.side.color) || isPale(f.side.color);
const supplied = (f: Frame, s: Settings) =>
  s.given.get(f.selector) ?? s.given.get(`${f.selector} ${f.style}`);

function combineFrames(
  found: Frame[],
  s: Settings,
  charge: (n: number) => void,
) {
  // A cap drawn as its own stroke can look like a bar in another outline.
  // Assign it to that outline alone, including in separate mode.
  const outlines = new Set<Stroke>();
  for (const f of found) for (const stroke of f.ink) outlines.add(stroke);
  for (const f of found) {
    f.bars = f.bars.filter((e) => !outlines.has(e.stroke));
    for (const bar of f.bars) f.ink.add(bar.stroke);
    f.inner = pattern(f.bars);
  }
  if (s.nested === 'separate') return found;
  // An inset's centre must lie within one outer width of the centre.
  const grid = new PointGrid<Point & { frame: Frame }>();
  for (const frame of found) grid.add({ ...mid(frame.a, frame.b), frame });
  const taken = new Set<Frame>();
  for (const f of [...found].sort((a, b) => b.width - a.width)) {
    if (taken.has(f)) continue;
    const { x, y } = mid(f.a, f.b),
      d = f.width + 0.02;
    const bars = new Set(f.bars);
    for (const { frame: g } of grid.inBox(x - d, y - d, x + d, y + d)) {
      charge(1);
      if (taken.has(g) || !nested(f, g)) continue;
      taken.add(g);
      if (!f.inset || g.width < f.inset.width) f.inset = g;
      charge(g.ink.size);
      for (const stroke of g.ink) f.ink.add(stroke);
      for (const bar of g.bars) bars.add(bar);
    }
    if (f.inset) f.inner = pattern([...bars]);
  }
  return found.filter((f) => !taken.has(f));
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

// A calibrated bar may consist of individual closed cells. Require an
// exact cell length and alignment with the bar's corner and divisions.
function barCell(f: Frame, bar: NonNullable<Geometry['bar']>) {
  const step = bar.lengthPt / bar.cells;
  if (Math.abs(f.length - step) > 0.1) return false;
  for (const axis of ['x', 'y'] as const) {
    const cross = axis === 'x' ? 'y' : 'x';
    const start = Math.min(f.a[axis], f.b[axis]) - bar[axis];
    const i = Math.round(start / step);
    if (
      i >= 0 &&
      i < bar.cells &&
      Math.abs(start - i * step) < 0.1 &&
      [f.a, f.b].every(
        (p) => Math.abs(p[cross] - bar[cross] - f.width / 2) < 0.1,
      )
    )
      return true;
  }
  return false;
}
export function frameBudget(
  message = 'Too many possible framed items. Use --no-items to keep the original linework.',
) {
  // Bound dense plots, including thousands of coincident endpoints.
  let budget = 25_000_000;
  return (n: number) => {
    budget -= n;
    if (budget < 0) throw new AxiError('too_large', message);
  };
}

function findFrames(strokes: Stroke[], s: Geometry) {
  const charge = frameBudget();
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

type Skipped = {
  layer: number;
  longest: number;
  row: {
    selector: string;
    inner: Frame['inner'];
    count: number;
    length_m: number;
    width_m: number;
    first_at: Point;
    reason: string;
  };
};

function dimensions(group: Frame[]) {
  const f = group[0] as Frame;
  const length = (frames: Frame[]) =>
    round(frames.reduce((n, g) => n + g.length / g.scale, 0));
  const width = (frames: Frame[]) =>
    round(frames.reduce((n, g) => n + g.width / g.scale, 0) / frames.length);
  const insets = group.flatMap((g) => (g.inset ? [g.inset] : []));
  return {
    selector: f.selector,
    inner: f.inner,
    count: group.length,
    length_m: length(group),
    width_m: width(group),
    ...(insets.length
      ? { inner_length_m: length(insets), inner_width_m: width(insets) }
      : {}),
  };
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
  const skipped: Skipped[] = [];
  const unnamedInk = new Set<Stroke>();
  const result = { items, unnamed, skipped, removed, unnamedInk };
  if (!found.length) return result;
  const pieces = combineFrames(found, s, charge);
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
  // A single catalogue row suffices when its code is repeated separately.
  // Only stacked rows can turn an adjacent frame into a sample on their own.
  for (const { row } of candidates) {
    const points = byCode.get(row.code as string);
    if (!points) continue;
    charge(points.length);
    for (const p of points) marks.add({ ...p, points });
    codes.push({ row, points });
  }
  // Only a leader starting beside the original text can carry its code.
  // Never follow a chain of nearby strokes through the entire network.
  if (codes.length) {
    const outlines = new Set<Stroke>();
    for (const f of pieces) for (const stroke of f.ink) outlines.add(stroke);
    for (const stroke of strokes) {
      if (outlines.has(stroke)) continue;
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
  }
  const samples: Array<{ frame: Frame; name: Name }> = [];
  const kinds = new Map<string, Frame[]>();
  const same = (f: Frame, g: Frame) =>
    f.selector === g.selector &&
    f.style === g.style &&
    f.inner === g.inner &&
    Math.abs(g.width / g.scale - f.width / f.scale) <=
      (s.tolerance * f.width + 0.01) / f.scale;
  for (const f of pieces) {
    if (s.bar && barCell(f, s.bar)) {
      for (const stroke of f.ink) removed.add(stroke);
      continue;
    }
    const middle = mid(f.a, f.b);
    const sample = s.sample(middle);
    charge(sample ? text.length : catalogue.length);
    const captions = (sample ? text : catalogue.map((t) => t.l)).filter((l) =>
      captionNear(l, f, s.reach),
    );
    if (!sample && !captions.length && s.exclude(middle)) continue;
    // The paired edges used to calibrate the page can have caps too.
    if (
      s.bar &&
      Math.abs(f.length - s.bar.lengthPt) < 0.1 &&
      Math.min(distance(f.a, s.bar), distance(f.b, s.bar)) <= f.width / 2 + 0.1
    ) {
      for (const stroke of f.ink) removed.add(stroke);
      continue;
    }
    if (sample || captions.length) {
      for (const stroke of f.ink) removed.add(stroke);
      for (const l of captions)
        samples.push({ frame: f, name: nameOf(l.text.trim()) });
      continue;
    }
    const key = JSON.stringify([
      f.selector,
      f.style,
      f.inner,
      round(f.width / f.scale),
      f.inset && f.inset.selector !== f.selector
        ? [f.inset.selector, f.inset.style]
        : null,
    ]);
    const group = kinds.get(key) ?? [];
    group.push(f);
    kinds.set(key, group);
  }
  const points = codes.reduce((n, c) => n + c.points.length, 0);
  for (const group of kinds.values()) {
    const f = group[0] as Frame;
    const background = backgroundInk(f);
    // Without a layer, a general background style can cover the whole
    // building. Only a piece beside the code or its leader has a name.
    const local = background && f.side.layer < 0;
    charge(samples.length + group.length * points);
    const matches = local
      ? []
      : samples.filter((r) => same(f, r.frame)).map((r) => r.name);
    const touched = new Set<Frame>();
    const near: Name[] = [];
    for (const c of codes) {
      for (const g of group) {
        if (!c.points.some((p) => gap(p, g) <= s.reach)) continue;
        touched.add(g);
        near.push(c.row);
        if (!local) break;
      }
    }
    // Keep the outer selector through sample and code matching. The
    // inner selector can supply a fallback, never override written evidence.
    const given = supplied(f, s);
    const ambiguous = (names: Name[]) =>
      (['code', 'caption', 'section'] as const).some(
        (key) => new Set(names.map((n) => n[key]).filter(Boolean)).size > 1,
      );
    const sample = matches.find((n) => n.section) ?? matches[0];
    const catalogueName = near.find((n) => n.section) ?? near[0];
    const conflict =
      ambiguous(matches) ||
      ambiguous(near) ||
      new Set([...matches, ...near].map((n) => n.code).filter(Boolean)).size >
        1;
    // Keep the dimensions of single and double outlines distinct, but
    // settle any conflicting evidence across the entire kind first.
    const batches = new Map<string, Frame[]>();
    for (const g of group) {
      const key = JSON.stringify([
        g.inset ? round(g.inset.width / g.scale) : null,
        local && touched.has(g),
      ]);
      const batch = batches.get(key) ?? [];
      batch.push(g);
      batches.set(key, batch);
    }
    for (const batch of batches.values()) {
      const first = batch[0] as Frame;
      const code = !local || touched.has(first) ? catalogueName : undefined;
      const inset = first.inset;
      const innerGiven = inset && supplied(inset, s);
      const useInset =
        inset &&
        !sample &&
        !code &&
        !given &&
        (innerGiven || (background && !backgroundInk(inset)));
      const source = useInset ? inset : first;
      const fallback = given ?? innerGiven;
      const disputed = conflict && (!local || touched.has(first));
      const name =
        sample &&
        !sample.section &&
        sample.caption === code?.caption &&
        sample.code === code.code
          ? code
          : (sample ?? code ?? (fallback ? { caption: fallback } : undefined));
      const row = {
        ...dimensions(batch),
        selector: source.selector,
        style: source.style,
      };
      const first_at = pt(mid(first.a, first.b));
      if (disputed || (!name && backgroundInk(source))) {
        // Conflicting captions establish that these are pieces, even
        // though they cannot name them. Do not turn them into pipe or
        // an unassigned-colour question. Unmarked background ink stays.
        if (disputed)
          for (const g of batch)
            for (const stroke of g.ink) removed.add(stroke);
        skipped.push({
          layer: source.side.layer,
          longest: batch.reduce((n, g) => Math.max(n, g.length / g.scale), 0),
          row: {
            ...row,
            first_at,
            reason: disputed
              ? 'conflicting names'
              : 'no matching sample or code',
          },
        });
        continue;
      }
      for (const g of batch) for (const stroke of g.ink) removed.add(stroke);
      if (!name) {
        for (const g of batch)
          for (const stroke of g.ink) unnamedInk.add(stroke);
        unnamed.push({ ...row, first_at });
        continue;
      }
      const basis = matches.length ? 'sample' : code ? 'code' : 'given';
      const places = batch.map((g) => ({
        ...pt(mid(g.a, g.b)),
        start: pt(g.a),
        end: pt(g.b),
        length_m: round(g.length / g.scale),
        ...(g.inset
          ? {
              inner_length_m: Number(
                (g.inset.length / g.inset.scale).toFixed(6),
              ),
            }
          : {}),
      }));
      items.push({ ...name, ...row, basis, places });
    }
  }
  return result;
}
