// Rewrite one painted path or one text-showing operator of a content stream.
// A path is read back into its subpaths, in the file's own coordinates;
// segments are dropped or corners moved where the caller says, judged on the
// sheet exactly as the reader places them; and the path is written again
// with the same painting operator. A string is replaced by a TJ array that
// moves the text position as far as the old one did, so text drawn after it
// stays where it was.

import type { Matrix, Shown } from '../drawing/extract.ts';
import type { Font } from '../pdf/fonts.ts';
import { Keyword, Lexer, type Obj, PdfString } from '../pdf/objects.ts';
import { numberText } from '../pdf/write.ts';
import { asCircle, pointOnCubic, sliceCubic } from './curve.ts';

/** Matches the reader's flattening of curves. */
const CURVE_STEPS = 8;

const PAINTS = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*']);
const STROKED = new Set(['S', 's', 'B', 'B*', 'b', 'b*']);
const FILLED = new Set(['f', 'F', 'f*', 'B', 'B*', 'b', 'b*']);

type Node =
  | { k: 'm' | 'l'; x: number; y: number }
  | {
      k: 'c';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      x: number;
      y: number;
    };

interface Subpath {
  nodes: Node[];
  closed: boolean;
}

export interface PathEdit {
  /** Whether to drop the straight piece between two sheet points. */
  remove?: (ax: number, ay: number, bx: number, by: number) => boolean;
  /** How far to move a corner at a sheet point, on the sheet; null to keep it. */
  move?: (x: number, y: number) => readonly [number, number] | null;
  /**
   * Where to break a straight piece, as fractions of its length from its
   * first end, so that only part of it moves. Each break becomes two corners
   * a hair apart, one on each side.
   */
  split?: (ax: number, ay: number, bx: number, by: number) => number[];
}

/**
 * The gap a break leaves on the sheet, in points. It is a fraction of the
 * piece after the path's own scale, so a drawing in inches does not leave a
 * stub the re-read still counts as ink.
 */
const HAIR = 0.01;

export interface PathResult {
  text: string;
  removed: number;
  moved: number;
  /** The path is filled: pieces of it are never dropped. */
  filled: boolean;
}

const n = numberText;

function parsePath(
  bytes: Uint8Array,
): { subpaths: Subpath[]; paint: string } | null {
  const lex = new Lexer(bytes);
  const args: number[] = [];
  const subpaths: Subpath[] = [];
  let current: Subpath | null = null;
  let start: [number, number] = [0, 0];
  let cur: [number, number] = [0, 0];
  let reopen = false;
  let paint = '';
  const moveTo = (x: number, y: number) => {
    current = { nodes: [{ k: 'm', x, y }], closed: false };
    subpaths.push(current);
    start = [x, y];
    cur = [x, y];
    reopen = false;
  };
  const lineTo = (x: number, y: number) => {
    if (!current) {
      if (!reopen) return moveTo(x, y);
      moveTo(start[0], start[1]);
    }
    (current as unknown as Subpath).nodes.push({ k: 'l', x, y });
    cur = [x, y];
  };
  const curveTo = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x: number,
    y: number,
  ) => {
    if (!current) moveTo(x1, y1);
    (current as unknown as Subpath).nodes.push({
      k: 'c',
      x1,
      y1,
      x2,
      y2,
      x,
      y,
    });
    cur = [x, y];
  };
  const close = () => {
    const c = current as Subpath | null;
    if (c && c.nodes.length >= 2) {
      c.closed = true;
      current = null;
      reopen = true;
    }
  };
  for (;;) {
    const t: Obj | Keyword | undefined = lex.read();
    if (t === undefined) break;
    if (!(t instanceof Keyword)) {
      if (typeof t !== 'number') return null;
      args.push(t);
      continue;
    }
    if (paint) return null;
    const a = args;
    const need = (k: number) => a.length === k;
    switch (t.word) {
      case 'm':
        if (!need(2)) return null;
        moveTo(a[0] as number, a[1] as number);
        break;
      case 'l':
        if (!need(2)) return null;
        lineTo(a[0] as number, a[1] as number);
        break;
      case 'c':
        if (!need(6)) return null;
        curveTo(...(a as [number, number, number, number, number, number]));
        break;
      case 'v':
        if (!need(4)) return null;
        curveTo(cur[0], cur[1], ...(a as [number, number, number, number]));
        break;
      case 'y':
        if (!need(4)) return null;
        curveTo(
          a[0] as number,
          a[1] as number,
          a[2] as number,
          a[3] as number,
          a[2] as number,
          a[3] as number,
        );
        break;
      case 'h':
        close();
        break;
      case 're': {
        if (!need(4)) return null;
        const [x, y, w, h] = a as [number, number, number, number];
        moveTo(x, y);
        lineTo(x + w, y);
        lineTo(x + w, y + h);
        lineTo(x, y + h);
        close();
        break;
      }
      default:
        if (!PAINTS.has(t.word)) return null;
        if (t.word === 's' || t.word === 'b' || t.word === 'b*') close();
        paint = t.word;
    }
    args.length = 0;
  }
  return paint ? { subpaths, paint } : null;
}

/**
 * Straight corners of each subpath, on the sheet. Null when the bytes are
 * not one plain path. A subpath with a curve is left out.
 */
export function straightPolygons(
  bytes: Uint8Array,
  ctm: Matrix,
): Array<Array<[number, number]>> | null {
  const parsed = parsePath(bytes);
  if (!parsed) return null;
  const out: Array<Array<[number, number]>> = [];
  for (const sp of parsed.subpaths) {
    if (sp.nodes.some((node) => node.k === 'c')) continue;
    const pts: Array<[number, number]> = [];
    for (const node of sp.nodes) {
      const p = tx(ctm, node.x, node.y);
      const prev = pts.at(-1);
      if (prev && Math.hypot(p[0] - prev[0], p[1] - prev[1]) < 0.05) continue;
      pts.push(p);
    }
    const first = pts[0];
    const last = pts.at(-1);
    if (
      first &&
      last &&
      pts.length > 1 &&
      Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.05
    )
      pts.pop();
    if (pts.length >= 3) out.push(pts);
  }
  return out;
}

const tx = (m: Matrix, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

/** A shift on the sheet, as a shift in the path's own coordinates. */
function toUser(m: Matrix, dx: number, dy: number): [number, number] {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) return [0, 0];
  return [(m[3] * dx - m[2] * dy) / det, (-m[1] * dx + m[0] * dy) / det];
}

/** A curve's samples in the path's own coordinates, including its start. */
function curveStops(
  x0: number,
  y0: number,
  c: Extract<Node, { k: 'c' }>,
): Array<[number, number]> {
  const out: Array<[number, number]> = [[x0, y0]];
  for (let i = 1; i <= CURVE_STEPS; i++) {
    const t = i / CURVE_STEPS;
    const u = 1 - t;
    const a = u * u * u;
    const b = 3 * u * u * t;
    const cc = 3 * u * t * t;
    const d = t * t * t;
    out.push([
      a * x0 + b * c.x1 + cc * c.x2 + d * c.x,
      a * y0 + b * c.y1 + cc * c.y2 + d * c.y,
    ]);
  }
  return out;
}

/** The reader's flattened pieces of a curve, on the sheet. */
function curvePieces(
  m: Matrix,
  x0: number,
  y0: number,
  c: Extract<Node, { k: 'c' }>,
): number[] {
  const out: number[] = [];
  for (const [x, y] of curveStops(x0, y0, c)) out.push(...tx(m, x, y));
  return out;
}

/**
 * The path in `bytes` (its construction and painting operators) written
 * again with `edit` applied, or null when the bytes hold anything else, such
 * as a clipping path.
 */
export function rebuildPath(
  bytes: Uint8Array,
  ctm: Matrix,
  edit: PathEdit,
): PathResult | null {
  const parsed = parsePath(bytes);
  if (!parsed) return null;
  const { subpaths, paint } = parsed;
  const filled = FILLED.has(paint);
  const canRemove = !!edit.remove && STROKED.has(paint) && !filled;
  let removed = 0;
  let moved = 0;
  // A curve is one operator. When only some of its samples lie on the run,
  // write those samples as lines so the ones on the run can be dropped and
  // the rest of the curve, such as a cap, stays.
  if (canRemove) {
    const drop = edit.remove as NonNullable<PathEdit['remove']>;
    for (const sp of subpaths) {
      const nodes: Node[] = [];
      for (let i = 0; i < sp.nodes.length; i++) {
        const node = sp.nodes[i] as Node;
        const prev = sp.nodes[i - 1];
        if (!prev || node.k !== 'c') {
          nodes.push(node);
          continue;
        }
        const stops = curveStops(prev.x, prev.y, node);
        let on = 0;
        let off = 0;
        for (let j = 1; j < stops.length; j++) {
          const [x0, y0] = tx(ctm, ...(stops[j - 1] as [number, number]));
          const [x1, y1] = tx(ctm, ...(stops[j] as [number, number]));
          if (drop(x0, y0, x1, y1)) on++;
          else off++;
        }
        if (on && off)
          for (let j = 1; j < stops.length; j++) {
            const [x, y] = stops[j] as [number, number];
            nodes.push({ k: 'l', x, y });
          }
        else nodes.push(node);
      }
      sp.nodes = nodes;
    }
  }
  // A circular arc, recognised before a split, so each piece of it can be
  // drawn again at its new radius.
  const arcOf = new Map<
    Node,
    { cx: number; cy: number; r: number; sweep: number }
  >();
  if (edit.move)
    for (const sp of subpaths)
      for (let i = 1; i < sp.nodes.length; i++) {
        const prev = sp.nodes[i - 1];
        const node = sp.nodes[i];
        if (!prev || node?.k !== 'c') continue;
        const arc = asCircle(
          tx(ctm, prev.x, prev.y),
          tx(ctm, node.x1, node.y1),
          tx(ctm, node.x2, node.y2),
          tx(ctm, node.x, node.y),
        );
        if (arc) arcOf.set(node, arc);
      }
  if (edit.split) {
    const splitAt = edit.split;
    /** Where a curve crosses, as bezier parameters, from samples on the sheet. */
    const curveCuts = (
      node: Extract<Node, { k: 'c' }>,
      x0: number,
      y0: number,
    ) => {
      const p0: [number, number] = [x0, y0];
      const p1: [number, number] = [node.x1, node.y1];
      const p2: [number, number] = [node.x2, node.y2];
      const p3: [number, number] = [node.x, node.y];
      const ts: number[] = [];
      let px = x0;
      let py = y0;
      for (let i = 1; i <= 32; i++) {
        const t = i / 32;
        const [x, y] = pointOnCubic(p0, p1, p2, p3, t);
        const [sx0, sy0] = tx(ctm, px, py);
        const [sx1, sy1] = tx(ctm, x, y);
        for (const u of splitAt(sx0, sy0, sx1, sy1))
          if (u > 0 && u < 1) ts.push((i - 1 + u) / 32);
        px = x;
        py = y;
      }
      ts.sort((a, b) => a - b);
      const out: number[] = [];
      for (const t of ts) {
        const prev = out[out.length - 1];
        if (prev !== undefined && t - prev < 0.008) continue;
        if (t > 0.012 && t < 0.988) out.push(t);
      }
      return out;
    };
    for (const sp of subpaths) {
      const nodes: Node[] = [];
      const breakAt = (a: Node, b: Node) => {
        const [ax, ay] = tx(ctm, a.x, a.y);
        const [bx, by] = tx(ctm, b.x, b.y);
        const sheetLen = Math.hypot(bx - ax, by - ay);
        const out: Node[] = [];
        if (!sheetLen) return out;
        const e = HAIR / sheetLen;
        for (const t of splitAt(ax, ay, bx, by).sort((p, q) => p - q)) {
          if (!(t > e && t < 1 - e)) continue;
          for (const u of [t - e, t + e])
            out.push({
              k: 'l' as const,
              x: a.x + (b.x - a.x) * u,
              y: a.y + (b.y - a.y) * u,
            });
        }
        return out;
      };
      /** A curve that crosses the cut becomes two curves with a hair between them. */
      const breakCurve = (
        prev: Node,
        node: Extract<Node, { k: 'c' }>,
      ): Node[] => {
        const cuts = curveCuts(node, prev.x, prev.y);
        if (!cuts.length) return [];
        const [sx, sy] = tx(ctm, prev.x, prev.y);
        const [ex, ey] = tx(ctm, node.x, node.y);
        const gap = Math.min(
          0.04,
          (HAIR * 2) / Math.max(Math.hypot(ex - sx, ey - sy), 1),
        );
        const p0: [number, number] = [prev.x, prev.y];
        const p1: [number, number] = [node.x1, node.y1];
        const p2: [number, number] = [node.x2, node.y2];
        const p3: [number, number] = [node.x, node.y];
        const out: Node[] = [];
        let cursor = 0;
        const put = (t0: number, t1: number) => {
          if (t1 <= t0 + 0.004) return;
          const s = sliceCubic(p0, p1, p2, p3, t0, t1);
          const part: Node = {
            k: 'c',
            x1: s[1][0],
            y1: s[1][1],
            x2: s[2][0],
            y2: s[2][1],
            x: s[3][0],
            y: s[3][1],
          };
          const known = arcOf.get(node);
          if (known) arcOf.set(part, known);
          out.push(part);
        };
        for (const t of cuts) {
          const lo = Math.max(cursor, t - gap / 2);
          const hi = Math.min(0.995, t + gap / 2);
          if (hi <= lo) continue;
          put(cursor, lo);
          const end = pointOnCubic(p0, p1, p2, p3, hi);
          out.push({ k: 'l', x: end[0], y: end[1] });
          cursor = hi;
        }
        put(cursor, 1);
        return out;
      };
      sp.nodes.forEach((node, i) => {
        const prev = sp.nodes[i - 1];
        if (prev && node.k === 'c') {
          const parts = breakCurve(prev, node);
          if (parts.length) {
            nodes.push(...parts);
            return;
          }
        }
        if (prev && node.k === 'l') nodes.push(...breakAt(prev, node));
        nodes.push(node);
      });
      const last = sp.nodes.at(-1);
      const head = sp.nodes[0];
      if (sp.closed && last && head && sp.nodes.length >= 2)
        nodes.push(...breakAt(last, head));
      sp.nodes = nodes;
    }
  }
  // Which pieces go, judged before any corner moves.
  const goneOf = subpaths.map((sp) => {
    const nodes = sp.nodes;
    // Which pieces go: piece i runs from node i-1 to node i; with a closed
    // subpath, piece 0 is the closing one from the last node to the first.
    const gone = new Array<boolean>(nodes.length).fill(false);
    if (canRemove) {
      for (let i = 1; i < nodes.length; i++) {
        const a = nodes[i - 1] as Node;
        const b = nodes[i] as Node;
        if (b.k === 'c') {
          const p = curvePieces(ctm, a.x, a.y, b);
          let all = true;
          for (let j = 0; j + 3 < p.length && all; j += 2)
            all = (edit.remove as NonNullable<PathEdit['remove']>)(
              p[j] as number,
              p[j + 1] as number,
              p[j + 2] as number,
              p[j + 3] as number,
            );
          gone[i] = all;
        } else {
          const [ax, ay] = tx(ctm, a.x, a.y);
          const [bx, by] = tx(ctm, b.x, b.y);
          gone[i] = (edit.remove as NonNullable<PathEdit['remove']>)(
            ax,
            ay,
            bx,
            by,
          );
        }
      }
      if (sp.closed && nodes.length >= 2) {
        const a = nodes.at(-1) as Node;
        const b = nodes[0] as Node;
        const [ax, ay] = tx(ctm, a.x, a.y);
        const [bx, by] = tx(ctm, b.x, b.y);
        gone[0] = (edit.remove as NonNullable<PathEdit['remove']>)(
          ax,
          ay,
          bx,
          by,
        );
      }
    }
    return gone;
  });
  // A moved corner moves the control point beside it. A circular arc whose
  // ends both move out from its centre is drawn again at the new radius, so
  // the bend stays an arc instead of a skewed curve.
  if (edit.move) {
    const fromSheet = (x: number, y: number): [number, number] => {
      const det = ctm[0] * ctm[3] - ctm[1] * ctm[2];
      if (!det) return [x, y];
      const dx = x - ctm[4];
      const dy = y - ctm[5];
      return [
        (ctm[3] * dx - ctm[2] * dy) / det,
        (-ctm[1] * dx + ctm[0] * dy) / det,
      ];
    };
    for (const sp of subpaths) {
      const shifts = sp.nodes.map((node) => {
        const [X, Y] = tx(ctm, node.x, node.y);
        const s = edit.move?.(X, Y) ?? null;
        return s ? toUser(ctm, s[0], s[1]) : null;
      });
      sp.nodes.forEach((node, i) => {
        const s = shifts[i];
        if (s) {
          node.x += s[0];
          node.y += s[1];
          if (node.k === 'c') {
            node.x2 += s[0];
            node.y2 += s[1];
          }
          moved++;
        }
        const next = sp.nodes[i + 1];
        if (s && next?.k === 'c') {
          next.x1 += s[0];
          next.y1 += s[1];
        }
      });
    }
    for (const sp of subpaths)
      for (let i = 1; i < sp.nodes.length; i++) {
        const prev = sp.nodes[i - 1];
        const node = sp.nodes[i];
        if (!prev || node?.k !== 'c') continue;
        const arc = arcOf.get(node);
        if (!arc) continue;
        const p0 = tx(ctm, prev.x, prev.y);
        const p3 = tx(ctm, node.x, node.y);
        const r0 = Math.hypot(p0[0] - arc.cx, p0[1] - arc.cy);
        const r3 = Math.hypot(p3[0] - arc.cx, p3[1] - arc.cy);
        if (Math.abs(r0 - r3) > 0.45) continue;
        if (Math.abs(r0 - arc.r) < 0.03 && Math.abs(r3 - arc.r) < 0.03)
          continue;
        const radius = (r0 + r3) / 2;
        if (radius < 0.35) {
          node.x1 = prev.x;
          node.y1 = prev.y;
          node.x2 = node.x;
          node.y2 = node.y;
          continue;
        }
        const a0 = Math.atan2(p0[1] - arc.cy, p0[0] - arc.cx);
        let sweep = Math.atan2(p3[1] - arc.cy, p3[0] - arc.cx) - a0;
        const sign = Math.sign(arc.sweep) || 1;
        while (sweep > Math.PI) sweep -= 2 * Math.PI;
        while (sweep < -Math.PI) sweep += 2 * Math.PI;
        if (sweep * sign < 0) sweep += sign * 2 * Math.PI;
        const k = (4 / 3) * Math.tan(sweep / 4);
        const c1 = fromSheet(
          p0[0] + -Math.sin(a0) * k * radius,
          p0[1] + Math.cos(a0) * k * radius,
        );
        const end = a0 + sweep;
        const c2 = fromSheet(
          p3[0] - -Math.sin(end) * k * radius,
          p3[1] - Math.cos(end) * k * radius,
        );
        node.x1 = c1[0];
        node.y1 = c1[1];
        node.x2 = c2[0];
        node.y2 = c2[1];
      }
  }
  const out: string[] = [];
  const emitNode = (node: Node, first: boolean) => {
    if (first) out.push(`${n(node.x)} ${n(node.y)} m`);
    else if (node.k === 'c')
      out.push(
        `${n(node.x1)} ${n(node.y1)} ${n(node.x2)} ${n(node.y2)} ${n(node.x)} ${n(node.y)} c`,
      );
    else out.push(`${n(node.x)} ${n(node.y)} l`);
  };
  subpaths.forEach((sp, index) => {
    const nodes = sp.nodes;
    const gone = goneOf[index] as boolean[];
    const count = gone.filter(Boolean).length;
    removed += count;
    if (!count) {
      nodes.forEach((node, i) => {
        emitNode(node, i === 0);
      });
      if (sp.closed) out.push('h');
      return;
    }
    // Pieces left, as open polylines: a closed subpath starts after a gone
    // piece. Piece i runs from node i-1 to node i; piece 0 closes the ring.
    if (sp.closed) {
      const len = nodes.length;
      const first = gone.indexOf(true);
      let open = false;
      for (let s = 1; s <= len; s++) {
        const i = (first + s) % len;
        if (gone[i]) {
          open = false;
          continue;
        }
        const from = nodes[(i - 1 + len) % len] as Node;
        const to = nodes[i] as Node;
        if (!open) {
          emitNode(from, true);
          open = true;
        }
        emitNode(i === 0 ? { k: 'l', x: to.x, y: to.y } : to, false);
      }
    } else {
      let open = false;
      for (let i = 1; i < nodes.length; i++) {
        if (gone[i]) {
          open = false;
          continue;
        }
        if (!open) {
          emitNode(nodes[i - 1] as Node, true);
          open = true;
        }
        emitNode(nodes[i] as Node, false);
      }
    }
  });
  // Closed subpaths carry their own h, so the closing painters become plain ones.
  const word =
    paint === 's' ? 'S' : paint === 'b' ? 'B' : paint === 'b*' ? 'B*' : paint;
  const painted = out.length ? `${out.join(' ')} ${word}` : '';
  return { text: `\n${painted}\n`, removed, moved, filled };
}

// ---- text ------------------------------------------------------------------

/** The code for each character a font can show, preferring `prefer`. */
export function encodeText(
  font: Font,
  text: string,
  prefer: ReadonlyMap<string, number>,
): Uint8Array | { missing: string } {
  const inverse = new Map<string, number>();
  if (font.toUnicode)
    for (const [code, s] of font.toUnicode)
      if ([...s].length === 1 && !inverse.has(s)) inverse.set(s, code);
  if (font.bytes === 1)
    for (let code = 0; code < 256; code++) {
      if (font.toUnicode?.has(code)) continue;
      const s = font.fallback(code);
      if (s && [...s].length === 1 && !inverse.has(s)) inverse.set(s, code);
    }
  const out: number[] = [];
  for (const ch of text) {
    const code = prefer.get(ch) ?? inverse.get(ch);
    if (code === undefined) return { missing: ch };
    if (font.bytes === 2) out.push((code >> 8) & 255, code & 255);
    else out.push(code & 255);
  }
  return Uint8Array.from(out);
}

/** How far a string moves the text position, in text space, as the reader counts it. */
export function advanceOf(
  font: Font,
  bytes: Uint8Array,
  state: Pick<Shown, 'size' | 'scale' | 'charSpace' | 'wordSpace'>,
): number {
  let width = 0;
  let codes = 0;
  let spaces = 0;
  for (let i = 0; i + font.bytes <= bytes.length; i += font.bytes) {
    const code =
      font.bytes === 2
        ? ((bytes[i] as number) << 8) | (bytes[i + 1] as number)
        : (bytes[i] as number);
    width += font.width(code);
    codes++;
    if (font.bytes === 1 && code === 32) spaces++;
  }
  return (
    ((width / 1000) * state.size +
      codes * state.charSpace +
      spaces * state.wordSpace) *
    state.scale
  );
}

export interface ShowOp {
  /** The operator: Tj, TJ, ' or ". */
  word: string;
  /** Its operands, as read. */
  operands: Array<Obj>;
}

/** Read one text-showing operator and its operands. */
export function readShowOp(bytes: Uint8Array): ShowOp | null {
  const lex = new Lexer(bytes);
  const operands: Obj[] = [];
  for (;;) {
    const t = lex.read();
    if (t === undefined) return null;
    if (t instanceof Keyword) {
      if (!lex.atEnd()) return null;
      return { word: t.word, operands };
    }
    operands.push(t);
  }
}

/** The strings an operator shows, in order. */
export function stringsOf(op: ShowOp): PdfString[] {
  if (op.word === 'TJ')
    return Array.isArray(op.operands[0])
      ? op.operands[0].filter((p): p is PdfString => p instanceof PdfString)
      : [];
  const s = op.operands[op.word === '"' ? 2 : 0];
  return s instanceof PdfString ? [s] : [];
}

/** What happens to one string of a text operator. */
export interface StringChange {
  /** New bytes, or null to show nothing there. */
  bytes: Uint8Array | null;
  /** How far the old and the new string move the text position, in text space. */
  was: number;
  now: number;
}

/**
 * The operator written again as a TJ array, with some of its strings changed
 * or emptied, each followed by the shift that makes the text position end
 * where the old string left it. Strings not in `changes` stay as they are.
 */
export function rewriteShow(
  op: ShowOp,
  changes: ReadonlyMap<number, StringChange>,
  state: Pick<Shown, 'size' | 'scale'>,
): string {
  const unit = state.size * state.scale;
  const items: Obj[] =
    op.word === 'TJ'
      ? Array.isArray(op.operands[0])
        ? op.operands[0]
        : []
      : [op.operands[op.word === '"' ? 2 : 0] ?? null];
  const parts: string[] = [];
  let k = 0;
  for (const item of items) {
    if (typeof item === 'number') {
      parts.push(n(item));
      continue;
    }
    if (!(item instanceof PdfString)) continue;
    const change = changes.get(k++);
    if (!change) {
      parts.push(`<${Buffer.from(item.bytes).toString('hex')}>`);
      continue;
    }
    if (change.bytes)
      parts.push(`<${Buffer.from(change.bytes).toString('hex')}>`);
    const rest = change.was - (change.bytes ? change.now : 0);
    if (Math.abs(rest) > 1e-9 && unit) parts.push(n((-rest * 1000) / unit));
  }
  let lead = '';
  if (op.word === "'") lead = 'T* ';
  else if (op.word === '"') {
    const aw = op.operands[0];
    const ac = op.operands[1];
    lead = `${n(typeof aw === 'number' ? aw : 0)} Tw ${n(typeof ac === 'number' ? ac : 0)} Tc T* `;
  }
  return `\n${lead}[${parts.join(' ')}] TJ\n`;
}
