// Record the original inputs with the 6c34e50 reader and --record.
// Use --refresh-bills to regenerate only bill on those same inputs.
// Use the CLI dispatcher in process to keep the full fixture matrix cheap.
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  captionSheet,
  captions,
  carrySheet,
  channelSheet,
  channels,
  conventions,
} from '../test/fixtures/accuracy.ts';
import { BANDS, PLAN } from '../test/fixtures/sample.ts';
import { originalSummary } from '../test/fixtures/summary-identity.ts';
import { fixtureFolder } from '../test/helpers.ts';

const { main } = await import(
  process.env.DRAWING_AXI_BIN === 'dist'
    ? '../dist/cli/run.js'
    : '../src/cli/run.ts'
);
const record = process.argv.includes('--record');
const refreshBills = process.argv.includes('--refresh-bills');
const folder = new URL('../test/fixtures/identity/', import.meta.url);
const file = new URL('outputs.json.gz', folder);
const golden = record ? {} : JSON.parse(gunzipSync(readFileSync(file)));
// The absolute save path counts towards the CLI's display limit before
// it can be masked. Match the recorded folder length even under a long
// CI runner TMPDIR. This script runs in its own process.
if (process.platform !== 'win32') process.env.TMPDIR = '/tmp';
const dir = fixtureFolder();
const fixtures = new URL('../test/fixtures/', import.meta.url);
// Each PDF factory, with its required arguments. The helper modules only
// write PDF objects, reference geometry or workbook cells.
const factories = {
  area: 'areaPlan filledWallPlan colouredWallPlan',
  'boxed-key': 'boxedKeySheet',
  'count-variants': 'latinSheet hebrewSheet bareSheet',
  'cut-key': 'cutKeySheet',
  'doubtful-legend':
    'tagsSheet furnitureSheet leftLegendSheet lineTagsSheet:metric lineTagsSheet:imperial',
  edit: 'editDrawing',
  forms: 'formDrawing:once formDrawing:pipe-twice',
  hatch: 'hatchedSheet bundleSheet',
  key: 'keySheet:right',
  kinds: 'kindsDrawing compositeKinds shapedKinds',
  knockout:
    'knockoutSheet lShapedSheet ringSheet:even-odd ringSheet:non-zero pairSheet tintedSheet chamberSheet bandRoomSheet logoRingSheet blankSheet',
  'label-counts': 'floorSheet detailSheet',
  'label-filing': 'wordedSheet:latin wordedSheet:hebrew',
  legend:
    'flatSwatchLegend turnedSwatchLegend crowdedSwatchLegend repeatedCaptionLegend turnedPlanSheet outlinedBandLegend turnedWallKeySheet drawingOffPage',
  'named-systems':
    'layeredPlan layeredKey colourPlan colourKey keylessSheet lostLetterKey',
  'near-labels': 'nearLabelsDrawing',
  'open-link': 'linkSheet:a:code linkSheet:b:words',
  overlap:
    'generalPlan buildingSheet otherBuilding hallPlan enlargedBay oneLinePlan oneLineDetail',
  'picture-legend': 'pictureLegendSheet taggedPlanSheet',
  'placed-zero': 'headKeySheet',
  plan: 'roomPlan:3:4',
  resemblance: 'resemblanceSheet:code resemblanceSheet:words',
  sample:
    'greyDrawing bandDrawing bandLegend swatchDrawing layeredSwatchSheet legendLayerSheet stubDrawing unlistedDrawing namedDrawing bundleDrawing mainsDrawing',
  scale:
    'halfInchSheet templateBarSheet viewRatioSheet barOnlySheet detailViewSheet twoPlansSheet twoBandPlansSheet planAndSectionsSheet',
  section:
    'sectionSheet:en sectionSheet:he stripPlan:en stripPlan:he houseSection ringPlan wedgePlan',
  spellings: 'spellingSheet',
  summary:
    'plumbingSheet flatSheet zonesSheet zonesDetailSheet crowdedSheet plantRoomSheet twoFloorsSheet captionsSheet manyColoursSheet crowdedPlansSheet oddCentimetresSheet layeredSheet styledLayerSheet',
  'tag-frames': 'framesA framesB',
};
const data = (name, buf) => writeFileSync(join(dir, `${name}.pdf`), buf);
for (const [mod, list] of Object.entries(factories)) {
  const f = await import(new URL(`${mod}.ts`, fixtures));
  for (const spec of list.split(' ')) {
    const [name, ...args] = spec.split(':');
    data(
      spec.replaceAll(':', '-'),
      f[name](...args.map((v) => (/^\d+$/.test(v) ? Number(v) : v))),
    );
  }
}
const font = await import('../test/fixtures/font-encoding.ts');
data('compositeLegend', font.compositeLegend(font.HEBREW_SYSTEMS, {}));
data(
  'namedLegend',
  font.namedLegend(
    font.ENGLISH_SYSTEMS,
    (ch) => `uni${ch.charCodeAt(0).toString(16).padStart(4, '0')}`,
  ),
);
const sample = captionSheet([...conventions()][0], captions);
data('annotations', sample.pdf);
writeFileSync(
  join(dir, 'words.json'),
  JSON.stringify({ colours: { blue: 'bleu', magenta: 'rose' } }),
);
const seen = new Set();
function compare(key, value) {
  const refresh = refreshBills && key.includes('/bill') && !seen.has(key);
  seen.add(key);
  if (record || refresh) {
    golden[key] = value;
    return;
  }
  if (golden[key] === value) return;
  if (key.endsWith('.xlsx')) {
    const a = Buffer.from(golden[key] ?? '', 'base64'),
      b = Buffer.from(value, 'base64');
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    throw Error(`${key} differs at byte ${i}`);
  }
  const a = golden[key]?.split('\n') ?? [],
    b = value.split('\n');
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  throw Error(`${key} line ${i + 1}\nexpected: ${a[i]}\nactual: ${b[i]}`);
}
async function check(pdf, args, outputs = [], variant = '') {
  const key = `${pdf}/${args[0]}${variant}`;
  for (const out of outputs) rmSync(join(dir, out), { force: true });
  let stdout = '';
  const code = await main(args, {
    cwd: dir,
    env: {},
    now: () => new Date(0),
    stdout: (s) => {
      stdout += s;
    },
  });
  compare(
    key,
    code +
      '\n' +
      stdout
        .replaceAll(dir, '<folder>')
        // Old errors print the synopsis before tags had --key.
        .replace(
          'usage: "drawing-axi tags <file.pdf> [--key <x0,y0,x1,y1>]',
          'usage: "drawing-axi tags <file.pdf>',
        )
        // One line more, on a sheet that names a duct and writes its size.
        .replace(/^duct_sizes: .*\n/m, '')
        .replace(/^version: .*$/m, 'version: <version>'),
  );
  for (const out of outputs) {
    const path = join(dir, out);
    // A few sheets retain scale-bar cells with --no-items. Their
    // outline evidence and seals have separate, byte-exact snapshots.
    const keepKey = `${key}-keep/${out}`;
    if (existsSync(path))
      compare(
        args.includes('--keep-drawn-text') && golden[keepKey] !== undefined
          ? keepKey
          : `${key}/${out}`,
        !record &&
          (args[0] === 'summary' || args[0] === 'tags') &&
          out.endsWith('.json')
          ? originalSummary(
              readFileSync(path, 'utf8'),
              readFileSync(join(dir, pdf)),
            )
          : readFileSync(path, out.endsWith('.xlsx') ? 'base64' : 'utf8'),
      );
    else if (golden[`${key}/${out}`] !== undefined)
      throw Error(`Missing ${key}/${out}`);
  }
  return code;
}
// These pages have uncoded grey outlines. Check the new rows against their
// geometry and every other saved field against the original. With --no-items
// even the check count, seal, stdout and workbook bytes must match.
const skippedFrames = {
  'areaPlan.pdf': [
    [14, 106.6],
    [8, 37.6],
  ],
  'swatchDrawing.pdf': [
    [2, 40],
    [1, 15],
  ],
  'templateBarSheet.pdf': [[5, 10]],
};
async function checkFrames(pdf, summary) {
  const input = [...summary, '--save', 'frames.json'];
  assert.equal(
    await main(input, {
      cwd: dir,
      env: {},
      now: () => new Date(0),
      stdout: () => {},
    }),
    0,
  );
  const current = JSON.parse(
    originalSummary(
      readFileSync(join(dir, 'frames.json'), 'utf8'),
      readFileSync(join(dir, pdf)),
    ),
  );
  const original = JSON.parse(golden[`${pdf}/summary/plan.json`]);
  assert.deepEqual(
    current.framed_skipped.map((r) => [r.count, r.length_m]),
    skippedFrames[pdf],
  );
  assert.equal(current.frames_listed, 5);
  assert.equal(
    current.checks.find((c) => c.check === 'framed items')?.result,
    'look',
  );
  current.checks = current.checks.filter((c) => c.check !== 'framed items');
  delete current.framed_skipped;
  delete current.frames_listed;
  delete current.sealed;
  delete original.sealed;
  assert.deepEqual(current, original, pdf);
}
try {
  for (const pdf of readdirSync(dir)
    .filter((p) => p.endsWith('.pdf'))
    .sort()) {
    const isSample = ['plan.pdf', 'plan-packed.pdf'].includes(pdf);
    await check(pdf, ['info', pdf]);
    // Two captions already disagree with the size of a nearby run.
    // Only declare those pairs equivalent in the switch-off comparison.
    const pair =
      pdf === 'namedDrawing.pdf'
        ? 'Ø160=3"'
        : pdf === 'odd.pdf'
          ? 'Ø63=4"'
          : null;
    const same = !record && pair ? ['--size-same', pair] : [];
    const summary = ['summary', pdf, ...same];
    if (pdf === 'annotations.pdf') summary.push('--legend', sample.legend);
    // Some summaries seal the absolute workbook path. Keep the two outputs independent.
    const keep = [...summary, '--keep-drawn-text', '--no-items'];
    if (!record && skippedFrames[pdf]) await checkFrames(pdf, summary);
    const options =
      !record && pdf === 'annotations.pdf'
        ? keep
        : !record && skippedFrames[pdf]
          ? [...summary, '--no-items']
          : summary;
    const code = await check(
      pdf,
      [...options, '--save', 'plan.json'],
      ['plan.json'],
    );
    await check(
      pdf,
      [...options, '--xlsx', 'summary.xlsx'],
      ['summary.xlsx'],
      '-xlsx',
    );
    if (!record && pdf !== 'annotations.pdf') {
      await check(pdf, [...keep, '--save', 'plan.json'], ['plan.json']);
      await check(
        pdf,
        [...keep, '--xlsx', 'summary.xlsx'],
        ['summary.xlsx'],
        '-xlsx',
      );
    }
    const saved =
      code === 0 ? JSON.parse(readFileSync(join(dir, 'plan.json'))) : {};
    // Freeze the group list too, so later readers cannot change the inputs.
    const groups = isSample
      ? [
          '--group',
          'sewer=SEWER',
          '--group',
          'rain=RAIN',
          '--group',
          'fire=FIRE',
          '--group',
          'water=WATER@#0000ff',
          '--region',
          PLAN,
        ]
      : pdf === 'bandDrawing.pdf'
        ? [
            '--group',
            `S=(no layer)@${BANDS.sewer.color}`,
            '--group',
            `W=${BANDS.water.style}`,
          ]
        : [...(saved.systems ?? []), ...(saved.unassigned ?? [])]
            .slice(0, 12)
            .flatMap(({ selector }, i) => ['--group', `g${i}=${selector}`]);
    if (record)
      golden[`${pdf}/groups`] = JSON.stringify(
        groups.length ? groups : ['--bands'],
      );
    const flags = golden[`${pdf}/groups`];
    seen.add(`${pdf}/groups`);
    await check(
      pdf,
      ['measure', pdf, ...JSON.parse(flags), ...same, '--save', 'measure.json'],
      ['measure.json'],
    );
    await check(pdf, ['tags', pdf, '--save', 'tags.json'], ['tags.json']);
    await check(pdf, ['labels', pdf, '--sizes']);
    await check(pdf, ['symbols', pdf, '--by', 'style']);
    if (!code)
      for (const he of [false, true])
        for (const owner of [false, true])
          for (const place of record ? [false] : [false, true]) {
            await check(
              pdf,
              [
                'bill',
                '1=plan.json',
                '--xlsx',
                'bill.xlsx',
                ...(place ? ['--tag-identity', 'place'] : []),
                ...(he ? ['--lang', 'he'] : []),
                ...(owner ? ['--owner-labels', 'words.json'] : []),
              ],
              ['bill.xlsx'],
              (he ? '-he' : '') + (owner ? '-owner' : ''),
            );
          }
  }
  // Two dedicated switch-off cases. Record against a built 0.4.2
  // dispatcher, with the new synthetic generators available as input.
  const first = [...conventions()][0];
  const channel = channelSheet(first, channels);
  const carry = carrySheet(first, {
    legsM: [6, 4, 8, 3, 5],
    bendGapPt: 2,
    slopeForm: 'dash',
    chamber: false,
    branch: false,
    pressure: false,
  });
  data('closedItems', channel.pdf);
  data('shortBends', carry.pdf);
  await check(
    'closedItems.pdf',
    [
      'summary',
      'closedItems.pdf',
      '--key',
      channel.key,
      ...(record ? [] : ['--no-items']),
      '--save',
      'old.json',
    ],
    ['old.json'],
  );
  await check(
    'shortBends.pdf',
    [
      'measure',
      'shortBends.pdf',
      '--exclude',
      carry.legend,
      '--group',
      'G=(no layer)@#0040d9',
      '--save',
      'old.json',
    ],
    ['old.json'],
  );
  for (const key of Object.keys(golden))
    if (!seen.has(key)) throw Error(`Missing ${key}`);
  if (record || refreshBills) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, gzipSync(JSON.stringify(golden), { level: 9 }));
  }
  console.log(
    `${seen.size} comparisons across ${Object.keys(golden).filter((k) => k.endsWith('/info')).length} fixture PDFs`,
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
