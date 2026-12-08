// `summary` of a sheet drawn only with filled shapes (test/fixtures/
// knockout.ts): no line is stroked, yet `area` measures the walls, so the
// summary counts them and says so rather than "no lines".

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import {
  bandRoomSheet,
  blankSheet,
  chamberSheet,
  KNOCKOUT,
  knockoutSheet,
  logoRingSheet,
} from '../fixtures/knockout.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
import { body, type Ran, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  assert.equal(r.stderr, '', args.join(' '));
  return body(r.stdout);
};
const saved = (file: string) =>
  JSON.parse(readFileSync(join(dir, file), 'utf8'));
const checkOf = (doc: Record<string, unknown>, name: string) =>
  rowsOf(doc, 'checks').find((c) => c.check === name);
const helpOf = (doc: Record<string, unknown>) =>
  (doc.help as string[]).join('\n');
const near = (actual: unknown, expected: number, within = 1.5) =>
  assert.ok(
    typeof actual === 'number' && Math.abs(actual - expected) <= within,
    `${String(actual)} is not within ${within} of ${expected}`,
  );

before(() => {
  dir = tempDir();
  writeFileSync(join(dir, 'rooms.pdf'), knockoutSheet());
  writeFileSync(join(dir, 'noscale.pdf'), knockoutSheet(false, false));
  writeFileSync(join(dir, 'bands.pdf'), bandRoomSheet());
  writeFileSync(join(dir, 'two-bands.pdf'), bandRoomSheet(2));
  writeFileSync(join(dir, 'chambers.pdf'), chamberSheet());
  writeFileSync(join(dir, 'logo.pdf'), logoRingSheet());
  writeFileSync(join(dir, 'detail.pdf'), logoRingSheet(true));
  writeFileSync(join(dir, 'blank.pdf'), blankSheet());
});

describe('summary of a sheet drawn with filled shapes', () => {
  it('counts the knock-out walls and says what area measures', async () => {
    const doc = await ok('summary', 'rooms.pdf');
    assert.equal(
      doc.summary,
      '1:200; no stroked lines, walls drawn as filled shapes: 2 knock-out walls; area measures gross 338 m², 1 room; checks: 1 pass, 1 open',
    );
    // No bar and no written dimension or area: the floor area rests on the
    // stated ratio, and no check the sheet cannot give is asked for.
    assert.equal(checkOf(doc, 'scale')?.result, 'pass');
    assert.match(
      String(checkOf(doc, 'scale')?.detail),
      /no written dimension to check it against, so the floor areas rest on the stated ratio/,
    );
    assert.doesNotMatch(JSON.stringify(doc), /no lines|holds no lines/);
    assert.deepEqual(rowsOf(doc, 'knockout_walls'), [
      { style: KNOCKOUT.style, walls: 2, fills: 4, thickness_mm: 200 },
    ]);
    assert.equal(doc.wall_bands, undefined);
    assert.match(String(doc.scale), /^1:200/);
    assert.match(
      String(doc.area),
      /^gross 338(\.\d+)? m², net 338(\.\d+)? m²; walls knock-out/,
    );
    assert.match(String(doc.area), /1 other closed shape/);
    const rooms = rowsOf(doc, 'rooms');
    assert.equal(rooms[0]?.room, 'Room A');
    near(rooms[0]?.area_m2, KNOCKOUT.a.inside);
    near(rooms[0]?.centre_m2, KNOCKOUT.a.centre);
    const lines = checkOf(doc, 'lines');
    assert.equal(lines?.result, 'look');
    assert.match(String(lines?.detail), /no pipe length is measured/);
    assert.match(helpOf(doc), /drawing-axi area <file\.pdf> --out/);
    assert.match(helpOf(doc), /--region/);
    // The fields a sheet with no lines had are kept.
    assert.equal(doc.file, 'rooms.pdf');
    assert.equal(doc.page, '1 of 1');
    assert.match(String(doc.sheet), /mm$/);
  });

  it('saves the same fields, with the floor in full', async () => {
    const doc = await ok('summary', 'rooms.pdf', '--save', 'rooms.json');
    const json = saved('rooms.json');
    assert.equal(json.summary, doc.summary);
    assert.equal(json.file, 'rooms.pdf');
    assert.equal(json.page, '1 of 1');
    assert.match(json.sheet, /mm$/);
    assert.equal(json.checks[0].check, 'lines');
    assert.equal(json.scale.ratio, 200);
    near(json.area.gross_m2, KNOCKOUT.a.gross);
    near(json.area.net_m2, KNOCKOUT.a.gross);
    assert.match(json.area.walls, /^knock-out walls/);
    assert.equal(json.rooms[0].room, 'Room A');
    assert.ok(json.rooms[0].polygon.length >= 4);
    assert.equal(json.knockout_walls[0].walls, 2);
    assert.deepEqual(json.wall_bands, []);
  });

  it('counts filled wall bands, and checks the written room area', async () => {
    const doc = await ok('summary', 'bands.pdf');
    assert.equal(
      doc.summary,
      '1:100; no stroked lines, walls drawn as filled shapes: 4 filled wall bands; area measures gross 80 m², 1 room; checks: 1 pass, 2 open',
    );
    assert.deepEqual(rowsOf(doc, 'wall_bands'), [
      { style: '(no layer)@#808080 wall', bands: 4, thickness_mm: 200 },
    ]);
    assert.equal(doc.knockout_walls, undefined);
    near(rowsOf(doc, 'rooms')[0]?.area_m2, 72.96, 0.5);
    assert.equal(checkOf(doc, 'room areas')?.result, 'pass');
  });

  it('says when the walls read close no floor', async () => {
    const doc = await ok('summary', 'two-bands.pdf');
    assert.match(
      String(doc.summary),
      /^1:100; no stroked lines, walls drawn as filled shapes: 2 filled wall bands; area closes no floor outline from them;/,
    );
    assert.equal(doc.area, undefined);
    assert.equal(doc.rooms, undefined);
    assert.match(helpOf(doc), /drawing-axi area <file\.pdf> --layer/);
  });

  it('asks for the scale, without which no wall is told', async () => {
    const doc = await ok('summary', 'noscale.pdf');
    assert.match(
      String(doc.summary),
      /^no scale; no stroked lines, drawn with filled shapes: no wall can be told without a scale;/,
    );
    assert.equal(checkOf(doc, 'scale')?.result, 'fail');
    assert.match(helpOf(doc), /summary <file\.pdf> --scale 1:N/);
    const scaled = await ok('summary', 'noscale.pdf', '--scale', '1:200');
    assert.match(String(scaled.summary), /2 knock-out walls; area measures/);
  });

  it('says when no filled shape reads as a wall', async () => {
    const doc = await ok('summary', 'chambers.pdf');
    assert.equal(
      doc.summary,
      '1:100; no stroked lines, drawn with filled shapes: none reads as a wall; checks: 1 pass, 1 open',
    );
    assert.equal(doc.area, undefined);
    assert.match(helpOf(doc), /drawing-axi render/);
  });

  it('does not call a sheet with walls and a logo a picture', async () => {
    const doc = await ok('summary', 'logo.pdf');
    assert.match(String(doc.summary), /1 knock-out wall; area measures/);
    assert.doesNotMatch(JSON.stringify(doc), /is a picture/);
  });

  it('fails the one-scale check when a detail states another', async () => {
    const doc = await ok('summary', 'detail.pdf');
    assert.equal(checkOf(doc, 'one scale')?.result, 'fail');
    assert.match(helpOf(doc), /area <file\.pdf> --region .* --scale 1:N/);
  });

  it('still says a blank page holds no lines', async () => {
    const doc = await ok('summary', 'blank.pdf');
    assert.equal(doc.summary, 'no lines on this page');
    assert.equal(checkOf(doc, 'lines')?.detail, 'the page holds no lines');
  });

  it('writes the rooms to the workbook, and a picture to --out', async () => {
    const doc = await ok(
      'summary',
      'rooms.pdf',
      '--xlsx',
      'rooms.xlsx',
      '--out',
      'rooms.png',
    );
    assert.equal(doc.picture, join(dir, 'rooms.png'));
    const book = readWorkbook(readFileSync(join(dir, 'rooms.xlsx')));
    assert.deepEqual(book.names, ['Rooms', 'Checks', 'Drawing']);
    assert.equal(records(book, 'Rooms')[0]?.room, 'Room A');
    const items = records(book, 'Drawing');
    near(items.find((i) => i.item === 'gross m²')?.value, KNOCKOUT.a.gross);
  });
});
