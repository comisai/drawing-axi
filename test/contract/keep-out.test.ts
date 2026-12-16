// `edit --check --keep-out`, run as a separate process: what it prints and
// saves, what it refuses, and that `--check` without it prints as it always
// did. The sheet is invented.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { editDrawing } from '../fixtures/edit.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

let dir: string;
let n = 0;

async function edit(
  ops: unknown,
  flags: readonly string[],
  areas?: unknown,
  file = 'plan.pdf',
) {
  n++;
  const out = `new-${n}.pdf`;
  writeFileSync(join(dir, `ops-${n}.json`), JSON.stringify(ops));
  const extra = [...flags];
  if (areas !== undefined) {
    writeFileSync(
      join(dir, `areas-${n}.json`),
      typeof areas === 'string' ? areas : JSON.stringify(areas),
    );
    extra.push('--keep-out', `areas-${n}.json`);
  }
  const ran = await runBinary(
    ['edit', file, '--ops', `ops-${n}.json`, '--out', out, ...extra],
    dir,
  );
  assert.equal(ran.stderr, '');
  return { ran, out, doc: body(ran.stdout) };
}

/** The sewer between x 150 and 400 goes down to y 360, round its branch. */
const around = {
  op: 'reroute',
  from: [150, 202.25],
  to: [400, 202.25],
  points: [
    [150, 202.25],
    [150, 360],
    [400, 360],
    [400, 202.25],
  ],
  like: [120, 202],
};

describe('edit --check --keep-out', () => {
  before(() => {
    dir = tempDir();
    writeFileSync(join(dir, 'plan.pdf'), editDrawing());
    writeFileSync(join(dir, 'turned.pdf'), editDrawing({ rotate: 90 }));
  });

  const areas = {
    areas: [
      { name: 'room 1', region: [200, 190, 260, 215] },
      {
        name: 'wall',
        region: [
          [220, 350],
          [230, 350],
          [230, 370],
          [220, 370],
        ],
      },
      {
        name: 'east',
        region: [420, 190, 460, 215],
        holes: [[430, 190, 440, 215]],
      },
      { name: 'yard', region: [500, 10, 600, 60] },
    ],
  };

  it('prints and saves each area, each new path and the runs it crosses', async () => {
    // The water line at y 420 is crossed by a path that goes on past it.
    const down = {
      ...around,
      points: [
        [150, 202.25],
        [150, 460],
        [400, 460],
        [400, 202.25],
      ],
    };
    for (const file of ['plan.pdf', 'turned.pdf']) {
      const { doc, ran } = await edit(
        [down],
        ['--check', '--save', `${file}.json`],
        areas,
        file,
      );
      assert.equal(ran.code, 0, ran.stdout);
      const check = doc.check as Record<string, unknown>;
      const report = check.keep_out as Record<string, unknown>;
      assert.equal(Object.keys(check).at(-1), 'keep_out');
      const rows = rowsOf(report, 'areas');
      assert.deepEqual(
        rows.map((r) => r.name),
        ['room 1', 'wall', 'east', 'yard'],
      );
      assert.deepEqual(Object.keys(rows[0] ?? {}), [
        'name',
        'before_pt',
        'after_pt',
        'unchanged_pt',
        'enters',
      ]);
      // Both outlines of the two-line sewer count.
      assert.ok(Math.abs(Number(rows[0]?.before_pt) - 120) < 0.5);
      assert.ok(Math.abs(Number(rows[2]?.unchanged_pt) - 60) < 0.5);
      assert.equal(rows[3]?.enters, 'none');
      assert.deepEqual(rowsOf(report, 'paths'), [
        { op: 1, kind: 'reroute', runs_crossed: 2, short_lines: 0 },
      ]);
      const crossed = rowsOf(report, 'crosses');
      assert.deepEqual(
        crossed.map((r) => [r.line, r.runs]),
        [['WATER@#0000ff w0.50 solid', 2]],
      );
      assert.equal(crossed[0]?.at, '150,420 300,460');
      assert.match(String(report.summary), /crosses 2 unchanged runs/);
      const saved = JSON.parse(readFileSync(join(dir, `${file}.json`), 'utf8'));
      assert.deepEqual(saved.check.keep_out, {
        ...report,
        areas: rows,
        paths: rowsOf(report, 'paths'),
        crosses: crossed,
      });
    }
  });

  it('leaves the rest of the output as it is without the flag', async () => {
    const plain = await edit([around], ['--check']);
    const full = await edit([around], ['--check'], areas);
    const named = (text: string) =>
      text
        .replaceAll(/new-\d+\.pdf/g, 'new.pdf')
        .replace(/^ {2}keep_out:\n(?: {4}.*\n)+/m, '');
    assert.notEqual(full.ran.stdout, plain.ran.stdout);
    assert.equal(named(full.ran.stdout), named(plain.ran.stdout));
    assert.deepEqual(
      readFileSync(join(dir, full.out)),
      readFileSync(join(dir, plain.out)),
    );
  });

  it('prints --check without it byte for byte as 0.3.22 did', async () => {
    const { ran, out } = await edit(
      [
        around,
        { op: 'set_text', at: [192, 189], value: 'D200' },
        { op: 'add_cloud', region: [140, 180, 410, 370], color: '#ff0000' },
      ],
      ['--check', '--save', 's.json'],
    );
    assert.equal(
      ran.stdout
        .replaceAll(out, 'new.pdf')
        .replaceAll(dir, '.')
        // The packed size and its hash follow the zlib of the Node that runs.
        .replace(/^bytes: \d+$/m, 'bytes: N')
        .replace(/^sha256: [0-9a-f]{64}$/m, 'sha256: H'),
      GOLDEN,
    );
    const saved = JSON.parse(readFileSync(join(dir, 's.json'), 'utf8'));
    assert.deepEqual(Object.keys(saved.check), ['regions', 'outside']);
  });

  it('refuses before it writes anything, and names the field', async () => {
    const box = [10, 10, 20, 20];
    for (const [flags, given, code, want] of [
      [[], areas, 'usage', /pass --check too/],
      [['--check'], '[', 'invalid_ops', /areas file is not valid JSON/],
      [['--check'], [{ name: 'a' }], 'invalid_ops', /areas\[0\]\.region/],
      [
        ['--check'],
        [
          { name: 'in', region: box },
          { name: 'off', region: [9000, 10, 9100, 20] },
        ],
        'invalid_ops',
        /areas\[1\]\.region lies wholly off the sheet, which is 800 by 600 points/,
      ],
    ] as Array<[string[], unknown, string, RegExp]>) {
      const { ran, doc, out } = await edit([around], flags, given);
      assert.equal(ran.code, code === 'usage' ? 2 : 1);
      assert.equal(doc.code, code);
      assert.match(String(doc.message), want);
      assert.equal(existsSync(join(dir, out)), false);
    }
    const missing = await edit([around], ['--check', '--keep-out', 'no.json']);
    assert.equal(missing.doc.code, 'not_found');
    assert.match(String(missing.doc.message), /--keep-out/);
  });

  it('is in the command’s help, with the file’s shape and the saved key', async () => {
    const help = body((await runBinary(['edit', '--help'], dir)).stdout);
    assert.match(JSON.stringify(help.flags), /--keep-out/);
    assert.match(JSON.stringify(help.flags), /holes/);
    assert.match(JSON.stringify(help.saved_json), /keep_out/);
    assert.match(JSON.stringify(help.saved_json), /unchanged_pt/);
  });
});

/** What 0.3.22 printed for the edit above, run before this flag was added. */
const GOLDEN = `written: new.pdf
source: plan.pdf
page: 1
bytes: N
sha256: H
operations: 3
changes[3]{op,kind,did}:
  1,reroute,"deleted the run from 150,202 to 400,202, cutting 2 pieces at its ends, with the other outline; copied from 120,202: two outlines 4.50 pt apart along 4 points, stroke 1.4 pt, in #008000"
  2,set_text,"\\"D160\\" to \\"D200\\" at 192,189"
  3,add_cloud,"cloud in #ff0000, 0.7 pt wide"
checked: "read again and compared with the source: 5 strokes, 0 fills and 5 labels no operation names are unchanged; every change was found where it was asked; 3 comments left"
check:
  regions[1]:
    - kind: cloud
      where: "140,180 410,180 410,370 140,370"
      summary: "1 label, 7 lines added, 2 lines deleted"
      labels[1]{old,new,at}:
        D160,D200,"192,189"
      added[7]{color,dash,width_pt,from,to,points}:
        "#008000",solid,1.4,"147.75,202.25","147.75,360",2
        "#008000",solid,1.4,"150,357.75","400,357.75",2
        "#008000",solid,1.4,"150,362.25","400,362.25",2
        "#008000",solid,1.4,"152.25,202.25","152.25,360",2
        "#008000",solid,1.4,"397.75,360","397.75,202.25",2
        "#008000",solid,1.4,"402.25,360","402.25,202.25",2
        "#ff0000",solid,0.7,"140,180","140,180",738
      deleted[2]{color,dash,width_pt,from,to,points}:
        "#008000",solid,1.4,"150.94,200","398.13,200",2
        "#008000",solid,1.4,"150.94,204.5","398.13,204.5",2
  outside:
    summary: none
saved: ./s.json
help[3]:
  - Run \`drawing-axi edit <file.pdf> --ops <ops.json> --out <new.pdf> --check --save <check.json>\` to read what changed without a picture
  - "Run \`drawing-axi render new.pdf --region <x0,y0,x1,y1> --labels --out <check.png>\` to look at a change"
  - "Run \`drawing-axi labels new.pdf --each --region <x0,y0,x1,y1>\` to read the labels there"
`;
