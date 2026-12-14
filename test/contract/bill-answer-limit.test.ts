import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, it } from 'node:test';
import { seal } from '../../src/commands/common.ts';
import {
  billCheck,
  billWorkbook,
  readAnswer,
  stampedWorkbook,
} from '../../src/commands/stamp.ts';
import { AxiError } from '../../src/errors.ts';
import { workbook } from '../../src/output/xlsx.ts';
import {
  PropertiesTooLarge,
  readWorkbookValues,
  WorkbookTooLarge,
} from '../../src/output/xlsx-read.ts';
import { accuracyCli } from '../accuracy-cli.ts';
import { colourSamples, conventions } from '../fixtures/accuracy.ts';
import { resave, storedZip, unzip } from '../fixtures/xlsx.ts';
import { body, rowsOf, runBinary } from '../helpers.ts';

const MIB = 1024 * 1024;
const custom = 'docProps/custom.xml';
const layer = 'A "B" & <C>\n\u0633\u0645\u0627';
const { dir, run, read } = accuracyCli();
const path = (name: string) => join(dir, name);
const args = ['bill', '1=col.json', '--ask-over', '0', '--xlsx'];
let file: Buffer;
let created: Record<string, unknown>;

function propertiesXml(bytes: Buffer) {
  const xml = unzip(bytes).get(custom);
  assert.ok(xml);
  return xml;
}

function answerOf(bytes: Buffer) {
  const json = readAnswer(readWorkbookValues(bytes).properties);
  assert.ok(json);
  return json;
}

before(async () => {
  const [sheet] = conventions();
  assert.ok(sheet);
  const { pdf, legend } = colourSamples(sheet, [
    [0xff0000, layer],
    0x0080ff,
    0xff8000,
  ]);
  writeFileSync(path('col.pdf'), pdf);
  await run('summary', 'col.pdf', '--legend', legend, '--save', 'col.json');
  created = await run(...args, 'col.xlsx');
  file = readFileSync(path('col.xlsx'));
});

it('counts the decoded JSON and the complete XML separately across saves', async () => {
  const xml = propertiesXml(file).toString();
  assert.match(xml, /<vt:lpwstr>\{"schema":1/);
  assert.doesNotMatch(xml, /&quot;/);
  assert.match(xml, /&amp;/);
  assert.match(xml, /&lt;C&gt;/);
  const edited = resave(file, {
    shared: true,
    properties: (text) =>
      text.replace(
        /<vt:lpwstr>([^<]*)/g,
        (_, value: string) => `<vt:lpwstr>${value.replaceAll('"', '&quot;')}`,
      ),
  });
  writeFileSync(path('edited.xlsx'), edited);
  const original = answerOf(file);
  const doc = JSON.parse(original);
  assert.equal(doc.building_total_m, 108);
  assert.equal(doc.unassigned.length, 3);
  assert.ok(
    doc.unassigned.every(
      (r: { floors: { m: number }[] }) => r.floors[0]?.m === 2,
    ),
  );
  assert.ok(Buffer.byteLength(original) > original.length);
  for (const [name, data] of [
    ['col.xlsx', file],
    ['edited.xlsx', edited],
  ] as const) {
    const { properties } = readWorkbookValues(data);
    assert.ok([...properties.values()].every((value) => value.length <= 255));
    assert.equal(readAnswer(properties), original);
    const check = await run('bill', '--check', name);
    assert.equal(check.check, 'pass');
    assert.equal(check.answer_bytes, Buffer.byteLength(original));
    assert.equal(check.properties_bytes, propertiesXml(data).length);
    assert.equal(check.answer_over_limit, undefined);
    assert.equal(
      rowsOf(check, 'ask_selectors').find((r) => r.hex === '#ff0000')?.layer,
      layer,
    );
    assert.equal(created.answer_bytes, check.answer_bytes);
    if (data === file)
      assert.equal(created.properties_bytes, check.properties_bytes);
    else assert.notEqual(created.properties_bytes, check.properties_bytes);
  }
});

it('escapes quotes in attributes and preserves supplementary characters on a part boundary', () => {
  const xml = propertiesXml(workbook([], [['A"B', '"C"']])).toString();
  assert.match(xml, /name="A&quot;B"><vt:lpwstr>"C"/);
  const json = JSON.stringify(`${'a'.repeat(253)}\u{1f7e0}`);
  const parts = readWorkbookValues(
    stampedWorkbook(
      [{ name: 'Table', columns: ['x'], rows: [] }],
      'bill',
      json,
    ),
  ).properties;
  assert.equal(parts.get('drawing-axi-answer-1')?.length, 254);
  assert.equal(readAnswer(parts), json);
});

it('writes at the byte limit and refuses one byte over without touching either destination', async () => {
  const size = propertiesXml(file).length;
  const limit = (bytes: number) => ['--answer-limit', String(bytes / MIB)];
  const exact = await run(
    ...args,
    'exact.xlsx',
    ...limit(size),
    '--save',
    'settings.json',
  );
  assert.equal(exact.properties_bytes, size);
  assert.equal(exact.limit_mib, size / MIB);
  assert.deepEqual(readFileSync(path('exact.xlsx')), file);
  const replay = await run(
    'bill',
    '1=col.json',
    '--again',
    'settings.json',
    '--xlsx',
    'again.xlsx',
  );
  assert.equal(replay.limit_mib, size / MIB);
  writeFileSync(path('keep.xlsx'), 'original');
  for (const name of ['none.xlsx', 'keep.xlsx']) {
    const result = await runBinary(
      [...args, name, ...limit(size - 1), '--force'],
      dir,
    );
    assert.equal(result.code, 1, result.stdout);
    const failure = body(result.stdout);
    assert.equal(failure.code, 'too_large');
    assert.equal(failure.answer_bytes, created.answer_bytes);
    assert.equal(failure.properties_bytes, size);
    assert.equal(failure.limit_mib, (size - 1) / MIB);
    assert.match(
      String(failure.message),
      /lines 6, unassigned 3, ask_selectors 3/,
    );
    assert.match(
      String(failure.message),
      /--assign.*--exclude.*--ask-over.*--check --against.*--answer-limit/,
    );
  }
  assert.ok(!existsSync(path('none.xlsx')));
  assert.equal(readFileSync(path('keep.xlsx'), 'utf8'), 'original');
  const raised = await run(...args, 'raised.xlsx', '--answer-limit', '256');
  assert.equal(raised.properties_bytes, size);
  assert.deepEqual(readFileSync(path('raised.xlsx')), file);
});

it('checks the properties limit before constructing large sheets', () => {
  const json = answerOf(file);
  const table = {
    name: 'Items & "groups"',
    columns: ['item'],
    get rows(): never {
      throw Error('oversized answers must not render rows');
    },
  };
  assert.throws(
    () =>
      billWorkbook(
        [table],
        { doc: JSON.parse(json), largestTables: 'lines 6' },
        {},
        1 / MIB,
      ),
    (e) => {
      assert.ok(e instanceof AxiError);
      assert.equal(e.code, 'too_large');
      assert.equal(e.fields.answer_bytes, Buffer.byteLength(json));
      const expected = stampedWorkbook(
        [{ name: table.name, columns: table.columns, rows: [] }],
        'bill',
        json,
      );
      assert.equal(e.fields.properties_bytes, propertiesXml(expected).length);
      return true;
    },
  );
});

it('counts a refused table row by row without serializing the entire array', () => {
  const tables = [{ name: 'Test', columns: ['x'], rows: [] }];
  const lines = Array.from({ length: 1200 }, (_, i) => ({
    kind: 'ask',
    code: 'A',
    text: `${i} ${layer}`,
  }));
  const doc = { schema: 1, lines };
  const json = JSON.stringify(doc);
  const expected = stampedWorkbook(tables, 'bill', json);
  Object.defineProperty(lines, 'toJSON', {
    value: () => assert.fail('serialized a whole table'),
  });
  assert.throws(
    () => billWorkbook(tables, { doc, largestTables: 'lines 1200' }, {}, 0.001),
    (error) => {
      assert.ok(error instanceof AxiError);
      assert.equal(error.code, 'too_large');
      assert.equal(error.fields.answer_bytes, Buffer.byteLength(json));
      assert.equal(
        error.fields.properties_bytes,
        propertiesXml(expected).length,
      );
      return true;
    },
  );
});

it('names large nested tables in size guidance', async () => {
  const summary = read('col.json');
  summary.set_aside = Array.from({ length: 20 }, (_, i) => ({
    selector: `Group ${i}`,
    kind: 'frame',
    length_m: 1,
  }));
  writeFileSync(path('groups.json'), JSON.stringify(seal(summary)));
  const result = await runBinary(
    [
      'bill',
      '1=groups.json',
      '--xlsx',
      'groups.xlsx',
      '--answer-limit',
      '0.001',
    ],
    dir,
  );
  assert.equal(result.code, 1, result.stdout);
  assert.equal(body(result.stdout).code, 'too_large');
  assert.match(String(body(result.stdout).message), /set_aside\.groups 20/);
});

it('counts the sheets behind a shared storey list', async () => {
  const summary = read('col.json');
  const inputs = Array.from({ length: 20 }, (_, i) => {
    const name = `piece-${i}.json`;
    writeFileSync(
      path(name),
      JSON.stringify(
        seal({
          ...summary,
          file: `piece-${i}.pdf`,
          storeys: [{ id: '1', storey: '1' }],
        }),
      ),
    );
    return `1=${name}`;
  });
  const result = await runBinary(
    ['bill', ...inputs, '--xlsx', 'levels.xlsx', '--answer-limit', '0.001'],
    dir,
  );
  assert.equal(result.code, 1, result.stdout);
  assert.equal(body(result.stdout).code, 'too_large');
  assert.match(String(body(result.stdout).message), /storeys\.sheets 20/);
});

it('includes the three filing rules in the counts on a small bill', async () => {
  const summary = read('col.json');
  summary.unassigned = [];
  summary.totals.unassigned = 0;
  writeFileSync(path('small.json'), JSON.stringify(seal(summary)));
  const result = await runBinary(
    ['bill', '1=small.json', '--xlsx', 'small.xlsx', '--answer-limit', '0.001'],
    dir,
  );
  assert.equal(result.code, 1, result.stdout);
  assert.match(String(body(result.stdout).message), /filing_rules\.rules 3/);
});

it('refuses invalid answer limits as usage errors', async () => {
  for (const raw of ['0', '-1', '256.01', 'Infinity', '1MB', '0x10']) {
    const result = await runBinary(
      [...args, 'bad.xlsx', `--answer-limit=${raw}`],
      dir,
    );
    assert.equal(result.code, 2, result.stdout);
    assert.equal(body(result.stdout).code, 'usage');
    assert.match(String(body(result.stdout).message), /--answer-limit/);
  }
  assert.ok(!existsSync(path('bad.xlsx')));
});

it('refuses unread properties with both ZIP sizes, also on the comparison workbook', async () => {
  const at = file.lastIndexOf(custom) - 46;
  assert.equal(file.readUInt32LE(at), 0x02014b50);
  const size = file.readUInt32LE(at + 24);
  const packed = file.readUInt32LE(at + 20);
  const input = {
    positionals: [],
    tokens: [],
    values: { check: 'col.xlsx' },
    io: { cwd: dir, env: {}, stdout: () => {}, now: () => new Date() },
  };
  assert.equal(body(billCheck(input, undefined, size)).check, 'pass');
  assert.throws(
    () => billCheck(input, undefined, size - 1),
    (e) => {
      assert.ok(e instanceof AxiError);
      assert.equal(e.code, 'too_large');
      assert.deepEqual(e.fields, {
        properties_bytes: size,
        properties_compressed_bytes: packed,
      });
      return true;
    },
  );
  // Only change the directory's declared size. No giant allocation is needed.
  const declared = 256 * MIB + 1;
  const over = Buffer.from(file);
  over.writeUInt32LE(declared, at + 24);
  writeFileSync(path('over.xlsx'), over);
  for (const flags of [['over.xlsx'], ['col.xlsx', '--against', 'over.xlsx']]) {
    const result = await runBinary(['bill', '--check', ...flags], dir);
    assert.equal(result.code, 1, result.stdout);
    const failure = body(result.stdout);
    assert.equal(failure.code, 'too_large');
    assert.equal(failure.properties_bytes, declared);
    assert.equal(failure.properties_compressed_bytes, packed);
    assert.doesNotMatch(result.stdout, /check: pass|removed/);
  }
});

it('bounds stored properties separately from the rest of the workbook', () => {
  const stored = resave(file);
  const size = propertiesXml(stored).length;
  const other = stored.length - size;
  const book = readWorkbookValues(stored, size, other);
  assert.equal(readAnswer(book.properties), answerOf(file));
  assert.throws(
    () => readWorkbookValues(stored, size - 1, other),
    (e) => {
      assert.ok(e instanceof PropertiesTooLarge);
      assert.equal(e.size, size);
      assert.equal(e.packed, size);
      return true;
    },
  );
  assert.throws(
    () => readWorkbookValues(stored, size, other - 1),
    WorkbookTooLarge,
  );
});

it('counts DEFLATE framing with the packed properties, never with the sheets', () => {
  const zip = storedZip(
    [...unzip(file)].map(([name, value]) => [name, value.toString()]),
    true,
  );
  const packed = zip.readUInt32LE(zip.lastIndexOf(custom) - 46 + 20);
  const size = propertiesXml(zip).length;
  assert.ok(packed > size);
  const book = readWorkbookValues(zip, size, zip.length - packed);
  assert.equal(readAnswer(book.properties), answerOf(file));
  const damaged = Buffer.from(zip);
  damaged.writeUInt32LE(packed + 1, zip.lastIndexOf(custom) - 46 + 20);
  assert.throws(() => readWorkbookValues(damaged), /damaged/);
});

it('checks an intact workbook whose resaved XML grew past the default', async () => {
  const inflated = 16 * MIB + 1;
  const edited = resave(file, {
    properties: (s) => s.padEnd(s.length + inflated - Buffer.byteLength(s)),
  });
  writeFileSync(path('padded.xlsx'), edited);
  const check = await run('bill', '--check', 'padded.xlsx');
  assert.equal(check.check, 'pass');
  assert.equal(check.answer_over_limit, true);
  assert.equal(check.answer_bytes, created.answer_bytes);
  assert.equal(check.properties_bytes, inflated);
  await run('bill', '2=col.json', '--xlsx', 'other.xlsx');
  const peer = await run(
    'bill',
    '--check',
    'other.xlsx',
    '--against',
    'padded.xlsx',
  );
  assert.equal(peer.against_answer_over_limit, true);
  assert.equal(peer.against_properties_bytes, inflated);
  assert.equal(peer.answer_over_limit, undefined);
  const primary = await run(
    'bill',
    '--check',
    'padded.xlsx',
    '--against',
    'other.xlsx',
  );
  assert.equal(primary.answer_over_limit, true);
  assert.equal(primary.against_answer_over_limit, undefined);
});

it('accepts the previous quote spelling and stamp used by 0.5.0', async () => {
  // The plain workbook was unchanged from 0.4.2 through 0.5.0.
  const old = readFileSync(
    new URL('../fixtures/identity/0.4.2/plain.xlsx', import.meta.url),
  );
  const xml = propertiesXml(old);
  assert.match(xml.toString(), /&quot;schema&quot;/);
  writeFileSync(path('old.xlsx'), old);
  const check = await run('bill', '--check', 'old.xlsx');
  assert.equal(check.check, 'pass');
  assert.equal(check.properties_bytes, xml.length);
  assert.equal(check.answer_bytes, Buffer.byteLength(answerOf(old)));
});
