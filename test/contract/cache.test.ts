// The sheet cache seen from outside: commands keep what they read under the
// user's cache folder, read it back on the next command on the same file,
// and never serve a sheet for a file that has changed.

import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { SheetCache } from '../../src/drawing/cache.ts';
import type { Sheet } from '../../src/drawing/model.ts';
import { roomPlan } from '../fixtures/plan.ts';
import { oddDrawing, sampleDrawing } from '../fixtures/sample.ts';
import { body, rowsOf, runBinary, sampleSheet, tempDir } from '../helpers.ts';

const entries = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.sheet')) : [];

const folder = () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'plan.pdf'), sampleDrawing());
  return dir;
};

const layerNames = (stdout: string) =>
  rowsOf(body(stdout), 'layers').map((r) => r.layer);

describe('Cache: between commands', () => {
  it('keeps the sheet under ~/.cache/drawing-axi, private to the user', async () => {
    const dir = folder();
    const first = await runBinary(['layers', 'plan.pdf'], dir);
    assert.equal(first.code, 0, first.stdout);
    const cache = join(dir, '.cache', 'drawing-axi');
    assert.equal(entries(cache).length, 1);
    assert.equal(statSync(cache).mode & 0o777, 0o700);
    assert.equal(
      statSync(join(cache, entries(cache)[0] as string)).mode & 0o777,
      0o600,
    );
    // The next command reads the same sheet back and says the same.
    const second = await runBinary(['layers', 'plan.pdf'], dir);
    assert.equal(second.stdout, first.stdout);
    assert.equal(second.stderr, '');
    assert.equal(entries(cache).length, 1);
  });

  it('reads the kept sheet instead of the PDF', async () => {
    // A sheet kept for this file with one layer renamed: the command shows
    // the kept name, so it read the cache.
    const dir = folder();
    const cache = SheetCache.at(join(dir, '.cache', 'drawing-axi'));
    assert.ok(cache);
    const sheet: Sheet = sampleSheet();
    const layer = sheet.layers.find((l) => l.name === 'SEWER');
    assert.ok(layer);
    layer.name = 'KEPT-SEWER';
    cache.put(cache.keyOf(sampleDrawing(), 1), sheet);
    const r = await runBinary(['layers', 'plan.pdf'], dir);
    assert.ok(layerNames(r.stdout).includes('KEPT-SEWER'), r.stdout);
  });

  it('reads the file again when it changes', async () => {
    const dir = folder();
    const before = await runBinary(['info', 'plan.pdf'], dir);
    assert.match(before.stdout, /page: 1 of 2/);
    writeFileSync(join(dir, 'plan.pdf'), oddDrawing());
    const after = await runBinary(['info', 'plan.pdf'], dir);
    assert.notEqual(after.stdout, before.stdout);
    const fresh = await runBinary(['info', 'plan.pdf'], dir, {
      DRAWING_AXI_CACHE: 'off',
    });
    assert.equal(after.stdout, fresh.stdout);
    assert.equal(entries(join(dir, '.cache', 'drawing-axi')).length, 2);
  });

  it('keeps each page apart', async () => {
    const dir = folder();
    const one = await runBinary(['info', 'plan.pdf'], dir);
    const two = await runBinary(['info', 'plan.pdf', '--page', '2'], dir);
    assert.match(one.stdout, /page: 1 of 2/);
    assert.match(two.stdout, /page: 2 of 2/);
    assert.equal(entries(join(dir, '.cache', 'drawing-axi')).length, 2);
  });

  it('writes nothing with DRAWING_AXI_CACHE=off', async () => {
    const dir = folder();
    const r = await runBinary(['layers', 'plan.pdf'], dir, {
      DRAWING_AXI_CACHE: 'off',
    });
    assert.equal(r.code, 0, r.stdout);
    assert.equal(existsSync(join(dir, '.cache')), false);
  });

  it('uses the folder DRAWING_AXI_CACHE names', async () => {
    const dir = folder();
    const named = join(tempDir(), 'sheets');
    const r = await runBinary(['layers', 'plan.pdf'], dir, {
      DRAWING_AXI_CACHE: named,
    });
    assert.equal(r.code, 0, r.stdout);
    assert.equal(entries(named).length, 1);
    assert.equal(existsSync(join(dir, '.cache')), false);
  });

  it('is named in the help', async () => {
    const r = await runBinary(['--help'], folder());
    assert.match(String(body(r.stdout).settings), /DRAWING_AXI_CACHE/);
  });

  it('refuses a relative DRAWING_AXI_CACHE as a usage error', async () => {
    const dir = folder();
    const r = await runBinary(['layers', 'plan.pdf'], dir, {
      DRAWING_AXI_CACHE: 'sheets',
    });
    assert.equal(r.code, 2);
    assert.equal(body(r.stdout).code, 'usage');
    assert.equal(r.stderr, '');
  });

  it('still answers when the cache folder cannot be made', async () => {
    const dir = folder();
    // ~/.cache is a file, so no folder can be made in it.
    writeFileSync(join(dir, '.cache'), 'not a folder');
    const r = await runBinary(['layers', 'plan.pdf'], dir);
    assert.equal(r.code, 0, r.stdout);
    assert.equal(r.stderr, '');
  });

  it('still answers when the cache folder cannot be written', async () => {
    const dir = folder();
    const cache = join(dir, '.cache', 'drawing-axi');
    mkdirSync(join(dir, '.cache'));
    mkdirSync(cache, { mode: 0o500 });
    const r = await runBinary(['layers', 'plan.pdf'], dir);
    assert.equal(r.code, 0, r.stdout);
    assert.equal(r.stderr, '');
  });

  it('reads the PDF again when the kept sheet is damaged', async () => {
    const dir = folder();
    const first = await runBinary(['layers', 'plan.pdf'], dir);
    const cache = join(dir, '.cache', 'drawing-axi');
    const entry = join(cache, entries(cache)[0] as string);
    writeFileSync(entry, 'damaged');
    const second = await runBinary(['layers', 'plan.pdf'], dir);
    assert.equal(second.stdout, first.stdout);
    assert.equal(second.stderr, '');
    // And keeps a good copy again.
    assert.ok(statSync(entry).size > 100);
  });
});

it('reuses area and scale across systems, but remeasures changed geometry', async () => {
  const dir = tempDir(),
    cache = join(dir, 'cache');
  const plan = join(dir, 'plan.pdf');
  writeFileSync(plan, roomPlan(2, 3, 16));
  const steps = () =>
    readdirSync(cache)
      .filter((n) => n.endsWith('.step'))
      .sort();
  async function run(flags: string[], folder = cache) {
    const result = await runBinary(
      [
        'summary',
        'plan.pdf',
        '--save',
        's.json',
        '--xlsx',
        's.xlsx',
        '--force',
        ...flags,
      ],
      dir,
      { DRAWING_AXI_CACHE: folder },
    );
    assert.equal(result.code, 0, result.stdout);
    return [
      result.stdout,
      readFileSync(join(dir, 's.json')),
      readFileSync(join(dir, 's.xlsx')),
    ];
  }
  const flags = ['--system', 'First=P-PIPE-0'];
  assert.deepEqual(await run(flags), await run(flags, 'off'));
  const initial = steps();
  assert.equal(initial.length, 2);
  // Recomputing and atomically replacing the same keys would also leave
  // the same file names behind.
  const files = () => initial.map((n) => statSync(join(cache, n)).ino);
  const entriesBefore = files();
  const changed = ['--system', 'Other=P-PIPE-1'];
  const cold = await run(changed, 'off');
  assert.deepEqual(await run(changed), cold);
  assert.deepEqual(steps(), initial);
  assert.deepEqual(files(), entriesBefore);
  for (const n of initial) writeFileSync(join(cache, n), 'broken');
  assert.deepEqual(await run(changed), cold);
  for (const n of initial) assert.ok(statSync(join(cache, n)).size > 48);
  const exclude = [...changed, '--exclude', '1,1,5,5'];
  assert.deepEqual(await run(exclude), await run(exclude, 'off'));
  assert.equal(steps().length, 3);
  const scale = ['--scale', '1:90'];
  assert.deepEqual(await run(scale), await run(scale, 'off'));
  assert.equal(steps().length, 5);
  writeFileSync(plan, roomPlan(2, 4, 16));
  assert.deepEqual(await run(flags), await run(flags, 'off'));
  assert.equal(steps().length, 7);
});

it('starts with a private compile cache and skips an unsafe compile folder', async () => {
  const dir = tempDir(),
    cache = join(dir, 'cache'),
    compile = join(cache, 'compile');
  const run = () => runBinary(['help'], dir, { DRAWING_AXI_CACHE: cache });
  const cold = await runBinary(['help'], dir, { DRAWING_AXI_CACHE: 'off' });
  assert.equal(existsSync(cache), false);
  assert.deepEqual(await run(), cold);
  assert.equal(statSync(compile).mode & 0o777, 0o700);
  const unsafe = tempDir(),
    other = tempDir();
  symlinkSync(other, join(unsafe, 'compile'));
  assert.deepEqual(
    await runBinary(['help'], dir, { DRAWING_AXI_CACHE: unsafe }),
    cold,
  );
  assert.deepEqual(readdirSync(other), []);
});
