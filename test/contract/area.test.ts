// `area` on a made-up floor plan whose areas are known (test/fixtures/area.ts).

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  areaPlan,
  colouredWallPlan,
  FILLED_AREAS,
  filledWallPlan,
  PLAN_AREAS,
} from '../fixtures/area.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]) => runBinary(args, dir);
const near = (actual: unknown, expected: number, within: number) =>
  assert.ok(
    typeof actual === 'number' && Math.abs(actual - expected) <= within,
    `${String(actual)} is not within ${within} of ${expected}`,
  );

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'floor.pdf'), areaPlan());
  writeFileSync(join(dir, 'lift.pdf'), areaPlan('LIFT SHAFT'));
  writeFileSync(join(dir, 'lift-he.pdf'), areaPlan('\u05e4\u05d9\u05e8'));
  writeFileSync(join(dir, 'filled.pdf'), filledWallPlan());
  writeFileSync(join(dir, 'coloured.pdf'), colouredWallPlan());
});

describe('area', () => {
  it('measures the gross area to the outer face, and the net area without voids', async () => {
    const r = await run('area', 'floor.pdf', '--layer', PLAN_AREAS.walls);
    assert.equal(r.code, 0, r.stdout);
    assert.equal(r.stderr, '');
    const doc = body(r.stdout);
    near(doc.gross_m2, PLAN_AREAS.gross, 1);
    near(doc.net_m2, PLAN_AREAS.net, 1.2);
    assert.match(
      String(doc.summary),
      /^gross 520 m², net 498\.2 m² after 2 voids/,
    );
    assert.match(String(doc.outline), /openings? up to 3 m closed/);
    const voids = rowsOf(doc, 'voids');
    assert.deepEqual(
      voids.map((v) => v.kind),
      ['courtyard', 'shaft'],
    );
    near(voids[0]?.area_m2, PLAN_AREAS.courtyard, 0.3);
    near(voids[1]?.area_m2, PLAN_AREAS.shaft, 0.1);
    assert.equal(voids[0]?.basis, 'closed by the lines');
  });

  for (const [name, file] of [
    ['English', 'lift.pdf'],
    ['Hebrew', 'lift-he.pdf'],
  ] as const)
    it(`takes no room's space for a shaft word in ${name} written in it`, async () => {
      const r = await run('area', file, '--layer', PLAN_AREAS.walls);
      assert.equal(r.code, 0, r.stdout);
      const doc = body(r.stdout);
      near(doc.net_m2, PLAN_AREAS.net, 1.2);
      const voids = rowsOf(doc, 'voids');
      const inRoom = voids.find(
        (v) => v.kind === 'shaft' && v.area_m2 === 'unknown',
      );
      assert.ok(inRoom, JSON.stringify(voids));
      assert.equal(
        inRoom.basis,
        "not closed by these lines: the space round it holds a room's stated area",
      );
      near(
        voids.find((v) => v.kind === 'shaft' && v.area_m2 !== 'unknown')
          ?.area_m2,
        PLAN_AREAS.shaft,
        0.1,
      );
    });

  it('lists the notch with what the floor would be with it', async () => {
    const doc = body(
      (await run('area', 'floor.pdf', '--layer', PLAN_AREAS.walls)).stdout,
    );
    const recesses = rowsOf(doc, 'recesses');
    assert.equal(recesses.length, 1);
    near(recesses[0]?.area_m2, PLAN_AREAS.recess, 1);
    near(recesses[0]?.with_m2, PLAN_AREAS.gross + PLAN_AREAS.recess, 1.5);
  });

  it('says what it left out: the stair, the shed and the small shaft', async () => {
    const doc = body(
      (await run('area', 'floor.pdf', '--layer', PLAN_AREAS.walls)).stdout,
    );
    const left = (doc.left_out as string[]).join('\n');
    assert.match(
      left,
      /1 space drawn against the outside with single lines.*6 m²: with it the outline closes 526 m²/,
    );
    assert.match(left, /1 other closed shape of these lines, 23\.8 m²/);
    assert.match(left, /1 marked void under 1 m², left in the net area/);
  });

  it('checks the room areas the sheet states, and the stated gross area', async () => {
    const doc = body(
      (await run('area', 'floor.pdf', '--layer', PLAN_AREAS.walls)).stdout,
    );
    assert.match(
      String(doc.rooms),
      /^3 area labels inside the outline state 30 m².*3 of 3 rooms .*match their label within 3%, which confirms the scale$/,
    );
    const rooms = rowsOf(doc, 'room_labels');
    for (const row of rooms) {
      const stated =
        PLAN_AREAS.rooms[String(row.room) as keyof typeof PLAN_AREAS.rooms];
      assert.equal(row.stated_m2, stated);
      near(row.measured_m2, stated, 0.1);
    }
    assert.match(
      String(doc.stated_gross),
      /states 520 m²; the measured gross is 0% more/,
    );
  });

  it('chooses the walls itself when no --layer is given, and names the others it tried', async () => {
    const doc = body((await run('area', 'floor.pdf')).stdout);
    near(doc.gross_m2, PLAN_AREAS.gross, 1);
    assert.match(String(doc.outline), /^chosen as the solid line style/);
    const candidates = rowsOf(doc, 'candidates');
    assert.equal(candidates[0]?.layer, PLAN_AREAS.walls);
  });

  it('measures one building of several with --region', async () => {
    const doc = body(
      (
        await run(
          'area',
          'floor.pdf',
          '--layer',
          PLAN_AREAS.walls,
          '--region',
          PLAN_AREAS.shedRegion,
        )
      ).stdout,
    );
    near(doc.gross_m2, PLAN_AREAS.shed, 0.3);
  });

  it('takes off a space named with --void', async () => {
    const doc = body(
      (
        await run(
          'area',
          'floor.pdf',
          '--layer',
          PLAN_AREAS.walls,
          '--void',
          PLAN_AREAS.meeting,
        )
      ).stdout,
    );
    near(doc.net_m2, PLAN_AREAS.net - PLAN_AREAS.rooms.MEETING, 1.2);
    assert.ok(rowsOf(doc, 'voids').some((v) => v.kind === 'named'));
  });

  it('says when the room labels show the scale is wrong', async () => {
    const doc = body(
      (
        await run(
          'area',
          'floor.pdf',
          '--layer',
          PLAN_AREAS.walls,
          '--scale',
          '1:50',
        )
      ).stdout,
    );
    // A quarter, give or take the stair: at the wrong scale it is too
    // narrow to be told from the floor.
    near(doc.gross_m2, PLAN_AREAS.gross / 4, 2);
    assert.match(
      (doc.warnings as string[]).join('\n'),
      /3 rooms measure 0\.25 times the area their labels state: the scale may be 1:100, not 1:50/,
    );
  });

  it('saves every figure and draws the outline', async () => {
    const r = await run(
      'area',
      'floor.pdf',
      '--layer',
      PLAN_AREAS.walls,
      '--save',
      'area.json',
      '--out',
      'area.svg',
    );
    assert.equal(r.code, 0, r.stdout);
    const saved = JSON.parse(readFileSync(join(dir, 'area.json'), 'utf8'));
    near(saved.gross_m2, PLAN_AREAS.gross, 1);
    near(saved.outline_m2, PLAN_AREAS.gross + PLAN_AREAS.stair, 1);
    assert.ok(saved.outline.polygon.length >= 8);
    assert.equal(saved.voids.length, 2);
    assert.ok(saved.voids[0].polygon.length >= 4);
    assert.equal(saved.rooms.length, 3);
    assert.equal(saved.rooms_matched, 3);
    assert.equal(saved.recesses.length, 1);
    assert.equal(saved.attached.length, 1);
    assert.equal(saved.scale.ratio, 100);
    const svg = readFileSync(join(dir, 'area.svg'), 'utf8');
    assert.match(svg, /^<svg /);
    assert.match(svg, /stroke="#e00000"/);
    // An existing picture is not replaced without --force.
    const again = await run(
      'area',
      'floor.pdf',
      '--layer',
      PLAN_AREAS.walls,
      '--out',
      'area.svg',
    );
    assert.equal(again.code, 1);
    assert.equal(body(again.stdout).code, 'exists');
    assert.ok(existsSync(join(dir, 'area.svg')));
  });

  it('refuses a bad --void, --opening or --out', async () => {
    for (const args of [
      ['--void', '12'],
      ['--opening', '0'],
      ['--min-void', 'x'],
      ['--out', 'area.jpg'],
    ]) {
      const r = await run('area', 'floor.pdf', ...args);
      assert.equal(r.code, 2, args.join(' '));
      assert.equal(body(r.stdout).code, 'usage');
    }
  });

  it('measures every room of a plan whose walls are filled bands', async () => {
    const doc = body((await run('area', 'filled.pdf')).stdout);
    near(doc.gross_m2, FILLED_AREAS.gross, 2);
    assert.match(String(doc.walls), /200 mm/);
    assert.match(String(doc.walls), /band edges/);
    const rooms = rowsOf(doc, 'room_labels');
    assert.equal(rooms.length, 3);
    for (const row of rooms) {
      const stated =
        FILLED_AREAS.rooms[String(row.room) as keyof typeof FILLED_AREAS.rooms];
      assert.equal(row.stated_m2, stated);
      near(row.measured_m2, stated, stated * 0.03);
    }
  });

  it('measures rooms whose walls are coloured filled bands to the band edges', async () => {
    const doc = body((await run('area', 'coloured.pdf')).stdout);
    near(doc.gross_m2, 8.4 * 6.4, 2);
    assert.match(String(doc.walls), /200 mm/);
    assert.match(String(doc.walls), /band edges/);
    const rooms = rowsOf(doc, 'room_labels');
    assert.equal(rooms.length, 2);
    for (const row of rooms) near(row.measured_m2, 23.4, 23.4 * 0.03);
  });

  it('says so when the chosen lines are not in the area', async () => {
    const doc = body(
      (
        await run(
          'area',
          'floor.pdf',
          '--layer',
          PLAN_AREAS.walls,
          '--region',
          '20,800,120,880',
        )
      ).stdout,
    );
    assert.match(String(doc.summary), /^0 m²: .* draws no lines in this area$/);
  });
});
