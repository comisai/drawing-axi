// `area` tells a storey band from a void: on made-up sections, plans and a
// house section (test/fixtures/section.ts), in English and Hebrew words.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  HOUSE,
  houseSection,
  RING_PLAN,
  ringPlan,
  SECTION,
  SECTION_WALLS,
  STRIP_PLAN,
  sectionSheet,
  stripPlan,
  wedgePlan,
} from '../fixtures/section.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]) =>
  runBinary(['area', ...args, '--layer', SECTION_WALLS], dir);
const near = (actual: unknown, expected: number, within: number) =>
  assert.ok(
    typeof actual === 'number' && Math.abs(actual - expected) <= within,
    `${String(actual)} is not within ${within} of ${expected}`,
  );
const STOREY = SECTION.width * SECTION.storey;

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'section-en.pdf'), sectionSheet('en'));
  writeFileSync(join(dir, 'section-he.pdf'), sectionSheet('he'));
  writeFileSync(join(dir, 'plan-en.pdf'), stripPlan('en'));
  writeFileSync(join(dir, 'plan-he.pdf'), stripPlan('he'));
  writeFileSync(join(dir, 'house.pdf'), houseSection());
  writeFileSync(join(dir, 'ring.pdf'), ringPlan());
  writeFileSync(join(dir, 'wedge.pdf'), wedgePlan());
});

describe('area on a section', () => {
  for (const lang of ['en', 'he'] as const) {
    it(`takes no storey band off for a void word or a cross in it (${lang})`, async () => {
      const r = await run(`section-${lang}.pdf`);
      assert.equal(r.code, 0, r.stdout);
      const doc = body(r.stdout);
      near(doc.gross_m2, SECTION.gross, 1);
      near(doc.net_m2, SECTION.gross, 1);
      assert.equal(
        doc.summary,
        'gross 450 m², net 450 m²; 4 marked voids not taken off, basis says why',
      );
      // The two shaft words in one storey are one row.
      const voids = rowsOf(doc, 'voids');
      assert.deepEqual(voids.map((v) => v.kind).sort(), [
        'cross',
        'shaft',
        'shaft',
        'void',
      ]);
      for (const v of voids) {
        assert.equal(v.area_m2, 'unknown', JSON.stringify(v));
        assert.equal(
          v.basis,
          'not taken off: a storey band, a strip across the whole outline, one of 5 one over another as the storeys of a section are',
        );
      }
      assert.match(
        (doc.warnings as string[]).join('\n'),
        /5 strips that each run across the whole outline, one over another, as the storeys of a section or a riser diagram do: a section has no floor area, so no void marked in them is taken off\. If this is a floor plan, pass --view plan/,
      );
    });
  }

  it('still takes off a space named with --void', async () => {
    const doc = body(
      (await run('section-en.pdf', '--void', SECTION.band)).stdout,
    );
    near(doc.net_m2, SECTION.gross - STOREY, 1);
    assert.ok(rowsOf(doc, 'voids').some((v) => v.kind === 'named'));
  });

  it('reads it as a plan with --view plan', async () => {
    const doc = body((await run('section-en.pdf', '--view', 'plan')).stdout);
    near(doc.net_m2, SECTION.gross - 4 * STOREY, 1);
    assert.doesNotMatch(
      ((doc.warnings as string[] | undefined) ?? []).join('\n'),
      /strips that each run across/,
    );
  });
});

describe('area on a plan', () => {
  for (const lang of ['en', 'he'] as const) {
    it(`takes off a shaft its lines close, and says why a corridor across the plan is not (${lang})`, async () => {
      const r = await run(`plan-${lang}.pdf`);
      assert.equal(r.code, 0, r.stdout);
      const doc = body(r.stdout);
      near(doc.gross_m2, STRIP_PLAN.gross, 1);
      near(doc.net_m2, STRIP_PLAN.gross - STRIP_PLAN.shaft, 1);
      assert.match(
        String(doc.summary),
        /after 1 void; 1 marked void not taken off, basis says why$/,
      );
      const voids = rowsOf(doc, 'voids');
      assert.equal(voids.length, 2, JSON.stringify(voids));
      near(voids[0]?.area_m2, STRIP_PLAN.shaft, 0.1);
      assert.equal(voids[0]?.basis, 'closed by the lines');
      assert.equal(voids[1]?.area_m2, 'unknown');
      assert.equal(
        voids[1]?.basis,
        'not taken off: the space round it is a strip across the whole outline, as a corridor or a storey of a section is, and these lines do not tell it from a void. Name it with --void to take it off',
      );
      assert.doesNotMatch(
        ((doc.warnings as string[] | undefined) ?? []).join('\n'),
        /strips that each run across/,
      );
    });
  }

  it('takes the corridor off when --void names it', async () => {
    const doc = body(
      (await run('plan-en.pdf', '--void', STRIP_PLAN.corridorAt)).stdout,
    );
    near(
      doc.net_m2,
      STRIP_PLAN.gross - STRIP_PLAN.shaft - STRIP_PLAN.corridor,
      1.2,
    );
  });

  it('takes the corridor off for the word in it with --view plan', async () => {
    const doc = body((await run('plan-en.pdf', '--view', 'plan')).stdout);
    near(
      doc.net_m2,
      STRIP_PLAN.gross - STRIP_PLAN.shaft - STRIP_PLAN.corridor,
      1.2,
    );
  });
});

describe('area on a plan with no storeys', () => {
  const noSection = (doc: Record<string, unknown>) =>
    assert.doesNotMatch(
      ((doc.warnings as string[] | undefined) ?? []).join('\n'),
      /strips that each run across/,
    );

  it('reads a plan inside its site line as a plan', async () => {
    const doc = body((await run('ring.pdf')).stdout);
    near(doc.gross_m2, RING_PLAN.gross, 1);
    noSection(doc);
    near(doc.net_m2, RING_PLAN.gross - RING_PLAN.shaft, 1);
    assert.equal(rowsOf(doc, 'voids')[0]?.basis, 'closed by the lines');
  });

  it('takes no wedge between a level line and a sloped one for a storey', async () => {
    const doc = body((await run('wedge.pdf')).stdout);
    noSection(doc);
    const voids = rowsOf(doc, 'voids');
    assert.equal(voids[0]?.basis, 'closed by the lines');
    assert.equal(typeof voids[0]?.area_m2, 'number');
  });
});

describe('area on a small section', () => {
  it('reads storeys too short to tell from rooms as spaces by default', async () => {
    const doc = body((await run('house.pdf')).stdout);
    near(doc.net_m2, HOUSE.gross - HOUSE.storey, 1);
  });

  it('takes no storey off with --view section', async () => {
    const doc = body((await run('house.pdf', '--view', 'section')).stdout);
    near(doc.net_m2, HOUSE.gross, 1);
    const voids = rowsOf(doc, 'voids');
    assert.equal(voids[0]?.area_m2, 'unknown');
    assert.match(String(voids[0]?.basis), /^not taken off: a storey band/);
  });

  it('refuses a --view it does not know', async () => {
    const r = await run('house.pdf', '--view', 'elevation');
    assert.equal(r.code, 2, r.stdout);
    assert.match(r.stdout, /--view takes auto, plan or section/);
  });
});
