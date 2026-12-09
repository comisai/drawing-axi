// Made-up 1:100 sheets with a symbol key in the drawing's field, for an
// --exclude box whose edge cuts through one of the key's samples. The key is
// a column of four captioned samples in a frame: a filled disc, a ring, a
// small disc in a ring with a ray from each side, and a square. Captions are
// in English on the right, or in Hebrew on the left as CAD writes it
// (stroke-font text kept as comments). The plan places each kind, and, with
// `near`, one more rayed head beside the key column, clear of its samples.
// Every line, label and number here is invented.

import { buildPdf, type Comment, Content } from './pdf.ts';

/** Points per metre at 1:100. */
const M100 = ((72 / 25.4) * 1000) / 100;
const A3 = { width: 1190.55, height: 841.89 };

/** The captions in each convention. */
export const CUT_KEY_CAPTIONS = {
  en: ['Type A head', 'Type B head', 'Type C head', 'Valve box'],
  he: ['ראש סוג א', 'ראש סוג ב', 'ראש סוג ג', 'תא מגוף'],
} as const;

/** What the sheets hold. */
export const CUT_KEY = {
  /** An --exclude box whose lower edge cuts through the rayed sample. */
  cut: '30,30,330,136',
  /** An --exclude box that holds the whole key. */
  whole: '30,30,330,210',
  /**
   * An --exclude box that holds every row but the last, whose lower edge
   * cuts the square sample of the end row.
   */
  end: '30,30,330,162',
  /** Placed on the plan, of each sample's kind (without `near`). */
  placed: { disc: 4, ring: 3, rayed: 3, square: 2 },
} as const;

/** A circle of radius r as four curves, stroked. */
export function circle(c: Content, cx: number, cy: number, r: number): void {
  const k = 0.5523 * r;
  c.bezier(cx + r, cy, cx + r, cy + k, cx + k, cy + r, cx, cy + r);
  c.bezier(cx, cy + r, cx - k, cy + r, cx - r, cy + k, cx - r, cy);
  c.bezier(cx - r, cy, cx - r, cy - k, cx - k, cy - r, cx, cy - r);
  c.bezier(cx, cy - r, cx + k, cy - r, cx + r, cy - k, cx + r, cy);
}

/**
 * A head of another kind: a disc in a ring, with a ray from each side of the
 * ring, as a sidewall head is drawn.
 */
function rayed(c: Content, cx: number, cy: number, r: number): void {
  disc(c, cx, cy, 0.6 * r);
  const ring = 1.4 * r;
  circle(c, cx, cy, ring);
  c.line(cx + ring, cy, cx + 2 * r, cy);
  c.line(cx - ring, cy, cx - 2 * r, cy);
}

/** A disc: a circle filled. */
export function disc(c: Content, cx: number, cy: number, r: number): void {
  const n = 16;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  c.polyline(pts, 'f');
}

/** Stroke-font text, as CAD writes Hebrew: a comment over its place. */
const shx = (text: string, x: number, y: number, size: number): Comment => ({
  text,
  x0: x,
  y0: y - size,
  x1: x + text.length * size * 0.55,
  y1: y,
});

/**
 * A plan with walls, a cold water run and its legend in a right strip, and,
 * with `key`, the symbol key in the field: captions on the right in English,
 * on the left in Hebrew. The plan places CUT_KEY.placed of each kind; with
 * `near`, one more ring with rays stands beside the key column, outside both
 * --exclude boxes and clear of every sample.
 */
export function cutKeySheet({
  lang = 'en',
  key = true,
  near = false,
}: {
  lang?: 'en' | 'he';
  key?: boolean;
  near?: boolean;
} = {}): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  const write = (text: string, x: number, y: number, size: number) => {
    if (lang === 'he') comments.push(shx(text, x, y, size));
    else c.text(text, x, y, size);
  };
  // Frame and title strip.
  c.grey(0, 0.5);
  c.polyline(
    [
      [20, 20],
      [A3.width - 20, 20],
      [A3.width - 20, A3.height - 20],
      [20, A3.height - 20],
    ],
    's',
  );
  c.line(880, 20, 880, A3.height - 20);
  // Walls.
  const ox = 80;
  const oy = 260;
  const pt = (x: number, y: number): [number, number] => [
    ox + x * M100,
    oy + y * M100,
  ];
  c.grey(0, 1.4);
  c.polyline([pt(0, 0), pt(26, 0), pt(26, 18), pt(0, 18)], 's');
  // Cold water, and its legend row.
  c.pen(0x0040d9, 1.2);
  c.polyline([pt(2, 2), pt(2, 16), pt(8, 16)]);
  c.grey(0, 1);
  c.text('LEGEND', 900, 100, 11);
  c.pen(0x0040d9, 1.2);
  c.line(900, 140, 950, 140);
  c.text('Cold water', 960, 143, 9);
  // Title and scale.
  c.grey(0, 1);
  c.polyline(
    [
      [890, 640],
      [1170, 640],
      [1170, 750],
      [890, 750],
    ],
    's',
  );
  c.text('GROUND FLOOR SPRINKLER PLAN', 900, 670, 11);
  c.text('SCALE 1:100', 900, 690, 9);
  // The plan's symbols, with a light pen.
  const r = 0.2 * M100;
  c.pen(0x000000, 0.25);
  for (let i = 0; i < CUT_KEY.placed.disc; i++) disc(c, ...pt(4 + 4 * i, 4), r);
  for (let i = 0; i < CUT_KEY.placed.ring; i++)
    circle(c, ...pt(4 + 4 * i, 8), r);
  for (let i = 0; i < CUT_KEY.placed.rayed; i++)
    rayed(c, ...pt(4 + 4 * i, 12), r);
  for (let i = 0; i < CUT_KEY.placed.square; i++)
    c.square(...pt(18 + 4 * i, 14), 2 * r);
  if (!key) return buildPdf([{ ...A3, content: c, comments }]);
  // The key: a frame, a title, and a sample of each kind, heavier.
  c.grey(0, 0.5);
  c.polyline(
    [
      [40, 40],
      [320, 40],
      [320, 200],
      [40, 200],
    ],
    's',
  );
  c.text('SYMBOLS', 60, 60, 9);
  const sx = lang === 'he' ? 280 : 80;
  c.pen(0x000000, 0.5);
  disc(c, sx, 90, r);
  circle(c, sx, 115, r);
  rayed(c, sx, 140, r);
  c.square(sx, 165, 2 * r);
  if (near) {
    // A head placed beside the key column, outside the cut box and clear
    // of every sample: in English under the column, in Hebrew a few points
    // beside the cut sample, on the side away from the captions.
    c.pen(0x000000, 0.25);
    if (lang === 'he') rayed(c, sx + 28, 154, r);
    else rayed(c, sx, 186, r);
  }
  c.grey(0, 1);
  const cx = lang === 'he' ? 215 : sx + 16;
  CUT_KEY_CAPTIONS[lang].forEach((t, i) => {
    write(t, cx, 93 + i * 25, 8);
  });
  return buildPdf([{ ...A3, content: c, comments }]);
}
