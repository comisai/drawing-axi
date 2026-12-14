import type { Stroke } from './model.ts';

const end = (p: number[], i: number) =>
  `${Math.round((p[i] as number) * 10)},${Math.round((p[i + 1] as number) * 10)}`;

// A glyph can be a path or several strokes sharing ends. Components
// also let us follow the arcs of a cloud plotted one curve at a time.
export function* components<T extends { stroke: Stroke }>(list: T[]) {
  const at = new Map<string, T[]>();
  const ends = (p: number[]) => [end(p, 0), end(p, p.length - 2)];
  for (const s of list)
    for (const k of ends(s.stroke.pts)) {
      const bucket = at.get(k);
      if (bucket) bucket.push(s);
      else at.set(k, [s]);
    }
  const seen = new Set<T>();
  for (const s of list) {
    if (seen.has(s)) continue;
    const group = [s];
    seen.add(s);
    for (const member of group)
      for (const k of ends(member.stroke.pts)) {
        for (const next of at.get(k) ?? [])
          if (!seen.has(next)) {
            seen.add(next);
            group.push(next);
          }
        at.delete(k);
      }
    yield group;
  }
}

// Join only unbranched closed chains, in either drawing direction.
export function loop<T extends { stroke: Stroke }>(
  group: T[],
): number[] | null {
  const first = group[0] as T;
  const points = [...first.stroke.pts];
  const start = end(points, 0);
  const at = new Map<string, T[]>();
  const unused = new Set(group.slice(1));
  for (const s of group.slice(1)) {
    const p = s.stroke.pts;
    for (const k of [end(p, 0), end(p, p.length - 2)]) {
      const edges = at.get(k) ?? [];
      if (edges.length === 2) return null;
      edges.push(s);
      at.set(k, edges);
    }
  }
  let tail = end(points, points.length - 2);
  while (tail !== start) {
    const next = at.get(tail)?.find((e) => unused.has(e));
    if (!next) return null;
    const p = next.stroke.pts;
    const forward = end(p, 0) === tail;
    unused.delete(next);
    for (let i = 2; i < p.length; i += 2) {
      const j = forward ? i : p.length - 2 - i;
      points.push(p[j] as number, p[j + 1] as number);
    }
    tail = end(points, points.length - 2);
  }
  return unused.size ? null : points;
}
