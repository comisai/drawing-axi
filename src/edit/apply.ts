// Carry out a list of edits on one page: find each target on the sheet, turn
// it into byte changes to the page's content or its comment list, write the
// file again as one clean revision, then read the new file and check that
// every edit is there and nothing else moved.

import {
  baseMatrix,
  type FormPlacement,
  type Matrix,
  readSheet,
  type Shown,
} from '../drawing/extract.ts';
import {
  BAND,
  colorHex,
  type Label,
  type Sheet,
  type Stroke,
} from '../drawing/model.ts';
import { visualToLogical } from '../drawing/shx.ts';
import { AxiError } from '../errors.ts';
import {
  type ContentPart,
  joinParts,
  type Page,
  PdfDocument,
} from '../pdf/document.ts';
import { type Font, fontText } from '../pdf/fonts.ts';
import {
  type Dict,
  Name,
  type Obj,
  type PdfString,
  Ref,
  Stream,
} from '../pdf/objects.ts';
import {
  NewStream,
  numberText,
  serialize,
  type Written,
} from '../pdf/write.ts';
import {
  ARROW_REACH,
  type Arrow,
  arrowDir,
  arrowDistance,
  arrowFromPolygon,
  arrowNear,
  arrowSize,
  matchDir,
  placeArrow,
  runThrough,
} from './arrow.ts';
import { bendsOf, onBendArc, onBendLine } from './bends.ts';
import {
  advanceOf,
  encodeText,
  type PathEdit,
  readShowOp,
  rebuildPath,
  rewriteShow,
  type StringChange,
  straightPolygons,
  stringsOf,
} from './content.ts';
import { type OffsetPoint, offsetTracks } from './curve.ts';
import {
  formUse,
  orderEdits,
  type PlacedEdit,
  splice,
  withForms,
  writeForms,
} from './forms.ts';
import {
  alphaOf,
  type InkChange,
  MAX_INK_PIXELS,
  PictureInk,
  written as pictureObjects,
  pixelsOf,
} from './ink.ts';
import type { Op, Pt, Region } from './ops.ts';
import {
  across,
  along,
  type Band,
  centreEdges,
  crossings,
  endCaps,
  findBand,
  inRegion,
  type Line,
  labelsAt,
  layerName,
  mateOutline,
  type Piece,
  piecesInRegion,
  piecesOnRun,
  pointOn,
  runAt,
  segIndex,
  segKey,
  segmentMeetsRegion,
  styleKey,
} from './select.ts';
import { strokeLabel } from './stroke-label.ts';

// ---- reading with provenance -------------------------------------------------

export interface Traced {
  sheet: Sheet;
  start: number[];
  end: number[];
  ctm: Matrix[];
  depth: number[];
  /** The form placement whose content holds each paint; null for the page's own. */
  where: Array<FormPlacement | null>;
  /** The paint that made each stroke and each fill. */
  strokePaint: Int32Array;
  fillPaint: Int32Array;
  comments: Map<Label, Ref>;
  shows: Map<Label, Shown[]>;
  /**
   * Each colour on the sheet (0xRRGGBB) as the drawing writes it: the
   * operands and the stroking operator, such as "0 0.58 0.24 RG". New ink in
   * that colour is written the same way, not through 8 bits.
   */
  colors: Map<number, string>;
}

export function readTraced(
  doc: PdfDocument,
  pageIndex: number,
  options: { deadline?: number; now?: () => number } = {},
): Traced {
  const start: number[] = [];
  const end: number[] = [];
  const ctm: Matrix[] = [];
  const depth: number[] = [];
  const where: Array<FormPlacement | null> = [];
  const strokeOf: number[] = [];
  const fillOf: number[] = [];
  const comments = new Map<Label, Ref>();
  const shows = new Map<Label, Shown[]>();
  // How often each exact way of writing a colour is used.
  const ways = new Map<number, Map<string, number>>();
  const sheet = readSheet(doc, pageIndex, {
    ...options,
    includeOff: true,
    trace: {
      paint(s, e, m, d, sf, st, ff, ft, w) {
        const index = start.length;
        start.push(s);
        end.push(e);
        ctm.push(m);
        depth.push(d);
        where.push(w);
        for (let i = sf; i < st; i++) strokeOf[i] = index;
        for (let i = ff; i < ft; i++) fillOf[i] = index;
      },
      comment(label, ref) {
        comments.set(label, ref);
      },
      show(label, shown) {
        const list = shows.get(label);
        if (list) list.push(shown);
        else shows.set(label, [shown]);
      },
      color(_stroking, color, operands) {
        // Operands outside 0 to 1 belong to another colour space (Lab, an
        // index): written as device colour they would mean something else.
        if (operands.some((v) => !(v >= 0 && v <= 1))) return;
        const word =
          operands.length === 1 ? 'G' : operands.length === 3 ? 'RG' : 'K';
        const way = `${operands.map(exactNumber).join(' ')} ${word}`;
        let seen = ways.get(color);
        if (!seen) {
          seen = new Map();
          ways.set(color, seen);
        }
        seen.set(way, (seen.get(way) ?? 0) + 1);
      },
    },
  });
  // A colour written two ways that read the same takes the commoner one.
  const colors = new Map<number, string>();
  for (const [color, seen] of ways) {
    let best = '';
    let most = 0;
    for (const [way, count] of seen)
      if (count > most) {
        best = way;
        most = count;
      }
    colors.set(color, best);
  }
  // Lines read from filled bands come from no painted stroke: -1.
  const strokePaint = new Int32Array(sheet.strokes.length).fill(-1);
  strokeOf.forEach((p, i) => {
    strokePaint[i] = p;
  });
  const fillPaint = new Int32Array(sheet.fills.length).fill(-1);
  fillOf.forEach((p, i) => {
    fillPaint[i] = p;
  });
  return {
    sheet,
    start,
    end,
    ctm,
    depth,
    where,
    strokePaint,
    fillPaint,
    shows,
    comments,
    colors,
  };
}

/**
 * A colour operand as the drawing writes it. Twelve digits drop only what
 * reading the decimal added (0.24 reads as 0.24000000000000002).
 */
function exactNumber(v: number): string {
  const s = String(Number(v.toPrecision(12)));
  return /e/i.test(s) ? numberText(v) : s;
}

// ---- planning --------------------------------------------------------------

/** The code each character already has in some strings: a font may show one letter under several codes. */
function codesIn(
  font: Font,
  strings: readonly PdfString[],
): Map<string, number> {
  const prefer = new Map<string, number>();
  for (const s of strings) {
    const t = s.bytes;
    for (let i = 0; i + font.bytes <= t.length; i += font.bytes) {
      const code =
        font.bytes === 2
          ? ((t[i] as number) << 8) | (t[i + 1] as number)
          : (t[i] as number);
      const ch = fontText(font, t.subarray(i, i + font.bytes)).text;
      if ([...ch].length === 1 && !prefer.has(ch)) prefer.set(ch, code);
    }
  }
  return prefer;
}

/** Matrix product, a then b, as the reader composes them. */
const mul = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];

export interface Done {
  op: number;
  kind: Op['op'];
  did: string;
}

type ByteEdit = PlacedEdit;

interface PaintPlan {
  removes: Array<{
    op: number;
    keys: Set<string>;
    /** Also drop any piece this says lies on a run, after cutting at `split`. */
    test?: (ax: number, ay: number, bx: number, by: number) => boolean;
    split?: (ax: number, ay: number, bx: number, by: number) => number[];
  }>;
  moves: Array<{
    op: number;
    move: (x: number, y: number) => readonly [number, number] | null;
    split:
      | ((ax: number, ay: number, bx: number, by: number) => number[])
      | null;
  }>;
}

interface Expect {
  runs: Array<{
    op: number;
    line: Line;
    len: number;
    colors: Set<number>;
    region?: Region;
  }>;
  glyphs: Stroke[];
  texts: Array<{ op: number; before: Label; value: string }>;
  newTexts: Array<{ op: number; at: Pt; value: string }>;
  removedKeys: Array<{ op: number; keys: Set<string> }>;
  /** A point on a deleted run that lies outside the region and must remain. */
  outside: Array<{ op: number; x: number; y: number; color: number }>;
  bands: Array<{
    op: number;
    band: Band;
    width: number;
    at: number;
    outside: number | null;
  }>;
  added: Array<{ op: number; color: number; first: Pt }>;
  annots: Set<number>;
  annotsBefore: number;
  /** Highlight comments added, by object number. */
  highlights: Array<{ op: number; num: number }>;
  /** Labels that came from removed comments. */
  goneLabels: Set<Label>;
  /** Pictures an operation cleared ink from, and how they must read. */
  ink: Array<InkChange & { op: number }>;
}

/** A line `add_polyline` or `reroute` draws, for the check. */
export interface NewPath {
  op: number;
  kind: 'add_polyline' | 'reroute';
  /** The centre, as the operation gives it. */
  points: Pt[];
  closed: boolean;
  /** Distance between the two outlines, or null for one line. */
  gap: number | null;
  /** The centre of the run a reroute replaces, inside its region. */
  replaced: { from: Pt; to: Pt; region?: Region } | null;
}

export interface Plan {
  changes: Map<number, Written>;
  done: Done[];
  paths: NewPath[];
  expect: Expect;
  /** Paints whose strokes and fills may change. */
  touched: Set<number>;
  /** Labels the plan rewrites. */
  edited: Set<Label>;
  /** Bounds of the changed and added ink, for the check. */
  area: { x0: number; y0: number; x1: number; y1: number };
  styles: Set<string>;
  addColors: Set<number>;
  /** New ink was appended in its own content stream, after the old drawing. */
  appended: boolean;
}

const fail = (op: number, code: 'no_target' | 'not_editable', why: string) =>
  new AxiError(code, `Operation ${op + 1}: ${why}`, { op: op + 1 });

const pt = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;

/**
 * A colour as a stroking (RG) or filling (rg) operator. A colour the sheet
 * already uses is written with the operands the drawing gives it, so a copy
 * reads back exactly; any other goes through its 8-bit value.
 */
export function paintColor(
  colors: ReadonlyMap<number, string>,
  color: number,
  stroking: boolean,
): string {
  const way =
    colors.get(color) ??
    `${[(color >> 16) & 255, (color >> 8) & 255, color & 255]
      .map((v) => numberText(Math.round((v / 255) * 1000) / 1000))
      .join(' ')} RG`;
  if (stroking) return way;
  const at = way.lastIndexOf(' ');
  return `${way.slice(0, at)} ${way.slice(at + 1).toLowerCase()}`;
}

function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2];
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

/** A revision cloud along a polygon: one bump per `arc` points, bulging outward. */
export function cloudPath(points: Pt[], arc: number): number[][] {
  const cx = points.reduce((s, p) => s + p[0], 0) / points.length;
  const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
  const out: number[][] = [];
  for (let i = 0; i < points.length; i++) {
    const [ax, ay] = points[i] as Pt;
    const [bx, by] = points[(i + 1) % points.length] as Pt;
    const len = Math.hypot(bx - ax, by - ay);
    if (!len) continue;
    const ux = (bx - ax) / len;
    const uy = (by - ay) / len;
    let nx = uy;
    let ny = -ux;
    if ((ax + bx) / 2 - cx) {
      if (nx * ((ax + bx) / 2 - cx) + ny * ((ay + by) / 2 - cy) < 0) {
        nx = -nx;
        ny = -ny;
      }
    } else if (ny * ((ay + by) / 2 - cy) < 0) {
      nx = -nx;
      ny = -ny;
    }
    const k = Math.max(1, Math.round(len / arc));
    const step = len / k;
    // One cubic per bump, close to a half circle over its chord.
    const h = (4 / 3) * (step / 2);
    for (let j = 0; j < k; j++) {
      const x0 = ax + ux * step * j;
      const y0 = ay + uy * step * j;
      const x1 = x0 + ux * step;
      const y1 = y0 + uy * step;
      out.push([
        x0,
        y0,
        x0 + nx * h,
        y0 + ny * h,
        x1 + nx * h,
        y1 + ny * h,
        x1,
        y1,
      ]);
    }
  }
  return out;
}

export function plan(
  doc: PdfDocument,
  page: Page,
  traced: Traced,
  ops: readonly Op[],
  remaining: () => number = () => Number.POSITIVE_INFINITY,
): Plan {
  const { sheet } = traced;
  const done: Done[] = [];
  const paths: NewPath[] = [];
  const edits: ByteEdit[] = [];
  const paints = new Map<number, PaintPlan>();
  const glyphPaints = new Set<number>();
  const changes = new Map<number, Written>();
  const expect: Expect = {
    runs: [],
    texts: [],
    glyphs: [],
    newTexts: [],
    removedKeys: [],
    outside: [],
    bands: [],
    added: [],
    annots: new Set(),
    annotsBefore: 0,
    highlights: [],
    goneLabels: new Set(),
    ink: [],
  };
  const edited = new Set<Label>();
  const styles = new Set<string>();
  const addColors = new Set<number>();
  const area = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const grow = (x: number, y: number, by = 0) => {
    area.x0 = Math.min(area.x0, x - by);
    area.y0 = Math.min(area.y0, y - by);
    area.x1 = Math.max(area.x1, x + by);
    area.y1 = Math.max(area.y1, y + by);
  };
  const paintPlan = (p: number): PaintPlan => {
    let found = paints.get(p);
    if (!found) {
      found = { removes: [], moves: [] };
      paints.set(p, found);
    }
    return found;
  };
  const additions: string[] = [];
  const parts = doc.contentParts(page);
  const content = joinParts(parts);
  // The bytes each paint or string offset counts in: the page's own content,
  // or the content of the form placement that drew it.
  const formBytes = new Map<Stream, Uint8Array>();
  const bytesOf = (where: FormPlacement | null): Uint8Array => {
    if (!where) return content;
    let data = formBytes.get(where.form);
    if (!data) {
      data = doc.streamBytes(where.form);
      formBytes.set(where.form, data);
    }
    return data;
  };
  const base = baseMatrix(page).matrix;
  const toUser = invert(base);
  const user = (x: number, y: number) =>
    `${numberText(toUser[0] * x + toUser[2] * y + toUser[4])} ${numberText(toUser[1] * x + toUser[3] * y + toUser[5])}`;
  const unit = Math.sqrt(Math.abs(base[0] * base[3] - base[1] * base[2]));
  const removeAnnots: Array<{
    op: number;
    test: Op & { op: 'remove_annotations' };
    /** Part of a delete_markup: finding no comment is no failure. */
    markup?: boolean;
  }> = [];
  /** A rewritten label's new text, and how much longer it is on the sheet. */
  const rewritten = new Map<Label, { value: string; grow: number }>();
  const highlights: Array<{
    op: number;
    test: Op & { op: 'highlight_text' };
  }> = [];
  /** What each delete_markup took from the content, reported with its comments. */
  const markups: Array<{
    op: number;
    color: number;
    pieces: number;
    labels: number;
  }> = [];
  const ink = new PictureInk(doc, sheet, remaining);
  /** The first operation that changes each picture. */
  const inkOps = new Map<number, number>();
  let uses: ReturnType<typeof formUse> | undefined;

  const removePieces = (
    index: number,
    pieces: Piece[],
    run?: {
      test: (ax: number, ay: number, bx: number, by: number) => boolean;
      split: (ax: number, ay: number, bx: number, by: number) => number[];
    },
  ) => {
    const keys = new Set<string>();
    const byPaint = new Map<number, number>();
    for (const p of pieces) {
      keys.add(segKey(p.x0, p.y0, p.x1, p.y1));
      const paint = traced.strokePaint[p.stroke] as number;
      byPaint.set(paint, (byPaint.get(paint) ?? 0) + 1);
      styles.add(styleKey(sheet.strokes[p.stroke] as Stroke));
      grow(p.x0, p.y0, 1);
      grow(p.x1, p.y1, 1);
    }
    for (const paint of byPaint.keys())
      paintPlan(paint).removes.push({ op: index, keys, ...run });
    expect.removedKeys.push({ op: index, keys });
    return byPaint.size;
  };

  /**
   * Write one label again reading `value`, in its own font and place. An
   * empty value removes it. `where` names the label in a refusal.
   */
  const rewriteLabel = (
    index: number,
    label: Label,
    value: string,
    where: string,
  ): void => {
    if (label.source !== 'text')
      throw fail(
        index,
        'not_editable',
        `the label at ${where} is ${label.source === 'shx' ? 'stroke-font text: its letters are drawn lines, and the text is only a comment' : 'a comment someone added, not drawing text'}; only text in a real font can be rewritten.`,
      );
    if (edited.has(label))
      throw fail(
        index,
        'not_editable',
        'an earlier operation already changes this label.',
      );
    const shows = traced.shows.get(label);
    if (!shows?.length)
      throw fail(
        index,
        'not_editable',
        'the reader did not keep where this label is written.',
      );
    edited.add(label);
    // The text as stored: right-to-left text is kept in visual order.
    const raw = visualToLogical(value);
    if (visualToLogical(raw) !== value)
      throw fail(
        index,
        'not_editable',
        'the new text mixes directions in a way that cannot be stored exactly.',
      );
    // The label's strings sit in order along the baseline. Those that
    // already start the new text stay; the rest of it goes into the
    // next one, and any after that are emptied.
    let rest = raw;
    let keep = 0;
    for (; keep < shows.length; keep++) {
      const t = (shows[keep] as Shown).text;
      const r = rest.startsWith(t)
        ? rest
        : rest.startsWith(` ${t}`)
          ? rest.slice(1)
          : null;
      if (r === null || !t) break;
      rest = r.slice(t.length);
    }
    if (keep === shows.length) {
      if (!rest.trim()) {
        edited.delete(label);
        return;
      }
      keep--;
      rest = (shows[keep] as Shown).text + rest;
    } else rest = rest.replace(/^ /, '');
    let target = -1;
    let encoded: Uint8Array | null = null;
    let missing = '';
    for (let j = keep; j < shows.length && target < 0; j++) {
      const sj = shows[j] as Shown;
      const sameFont = shows.filter((x) => x.font === sj.font);
      const strings = sameFont.flatMap((x) => {
        const o = readShowOp(bytesOf(x.where).subarray(x.start, x.end));
        return o ? stringsOf(o) : [];
      });
      const e = rest
        ? encodeText(sj.font, rest, codesIn(sj.font, strings))
        : new Uint8Array();
      if (e instanceof Uint8Array) {
        target = j;
        encoded = e;
      } else missing ||= e.missing;
    }
    if (target < 0 || !encoded)
      throw fail(
        index,
        'not_editable',
        `the label's font has no letter "${missing}". Use characters the font already shows on this sheet.`,
      );
    // Each operator the label is written with, rewritten once: a label may
    // join strings from the page and from forms, so operators are told apart
    // by their content as well as their place in it.
    const byOp = new Map<
      FormPlacement | null,
      Map<number, Map<number, StringChange>>
    >();
    let grow = 0;
    shows.forEach((sh, j) => {
      if (j < keep) return;
      const change: StringChange =
        j === target
          ? {
              bytes: encoded?.length ? encoded : null,
              was: sh.advance,
              now: advanceOf(sh.font, encoded as Uint8Array, sh),
            }
          : { bytes: null, was: sh.advance, now: 0 };
      grow +=
        (change.now - change.was) * Math.hypot(sh.matrix[0], sh.matrix[1]);
      let inContent = byOp.get(sh.where);
      if (!inContent) {
        inContent = new Map();
        byOp.set(sh.where, inContent);
      }
      const list = inContent.get(sh.start) ?? new Map<number, StringChange>();
      list.set(sh.part, change);
      inContent.set(sh.start, list);
    });
    for (const [where, inContent] of byOp)
      for (const [startAt, changes] of inContent) {
        const sh = shows.find(
          (x) => x.where === where && x.start === startAt,
        ) as Shown;
        const shownOp = readShowOp(bytesOf(where).subarray(startAt, sh.end));
        if (!shownOp)
          throw fail(
            index,
            'not_editable',
            'the operator that writes this label could not be read again.',
          );
        edits.push({
          start: startAt,
          end: sh.end,
          text: rewriteShow(shownOp, changes, sh),
          op: index,
          where,
        });
      }
    expect.texts.push({ op: index, before: label, value });
    rewritten.set(label, { value, grow });
  };

  const applyOne = (index: number, op: Op): void => {
    switch (op.op) {
      case 'set_text': {
        const { found, near } = labelsAt(sheet, op.at, op.text);
        if (!found.length) {
          const hint = near
            ? ` The nearest label is "${near.text}" at ${pt((near.x0 + near.x1) / 2, (near.y0 + near.y1) / 2)}.`
            : '';
          throw fail(
            index,
            'no_target',
            `no label${op.text === undefined ? '' : ` reading "${op.text}"`} within 1.5 points of ${pt(...op.at)}.${hint} Take x and y from \`drawing-axi labels <file.pdf> --each\`.`,
          );
        }
        const texts = new Set(found.map((l) => l.text.trim()));
        if (texts.size > 1)
          throw fail(
            index,
            'no_target',
            `${found.length} different labels are at ${pt(...op.at)}; add "text" with the one to change.`,
          );
        const l = found[0] as Label;
        if (
          op.region &&
          found.some(
            (label) =>
              !inRegion(
                op.region,
                (label.x0 + label.x1) / 2,
                (label.y0 + label.y1) / 2,
              ),
          )
        )
          throw fail(
            index,
            'no_target',
            'the label lies outside the named region.',
          );
        if (op.like) {
          const donors = labelsAt(sheet, op.like, op.value).found;
          const donor = donors[0];
          if (
            found.length !== 1 ||
            donors.length !== 1 ||
            !donor ||
            edited.has(l)
          )
            throw fail(
              index,
              'no_target',
              'name one unchanged target and one matching stroke-font example.',
            );
          const copy = strokeLabel(doc, traced, content, index, l, donor);
          const matrix = invert(traced.ctm[copy.paints[0] as number] as Matrix);
          if (!matrix.every(Number.isFinite))
            throw fail(
              index,
              'not_editable',
              'the label transform is singular.',
            );
          const path: string[] = [];
          for (const s of copy.strokes) {
            for (let j = 0; j < s.pts.length; j += 2) {
              const x = s.pts[j] as number,
                y = s.pts[j + 1] as number;
              path.push(
                numberText(matrix[0] * x + matrix[2] * y + matrix[4]),
                numberText(matrix[1] * x + matrix[3] * y + matrix[5]),
                j ? 'l' : 'm',
              );
            }
            path.push('S');
          }
          copy.paints.forEach((p, j) => {
            glyphPaints.add(p);
            edits.push({
              start: traced.start[p] as number,
              end: traced.end[p] as number,
              text: j ? ' ' : ` ${path.join(' ')} `,
              op: index,
              where: null,
            });
          });
          changes.set(copy.ref, copy.annotation);
          edited.add(l);
          grow(l.x0, l.y0);
          grow(l.x1, l.y1);
          expect.glyphs.push(...copy.strokes);
          expect.texts.push({ op: index, before: l, value: op.value });
        } else
          for (const label of found)
            rewriteLabel(index, label, op.value, pt(...op.at));
        done.push({
          op: index,
          kind: op.op,
          did: `"${l.text.trim()}" ${op.value ? `to "${op.value}"` : 'removed'} at ${pt((l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2)}${found.length > 1 ? ` (${found.length} copies drawn on top of each other)` : ''}`,
        });
        break;
      }
      case 'add_text': {
        const { found, near } = labelsAt(sheet, op.like, op.text);
        const like = found[0];
        if (!like) {
          const hint = near
            ? ` The nearest label is "${near.text}" at ${pt((near.x0 + near.x1) / 2, (near.y0 + near.y1) / 2)}.`
            : '';
          throw fail(
            index,
            'no_target',
            `no label to copy the look of within 1.5 points of ${pt(...op.like)}.${hint}`,
          );
        }
        const shows = traced.shows.get(like);
        const s0 = shows?.[0];
        if (like.source !== 'text' || !s0)
          throw fail(
            index,
            'not_editable',
            'like must name text in a real font, whose font, size and direction the new label copies.',
          );
        const fonts = doc.dict(page.resources.get('Font'));
        if (s0.depth !== 0 || !fonts?.has(s0.fontName))
          throw fail(
            index,
            'not_editable',
            "the label to copy uses a font the page's own resources do not name.",
          );
        const raw = visualToLogical(op.value);
        if (visualToLogical(raw) !== op.value)
          throw fail(
            index,
            'not_editable',
            'the new text mixes directions in a way that cannot be stored exactly.',
          );
        const strings: PdfString[] = [];
        for (const s of shows ?? []) {
          const o = readShowOp(content.subarray(s.start, s.end));
          if (o) strings.push(...stringsOf(o));
        }
        const encoded = encodeText(s0.font, raw, codesIn(s0.font, strings));
        if (!(encoded instanceof Uint8Array))
          throw fail(
            index,
            'not_editable',
            `the font has no letter "${encoded.missing}". Use characters it already shows on this sheet.`,
          );
        const m = s0.matrix;
        const stretch = Math.hypot(m[0], m[1]);
        const len = advanceOf(s0.font, encoded, s0) * stretch;
        const em = s0.size * Math.hypot(m[2], m[3]);
        const dx = m[0] / stretch;
        const dy = m[1] / stretch;
        // The new label's centre is `at`: back half its length and half an em.
        const sx = op.at[0] - (dx * len) / 2 - (dy * em) / 2;
        const sy = op.at[1] - (dy * len) / 2 + (dx * em) / 2;
        // A reflected text matrix draws the letters backwards. Keep the
        // baseline and put the top of the letters on the reader's up side.
        const upLen = Math.hypot(m[2], m[3]);
        const upX = stretch ? m[1] / stretch : 0;
        const upY = stretch ? -m[0] / stretch : 0;
        const mirrored = upLen > 0 && m[2] * upX + m[3] * upY < 0;
        const tm = mul(
          [
            m[0],
            m[1],
            mirrored ? upX * upLen : m[2],
            mirrored ? upY * upLen : m[3],
            sx,
            sy,
          ],
          toUser,
        );
        additions.push(
          [
            'q',
            'BT',
            `${serialize(new Name(s0.fontName))} ${numberText(s0.size)} Tf`,
            `${numberText(s0.scale * 100)} Tz ${numberText(s0.charSpace)} Tc ${numberText(s0.wordSpace)} Tw 0 Tr`,
            paintColor(traced.colors, s0.fill, false),
            `${tm.map(numberText).join(' ')} Tm`,
            `<${Buffer.from(encoded).toString('hex')}> Tj`,
            'ET',
            'Q',
          ].join('\n'),
        );
        expect.newTexts.push({ op: index, at: op.at, value: op.value });
        done.push({
          op: index,
          kind: op.op,
          did: `"${op.value}" at ${pt(...op.at)}, in the font, size, colour and direction of "${like.text.trim()}"`,
        });
        break;
      }
      case 'restyle_run':
      case 'delete_run': {
        let band: Band | null = null;
        if (op.at) {
          band = findBand(sheet, op.at, op, op.region, op.gap);
          if (!band)
            throw fail(
              index,
              'no_target',
              `no pipe band (two parallel outlines of one style) runs through ${pt(...op.at)}. Give a point between the two outlines; \`drawing-axi render <file.pdf> --region <x0,y0,x1,y1> --grid --out <file.png>\` shows them.`,
            );
        }
        if (op.op === 'delete_run') {
          let pieces: Piece[];
          let what: string;
          if (band) {
            const inStretch = (o: Band['a'], shift: number) =>
              o.pieces.filter((p) => {
                const t =
                  (along(o.line, p.x0, p.y0) + along(o.line, p.x1, p.y1)) / 2 +
                  shift;
                return t >= band.from - 0.5 && t <= band.to + 0.5;
              });
            pieces = [
              ...inStretch(
                band.a,
                along(band.centre, band.a.line.px, band.a.line.py),
              ),
              ...inStretch(
                band.b,
                along(band.centre, band.b.line.px, band.b.line.py),
              ),
              ...endCaps(
                sheet,
                band.a.line,
                band.b.line,
                band.centre,
                band.width,
                band.from,
                band.to,
                band.style,
              ),
            ];
            what = `a ${colorHex(band.color)} band ${band.width.toFixed(2)} pt wide, ${(band.to - band.from).toFixed(1)} pt long`;
          } else if (op.from && op.to) {
            pieces = piecesOnRun(sheet, op.from, op.to, op, op.region);
            what = `the run from ${pt(...op.from)} to ${pt(...op.to)}`;
            const [fx, fy] = op.from;
            const len = Math.hypot(op.to[0] - fx, op.to[1] - fy);
            const line: Line = {
              px: fx,
              py: fy,
              ux: (op.to[0] - fx) / len,
              uy: (op.to[1] - fy) / len,
            };
            // A symbol the run passes under can graze the line. Those short
            // pieces stay; the pipe's own ink, including a short dash, goes.
            const share = new Map<string, number>();
            pieces = pieces.filter((p) =>
              keepRunPiece(sheet, p, line, 0, len, share),
            );
            // One side of a pipe takes its one partner within 8 pt, and the
            // caps that close the two outlines. The centre line `runs` prints
            // has no ink of its own; naming it takes both edges.
            const cutLines: Line[] = [];
            const seen = new Set<string>();
            let mates = 0;
            let caps = 0;
            const whole = new Set<string>();
            const take = (p: Piece, cap: boolean) => {
              const key = segKey(p.x0, p.y0, p.x1, p.y1);
              if (seen.has(key)) return;
              seen.add(key);
              if (cap) {
                whole.add(key);
                caps++;
              }
              pieces.push(p);
            };
            if (pieces.length) {
              cutLines.push(line);
              for (const p of pieces) seen.add(segKey(p.x0, p.y0, p.x1, p.y1));
              const styles = new Set(
                pieces.map((p) => styleKey(sheet.strokes[p.stroke] as Stroke)),
              );
              const meets = (p: Piece) =>
                segmentMeetsRegion(op.region, p.x0, p.y0, p.x1, p.y1);
              for (const style of styles) {
                const mate = mateOutline(sheet, line, 0, len, style);
                if (!mate) continue;
                const matePieces = mate.pieces
                  .filter(meets)
                  .filter((p) =>
                    keepRunPiece(sheet, p, mate.line, 0, len, share),
                  );
                const mateCaps = endCaps(
                  sheet,
                  line,
                  mate.line,
                  mate.centre,
                  mate.width,
                  0,
                  len,
                  style,
                ).filter(meets);
                if (!matePieces.length && !mateCaps.length) continue;
                mates++;
                cutLines.push(mate.line);
                for (const p of matePieces) take(p, false);
                for (const p of mateCaps) take(p, true);
              }
            } else {
              const edges = centreEdges(sheet, line, 0, len, op, op.region);
              if (!edges)
                throw fail(
                  index,
                  'no_target',
                  `no stroked ink lies on ${what}.`,
                );
              const meets = (p: Piece) =>
                segmentMeetsRegion(op.region, p.x0, p.y0, p.x1, p.y1);
              const edgeLine = (p: Piece): Line => {
                const off = (l: Line) =>
                  Math.abs(across(l, p.x0, p.y0)) +
                  Math.abs(across(l, p.x1, p.y1));
                return off(edges.lines[0]) <= off(edges.lines[1])
                  ? edges.lines[0]
                  : edges.lines[1];
              };
              const edgePieces = edges.pieces
                .filter(meets)
                .filter((p) =>
                  keepRunPiece(sheet, p, edgeLine(p), 0, len, share),
                );
              const edgeCaps = endCaps(
                sheet,
                edges.lines[0],
                edges.lines[1],
                edges.centre,
                edges.width,
                0,
                len,
                edges.style,
              ).filter(meets);
              if (!edgePieces.length && !edgeCaps.length)
                throw fail(
                  index,
                  'no_target',
                  `no stroked ink lies on ${what}.`,
                );
              mates++;
              cutLines.push(...edges.lines);
              for (const p of edgePieces) take(p, false);
              for (const p of edgeCaps) take(p, true);
            }
            if (!pieces.length)
              throw fail(index, 'no_target', `no stroked ink lies on ${what}.`);
            const onSome = (ax: number, ay: number, bx: number, by: number) =>
              cutLines.find(
                (l) =>
                  Math.abs(across(l, ax, ay)) <= 0.5 &&
                  Math.abs(across(l, bx, by)) <= 0.5,
              );
            // Pieces that run past an end, or out of the region, are cut
            // there. Only the part between the ends and inside the region goes.
            removePieces(index, pieces, {
              test: (ax, ay, bx, by) => {
                if (!inRegion(op.region, (ax + bx) / 2, (ay + by) / 2))
                  return false;
                if (whole.has(segKey(ax, ay, bx, by))) return true;
                const l = onSome(ax, ay, bx, by);
                if (!l) return false;
                const a = along(l, ax, ay);
                const b = along(l, bx, by);
                if (!(Math.min(a, b) >= -0.5 && Math.max(a, b) <= len + 0.5))
                  return false;
                return pieces.some((p) => spanIsPiece(p, ax, ay, bx, by));
              },
              split: (ax, ay, bx, by) => {
                const l = onSome(ax, ay, bx, by);
                const cuts: number[] = [];
                if (l) {
                  const a = along(l, ax, ay);
                  const b = along(l, bx, by);
                  if (a !== b)
                    cuts.push(...[0, len].map((t) => (t - a) / (b - a)));
                }
                if (op.region)
                  cuts.push(...crossings(op.region, ax, ay, bx, by));
                return cuts;
              },
            });
            const colors = new Set(
              pieces.map((p) => (sheet.strokes[p.stroke] as Stroke).color),
            );
            const kept = outsidePoint(op.region, pieces, sheet);
            if (kept) expect.outside.push({ op: index, ...kept });
            for (const watched of cutLines)
              expect.runs.push({
                op: index,
                line: watched,
                len,
                colors,
                ...(op.region ? { region: op.region } : {}),
              });
            done.push({
              op: index,
              kind: op.op,
              did: `deleted ${what}, cutting ${pieces.length} piece${pieces.length === 1 ? '' : 's'} at its ends${mates ? `, with the other outline${caps ? ' and its end caps' : ''}` : ''}`,
            });
            break;
          } else {
            pieces = piecesInRegion(sheet, op.region as Region, op);
            what = `the ${op.color === undefined ? '' : `${colorHex(op.color)} `}ink${op.layer === undefined ? '' : ` on layer ${op.layer}`} in the region`;
          }
          if (op.region)
            pieces = pieces.filter((p) =>
              segmentMeetsRegion(op.region, p.x0, p.y0, p.x1, p.y1),
            );
          if (!pieces.length)
            throw fail(index, 'no_target', `no stroked ink lies on ${what}.`);
          const kept = outsidePoint(op.region, pieces, sheet);
          if (kept) expect.outside.push({ op: index, ...kept });
          if (op.region && band) {
            const region = op.region;
            const colors = new Set<number>([band.color]);
            // The re-read watches both outlines, and only the part inside
            // the region counts as ink that should be gone.
            for (const outline of [band.a, band.b]) {
              if (!(outline.to > outline.from)) continue;
              expect.runs.push({
                op: index,
                line: {
                  px: outline.line.px + outline.line.ux * outline.from,
                  py: outline.line.py + outline.line.uy * outline.from,
                  ux: outline.line.ux,
                  uy: outline.line.uy,
                },
                len: outline.to - outline.from,
                colors,
                region,
              });
            }
            removePieces(index, pieces, {
              test: (ax, ay, bx, by) =>
                inRegion(region, (ax + bx) / 2, (ay + by) / 2) &&
                pieces.some((p) => spanIsPiece(p, ax, ay, bx, by)),
              split: (ax, ay, bx, by) => crossings(region, ax, ay, bx, by),
            });
          } else if (op.region) {
            const region = op.region;
            removePieces(index, pieces, {
              test: (ax, ay, bx, by) =>
                inRegion(region, (ax + bx) / 2, (ay + by) / 2),
              split: (ax, ay, bx, by) => crossings(region, ax, ay, bx, by),
            });
          } else removePieces(index, pieces);
          done.push({
            op: index,
            kind: op.op,
            did: `deleted ${pieces.length} pieces: ${what}`,
          });
          break;
        }
        // restyle_run
        const b = band as Band;
        const delta = (op.width - b.width) / 2;
        // Outline a sits at -sign*w/2 across the centre line, b at +sign*w/2.
        const nx = -b.centre.uy;
        const ny = b.centre.ux;
        const shiftA: [number, number] = [
          -b.sign * nx * delta,
          -b.sign * ny * delta,
        ];
        const shiftB: [number, number] = [
          b.sign * nx * delta,
          b.sign * ny * delta,
        ];
        // Pipe ends are often cut at an angle: an outline's end may lie up to
        // a band width beyond the stretch both outlines share.
        const slack = b.width + 0.3;
        const within = (x: number, y: number) => {
          const t = along(b.centre, x, y);
          return t >= b.from - slack && t <= b.to + slack;
        };
        const onLine = (l: Line, x: number, y: number) =>
          Math.abs(across(l, x, y)) <= 0.3;
        // A fillet on an outline, and the straight run past it, move with the
        // band. A fillet that sits wholly outside the region is not among them.
        const bends = bendsOf(sheet, b, shiftA, shiftB, op.region);
        const onBend = (x: number, y: number) =>
          bends.arcs.some((arc) => onBendArc(arc, x, y)) ||
          bends.lines.some((line) => onBendLine(line, x, y));
        const radial = (
          x: number,
          y: number,
        ): readonly [number, number] | null => {
          for (const arc of bends.arcs) {
            if (!onBendArc(arc, x, y)) continue;
            const dist = Math.hypot(x - arc.cx, y - arc.cy) || 1;
            return [
              ((x - arc.cx) / dist) * arc.grow,
              ((y - arc.cy) / dist) * arc.grow,
            ];
          }
          for (const line of bends.lines)
            if (onBendLine(line, x, y)) return line.shift;
          return null;
        };
        const move = (
          x: number,
          y: number,
        ): readonly [number, number] | null => {
          if (!inRegion(op.region, x, y)) return null;
          if (within(x, y) && onLine(b.a.line, x, y)) return shiftA;
          if (within(x, y) && onLine(b.b.line, x, y)) return shiftB;
          return radial(x, y);
        };
        // A piece of an outline that runs out of the region breaks at its
        // edge, so only the part inside changes. The same cut applies to a
        // fillet and to the run beyond it.
        const region = op.region;
        const onEditable = (x: number, y: number) =>
          (within(x, y) &&
            (onLine(b.a.line, x, y) || onLine(b.b.line, x, y))) ||
          onBend(x, y);
        const split = region
          ? (ax: number, ay: number, bx: number, by: number): number[] => {
              const sameArc = bends.arcs.some(
                (arc) => onBendArc(arc, ax, ay) && onBendArc(arc, bx, by),
              );
              if (!onEditable(ax, ay) && !onEditable(bx, by) && !sameArc)
                return [];
              return crossings(region, ax, ay, bx, by).filter((t) => {
                const x = ax + (bx - ax) * t;
                const y = ay + (by - ay) * t;
                return onEditable(x, y) || sameArc;
              });
            }
          : null;
        // Measure the result where the band is inside the region.
        let measureAt = (b.from + b.to) / 2;
        if (region) {
          let bestRun = 0;
          let runStart: number | null = null;
          const step = Math.max(0.5, (b.to - b.from) / 400);
          for (let t = b.from; t <= b.to + step; t += step) {
            const inside =
              t <= b.to &&
              inRegion(
                region,
                b.centre.px + b.centre.ux * t,
                b.centre.py + b.centre.uy * t,
              );
            if (inside && runStart === null) runStart = t;
            if (!inside && runStart !== null) {
              if (t - runStart > bestRun) {
                bestRun = t - runStart;
                measureAt = (runStart + t - step) / 2;
              }
              runStart = null;
            }
          }
        }
        if (Math.abs(delta) < 0.005) {
          done.push({
            op: index,
            kind: op.op,
            did: `already ${b.width.toFixed(2)} pt wide; nothing to change`,
          });
          break;
        }
        // The box the band's stretch covers.
        const ends = [b.from, b.to].flatMap((t) =>
          [b.a.line, b.b.line].map((l) => {
            const x = b.centre.px + b.centre.ux * t;
            const y = b.centre.py + b.centre.uy * t;
            const off = across(l, x, y);
            return [x + l.uy * off, y - l.ux * off] as const;
          }),
        );
        const bx0 = Math.min(...ends.map((e) => e[0])) - 1;
        const bx1 = Math.max(...ends.map((e) => e[0])) + 1;
        const by0 = Math.min(...ends.map((e) => e[1])) - 1;
        const by1 = Math.max(...ends.map((e) => e[1])) + 1;
        // Fillets and the runs past them sit outside the straight stretch.
        // The stroke search covers them; fills stay in the stretch's box.
        const pad = Math.abs(delta) + 2;
        let sx0 = bx0;
        let sy0 = by0;
        let sx1 = bx1;
        let sy1 = by1;
        const cover = (x: number, y: number) => {
          sx0 = Math.min(sx0, x - pad);
          sy0 = Math.min(sy0, y - pad);
          sx1 = Math.max(sx1, x + pad);
          sy1 = Math.max(sy1, y + pad);
        };
        for (const arc of bends.arcs) {
          cover(arc.cx - arc.radius, arc.cy - arc.radius);
          cover(arc.cx + arc.radius, arc.cy + arc.radius);
        }
        for (const line of bends.lines) {
          cover(
            line.line.px + line.line.ux * line.from,
            line.line.py + line.line.uy * line.from,
          );
          cover(
            line.line.px + line.line.ux * line.to,
            line.line.py + line.line.uy * line.to,
          );
        }
        // Which paints hold a corner that moves: the band's own outlines, and
        // lines of its colour or layer that end on an outline (branches).
        const touched = new Set<number>();
        const cornerSeen = new Set<string>();
        segIndex(sheet).near(sx0, sy0, sx1, sy1, (piece) => {
          const s = sheet.strokes[piece.stroke] as Stroke;
          if (s.color !== b.color && s.layer !== b.layer) return;
          if (split?.(piece.x0, piece.y0, piece.x1, piece.y1).length) {
            touched.add(traced.strokePaint[piece.stroke] as number);
            styles.add(styleKey(s));
            grow(piece.x0, piece.y0, Math.abs(delta) + 1);
            grow(piece.x1, piece.y1, Math.abs(delta) + 1);
            cornerSeen.add(`${piece.stroke}|cut|${piece.x0}|${piece.y0}`);
          }
          for (const [x, y] of [
            [piece.x0, piece.y0],
            [piece.x1, piece.y1],
          ] as const) {
            if (!move(x, y)) continue;
            touched.add(traced.strokePaint[piece.stroke] as number);
            cornerSeen.add(`${piece.stroke}|${x}|${y}`);
            grow(x, y, Math.abs(delta) + 1);
            styles.add(styleKey(s));
          }
        });
        const corners = cornerSeen.size;
        // Fills of the band's layer whose edges may lie on an outline.
        sheet.fills.forEach((f, i) => {
          if (f.layer !== b.layer) return;
          if (f.x1 < bx0 || f.x0 > bx1 || f.y1 < by0 || f.y0 > by1) return;
          touched.add(traced.fillPaint[i] as number);
          grow(f.x0, f.y0, Math.abs(delta) + 1);
          grow(f.x1, f.y1, Math.abs(delta) + 1);
        });
        for (const paint of touched)
          paintPlan(paint).moves.push({ op: index, move, split });
        const span = region ? insideLength(b, region) : b.to - b.from;
        expect.bands.push({
          op: index,
          band: b,
          width: op.width,
          at: measureAt,
          outside: outsideAt(b, region),
        });
        done.push({
          op: index,
          kind: op.op,
          did: `${colorHex(b.color)} band on ${layerName(sheet, b.layer)} from ${b.width.toFixed(2)} to ${op.width.toFixed(2)} pt between outline centres, over ${span.toFixed(1)} pt; ${corners} corners moved`,
        });
        break;
      }
      case 'add_polyline': {
        const style = polylineOf(sheet, op, index);
        const parts: string[] = [
          'q',
          paintColor(traced.colors, style.color, true),
          `${numberText(style.width / unit)} w`,
          '1 J 1 j',
          style.dash.length
            ? `[${style.dash.map((d) => numberText(d / unit)).join(' ')}] 0 d`
            : '[] 0 d',
        ];
        const tracks: OffsetPoint[][] =
          style.gap === null
            ? [op.points.map(([x, y]) => ({ x, y }))]
            : offsetTracks(op.points, style.gap, op.closed);
        const head = tracks[0]?.[0];
        const drawn: Pt = head ? [head.x, head.y] : (op.points[0] as Pt);
        for (const pts of tracks) {
          const path: string[] = [];
          for (let i = 0; i < pts.length; i++) {
            const p = pts[i] as OffsetPoint;
            path.push(
              i === 0
                ? `${user(p.x, p.y)} m`
                : 'cx1' in p
                  ? `${user(p.cx1, p.cy1)} ${user(p.cx2, p.cy2)} ${user(p.x, p.y)} c`
                  : `${user(p.x, p.y)} l`,
            );
            grow(p.x, p.y, style.width + (style.gap ?? 0));
            if ('cx1' in p) {
              grow(p.cx1, p.cy1, style.width + (style.gap ?? 0));
              grow(p.cx2, p.cy2, style.width + (style.gap ?? 0));
            }
          }
          parts.push(`${path.join(' ')}${op.closed ? ' h' : ''} S`);
        }
        parts.push('Q');
        additions.push(parts.join('\n'));
        addColors.add(style.color);
        expect.added.push({
          op: index,
          color: style.color,
          first: drawn,
        });
        paths.push({
          op: index,
          kind: op.op,
          points: op.points,
          closed: op.closed,
          gap: style.gap,
          replaced: null,
        });
        const drawnAs =
          style.gap === null
            ? `${op.points.length}-point line in ${colorHex(style.color)}, ${style.width} pt wide`
            : `two outlines ${style.gap.toFixed(2)} pt apart along ${op.points.length} points, stroke ${style.width} pt, in ${colorHex(style.color)}`;
        const dashNote = style.dash.length
          ? `, dash ${style.dash.join('-')}`
          : '';
        done.push({
          op: index,
          kind: op.op,
          did: op.like
            ? `copied from ${pt(...op.like)}: ${drawnAs}${dashNote}`
            : drawnAs,
        });
        break;
      }
      case 'add_arrow': {
        const source = copiedArrow(traced, content, op.like, index);
        let tip: Pt;
        let dir: Pt;
        if (op.along) {
          const run = runThrough(sheet, op.along);
          if (!run)
            throw fail(
              index,
              'no_target',
              `no run through ${pt(...op.along)} to put the arrow on. Give a point on the line, or between a pipe's two outlines.`,
            );
          tip = run.at;
          dir = matchDir(arrowDir(source), run.dir);
        } else {
          tip = op.at as Pt;
          dir = arrowDir(source);
        }
        const placed = placeArrow(source, tip, dir);
        additions.push(drawArrow(placed, user, unit, traced.colors));
        addColors.add(placed.color);
        expect.added.push({
          op: index,
          color: placed.color,
          first: placed.tip,
        });
        for (const p of [placed.tip, placed.left, placed.right])
          grow(p[0], p[1], placed.stroke + 1);
        const size = arrowSize(placed);
        const where = op.along
          ? `along the run at ${pt(...placed.tip)}`
          : `tip at ${pt(...placed.tip)}`;
        done.push({
          op: index,
          kind: op.op,
          did: `copied from ${pt(...op.like)}: ${colorHex(placed.color)} arrow ${size.length.toFixed(1)} pt long, ${where}`,
        });
        break;
      }
      case 'add_cloud': {
        const parts: string[] = [
          'q',
          paintColor(traced.colors, op.color, true),
          `${numberText(op.width / unit)} w`,
          '1 J 1 j',
          '[] 0 d',
        ];
        const bumps = cloudPath(op.points, op.arc);
        const first = bumps[0] as number[];
        const path = [`${user(first[0] as number, first[1] as number)} m`];
        for (const b of bumps) {
          path.push(
            `${user(b[2] as number, b[3] as number)} ${user(b[4] as number, b[5] as number)} ${user(b[6] as number, b[7] as number)} c`,
          );
          for (let k = 0; k < 8; k += 2)
            grow(b[k] as number, b[k + 1] as number, op.width + op.arc);
        }
        parts.push(`${path.join(' ')} h S`);
        parts.push('Q');
        additions.push(parts.join('\n'));
        addColors.add(op.color);
        expect.added.push({
          op: index,
          color: op.color,
          first: op.points[0] as Pt,
        });
        done.push({
          op: index,
          kind: op.op,
          did: `cloud in ${colorHex(op.color)}, ${op.width} pt wide`,
        });
        break;
      }
      case 'remove_annotations':
        removeAnnots.push({ op: index, test: op });
        break;
      case 'highlight_text':
        // After every operation, so a label rewritten later is sized right.
        highlights.push({ op: index, test: op });
        break;
      case 'delete_markup': {
        const { region, color } = op;
        const pieces = piecesInRegion(sheet, region, { color });
        if (pieces.length) {
          const kept = outsidePoint(region, pieces, sheet);
          if (kept) expect.outside.push({ op: index, ...kept });
          removePieces(index, pieces, {
            test: (ax, ay, bx, by) =>
              inRegion(region, (ax + bx) / 2, (ay + by) / 2),
            split: (ax, ay, bx, by) => crossings(region, ax, ay, bx, by),
          });
        }
        // Text in a real font, every string of it in the colour, its middle
        // inside the region. A label an earlier operation rewrites stays.
        const labels = sheet.labels.filter((l) => {
          if (l.source !== 'text' || edited.has(l)) return false;
          if (!inRegion(region, (l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2))
            return false;
          const shows = traced.shows.get(l);
          return !!shows?.length && shows.every((sh) => sh.fill === color);
        });
        for (const l of labels)
          rewriteLabel(index, l, '', pt((l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2));
        markups.push({
          op: index,
          color,
          pieces: pieces.length,
          labels: labels.length,
        });
        removeAnnots.push({
          op: index,
          test: { op: 'remove_annotations', color, region },
          markup: true,
        });
        break;
      }
      case 'erase_ink': {
        const { pictures, pixels } = ink.inside(op.region);
        if (pixels > MAX_INK_PIXELS)
          throw fail(
            index,
            'not_editable',
            `the region meets ${pictures.length} pictures with ${pixels} pixels together; the limit is ${MAX_INK_PIXELS}. Give a smaller region.`,
          );
        const before = new Set(ink.changes.keys());
        const took = ink.erase(
          op.region,
          op.color,
          op.within,
          (object) => {
            uses ??= formUse(doc);
            return (
              (uses.drawn.get(object) ?? 1) > 1 ||
              sheet.pictures.filter((p) => p.object === object).length > 1
            );
          },
          (why) => fail(index, 'not_editable', why),
        );
        const unread = took.unread
          ? ` ${took.unread} picture${took.unread === 1 ? '' : 's'} there could not be read.`
          : '';
        if (!took.pixels)
          throw fail(
            index,
            'no_target',
            `${pictures.length ? `the pictures in the region hold no ${colorHex(op.color)} ink` : 'no picture is drawn in the region'}.${took.seen.length ? ` They hold ${took.seen.map(colorHex).join(', ')}.` : ''}${unread} Ink drawn as lines is deleted with delete_run or delete_markup.`,
          );
        for (const object of ink.changes.keys())
          if (!before.has(object)) inkOps.set(object, index);
        const boxOf = (b: [number, number, number, number]) =>
          b.map(Math.round).join(',');
        const shown = took.pieces.slice(0, 8).map(boxOf).join(' and ');
        const more = took.pieces.length - 8;
        done.push({
          op: index,
          kind: op.op,
          did: `cleared the ${colorHex(op.color)} ink in the region from ${took.pictures} picture${took.pictures === 1 ? '' : 's'}: ${took.pieces.length} piece${took.pieces.length === 1 ? '' : 's'} at ${shown}${more > 0 ? ` and ${more} smaller` : ''}, about ${took.width.toFixed(2)} pt wide; ${
            took.cuts.length
              ? `it goes on past the region at ${took.cuts
                  .slice(0, 12)
                  .map((c) => pt(...c))
                  .join(
                    ' and ',
                  )}${took.cuts.length > 12 ? ` and ${took.cuts.length - 12} more places` : ''}`
              : 'none of it goes on past the region'
          }.${unread}`,
        });
        break;
      }
      case 'reroute': {
        const like: Pt = op.like ??
          op.at ?? [
            ((op.from?.[0] ?? 0) + (op.to?.[0] ?? 0)) / 2,
            ((op.from?.[1] ?? 0) + (op.to?.[1] ?? 0)) / 2,
          ];
        const target: Op = {
          op: 'delete_run',
          gap: op.gap,
          ...(op.at ? { at: op.at } : { from: op.from as Pt, to: op.to as Pt }),
          ...(op.region ? { region: op.region } : {}),
          ...(op.color !== undefined ? { color: op.color } : {}),
          ...(op.layer !== undefined ? { layer: op.layer } : {}),
        };
        const draw: Op = {
          op: 'add_polyline',
          points: op.points,
          like,
          closed: false,
          ...(op.width !== undefined ? { width: op.width } : {}),
          ...(op.dash !== undefined ? { dash: op.dash } : {}),
          ...(op.spacing !== undefined ? { gap: op.spacing } : {}),
        };
        const before = done.length;
        const band = op.at
          ? findBand(sheet, op.at, op, op.region, op.gap)
          : null;
        applyOne(index, target);
        applyOne(index, draw);
        const path = paths.at(-1) as NewPath;
        path.kind = 'reroute';
        path.replaced = {
          from: band ? pointOn(band.centre, band.from) : (op.from as Pt),
          to: band ? pointOn(band.centre, band.to) : (op.to as Pt),
          ...(op.region ? { region: op.region } : {}),
        };
        const did = done.splice(before).map((row) => row.did);
        done.push({ op: index, kind: 'reroute', did: did.join('; ') });
        break;
      }
    }
  };
  for (let index = 0; index < ops.length; index++)
    applyOne(index, ops[index] as Op);

  // Paths: one rewrite per painted path, with every operation on it.
  for (const [paint, p] of paints) {
    const start = traced.start[paint] as number;
    const end = traced.end[paint] as number;
    const ctm = traced.ctm[paint] as Matrix;
    const where = traced.where[paint] ?? null;
    const keys = p.removes.flatMap((r) => [...r.keys]);
    const removeSet = new Set(keys);
    const tests = p.removes.flatMap((r) => (r.test ? [r.test] : []));
    const edit: PathEdit = {};
    if (removeSet.size || tests.length)
      edit.remove = (ax, ay, bx, by) =>
        removeSet.has(segKey(ax, ay, bx, by)) ||
        tests.some((t) => t(ax, ay, bx, by));
    if (p.moves.length)
      edit.move = (x, y) => {
        const shifts: Array<{ op: number; v: readonly [number, number] }> = [];
        for (const m of p.moves) {
          const v = m.move(x, y);
          if (v) shifts.push({ op: m.op, v });
        }
        if (!shifts.length) return null;
        const combined = combineShifts(shifts.map((s) => s.v));
        if (!combined)
          throw fail(
            (shifts[1] ?? shifts[0])?.op ?? 0,
            'not_editable',
            'two operations move the same outline corner differently.',
          );
        return combined;
      };
    const splits = [
      ...p.moves.map((m) => m.split),
      ...p.removes.map((r) => r.split ?? null),
    ].filter((f) => f !== null);
    if (splits.length)
      edit.split = (ax, ay, bx, by) => splits.flatMap((f) => f(ax, ay, bx, by));
    const result = rebuildPath(bytesOf(where).subarray(start, end), ctm, edit);
    const op = p.removes[0]?.op ?? p.moves[0]?.op ?? 0;
    if (!result)
      throw fail(
        op,
        'not_editable',
        'a path to change is not a plain drawn path (it clips or holds other operators).',
      );
    edits.push({ start, end, text: result.text, op, where });
  }

  // Comments.

  let pageDict: Dict | null = null;
  const annots = doc.array(page.dict.get('Annots'));
  expect.annotsBefore = annots.length;
  if (removeAnnots.length) {
    const removed = new Set<number>();
    const counts = new Map<number, number>();
    const base2 = baseMatrix(page).matrix;
    for (const entry of annots) {
      const a = doc.dict(entry);
      if (!a || !(entry instanceof Ref)) continue;
      const subtype = a.get('Subtype');
      const kind = subtype instanceof Name ? subtype.name : '';
      if (['Link', 'Widget', 'Popup'].includes(kind)) continue;
      // The text a CAD program kept for its stroke fonts is the drawing's.
      if (/SHX/i.test(doc.text(a.get('T')) ?? '')) continue;
      const rect = doc.numbers(a.get('Rect'));
      const c = doc.numbers(a.get('C'));
      const colour =
        c.length === 3
          ? (Math.round((c[0] as number) * 255) << 16) |
            (Math.round((c[1] as number) * 255) << 8) |
            Math.round((c[2] as number) * 255)
          : c.length === 1
            ? Math.round((c[0] as number) * 255) * 0x10101
            : null;
      for (const { op, test } of removeAnnots) {
        if (
          test.subtypes &&
          !test.subtypes.some((s) => s.toLowerCase() === kind.toLowerCase())
        )
          continue;
        if (
          test.subject !== undefined &&
          (doc.text(a.get('Subj')) ?? '').toLowerCase() !==
            test.subject.toLowerCase()
        )
          continue;
        if (test.color !== undefined) {
          if (colour === null) continue;
          const close = [16, 8, 0].every(
            (sh) =>
              Math.abs(
                ((colour >> sh) & 255) - (((test.color as number) >> sh) & 255),
              ) <= 2,
          );
          if (!close) continue;
        }
        if (test.region) {
          if (rect.length !== 4) continue;
          const [ax, ay, bx, by] = rect as [number, number, number, number];
          const cx = (ax + bx) / 2;
          const cy = (ay + by) / 2;
          const X = base2[0] * cx + base2[2] * cy + base2[4];
          const Y = base2[1] * cx + base2[3] * cy + base2[5];
          if (!inRegion(test.region, X, Y)) continue;
        }
        removed.add(entry.num);
        counts.set(op, (counts.get(op) ?? 0) + 1);
        break;
      }
    }
    // A pop-up note goes with the comment it belongs to.
    const owners = removed.size;
    for (const entry of annots) {
      const a = doc.dict(entry);
      const parent = a?.get('Parent');
      if (
        entry instanceof Ref &&
        parent instanceof Ref &&
        removed.has(parent.num)
      )
        removed.add(entry.num);
    }
    for (const { op, test, markup } of removeAnnots) {
      if (markup) continue;
      const n = counts.get(op) ?? 0;
      if (!n)
        throw fail(
          op,
          'no_target',
          'no comment on the page matches; run `drawing-axi info <file.pdf>` and look at the notes.',
        );
      done.push({
        op,
        kind: 'remove_annotations',
        did: `removed ${n} comment${n === 1 ? '' : 's'}${test.subtypes ? ` of type ${test.subtypes.join(', ')}` : ''}${test.color === undefined ? '' : ` in ${colorHex(test.color)}`}`,
      });
    }
    const popups = removed.size - owners;
    const last = done.findLast((d) => d.kind === 'remove_annotations');
    if (last && popups)
      last.did += `, and their ${popups} pop-up note${popups === 1 ? '' : 's'}`;
    for (const m of markups) {
      const comments = counts.get(m.op) ?? 0;
      if (!m.pieces && !m.labels && !comments)
        throw fail(
          m.op,
          'no_target',
          `nothing in ${colorHex(m.color)} lies in the region: no stroked ink, no text in a real font and no comment. \`drawing-axi layers <file.pdf> --split\` prints the colours with ink.`,
        );
      const what = [
        m.pieces ? `${m.pieces} piece${m.pieces === 1 ? '' : 's'} of ink` : '',
        m.labels ? `${m.labels} label${m.labels === 1 ? '' : 's'}` : '',
        comments ? `${comments} comment${comments === 1 ? '' : 's'}` : '',
      ].filter(Boolean);
      done.push({
        op: m.op,
        kind: 'delete_markup',
        did: `deleted the ${colorHex(m.color)} markup in the region: ${what.join(', ')}`,
      });
    }
    expect.annots = removed;
    if (removed.size) {
      pageDict = new Map(page.dict);
      const left = annots.filter(
        (e) => !(e instanceof Ref && removed.has(e.num)),
      );
      if (left.length) pageDict.set('Annots', left);
      else pageDict.delete('Annots');
    }
    // Labels read from the removed comments.
    for (const l of sheet.labels)
      if (l.source !== 'text')
        for (const entry of annots)
          if (entry instanceof Ref && removed.has(entry.num)) {
            const a = doc.dict(entry);
            const raw = doc.text(a?.get('Contents')) ?? '';
            if (raw && raw === l.raw) expect.goneLabels.add(l);
          }
  }

  // Forms first: each edited form is written where it is or as a copy for
  // the one drawing edited, which leaves edits to the page's own content.
  let maxNum = doc.objectNumbers().reduce((m, v) => Math.max(m, v), 0);
  const { pageEdits, pageNames } = writeForms(
    doc,
    edits,
    changes,
    () => ++maxNum,
  );
  edits.length = 0;
  edits.push(...pageEdits);
  if (pageNames.size) {
    if (page.num < 0)
      throw new AxiError(
        'not_editable',
        'The edit is inside a reused block (a form) drawn more than once, and the page is not an object of its own in this file, so it cannot be pointed at a copy of the block.',
      );
    pageDict ??= new Map(page.dict);
    pageDict.set('Resources', withForms(doc, page.resources, pageNames));
  }
  // Pictures an operation cleared ink from, each under its own number.
  for (const change of ink.changes.values()) {
    const made = pictureObjects(doc, change, maxNum + 1);
    if (made.mask) changes.set(++maxNum, made.mask);
    changes.set(change.object, made.picture);
    expect.ink.push({ ...change, op: inkOps.get(change.object) ?? 0 });
  }
  // Content: byte edits, then the additions after everything else.
  orderEdits(content, 0, edits);
  const shared = otherPagesUsing(doc, page, parts);
  if (shared && (edits.length || additions.length))
    throw new AxiError(
      'not_editable',
      'Another page draws the same content stream; editing it would change both pages.',
    );
  let contents: Obj[] | null = null;
  const crosses = edits.some(
    (e) =>
      !parts.some(
        (p) => e.start >= p.start && e.end <= p.start + p.data.length,
      ),
  );
  if (edits.length) {
    if (crosses || parts.some((p) => p.num < 0)) {
      const num = ++maxNum;
      changes.set(num, new NewStream(new Map(), splice(content, 0, edits)));
      contents = [new Ref(num, 0)];
    } else {
      for (const p of parts) {
        const mine = edits.filter(
          (e) => e.start >= p.start && e.end <= p.start + p.data.length,
        );
        if (!mine.length) continue;
        changes.set(
          p.num,
          new NewStream(p.stream.dict, splice(p.data, p.start, mine)),
        );
      }
    }
  }
  if (additions.length) {
    const before = ++maxNum;
    const after = ++maxNum;
    changes.set(before, new NewStream(new Map(), Buffer.from('q\n', 'latin1')));
    changes.set(
      after,
      new NewStream(
        new Map(),
        Buffer.from(`\nQ\n${additions.join('\n')}\n`, 'latin1'),
      ),
    );
    const own = contents ?? parts.map((p) => new Ref(p.num, 0));
    contents = [new Ref(before, 0), ...own, new Ref(after, 0)];
  }
  if (contents) {
    pageDict ??= new Map(page.dict);
    pageDict.set('Contents', contents);
  }
  // Highlight comments, each over its label as this edit leaves it.
  const added: Ref[] = [];
  for (const { op: index, test } of highlights) {
    const { found, near } = labelsAt(sheet, test.at, undefined);
    const named = found.filter(
      (l) =>
        test.text === undefined ||
        l.text.trim() === test.text ||
        rewritten.get(l)?.value.trim() === test.text,
    );
    const label = named[0];
    if (!label) {
      const hint = near
        ? ` The nearest label is "${near.text}" at ${pt((near.x0 + near.x1) / 2, (near.y0 + near.y1) / 2)}.`
        : '';
      throw fail(
        index,
        'no_target',
        `no label${test.text === undefined ? '' : ` reading "${test.text}"`} within 1.5 points of ${pt(...test.at)}.${hint}`,
      );
    }
    const now = rewritten.get(label);
    if (now && !now.value.trim())
      throw fail(
        index,
        'not_editable',
        'another operation removes this label, so there is nothing to highlight.',
      );
    let { x0, y0, x1, y1 } = label;
    // A rewritten label runs on, or stops short, along its baseline.
    const first = traced.shows.get(label)?.[0];
    if (first) {
      const m = first.matrix;
      const stretch = Math.hypot(m[0], m[1]) || 1;
      const ux = m[0] / stretch;
      const uy = m[1] / stretch;
      let by = now?.grow ?? 0;
      // A font the file gives no widths for is read at half the font size a
      // letter, and its letters are often wider: cover a wide letter each.
      if (first.font.guessed) {
        const length = (x1 - x0) * Math.abs(ux) + (y1 - y0) * Math.abs(uy);
        const letters = [...(now ? now.value : label.text).trim()].length;
        const wide = letters * 0.72 * first.size * first.scale * stretch;
        by = Math.max(by, wide - length);
      }
      if (ux >= 0) x1 += ux * by;
      else x0 += ux * by;
      if (uy >= 0) y1 += uy * by;
      else y0 += uy * by;
    }
    const pad = 1;
    const corners: Pt[] = [
      [x0 - pad, y0 - pad],
      [x1 + pad, y0 - pad],
      [x0 - pad, y1 + pad],
      [x1 + pad, y1 + pad],
    ];
    const quad = corners.flatMap(([x, y]) => [
      toUser[0] * x + toUser[2] * y + toUser[4],
      toUser[1] * x + toUser[3] * y + toUser[5],
    ]);
    const xs = quad.filter((_, i) => i % 2 === 0);
    const ys = quad.filter((_, i) => i % 2 === 1);
    const rect = [
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs),
      Math.max(...ys),
    ];
    const rgbOf = [16, 8, 0].map(
      (sh) => Math.round((((test.color >> sh) & 255) / 255) * 1000) / 1000,
    );
    // Its look, so every viewer shows it the same: the colour multiplied
    // over the page, which leaves the letters readable.
    const look = ++maxNum;
    changes.set(
      look,
      new NewStream(
        new Map<string, Obj>([
          ['Type', new Name('XObject')],
          ['Subtype', new Name('Form')],
          ['BBox', rect],
          [
            'Resources',
            new Map<string, Obj>([
              [
                'ExtGState',
                new Map<string, Obj>([
                  ['M', new Map<string, Obj>([['BM', new Name('Multiply')]])],
                ]),
              ],
            ]),
          ],
        ]),
        Buffer.from(
          `/M gs ${rgbOf.map(numberText).join(' ')} rg ${quad
            .slice(0, 2)
            .map(numberText)
            .join(' ')} m ${quad.slice(2, 4).map(numberText).join(' ')} l ${quad
            .slice(6, 8)
            .map(numberText)
            .join(
              ' ',
            )} l ${quad.slice(4, 6).map(numberText).join(' ')} l h f\n`,
          'latin1',
        ),
      ),
    );
    const num = ++maxNum;
    changes.set(
      num,
      new Map<string, Obj>([
        ['Type', new Name('Annot')],
        ['Subtype', new Name('Highlight')],
        ['Rect', rect],
        ['QuadPoints', quad],
        ['C', rgbOf],
        ['F', 4],
        ['AP', new Map<string, Obj>([['N', new Ref(look, 0)]])],
      ]),
    );
    added.push(new Ref(num, 0));
    expect.highlights.push({ op: index, num });
    for (const [x, y] of corners) grow(x, y);
    const shown = now ? now.value : label.text.trim();
    done.push({
      op: index,
      kind: 'highlight_text',
      did: `highlighted "${shown}" at ${pt((label.x0 + label.x1) / 2, (label.y0 + label.y1) / 2)} in ${colorHex(test.color)}`,
    });
  }
  if (added.length) {
    const list = pageDict
      ? pageDict.has('Annots')
        ? doc.array(pageDict.get('Annots'))
        : []
      : annots;
    pageDict ??= new Map(page.dict);
    pageDict.set('Annots', [...list, ...added]);
  }
  if (pageDict) {
    if (page.num < 0)
      throw new AxiError(
        'not_editable',
        'The page is not an object of its own in this file, so it cannot be rewritten.',
      );
    changes.set(page.num, pageDict);
  }
  // Everything a changed path draws counts as changed ink for the check.
  sheet.strokes.forEach((s, i) => {
    if (
      !paints.has(traced.strokePaint[i] as number) &&
      !glyphPaints.has(traced.strokePaint[i] as number)
    )
      return;
    styles.add(styleKey(s));
    for (let k = 0; k + 1 < s.pts.length; k += 2)
      grow(s.pts[k] as number, s.pts[k + 1] as number, 1);
  });
  done.sort((a, b) => a.op - b.op);
  return {
    changes,
    done,
    paths,
    expect,
    touched: new Set([...paints.keys(), ...glyphPaints]),
    edited,
    area,
    styles,
    addColors,
    appended: additions.length > 0,
  };
}

/** The arrow at `at`, from a drawn head or from a filled triangle with no stroke. */
function copiedArrow(
  traced: Traced,
  content: Uint8Array,
  at: Pt,
  index: number,
): Arrow {
  const drawn = arrowNear(traced.sheet, at);
  if (drawn) return drawn;
  let best: { d: number; arrow: Arrow } | null = null;
  const fills = traced.sheet.fills;
  for (let i = 0; i < fills.length; i++) {
    const fill = fills[i];
    if (!fill) continue;
    const paint = traced.fillPaint[i] as number;
    if (paint < 0 || traced.depth[paint] !== 0) continue;
    const x = Math.max(fill.x0, Math.min(at[0], fill.x1));
    const y = Math.max(fill.y0, Math.min(at[1], fill.y1));
    if (Math.hypot(at[0] - x, at[1] - y) > ARROW_REACH) continue;
    const start = traced.start[paint];
    const end = traced.end[paint];
    const ctm = traced.ctm[paint];
    if (start === undefined || end === undefined || !ctm) continue;
    const polys = straightPolygons(content.subarray(start, end), ctm);
    if (!polys) continue;
    for (const poly of polys) {
      const arrow = arrowFromPolygon(poly, fill.color);
      if (!arrow) continue;
      const d = arrowDistance(at, arrow);
      if (d <= ARROW_REACH && (!best || d < best.d)) best = { d, arrow };
    }
  }
  if (best) return best.arrow;
  throw fail(
    index,
    'no_target',
    `no arrow within ${ARROW_REACH} points of ${pt(...at)}. An arrow is a short triangular head, filled or drawn as two strokes.`,
  );
}

/** The head as content operators, in sheet points turned into the file's space. */
function drawArrow(
  arrow: Arrow,
  user: (x: number, y: number) => string,
  unit: number,
  colors: ReadonlyMap<number, string>,
): string {
  const parts = [
    'q',
    paintColor(colors, arrow.color, true),
    ...(arrow.filled ? [paintColor(colors, arrow.color, false)] : []),
    `${numberText(Math.max(arrow.stroke, 0) / unit)} w`,
    '1 J 1 j',
    arrow.dash.length
      ? `[${arrow.dash.map((d) => numberText(d / unit)).join(' ')}] 0 d`
      : '[] 0 d',
  ];
  if (arrow.closed) {
    parts.push(
      `${user(...arrow.tip)} m ${user(...arrow.left)} l ${user(...arrow.right)} l ${arrow.filled ? 'b' : 's'}`,
    );
  } else {
    parts.push(`${user(...arrow.tip)} m ${user(...arrow.left)} l S`);
    parts.push(`${user(...arrow.tip)} m ${user(...arrow.right)} l S`);
  }
  parts.push('Q');
  return parts.join('\n');
}

/** Colour, stroke, dash and outline gap for a new line, copied from `like` when set. */
function polylineOf(
  sheet: Sheet,
  op: Extract<Op, { op: 'add_polyline' }>,
  index: number,
): { color: number; width: number; dash: number[]; gap: number | null } {
  const copied = op.like ? runAt(sheet, op.like) : null;
  if (op.like && !copied)
    throw fail(
      index,
      'no_target',
      `no line or two-line pipe runs through ${pt(...op.like)}. Give a point on the line, or between its two outlines.`,
    );
  const color = op.color ?? copied?.color;
  if (color === undefined)
    throw fail(index, 'not_editable', 'the line has no colour to draw with.');
  return {
    color,
    width: op.width ?? (copied && copied.width > 0 ? copied.width : 0.5),
    dash: op.dash ?? copied?.dash ?? [],
    gap: op.gap !== undefined ? op.gap : (copied?.gap ?? null),
  };
}

/**
 * One move for a corner that lies on several moved outlines: each shift
 * pushes the corner along its outline's normal by its length, so the corner
 * goes where the moved outlines meet. Shifts along one normal, as where a
 * pipe changes size at a corner both sections share, are averaged: a short
 * taper, like a reducer. Null when the outlines cannot all hold.
 */
export function combineShifts(
  shifts: ReadonlyArray<readonly [number, number]>,
): [number, number] | null {
  const classes: Array<{ nx: number; ny: number; sum: number; n: number }> = [];
  for (const [dx, dy] of shifts) {
    const a = Math.hypot(dx, dy);
    if (!a) continue;
    const nx = dx / a;
    const ny = dy / a;
    const same = classes.find((c) => Math.abs(c.nx * ny - c.ny * nx) <= 0.05);
    if (same) {
      same.sum += a * Math.sign(same.nx * nx + same.ny * ny);
      same.n++;
    } else classes.push({ nx, ny, sum: a, n: 1 });
  }
  const lines = classes.map((c) => ({ nx: c.nx, ny: c.ny, a: c.sum / c.n }));
  const first = lines[0];
  if (!first) return null;
  let v: [number, number] = [first.nx * first.a, first.ny * first.a];
  const other = lines[1];
  if (other) {
    const det = first.nx * other.ny - first.ny * other.nx;
    v = [
      (first.a * other.ny - first.ny * other.a) / det,
      (first.nx * other.a - first.a * other.nx) / det,
    ];
  }
  for (const l of lines)
    if (Math.abs(v[0] * l.nx + v[1] * l.ny - l.a) > 0.05) return null;
  return v;
}

function otherPagesUsing(
  doc: PdfDocument,
  page: Page,
  parts: ContentPart[],
): boolean {
  const mine = new Set(parts.map((p) => p.num).filter((n) => n >= 0));
  for (const other of doc.pages()) {
    if (other === page) continue;
    const c = other.dict.get('Contents');
    const list = c instanceof Ref ? [c, ...doc.array(c)] : doc.array(c);
    for (const r of list) if (r instanceof Ref && mine.has(r.num)) return true;
  }
  return false;
}

// ---- checking --------------------------------------------------------------

/** A stroke as a number, from its style and every coordinate's bits. */
function strokeHash(s: Stroke): number {
  let h = 2166136261;
  const mix = (v: number) => {
    h ^= v;
    h = Math.imul(h, 16777619);
  };
  mix(s.layer);
  mix(s.color);
  mix(Math.round(s.width * 1000));
  for (let i = 0; i < s.dash.length; i++) mix(s.dash.charCodeAt(i));
  for (const v of s.pts) mix(Math.round(v * 1000));
  return h >>> 0;
}

function fillHash(f: Sheet['fills'][number]): number {
  let h = 2166136261;
  for (const v of [f.layer, f.color, f.x0, f.y0, f.x1, f.y1].map((v) =>
    Math.round(v * 1000),
  )) {
    h ^= v;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const near = (a: Label, b: Label, by: number) =>
  Math.abs(a.x0 - b.x0) <= by &&
  Math.abs(a.y0 - b.y0) <= by &&
  Math.abs(a.x1 - b.x1) <= by &&
  Math.abs(a.y1 - b.y1) <= by;

export interface Checked {
  strokes: number;
  fills: number;
  labels: number;
  comments: number;
  /** The written page, read again. */
  sheet: Sheet;
}

/**
 * How far a restyled band may remeasure from the width that was asked for.
 * A jointed run reads about a percent narrow, and a stroked outline is only
 * located to half its own width. 0.05 pt is the floor the check always had.
 */
/** A point on `pieces` that sits clearly outside `region`, or null. */
function outsidePoint(
  region: Region | undefined,
  pieces: Piece[],
  sheet: Sheet,
): { x: number; y: number; color: number } | null {
  if (!region) return null;
  for (const p of pieces) {
    const stroke = sheet.strokes[p.stroke];
    if (!stroke) continue;
    const len = Math.hypot(p.x1 - p.x0, p.y1 - p.y0);
    if (len < 4) continue;
    const step = 2 / len;
    for (let u = 0.05; u <= 0.95; u += 0.05) {
      const at = (v: number): [number, number] => [
        p.x0 + (p.x1 - p.x0) * v,
        p.y0 + (p.y1 - p.y0) * v,
      ];
      const [x, y] = at(u);
      if (inRegion(region, x, y)) continue;
      const left = u - step;
      const right = u + step;
      if (left > 0 && inRegion(region, ...at(left))) continue;
      if (right < 1 && inRegion(region, ...at(right))) continue;
      return { x, y, color: stroke.color };
    }
  }
  return null;
}

/** How much of the band's stretch lies inside the region, in points. */
function insideLength(band: Band, region: Region): number {
  const step = 0.5;
  let total = 0;
  for (let t = band.from; t < band.to; t += step) {
    const x = band.centre.px + band.centre.ux * t;
    const y = band.centre.py + band.centre.uy * t;
    if (inRegion(region, x, y)) total += Math.min(step, band.to - t);
  }
  return total;
}

/**
 * A centre-line parameter outside the region, far enough from its edge that
 * a width measured there is the untouched pipe, not the step at the boundary.
 */
function outsideAt(band: Band, region: Region | undefined): number | null {
  if (!region) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const outline of [band.a, band.b]) {
    for (const p of outline.pieces) {
      for (const [x, y] of [
        [p.x0, p.y0],
        [p.x1, p.y1],
      ] as const) {
        const t = along(band.centre, x, y);
        if (t < lo) lo = t;
        if (t > hi) hi = t;
      }
    }
  }
  if (!(hi > lo + 8)) return null;
  for (let t = lo + 4; t <= hi - 4; t += 2) {
    const inside = (dt: number) =>
      inRegion(
        region,
        band.centre.px + band.centre.ux * (t + dt),
        band.centre.py + band.centre.uy * (t + dt),
      );
    if (inside(0) || inside(4) || inside(-4)) continue;
    return t;
  }
  return null;
}

/** Whether a stroke of `color` still passes within 0.6 pt of the point. */
function inkCovers(sheet: Sheet, x: number, y: number, color: number): boolean {
  for (const s of sheet.strokes) {
    if (s.color !== color) continue;
    for (let k = 0; k + 3 < s.pts.length; k += 2) {
      const ax = s.pts[k] as number;
      const ay = s.pts[k + 1] as number;
      const bx = s.pts[k + 2] as number;
      const by = s.pts[k + 3] as number;
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 0.05) continue;
      const ux = (bx - ax) / len;
      const uy = (by - ay) / len;
      const proj = (x - ax) * ux + (y - ay) * uy;
      if (proj < -0.5 || proj > len + 0.5) continue;
      const off = Math.abs((x - ax) * -uy + (y - ay) * ux);
      if (off <= 0.6) return true;
    }
  }
  return false;
}

function bandAllowance(width: number, stroke: number): number {
  return Math.max(0.05, width * 0.02, stroke / 2);
}

function outlineStroke(sheet: Sheet, band: Band): number {
  let stroke = 0;
  for (const piece of [...band.a.pieces, ...band.b.pieces]) {
    const s = sheet.strokes[piece.stroke];
    if (s && s.width > stroke) stroke = s.width;
  }
  return stroke;
}

/** Whether a segment overlaps the open middle of a deleted run. */
function runInterior(
  line: Line,
  len: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): boolean {
  if (Math.abs(across(line, ax, ay)) > 0.5) return false;
  if (Math.abs(across(line, bx, by)) > 0.5) return false;
  if (Math.hypot(bx - ax, by - ay) <= 0.05) return false;
  const a = along(line, ax, ay);
  const b = along(line, bx, by);
  return Math.max(a, b) > 0.5 && Math.min(a, b) < len - 0.5;
}

/**
 * How far `ab` sits from the segment, when it lies along that segment.
 * Null when it does not.
 */
function alongPiece(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number | null {
  const len = Math.hypot(x1 - x0, y1 - y0);
  if (len < 0.05) return null;
  const ux = (x1 - x0) / len;
  const uy = (y1 - y0) / len;
  const off = (x: number, y: number) =>
    Math.abs((x - x0) * -uy + (y - y0) * ux);
  const oa = off(ax, ay);
  const ob = off(bx, by);
  if (oa > 0.5 || ob > 0.5) return null;
  const proj = (x: number, y: number) => (x - x0) * ux + (y - y0) * uy;
  const lo = Math.min(proj(ax, ay), proj(bx, by));
  const hi = Math.max(proj(ax, ay), proj(bx, by));
  if (hi < -0.5 || lo > len + 0.5) return null;
  return Math.max(oa, ob);
}

/** How the tested span sits on a piece: the overlap, and how far off it is. */
function overlapAlong(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { off: number; overlap: number; segLen: number; pieceLen: number } | null {
  const off = alongPiece(x0, y0, x1, y1, ax, ay, bx, by);
  if (off === null) return null;
  const pieceLen = Math.hypot(x1 - x0, y1 - y0);
  const segLen = Math.hypot(bx - ax, by - ay);
  if (pieceLen < 0.05) return null;
  const ux = (x1 - x0) / pieceLen;
  const uy = (y1 - y0) / pieceLen;
  const proj = (x: number, y: number) => (x - x0) * ux + (y - y0) * uy;
  const lo = Math.max(0, Math.min(proj(ax, ay), proj(bx, by)));
  const hi = Math.min(pieceLen, Math.max(proj(ax, ay), proj(bx, by)));
  if (!(hi > lo)) return null;
  return { off, overlap: hi - lo, segLen, pieceLen };
}

/**
 * The tested span is this chosen piece, or a real cut of it. A symbol the
 * pipe only crosses can lie along it for a few points; that is not the piece.
 */
function spanIsPiece(
  piece: Piece,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): boolean {
  const hit = overlapAlong(
    piece.x0,
    piece.y0,
    piece.x1,
    piece.y1,
    ax,
    ay,
    bx,
    by,
  );
  if (!hit || hit.off > 0.35) return false;
  if (hit.pieceLen <= hit.segLen + 0.75) return true;
  if (hit.pieceLen <= 8)
    return hit.overlap >= Math.min(hit.pieceLen, hit.segLen) * 0.45;
  if (hit.off <= 0.05 && hit.overlap >= 0.4) return true;
  return hit.segLen >= 6 && hit.overlap >= 6;
}

/** Share of a stroke that runs along `line` between `from` and `to`. */
function runShare(
  sheet: Sheet,
  strokeIndex: number,
  line: Line,
  from: number,
  to: number,
): number {
  const stroke = sheet.strokes[strokeIndex];
  if (!stroke) return 0;
  let total = 0;
  let on = 0;
  for (let k = 0; k + 3 < stroke.pts.length; k += 2) {
    const x0 = stroke.pts[k] as number;
    const y0 = stroke.pts[k + 1] as number;
    const x1 = stroke.pts[k + 2] as number;
    const y1 = stroke.pts[k + 3] as number;
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len < 0.05) continue;
    total += len;
    if (Math.abs(across(line, x0, y0)) > 0.5) continue;
    if (Math.abs(across(line, x1, y1)) > 0.5) continue;
    const a = along(line, x0, y0);
    const b = along(line, x1, y1);
    const lo = Math.max(from, Math.min(a, b));
    const hi = Math.min(to, Math.max(a, b));
    if (hi > lo) on += Math.min(hi - lo, len);
  }
  return total > 0 ? on / total : 0;
}

/**
 * A short piece is the pipe when its stroke is the run, as a dash is.
 * A short piece of a symbol the run passes under is not.
 */
function keepRunPiece(
  sheet: Sheet,
  piece: Piece,
  line: Line,
  from: number,
  to: number,
  cache: Map<string, number>,
): boolean {
  if (Math.hypot(piece.x1 - piece.x0, piece.y1 - piece.y0) >= 6) return true;
  const key = `${piece.stroke}|${line.px.toFixed(2)}|${line.py.toFixed(2)}|${line.ux.toFixed(3)}|${line.uy.toFixed(3)}`;
  let share = cache.get(key);
  if (share === undefined) {
    share = runShare(sheet, piece.stroke, line, from, to);
    cache.set(key, share);
  }
  return share >= 0.5;
}

/**
 * `deleted` when the segment is the run that was removed, `kept` when it
 * belongs to other ink the delete did not take, `new` when nothing explains it.
 */
function runInk(
  was: Sheet,
  before: Traced,
  plan: Plan,
  colors: Set<number>,
  taken: Set<string>,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): 'deleted' | 'kept' | 'new' {
  let deletedOff = Number.POSITIVE_INFINITY;
  let keptOff = Number.POSITIVE_INFINITY;
  was.strokes.forEach((s, i) => {
    if (!colors.has(s.color) || s.dash === BAND) return;
    const paint = before.strokePaint[i] as number;
    for (let k = 0; k + 3 < s.pts.length; k += 2) {
      const x0 = s.pts[k] as number;
      const y0 = s.pts[k + 1] as number;
      const x1 = s.pts[k + 2] as number;
      const y1 = s.pts[k + 3] as number;
      const off = alongPiece(x0, y0, x1, y1, ax, ay, bx, by);
      if (off === null) continue;
      const took = taken.has(segKey(x0, y0, x1, y1));
      if (took && plan.touched.has(paint))
        deletedOff = Math.min(deletedOff, off);
      if (!took || !plan.touched.has(paint)) keptOff = Math.min(keptOff, off);
    }
  });
  // A fixture the run passes under sits on its own ink, even where that
  // ink also grazes the pipe. The closer match is the one that explains it.
  if (keptOff <= deletedOff && keptOff < Number.POSITIVE_INFINITY)
    return 'kept';
  if (deletedOff <= 0.15) return 'deleted';
  if (keptOff < Number.POSITIVE_INFINITY) return 'kept';
  return 'new';
}

/** Read the written file and compare it with the source; throw on any difference not asked for. */
export function verify(
  before: Traced,
  out: Uint8Array,
  pageIndex: number,
  p: Plan,
  pagesBefore: number,
  remaining: () => number = () => Number.POSITIVE_INFINITY,
): Checked {
  const problems: string[] = [];
  let doc: PdfDocument;
  let sheet: Sheet;
  let tracedAfter: Traced;
  try {
    doc = PdfDocument.open(out);
    if (doc.rebuilt) problems.push('the written file needed its index rebuilt');
    tracedAfter = readTraced(doc, pageIndex);
    sheet = tracedAfter.sheet;
  } catch {
    throw new AxiError(
      'verify_failed',
      'The written file could not be read again; nothing was written.',
    );
  }
  const page = doc.pages()[pageIndex];
  const parts = page ? doc.contentParts(page) : [];
  const addedAt =
    p.appended && parts.length
      ? (parts[parts.length - 1] as ContentPart).start
      : Number.POSITIVE_INFINITY;
  // Ink drawn by this edit lives in the stream appended after the drawing.
  // It may cross or meet a run this edit also deletes.
  const addedStroke = (index: number): boolean => {
    const paint = tracedAfter.strokePaint[index] ?? -1;
    if (paint < 0) return false;
    const at = tracedAfter.start[paint];
    return at !== undefined && at >= addedAt;
  };
  if (doc.pages().length !== pagesBefore)
    problems.push('the page count changed');
  const { sheet: was } = before;
  // Strokes and fills the plan did not touch are all still there.
  const counts = new Map<number, number>();
  let kept = 0;
  // Lines read from filled bands are checked through their fills.
  was.strokes.forEach((s, i) => {
    if (s.dash === BAND || p.touched.has(before.strokePaint[i] as number))
      return;
    const h = strokeHash(s);
    counts.set(h, (counts.get(h) ?? 0) + 1);
    kept++;
  });
  const extra: Stroke[] = [];
  for (const s of sheet.strokes) {
    if (s.dash === BAND) continue;
    const h = strokeHash(s);
    const c = counts.get(h);
    if (c) counts.set(h, c - 1);
    else extra.push(s);
  }
  let lost = 0;
  for (const c of counts.values()) lost += c;
  if (lost)
    problems.push(
      `${lost} strokes that no operation touches are gone or moved`,
    );
  const ink = new Map<number, number>();
  for (const s of extra)
    ink.set(strokeHash(s), (ink.get(strokeHash(s)) ?? 0) + 1);
  for (const s of p.expect.glyphs) {
    const key = strokeHash(s),
      count = ink.get(key) ?? 0;
    if (!count) {
      problems.push('copied stroke-font ink did not match the example');
      break;
    }
    ink.set(key, count - 1);
  }
  const a = p.area;
  for (const s of extra) {
    const added = s.layer === -1 && p.addColors.has(s.color);
    let inside = true;
    for (let i = 0; i < s.pts.length && inside; i += 2)
      inside =
        (s.pts[i] as number) >= a.x0 - 0.5 &&
        (s.pts[i] as number) <= a.x1 + 0.5 &&
        (s.pts[i + 1] as number) >= a.y0 - 0.5 &&
        (s.pts[i + 1] as number) <= a.y1 + 0.5;
    if (!inside || (!added && !p.styles.has(styleKey(s)))) {
      problems.push('new ink appeared outside the edited places');
      break;
    }
  }
  const fills = new Map<number, number>();
  let keptFills = 0;
  was.fills.forEach((f, i) => {
    if (p.touched.has(before.fillPaint[i] as number)) return;
    const h = fillHash(f);
    fills.set(h, (fills.get(h) ?? 0) + 1);
    keptFills++;
  });
  for (const f of sheet.fills) {
    const h = fillHash(f);
    const c = fills.get(h);
    if (c) fills.set(h, c - 1);
  }
  let lostFills = 0;
  for (const c of fills.values()) lostFills += c;
  if (lostFills)
    problems.push(
      `${lostFills} fills that no operation touches are gone or moved`,
    );
  // Labels: the untouched ones in place, the edited ones reading the new text.
  const byText = new Map<string, Label[]>();
  for (const l of sheet.labels) {
    const list = byText.get(l.text);
    if (list) list.push(l);
    else byText.set(l.text, [l]);
  }
  const take = (text: string, test: (l: Label) => boolean): boolean => {
    const list = byText.get(text);
    const i = list?.findIndex(test) ?? -1;
    if (!list || i < 0) return false;
    list.splice(i, 1);
    return true;
  };
  let keptLabels = 0;
  let movedLabels = 0;
  for (const l of was.labels) {
    if (p.edited.has(l) || p.expect.goneLabels.has(l)) continue;
    if (take(l.text, (m) => m.source === l.source && near(l, m, 0.05)))
      keptLabels++;
    else movedLabels++;
  }
  if (movedLabels)
    problems.push(
      `${movedLabels} labels that no operation names changed or moved`,
    );
  for (const t of p.expect.texts) {
    // A removed label leaves nothing: any of it still drawn is a stray below.
    if (!t.value) continue;
    const b = t.before;
    const ok = take(
      t.value,
      (m) =>
        m.source === b.source &&
        [
          [m.x0, m.y0, b.x0, b.y0],
          [m.x1, m.y0, b.x1, b.y0],
          [m.x0, m.y1, b.x0, b.y1],
          [m.x1, m.y1, b.x1, b.y1],
        ].some(
          ([x, y, X, Y]) =>
            Math.abs((x as number) - (X as number)) <= 0.5 &&
            Math.abs((y as number) - (Y as number)) <= 0.5,
        ),
    );
    if (!ok)
      problems.push(
        `operation ${t.op + 1}: the label does not read "${t.value}" after writing`,
      );
  }
  for (const t of p.expect.newTexts) {
    const ok = take(
      t.value,
      (m) =>
        m.source === 'text' &&
        Math.hypot((m.x0 + m.x1) / 2 - t.at[0], (m.y0 + m.y1) / 2 - t.at[1]) <=
          1.5,
    );
    if (!ok)
      problems.push(
        `operation ${t.op + 1}: no label reads "${t.value}" at ${pt(...t.at)} after writing`,
      );
  }
  let strays = 0;
  for (const list of byText.values()) strays += list.length;
  if (strays)
    problems.push(`${strays} labels appeared that no operation asked for`);
  // Deleted pieces are gone, except copies a filled path or an untouched one keeps.
  for (const r of p.expect.removedKeys) {
    let allowed = 0;
    was.strokes.forEach((s, i) => {
      const paint = before.strokePaint[i] as number;
      if (p.touched.has(paint)) return;
      for (let k = 0; k + 3 < s.pts.length; k += 2)
        if (
          r.keys.has(
            segKey(
              s.pts[k] as number,
              s.pts[k + 1] as number,
              s.pts[k + 2] as number,
              s.pts[k + 3] as number,
            ),
          )
        )
          allowed++;
    });
    let left = 0;
    sheet.strokes.forEach((s, si) => {
      if (addedStroke(si)) return;
      for (let k = 0; k + 3 < s.pts.length; k += 2)
        if (
          r.keys.has(
            segKey(
              s.pts[k] as number,
              s.pts[k + 1] as number,
              s.pts[k + 2] as number,
              s.pts[k + 3] as number,
            ),
          )
        )
          left++;
    });
    if (left > allowed)
      problems.push(
        `operation ${r.op + 1}: ${left - allowed} pieces to delete are still drawn`,
      );
  }
  // Nothing of a deleted run is left between its ends. Ink of a run this
  // delete did not take may share the corridor, including when the two runs
  // were drawn in one path. A line this edit added may cross or meet it.
  for (const r of p.expect.runs) {
    const taken = new Set<string>();
    for (const removed of p.expect.removedKeys)
      if (removed.op === r.op) for (const key of removed.keys) taken.add(key);
    let left = 0;
    sheet.strokes.forEach((s, si) => {
      if (addedStroke(si)) return;
      if (!r.colors.has(s.color) || s.dash === BAND) return;
      for (let k = 0; k + 3 < s.pts.length; k += 2) {
        const ax = s.pts[k] as number;
        const ay = s.pts[k + 1] as number;
        const bx = s.pts[k + 2] as number;
        const by = s.pts[k + 3] as number;
        if (!runInterior(r.line, r.len, ax, ay, bx, by)) continue;
        // Ink outside the region was not part of the delete.
        if (r.region && !segmentMeetsRegion(r.region, ax, ay, bx, by)) continue;
        const where = runInk(was, before, p, r.colors, taken, ax, ay, bx, by);
        if (where === 'deleted' || where === 'new') left++;
      }
    });
    if (left)
      problems.push(
        `operation ${r.op + 1}: ink is still drawn along the deleted run`,
      );
  }
  for (const spot of p.expect.outside) {
    if (inkCovers(sheet, spot.x, spot.y, spot.color)) continue;
    problems.push(
      `operation ${spot.op + 1}: the run outside the region was removed`,
    );
  }
  // Each restyled band now has its outlines at the new distance, within the
  // allowance a jointed run and a stroked outline actually measure to.
  // A region restyle is also measured outside the region, where the old
  // width must still be the one on the sheet.
  for (const { op, band, width, at, outside } of p.expect.bands) {
    const stroke = outlineStroke(was, band);
    const measured = bandWidth(sheet, band, at);
    const allow = bandAllowance(width, stroke);
    if (!(measured !== null && Math.abs(measured - width) <= allow)) {
      const gap =
        measured === null
          ? ''
          : `, ${Math.abs(measured - width).toFixed(2)} pt from ${width.toFixed(2)} pt. The check allows ${allow.toFixed(2)} pt (at least 0.05 pt, or 2% of the width, or half the ${stroke.toFixed(2)} pt outline)`;
      problems.push(
        `operation ${op + 1}: the band measures ${measured === null ? 'nothing' : `${measured.toFixed(2)} pt`} after writing${measured === null ? `, not ${width.toFixed(2)} pt` : gap}`,
      );
    }
    if (outside === null) continue;
    const old = bandWidth(sheet, band, outside);
    const oldAllow = bandAllowance(band.width, stroke);
    if (old !== null && Math.abs(old - band.width) <= oldAllow) continue;
    problems.push(
      `operation ${op + 1}: the band outside the region measures ${old === null ? 'nothing' : `${old.toFixed(2)} pt`}, not the original ${band.width.toFixed(2)} pt`,
    );
  }
  for (const { op, color, first } of p.expect.added) {
    const found = sheet.strokes.some(
      (s) =>
        s.color === color &&
        Math.abs((s.pts[0] as number) - first[0]) <= 0.05 &&
        Math.abs((s.pts[1] as number) - first[1]) <= 0.05,
    );
    if (!found)
      problems.push(
        `operation ${op + 1}: the added line is not on the sheet after writing`,
      );
  }
  // Each changed picture reads as the plan left it, and every picture is
  // drawn where it was.
  for (const e of p.expect.ink) {
    const stream = doc.resolve(new Ref(e.object, 0));
    const now =
      stream instanceof Stream ? pixelsOf(doc, stream, remaining()) : null;
    const mask =
      e.alpha && stream instanceof Stream
        ? alphaOf(doc, stream, remaining())
        : null;
    if (
      !now ||
      now.width !== e.pixels.width ||
      Buffer.compare(now.rgb, e.pixels.rgb) ||
      (e.alpha && (!mask || Buffer.compare(mask.values, e.alpha.values)))
    )
      problems.push(
        `operation ${e.op + 1}: a picture does not read as the edit left it`,
      );
  }
  const placed = (s: Sheet) =>
    s.pictures.map((o) => `${o.object}|${o.matrix?.join(',')}`).join(' ');
  if (placed(sheet) !== placed(was))
    problems.push('a picture is gone or was moved');
  const annotsAfter = doc.array(doc.pages()[pageIndex]?.dict.get('Annots'));
  if (
    annotsAfter.length !==
    p.expect.annotsBefore - p.expect.annots.size + p.expect.highlights.length
  )
    problems.push('the comment count is not what the operations leave');
  for (const h of p.expect.highlights) {
    const entry = annotsAfter.find((e) => e instanceof Ref && e.num === h.num);
    const kind = entry ? doc.dict(entry)?.get('Subtype') : null;
    if (!(kind instanceof Name && kind.name === 'Highlight'))
      problems.push(`operation ${h.op + 1}: the highlight is not on the page`);
  }
  for (const e of annotsAfter)
    if (e instanceof Ref && p.expect.annots.has(e.num))
      problems.push('a removed comment is still listed');
  if (problems.length)
    throw new AxiError(
      'verify_failed',
      `The written file did not check out, so it was not kept: ${[...new Set(problems)].slice(0, 4).join('; ')}.`,
      { problems: problems.length },
    );
  return {
    strokes: kept,
    fills: keptFills,
    labels: keptLabels,
    comments: annotsAfter.length,
    sheet,
  };
}

/** The distance between a band's outlines, measured afresh on a sheet. */
function bandWidth(sheet: Sheet, band: Band, at: number): number | null {
  const c = band.centre;
  const sides: number[] = [];
  const reach = band.width + 60;
  const ends = [at, at].map((t) => [c.px + c.ux * t, c.py + c.uy * t] as const);
  const x0 = Math.min(ends[0]?.[0] ?? 0, ends[1]?.[0] ?? 0) - reach;
  const x1 = Math.max(ends[0]?.[0] ?? 0, ends[1]?.[0] ?? 0) + reach;
  const y0 = Math.min(ends[0]?.[1] ?? 0, ends[1]?.[1] ?? 0) - reach;
  const y1 = Math.max(ends[0]?.[1] ?? 0, ends[1]?.[1] ?? 0) + reach;
  segIndex(sheet).near(x0, y0, x1, y1, (p) => {
    if (styleKey(sheet.strokes[p.stroke] as Stroke) !== band.style) return;
    const len = Math.hypot(p.x1 - p.x0, p.y1 - p.y0);
    if (len < 0.5) return;
    if (Math.abs(((p.x1 - p.x0) * c.uy - (p.y1 - p.y0) * c.ux) / len) > 0.03)
      return;
    const t0 = along(c, p.x0, p.y0);
    const t1 = along(c, p.x1, p.y1);
    if (Math.min(t0, t1) > at + 0.5 || Math.max(t0, t1) < at - 0.5) return;
    const d = (across(c, p.x0, p.y0) + across(c, p.x1, p.y1)) / 2;
    if (Math.abs(d) > reach) return;
    sides.push(d);
  });
  // The outlines are the nearest lines on either side of the old centre.
  const neg = sides.filter((d) => d < 0);
  const pos = sides.filter((d) => d > 0);
  if (!neg.length || !pos.length) return null;
  return Math.min(...pos) - Math.max(...neg);
}
