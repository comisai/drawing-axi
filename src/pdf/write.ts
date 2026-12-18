// Write a PDF again as one clean revision: every object the catalog can
// reach, under its own number, with a classic cross-reference table. Objects
// that are not changed are copied byte for byte as the file stores them;
// changed and new objects are written from the object model. What nothing
// reaches any more, such as a deleted comment or an old revision, is left
// out, so it cannot be recovered from the new file.

import { deflateSync } from 'node:zlib';
import type { PdfDocument } from './document.ts';
import {
  type Dict,
  isDict,
  Name,
  type Obj,
  PdfString,
  Ref,
  Stream,
} from './objects.ts';

/** A stream to write: its dictionary and its decoded bytes, Flate-compressed on writing. */
export class NewStream {
  readonly dict: Dict;
  readonly data: Uint8Array;
  constructor(dict: Dict, data: Uint8Array) {
    this.dict = dict;
    this.data = data;
  }
}

export type Written = Obj | NewStream;

const REGULAR = new Uint8Array(256);
for (let c = 0x21; c <= 0x7e; c++) REGULAR[c] = 1;
for (const c of '()<>[]{}/%#') REGULAR[c.charCodeAt(0)] = 0;

/** A number as PDF writes it: no exponent, at most six decimals. */
export function numberText(v: number): string {
  if (!Number.isFinite(v)) return '0';
  if (Number.isInteger(v)) return String(v);
  const s = v.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

function nameBytes(name: string): string {
  const wide = [...name].some((c) => (c.codePointAt(0) as number) > 0xff);
  const bytes = Buffer.from(name, wide ? 'utf8' : 'latin1');
  let out = '/';
  for (const b of bytes)
    out += REGULAR[b]
      ? String.fromCharCode(b)
      : `#${b.toString(16).padStart(2, '0')}`;
  return out;
}

/** A direct object as PDF text, in Latin-1. */
export function serialize(o: Obj): string {
  if (o === null) return 'null';
  if (typeof o === 'boolean') return o ? 'true' : 'false';
  if (typeof o === 'number') return numberText(o);
  if (o instanceof Name) return nameBytes(o.name);
  if (o instanceof PdfString)
    return `<${Buffer.from(o.bytes).toString('hex')}>`;
  if (o instanceof Ref) return `${o.num} ${o.gen} R`;
  if (Array.isArray(o)) return `[${o.map(serialize).join(' ')}]`;
  if (o instanceof Stream)
    throw new TypeError('a stream is not a direct object');
  let out = '<<';
  for (const [k, v] of o) out += `${nameBytes(k)} ${serialize(v)}`;
  return `${out}>>`;
}

/** Every object number a value refers to. */
function refsOf(o: Obj | NewStream, into: number[]): void {
  if (o instanceof Ref) into.push(o.num);
  else if (Array.isArray(o)) for (const v of o) refsOf(v, into);
  else if (o instanceof Stream || o instanceof NewStream) refsOf(o.dict, into);
  else if (isDict(o)) for (const v of o.values()) refsOf(v, into);
}

export interface RewriteResult {
  bytes: Uint8Array;
  objects: number;
}

/**
 * The whole file again, with `changes` (object number to new value) applied.
 * A change may name a number the file does not use yet: a new object.
 */
export function rewrite(
  doc: PdfDocument,
  changes: ReadonlyMap<number, Written>,
): RewriteResult {
  const trailer = doc.trailer;
  const reach = new Set<number>();
  const stack: number[] = [];
  const roots: Obj[] = [
    trailer.get('Root') ?? null,
    trailer.get('Info') ?? null,
  ];
  for (const r of roots) if (r instanceof Ref) stack.push(r.num);
  const known = new Set(doc.objectNumbers());
  for (const n of changes.keys()) known.add(n);
  while (stack.length) {
    const num = stack.pop() as number;
    if (reach.has(num) || !known.has(num)) continue;
    reach.add(num);
    const changed = changes.get(num);
    const value =
      changed !== undefined ? changed : doc.resolve(new Ref(num, 0));
    const found: number[] = [];
    refsOf(value, found);
    for (const n of found) if (!reach.has(n)) stack.push(n);
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  const put = (b: string | Uint8Array) => {
    const bytes = typeof b === 'string' ? Buffer.from(b, 'latin1') : b;
    chunks.push(bytes);
    length += bytes.length;
  };
  const version = /^\d\.\d$/.test(doc.version) ? doc.version : '1.7';
  put(`%PDF-${version}\n%\xe2\xe3\xcf\xd3\n`);
  const offsets = new Map<number, { at: number; gen: number }>();
  const nums = [...reach].sort((a, b) => a - b);
  for (const num of nums) {
    const changed = changes.get(num);
    const at = length;
    if (changed !== undefined) {
      // Its references name it by generation too.
      const gen = doc.verbatim(num)?.gen ?? 0;
      if (changed instanceof NewStream) {
        const data = deflateSync(changed.data);
        const dict = new Map(changed.dict);
        for (const k of ['Length', 'Filter', 'DecodeParms', 'DL'])
          dict.delete(k);
        dict.set('Filter', new Name('FlateDecode'));
        dict.set('Length', data.length);
        put(`${num} ${gen} obj\n${serialize(dict)}\nstream\n`);
        put(data);
        put('\nendstream\nendobj\n');
      } else if (changed instanceof Stream) {
        throw new TypeError('a changed stream is written as a NewStream');
      } else put(`${num} ${gen} obj\n${serialize(changed)}\nendobj\n`);
      offsets.set(num, { at, gen });
      continue;
    }
    const v = doc.verbatim(num);
    if (!v) continue;
    put(`${num} ${v.gen} obj\n`);
    if (v.stream) {
      if (v.stream.lengthOk) put(v.body);
      else {
        const dict = new Map(v.stream.dict);
        dict.set('Length', v.stream.raw.length);
        put(serialize(dict));
      }
      put('\nstream\n');
      put(v.stream.raw);
      put('\nendstream\nendobj\n');
    } else {
      put(v.body);
      put('\nendobj\n');
    }
    offsets.set(num, { at, gen: v.gen });
  }
  const size = (nums.length ? (nums.at(-1) as number) : 0) + 1;
  const xrefAt = length;
  // Free entries form a list: each names the next free number, the last 0.
  const free: number[] = [];
  for (let n = 1; n < size; n++) if (!offsets.has(n)) free.push(n);
  const nextFree = (i: number) => String(free[i] ?? 0).padStart(10, '0');
  let table = `xref\n0 ${size}\n${nextFree(0)} 65535 f \n`;
  let f = 0;
  for (let n = 1; n < size; n++) {
    const o = offsets.get(n);
    if (o)
      table += `${String(o.at).padStart(10, '0')} ${String(o.gen).padStart(5, '0')} n \n`;
    else table += `${nextFree(++f)} 00001 f \n`;
  }
  put(table);
  const out: Dict = new Map<string, Obj>([['Size', size]]);
  for (const key of ['Root', 'Info', 'ID']) {
    const v = trailer.get(key);
    if (v === undefined) continue;
    if (v instanceof Ref && !offsets.has(v.num)) continue;
    out.set(key, key === 'ID' ? (doc.resolve(v) as Obj) : v);
  }
  put(`trailer\n${serialize(out)}\nstartxref\n${xrefAt}\n%%EOF\n`);
  return { bytes: Buffer.concat(chunks), objects: offsets.size };
}
