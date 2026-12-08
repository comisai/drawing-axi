// `bill` from outside: the room labels the summaries read are recorded in
// the answer whether or not the workbook has its Rooms sheet, so a set handed
// in with --no-rooms on every workbook still says how many rooms it left
// out. Two conventions, English and Hebrew room names, and a set naming no
// room. Every name and figure here is made up.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import { readWorkbook } from '../fixtures/xlsx.ts';
import {
  body,
  fixtureFolder,
  type Ran,
  rowsOf,
  runBinary,
} from '../helpers.ts';

type Json = Record<string, unknown>;
let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  return body(r.stdout);
};
const save = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));

/** The answer a workbook keeps, its parts joined, parsed. */
function answerIn(file: string): Json {
  const custom =
    readWorkbook(readFileSync(join(dir, file))).parts.get(
      'docProps/custom.xml',
    ) ?? '';
  const props = new Map<string, string>();
  for (const m of custom.matchAll(
    /name="([^"]+)"><vt:lpwstr>([\s\S]*?)<\/vt:lpwstr>/g,
  ))
    props.set(
      m[1] as string,
      (m[2] as string)
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&'),
    );
  const head = props.get('drawing-axi-answer') ?? '';
  const parts = /^parts (\d+)$/.exec(head);
  return JSON.parse(
    parts
      ? Array.from(
          { length: Number(parts[1]) },
          (_, i) => props.get(`drawing-axi-answer-${i + 1}`) ?? '',
        ).join('')
      : head,
  ) as Json;
}

/** A made-up summary of one sheet: 12 m of one system, and its room names. */
const summary = (file: string, roomNames: Json[]): Json => ({
  file,
  page: 1,
  scale: { ratio: 50, pt_per_m: 56.7, basis: 'bar', text: '1:50' },
  totals: { assigned: 12, unassigned: 0, unassigned_share_pct: 0 },
  systems: [
    {
      system: 'Drain',
      length_m: 12,
      runs: 3,
      selector: 'DR@#806040',
      legend: true,
    },
  ],
  sizes: [
    {
      group: 'Drain',
      size: 'Ø50',
      length_m: 12,
      labelled_m: 12,
      width_m: 0,
      runs: 3,
    },
  ],
  runs: [],
  unassigned: [],
  legend: [{ text: 'Drain', at: '900,100' }],
  checks: [],
  not_read: [],
  room_names: roomNames,
});

/** Room names in two conventions; a code such as WC names no room. */
const ROOMS = {
  en: [
    {
      room: 'Laundry',
      places: [
        [100, 100],
        [400, 100],
        [700, 100],
      ],
    },
    { room: 'Store', places: [[100, 300]] },
    { room: 'WC', places: [[200, 300]] },
  ],
  he: [
    {
      room: 'מחסן',
      places: [
        [100, 100],
        [300, 100],
      ],
    },
  ],
};

before(() => {
  dir = fixtureFolder();
  save('en.json', summary('en.pdf', ROOMS.en));
  save('he.json', summary('he.pdf', ROOMS.he));
  save('none.json', summary('none.pdf', []));
});

describe('bill: the rooms the summaries read, in the answer', () => {
  for (const [lang, read] of [
    ['en', 4],
    ['he', 2],
  ] as const)
    it(`records them with the Rooms sheet, and without it under --no-rooms (${lang})`, async () => {
      await ok('bill', `1=${lang}.json`, '--xlsx', `${lang}.xlsx`);
      assert.deepEqual(answerIn(`${lang}.xlsx`).rooms, { read, sheet: true });
      const doc = await ok(
        'bill',
        `1=${lang}.json`,
        '--no-rooms',
        '--lang',
        lang,
        '--xlsx',
        `${lang}-none.xlsx`,
      );
      assert.deepEqual(answerIn(`${lang}-none.xlsx`).rooms, {
        read,
        sheet: false,
      });
      const note = rowsOf(doc, 'answer').find((l) => l.code === 'rooms');
      assert.equal(note?.kind, 'note');
      assert.match(String(note?.text), new RegExp(`\\b${read}\\b`));
      assert.match(String(note?.text), /--no-rooms/);
      // One way to hand the rooms in: a workbook built without --no-rooms,
      // unless the brief leaves rooms out; no answer in place of the sheet.
      assert.match(
        String(note?.text),
        lang === 'en'
          ? /build one workbook of the set without --no-rooms, so its Rooms sheet carries them, unless the brief puts rooms out of scope\.$/
          : /לבנות חוברת אחת מהסט בלי --no-rooms/,
      );
      assert.doesNotMatch(
        String(note?.text),
        lang === 'en' ? /why not|in the answer/ : /מדוע לא|בתשובה/,
      );
    });

  it('sums them over the sheets, and writes no rooms key for a set naming none', async () => {
    await ok(
      'bill',
      '1=en.json',
      '2=he.json',
      '--no-rooms',
      '--xlsx',
      'both.xlsx',
    );
    assert.deepEqual(answerIn('both.xlsx').rooms, { read: 6, sheet: false });
    const doc = await ok('bill', '1=none.json', '--xlsx', 'none.xlsx');
    assert.equal(answerIn('none.xlsx').rooms, undefined);
    assert.ok(!rowsOf(doc, 'answer').some((l) => l.code === 'rooms'));
  });
});
