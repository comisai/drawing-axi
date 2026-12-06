// Editing text and ink that a form XObject (a reused block) draws: a form
// drawn once is changed where it is; a form drawn more than once is copied
// for the one drawing being edited, and every other drawing stays as it was.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Label, Sheet } from '../../src/drawing/model.ts';
import { renderPng } from '../../src/drawing/png.ts';
import { renderSvg } from '../../src/drawing/svg.ts';
import { plan, readTraced, verify } from '../../src/edit/apply.ts';
import { editCheck } from '../../src/edit/check.ts';
import { checkOps } from '../../src/edit/ops.ts';
import { PdfDocument } from '../../src/pdf/document.ts';
import { Name, Ref, Stream } from '../../src/pdf/objects.ts';
import { rewrite } from '../../src/pdf/write.ts';
import {
  FORM_SHEET,
  formDrawing,
  NOTE,
  PIPE,
  PLACES,
  TITLE,
} from '../fixtures/forms.ts';

/** The sheet point of a place given in PDF user space. */
const sheetY = (p: readonly [number, number]) => FORM_SHEET.height - p[1];

const centre = (l: Label): [number, number] => [
  (l.x0 + l.x1) / 2,
  (l.y0 + l.y1) / 2,
];

/** The note drawn at one place: the label whose baseline sits there. */
function noteAt(sheet: Sheet, place: readonly [number, number]): Label {
  const found = sheet.labels.filter(
    (l) =>
      l.text.startsWith('Sample note') &&
      Math.abs(l.x0 - place[0]) < 2 &&
      Math.abs(l.y1 - sheetY(place)) < 4,
  );
  assert.equal(found.length, 1, `one note at ${place.join(',')}`);
  return found[0] as Label;
}

function texts(sheet: Sheet): string[] {
  return sheet.labels.map((l) => l.text.trim()).sort();
}

/** Form XObjects the written file holds. */
function forms(bytes: Uint8Array): number {
  const doc = PdfDocument.open(bytes);
  let n = 0;
  for (const num of doc.objectNumbers()) {
    const o = doc.resolve(new Ref(num, 0));
    if (!(o instanceof Stream)) continue;
    const s = o.dict.get('Subtype');
    if (s instanceof Name && s.name === 'Form') n++;
  }
  return n;
}

/** Run one edit the way `drawing-axi edit` does, and read the result. */
function edit(pdf: Buffer, ops: unknown[]) {
  const doc = PdfDocument.open(pdf);
  const page = doc.pages()[0];
  assert.ok(page);
  const traced = readTraced(doc, 0);
  const checked = checkOps(ops);
  const p = plan(doc, page, traced, checked);
  const bytes = rewrite(doc, p.changes).bytes;
  const after = verify(traced, bytes, 0, p, doc.pages().length);
  return {
    before: traced.sheet,
    after: after.sheet,
    bytes,
    done: p.done,
    check: editCheck(traced.sheet, after.sheet, checked),
  };
}

/**
 * A picture of a sheet's ink and labels within a box of the sheet, as PNG
 * bytes: two pictures are the same bytes exactly when every pixel is.
 */
function pixels(
  sheet: Sheet,
  box: { x0: number; y0: number; x1: number; y1: number },
): Buffer {
  const picture = renderSvg(sheet.strokes, sheet.labels, {
    ...box,
    fills: sheet.fills,
    width: Math.round((box.x1 - box.x0) * 2),
    labels: true,
    grid: false,
  });
  return renderPng(picture.svg, true, 15_000);
}

/** The box around the note drawn at one place, on the sheet. */
const boxAt = (place: readonly [number, number]) => ({
  x0: place[0] - 10,
  y0: sheetY(place) - 20,
  x1: place[0] + 90,
  y1: sheetY(place) + 15,
});

describe('editing a label inside a form', () => {
  it('rewrites a form drawn once where it is', () => {
    const pdf = formDrawing('once');
    const doc = PdfDocument.open(pdf);
    const sheet = readTraced(doc, 0).sheet;
    const at = centre(noteAt(sheet, PLACES.first));
    const r = edit(pdf, [{ op: 'set_text', at, value: 'Sample note B' }]);
    const now = texts(r.after);
    assert.equal(now.filter((t) => t === 'Sample note B').length, 1);
    assert.equal(now.filter((t) => t === NOTE).length, 0);
    assert.ok(now.includes(TITLE));
    // Edited in place: the file holds one form, as before.
    assert.equal(forms(r.bytes), 1);
    assert.equal(r.check.outside.deleted.length, 0);
    assert.equal(r.check.outside.added.length, 0);
  });

  it('copies a form drawn twice for the one drawing it edits', () => {
    const pdf = formDrawing('twice');
    const doc = PdfDocument.open(pdf);
    const sheet = readTraced(doc, 0).sheet;
    const at = centre(noteAt(sheet, PLACES.second));
    const r = edit(pdf, [{ op: 'set_text', at, value: 'Sample note B' }]);
    assert.equal(noteAt(r.after, PLACES.second).text.trim(), 'Sample note B');
    assert.equal(noteAt(r.after, PLACES.first).text.trim(), NOTE);
    assert.equal(forms(r.bytes), 2, 'the original and one copy');
    // The check sees one label change and nothing else anywhere.
    const changed = [
      ...r.check.outside.labels,
      ...r.check.regions.flatMap((g) => g.labels),
    ];
    assert.deepEqual(
      changed.map((c) => [c.old, c.new]),
      [[NOTE, 'Sample note B']],
    );
    assert.equal(r.check.outside.deleted.length, 0);
    assert.equal(r.check.outside.added.length, 0);
    // The untouched drawing looks exactly as it did.
    assert.ok(
      pixels(r.before, boxAt(PLACES.first)).equals(
        pixels(r.after, boxAt(PLACES.first)),
      ),
      'the other drawing is the same, pixel for pixel',
    );
  });

  it('copies the chain when the form sits inside a form drawn twice', () => {
    const pdf = formDrawing('nested-twice');
    const doc = PdfDocument.open(pdf);
    const sheet = readTraced(doc, 0).sheet;
    const at = centre(noteAt(sheet, PLACES.first));
    const r = edit(pdf, [{ op: 'set_text', at, value: 'Sample note B' }]);
    assert.equal(noteAt(r.after, PLACES.first).text.trim(), 'Sample note B');
    assert.equal(noteAt(r.after, PLACES.second).text.trim(), NOTE);
    assert.equal(forms(r.bytes), 4, 'both forms and a copy of each');
    assert.ok(
      pixels(r.before, boxAt(PLACES.second)).equals(
        pixels(r.after, boxAt(PLACES.second)),
      ),
    );
  });

  it('copies only the inner form when the outer one is drawn once', () => {
    const pdf = formDrawing('nested-inner-twice');
    const doc = PdfDocument.open(pdf);
    const sheet = readTraced(doc, 0).sheet;
    const at = centre(noteAt(sheet, PLACES.second));
    const r = edit(pdf, [{ op: 'set_text', at, value: 'Sample note B' }]);
    assert.equal(noteAt(r.after, PLACES.second).text.trim(), 'Sample note B');
    assert.equal(noteAt(r.after, PLACES.first).text.trim(), NOTE);
    assert.equal(forms(r.bytes), 3, 'the outer form, the inner one, a copy');
  });

  it('edits both drawings of a shared form when both are named', () => {
    const pdf = formDrawing('twice');
    const doc = PdfDocument.open(pdf);
    const sheet = readTraced(doc, 0).sheet;
    const r = edit(pdf, [
      {
        op: 'set_text',
        at: centre(noteAt(sheet, PLACES.first)),
        value: 'Sample note B',
      },
      {
        op: 'set_text',
        at: centre(noteAt(sheet, PLACES.second)),
        value: 'Sample note C',
      },
    ]);
    assert.equal(noteAt(r.after, PLACES.first).text.trim(), 'Sample note B');
    assert.equal(noteAt(r.after, PLACES.second).text.trim(), 'Sample note C');
  });

  it('still rewrites a label on a page with no form', () => {
    const pdf = formDrawing('none');
    const doc = PdfDocument.open(pdf);
    const sheet = readTraced(doc, 0).sheet;
    const at = centre(noteAt(sheet, PLACES.first));
    const r = edit(pdf, [{ op: 'set_text', at, value: 'Sample note B' }]);
    const now = texts(r.after);
    assert.ok(now.includes('Sample note B'));
    assert.ok(!now.includes(NOTE));
    assert.equal(forms(r.bytes), 0);
  });
});

describe('editing ink inside a form', () => {
  it('deletes the line of one drawing of a shared form and keeps the other', () => {
    const pdf = formDrawing('twice');
    const y = sheetY(PLACES.second) + 6;
    const r = edit(pdf, [
      {
        op: 'delete_run',
        from: [PLACES.second[0], y],
        to: [PLACES.second[0] + 60, y],
      },
    ]);
    const lineAt = (sheet: Sheet, yy: number) =>
      sheet.strokes.some(
        (s) =>
          s.pts.length >= 4 &&
          Math.abs((s.pts[1] as number) - yy) < 0.5 &&
          Math.abs((s.pts[3] as number) - yy) < 0.5,
      );
    assert.ok(lineAt(r.before, y));
    assert.ok(!lineAt(r.after, y), 'the edited drawing lost its line');
    assert.ok(
      lineAt(r.after, sheetY(PLACES.first) + 6),
      'the other drawing kept its line',
    );
    assert.ok(
      pixels(r.before, boxAt(PLACES.first)).equals(
        pixels(r.after, boxAt(PLACES.first)),
      ),
      'the other drawing is the same, pixel for pixel',
    );
    assert.ok(
      !pixels(r.before, boxAt(PLACES.second)).equals(
        pixels(r.after, boxAt(PLACES.second)),
      ),
      'the edited drawing changed',
    );
    assert.equal(forms(r.bytes), 2);
  });
});

describe('a form drawn elsewhere too', () => {
  it('copies a form another page also draws, and leaves that page alone', () => {
    const pdf = formDrawing('other-page');
    const doc = PdfDocument.open(pdf);
    const sheet = readTraced(doc, 0).sheet;
    const at = centre(noteAt(sheet, PLACES.first));
    const r = edit(pdf, [{ op: 'set_text', at, value: 'Sample note B' }]);
    assert.equal(noteAt(r.after, PLACES.first).text.trim(), 'Sample note B');
    const out = PdfDocument.open(r.bytes);
    const second = readTraced(out, 1).sheet;
    assert.equal(noteAt(second, PLACES.second).text.trim(), NOTE);
    assert.equal(forms(r.bytes), 2);
  });

  it('refuses plainly when the page shares its content with another page', () => {
    const pdf = formDrawing('shared-content');
    const doc = PdfDocument.open(pdf);
    const page = doc.pages()[0];
    assert.ok(page);
    const traced = readTraced(doc, 0);
    const at = centre(noteAt(traced.sheet, PLACES.first));
    assert.throws(
      () =>
        plan(
          doc,
          page,
          traced,
          checkOps([{ op: 'set_text', at, value: 'Sample note B' }]),
        ),
      (e: Error & { code?: string }) =>
        e.code === 'not_editable' &&
        /another page draws the same content stream/i.test(e.message),
    );
  });
});

describe('editing a band inside a form', () => {
  it('widens the pipe of one drawing of a shared form and keeps the other', () => {
    const pdf = formDrawing('pipe-twice');
    const y = sheetY(PLACES.second) - PIPE.gap / 2;
    const r = edit(pdf, [
      {
        op: 'restyle_run',
        at: [PLACES.second[0] + PIPE.length / 2, y],
        width_pt: 6,
      },
    ]);
    const linesNear = (sheet: Sheet, yy: number) =>
      sheet.strokes
        .filter(
          (s) =>
            s.pts.length >= 4 &&
            Math.abs((s.pts[1] as number) - yy) < 5 &&
            Math.abs((s.pts[s.pts.length - 1] as number) - yy) < 5,
        )
        .map((s) => (s.pts[1] as number).toFixed(2))
        .sort();
    const firstY = sheetY(PLACES.first) - PIPE.gap / 2;
    assert.deepEqual(linesNear(r.after, firstY), linesNear(r.before, firstY));
    assert.notDeepEqual(linesNear(r.after, y), linesNear(r.before, y));
    assert.ok(
      pixels(r.before, boxAt(PLACES.first)).equals(
        pixels(r.after, boxAt(PLACES.first)),
      ),
    );
    assert.equal(forms(r.bytes), 2);
  });
});
