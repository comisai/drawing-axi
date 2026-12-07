// `bill --rooms` from outside: each room name a summary read, counted per
// floor where the sheet writes it, times the storeys the floor stands for,
// on a Rooms sheet in no total. Two conventions: a flat with English names
// in closed rooms, and a floor with Hebrew names whose ceiling sheet names
// the same rooms again (netted by position through its overlap). Codes are
// left out unless --room-names asks for them; a summary that cannot say
// where its rooms are named is refused, and sheets without rooms say so.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { FLAT, flatSheet } from '../fixtures/summary.ts';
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
const write = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));
const sheetRows = (file: string, sheet: string) =>
  records(readWorkbook(readFileSync(join(dir, file))), sheet);

/** An invented room name: shower room. */
const SHOWER = '\u05de\u05e7\u05dc\u05d7\u05ea';
/** The ceiling sheet lies on the floor sheet by this fit. */
const FIT = { a: 0.5, b: 0, tx: 50, ty: 20 };
const onCeiling = (x: number, y: number): [number, number] => [
  (x - FIT.tx) / FIT.a,
  (y - FIT.ty) / FIT.a,
];

/** A made-up summary with no pipe, sealed as summary saves one. */
const summary = (
  file: string,
  roomNames: Array<{ room: string; places: Array<[number, number]> }> | null,
) => ({
  file,
  page: 1,
  scale: { ratio: 100, pt_per_m: 28.35, basis: 'bar', text: '1:100' },
  legend_box: null,
  legend: [],
  totals: { assigned: 0, unassigned: 0, unassigned_share_pct: 0 },
  systems: [],
  sizes: [],
  runs: [],
  unassigned: [],
  rooms: roomNames ? roomNames.map((r) => ({ room: r.room })) : [],
  ...(roomNames ? { room_names: roomNames } : {}),
  checks: [{ check: 'scale', result: 'pass', detail: 'made up' }],
  not_read: [],
});

before(async () => {
  dir = realpathSync(tempDir());
  writeFileSync(join(dir, 'flat.pdf'), flatSheet());
  await ok('summary', 'flat.pdf', '--save', 'flat.json');
  write(
    'floor.json',
    summary('floor.pdf', [
      {
        room: SHOWER,
        places: [
          [100, 100],
          [200, 100],
        ],
      },
      { room: 'WC', places: [[300, 100]] },
      { room: 'R-2', places: [[50, 50]] },
    ]),
  );
  write(
    'ceiling.json',
    summary('ceiling.pdf', [
      // One shower the floor sheet names too, and one it does not.
      { room: SHOWER, places: [onCeiling(200, 100), onCeiling(400, 300)] },
    ]),
  );
  write('overlap.json', {
    general: { file: 'floor.pdf', page: 1 },
    details: [
      {
        file: 'ceiling.pdf',
        page: 1,
        placed: true,
        detail_m: 10,
        shared_m: 8,
        fit: { text: 'made up', scale: FIT.a, transform: FIT },
      },
    ],
    totals: {},
    systems: [],
    runs: [],
  });
  write('old.json', {
    ...summary('old.pdf', null),
    rooms: [{ room: 'BATH' }],
  });
  write('none.json', summary('none.pdf', []));
});

describe('summary --save', () => {
  it('saves every place the sheet names each room', () => {
    const saved = JSON.parse(readFileSync(join(dir, 'flat.json'), 'utf8'));
    assert.deepEqual(
      saved.room_names.map((r: { room: string }) => r.room).sort(),
      Object.keys(FLAT.rooms).sort(),
    );
    for (const r of saved.room_names) assert.equal(r.places.length, 1);
  });
});

describe('bill --rooms', () => {
  it('writes each room per floor and for the building, a range counted per storey', async () => {
    const doc = await ok(
      'bill',
      '3-7=flat.json',
      '--rooms',
      '--xlsx',
      'flat.xlsx',
    );
    const rooms = rowsOf(doc, 'rooms');
    assert.equal(rooms.length, Object.keys(FLAT.rooms).length);
    for (const r of rooms) {
      assert.equal(r.floor, '3-7');
      assert.equal(r.count, 1);
      assert.equal(r.storeys, 5);
      assert.equal(r.building, 5);
    }
    const sheet = sheetRows('flat.xlsx', 'Rooms');
    assert.deepEqual(
      sheet.filter((r) => r.floor === 'all floors').map((r) => r.building),
      Object.keys(FLAT.rooms).map(() => 5),
    );
    // Rooms are in no total: the bill's figures are as without --rooms.
    assert.equal(doc.set_total_m, 0);
  });

  it('nets a room named on two sheets of a floor, and leaves codes out', async () => {
    const doc = await ok(
      'bill',
      'L1=floor.json',
      'L1=ceiling.json',
      '--overlap',
      'overlap.json',
      '--rooms',
      '--lang',
      'he',
      '--xlsx',
      'he.xlsx',
    );
    assert.deepEqual(
      rowsOf(doc, 'rooms').map((r) => [r.room, r.count]),
      [[SHOWER, 3]],
    );
    assert.match(String(doc.rooms_left_out), /^WC, R-2: read as codes/);
    const check = rowsOf(doc, 'checks').find((c) => c.check === 'rooms');
    assert.equal(check?.result, 'pass');
    assert.match(String(check?.detail), /1 named on two sheets counted once/);
  });

  it('counts exactly the names --room-names gives, a 0 where none is named', async () => {
    const doc = await ok(
      'bill',
      'L1=floor.json',
      'L1=ceiling.json',
      '--overlap',
      'overlap.json',
      '--room-names',
      `WC|${SHOWER}|Store`,
      '--xlsx',
      'named.xlsx',
    );
    assert.deepEqual(
      rowsOf(doc, 'rooms').map((r) => [r.room, r.count]),
      [
        ['WC', 1],
        [SHOWER, 3],
        ['Store', 0],
      ],
    );
    assert.equal(doc.rooms_left_out, undefined);
  });

  it('refuses a summary that does not say where its rooms are named', async () => {
    const r = await run('bill', 'old.json', '--rooms', '--xlsx', 'old.xlsx');
    assert.equal(r.code, 1);
    assert.match(r.stdout, /saved by an earlier version/);
  });

  it('says plainly when no sheet names a room', async () => {
    const doc = await ok('bill', 'none.json', '--rooms', '--xlsx', 'none.xlsx');
    const check = rowsOf(doc, 'checks').find((c) => c.check === 'rooms');
    assert.equal(check?.result, 'look');
    assert.match(String(check?.detail), /^no summary names a room/);
    assert.equal(doc.rooms, undefined);
  });

  it('writes the Rooms sheet without --rooms, and none with --no-rooms', async () => {
    const doc = await ok('bill', '3-7=flat.json', '--xlsx', 'plain.xlsx');
    assert.match(String(doc.workbook_sheets), /Rooms/);
    const none = await ok(
      'bill',
      '3-7=flat.json',
      '--no-rooms',
      '--xlsx',
      'plain-none.xlsx',
    );
    assert.doesNotMatch(String(none.workbook_sheets), /Rooms/);
    assert.equal(none.rooms, undefined);
  });
});
