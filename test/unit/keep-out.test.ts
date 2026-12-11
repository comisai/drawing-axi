// `edit --check --keep-out`: how much changed line lies in each named area,
// and which unchanged runs a new path crosses. Every sheet here is invented,
// and the same questions are asked of several drawing conventions.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { plan, readTraced, verify } from '../../src/edit/apply.ts';
import { editCheck } from '../../src/edit/check.ts';
import type { KeepOutReport } from '../../src/edit/keepout.ts';
import { checkAreas, checkOps } from '../../src/edit/ops.ts';
import { AxiError } from '../../src/errors.ts';
import { PdfDocument } from '../../src/pdf/document.ts';
import { rewrite } from '../../src/pdf/write.ts';
import { buildPdf, Content, type PdfOptions } from '../fixtures/pdf.ts';

const SHEET = { width: 600, height: 400 };
type Pt = [number, number];

const sheetOf = (content: Content, options: PdfOptions = {}): Buffer =>
  buildPdf([{ ...SHEET, content }], options);

/** Plan, write and read again, as the command does, then take the report. */
function keepOut(pdf: Buffer, ops: unknown, areas: unknown): KeepOutReport {
  const doc = PdfDocument.open(pdf);
  const page = doc.pages()[0];
  assert.ok(page);
  const traced = readTraced(doc, 0, {});
  const list = checkOps(ops);
  const planned = plan(doc, page, traced, list);
  const written = rewrite(doc, planned.changes).bytes;
  const after = verify(traced, written, 0, planned, 1).sheet;
  const plain = editCheck(traced.sheet, after, list);
  const full = editCheck(traced.sheet, after, list, {
    ...checkAreas(areas),
    paths: planned.paths,
  });
  const { keep_out: report, ...rest } = full;
  assert.ok(report);
  // The flag adds its own key and leaves the rest of the check as it was.
  assert.deepEqual(rest, plain);
  assert.equal('keep_out' in plain, false);
  return report;
}

const close = (got: number, want: number, by = 0.3) =>
  assert.ok(Math.abs(got - want) <= by, `${got}, not ${want}`);

const areaOf = (report: KeepOutReport, name: string) => {
  const row = report.areas.find((a) => a.name === name);
  assert.ok(row, `no area ${name}`);
  return row;
};

/** The places of a row, as points. */
const placesOf = (text: string): Pt[] =>
  text.split(' ').map((p) => p.split(',').map(Number) as Pt);

const near = (places: Pt[], want: Pt, by = 0.3) =>
  assert.ok(
    places.some(([x, y]) => Math.hypot(x - want[0], y - want[1]) <= by),
    `${JSON.stringify(places)} has no ${want}`,
  );

const codeOf = (fn: () => unknown): { code: string; field: unknown } => {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof AxiError, String(error));
    return { code: error.code, field: error.fields.field };
  }
  assert.fail('nothing was refused');
};

describe('keep-out: line inside an area', () => {
  /** One line, 50 to 550 at y 200, taken round a box through (150..400, 300). */
  const single = (options: PdfOptions = {}) =>
    sheetOf(new Content().pen(0x0000ff, 0.5).line(50, 200, 550, 200), options);
  const detour = {
    op: 'reroute',
    from: [150, 200],
    to: [400, 200],
    points: [
      [150, 200],
      [150, 300],
      [400, 300],
      [400, 200],
    ],
    like: [60, 200],
  };

  it('gives the length before and after, and where the new line enters', () => {
    const r = keepOut(
      single(),
      [detour],
      [
        { name: 'left behind', region: [200, 180, 260, 220] },
        { name: 'walked into', region: [300, 280, 340, 320] },
        { name: 'clear', region: [300, 100, 340, 140] },
      ],
    );
    assert.deepEqual(
      r.areas.map((a) => a.name),
      ['left behind', 'walked into', 'clear'],
    );
    const left = areaOf(r, 'left behind');
    close(left.before_pt, 60);
    assert.equal(left.after_pt, 0);
    assert.equal(left.enters, 'none');
    const into = areaOf(r, 'walked into');
    assert.equal(into.before_pt, 0);
    close(into.after_pt, 40);
    near(placesOf(into.enters), [300, 300]);
    near(placesOf(into.enters), [340, 300]);
    assert.equal(placesOf(into.enters).length, 2);
    const clear = areaOf(r, 'clear');
    assert.equal(clear.before_pt + clear.after_pt + clear.unchanged_pt, 0);
    assert.match(r.summary, /new line inside 1 of 3 areas \(walked into\)/);
  });

  it('reads the same on a turned page, a moved origin and a user unit', () => {
    const areas = [
      { name: 'box', region: [300, 280, 340, 320] },
      {
        name: 'diamond',
        region: [
          [150, 220],
          [170, 240],
          [150, 260],
          [130, 240],
        ],
      },
    ];
    const plain = keepOut(single(), [detour], areas);
    close(areaOf(plain, 'diamond').after_pt, 40);
    for (const options of [
      { rotate: 90 },
      { rotate: 180 },
      { rotate: 270 },
      { origin: [30, -20] },
      { userUnit: 2 },
      { xref: 'stream', compress: true, rotate: 90 },
    ] as PdfOptions[]) {
      const turned = keepOut(single(options), [detour], areas);
      for (const name of ['box', 'diamond']) {
        close(areaOf(turned, name).after_pt, areaOf(plain, name).after_pt);
        for (const at of placesOf(areaOf(plain, name).enters))
          near(placesOf(areaOf(turned, name).enters), at);
      }
    }
  });

  it('leaves a hole out of its area', () => {
    const ring = {
      name: 'ring',
      region: [280, 260, 360, 340],
      holes: [[300, 280, 340, 320]],
    };
    const around = {
      name: 'all hole',
      region: [280, 240, 360, 360],
      holes: [
        [
          [270, 290],
          [370, 290],
          [370, 310],
          [270, 310],
        ],
      ],
    };
    const r = keepOut(single(), [detour], [ring, around]);
    close(areaOf(r, 'ring').after_pt, 40);
    const places = placesOf(areaOf(r, 'ring').enters);
    for (const x of [280, 300, 340, 360]) near(places, [x, 300]);
    assert.equal(areaOf(r, 'all hole').after_pt, 0);
    assert.equal(areaOf(r, 'all hole').enters, 'none');
  });

  it('does not count a line along an edge or through a corner, on any side or page turn', () => {
    for (const rotate of [0, 90, 180, 270] as const) {
      const r = keepOut(
        single({ rotate }),
        [detour],
        [
          { name: 'above', region: [200, 260, 300, 300] },
          { name: 'below', region: [200, 300, 300, 340] },
          { name: 'left', region: [100, 220, 150, 280] },
          { name: 'right', region: [150, 220, 190, 280] },
          {
            name: 'corner',
            region: [
              [250, 300],
              [290, 340],
              [210, 340],
            ],
          },
          { name: 'just in', region: [200, 299, 300, 340] },
        ],
      );
      for (const name of ['above', 'below', 'left', 'right', 'corner']) {
        assert.equal(areaOf(r, name).after_pt, 0, `${name} at ${rotate}`);
        assert.equal(areaOf(r, name).enters, 'none');
      }
      close(areaOf(r, 'just in').after_pt, 100);
    }
  });

  it('counts a line that stays wholly inside, and says so', () => {
    const r = keepOut(
      single(),
      [
        {
          op: 'add_polyline',
          points: [
            [310, 300],
            [330, 300],
          ],
          color: '#0000ff',
        },
      ],
      [{ name: 'room', region: [300, 280, 340, 320] }],
    );
    close(areaOf(r, 'room').after_pt, 20);
    assert.equal(areaOf(r, 'room').enters, 'wholly inside');
  });

  it('names line of the edited run that the edit left in an area', () => {
    // Only a part of the run moves: the rest still runs through the second box.
    const r = keepOut(
      single(),
      [detour],
      [
        { name: 'moved', region: [200, 180, 260, 220] },
        { name: 'forgotten', region: [450, 180, 480, 220] },
      ],
    );
    assert.equal(areaOf(r, 'moved').unchanged_pt, 0);
    const still = areaOf(r, 'forgotten');
    assert.equal(still.before_pt + still.after_pt, 0);
    close(still.unchanged_pt, 30);
    assert.match(r.summary, /unchanged line .* in 1 \(forgotten\)/);
  });

  it('is not misled by a speck of another style deleted with the run', () => {
    const c = new Content()
      .pen(0x0000ff, 0.5)
      .line(50, 200, 550, 200)
      .pen(0x777777, 0.25)
      // Named without a colour, the run takes this with it.
      .line(220, 200, 224, 200)
      .line(440, 300, 490, 300);
    const r = keepOut(
      sheetOf(c),
      [detour],
      [{ name: 'box', region: [430, 280, 500, 320] }],
    );
    assert.equal(areaOf(r, 'box').unchanged_pt, 0);
  });

  it('names a dashed run left in an area when its pieces are short', () => {
    const c = new Content().pen(0x0000ff, 0.5).dashes(50, 200, 550, 200, 6, 4);
    const r = keepOut(
      sheetOf(c),
      [detour],
      [{ name: 'forgotten', region: [450, 180, 480, 220] }],
    );
    close(areaOf(r, 'forgotten').unchanged_pt, 18);
  });

  it('does not take another line’s ink for the edited run’s', () => {
    const c = new Content()
      .pen(0x0000ff, 0.5)
      .line(50, 200, 550, 200)
      .pen(0x777777, 0.25)
      .square(465, 200, 20);
    const r = keepOut(
      sheetOf(c),
      [detour],
      [{ name: 'box', region: [440, 180, 490, 220] }],
    );
    close(areaOf(r, 'box').unchanged_pt, 50);
  });

  it('counts each outline of a two-line pipe, and an area between the two', () => {
    const c = new Content()
      .layer('DRAIN')
      .pen(0x008000, 0.4)
      .line(50, 197, 550, 197)
      .line(50, 203, 550, 203)
      .end();
    const r = keepOut(
      sheetOf(c),
      [{ ...detour, like: [60, 200] }],
      [
        { name: 'wall', region: [290, 270, 300, 330] },
        { name: 'post', region: [319, 299, 321, 301] },
        { name: 'beside', region: [319, 305, 321, 307] },
      ],
    );
    close(areaOf(r, 'wall').after_pt, 20);
    assert.equal(placesOf(areaOf(r, 'wall').enters).length, 4);
    const post = areaOf(r, 'post');
    assert.equal(post.after_pt, 0);
    assert.equal(post.enters, 'between the outlines of operation 1');
    assert.equal(areaOf(r, 'beside').enters, 'none');
    assert.match(r.summary, /new line inside 2 of 3 areas \(wall, post\)/);
  });

  it('measures a curve along its arc', () => {
    // A quarter circle of radius 100 about (200, 300), from (200, 200) to (300, 300).
    const k = 55.22847;
    const c = new Content()
      .pen(0xaa00aa, 0.6)
      .bezier(200, 200, 200 + k, 200, 300, 300 - k, 300, 300);
    const r = keepOut(
      sheetOf(c),
      [{ op: 'delete_run', color: '#aa00aa', region: [190, 190, 310, 310] }],
      [
        { name: 'all', region: [150, 150, 350, 350] },
        {
          name: 'half',
          region: [
            [200, 300],
            [200, 150],
            [350, 150],
          ],
        },
      ],
    );
    close(areaOf(r, 'all').before_pt, 157, 1);
    close(areaOf(r, 'half').before_pt, 78.5, 1);
    assert.equal(areaOf(r, 'all').after_pt, 0);
  });

  it('leaves clouds, arrow heads and deleted markup out', () => {
    const c = new Content()
      .pen(0x0000ff, 0.5)
      .line(50, 200, 550, 200)
      .pen(0xff0000, 0.7)
      .line(310, 290, 330, 290)
      .pen(0x222222, 0.5)
      .line(100, 100, 112, 96)
      .line(100, 100, 112, 104);
    const r = keepOut(
      sheetOf(c),
      [
        { op: 'delete_markup', color: '#ff0000', region: [305, 280, 335, 295] },
        { op: 'add_cloud', region: [290, 270, 350, 330], color: '#ff0000' },
        { op: 'add_arrow', at: [320, 310], like: [101, 100] },
      ],
      [{ name: 'room', region: [280, 260, 360, 340] }],
    );
    const room = areaOf(r, 'room');
    assert.equal(room.before_pt + room.after_pt + room.unchanged_pt, 0);
    assert.equal(room.enters, 'none');
  });
});

describe('keep-out: unchanged runs a new path crosses', () => {
  const none = [{ name: 'far', region: [5, 5, 10, 10] }];
  const BLUE = 0x0000ff;

  /** The rerouted line at y 200, and whatever else `more` draws. */
  function sheet(more: (c: Content) => void, options: PdfOptions = {}): Buffer {
    const c = new Content();
    c.layer('WATER').pen(BLUE, 0.5).line(50, 200, 550, 200).end();
    more(c);
    return sheetOf(c, options);
  }
  const detour = {
    op: 'reroute',
    from: [150, 200],
    to: [400, 200],
    points: [
      [150, 200],
      [150, 300],
      [400, 300],
      [400, 200],
    ],
    like: [60, 200],
  };

  it('reports a run only the new path crosses, on any page turn', () => {
    const draw = (c: Content) =>
      c
        .layer('GAS')
        .pen(0xcc8800, 0.35)
        // Crossed by both paths, by the new path only, and by neither.
        .line(200, 120, 200, 380)
        .line(250, 250, 250, 380)
        .line(300, 320, 300, 380)
        .end();
    for (const rotate of [0, 90, 180, 270] as const) {
      const r = keepOut(sheet(draw, { rotate }), [detour], none);
      assert.deepEqual(r.paths, [
        { op: 1, kind: 'reroute', runs_crossed: 1, short_lines: 0 },
      ]);
      assert.equal(r.crosses.length, 1, JSON.stringify(r.crosses));
      const row = r.crosses[0];
      assert.equal(row?.op, 1);
      assert.equal(row?.line, 'GAS@#cc8800 w0.35 solid');
      assert.equal(row?.runs, 1);
      assert.equal(row?.crossed_before, 0);
      assert.equal(row?.along_pt, 0);
      near(placesOf(row?.at ?? ''), [250, 300]);
      assert.match(
        r.summary,
        /crosses 1 unchanged run it did not cross before/,
      );
    }
  });

  it('groups by line style on a sheet with no layers', () => {
    const c = new Content()
      .pen(0, 0.7)
      .line(50, 200, 550, 200)
      .pen(0, 0.25)
      .line(220, 250, 220, 380)
      .line(260, 250, 260, 380)
      .pen(0, 0.5)
      .dash([6, 3])
      .line(350, 250, 350, 380);
    const r = keepOut(sheetOf(c), [detour], none);
    assert.deepEqual(
      r.crosses.map((x) => [x.line, x.runs]),
      [
        ['(no layer)@#000000 w0.25 solid', 2],
        ['(no layer)@#000000 w0.50 dash6-3', 1],
      ],
    );
    assert.equal(placesOf(r.crosses[0]?.at ?? '').length, 2);
  });

  it('counts a two-line pipe once', () => {
    const r = keepOut(
      sheet((c) =>
        c.pen(0x008000, 0.4).line(250, 250, 250, 380).line(256, 250, 256, 380),
      ),
      [detour],
      none,
    );
    assert.equal(r.crosses[0]?.runs, 1);
    near(placesOf(r.crosses[0]?.at ?? ''), [253, 300]);
  });

  it('does not count a run the path ends on, or a pipe it ends inside', () => {
    const r = keepOut(
      sheet((c) =>
        c
          .pen(0x884400, 0.5)
          .line(80, 300, 80, 380)
          .pen(0x008000, 0.4)
          .line(380, 350, 520, 350)
          .line(380, 356, 520, 356)
          // A branch that ends on the new path.
          .pen(0x00aaaa, 0.4)
          .line(250, 330, 250, 390),
      ),
      [
        {
          op: 'add_polyline',
          points: [
            [80, 330],
            [450, 330],
            [450, 353],
          ],
          like: [60, 200],
        },
      ],
      none,
    );
    assert.deepEqual(r.crosses, []);
    assert.equal(r.paths[0]?.runs_crossed, 0);
    assert.match(r.summary, /crosses no unchanged run/);
  });

  it('sees a pipe plotted as separate dashes where the path goes between two', () => {
    // Dashes of 12 with gaps of 4: one gap is 296 to 300, the path at 298.
    const r = keepOut(
      sheet((c) => c.pen(0x990099, 0.4).dashes(250, 248, 250, 392, 12, 4)),
      [
        {
          ...detour,
          points: [
            [150, 200],
            [150, 310],
            [400, 310],
            [400, 200],
          ],
        },
      ],
      none,
    );
    assert.equal(r.crosses[0]?.runs, 1, JSON.stringify(r));
    near(placesOf(r.crosses[0]?.at ?? ''), [250, 310]);
  });

  it('does not join two lines across an opening', () => {
    const r = keepOut(
      sheet((c) =>
        c.pen(0, 0.5).line(250, 230, 250, 285).line(250, 315, 250, 380),
      ),
      [detour],
      none,
    );
    assert.deepEqual(r.crosses, []);
  });

  it('sees a curve, drawn whole or as many short lines, solid or dashed', () => {
    const k = 55.22847;
    const arc = (c: Content, every = 1) => {
      // A quarter circle of radius 100 about (200, 350), in 4 pt steps.
      for (let i = 0; i < 40; i += 1) {
        if (i % every !== 0 && every > 1) continue;
        const a = (i / 40) * (Math.PI / 2);
        const b = ((i + 1) / 40) * (Math.PI / 2);
        c.line(
          200 + 100 * Math.sin(a),
          350 - 100 * Math.cos(a),
          200 + 100 * Math.sin(b),
          350 - 100 * Math.cos(b),
        );
      }
    };
    const at: Pt = [200 + Math.sqrt(100 ** 2 - 50 ** 2), 300];
    for (const [name, draw] of [
      [
        'whole',
        (c: Content) => {
          c.bezier(200, 250, 200 + k, 250, 300, 350 - k, 300, 350);
        },
      ],
      ['short lines', (c: Content) => arc(c)],
      ['every other', (c: Content) => arc(c, 2)],
    ] as Array<[string, (c: Content) => void]>) {
      const r = keepOut(
        sheet((c) => draw(c.pen(0x990099, 0.4))),
        [detour],
        none,
      );
      assert.equal(r.crosses.length, 1, `${name}: ${JSON.stringify(r)}`);
      assert.equal(r.crosses[0]?.runs, 1, name);
      near(placesOf(r.crosses[0]?.at ?? ''), at, 0.8);
    }
  });

  it('sees a straight run just past the bend it comes out of', () => {
    // A bend in 4 pt lines into a straight leg from y 296; the path is at 300.
    const r = keepOut(
      sheet((c) => {
        c.pen(0x990099, 0.4);
        for (let i = 0; i < 20; i++) {
          const [a, b] = [i, i + 1].map((k) => (k / 20) * (Math.PI / 2));
          c.line(
            200 + 50 * Math.cos(a as number),
            296 - 50 * Math.sin(a as number),
            200 + 50 * Math.cos(b as number),
            296 - 50 * Math.sin(b as number),
          );
        }
        c.line(250, 296, 250, 390);
      }),
      [detour],
      none,
    );
    assert.equal(r.paths[0]?.runs_crossed, 1, JSON.stringify(r));
    near(placesOf(r.crosses[0]?.at ?? ''), [250, 300]);
  });

  it('sees one leg of a polyline, and a path that goes through its corner', () => {
    const leg = keepOut(
      sheet((c) =>
        c.pen(0x990099, 0.4).polyline([
          [100, 150],
          [100, 100],
          [250, 100],
          [250, 350],
        ]),
      ),
      [
        {
          ...detour,
          from: [300, 200],
          to: [400, 200],
          points: [
            [300, 200],
            [300, 260],
            [200, 260],
            [200, 300],
            [400, 300],
            [400, 200],
          ],
        },
      ],
      none,
    );
    assert.equal(leg.crosses[0]?.runs, 1);
    for (const y of [260, 300])
      near(placesOf(leg.crosses[0]?.at ?? ''), [250, y]);
    const corner = keepOut(
      sheet((c) =>
        c.pen(0x990099, 0.4).polyline([
          [250, 340],
          [250, 300],
          [290, 260],
        ]),
      ),
      [detour],
      none,
    );
    assert.equal(corner.crosses[0]?.runs, 1, JSON.stringify(corner));
    // A corner that only touches the path from one side is no crossing.
    const touch = keepOut(
      sheet((c) =>
        c.pen(0x990099, 0.4).polyline([
          [230, 360],
          [250, 300],
          [270, 360],
        ]),
      ),
      [detour],
      none,
    );
    assert.deepEqual(touch.crosses, []);
  });

  it('sees a pipe drawn as a filled band', () => {
    const r = keepOut(
      sheet((c) =>
        c.pen(0xff7f00, 0.1).polyline(
          [
            [248, 250],
            [252, 250],
            [252, 380],
            [248, 380],
          ],
          'f',
        ),
      ),
      [detour],
      none,
    );
    assert.equal(r.crosses[0]?.runs, 1, JSON.stringify(r));
    assert.match(String(r.crosses[0]?.line), /@#ff7f00 w4\.00 band/);
    near(placesOf(r.crosses[0]?.at ?? ''), [250, 300]);
  });

  it('says how far the path lies on an unchanged run', () => {
    const r = keepOut(
      sheet((c) => c.pen(0x884400, 0.5).line(200, 300, 260, 300)),
      [detour],
      none,
    );
    assert.equal(r.crosses[0]?.runs, 1);
    close(r.crosses[0]?.along_pt ?? 0, 60);
    near(placesOf(r.crosses[0]?.at ?? ''), [200, 300]);
  });

  it('says when a line another operation deletes crossed the run before', () => {
    // The old route is two runs: one deleted, the other replaced by the path.
    const c = new Content()
      .pen(BLUE, 0.5)
      .line(50, 200, 300, 200)
      .line(300, 200, 300, 60)
      .pen(0xcc8800, 0.35)
      .line(120, 150, 120, 380);
    const r = keepOut(
      sheetOf(c),
      [
        { op: 'delete_run', from: [50, 200], to: [300, 200] },
        {
          op: 'reroute',
          from: [300, 200],
          to: [300, 60],
          points: [
            [50, 300],
            [300, 300],
            [300, 60],
          ],
        },
      ],
      none,
    );
    assert.deepEqual(
      r.crosses.map((x) => [x.op, x.runs, x.crossed_before]),
      [[2, 1, 1]],
    );
  });

  it('knows what a pipe named by a point crossed, inside its region only', () => {
    const c = new Content()
      .pen(0x008000, 0.4)
      .line(50, 197, 550, 197)
      .line(50, 203, 550, 203)
      .pen(0xcc8800, 0.35)
      // In the region: crossed before and after. Outside it: the old pipe
      // still crosses it, but the part replaced did not.
      .line(200, 120, 200, 380)
      .line(450, 150, 450, 390);
    const r = keepOut(
      sheetOf(c),
      [
        {
          op: 'reroute',
          at: [250, 200],
          region: [150, 180, 400, 220],
          points: [
            [150, 200],
            [150, 300],
            [480, 300],
            [480, 260],
          ],
        },
      ],
      none,
    );
    assert.equal(r.paths[0]?.runs_crossed, 1, JSON.stringify(r));
    near(placesOf(r.crosses[0]?.at ?? ''), [450, 300]);
  });

  it('is not misled by the old run, its remains or the new line itself', () => {
    // The new path crosses where the old run was, and starts on its remains.
    const r = keepOut(
      sheet(() => {}),
      [
        {
          ...detour,
          points: [
            [150, 200],
            [170, 200],
            [170, 150],
            [250, 150],
            [250, 300],
            [400, 300],
            [400, 200],
          ],
        },
      ],
      none,
    );
    assert.deepEqual(r.crosses, [], JSON.stringify(r));
  });

  it('counts lines too short for a run without listing them', () => {
    const r = keepOut(
      sheet((c) => {
        c.pen(0, 0.25);
        for (let x = 200; x < 300; x += 10) c.line(x - 4, 296, x + 4, 304);
      }),
      [detour],
      none,
    );
    assert.deepEqual(r.crosses, []);
    assert.equal(r.paths[0]?.short_lines, 10);
  });

  it('takes the gap and the least run from the areas file, and prints them', () => {
    const draw = sheet((c) => {
      // A line broken for 12 pt (4.2 mm) where the path goes, and a 14 pt one.
      c.pen(0x990099, 0.4).line(250, 230, 250, 294).line(250, 306, 250, 380);
      c.pen(0x00aaaa, 0.4).line(300, 293, 300, 307);
    });
    const plain = keepOut(draw, [detour], none);
    assert.equal(plain.paths[0]?.runs_crossed, 0);
    assert.equal(plain.paths[0]?.short_lines, 1);
    assert.match(plain.settings, /up to 3 mm apart .* under 6 mm/);
    const set = keepOut(draw, [detour], {
      areas: none,
      gap_mm: 5,
      min_mm: 4,
    });
    assert.equal(set.paths[0]?.runs_crossed, 2, JSON.stringify(set));
    assert.equal(set.paths[0]?.short_lines, 0);
    assert.match(set.settings, /up to 5 mm apart .* under 4 mm/);
  });

  it('cuts a long list of places and keeps the count', () => {
    const r = keepOut(
      sheet((c) => {
        c.pen(0x444444, 0.25);
        for (let x = 160; x < 390; x += 10) c.line(x, 280, x, 320);
      }),
      [detour],
      none,
    );
    assert.equal(r.crosses[0]?.runs, 23);
    assert.match(String(r.crosses[0]?.at), / and 11 more$/);
  });

  it('says so when the edit draws no path', () => {
    const r = keepOut(
      sheet(() => {}),
      [{ op: 'delete_run', from: [150, 200], to: [400, 200] }],
      none,
    );
    assert.deepEqual(r.paths, []);
    assert.match(r.summary, /no new path/);
  });
});

describe('keep-out: against a plain calculation on random sheets', () => {
  /** A repeatable source of numbers from 0 to 1. */
  const seeded = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const turned: PdfOptions[] = [{}, { rotate: 90 }, { rotate: 270 }];

  it('names the lines that intersect the path, and no other', () => {
    const next = seeded(7);
    const at = (): Pt => [
      20 + Math.round(next() * 5600) / 10,
      20 + Math.round(next() * 3600) / 10,
    ];
    /** Where two segments meet, as fractions of each, or null. */
    const meet = (a: Pt, b: Pt, c: Pt, d: Pt) => {
      const det = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
      if (Math.abs(det) < 1e-9) return null;
      const t =
        ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / det;
      const u =
        ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / det;
      return { t, u };
    };
    let crossings = 0;
    for (let round = 0; round < 60; round++) {
      const path = [at(), at(), at(), at()];
      const lines: Array<{ color: number; a: Pt; b: Pt }> = [];
      const want: string[] = [];
      while (lines.length < 25) {
        const a = at();
        const b = at();
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 18) continue;
        let hit = false;
        let doubtful = false;
        for (let i = 0; i + 1 < path.length; i++) {
          const p = path[i] as Pt;
          const q = path[i + 1] as Pt;
          const m = meet(a, b, p, q);
          const step = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (!m) continue;
          // An end within 2 pt of the other line may meet it or cross it.
          const slack = 2 / Math.min(len, step);
          const inside = (v: number, by: number) => v > by && v < 1 - by;
          if (inside(m.t, slack) && inside(m.u, slack)) hit = true;
          else if (inside(m.t, -slack) && inside(m.u, -slack)) doubtful = true;
        }
        if (doubtful) continue;
        // A colour of its own for each line, so each has its own row.
        const color = 0x100000 + lines.length * 0x101;
        lines.push({ color, a, b });
        if (hit) want.push(color.toString(16));
      }
      const c = new Content();
      for (const { color, a, b } of lines) c.pen(color, 0.4).line(...a, ...b);
      const r = keepOut(
        sheetOf(c, turned[round % turned.length]),
        [{ op: 'add_polyline', points: path, color: '#ff0000' }],
        [{ name: 'far', region: [1, 1, 2, 2] }],
      );
      crossings += want.length;
      // A line nearly parallel to the path may also lie on it.
      const got = r.crosses.filter((x) => !x.along_pt);
      assert.deepEqual(
        got.map((x) => /#(\w+)/.exec(x.line)?.[1]).sort(),
        want.sort(),
        `sheet ${round}`,
      );
    }
    assert.ok(crossings > 200, `${crossings} crossings tried`);
  });

  it('finds dashed lines, curves and bends with straight legs as well', () => {
    const next = seeded(23);
    let crossings = 0;
    for (let round = 0; round < 80; round++) {
      const path = Array.from(
        { length: 3 },
        () => [40 + next() * 520, 40 + next() * 320] as Pt,
      );
      const c = new Content();
      const want: string[] = [];
      for (let k = 0, tries = 0; k < 8 && tries < 200; tries++) {
        // A leg, a quarter bend and a leg, turned any way and drawn in short
        // pieces, or dashes, or the legs whole.
        const r = 25 + next() * 60;
        const leg = 30 + next() * 60;
        const turn = next() * 2 * Math.PI;
        const x0 = 150 + next() * 300;
        const y0 = 130 + next() * 140;
        const local: Pt[] = [[-leg, 0]];
        for (let i = 0; i <= 60; i++) {
          const a = (i / 60) * (Math.PI / 2);
          local.push([r * Math.sin(a), r - r * Math.cos(a)]);
        }
        local.push([r, r + leg]);
        const line = local.map(
          ([x, y]) =>
            [
              x0 + x * Math.cos(turn) - y * Math.sin(turn),
              y0 + x * Math.sin(turn) + y * Math.cos(turn),
            ] as Pt,
        );
        if (line.some(([x, y]) => x < 5 || y < 5 || x > 595 || y > 395))
          continue;
        // Where it crosses the path, by the side of each small step.
        let hits = 0;
        let doubtful = false;
        const side = (a: Pt, b: Pt, p: Pt) =>
          (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
        for (let i = 0; i + 1 < path.length; i++)
          for (let j = 0; j + 1 < line.length; j++) {
            const [p, q] = [path[i] as Pt, path[i + 1] as Pt];
            const [a, b] = [line[j] as Pt, line[j + 1] as Pt];
            if (
              side(p, q, a) * side(p, q, b) < 0 &&
              side(a, b, p) * side(a, b, q) < 0
            )
              hits++;
          }
        const apart = (p: Pt, a: Pt, b: Pt) => {
          const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
          const t = Math.max(
            0,
            Math.min(
              1,
              ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) /
                l2,
            ),
          );
          return Math.hypot(
            p[0] - a[0] - t * (b[0] - a[0]),
            p[1] - a[1] - t * (b[1] - a[1]),
          );
        };
        // An end near the other line may meet it or cross it.
        for (const p of [path[0] as Pt, path[2] as Pt])
          for (let j = 0; j + 1 < line.length; j++)
            if (apart(p, line[j] as Pt, line[j + 1] as Pt) < 3) doubtful = true;
        for (const p of [line[0] as Pt, line.at(-1) as Pt])
          for (let i = 0; i < 2; i++)
            if (apart(p, path[i] as Pt, path[i + 1] as Pt) < 3) doubtful = true;
        // A path that only grazes a curve is not told from one that crosses.
        if (hits > 1) doubtful = true;
        if (!hits)
          for (const p of line)
            for (let i = 0; i < 2; i++)
              if (apart(p, path[i] as Pt, path[i + 1] as Pt) < 1)
                doubtful = true;
        if (doubtful) continue;
        const color = 0x200000 + k * 0x1001;
        c.pen(color, 0.4);
        const how = k % 3;
        if (how === 0) c.polyline(line);
        else {
          // Pieces of 5 pt: end to end, or with every other one left out.
          const first = line[0] as Pt;
          const last = line.at(-1) as Pt;
          const legs = [line[1] as Pt, line.at(-2) as Pt];
          if (how === 1)
            c.line(...first, ...(legs[0] as Pt)).line(
              ...(legs[1] as Pt),
              ...last,
            );
          const run = how === 1 ? line.slice(1, -1) : line;
          let walked = 0;
          let dash = true;
          let start: Pt | null = null;
          for (let j = 0; j + 1 < run.length; j++) {
            const a = run[j] as Pt;
            const b = run[j + 1] as Pt;
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
            const n = Math.ceil(len / 0.5);
            for (let i = 0; i < n; i++) {
              const at = (t: number): Pt => [
                a[0] + (b[0] - a[0]) * t,
                a[1] + (b[1] - a[1]) * t,
              ];
              start ??= at(i / n);
              walked += len / n;
              const end = j + 2 === run.length && i + 1 === n;
              if (walked < 5 && !end) continue;
              const stop = at((i + 1) / n);
              if (how === 1 || dash || end) c.line(...start, ...stop);
              dash = !dash;
              walked = 0;
              start = stop;
            }
          }
        }
        if (hits) want.push(color.toString(16));
        k++;
      }
      const r = keepOut(
        sheetOf(c, turned[round % turned.length]),
        [{ op: 'add_polyline', points: path, color: '#ff0000' }],
        [{ name: 'far', region: [1, 1, 2, 2] }],
      );
      crossings += want.length;
      assert.deepEqual(
        [
          ...new Set(r.crosses.map((x) => /#(\w+)/.exec(x.line)?.[1] ?? '')),
        ].sort(),
        want.sort(),
        `sheet ${round}: ${JSON.stringify(r.crosses)}`,
      );
    }
    assert.ok(crossings > 100, `${crossings} crossings tried`);
  });

  it('measures what a fine step along the line measures', () => {
    const next = seeded(11);
    const ring = (x: number, y: number, size: number): Pt[] =>
      Array.from({ length: 7 }, (_, i) => {
        const a = (i / 7) * 2 * Math.PI;
        const r = size * (0.35 + 0.65 * next());
        return [x + r * Math.cos(a), y + r * Math.sin(a)] as Pt;
      });
    const holds = (poly: Pt[], [x, y]: Pt) => {
      let inside = false;
      poly.forEach(([ax, ay], i) => {
        const [bx, by] = poly[(i + 1) % poly.length] as Pt;
        if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay))
          inside = !inside;
      });
      return inside;
    };
    for (let round = 0; round < 40; round++) {
      const region = ring(300, 200, 150);
      const hole = ring(300, 200, 45);
      const path = Array.from(
        { length: 4 },
        () => [50 + next() * 500, 40 + next() * 320] as Pt,
      );
      let want = 0;
      for (let i = 0; i + 1 < path.length; i++) {
        const a = path[i] as Pt;
        const b = path[i + 1] as Pt;
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const n = Math.ceil(len / 0.05);
        for (let k = 0; k < n; k++) {
          const t = (k + 0.5) / n;
          const p: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          if (holds(region, p) && !holds(hole, p)) want += len / n;
        }
      }
      const r = keepOut(
        sheetOf(
          new Content().pen(0, 0.5).line(5, 5, 9, 5),
          turned[round % turned.length],
        ),
        [{ op: 'add_polyline', points: path, color: '#ff0000' }],
        [{ name: 'ring', region, holes: [hole] }],
      );
      close(areaOf(r, 'ring').after_pt, want, 1);
    }
  });
});

describe('keep-out: the areas file', () => {
  const box = [10, 10, 20, 20];
  const refused = (areas: unknown, field: string) =>
    assert.deepEqual(
      codeOf(() => checkAreas(areas)),
      {
        code: 'invalid_ops',
        field,
      },
    );

  it('takes a list, or an object with an areas list', () => {
    const list = [{ name: 'a', region: box }];
    assert.deepEqual(checkAreas(list), checkAreas({ areas: list }));
    assert.equal(checkAreas(list).areas.length, 1);
  });

  it('refuses what it cannot be sure of, and names the field', () => {
    refused([], 'areas');
    refused({ areas: [{ name: 'a', region: box }], gap: 2 }, 'file.gap');
    refused({ areas: [{ name: 'a', region: box }], min_mm: 0 }, 'file.min_mm');
    refused('areas', 'areas');
    refused([{ region: box }], 'areas[0].name');
    refused([{ name: ' ', region: box }], 'areas[0].name');
    refused([{ name: 'a' }], 'areas[0].region');
    refused([{ name: 'a', region: box, hole: [box] }], 'areas[0].hole');
    refused([{ name: 'a', region: box, holes: box }], 'areas[0].holes[0]');
    refused(
      [
        { name: 'a', region: box },
        { name: 'a', region: [30, 30, 40, 40] },
      ],
      'areas[1].name',
    );
    refused(
      [
        {
          name: 'flat',
          region: [
            [10, 10],
            [20, 20],
            [30, 30],
          ],
        },
      ],
      'areas[0].region',
    );
  });
});
