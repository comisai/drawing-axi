// A run drawn in a legend system's own sample style (colour, width and
// dash; a filled sample shows a colour only, so any solid run of it) is that
// system's pipe, labels or none. `summary --empties <system>`
// is refused when the runs the boxes leave out of it are drawn in that
// style inside the main view and total --legend-style-m (0.5 m) or more,
// whatever reason `--empties '<system>=<reason>'` gives. The whole-system
// refusal also covers other styles and short stubs. Three drawing conventions, all made up: a sheet on no layers whose
// systems are told apart by colour, with solid samples (test/fixtures/
// summary.ts plumbingSheet), the same with the system's sample a filled
// box, and a sheet whose systems are on layers of
// their own, one told apart by its dash (styledLayerSheet); and a sheet with
// no legend, where a system named with --system has no sample to check.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import type { Content } from '../fixtures/pdf.ts';
import {
  plumbingSheet,
  STYLED,
  styledLayerSheet,
} from '../fixtures/summary.ts';
import { readWorkbook } from '../fixtures/xlsx.ts';
import { body, type Ran, rowsOf, runBinary, tempDir } from '../helpers.ts';

type Json = Record<string, unknown>;
let dir: string;
const run = (...args: string[]): Promise<Ran> => runBinary(args, dir);
const ok = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}`);
  return body(r.stdout);
};
const refused = async (...args: string[]) => {
  const r = await run(...args);
  assert.equal(r.code, 2, `${args.join(' ')}: ${r.stdout}`);
  const doc = body(r.stdout);
  assert.equal(doc.code, 'usage');
  return String(doc.message);
};

/** Points per metre at 1:100. */
const M100 = ((72 / 25.4) * 1000) / 100;

/** The made-up system's colour, its run in the plan and its box. */
const SPRINKLER = 0xa000a0;
const RUN = { x0: 627, x1: 627 + 2 * M100, y: 195 };
const SPOT = `${RUN.x0 - 4},${RUN.y - 3},${Math.ceil(RUN.x1 + 4)},${RUN.y + 3}`;

type Kind =
  | 'none'
  | 'note'
  | 'sized'
  | 'stub'
  | 'mark'
  | 'filled'
  | 'filled-dash';

/**
 * A legend row for a sprinkler main, solid at 1 pt, and what it draws in
 * the plan: a 2 m run in the sample's style with no label, with a note
 * beside it that is no label of its own, or with a size along it; a stub
 * 0.8 m long at 1:100 (0.4 m read at 1:50) in the sample's style; or the
 * same 2 m as a thin dotted mark. Or the sample is a filled box, which
 * shows a colour and no line: the 2 m run solid at 1 pt, or dashed.
 */
const sprinkler =
  (kind: Kind) =>
  (c: Content): void => {
    c.pen(SPRINKLER, 1);
    if (kind === 'filled' || kind === 'filled-dash')
      c.polyline(
        [
          [900, 266],
          [950, 266],
          [950, 274],
          [900, 274],
        ],
        'f',
      );
    else c.line(900, 270, 950, 270);
    c.grey(0, 1);
    c.text('Sprinkler main', 960, 273, 9);
    if (kind === 'mark') c.pen(SPRINKLER, 0.3).dash([1, 2]);
    else if (kind === 'filled-dash') c.pen(SPRINKLER, 1).dash([6, 3]);
    else c.pen(SPRINKLER, 1);
    c.line(
      RUN.x0,
      RUN.y,
      kind === 'stub' ? RUN.x0 + 0.8 * M100 : RUN.x1,
      RUN.y,
    );
    c.dash([]);
    c.grey(0, 1);
    if (kind === 'note') c.text('SEE DETAIL 4', RUN.x0 + 4, RUN.y - 8, 7);
    if (kind === 'sized') {
      c.pen(SPRINKLER, 1);
      c.text('Ø50', RUN.x0 + 20, RUN.y - 3, 7);
    }
  };

/** The fire main's run in the styled-layer sheet, and a box over it. */
const FIRE_BOX = (() => {
  const x = (m: number) => 60 + m * M100;
  const y = 110 + STYLED.fire.y * M100;
  return `${Math.floor(x(STYLED.fire.x0) - 4)},${Math.floor(y - 3)},${Math.ceil(x(STYLED.fire.x1) + 4)},${Math.ceil(y + 3)}`;
})();

/** A main view round the plan, for the sheet with no frame. */
const VIEW = '40,90,870,640';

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

const OWN_STYLE = (system: string, m: string, style: string) =>
  new RegExp(
    `^${system} is drawn in its legend style here \\(${m} m in 1 run, ${style}, the longest from \\d+,\\d+ to \\d+,\\d+\\): a run in a legend system's own style is that system's pipe\\. Keep it, and ask in the answer if it puzzles you; --empties takes no reason for such a run inside the main view \\(\\d+,\\d+,\\d+,\\d+\\)\\. --legend-style-m <m> sets the least length refused, default 0\\.5\\.$`,
  );

before(() => {
  dir = tempDir();
  for (const kind of [
    'none',
    'note',
    'sized',
    'stub',
    'mark',
    'filled',
    'filled-dash',
  ] as const)
    writeFileSync(
      join(dir, `${kind}.pdf`),
      plumbingSheet({ titleStrip: 'right', extra: sprinkler(kind) }),
    );
  writeFileSync(join(dir, 'fire.pdf'), styledLayerSheet());
  writeFileSync(join(dir, 'fire-thin.pdf'), styledLayerSheet({ fire: 'thin' }));
  writeFileSync(
    join(dir, 'fire-no-legend.pdf'),
    styledLayerSheet({ legend: false }),
  );
  writeFileSync(
    join(dir, 'fire-thin-no-legend.pdf'),
    styledLayerSheet({ legend: false, fire: 'thin' }),
  );
});

describe('summary --empties and a legend system drawn in its own style', () => {
  it('measures each sheet as drawn, without boxes', async () => {
    const colour = rowsOf(await ok('summary', 'none.pdf'), 'systems');
    assert.equal(
      colour.find((s) => s.system === 'Sprinkler main')?.length_m,
      2,
    );
    const layered = rowsOf(await ok('summary', 'fire.pdf'), 'systems');
    assert.equal(
      layered.find((s) => s.system === 'Fire main')?.length_m,
      STYLED.fire.m,
    );
  });

  for (const kind of ['none', 'note'] as const)
    it(`refuses a spot box and --empties over a run in its legend style, ${kind === 'none' ? 'with no label' : 'beside a note that is no label of its own'} (colours)`, async () => {
      const message = await refused(
        'summary',
        `${kind}.pdf`,
        '--exclude',
        SPOT,
        '--empties',
        'Sprinkler main',
      );
      assert.match(message, OWN_STYLE('Sprinkler main', '2', 'w1.00 solid'));
    });

  it('refuses one with a size along it, as a system with labels of its own (colours)', async () => {
    const message = await refused(
      'summary',
      'sized.pdf',
      '--exclude',
      SPOT,
      '--empties',
      'Sprinkler main',
    );
    assert.match(message, /^Sprinkler main carries 1 of its own label/);
  });

  it('refuses a run in its dashed legend style on its own layer (layers)', async () => {
    const message = await refused(
      'summary',
      'fire.pdf',
      '--exclude',
      FIRE_BOX,
      '--main-view',
      VIEW,
      '--empties',
      'Fire main',
    );
    assert.match(message, OWN_STYLE('Fire main', '2', 'w0.80 dash6-3'));
  });

  it('refuses both styles of a whole system named by a filled sample', async () => {
    const args = (file: string) => [
      'summary',
      file,
      '--exclude',
      SPOT,
      '--empties',
      'Sprinkler main',
    ];
    assert.match(
      await refused(...args('filled.pdf')),
      OWN_STYLE('Sprinkler main', '2', 'band or solid'),
    );
    assert.match(
      await refused(...args('filled-dash.pdf')),
      /--empties would leave out all of legend system Sprinkler main/,
    );
  });

  for (const [file, box, system] of [
    ['mark.pdf', SPOT, 'Sprinkler main'],
    ['fire-thin.pdf', FIRE_BOX, 'Fire main'],
  ] as const)
    it(`refuses to empty a legend system drawn in another style (${file})`, async () => {
      assert.match(
        await refused('summary', file, '--exclude', box, '--empties', system),
        new RegExp(`--empties would leave out all of legend system ${system}`),
      );
    });

  // Measure keeps runs of 6 mm on paper or more: 0.6 m at 1:100, 0.3 m at
  // 1:50, so the stub is read at 1:50.
  it('refuses a whole legend system even when it is a short stub', async () => {
    const stub = RUN.x0 + 0.8 * M100;
    const box = `${RUN.x0 - 4},${RUN.y - 3},${Math.ceil(stub + 4)},${RUN.y + 3}`;
    const args = [
      'summary',
      'stub.pdf',
      '--scale',
      '1:50',
      '--exclude',
      box,
      '--empties',
      'Sprinkler main',
    ];
    assert.match(
      await refused(...args),
      /--empties would leave out all of legend system Sprinkler main/,
    );
    assert.match(
      await refused(...args, '--legend-style-m', '0.3'),
      OWN_STYLE('Sprinkler main', '0.4', 'w1.00 solid'),
    );
  });

  it('refuses a --legend-style-m that is no length', async () => {
    assert.match(
      await refused('summary', 'none.pdf', '--legend-style-m', '0'),
      /^--legend-style-m takes metres above 0/,
    );
  });

  it('takes --empties for a system named with --system on a sheet with no legend: it has no sample', async () => {
    const doc = await ok(
      'summary',
      'fire-no-legend.pdf',
      '--system',
      'Fire main=FS',
      '--exclude',
      FIRE_BOX,
      '--empties',
      'Fire main',
    );
    assert.match(String(doc.emptied), /^Fire main 2 m \(named by --empties\)/);
  });

  it('refuses a reason left empty after the =', async () => {
    assert.match(
      await refused(
        'summary',
        'none.pdf',
        '--exclude',
        SPOT,
        '--empties',
        'Sprinkler main=',
      ),
      /^--empties Sprinkler main= gives no reason after the =/,
    );
  });
});

const REASON = 'a render shows a made-up reason';

describe('--empties with a reason over runs in the legend style', () => {
  it('refuses it inside the main view as it does with no reason (colours, layers)', async () => {
    assert.match(
      await refused(
        'summary',
        'none.pdf',
        '--exclude',
        SPOT,
        '--empties',
        `Sprinkler main=${REASON}`,
      ),
      OWN_STYLE('Sprinkler main', '2', 'w1.00 solid'),
    );
    assert.match(
      await refused(
        'summary',
        'fire.pdf',
        '--exclude',
        FIRE_BOX,
        '--main-view',
        VIEW,
        '--empties',
        `Fire main=${REASON}`,
      ),
      OWN_STYLE('Fire main', '2', 'w0.80 dash6-3'),
    );
  });

  it('refuses it where no main view is read, and says how to give one (layers)', async () => {
    assert.match(
      await refused(
        'summary',
        'fire.pdf',
        '--exclude',
        FIRE_BOX,
        '--empties',
        `Fire main=${REASON}`,
      ),
      /^Fire main is drawn in its legend style here .*No main view was read on this sheet: give the plan's field with --main-view, and a box outside it is taken\./,
    );
  });

  it('refuses to empty the whole legend system outside the main view too', async () => {
    for (const [file, view, box, system] of [
      ['none.pdf', '40,90,610,640', SPOT, 'Sprinkler main'],
      ['fire.pdf', '40,90,870,500', FIRE_BOX, 'Fire main'],
    ] as const)
      assert.match(
        await refused(
          'summary',
          file,
          '--main-view',
          view,
          '--exclude',
          box,
          '--empties',
          `${system}=${REASON}`,
        ),
        new RegExp(`--empties would leave out all of legend system ${system}`),
      );
  });
});

describe('--empties with a reason, in the answer', () => {
  for (const lang of ['en', 'he'])
    it(`keeps the owner question for a user-named system without a legend (${lang})`, async () => {
      await ok(
        'summary',
        'fire-thin-no-legend.pdf',
        '--system',
        'Fire main=FS',
        '--exclude',
        FIRE_BOX,
        '--empties',
        `Fire main=${REASON}`,
        '--save',
        `${lang}.json`,
      );
      const result = await ok(
        'bill',
        `2=${lang}.json`,
        '--lang',
        lang,
        '--xlsx',
        `${lang}.xlsx`,
      );
      assert.equal(
        rowsOf(result, 'answer').find((l) => l.code === 'Fire main')?.kind,
        'ask',
      );
      const answer = answerIn(`${lang}.xlsx`);
      assert.ok((answer.must_ask as string[]).includes('Fire main'));
      const emptied = (answer.emptied as Json[])[0];
      assert.deepEqual(emptied?.reasons, [REASON]);
      assert.equal((emptied?.floors as Json[] | undefined)?.[0]?.m, 2);
    });
});

// A --system whose selector takes a legend row's colour leaves that row to
// it. One that measures under --legend-style-m (0.5 m) where the legend
// system's runs are drawn in its own sample's style drops that pipe from
// every system: refused as --empties is, with the same message shape.
// The colour sheet (no layers, solid sample) with a `band` selector, the
// layered sheet with a thin-style selector under its dashed fire main; the
// same selectors where the legend system draws nothing in its style
// (lacking the feature), and on the sheet with no legend.
const BY_SYSTEM = (system: string, m: string, style: string, flag: string) =>
  new RegExp(
    `^${system} is drawn in its legend style here \\(${m} m in 1 run, ${style}, the longest from \\d+,\\d+ to \\d+,\\d+\\), and --system ${flag} measures 0 m of its colour: a run in a legend system's own style is that system's pipe\\. Keep it \\(drop or widen the --system\\), and ask in the answer if it puzzles you; --empties takes no reason for such a run inside the main view \\(\\d+,\\d+,\\d+,\\d+\\)\\. --legend-style-m <m> sets the least length refused, default 0\\.5\\.$`,
  );
const MAIN_BAND = '(no layer)@#a000a0 band';
const FM_THIN = 'FS@#c03000 w0.25 solid';

describe('summary --system that takes a legend colour and measures none of it', () => {
  it('refuses a band selector over a legend run drawn as a line (colours)', async () => {
    const message = await refused(
      'summary',
      'none.pdf',
      '--system',
      `Main=${MAIN_BAND}`,
    );
    assert.match(
      message,
      BY_SYSTEM('Sprinkler main', '2', 'w1.00 solid', 'Main'),
    );
  });

  it('refuses a thin-style selector over a dashed legend run on its own layer (layers)', async () => {
    const message = await refused(
      'summary',
      'fire.pdf',
      '--main-view',
      VIEW,
      '--system',
      `FM=${FM_THIN}`,
    );
    assert.match(message, BY_SYSTEM('Fire main', '2', 'w0.80 dash6-3', 'FM'));
  });

  it('takes a selector that measures the runs (colours)', async () => {
    const doc = await ok(
      'summary',
      'none.pdf',
      '--system',
      'Main=(no layer)@#a000a0',
    );
    assert.equal(
      rowsOf(doc, 'systems').find((s) => s.system === 'Main')?.length_m,
      2,
    );
  });

  it('takes the selector where the legend system draws nothing in its style (layers, colours)', async () => {
    await ok(
      'summary',
      'fire-thin.pdf',
      '--system',
      `FM=${FM_THIN.replace('w0.25', 'w0.80')}`,
    );
    await ok('summary', 'mark.pdf', '--system', `Main=${MAIN_BAND}`);
  });

  it('takes it on a sheet with no legend: no sample to check', async () => {
    await ok('summary', 'fire-no-legend.pdf', '--system', `FM=${FM_THIN}`);
  });

  it('takes a stub in its style shorter than --legend-style-m, and refuses it with a lower one', async () => {
    const args = [
      'summary',
      'stub.pdf',
      '--scale',
      '1:50',
      '--system',
      `Main=${MAIN_BAND}`,
    ];
    await ok(...args);
    assert.match(
      await refused(...args, '--legend-style-m', '0.3'),
      BY_SYSTEM('Sprinkler main', '0.4', 'w1.00 solid', 'Main'),
    );
  });

  it('refuses it with --empties, with a reason or none', async () => {
    for (const given of ['Sprinkler main', `Sprinkler main=${REASON}`])
      assert.match(
        await refused(
          'summary',
          'none.pdf',
          '--system',
          `Main=${MAIN_BAND}`,
          '--empties',
          given,
        ),
        BY_SYSTEM('Sprinkler main', '2', 'w1.00 solid', 'Main'),
      );
  });

  it('refuses a raised style threshold even with a --system selector', async () => {
    assert.match(
      await refused(
        'summary',
        'none.pdf',
        '--system',
        `Main=${MAIN_BAND}`,
        '--legend-style-m',
        '3',
      ),
      /^--legend-style-m takes metres above 0/,
    );
  });
});
