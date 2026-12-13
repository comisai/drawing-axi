// Entirely invented sheets. Expected lengths come from the geometry below.
import { seal } from '../../src/commands/common.ts';
import { circle, disc } from './cut-key.ts';
import { WORDED } from './label-filing.ts';
import { buildPdf, type Comment, Content, turnPage } from './pdf.ts';

export interface SheetOptions {
  seed: number;
  lang: 'en' | 'he';
  units: 'metric' | 'inch';
  rotate: 0 | 90 | 180 | 270;
  scale: 50 | 100 | 200;
  shift?: [number, number];
}

export function* conventions(): Generator<SheetOptions> {
  for (const seed of [17, 513])
    for (const lang of ['en', 'he'] as const)
      for (const units of ['metric', 'inch'] as const)
        for (const rotate of [0, 90, 270] as const)
          yield { seed, lang, units, rotate, scale: 100 };
}

function mulberry32(seed: number) {
  return () => {
    seed += 0x6d2b79f5;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const width = 1200,
  height = 820;
function plan(o: SheetOptions) {
  const m = ((72 / 25.4) * 1000) / o.scale;
  const c = new Content();
  const comments: Comment[] = [];
  const random = mulberry32(o.seed);
  const words = WORDED[o.lang === 'he' ? 'hebrew' : 'latin'];
  const finish = () => {
    c.grey(0).text(
      o.units === 'metric'
        ? `1:${o.scale}`
        : `1" = ${Math.floor(o.scale / 12)}'-${o.scale % 12}"`,
      950,
      760,
      8,
    );
    const pdf = buildPdf([{ width, height, content: c, comments }]);
    return o.rotate ? turnPage(pdf, o.rotate) : pdf;
  };
  // Keep the sample and its caption upright when the page turns.
  const angle = (o.rotate * Math.PI) / 180;
  const a = Math.round(Math.cos(angle)),
    b = Math.round(Math.sin(angle));
  const legend = (colour: number, caption: string) => {
    const [x, y] = [1000, 180];
    const point = (u: number, v: number): [number, number] => [
      x + a * u + b * v,
      y - b * u + a * v,
    ];
    c.pen(colour, 1).line(...point(-70, 0), ...point(-20, 0));
    const [tx, ty] = point(-12, 3);
    {
      const [rx, ry] = point(65, -5);
      comments.push({
        text: caption,
        x0: Math.min(tx, rx),
        y0: Math.min(ty, ry),
        x1: Math.max(tx, rx),
        y1: Math.max(ty, ry),
      });
    }
    const [cx, cy] =
      o.rotate === 90
        ? [height - y, x]
        : o.rotate === 270
          ? [y, width - x]
          : o.rotate === 180
            ? [width - x, height - y]
            : [x, y];
    return [cx - 85, cy - 20, cx + 85, cy + 20].join(',');
  };
  return { m, c, comments, words, random, legend, finish };
}

export const captions = {
  captions: 40,
  strokesOnly: 20,
  frame: true,
  viewport: true,
  cloud: true,
  crossingPipeM: 12,
  inSystemCaption: true,
};
export function captionSheet(o: SheetOptions, k: typeof captions) {
  const { m, c, comments, words, random, legend, finish } = plan(o);
  const orange = 0xff8000,
    blue = 0x0040d9;
  const box = legend(blue, words.legend[0]);
  const y = 120 + Math.floor(random() * 10);
  c.pen(blue).line(110, 560, 110 + 10 * m, 560);
  if (k.inSystemCaption) {
    comments.push({ text: words.cold, x0: 320, y0: 442, x1: 360, y1: 448 });
    c.line(322, 446, 346, 446);
  }
  c.pen(orange, 0.4);
  let ink = 0;
  for (let i = 0; i < k.captions + k.strokesOnly; i++) {
    const x = 140 + (i % 10) * 60 + Math.floor(random() * 6);
    const top = y + Math.floor(i / 10) * 45;
    if (i < k.captions)
      comments.push({
        text: words.hot,
        x0: x,
        y0: top,
        x1: x + 20,
        y1: top + 6,
      });
    for (let j = 0; j < 3; j++) {
      const u = x + 7 * j;
      c.line(u, top, u, top + 6).line(u, top + 6, u + 3, top + 6);
      ink += 9;
    }
  }
  if (k.crossingPipeM)
    c.pen(orange).line(110, y + 3, 110 + m * k.crossingPipeM, y + 3);
  c.layer('B').pen(orange, 0.5);
  if (k.frame) {
    c.polyline(
      [
        [20, 20],
        [1180, 20],
        [1180, 800],
        [20, 800],
      ],
      's',
    );
    c.line(880, 20, 880, 800).line(880, 700, 1180, 700);
    ink += 2 * (1160 + 780) + 780 + 300;
  }
  if (k.viewport) {
    c.polyline(
      [
        [80, 80],
        [830, 80],
        [830, 640],
        [80, 640],
      ],
      's',
    );
    ink += 2 * (750 + 560);
  }
  c.end();
  if (k.cloud) {
    c.pen(0x8000ff, 0.7);
    // Twelve equal bulges. Keep their chords exact at the writer's precision.
    const points: [number, number][] = [];
    for (const [x, y, dx, dy] of [
      [500, 380, 1, 0],
      [560, 380, 0, 1],
      [560, 440, -1, 0],
      [500, 440, 0, -1],
    ] as const)
      for (let i = 0; i < 3; i++)
        for (const [u, v] of [
          [0, 0],
          [4, 6],
          [10, 8],
          [16, 6],
        ] as const)
          points.push([
            x + (20 * i + u) * dx + v * dy,
            y + (20 * i + u) * dy - v * dx,
          ]);
    c.polyline(points, 's');
    ink += 12 * 2 * (Math.hypot(4, 6) + Math.hypot(6, 2));
  }
  return {
    pdf: finish(),
    legend: box,
    expect: {
      setAsideM: ink / m,
      unassignedM: k.crossingPipeM,
      assignedM: 10 + (k.inSystemCaption ? 24 / m : 0),
    },
  };
}

export const filedColours = {
  legendFiled: true,
  resembled: true,
  noted: true,
  asked: true,
};

export function filedColoursSheet(o: SheetOptions, k: typeof filedColours) {
  const { m, c, comments, words, random, legend, finish } = plan(o);
  const box = legend(0x0040d9, words.legend[0]);
  const x = 80 + Math.round(random() * 10);
  const line = (colour: number, y: number, length: number) =>
    c.pen(colour, 1).line(x, y, x + m * length, y);
  for (let i = 0; i < 6; i++) line(0x0040d9, 100 + i * 45, 18);
  if (k.legendFiled) line(0x0040d9, 390, 3);
  if (k.resembled) {
    c.pen(0x0050df, 0.1);
    c.polyline(
      [
        [x, 430],
        [x + 5 * m, 430],
        [x + 5 * m, 435],
        [x, 435],
      ],
      'f',
    );
  }
  if (k.noted) {
    for (const y of [490, 540]) {
      line(0x00bfff, y, 2);
      comments.push({
        x0: x + 3,
        x1: x + 42,
        y0: y - 8,
        y1: y - 1,
        text: `${words.cold} ${o.units === 'inch' ? '3"' : 'Ø90'}`,
      });
    }
    line(0x00bfff, 590, 1);
  }
  if (k.asked) line(0xff00ff, 650, 10);
  const notes = Number(k.legendFiled) + Number(k.resembled) + Number(k.noted);
  return {
    pdf: finish(),
    legend: box,
    words,
    expect: { notes, rows: notes + Number(k.asked) },
  };
}

interface TagInput {
  series: string;
  numbers: number[];
  onBoth: number[];
  shared: number[][];
  sizes?: boolean;
  moved?: Record<number, number>;
  repeated?: number[];
  floors?: 1 | 2;
  join?: string;
  grid?: boolean;
  range?: string;
  ceilingSizes?: boolean;
  nearRun?: boolean;
  stray?: boolean;
  split?: boolean;
  suffixes?: [string, string];
}
export function tagSet(o: SheetOptions, t: TagInput) {
  const [dx, dy] = o.shift ?? [0, 0];
  const draw = (other: boolean) => {
    const { c, comments, legend, words, random, finish } = plan({
      ...o,
      rotate: other ? o.rotate : 0,
    });
    const box = legend(0x0040d9, words.legend[0]);
    const nums = other ? t.onBoth : t.numbers;
    const sized = other ? (t.ceilingSizes ?? t.sizes) : t.sizes;
    if (t.stray)
      comments.push({ text: 'V8+V9', x0: 20, y0: 10, x1: 50, y1: 16 });
    c.grey(0, 0.6);
    const label = (text: string, x: number, y: number) => {
      const w = Math.min(13, Math.max(5, text.length * 2.1));
      comments.push({ text, x0: x - w, y0: y - 4, x1: x + w, y1: y + 4 });
    };
    const point = (ns: number[], i: number) => {
      const x =
        140 +
        (i % 5) * 122 +
        (t.grid ? 0 : Math.floor(random() * 10)) +
        (other ? dx + ((t.moved?.[ns[0] as number] ?? 0) * 72) / 25.4 : 0);
      const y =
        (t.grid
          ? 60
          : 180 + Math.floor(i / 5) * 105 + Math.floor(random() * 30)) +
        (other ? dy : 0);
      if (!ns.every((n) => nums.includes(n))) return;
      circle(c, x, y, 15);
      if (t.grid) c.line(x, y + 15, x, y + 650);
      else disc(c, x + 20, y, 2);
      label(
        t.range ??
          ns
            .map((n) => t.series + n + (t.suffixes?.[other ? 1 : 0] ?? ''))
            .join(t.join ?? '+'),
        x,
        y - (sized ? 5 : 0),
      );
      if (t.nearRun && i === 0) {
        c.pen(0x0040d9, 1).line(x - 65, y + 10, x + 65, y + 10);
        c.grey(0, 0.6);
      }
      if (sized) label(o.units === 'inch' ? '3"' : 'Ø110', x, y + 5);
    };
    for (const [i, n] of t.numbers.entries()) {
      const shared =
        other && t.split ? undefined : t.shared.find((ns) => ns.includes(n));
      if (!shared || n === shared[0]) point(shared ?? [n], i);
    }
    if (!other)
      for (const [i, n] of (t.repeated ?? []).entries())
        point([n], t.numbers.length + i);
    return { pdf: finish(), box };
  };
  const floor = draw(false),
    ceiling = draw(true);
  const [a, b, tx, ty] =
    o.rotate === 90
      ? [0, -1, -dx, height - dy]
      : o.rotate === 270
        ? [0, 1, width - dx, -dy]
        : o.rotate === 180
          ? [-1, 0, width - dx, height - dy]
          : [1, 0, -dx, -dy];
  const overlap = seal({
    general: { file: 'floor.pdf', page: 1 },
    details: [
      {
        file: 'ceiling.pdf',
        page: 1,
        placed: true,
        detail_m: 10,
        shared_m: 8,
        fit: { text: 'synthetic', scale: 1, transform: { a, b, tx, ty } },
      },
    ],
    totals: {},
    systems: [],
    runs: [],
  });
  const missing: number[] = [];
  for (let i = Math.min(...t.numbers); i < Math.max(...t.numbers); i++)
    if (!t.numbers.includes(i)) missing.push(i);
  const points =
    t.numbers.length +
    (t.repeated?.length ?? 0) -
    t.shared.reduce((sum, g) => sum + g.length - 1, 0);
  return {
    floor: floor.pdf,
    ceiling: ceiling.pdf,
    legends: [floor.box, ceiling.box] as const,
    overlap,
    expect: {
      points: points + (t.floors === 2 ? t.onBoth.length : 0),
      numbers: t.numbers.length,
      missing,
    },
  };
}

export function conflictSheet(
  o: SheetOptions,
  k: {
    branch: '3"' | 'DN80' | 'Ø90' | 'Ø75';
    dropped: boolean;
    bothOnOne: boolean;
    tie: boolean;
  },
) {
  const { m, c, comments, words, random, legend, finish } = plan(o);
  const region = legend(0x0040d9, words.legend[0]);
  const x = 380 + Math.round(random() * 30);
  const y = 200;
  const gravity = k.branch === '3"';
  const main = gravity ? (o.lang === 'he' ? '%2-200Ø' : 'Ø200-2%') : '3" 2%';
  c.pen(0x0040d9, 1).line(100, y, 100 + 20 * m, y);
  comments.push({ text: main, x0: 140, x1: 188, y0: y - 6, y1: y });
  if (k.bothOnOne)
    comments.push({ text: k.branch, x0: x - 12, x1: x + 12, y0: y - 6, y1: y });
  else {
    c.line(x, y, x, y + 6 * m);
    if (k.dropped) c.line(x + 10, y + 55, x + 10, y + 6 * m);
    const offset = k.tie ? 5 : 3;
    comments.push({
      text: k.branch,
      x0: x + offset - 3,
      x1: x + offset + 3,
      y0: y + 75,
      y1: y + 99,
    });
  }
  const conflicts = Number(gravity || k.branch === 'Ø75');
  return {
    pdf: finish(),
    legend: region,
    expect: {
      conflicts,
      sizes: {
        branch: k.tie || k.bothOnOne ? null : conflicts ? k.branch : '3"',
      },
    },
  };
}

export function carrySheet(
  o: SheetOptions,
  k: {
    legsM: number[];
    bendGapPt: number;
    slopeForm: 'dash' | 'mirrored' | 'i=';
    chamber: boolean;
    branch: boolean;
    codedBranch?: boolean;
    pressure: boolean;
  },
) {
  const { m, c, comments, words, random, legend, finish } = plan(o);
  const region = legend(0x0040d9, words.legend[0]);
  const main = o.units === 'metric' ? 'Ø200' : '6"';
  const label =
    k.slopeForm === 'i='
      ? `${main} i=2%`
      : o.units === 'inch'
        ? '6" 2%'
        : k.slopeForm === 'mirrored'
          ? '%2-200Ø'
          : 'Ø200-2%';
  const start = 75 + Math.round(random() * 30);
  function draw(pressure: boolean) {
    let x = start,
      y = pressure ? 455 : 105;
    c.pen(pressure ? 0xce0033 : 0x0040d9, 1);
    comments.push({
      text: pressure ? 'W-3"' : label,
      x0: x + 30,
      x1: x + 84,
      y0: y - 6,
      y1: y,
    });
    for (const [i, length] of k.legsM.entries()) {
      const dx = i % 2 ? 0 : 1,
        dy = i % 2 ? 1 : 0;
      const u = x + length * m * dx,
        v = y + length * m * dy;
      const n = Math.round((length * m + 5) / 17);
      c.dashes(x, y, u, v, (length * m + 5) / n - 5, 5);
      if (!pressure && k.branch && i === 2) {
        const bx = (x + u) / 2;
        c.line(bx, y, bx, y - 3 * m);
        comments.push({
          text: k.codedBranch ? 'B-Ø125' : 'Ø125-2%',
          x0: bx,
          x1: bx + 6,
          y0: y - 65,
          y1: y - 20,
        });
      }
      x = u + dx * k.bendGapPt;
      y = v + dy * k.bendGapPt;
    }
    if (!pressure && k.chamber) {
      c.line(x, y, x, y + 3 * m);
      circle(c.grey(0, 0.5), x - k.bendGapPt / 2, y, 9);
    }
  }
  draw(false);
  if (k.pressure) draw(true);
  return {
    pdf: finish(),
    legend: region,
    label,
    expect: {
      main: { size: main, m: k.legsM.reduce((s, n) => s + n, 0) },
      branch: { size: 'Ø125', m: 3 },
      after: { size: null, m: 3 },
    },
  };
}
