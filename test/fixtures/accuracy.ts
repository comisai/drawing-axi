// Entirely invented sheets. Expected lengths come from the geometry below.
import { seal } from '../../src/commands/common.ts';
import { sheetKeyOf } from '../../src/drawing/cache.ts';
import { circle, disc } from './cut-key.ts';
import { WORDED } from './label-filing.ts';
import { buildPdf, type Comment, Content, turnPage } from './pdf.ts';
import { PT_PER_M, samplePages } from './sample.ts';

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

/** Six 18 m reference lines and up to 28 distinct two-metre samples. */
export function colourSamples(
  o: SheetOptions,
  colours: readonly (number | [number, string])[],
  labelled = 0,
) {
  const { m, c, comments, words, random, legend, finish } = plan(o);
  const box = legend(0x0040d9, words.legend[0]);
  const left = 80 + Math.round(random() * 10);
  for (let i = 0; i < 6; i++) {
    const y = 50 + i * 35;
    c.pen(0x0040d9, 1).line(left, y, left + 18 * m, y);
  }
  for (const [i, sample] of colours.entries()) {
    const x = left + (i % 2) * 380;
    const y = 275 + Math.floor(i / 2) * 36;
    const [colour, layer] = typeof sample === 'number' ? [sample] : sample;
    if (layer) c.layer(layer);
    c.pen(colour, 1).line(x, y, x + 2 * m, y);
    if (layer) c.end();
    if (i < labelled)
      comments.push({
        x0: x + 3,
        x1: x + 42,
        y0: y - 8,
        y1: y - 1,
        text: `${words.cold} ${o.units === 'inch' ? '3"' : 'Ø90'}`,
      });
  }
  return { pdf: finish(), legend: box };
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
    general: {
      file: 'floor.pdf',
      page: 1,
      sheet_key: sheetKeyOf(floor.pdf, 1),
    },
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

/** The distances are clear paper gaps, from the text box to a line. */
export function reachSheet(
  o: SheetOptions,
  gaps: (number | null)[],
  plain = false,
) {
  const { m, c, comments, words, random, legend, finish } = plan(o);
  const region = legend(0x0040d9, words.legend[0]);
  const size = o.units === 'metric' ? 'Ø125' : '5"';
  const text = plain ? size : `${size}-2%`;
  const length = 10;
  c.layer('ROUTE').pen(0x0040d9, 1);
  for (const [i, gap] of gaps.entries()) {
    const x = 100 + Math.round(random() * 20),
      y = 100 + 95 * i;
    c.line(x, y, x + length * m, y);
    if (gap === null) continue;
    const y1 = y - (gap * 72) / 25.4;
    comments.push({ text, x0: x + 60, x1: x + 104, y0: y1 - 6, y1 });
  }
  c.end();
  return { pdf: finish(), legend: region, size, length };
}

export function chamberLegs(
  o: SheetOptions,
  last: 'same' | 'different' | 'absent',
  note = false,
  coded = false,
) {
  const { m, c, comments, words, random, legend, finish } = plan(o);
  const region = legend(0x0040d9, words.legend[0]);
  const x = 200 + Math.round(random() * 30),
    y = 200;
  const size = o.units === 'metric' ? 'Ø125' : '5"';
  const width = 6,
    middle = 4;
  const turn = x + width * m,
    end = y + middle * m;
  c.layer('ROUTE')
    .pen(0x0040d9, 1)
    .line(x, y, turn, y)
    .line(turn, y, turn, end)
    .line(turn, end, turn + width * m, end)
    .end();
  circle(c.grey(0, 0.5), turn, y, 9);
  circle(c, turn, end, 9);
  comments.push({
    text: coded ? `Q-${size}` : `${size}-2%`,
    x0: x + 40,
    x1: x + 80,
    y0: y - 6,
    y1: y,
  });
  if (last !== 'absent')
    comments.push({
      text: coded
        ? `Q-${last === 'same' ? size : 'Ø200'}`
        : `${last === 'same' ? size : 'Ø200'}-1%`,
      x0: turn + 40,
      x1: turn + 80,
      y0: end - 6,
      y1: end,
    });
  if (note)
    comments.push({
      text: 'line 2" to rack',
      x0: turn + 1,
      x1: turn + 7,
      y0: y + 30,
      y1: end - 30,
    });
  return { pdf: finish(), legend: region, size, width, middle };
}

export const channels = {
  pieces: [
    { lengthM: 5, angle: 0 },
    { lengthM: 3.5, angle: 90 },
    { lengthM: 2, angle: 0 },
  ],
  widthM: 0.15,
  inner: 'bars' as 'bars' | 'hatch' | 'none',
  sample: true,
  code: true,
  catalogue: true,
  endToEndMm: 2,
  contrast: true,
};
export function channelSheet(
  o: SheetOptions,
  k: Omit<typeof channels, 'endToEndMm'> & {
    endToEndMm?: number;
    cornerGap?: number;
    leader?: boolean;
    colour?: number;
    layer?: string;
    insetM?: number;
    conflict?: boolean;
    singleRow?: boolean;
  },
) {
  const { m, c, comments, words, random, finish } = plan(o);
  const caption = o.lang === 'he' ? words.cold : 'Narrow assembly';
  const section = o.units === 'inch' ? '6" wide' : '150';
  const row = `CH-1 ${caption} ${section}`;
  const width = k.widthM * m;
  const colour = k.colour ?? 0x0040d9;
  const draw = (x: number, y: number, deg: number, length: number) => {
    const a = (deg * Math.PI) / 180;
    const point = (u: number, v: number): [number, number] => [
      x + u * Math.cos(a) - v * Math.sin(a),
      y + u * Math.sin(a) + v * Math.cos(a),
    ];
    if (k.layer) c.layer(k.layer);
    c.pen(colour, 0.6);
    const gap = k.cornerGap ?? 0;
    c.line(...point(0, 0), ...point(length, 0));
    c.line(...point(0, width), ...point(length, width));
    for (const u of [gap, length - gap])
      c.line(...point(u, 0), ...point(u, width));
    if (k.insetM) {
      const d = k.insetM * m;
      for (const v of [d, width - d])
        c.line(...point(d, v), ...point(length - d, v));
      for (const u of [d, length - d])
        c.line(...point(u, d), ...point(u, width - d));
    }
    if (k.inner !== 'none')
      for (let u = 0.1 * m; u < length - 0.05 * m; u += 0.1 * m) {
        const dx = k.inner === 'hatch' ? 1.2 : 0;
        c.line(...point(u - dx, 0), ...point(u + dx, width));
        if (dx) c.line(...point(u + dx, 0), ...point(u - dx, width));
      }
    if (k.layer) c.end();
  };
  const start = 100 + Math.round(random() * 40);
  for (const [i, p] of k.pieces.entries()) {
    const u =
      i === 2
        ? (k.pieces[0]?.lengthM ?? 0) * m + ((k.endToEndMm ?? 2) * 72) / 25.4
        : 0;
    const a = ((k.pieces[0]?.angle ?? 0) * Math.PI) / 180;
    draw(
      i === 1 ? 580 : start + u * Math.cos(a),
      i === 1 ? 310 : 270 + u * Math.sin(a),
      p.angle,
      p.lengthM * m,
    );
  }
  if (k.code) {
    const offset = k.leader ? 70 : 4;
    comments.push({
      text: 'CH-1',
      x0: start - 3,
      x1: start + 19,
      y0: 270 - offset - 6,
      y1: 270 - offset,
    });
    if (k.leader) c.grey(0, 0.3).line(start + 8, 270 - offset, start, 270);
    if (k.conflict)
      comments.push({ text: 'FD-1', x0: 575, x1: 595, y0: 298, y1: 304 });
  }
  if (k.catalogue) {
    comments.push({ text: row, x0: 850, x1: 980, y0: 548, y1: 556 });
    if (!k.singleRow)
      comments.push({
        text: `FD-1 ${words.hot}`,
        x0: 850,
        x1: 974,
        y0: 562,
        y1: 570,
      });
  }
  if (k.sample) {
    draw(830, 130, 0, 53);
    comments.push({ text: row, x0: 892, x1: 1025, y0: 128, y1: 136 });
  }
  if (k.contrast) {
    c.pen(0xce0033, 1)
      .line(100, 640, 100 + 5 * m, 640)
      .line(100, 644, 100 + 5 * m, 644);
    c.pen(0x229900, 1).polyline(
      [
        [550, 620],
        [580, 620],
        [580, 640],
        [550, 640],
      ],
      's',
    );
  }
  const key =
    o.rotate === 90
      ? [height - 150, 820, height - 110, 1040]
      : o.rotate === 270
        ? [110, 1200 - 1040, 150, 1200 - 820]
        : o.rotate === 180
          ? [1200 - 1040, height - 150, 1200 - 820, height - 110]
          : [820, 110, 1040, 150];
  return {
    pdf: finish(),
    key: key.join(','),
    caption,
    section,
    expect: {
      count: k.pieces.length,
      lengthM: k.pieces.reduce((s, p) => s + p.lengthM, 0),
      ...(k.insetM
        ? {
            innerLengthM: k.pieces.reduce(
              (s, p) => s + p.lengthM - 2 * (k.insetM ?? 0),
              0,
            ),
            innerWidthM: k.widthM - 2 * k.insetM,
          }
        : {}),
    },
  };
}

export function framedViews() {
  const comments: Comment[] = [];
  const c = new Content();
  const m = (72 / 25.4) * 10;
  c.pen(0xcc2200, 1);
  for (const [y, scale, length] of [
    [200, m, 10],
    [260, m, 10],
    [520, m * 2, 6],
  ] as const) {
    for (let x = 80; x < 80 + length * scale; x += 100)
      c.line(x, y, Math.min(x + 100, 80 + length * scale), y);
    const w = 0.15 * scale;
    c.pen(0x0040d9, 0.6).polyline(
      [
        [120, y + 10],
        [120 + 2 * scale, y + 10],
        [120 + 2 * scale, y + 10 + w],
        [120, y + 10 + w],
      ],
      's',
    );
    c.pen(0xff8000, 0.5).line(200, y + 3, 200 + scale * 0.2, y + 3);
    comments.push({
      text: 'Caption',
      x0: 200,
      x1: 200 + scale * 0.2,
      y0: y + 1,
      y1: y + 5,
    });
    c.pen(0xcc2200, 1);
  }
  c.text('GROUND FLOOR PLAN  SCALE 1:100', 80, 300, 10);
  c.text('ROOF PLAN  SCALE 1:50', 80, 560, 10);
  return buildPdf([{ width: 1280, height: 800, content: c, comments }]);
}
export function cappedBar() {
  const pages = samplePages();
  const c = pages[0]?.content;
  c?.layer('TITLE').grey(0, 0.7);
  for (const x of [1090, 1090 + PT_PER_M * 10]) c?.line(x, 820, x, 826);
  c?.end();
  return buildPdf(pages, { hidden: ['OLD'] });
}
export function registeredItems(secondWidth = false, caption = false) {
  const c = new Content();
  const m = (72 / 25.4) * 10;
  c.grey(0.5, 0.4);
  for (let i = 0; i < 24; i++) {
    const x = 80 + 29 * i,
      y = 87 + 23 * i;
    c.line(x, 180 + (i % 3) * 10, x, 430 - i * 3);
    c.line(110 + 2 * i, y, 740 - i * 4, y);
  }
  c.pen(0x0040d9, 0.6);
  c.line(180, 255, 180 + 10 * m, 255);
  for (const [y, w] of (secondWidth
    ? [
        [360, 0.15],
        [445, 0.4],
      ]
    : [[360, 0.15]]) as [number, number][]) {
    c.polyline(
      [
        [170, y],
        [170 + 5 * m, y],
        [170 + 5 * m, y + w * m],
        [170, y + w * m],
      ],
      's',
    );
  }
  c.grey(0).text('1:100', 950, 760, 8);
  const comments = caption
    ? [{ text: 'CH-1 Assembly 150', x0: 320, y0: 358, x1: 395, y1: 366 }]
    : [];
  return buildPdf([{ width, height, content: c, comments }]);
}
