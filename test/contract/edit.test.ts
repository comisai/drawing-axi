// `edit`, run as a separate process on an invented drawing: each operation
// changes what it names and nothing else, the new file is read again, and
// what cannot be done safely is refused before anything is written.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { readSheet } from '../../src/drawing/extract.ts';
import type { Sheet, Stroke } from '../../src/drawing/model.ts';
import { PdfDocument } from '../../src/pdf/document.ts';
import { EDIT, editDrawing } from '../fixtures/edit.ts';
import { body, type Ran, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
let n = 0;

/** Write the operations, run edit, and return the output and the new sheet. */
async function edit(
  ops: unknown,
  file = 'plan.pdf',
): Promise<{ ran: Ran; doc: Record<string, unknown>; out: string }> {
  n++;
  const opsFile = join(dir, `ops-${n}.json`);
  writeFileSync(opsFile, JSON.stringify(ops));
  const out = `new-${n}.pdf`;
  const ran = await run('edit', file, '--ops', opsFile, '--out', out);
  assert.equal(ran.stderr, '');
  return { ran, doc: body(ran.stdout), out };
}

async function done(ops: unknown, file = 'plan.pdf') {
  const r = await edit(ops, file);
  assert.equal(r.ran.code, 0, r.ran.stdout);
  return { ...r, sheet: sheetOf(r.out) };
}

const sheetOf = (file: string): Sheet =>
  readSheet(PdfDocument.open(readFileSync(join(dir, file))), 0);

async function labelAt(file: string, text: string): Promise<[number, number]> {
  const r = await run('labels', file, '--each', '--source', 'all');
  const row = rowsOf(body(r.stdout), 'labels').find((l) => l.text === text);
  assert.ok(row, `no label ${text}`);
  return [Number(row.x), Number(row.y)];
}

/** The distance between two parallel lines of one colour across a point. */
function gapAcross(
  sheet: Sheet,
  color: number,
  at: [number, number],
  horizontal: boolean,
): number {
  const [px, py] = at;
  const offsets: number[] = [];
  for (const s of sheet.strokes) {
    if (s.color !== color) continue;
    for (let i = 0; i + 3 < s.pts.length; i += 2) {
      const [x0, y0, x1, y1] = s.pts.slice(i, i + 4) as [
        number,
        number,
        number,
        number,
      ];
      if (
        horizontal &&
        Math.abs(y0 - y1) < 0.01 &&
        Math.min(x0, x1) <= px &&
        Math.max(x0, x1) >= px
      )
        offsets.push(y0 - py);
      if (
        !horizontal &&
        Math.abs(x0 - x1) < 0.01 &&
        Math.min(y0, y1) <= py &&
        Math.max(y0, y1) >= py
      )
        offsets.push(x0 - px);
    }
  }
  const above = offsets.filter((d) => d < 0);
  const below = offsets.filter((d) => d > 0);
  return Math.min(...below) - Math.max(...above);
}

const stream = (text: string) =>
  `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;

/** A PDF from object bodies numbered from 1, with a classic table. */
function handMade(objects: string[]): Buffer {
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  objects.forEach((o, i) => {
    at.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const a of at) out += `${String(a).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const strokeKey = (s: Stroke) =>
  `${s.layer}|${s.color}|${s.width.toFixed(3)}|${s.pts.map((v) => v.toFixed(3)).join(',')}`;

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'plan.pdf'), editDrawing());
  writeFileSync(
    join(dir, 'packed.pdf'),
    editDrawing({ xref: 'stream', compress: true }),
  );
  writeFileSync(join(dir, 'turned.pdf'), editDrawing({ rotate: 90 }));
});

describe('edit: labels', () => {
  it('rewrites a font label in place, keeping its font and every other label', async () => {
    const at = await labelAt('plan.pdf', 'D160');
    const { doc, sheet, out } = await done({
      ops: [{ op: 'set_text', at, text: 'D160', value: 'D250' }],
    });
    assert.match(String(doc.checked), /read again/);
    const texts = sheet.labels.map((l) => l.text).sort();
    assert.deepEqual(
      texts,
      ['D110', 'D250', 'KEEP', 'MH 7', 'check fall', 'make this 250'].sort(),
    );
    const now = await labelAt(out, 'D250');
    assert.ok(Math.abs(now[0] - at[0]) <= 1 && Math.abs(now[1] - at[1]) <= 1);
    const before = sheetOf('plan.pdf').labels.find((l) => l.text === 'D110');
    const after = sheet.labels.find((l) => l.text === 'D110');
    assert.deepEqual(after, before);
  });

  it('adds a label in the look of another', async () => {
    const like = await labelAt('plan.pdf', 'D110');
    const { sheet, out } = await done([
      { op: 'add_text', at: [400, 150], value: 'D250', like },
    ]);
    const at = await labelAt(out, 'D250');
    assert.ok(Math.abs(at[0] - 400) <= 1 && Math.abs(at[1] - 150) <= 1);
    const added = sheet.labels.find((l) => l.text === 'D250');
    const model = sheet.labels.find((l) => l.text === 'D110');
    assert.ok(added && model);
    assert.ok(Math.abs(added.y1 - added.y0 - (model.y1 - model.y0)) < 0.01);
  });

  it('keeps text that follows on from a rewritten label where it was', async () => {
    // "L=5" has no position of its own: it starts where the string before
    // it, and a 12-point gap, leave the text position.
    writeFileSync(
      join(dir, 'flow.pdf'),
      handMade([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>',
        stream('BT /F1 8 Tf 100 200 Td (D160) Tj [-1500] TJ (L=5) Tj ET'),
        stream(''),
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
      ]),
    );
    const at = await labelAt('flow.pdf', 'D160');
    const was = sheetOf('flow.pdf').labels.find((l) => l.text === 'L=5');
    const { sheet } = await done(
      [{ op: 'set_text', at, value: 'D25' }],
      'flow.pdf',
    );
    assert.ok(sheet.labels.some((l) => l.text === 'D25'));
    const now = sheet.labels.find((l) => l.text === 'L=5');
    assert.ok(was && now);
    for (const k of ['x0', 'y0', 'x1', 'y1'] as const)
      assert.ok(Math.abs(now[k] - was[k]) < 0.001, k);
  });

  it('refuses stroke-font text, a missing label and a letter the font lacks', async () => {
    let r = await edit([{ op: 'set_text', at: [720, 46], value: 'MH 8' }]);
    assert.equal(r.doc.code, 'not_editable');
    assert.match(String(r.doc.message), /stroke-font/);
    r = await edit([{ op: 'set_text', at: [10, 10], value: 'X' }]);
    assert.equal(r.doc.code, 'no_target');
    assert.match(String(r.doc.message), /nearest label is "/);
    const at = await labelAt('plan.pdf', 'D160');
    r = await edit([{ op: 'set_text', at, text: 'D999', value: 'X' }]);
    assert.equal(r.doc.code, 'no_target');
    r = await edit([{ op: 'set_text', at, value: 'DЖ' }]);
    assert.equal(r.doc.code, 'not_editable');
    assert.match(String(r.doc.message), /no letter/);
    assert.equal(existsSync(join(dir, r.out)), false);
  });
});

describe('edit: pipes', () => {
  it('widens a double-line pipe to a diameter at scale, keeping its branch joined', async () => {
    const { sewer, branch } = EDIT;
    const { doc, sheet } = await done([
      {
        op: 'restyle_run',
        at: [150, 202],
        diameter_mm: 250,
        scale: '1:100',
      },
    ]);
    const want = 250 / 100 / (25.4 / 72);
    assert.ok(
      Math.abs(gapAcross(sheet, 0x008000, [150, 202], true) - want) < 0.01,
    );
    // Both outlines moved the same way out from the middle.
    const centre = (sewer.y0 + sewer.y1) / 2;
    const ys = sheet.strokes
      .filter(
        (s) =>
          s.color === 0x008000 &&
          Math.abs((s.pts[1] as number) - (s.pts[3] as number)) < 0.01,
      )
      .map((s) => s.pts[1] as number);
    assert.ok(ys.some((y) => Math.abs(y - (centre - want / 2)) < 0.01));
    assert.ok(ys.some((y) => Math.abs(y - (centre + want / 2)) < 0.01));
    // The branch still starts on the moved lower outline.
    const legs = sheet.strokes.filter(
      (s) =>
        s.color === 0x008000 &&
        Math.abs((s.pts[0] as number) - (s.pts[2] as number)) < 0.01 &&
        (s.pts[0] as number) < 400,
    );
    assert.equal(legs.length, 2);
    for (const leg of legs) {
      const top = Math.min(leg.pts[1] as number, leg.pts[3] as number);
      assert.ok(
        Math.abs(top - (centre + want / 2)) < 0.01,
        `branch top ${top}`,
      );
      assert.ok(
        [branch.x0, branch.x1].some(
          (x) => Math.abs((leg.pts[0] as number) - x) < 0.01,
        ),
      );
    }
    // The other pipe is untouched.
    assert.ok(
      Math.abs(
        gapAcross(sheet, 0x008000, [EDIT.main.x + 2, 300], false) - EDIT.main.w,
      ) < 0.01,
    );
    const rows = rowsOf(doc, 'changes');
    assert.match(String(rows[0]?.did), /4\.50 to 7\.09 pt/);
  });

  it('changes only the part of a pipe inside a region, with a step at its edge', async () => {
    const { sheet } = await done([
      {
        op: 'restyle_run',
        at: [652.8, 300],
        width_pt: 8,
        region: [
          [600, 250],
          [700, 250],
          [700, 350],
          [600, 350],
        ],
      },
    ]);
    assert.ok(
      Math.abs(gapAcross(sheet, 0x008000, [652.8, 300], false) - 8) < 0.01,
    );
    assert.ok(
      Math.abs(gapAcross(sheet, 0x008000, [652.8, 150], false) - EDIT.main.w) <
        0.01,
    );
    assert.ok(
      Math.abs(gapAcross(sheet, 0x008000, [652.8, 450], false) - EDIT.main.w) <
        0.01,
    );
  });

  it('deletes a run as `runs` prints it, and a whole band', async () => {
    let r = await done([
      { op: 'delete_run', from: [100, 420], to: [300, 420] },
    ]);
    const water = r.sheet.strokes.filter((s) => s.color === 0x0000ff);
    assert.equal(water.length, 1);
    assert.deepEqual(water[0]?.pts, [300, 420, 300, 520]);
    r = await done([{ op: 'delete_run', at: [652.8, 300] }]);
    assert.equal(
      r.sheet.strokes.filter(
        (s) => s.color === 0x008000 && (s.pts[0] as number) > 600,
      ).length,
      0,
    );
    // Everything else is as it was.
    const before = new Set(
      sheetOf('plan.pdf')
        .strokes.filter((s) => (s.pts[0] as number) < 600)
        .map(strokeKey),
    );
    const after = new Set(r.sheet.strokes.map(strokeKey));
    assert.deepEqual(after, before);
  });

  it('cuts a run out of a longer line, keeping both ends', async () => {
    const { sheet } = await done([
      { op: 'delete_run', from: [200, 200], to: [300, 200], color: '#008000' },
    ]);
    const top = sheet.strokes
      .filter((s) => s.color === 0x008000)
      .flatMap((s) => {
        const out: number[][] = [];
        for (let i = 0; i + 3 < s.pts.length; i += 2)
          if (
            Math.abs((s.pts[i + 1] as number) - 200) < 0.01 &&
            Math.abs((s.pts[i + 3] as number) - 200) < 0.01
          )
            out.push(s.pts.slice(i, i + 4).map((v) => Math.round(v * 10) / 10));
        return out;
      })
      .filter((p) => Math.abs((p[0] as number) - (p[2] as number)) > 0.1)
      .sort((a, b) => (a[0] as number) - (b[0] as number));
    assert.deepEqual(top, [
      [100, 200, 200, 200],
      [300, 200, 500, 200],
    ]);
  });

  it('deletes the ink of one colour in a region', async () => {
    const { sheet } = await done([
      { op: 'delete_run', region: [280, 400, 320, 540], color: '#0000ff' },
    ]);
    const water = sheet.strokes.filter((s) => s.color === 0x0000ff);
    assert.deepEqual(
      water.map((s) => s.pts),
      [[100, 420, 300, 420]],
    );
  });

  it('says when no band runs through a point', async () => {
    const r = await edit([{ op: 'restyle_run', at: [50, 550], width_pt: 7 }]);
    assert.equal(r.doc.code, 'no_target');
  });
});

describe('edit: markup', () => {
  it('adds a line and a cloud in a colour', async () => {
    const { sheet } = await done([
      {
        op: 'add_polyline',
        points: [
          [100, 560],
          [200, 560],
          [200, 580],
        ],
        color: '#ff00ff',
        width_pt: 1,
      },
      { op: 'add_cloud', region: [400, 380, 560, 480], color: '#ff0000' },
    ]);
    const line = sheet.strokes.find((s) => s.color === 0xff00ff);
    assert.ok(line);
    assert.deepEqual(
      line.pts.map((v) => Math.round(v * 100) / 100),
      [100, 560, 200, 560, 200, 580],
    );
    assert.ok(Math.abs(line.width - 1) < 0.001);
    const cloud = sheet.strokes.filter((s) => s.color === 0xff0000);
    assert.equal(cloud.length, 1);
    const xs = cloud[0]?.pts.filter((_, i) => i % 2 === 0) ?? [];
    const ys = cloud[0]?.pts.filter((_, i) => i % 2 === 1) ?? [];
    // Bumps bulge outward, never inward.
    assert.ok(Math.min(...xs) < 400 && Math.max(...xs) > 560);
    assert.ok(Math.min(...ys) < 380 && Math.max(...ys) > 480);
  });

  it('removes comments by kind, keeping the drawing’s own stroke-font text, and leaves nothing to recover', async () => {
    const { sheet, out, doc } = await done([{ op: 'remove_annotations' }]);
    assert.deepEqual(
      sheet.labels.filter((l) => l.source !== 'text').map((l) => l.text),
      ['MH 7'],
    );
    assert.match(String(rowsOf(doc, 'changes')[0]?.did), /removed 2 comments/);
    const bytes = readFileSync(join(dir, out)).toString('latin1');
    assert.equal(bytes.includes('Reviewer'), false);
    assert.equal(bytes.match(/startxref/g)?.length, 1);
  });

  it('removes only comments in a region', async () => {
    const { sheet } = await done([
      { op: 'remove_annotations', region: [500, 500, 600, 550] },
    ]);
    assert.deepEqual(
      sheet.labels.filter((l) => l.source === 'note').map((l) => l.text),
      ['check fall'],
    );
  });
});

describe('edit: files', () => {
  it('edits a file with packed objects and a turned page the same way', async () => {
    for (const file of ['packed.pdf', 'turned.pdf']) {
      const at = await labelAt(file, 'D160');
      const { sheet } = await done(
        [
          { op: 'set_text', at, value: 'D200' },
          { op: 'restyle_run', at: [150, 202], width_pt: 5.67 },
          { op: 'add_cloud', region: [90, 180, 520, 330], color: '#ff0000' },
          {
            op: 'remove_annotations',
            subtype: 'Square',
            region: [590, 550, 690, 590],
          },
        ],
        file,
      );
      assert.ok(
        sheet.labels.some((l) => l.text === 'D200'),
        file,
      );
      assert.ok(
        Math.abs(gapAcross(sheet, 0x008000, [150, 202], true) - 5.67) < 0.01,
        file,
      );
      assert.ok(
        sheet.strokes.some((s) => s.color === 0xff0000),
        file,
      );
      assert.equal(
        sheet.labels.filter((l) => l.source === 'note').length,
        1,
        file,
      );
    }
  });

  it('keeps a page drawn from several content streams in order', async () => {
    // The first stream scales the page and never restores it; the second
    // draws in the scaled space.
    writeFileSync(
      join(dir, 'split.pdf'),
      handMade([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents [4 0 R 5 0 R] >>',
        stream('0.5 0 0 0.5 0 0 cm 1 0 0 RG 0 580 m 200 580 l S'),
        stream('0 0 1 RG 0 560 m 200 560 l S'),
      ]),
    );
    const before = sheetOf('split.pdf');
    const { sheet } = await done(
      [
        { op: 'delete_run', from: [0, 20], to: [100, 20] },
        {
          op: 'add_polyline',
          points: [
            [20, 50],
            [120, 50],
          ],
          color: '#00ff00',
        },
      ],
      'split.pdf',
    );
    assert.equal(before.strokes.length, 2);
    assert.deepEqual(
      sheet.strokes.map((s) => [s.color, ...s.pts.map((v) => Math.round(v))]),
      [
        [0xff0000, 0, 10, 100, 10],
        [0x00ff00, 20, 50, 120, 50],
      ],
    );
  });

  it('never replaces a file and checks the operations first', async () => {
    writeFileSync(join(dir, 'taken.pdf'), 'x');
    writeFileSync(
      join(dir, 'ok.json'),
      JSON.stringify([{ op: 'remove_annotations' }]),
    );
    let r = await run(
      'edit',
      'plan.pdf',
      '--ops',
      'ok.json',
      '--out',
      'taken.pdf',
    );
    assert.equal(body(r.stdout).code, 'exists');
    assert.equal(readFileSync(join(dir, 'taken.pdf'), 'latin1'), 'x');
    for (const [ops, field] of [
      [[], 'ops'],
      [[{ op: 'paint' }], 'ops[0].op'],
      [[{ op: 'set_text', at: [1], value: 'x' }], 'ops[0].at'],
      [[{ op: 'restyle_run', at: [1, 2], diameter_mm: 250 }], 'ops[0]'],
      [
        [{ op: 'add_cloud', region: [1, 2, 3, 4], color: 'red' }],
        'ops[0].color',
      ],
      [[{ op: 'delete_run', region: [1, 2, 3, 4] }], 'ops[0]'],
      [[{ op: 'set_text', at: [1, 2], value: 'x', extra: 1 }], 'ops[0].extra'],
    ] as const) {
      writeFileSync(join(dir, 'bad.json'), JSON.stringify(ops));
      r = await run(
        'edit',
        'plan.pdf',
        '--ops',
        'bad.json',
        '--out',
        'never.pdf',
      );
      const doc = body(r.stdout);
      assert.equal(doc.code, 'invalid_ops', JSON.stringify(ops));
      assert.equal(doc.field, field, JSON.stringify(ops));
      assert.equal(r.code, 1);
    }
    r = await run('edit', 'plan.pdf', '--ops', 'ok.json');
    assert.equal(body(r.stdout).code, 'usage');
    assert.equal(existsSync(join(dir, 'never.pdf')), false);
  });
});
