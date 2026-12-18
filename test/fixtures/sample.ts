// One made-up plumbing sheet, drawn the way CAD plots come: named layers,
// lines plotted as dashes, stroke-font text kept as comments (Hebrew typed on
// Latin keys), a scale bar, a legend, riser tags and symbols. Every length is
// chosen here, so tests can state the exact answer.

import {
  buildPdf,
  type Comment,
  Content,
  type PageSpec,
  type PdfOptions,
} from './pdf.ts';

/** The sheet says 1:100 and is plotted at 98% of it. */
export const PLOT_FACTOR = 0.98;
export const PT_PER_M = (72 / 25.4) * 10 * PLOT_FACTOR;
const m = (metres: number): number => metres * PT_PER_M;

export const SHEET = { width: 1400, height: 900 };
/** The plan, without the legend and the scale bar. */
export const PLAN = '0,0,1000,900';

export const COLORS = {
  sewer: 0xff00ff,
  rain: 0x00bfff,
  fire: 0xff0000,
  water: 0x0000ff,
  waterBranch: 0x00ffff,
  walls: 0xadadad,
  ink: 0x000000,
};

/** A reviewer's remark, long enough to be cut in default output. */
export const REVIEW_NOTE = `Check ${'the falls on this branch and '.repeat(22)}confirm.`;

/** What the sheet holds, in metres, for tests to assert against. */
export const EXPECT = {
  sewer: { total: 43, d160: 30, d160Labelled: 20, d200: 8, unsized: 5 },
  rain: { total: 12, d110: 12 },
  fire: { total: 15 },
  water: { total: 9, branch: 3 },
  tags: { O: 3, G: 2 },
  squares: 4,
  triangles: 2,
  layers: 9,
};

export function samplePages(): PageSpec[] {
  const c = new Content();
  const comments: Comment[] = [];
  const lettering: Array<[number, number, number, number]> = [];
  /** A stroke-font label: a comment, and a few strokes where its glyphs are. */
  const label = (text: string, cx: number, cy: number, w: number, h = 13) => {
    comments.push({
      text,
      x0: cx - w / 2,
      y0: cy - h / 2,
      x1: cx + w / 2,
      y1: cy + h / 2,
    });
    lettering.push([cx - w / 2, cy - h / 2, w, h]);
  };
  // The building's outline, from an architect's reference file.
  c.layer('XREF|Walls')
    .pen(COLORS.walls, 0.7)
    .polyline(
      [
        [60, 60],
        [980, 60],
        [980, 860],
        [60, 860],
      ],
      's',
    )
    .text('NOTE A', 80, 80)
    .end();

  // Sewer: A 20 m with a size, B 10 m joined to it, C 8 m with a size, D 5 m bare.
  c.layer('SEWER').pen(COLORS.sewer, 2);
  c.dashes(100, 200, 100 + m(20), 200);
  c.dashes(100 + m(20), 200, 100 + m(20), 200 + m(10));
  c.dashes(100, 480, 100 + m(8), 480);
  c.dashes(100, 540, 100 + m(5), 540);
  c.end();
  label('%%C160-1%', 100 + m(10), 194.5, 46);
  label('%%C200-1%', 100 + m(4), 474.5, 46);

  // Rain: 12 m, its size written just above it.
  c.layer('RAIN')
    .pen(COLORS.rain, 2)
    .dashes(100, 620, 100 + m(12), 620)
    .end();
  label('%%C110-2%', 100 + m(6), 614.5, 46);

  // Fire: 15 m passing straight through the middle of the rain pipe's label.
  // It is plotted with breaks for its linetype letter.
  c.layer('FIRE')
    .pen(COLORS.fire, 0.6)
    .dashes(100, 614.5, 100 + m(15), 614.5, 60, 16)
    .end();

  // Water: 9 m, broken to make room for its own label; and a 3 m branch in
  // another colour of the same layer.
  const wx = 100 + m(4.5);
  c.layer('WATER')
    .pen(COLORS.water, 1.5)
    .line(100, 720, wx - 10, 720)
    .line(wx + 10, 720, 100 + m(9), 720)
    .pen(COLORS.waterBranch, 1.5)
    .line(100, 780, 100 + m(3), 780)
    .end();
  label('W-3"', wx, 720, 18, 8);

  // Riser tags: an identifier over a size.
  const tag = (id: string, size: string, x: number, y: number) => {
    label(id, x, y, 22, 12);
    label(size, x, y + 13, 30, 12);
  };
  tag('O1', '%%C110', 700, 300);
  tag('O2', '%%C110', 780, 300);
  tag('O3', '%%C110', 860, 300);
  tag('G1', '%%C75', 700, 380);
  tag('G2', '%%C75', 780, 380);

  // Symbols: four squares, and two triangles each with a filled dot.
  c.layer('SYMBOLS').pen(COLORS.ink, 0.7);
  for (const [x, y] of [
    [400, 320],
    [460, 320],
    [520, 320],
    [580, 320],
  ] as const)
    c.square(x, y, 6);
  for (const [x, y] of [
    [420, 380],
    [500, 380],
  ] as const) {
    c.polyline(
      [
        [x - 5, y + 4],
        [x + 5, y + 4],
        [x, y - 5],
      ],
      's',
    );
    c.polyline(
      [
        [x - 1, y],
        [x + 1, y],
        [x + 1, y + 2],
        [x - 1, y + 2],
      ],
      'f',
    );
  }
  c.end();

  // A layer that is switched off: a line a viewer does not show.
  c.layer('OLD')
    .pen(COLORS.ink, 1)
    .line(100, 840, 100 + m(25), 840)
    .end();

  // Notes in a Hebrew stroke font, a Latin length note, and reversed Latin.
  label('p,j 02X002 x"n', 300, 100, 80);
  label('l=15.90', 500, 100, 40);
  label(')EPDH(', 620, 100, 40);

  // A long remark a reviewer left on the sheet.
  comments.push({
    text: REVIEW_NOTE,
    x0: 840,
    y0: 700,
    x1: 960,
    y1: 760,
    author: 'Reviewer',
  });

  // The legend: a caption with a sample line on the layer it names.
  label('nert', 1300, 85, 30);
  const legend = (caption: string, y: number, layer: string, color: number) => {
    c.layer(layer).pen(color, 1.5).line(1060, y, 1120, y).end();
    label(caption, 1280, y, 140);
  };
  legend('mbr, chuc', 110, 'SEWER', COLORS.sewer);
  legend('mbr, bheuz nh dao', 135, 'RAIN', COLORS.rain);
  legend('mbr, nho fcuh ta )F(', 160, 'FIRE', COLORS.fire);
  legend('mbr, nho erho', 185, 'WATER', COLORS.waterBranch);

  // The scale bar: ten one-metre cells, every other one hatched.
  c.layer('TITLE').pen(COLORS.ink, 0.7);
  const bx = 1090;
  c.line(bx, 820, bx + m(10), 820).line(bx, 826, bx + m(10), 826);
  for (let cell = 0; cell < 10; cell += 2)
    for (let k = 1; k <= 5; k++)
      c.line(
        bx + m(cell) + (m(1) * k) / 6,
        820.6,
        bx + m(cell) + (m(1) * k) / 6,
        825.4,
      );
  c.end();
  // Its ends are numbered, as a bar's are: 0 and 10.
  label('0', bx, 810, 6, 8);
  label('10', bx + m(10), 810, 10, 8);
  label('1 : 100', 1340, 806, 40);
  label('ebwwn', 1290, 806, 30);

  // Lettering: the strokes a stroke font draws inside each label's box.
  c.layer('TEXT').pen(COLORS.ink, 0.5);
  for (const [x, y, w, h] of lettering)
    for (let k = 1; k <= 4; k++)
      c.line(x + (w * k) / 5, y + h * 0.3, x + (w * k) / 5, y + h * 0.7);
  c.end();

  // A second page: a detail at another scale, with no layers and no comments.
  const detail = new Content();
  detail.pen(COLORS.ink, 1).line(20, 100, 220, 100).text('SCALE 1:50', 20, 30);

  return [
    { ...SHEET, content: c, comments },
    { width: 300, height: 200, content: detail },
  ];
}

export function sampleDrawing(options: PdfOptions = {}): Buffer {
  return buildPdf(samplePages(), { hidden: ['OLD'], ...options });
}

/** One metre at a true 1:100, in points. */
const TRUE_M = (72 / 25.4) * 10;

/**
 * A second small sheet for the odd cases: a line broken wide for its linetype
 * letters, a layer whose name holds a plus sign, and a tag whose size is font
 * text. It states its scale in font text and has no scale bar.
 */
export function oddDrawing(): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  // A hydrant line of 14 m: pieces of 80 points, breaks of 34 points (12 mm),
  // each with the letters HF in it.
  c.layer('HYDRANT').pen(COLORS.fire, 0.6);
  const end = 100 + 14 * TRUE_M;
  for (let x = 100; x < end; x += 114) {
    c.line(x, 300, Math.min(end, x + 80), 300);
    if (x + 114 < end) c.text('HF', x + 91, 304, 8);
  }
  c.end();
  c.layer('A+B')
    .pen(COLORS.water, 1.5)
    .line(100, 400, 100 + 5 * TRUE_M, 400)
    .end();
  c.layer('C')
    .pen(COLORS.rain, 1.5)
    .line(100, 450, 100 + 3 * TRUE_M, 450)
    .end();
  // A line dashed wider than the default gap: 40 points on, 27 off (9.5 mm),
  // over 8 m.
  c.layer('WIDE').pen(COLORS.water, 0.6);
  for (let x = 100; x < 100 + 8 * TRUE_M; x += 67)
    c.line(x, 500, Math.min(100 + 8 * TRUE_M, x + 40), 500);
  c.end();
  // A pipe of 6 m dashed 30 on, 6 off, and its linetype letters plotted as
  // strokes: a bar of 3 points every 15, two points beside the pipe.
  c.layer('SPR').pen(COLORS.fire, 0.6);
  for (let x = 100; x < 100 + 6 * TRUE_M; x += 36)
    c.line(x, 550, Math.min(100 + 6 * TRUE_M, x + 30), 550);
  for (let x = 100; x < 100 + 6 * TRUE_M - 3; x += 15)
    c.line(x, 548, x + 3, 548);
  c.end();
  // A sewer line of 8 m whose size label sits 2.5 mm above it, as an office
  // writes them over a slope arrow: past the default reach of 1.5 mm.
  c.layer('SEW')
    .pen(COLORS.sewer, 0.6)
    .line(520, 200, 520 + 8 * TRUE_M, 200)
    .end();
  comments.push({ text: '%%C160-1%', x0: 600, y0: 180.9, x1: 650, y1: 192.9 });
  // A grey-water line whose size is written alone beside it, as one office
  // writes them; and a riser tag R2 whose size label lies beside another line.
  c.layer('GREY')
    .pen(COLORS.sewer, 0.6)
    .line(100, 150, 100 + 5 * TRUE_M, 150)
    .end();
  comments.push({ text: '%%C63', x0: 140, y0: 136, x1: 160, y1: 147 });
  // A fixture's label with its sizes in it, beside the same line further on.
  comments.push({ text: 'FD4"/2"', x0: 200, y0: 136, x1: 230, y1: 147 });
  // A water line named by its code, with its size written alone beside it.
  c.layer('CWL')
    .pen(COLORS.water, 0.6)
    .line(300, 120, 300 + 4 * TRUE_M, 120)
    .end();
  comments.push({ text: '%%C32', x0: 330, y0: 106, x1: 350, y1: 117 });
  comments.push({ text: 'CW1-%%C32', x0: 380, y0: 60, x1: 420, y1: 72 });
  c.layer('TAGLINE').pen(COLORS.rain, 0.6).line(650, 224, 760, 224).end();
  comments.push({ text: 'R2', x0: 689, y0: 194, x1: 711, y1: 206 });
  comments.push({ text: '%%C110', x0: 690, y0: 208, x1: 710, y1: 220 });
  // A coded size label that sits apart from its line, as one on a leader does.
  comments.push({ text: 'HF-%%C4"', x0: 275, y0: 234, x1: 325, y1: 246 });
  // A tag: a stroke-font identifier with its size in font text under it.
  comments.push({ text: 'R1', x0: 589, y0: 194, x1: 611, y1: 206 });
  c.text('4"', 594, 219, 10);
  c.text('SCALE 1:100', 500, 80, 10);
  return buildPdf([{ width: 800, height: 600, content: c, comments }]);
}

/**
 * A sheet whose drawing is a picture, as a print through a PDF printer makes
 * it: four picture tiles cover the page, and only the column grid and one
 * label are drawn as lines and text over them. It keeps no layers. With
 * `rooms` it is a plot that kept its text: that many room names lie over them.
 */
export function pictureDrawing(rooms = 0): Buffer {
  const c = new Content();
  const tile = (x: number, y: number) =>
    c.ops.push({
      kind: 'raw',
      text: `q 400 0 0 300 ${x} ${y} cm BI /W 1 /H 1 /CS /RGB /BPC 8 ID \xff\x88\x88 EI Q`,
    });
  tile(0, 0);
  tile(400, 0);
  tile(0, 300);
  tile(400, 300);
  c.pen(0xff8888, 0.5);
  for (const x of [100, 300, 500, 700]) c.line(x, 50, x, 550);
  for (const y of [100, 300, 500]) c.line(50, y, 750, y);
  c.text('SCALE 1:100', 600, 560, 10);
  for (let k = 0; k < rooms; k++)
    c.text(
      `ROOM ${k + 1}`,
      110 + (k % 6) * 100,
      60 + Math.floor(k / 6) * 90,
      8,
    );
  return buildPdf([{ width: 800, height: 600, content: c }]);
}

/** A page that is one picture and nothing else, as a scan is. */
export function scanLike(): Buffer {
  const c = new Content();
  c.ops.push({
    kind: 'raw',
    text: 'q 200 0 0 100 0 0 cm BI /W 1 /H 1 /CS /G /BPC 8 ID \x00 EI Q',
  });
  return buildPdf([{ width: 200, height: 100, content: c }]);
}

/** What the grey sheet holds, at its stated 1:100. */
export const GREY = {
  /** System A: ten solid runs of 100 m, 0.7 points wide. */
  a: { runs: 10, metres: 1000, style: '(no layer)@#666666 w0.70 solid' },
  /** System B: five dashed runs of 50 m, 0.35 points wide, in the same grey. */
  b: { runs: 5, metres: 250, style: '(no layer)@#666666 w0.35 dash6-3' },
};

/**
 * A sheet plotted with no layers and in greys only, as some offices plot:
 * light hatching, black walls, and two pipe systems in one grey that differ
 * only by line width and dash pattern. 1801 x 840 mm at 1:100.
 */
export function greyDrawing(hatching = 2000): Buffer {
  const c = new Content();
  const width = 5105;
  const height = 2381;
  c.grey(0.871, 0.1).dash();
  const across = Math.ceil(Math.sqrt(hatching * 2));
  for (let i = 0; i < hatching; i++) {
    const x = 50 + ((i % across) * (width - 100)) / across;
    const y = 50 + (Math.floor(i / across) * (height - 100)) / across;
    c.line(x, y, x + 6, y + 6);
  }
  c.grey(0, 0.5);
  for (let i = 0; i < 400; i++) {
    const x = 200 + (i % 40) * 110;
    const y = 200 + Math.floor(i / 40) * 180;
    c.line(x, y, x + 100, y);
  }
  const metre = (72 / 25.4) * 10;
  c.grey(0.4, 0.7).dash();
  for (let k = 0; k < GREY.a.runs; k++)
    c.line(1000, 600 + k * 20, 1000 + 100 * metre, 600 + k * 20);
  c.grey(0.4, 0.35).dash([6, 3]);
  for (let k = 0; k < GREY.b.runs; k++)
    c.line(1000, 1400 + k * 20, 1000 + 50 * metre, 1400 + k * 20);
  c.dash();
  for (let k = 0; k < GREY.a.runs; k++) c.text('A-110', 1200, 597 + k * 20);
  for (let k = 0; k < GREY.b.runs; k++) c.text('B-50', 1200, 1397 + k * 20);
  c.text('SCALE 1:100', 4600, 2300, 14);
  return buildPdf([{ width, height, content: c }], { compress: true });
}

/**
 * A legend of two filled swatches, so a sheet's one pipe colour is a system
 * the legend names: `PIPE RUN` in that colour, and `SPARE RUN` in a colour
 * no pipe is drawn in.
 */
export function swatchKey(
  c: Content,
  colour: number,
  x: number,
  y: number,
): void {
  const rows: Array<[number, string]> = [
    [colour, 'PIPE RUN'],
    [0x886611, 'SPARE RUN'],
  ];
  rows.forEach(([fill, caption], i) => {
    const top = y + i * 26;
    c.pen(fill, 0.1);
    c.polyline(
      [
        [x, top],
        [x + 18, top],
        [x + 18, top + 18],
        [x, top + 18],
      ],
      'f',
    );
    c.grey(0, 1);
    c.text(caption, x + 28, top + 12, 8);
  });
}

/** What the band sheet holds, at its stated 1:100. */
export const BANDS = {
  /** Four orange runs of 25 m, each a filled band 2.2 points wide. */
  sewer: {
    color: '#ff7f00',
    runs: 4,
    metres: 100,
    style: '(no layer)@#ff7f00 w2.20 band',
  },
  /**
   * One blue run of 30 m along a slope, drawn as two bands 1.46 and 1.54
   * points wide that meet end to end: both widths round to one style.
   */
  water: {
    color: '#0066ff',
    runs: 1,
    metres: 30,
    style: '(no layer)@#0066ff w1.50 band',
  },
};

/** A filled band from one point to another, `width` points across. */
export function band(
  c: Content,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  paint: 'f' | 'b' = 'f',
): void {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const nx = (-(y1 - y0) / length) * (width / 2);
  const ny = ((x1 - x0) / length) * (width / 2);
  // Five corners, with one in the middle of a long side, as programs export.
  c.polyline(
    [
      [x0 + nx, y0 + ny],
      [(x0 + x1) / 2 + nx, (y0 + y1) / 2 + ny],
      [x1 + nx, y1 + ny],
      [x1 - nx, y1 - ny],
      [x0 - nx, y0 - ny],
    ],
    paint,
  );
}

/**
 * A sheet with no layers whose pipes are thin filled bands, not lines, as
 * some programs export them: orange and blue pipes, grey walls drawn as bands
 * too, a grey scale bar of filled cells, coloured symbols that are not bands,
 * and a legend whose samples are bands. 1:100, no plot factor.
 */
export function bandDrawing(): Buffer {
  const c = new Content();
  const width = 3370;
  const height = 2384;
  const metre = (72 / 25.4) * 10;
  // Grey background lines, and walls drawn as grey filled bands.
  c.grey(0.4, 0.3);
  for (let k = 0; k < 20; k++) c.line(200, 300 + k * 60, 3000, 300 + k * 60);
  c.ops.push({ kind: 'raw', text: '0.5 g' });
  for (let k = 0; k < 6; k++)
    band(c, 200 + k * 400, 2000, 200 + k * 400 + 10 * metre, 2000, 4);
  c.ops.push({ kind: 'raw', text: '0 g' });
  // A scale bar of black filled cells: no pipe.
  for (let k = 0; k < 5; k += 2)
    band(c, 2600 + k * metre, 2250, 2600 + (k + 1) * metre, 2250, 3);
  // The orange sewer: four 25 m bands.
  c.pen(0xff7f00, 0.1);
  for (let k = 0; k < BANDS.sewer.runs; k++)
    band(c, 400, 500 + k * 300, 400 + 25 * metre, 500 + k * 300, 2.2);
  // Orange symbols that are fills but not bands: a square and a triangle.
  c.polyline(
    [
      [3100, 400],
      [3110, 400],
      [3110, 410],
      [3100, 410],
    ],
    'f',
  );
  c.polyline(
    [
      [3100, 500],
      [3140, 503],
      [3100, 506],
    ],
    'f',
  );
  // The blue water main: 30 m along a slope, in two bands that meet.
  c.pen(0x0066ff, 0.1);
  const ux = Math.cos(Math.PI / 6) * metre;
  const uy = Math.sin(Math.PI / 6) * metre;
  band(c, 1500, 600, 1500 + 12 * ux, 600 + 12 * uy, 1.46);
  band(c, 1500 + 12 * ux, 600 + 12 * uy, 1500 + 30 * ux, 600 + 30 * uy, 1.54);
  c.text('SCALE 1:100', 2900, 2300, 14);
  for (let k = 0; k < BANDS.sewer.runs; k++)
    c.text('D160 - 1%', 700, 490 + k * 300, 8);
  return buildPdf([{ width, height, content: c }], { compress: true });
}

/** A legend whose samples are filled bands, beside a band of each colour. */
export function bandLegend(): Buffer {
  const c = new Content();
  c.pen(0xff7f00, 0.1);
  band(c, 100, 100, 160, 100, 2);
  band(c, 100, 400, 700, 400, 2);
  c.pen(0x0066ff, 0.1);
  band(c, 100, 130, 160, 130, 2);
  band(c, 100, 450, 700, 450, 2);
  c.pen(0xffbf00, 0.1);
  band(c, 100, 160, 160, 160, 2);
  band(c, 100, 500, 700, 500, 2);
  c.pen(0x000000, 0.1);
  c.text('SEWER', 180, 103, 8);
  c.text('WATER', 180, 133, 8);
  c.text('VENT', 180, 163, 8);
  c.text('SCALE 1:100', 700, 550, 10);
  return buildPdf([{ width: 800, height: 600, content: c }]);
}

/** What the swatch sheet holds, at its stated 1:50. */
export const SWATCH = {
  /** 40 m of orange Ø160 in two runs, 20 m of it labelled beside the pipe. */
  san: {
    color: '#ff7f00',
    code: 'SAN',
    metres: 40,
    labelled: 20,
    style: '(no layer)@#ff7f00 w9.10 band',
  },
  /** 15 m of purple Ø110, labelled away from the pipe with a leader line. */
  dr: {
    color: '#8000ff',
    code: 'DR',
    metres: 15,
    style: '(no layer)@#8000ff w6.20 band',
  },
};

/**
 * A sheet with no layers at 1:50 whose pipes are each two filled half bands
 * outlined in thin black, as some programs export them, and whose legend
 * pairs a filled square swatch with a code and a caption on each row. A size
 * label sits beside one pipe's edge, clear of its middle line.
 */
export function swatchDrawing(): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  const width = 1800;
  const height = 1200;
  const metre = ((72 / 25.4) * 1000) / 50;
  /** A pipe from x0 to x1 on y, `size` mm wide, as two halves and an outline. */
  const pipe = (
    color: number,
    x0: number,
    x1: number,
    y: number,
    size: number,
  ) => {
    const w = (size / 1000) * metre;
    c.pen(color, 0.1);
    c.polyline(
      [
        [x0, y - w / 2],
        [x1, y - w / 2],
        [x1, y],
        [x0, y],
      ],
      'f',
    );
    c.polyline(
      [
        [x0, y],
        [x1, y],
        [x1, y + w / 2],
        [x0, y + w / 2],
      ],
      'f',
    );
    c.ops.push({ kind: 'raw', text: '0 0 0 RG 0.28 w' });
    c.polyline(
      [
        [x0, y - w / 2],
        [x1, y - w / 2],
        [x1, y + w / 2],
        [x0, y + w / 2],
      ],
      's',
    );
  };
  // Grey walls.
  c.grey(0.4, 0.5);
  for (let k = 0; k < 8; k++) c.line(300, 150 + k * 120, 1700, 150 + k * 120);
  pipe(0xff7f00, 400, 400 + 20 * metre, 300, 160);
  pipe(0xff7f00, 400, 400 + 20 * metre, 600, 160);
  pipe(0x8000ff, 400, 400 + 15 * metre, 900, 110);
  // The size label of the first run, its box 2 points clear of the pipe's
  // edge: 6.5 points from the middle line, beyond 1.5 mm of it.
  comments.push({
    text: '%%C160-1%',
    x0: 700,
    y0: 300 - 4.5 - 2 - 10,
    x1: 750,
    y1: 300 - 4.5 - 2,
  });
  // The rain pipe's size label sits 12 points above its edge, with a leader
  // line drawn from the pipe to it.
  const dr = (110 / 1000) * metre;
  comments.push({
    text: '%%C110-1%',
    x0: 700,
    y0: 900 - dr / 2 - 22,
    x1: 750,
    y1: 900 - dr / 2 - 12,
  });
  c.ops.push({ kind: 'raw', text: '0 0 0 RG 0.25 w' });
  c.line(720, 900 - dr / 2, 720, 900 - dr / 2 - 12);
  // The legend: swatch, code, caption.
  const row = (y: number, color: number, code: string, caption: string) => {
    c.pen(color, 0.1);
    c.polyline(
      [
        [50, y],
        [71.3, y],
        [71.3, y + 21.3],
        [50, y + 21.3],
      ],
      'f',
    );
    c.pen(0, 0.1);
    c.text(code, 80, y + 14, 8);
    c.text(caption, 130, y + 14, 8);
  };
  row(300, 0xff7f00, 'SAN', 'SEWER PIPE');
  row(335, 0x8000ff, 'DR', 'RAIN PIPE');
  row(370, 0xffbf00, 'VENT', 'VENT PIPE');
  c.text('SCALE 1:50', 1600, 1150, 12);
  return buildPdf([{ width, height, content: c, comments }], {
    compress: true,
  });
}

/**
 * A 1:100 sheet whose legend swatches lie on a layer of their own, and whose
 * pipes are filled bands on another: a 25 m orange band, which the swatch
 * legend names by colour, a 15 m green band in no swatch colour, and a 20 m
 * purple line, not a band, in a swatch's colour.
 */
export function layeredSwatchSheet(): Buffer {
  const c = new Content();
  const m = ((72 / 25.4) * 1000) / 100;
  c.layer('Key');
  swatchKey(c, 0xff7f00, 40, 40);
  swatchKey(c, 0x8000ff, 40, 92);
  c.end();
  c.layer('Pipes');
  c.pen(0xff7f00, 0.1);
  band(c, 200, 300, 200 + 25 * m, 300, 2.2);
  c.pen(0x33aa55, 0.1);
  band(c, 200, 400, 200 + 15 * m, 400, 2.2);
  c.pen(0x8000ff, 1.5);
  c.line(200, 500, 200 + 20 * m, 500);
  c.end();
  c.grey(0, 1);
  c.text('SCALE 1:100', 1000, 750, 12);
  return buildPdf([{ width: 1190, height: 842, content: c }]);
}

/**
 * A 1:100 sheet whose legend samples lie on a layer of their own: three
 * lines. One 12 m pipe is drawn on another layer in the Supply colour, and
 * one 8 m pipe on the samples' layer in the Return colour.
 */
export function legendLayerSheet(): Buffer {
  const c = new Content();
  const m = ((72 / 25.4) * 1000) / 100;
  const keys: Array<[number, string]> = [
    [0x0040d9, 'Supply'],
    [0xd91a1a, 'Return'],
    [0x008c33, 'Drain'],
  ];
  c.layer('Key');
  keys.forEach(([colour, caption], i) => {
    c.pen(colour, 1.5);
    c.line(900, 80 + i * 24, 960, 80 + i * 24);
    c.grey(0, 1);
    c.text(caption, 975, 83 + i * 24, 10);
  });
  c.pen(0xd91a1a, 1.5);
  c.line(100, 500, 100 + 8 * m, 500);
  c.end();
  c.layer('Pipes').pen(0x0040d9, 1.5);
  c.line(100, 300, 100 + 12 * m, 300);
  c.end();
  c.grey(0, 1);
  c.text('SCALE 1:100', 1000, 750, 12);
  return buildPdf([{ width: 1190, height: 842, content: c }]);
}

/**
 * What the sheet of short stubs holds, at 1:100: one pressure sewer in three
 * small sizes, each drawn as two filled half bands. Beside each long run sit
 * short stubs from a wall to a riser, each shorter than 6 mm on paper.
 */
export const STUBS = {
  color: '#998800',
  /** Size, its long run in metres, and its stubs' lengths in metres. */
  sizes: [
    { size: 'Ø110', od: 110, run: 8, stubs: [0.45, 0.45, 0.45] },
    { size: 'Ø75', od: 75, run: 3, stubs: [0.4, 0.4] },
    { size: 'Ø50', od: 50, run: 2, stubs: [0.3] },
  ],
  /** All of the pipe: the long runs and the stubs. */
  metres: 15.45,
};

/**
 * A sheet with no layers at 1:100 whose pressure sewer is drawn as two
 * filled half bands in three sizes, with short stubs from a wall to a riser
 * beside each long run. A fitting drawn in the same colour stays out: its
 * arms are bands too thin to be a pipe, and a piece of its body is under
 * three times as long as it is wide.
 */
export function stubDrawing(): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  const width = 1800;
  const height = 1200;
  const metre = ((72 / 25.4) * 1000) / 100;
  const color = Number.parseInt(STUBS.color.slice(1), 16);
  /** A pipe from (x0, y) to (x1, y), `od` mm across, as two halves. */
  const pipe = (x0: number, x1: number, y: number, od: number) => {
    const w = (od / 1000) * metre;
    c.pen(color, 0.1);
    band(c, x0, y - w / 4, x1, y - w / 4, w / 2);
    band(c, x0, y + w / 4, x1, y + w / 4, w / 2);
  };
  // Grey walls.
  c.grey(0.4, 0.5);
  for (let k = 0; k < 4; k++) c.line(300, 150 + k * 250, 1700, 150 + k * 250);
  STUBS.sizes.forEach((s, k) => {
    const y = 250 + k * 250;
    pipe(400, 400 + s.run * metre, y, s.od);
    // The size, written beside the long run.
    const edge = (s.od / 1000) * metre * 0.5;
    comments.push({
      text: `%%C${s.od}`,
      x0: 500,
      y0: y - edge - 2 - 8,
      x1: 530,
      y1: y - edge - 2,
    });
    // Stubs below the run, 80 points apart, each ending at a riser.
    s.stubs.forEach((m, j) => {
      const x = 450 + j * 80;
      pipe(x, x + m * metre, y + 60, s.od);
      c.pen(0, 0.25);
      c.line(x + m * metre + 3, y + 57, x + m * metre + 3, y + 63);
    });
  });
  // A fitting in the pipe's colour: a body 0.2 m long, and two thin arms.
  const fx = 1300;
  const fy = 900;
  pipe(fx, fx + 0.2 * metre, fy, 110);
  c.pen(color, 0.1);
  band(c, fx + 10, fy - 2.5, fx + 15, fy - 2.5, 0.3);
  band(c, fx + 10, fy + 2.5, fx + 15, fy + 2.5, 0.3);
  c.text('SCALE 1:100', 1600, 1150, 12);
  return buildPdf([{ width, height, content: c, comments }], {
    compress: true,
  });
}

/**
 * What the sheet of unlisted colours holds, at its stated 1:50. The legend
 * names three swatches; three of the four band pipes are drawn in colours it
 * does not show, as an office does when it draws a pipe in another blue.
 */
export const UNLISTED = {
  /** 20 m of orange Ø160, in the legend, labelled beside the pipe. */
  san: { color: '#ff7f00', code: 'SAN', metres: 20, od: 160 },
  /** 15 m of green Ø110 in no legend colour, with a caption along it. */
  green: { color: '#66cc33', metres: 15, od: 110, caption: 'SEWER 2' },
  /** 12 m of blue 2" in no legend colour, with a plain Ø2" beside it. */
  blue: { color: '#0000ff', metres: 12, od: 60.3, size: '2"' },
  /** 10 m of dark blue 3" in no legend colour, with no label. */
  navy: { color: '#000080', metres: 10, od: 88.9, size: '3"' },
  /** 8 m of a magenta line, not a band, that the legend does not show. */
  line: { color: '#ff00ff', metres: 8 },
};

/**
 * A sheet with no layers at 1:50 whose pipes are filled bands, a legend of
 * three swatches (SAN, CW, VENT), and pipes in colours the legend does not
 * show: a green sewer with a caption along it, a blue water pipe with a
 * size written beside it alone, a dark blue one with no label, and a
 * magenta line.
 */
export function unlistedDrawing(): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  const width = 1800;
  const height = 1200;
  const metre = ((72 / 25.4) * 1000) / 50;
  const pipe = (color: number, y: number, metres: number, od: number) => {
    c.pen(color, 0.1);
    band(c, 400, y, 400 + metres * metre, y, (od / 1000) * metre);
  };
  /** A label above a pipe at y, its box 2 points clear of the pipe's edge. */
  const beside = (text: string, y: number, od: number) => {
    const edge = (od / 1000) * metre * 0.5;
    comments.push({
      text,
      x0: 600,
      y0: y - edge - 2 - 10,
      x1: 600 + text.length * 6,
      y1: y - edge - 2,
    });
  };
  // Grey walls.
  c.grey(0.4, 0.5);
  for (let k = 0; k < 8; k++) c.line(300, 150 + k * 120, 1700, 150 + k * 120);
  pipe(0xff7f00, 300, UNLISTED.san.metres, UNLISTED.san.od);
  beside('%%C160-1%', 300, UNLISTED.san.od);
  pipe(0x66cc33, 500, UNLISTED.green.metres, UNLISTED.green.od);
  beside(UNLISTED.green.caption, 500, UNLISTED.green.od);
  pipe(0x0000ff, 700, UNLISTED.blue.metres, UNLISTED.blue.od);
  beside('%%C2"', 700, UNLISTED.blue.od);
  pipe(0x000080, 900, UNLISTED.navy.metres, UNLISTED.navy.od);
  // A magenta line, not a band.
  c.pen(0xff00ff, 0.5);
  c.line(400, 1050, 400 + UNLISTED.line.metres * metre, 1050);
  // The legend: swatch, code, caption.
  const row = (y: number, color: number, code: string, caption: string) => {
    c.pen(color, 0.1);
    c.polyline(
      [
        [50, y],
        [71.3, y],
        [71.3, y + 21.3],
        [50, y + 21.3],
      ],
      'f',
    );
    c.pen(0, 0.1);
    c.text(code, 80, y + 14, 8);
    c.text(caption, 130, y + 14, 8);
  };
  row(300, 0xff7f00, 'SAN', 'SEWER PIPE');
  row(335, 0x0040c0, 'CW', 'COLD WATER');
  row(370, 0xffbf00, 'VENT', 'VENT PIPE');
  c.text('SCALE 1:50', 1600, 1150, 12);
  return buildPdf([{ width, height, content: c, comments }], {
    compress: true,
  });
}

/**
 * Band colours the legend does not show, each with the labels a takeoff has
 * to read: names of rooms along one, a pipe's label at the end of a long
 * leader line to a riser on another, and labels that name two systems.
 */
export const NAMED = {
  /** 14 m of blue with room names along it; its own label is on a leader. */
  blue: {
    color: '#0000ff',
    metres: 14,
    room: 'STORE ROOM',
    label: 'WATER FROM MAIN METER 4"',
  },
  /** 9 m of green whose labels along it name the sewer. */
  green: { color: '#66cc33', metres: 9, label: 'SEWER FLOOR1 %%C160-1%' },
  /**
   * 6 m of brown with a sewer label and a vent label along it, and a fire
   * label that sits beside the green but has a leader to the brown's end.
   */
  brown: {
    color: '#996633',
    metres: 6,
    labels: ['SEWER %%C110-1%', 'VENT %%C110'],
    led: 'FIRE MAIN 3"',
  },
  /** A ramp's slope written along the blue: a slope alone is no pipe label. */
  ramp: '5%(L=8.50)',
};

/**
 * A sheet at 1:50 whose pipes are filled bands, a legend of four swatches
 * (SAN, CW, VENT, FP), and pipes in colours the legend does not show, as
 * `NAMED` describes them.
 */
export function namedDrawing(): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  const metre = ((72 / 25.4) * 1000) / 50;
  const edge = (110 / 1000) * metre * 0.5;
  const pipe = (color: number, y: number, metres: number) => {
    c.pen(color, 0.1);
    band(c, 400, y, 400 + metres * metre, y, edge * 2);
  };
  /** A label above a pipe at y, its box 2 points clear of the pipe's edge. */
  const above = (text: string, x: number, y: number) =>
    comments.push({
      text,
      x0: x,
      y0: y - edge - 2 - 10,
      x1: x + text.length * 6,
      y1: y - edge - 2,
    });
  pipe(0x0000ff, 400, NAMED.blue.metres);
  for (const x of [450, 650, 850]) above(NAMED.blue.room, x, 400);
  // The blue's own label stands 60 mm away, in a frame, with a leader line
  // from the frame to the riser drawn at the pipe's start.
  const lx = 400 - 170;
  const ly = 400 + 120;
  comments.push({
    text: NAMED.blue.label,
    x0: lx - 150,
    y0: ly - 5,
    x1: lx,
    y1: ly + 5,
  });
  c.pen(0, 0.25);
  c.line(lx + 0.5, ly, 397, 401);
  pipe(0x66cc33, 600, NAMED.green.metres);
  above(NAMED.green.label, 450, 600);
  above(NAMED.green.label, 650, 600);
  pipe(0x996633, 800, NAMED.brown.metres);
  above(NAMED.brown.labels[0] as string, 420, 800);
  above(NAMED.brown.labels[1] as string, 560, 800);
  above(NAMED.ramp, 300 + 400, 400);
  // Beside the green, with a leader from its box down to the brown's end.
  above(NAMED.brown.led, 800, 600);
  c.pen(0, 0.25);
  c.line(801, 600 - edge - 1.5, 741, 801);
  // The legend: swatch, code, caption.
  const row = (y: number, color: number, code: string, caption: string) => {
    c.pen(color, 0.1);
    c.polyline(
      [
        [50, y],
        [71.3, y],
        [71.3, y + 21.3],
        [50, y + 21.3],
      ],
      'f',
    );
    c.pen(0, 0.1);
    c.text(code, 80, y + 14, 8);
    c.text(caption, 130, y + 14, 8);
  };
  row(100, 0xff7f00, 'SAN', 'SEWER PIPE');
  row(135, 0x0040c0, 'CW', 'COLD WATER MAIN');
  row(170, 0xffbf00, 'VENT', 'VENT PIPE');
  row(205, 0xc00000, 'FP', 'FIRE PIPE');
  c.text('SCALE 1:50', 1600, 1150, 12);
  return buildPdf([{ width: 1800, height: 1200, content: c, comments }], {
    compress: true,
  });
}

/**
 * Band colours on one made-up sheet at 1:50, some named by the legend or by
 * a label and some not. Both cold-water colours cover the same first
 * `cw.metres` of the unnamed purple, so that stretch counts once. The sewer
 * covers `san.metres` of it. A vent covers only `vent.metres`, and a hot-water
 * pipe stays a clear gap away. The pink runs beside a blue the legend does
 * not show, whose label names the cold water.
 */
export const BUNDLE = {
  /** Both legend colours named CW, covering the same first stretch. */
  cw: { color: '#0040c0', metres: 15 },
  cwAgain: { color: '#6699ff', metres: 15 },
  /** Legend sewer beside the purple, closer than the hot water and farther than the vent. */
  san: { color: '#ff7f00', metres: 10 },
  /** Legend vent beside the purple for too short a stretch to suggest. */
  vent: { color: '#ffbf00', metres: 1 },
  /** Legend hot water, parallel to the purple but outside the beside gap. */
  hw: { color: '#e07020', metres: 20 },
  /**
   * Unnamed. `along` metres sit in the bundle; `apart` metres run clear of
   * every named pipe. Cold water covers the first `cw.metres` of `along`.
   */
  purple: { color: '#a020f0', along: 20, apart: 5 },
  /** Unnamed, parallel to the bundle and a clear gap away. */
  red: { color: '#cc3333', metres: 14 },
  /** Unnamed, crossing the bundle at a right angle. */
  teal: { color: '#008888', metres: 8 },
  /** Not in the legend. Its label names cold water, so it is not unnamed. */
  blue: { color: '#2266aa', metres: 12, label: 'COLD WATER 2"' },
  /** Unnamed. `along` metres beside the blue, then `apart` metres clear of it. */
  pink: { color: '#ff66cc', along: 9, apart: 1 },
};

/**
 * A sheet at 1:50 of filled band pipes and a swatch legend (SAN, CW, VENT,
 * HW). Two colours the legend calls CW run side by side. An unnamed purple
 * runs with them and with the sewer, then continues alone. A hot-water pipe
 * stays a clear gap off that bundle, a vent touches it for a metre, a red
 * pipe runs parallel and well clear, and a teal pipe crosses it. Farther
 * down, an unnamed pink runs beside a blue the legend does not show.
 */
export function bundleDrawing(): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  const metre = ((72 / 25.4) * 1000) / 50;
  const od = (110 / 1000) * metre;
  const x0 = 400;
  const pipe = (color: number, y: number, metres: number) => {
    c.pen(color, 0.1);
    band(c, x0, y, x0 + metres * metre, y, od);
  };
  // Centres, in points. Eight points is about 3 mm on paper: one bundle.
  // Twenty points still has under 8 mm of clear paper between the edges.
  // Forty points leaves more than 8 mm clear, so it is not beside.
  const yCw = 400;
  const yCwAgain = 392;
  const yPurple = 408;
  const yVent = 416;
  const ySan = 428;
  const yHw = 448;
  const yRed = 640;
  const yPurpleApart = 800;
  const yBlue = 1100;
  const yPink = 1108;
  const yPinkApart = 1320;
  pipe(0x0040c0, yCw, BUNDLE.cw.metres);
  pipe(0x6699ff, yCwAgain, BUNDLE.cwAgain.metres);
  pipe(0xa020f0, yPurple, BUNDLE.purple.along);
  pipe(0xa020f0, yPurpleApart, BUNDLE.purple.apart);
  pipe(0xffbf00, yVent, BUNDLE.vent.metres);
  pipe(0xff7f00, ySan, BUNDLE.san.metres);
  pipe(0xe07020, yHw, BUNDLE.hw.metres);
  pipe(0xcc3333, yRed, BUNDLE.red.metres);
  pipe(0x2266aa, yBlue, BUNDLE.blue.metres);
  pipe(0xff66cc, yPink, BUNDLE.pink.along);
  pipe(0xff66cc, yPinkApart, BUNDLE.pink.apart);
  // Crosses the bundle. A right angle is not "beside".
  c.pen(0x008888, 0.1);
  band(c, 900, 200, 900, 200 + BUNDLE.teal.metres * metre, od);
  const edge = od / 2;
  comments.push({
    text: BUNDLE.blue.label,
    x0: 520,
    y0: yBlue - edge - 2 - 12,
    x1: 520 + BUNDLE.blue.label.length * 6,
    y1: yBlue - edge - 2,
  });
  const row = (y: number, color: number, code: string, caption: string) => {
    c.pen(color, 0.1);
    c.polyline(
      [
        [50, y],
        [71.3, y],
        [71.3, y + 21.3],
        [50, y + 21.3],
      ],
      'f',
    );
    c.pen(0, 0.1);
    c.text(code, 80, y + 14, 8);
    c.text(caption, 130, y + 14, 8);
  };
  row(40, 0xff7f00, 'SAN', 'SEWER PIPE');
  row(75, 0x0040c0, 'CW', 'COLD WATER');
  row(110, 0x6699ff, 'CW', 'COLD WATER');
  row(145, 0xffbf00, 'VENT', 'VENT PIPE');
  row(180, 0xe07020, 'HW', 'HOT WATER');
  c.text('SCALE 1:50', 1600, 1400, 12);
  return buildPdf([{ width: 2000, height: 1500, content: c, comments }], {
    compress: true,
  });
}

/**
 * What the sheet of sprinkler branches and wide mains holds, at its stated
 * 1:100. The branches are drawn at their outside diameter and labelled; the
 * mains are drawn in the same colour, far wider than any size the sheet
 * writes, with letters along them and no size of their own.
 */
export const MAINS = {
  color: '#ff80c0',
  /** Three 2" branches of 12 m, each labelled, teeing into the first main. */
  branch: { size: '2"', od: 60.3, runs: 3, metres: 36 },
  /** One 1 1/2" arm of 10 m, labelled. */
  arm: { size: '1 1/2"', od: 48.3, metres: 10 },
  /**
   * Two mains 194 mm wide, 30 m and 20 m: the branches tee into the first,
   * and a branch's Ø2" label is written along the second.
   */
  main: { od: 194, metres: 50 },
};

/**
 * A sheet with no layers and no legend at 1:100, as a sprinkler plan is
 * drawn: branch pipes in one colour as two filled half bands at their
 * outside diameter, each labelled with its size; and mains in the same
 * colour, each a filled band far wider than any size the sheet writes, with
 * a hairline band along each face, a black outline and a centre line, and a
 * letter along it every few metres. The branches tee into one main, and a
 * size label is written along the other.
 */
export function mainsDrawing(): Buffer {
  const c = new Content();
  const comments: Comment[] = [];
  const width = 1800;
  const height = 1200;
  const metre = ((72 / 25.4) * 1000) / 100;
  const color = Number.parseInt(MAINS.color.slice(1), 16);
  /** A branch from (x0, y0) to (x1, y1), `od` mm across, as two halves. */
  const branch = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    od: number,
  ) => {
    const w = (od / 1000) * metre;
    const length = Math.hypot(x1 - x0, y1 - y0);
    const nx = (-(y1 - y0) / length) * (w / 4);
    const ny = ((x1 - x0) / length) * (w / 4);
    c.pen(color, 0.1);
    band(c, x0 + nx, y0 + ny, x1 + nx, y1 + ny, w / 2);
    band(c, x0 - nx, y0 - ny, x1 - nx, y1 - ny, w / 2);
  };
  /** A main along y from x0 to x1: a wide body, hairline faces, an outline. */
  const main = (x0: number, x1: number, y: number) => {
    const w = (MAINS.main.od / 1000) * metre;
    c.pen(color, 0.1);
    band(c, x0, y, x1, y, w);
    band(c, x0, y - w / 2 - 0.035, x1, y - w / 2 - 0.035, 0.07);
    band(c, x0, y + w / 2 + 0.035, x1, y + w / 2 + 0.035, 0.07);
    c.pen(0, 0.25);
    c.line(x0, y - w / 2 - 0.07, x1, y - w / 2 - 0.07);
    c.line(x0, y + w / 2 + 0.07, x1, y + w / 2 + 0.07);
    c.line(x0, y, x1, y);
    for (let x = x0 + 2 * metre; x < x1 - metre; x += 4 * metre)
      c.text('E', x, y + 3, 6);
  };
  // Grey walls.
  c.grey(0.4, 0.5);
  for (let k = 0; k < 5; k++) c.line(300, 200 + k * 220, 1700, 200 + k * 220);
  const half = (MAINS.main.od / 1000) * metre * 0.5;
  // The first main, 30 m, with three 2" branches teeing into it.
  const yA = 300;
  main(400, 400 + 30 * metre, yA);
  for (const x of [500, 800, 1100]) {
    const y0 = yA + half;
    const y1 = y0 + (MAINS.branch.metres / MAINS.branch.runs) * metre;
    branch(x, y0, x, y1, MAINS.branch.od);
    const edge = (MAINS.branch.od / 1000) * metre * 0.5;
    comments.push({
      text: '%%C2"',
      x0: x + edge + 2,
      y0: y0 + 120,
      x1: x + edge + 2 + 9,
      y1: y0 + 150,
    });
  }
  // The second main, 20 m, with a branch's size label written along it.
  const yB = 900;
  main(400, 400 + 20 * metre, yB);
  comments.push({
    text: '%%C2"',
    x0: 600,
    y0: yB - half - 2 - 9,
    x1: 630,
    y1: yB - half - 2,
  });
  // A 1 1/2" arm, labelled, clear of both mains.
  const yArm = 1060;
  branch(400, yArm, 400 + MAINS.arm.metres * metre, yArm, MAINS.arm.od);
  const armEdge = (MAINS.arm.od / 1000) * metre * 0.5;
  comments.push({
    text: '%%C1 1/2"',
    x0: 600,
    y0: yArm - armEdge - 2 - 9,
    x1: 654,
    y1: yArm - armEdge - 2,
  });
  c.text('SCALE 1:100', 1600, 1150, 12);
  return buildPdf([{ width, height, content: c, comments }], {
    compress: true,
  });
}
