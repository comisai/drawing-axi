// Labels that give a height, not a thing to count. A level tag ("T.L. =
// -5.82" over "I.L. = -5.98") gives the top and invert levels of a pipe at a
// point; it is no fixture, manhole or drain, and the box or mask drawn round
// it is no symbol. A depth label ("H=55") gives the depth of the chamber or
// pit it is written beside, so it tells a chamber from other outlines.

import type { Box, Label } from './model.ts';

/**
 * A level written on its own: top, invert, bottom or cover level, with its
 * value. The letters alone count too when they are dotted, as "T.L.", but
 * not "C.L.", which also marks a centre line.
 */
const LEVEL =
  /^(?:(?:[TIBC]\s?\.\s?L\s?\.?|[TIBC]L|INV\.?|INVERT)\s*[=:]?\s*[+\-\u2212\u00b1]?\s*\d{1,4}(?:[.,]\d{1,3})?\s*m?|[TIB]\s?\.\s?L\s?\.)$/i;

/** A depth label: H= and a number, as centimetres or metres. */
const DEPTH = /^H\s*=\s*\d{1,4}(?:[.,]\d{1,3})?\s*(?:cm|m)?$/i;

export const isLevelLabel = (text: string): boolean => LEVEL.test(text.trim());

export const isDepthLabel = (text: string): boolean => DEPTH.test(text.trim());

export interface LevelTag {
  /** The level labels of one tag, top first. */
  labels: Label[];
  /** Round all its labels. */
  box: Box;
  /** The height of one line of its text, in points. */
  line: number;
}

/** The height of a line of a label's text: the short side of its box. */
export const lineOf = (label: Label): number =>
  Math.max(0.1, Math.min(label.x1 - label.x0, label.y1 - label.y0));

/**
 * Level labels written one under the other, a line or so apart, are one tag:
 * the top and invert levels of the pipe at that point.
 */
export function findLevelTags(labels: readonly Label[]): LevelTag[] {
  const levels = labels.filter((l) => isLevelLabel(l.text));
  const parent = levels.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      const up = parent[parent[i] as number] as number;
      parent[i] = up;
      i = up;
    }
    return i;
  };
  const cell = 64;
  const grid = new Map<string, number[]>();
  levels.forEach((l, i) => {
    const k = `${Math.floor(l.x0 / cell)},${Math.floor(l.y0 / cell)}`;
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  });
  levels.forEach((a, i) => {
    const grow = lineOf(a) * 0.8;
    const gx = Math.floor(a.x0 / cell);
    const gy = Math.floor(a.y0 / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
          if (j <= i) continue;
          const b = levels[j] as Label;
          if (
            b.x0 <= a.x1 + grow &&
            b.x1 >= a.x0 - grow &&
            b.y0 <= a.y1 + grow &&
            b.y1 >= a.y0 - grow
          ) {
            const ra = find(i);
            const rb = find(j);
            if (ra !== rb) parent[rb] = ra;
          }
        }
  });
  const tags = new Map<number, LevelTag>();
  levels.forEach((l, i) => {
    const r = find(i);
    const tag = tags.get(r);
    if (!tag)
      tags.set(r, {
        labels: [l],
        box: { x0: l.x0, y0: l.y0, x1: l.x1, y1: l.y1 },
        line: lineOf(l),
      });
    else {
      tag.labels.push(l);
      tag.box.x0 = Math.min(tag.box.x0, l.x0);
      tag.box.y0 = Math.min(tag.box.y0, l.y0);
      tag.box.x1 = Math.max(tag.box.x1, l.x1);
      tag.box.y1 = Math.max(tag.box.y1, l.y1);
      tag.line = Math.max(tag.line, lineOf(l));
    }
  });
  const out = [...tags.values()];
  for (const t of out) t.labels.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  return out.sort((a, b) => a.box.y0 - b.box.y0 || a.box.x0 - b.box.x0);
}

/** How many of the tags hold two levels or more: a top over an invert. */
export const pairsOf = (tags: readonly LevelTag[]): number =>
  tags.filter((t) => t.labels.length >= 2).length;

/**
 * A box drawn round a level tag's text, or a mask behind it: the box lies
 * within a line of the tag's labels and holds the middle of one of them.
 */
export function aroundLevelTag(box: Box, tag: LevelTag): boolean {
  const grow = tag.line;
  if (
    box.x0 < tag.box.x0 - grow ||
    box.y0 < tag.box.y0 - grow ||
    box.x1 > tag.box.x1 + grow ||
    box.y1 > tag.box.y1 + grow
  )
    return false;
  return tag.labels.some((l) => {
    const cx = (l.x0 + l.x1) / 2;
    const cy = (l.y0 + l.y1) / 2;
    return cx >= box.x0 && cx <= box.x1 && cy >= box.y0 && cy <= box.y1;
  });
}
