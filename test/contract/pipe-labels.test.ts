// `bill --not-quantity` from outside: a label that names a legend system, or
// carries the legend's own word for pipe (the word most of its rows share),
// marks a point to price and is refused as "not a quantity"; any other label
// kind is taken. --pipe-words names the words, or none. Two conventions,
// English and Hebrew, and a legend of one row, which has no pipe word. Every
// name, label and figure here is made up.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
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
const save = (file: string, data: object) =>
  writeFileSync(join(dir, file), JSON.stringify(seal(data)));

/** The conventions: the legend's systems, a pipe label, a note, a system label. */
const CASES = {
  en: {
    systems: ['Cold water pipe', 'Hot water pipe', 'Drain pipe'],
    pipe: 'Vent pipe',
    pipeWord: 'pipe',
    note: 'Meter niche',
    system: 'Hot water',
  },
  he: {
    systems: ['צנרת מים קרים', 'צנרת מים חמים', 'צנרת ניקוז'],
    pipe: 'צנרת אוורור',
    pipeWord: 'צנרת',
    note: 'גומחת מונה',
    system: 'מים חמים',
  },
};

/** A made-up summary whose legend names `systems`. */
const summary = (file: string, systems: string[]): Json => ({
  file,
  page: 1,
  scale: { ratio: 100, pt_per_m: 28.35, basis: 'bar', text: '1:100' },
  legend_box: [900, 80, 1100, 300],
  main_view: { box: [20, 20, 880, 760], basis: 'frame' },
  totals: { assigned: 30, unassigned: 0, unassigned_share_pct: 0 },
  systems: systems.map((system, i) => ({
    system,
    length_m: 10,
    runs: 1,
    selector: `(no layer)@#00${i}0ff`,
    legend: true,
  })),
  sizes: systems.map((group) => ({
    group,
    size: 'Ø25',
    length_m: 10,
    labelled_m: 10,
    width_m: 0,
    runs: 1,
  })),
  runs: [],
  unassigned: [],
  legend: systems.map((text, i) => ({ text, at: `950,${100 + i * 20}` })),
  checks: [],
  not_read: [],
});

const labels = (file: string, texts: string[]) =>
  writeFileSync(
    join(dir, `${file}-labels.json`),
    JSON.stringify({
      file: `${file}.pdf`,
      page: 1,
      labels: texts.map((text) => ({ text, count: 4, at: '300,300' })),
    }),
  );

before(() => {
  dir = fixtureFolder();
  for (const [lang, k] of Object.entries(CASES)) {
    save(`${lang}.json`, summary(`${lang}.pdf`, k.systems));
    labels(lang, [k.pipe, k.note, k.system]);
  }
  // One legend row: no word is common to the legend.
  save('one.json', summary('one.pdf', ['Vent pipe']));
  labels('one', ['Pump pipe']);
});

const bill = (lang: string, ...flags: string[]) =>
  run(
    'bill',
    `F1=${lang}.json`,
    '--labels',
    `${lang}-labels.json`,
    ...flags,
    '--xlsx',
    `${lang}-${flags.length}.xlsx`,
    '--force',
  );

describe('bill --not-quantity and labels that name a pipe', () => {
  for (const [lang, k] of Object.entries(CASES))
    it(`refuses a label carrying the legend's pipe word, or naming a system, and takes a note (${lang})`, async () => {
      const pipe = await bill(lang, '--not-quantity', `${k.pipe}=unsure`);
      assert.equal(pipe.code, 2, pipe.stdout);
      assert.match(
        pipe.stdout,
        new RegExp(
          `--not-quantity 1 names a label that carries the legend's pipe word ${k.pipeWord}: a label naming a system marks a point to price\\. Count it with labels --count`,
        ),
      );
      const system = await bill(lang, '--not-quantity', `${k.system}=a note`);
      assert.equal(system.code, 2, system.stdout);
      assert.match(system.stdout, /names the legend system /);
      const note = await bill(lang, '--not-quantity', `${k.note}=a note`);
      assert.equal(note.code, 0, note.stdout);
      const nq = rowsOf(body(note.stdout), 'answer').find(
        (l) => l.code === 'not a quantity',
      );
      assert.ok(String(nq?.text).includes(k.note));
    });

  it('takes the pipe words given, or none', async () => {
    const none = await bill(
      'en',
      '--not-quantity',
      'Vent pipe=unsure',
      '--pipe-words',
      'none',
    );
    assert.equal(none.code, 0, none.stdout);
    const given = await bill(
      'en',
      '--not-quantity',
      'Meter niche=a note',
      '--pipe-words',
      'niche|duct',
    );
    assert.equal(given.code, 2);
    assert.match(given.stdout, /pipe word niche.*given: niche, duct/s);
    const bad = await bill('en', '--pipe-words', '|');
    assert.equal(bad.code, 2);
    assert.match(bad.stdout, /--pipe-words takes the sheet's words for pipe/);
  });

  it('reads no pipe word from a legend of one row', async () => {
    const r = await bill('one', '--not-quantity', 'Pump pipe=a note');
    assert.equal(r.code, 0, r.stdout);
  });
});
