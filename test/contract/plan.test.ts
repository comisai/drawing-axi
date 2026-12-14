import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import {
  compositeLegend,
  ENGLISH_SYSTEMS,
  HEBREW_SYSTEMS,
} from '../fixtures/font-encoding.ts';
import { turnPage } from '../fixtures/pdf.ts';
import { roomPlan } from '../fixtures/plan.ts';
import { runBinary, tempDir } from '../helpers.ts';

// 0.4.1 inputs with the current bill answer. Digests cover stdout, saved JSON
// and/or XLSX bytes, in flag order. Only the temporary folder varies.
const hashes = {
  rooms: {
    summary: '89b1ff0d1c3ae2e422d42813de23915b61a253fb89a3e606e0cf6f116339b0f2',
    area: 'f2f84c3894452a7c376f494c2a16ef99ecb4c912f70983c691496f96e0a24f59',
    symbols: '3cc35b0df0c996a14eaaac1bc84a79081ceb0c616b0926ee639d9e4cd9167e94',
    bill: 'b97d1992c7115bc6180ba0fd1b9203f3f42ff4b14fcd8af6ba0539e685d1cdcc',
  },
  english: {
    summary: 'b494f5006ac35938952cfd9401f75097d9463373baefe3e0262b5c2c3846e09f',
    area: 'c0ba87ab39a997d99659ec3c9f5c4b1a8539472781c5375abcd819a6b69e20c3',
    symbols: '385710c755f248100ec177d1a92f78d01dbe6588d2bdfe9202f96ca5cd080d21',
    bill: 'dc77cd5cbfdc80a0683b726cf6349cd53c301ef539a0ecc57b856bf0a33436c4',
  },
  hebrew: {
    summary: 'e093bd197af4ef3ed44ea6e19ebf382edc0f54041d4ed25ec3b1c5f521d63491',
    area: '94dae4820a7a0ea6e17c8d269583401dc5b8c924f432552a98e09034561c6540',
    symbols: '075b7b3ab64d8b6c14f50c99c10ebad4527a395889dc1dfd39dcb60fa69bc6e0',
    bill: '58eed859f1c136dd10f64293eaa2491036095c59f7fa26874a85ffba097c5ab5',
  },
};
for (const [name, pdf] of [
  ['rooms', roomPlan(5, 6)],
  ['english', compositeLegend(ENGLISH_SYSTEMS, {})],
  ['hebrew', turnPage(compositeLegend(HEBREW_SYSTEMS, {}), 90)],
] as const) {
  it(`matches the takeoff bytes for ${name}`, async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'plan.pdf'), pdf);
    async function check(
      command: keyof typeof hashes.rooms,
      args: string[],
      files: string[],
    ) {
      const result = await runBinary([command, ...args, '--full'], dir);
      assert.equal(result.code, 0, result.stdout);
      assert.equal(result.stderr, '');
      const hash = createHash('sha256').update(
        result.stdout.replaceAll(dir, '<folder>'),
      );
      for (const file of files) hash.update(readFileSync(join(dir, file)));
      assert.equal(hash.digest('hex'), hashes[name][command], command);
    }
    await check(
      'summary',
      [
        'plan.pdf',
        '--save',
        'summary.json',
        '--xlsx',
        'summary.xlsx',
        '--force',
      ],
      ['summary.json', 'summary.xlsx'],
    );
    const summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
    if (name === 'rooms') assert.equal(summary.rooms.length, 30);
    else
      assert.deepEqual(
        summary.systems.map((r: { system: string }) => r.system),
        (name === 'english' ? ENGLISH_SYSTEMS : HEBREW_SYSTEMS).map(
          (r) => r.caption,
        ),
      );
    await check('area', ['plan.pdf', '--save', 'area.json'], ['area.json']);
    await check(
      'symbols',
      ['plan.pdf', '--by', 'style', '--save', 'symbols.json'],
      ['symbols.json'],
    );
    await check(
      'bill',
      ['L1=summary.json', '--xlsx', 'bill.xlsx', '--force'],
      ['bill.xlsx'],
    );
  });
}
