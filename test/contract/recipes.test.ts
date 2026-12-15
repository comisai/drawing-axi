// Every drawing-axi command in docs/recipes.md runs against the sample sheet,
// or the made-up site and building sheets, and succeeds, so the recipes cannot drift from the tool.

import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, it } from 'node:test';
import { buildingSheet, generalPlan } from '../fixtures/overlap.ts';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { readWorkbook } from '../fixtures/xlsx.ts';
import { body, fixtureFolder, runBinary } from '../helpers.ts';

/** Split a shell line into arguments: spaces, with single quotes kept whole. */
function words(line: string): string[] {
  const out: string[] = [];
  const re = /'([^']*)'|(\S+)/g;
  for (let m = re.exec(line); m; m = re.exec(line))
    out.push(m[1] ?? (m[2] as string));
  return out;
}

const recipes = readFileSync(
  new URL('../../docs/recipes.md', import.meta.url),
  'utf8',
);
const commands: string[][] = [];
for (const block of recipes.matchAll(/```sh\n([\s\S]*?)```/g)) {
  const joined = (block[1] as string).replace(/\\\n\s*/g, ' ');
  for (const line of joined.split('\n')) {
    const text = line.replace(/\s+#.*$/, '').trim();
    if (text.startsWith('drawing-axi')) commands.push(words(text).slice(1));
  }
}

let dir: string;
before(() => {
  dir = realpathSync(fixtureFolder());
  // The recipe for a building drawn again on its own sheet.
  writeFileSync(join(dir, 'site.pdf'), generalPlan());
  writeFileSync(join(dir, 'building.pdf'), buildingSheet());
  // A short caption inside a closed border still needs a decision.
  const c = new Content()
    .layer('ROUTE')
    .pen(0xbe0022, 1)
    .line(100, 110, 790, 110)
    .end();
  c.layer('BOX')
    .pen(0x0040d9, 0.75)
    .polyline(
      [
        [100, 240],
        [270, 240],
        [270, 308],
        [100, 308],
      ],
      's',
    );
  c.end().grey(0).text('Check', 120, 268, 8).text('1:100', 580, 450, 9);
  writeFileSync(
    join(dir, 'outlines.pdf'),
    buildPdf([{ width: 970, height: 520, content: c }]),
  );
  const readme = readFileSync(
    new URL('../../README.md', import.meta.url),
    'utf8',
  );
  const owner = /#### Owner labels\n[\s\S]*?```json\n([\s\S]+?)```/.exec(
    readme,
  )?.[1];
  assert.ok(owner);
  writeFileSync(join(dir, 'words.json'), owner);
  const example = recipes
    .split('## A comparison workbook from two CSV tables')[1]
    ?.split('\n## ')[0];
  assert.ok(example);
  const layout = /```json\n([\s\S]+?)```/.exec(example)?.[1];
  assert.ok(layout);
  writeFileSync(join(dir, 'layout.json'), layout);
  for (const [, csv, file] of example.matchAll(
    /printf '([^']+)' > (\w+\.csv)/g,
  )) {
    assert.ok(csv && file);
    writeFileSync(join(dir, file), csv.replaceAll('\\n', '\n'));
  }
});

it('finds the recipes', () => {
  assert.ok(commands.length >= 15, `${commands.length} commands`);
});

it('every recipe command succeeds on the sample sheet', async () => {
  for (const args of commands) {
    const r = await runBinary(args, dir);
    assert.equal(r.code, 0, `drawing-axi ${args.join(' ')}: ${r.stdout}`);
    assert.equal(r.stderr, '', args.join(' '));
    assert.doesNotThrow(() => body(r.stdout), args.join(' '));
    if (args[0] === 'workbook') {
      const book = readWorkbook(readFileSync(join(dir, 'comparison.xlsx')));
      assert.deepEqual(book.names, ['Overview', 'West', 'East']);
      assert.deepEqual(
        book.sheets
          .get('Overview')
          ?.filter((r) => typeof r[3] === 'number')
          .map((r) => r[3]),
        [2, 0],
      );
    }
  }
});

it('the boxed legend recipe finds the legend', async () => {
  const boxed = commands.find(
    (c) => c[0] === 'legend' && c.includes('--region'),
  );
  assert.ok(boxed);
  const doc = body((await runBinary(boxed, dir)).stdout);
  assert.equal((doc.legend as unknown[]).length, 4);
});
