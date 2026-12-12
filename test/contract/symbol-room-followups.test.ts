import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { readAnswer } from '../../src/commands/stamp.ts';
import { readWorkbookValues } from '../../src/output/xlsx-read.ts';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { flatSheet } from '../fixtures/summary.ts';
import { readWorkbook, records } from '../fixtures/xlsx.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

const dir = tempDir();
const save = (name: string, data: object) =>
  writeFileSync(join(dir, name), JSON.stringify(seal(data)));
const json = (name: string) =>
  JSON.parse(readFileSync(join(dir, name), 'utf8'));
const ok = async (...args: string[]) => {
  const result = await runBinary(args, dir);
  assert.equal(result.code, 0, result.stdout);
  assert.equal(result.stderr, '');
  return body(result.stdout);
};

function disc(c: Content, x: number, y: number): void {
  c.polyline(
    Array.from({ length: 24 }, (_, i): [number, number] => {
      const a = (i / 24) * 2 * Math.PI;
      return [x + 3 * Math.cos(a), y + 3 * Math.sin(a)];
    }),
    'f',
  );
}

/** Four discs, two with a slightly offset outline, and a key for one or both. */
function marks(separate: boolean, sameColour: boolean): Buffer {
  const c = new Content();
  c.layer('OUTLINE').pen(sameColour ? 0xcc0000 : 0x003399, 0.3);
  c.square(60.6, 100, 12).square(150, 100, 12);
  if (separate) c.square(400, 260, 12);
  c.end().layer('CORE').pen(0xcc0000, 0.5);
  for (const x of [60, 150, 240, 330]) disc(c, x, 100);
  disc(c, 400, 220);
  c.end();
  c.text('K=5.6', 68, 104, 6);
  c.text('K=5.6', 158, 104, 6);
  c.text('Core outlet', 420, 222);
  if (separate) c.text('Square outlet', 420, 262);
  return buildPdf([{ width: 650, height: 400, content: c }]);
}

const summary = (file: string, evidence: object = {}) => ({
  file,
  page: 1,
  scale: { ratio: 100, pt_per_m: 28.35 },
  legend: [],
  totals: { assigned: 0, unassigned: 20 },
  systems: [],
  sizes: [],
  runs: [],
  unassigned: [],
  rooms: [],
  checks: [],
  ...evidence,
});

before(() => {
  writeFileSync(join(dir, 'overlaid.pdf'), marks(false, true));
  writeFileSync(join(dir, 'separate.pdf'), marks(true, false));
  writeFileSync(
    join(dir, 'repeated.pdf'),
    flatSheet((c) => {
      c.text('HALL', 125, 224, 8);
      c.text('HALL', 400, 535, 8);
    }),
  );
  save(
    'f1.json',
    summary('f1.pdf', {
      room_names: [
        { room: 'STATION A', places: [[120, 100]] },
        { room: 'LOCKER BAY', places: [[150, 250]] },
        { room: 'PUMP ALCOVE', places: [[150, 330]] },
        { room: 'QUIET ROOM', places: [[150, 410]] },
        { room: 'CONTROL BAY', places: [[150, 490]] },
      ],
      symbols: [{ places: [{ x: 100, y: 100 }] }],
      legend_placed: [{ at: '125,490' }],
    }),
  );
  save('f2.json', summary('f2.pdf'));
  save('f1-labels.json', {
    file: 'f1.pdf',
    page: 1,
    labels: [
      { text: 'STATION A', at: '120,100' },
      { text: 'LOCKER BAY', at: '150,250' },
      { text: 'PUMP ALCOVE', at: '150,330' },
      { text: 'QUIET ROOM', at: '150,410' },
      { text: 'CONTROL BAY', at: '150,490' },
    ],
  });
  save('f2-counts.json', {
    file: 'f2.pdf',
    page: 1,
    counts: [
      {
        text: 'LOCKER BAY',
        variants: ['LOCKER BAY'],
        places: [[150, 250]],
      },
    ],
  });
  writeFileSync(
    join(dir, 'f2.csv'),
    `floor,description,unit,quantity,basis
F2,Pump alcove,each,2,key
`,
  );
});

it('counts partial overlays once across layers and keeps nearby labels as remarks', async () => {
  const doc = await ok(
    'symbols',
    'overlaid.pdf',
    '--by',
    'style',
    '--save',
    'overlaid.json',
  );
  const saved = json('overlaid.json');
  assert.deepEqual(
    rowsOf(doc, 'symbols').map((r) => [r.shape, r.count]),
    [['filled circle', 5]],
  );
  assert.match(String(doc.combined_note), /2 overlays/);
  assert.match(String(doc.near_labels), /remarks.*split.*key or notes/i);
  assert.equal(
    saved.symbols[0].near_labels,
    'K=5.6 ×2; Core outlet ×1 (on 3 of 5)',
  );
  assert.deepEqual(saved.symbols[0].overlays, {
    count: 2,
    layers: ['OUTLINE'],
  });
  assert.equal(saved.places.length, 5);
  const picks = await ok(
    'symbols',
    'overlaid.pdf',
    '--layer',
    'OUTLINE',
    '--layer',
    'CORE',
  );
  assert.equal(rowsOf(picks, 'symbols').length, 1);

  const plan = await ok(
    'summary',
    'overlaid.pdf',
    '--key',
    '380,195,610,280',
    '--save',
    'overlaid-summary.json',
  );
  assert.deepEqual(
    rowsOf(plan, 'symbols').map((r) => [r.shape, r.count]),
    [['filled circle', 4]],
  );
  assert.deepEqual(json('overlaid-summary.json').symbols[0].overlays, {
    count: 2,
    layers: ['OUTLINE'],
  });
});

it('keeps independent kinds when the key draws their samples apart', async () => {
  const args = ['--key', '380,195,610,280'];
  const symbols = await ok('symbols', 'separate.pdf', '--by', 'style', ...args);
  assert.deepEqual(
    rowsOf(symbols, 'symbols').map((r) => [r.shape, r.count]),
    [
      ['filled circle', 5],
      ['square', 3],
    ],
  );
  const summary = await ok('summary', 'separate.pdf', ...args);
  assert.deepEqual(
    rowsOf(summary, 'symbols').map((r) => [r.shape, r.count, r.legend]),
    [
      ['filled circle', 4, 'Core outlet'],
      ['square', 2, 'Square outlet'],
    ],
  );
});

it('counts each named closed space once and accepts an explicit empty room list', async () => {
  await ok('summary', 'repeated.pdf', '--save', 'repeated.json');
  const doc = await ok(
    'bill',
    'G=repeated.json',
    '--rooms',
    '--xlsx',
    'rooms.xlsx',
  );
  assert.equal(rowsOf(doc, 'rooms').find((r) => r.room === 'HALL')?.count, 1);
  const none = await ok(
    'bill',
    'G=repeated.json',
    '--room-names',
    '',
    '--xlsx',
    'no-rooms.xlsx',
  );
  assert.doesNotMatch(String(none.workbook_sheets), /Rooms/);
  const workbook = readWorkbookValues(readFileSync(join(dir, 'no-rooms.xlsx')));
  const answer = readAnswer(workbook.properties);
  assert.ok(answer);
  assert.deepEqual(JSON.parse(answer).rooms, { read: 0, sheet: false });
});

it('checks a suspected room label on its own floor even if it is written once', async () => {
  await ok(
    'bill',
    'F1=f1.json',
    'F2=f2.json',
    '--labels',
    'f1-labels.json',
    '--counts',
    'f2-counts.json',
    '--rows',
    'f2.csv',
    '--xlsx',
    'filing.xlsx',
  );
  const coverage = records(
    readWorkbook(readFileSync(join(dir, 'filing.xlsx'))),
    'Coverage',
  );
  assert.equal(
    coverage.find((r) => r.floor === 'F1')?.not_filed,
    'CONTROL BAY (1); LOCKER BAY (1); PUMP ALCOVE (1); STATION A (1)',
  );
});

it('accepts filings for suspected room labels on the floor that draws them', async () => {
  writeFileSync(
    join(dir, 'f1.csv'),
    'floor,description,unit,quantity,basis\nF2,Locker bay,each,2,key\nF1,Locker bay,each,1,key\nF1,Station A,each,1,key\nF1,Control bay,each,1,key\n',
  );
  await ok(
    'bill',
    'F1=f1.json',
    'F2=f2.json',
    '--labels',
    'f1-labels.json',
    '--rows',
    'f1.csv',
    '--xlsx',
    'filed-here.xlsx',
  );
  const coverage = records(
    readWorkbook(readFileSync(join(dir, 'filed-here.xlsx'))),
    'Coverage',
  );
  assert.equal(coverage.find((r) => r.floor === 'F1')?.not_filed, 'pass');
});

it('fails a low pipe-per-head check and points to heads sharing a centre', async () => {
  save(
    'pipe.json',
    summary('pipe.pdf', {
      totals: { assigned: 20, unassigned: 0 },
      systems: [{ system: 'Feed', length_m: 20 }],
      sizes: [{ system: 'Feed', size: 'DN 40', length_m: 20 }],
    }),
  );
  writeFileSync(
    join(dir, 'heads.csv'),
    `floor,description,unit,quantity,basis
G,Outlet heads,each,20,key
`,
  );
  const result = await ok(
    'bill',
    'G=pipe.json',
    '--rows',
    'heads.csv',
    '--xlsx',
    'heads.xlsx',
  );
  const check = rowsOf(result, 'checks').find(
    (c) => c.check === 'pipe per head',
  );
  assert.equal(check?.result, 'fail');
  assert.match(String(check?.detail), /heads counted twice at one centre/);
});
