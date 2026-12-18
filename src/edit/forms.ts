// Edits inside form XObjects (reused blocks). A form the file draws once is
// changed where it is. A form drawn more than once is copied for the one
// drawing being edited: the copy takes the edits, and only that drawing's
// `Do` operator is pointed at it, through a new name in the resources its
// content is read with. Every other drawing keeps the original form. A form
// inside a form follows the same rule, level by level: once a level is
// copied, every level under it is copied too.

import type { FormPlacement } from '../drawing/extract.ts';
import { AxiError } from '../errors.ts';
import type { PdfDocument } from '../pdf/document.ts';
import {
  type Dict,
  isDict,
  Name,
  type Obj,
  Ref,
  Stream,
} from '../pdf/objects.ts';
import { NewStream, serialize, type Written } from '../pdf/write.ts';

/** A byte change to some content: the page's own (where null) or a form's. */
export interface PlacedEdit {
  start: number;
  end: number;
  text: string;
  op: number;
  where: FormPlacement | null;
}

/** How deep forms are followed when counting their drawings. */
const MAX_DEPTH = 12;

const DELIMITER = new Uint8Array(256);
for (const c of '()<>[]{}/%') DELIMITER[c.charCodeAt(0)] = 1;
const SPACE = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) SPACE[c] = 1;

function isSpace(c: number | undefined): boolean {
  return c !== undefined && SPACE[c] === 1;
}

/**
 * The names an operator at `i` may be given. A comment may stand between the
 * two, and a `%` can also be a letter of a string, so each way to read the
 * bytes gives a name: one too many only makes a form look more shared.
 */
function namesBefore(data: Uint8Array, i: number): Set<string> {
  const found = new Set<string>();
  const starts = [i - 1];
  const seen = new Set(starts);
  for (let p = starts.pop(); p !== undefined; p = starts.pop()) {
    let line = false;
    while (p >= 0 && SPACE[data[p] as number]) {
      if (data[p] === 10 || data[p] === 13) line = true;
      p--;
    }
    if (p < 0) continue;
    const end = p + 1;
    let q = p;
    while (q >= 0 && !SPACE[data[q] as number] && !DELIMITER[data[q] as number])
      q--;
    if (q >= 0 && data[q] === 0x2f && end < i) {
      const raw = Buffer.from(data.subarray(q + 1, end)).toString('latin1');
      found.add(
        raw.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) =>
          String.fromCharCode(Number.parseInt(h, 16)),
        ),
      );
    }
    if (!line) continue;
    // The line above may end in a comment that starts at any of its `%`.
    for (let k = p; k >= 0 && data[k] !== 10 && data[k] !== 13; k--)
      if (data[k] === 0x25 && !seen.has(k - 1)) {
        seen.add(k - 1);
        starts.push(k - 1);
      }
  }
  return found;
}

/**
 * How often each name is drawn with `Do` in some content. A scan of the
 * bytes: a `Do` inside a string, a comment or an inline image counts too,
 * which only ever makes a form look more shared than it is, never less.
 */
function doNames(data: Uint8Array): Map<string, number> {
  const names = new Map<string, number>();
  for (let i = data.indexOf(0x44); i >= 0; i = data.indexOf(0x44, i + 1)) {
    if (data[i + 1] !== 0x6f) continue;
    const after = data[i + 2];
    if (after !== undefined && !SPACE[after] && !DELIMITER[after]) continue;
    for (const name of namesBefore(data, i))
      names.set(name, (names.get(name) ?? 0) + 1);
  }
  return names;
}

const isA = (doc: PdfDocument, s: Stream, kind: 'Form' | 'Image'): boolean => {
  const subtype = doc.resolve(s.dict.get('Subtype') ?? null);
  return subtype instanceof Name && subtype.name === kind;
};

export interface FormUse {
  /** How many times each form or picture is drawn in the whole file, at most 2. */
  drawn: Map<number, number>;
  /** How many references to each object the file holds. */
  refs: Map<number, number>;
  /** Objects named anywhere else than in resources whose drawings were followed. */
  loose: Set<number>;
}

/** Whether a picture is drawn in one place alone, and used for nothing else. */
export const drawnOnce = (uses: FormUse, object: number): boolean =>
  !uses.loose.has(object) && (uses.drawn.get(object) ?? 0) === 1;

/**
 * Where the file uses its forms: every page's content and every comment's
 * look, followed into the forms they draw; and every reference the objects
 * the file keeps hold.
 */
export function formUse(doc: PdfDocument): FormUse {
  const drawn = new Map<number, number>();
  const scanned = new Map<Stream, Map<string, number>>();
  const namesIn = (s: Stream | Uint8Array): Map<string, number> => {
    if (!(s instanceof Stream)) return doNames(s);
    let found = scanned.get(s);
    if (!found) {
      found = doNames(doc.streamBytes(s));
      scanned.set(s, found);
    }
    return found;
  };
  const repeated = new Set<Stream>();
  const followed = new Set<Dict>();
  /** What lies deeper in forms than is followed, and what it is read with. */
  const below: Obj[] = [];
  /** What a pattern repeats, a font's letters draw and a soft mask shows. */
  const visitUnnamed = (resources: Dict, depth: number): void => {
    /** Each drawing, and the resources it is read with when it has none. */
    const drawings: Array<[Obj, Dict]> = [];
    for (const pattern of doc.dict(resources.get('Pattern'))?.values() ?? [])
      drawings.push([pattern, resources]);
    for (const entry of doc.dict(resources.get('Font'))?.values() ?? []) {
      const font = doc.dict(entry);
      const own = doc.dict(font?.get('Resources')) ?? resources;
      for (const letter of doc.dict(font?.get('CharProcs'))?.values() ?? [])
        drawings.push([letter, own]);
    }
    for (const state of doc.dict(resources.get('ExtGState'))?.values() ?? []) {
      const group = doc.dict(doc.dict(state)?.get('SMask'))?.get('G');
      if (group) drawings.push([group, resources]);
    }
    for (const [drawing, around] of drawings) {
      const stream = doc.resolve(drawing);
      if (!(stream instanceof Stream) || repeated.has(stream)) continue;
      repeated.add(stream);
      if (depth < MAX_DEPTH)
        visit(
          stream,
          doc.dict(stream.dict.get('Resources')) ?? around,
          2,
          depth + 1,
        );
      else below.push(stream, around);
    }
  };
  const visit = (
    content: Stream | Uint8Array,
    resources: Dict,
    times: number,
    depth: number,
  ): void => {
    visitUnnamed(resources, depth);
    const xobjects = doc.dict(resources.get('XObject'));
    if (!xobjects) return;
    followed.add(xobjects);
    for (const [name, count] of namesIn(content)) {
      const named = xobjects.get(name);
      if (!(named instanceof Ref)) continue;
      const form = doc.resolve(named);
      if (!(form instanceof Stream)) continue;
      const was = drawn.get(named.num) ?? 0;
      if (isA(doc, form, 'Image'))
        drawn.set(named.num, Math.min(2, was + times * count));
      if (!isA(doc, form, 'Form')) continue;
      // Already drawn twice: its forms were counted at least twice as well.
      if (was >= 2) continue;
      const more = Math.min(2, times * count);
      drawn.set(named.num, Math.min(2, was + more));
      if (depth < MAX_DEPTH)
        visit(
          form,
          doc.dict(form.dict.get('Resources')) ?? resources,
          more,
          depth + 1,
        );
      else below.push(form, resources);
    }
  };
  for (const page of doc.pages()) {
    visit(doc.pageContent(page), page.resources, 1, 0);
    for (const entry of doc.array(page.dict.get('Annots'))) {
      const ap = doc.dict(doc.dict(entry)?.get('AP'));
      if (!ap) continue;
      for (const state of ap.values()) {
        const value = doc.resolve(state);
        const looks: Obj[] =
          value instanceof Stream
            ? [state]
            : isDict(value)
              ? [...value.values()]
              : [];
        for (const look of looks) {
          const form = doc.resolve(look);
          if (!(form instanceof Stream)) continue;
          if (look instanceof Ref)
            drawn.set(look.num, Math.min(2, (drawn.get(look.num) ?? 0) + 1));
          visit(form, doc.dict(form.dict.get('Resources')) ?? new Map(), 1, 1);
        }
      }
    }
  }
  // Every reference the reachable objects hold, as the writer walks them.
  const refs = new Map<number, number>();
  const loose = new Set<number>();
  const seen = new Set<number>();
  const stack: number[] = [];
  const count = (o: Obj, known = false): void => {
    if (o instanceof Ref) {
      if (!known) loose.add(o.num);
      refs.set(o.num, (refs.get(o.num) ?? 0) + 1);
      if (!seen.has(o.num)) stack.push(o.num);
    } else if (Array.isArray(o)) for (const v of o) count(v);
    else if (o instanceof Stream) count(o.dict);
    else if (isDict(o)) for (const v of o.values()) count(v, followed.has(o));
  };
  for (const key of ['Root', 'Info']) {
    const r = doc.trailer.get(key);
    if (r instanceof Ref) stack.push(r.num);
  }
  while (stack.length) {
    const num = stack.pop() as number;
    if (seen.has(num)) continue;
    seen.add(num);
    count(doc.resolve(new Ref(num, 0)));
  }
  // Whatever the forms not followed can reach may be drawn by them.
  const reached = new Set<Obj>();
  while (below.length) {
    const o = below.pop() as Obj;
    if (o instanceof Ref) {
      if (loose.has(o.num) && reached.has(doc.resolve(o))) continue;
      loose.add(o.num);
      below.push(doc.resolve(o));
      continue;
    }
    if (o === null || typeof o !== 'object' || reached.has(o)) continue;
    reached.add(o);
    if (Array.isArray(o)) below.push(...o);
    else if (o instanceof Stream) below.push(o.dict);
    else if (isDict(o)) below.push(...o.values());
  }
  return { drawn, refs, loose };
}

/** `resources` with more forms named, as a new direct dictionary. */
export function withForms(
  doc: PdfDocument,
  resources: Dict,
  names: ReadonlyMap<string, Ref>,
): Dict {
  const out = new Map(resources);
  const xobjects = new Map(doc.dict(resources.get('XObject')) ?? []);
  for (const [name, ref] of names) xobjects.set(name, ref);
  out.set('XObject', xobjects);
  return out;
}

interface Holder {
  edits: PlacedEdit[];
  /** New names the holder's content draws, each a copy of a form. */
  names: Map<string, Ref>;
}

const fail = (op: number, why: string) =>
  new AxiError('not_editable', `Operation ${op + 1}: ${why}`, { op: op + 1 });

/** The bytes of `data` with each edit put in, edits in order and apart. */
export function splice(
  data: Uint8Array,
  offset: number,
  list: readonly PlacedEdit[],
): Uint8Array {
  const chunks: Uint8Array[] = [];
  let at = 0;
  for (const e of list) {
    chunks.push(data.subarray(at, e.start - offset));
    chunks.push(Buffer.from(e.text, 'latin1'));
    at = e.end - offset;
  }
  chunks.push(data.subarray(at));
  return Buffer.concat(chunks);
}

/** Trim leading space off each edit, sort them, and refuse two that overlap. */
export function orderEdits(
  data: Uint8Array,
  offset: number,
  list: PlacedEdit[],
): void {
  for (const e of list)
    while (e.start < e.end && isSpace(data[e.start - offset])) e.start++;
  list.sort((a, b) => a.start - b.start);
  for (let i = 1; i < list.length; i++)
    if ((list[i] as PlacedEdit).start < (list[i - 1] as PlacedEdit).end)
      throw fail(
        (list[i] as PlacedEdit).op,
        'two operations change the same piece of the drawing; merge them into one.',
      );
}

/**
 * Write the edits that fall inside forms. Each changed form goes into
 * `changes`, edited where it is or as a new copy numbered by `nextNum`.
 * Returns the edits the page's own content needs (each points one drawing at
 * a copy) and the names its resources must add for them.
 */
export function writeForms(
  doc: PdfDocument,
  edits: readonly PlacedEdit[],
  changes: Map<number, Written>,
  nextNum: () => number,
): { pageEdits: PlacedEdit[]; pageNames: Map<string, Ref> } {
  const pageEdits: PlacedEdit[] = [];
  const pageNames = new Map<string, Ref>();
  const holders = new Map<FormPlacement, Holder>();
  const holderOf = (p: FormPlacement): Holder => {
    let h = holders.get(p);
    if (!h) {
      h = { edits: [], names: new Map() };
      holders.set(p, h);
    }
    return h;
  };
  for (const e of edits) {
    if (!e.where) {
      pageEdits.push(e);
      continue;
    }
    holderOf(e.where).edits.push(e);
    for (let up = e.where.parent; up; up = up.parent) holderOf(up);
  }
  if (!holders.size) return { pageEdits, pageNames };
  const use = formUse(doc);
  const order = [...holders.keys()].sort((a, b) => a.depth - b.depth);
  // Copy a form drawn more than once, referenced from more than one place, or
  // inside a copy; edit any other where it is.
  const copied = new Map<FormPlacement, boolean>();
  for (const p of order) {
    const above = p.parent ? (copied.get(p.parent) ?? false) : false;
    copied.set(
      p,
      above ||
        !p.ref ||
        use.drawn.get(p.ref.num) !== 1 ||
        use.refs.get(p.ref.num) !== 1,
    );
  }
  const opOf = new Map<FormPlacement, number>();
  for (const p of order.toReversed()) {
    const h = holders.get(p) as Holder;
    if (!h.edits.length && !h.names.size) continue;
    const op = Math.min(...h.edits.map((e) => e.op), opOf.get(p) ?? Infinity);
    const data = doc.streamBytes(p.form);
    orderEdits(data, 0, h.edits);
    const dict = new Map(p.form.dict);
    if (h.names.size) dict.set('Resources', withForms(doc, p.own, h.names));
    const written = new NewStream(dict, splice(data, 0, h.edits));
    if (!copied.get(p)) {
      // Drawn once: `copied` is false only for a form with an object of its own.
      changes.set((p.ref as Ref).num, written);
      continue;
    }
    const num = nextNum();
    changes.set(num, written);
    // The drawing that is edited now draws the copy, under a new name.
    const parentNames = p.parent ? holderOf(p.parent).names : pageNames;
    const taken = doc.dict(p.resources.get('XObject'));
    let k = 1;
    let fresh = `${p.name}_e${k}`;
    while (taken?.has(fresh) || parentNames.has(fresh))
      fresh = `${p.name}_e${++k}`;
    parentNames.set(fresh, new Ref(num, 0));
    const repoint: PlacedEdit = {
      start: p.doStart,
      end: p.doEnd,
      text: `${serialize(new Name(fresh))} Do`,
      op,
      where: p.parent,
    };
    if (p.parent) {
      holderOf(p.parent).edits.push(repoint);
      opOf.set(p.parent, Math.min(opOf.get(p.parent) ?? Infinity, op));
    } else pageEdits.push(repoint);
  }
  return { pageEdits, pageNames };
}
