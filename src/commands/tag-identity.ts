import type { Values } from '../cli/table.ts';
import { JoinedIds, numberKey, sequence } from '../drawing/numbered.ts';
import { seriesOf, tagIds } from '../drawing/tags.ts';
import { usage } from '../errors.ts';
import { str } from './common.ts';

interface Place {
  file: string;
  page: number;
  x: number;
  y: number;
}
interface Seen {
  id: string;
  places: Place[];
  copies: Array<{ general: string; x: number; y: number }>;
  perSheet: Map<string, number>;
}
interface Group {
  floor: string;
  name: string;
  ids: Map<string, Seen>;
  joined: JoinedIds;
  counted: Set<string>;
}
type Check = { floor: string; check: string; detail: string; result: 'look' };
export class TagIdentity {
  byNumber: boolean;
  numbers: boolean;
  groups = new Map<string, Group>();
  checks: Check[] = [];
  points = new Map<string, number>();
  private sizes = new Map<string, Set<string>>();
  private sizeKey(floor: string, name: string, id: string) {
    return JSON.stringify([
      floor,
      name,
      this.group(floor, name).joined.key(id),
    ]);
  }
  recordSize(floor: string, name: string, ids: string[], size: string | null) {
    if (!size) return;
    for (const id of ids) {
      const key = this.sizeKey(floor, name, id);
      const sizes = this.sizes.get(key) ?? new Set<string>();
      sizes.add(size);
      this.sizes.set(key, sizes);
      if (sizes.size === 2)
        this.checks.push({
          floor,
          check: 'ambiguous_ids',
          result: 'look',
          detail: `${id} has sizes ${[...sizes].join(' and ')}. Check the drawing.`,
        });
    }
  }
  size(floor: string, name: string, ids: string[], original: string | null) {
    const sizes = ids[0] && this.sizes.get(this.sizeKey(floor, name, ids[0]));
    if (!sizes) return original;
    return sizes.size === 1 ? ([...sizes][0] ?? null) : null;
  }
  shared: Array<{ floor: string; id: string; places: Place[] }> = [];
  constructor(values: Values) {
    const mode = str(values, 'tag-identity') ?? 'number';
    const count = str(values, 'count-ids') ?? 'points';
    if (mode !== 'number' && mode !== 'place')
      throw usage('--tag-identity takes number or place.');
    if (count !== 'points' && count !== 'numbers')
      throw usage('--count-ids takes points or numbers.');
    this.byNumber = mode === 'number';
    this.numbers = count === 'numbers';
  }
  private group(floor: string, name: string) {
    const key = JSON.stringify([floor, name]);
    const group = this.groups.get(key) ?? {
      floor,
      name,
      ids: new Map<string, Seen>(),
      joined: new JoinedIds(),
      counted: new Set<string>(),
    };
    this.groups.set(key, group);
    return group;
  }
  join(floor: string, name: string, ids: string[]) {
    if (this.byNumber && !this.numbers && ids.length > 1)
      this.group(floor, name).joined.join(ids);
  }
  // The nth occurrence on another sheet is the nth physical point.
  // Two occurrences on the same sheet are always kept.
  place(
    c: { floor: string; file: string; page: number; key: string },
    name: string,
    ids: string[],
    place: [number, number],
    general: string,
    x: number,
    y: number,
    tolerance: number,
  ) {
    const group = this.group(c.floor, name);
    let fresh = 0;
    for (const id of ids) {
      const number = numberKey(id);
      const e: Seen = group.ids.get(number) ?? {
        id,
        places: [],
        copies: [],
        perSheet: new Map(),
      };
      group.ids.set(number, e);
      const n = e.perSheet.get(c.key) ?? 0;
      e.perSheet.set(c.key, n + 1);
      const prior = e.copies[n];
      e.places.push({ file: c.file, page: c.page, x: place[0], y: place[1] });
      if (!prior) {
        e.copies.push({ general, x, y });
        const key = JSON.stringify([group.joined.key(id), n]);
        if (!group.counted.has(key)) fresh++;
        group.counted.add(key);
      } else if (
        prior.general === general &&
        Math.hypot(x - prior.x, y - prior.y) > tolerance
      ) {
        this.checks.push({
          floor: c.floor,
          check: 'moved_ids',
          result: 'look',
          detail: this.describe(e),
        });
      }
      if (n === 1)
        this.checks.push({
          floor: c.floor,
          check: 'repeated_ids',
          result: 'look',
          detail: this.describe(e),
        });
    }
    const points = Math.min(1, fresh);
    if (ids[0] && !this.numbers) {
      const key = seriesOf(ids[0]);
      this.points.set(key, (this.points.get(key) ?? 0) + points);
    }
    return this.numbers ? fresh : points;
  }
  private describe(e: Seen) {
    return (
      e.id +
      ' ' +
      e.places
        .map((p) => `${p.file} page ${p.page} at ${p.x},${p.y}`)
        .join(' and ')
    );
  }
  finish() {
    for (const g of this.groups.values()) {
      const seen = [...g.ids.values()];
      const missing = sequence(
        seen.map((e) => Number(e.id.match(/\d+/)?.[0])),
      ).missing;
      if (missing.length)
        this.checks.push({
          floor: g.floor,
          check: 'missing_ids',
          result: 'look',
          detail: `${g.name} skips ${missing.join(', ')}. Check the drawing.`,
        });
      for (const { id, places } of seen)
        if (places.length > 1) this.shared.push({ floor: g.floor, id, places });
    }
  }
}

export function idsAt(
  places: Map<[number, number], string> | undefined,
  p: [number, number],
) {
  return tagIds(places?.get(p) ?? '');
}
