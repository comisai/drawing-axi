// The pieces of `edit`: rebuilding a path, combining moves, the cloud shape,
// writing objects, and rewriting a whole file.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readSheet } from '../../src/drawing/extract.ts';
import type { Sheet, Stroke } from '../../src/drawing/model.ts';
import {
  cloudPath,
  combineShifts,
  plan,
  readTraced,
  verify,
} from '../../src/edit/apply.ts';
import {
  arrowNear,
  arrowsOn,
  placeArrow,
  runThrough,
} from '../../src/edit/arrow.ts';
import {
  readShowOp,
  rebuildPath,
  rewriteShow,
} from '../../src/edit/content.ts';
import { checkOps } from '../../src/edit/ops.ts';
import { PdfDocument } from '../../src/pdf/document.ts';
import { Name, PdfString, Ref } from '../../src/pdf/objects.ts';
import { numberText, rewrite, serialize } from '../../src/pdf/write.ts';
import { referenceArrows } from '../fixtures/arrows-reference.ts';
import { editDrawing } from '../fixtures/edit.ts';

const ID: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
const bytes = (s: string) => Buffer.from(s, 'latin1');

describe('rebuilding a path', () => {
  it('drops one piece of a polyline and keeps the rest as open pieces', () => {
    const r = rebuildPath(bytes('0 0 m 10 0 l 10 10 l 0 10 l S'), ID, {
      remove: (ax, ay, bx, by) =>
        ax === 10 && ay === 0 && bx === 10 && by === 10,
    });
    assert.equal(r?.removed, 1);
    assert.equal(r?.text.trim(), '0 0 m 10 0 l 10 10 m 0 10 l S');
  });

  it('opens a closed ring after the dropped piece, and stops closing it', () => {
    const r = rebuildPath(bytes('0 0 10 10 re s'), ID, {
      remove: (ax, ay, bx, by) => ax === 0 && ay === 10 && bx === 0 && by === 0,
    });
    assert.equal(r?.text.trim(), '0 0 m 10 0 l 10 10 l 0 10 l S');
  });

  it('never drops pieces of a filled path, but moves its corners', () => {
    const r = rebuildPath(bytes('0 0 m 10 0 l 10 10 l h f'), ID, {
      remove: () => true,
      move: (_x, y) => (y === 10 ? [0, 2] : null),
    });
    assert.equal(r?.removed, 0);
    assert.equal(r?.moved, 1);
    assert.equal(r?.text.trim(), '0 0 m 10 0 l 10 12 l h f');
  });

  it('moves corners in the path’s own units, and the control point beside one', () => {
    const half: [number, number, number, number, number, number] = [
      0.5, 0, 0, 0.5, 0, 0,
    ];
    const r = rebuildPath(bytes('0 0 m 4 0 6 0 10 0 c S'), half, {
      move: (x) => (x === 5 ? [0, 1] : null),
    });
    assert.equal(r?.text.trim(), '0 0 m 4 0 6 2 10 2 c S');
  });

  it('breaks a piece where asked, with a hair-wide step', () => {
    const r = rebuildPath(bytes('0 0 m 100 0 l S'), ID, {
      split: () => [0.5],
      move: (x) => (x > 50 ? [0, 3] : null),
    });
    assert.equal(r?.text.trim(), '0 0 m 49.99 0 l 50.01 3 l 100 3 l S');
  });

  it('breaks a scaled piece by a hair on the sheet, not in path units', () => {
    const scale: [number, number, number, number, number, number] = [
      72, 0, 0, 72, 0, 0,
    ];
    const r = rebuildPath(bytes('0 0 m 8 0 l S'), scale, {
      split: () => [0.5],
    });
    assert.ok(r);
    const xs = [...r.text.matchAll(/-?\d+(?:\.\d+)?/g)]
      .map((m) => Number(m[0]))
      .filter((v) => v > 3 && v < 5);
    assert.equal(xs.length, 2);
    const gap = Math.abs((xs[1] as number) - (xs[0] as number)) * 72;
    assert.ok(gap > 0.01 && gap < 0.03, `sheet gap ${gap}`);
  });

  it('keeps a circular arc when both ends move out from its centre', () => {
    const r = 20;
    const k = (4 / 3) * Math.tan(Math.PI / 8) * r;
    const src = `20 0 m 20 ${k} ${k} 20 0 20 c S`;
    const out = rebuildPath(bytes(src), ID, {
      move: (x, y) => {
        const dist = Math.hypot(x, y);
        if (Math.abs(dist - r) > 0.2) return null;
        return [(x / dist) * 4, (y / dist) * 4];
      },
    });
    assert.ok(out);
    const nums = [...out.text.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) =>
      Number(m[0]),
    );
    const want = 24 * ((4 / 3) * Math.tan(Math.PI / 8));
    // Start, two controls, end: (24, 0), (24, want), (want, 24), (0, 24).
    assert.equal(nums.length, 8);
    const expect = [24, 0, 24, want, want, 24, 0, 24];
    for (let i = 0; i < expect.length; i++)
      assert.ok(
        Math.abs((nums[i] as number) - (expect[i] as number)) < 0.05,
        `${i}: ${nums[i]} vs ${expect[i]}`,
      );
  });

  it('splits a curve at a boundary and moves only the far side', () => {
    const out = rebuildPath(bytes('0 0 m 40 30 70 30 100 0 c S'), ID, {
      split: (ax, _ay, bx) =>
        (ax - 50) * (bx - 50) < 0 ? [(50 - ax) / (bx - ax)] : [],
      move: (x) => (x > 50 ? [0, 6] : null),
    });
    assert.ok(out);
    assert.match(out.text, /100 6/);
    assert.match(out.text, /(?:^|\s)0 0 m/);
    assert.ok((out.text.match(/ c/g) ?? []).length >= 2, out.text);
  });

  it('drops only the part of a curve that lies on the run', () => {
    const r = rebuildPath(
      bytes('0 0 m 100 0 l 40 0 m 50 0 55 0 70 40 c S'),
      ID,
      {
        remove: (_ax, ay, _bx, by) =>
          Math.abs(ay) <= 0.5 && Math.abs(by) <= 0.5,
      },
    );
    assert.ok(r);
    assert.equal(r.removed > 0, true);
    assert.equal(r.text.includes(' c'), false);
    assert.match(r.text, /70 40 l/);
  });

  it('refuses a clipping path', () => {
    assert.equal(rebuildPath(bytes('0 0 10 10 re W n'), ID, {}), null);
  });
});

describe('moving a corner on several outlines', () => {
  it('goes where two moved outlines meet', () => {
    assert.deepEqual(
      combineShifts([
        [0, 1],
        [2, 0],
      ]),
      [2, 1],
    );
  });
  it('averages moves along one normal', () => {
    assert.deepEqual(
      combineShifts([
        [0, 1],
        [0, 2],
      ]),
      [0, 1.5],
    );
  });
});

describe('a revision cloud', () => {
  it('bulges every bump outward and closes on its start', () => {
    const bumps = cloudPath(
      [
        [0, 0],
        [100, 0],
        [100, 50],
        [0, 50],
      ],
      10,
    );
    assert.equal(bumps.length, 30);
    for (const b of bumps) {
      const mx = ((b[2] as number) + (b[4] as number)) / 2;
      const my = ((b[3] as number) + (b[5] as number)) / 2;
      assert.ok(mx < 0 || mx > 100 || my < 0 || my > 50, `bump at ${mx},${my}`);
    }
    assert.deepEqual(bumps.at(-1)?.slice(6), [0, 0]);
  });
});

describe('showing replaced text', () => {
  it('moves the text position as far as each old string did', () => {
    const op = readShowOp(bytes('(D160) Tj'));
    assert.ok(op);
    const one = new Map([[0, { bytes: bytes('D2'), was: 18, now: 10 }]]);
    assert.equal(
      rewriteShow(op, one, { size: 8, scale: 1 }).trim(),
      '[<4432> -1000] TJ',
    );
    // Other strings of the operator stay as they are; an emptied one keeps its shift.
    const tj = readShowOp(bytes('[(A) -200 (B) (C)] TJ'));
    assert.ok(tj);
    const two = new Map([[1, { bytes: null, was: 4, now: 0 }]]);
    assert.equal(
      rewriteShow(tj, two, { size: 8, scale: 1 }).trim(),
      '[<41> -200 -500 <43>] TJ',
    );
    const quote = readShowOp(bytes('2 1 (x) "'));
    assert.ok(quote);
    const three = new Map([[0, { bytes: null, was: 4, now: 0 }]]);
    assert.equal(
      rewriteShow(quote, three, { size: 8, scale: 1 }).trim(),
      '2 Tw 1 Tc T* [-500] TJ',
    );
  });
});

describe('writing objects', () => {
  it('writes numbers without exponents and names with escapes', () => {
    assert.equal(numberText(1e-7), '0');
    assert.equal(numberText(-0.5), '-0.5');
    assert.equal(numberText(123456789), '123456789');
    assert.equal(
      serialize(
        new Map<string, never>([
          ['A b', new Name('x#y') as never],
          ['S', new PdfString(Uint8Array.of(0, 255)) as never],
          ['R', new Ref(3, 0) as never],
        ]),
      ),
      '<</A#20b /x#23y/S <00ff>/R 3 0 R>>',
    );
  });

  it('rewrites a file with packed objects as one plain revision that reads the same', () => {
    const doc = PdfDocument.open(
      editDrawing({ xref: 'stream', compress: true }),
    );
    const out = rewrite(doc, new Map());
    const again = PdfDocument.open(out.bytes);
    assert.equal(again.rebuilt, false);
    assert.deepEqual(readSheet(again, 0), readSheet(doc, 0));
    const text = Buffer.from(out.bytes).toString('latin1');
    assert.equal(text.includes('/ObjStm'), false);
    assert.equal(text.match(/startxref/g)?.length, 1);
  });
});

describe('checking operations', () => {
  it('accepts like on a polyline without a colour, and refuses a line with neither', () => {
    const copied = checkOps([
      {
        op: 'add_polyline',
        points: [
          [0, 0],
          [1, 1],
        ],
        like: [2, 3],
      },
    ]);
    assert.equal(copied[0]?.op, 'add_polyline');
    if (copied[0]?.op !== 'add_polyline') return;
    assert.deepEqual(copied[0].like, [2, 3]);
    assert.equal(copied[0].color, undefined);
    assert.equal(copied[0].gap, undefined);
    assert.throws(
      () =>
        checkOps([
          {
            op: 'add_polyline',
            points: [
              [0, 0],
              [1, 1],
            ],
          },
        ]),
      (e: Error & { fields?: { field?: string } }) =>
        e.fields?.field === 'ops[0]',
    );
    assert.throws(
      () =>
        checkOps([
          {
            op: 'add_polyline',
            points: [
              [0, 0],
              [1, 1],
            ],
            like: [1],
          },
        ]),
      (e: Error & { fields?: { field?: string } }) =>
        e.fields?.field === 'ops[0].like',
    );
  });

  it('accepts an arrow at a point or along a run, and refuses a mix', () => {
    const at = checkOps([{ op: 'add_arrow', at: [10, 20], like: [1, 2] }]);
    assert.equal(at[0]?.op, 'add_arrow');
    if (at[0]?.op !== 'add_arrow') return;
    assert.deepEqual(at[0].at, [10, 20]);
    assert.deepEqual(at[0].like, [1, 2]);
    const along = checkOps([
      { op: 'add_arrow', along: [10, 20], like: [3, 4] },
    ]);
    assert.equal(along[0]?.op, 'add_arrow');
    if (along[0]?.op !== 'add_arrow') return;
    assert.deepEqual(along[0].along, [10, 20]);
    for (const [ops, field] of [
      [[{ op: 'add_arrow', like: [1, 2] }], 'ops[0]'],
      [
        [{ op: 'add_arrow', at: [1, 2], along: [3, 4], like: [5, 6] }],
        'ops[0]',
      ],
      [[{ op: 'add_arrow', at: [1, 2], like: [5] }], 'ops[0].like'],
      [
        [{ op: 'add_arrow', at: [1, 2], like: [5, 6], extra: 1 }],
        'ops[0].extra',
      ],
    ] as const) {
      assert.throws(
        () => checkOps(ops),
        (e: Error & { fields?: { field?: string } }) =>
          e.fields?.field === field,
        JSON.stringify(ops),
      );
    }
  });
});

describe('copying an arrow', () => {
  const sheet = {
    width: 500,
    height: 500,
    strokes: [
      {
        layer: -1,
        color: 0xcc0000,
        width: 0.7,
        dash: '',
        pts: [30, 100, 18, 96, 18, 104, 30, 100],
      },
      {
        layer: -1,
        color: 0x336699,
        width: 0.4,
        dash: '',
        pts: [40, 200, 320, 200],
      },
    ],
    fills: [
      {
        layer: -1,
        color: 0xcc0000,
        x0: 18,
        y0: 96,
        x1: 30,
        y1: 104,
        area: 48,
      },
    ],
  } as Sheet;

  it('reads the tip, length and width of a triangular head', () => {
    const arrow = arrowNear(sheet, [30, 100]);
    assert.ok(arrow);
    assert.equal(arrow.filled, true);
    assert.deepEqual(
      arrow.tip.map((v) => Math.round(v)),
      [30, 100],
    );
    assert.ok(Math.hypot(arrow.tip[0] - 18, arrow.tip[1] - 100) > 10);
    const placed = placeArrow(arrow, [90, 50], [1, 0]);
    assert.ok(Math.abs(placed.tip[0] - 90) < 1e-6);
    assert.ok(Math.abs(placed.tip[1] - 50) < 1e-6);
    const backX = (placed.left[0] + placed.right[0]) / 2;
    const backY = (placed.left[1] + placed.right[1]) / 2;
    assert.ok(Math.abs(backX - 78) < 0.05, `back x ${backX}`);
    assert.ok(Math.abs(backY - 50) < 0.05, `back y ${backY}`);
    assert.equal(arrowNear(sheet, [400, 400]), null);
  });

  it('turns the copied head to point along a run', () => {
    const arrow = arrowNear(sheet, [24, 100]);
    assert.ok(arrow);
    const run = runThrough(sheet, [180, 200]);
    assert.ok(run);
    assert.ok(Math.abs(run.at[0] - 180) < 0.05);
    assert.ok(Math.abs(run.at[1] - 200) < 0.05);
    const down = placeArrow(arrow, [0, 0], [0, 1]);
    const backX = (down.left[0] + down.right[0]) / 2;
    const backY = (down.left[1] + down.right[1]) / 2;
    assert.ok(Math.abs(backX) < 0.05, `turned back x ${backX}`);
    assert.ok(backY < -10, `turned back y ${backY}`);
  });
});

describe('finding the arrows of a sheet', () => {
  type P = [number, number];

  /** Numbers from 0 up to 1 that are the same on every run (mulberry32). */
  function seeded(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const stroke = (pts: P[], color = 0x222222, width = 0.5, dash = '') =>
    ({ layer: -1, color, width, dash, pts: pts.flat() }) as Stroke;

  const sheetWith = (strokes: Stroke[], fills: Sheet['fills'] = []) =>
    ({ width: 1000, height: 1000, strokes, fills }) as unknown as Sheet;

  /** Gaps on either side of the 0.4 pt within which two ends meet. */
  const GAPS = [0, 0.39, 0.4, 0.41];

  /** An invented sheet of heads, near misses and loose strokes, shuffled. */
  function invented(seed: number): Sheet {
    const next = seeded(seed);
    const pick = <T>(list: readonly T[]): T =>
      list[Math.floor(next() * list.length)] as T;
    const strokes: Stroke[] = [];
    const fills: Sheet['fills'] = [];
    // A small page, part of it at negative coordinates, so that heads crowd
    // and share strokes; half the tips sit on a border of a 0.5 pt cell.
    const place = (): P => {
      const at = (): number => {
        const v = next() * 160 - 80;
        return next() < 0.5 ? Math.round(v * 2) / 2 : v;
      };
      return [at(), at()];
    };
    const apart = (p: P): P => {
      const gap = pick(GAPS);
      const turn = pick([0, 0.5, 1, 1.5, next() * 2]) * Math.PI;
      return [p[0] + gap * Math.cos(turn), p[1] + gap * Math.sin(turn)];
    };
    const either = (a: P, b: P): P[] => (next() < 0.5 ? [a, b] : [b, a]);
    const tips: P[] = [];
    for (let n = 0; n < 120; n++) {
      const tip = tips.length && next() < 0.2 ? pick(tips) : place();
      tips.push(tip);
      const turn = pick([0, 0.5, 1, 1.5, next() * 2]) * Math.PI;
      const length = 4 + next() * 12;
      const half = length * (0.2 + next() * 0.35);
      const at = (x: number, y: number): P => [
        tip[0] - x * Math.cos(turn) - y * Math.sin(turn),
        tip[1] - x * Math.sin(turn) + y * Math.cos(turn),
      ];
      const left = at(length, half);
      const right = at(length, -half);
      const ink = [pick([0x222222, 0xcc0000]), pick([0.5, 0.52, 0.7])] as const;
      const dash = next() < 0.1 ? '3-2' : '';
      const draw = (pts: P[]) => strokes.push(stroke(pts, ...ink, dash));
      const kind = pick(['open', 'three', 'closed', 'chain', 'shared', 'line']);
      if (kind === 'open') {
        draw(either(tip, left));
        draw(either(apart(tip), right));
      } else if (kind === 'three') {
        draw(either(tip, left));
        draw(either(apart(tip), right));
        draw(either(apart(left), apart(right)));
        if (next() < 0.5) {
          const xs = [tip[0], left[0], right[0]];
          const ys = [tip[1], left[1], right[1]];
          fills.push({
            layer: -1,
            color: ink[0],
            x0: Math.min(...xs),
            y0: Math.min(...ys),
            x1: Math.max(...xs),
            y1: Math.max(...ys),
            area: length * half,
          });
        }
      } else if (kind === 'closed') draw([tip, left, right, tip]);
      else if (kind === 'chain') draw([left, tip, right]);
      else if (kind === 'shared') {
        // Two heads on one middle stroke: only one of them can have it.
        const mid = at(length, 0);
        draw(either(tip, mid));
        draw(either(apart(tip), at(length * 0.95, half)));
        draw(either(apart(tip), at(length * 0.95, -half)));
      } else draw([tip, place()]);
    }
    for (let i = strokes.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [strokes[i], strokes[j]] = [strokes[j] as Stroke, strokes[i] as Stroke];
    }
    return sheetWith(strokes, fills);
  }

  it('gives the arrows of the search through every pair, in the same order', () => {
    const seen = { open: 0, closed: 0, filled: 0, negative: 0 };
    for (let seed = 1; seed <= 200; seed++) {
      const sheet = invented(seed);
      const arrows = arrowsOn(sheet);
      assert.deepStrictEqual(arrows, referenceArrows(sheet), `seed ${seed}`);
      for (const arrow of arrows) {
        if (arrow.filled) seen.filled++;
        else if (arrow.closed) seen.closed++;
        else seen.open++;
        if (arrow.tip[0] < 0 && arrow.tip[1] < 0) seen.negative++;
      }
    }
    for (const [kind, count] of Object.entries(seen))
      assert.ok(count > 200, `only ${count} ${kind} heads were compared`);
  });

  it('joins ends up to 0.4 pt apart, on and across cell borders', () => {
    for (const x of [0, 0.5, 0.49, -0.5, -0.01, 37.3, -212.5])
      for (const y of [0, 0.5, -0.5, 88.25])
        for (const gap of GAPS)
          for (const [ux, uy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
            [0.6, 0.8],
            [-0.6, -0.8],
          ] as P[]) {
            const open = sheetWith([
              stroke([
                [x, y],
                [x - 12, y - 4],
              ]),
              stroke([
                [x - 12, y + 4],
                [x + ux * gap, y + uy * gap],
              ]),
            ]);
            const where = `${gap} pt from ${x},${y} towards ${ux},${uy}`;
            const arrows = arrowsOn(open);
            assert.deepStrictEqual(arrows, referenceArrows(open), where);
            if (gap !== 0.4)
              assert.equal(arrows.length, gap < 0.4 ? 1 : 0, where);
          }
  });

  it('tries few pairs for each stroke of a large sheet', () => {
    const next = seeded(7);
    const strokes: Stroke[] = [];
    for (let i = 0; i < 50_000; i++) {
      const x = next() * 1000;
      const y = next() * 1000;
      const turn = next() * 2 * Math.PI;
      const length = 2 + next() * 10;
      strokes.push(
        stroke([
          [x, y],
          [x + length * Math.cos(turn), y + length * Math.sin(turn)],
        ]),
      );
    }
    const most = 20 * strokes.length;
    let pairs = 0;
    arrowsOn(sheetWith(strokes), () => {
      pairs++;
      // Stop here: a search through every pair has 1.25 billion to try.
      if (pairs >= most)
        assert.fail(`${pairs} pairs tried for ${strokes.length} strokes`);
    });
    assert.ok(pairs > 0, 'no pair was counted');
  });
});

describe('checking a written file', () => {
  it('refuses a file where ink no operation names has moved', () => {
    const doc = PdfDocument.open(editDrawing());
    const page = doc.pages()[0];
    assert.ok(page);
    const traced = readTraced(doc, 0);
    const p = plan(doc, page, traced, checkOps([{ op: 'remove_annotations' }]));
    // A file that also lost a line no operation of `p` names.
    const more = plan(
      doc,
      page,
      readTraced(doc, 0),
      checkOps([
        { op: 'remove_annotations' },
        { op: 'delete_run', from: [100, 420], to: [300, 420] },
      ]),
    );
    assert.throws(
      () => verify(traced, rewrite(doc, more.changes).bytes, 0, p, 1),
      (e: Error & { code?: string }) =>
        e.code === 'verify_failed' &&
        /1 strokes that no operation touches/.test(e.message),
    );
    assert.doesNotThrow(() =>
      verify(traced, rewrite(doc, p.changes).bytes, 0, p, 1),
    );
  });
});
