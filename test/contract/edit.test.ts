// `edit`, run as a separate process on an invented drawing: each operation
// changes what it names and nothing else, the new file is read again, and
// what cannot be done safely is refused before anything is written.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { readSheet } from '../../src/drawing/extract.ts';
import type { Sheet, Stroke } from '../../src/drawing/model.ts';
import { type Page, PdfDocument } from '../../src/pdf/document.ts';
import { EDIT, editDrawing } from '../fixtures/edit.ts';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { body, type Ran, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
let n = 0;

/** Write the operations, run edit, and return the output and the new sheet. */
async function edit(
  ops: unknown,
  file = 'plan.pdf',
  flags: readonly string[] = [],
): Promise<{ ran: Ran; doc: Record<string, unknown>; out: string }> {
  n++;
  const opsFile = join(dir, `ops-${n}.json`);
  writeFileSync(opsFile, JSON.stringify(ops));
  const out = `new-${n}.pdf`;
  const ran = await run('edit', file, '--ops', opsFile, '--out', out, ...flags);
  assert.equal(ran.stderr, '');
  return { ran, doc: body(ran.stdout), out };
}

async function done(
  ops: unknown,
  file = 'plan.pdf',
  flags: readonly string[] = [],
) {
  const r = await edit(ops, file, flags);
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

/** The text matrix written just before `hex`, and the font operator above it. */
function textMatrix(
  src: string,
  hex: string,
): { font: string; a: number; b: number; c: number; d: number } | null {
  const at = src.toLowerCase().indexOf(hex.toLowerCase());
  if (at < 0) return null;
  const window = src.slice(Math.max(0, at - 400), at);
  const fonts = [...window.matchAll(/\/F\d+ [-\d.]+ Tf/g)];
  const tms = [
    ...window.matchAll(
      /([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) [-\d.]+ [-\d.]+ Tm/g,
    ),
  ];
  const tm = tms.at(-1);
  if (!tm) return null;
  return {
    font: fonts.at(-1)?.[0] ?? '',
    a: Number(tm[1]),
    b: Number(tm[2]),
    c: Number(tm[3]),
    d: Number(tm[4]),
  };
}

function pageSource(file: string): string {
  const doc = PdfDocument.open(readFileSync(join(dir, file)));
  return Buffer.from(doc.pageContent(doc.pages()[0] as Page)).toString(
    'latin1',
  );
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

  it('adds a vertical label in the original font, size and direction', async () => {
    writeFileSync(
      join(dir, 'upright.pdf'),
      handMade([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>',
        stream(
          'BT /F2 11 Tf 0 -1 1 0 80 250 Tm (V160) Tj ET BT /F1 8 Tf 40 40 Td (KEEP) Tj ET',
        ),
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>',
      ]),
    );
    writeFileSync(
      join(dir, 'mirrored.pdf'),
      handMade([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>',
        stream('BT /F2 11 Tf 0 -1 -1 0 80 250 Tm (V160) Tj ET'),
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>',
      ]),
    );
    const like = await labelAt('upright.pdf', 'V160');
    const { out } = await done(
      [{ op: 'add_text', at: [140, like[1]], value: 'V250', like }],
      'upright.pdf',
    );
    const written = textMatrix(pageSource(out), '56323530');
    assert.ok(written);
    assert.match(written.font, /\/F2 11 Tf/);
    assert.equal(written.font.includes('/F1'), false);
    assert.ok(Math.abs(written.a) < 0.05, 'baseline x');
    assert.ok(written.b < -0.9, 'reads down the sheet');
    assert.ok(written.c > 0.9, 'not mirrored');
    assert.ok(Math.abs(written.d) < 0.05);
    const replaced = await done(
      [{ op: 'set_text', at: like, value: 'V200' }],
      'upright.pdf',
    );
    const kept = pageSource(replaced.out);
    assert.match(kept, /\/F2 11 Tf/);
    assert.match(kept, /0 -1 1 0/);
    const flipped = await labelAt('mirrored.pdf', 'V160');
    const again = await done(
      [{ op: 'add_text', at: [140, flipped[1]], value: 'V250', like: flipped }],
      'mirrored.pdf',
    );
    const written2 = textMatrix(pageSource(again.out), '56323530');
    assert.ok(written2);
    assert.ok(written2.b < -0.9);
    assert.ok(written2.c > 0.9, `mirrored source wrote ${written2.c}`);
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
    // The other outline of the pipe is cut over the same stretch.
    const bottom = sheet.strokes
      .filter((s) => s.color === 0x008000)
      .flatMap((s) => {
        const out: number[][] = [];
        for (let i = 0; i + 3 < s.pts.length; i += 2)
          if (
            Math.abs((s.pts[i + 1] as number) - 204.5) < 0.01 &&
            Math.abs((s.pts[i + 3] as number) - 204.5) < 0.01
          )
            out.push(s.pts.slice(i, i + 4).map((v) => Math.round(v * 10) / 10));
        return out;
      })
      .filter((p) => Math.abs((p[0] as number) - (p[2] as number)) > 0.1)
      .sort((a, b) => (a[0] as number) - (b[0] as number));
    assert.deepEqual(bottom, [
      [100, 204.5, 200, 204.5],
      [300, 204.5, 500, 204.5],
    ]);
    const branch = sheet.strokes.filter(
      (s) =>
        s.color === 0x008000 &&
        Math.abs((s.pts[0] as number) - (s.pts[2] as number)) < 0.01 &&
        (s.pts[0] as number) < 400,
    );
    assert.equal(branch.length, 2);
  });

  it('keeps a restyle whose joint reads a little narrow, and refuses a wide miss', async () => {
    const page = (tickY: number) =>
      buildPdf([
        {
          width: 800,
          height: 600,
          content: new Content()
            .pen(0x336699, 0.4)
            .line(40, 200, 520, 200)
            .line(40, 207, 520, 207)
            .line(250, tickY, 500, tickY),
        },
      ]);
    writeFileSync(join(dir, 'joint.pdf'), page(200.09));
    const kept = await done(
      [{ op: 'restyle_run', at: [360, 203.5], width_pt: 7.09 }],
      'joint.pdf',
    );
    assert.ok(
      Math.abs(gapAcross(kept.sheet, 0x336699, [100, 203.5], true) - 7.09) <
        0.02,
    );
    writeFileSync(join(dir, 'wide-miss.pdf'), page(202));
    const missed = await edit(
      [{ op: 'restyle_run', at: [360, 203.5], width_pt: 7.09 }],
      'wide-miss.pdf',
    );
    assert.notEqual(missed.ran.code, 0);
    assert.match(String(missed.doc.message), /allows/);
    assert.match(String(missed.doc.message), /pt from/);
    assert.equal(existsSync(join(dir, missed.out)), false);
  });

  it('cuts a line drawn in inches, leaving no stub in the gap', async () => {
    writeFileSync(
      join(dir, 'inch.pdf'),
      handMade([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 600] /Contents 4 0 R >>',
        stream(
          'q\n72 0 0 72 0 0 cm\n0.2 0.4 0.6 RG\n0.4 w\n1 2 m\n8 2 l\nS\nQ\n',
        ),
      ]),
    );
    const { sheet } = await done(
      [{ op: 'delete_run', from: [200, 456], to: [400, 456] }],
      'inch.pdf',
    );
    let inside = 0;
    let before = false;
    let after = false;
    for (const s of sheet.strokes)
      for (let i = 0; i + 3 < s.pts.length; i += 2) {
        const [ax, ay, bx, by] = s.pts.slice(i, i + 4) as [
          number,
          number,
          number,
          number,
        ];
        if (Math.abs(ay - 456) > 0.5 || Math.abs(by - 456) > 0.5) continue;
        const lo = Math.min(ax, bx);
        const hi = Math.max(ax, bx);
        if (hi > 200.5 && lo < 399.5 && hi - lo > 0.05) inside++;
        if (lo < 190) before = true;
        if (hi > 410) after = true;
      }
    assert.equal(inside, 0);
    assert.equal(before, true);
    assert.equal(after, true);
  });

  it('deletes both outlines and the caps, and leaves a branch and other ink', async () => {
    writeFileSync(
      join(dir, 'capped.pdf'),
      buildPdf([
        {
          width: 800,
          height: 600,
          content: new Content()
            .pen(0x2255aa, 0.7)
            .line(40, 100, 400, 100)
            .line(40, 106, 400, 106)
            .line(40, 100, 40, 106)
            .line(400, 100, 400, 106)
            .line(200, 106, 200, 180)
            .pen(0xcc4400, 0.7)
            .line(40, 140, 400, 140),
        },
      ]),
    );
    const { sheet } = await done(
      [{ op: 'delete_run', from: [40, 100], to: [400, 100] }],
      'capped.pdf',
    );
    const pipe = sheet.strokes.filter((s) => s.color === 0x2255aa);
    const horizontal = pipe.filter(
      (s) => Math.abs((s.pts[1] as number) - (s.pts[3] as number)) < 0.01,
    );
    assert.equal(horizontal.length, 0);
    const branch = pipe.filter(
      (s) =>
        Math.abs((s.pts[0] as number) - 200) < 0.01 &&
        Math.abs((s.pts[2] as number) - 200) < 0.01,
    );
    assert.equal(branch.length, 1);
    assert.ok((branch[0]?.pts[3] as number) > 170);
    assert.equal(sheet.strokes.filter((s) => s.color === 0xcc4400).length, 1);
  });

  it('deletes both edges when the centre line is named, and leaves a bundle line', async () => {
    const { sewer } = EDIT;
    const mid = (sewer.y0 + sewer.y1) / 2;
    const { sheet } = await done([
      {
        op: 'delete_run',
        from: [200, mid],
        to: [300, mid],
        color: '#008000',
      },
    ]);
    const cut = (y: number) =>
      sheet.strokes
        .filter((s) => s.color === 0x008000)
        .flatMap((s) => {
          const out: number[][] = [];
          for (let i = 0; i + 3 < s.pts.length; i += 2)
            if (
              Math.abs((s.pts[i + 1] as number) - y) < 0.01 &&
              Math.abs((s.pts[i + 3] as number) - y) < 0.01
            )
              out.push(
                s.pts.slice(i, i + 4).map((v) => Math.round(v * 10) / 10),
              );
          return out;
        })
        .filter((p) => Math.abs((p[0] as number) - (p[2] as number)) > 0.1)
        .sort((a, b) => (a[0] as number) - (b[0] as number));
    assert.deepEqual(cut(sewer.y0), [
      [100, sewer.y0, 200, sewer.y0],
      [300, sewer.y0, 500, sewer.y0],
    ]);
    assert.deepEqual(cut(sewer.y1), [
      [100, sewer.y1, 200, sewer.y1],
      [300, sewer.y1, 500, sewer.y1],
    ]);
  });

  it('deletes one line of a bundle and keeps the lines beside it', async () => {
    writeFileSync(
      join(dir, 'bundle.pdf'),
      buildPdf([
        {
          width: 800,
          height: 600,
          content: new Content()
            .pen(0x2255aa, 0.4)
            .line(40, 100, 400, 100)
            .line(40, 103, 400, 103)
            .line(40, 106, 400, 106),
        },
      ]),
    );
    const { sheet } = await done(
      [{ op: 'delete_run', from: [40, 103], to: [400, 103] }],
      'bundle.pdf',
    );
    const ys = sheet.strokes
      .filter((s) => s.color === 0x2255aa)
      .map((s) => Math.round((s.pts[1] as number) * 10) / 10)
      .sort((a, b) => a - b);
    assert.deepEqual(ys, [100, 106]);
  });

  it('draws both outlines of a new pipe and leaves the old pair', async () => {
    const before = sheetOf('plan.pdf');
    const { sheet } = await done([
      {
        op: 'add_polyline',
        points: [
          [100, 300],
          [400, 300],
        ],
        color: '#cc4400',
        width_pt: 0.35,
        gap_pt: 4.5,
      },
    ]);
    const added = sheet.strokes.filter((s) => s.color === 0xcc4400);
    assert.equal(added.length, 2);
    const gap = Math.abs(
      (added[0]?.pts[1] as number) - (added[1]?.pts[1] as number),
    );
    assert.ok(Math.abs(gap - 4.5) < 0.02, `gap ${gap}`);
    const old = before.strokes.map(strokeKey).sort();
    const kept = sheet.strokes
      .filter((s) => s.color !== 0xcc4400)
      .map(strokeKey)
      .sort();
    assert.deepEqual(kept, old);
  });

  it('draws an arc at each bend of a double-line pipe', async () => {
    const { sheet } = await done([
      {
        op: 'add_polyline',
        points: [
          [80, 300],
          [200, 300],
          [200, 420],
        ],
        color: '#cc4400',
        width_pt: 0.4,
        gap_pt: 10,
      },
    ]);
    const added = sheet.strokes.filter((s) => s.color === 0xcc4400);
    assert.equal(added.length, 2);
    assert.ok(
      Math.abs(gapAcross(sheet, 0xcc4400, [120, 300], true) - 10) < 0.05,
    );
    assert.ok(
      Math.abs(gapAcross(sheet, 0xcc4400, [200, 360], false) - 10) < 0.05,
    );
    // Both outlines turn on a circle of radius half the gap, centred on the bend.
    let onArc = 0;
    let miter = 0;
    for (const s of added)
      for (let i = 0; i < s.pts.length; i += 2) {
        const x = s.pts[i] as number;
        const y = s.pts[i + 1] as number;
        if (x < 190 || x > 210 || y < 290 || y > 310) continue;
        const dist = Math.hypot(x - 200, y - 300);
        if (Math.abs(dist - 5) < 0.35) onArc++;
        if (Math.abs(dist - 5 * Math.SQRT2) < 0.35) miter++;
      }
    assert.ok(onArc >= 6, `arc samples ${onArc}`);
    assert.equal(miter, 0);
  });

  /** A 90° elbow: centreline radius 40, outlines 10 apart, centre (200, 320). */
  function elbowPdf(): Buffer {
    const cx = 200;
    const cy = 320;
    const arc = (radius: number) => {
      const a0 = -Math.PI / 2;
      const a1 = 0;
      const k = (4 / 3) * Math.tan((a1 - a0) / 4);
      const at = (a: number): [number, number] => [
        cx + radius * Math.cos(a),
        cy + radius * Math.sin(a),
      ];
      const p0 = at(a0);
      const p3 = at(a1);
      const t0: [number, number] = [-Math.sin(a0), Math.cos(a0)];
      const t1: [number, number] = [-Math.sin(a1), Math.cos(a1)];
      return [
        p0[0],
        p0[1],
        p0[0] + t0[0] * k * radius,
        p0[1] + t0[1] * k * radius,
        p3[0] - t1[0] * k * radius,
        p3[1] - t1[1] * k * radius,
        p3[0],
        p3[1],
      ] as [number, number, number, number, number, number, number, number];
    };
    const content = new Content()
      .pen(0x336699, 0.35)
      .line(40, cy - 45, cx, cy - 45)
      .bezier(...arc(45))
      .line(cx + 45, cy, cx + 45, 480)
      .line(40, cy - 35, cx, cy - 35)
      .bezier(...arc(35))
      .line(cx + 35, cy, cx + 35, 480)
      .pen(0x111111, 0.3)
      .line(30, 40, 90, 40)
      .text('KEEP', 30, 55)
      .text('SIDE', 30, 250);
    return buildPdf([{ width: 800, height: 600, content }]);
  }

  function radiiNear(
    sheet: Sheet,
    cx: number,
    cy: number,
  ): { outer: number; inner: number; other: number } {
    let outer = 0;
    let inner = 0;
    let other = 0;
    for (const s of sheet.strokes) {
      if (s.color !== 0x336699) continue;
      for (let i = 0; i < s.pts.length; i += 2) {
        const x = s.pts[i] as number;
        const y = s.pts[i + 1] as number;
        if (x < 202 || x > 250 || y < 272 || y > 318) continue;
        const dist = Math.hypot(x - cx, y - cy);
        if (dist < 20 || dist > 60) continue;
        if (Math.abs(dist - 48) < 0.7 || Math.abs(dist - 45) < 0.7) {
          if (Math.abs(dist - 48) <= Math.abs(dist - 45)) outer++;
          else other++;
        } else if (Math.abs(dist - 32) < 0.7 || Math.abs(dist - 35) < 0.7) {
          if (Math.abs(dist - 32) <= Math.abs(dist - 35)) inner++;
          else other++;
        } else other++;
      }
    }
    return { outer, inner, other };
  }

  it('widens both outlines of an elbow and keeps the arc bends', async () => {
    writeFileSync(join(dir, 'elbow.pdf'), elbowPdf());
    const { sheet } = await done(
      [{ op: 'restyle_run', at: [120, 280], width_pt: 16 }],
      'elbow.pdf',
    );
    assert.ok(
      Math.abs(gapAcross(sheet, 0x336699, [120, 280], true) - 16) < 0.08,
    );
    assert.ok(
      Math.abs(gapAcross(sheet, 0x336699, [240, 400], false) - 16) < 0.08,
      'the leg past the bend stays joined at the new width',
    );
    const seen = radiiNear(sheet, 200, 320);
    assert.ok(seen.outer >= 4, `outer arc ${seen.outer}`);
    assert.ok(seen.inner >= 4, `inner arc ${seen.inner}`);
    assert.equal(seen.other, 0);
    const keep = sheet.labels.find((l) => l.text === 'KEEP');
    assert.ok(keep);
    assert.ok(Math.abs(keep.x0 - 30) < 1);
  });

  it('splits an elbow at a region and leaves the bend outside it', async () => {
    writeFileSync(join(dir, 'elbow-box.pdf'), elbowPdf());
    const { sheet } = await done(
      [
        {
          op: 'restyle_run',
          at: [120, 280],
          width_pt: 16,
          region: [60, 260, 150, 300],
        },
      ],
      'elbow-box.pdf',
    );
    assert.ok(
      Math.abs(gapAcross(sheet, 0x336699, [100, 280], true) - 16) < 0.08,
    );
    assert.ok(
      Math.abs(gapAcross(sheet, 0x336699, [180, 280], true) - 10) < 0.08,
    );
    assert.ok(
      Math.abs(gapAcross(sheet, 0x336699, [240, 400], false) - 10) < 0.08,
    );
    let oldArc = 0;
    for (const s of sheet.strokes) {
      if (s.color !== 0x336699) continue;
      for (let i = 0; i < s.pts.length; i += 2) {
        const x = s.pts[i] as number;
        const y = s.pts[i + 1] as number;
        if (x < 210 || y > 310) continue;
        const dist = Math.hypot(x - 200, y - 320);
        if (Math.abs(dist - 45) < 0.6 || Math.abs(dist - 35) < 0.6) oldArc++;
      }
    }
    assert.ok(oldArc >= 4, `outside bend ${oldArc}`);
    const before = sheetOf('elbow-box.pdf').labels.find(
      (l) => l.text === 'SIDE',
    );
    const side = sheet.labels.find((l) => l.text === 'SIDE');
    assert.ok(before && side);
    assert.ok(Math.abs(side.x0 - before.x0) < 0.05);
    assert.ok(Math.abs(side.y0 - before.y0) < 0.05);
  });

  it('splits an arc on the region edge and leaves the outside radius', async () => {
    writeFileSync(join(dir, 'elbow-cut.pdf'), elbowPdf());
    const { sheet } = await done(
      [
        {
          op: 'restyle_run',
          at: [120, 280],
          width_pt: 16,
          region: [60, 250, 220, 340],
        },
      ],
      'elbow-cut.pdf',
    );
    assert.ok(
      Math.abs(gapAcross(sheet, 0x336699, [100, 280], true) - 16) < 0.08,
    );
    let insideNew = 0;
    let insideOld = 0;
    let outsideNew = 0;
    let outsideOld = 0;
    const near = (dist: number, radius: number) =>
      Math.abs(dist - radius) < 0.55;
    for (const s of sheet.strokes) {
      if (s.color !== 0x336699) continue;
      for (let i = 0; i < s.pts.length; i += 2) {
        const x = s.pts[i] as number;
        const y = s.pts[i + 1] as number;
        const dist = Math.hypot(x - 200, y - 320);
        if (x > 206 && x < 216 && y > 268 && y < 305) {
          if (near(dist, 48) || near(dist, 32)) insideNew++;
          if (near(dist, 45) || near(dist, 35)) insideOld++;
        }
        if (x > 234 && x < 250 && y > 300 && y < 318) {
          if (near(dist, 45) || near(dist, 35)) outsideOld++;
          if (near(dist, 48) || near(dist, 32)) outsideNew++;
        }
      }
    }
    assert.ok(insideNew >= 2, `inside the cut ${insideNew}`);
    assert.equal(insideOld, 0);
    assert.ok(outsideOld >= 2, `outside the cut ${outsideOld}`);
    assert.equal(outsideNew, 0);
    assert.ok(
      Math.abs(gapAcross(sheet, 0x336699, [240, 400], false) - 10) < 0.08,
    );
  });

  it('drops the straight part of a path and keeps the curve that leaves it', async () => {
    writeFileSync(
      join(dir, 'bow.pdf'),
      handMade([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 600] /Contents 4 0 R >>',
        stream(
          '0.1 0.2 0.4 RG\n0.6 w\n40 300 m\n400 300 l\n150 300 m\n170 300 175 300 190 200 c\nS\n',
        ),
      ]),
    );
    const { sheet } = await done(
      [{ op: 'delete_run', from: [40, 300], to: [400, 300] }],
      'bow.pdf',
    );
    let onLine = 0;
    let bowed = 0;
    for (const s of sheet.strokes)
      for (let i = 0; i + 3 < s.pts.length; i += 2) {
        const [ax, ay, bx, by] = s.pts.slice(i, i + 4) as [
          number,
          number,
          number,
          number,
        ];
        const lo = Math.min(ax, bx);
        const hi = Math.max(ax, bx);
        if (
          Math.abs(ay - 300) < 0.5 &&
          Math.abs(by - 300) < 0.5 &&
          hi > 50 &&
          lo < 390 &&
          hi - lo > 1
        )
          onLine++;
        if (Math.abs(ay - 300) > 10 || Math.abs(by - 300) > 10) bowed++;
      }
    assert.equal(onLine, 0);
    assert.ok(bowed > 0);
  });

  /**
   * A long pipe, and a polygon with a notch through it. The notch sits inside
   * the polygon's box, so clipping to that box would change pipe the polygon
   * does not contain.
   */
  const cloud: Array<[number, number]> = [
    [300, 170],
    [500, 170],
    [500, 240],
    [420, 240],
    [420, 185],
    [380, 185],
    [380, 240],
    [300, 240],
  ];

  function longPipe(): Buffer {
    return buildPdf([
      {
        width: 800,
        height: 600,
        content: new Content()
          .pen(0x008000, 0.4)
          .line(40, 200, 760, 200)
          .line(40, 204.5, 760, 204.5),
      },
    ]);
  }

  /** Whether an outline at `y` is drawn across `x`. */
  function drawnAcross(sheet: Sheet, y: number, x: number): boolean {
    for (const s of sheet.strokes) {
      if (s.color !== 0x008000) continue;
      for (let i = 0; i + 3 < s.pts.length; i += 2) {
        const [x0, y0, x1, y1] = s.pts.slice(i, i + 4) as [
          number,
          number,
          number,
          number,
        ];
        if (Math.abs(y0 - y) > 0.05 || Math.abs(y1 - y) > 0.05) continue;
        if (Math.min(x0, x1) <= x && Math.max(x0, x1) >= x) return true;
      }
    }
    return false;
  }

  it('deletes only the part of a long pipe inside a region, and keeps both sides', async () => {
    writeFileSync(join(dir, 'long-box.pdf'), longPipe());
    const { sheet } = await done(
      [
        {
          op: 'delete_run',
          from: [40, 200],
          to: [760, 200],
          color: '#008000',
          region: [300, 170, 500, 240],
        },
      ],
      'long-box.pdf',
    );
    for (const y of [200, 204.5]) {
      assert.equal(drawnAcross(sheet, y, 100), true, `outside left ${y}`);
      assert.equal(drawnAcross(sheet, y, 400), false, `inside ${y}`);
      assert.equal(drawnAcross(sheet, y, 600), true, `outside right ${y}`);
    }
  });

  it('deletes only the part of a pipe inside a notched cloud', async () => {
    writeFileSync(join(dir, 'long-notch.pdf'), longPipe());
    const { sheet } = await done(
      [
        {
          op: 'delete_run',
          from: [40, 200],
          to: [760, 200],
          color: '#008000',
          region: cloud,
        },
      ],
      'long-notch.pdf',
    );
    for (const y of [200, 204.5]) {
      assert.equal(drawnAcross(sheet, y, 100), true, `past the cloud ${y}`);
      assert.equal(drawnAcross(sheet, y, 340), false, `inside left ${y}`);
      assert.equal(drawnAcross(sheet, y, 400), true, `notch ${y}`);
      assert.equal(drawnAcross(sheet, y, 460), false, `inside right ${y}`);
      assert.equal(drawnAcross(sheet, y, 600), true, `past the cloud ${y}`);
    }
  });

  it('deletes a band only where it lies inside a notched cloud', async () => {
    writeFileSync(join(dir, 'long-at.pdf'), longPipe());
    const { sheet } = await done(
      [
        {
          op: 'delete_run',
          at: [340, 202.25],
          region: cloud,
        },
      ],
      'long-at.pdf',
    );
    for (const y of [200, 204.5]) {
      assert.equal(drawnAcross(sheet, y, 100), true, `past the cloud ${y}`);
      assert.equal(drawnAcross(sheet, y, 340), false, `inside left ${y}`);
      assert.equal(drawnAcross(sheet, y, 400), true, `notch ${y}`);
      assert.equal(drawnAcross(sheet, y, 460), false, `inside right ${y}`);
      assert.equal(drawnAcross(sheet, y, 600), true, `past the cloud ${y}`);
    }
  });

  it('restyles only the part of a pipe inside a notched cloud', async () => {
    writeFileSync(join(dir, 'long-restyle.pdf'), longPipe());
    const { sheet } = await done(
      [
        {
          op: 'restyle_run',
          at: [340, 202.25],
          width_pt: 8,
          region: cloud,
        },
      ],
      'long-restyle.pdf',
    );
    const gap = (x: number) => gapAcross(sheet, 0x008000, [x, 202.25], true);
    assert.ok(Math.abs(gap(340) - 8) < 0.05, `inside ${gap(340)}`);
    assert.ok(Math.abs(gap(460) - 8) < 0.05, `other lobe ${gap(460)}`);
    assert.ok(Math.abs(gap(400) - 4.5) < 0.05, `notch ${gap(400)}`);
    assert.ok(Math.abs(gap(100) - 4.5) < 0.05, `outside ${gap(100)}`);
    assert.ok(Math.abs(gap(600) - 4.5) < 0.05, `outside ${gap(600)}`);
  });

  it('deletes the ink of one colour in a region', async () => {
    const { sheet } = await done([
      { op: 'delete_run', region: [280, 400, 320, 540], color: '#0000ff' },
    ]);
    const water = sheet.strokes.filter((s) => s.color === 0x0000ff);
    let left = false;
    let inside = 0;
    for (const s of water)
      for (let i = 0; i + 3 < s.pts.length; i += 2) {
        const [x0, y0, x1, y1] = s.pts.slice(i, i + 4) as [
          number,
          number,
          number,
          number,
        ];
        const mx = (x0 + x1) / 2;
        const my = (y0 + y1) / 2;
        if (mx > 280.2 && mx < 319.8 && my > 400.2 && my < 539.8) inside++;
        if (
          Math.abs(y0 - 420) < 0.05 &&
          Math.abs(y1 - 420) < 0.05 &&
          Math.min(x0, x1) <= 150 &&
          Math.max(x0, x1) >= 150
        )
          left = true;
      }
    assert.equal(inside, 0);
    assert.equal(left, true);
  });

  it('says when no band runs through a point', async () => {
    const r = await edit([{ op: 'restyle_run', at: [50, 550], width_pt: 7 }]);
    assert.equal(r.doc.code, 'no_target');
  });
});

describe('edit: reroute', () => {
  const height = 400;
  const ink = 0x0088cc;
  const bend: [number, number] = [190, 203];

  /** Sheet y to the user space of a page `height` points tall. */
  const pdf = (x: number, y: number): string => `${x} ${height - y}`;

  /**
   * A double-line pipe, a round fixture drawn in that same path, and a
   * rectangular frame whose long edges sit within 8 pt of the outlines.
   */
  function crossedSheet(): Buffer {
    const cx = 260;
    const cy = 203;
    const r = 9;
    const k = 0.5522847498 * r;
    const content = new Content().pen(ink, 0.4);
    content.ops.push({
      kind: 'raw',
      text: [
        `${pdf(40, 200)} m ${pdf(520, 200)} l`,
        `${pdf(40, 206)} m ${pdf(520, 206)} l`,
        `${pdf(cx + r, cy)} m ${pdf(cx + r, cy + k)} ${pdf(cx + k, cy + r)} ${pdf(cx, cy + r)} c`,
        `${pdf(cx, cy + r)} m ${pdf(cx - k, cy + r)} ${pdf(cx - r, cy + k)} ${pdf(cx - r, cy)} c`,
        `${pdf(cx - r, cy)} m ${pdf(cx - r, cy - k)} ${pdf(cx - k, cy - r)} ${pdf(cx, cy - r)} c`,
        `${pdf(cx, cy - r)} m ${pdf(cx + k, cy - r)} ${pdf(cx + r, cy - k)} ${pdf(cx + r, cy)} c`,
        'S',
      ].join('\n'),
    });
    content.polyline(
      [
        [230, 196],
        [290, 196],
        [290, 210],
        [230, 210],
      ],
      's',
    );
    content.pen(0x444444, 0.5).line(30, 40, 90, 40);
    return buildPdf([{ width: 640, height, content }]);
  }

  function covers(sheet: Sheet, y: number, x: number, color = ink): boolean {
    for (const s of sheet.strokes) {
      if (s.color !== color) continue;
      for (let i = 0; i + 3 < s.pts.length; i += 2) {
        const [x0, y0, x1, y1] = s.pts.slice(i, i + 4) as [
          number,
          number,
          number,
          number,
        ];
        if (Math.abs(y0 - y) > 0.15 || Math.abs(y1 - y) > 0.15) continue;
        if (Math.min(x0, x1) <= x && Math.max(x0, x1) >= x) return true;
      }
    }
    return false;
  }

  /** Bits of the round fixture, one per quarter, so a deleted chord fails it. */
  function fixtureQuarters(sheet: Sheet): number {
    let mask = 0;
    for (const s of sheet.strokes) {
      if (s.color !== ink) continue;
      for (let i = 0; i < s.pts.length; i += 2) {
        const x = s.pts[i] as number;
        const y = s.pts[i + 1] as number;
        const dist = Math.hypot(x - 260, y - 203);
        if (dist < 6 || dist > 12) continue;
        if (x >= 260 && y <= 203) mask |= 1;
        if (x < 260 && y <= 203) mask |= 2;
        if (x < 260 && y > 203) mask |= 4;
        if (x >= 260 && y > 203) mask |= 8;
      }
    }
    return mask;
  }

  const around = [
    [40, 203],
    [190, 203],
    [190, 280],
    [360, 280],
    [360, 203],
    [520, 203],
  ];
  const region = [160, 150, 390, 320];

  it('deletes both outlines where a new bent pipe crosses them and keeps the fixture', async () => {
    writeFileSync(join(dir, 'cross.pdf'), crossedSheet());
    const { sheet } = await done(
      [
        { op: 'add_polyline', points: around, like: [80, 203] },
        {
          op: 'delete_run',
          from: [190, 200],
          to: [360, 200],
          color: '#0088cc',
          region,
        },
      ],
      'cross.pdf',
    );
    for (const y of [200, 206]) {
      assert.equal(covers(sheet, y, 80), true, `outside left ${y}`);
      assert.equal(covers(sheet, y, 210), false, `removed ${y}`);
      assert.equal(covers(sheet, y, 480), true, `outside right ${y}`);
    }
    assert.equal(covers(sheet, 196, 260), true, 'frame');
    assert.equal(covers(sheet, 210, 260), true, 'frame');
    assert.equal(fixtureQuarters(sheet), 15);
    assert.equal(
      sheet.strokes.some((s) => s.color === 0x444444),
      true,
    );
    assert.ok(Math.abs(gapAcross(sheet, ink, [270, 280], true) - 6) < 0.08);
    let onArc = 0;
    for (const s of sheet.strokes) {
      if (s.color !== ink) continue;
      for (let i = 0; i < s.pts.length; i += 2) {
        const x = s.pts[i] as number;
        const y = s.pts[i + 1] as number;
        if (Math.abs(x - bend[0]) > 8 || Math.abs(y - bend[1]) > 8) continue;
        if (Math.abs(Math.hypot(x - bend[0], y - bend[1]) - 3) < 0.4) onArc++;
      }
    }
    assert.ok(onArc >= 4, `arc samples ${onArc}`);
  });

  it('replaces a run in one operation and reports what the region lost and gained', async () => {
    writeFileSync(join(dir, 'reroute.pdf'), crossedSheet());
    const { doc, sheet } = await done(
      [
        {
          op: 'reroute',
          from: [190, 203],
          to: [360, 203],
          points: around.slice(1, 5),
          like: [80, 203],
          color: '#0088cc',
          region,
        },
      ],
      'reroute.pdf',
      ['--check'],
    );
    for (const y of [200, 206]) {
      assert.equal(covers(sheet, y, 80), true, `left outside ${y}`);
      assert.equal(covers(sheet, y, 210), false, `removed ${y}`);
      assert.equal(covers(sheet, y, 480), true, `right outside ${y}`);
    }
    assert.equal(covers(sheet, 196, 260), true);
    assert.equal(covers(sheet, 210, 260), true);
    assert.equal(fixtureQuarters(sheet), 15);
    assert.ok(Math.abs(gapAcross(sheet, ink, [270, 280], true) - 6) < 0.08);
    const check = doc.check as {
      regions: unknown;
      outside: { summary: string; added?: unknown; deleted?: unknown };
    };
    const scope = rows(check.regions)[0];
    assert.ok(scope, JSON.stringify(check.regions));
    assert.equal(scope.kind, 'region');
    assert.equal(scope.where, '160,150,390,320');
    const deleted = rows(scope.deleted);
    const added = rows(scope.added);
    assert.equal(deleted.length, 2, JSON.stringify(deleted));
    assert.equal(added.length, 6, JSON.stringify(added));
    const ends = (line: Record<string, unknown>): Array<[number, number]> =>
      [String(line.from), String(line.to)].map((p) => {
        const [x, y] = p.split(',').map(Number);
        return [x as number, y as number];
      });
    const span = (line: Record<string, unknown>): string => {
      const pair = ends(line)
        .slice()
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      return pair.map(([x, y]) => `${x},${y}`).join(' ');
    };
    assert.deepEqual(
      deleted.map(span).sort(),
      ['191.5,200 359.5,200', '191.5,206 359.5,206'],
      JSON.stringify(deleted),
    );
    for (const line of deleted) {
      assert.equal(line.color, '#0088cc');
      assert.equal(line.dash, 'solid');
      assert.equal(line.width_pt, 0.4);
      assert.equal(line.points, 2);
    }
    assert.deepEqual(
      added.map(span).sort(),
      [
        '187,203 187,280',
        '190,277 360,277',
        '190,283 360,283',
        '193,203 193,280',
        '357,203 357,280',
        '363,203 363,280',
      ].sort(),
      JSON.stringify(added),
    );
    for (const line of added) {
      assert.equal(line.color, '#0088cc');
      assert.equal(line.dash, 'solid');
      assert.equal(line.width_pt, 0.4);
      assert.equal(line.points, 2);
    }
    assert.equal(check.outside.summary, 'none', JSON.stringify(check.outside));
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

/** One row, or the only object TOON may return for a single-row table. */
function rows(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
  if (value && typeof value === 'object')
    return [value as Record<string, unknown>];
  return [];
}

describe('edit: check and copied runs', () => {
  const region = [80, 170, 250, 230];
  const cloud = [400, 380, 560, 480];

  function pipeSheet(): Buffer {
    return buildPdf([
      {
        width: 800,
        height: 600,
        content: new Content()
          .pen(0x336699, 0.8)
          .dash([9, 4])
          .line(40, 100, 400, 100)
          .line(40, 106.5, 400, 106.5)
          .pen(0xaa3311, 0.35)
          .dash([5, 2])
          .line(40, 300, 400, 300),
      },
    ]);
  }

  it('reports labels, pipe gaps and lines per region or cloud, and what changed outside', async () => {
    const at = await labelAt('plan.pdf', 'D160');
    const keep = await labelAt('plan.pdf', 'KEEP');
    const { doc, out } = await done(
      [
        { op: 'set_text', at, value: 'D250' },
        { op: 'set_text', at: keep, value: 'GONE' },
        { op: 'restyle_run', at: [150, 202], width_pt: 8, region },
        {
          op: 'add_polyline',
          points: [
            [12, 30],
            [40, 30],
          ],
          color: '#cc0000',
          width_pt: 0.4,
        },
        { op: 'add_cloud', region: cloud, color: '#ff0000' },
      ],
      'plan.pdf',
      ['--check', '--save', 'edit-check.json'],
    );
    const check = doc.check as {
      regions: unknown;
      outside: {
        summary: string;
        labels?: unknown;
        added?: unknown;
        deleted?: unknown;
      };
    };
    assert.equal(doc.check !== undefined, true, out);
    const scopes = rows(check.regions);
    const marked = scopes.find((s) => s.kind === 'region');
    const drawn = scopes.find((s) => s.kind === 'cloud');
    assert.ok(marked, JSON.stringify(scopes));
    assert.equal(marked.where, '80,170,250,230');
    assert.ok(
      rows(marked.labels).some((l) => l.old === 'D160' && l.new === 'D250'),
    );
    const width = rows(marked.widths)[0];
    assert.ok(width, JSON.stringify(marked));
    assert.ok(Math.abs(Number(width.old_gap) - 4.5) < 0.05, `${width.old_gap}`);
    assert.ok(Math.abs(Number(width.new_gap) - 8) < 0.15, `${width.new_gap}`);
    assert.ok(rows(marked.added).some((l) => l.color === '#008000'));
    assert.ok(rows(marked.deleted).some((l) => l.color === '#008000'));
    assert.ok(drawn, JSON.stringify(scopes));
    assert.ok(rows(drawn.added).some((l) => l.color === '#ff0000'));
    assert.equal(
      rows(check.outside.added).some((l) => l.color === '#ff0000'),
      false,
    );
    assert.equal(
      rows(check.outside.added).some((l) => l.color === '#008000'),
      false,
    );
    assert.equal(
      rows(check.outside.deleted).some((l) => l.color === '#008000'),
      false,
    );
    assert.ok(
      rows(check.outside.labels).some(
        (l) => l.old === 'KEEP' && l.new === 'GONE',
      ),
    );
    assert.ok(rows(check.outside.added).some((l) => l.color === '#cc0000'));
    assert.notEqual(check.outside.summary, 'none');
    const saved = JSON.parse(
      readFileSync(join(dir, 'edit-check.json'), 'utf8'),
    ) as { check: typeof check };
    const savedRegion = (saved.check.regions as Array<{ labels: unknown }>)[0];
    assert.ok(
      rows(savedRegion?.labels).some(
        (l) => l.old === 'D160' && l.new === 'D250',
      ),
    );
    assert.equal(
      (saved.check.outside.added as Array<{ color: string }>).some(
        (l) => l.color === '#cc0000',
      ),
      true,
    );
  });

  it('copies the colour, width, dash and outline gap of the run at like', async () => {
    writeFileSync(join(dir, 'styled.pdf'), pipeSheet());
    const { sheet } = await done(
      [
        {
          op: 'add_polyline',
          points: [
            [50, 220],
            [250, 220],
            [250, 360],
          ],
          like: [200, 103.25],
        },
        {
          op: 'add_polyline',
          points: [
            [50, 400],
            [250, 400],
          ],
          like: [80, 300],
        },
      ],
      'styled.pdf',
    );
    const pair = sheet.strokes.filter(
      (s) => s.color === 0x336699 && (s.pts[1] as number) > 150,
    );
    assert.equal(pair.length, 2);
    for (const s of pair) {
      assert.ok(Math.abs(s.width - 0.8) < 0.02, `width ${s.width}`);
      assert.equal(s.dash, '9-4');
    }
    const gap = gapAcross(sheet, 0x336699, [150, 220], true);
    assert.ok(Math.abs(gap - 6.5) < 0.05, `gap ${gap}`);
    assert.ok(
      sheet.strokes.some(
        (s) =>
          s.color === 0x336699 && Math.abs((s.pts[1] as number) - 100) < 0.05,
      ),
    );
    const single = sheet.strokes.filter((s) => s.color === 0xaa3311);
    assert.equal(single.length, 2);
    const added = single.find((s) => (s.pts[1] as number) > 350);
    assert.ok(added);
    assert.ok(Math.abs(added.width - 0.35) < 0.02);
    assert.equal(added.dash, '5-2');
  });

  it('lets an explicit colour replace the copied one and keeps the run’s width, dash and gap', async () => {
    writeFileSync(join(dir, 'styled-over.pdf'), pipeSheet());
    const { sheet } = await done(
      [
        {
          op: 'add_polyline',
          points: [
            [50, 220],
            [280, 220],
          ],
          like: [200, 103.25],
          color: '#010101',
        },
      ],
      'styled-over.pdf',
    );
    const added = sheet.strokes.filter((s) => s.color === 0x010101);
    assert.equal(added.length, 2);
    for (const s of added) {
      assert.ok(Math.abs(s.width - 0.8) < 0.02);
      assert.equal(s.dash, '9-4');
    }
    assert.ok(
      Math.abs(gapAcross(sheet, 0x010101, [150, 220], true) - 6.5) < 0.05,
    );
    assert.equal(sheet.strokes.filter((s) => s.color === 0x336699).length, 2);
  });

  it('refuses like when no run passes through that point', async () => {
    writeFileSync(join(dir, 'styled-miss.pdf'), pipeSheet());
    const r = await edit(
      [
        {
          op: 'add_polyline',
          points: [
            [10, 10],
            [20, 10],
          ],
          like: [10, 10],
        },
      ],
      'styled-miss.pdf',
    );
    assert.equal(r.doc.code, 'no_target');
    assert.equal(existsSync(join(dir, r.out)), false);
  });

  it('names --check, like and the saved check in help', async () => {
    const help = body((await run('edit', '--help')).stdout);
    const flags = JSON.stringify(help.flags);
    assert.match(flags, /--check/);
    assert.match(flags, /like/);
    assert.match(flags, /add_text/);
    assert.match(flags, /add_arrow/);
    assert.match(JSON.stringify(help.saved_json), /old_gap/);
    assert.match(JSON.stringify(help.saved_json), /outside/);
    assert.match(JSON.stringify(help.saved_json), /length_pt/);
  });
});

describe('edit: arrows', () => {
  /** A filled head, an open head, a line, a two-line pipe, and a fill-only head. */
  function arrowSheet(rotate: 0 | 90 = 0): Buffer {
    return buildPdf(
      [
        {
          width: 500,
          height: 500,
          content: new Content()
            .pen(0xcc0000, 0.7)
            .polyline(
              [
                [30, 100],
                [18, 96],
                [18, 104],
              ],
              'b',
            )
            .pen(0x222222, 0.5)
            .line(50, 400, 62, 396)
            .line(50, 400, 62, 404)
            .pen(0x336699, 0.4)
            .line(40, 200, 320, 200)
            .pen(0x228822, 0.6)
            .line(40, 300, 320, 300)
            .line(40, 306, 320, 306)
            .pen(0x884400, 0.5)
            .polyline(
              [
                [40, 40],
                [28, 34],
                [28, 46],
              ],
              'f',
            ),
        },
      ],
      { rotate },
    );
  }

  /** The drawn head of `color` whose tip is nearest `at`. */
  function headNear(
    sheet: Sheet,
    color: number,
    at: [number, number],
  ): { tip: [number, number]; back: [number, number]; width: number } | null {
    const near = (p: [number, number]) =>
      Math.hypot(p[0] - at[0], p[1] - at[1]);
    const wings: Array<[number, number]> = [];
    let best: {
      d: number;
      tip: [number, number];
      back: [number, number];
      width: number;
    } | null = null;
    for (const s of sheet.strokes) {
      if (s.color !== color) continue;
      const pts: Array<[number, number]> = [];
      for (let i = 0; i + 1 < s.pts.length; i += 2) {
        const p: [number, number] = [
          s.pts[i] as number,
          s.pts[i + 1] as number,
        ];
        if (pts.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.2))
          continue;
        pts.push(p);
      }
      if (pts.length === 2) {
        const [a, b] = pts as [[number, number], [number, number]];
        const tip = near(a) <= near(b) ? a : b;
        const end = tip === a ? b : a;
        if (near(tip) <= 0.8) wings.push(end);
        continue;
      }
      if (pts.length !== 3) continue;
      let tip = pts[0] as [number, number];
      for (const p of pts) if (near(p) < near(tip)) tip = p;
      if (near(tip) > 0.8) continue;
      const rest = pts.filter((p) => p !== tip);
      const back: [number, number] = [
        ((rest[0] as [number, number])[0] + (rest[1] as [number, number])[0]) /
          2,
        ((rest[0] as [number, number])[1] + (rest[1] as [number, number])[1]) /
          2,
      ];
      const width = Math.hypot(
        (rest[0] as [number, number])[0] - (rest[1] as [number, number])[0],
        (rest[0] as [number, number])[1] - (rest[1] as [number, number])[1],
      );
      const d = near(tip);
      if (!best || d < best.d) best = { d, tip, back, width };
    }
    if (best) return best;
    const wingA = wings[0];
    const wingB = wings[1];
    if (!wingA || !wingB) return null;
    const back: [number, number] = [
      (wingA[0] + wingB[0]) / 2,
      (wingA[1] + wingB[1]) / 2,
    ];
    return {
      tip: [at[0], at[1]],
      back,
      width: Math.hypot(wingA[0] - wingB[0], wingA[1] - wingB[1]),
    };
  }

  before(() => {
    writeFileSync(join(dir, 'arrows.pdf'), arrowSheet());
    writeFileSync(join(dir, 'arrows-turned.pdf'), arrowSheet(90));
  });

  it('copies a head to a point, keeping its direction, size and fill', async () => {
    const { sheet, doc } = await done(
      [{ op: 'add_arrow', at: [90, 50], like: [24, 100] }],
      'arrows.pdf',
      ['--check'],
    );
    const copy = headNear(sheet, 0xcc0000, [90, 50]);
    assert.ok(copy, 'no copied head');
    assert.ok(Math.abs(copy.back[0] - 78) < 0.3, `back ${copy.back}`);
    assert.ok(Math.abs(copy.back[1] - 50) < 0.3, `back ${copy.back}`);
    assert.ok(Math.abs(copy.width - 8) < 0.3, `width ${copy.width}`);
    const drawn = sheet.strokes.find(
      (s) =>
        s.color === 0xcc0000 &&
        Math.hypot((s.pts[0] as number) - 90, (s.pts[1] as number) - 50) < 0.3,
    );
    assert.ok(drawn);
    assert.ok(Math.abs(drawn.width - 0.7) < 0.05, `stroke ${drawn.width}`);
    assert.ok(
      sheet.fills.some(
        (f) =>
          f.color === 0xcc0000 &&
          f.x0 < 90 &&
          f.x1 > 78 &&
          f.y0 < 54 &&
          f.y1 > 46,
      ),
    );
    assert.ok(headNear(sheet, 0xcc0000, [30, 100]), 'source head removed');
    const check = doc.check as {
      outside: { summary: string; arrows?: unknown; added?: unknown };
    };
    const arrows = rows(check.outside.arrows);
    assert.equal(arrows.length, 1, JSON.stringify(check.outside));
    assert.equal(arrows[0]?.color, '#cc0000');
    assert.equal(arrows[0]?.filled, true);
    assert.equal(arrows[0]?.to, '90,50');
    assert.equal(arrows[0]?.from, '78,50');
    assert.ok(Math.abs(Number(arrows[0]?.length_pt) - 12) < 0.15);
    assert.ok(Math.abs(Number(arrows[0]?.width_pt) - 8) < 0.15);
    assert.match(String(check.outside.summary), /1 arrow added/);
    assert.equal(
      rows(check.outside.added).some((l) => l.color === '#cc0000'),
      false,
    );
    assert.match(
      String(doc.changes && JSON.stringify(doc.changes)),
      /add_arrow/,
    );
  });

  it('points a copied head along a run, the same way as the source', async () => {
    const right = await done(
      [{ op: 'add_arrow', along: [180, 200], like: [24, 100] }],
      'arrows.pdf',
    );
    const east = headNear(right.sheet, 0xcc0000, [180, 200]);
    assert.ok(east, 'no head on the line');
    assert.ok(east.back[0] < 180, `should point right, back ${east.back}`);
    assert.ok(Math.abs(east.back[1] - 200) < 0.3);
    assert.ok(Math.abs(east.width - 8) < 0.3);
    const between = await done(
      [{ op: 'add_arrow', along: [180, 303], like: [22, 98] }],
      'arrows.pdf',
    );
    const onPipe = headNear(between.sheet, 0xcc0000, [180, 303]);
    assert.ok(onPipe, 'no head on the pipe centre');
    assert.ok(Math.abs(onPipe.tip[1] - 303) < 0.3, `tip ${onPipe.tip}`);
    assert.ok(onPipe.back[0] < onPipe.tip[0]);
    const left = await done(
      [{ op: 'add_arrow', along: [180, 200.4], like: [54, 400] }],
      'arrows.pdf',
    );
    const west = headNear(left.sheet, 0x222222, [180, 200]);
    assert.ok(west, 'no open head');
    assert.ok(west.back[0] > 180, `should point left, back ${west.back}`);
    assert.ok(Math.abs(west.width - 8) < 0.4, `width ${west.width}`);
    assert.equal(
      left.sheet.fills.some((f) => f.color === 0x222222),
      false,
    );
  });

  it('copies a head that is only filled', async () => {
    const { sheet } = await done(
      [{ op: 'add_arrow', at: [120, 70], like: [34, 40] }],
      'arrows.pdf',
    );
    const copy = headNear(sheet, 0x884400, [120, 70]);
    assert.ok(copy, 'filled head was not copied');
    assert.ok(Math.abs(copy.back[0] - 108) < 0.4, `back ${copy.back}`);
    assert.ok(Math.abs(copy.width - 12) < 0.4, `width ${copy.width}`);
    assert.ok(
      sheet.fills.some((f) => f.color === 0x884400 && f.x1 > 110 && f.x0 < 120),
    );
  });

  it('copies a head on a turned page in sheet points', async () => {
    const { sheet } = await done(
      [{ op: 'add_arrow', at: [90, 50], like: [24, 100] }],
      'arrows-turned.pdf',
    );
    const copy = headNear(sheet, 0xcc0000, [90, 50]);
    assert.ok(copy, 'turned page lost the head');
    assert.ok(Math.abs(copy.back[0] - 78) < 0.4, `back ${copy.back}`);
    assert.ok(Math.abs(copy.back[1] - 50) < 0.4);
  });

  it('names the one added head, and nothing else, on a sheet of 50,000 strokes', async () => {
    // Short strokes in the ink of the heads, then open heads, heads of three
    // strokes and heads of one path, all in rows with a clear strip below.
    const content = new Content().pen(0x222222, 0.5);
    for (let i = 0; i < 49_000; i++) {
      const x = 20 + (i % 350) * 5.5;
      const y = 20 + Math.floor(i / 350) * 7;
      const lean = (i * 7) % 5;
      content.line(x, y, x + lean, y + 5 - lean / 2);
    }
    for (let i = 0; i < 180; i++) {
      const x = 40 + i * 10.5;
      content.line(x, 1100, x - 8, 1097).line(x, 1100, x - 8, 1103);
      content
        .line(x, 1120, x - 8, 1117)
        .line(x, 1120, x - 8, 1123)
        .line(x - 8, 1117, x - 8, 1123);
      content.polyline(
        [
          [x, 1140],
          [x - 8, 1137],
          [x - 8, 1143],
        ],
        's',
      );
    }
    writeFileSync(
      join(dir, 'arrows-large.pdf'),
      buildPdf([{ width: 2000, height: 1300, content }], { compress: true }),
    );
    const { doc } = await done(
      [{ op: 'add_arrow', at: [900, 1220], like: [455, 1099] }],
      'arrows-large.pdf',
      ['--check'],
    );
    const { outside, regions } = doc.check as {
      outside: Record<string, unknown>;
      regions?: unknown;
    };
    const arrows = rows(outside.arrows);
    assert.equal(arrows.length, 1, JSON.stringify(outside));
    assert.equal(arrows[0]?.color, '#222222');
    assert.equal(arrows[0]?.filled, false);
    assert.equal(arrows[0]?.to, '900,1220');
    assert.equal(arrows[0]?.from, '892,1220');
    assert.ok(Math.abs(Number(arrows[0]?.length_pt) - 8) < 0.15);
    assert.ok(Math.abs(Number(arrows[0]?.width_pt) - 6) < 0.15);
    assert.equal(outside.summary, '1 arrow added');
    for (const key of ['labels', 'widths', 'added', 'deleted'])
      assert.equal(rows(outside[key]).length, 0, key);
    assert.equal(rows(regions).length, 0);
  });

  it('refuses a point that is not an arrow, and a point that is not on a run', async () => {
    const miss = await edit(
      [{ op: 'add_arrow', at: [90, 50], like: [10, 10] }],
      'arrows.pdf',
    );
    assert.equal(miss.doc.code, 'no_target');
    assert.equal(existsSync(join(dir, miss.out)), false);
    const off = await edit(
      [{ op: 'add_arrow', along: [10, 10], like: [24, 100] }],
      'arrows.pdf',
    );
    assert.equal(off.doc.code, 'no_target');
    assert.equal(existsSync(join(dir, off.out)), false);
  });
});

/** Every colour operator a page's content writes, with its operands as written. */
function colourOps(file: string): Set<string> {
  const doc = PdfDocument.open(readFileSync(join(dir, file)));
  const text = Buffer.from(doc.pageContent(doc.pages()[0] as Page)).toString(
    'latin1',
  );
  return new Set(
    [
      ...text.matchAll(
        /(?:^|[\s\]])((?:-?[\d.]+\s+){0,3}-?[\d.]+)\s+(RG|rg|G|g|K|k)(?=\s|$)/g,
      ),
    ].map((m) => `${(m[1] as string).trim().split(/\s+/).join(' ')} ${m[2]}`),
  );
}

describe('edit: colours as the drawing writes them', () => {
  /** A sewer, its flow arrow and its label in a colour off the 8-bit steps, and a CMYK line. */
  function offStepSheet(): Buffer {
    return buildPdf([
      {
        width: 500,
        height: 500,
        content: new Content()
          .colorOps('0 0.58 0.24 RG 0 0.58 0.24 rg', 2.5)
          .line(40, 200, 320, 200)
          .polyline(
            [
              [30, 100],
              [18, 96],
              [18, 104],
            ],
            'b',
          )
          .text('S1', 40, 190)
          .colorOps('0.1 0 0.7 0.05 K', 0.6)
          .line(40, 300, 320, 300),
      },
    ]);
  }

  it('writes a copied run, arrow and label with the source operands, not through 8 bits', async () => {
    writeFileSync(join(dir, 'off-step.pdf'), offStepSheet());
    const label = await labelAt('off-step.pdf', 'S1');
    const { sheet, out } = await done(
      [
        {
          op: 'add_polyline',
          points: [
            [40, 400],
            [320, 400],
          ],
          like: [100, 200],
        },
        {
          op: 'add_polyline',
          points: [
            [40, 450],
            [320, 450],
          ],
          like: [100, 300],
        },
        { op: 'add_arrow', at: [90, 50], like: [24, 100] },
        { op: 'add_text', at: [200, 60], value: 'S2', like: label },
      ],
      'off-step.pdf',
    );
    // 0.24 through 8 bits is 61/255, written 0.239.
    const before = colourOps('off-step.pdf');
    const after = colourOps(out);
    assert.ok(before.has('0 0.58 0.24 RG'), [...before].join('; '));
    for (const op of after)
      assert.ok(before.has(op), `new colour operator ${op}`);
    const green = sheet.strokes.filter(
      (s) => s.color === 0x00943d && (s.pts[1] as number) === 400,
    );
    assert.equal(green.length, 1);
    assert.ok(
      sheet.strokes.some(
        (s) => s.color !== 0x00943d && (s.pts[1] as number) === 450,
      ),
    );
    assert.ok(sheet.labels.some((l) => l.text === 'S2'));
  });

  it('writes a colour the drawing does not use through its 8-bit value', async () => {
    writeFileSync(join(dir, 'off-step-2.pdf'), offStepSheet());
    const { out } = await done(
      [{ op: 'add_cloud', region: [100, 380, 200, 480], color: '#ff0000' }],
      'off-step-2.pdf',
    );
    assert.ok(colourOps(out).has('1 0 0 RG'));
  });
});

describe('edit: removing a label and markup', () => {
  /** A sewer with its size, a red revision cloud with a note and a comment, red ink outside it, and a blue cloud. */
  function revisedSheet(): Buffer {
    const c = new Content()
      .pen(0x008000, 1.4)
      .line(40, 200, 460, 200)
      .pen(0, 0.25)
      .text('DN110', 100, 190)
      .pen(0xe61a1a, 0.7);
    // The cloud: bumps around 80..220 x 150..240.
    for (let x = 80; x < 220; x += 20)
      c.bezier(x, 150, x + 5, 140, x + 15, 140, x + 20, 150).bezier(
        x,
        240,
        x + 5,
        250,
        x + 15,
        250,
        x + 20,
        240,
      );
    c.line(80, 150, 80, 240)
      .line(220, 150, 220, 240)
      .text('Revise', 150, 170)
      // Red ink and a red note outside the cloud stay.
      .line(300, 400, 460, 400)
      .text('KEEP', 300, 390)
      .pen(0x0059e6, 0.7)
      .square(380, 120, 40);
    return buildPdf([
      {
        width: 500,
        height: 500,
        content: c,
        comments: [
          {
            text: 'enlarge',
            x0: 160,
            y0: 210,
            x1: 210,
            y1: 230,
            author: 'Reviewer',
            color: 0xe61a1a,
          },
          {
            text: 'other',
            x0: 360,
            y0: 440,
            x1: 420,
            y1: 460,
            author: 'Reviewer',
            color: 0xe61a1a,
          },
        ],
      },
    ]);
  }

  it('removes a label with an empty value and a cloud, its note and comment by colour', async () => {
    writeFileSync(join(dir, 'revised.pdf'), revisedSheet());
    const size = await labelAt('revised.pdf', 'DN110');
    const { sheet, doc } = await done(
      [
        { op: 'set_text', at: size, text: 'DN110', value: '' },
        { op: 'delete_markup', color: '#e61a1a', region: [70, 130, 230, 260] },
      ],
      'revised.pdf',
    );
    assert.deepEqual(sheet.labels.map((l) => l.text).sort(), ['KEEP', 'other']);
    const red = sheet.strokes.filter((s) => s.color === 0xe61a1a);
    assert.equal(red.length, 1, 'only the red line outside the cloud is left');
    assert.ok(red.every((s) => (s.pts[1] as number) === 400));
    assert.equal(sheet.strokes.filter((s) => s.color === 0x0059e6).length, 1);
    assert.equal(sheet.strokes.filter((s) => s.color === 0x008000).length, 1);
    const changes = rowsOf(doc, 'changes');
    assert.match(String(changes[0]?.did), /"DN110" removed/);
    assert.match(
      String(changes[1]?.did),
      /#e61a1a markup in the region: \d+ pieces of ink, 1 label, 1 comment/,
    );
  });

  it('highlights a label at the length a rewrite gives it, under the letters', async () => {
    writeFileSync(join(dir, 'revised-3.pdf'), revisedSheet());
    const size = await labelAt('revised-3.pdf', 'DN110');
    const { sheet, doc, out } = await done(
      [
        { op: 'highlight_text', at: size, text: 'DN1600' },
        { op: 'set_text', at: size, text: 'DN110', value: 'DN1600' },
      ],
      'revised-3.pdf',
    );
    const label = sheet.labels.find((l) => l.text === 'DN1600');
    assert.ok(label);
    const pdf = PdfDocument.open(readFileSync(join(dir, out)));
    const page = pdf.pages()[0] as Page;
    const marks = pdf
      .array(page.dict.get('Annots'))
      .map((e) => pdf.dict(e))
      .filter(
        (a) =>
          String((a?.get('Subtype') as { name?: string })?.name) ===
          'Highlight',
      );
    assert.equal(marks.length, 1);
    const [x0, y0, x1, y1] = pdf.numbers(marks[0]?.get('Rect'));
    // The sheet is 500 pt high and not turned: y runs up in the file.
    assert.ok((x0 as number) <= label.x0 && (x1 as number) >= label.x1);
    assert.ok(
      500 - (y1 as number) <= label.y0 && 500 - (y0 as number) >= label.y1,
    );
    assert.ok(pdf.numbers(marks[0]?.get('QuadPoints')).length === 8);
    assert.ok(marks[0]?.get('AP'), 'the highlight carries its own look');
    assert.match(
      String(rowsOf(doc, 'changes')[0]?.did),
      /highlighted "DN1600" at \d+,\d+ in #fff066/,
    );
    const none = await edit(
      [{ op: 'highlight_text', at: [10, 10] }],
      'revised-3.pdf',
    );
    assert.equal(none.doc.code, 'no_target');
  });

  it('refuses markup with no colour or region, and a colour with nothing in the region', async () => {
    writeFileSync(join(dir, 'revised-2.pdf'), revisedSheet());
    const missing = await edit(
      [{ op: 'delete_markup', color: '#e61a1a' }],
      'revised-2.pdf',
    );
    assert.equal(missing.ran.code, 1);
    assert.equal(missing.doc.code, 'invalid_ops');
    assert.equal(missing.doc.field, 'ops[0]');
    const none = await edit(
      [{ op: 'delete_markup', color: '#0059e6', region: [70, 130, 230, 260] }],
      'revised-2.pdf',
    );
    assert.equal(none.ran.code, 1);
    assert.equal(none.doc.code, 'no_target');
    assert.match(
      String(none.doc.message),
      /nothing in #0059e6 lies in the region/,
    );
    assert.equal(existsSync(join(dir, none.out)), false);
  });
});

describe('revision-bound stroke-font changes', () => {
  function drawing(cross = false, same = false) {
    const c = new Content();
    c.layer('LABELS').pen(0, 0.5);
    for (const x of [50, 100]) {
      c.line(x - 4, 47, x - 4, 53).line(x - 4, 47, x, 47);
      c.line(x + 2, 47, x + 2, 53);
      if (x === 100 && !same) c.line(x + 2, 53, x + 4, 53);
    }
    if (cross) c.line(10, 50, 90, 50);
    c.end();
    return buildPdf([
      {
        width: 150,
        height: 100,
        content: c,
        comments: [50, 100].map((x, i) => ({
          text: i ? 'L2' : 'L1',
          x0: x - 6,
          y0: 45,
          x1: x + 6,
          y1: 55,
        })),
      },
    ]);
  }
  const op = {
    op: 'set_text',
    at: [50, 50],
    text: 'L1',
    value: 'L2',
    like: [100, 50],
  };
  async function prepare(cross = false, same = false) {
    writeFileSync(join(dir, 'glyphs.pdf'), drawing(cross, same));
    const info = body((await run('info', 'glyphs.pdf', '--full')).stdout);
    return { source_sha256: info.source_sha256, page: 1, ops: [op] };
  }
  it('copies the visible ink and matching comment at just the selected occurrence', async () => {
    const spec = await prepare();
    assert.match(String(spec.source_sha256), /^[a-f0-9]{64}$/);
    const { sheet } = await done(spec, 'glyphs.pdf', ['--check']);
    assert.deepEqual(
      sheet.labels.map((l) => l.text),
      ['L2', 'L2'],
    );
    assert.equal(sheet.strokes.length, 8);
    assert.ok(
      sheet.strokes.some((s) => Array.from(s.pts).join(',') === '52,53,54,53'),
    );
  });
  it('previews verified bytes without a PDF and writes only the exact reviewed result', async () => {
    const spec = await prepare();
    const pre = await edit(spec, 'glyphs.pdf', [
      '--preview',
      '--save',
      'preview.json',
    ]);
    assert.equal(pre.ran.code, 0, pre.ran.stdout);
    assert.ok(!existsSync(join(dir, pre.out)));
    assert.equal(pre.doc.written, undefined);
    assert.ok(pre.doc.check);
    const hash = String(pre.doc.sha256);
    assert.match(hash, /^[a-f0-9]{64}$/);
    const refused = await edit(spec, 'glyphs.pdf', [
      '--expect-sha256',
      '0'.repeat(64),
    ]);
    assert.match(refused.ran.stdout, /preview/i);
    assert.ok(!existsSync(join(dir, refused.out)));
    const approved = await done(spec, 'glyphs.pdf', ['--expect-sha256', hash]);
    assert.equal(approved.doc.sha256, hash);
    for (const flags of [['--preview'], ['--expect-sha256', hash]]) {
      const x = await edit(
        [{ op: 'set_text', at: [50, 50], value: 'X' }],
        'glyphs.pdf',
        flags,
      );
      assert.match(x.ran.stdout, /source_sha256/);
      assert.ok(!existsSync(join(dir, x.out)));
    }
  });
  it('refuses a report that would overwrite the source, the output or an earlier file', async () => {
    const spec = await prepare();
    const original = readFileSync(join(dir, 'glyphs.pdf'));
    writeFileSync(join(dir, 'existing.json'), 'prior');
    for (const path of ['glyphs.pdf', `new-${n + 2}.pdf`, 'existing.json']) {
      const r = await edit(spec, 'glyphs.pdf', ['--save', path]);
      assert.notEqual(r.ran.code, 0);
      assert.ok(!existsSync(join(dir, r.out)));
      assert.deepEqual(readFileSync(join(dir, 'glyphs.pdf')), original);
      assert.equal(readFileSync(join(dir, 'existing.json'), 'utf8'), 'prior');
    }
  });
  it('does not publish a PDF or preview through a report alias or missing directory', async () => {
    const spec = await prepare();
    symlinkSync(dir, join(dir, 'through'), 'junction');
    for (const mode of [[], ['--preview']]) {
      for (const path of ['missing/info.json', `through/new-${n + 2}.pdf`]) {
        const result = await edit(spec, 'glyphs.pdf', [
          ...mode,
          '--save',
          path,
        ]);
        assert.notEqual(result.ran.code, 0);
        assert.equal(existsSync(join(dir, result.out)), false);
      }
    }
  });
  it('refuses stale inputs, wrong pages, wrong donor, missing guard and crossed strokes', async () => {
    const spec = await prepare();
    for (const change of [
      { source_sha256: '0'.repeat(64) },
      { page: 2 },
      { ops: [{ ...op, value: 'L3' }] },
      { ops: [op], source_sha256: undefined },
      { ops: [{ ...op, region: [65, 65, 85, 85] }] },
    ]) {
      const r = await edit({ ...spec, ...change }, 'glyphs.pdf');
      assert.notEqual(r.ran.code, 0);
      assert.ok(!existsSync(join(dir, r.out)));
    }
    const identical = await edit(await prepare(false, true), 'glyphs.pdf');
    assert.match(identical.ran.stdout, /identical ink/);
    assert.ok(!existsSync(join(dir, identical.out)));
    const crossed = await edit(await prepare(true), 'glyphs.pdf');
    assert.match(crossed.ran.stdout, /intersects the label/);
    assert.ok(!existsSync(join(dir, crossed.out)));
  });
});

it('checks every duplicate label against the named region', async () => {
  const content = new Content().text('L1', 47, 54).text('L1', 48, 54);
  writeFileSync(
    join(dir, 'duplicates.pdf'),
    buildPdf([{ width: 120, height: 100, content }]),
  );
  const r = await edit(
    [
      {
        op: 'set_text',
        text: 'L1',
        value: 'L2',
        at: [51, 50],
        region: [45, 46, 51.4, 54],
      },
    ],
    'duplicates.pdf',
  );
  assert.match(r.ran.stdout, /outside the named region/);
  assert.ok(!existsSync(join(dir, r.out)));
});
